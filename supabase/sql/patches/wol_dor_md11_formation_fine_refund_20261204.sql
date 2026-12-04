-- WOL vs DOR, Superleague MD11 (fixture 9061).
-- Illegal-formation fine on the October 3-3. The match is GPSL October,
-- before fines switched on. Refund ₿2,500,000. The 2-1 replay stays.
-- Jubilo's report reward is left alone.

DO $refund$
DECLARE
  v_n int;
  v_bank numeric;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 2438321
      AND a.waived
      AND a.note LIKE '%October match, before fines — refunded 2026-12-04%'
  ) THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 2438321
      AND a.club_short_name = 'WOL'
      AND a.fixture_id = 9061
      AND a.tariff_code = 'tacticsillegalformation'
      AND a.direction = 'fine'
      AND a.amount = 2500000
      AND a.ledger_id = 569762
      AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Fine 2438321 is not the expected Wolves formation fine';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_finance_ledger l
    WHERE l.id = 569762
      AND l.club_short_name = 'WOL'
      AND l.fixture_id = 9061
      AND l.amount = -2500000
      AND l.entry_type = 'gov_fine_compensation'
  ) THEN
    RAISE EXCEPTION 'Ledger 569762 does not match the fine';
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0)
  INTO v_n, v_bank
  FROM public.bank_ledger b
  WHERE b.club_ledger_id = 569762;

  IF v_n <> 1 OR v_bank <> 2500000 THEN
    RAISE EXCEPTION 'Bank leg for 569762 is % rows totalling %', v_n, v_bank;
  END IF;

  IF (SELECT count(*) FROM public.gpsl_bank_account) <> 1 THEN
    RAISE EXCEPTION 'Expected one bank account';
  END IF;

  IF (
    SELECT f.balance
    FROM public."Club_Finances" f
    WHERE upper(f.club_name) = 'WOL'
  ) IS DISTINCT FROM 24406403.5 THEN
    RAISE EXCEPTION 'Wolves balance was not 24406403.5';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9061
      AND f.status = 'played'
      AND f.home_club_short_name = 'DOR'
      AND f.away_club_short_name = 'WOL'
      AND f.home_goals = 2
      AND f.away_goals = 1
  ) THEN
    RAISE EXCEPTION 'Fixture 9061 is not the played 2-1';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.match_video_breach_reports r
    WHERE r.id = 6
      AND r.fixture_id = 9061
      AND r.accused_club_short_name = 'WOL'
      AND r.status = 'approved'
      AND r.fine_applied_id = 2438321
      AND r.fine_ledger_id = 569762
      AND r.reward_ledger_id = 476
  ) THEN
    RAISE EXCEPTION 'Report 6 is not the expected upheld Wolves report';
  END IF;

  PERFORM public.competition_credit_club_balance('WOL', 2500000);

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'October match, before fines — refunded 2026-12-04'
      )
  WHERE a.id = 2438321
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Fine 2438321 was not waived';
  END IF;

  UPDATE public.match_video_breach_reports r
  SET fine_ledger_id = NULL
  WHERE r.id = 6
    AND r.fine_ledger_id = 569762
    AND r.reward_ledger_id = 476;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Report ledger link was not cleared';
  END IF;

  UPDATE public.gpsl_bank_account
  SET reserves = reserves - 2500000,
      updated_at = now()
  WHERE id = 1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Bank reserves were not reduced';
  END IF;

  DELETE FROM public.bank_ledger b
  WHERE b.id = 536153
    AND b.club_ledger_id = 569762
    AND b.amount = 2500000
    AND b.club_short_name = 'WOL';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Bank ledger row was not removed';
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id = 569762
    AND l.club_short_name = 'WOL'
    AND l.amount = -2500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Club ledger row was not removed';
  END IF;
END;
$refund$;

SELECT jsonb_build_object(
  'fine_waived', (SELECT a.waived FROM public.competition_fine_applied a WHERE a.id = 2438321),
  'fine_note', (SELECT a.note FROM public.competition_fine_applied a WHERE a.id = 2438321),
  'ledger_gone', NOT EXISTS (SELECT 1 FROM public.competition_finance_ledger l WHERE l.id = 569762),
  'bank_gone', NOT EXISTS (SELECT 1 FROM public.bank_ledger b WHERE b.club_ledger_id = 569762),
  'balance', (SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'WOL'),
  'score', (
    SELECT f.home_goals || '-' || f.away_goals
    FROM public.competition_fixtures f
    WHERE f.id = 9061
  ),
  'report_status', (SELECT r.status FROM public.match_video_breach_reports r WHERE r.id = 6),
  'reward_kept', (SELECT r.reward_ledger_id FROM public.match_video_breach_reports r WHERE r.id = 6)
) AS result;
