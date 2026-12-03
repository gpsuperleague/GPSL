-- Cup ties were struck on the league clock: a no-proposal strike when the
-- round month opens. Cups are drawn at that same lock, so the home club
-- was charged for a match it could not yet propose.
--
-- The 6 Nov cup grace (round month, then one grace month; May cups have
-- none) was not in the live fine function. This puts it back, returns the
-- charges that grace would have blocked, and undoes the Wydad forfeit that
-- only happened because one of those strikes counted.
-- Safe to re-run: a second run finds the strikes already voided and stops.

DO $cup_draw$
DECLARE
  v_def text;
  v_start int;
  v_end int;
  v_n int;
  v_accounts int;
  v_bank numeric;
  v_row record;
BEGIN
  -- -------------------------------------------------------------------------
  -- Fine function: cups wait until the grace month locks
  -- -------------------------------------------------------------------------
  v_def := replace(pg_get_functiondef(
    'public.competition_enforce_scheduling_arrangement_fines(bigint,text)'::regprocedure
  ), E'\r\n', E'\n');

  IF position('cup arrangement grace' IN v_def) = 0 THEN
    IF position(E'      f.gpsl_month,\n      f.home_club_short_name,' IN v_def) = 0 THEN
      RAISE EXCEPTION 'arrangement fines: fixture select not found';
    END IF;
    IF (length(v_def) - length(replace(v_def, E'      f.gpsl_month,\n      f.home_club_short_name,', '')))
       / length(E'      f.gpsl_month,\n      f.home_club_short_name,') <> 1 THEN
      RAISE EXCEPTION 'arrangement fines: fixture select is not unique';
    END IF;
    v_def := replace(
      v_def,
      E'      f.gpsl_month,\n      f.home_club_short_name,',
      E'      f.gpsl_month,\n      f.competition_type,\n      f.home_club_short_name,'
    );

    v_start := position(E'    IF v_is_arrangement_deadline THEN\n' IN v_def);
    v_end := position(E'    -- proposal strike cutover:' IN v_def);
    IF v_start = 0 OR v_end <= v_start THEN
      RAISE EXCEPTION 'arrangement fines: tariff block not found';
    END IF;
    IF position('match_mgmt_no_proposal' IN substring(v_def FROM v_start FOR v_end - v_start)) = 0 THEN
      RAISE EXCEPTION 'arrangement fines: tariff block did not match';
    END IF;

    v_def := substring(v_def FROM 1 FOR v_start - 1)
      || $tariff$    -- cup arrangement grace: round month + play-grace month, no prior-month fee
    IF lower(coalesce(v_f.competition_type, 'league')) = 'cup' THEN
      IF v_first_at IS NULL
         AND v_closed_sort >= v_f.play_sort
             + public.match_schedule_play_grace_months(v_f.competition_type, v_f.gpsl_month)
      THEN
        v_tariff_code := 'match_mgmt_no_proposal';
      END IF;
    ELSIF v_is_arrangement_deadline THEN
      IF v_first_at IS NULL THEN
        v_tariff_code := 'match_mgmt_no_proposal';
      -- late arrangement fee retired 2026-11-12
      END IF;
    ELSIF v_closed_sort >= v_f.play_sort THEN
      IF v_first_at IS NULL THEN
        v_tariff_code := 'match_mgmt_no_proposal';
      END IF;
    END IF;

    $tariff$
      || substring(v_def FROM v_end);
    EXECUTE v_def;
  END IF;

  -- -------------------------------------------------------------------------
  -- Board forecast, so the next lock preview uses the same clock
  -- -------------------------------------------------------------------------
  IF to_regprocedure('public.admin_owner_board_fine_forecast()') IS NOT NULL THEN
    v_def := replace(pg_get_functiondef(
      'public.admin_owner_board_fine_forecast()'::regprocedure
    ), E'\r\n', E'\n');
    IF position('cup arrangement grace' IN v_def) = 0 THEN
      IF (length(v_def) - length(replace(
           v_def,
           'WHEN public.competition_gpsl_month_sort(f.gpsl_month) = v_lock_sort + 1 THEN',
           ''
         ))) / length('WHEN public.competition_gpsl_month_sort(f.gpsl_month) = v_lock_sort + 1 THEN') <> 1 THEN
        RAISE EXCEPTION 'board forecast: next-month branch is not unique';
      END IF;
      v_def := replace(
        v_def,
        'WHEN public.competition_gpsl_month_sort(f.gpsl_month) = v_lock_sort + 1 THEN',
        $fc$WHEN lower(coalesce(f.competition_type, 'league')) = 'cup' THEN
            CASE
              WHEN public.match_schedule_home_first_proposal_at(f.id, now()) IS NULL
                AND v_lock_sort >= public.competition_gpsl_month_sort(f.gpsl_month)
                    + public.match_schedule_play_grace_months(f.competition_type, f.gpsl_month)
                THEN 'match_mgmt_no_proposal'
              ELSE NULL
            END
          -- cup arrangement grace (above). League keeps the prior-month clock:
          WHEN public.competition_gpsl_month_sort(f.gpsl_month) = v_lock_sort + 1 THEN$fc$
      );
      EXECUTE v_def;
    END IF;
  END IF;

  -- -------------------------------------------------------------------------
  -- Deadline shown on the fixture
  -- -------------------------------------------------------------------------
  IF to_regprocedure('public.match_schedule_fixture_deadlines(bigint)') IS NOT NULL THEN
    v_def := replace(pg_get_functiondef(
      'public.match_schedule_fixture_deadlines(bigint)'::regprocedure
    ), E'\r\n', E'\n');
    IF position('cup_grace' IN v_def) = 0
       AND position('v_f public.competition_fixtures' IN v_def) > 0 THEN
      IF position(E'    ''propose_by'', v_play_unlock,\n    ''late_fee_from'', v_play_unlock - interval ''48 hours'',\n' IN v_def) = 0 THEN
        RAISE EXCEPTION 'fixture deadlines: propose_by needle not found';
      END IF;
      v_def := replace(
        v_def,
        E'    ''propose_by'', v_play_unlock,\n    ''late_fee_from'', v_play_unlock - interval ''48 hours'',\n',
        E'    ''propose_by'', CASE\n      WHEN lower(btrim(coalesce(v_f.competition_type, ''''))) = ''cup'' THEN v_final_lock\n      ELSE v_play_unlock\n    END,\n    ''late_fee_from'', CASE\n      WHEN lower(btrim(coalesce(v_f.competition_type, ''''))) = ''cup'' THEN NULL\n      ELSE v_play_unlock - interval ''48 hours''\n    END,\n    ''arrangement_rule'', CASE\n      WHEN lower(btrim(coalesce(v_f.competition_type, ''''))) = ''cup'' THEN ''cup_grace''\n      ELSE ''league_prior_lock''\n    END,\n'
      );
      EXECUTE v_def;
    END IF;
  END IF;

  -- -------------------------------------------------------------------------
  -- The charges grace would have blocked
  -- -------------------------------------------------------------------------
  CREATE TEMP TABLE cup_draw_refunds (
    fine_id bigint,
    ledger_id bigint PRIMARY KEY,
    club text,
    amount numeric,
    club_delta numeric,
    kind text
  ) ON COMMIT DROP;

  INSERT INTO cup_draw_refunds (fine_id, ledger_id, club, amount, club_delta, kind)
  VALUES
    (2669138, 846051,  'BOC',  500000,  500000, 'proposal'),
    (3269435, 1531614, 'POR',  500000,  500000, 'proposal'),
    (3269436, 1531615, 'WYD',  500000,  500000, 'proposal'),
    (3269438, 1531617, 'SOA',  500000,  500000, 'proposal'),
    (3855316, 2214792, 'POR',  500000,  500000, 'proposal'),
    (3855317, 2214793, 'CRI',  500000,  500000, 'proposal'),
    (3855334, 2214898, 'JUB',  500000,  500000, 'proposal'),
    (3855335, 2214899, 'COR',  500000,  500000, 'proposal'),
    (3855322, 2214798, 'WYD', 1000000, 1000000, 'season15'),
    (3855323, 2214799, 'WYD', 1000000, 1000000, 'third'),
    (3852407, 2210669, 'SOA', 1000000, 1000000, 'season5'),
    (NULL,    2214800, 'WYD', 1500000, -1500000, 'prize'),
    (NULL,    2214801, 'COR', 1500000, -1500000, 'prize');

  IF (
    SELECT count(*)
    FROM public.competition_fixture_proposal_strikes s
    JOIN public.competition_fixtures f ON f.id = s.fixture_id
    WHERE lower(coalesce(f.competition_type, '')) = 'cup'
      AND NOT coalesce(s.ease_in_void, false)
  ) <> 8 THEN
    RAISE EXCEPTION 'Expected 8 live cup proposal strikes';
  END IF;

  IF (
    SELECT count(*)
    FROM public.competition_fixture_proposal_strikes s
    WHERE s.id IN (98, 115, 116, 117, 838, 839, 867, 868)
      AND NOT coalesce(s.ease_in_void, false)
  ) <> 8 THEN
    RAISE EXCEPTION 'Cup draw strikes were not the expected eight';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_fixture_proposal_strikes s
    JOIN public.competition_fixtures f ON f.id = s.fixture_id
    WHERE s.id IN (98, 115, 116, 117, 838, 839, 867, 868)
      AND (
        lower(coalesce(f.competition_type, '')) <> 'cup'
        OR public.competition_gpsl_month_sort(s.gpsl_month)
           >= public.competition_gpsl_month_sort(f.gpsl_month)
              + public.match_schedule_play_grace_months(f.competition_type, f.gpsl_month)
        OR EXISTS (
          SELECT 1
          FROM public.competition_fixture_schedule_proposal p
          WHERE p.fixture_id = f.id
            AND p.status <> 'withdrawn'
            AND p.created_at < s.created_at
        )
      )
  ) THEN
    RAISE EXCEPTION 'A listed strike is not an early cup no-proposal';
  END IF;

  FOR v_row IN
    SELECT * FROM cup_draw_refunds WHERE fine_id IS NOT NULL
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.competition_fine_applied a
      JOIN public.competition_finance_ledger l ON l.id = a.ledger_id
      WHERE a.id = v_row.fine_id
        AND a.ledger_id = v_row.ledger_id
        AND a.club_short_name = v_row.club
        AND a.amount = v_row.amount
        AND NOT coalesce(a.waived, false)
        AND l.amount = -v_row.amount
        AND l.club_short_name = v_row.club
        AND l.entry_type = 'gov_fine_compensation'
    ) THEN
      RAISE EXCEPTION 'Fine % does not match its ledger', v_row.fine_id;
    END IF;

    SELECT count(*), coalesce(sum(b.amount), 0)
      INTO v_n, v_bank
    FROM public.bank_ledger b
    WHERE b.club_ledger_id = v_row.ledger_id
      AND b.club_short_name = v_row.club;

    IF v_n <> 1 OR v_bank <> v_row.amount THEN
      RAISE EXCEPTION 'Bank leg for fine % is % rows totalling %', v_row.fine_id, v_n, v_bank;
    END IF;
  END LOOP;

  FOR v_row IN
    SELECT * FROM cup_draw_refunds WHERE kind = 'prize'
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.competition_finance_ledger l
      WHERE l.id = v_row.ledger_id
        AND l.club_short_name = v_row.club
        AND l.amount = v_row.amount
        AND l.entry_type = 'prize_cup'
        AND l.fixture_id = 9750
    ) THEN
      RAISE EXCEPTION 'Prize ledger % does not match', v_row.ledger_id;
    END IF;

    SELECT count(*), coalesce(sum(b.amount), 0)
      INTO v_n, v_bank
    FROM public.bank_ledger b
    WHERE b.club_ledger_id = v_row.ledger_id
      AND b.club_short_name = v_row.club;

    IF v_n <> 1 OR v_bank <> -v_row.amount THEN
      RAISE EXCEPTION 'Bank leg for prize % is % rows totalling %', v_row.ledger_id, v_n, v_bank;
    END IF;
  END LOOP;

  IF (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = 1
      AND os.owner_id = '239a0def-20fc-46f2-a3e7-8008bf5f9c94'
  ) IS DISTINCT FROM 6
  OR (
    SELECT c.owner_id FROM public."Clubs" c WHERE c."ShortName" = 'BOC'
  ) IS NOT DISTINCT FROM '239a0def-20fc-46f2-a3e7-8008bf5f9c94'
  OR (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    JOIN public."Clubs" c ON c.owner_id = os.owner_id
    WHERE os.season_id = 1 AND c."ShortName" = 'POR'
  ) IS DISTINCT FROM 19
  OR (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    JOIN public."Clubs" c ON c.owner_id = os.owner_id
    WHERE os.season_id = 1 AND c."ShortName" = 'SOA'
  ) IS DISTINCT FROM 5
  OR (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    JOIN public."Clubs" c ON c.owner_id = os.owner_id
    WHERE os.season_id = 1 AND c."ShortName" = 'WYD'
  ) IS DISTINCT FROM 15
  OR (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    JOIN public."Clubs" c ON c.owner_id = os.owner_id
    WHERE os.season_id = 1 AND c."ShortName" = 'COR'
  ) IS DISTINCT FROM 16
  OR (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    JOIN public."Clubs" c ON c.owner_id = os.owner_id
    WHERE os.season_id = 1 AND c."ShortName" = 'CRI'
  ) IS DISTINCT FROM 4
  OR (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    JOIN public."Clubs" c ON c.owner_id = os.owner_id
    WHERE os.season_id = 1 AND c."ShortName" = 'JUB'
  ) IS DISTINCT FROM 1
  THEN
    RAISE EXCEPTION 'Season strike totals were not the expected counts';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.competition_fixtures f
    WHERE f.id = 9750
      AND f.status = 'played'
      AND f.is_forfeit
      AND f.forfeit_loser_club = 'WYD'
      AND f.home_goals = 0
      AND f.away_goals = 3
      AND f.award_note = 'Third strike on this fixture'
  ) THEN
    RAISE EXCEPTION 'Wydad forfeit is not the expected 0-3';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.competition_cup_bracket_nodes n
    WHERE n.id = 1477 AND n.fixture_id = 9750 AND n.winner_club_short_name = 'COR'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.competition_cup_bracket_nodes n
    WHERE n.id = 1487
      AND n.fixture_id = 10007
      AND n.home_club_short_name = 'COR'
      AND n.away_club_short_name = 'JEJ'
      AND n.winner_club_short_name IS NULL
  ) THEN
    RAISE EXCEPTION 'League Cup bracket was not the expected Wydad/Corinthians link';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.competition_result_submissions r
    WHERE r.fixture_id = 9750
  ) THEN
    RAISE EXCEPTION 'Wydad tie has a result submission; forfeit undo stopped';
  END IF;

  FOR v_row IN
    SELECT club, sum(club_delta) AS delta
    FROM cup_draw_refunds
    GROUP BY club
  LOOP
    PERFORM public.competition_credit_club_balance(v_row.club, v_row.delta);
  END LOOP;

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'Cup drawn before a proposal was possible — refunded 2026-12-03'
      )
  FROM cup_draw_refunds r
  WHERE a.id = r.fine_id;

  SELECT count(*) INTO v_accounts FROM public.gpsl_bank_account;
  IF v_accounts <> 1 THEN
    RAISE EXCEPTION 'gpsl bank accounts %', v_accounts;
  END IF;

  UPDATE public.gpsl_bank_account
  SET reserves = reserves - (
        SELECT coalesce(sum(b.amount), 0)
        FROM public.bank_ledger b
        JOIN cup_draw_refunds r ON r.ledger_id = b.club_ledger_id
      ),
      updated_at = now()
  WHERE id = 1;

  DELETE FROM public.bank_ledger b
  USING cup_draw_refunds r
  WHERE b.club_ledger_id = r.ledger_id;

  DELETE FROM public.competition_finance_ledger l
  USING cup_draw_refunds r
  WHERE l.id = r.ledger_id;

  UPDATE public.competition_fixture_proposal_strikes s
  SET ease_in_void = true
  WHERE s.id IN (98, 115, 116, 117, 838, 839, 867)
    AND NOT coalesce(s.ease_in_void, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 7 THEN
    RAISE EXCEPTION 'Voided % proposal strikes, expected 7', v_n;
  END IF;

  DELETE FROM public.competition_fixture_proposal_strikes s
  WHERE s.id = 868 AND s.fixture_id = 10007;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Corinthians February strike was not removed';
  END IF;

  UPDATE public.competition_owner_season_strikes os
  SET strike_count = os.strike_count - x.n,
      updated_at = now()
  FROM (
    VALUES
      ('239a0def-20fc-46f2-a3e7-8008bf5f9c94'::uuid, 1),
      ('5f1320a9-a823-4442-b8cd-b03f48cfefe3'::uuid, 2),
      ('92c8d019-3444-409b-8578-30089a34df2b'::uuid, 1),
      ('5b252728-5818-441d-8919-cfe3ab42d67c'::uuid, 1),
      ('2af4b90a-6c68-4316-8d74-8a745c59e784'::uuid, 1),
      ('01a06ef9-b613-4115-97f6-e8277db9cc09'::uuid, 1),
      ('a9f09a33-67bc-488c-8b98-4ad4e9596cbe'::uuid, 1)
  ) AS x(owner_id, n)
  WHERE os.season_id = 1
    AND os.owner_id = x.owner_id
    AND os.strike_count >= x.n;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 7 THEN
    RAISE EXCEPTION 'Season strike counts updated %, expected 7', v_n;
  END IF;

  UPDATE public.competition_fixtures f
  SET status = 'scheduled',
      home_goals = NULL,
      away_goals = NULL,
      is_forfeit = false,
      forfeit_loser_club = NULL,
      award_note = NULL,
      result_posted_at = NULL,
      result_posted_gpsl_month = NULL,
      result_auto_closed = false
  WHERE f.id = 9750
    AND f.is_forfeit
    AND f.forfeit_loser_club = 'WYD';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Wydad tie was not restored';
  END IF;

  UPDATE public.competition_cup_bracket_nodes
  SET winner_club_short_name = NULL
  WHERE id = 1477
    AND fixture_id = 9750
    AND winner_club_short_name = 'COR';

  UPDATE public.competition_cup_bracket_nodes
  SET home_club_short_name = NULL,
      fixture_id = NULL
  WHERE id = 1487
    AND fixture_id = 10007
    AND home_club_short_name = 'COR'
    AND away_club_short_name = 'JEJ';

  DELETE FROM public.competition_fine_applied a
  WHERE a.fixture_id = 10007;

  DELETE FROM public.competition_fixtures f
  WHERE f.id = 10007
    AND f.home_club_short_name = 'COR'
    AND f.away_club_short_name = 'JEJ'
    AND f.status = 'scheduled'
    AND f.created_at = '2026-12-03 20:00:00.535713+00'::timestamptz;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'February Corinthians tie was not removed';
  END IF;

  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Cup proposal strike removed',
    'The February League Cup tie was drawn and fined in the same moment. A cup tie cannot be proposed before it exists. The ₿500,000 and the strike are off.',
    'JUB', NULL, 10006, NULL, NULL, NULL, 'fixtures.html',
    'cup_draw_strike_refund:20261203:JUB', 'february', 1, NULL
  );
  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Cup proposal strike removed',
    'The February League Cup place was given because of a forfeit that should not have stood, and that new tie was fined as it was drawn. The ₿500,000 is back. The ₿1,500,000 round prize from the forfeit is taken back. The February tie is off until the previous round is played.',
    'COR', NULL, 9750, NULL, NULL, NULL, 'fixtures.html',
    'cup_draw_strike_refund:20261203:COR', 'february', 1, NULL
  );
  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Cup proposal strike removed',
    'The January League Cup tie was only just drawn, and the cup deadline had not been reached. The ₿500,000 and the strike are off.',
    'CRI', NULL, 9979, NULL, NULL, NULL, 'fixtures.html',
    'cup_draw_strike_refund:20261203:CRI', 'january', 1, NULL
  );
  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Cup proposal strikes removed',
    'Both no-proposal strikes on the January League Cup tie were before the cup deadline. ₿1,000,000 is back, and both strikes are off. The tie is still to be arranged.',
    'POR', NULL, 9749, NULL, NULL, NULL, 'fixtures.html',
    'cup_draw_strike_refund:20261203:POR', 'january', 1, NULL
  );
  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Cup proposal strike removed',
    'The December Shield tie was struck before the cup deadline. ₿500,000 is back. Season strike 5 was only reached because this strike counted, so that ₿1,000,000 is back as well.',
    'SOA', NULL, 9968, NULL, NULL, NULL, 'fixtures.html',
    'cup_draw_strike_refund:20261203:SOA', 'december', 1, NULL
  );
  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Cup proposal strike removed',
    'The November Shield tie was drawn and fined in the same moment. The ₿500,000 and the strike are off. The ₿1,000,000 for season strike 5 stays, because a later strike still reached five.',
    'BOC', NULL, 9962, NULL, NULL, NULL, 'fixtures.html',
    'cup_draw_strike_refund:20261203:BOC', 'november', 1, NULL
  );
  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Cup forfeit removed',
    'The January League Cup tie was struck when the month opened, before a proposal was possible. That strike is off and ₿500,000 is back. It had been the strike that made three on the tie, so the 3–0 forfeit is cancelled, the ₿1,000,000 third-strike charge is back, and season strike 15’s ₿1,000,000 is back. The ₿1,500,000 round prize is taken back because the tie is unplayed again. The ₿1,000,000 for season strike 10 stays, because a later strike still reached ten.',
    'WYD', NULL, 9750, NULL, NULL, NULL, 'fixtures.html',
    'cup_draw_strike_refund:20261203:WYD', 'january', 1, NULL
  );

  IF EXISTS (
    SELECT 1 FROM public.competition_fixtures WHERE id = 10007
  ) OR EXISTS (
    SELECT 1 FROM public.competition_fixtures
    WHERE id = 9750 AND (status <> 'scheduled' OR is_forfeit OR home_goals IS NOT NULL)
  ) OR EXISTS (
    SELECT 1 FROM public.competition_cup_bracket_nodes
    WHERE id = 1487 AND (home_club_short_name IS NOT NULL OR fixture_id IS NOT NULL)
  ) OR EXISTS (
    SELECT 1
    FROM public.competition_fixture_proposal_strikes s
    JOIN public.competition_fixtures f ON f.id = s.fixture_id
    WHERE lower(coalesce(f.competition_type, '')) = 'cup'
      AND NOT coalesce(s.ease_in_void, false)
  ) THEN
    RAISE EXCEPTION 'Cup draw refund did not finish clean';
  END IF;

  IF position(
    'cup arrangement grace' IN replace(pg_get_functiondef(
      'public.competition_enforce_scheduling_arrangement_fines(bigint,text)'::regprocedure
    ), E'\r\n', E'\n')
  ) = 0 THEN
    RAISE EXCEPTION 'Cup grace was not installed';
  END IF;
END;
$cup_draw$;

SELECT
  r.club,
  sum(r.club_delta) AS net_on_club,
  count(*) FILTER (WHERE r.kind = 'proposal') AS proposal_fines,
  count(*) FILTER (WHERE r.kind <> 'proposal') AS other_adjustments
FROM (
  VALUES
    ('BOC', 500000, 'proposal'),
    ('POR', 1000000, 'proposal'),
    ('SOA', 1500000, 'proposal'),
    ('WYD', 1000000, 'forfeit'),
    ('COR', -1000000, 'forfeit'),
    ('CRI', 500000, 'proposal'),
    ('JUB', 500000, 'proposal')
) AS r(club, club_delta, kind)
GROUP BY r.club
ORDER BY r.club;
