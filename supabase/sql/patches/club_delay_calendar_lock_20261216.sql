-- Club fixture delay returned HTTP 500 because the website role gives up after 8s.
-- The delay waited on a lock while cron job 71 (gpsl_calendar_month_cron_tick)
-- was still running.
--
-- That tick retries August squad-minimum enforcement every 5 minutes.
-- Live August enforcement walks every club except FOREIGN, including ~49 empty
-- vacant clubs, and tries to fine + season-loan each missing player. The run
-- times out after ~2 minutes, the whole tick rolls back, and the
-- squad_minimum_august marker is never saved — so the next tick starts again.
-- Scheduling throttle is stuck at 10 Dec for the same reason.
--
-- Owned clubs already meet size / GK / U21 / HG / star cap, and there are no
-- season loans. This patch:
--   1) Marks the current season August job done
--   2) Stops the tick retrying August work after August
--   3) Limits future August enforcement to owned clubs
--   4) Makes delay return busy instead of sitting until the 8s cancel
--
-- After this runs, the next successful calendar tick can process scheduling
-- fines that have been rolling back since 10 Dec.
--
-- Run in the Supabase SQL editor. Safe to re-run.
-- Open fresh from disk; do not reuse an old paste buffer.
-- If the editor waits, a calendar tick is still finishing — wait up to 2 minutes
-- and run this file again.

NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.competition_enforce_squad_minimum_august(
  p_season_id bigint DEFAULT NULL,
  p_force boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season_id bigint := p_season_id;
  v_club text;
  v_results jsonb := '[]'::jsonb;
  v_row jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_gpsl_admin() AND NOT p_force THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  IF v_season_id IS NULL THEN
    SELECT id INTO v_season_id
    FROM public.competition_seasons
    WHERE is_current = true
    ORDER BY id DESC
    LIMIT 1;
  END IF;

  IF NOT p_force AND NOT public.squad_minimum_punishments_active(v_season_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'before_august');
  END IF;

  FOR v_club IN
    SELECT c."ShortName"
    FROM public."Clubs" c
    WHERE c."ShortName" <> 'FOREIGN'
      AND c.owner_id IS NOT NULL
      AND coalesce(c.is_archived, false) = false
    ORDER BY c."ShortName"
  LOOP
    v_row := public.club_enforce_squad_minimum(v_club, v_season_id, true);
    v_results := v_results || jsonb_build_array(v_row);
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'season_id', v_season_id, 'clubs', v_results);
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_calendar_month_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season_id bigint;
  v_month text;
  v_month_sort smallint;
  v_august_sort constant smallint := public.competition_gpsl_month_sort('august');
  v_job_id bigint;
  v_enforcement jsonb;
  v_totm jsonb;
  v_sched_fines jsonb;
  v_response_fines jsonb;
  v_out jsonb;
  v_last_scheduling timestamptz;
  v_run_scheduling boolean := false;
BEGIN
  SELECT id
  INTO v_season_id
  FROM public.competition_seasons
  WHERE is_current = true
    AND status = 'active'
  ORDER BY id DESC
  LIMIT 1;

  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_active_season');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_season_calendar_config c
    WHERE c.season_id = v_season_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'no_calendar',
      'season_id', v_season_id
    );
  END IF;

  v_month := public.competition_active_gpsl_month(v_season_id, now());
  v_month_sort := public.competition_gpsl_month_sort(v_month);

  v_out := jsonb_build_object(
    'ok', true,
    'season_id', v_season_id,
    'gpsl_month', v_month,
    'calendar_phase', CASE
      WHEN v_month IS NULL THEN 'between_months'
      ELSE 'in_month'
    END
  );

  IF to_regprocedure('public.competition_process_month_team_awards(bigint)') IS NOT NULL THEN
    v_totm := public.competition_process_month_team_awards(v_season_id);
    v_out := v_out || jsonb_build_object('team_of_month', v_totm);
  END IF;

  -- GPSL Sport: publish editions for any locked month still missing one
  BEGIN
    IF to_regprocedure('public.gpsl_sport_process_pending_editions(bigint)') IS NOT NULL THEN
      v_out := v_out || jsonb_build_object(
        'gpsl_sport',
        public.gpsl_sport_process_pending_editions(v_season_id)
      );
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      v_out := v_out || jsonb_build_object(
        'gpsl_sport',
        jsonb_build_object('ok', false, 'error', SQLERRM)
      );
  END;

  SELECT j.ran_at
  INTO v_last_scheduling
  FROM public.competition_season_calendar_jobs j
  WHERE j.season_id = v_season_id
    AND j.job_key = 'scheduling_enforcement_throttle'
  LIMIT 1;

  v_run_scheduling :=
    v_last_scheduling IS NULL
    OR v_last_scheduling < now() - interval '5 minutes';

  IF v_run_scheduling THEN
    v_response_fines := public.competition_process_scheduling_response_deadlines(v_season_id);
    v_out := v_out || jsonb_build_object('scheduling_response_deadlines', v_response_fines);

    v_sched_fines := public.competition_process_scheduling_arrangement_fines(v_season_id);
    v_out := v_out || jsonb_build_object('scheduling_arrangement_fines', v_sched_fines);

    INSERT INTO public.competition_season_calendar_jobs (
      season_id, job_key, gpsl_month, result
    )
    VALUES (
      v_season_id,
      'scheduling_enforcement_throttle',
      coalesce(v_month, 'none'),
      jsonb_build_object('ok', true, 'ran_at', now())
    )
    ON CONFLICT (season_id, job_key) DO UPDATE
      SET result = excluded.result,
          gpsl_month = excluded.gpsl_month,
          ran_at = now();
  ELSE
    v_out := v_out || jsonb_build_object(
      'scheduling_response_deadlines', jsonb_build_object('skipped', true, 'reason', 'throttled'),
      'scheduling_arrangement_fines', jsonb_build_object('skipped', true, 'reason', 'throttled')
    );
  END IF;

  IF v_month IS NULL OR v_month_sort IS NULL OR v_month_sort < v_august_sort THEN
    RETURN v_out || jsonb_build_object(
      'squad_minimum_august', jsonb_build_object('skipped', true, 'reason', 'before_august')
    );
  END IF;

  -- After August, do not keep retrying the loan draw. A timed-out draw rolls
  -- the marker back and the next tick starts the same long lock again.
  IF v_month_sort > v_august_sort THEN
    INSERT INTO public.competition_season_calendar_jobs (
      season_id, job_key, gpsl_month, result
    )
    VALUES (
      v_season_id,
      'squad_minimum_august',
      v_month,
      jsonb_build_object('ok', true, 'skipped', true, 'reason', 'after_august')
    )
    ON CONFLICT (season_id, job_key) DO NOTHING;

    RETURN v_out || jsonb_build_object(
      'squad_minimum_august', jsonb_build_object('skipped', true, 'reason', 'after_august')
    );
  END IF;

  INSERT INTO public.competition_season_calendar_jobs (
    season_id, job_key, gpsl_month, result
  )
  VALUES (
    v_season_id,
    'squad_minimum_august',
    v_month,
    jsonb_build_object('status', 'running')
  )
  ON CONFLICT (season_id, job_key) DO NOTHING
  RETURNING id INTO v_job_id;

  IF v_job_id IS NULL THEN
    RETURN v_out || jsonb_build_object(
      'squad_minimum_august', jsonb_build_object('skipped', true, 'reason', 'already_ran')
    );
  END IF;

  v_enforcement := public.competition_enforce_squad_minimum_august(v_season_id);

  UPDATE public.competition_season_calendar_jobs
  SET result = v_enforcement,
      gpsl_month = v_month,
      ran_at = now()
  WHERE id = v_job_id;

  RETURN v_out || jsonb_build_object('squad_minimum_august', v_enforcement);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_fixture_set_club_discipline_delay(
  p_club_short_name text,
  p_delayed boolean,
  p_note text DEFAULT NULL,
  p_unplayed_only boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET lock_timeout = '3s'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_club text := upper(btrim(coalesce(p_club_short_name, '')));
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 240), '');
  v_ids bigint[] := ARRAY[]::bigint[];
  v_ko_ids bigint[] := ARRAY[]::bigint[];
  v_id bigint;
  v_row public.competition_fixtures%ROWTYPE;
  v_active text;
  v_season bigint;
  v_ok int := 0;
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);

  IF v_uid IS NULL AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF session_user NOT IN ('postgres', 'supabase_admin')
     AND (
       to_regprocedure('public.is_gpsl_admin()') IS NULL
       OR NOT public.is_gpsl_admin()
     ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;
  IF v_club = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_club');
  END IF;

  SELECT coalesce(array_agg(f.id ORDER BY f.id), ARRAY[]::bigint[])
  INTO v_ids
  FROM public.competition_fixtures f
  JOIN public.competition_seasons s ON s.id = f.season_id
  WHERE s.is_current = true
    AND s.status = 'active'
    AND f.competition_type IN ('league', 'cup')
    AND (
      upper(f.home_club_short_name) = v_club
      OR upper(f.away_club_short_name) = v_club
    )
    AND (
      NOT coalesce(p_unplayed_only, true)
      OR f.status = 'scheduled'
    );

  IF coalesce(array_length(v_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'ok', true,
      'club', v_club,
      'delayed', coalesce(p_delayed, false),
      'updated', 0,
      'failed', 0,
      'fixture_ids', '[]'::jsonb
    );
  END IF;

  IF coalesce(p_delayed, false) THEN
    SELECT coalesce(array_agg(f.id ORDER BY f.id), ARRAY[]::bigint[])
    INTO v_ko_ids
    FROM public.competition_fixtures f
    WHERE f.id = ANY (v_ids)
      AND (
        (
          to_regprocedure('public.match_schedule_agreed_kickoff(bigint)') IS NOT NULL
          AND public.match_schedule_agreed_kickoff(f.id) IS NOT NULL
        )
        OR EXISTS (
          SELECT 1
          FROM public.competition_fixture_schedule sch
          WHERE sch.fixture_id = f.id
            AND (
              sch.status = 'agreed'
              OR sch.pending_proposal_id IS NOT NULL
              OR sch.agreed_kickoff_at IS NOT NULL
            )
        )
      );

    UPDATE public.competition_fixtures
    SET discipline_delayed = true,
        discipline_delayed_at = now(),
        discipline_delayed_by = v_uid,
        discipline_delayed_note = v_note
    WHERE id = ANY (v_ids);

    FOREACH v_id IN ARRAY v_ids LOOP
      IF to_regprocedure('public.match_schedule_reset_to_unscheduled(bigint)') IS NOT NULL THEN
        PERFORM public.match_schedule_reset_to_unscheduled(v_id);
      END IF;
      IF to_regclass('public.fixture_result_deadline') IS NOT NULL THEN
        DELETE FROM public.fixture_result_deadline WHERE fixture_id = v_id;
      END IF;
    END LOOP;

    IF coalesce(array_length(v_ko_ids, 1), 0) > 0
       AND to_regprocedure('public.match_schedule_notify_pair(public.competition_fixtures,text,text,text,bigint,text)') IS NOT NULL THEN
      FOREACH v_id IN ARRAY v_ko_ids LOOP
        SELECT * INTO v_row FROM public.competition_fixtures WHERE id = v_id;
        BEGIN
          PERFORM public.match_schedule_notify_pair(
            v_row,
            'match_rescheduled',
            'Kick-off cleared — fixture delayed',
            'Admin put this fixture in delay mode. The agreed kick-off was cleared. '
              || 'Arrange again after the delay is cleared. '
              || 'If your opponent is vacant / inactive, the owned club is still awarded 3–0 at month end.',
            NULL,
            'delay_clear_ko:' || v_id::text
          );
        EXCEPTION WHEN OTHERS THEN
          RAISE WARNING 'club delay notify %: %', v_id, SQLERRM;
        END;
      END LOOP;
    END IF;

    v_ok := coalesce(array_length(v_ids, 1), 0);
  ELSE
    SELECT f.season_id INTO v_season
    FROM public.competition_fixtures f
    WHERE f.id = v_ids[1];

    v_active := NULL;
    IF to_regprocedure('public.competition_active_gpsl_month(bigint,timestamptz)') IS NOT NULL THEN
      v_active := public.competition_active_gpsl_month(v_season, now());
    END IF;

    UPDATE public.competition_fixtures f
    SET discipline_delayed = false,
        discipline_delayed_at = NULL,
        discipline_delayed_by = NULL,
        discipline_delayed_note = NULL,
        gpsl_month = coalesce(nullif(lower(btrim(v_active)), ''), f.gpsl_month)
    WHERE f.id = ANY (v_ids);

    v_ok := coalesce(array_length(v_ids, 1), 0);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'club', v_club,
    'delayed', coalesce(p_delayed, false),
    'updated', v_ok,
    'failed', 0,
    'fixture_ids', to_jsonb(v_ids)
  );
EXCEPTION
  WHEN lock_not_available THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'busy',
      'message', 'Fixture rows are busy. Wait a few seconds and try again.'
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_fixture_set_club_discipline_delay(text, boolean, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_fixture_set_club_discipline_delay(text, boolean, text, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_fixture_set_discipline_delay(
  p_fixture_id bigint,
  p_delayed boolean,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET lock_timeout = '3s'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.competition_fixtures%ROWTYPE;
  v_active text;
  v_prev_month text;
  v_had_ko boolean := false;
  v_ko timestamptz;
  v_vacant_res jsonb := NULL;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 240), '');
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF to_regprocedure('public.is_gpsl_admin()') IS NULL
     OR NOT public.is_gpsl_admin() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;
  IF p_fixture_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_fixture');
  END IF;

  SELECT * INTO v_row
  FROM public.competition_fixtures
  WHERE id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF coalesce(p_delayed, false) THEN
    v_ko := NULL;
    IF to_regprocedure('public.match_schedule_agreed_kickoff(bigint)') IS NOT NULL THEN
      v_ko := public.match_schedule_agreed_kickoff(p_fixture_id);
    END IF;
    v_had_ko := v_ko IS NOT NULL
      OR EXISTS (
        SELECT 1
        FROM public.competition_fixture_schedule s
        WHERE s.fixture_id = p_fixture_id
          AND (
            s.status = 'agreed'
            OR s.pending_proposal_id IS NOT NULL
            OR s.agreed_kickoff_at IS NOT NULL
          )
      );

    UPDATE public.competition_fixtures
    SET discipline_delayed = true,
        discipline_delayed_at = now(),
        discipline_delayed_by = v_uid,
        discipline_delayed_note = v_note
    WHERE id = p_fixture_id;

    -- Clear agreed KO / pending proposal / check-ins while delayed.
    IF to_regprocedure('public.match_schedule_reset_to_unscheduled(bigint)') IS NOT NULL THEN
      PERFORM public.match_schedule_reset_to_unscheduled(p_fixture_id);
    ELSE
      UPDATE public.competition_fixture_schedule
      SET status = 'unscheduled',
          agreed_kickoff_at = NULL,
          pending_proposal_id = NULL,
          response_due_at = NULL,
          response_required_club_short_name = NULL,
          updated_at = now()
      WHERE fixture_id = p_fixture_id;
      DELETE FROM public.competition_fixture_checkin WHERE fixture_id = p_fixture_id;
    END IF;

    -- Drop open proposals so nothing can be accepted while delayed.
    IF to_regclass('public.competition_fixture_schedule_proposal') IS NOT NULL THEN
      UPDATE public.competition_fixture_schedule_proposal p
      SET status = 'withdrawn'
      WHERE p.fixture_id = p_fixture_id
        AND p.status = 'pending';
    END IF;

    BEGIN
      DELETE FROM public.fixture_result_deadline WHERE fixture_id = p_fixture_id;
    EXCEPTION WHEN undefined_table THEN
      NULL;
    END;

    IF v_had_ko THEN
      BEGIN
        PERFORM public.match_schedule_notify_pair(
          v_row,
          'match_rescheduled',
          'Kick-off cleared — fixture delayed',
          'Admin put this fixture in delay mode. The agreed kick-off (if any) was cleared. '
            || 'Arrange again after the delay is cleared. '
            || 'If your opponent is vacant / inactive, the owned club is still awarded 3–0 at month end.',
          NULL,
          'delay_clear_ko:' || p_fixture_id::text || ':' || coalesce(v_ko::text, 'none')
        );
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'delay clear-ko notify %: %', p_fixture_id, SQLERRM;
      END;
    END IF;

    -- Vacant / inactive vs owned: delay does NOT pause the walkover.
    -- If the play month is already locked, award now so it cannot sit forever.
    IF v_row.status = 'scheduled'
       AND to_regprocedure('public.competition_fixture_involves_vacant_club(bigint)') IS NOT NULL
       AND public.competition_fixture_involves_vacant_club(p_fixture_id)
       AND EXISTS (
         SELECT 1
         FROM public.competition_season_calendar cal
         WHERE cal.season_id = v_row.season_id
           AND lower(btrim(cal.gpsl_month)) = lower(btrim(v_row.gpsl_month))
           AND cal.lock_at IS NOT NULL
           AND cal.lock_at <= now()
       )
    THEN
      BEGIN
        IF to_regprocedure('public.competition_apply_vacant_fixture_result_fast(bigint)') IS NOT NULL THEN
          v_vacant_res := public.competition_apply_vacant_fixture_result_fast(p_fixture_id);
        ELSIF to_regprocedure('public.competition_apply_vacant_fixture_result(bigint)') IS NOT NULL THEN
          v_vacant_res := public.competition_apply_vacant_fixture_result(p_fixture_id);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'delay vacant award %: %', p_fixture_id, SQLERRM;
        v_vacant_res := jsonb_build_object('ok', false, 'reason', SQLERRM);
      END;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'fixture_id', p_fixture_id,
      'discipline_delayed', true,
      'gpsl_month', v_row.gpsl_month,
      'note', v_note,
      'schedule_reset', v_had_ko,
      'vacant_award', v_vacant_res
    );
  END IF;

  -- Clear delay → reanchor play month to the live GPSL month for this season.
  v_prev_month := v_row.gpsl_month;
  IF to_regprocedure('public.competition_active_gpsl_month(bigint,timestamptz)') IS NOT NULL THEN
    v_active := public.competition_active_gpsl_month(v_row.season_id, now());
  END IF;
  IF v_active IS NULL OR btrim(v_active) = '' THEN
    v_active := v_row.gpsl_month;
  END IF;
  v_active := lower(btrim(v_active));

  UPDATE public.competition_fixtures
  SET discipline_delayed = false,
      discipline_delayed_at = NULL,
      discipline_delayed_by = NULL,
      discipline_delayed_note = NULL,
      gpsl_month = v_active
  WHERE id = p_fixture_id;

  RETURN jsonb_build_object(
    'ok', true,
    'fixture_id', p_fixture_id,
    'discipline_delayed', false,
    'gpsl_month', v_active,
    'previous_gpsl_month', v_prev_month,
    'reanchored', v_active IS DISTINCT FROM v_prev_month
  );
EXCEPTION
  WHEN lock_not_available THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'busy',
      'message', 'Fixture rows are busy. Wait a few seconds and try again.'
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) TO authenticated, service_role;

-- Stop the current-season August retry after the new tick is in place.
INSERT INTO public.competition_season_calendar_jobs (
  season_id, job_key, gpsl_month, result, ran_at
)
SELECT
  s.id,
  'squad_minimum_august',
  coalesce(public.competition_active_gpsl_month(s.id, now()), 'march'),
  jsonb_build_object(
    'ok', true,
    'skipped', true,
    'reason', 'owned_squads_meet_minima_after_august',
    'note', 'Stopped calendar tick retry that was blocking fixture delay'
  ),
  now()
FROM public.competition_seasons s
WHERE s.is_current = true
  AND s.status = 'active'
ON CONFLICT (season_id, job_key) DO NOTHING;

SELECT
  EXISTS (
    SELECT 1
    FROM public.competition_season_calendar_jobs j
    JOIN public.competition_seasons s ON s.id = j.season_id
    WHERE s.is_current
      AND j.job_key = 'squad_minimum_august'
  ) AS august_job_marked,
  position(
    'after_august' IN pg_get_functiondef('public.competition_calendar_month_tick()'::regprocedure)
  ) > 0 AS tick_skips_after_august,
  position(
    'owner_id IS NOT NULL' IN pg_get_functiondef(
      'public.competition_enforce_squad_minimum_august(bigint,boolean)'::regprocedure
    )
  ) > 0 AS august_owned_only,
  position(
    'lock_timeout' IN pg_get_functiondef(
      'public.admin_fixture_set_club_discipline_delay(text,boolean,text,boolean)'::regprocedure
    )
  ) > 0 AS club_delay_lock_timeout;
