-- ACM December MD18 vs Platense and MD19 vs Santos.
-- No Discord file, but the match video URL was saved on the matchday checklist.
-- Refund ₿500,000 each, give back the league point, and clear the missing-video strike.
-- Keep the failure row so the video job does not charge them again.
-- The Crvena zvezda −9 (third strike, failure 895) stays.

DO $refund$
DECLARE
  v_n int;
  v_bank numeric;
BEGIN
  IF (
    SELECT count(*)
    FROM public.competition_fine_applied a
    WHERE a.id IN (3526774, 3526775)
      AND a.waived
      AND a.note LIKE '%Checklist video link — refunded 2026-12-04%'
  ) = 2 THEN
    RETURN;
  END IF;

  IF (
    SELECT count(*)
    FROM public.competition_fine_applied a
    WHERE a.id IN (3526774, 3526775)
      AND a.club_short_name = 'ACM'
      AND a.tariff_code = 'match_video_missing'
      AND a.direction = 'fine'
      AND a.amount = 500000
      AND NOT coalesce(a.waived, false)
      AND (
        (a.id = 3526774 AND a.fixture_id = 9142 AND a.ledger_id = 1825689)
        OR (a.id = 3526775 AND a.fixture_id = 9131 AND a.ledger_id = 1825690)
      )
  ) <> 2 THEN
    RAISE EXCEPTION 'The two Milan missing-video fines are not the expected rows';
  END IF;

  IF (
    SELECT count(*)
    FROM public.competition_finance_ledger l
    WHERE l.id IN (1825689, 1825690)
      AND l.club_short_name = 'ACM'
      AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation'
  ) <> 2 THEN
    RAISE EXCEPTION 'Milan video ledgers do not match';
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0)
  INTO v_n, v_bank
  FROM public.bank_ledger b
  WHERE b.club_ledger_id IN (1825689, 1825690)
    AND b.club_short_name = 'ACM';

  IF v_n <> 2 OR v_bank <> 1000000 THEN
    RAISE EXCEPTION 'Bank legs are % rows totalling %', v_n, v_bank;
  END IF;

  IF (SELECT count(*) FROM public.gpsl_bank_account) <> 1 THEN
    RAISE EXCEPTION 'Expected one bank account';
  END IF;

  IF (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'ACM'
  ) IS DISTINCT FROM -8601638 THEN
    RAISE EXCEPTION 'Milan balance was not -8601638';
  END IF;

  IF (
    SELECT count(*)
    FROM public.fixture_match_video_failures fail
    JOIN public.fixture_video_link_drafts d
      ON d.fixture_id = fail.fixture_id AND d.club_short_name = 'ACM'
    WHERE fail.id IN (909, 910)
      AND fail.club_short_name = 'ACM'
      AND fail.pts_status = 'full'
      AND (
        (fail.id = 909 AND fail.fixture_id = 9142 AND fail.pts_adjustment_id = 475 AND fail.fine_applied_id = 3526774)
        OR (fail.id = 910 AND fail.fixture_id = 9131 AND fail.pts_adjustment_id = 476 AND fail.fine_applied_id = 3526775)
      )
      AND d.video_url IS NOT NULL
  ) <> 2 THEN
    RAISE EXCEPTION 'Checklist strikes are not the two expected full rows';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.fixture_match_videos v
    WHERE v.fixture_id IN (9131, 9142) AND v.club_short_name = 'ACM'
  ) THEN
    RAISE EXCEPTION 'A Discord video is now on one of these ties';
  END IF;

  IF (
    SELECT e.third_failure_id
    FROM public.match_video_strike_escalations e
    WHERE e.club_short_name = 'ACM' AND e.season_id = 1
  ) IS DISTINCT FROM 895 THEN
    RAISE EXCEPTION 'The −9 strike is not still the Crvena zvezda failure';
  END IF;

  IF (
    SELECT count(*)
    FROM public.fixture_match_video_failures
    WHERE club_short_name = 'ACM' AND pts_status = 'full'
  ) IS DISTINCT FROM 7 THEN
    RAISE EXCEPTION 'Milan full video strikes were not 7';
  END IF;

  IF (
    SELECT count(*)
    FROM public.competition_league_points_adjustments p
    WHERE p.id IN (475, 476)
      AND p.club_short_name = 'ACM'
      AND p.points_delta = -1
  ) <> 2 THEN
    RAISE EXCEPTION 'The two point deductions are not −1 each';
  END IF;

  PERFORM public.competition_credit_club_balance('ACM', 1000000);

  INSERT INTO public.competition_league_points_adjustments (
    season_id, club_short_name, points_delta, reason, applied_by
  )
  SELECT
    1,
    'ACM',
    1,
    'Reversed missing-video point ' || p.id::text || ' — checklist video link, refunded 2026-12-04',
    'ADMIN'
  FROM public.competition_league_points_adjustments p
  WHERE p.id IN (475, 476)
    AND NOT EXISTS (
      SELECT 1
      FROM public.competition_league_points_adjustments rev
      WHERE rev.reason = 'Reversed missing-video point ' || p.id::text || ' — checklist video link, refunded 2026-12-04'
    );
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Restored % points, expected 2', v_n;
  END IF;

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'Checklist video link — refunded 2026-12-04'
      )
  WHERE a.id IN (3526774, 3526775)
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Waived % fines, expected 2', v_n;
  END IF;

  UPDATE public.fixture_match_video_failures fail
  SET pts_status = 'cleared',
      pts_cleared_at = now(),
      pts_adjustment_id = NULL,
      ledger_id = NULL,
      fine_applied_id = NULL,
      fine_amount = 0
  WHERE fail.id IN (909, 910)
    AND fail.pts_status = 'full';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Cleared % strikes, expected 2', v_n;
  END IF;

  UPDATE public.gpsl_bank_account
  SET reserves = reserves - 1000000,
      updated_at = now()
  WHERE id = 1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Bank reserves were not reduced';
  END IF;

  DELETE FROM public.bank_ledger b
  WHERE b.id IN (1790912, 1790913)
    AND b.club_ledger_id IN (1825689, 1825690)
    AND b.club_short_name = 'ACM'
    AND b.amount = 500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Removed % bank rows, expected 2', v_n;
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id IN (1825689, 1825690)
    AND l.club_short_name = 'ACM'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Removed % club ledger rows, expected 2', v_n;
  END IF;

  IF (
    SELECT count(*)
    FROM public.fixture_match_video_failures
    WHERE club_short_name = 'ACM' AND pts_status = 'full'
  ) IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION 'Full strikes did not fall from 7 to 5';
  END IF;
END;
$refund$;

SELECT jsonb_build_object(
  'balance', (SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'ACM'),
  'fines_waived', (
    SELECT count(*) FROM public.competition_fine_applied a
    WHERE a.id IN (3526774, 3526775) AND a.waived
  ),
  'ledgers_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l WHERE l.id IN (1825689, 1825690)
  ),
  'strikes_cleared', (
    SELECT count(*) FROM public.fixture_match_video_failures fail
    WHERE fail.id IN (909, 910) AND fail.pts_status = 'cleared' AND fail.fine_amount = 0
  ),
  'full_strikes_left', (
    SELECT count(*) FROM public.fixture_match_video_failures
    WHERE club_short_name = 'ACM' AND pts_status = 'full'
  ),
  'points_back', (
    SELECT coalesce(sum(p.points_delta), 0)
    FROM public.competition_league_points_adjustments p
    WHERE p.club_short_name = 'ACM'
      AND p.reason LIKE 'Reversed missing-video point % — checklist video link, refunded 2026-12-04'
  ),
  'crvena_minus9_kept', (
    SELECT e.third_failure_id
    FROM public.match_video_strike_escalations e
    WHERE e.club_short_name = 'ACM' AND e.season_id = 1
  )
) AS result;
