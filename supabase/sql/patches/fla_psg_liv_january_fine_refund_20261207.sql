-- Flamengo: refund unfair January fines on
--   9531 PSG vs FLA (MD20) — missed check-in + result late
--   9553 LIV vs FLA (MD22) — result late
-- Context: PSG holiday overlapped the January corridor (holiday_impacted=true)
-- but KO was 26 Nov (day before holiday start); result deadline tick ignores holidays.
-- Liverpool MD22 never played (home no-show / no proposal). No active FLA video fines
-- on these two fixtures (older Aug video fines already waived).
-- Safe re-run.

DO $refund$
DECLARE
  v_n int;
  v_bal numeric;
  v_reserves numeric;
BEGIN
  IF (
    SELECT count(*) FROM public.competition_fine_applied a
    WHERE a.id IN (3271558, 4108327, 4108329)
      AND a.waived
      AND a.note LIKE '%Admin refund 2026-12-07%'
  ) = 3 THEN
    RETURN;
  END IF;

  -- Missed check-in, PSG vs FLA
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_fine_applied a
    WHERE a.id = 3271558 AND a.club_short_name = 'FLA' AND a.fixture_id = 9531
      AND a.tariff_code = 'match_strike' AND a.amount = 500000
      AND a.ledger_id = 1534116 AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Fine 3271558 is not the expected FLA missed check-in';
  END IF;

  -- Result late, PSG vs FLA
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_fine_applied a
    WHERE a.id = 4108327 AND a.club_short_name = 'FLA' AND a.fixture_id = 9531
      AND a.tariff_code = 'match_result_late' AND a.amount = 500000
      AND a.ledger_id = 2505755 AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Fine 4108327 is not the expected FLA result late on 9531';
  END IF;

  -- Result late, LIV vs FLA
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_fine_applied a
    WHERE a.id = 4108329 AND a.club_short_name = 'FLA' AND a.fixture_id = 9553
      AND a.tariff_code = 'match_result_late' AND a.amount = 500000
      AND a.ledger_id = 2505757 AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Fine 4108329 is not the expected FLA result late on 9553';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l
    WHERE l.id = 1534116 AND l.club_short_name = 'FLA' AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation' AND l.fixture_id = 9531
  ) THEN RAISE EXCEPTION 'Ledger 1534116 mismatch'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l
    WHERE l.id = 2505755 AND l.club_short_name = 'FLA' AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation' AND l.fixture_id = 9531
  ) THEN RAISE EXCEPTION 'Ledger 2505755 mismatch'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l
    WHERE l.id = 2505757 AND l.club_short_name = 'FLA' AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation' AND l.fixture_id = 9553
  ) THEN RAISE EXCEPTION 'Ledger 2505757 mismatch'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.bank_ledger b
    WHERE b.id = 1499624 AND b.club_ledger_id = 1534116 AND b.amount = 500000 AND b.club_short_name = 'FLA'
  ) THEN RAISE EXCEPTION 'Bank 1499624 mismatch'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.bank_ledger b
    WHERE b.id = 2470741 AND b.club_ledger_id = 2505755 AND b.amount = 500000 AND b.club_short_name = 'FLA'
  ) THEN RAISE EXCEPTION 'Bank 2470741 mismatch'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.bank_ledger b
    WHERE b.id = 2470743 AND b.club_ledger_id = 2505757 AND b.amount = 500000 AND b.club_short_name = 'FLA'
  ) THEN RAISE EXCEPTION 'Bank 2470743 mismatch'; END IF;

  SELECT f.balance INTO v_bal FROM public."Club_Finances" f WHERE upper(f.club_name) = 'FLA';
  IF v_bal IS NULL THEN RAISE EXCEPTION 'FLA balance missing'; END IF;

  SELECT a.reserves INTO v_reserves FROM public.gpsl_bank_account a WHERE a.id = 1;
  IF v_reserves IS NULL OR v_reserves < 1500000 THEN
    RAISE EXCEPTION 'Bank reserves too low to refund';
  END IF;

  IF (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    WHERE os.season_id = 1 AND os.owner_id = 'bd45d2d7-fa99-4315-b266-1980d3add091'
  ) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'FLA season strikes were not 1';
  END IF;

  PERFORM public.competition_credit_club_balance('FLA', 1500000);

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'Admin refund 2026-12-07 — PSG holiday corridor / unplayed January fixtures'
      )
  WHERE a.id IN (3271558, 4108327, 4108329)
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 3 THEN RAISE EXCEPTION 'Expected 3 fines waived, got %', v_n; END IF;

  UPDATE public.gpsl_bank_account
  SET reserves = reserves - 1500000, updated_at = now()
  WHERE id = 1 AND reserves = v_reserves;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'Bank reserves not reduced'; END IF;

  DELETE FROM public.bank_ledger b
  WHERE b.id IN (1499624, 2470741, 2470743)
    AND b.club_short_name = 'FLA'
    AND b.amount = 500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 3 THEN RAISE EXCEPTION 'Bank ledger rows not removed (% )', v_n; END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id IN (1534116, 2505755, 2505757)
    AND l.club_short_name = 'FLA'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 3 THEN RAISE EXCEPTION 'Club ledger rows not removed (% )', v_n; END IF;

  UPDATE public.competition_owner_season_strikes os
  SET strike_count = 0, updated_at = now()
  WHERE os.season_id = 1
    AND os.owner_id = 'bd45d2d7-fa99-4315-b266-1980d3add091'
    AND os.strike_count = 1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN RAISE EXCEPTION 'Season strike not cleared'; END IF;

  IF (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'FLA'
  ) IS DISTINCT FROM (v_bal + 1500000) THEN
    RAISE EXCEPTION 'FLA balance after refund unexpected';
  END IF;
END;
$refund$;

SELECT jsonb_build_object(
  'waived', (
    SELECT jsonb_agg(jsonb_build_object('id', a.id, 'tariff', a.tariff_code, 'fixture', a.fixture_id, 'waived', a.waived)
      ORDER BY a.id)
    FROM public.competition_fine_applied a
    WHERE a.id IN (3271558, 4108327, 4108329)
  ),
  'ledgers_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l
    WHERE l.id IN (1534116, 2505755, 2505757)
  ),
  'banks_gone', NOT EXISTS (
    SELECT 1 FROM public.bank_ledger b
    WHERE b.id IN (1499624, 2470741, 2470743)
  ),
  'balance', (SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'FLA'),
  'strikes', (
    SELECT os.strike_count FROM public.competition_owner_season_strikes os
    WHERE os.season_id = 1 AND os.owner_id = 'bd45d2d7-fa99-4315-b266-1980d3add091'
  )
) AS result;
