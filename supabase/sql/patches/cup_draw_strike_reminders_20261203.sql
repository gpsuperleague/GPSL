-- Match the cup arrange reminders to the grace clock restored on 3 Dec 2026.
-- A cup is not nagged to propose before its month opens.

DO $remind$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(pg_get_functiondef(
    'public.owner_upcoming_arrangements()'::regprocedure
  ), E'\r\n', E'\n');
  IF position('cup arrangement grace' IN v_def) = 0 THEN
    v_old := replace($n$    v_propose_by := CASE
      WHEN v_is_replay OR v_is_catch_up THEN coalesce(v_active_lock, now() + interval '7 days')
      ELSE r.unlock_at
    END;
$n$, E'\r\n', E'\n');
    v_new := replace($n$    -- cup arrangement grace: propose-by is the grace-month lock, not month open
    v_propose_by := CASE
      WHEN v_is_replay OR v_is_catch_up THEN coalesce(v_active_lock, now() + interval '7 days')
      WHEN lower(coalesce(r.competition_type, 'league')) = 'cup' THEN coalesce(
        (
          SELECT cal.lock_at
          FROM public.competition_season_calendar cal
          WHERE cal.season_id = v_season
            AND public.competition_gpsl_month_sort(cal.gpsl_month)
              <= public.competition_gpsl_month_sort(r.gpsl_month)
                 + public.match_schedule_play_grace_months(r.competition_type, r.gpsl_month)
          ORDER BY public.competition_gpsl_month_sort(cal.gpsl_month) DESC
          LIMIT 1
        ),
        r.unlock_at
      )
      ELSE r.unlock_at
    END;
$n$, E'\r\n', E'\n');
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'upcoming arrangements: propose_by needle not found';
    END IF;
    v_def := replace(v_def, v_old, v_new);

    v_old := replace($n$      'late_fee_from', CASE
        WHEN v_is_replay OR v_is_catch_up THEN NULL
        ELSE r.unlock_at - interval '48 hours'
      END,
$n$, E'\r\n', E'\n');
    v_new := replace($n$      'late_fee_from', CASE
        WHEN v_is_replay OR v_is_catch_up THEN NULL
        WHEN lower(coalesce(r.competition_type, 'league')) = 'cup' THEN NULL
        ELSE r.unlock_at - interval '48 hours'
      END,
$n$, E'\r\n', E'\n');
    IF position(v_old IN v_def) > 0 THEN
      v_def := replace(v_def, v_old, v_new);
    END IF;
    EXECUTE v_def;
  END IF;

  v_def := replace(pg_get_functiondef(
    'public.competition_notify_scheduling_deadline_warnings(bigint)'::regprocedure
  ), E'\r\n', E'\n');
  v_old := replace($n$      AND f.competition_type IN ('league', 'cup')
      AND f.status = 'scheduled'
      AND cal.unlock_at > now()
      AND cal.unlock_at <= now() + interval '48 hours'
$n$, E'\r\n', E'\n');
  v_new := replace($n$      AND f.competition_type = 'league'
      AND f.status = 'scheduled'
      AND cal.unlock_at > now()
      AND cal.unlock_at <= now() + interval '48 hours'
$n$, E'\r\n', E'\n');
  IF position(v_new IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'deadline warnings: pre-month propose loop not found';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;

  v_def := replace(pg_get_functiondef(
    'public.match_owner_guidance_reminders()'::regprocedure
  ), E'\r\n', E'\n');
  v_old := replace($n$      AND coalesce(f.competition_type, 'league') IN ('league', 'cup')
      AND f.status = 'scheduled'
      AND cal.unlock_at > now()
      AND cal.unlock_at <= now() + interval '5 days'
$n$, E'\r\n', E'\n');
  v_new := replace($n$      AND coalesce(f.competition_type, 'league') = 'league'
      AND f.status = 'scheduled'
      AND cal.unlock_at > now()
      AND cal.unlock_at <= now() + interval '5 days'
$n$, E'\r\n', E'\n');
  IF position(v_new IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'guidance reminders: pre-month propose loop not found';
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END;
$remind$;

SELECT jsonb_build_object(
  'upcoming', position('cup arrangement grace' IN replace(pg_get_functiondef(
    'public.owner_upcoming_arrangements()'::regprocedure), E'\r\n', E'\n')) > 0,
  'warn_league_only', position(
    'AND f.competition_type = ''league''' IN replace(pg_get_functiondef(
      'public.competition_notify_scheduling_deadline_warnings(bigint)'::regprocedure
    ), E'\r\n', E'\n')
  ) > 0,
  'guide_league_only', position(
    'AND coalesce(f.competition_type, ''league'') = ''league''' IN replace(pg_get_functiondef(
      'public.match_owner_guidance_reminders()'::regprocedure
    ), E'\r\n', E'\n')
  ) > 0
) AS info;
