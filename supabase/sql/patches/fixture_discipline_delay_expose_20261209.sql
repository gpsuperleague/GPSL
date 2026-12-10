-- Follow-up to fixture_discipline_delay_20261209.sql
-- 1) Expose discipline_delayed to club UI (view + club_fixtures_my_club + map RPC)
-- 2) Skip ALL match-arrange strike / fine / forfeit paths while delayed
-- Safe to re-run. Run after the base delay patch.

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Map RPC: reliable client enrich even if the public view patch failed
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fixture_discipline_delayed_map(p_ids bigint[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (
      SELECT jsonb_object_agg(f.id::text, true)
      FROM public.competition_fixtures f
      WHERE f.id = ANY (coalesce(p_ids, ARRAY[]::bigint[]))
        AND coalesce(f.discipline_delayed, false) = true
    ),
    '{}'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.fixture_discipline_delayed_map(bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixture_discipline_delayed_map(bigint[]) TO authenticated;

-- ---------------------------------------------------------------------------
-- Public view: force-expose the column
-- ---------------------------------------------------------------------------
DO $view$
DECLARE
  v_def text;
  v_before text;
BEGIN
  IF to_regclass('public.competition_fixtures_public') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(pg_get_viewdef('public.competition_fixtures_public'::regclass, true), E'\r\n', E'\n');
  IF position('discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_before := v_def;

  IF position('public.match_schedule_fixture_is_catch_up(f.id) AS is_catch_up' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'public.match_schedule_fixture_is_catch_up(f.id) AS is_catch_up',
      'public.match_schedule_fixture_is_catch_up(f.id) AS is_catch_up,'
        || E'\n  coalesce(f.discipline_delayed, false) AS discipline_delayed'
    );
  ELSIF position('AS is_catch_up' IN v_def) > 0 THEN
    v_def := regexp_replace(
      v_def,
      'AS is_catch_up',
      'AS is_catch_up,' || E'\n  coalesce(f.discipline_delayed, false) AS discipline_delayed',
      1
    );
  END IF;

  IF v_def = v_before AND position('FROM public.competition_fixtures f' IN v_def) > 0 THEN
    v_def := regexp_replace(
      v_def,
      'FROM public\.competition_fixtures f',
      ', coalesce(f.discipline_delayed, false) AS discipline_delayed'
        || E'\nFROM public.competition_fixtures f',
      1
    );
  END IF;

  IF position('discipline_delayed' IN v_def) = 0 THEN
    RAISE NOTICE 'competition_fixtures_public: could not inject discipline_delayed';
    RETURN;
  END IF;
  IF right(btrim(v_def), 1) = ';' THEN
    v_def := left(btrim(v_def), length(btrim(v_def)) - 1);
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.competition_fixtures_public WITH (security_invoker = false) AS ' || v_def;
END;
$view$;

GRANT SELECT ON public.competition_fixtures_public TO authenticated;

-- ---------------------------------------------------------------------------
-- club_fixtures_my_club: include the flag in the owner RPC payload
-- ---------------------------------------------------------------------------
DO $club$
DECLARE
  v_def text;
BEGIN
  IF to_regprocedure('public.club_fixtures_my_club()') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(pg_get_functiondef('public.club_fixtures_my_club()'::regprocedure), E'\r\n', E'\n');
  IF position('discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('f.is_forfeit,' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'f.is_forfeit,',
      'f.is_forfeit,' || E'\n          coalesce(f.discipline_delayed, false) AS discipline_delayed,'
    );
  ELSIF position('f.is_forfeit' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'f.is_forfeit',
      'f.is_forfeit,' || E'\n          coalesce(f.discipline_delayed, false) AS discipline_delayed'
    );
  ELSE
    RAISE NOTICE 'club_fixtures_my_club: inject point not found';
    RETURN;
  END IF;
  EXECUTE v_def;
END;
$club$;

-- ---------------------------------------------------------------------------
-- Central strike path: no fine / season strike / 3rd forfeit while delayed
-- ---------------------------------------------------------------------------
DO $strike$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.match_schedule_on_strike(bigint,text,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.match_schedule_on_strike(bigint,text,text)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing');
  END IF;
$old$, E'\r\n', E'\n');

  v_new := replace($new$  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing');
  END IF;

  IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
     AND public.fixture_is_discipline_delayed(p_fixture_id) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'skipped', true,
      'reason', 'discipline_delayed'
    );
  END IF;
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE NOTICE 'match_schedule_on_strike: insert point not found';
    RETURN;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$strike$;

-- Belt: proposal-strike recorder no-ops while delayed
DO $prop$
DECLARE
  v_def text;
BEGIN
  IF to_regprocedure('public.match_schedule_record_proposal_strike(bigint,text,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.match_schedule_record_proposal_strike(bigint,text,text)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('BEGIN' IN v_def) = 0 THEN
    RETURN;
  END IF;
  v_def := regexp_replace(
    v_def,
    'BEGIN\n',
    $x$BEGIN
  IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
     AND public.fixture_is_discipline_delayed(p_fixture_id) THEN
    RETURN;
  END IF;
$x$,
    1
  );
  IF position('fixture_is_discipline_delayed' IN v_def) = 0 THEN
    RAISE NOTICE 'match_schedule_record_proposal_strike: inject failed';
    RETURN;
  END IF;
  EXECUTE v_def;
END;
$prop$;

-- ---------------------------------------------------------------------------
-- Arrangement fines: skip delayed fixtures (same insert as base patch)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Window awards + attempt-3 awards: skip delayed
-- ---------------------------------------------------------------------------
DO $win$
DECLARE
  v_def text;
BEGIN
  IF to_regprocedure('public.competition_enforce_scheduling_window_awards(bigint,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.competition_enforce_scheduling_window_awards(bigint,text)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('v_loser := public.match_schedule_pick_window_loser(' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'v_loser := public.match_schedule_pick_window_loser(',
      replace($i$
    IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(v_f.id) THEN
      CONTINUE;
    END IF;

    v_loser := public.match_schedule_pick_window_loser($i$, E'\r\n', E'\n')
    );
    IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
      EXECUTE v_def;
    ELSE
      RAISE NOTICE 'window awards: delay inject failed';
    END IF;
    RETURN;
  END IF;
  RAISE NOTICE 'window awards: loser call not found';
END;
$win$;

DO $a3$
DECLARE
  v_def text;
BEGIN
  IF to_regprocedure('public.competition_enforce_attempt3_window_awards(bigint,text)') IS NULL THEN
    RETURN;
  END IF;
  v_def := replace(
    pg_get_functiondef('public.competition_enforce_attempt3_window_awards(bigint,text)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('LOOP' IN v_def) = 0 THEN
    RETURN;
  END IF;
  -- Insert at start of first LOOP body (after LOOP\n)
  v_def := regexp_replace(
    v_def,
    E'LOOP\n',
    replace($i$LOOP
    IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
       AND public.fixture_is_discipline_delayed(v_row.fixture_id) THEN
      CONTINUE;
    END IF;
$i$, E'\r\n', E'\n'),
    1
  );
  IF position('fixture_is_discipline_delayed' IN v_def) = 0 THEN
    RAISE NOTICE 'attempt3 awards: delay inject failed';
    RETURN;
  END IF;
  EXECUTE v_def;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'attempt3 awards delay skip failed: %', SQLERRM;
END;
$a3$;

-- ---------------------------------------------------------------------------
-- Match-video missing fines: skip delayed (retry of base patch)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Admin tracker: clubs / fixtures currently in delay mode
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_discipline_delayed()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clubs jsonb := '[]'::jsonb;
  v_fixtures jsonb := '[]'::jsonb;
  v_fixture_n integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF to_regprocedure('public.is_gpsl_admin()') IS NULL
     OR NOT public.is_gpsl_admin() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'competition_fixtures'
      AND column_name = 'discipline_delayed'
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'missing_column',
      'hint', 'run fixture_discipline_delay_20261209.sql'
    );
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.id), '[]'::jsonb),
         coalesce(count(*)::int, 0)
  INTO v_fixtures, v_fixture_n
  FROM (
    SELECT
      f.id,
      f.home_club_short_name AS home,
      f.away_club_short_name AS away,
      f.gpsl_month,
      f.status,
      f.competition_type,
      f.matchday,
      f.discipline_delayed_note AS note,
      f.discipline_delayed_at AS delayed_at
    FROM public.competition_fixtures f
    JOIN public.competition_seasons s ON s.id = f.season_id
    WHERE s.is_current = true
      AND s.status = 'active'
      AND coalesce(f.discipline_delayed, false) = true
      AND f.competition_type IN ('league', 'cup')
  ) t;

  SELECT coalesce(jsonb_agg(row_to_json(c)::jsonb ORDER BY c.delayed_count DESC, c.club), '[]'::jsonb)
  INTO v_clubs
  FROM (
    SELECT
      x.club,
      coalesce(cl."Club", x.club) AS club_name,
      count(*)::int AS delayed_count,
      max(x.delayed_at) AS latest_at,
      nullif(
        string_agg(DISTINCT nullif(btrim(x.note), ''), ' · '),
        ''
      ) AS notes
    FROM (
      SELECT
        f.home_club_short_name AS club,
        f.discipline_delayed_note AS note,
        f.discipline_delayed_at AS delayed_at
      FROM public.competition_fixtures f
      JOIN public.competition_seasons s ON s.id = f.season_id
      WHERE s.is_current = true
        AND s.status = 'active'
        AND coalesce(f.discipline_delayed, false) = true
        AND f.competition_type IN ('league', 'cup')
      UNION ALL
      SELECT
        f.away_club_short_name AS club,
        f.discipline_delayed_note AS note,
        f.discipline_delayed_at AS delayed_at
      FROM public.competition_fixtures f
      JOIN public.competition_seasons s ON s.id = f.season_id
      WHERE s.is_current = true
        AND s.status = 'active'
        AND coalesce(f.discipline_delayed, false) = true
        AND f.competition_type IN ('league', 'cup')
    ) x
    LEFT JOIN public."Clubs" cl ON cl."ShortName" = x.club
    GROUP BY x.club, cl."Club"
  ) c;

  RETURN jsonb_build_object(
    'ok', true,
    'fixture_count', v_fixture_n,
    'club_count', coalesce(jsonb_array_length(v_clubs), 0),
    'clubs', v_clubs,
    'fixtures', v_fixtures
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_discipline_delayed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_discipline_delayed() TO authenticated;

SELECT jsonb_build_object(
  'map_rpc', to_regprocedure('public.fixture_discipline_delayed_map(bigint[])') IS NOT NULL,
  'list_rpc', to_regprocedure('public.admin_list_discipline_delayed()') IS NOT NULL,
  'view_has_flag', CASE
    WHEN to_regclass('public.competition_fixtures_public') IS NULL THEN false
    ELSE position(
      'discipline_delayed' IN pg_get_viewdef('public.competition_fixtures_public'::regclass, true)
    ) > 0
  END,
  'club_rpc_has_flag', CASE
    WHEN to_regprocedure('public.club_fixtures_my_club()') IS NULL THEN false
    ELSE position(
      'discipline_delayed' IN pg_get_functiondef('public.club_fixtures_my_club()'::regprocedure)
    ) > 0
  END,
  'on_strike_guarded', CASE
    WHEN to_regprocedure('public.match_schedule_on_strike(bigint,text,text)') IS NULL THEN false
    ELSE position(
      'fixture_is_discipline_delayed' IN pg_get_functiondef('public.match_schedule_on_strike(bigint,text,text)'::regprocedure)
    ) > 0
  END,
  'arrangement_guarded', CASE
    WHEN to_regprocedure('public.competition_enforce_scheduling_arrangement_fines(bigint,text)') IS NULL THEN false
    ELSE position(
      'fixture_is_discipline_delayed' IN pg_get_functiondef('public.competition_enforce_scheduling_arrangement_fines(bigint,text)'::regprocedure)
    ) > 0
  END
) AS report;
