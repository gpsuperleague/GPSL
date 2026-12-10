-- Delay follow-up:
-- 1) Turning delay ON resets any agreed / pending schedule (KO cleared) until delay is cleared
-- 2) Vacant / inactive walkovers still award the owned club (delay does not block them)
-- 3) Clubs cannot re-propose while delayed (unless fixture involves vacant — walkover path)
-- Safe re-run. Run after fixture_discipline_delay_20261209.sql (+ expose patch if used).

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- admin_fixture_set_discipline_delay: reset schedule when delaying
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_fixture_set_discipline_delay(
  p_fixture_id bigint,
  p_delayed boolean,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
END;
$$;

REVOKE ALL ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Window / attempt3 awards: delay skips owned-vs-owned only.
-- Vacant / inactive fixtures keep going so the owned club still gets 3–0.
-- ---------------------------------------------------------------------------
DO $win$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.competition_enforce_scheduling_window_awards(bigint,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.competition_enforce_scheduling_window_awards(bigint,text)'::regprocedure),
    E'\r\n', E'\n'
  );

  -- Upgrade older blanket delay skip → vacant-aware skip
  v_old := replace($old$    IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(v_f.id) THEN
      CONTINUE;
    END IF;
$old$, E'\r\n', E'\n');
  v_new := replace($new$    IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(v_f.id)
       AND NOT (
         to_regprocedure('public.competition_fixture_involves_vacant_club(bigint)') IS NOT NULL
         AND public.competition_fixture_involves_vacant_club(v_f.id)
       ) THEN
      CONTINUE;
    END IF;
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) > 0 THEN
    EXECUTE replace(v_def, v_old, v_new);
    RETURN;
  END IF;

  IF position('fixture_is_discipline_delayed' IN v_def) > 0
     AND position('competition_fixture_involves_vacant_club' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position('v_loser := public.match_schedule_pick_window_loser(' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'v_loser := public.match_schedule_pick_window_loser(',
      v_new || 'v_loser := public.match_schedule_pick_window_loser('
    );
    IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
      EXECUTE v_def;
    END IF;
  END IF;
END;
$win$;

-- ---------------------------------------------------------------------------
-- Block arrange while delayed (propose)
-- ---------------------------------------------------------------------------
DO $propose$
DECLARE
  v_oid oid;
  v_def text;
  v_needle text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_propose'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_needle := 'v_fixture := public.match_schedule_assert_kickoff_valid(p_fixture_id, p_kickoff_at);';
  IF position(v_needle IN v_def) = 0 THEN
    RAISE NOTICE 'fixture_schedule_propose: delay gate insert point not found';
    RETURN;
  END IF;

  v_def := replace(
    v_def,
    v_needle,
    v_needle || E'\n'
      || replace($g$
  IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
     AND public.fixture_is_discipline_delayed(p_fixture_id)
     AND NOT (
       to_regprocedure('public.competition_fixture_involves_vacant_club(bigint)') IS NOT NULL
       AND public.competition_fixture_involves_vacant_club(p_fixture_id)
     ) THEN
    RAISE EXCEPTION 'This fixture is in admin delay mode — kick-off arrange is paused until delay is cleared';
  END IF;
$g$, E'\r\n', E'\n')
  );
  EXECUTE v_def;
END;
$propose$;

-- Accept / counter paths: block while delayed
DO $accept$
DECLARE
  v_oid oid;
  v_def text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_accept'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('BEGIN' IN v_def) = 0 THEN
    RETURN;
  END IF;
  v_def := regexp_replace(
    v_def,
    'BEGIN\n',
    replace($g$BEGIN
  IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.competition_fixture_schedule_proposal p
       WHERE p.id = p_proposal_id
         AND public.fixture_is_discipline_delayed(p.fixture_id)
         AND NOT (
           to_regprocedure('public.competition_fixture_involves_vacant_club(bigint)') IS NOT NULL
           AND public.competition_fixture_involves_vacant_club(p.fixture_id)
         )
     ) THEN
    RAISE EXCEPTION 'This fixture is in admin delay mode — kick-off arrange is paused until delay is cleared';
  END IF;
$g$, E'\r\n', E'\n'),
    1
  );
  IF position('fixture_is_discipline_delayed' IN v_def) = 0 THEN
    RAISE NOTICE 'fixture_schedule_accept: delay gate inject failed';
    RETURN;
  END IF;
  EXECUTE v_def;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'fixture_schedule_accept delay gate failed: %', SQLERRM;
END;
$accept$;

-- either-club open helper: no open while delayed
DO $open$
DECLARE
  v_oid oid;
  v_def text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN (
      'match_schedule_fixture_either_club_may_open',
      'match_schedule_either_club_may_open',
      'fixture_schedule_either_club_may_open'
    )
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('RETURN true;' IN v_def) = 0 THEN
    RETURN;
  END IF;
  v_def := regexp_replace(
    v_def,
    'RETURN true;',
    replace($g$  IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
     AND public.fixture_is_discipline_delayed(p_fixture_id) THEN
    RETURN false;
  END IF;
  RETURN true;$g$, E'\r\n', E'\n'),
    1
  );
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    EXECUTE v_def;
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'either-club open delay gate failed: %', SQLERRM;
END;
$open$;

-- One-shot: clear KOs already sitting on delayed fixtures (e.g. delayed before this patch).
DO $backfill$
DECLARE
  v_id bigint;
  v_n int := 0;
BEGIN
  IF to_regprocedure('public.match_schedule_reset_to_unscheduled(bigint)') IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'competition_fixtures'
      AND column_name = 'discipline_delayed'
  ) THEN
    RETURN;
  END IF;

  FOR v_id IN
    SELECT f.id
    FROM public.competition_fixtures f
    JOIN public.competition_seasons s ON s.id = f.season_id
    JOIN public.competition_fixture_schedule sch ON sch.fixture_id = f.id
    WHERE s.is_current = true
      AND s.status = 'active'
      AND coalesce(f.discipline_delayed, false) = true
      AND f.status = 'scheduled'
      AND (
        sch.status = 'agreed'
        OR sch.agreed_kickoff_at IS NOT NULL
        OR sch.pending_proposal_id IS NOT NULL
      )
  LOOP
    PERFORM public.match_schedule_reset_to_unscheduled(v_id);
    IF to_regclass('public.competition_fixture_schedule_proposal') IS NOT NULL THEN
      UPDATE public.competition_fixture_schedule_proposal p
      SET status = 'withdrawn'
      WHERE p.fixture_id = v_id AND p.status = 'pending';
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE 'delay backfill: reset % already-delayed scheduled fixture(s)', v_n;
END;
$backfill$;

SELECT jsonb_build_object(
  'admin_delay_fn', to_regprocedure('public.admin_fixture_set_discipline_delay(bigint,boolean,text)') IS NOT NULL,
  'delay_resets_schedule', position(
    'match_schedule_reset_to_unscheduled' IN pg_get_functiondef(
      'public.admin_fixture_set_discipline_delay(bigint,boolean,text)'::regprocedure
    )
  ) > 0,
  'delay_vacant_award', position(
    'competition_apply_vacant_fixture_result' IN pg_get_functiondef(
      'public.admin_fixture_set_discipline_delay(bigint,boolean,text)'::regprocedure
    )
  ) > 0
) AS report;
