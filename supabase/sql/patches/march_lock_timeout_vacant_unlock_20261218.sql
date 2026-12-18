-- March lock timed out because gpsl-vacant-walkovers and
-- gpsl-month-lock-on-calendar started together and both tried to lock the
-- same March vacant fixtures. The month-lock transaction then rolled back.
--
-- This patch:
--   1) lets only one of those jobs touch fixtures at a time
--   2) stops month lock from also processing vacant walkovers
--   3) processes vacant walkovers in small chunks, skipping locked rows
--   4) moves the vacant cron off the month-lock minute
--   5) runs the March lock tick, then drains vacant walkovers
--
-- March play windows are still open during the calendar break, so window
-- awards should not forfeit the unplayed March catch-up games.
-- Delayed February fixtures stay skipped.
--
-- Safe to re-run. Open fresh from disk. Do not reuse an older paste.
-- Must be run in the Supabase SQL editor. A commit alone does not apply it.

CREATE OR REPLACE FUNCTION public.gpsl_fixture_batch_try_lock()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT pg_try_advisory_lock(87231454);
$$;

CREATE OR REPLACE FUNCTION public.gpsl_fixture_batch_unlock()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_unlock(87231454);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_fixture_batch_try_lock() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gpsl_fixture_batch_unlock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_fixture_batch_try_lock() TO service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_fixture_batch_unlock() TO service_role;

CREATE OR REPLACE FUNCTION public.competition_apply_vacant_fixture_result_fast(
  p_fixture_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_f public.competition_fixtures;
  v_home_inactive boolean;
  v_away_inactive boolean;
  v_loser text;
  v_winner text;
  v_low text;
  v_high text;
BEGIN
  PERFORM set_config('gpsl.skip_bookies_reprice', 'on', true);

  SELECT * INTO v_f
  FROM public.competition_fixtures
  WHERE id = p_fixture_id
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    IF EXISTS (
      SELECT 1 FROM public.competition_fixtures WHERE id = p_fixture_id
    ) THEN
      RETURN jsonb_build_object('ok', false, 'fixture_id', p_fixture_id, 'reason', 'locked');
    END IF;
    RETURN jsonb_build_object('ok', false, 'fixture_id', p_fixture_id, 'reason', 'not_applicable');
  END IF;

  IF v_f.status IS DISTINCT FROM 'scheduled'
     OR v_f.competition_type NOT IN ('league', 'cup') THEN
    RETURN jsonb_build_object('ok', false, 'fixture_id', p_fixture_id, 'reason', 'not_applicable');
  END IF;

  v_home_inactive := public.competition_club_is_fixture_inactive(v_f.home_club_short_name, v_f.season_id);
  v_away_inactive := public.competition_club_is_fixture_inactive(v_f.away_club_short_name, v_f.season_id);

  IF NOT v_home_inactive AND NOT v_away_inactive THEN
    RETURN jsonb_build_object('ok', false, 'fixture_id', p_fixture_id, 'reason', 'both_active');
  END IF;

  UPDATE public.competition_result_submissions
  SET status = 'rejected',
      reject_reason = 'Superseded by vacant/absence walkover',
      responded_at = now()
  WHERE fixture_id = p_fixture_id
    AND status = 'pending';

  IF v_home_inactive AND v_away_inactive AND v_f.competition_type = 'league' THEN
    UPDATE public.competition_fixtures
    SET status = 'played',
        is_void = true,
        home_goals = NULL,
        away_goals = NULL
    WHERE id = p_fixture_id;

    RETURN jsonb_build_object(
      'ok', true, 'fixture_id', p_fixture_id, 'result', 'void',
      'division', v_f.division, 'season_id', v_f.season_id
    );
  END IF;

  IF v_home_inactive AND v_away_inactive THEN
    v_low := least(v_f.home_club_short_name, v_f.away_club_short_name);
    v_high := greatest(v_f.home_club_short_name, v_f.away_club_short_name);
    v_loser := CASE
      WHEN substr(md5(concat_ws(':', v_f.season_id, v_f.cup_code, v_low, v_high)), 1, 1) < '8'
      THEN v_low ELSE v_high
    END;
  ELSIF v_home_inactive THEN
    v_loser := v_f.home_club_short_name;
  ELSE
    v_loser := v_f.away_club_short_name;
  END IF;

  v_winner := CASE
    WHEN v_loser = v_f.home_club_short_name THEN v_f.away_club_short_name
    ELSE v_f.home_club_short_name
  END;

  UPDATE public.competition_fixtures
  SET home_goals = CASE WHEN v_winner = v_f.home_club_short_name THEN 3 ELSE 0 END,
      away_goals = CASE WHEN v_winner = v_f.away_club_short_name THEN 3 ELSE 0 END,
      status = 'played',
      is_forfeit = true,
      forfeit_loser_club = v_loser
  WHERE id = p_fixture_id;

  IF v_f.competition_type = 'cup'
     AND to_regprocedure('public.competition_cup_on_fixture_played(bigint)') IS NOT NULL THEN
    BEGIN
      PERFORM public.competition_cup_on_fixture_played(p_fixture_id);
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object(
        'ok', false, 'fixture_id', p_fixture_id, 'reason', 'cup_advance_failed',
        'error', SQLERRM, 'winner', v_winner, 'loser', v_loser
      );
    END;
  END IF;

  IF to_regprocedure('public.competition_injury_knock_off_fixture(bigint)') IS NOT NULL THEN
    PERFORM public.competition_injury_knock_off_fixture(p_fixture_id);
  END IF;

  RETURN jsonb_build_object(
    'ok', true, 'fixture_id', p_fixture_id, 'result', 'walkover',
    'winner', v_winner, 'loser', v_loser,
    'division', v_f.division, 'season_id', v_f.season_id,
    'competition_type', v_f.competition_type
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_apply_vacant_fixture_result_fast(bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.competition_apply_vacant_fixture_result_fast(bigint)
  TO service_role;

CREATE OR REPLACE FUNCTION public.competition_process_vacant_walkovers_chunk(
  p_season_id bigint DEFAULT NULL,
  p_limit int DEFAULT 8
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '90s'
AS $function$
DECLARE
  v_season bigint := p_season_id;
  v_limit int := greatest(1, least(coalesce(p_limit, 8), 8));
  v_fx record;
  v_res jsonb;
  v_n int := 0;
  v_walkovers int := 0;
  v_voids int := 0;
  v_fail int := 0;
  v_skipped int := 0;
  v_div text;
  v_divs text[] := ARRAY[]::text[];
  v_month text;
  v_months text[] := ARRAY[]::text[];
BEGIN
  PERFORM set_config('gpsl.skip_bookies_reprice', 'on', true);

  IF v_season IS NULL THEN
    SELECT id INTO v_season
    FROM public.competition_seasons
    WHERE is_current = true AND status = 'active'
    ORDER BY id DESC
    LIMIT 1;
  END IF;

  IF v_season IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_season');
  END IF;

  IF to_regprocedure('public.competition_apply_vacant_fixture_result_fast(bigint)') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'fast_apply_missing');
  END IF;

  FOR v_fx IN
    SELECT f.id, lower(btrim(f.gpsl_month)) AS gpsl_month
    FROM public.competition_fixtures f
    JOIN public.competition_season_calendar cal
      ON cal.season_id = f.season_id
     AND lower(btrim(cal.gpsl_month)) = lower(btrim(f.gpsl_month))
    WHERE f.season_id = v_season
      AND f.status = 'scheduled'
      AND f.competition_type IN ('league', 'cup')
      AND cal.lock_at IS NOT NULL
      AND cal.lock_at <= now()
      AND (
        public.competition_club_is_fixture_inactive(f.home_club_short_name, f.season_id)
        OR public.competition_club_is_fixture_inactive(f.away_club_short_name, f.season_id)
      )
    ORDER BY public.competition_gpsl_month_sort(f.gpsl_month), f.id
    LIMIT v_limit
  LOOP
    BEGIN
      v_res := public.competition_apply_vacant_fixture_result_fast(v_fx.id);
    EXCEPTION WHEN OTHERS THEN
      v_fail := v_fail + 1;
      v_n := v_n + 1;
      CONTINUE;
    END;

    v_n := v_n + 1;
    IF coalesce(v_res->>'reason', '') = 'locked' THEN
      v_skipped := v_skipped + 1;
    ELSIF coalesce((v_res->>'ok')::boolean, false) THEN
      IF v_res->>'result' = 'void' THEN
        v_voids := v_voids + 1;
      ELSE
        v_walkovers := v_walkovers + 1;
      END IF;
      v_div := nullif(btrim(coalesce(v_res->>'division', '')), '');
      IF v_div IS NOT NULL AND NOT (v_div = ANY (v_divs)) THEN
        v_divs := v_divs || v_div;
      END IF;
      v_month := v_fx.gpsl_month;
      IF v_month IS NOT NULL AND NOT (v_month = ANY (v_months)) THEN
        v_months := v_months || v_month;
      END IF;
    END IF;
  END LOOP;

  IF to_regprocedure('public.competition_try_pay_league_division_prizes(bigint,text)') IS NOT NULL THEN
    FOREACH v_div IN ARRAY v_divs
    LOOP
      BEGIN
        PERFORM public.competition_try_pay_league_division_prizes(v_season, v_div);
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'season_id', v_season,
    'processed', v_n,
    'walkovers', v_walkovers,
    'voids', v_voids,
    'failed', v_fail,
    'skipped_locked', v_skipped,
    'months', to_jsonb(v_months),
    'divisions', to_jsonb(v_divs)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_process_vacant_walkovers_chunk(bigint, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.competition_process_vacant_walkovers_chunk(bigint, integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.competition_process_vacant_walkovers(
  p_season_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_res jsonb;
BEGIN
  IF NOT public.gpsl_fixture_batch_try_lock() THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'fixture_batch_busy');
  END IF;

  BEGIN
    v_res := public.competition_process_vacant_walkovers_chunk(p_season_id, 8);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.gpsl_fixture_batch_unlock();
    RAISE;
  END;

  PERFORM public.gpsl_fixture_batch_unlock();
  RETURN v_res;
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_process_vacant_walkovers(bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.competition_process_vacant_walkovers(bigint)
  TO service_role;

CREATE OR REPLACE FUNCTION public.competition_vacant_walkovers_month_lock_side_effect(
  p_season_id bigint,
  p_gpsl_month text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  -- Walkovers stay on gpsl-vacant-walkovers so month lock can finish.
  RETURN jsonb_build_object(
    'ok', true,
    'skipped', true,
    'reason', 'deferred_to_vacant_cron',
    'season_id', p_season_id,
    'gpsl_month', p_gpsl_month
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_vacant_walkovers_run_now()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  RETURN public.competition_process_vacant_walkovers(NULL);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_vacant_walkovers_run_now() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_vacant_walkovers_run_now() TO authenticated;

CREATE OR REPLACE FUNCTION public.gpsl_month_lock_on_calendar_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '240s'
AS $function$
DECLARE
  v_season bigint;
  v_month text;
  v_lock_at timestamptz;
  v_job_key text;
  v_result jsonb;
  v_backfilled int := 0;
  v_out jsonb;
  r record;
BEGIN
  PERFORM set_config('gpsl.skip_bookies_reprice', 'on', true);
  PERFORM set_config('statement_timeout', '240s', true);

  IF NOT public.gpsl_fixture_batch_try_lock() THEN
    RETURN jsonb_build_object('ok', true, 'skipped', true, 'reason', 'fixture_batch_busy');
  END IF;

  BEGIN
    SELECT id INTO v_season
    FROM public.competition_seasons
    WHERE is_current = true AND status = 'active'
    ORDER BY id DESC
    LIMIT 1;

    IF v_season IS NULL THEN
      PERFORM public.gpsl_fixture_batch_unlock();
      RETURN jsonb_build_object('ok', false, 'reason', 'no_season');
    END IF;

    FOR r IN
      SELECT lower(btrim(c.gpsl_month)) AS gpsl_month, c.lock_at
      FROM public.competition_season_calendar c
      WHERE c.season_id = v_season
        AND c.lock_at IS NOT NULL
        AND c.lock_at <= now() - interval '48 hours'
        AND lower(btrim(c.gpsl_month)) <> 'playoffs'
        AND NOT EXISTS (
          SELECT 1
          FROM public.competition_season_calendar_jobs j
          WHERE j.season_id = v_season
            AND j.job_key = 'month_lock_on_calendar:' || lower(btrim(c.gpsl_month))
            AND coalesce((j.result->>'ok')::boolean, false) = true
        )
    LOOP
      INSERT INTO public.competition_season_calendar_jobs (
        season_id, job_key, gpsl_month, result
      )
      VALUES (
        v_season,
        'month_lock_on_calendar:' || r.gpsl_month,
        r.gpsl_month,
        jsonb_build_object(
          'ok', true,
          'backfilled', true,
          'reason', 'locked_over_48h_skip_rerun',
          'lock_at', r.lock_at
        )
      )
      ON CONFLICT (season_id, job_key) DO UPDATE
        SET result = excluded.result,
            gpsl_month = excluded.gpsl_month,
            ran_at = now();
      v_backfilled := v_backfilled + 1;
    END LOOP;

    SELECT lower(btrim(c.gpsl_month)), c.lock_at
    INTO v_month, v_lock_at
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season
      AND c.lock_at IS NOT NULL
      AND c.lock_at <= now()
      AND c.lock_at > now() - interval '48 hours'
      AND lower(btrim(c.gpsl_month)) <> 'playoffs'
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_season_calendar_jobs j
        WHERE j.season_id = v_season
          AND j.job_key = 'month_lock_on_calendar:' || lower(btrim(c.gpsl_month))
          AND coalesce((j.result->>'ok')::boolean, false) = true
          AND coalesce((j.result->>'backfilled')::boolean, false) = false
      )
    ORDER BY c.lock_at DESC
    LIMIT 1;

    IF v_month IS NULL THEN
      v_out := jsonb_build_object(
        'ok', true,
        'season_id', v_season,
        'skipped', true,
        'reason', 'no_recent_locked_month_pending',
        'backfilled_stamps', v_backfilled
      );
      PERFORM public.gpsl_fixture_batch_unlock();
      RETURN v_out;
    END IF;

    v_job_key := 'month_lock_on_calendar:' || v_month;

    BEGIN
      IF to_regprocedure(
           'public.competition_run_month_lock_jobs_complete(bigint,boolean,text,text)'
         ) IS NOT NULL THEN
        v_result := public.competition_run_month_lock_jobs_complete(
          v_season, true, v_month, 'all'
        );
      ELSE
        v_result := public.competition_run_month_lock_jobs(
          v_season, true, v_month, 'all'
        );
        IF to_regprocedure(
             'public.competition_run_month_lock_side_effects(bigint,text,text)'
           ) IS NOT NULL THEN
          v_result := coalesce(v_result, '{}'::jsonb) || jsonb_build_object(
            'side_effects',
            public.competition_run_month_lock_side_effects(v_season, v_month, 'all')
          );
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_result := jsonb_build_object('ok', false, 'error', SQLERRM, 'gpsl_month', v_month);
    END;

    IF to_regprocedure('public.competition_catchup_month_awards(bigint,text[],boolean)') IS NOT NULL THEN
      BEGIN
        v_result := coalesce(v_result, '{}'::jsonb) || jsonb_build_object(
          'awards_catchup',
          public.competition_catchup_month_awards(v_season, ARRAY[v_month]::text[], false)
        );
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    IF to_regprocedure('public.gpsl_friendlies_pay_locked_months_catchup(bigint)') IS NOT NULL THEN
      BEGIN
        v_result := coalesce(v_result, '{}'::jsonb) || jsonb_build_object(
          'friendlies_catchup',
          public.gpsl_friendlies_pay_locked_months_catchup(v_season)
        );
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    IF NOT (v_result ? 'error')
       OR coalesce((v_result->>'ok')::boolean, false)
       OR coalesce((v_result->'side_effects'->>'ok')::boolean, false) THEN
      INSERT INTO public.competition_season_calendar_jobs (
        season_id, job_key, gpsl_month, result
      )
      VALUES (
        v_season,
        v_job_key,
        v_month,
        coalesce(v_result, '{}'::jsonb) || jsonb_build_object(
          'ok', true,
          'lock_at', v_lock_at,
          'ran_via', 'gpsl_month_lock_on_calendar_tick'
        )
      )
      ON CONFLICT (season_id, job_key) DO UPDATE
        SET result = excluded.result,
            gpsl_month = excluded.gpsl_month,
            ran_at = now();
    END IF;

    v_out := jsonb_build_object(
      'ok', true,
      'season_id', v_season,
      'gpsl_month', v_month,
      'lock_at', v_lock_at,
      'job_key', v_job_key,
      'backfilled_stamps', v_backfilled,
      'result', v_result
    );
    PERFORM public.gpsl_fixture_batch_unlock();
    RETURN v_out;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.gpsl_fixture_batch_unlock();
    RAISE;
  END;
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_month_lock_on_calendar_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_month_lock_on_calendar_tick() TO service_role;

DO $cron$
BEGIN
  BEGIN
    PERFORM cron.unschedule('gpsl-vacant-walkovers');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Minute 3, 8, 13... so this no longer starts with month lock at :00/:05.
  PERFORM cron.schedule(
    'gpsl-vacant-walkovers',
    '3-59/5 * * * *',
    $job$SELECT public.competition_process_vacant_walkovers(NULL);$job$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Could not reschedule gpsl-vacant-walkovers: %', SQLERRM;
END;
$cron$;

SET statement_timeout = '180s';

SELECT public.gpsl_month_lock_on_calendar_tick() AS march_lock_tick;

SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_1;
SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_2;
SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_3;
SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_4;
SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_5;
SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_6;
SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_7;
SELECT public.competition_process_vacant_walkovers(NULL) AS vacant_8;

SELECT jsonb_build_object(
  'march_full_lock_stamped', EXISTS (
    SELECT 1 FROM public.competition_season_calendar_jobs
    WHERE job_key = 'month_lock_on_calendar:march'
      AND coalesce((result->>'ok')::boolean, false)
      AND coalesce((result->>'backfilled')::boolean, false) = false
  ),
  'still_missing_job_keys', (
    SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb)
    FROM (
      VALUES
        ('league_tables:march'),
        ('scheduling_window_awards:march'),
        ('scheduling_checkin_fines:march'),
        ('scheduling_response_fines:march'),
        ('scheduling_attempt3_window:march'),
        ('tv_select_next:march'),
        ('month_lock_on_calendar:march')
    ) AS v(x)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.competition_season_calendar_jobs j
      WHERE j.job_key = v.x
    )
  ),
  'april_tv_rows', (
    SELECT count(*) FROM public.competition_tv_fixture_selection
    WHERE season_id = 1 AND lower(gpsl_month) = 'april'
  ),
  'march_loans_pending', (
    SELECT count(*) FROM public.club_loan_installments
    WHERE due_season_id = 1
      AND lower(due_gpsl_month) = 'march'
      AND status = 'pending'
  ),
  'march_vacant_still_scheduled', (
    SELECT count(*)
    FROM public.competition_fixtures f
    WHERE f.season_id = 1
      AND lower(btrim(f.gpsl_month)) = 'march'
      AND f.status = 'scheduled'
      AND f.competition_type IN ('league', 'cup')
      AND (
        public.competition_club_is_fixture_inactive(f.home_club_short_name, f.season_id)
        OR public.competition_club_is_fixture_inactive(f.away_club_short_name, f.season_id)
      )
  ),
  'vacant_cron', (
    SELECT jsonb_build_object('schedule', schedule, 'command', command)
    FROM cron.job
    WHERE jobname = 'gpsl-vacant-walkovers'
  )
) AS march_lock_report;

NOTIFY pgrst, 'reload schema';
