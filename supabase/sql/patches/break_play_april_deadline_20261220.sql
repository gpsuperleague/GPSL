-- Match video and result deadlines for a match played in a 1 or 2 week break.
--
-- A match played during the break uses the month that opens when the break ends.
-- This break: April. Lock 7 Jan 2027 19:00 UK. Video and result grace end
-- 10 Jan 2027 19:00 UK. A match played before the break keeps its existing
-- deadline. A later fixture month is kept, so the deadline does not move earlier.
--
-- Video fines, video due times, and the result deadline already read
-- match_video_due_gpsl_month.
--
-- Reconstructed for the Desktop clone from the 20 Dec 2026 cloud notes and the
-- live function result. The original cloud file was not on this PC.
-- Safe re-run. Run in the Supabase SQL editor. A commit alone does not apply it.

CREATE OR REPLACE FUNCTION public.match_video_due_gpsl_month(p_fixture_id bigint)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season bigint;
  v_fix text;
  v_play_at timestamptz;
  v_play text;
  v_due text;
  v_fix_sort int;
  v_play_sort int;
  v_due_sort int;
  v_break_month text;
  v_break_sort int;
BEGIN
  SELECT f.season_id, lower(btrim(f.gpsl_month))
  INTO v_season, v_fix
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF v_season IS NULL OR nullif(v_fix, '') IS NULL THEN
    RETURN v_fix;
  END IF;

  v_play_at := public.match_video_play_at(p_fixture_id);
  IF v_play_at IS NULL THEN
    RETURN v_fix;
  END IF;

  -- Latest calendar month that had unlocked by the play moment
  -- (covers in-month play and the short post-lock gap before next unlock).
  SELECT lower(btrim(c.gpsl_month))
  INTO v_play
  FROM public.competition_season_calendar c
  WHERE c.season_id = v_season
    AND c.unlock_at <= v_play_at
  ORDER BY c.sort_order DESC
  LIMIT 1;

  v_due := v_fix;
  IF nullif(v_play, '') IS NOT NULL THEN
    v_fix_sort := public.competition_gpsl_month_sort(v_fix);
    v_play_sort := public.competition_gpsl_month_sort(v_play);

    -- Delayed / catch-up → month played in. Early holiday → keep fixture month.
    IF v_play_sort IS NOT NULL
       AND v_fix_sort IS NOT NULL
       AND v_play_sort > v_fix_sort THEN
      v_due := v_play;
    END IF;
  END IF;

  -- Played inside a 1 or 2 week break → the month that opens when the break ends,
  -- unless the fixture month is already later.
  SELECT lower(btrim(b.play_gpsl_month))
  INTO v_break_month
  FROM public.competition_calendar_breaks b
  WHERE b.season_id = v_season
    AND b.weeks IN (1, 2)
    AND v_play_at >= b.starts_at
    AND v_play_at < b.ends_at
  ORDER BY b.starts_at
  LIMIT 1;

  IF nullif(v_break_month, '') IS NOT NULL THEN
    v_due_sort := public.competition_gpsl_month_sort(v_due);
    v_break_sort := public.competition_gpsl_month_sort(v_break_month);
    IF v_break_sort IS NOT NULL
       AND (v_due_sort IS NULL OR v_break_sort > v_due_sort) THEN
      RETURN v_break_month;
    END IF;
  END IF;

  RETURN v_due;
END;
$function$;

COMMENT ON FUNCTION public.match_video_due_gpsl_month(bigint) IS
  'GPSL month used for match-video grace: later of fixture month and month of play. A match played in a 1 or 2 week break uses the break play month unless the fixture month is later.';

REVOKE ALL ON FUNCTION public.match_video_due_gpsl_month(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_video_due_gpsl_month(bigint) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
