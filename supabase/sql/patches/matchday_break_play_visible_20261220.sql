-- Match Day during a calendar break.
--
-- Agreed rule: April matches, and earlier matches still inside their play
-- window, can be arranged and played in the break. April officially opens
-- when the break ends.
--
-- The Matchday checklist still lists the active GPSL month, plus months that
-- have already unlocked. In the 17–31 Dec 2026 gap there is no active month
-- and April unlock is 31 Dec, so April fixtures drop off even though they
-- can be scheduled and played. February and March still appear because those
-- months have already unlocked.
--
-- This patch also keeps those break-play fixtures on the Arrange now list,
-- so the dashboard does not depend on the 15-day next-month lookahead.
--
-- Safe re-run. Run in the Supabase SQL editor.

DO $checklist$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_clause text := replace($c$
        -- Calendar break: April and earlier can be arranged and played
        OR (
          f.status = 'scheduled'
          AND to_regprocedure('public.match_schedule_break_play_window(bigint)') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.match_schedule_break_play_window(f.id) w
            WHERE w.unlock_at IS NOT NULL
          )
        )
$c$, E'\r\n', E'\n');
BEGIN
  IF to_regprocedure('public.matchday_checklist_for_club(text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'matchday_checklist_for_club missing';
  END IF;
  IF to_regprocedure('public.match_schedule_break_play_window(bigint)') IS NULL THEN
    RAISE EXCEPTION 'match_schedule_break_play_window missing';
  END IF;

  v_def := replace(
    pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('Calendar break: April and earlier can be arranged and played' IN v_def) > 0 THEN
    RAISE NOTICE 'matchday_checklist_for_club already includes break-play fixtures';
  ELSE
    v_old := replace($old$
        -- Past month, still unplayed, not awarded
        OR (
          f.status = 'scheduled'
          AND coalesce(f.is_void, false) = false
          AND cal.unlock_at IS NOT NULL
          AND cal.unlock_at <= v_now
        )
$old$, E'\r\n', E'\n');
    IF position(v_old IN v_def) = 0 THEN
      v_old := replace($old$
        OR (
          f.status = 'scheduled'
          AND to_regprocedure('public.match_schedule_fixture_is_catch_up(bigint)') IS NOT NULL
          AND public.match_schedule_fixture_is_catch_up(f.id)
        )
$old$, E'\r\n', E'\n');
    END IF;
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'checklist break-play needle not found';
    END IF;
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / greatest(length(v_old), 1) <> 1 THEN
      RAISE EXCEPTION 'checklist break-play needle not unique';
    END IF;
    v_new := v_old || v_clause;
    EXECUTE replace(v_def, v_old, v_new);
    RAISE NOTICE 'matchday_checklist_for_club: break-play fixtures included';
  END IF;
END
$checklist$;

DO $arrange$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_clause text := replace($c$
        -- Calendar break: April and earlier can be arranged and played
        OR (
          to_regprocedure('public.match_schedule_break_play_window(bigint)') IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.match_schedule_break_play_window(f.id) w
            WHERE w.unlock_at IS NOT NULL
          )
        )
$c$, E'\r\n', E'\n');
BEGIN
  IF to_regprocedure('public.owner_upcoming_arrangements()') IS NULL THEN
    RAISE EXCEPTION 'owner_upcoming_arrangements missing';
  END IF;

  v_def := replace(
    pg_get_functiondef('public.owner_upcoming_arrangements()'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('Calendar break: April and earlier can be arranged and played' IN v_def) > 0 THEN
    RAISE NOTICE 'owner_upcoming_arrangements already includes break-play fixtures';
  ELSE
    v_old := replace($old$
        -- Past month, still unplayed, not awarded
        OR (
          cal.unlock_at <= now()
          AND coalesce(f.is_void, false) = false
        )
$old$, E'\r\n', E'\n');
    IF position(v_old IN v_def) = 0 THEN
      v_old := replace($old$
        OR (
          to_regprocedure('public.match_schedule_fixture_is_catch_up(bigint)') IS NOT NULL
          AND public.match_schedule_fixture_is_catch_up(f.id)
        )
$old$, E'\r\n', E'\n');
    END IF;
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'arrangements break-play needle not found';
    END IF;
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / greatest(length(v_old), 1) <> 1 THEN
      RAISE EXCEPTION 'arrangements break-play needle not unique';
    END IF;
    v_new := v_old || v_clause;
    EXECUTE replace(v_def, v_old, v_new);
    RAISE NOTICE 'owner_upcoming_arrangements: break-play fixtures included';
  END IF;
END
$arrange$;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'checklist_break_play', position(
    'Calendar break: April and earlier can be arranged and played'
    IN pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure)
  ) > 0,
  'arrangements_break_play', position(
    'Calendar break: April and earlier can be arranged and played'
    IN pg_get_functiondef('public.owner_upcoming_arrangements()'::regprocedure)
  ) > 0,
  'ajx_has_9652', exists (
    SELECT 1
    FROM jsonb_array_elements(public.matchday_checklist_for_club('AJX', false)->'fixtures') x
    WHERE (x->>'fixture_id')::bigint = 9652
  ),
  'ajx_has_9663', exists (
    SELECT 1
    FROM jsonb_array_elements(public.matchday_checklist_for_club('AJX', false)->'fixtures') x
    WHERE (x->>'fixture_id')::bigint = 9663
  ),
  'ajx_has_9674', exists (
    SELECT 1
    FROM jsonb_array_elements(public.matchday_checklist_for_club('AJX', false)->'fixtures') x
    WHERE (x->>'fixture_id')::bigint = 9674
  ),
  'ajx_has_9685', exists (
    SELECT 1
    FROM jsonb_array_elements(public.matchday_checklist_for_club('AJX', false)->'fixtures') x
    WHERE (x->>'fixture_id')::bigint = 9685
  ),
  'ajx_has_9572', exists (
    SELECT 1
    FROM jsonb_array_elements(public.matchday_checklist_for_club('AJX', false)->'fixtures') x
    WHERE (x->>'fixture_id')::bigint = 9572
  ),
  'may_9310_may_play', public.match_schedule_fixture_may_play(9310)
);
