-- Tigres vs Wydad, Championship A March MD28, fixture 9617.
-- Remove Wydad's three missed check-in strikes on this fixture, the
-- season-strike #15 charge that landed with the first of them, and the
-- third-strike charge. Cash back: ₿3,500,000. Season strikes 17 → 14.
-- The 3–0 forfeit stays. Tigres has no fine on this fixture.
-- Safe re-run. Run in the Supabase SQL editor.

DO $refund$
DECLARE
  v_owner uuid := '5b252728-5818-441d-8919-cfe3ab42d67c';
  v_marker text := 'Wydad vs Tigres MD28 — fines and strikes removed 2026-12-29';
  v_fine record;
  v_bank_id bigint;
  v_bank_n int;
  v_bank_amt numeric;
  v_n int;
  v_strikes int;
  v_bal numeric;
  v_refund numeric := 0;
BEGIN
  IF (
    SELECT count(*)
    FROM public.competition_fine_applied a
    WHERE a.id IN (4694640, 4694641, 5053321, 5053322, 5053323)
      AND a.club_short_name = 'WYD'
      AND a.fixture_id = 9617
      AND a.waived
      AND a.note LIKE '%' || v_marker || '%'
  ) = 5 THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9617
      AND f.home_club_short_name = 'TIG'
      AND f.away_club_short_name = 'WYD'
      AND f.status = 'played'
      AND f.is_forfeit
      AND f.home_goals = 3
      AND f.away_goals = 0
      AND f.gpsl_month = 'march'
      AND f.matchday = 28
      AND f.award_note = 'Third strike on this fixture'
  ) THEN
    RAISE EXCEPTION 'Fixture 9617 is not the Wydad 3–0 forfeit to Tigres';
  END IF;

  IF (
    SELECT count(*)
    FROM public.competition_fixture_no_show_events e
    WHERE e.fixture_id = 9617
      AND e.club_short_name = 'WYD'
      AND e.id IN (199, 230, 232)
      AND NOT coalesce(e.ease_in_void, false)
  ) <> 3 THEN
    RAISE EXCEPTION 'Wydad no-show events on 9617 are not the three open misses';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.fixture_id = 9617
      AND a.club_short_name = 'WYD'
      AND NOT coalesce(a.waived, false)
      AND a.id NOT IN (4694640, 4694641, 5053321, 5053322, 5053323)
  ) THEN
    RAISE EXCEPTION 'Fixture 9617 has an unexpected open Wydad fine';
  END IF;

  SELECT os.strike_count INTO v_strikes
  FROM public.competition_owner_season_strikes os
  WHERE os.season_id = 1
    AND os.owner_id = v_owner;

  IF v_strikes IS DISTINCT FROM 17 THEN
    RAISE EXCEPTION 'Wydad season strikes are %, not 17', v_strikes;
  END IF;

  SELECT f.balance INTO v_bal
  FROM public."Club_Finances" f
  WHERE f.club_name = 'WYD';

  IF v_bal IS NULL THEN
    RAISE EXCEPTION 'Club_Finances row missing for WYD';
  END IF;

  IF (SELECT count(*) FROM public.gpsl_bank_account) <> 1 THEN
    RAISE EXCEPTION 'Expected one bank account';
  END IF;

  FOR v_fine IN
    SELECT *
    FROM (
      VALUES
        (4694640::bigint, 3178076::bigint, 500000::numeric, 'match_strike', 'Missed check-in'),
        (4694641::bigint, 3178077::bigint, 1000000::numeric, 'match_strike_season_fifth', 'Season strike #15'),
        (5053321::bigint, 3590586::bigint, 500000::numeric, 'match_strike', 'Missed check-in'),
        (5053322::bigint, 3590590::bigint, 500000::numeric, 'match_strike', 'Missed check-in'),
        (5053323::bigint, 3590591::bigint, 1000000::numeric, 'match_strike_fixture_third', 'Third strike on this fixture')
    ) AS expected(fine_id, ledger_id, amount, tariff_code, note)
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.competition_fine_applied a
      WHERE a.id = v_fine.fine_id
        AND a.club_short_name = 'WYD'
        AND a.fixture_id = 9617
        AND a.direction = 'fine'
        AND a.tariff_code = v_fine.tariff_code
        AND a.amount = v_fine.amount
        AND a.ledger_id = v_fine.ledger_id
        AND a.note = v_fine.note
        AND NOT coalesce(a.waived, false)
    ) THEN
      RAISE EXCEPTION 'Fine % is not the expected open Wydad charge', v_fine.fine_id;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.competition_finance_ledger l
      WHERE l.id = v_fine.ledger_id
        AND l.club_short_name = 'WYD'
        AND l.fixture_id = 9617
        AND l.amount = -v_fine.amount
        AND l.entry_type = 'gov_fine_compensation'
    ) THEN
      RAISE EXCEPTION 'Ledger % does not match fine %', v_fine.ledger_id, v_fine.fine_id;
    END IF;

    SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
    INTO v_bank_n, v_bank_amt, v_bank_id
    FROM public.bank_ledger b
    WHERE b.club_ledger_id = v_fine.ledger_id;

    IF v_bank_n <> 1 OR v_bank_amt <> v_fine.amount THEN
      RAISE EXCEPTION 'Bank leg for ledger % is % rows totalling %', v_fine.ledger_id, v_bank_n, v_bank_amt;
    END IF;

    PERFORM public.competition_credit_club_balance('WYD', v_fine.amount);

    UPDATE public.competition_fine_applied a
    SET waived = true,
        ledger_id = NULL,
        note = concat_ws(E'\n', nullif(btrim(coalesce(a.note, '')), ''), v_marker)
    WHERE a.id = v_fine.fine_id
      AND NOT coalesce(a.waived, false);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'Fine % was not waived', v_fine.fine_id;
    END IF;

    UPDATE public.gpsl_bank_account
    SET reserves = reserves - v_fine.amount,
        updated_at = now()
    WHERE id = 1;

    DELETE FROM public.bank_ledger b
    WHERE b.id = v_bank_id
      AND b.club_ledger_id = v_fine.ledger_id
      AND b.amount = v_fine.amount
      AND b.club_short_name = 'WYD';
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'Bank ledger row for fine % was not removed', v_fine.fine_id;
    END IF;

    DELETE FROM public.competition_finance_ledger l
    WHERE l.id = v_fine.ledger_id
      AND l.club_short_name = 'WYD'
      AND l.amount = -v_fine.amount;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'Club ledger row % was not removed', v_fine.ledger_id;
    END IF;

    v_refund := v_refund + v_fine.amount;
  END LOOP;

  IF v_refund <> 3500000 THEN
    RAISE EXCEPTION 'Refund total was %, not 3500000', v_refund;
  END IF;

  UPDATE public.competition_fixture_no_show_events e
  SET ease_in_void = true
  WHERE e.fixture_id = 9617
    AND e.club_short_name = 'WYD'
    AND e.id IN (199, 230, 232)
    AND NOT coalesce(e.ease_in_void, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'Wydad no-show events voided: %', v_n;
  END IF;

  UPDATE public.competition_owner_season_strikes os
  SET strike_count = os.strike_count - 3,
      updated_at = now()
  WHERE os.season_id = 1
    AND os.owner_id = v_owner
    AND os.strike_count = 17;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Wydad season strikes were not reduced';
  END IF;

  IF (
    SELECT f.balance FROM public."Club_Finances" f WHERE f.club_name = 'WYD'
  ) IS DISTINCT FROM (v_bal + 3500000) THEN
    RAISE EXCEPTION 'Wydad balance did not rise by 3500000';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9617
      AND f.status = 'played'
      AND f.is_forfeit
      AND f.home_goals = 3
      AND f.away_goals = 0
  ) THEN
    RAISE EXCEPTION 'Fixture 9617 forfeit changed during the refund';
  END IF;

  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Tigres match fines removed',
    E'March MD28 — Tigres UANL vs Wydad AC\nThe three missed check-in charges, the season-strike #15 charge, and the third-strike charge have been removed. Amount returned: ₿3,500,000. Season strikes removed: 3. The 3–0 forfeit stays.',
    'WYD',
    NULL, 9617, NULL, NULL, NULL,
    'fixture_schedule.html?fixture=9617',
    'wyd-tig-9617-refund-20261229',
    'march', 1, NULL
  );
END;
$refund$;

SELECT jsonb_build_object(
  'fines', (
    SELECT jsonb_agg(jsonb_build_object(
      'id', a.id,
      'tariff', a.tariff_code,
      'amount', a.amount,
      'waived', a.waived,
      'note', a.note
    ) ORDER BY a.id)
    FROM public.competition_fine_applied a
    WHERE a.id IN (4694640, 4694641, 5053321, 5053322, 5053323)
  ),
  'noshows_still_counting', (
    SELECT count(*)
    FROM public.competition_fixture_no_show_events e
    WHERE e.fixture_id = 9617
      AND e.club_short_name = 'WYD'
      AND NOT coalesce(e.ease_in_void, false)
  ),
  'wydad_strikes', (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = 1
      AND os.owner_id = '5b252728-5818-441d-8919-cfe3ab42d67c'
  ),
  'wydad_balance', (
    SELECT f.balance FROM public."Club_Finances" f WHERE f.club_name = 'WYD'
  ),
  'forfeit_still_there', (
    SELECT f.is_forfeit AND f.home_goals = 3 AND f.away_goals = 0
    FROM public.competition_fixtures f
    WHERE f.id = 9617
  )
) AS result;
