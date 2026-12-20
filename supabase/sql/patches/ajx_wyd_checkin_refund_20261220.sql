-- Ajax vs Wydad AC, April MD33, fixture 9663.
-- Kick-off 14:30 UK on 20 Dec 2026. Wydad checked in. Ajax missed check-in
-- while the 2-week break month gate was still blocking Check in now.
-- Refund the ₿500,000 and take that season strike off Ajax.
-- Leave the agreed kick-off, Wydad's check-in, and the fixture itself.
-- Safe re-run. Run in the Supabase SQL editor.

DO $refund$
DECLARE
  v_fine_id bigint;
  v_ledger bigint;
  v_amount numeric;
  v_tariff text;
  v_bank_id bigint;
  v_bank_n int;
  v_bank_amt numeric;
  v_n int;
  v_strikes int;
  v_bal numeric;
  v_owner uuid := '75cefa6d-5e32-4965-95bd-2da2ab1cdacf';
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.competition_fixture_no_show_events e
    WHERE e.id = 212
      AND e.fixture_id = 9663
      AND e.club_short_name = 'AJX'
      AND coalesce(e.ease_in_void, false)
  ) AND EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.fixture_id = 9663
      AND a.club_short_name = 'AJX'
      AND a.waived
      AND a.note LIKE '%Break check-in gate — refunded 2026-12-20%'
  ) THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9663
      AND f.home_club_short_name = 'AJX'
      AND f.away_club_short_name = 'WYD'
      AND f.status = 'scheduled'
      AND f.gpsl_month = 'april'
      AND f.matchday = 33
      AND NOT coalesce(f.is_forfeit, false)
  ) THEN
    RAISE EXCEPTION 'Fixture 9663 is not the open Ajax vs Wydad April MD33 match';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixture_schedule s
    WHERE s.fixture_id = 9663
      AND s.status = 'agreed'
      AND s.agreed_kickoff_at = '2026-12-20 14:30:00+00'
  ) THEN
    RAISE EXCEPTION 'Fixture 9663 is not agreed for 14:30 UK';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = 9663 AND c.club_short_name = 'AJX'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = 9663 AND c.club_short_name = 'WYD'
  ) THEN
    RAISE EXCEPTION 'Fixture 9663 check-in state is not Wydad in, Ajax out';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixture_no_show_events e
    WHERE e.id = 212
      AND e.fixture_id = 9663
      AND e.club_short_name = 'AJX'
      AND e.kickoff_at = '2026-12-20 14:30:00+00'
      AND e.action = 'fine'
      AND NOT coalesce(e.both_miss, false)
      AND NOT coalesce(e.ease_in_void, false)
  ) THEN
    RAISE EXCEPTION 'No-show event 212 is not the open Ajax miss on 9663';
  END IF;

  SELECT a.id, a.ledger_id, a.amount, a.tariff_code
  INTO v_fine_id, v_ledger, v_amount, v_tariff
  FROM public.competition_fine_applied a
  WHERE a.fixture_id = 9663
    AND a.club_short_name = 'AJX'
    AND a.direction = 'fine'
    AND a.tariff_code IN ('match_strike', 'match_no_show_1')
    AND NOT coalesce(a.waived, false)
  ORDER BY a.id DESC
  LIMIT 1;

  IF v_fine_id IS NULL THEN
    RAISE EXCEPTION 'No open Ajax missed check-in fine on fixture 9663';
  END IF;

  IF v_amount IS DISTINCT FROM 500000 THEN
    RAISE EXCEPTION 'Unexpected Ajax fine amount %', v_amount;
  END IF;

  IF (
    SELECT count(*)
    FROM public.competition_fine_applied a
    WHERE a.fixture_id = 9663
      AND a.club_short_name = 'AJX'
      AND NOT coalesce(a.waived, false)
  ) <> 1 THEN
    RAISE EXCEPTION 'Fixture 9663 has unexpected open Ajax fines';
  END IF;

  IF v_ledger IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.competition_finance_ledger l
    WHERE l.id = v_ledger
      AND l.club_short_name = 'AJX'
      AND l.fixture_id = 9663
      AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation'
  ) THEN
    RAISE EXCEPTION 'Ajax ledger row for fixture 9663 does not match the fine';
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
  INTO v_bank_n, v_bank_amt, v_bank_id
  FROM public.bank_ledger b
  WHERE b.club_ledger_id = v_ledger;

  IF v_bank_n <> 1 OR v_bank_amt <> 500000 THEN
    RAISE EXCEPTION 'Bank leg for Ajax ledger % is % rows totalling %', v_ledger, v_bank_n, v_bank_amt;
  END IF;

  SELECT os.strike_count
  INTO v_strikes
  FROM public.competition_owner_season_strikes os
  WHERE os.season_id = 1
    AND os.owner_id = v_owner;

  IF v_strikes IS NULL OR v_strikes < 1 THEN
    RAISE EXCEPTION 'Ajax season strikes are not available to reduce';
  END IF;

  SELECT f.balance
  INTO v_bal
  FROM public."Club_Finances" f
  WHERE f.club_name = 'AJX';

  IF v_bal IS NULL THEN
    RAISE EXCEPTION 'Club_Finances row missing for AJX';
  END IF;

  PERFORM public.competition_credit_club_balance('AJX', 500000);

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'Break check-in gate — refunded 2026-12-20'
      )
  WHERE a.id = v_fine_id
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Ajax fine % was not waived', v_fine_id;
  END IF;

  UPDATE public.gpsl_bank_account
  SET reserves = reserves - 500000,
      updated_at = now()
  WHERE id = 1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Bank reserves were not reduced';
  END IF;

  DELETE FROM public.bank_ledger b
  WHERE b.id = v_bank_id
    AND b.club_ledger_id = v_ledger
    AND b.amount = 500000
    AND b.club_short_name = 'AJX';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Ajax bank ledger row was not removed';
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id = v_ledger
    AND l.club_short_name = 'AJX'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Ajax club ledger row was not removed';
  END IF;

  UPDATE public.competition_fixture_no_show_events e
  SET ease_in_void = true
  WHERE e.id = 212
    AND e.fixture_id = 9663
    AND e.club_short_name = 'AJX'
    AND NOT coalesce(e.ease_in_void, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Ajax no-show event 212 was not voided';
  END IF;

  UPDATE public.competition_owner_season_strikes os
  SET strike_count = os.strike_count - 1,
      updated_at = now()
  WHERE os.season_id = 1
    AND os.owner_id = v_owner
    AND os.strike_count = v_strikes;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Ajax season strike was not reduced';
  END IF;

  UPDATE public.competition_fixture_schedule s
  SET no_show_club_short_name = NULL,
      no_show_kickoff_at = NULL,
      updated_at = now()
  WHERE s.fixture_id = 9663
    AND s.no_show_club_short_name = 'AJX';

  IF (
    SELECT f.balance FROM public."Club_Finances" f WHERE f.club_name = 'AJX'
  ) IS DISTINCT FROM (v_bal + 500000) THEN
    RAISE EXCEPTION 'Ajax balance did not rise by 500000';
  END IF;

  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Check-in fine removed',
    E'April MD33 — Ajax vs Wydad AC\nThe ₿500,000 missed check-in charge and season strike have been removed. Check-in was blocked during the 2-week break.',
    'AJX',
    NULL, 9663, NULL, NULL, NULL,
    'fixture_schedule.html?fixture=9663',
    'fine_removed:9663:AJX',
    'april', 1, NULL
  );
END;
$refund$;

SELECT jsonb_build_object(
  'fine', (
    SELECT jsonb_build_object(
      'id', a.id,
      'tariff', a.tariff_code,
      'amount', a.amount,
      'waived', a.waived,
      'note', a.note
    )
    FROM public.competition_fine_applied a
    WHERE a.fixture_id = 9663
      AND a.club_short_name = 'AJX'
    ORDER BY a.id DESC
    LIMIT 1
  ),
  'no_show_void', (
    SELECT e.ease_in_void
    FROM public.competition_fixture_no_show_events e
    WHERE e.id = 212
  ),
  'ajax_strikes', (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = 1
      AND os.owner_id = '75cefa6d-5e32-4965-95bd-2da2ab1cdacf'
  ),
  'ajax_balance', (
    SELECT f.balance FROM public."Club_Finances" f WHERE f.club_name = 'AJX'
  ),
  'wydad_still_in', EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = 9663 AND c.club_short_name = 'WYD'
  )
) AS result;
