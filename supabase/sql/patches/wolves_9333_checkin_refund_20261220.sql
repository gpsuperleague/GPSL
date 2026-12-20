-- Barcelona vs Wolves, May fixture 9333.
-- Wolves missed check-in while holiday-early play was blocked because no GPSL
-- month was active during the break. Run holiday_early_during_break_20261220.sql first.
--
-- No-show 217, ledger 3590538, ₿500,000, Wolves only. Barcelona’s check-in stays.
-- Refunds the fine, removes the season strike only if this charge left the count at 1,
-- and voids the no-show so the closed window does not charge again.
--
-- Reconstructed for the Desktop clone from the 20 Dec 2026 cloud notes.
-- The original cloud file was not on this PC. The live refund is already recorded.
-- Safe re-run: skips once that refund is recorded.
-- Run in the Supabase SQL editor. A commit alone does not apply it.

DO $refund$
DECLARE
  v_fine_id bigint;
  v_amount numeric;
  v_bank_id bigint;
  v_bank_n int;
  v_bank_amt numeric;
  v_n int;
  v_strikes int;
  v_bal numeric;
  v_owner uuid := '3d87b7c0-5bea-4721-8545-bc2384c94026';
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.competition_fixture_no_show_events e
    WHERE e.id = 217
      AND e.fixture_id = 9333
      AND e.club_short_name = 'WOL'
      AND coalesce(e.ease_in_void, false)
  ) AND NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l WHERE l.id = 3590538
  ) AND EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.fixture_id = 9333
      AND a.club_short_name = 'WOL'
      AND a.waived
  ) THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9333
      AND f.home_club_short_name = 'BAR'
      AND f.away_club_short_name = 'WOL'
      AND f.status = 'scheduled'
      AND f.gpsl_month = 'may'
      AND NOT coalesce(f.is_forfeit, false)
  ) THEN
    RAISE EXCEPTION 'Fixture 9333 is not the open Barcelona vs Wolves May match';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = 9333 AND c.club_short_name = 'BAR'
  ) OR EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = 9333 AND c.club_short_name = 'WOL'
  ) THEN
    RAISE EXCEPTION 'Fixture 9333 check-in state is not Barcelona in, Wolves out';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixture_no_show_events e
    WHERE e.id = 217
      AND e.fixture_id = 9333
      AND e.club_short_name = 'WOL'
      AND e.action = 'fine'
      AND NOT coalesce(e.both_miss, false)
      AND NOT coalesce(e.ease_in_void, false)
  ) THEN
    RAISE EXCEPTION 'No-show event 217 is not the open Wolves miss on 9333';
  END IF;

  SELECT a.id, a.amount
  INTO v_fine_id, v_amount
  FROM public.competition_fine_applied a
  WHERE a.fixture_id = 9333
    AND a.club_short_name = 'WOL'
    AND a.direction = 'fine'
    AND a.ledger_id = 3590538
    AND a.tariff_code IN ('match_strike', 'match_no_show_1')
    AND NOT coalesce(a.waived, false)
  ORDER BY a.id DESC
  LIMIT 1;

  IF v_fine_id IS NULL THEN
    RAISE EXCEPTION 'No open Wolves missed check-in fine on fixture 9333';
  END IF;

  IF v_amount IS DISTINCT FROM 500000 THEN
    RAISE EXCEPTION 'Unexpected Wolves fine amount %', v_amount;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_finance_ledger l
    WHERE l.id = 3590538
      AND l.club_short_name = 'WOL'
      AND l.fixture_id = 9333
      AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation'
  ) THEN
    RAISE EXCEPTION 'Wolves ledger 3590538 does not match the fine';
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
  INTO v_bank_n, v_bank_amt, v_bank_id
  FROM public.bank_ledger b
  WHERE b.club_ledger_id = 3590538;

  IF v_bank_n <> 1 OR v_bank_amt <> 500000 THEN
    RAISE EXCEPTION 'Bank leg for Wolves ledger 3590538 is % rows totalling %', v_bank_n, v_bank_amt;
  END IF;

  SELECT os.strike_count
  INTO v_strikes
  FROM public.competition_owner_season_strikes os
  WHERE os.season_id = 1
    AND os.owner_id = v_owner;

  SELECT f.balance
  INTO v_bal
  FROM public."Club_Finances" f
  WHERE f.club_name = 'WOL';

  IF v_bal IS NULL THEN
    RAISE EXCEPTION 'Club_Finances row missing for WOL';
  END IF;

  PERFORM public.competition_credit_club_balance('WOL', 500000);

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'Holiday-early break gate — refunded 2026-12-20'
      )
  WHERE a.id = v_fine_id
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Wolves fine % was not waived', v_fine_id;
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
    AND b.club_ledger_id = 3590538
    AND b.amount = 500000
    AND b.club_short_name = 'WOL';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Wolves bank ledger row was not removed';
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id = 3590538
    AND l.club_short_name = 'WOL'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Wolves club ledger row was not removed';
  END IF;

  UPDATE public.competition_fixture_no_show_events e
  SET ease_in_void = true
  WHERE e.id = 217
    AND e.fixture_id = 9333
    AND e.club_short_name = 'WOL'
    AND NOT coalesce(e.ease_in_void, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Wolves no-show event 217 was not voided';
  END IF;

  IF v_strikes = 1 THEN
    UPDATE public.competition_owner_season_strikes os
    SET strike_count = 0,
        updated_at = now()
    WHERE os.season_id = 1
      AND os.owner_id = v_owner
      AND os.strike_count = 1;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'Wolves season strike was not reduced';
    END IF;
  END IF;

  UPDATE public.competition_fixture_schedule s
  SET no_show_club_short_name = NULL,
      no_show_kickoff_at = NULL,
      updated_at = now()
  WHERE s.fixture_id = 9333
    AND s.no_show_club_short_name = 'WOL';

  IF (
    SELECT f.balance FROM public."Club_Finances" f WHERE f.club_name = 'WOL'
  ) IS DISTINCT FROM (v_bal + 500000) THEN
    RAISE EXCEPTION 'Wolves balance did not rise by 500000';
  END IF;

  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Check-in fine removed',
    E'May — Barcelona vs Wolves\nThe ₿500,000 missed check-in charge has been removed. Holiday early play was blocked during the break. Barcelona’s check-in stays. Agree a new time before Check in now can show again.',
    'WOL',
    NULL, 9333, NULL, NULL, NULL,
    'fixture_schedule.html?fixture=9333',
    'fine_removed:9333:WOL',
    'may', 1, NULL
  );
END;
$refund$;

SELECT jsonb_build_object(
  'holiday_early', public.match_schedule_fixture_is_holiday_early(9333),
  'may_play', public.match_schedule_fixture_may_play(9333),
  'ledger_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l WHERE l.id = 3590538
  ),
  'no_show_void', (
    SELECT e.ease_in_void
    FROM public.competition_fixture_no_show_events e
    WHERE e.id = 217
  ),
  'barcelona_still_in', EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = 9333 AND c.club_short_name = 'BAR'
  )
) AS result;
