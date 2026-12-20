-- Stop the Matchday checklist and Arrange now list failing with
-- "stack depth limit exceeded".
--
-- Catch-up detection asked whether the fixture was still inside its play
-- window. The live play-window helper asks the catch-up, holiday-early, or
-- may-play helpers, and those ask catch-up again. An unplayed fixture whose
-- GPSL month has already locked then recurses until Postgres stops it.
-- Jubilo 9217 and 9235 hit that loop, so dashboard_matchday_checklist and
-- owner_upcoming_arrangements both return 500 and the Dashboard hides the
-- checklist.
--
-- Catch-up now decides the play window from the calendar, the break window,
-- and the existing new-owner and holiday-return extensions. It does not call
-- the play-window helper. During a break, an earlier unplayed fixture stays
-- catch-up while that break window is open.
--
-- The play-window helper also returns true as soon as the break window is
-- open, before any later catch-up check.
--
-- Safe re-run. Run in the Supabase SQL editor. A commit alone does not apply it.

CREATE OR REPLACE FUNCTION public.match_schedule_fixture_is_catch_up(p_fixture_id bigint)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_f public.competition_fixtures;
  v_play_sort int;
  v_grace int;
  v_active text;
  v_active_sort int;
  v_through int;
BEGIN
  SELECT * INTO v_f
  FROM public.competition_fixtures
  WHERE id = p_fixture_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_f.status IS DISTINCT FROM 'scheduled' THEN
    RETURN false;
  END IF;

  IF lower(btrim(coalesce(v_f.competition_type, 'league'))) NOT IN ('league', 'cup') THEN
    RETURN false;
  END IF;

  IF NOT public.match_schedule_fixture_play_month_closed(p_fixture_id) THEN
    RETURN false;
  END IF;

  -- Break play: an earlier month stays catch-up while that window is open.
  IF to_regprocedure('public.match_schedule_break_play_window(bigint)') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.match_schedule_break_play_window(p_fixture_id) w
       WHERE w.unlock_at IS NOT NULL
     ) THEN
    RETURN true;
  END IF;

  v_play_sort := public.competition_gpsl_month_sort(v_f.gpsl_month);
  v_grace := public.match_schedule_play_grace_months(v_f.competition_type, v_f.gpsl_month);
  v_active := public.competition_active_gpsl_month(v_f.season_id, now());

  IF v_active IS NULL OR v_play_sort IS NULL THEN
    RETURN false;
  END IF;

  v_active_sort := public.competition_gpsl_month_sort(v_active);
  IF v_active_sort IS NULL THEN
    RETURN false;
  END IF;

  IF v_active_sort <= v_play_sort + coalesce(v_grace, 0) THEN
    RETURN true;
  END IF;

  IF lower(btrim(coalesce(v_f.competition_type, 'league'))) <> 'cup'
     AND to_regprocedure('public.match_schedule_fixture_new_owner_catchup_through_sort(bigint)') IS NOT NULL THEN
    v_through := public.match_schedule_fixture_new_owner_catchup_through_sort(p_fixture_id);
    IF v_through IS NOT NULL AND v_active_sort <= v_through THEN
      RETURN true;
    END IF;
  END IF;

  IF to_regprocedure('public.match_schedule_fixture_holiday_return_through_sort(bigint)') IS NOT NULL THEN
    v_through := public.match_schedule_fixture_holiday_return_through_sort(p_fixture_id);
    IF v_through IS NOT NULL AND v_active_sort <= v_through THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$function$;

DO $window$
DECLARE
  v_def text;
  v_begin int;
  v_insert text := replace($ins$
  -- Break play window: April and earlier stay playable during the break
  IF to_regprocedure('public.match_schedule_break_play_window(bigint)') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.match_schedule_break_play_window(p_fixture_id) w
       WHERE w.unlock_at IS NOT NULL
     ) THEN
    RETURN true;
  END IF;

$ins$, E'\r\n', E'\n');
BEGIN
  IF to_regprocedure('public.match_schedule_fixture_within_play_window(bigint,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'match_schedule_fixture_within_play_window is missing';
  END IF;

  v_def := replace(
    pg_get_functiondef('public.match_schedule_fixture_within_play_window(bigint,timestamptz)'::regprocedure),
    E'\r\n',
    E'\n'
  );

  IF position('Break play window: April and earlier stay playable during the break' IN v_def) > 0 THEN
    RAISE NOTICE 'within_play_window already opens during the break';
  ELSE
    v_begin := position(E'\nBEGIN\n' IN v_def);
    IF v_begin = 0 THEN
      RAISE EXCEPTION 'within_play_window BEGIN not found';
    END IF;
    v_def := overlay(
      v_def
      PLACING v_insert
      FROM v_begin + length(E'\nBEGIN\n')
      FOR 0
    );
    EXECUTE v_def;
    RAISE NOTICE 'within_play_window: break play returns before catch-up checks';
  END IF;
END
$window$;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'jub_9217_catch_up', public.match_schedule_fixture_is_catch_up(9217),
  'jub_9217_window', public.match_schedule_fixture_within_play_window(9217, now()),
  'jub_9217_holiday_early', public.match_schedule_fixture_is_holiday_early(9217),
  'jub_9217_may_play', public.match_schedule_fixture_may_play(9217),
  'jub_9235_catch_up', public.match_schedule_fixture_is_catch_up(9235),
  'jub_9235_window', public.match_schedule_fixture_within_play_window(9235, now()),
  'jub_9235_may_play', public.match_schedule_fixture_may_play(9235),
  'jub_9271_catch_up', public.match_schedule_fixture_is_catch_up(9271),
  'jub_9271_window', public.match_schedule_fixture_within_play_window(9271, now()),
  'jub_9271_may_play', public.match_schedule_fixture_may_play(9271),
  'jub_9244_catch_up', public.match_schedule_fixture_is_catch_up(9244),
  'wol_9333_catch_up', public.match_schedule_fixture_is_catch_up(9333),
  'wol_9333_holiday_early', public.match_schedule_fixture_is_holiday_early(9333),
  'wol_9333_may_play', public.match_schedule_fixture_may_play(9333),
  'jub_checklist_ok', (public.matchday_checklist_for_club('JUB', false)->>'ok')::boolean,
  'jub_checklist_fixtures', jsonb_array_length(public.matchday_checklist_for_club('JUB', false)->'fixtures')
);
