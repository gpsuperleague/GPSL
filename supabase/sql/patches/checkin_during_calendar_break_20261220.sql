-- Check-in, Play now, and the play window during a calendar break.
--
-- Agreed rule: during the 2-week break, April matches and any earlier
-- month still inside its play window can be arranged and played.
-- April officially opens when the break ends.
--
-- Arranging and result entry already follow match_schedule_break_play_window.
-- Check-in still asked match_schedule_fixture_may_play, which only allows a
-- fixture while its own GPSL month is open. In the 17–31 Dec 2026 gap that
-- month is either already locked or not open yet, so can_check_in stays
-- false and Check in now does not appear.
--
-- Play now also asks match_schedule_fixture_within_play_window. With no
-- active GPSL month, that currently returns false for February and March
-- catch-up fixtures even though the break window still allows them.
--
-- Safe re-run. Run in the Supabase SQL editor.

CREATE OR REPLACE FUNCTION public.match_schedule_fixture_may_play(p_fixture_id bigint)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_unlock timestamptz;
  v_lock timestamptz;
BEGIN
  IF to_regprocedure('public.match_schedule_fixture_is_catch_up(bigint)') IS NOT NULL
     AND public.match_schedule_fixture_is_catch_up(p_fixture_id) THEN
    RETURN true;
  END IF;

  IF to_regprocedure('public.match_schedule_fixture_is_holiday_early(bigint)') IS NOT NULL
     AND public.match_schedule_fixture_is_holiday_early(p_fixture_id) THEN
    RETURN true;
  END IF;

  IF to_regprocedure('public.match_schedule_break_play_window(bigint)') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.match_schedule_break_play_window(p_fixture_id) w
       WHERE w.unlock_at IS NOT NULL
     ) THEN
    RETURN true;
  END IF;

  SELECT cal.unlock_at, cal.lock_at
  INTO v_unlock, v_lock
  FROM public.competition_fixtures f
  JOIN public.competition_season_calendar cal
    ON cal.season_id = f.season_id
   AND cal.gpsl_month = f.gpsl_month
  WHERE f.id = p_fixture_id;

  IF NOT FOUND OR v_unlock IS NULL THEN
    RETURN false;
  END IF;

  RETURN now() >= v_unlock
     AND (v_lock IS NULL OR now() < v_lock);
END;
$function$;

REVOKE ALL ON FUNCTION public.match_schedule_fixture_may_play(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_schedule_fixture_may_play(bigint)
  TO authenticated, service_role;

DO $break_play_window$
DECLARE
  v_def text;
  v_new text;
  v_needle text := E'  IF NOT FOUND THEN\n    RETURN false;\n  END IF;\n';
  v_insert text :=
    E'  IF NOT FOUND THEN\n    RETURN false;\n  END IF;\n\n'
    || E'  IF to_regprocedure(''public.match_schedule_break_play_window(bigint)'') IS NOT NULL\n'
    || E'     AND EXISTS (\n'
    || E'       SELECT 1\n'
    || E'       FROM public.match_schedule_break_play_window(p_fixture_id) w\n'
    || E'       WHERE w.unlock_at IS NOT NULL\n'
    || E'     ) THEN\n'
    || E'    RETURN true;\n'
    || E'  END IF;\n';
BEGIN
  IF to_regprocedure('public.match_schedule_fixture_within_play_window(bigint,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'match_schedule_fixture_within_play_window is missing';
  END IF;

  v_def := replace(
    pg_get_functiondef('public.match_schedule_fixture_within_play_window(bigint,timestamptz)'::regprocedure),
    E'\r\n',
    E'\n'
  );

  IF position('match_schedule_break_play_window' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(v_needle IN v_def) = 0 THEN
    RAISE EXCEPTION 'within_play_window: fixture lookup guard not found';
  END IF;

  v_new := replace(v_def, v_needle, v_insert);
  EXECUTE v_new;
END;
$break_play_window$;

NOTIFY pgrst, 'reload schema';
