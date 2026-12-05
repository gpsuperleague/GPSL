-- Dashboard Matchday checklist: keep fixtures visible while match_video_due_at
-- is still open (catch-up / late-played cups), even if fixture.gpsl_month locked.
-- Fixes Shield final (and similar) disappearing before the video can be uploaded.
-- Safe re-run.

DO $inj$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('match_video_due_at(f.id)' IN v_def) > 0
     AND position('video due catch-up' IN v_def) > 0 THEN
    RAISE NOTICE 'already patched';
    RETURN;
  END IF;

  -- Prefer the catch-up due lock for video deadline display when available.
  IF position('cal.lock_at AS month_lock_at' IN v_def) > 0
     AND position('match_video_due_lock_at(f.id)' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      'cal.lock_at AS month_lock_at',
      'coalesce(public.match_video_due_lock_at(f.id), cal.lock_at) AS month_lock_at'
    );
  END IF;

  v_old := replace($old$
        OR (
          f.status = 'played'
          AND cal.lock_at IS NOT NULL
          AND cal.lock_at <= v_now
          AND v_now < cal.lock_at + make_interval(hours => v_grace + 24)
        )
$old$, E'\r\n', E'\n');

  v_new := replace($new$
        OR (
          -- Fixture-month video window (legacy)
          f.status = 'played'
          AND cal.lock_at IS NOT NULL
          AND cal.lock_at <= v_now
          AND v_now < cal.lock_at + make_interval(hours => v_grace + 24)
        )
        OR (
          -- video due catch-up: late-played / catch-up month still open
          to_regprocedure('public.match_video_due_at(bigint)') IS NOT NULL
          AND public.match_video_due_at(f.id) IS NOT NULL
          AND v_now < public.match_video_due_at(f.id) + interval '48 hours'
          AND NOT EXISTS (
            SELECT 1
            FROM public.fixture_match_videos v
            WHERE v.fixture_id = f.id
              AND v.side = CASE
                WHEN upper(btrim(f.home_club_short_name)) = v_club THEN 'home'
                ELSE 'away'
              END
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.fixture_match_video_pending p
            WHERE p.fixture_id = f.id
              AND p.side = CASE
                WHEN upper(btrim(f.home_club_short_name)) = v_club THEN 'home'
                ELSE 'away'
              END
          )
        )
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'checklist played-video-window needle not found';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / greatest(length(v_old), 1) <> 1 THEN
    RAISE EXCEPTION 'checklist played-video-window needle not unique';
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END
$inj$;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'patched', position(
    'video due catch-up'
    IN pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure)
  ) > 0,
  'slb_has_9977', exists (
    SELECT 1
    FROM jsonb_array_elements(
      public.matchday_checklist_for_club('SLB', false)->'fixtures'
    ) x
    WHERE (x->>'fixture_id')::bigint = 9977
  ),
  'due_9977', public.match_video_due_at(9977)
) AS ok;
