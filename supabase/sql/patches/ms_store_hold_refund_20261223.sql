-- MS Store hold refund.
-- Finds clubs whose fixtures were delayed, then from 3 December 2026 00:00 UK
-- until that club was active again:
--   refunds fixture fines, and removes the season strikes those fixtures produced.
-- Winter cups are left alone. Squad, transfer, and other fines with no
-- fixture are left alone. The opponent is left alone unless that opponent
-- was also delayed on more than one fixture.
--
-- A club is treated as held when delay notices cover at least two of its
-- fixtures, or fixtures against at least two opponents. A single delayed
-- fixture is not enough, because both clubs receive that notice.
-- Clearing a delay does not store the clear time. The window ends at the
-- club's first proposal or check-in after the delay notice. If the club is
-- still delayed, the window stays open. If it never arranged or checked in
-- again, the window runs to now.
--
-- Safe re-run: already refunded rows are skipped.
-- Run in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk.

DROP TABLE IF EXISTS ms_store_delay_notice_fixtures;
CREATE TEMP TABLE ms_store_delay_notice_fixtures AS
SELECT
  f.id AS fixture_id,
  f.home_club_short_name AS home,
  f.away_club_short_name AS away,
  min(i.created_at) AS noticed_at
FROM public.competition_inbox i
JOIN public.competition_fixtures f ON f.id = i.fixture_id
WHERE i.dedupe_key LIKE '%delay_clear_ko:%'
   OR i.title LIKE '%Kick-off cleared — fixture delayed%'
   OR i.body LIKE '%Admin put this fixture in delay mode%'
GROUP BY f.id, f.home_club_short_name, f.away_club_short_name;

DROP TABLE IF EXISTS ms_store_hold_clubs;
CREATE TEMP TABLE ms_store_hold_clubs (
  club_short_name text PRIMARY KEY,
  held_from timestamptz NOT NULL,
  cleared_at timestamptz NOT NULL,
  clear_source text NOT NULL
);

INSERT INTO ms_store_hold_clubs (club_short_name, held_from, cleared_at, clear_source)
SELECT
  s.club,
  s.held_from,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.competition_fixtures f
      WHERE coalesce(f.discipline_delayed, false)
        AND s.club IN (f.home_club_short_name, f.away_club_short_name)
    ) THEN now() + interval '1 second'
    ELSE coalesce(
      (
        SELECT min(x.at)
        FROM (
          SELECT p.created_at AS at
          FROM public.competition_fixture_schedule_proposal p
          WHERE p.proposed_by_club_short_name = s.club
            AND p.created_at > s.held_from
          UNION ALL
          SELECT c.checked_in_at
          FROM public.competition_fixture_checkin c
          WHERE c.club_short_name = s.club
            AND c.checked_in_at > s.held_from
        ) x
      ),
      now() + interval '1 second'
    )
  END,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.competition_fixtures f
      WHERE coalesce(f.discipline_delayed, false)
        AND s.club IN (f.home_club_short_name, f.away_club_short_name)
    ) THEN 'still delayed'
    WHEN EXISTS (
      SELECT 1
      FROM public.competition_fixture_schedule_proposal p
      WHERE p.proposed_by_club_short_name = s.club
        AND p.created_at > s.held_from
    ) OR EXISTS (
      SELECT 1
      FROM public.competition_fixture_checkin c
      WHERE c.club_short_name = s.club
        AND c.checked_in_at > s.held_from
    ) THEN 'first proposal or check-in after the delay notice'
    ELSE 'no later proposal or check-in, window left open'
  END
FROM (
  SELECT
    club,
    count(*)::int AS fixtures,
    count(DISTINCT opponent)::int AS opponents,
    min(noticed_at) AS held_from
  FROM (
    SELECT home AS club, away AS opponent, fixture_id, noticed_at
    FROM ms_store_delay_notice_fixtures
    UNION ALL
    SELECT away, home, fixture_id, noticed_at
    FROM ms_store_delay_notice_fixtures
  ) sides
  GROUP BY club
) s
WHERE s.fixtures >= 2
   OR s.opponents >= 2;

INSERT INTO ms_store_hold_clubs (club_short_name, held_from, cleared_at, clear_source)
SELECT
  s.club,
  s.held_from,
  now() + interval '1 second',
  'still delayed'
FROM (
  SELECT
    club,
    min(noticed_at) AS held_from,
    count(*)::int AS fixtures
  FROM (
    SELECT f.home_club_short_name AS club, coalesce(f.discipline_delayed_at, now()) AS noticed_at
    FROM public.competition_fixtures f
    WHERE coalesce(f.discipline_delayed, false)
    UNION ALL
    SELECT f.away_club_short_name, coalesce(f.discipline_delayed_at, now())
    FROM public.competition_fixtures f
    WHERE coalesce(f.discipline_delayed, false)
  ) delayed
  GROUP BY club
) s
WHERE s.fixtures >= 2
ON CONFLICT (club_short_name) DO NOTHING;

DO $refund$
DECLARE
  v_start timestamptz := timestamptz '2026-12-03 00:00:00+00';
  v_marker text := 'MS Store hold — refunded 2026-12-23';
  v_hold record;
  v_fine record;
  v_bank_id bigint;
  v_bank_n int;
  v_bank_amt numeric;
  v_ledger_amt numeric;
  v_owner uuid;
  v_strikes int;
  v_voided int;
  v_new_count int;
  v_fifth record;
  v_fifth_n int;
  v_third record;
  v_fix_n int;
  v_fail record;
  v_n int;
  v_refund_total numeric := 0;
  v_club_refund numeric;
  v_season bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ms_store_hold_clubs) THEN
    RAISE EXCEPTION 'No delayed club was found from the delay notices. Nothing was refunded.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM ms_store_hold_clubs h
    WHERE h.cleared_at <= v_start
  ) THEN
    RAISE EXCEPTION 'Each clear time must be after 3 December 2026 00:00 UK';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM ms_store_hold_clubs h
    LEFT JOIN public."Clubs" c ON c."ShortName" = h.club_short_name
    WHERE c."ShortName" IS NULL
  ) THEN
    RAISE EXCEPTION 'Hold list contains a club short name that is not in Clubs';
  END IF;

  SELECT s.id INTO v_season
  FROM public.competition_seasons s
  WHERE s.is_current
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_season IS NULL THEN
    RAISE EXCEPTION 'No current season';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.gpsl_bank_account WHERE id = 1) THEN
    RAISE EXCEPTION 'Bank account row is missing';
  END IF;

  FOR v_hold IN
    SELECT h.club_short_name, h.cleared_at
    FROM ms_store_hold_clubs h
    ORDER BY h.club_short_name
  LOOP
    SELECT c.owner_id INTO v_owner
    FROM public."Clubs" c
    WHERE c."ShortName" = v_hold.club_short_name;

    IF v_owner IS NULL THEN
      RAISE EXCEPTION '% has no owner, so the season strike count cannot be reduced', v_hold.club_short_name;
    END IF;

    v_club_refund := 0;

    -- Fixture fines in this club's window.
    FOR v_fine IN
      SELECT
        a.id,
        a.amount,
        a.ledger_id,
        a.fixture_id,
        a.tariff_code,
        a.applied_at
      FROM public.competition_fine_applied a
      JOIN public.competition_fixtures f ON f.id = a.fixture_id
      WHERE a.club_short_name = v_hold.club_short_name
        AND a.direction = 'fine'
        AND a.fixture_id IS NOT NULL
        AND NOT coalesce(a.waived, false)
        AND a.applied_at >= v_start
        AND a.applied_at < v_hold.cleared_at
        AND lower(coalesce(f.cup_code, '')) NOT IN ('champions_league', 'europa_league')
      ORDER BY a.id
    LOOP
      IF v_fine.ledger_id IS NULL THEN
        RAISE EXCEPTION 'Fine % for % has no ledger row', v_fine.id, v_hold.club_short_name;
      END IF;

      SELECT l.amount INTO v_ledger_amt
      FROM public.competition_finance_ledger l
      WHERE l.id = v_fine.ledger_id
        AND l.club_short_name = v_hold.club_short_name
        AND l.fixture_id = v_fine.fixture_id
        AND l.entry_type = 'gov_fine_compensation';

      IF v_ledger_amt IS DISTINCT FROM -abs(v_fine.amount) THEN
        RAISE EXCEPTION 'Ledger % does not match fine %', v_fine.ledger_id, v_fine.id;
      END IF;

      SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
      INTO v_bank_n, v_bank_amt, v_bank_id
      FROM public.bank_ledger b
      WHERE b.club_ledger_id = v_fine.ledger_id;

      IF v_bank_n <> 1 OR v_bank_amt <> abs(v_fine.amount) THEN
        RAISE EXCEPTION 'Bank leg for ledger % is % rows totalling %', v_fine.ledger_id, v_bank_n, v_bank_amt;
      END IF;

      PERFORM public.competition_credit_club_balance(v_hold.club_short_name, abs(v_fine.amount));

      UPDATE public.competition_fine_applied a
      SET waived = true,
          ledger_id = NULL,
          note = concat_ws(
            E'\n',
            nullif(btrim(coalesce(a.note, '')), ''),
            v_marker
          )
      WHERE a.id = v_fine.id
        AND NOT coalesce(a.waived, false);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Fine % was not waived', v_fine.id;
      END IF;

      UPDATE public.gpsl_bank_account
      SET reserves = reserves - abs(v_fine.amount),
          updated_at = now()
      WHERE id = 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Bank reserves were not reduced for fine %', v_fine.id;
      END IF;

      DELETE FROM public.bank_ledger b
      WHERE b.id = v_bank_id
        AND b.club_ledger_id = v_fine.ledger_id
        AND b.amount = abs(v_fine.amount);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Bank ledger row for fine % was not removed', v_fine.id;
      END IF;

      DELETE FROM public.competition_finance_ledger l
      WHERE l.id = v_fine.ledger_id
        AND l.club_short_name = v_hold.club_short_name
        AND l.amount = -abs(v_fine.amount);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Club ledger row % was not removed', v_fine.ledger_id;
      END IF;

      IF v_fine.tariff_code = 'match_video_missing' THEN
        FOR v_fail IN
          SELECT fail.id, fail.pts_status
          FROM public.fixture_match_video_failures fail
          WHERE fail.fixture_id = v_fine.fixture_id
            AND fail.club_short_name = v_hold.club_short_name
        LOOP
          -- A full deduction has already taken the points. Leave that row.
          -- A suspended failure has not taken the points yet, so clear it
          -- with the refunded video fine.
          IF v_fail.pts_status IS DISTINCT FROM 'full' THEN
            UPDATE public.fixture_match_video_failures fail
            SET pts_status = 'cleared'
            WHERE fail.id = v_fail.id
              AND fail.pts_status IS DISTINCT FROM 'cleared';
          END IF;
        END LOOP;
      END IF;

      v_club_refund := v_club_refund + abs(v_fine.amount);
    END LOOP;

    -- Season strikes encountered in the same window.
    UPDATE public.competition_fixture_reply_strikes r
    SET ease_in_void = true
    WHERE r.club_short_name = v_hold.club_short_name
      AND r.created_at >= v_start
      AND r.created_at < v_hold.cleared_at
      AND NOT coalesce(r.ease_in_void, false);
    GET DIAGNOSTICS v_voided = ROW_COUNT;

    UPDATE public.competition_fixture_proposal_strikes s
    SET ease_in_void = true
    WHERE s.club_short_name = v_hold.club_short_name
      AND s.created_at >= v_start
      AND s.created_at < v_hold.cleared_at
      AND NOT coalesce(s.ease_in_void, false);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_voided := v_voided + v_n;

    UPDATE public.competition_fixture_no_show_events e
    SET ease_in_void = true
    WHERE e.club_short_name = v_hold.club_short_name
      AND e.created_at >= v_start
      AND e.created_at < v_hold.cleared_at
      AND NOT coalesce(e.ease_in_void, false);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_voided := v_voided + v_n;

    IF v_voided > 0 THEN
      SELECT os.strike_count INTO v_strikes
      FROM public.competition_owner_season_strikes os
      WHERE os.season_id = v_season
        AND os.owner_id = v_owner;

      IF v_strikes IS NULL OR v_strikes < v_voided THEN
        RAISE EXCEPTION '% season strikes are %, cannot remove %', v_hold.club_short_name, v_strikes, v_voided;
      END IF;

      UPDATE public.competition_owner_season_strikes os
      SET strike_count = os.strike_count - v_voided,
          updated_at = now()
      WHERE os.season_id = v_season
        AND os.owner_id = v_owner
        AND os.strike_count = v_strikes;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION '% season strike count was not reduced', v_hold.club_short_name;
      END IF;
    END IF;

    SELECT coalesce(os.strike_count, 0) INTO v_new_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = v_season
      AND os.owner_id = v_owner;
    v_new_count := coalesce(v_new_count, 0);

    -- An every-5th fine comes off when the removed strikes are what reached it.
    FOR v_fifth IN
      SELECT
        a.id,
        a.amount,
        a.ledger_id,
        a.fixture_id,
        nullif(substring(coalesce(a.note, '') || ' ' || coalesce(a.description, '') from 'Season strike #([0-9]+)'), '')::int AS strike_no
      FROM public.competition_fine_applied a
      WHERE a.club_short_name = v_hold.club_short_name
        AND a.tariff_code = 'match_strike_season_fifth'
        AND a.direction = 'fine'
        AND NOT coalesce(a.waived, false)
      ORDER BY a.id
    LOOP
      IF v_fifth.strike_no IS NULL THEN
        RAISE EXCEPTION 'Season strike fine % has no strike number', v_fifth.id;
      END IF;
      IF v_fifth.strike_no <= v_new_count THEN
        CONTINUE;
      END IF;
      IF v_fifth.ledger_id IS NULL THEN
        RAISE EXCEPTION 'Season strike fine % has no ledger row', v_fifth.id;
      END IF;

      SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
      INTO v_bank_n, v_bank_amt, v_bank_id
      FROM public.bank_ledger b
      WHERE b.club_ledger_id = v_fifth.ledger_id;

      IF v_bank_n <> 1 OR v_bank_amt <> abs(v_fifth.amount) THEN
        RAISE EXCEPTION 'Bank leg for season strike fine % is missing', v_fifth.id;
      END IF;

      PERFORM public.competition_credit_club_balance(v_hold.club_short_name, abs(v_fifth.amount));

      UPDATE public.competition_fine_applied a
      SET waived = true,
          ledger_id = NULL,
          note = concat_ws(E'\n', nullif(btrim(coalesce(a.note, '')), ''), v_marker)
      WHERE a.id = v_fifth.id
        AND NOT coalesce(a.waived, false);

      UPDATE public.gpsl_bank_account
      SET reserves = reserves - abs(v_fifth.amount),
          updated_at = now()
      WHERE id = 1;

      DELETE FROM public.bank_ledger b
      WHERE b.id = v_bank_id
        AND b.club_ledger_id = v_fifth.ledger_id;

      DELETE FROM public.competition_finance_ledger l
      WHERE l.id = v_fifth.ledger_id
        AND l.club_short_name = v_hold.club_short_name;

      v_club_refund := v_club_refund + abs(v_fifth.amount);
    END LOOP;

    -- A third strike on a fixture, and the forfeit that followed it, come off
    -- when the removed strikes drop that fixture below 3.
    FOR v_third IN
      SELECT DISTINCT a.fixture_id
      FROM public.competition_fine_applied a
      WHERE a.club_short_name = v_hold.club_short_name
        AND a.tariff_code = 'match_strike_fixture_third'
        AND a.fixture_id IS NOT NULL
        AND NOT coalesce(a.waived, false)
    LOOP
      v_fix_n := public.match_schedule_fixture_strike_count(v_third.fixture_id, v_hold.club_short_name);
      IF v_fix_n >= 3 THEN
        CONTINUE;
      END IF;

      FOR v_fine IN
        SELECT a.id, a.amount, a.ledger_id, a.fixture_id, a.tariff_code, a.applied_at
        FROM public.competition_fine_applied a
        WHERE a.club_short_name = v_hold.club_short_name
          AND a.fixture_id = v_third.fixture_id
          AND a.tariff_code = 'match_strike_fixture_third'
          AND NOT coalesce(a.waived, false)
      LOOP
        IF v_fine.ledger_id IS NULL THEN
          RAISE EXCEPTION 'Third-strike fine % has no ledger row', v_fine.id;
        END IF;

        SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
        INTO v_bank_n, v_bank_amt, v_bank_id
        FROM public.bank_ledger b
        WHERE b.club_ledger_id = v_fine.ledger_id;

        IF v_bank_n <> 1 OR v_bank_amt <> abs(v_fine.amount) THEN
          RAISE EXCEPTION 'Bank leg for third-strike fine % is missing', v_fine.id;
        END IF;

        PERFORM public.competition_credit_club_balance(v_hold.club_short_name, abs(v_fine.amount));

        UPDATE public.competition_fine_applied a
        SET waived = true,
            ledger_id = NULL,
            note = concat_ws(E'\n', nullif(btrim(coalesce(a.note, '')), ''), v_marker)
        WHERE a.id = v_fine.id
          AND NOT coalesce(a.waived, false);

        UPDATE public.gpsl_bank_account
        SET reserves = reserves - abs(v_fine.amount),
            updated_at = now()
        WHERE id = 1;

        DELETE FROM public.bank_ledger b
        WHERE b.id = v_bank_id
          AND b.club_ledger_id = v_fine.ledger_id;

        DELETE FROM public.competition_finance_ledger l
        WHERE l.id = v_fine.ledger_id
          AND l.club_short_name = v_hold.club_short_name;

        v_club_refund := v_club_refund + abs(v_fine.amount);
      END LOOP;

      IF EXISTS (
        SELECT 1
        FROM public.competition_fixtures f
        WHERE f.id = v_third.fixture_id
          AND f.is_forfeit
          AND f.forfeit_loser_club = v_hold.club_short_name
          AND coalesce(f.award_note, '') = 'Third strike on this fixture'
      ) THEN
        IF EXISTS (
          SELECT 1
          FROM public.competition_cup_bracket_nodes n
          JOIN public.competition_cup_bracket_nodes nxt
            ON nxt.fixture_id IS NOT NULL
           AND nxt.id <> n.id
           AND (
             nxt.home_club_short_name = n.winner_club_short_name
             OR nxt.away_club_short_name = n.winner_club_short_name
           )
          JOIN public.competition_fixtures nf ON nf.id = nxt.fixture_id
          WHERE n.fixture_id = v_third.fixture_id
            AND n.winner_club_short_name IS NOT NULL
            AND nf.status = 'played'
        ) THEN
          RAISE EXCEPTION 'Fixture % was forfeited on a third strike and the next cup tie is already played', v_third.fixture_id;
        END IF;

        UPDATE public.competition_cup_bracket_nodes n
        SET winner_club_short_name = NULL
        WHERE n.fixture_id = v_third.fixture_id
          AND n.winner_club_short_name IS NOT NULL;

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
        WHERE f.id = v_third.fixture_id
          AND f.is_forfeit
          AND f.forfeit_loser_club = v_hold.club_short_name;
      END IF;
    END LOOP;

    IF v_club_refund > 0 OR v_voided > 0 THEN
      PERFORM public.owner_inbox_send(
        'fine_applied',
        'Hold fines and strikes removed',
        'Fixture fines and season strikes from 3 December until the fixture delay was removed have been taken off. Amount returned: ₿'
          || trim(to_char(v_club_refund, '999,999,999'))
          || '. Season strikes removed: ' || v_voided::text || '.',
        v_hold.club_short_name,
        NULL, NULL, NULL, NULL, NULL,
        'finances.html',
        'ms_store_hold_refund:20261223:' || v_hold.club_short_name,
        NULL, v_season, NULL
      );
    END IF;

    v_refund_total := v_refund_total + v_club_refund;
  END LOOP;

  RAISE NOTICE 'MS Store hold refund total %', v_refund_total;
END;
$refund$;

SELECT
  h.club_short_name AS club,
  h.held_from,
  h.cleared_at,
  h.clear_source,
  (
    SELECT count(*)
    FROM public.competition_fine_applied a
    WHERE a.club_short_name = h.club_short_name
      AND a.note LIKE '%MS Store hold — refunded 2026-12-23%'
  ) AS fines_waived,
  (
    SELECT coalesce(sum(a.amount), 0)
    FROM public.competition_fine_applied a
    WHERE a.club_short_name = h.club_short_name
      AND a.note LIKE '%MS Store hold — refunded 2026-12-23%'
  ) AS amount_waived,
  (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    JOIN public."Clubs" c ON c.owner_id = os.owner_id
    WHERE c."ShortName" = h.club_short_name
      AND os.season_id = (SELECT id FROM public.competition_seasons WHERE is_current ORDER BY id DESC LIMIT 1)
  ) AS season_strikes_now,
  (
    SELECT count(*)
    FROM public.fixture_match_video_failures fail
    WHERE fail.club_short_name = h.club_short_name
      AND fail.pts_status = 'full'
  ) AS full_video_deductions_left
FROM ms_store_hold_clubs h
ORDER BY h.club_short_name;
