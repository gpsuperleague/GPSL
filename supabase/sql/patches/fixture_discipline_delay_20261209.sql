-- Admin "delay mode" for fixtures (e.g. Konami Store can't play).
-- While delayed: skip arrangement fines / window awards / video missing fines
-- for that fixture. Visual roll-forward is client-only.
-- When delay is cleared: reanchor competition_fixtures.gpsl_month to the
-- season's current active GPSL month so the play window starts from "now".
-- Safe to re-run.
NOTIFY pgrst, 'reload schema';

ALTER TABLE public.competition_fixtures
  ADD COLUMN IF NOT EXISTS discipline_delayed boolean NOT NULL DEFAULT false;

ALTER TABLE public.competition_fixtures
  ADD COLUMN IF NOT EXISTS discipline_delayed_at timestamptz;

ALTER TABLE public.competition_fixtures
  ADD COLUMN IF NOT EXISTS discipline_delayed_by uuid;

ALTER TABLE public.competition_fixtures
  ADD COLUMN IF NOT EXISTS discipline_delayed_note text;

COMMENT ON COLUMN public.competition_fixtures.discipline_delayed IS
  'Admin delay: pause fines/strikes/window awards until cleared; undelay reanchors gpsl_month to active month.';

CREATE OR REPLACE FUNCTION public.fixture_is_discipline_delayed(p_fixture_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (
      SELECT f.discipline_delayed
      FROM public.competition_fixtures f
      WHERE f.id = p_fixture_id
    ),
    false
  );
$$;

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
    UPDATE public.competition_fixtures
    SET discipline_delayed = true,
        discipline_delayed_at = now(),
        discipline_delayed_by = v_uid,
        discipline_delayed_note = nullif(left(btrim(coalesce(p_note, '')), 240), '')
    WHERE id = p_fixture_id;

    RETURN jsonb_build_object(
      'ok', true,
      'fixture_id', p_fixture_id,
      'discipline_delayed', true,
      'gpsl_month', v_row.gpsl_month,
      'note', nullif(left(btrim(coalesce(p_note, '')), 240), '')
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
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_club text := upper(btrim(coalesce(p_club_short_name, '')));
  v_ids bigint[];
  v_id bigint;
  v_one jsonb;
  v_ok int := 0;
  v_fail int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF to_regprocedure('public.is_gpsl_admin()') IS NULL
     OR NOT public.is_gpsl_admin() THEN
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

  FOREACH v_id IN ARRAY v_ids LOOP
    v_one := public.admin_fixture_set_discipline_delay(v_id, p_delayed, p_note);
    IF coalesce((v_one->>'ok')::boolean, false) THEN
      v_ok := v_ok + 1;
    ELSE
      v_fail := v_fail + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'club', v_club,
    'delayed', coalesce(p_delayed, false),
    'updated', v_ok,
    'failed', v_fail,
    'fixture_ids', to_jsonb(v_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fixture_is_discipline_delayed(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_fixture_set_club_discipline_delay(text, boolean, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixture_is_discipline_delayed(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fixture_set_discipline_delay(bigint, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_fixture_set_club_discipline_delay(text, boolean, text, boolean) TO authenticated;

-- Expose flag on public fixtures view (best-effort string patch).
DO $view$
DECLARE
  v_def text;
BEGIN
  IF to_regclass('public.competition_fixtures_public') IS NULL THEN
    RETURN;
  END IF;
  v_def := pg_get_viewdef('public.competition_fixtures_public'::regclass, true);
  IF position('discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('is_catch_up' IN v_def) = 0 THEN
    RAISE NOTICE 'competition_fixtures_public: is_catch_up not found; skip view patch';
    RETURN;
  END IF;
  -- Prefer exposing the column next to catch-up / replay flags.
  IF position('public.match_schedule_fixture_is_catch_up(f.id) AS is_catch_up' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'public.match_schedule_fixture_is_catch_up(f.id) AS is_catch_up',
      'public.match_schedule_fixture_is_catch_up(f.id) AS is_catch_up,' || E'\n  f.discipline_delayed'
    );
  ELSIF position('AS is_catch_up' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'AS is_catch_up',
      'AS is_catch_up,' || E'\n  f.discipline_delayed'
    );
  ELSE
    RETURN;
  END IF;
  IF right(btrim(v_def), 1) = ';' THEN
    v_def := left(btrim(v_def), length(btrim(v_def)) - 1);
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.competition_fixtures_public WITH (security_invoker = false) AS ' || v_def;
END;
$view$;

GRANT SELECT ON public.competition_fixtures_public TO authenticated;

-- Skip arrangement fines while delayed.
DO $arr$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.competition_enforce_scheduling_arrangement_fines(bigint,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.competition_enforce_scheduling_arrangement_fines(bigint,text)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$    IF EXISTS (
      SELECT 1 FROM public.competition_fixture_schedule s
      WHERE s.fixture_id = v_f.id AND s.status = 'agreed'
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
$old$, E'\r\n', E'\n');

  v_new := replace($new$    IF EXISTS (
      SELECT 1 FROM public.competition_fixture_schedule s
      WHERE s.fixture_id = v_f.id AND s.status = 'agreed'
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(v_f.id) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE NOTICE 'arrangement fines: insert point not found; delay skip not wired';
    RETURN;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$arr$;

-- Skip window awards while delayed.
DO $win$
DECLARE
  v_def text;
  v_marker text := 'fixture_is_discipline_delayed';
  v_needle text;
  v_insert text;
BEGIN
  IF to_regprocedure('public.competition_enforce_scheduling_window_awards(bigint,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.competition_enforce_scheduling_window_awards(bigint,text)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position(v_marker IN v_def) > 0 THEN
    RETURN;
  END IF;

  -- Insert after loop variable is available: look for common first IF on fixture.
  v_needle := 'FOR v_f IN';
  IF position(v_needle IN v_def) = 0 THEN
    RAISE NOTICE 'window awards: loop not found; delay skip not wired';
    RETURN;
  END IF;

  -- Prefer skip right before loser pick / award body when present.
  IF position('match_schedule_pick_window_loser' IN v_def) > 0 THEN
    v_insert := replace($i$
    IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(v_f.id) THEN
      CONTINUE;
    END IF;

    $i$, E'\r\n', E'\n');
    v_def := replace(
      v_def,
      'v_loser := public.match_schedule_pick_window_loser(',
      v_insert || 'v_loser := public.match_schedule_pick_window_loser('
    );
    IF position(v_marker IN v_def) = 0 THEN
      RAISE NOTICE 'window awards: loser insert failed';
      RETURN;
    END IF;
    EXECUTE v_def;
    RETURN;
  END IF;

  RAISE NOTICE 'window awards: no loser call; delay skip not wired';
END;
$win$;

-- Skip match-video missing fines while delayed (best-effort).
DO $vid$
DECLARE
  v_def text;
BEGIN
  IF to_regprocedure('public.match_video_process_missing_fines(bigint)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.match_video_process_missing_fines(bigint)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  -- Common pattern: loop over fixture ids / rows named v_f or r.
  IF position('FOR v_f IN' IN v_def) > 0
     AND position('CONTINUE;' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'FOR v_f IN',
      $x$FOR v_f IN
    -- delay guard injected below via first CONTINUE site
$x$
    );
  END IF;
  IF position('IF v_f.status' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'IF v_f.status',
      $x$IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(v_f.id) THEN
      CONTINUE;
    END IF;
    IF v_f.status$x$
    );
  ELSIF position('IF r.status' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'IF r.status',
      $x$IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(r.id) THEN
      CONTINUE;
    END IF;
    IF r.status$x$
    );
  ELSE
    RAISE NOTICE 'match_video_process_missing_fines: insert point not found';
    RETURN;
  END IF;
  IF position('fixture_is_discipline_delayed' IN v_def) = 0 THEN
    RETURN;
  END IF;
  EXECUTE v_def;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'match_video delay skip failed: %', SQLERRM;
END;
$vid$;

SELECT jsonb_build_object(
  'col', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'competition_fixtures'
      AND column_name = 'discipline_delayed'
  ),
  'helper', to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL,
  'admin_fn', to_regprocedure('public.admin_fixture_set_discipline_delay(bigint,boolean,text)') IS NOT NULL,
  'club_fn', to_regprocedure('public.admin_fixture_set_club_discipline_delay(text,boolean,text,boolean)') IS NOT NULL,
  'view_has_flag', position(
    'discipline_delayed' IN pg_get_viewdef('public.competition_fixtures_public'::regclass, true)
  ) > 0
) AS report;
