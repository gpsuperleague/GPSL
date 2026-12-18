-- Clear fixture delay for played leftovers, one club, or every delayed fixture.
-- Club clear previously skipped played fixtures, so walkovers stayed on the delayed list.
-- Played fixtures keep their GPSL month. Unplayed fixtures reanchor only when a month is open.
-- Safe re-run. Open fresh from disk.
-- Must be run in the Supabase SQL editor. A commit alone does not apply it.

CREATE OR REPLACE FUNCTION public.admin_fixture_set_discipline_delay(
  p_fixture_id bigint,
  p_delayed boolean,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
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

  v_prev_month := v_row.gpsl_month;
  v_active := v_row.gpsl_month;
  IF v_row.status = 'scheduled'
     AND to_regprocedure('public.competition_active_gpsl_month(bigint,timestamptz)') IS NOT NULL THEN
    v_active := coalesce(
      nullif(lower(btrim(coalesce(public.competition_active_gpsl_month(v_row.season_id, now()), ''))), ''),
      v_row.gpsl_month
    );
  END IF;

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
SET search_path TO 'public'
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
  PERFORM set_config('statement_timeout', '60s', true);
  PERFORM set_config('lock_timeout', '15s', true);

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
      CASE
        WHEN coalesce(p_delayed, false) THEN
          NOT coalesce(p_unplayed_only, true) OR f.status = 'scheduled'
        ELSE
          coalesce(f.discipline_delayed, false)
          AND (
            NOT coalesce(p_unplayed_only, true)
            OR f.status IN ('scheduled', 'played')
          )
      END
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
        gpsl_month = CASE
          WHEN f.status = 'scheduled' THEN coalesce(nullif(lower(btrim(v_active)), ''), f.gpsl_month)
          ELSE f.gpsl_month
        END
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
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_fixture_clear_all_discipline_delay()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_season bigint;
  v_active text;
  v_ids bigint[] := ARRAY[]::bigint[];
  v_ok int := 0;
BEGIN
  PERFORM set_config('statement_timeout', '60s', true);
  PERFORM set_config('lock_timeout', '15s', true);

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

  SELECT s.id INTO v_season
  FROM public.competition_seasons s
  WHERE s.is_current = true
    AND s.status = 'active'
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_season IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_season');
  END IF;

  SELECT coalesce(array_agg(f.id ORDER BY f.id), ARRAY[]::bigint[])
  INTO v_ids
  FROM public.competition_fixtures f
  WHERE f.season_id = v_season
    AND f.competition_type IN ('league', 'cup')
    AND coalesce(f.discipline_delayed, false);

  IF coalesce(array_length(v_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'ok', true,
      'updated', 0,
      'fixture_ids', '[]'::jsonb
    );
  END IF;

  IF to_regprocedure('public.competition_active_gpsl_month(bigint,timestamptz)') IS NOT NULL THEN
    v_active := public.competition_active_gpsl_month(v_season, now());
  END IF;

  UPDATE public.competition_fixtures f
  SET discipline_delayed = false,
      discipline_delayed_at = NULL,
      discipline_delayed_by = NULL,
      discipline_delayed_note = NULL,
      gpsl_month = CASE
        WHEN f.status = 'scheduled' THEN coalesce(nullif(lower(btrim(v_active)), ''), f.gpsl_month)
        ELSE f.gpsl_month
      END
  WHERE f.id = ANY (v_ids);

  GET DIAGNOSTICS v_ok = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'updated', v_ok,
    'fixture_ids', to_jsonb(v_ids)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_fixture_set_club_discipline_delay(text, boolean, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_fixture_set_club_discipline_delay(text, boolean, text, boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_fixture_clear_all_discipline_delay() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_fixture_clear_all_discipline_delay() TO authenticated;

-- Played walkovers kept the delay flag, and club clear skipped them.
UPDATE public.competition_fixtures f
SET discipline_delayed = false,
    discipline_delayed_at = NULL,
    discipline_delayed_by = NULL,
    discipline_delayed_note = NULL
WHERE f.season_id = (
    SELECT s.id
    FROM public.competition_seasons s
    WHERE s.is_current = true
    ORDER BY s.id DESC
    LIMIT 1
  )
  AND coalesce(f.discipline_delayed, false)
  AND f.status = 'played';

NOTIFY pgrst, 'reload schema';

SELECT
  count(*) FILTER (WHERE discipline_delayed) AS still_delayed,
  count(*) FILTER (WHERE discipline_delayed AND status = 'played') AS played_still_delayed
FROM public.competition_fixtures
WHERE season_id = (SELECT id FROM public.competition_seasons WHERE is_current LIMIT 1);
