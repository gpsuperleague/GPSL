-- Arsenal vs Atlético Madrid, March MD30, fixture 9632.
-- Played 19 Dec 2026 14:30 UK, during the break. The March video fine does not
-- stand under the April-week rule. Run break_play_april_deadline_20261220.sql first.
--
-- Fine 5053314, ledger 3590531, ₿500,000. Failure 945. Inbox 5093346 and 5093347.
-- Refunds ₿500,000, waives the fine, removes the March failure so the suspended
-- point cannot become a full deduction, archives those inbox rows, and leaves a
-- note that the April deadline still applies if the video stays missing.
-- Does not reverse the nine pre-break video fines or the 18 Dec forfeits.
--
-- Reconstructed for the Desktop clone from the 20 Dec 2026 cloud notes.
-- The original cloud file was not on this PC. The live ledger line is already gone.
-- Safe re-run: skips once that refund is recorded.
-- Run in the Supabase SQL editor. A commit alone does not apply it.

DO $refund$
DECLARE
  v_bank_id bigint;
  v_bank_n int;
  v_bank_amt numeric;
  v_n int;
  v_bal numeric;
BEGIN
  IF public.match_video_due_gpsl_month(9632) IS DISTINCT FROM 'april' THEN
    RAISE EXCEPTION 'Fixture 9632 is not on the April deadline';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 5053314
      AND a.fixture_id = 9632
      AND a.club_short_name = 'ARS'
      AND a.waived
  ) AND NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l WHERE l.id = 3590531
  ) AND NOT EXISTS (
    SELECT 1 FROM public.fixture_match_video_failures fail WHERE fail.id = 945
  ) THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9632
      AND f.home_club_short_name = 'ARS'
      AND f.away_club_short_name = 'ATM'
      AND f.gpsl_month = 'march'
      AND f.status = 'played'
  ) THEN
    RAISE EXCEPTION 'Fixture 9632 is not the played Arsenal vs Atlético March match';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 5053314
      AND a.fixture_id = 9632
      AND a.club_short_name = 'ARS'
      AND a.tariff_code = 'match_video_missing'
      AND a.direction = 'fine'
      AND a.amount = 500000
      AND a.ledger_id = 3590531
      AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Arsenal fine 5053314 is not the open March video fine';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_finance_ledger l
    WHERE l.id = 3590531
      AND l.club_short_name = 'ARS'
      AND l.fixture_id = 9632
      AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation'
  ) THEN
    RAISE EXCEPTION 'Arsenal ledger 3590531 does not match the fine';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.fixture_match_video_failures fail
    WHERE fail.id = 945
      AND fail.fixture_id = 9632
      AND fail.club_short_name = 'ARS'
      AND fail.side = 'home'
      AND fail.pts_status = 'suspended'
  ) THEN
    RAISE EXCEPTION 'Video failure 945 is not the open Arsenal suspended point';
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
  INTO v_bank_n, v_bank_amt, v_bank_id
  FROM public.bank_ledger b
  WHERE b.club_ledger_id = 3590531;

  IF v_bank_n <> 1 OR v_bank_amt <> 500000 THEN
    RAISE EXCEPTION 'Bank leg for Arsenal ledger 3590531 is % rows totalling %', v_bank_n, v_bank_amt;
  END IF;

  SELECT f.balance
  INTO v_bal
  FROM public."Club_Finances" f
  WHERE f.club_name = 'ARS';

  IF v_bal IS NULL THEN
    RAISE EXCEPTION 'Club_Finances row missing for ARS';
  END IF;

  PERFORM public.competition_credit_club_balance('ARS', 500000);

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'April break deadline — refunded 2026-12-20'
      )
  WHERE a.id = 5053314
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Arsenal fine 5053314 was not waived';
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
    AND b.club_ledger_id = 3590531
    AND b.amount = 500000
    AND b.club_short_name = 'ARS';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Arsenal bank ledger row was not removed';
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id = 3590531
    AND l.club_short_name = 'ARS'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Arsenal club ledger row was not removed';
  END IF;

  DELETE FROM public.fixture_match_video_failures fail
  WHERE fail.id = 945
    AND fail.fixture_id = 9632
    AND fail.club_short_name = 'ARS';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Arsenal video failure 945 was not removed';
  END IF;

  UPDATE public.competition_inbox i
  SET archived_at = coalesce(i.archived_at, now()),
      read_at = coalesce(i.read_at, now())
  WHERE i.id IN (5093346, 5093347);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Arsenal inbox rows 5093346 and 5093347 were not both archived';
  END IF;

  IF (
    SELECT f.balance FROM public."Club_Finances" f WHERE f.club_name = 'ARS'
  ) IS DISTINCT FROM (v_bal + 500000) THEN
    RAISE EXCEPTION 'Arsenal balance did not rise by 500000';
  END IF;

  PERFORM public.owner_inbox_send(
    'fine_applied',
    'Match video fine removed',
    E'March MD30 — Arsenal vs Atlético Madrid\nThe ₿500,000 missing-video charge and the suspended point have been removed. This match was played in the break, so the April deadline still applies. The video is due on 10 January 2027 at 19:00 UK if it is still missing.',
    'ARS',
    NULL, 9632, NULL, NULL, NULL,
    'fixtures.html',
    'mv_fine_removed:9632:ARS',
    'april', 1, NULL
  );
END;
$refund$;

SELECT jsonb_build_object(
  'due_month', public.match_video_due_gpsl_month(9632),
  'due_at', public.match_video_due_at(9632),
  'fine_waived', (
    SELECT a.waived
    FROM public.competition_fine_applied a
    WHERE a.id = 5053314
  ),
  'ledger_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l WHERE l.id = 3590531
  ),
  'failure_gone', NOT EXISTS (
    SELECT 1 FROM public.fixture_match_video_failures fail WHERE fail.id = 945
  )
) AS result;
