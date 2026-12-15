-- =============================================================================
-- Season 2 Championship ruleset (10-club split) — prepare now, live later
-- 2026-12-15
--
-- THIS SEASON (ruleset s1): unchanged. Fixture gen, activate, playoffs, cups
-- keep the 20-club / 38-MD behaviour.
--
-- NEXT SEASON: competition_create_season stamps ruleset = s2_ch10. Championship
-- divisions then use 10 clubs, 27 MD triple-RR, then top/bottom-5 split (+4
-- games each over 5 MDs with byes). Super League stays 20 / 38.
--
-- Must be run in the Supabase SQL editor (does not apply from a commit alone).
-- Open fresh from disk / do not reuse an old paste buffer.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) Season ruleset
-- ---------------------------------------------------------------------------
ALTER TABLE public.competition_seasons
  ADD COLUMN IF NOT EXISTS ruleset text;

UPDATE public.competition_seasons
SET ruleset = 's1'
WHERE ruleset IS NULL;

ALTER TABLE public.competition_seasons
  ALTER COLUMN ruleset SET DEFAULT 's1';

ALTER TABLE public.competition_seasons
  DROP CONSTRAINT IF EXISTS competition_seasons_ruleset_check;

ALTER TABLE public.competition_seasons
  ADD CONSTRAINT competition_seasons_ruleset_check
  CHECK (ruleset IN ('s1', 's2_ch10'));

COMMENT ON COLUMN public.competition_seasons.ruleset IS
  's1 = current 20-club Championship / 38 MD. s2_ch10 = Championship 10-club 27+split. Set on create; do not change mid-season.';

-- Fixture phase (1 = main programme, 2 = Championship post-split). S1 stays 1.
ALTER TABLE public.competition_fixtures
  ADD COLUMN IF NOT EXISTS league_phase smallint;

UPDATE public.competition_fixtures
SET league_phase = 1
WHERE league_phase IS NULL;

ALTER TABLE public.competition_fixtures
  ALTER COLUMN league_phase SET DEFAULT 1;

ALTER TABLE public.competition_fixtures
  DROP CONSTRAINT IF EXISTS competition_fixtures_league_phase_check;

ALTER TABLE public.competition_fixtures
  ADD CONSTRAINT competition_fixtures_league_phase_check
  CHECK (league_phase IN (1, 2));

CREATE TABLE IF NOT EXISTS public.competition_championship_splits (
  season_id bigint NOT NULL REFERENCES public.competition_seasons (id) ON DELETE CASCADE,
  division text NOT NULL CHECK (division IN ('championship_a', 'championship_b')),
  locked_at timestamptz NOT NULL DEFAULT now(),
  locked_after_matchday int NOT NULL DEFAULT 27,
  top_clubs text[] NOT NULL,
  bottom_clubs text[] NOT NULL,
  phase2_generated_at timestamptz,
  PRIMARY KEY (season_id, division),
  CHECK (cardinality(top_clubs) = 5),
  CHECK (cardinality(bottom_clubs) = 5)
);

ALTER TABLE public.competition_championship_splits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS competition_championship_splits_select ON public.competition_championship_splits;
CREATE POLICY competition_championship_splits_select
  ON public.competition_championship_splits
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS competition_championship_splits_admin ON public.competition_championship_splits;
CREATE POLICY competition_championship_splits_admin
  ON public.competition_championship_splits
  FOR ALL TO authenticated
  USING (public.is_gpsl_admin())
  WITH CHECK (public.is_gpsl_admin());

CREATE OR REPLACE VIEW public.competition_season_public
WITH (security_invoker = false)
AS
SELECT
  id,
  label,
  status,
  is_current,
  ruleset,
  championship_drawn_at,
  started_at,
  ended_at,
  created_at
FROM public.competition_seasons
WHERE status IN ('setup', 'preseason', 'active')
ORDER BY is_current DESC, created_at DESC;

GRANT SELECT ON public.competition_season_public TO authenticated;
GRANT SELECT ON public.competition_season_public TO anon;

-- ---------------------------------------------------------------------------
-- 2) Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_season_ruleset(p_season_id bigint)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT s.ruleset FROM public.competition_seasons s WHERE s.id = p_season_id),
    's1'
  );
$$;

CREATE OR REPLACE FUNCTION public.competition_division_team_count(
  p_season_id bigint,
  p_division text
)
RETURNS int
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_ruleset text := public.competition_season_ruleset(p_season_id);
  v_div text := lower(btrim(coalesce(p_division, '')));
BEGIN
  IF v_div = 'superleague' THEN
    RETURN 20;
  END IF;
  IF v_div IN ('championship_a', 'championship_b') AND v_ruleset = 's2_ch10' THEN
    RETURN 10;
  END IF;
  RETURN 20;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.competition_division_league_matchdays(
  p_season_id bigint,
  p_division text
)
RETURNS int
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF lower(btrim(coalesce(p_division, ''))) IN ('championship_a', 'championship_b')
     AND public.competition_season_ruleset(p_season_id) = 's2_ch10' THEN
    -- Phase 1 = 27; phase 2 = 5 calendar rounds (4 games + 1 bye each)
    RETURN 32;
  END IF;
  RETURN 38;
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.competition_season_ruleset(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_division_team_count(bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_division_league_matchdays(bigint, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3) Create season → next season is s2_ch10; existing rows stay s1
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_create_season(p_label text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_label text := trim(p_label);
  v_season_id bigint;
  v_club_count bigint;
  v_prev bigint;
  v_ruleset text := 's2_ch10';
  v_existing int;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  IF v_label IS NULL OR v_label = '' THEN
    RAISE EXCEPTION 'Season label is required';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.competition_seasons s
    WHERE lower(btrim(s.label)) = lower(v_label)
  ) THEN
    RAISE EXCEPTION 'A season with label "%" already exists', v_label;
  END IF;

  -- First-ever season would be s1; GPSL already has Season 1 → new = s2_ch10.
  SELECT count(*)::int INTO v_existing FROM public.competition_seasons;
  IF v_existing = 0 THEN
    v_ruleset := 's1';
  END IF;

  INSERT INTO public.competition_seasons (label, status, is_current, ruleset)
  VALUES (v_label, 'preseason', false, v_ruleset)
  RETURNING id INTO v_season_id;

  INSERT INTO public.competition_club_seasons (season_id, club_short_name, division)
  SELECT v_season_id, c."ShortName", 'unassigned'
  FROM public."Clubs" c
  WHERE c."ShortName" <> 'FOREIGN'
    AND NOT coalesce(c.is_archived, false)
  ORDER BY c."ShortName";

  GET DIAGNOSTICS v_club_count = ROW_COUNT;

  IF v_club_count < 20 THEN
    RAISE EXCEPTION 'Need at least 20 active clubs to create a season, found %', v_club_count;
  END IF;

  SELECT s.id INTO v_prev
  FROM public.competition_seasons s
  WHERE s.id < v_season_id
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_prev IS NOT NULL THEN
    IF to_regprocedure('public.admin_gpdb_copy_season_exclusions(bigint, bigint)') IS NOT NULL
       AND (
         EXISTS (
           SELECT 1 FROM public.gpdb_season_excluded_players ep WHERE ep.season_id = v_prev
         )
         OR EXISTS (
           SELECT 1 FROM public.gpdb_season_excluded_nations en WHERE en.season_id = v_prev
         )
       )
    THEN
      PERFORM public.admin_gpdb_copy_season_exclusions(v_prev, v_season_id);
    END IF;

    IF to_regprocedure('public.competition_admin_copy_cup_prizes(bigint, bigint)') IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.competition_cup_prize_config c WHERE c.season_id = v_prev
       )
    THEN
      PERFORM public.competition_admin_copy_cup_prizes(v_prev, v_season_id);
    ELSIF EXISTS (SELECT 1 FROM public.competition_cup_prize_template) THEN
      PERFORM public.competition_admin_apply_cup_prize_template(v_season_id);
    END IF;

    IF to_regprocedure('public.competition_admin_copy_league_prizes(bigint, bigint)') IS NOT NULL
       AND to_regclass('public.competition_league_prize_config') IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.competition_league_prize_config c WHERE c.season_id = v_prev
       )
    THEN
      PERFORM public.competition_admin_copy_league_prizes(v_prev, v_season_id);
    ELSIF EXISTS (SELECT 1 FROM public.competition_league_prize_template) THEN
      PERFORM public.competition_admin_apply_league_prize_template(v_season_id);
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.competition_cup_prize_template) THEN
      PERFORM public.competition_admin_apply_cup_prize_template(v_season_id);
    END IF;
    IF EXISTS (SELECT 1 FROM public.competition_league_prize_template) THEN
      PERFORM public.competition_admin_apply_league_prize_template(v_season_id);
    END IF;
  END IF;

  RETURN v_season_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_create_season(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4) Activate — s2 Championship divisions must be 0 or exactly 10
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_activate_season(p_season_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_sl bigint;
  v_a bigint;
  v_b bigint;
  v_pool bigint;
  v_has_calendar boolean;
  v_ruleset text := public.competition_season_ruleset(p_season_id);
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  PERFORM public.competition_assert_setup_season(p_season_id);

  SELECT
    count(*) FILTER (WHERE division = 'superleague'),
    count(*) FILTER (WHERE division = 'championship_a'),
    count(*) FILTER (WHERE division = 'championship_b'),
    count(*) FILTER (WHERE division = 'championship_pool')
  INTO v_sl, v_a, v_b, v_pool
  FROM public.competition_club_seasons
  WHERE season_id = p_season_id;

  IF v_sl <> 20 THEN
    RAISE EXCEPTION 'Super League needs exactly 20 clubs (has %)', v_sl;
  END IF;

  IF v_ruleset = 's2_ch10' THEN
    IF v_a <> 0 AND v_a <> 10 THEN
      RAISE EXCEPTION 'Season 2 Championship A needs 0 or exactly 10 clubs (has %)', v_a;
    END IF;
    IF v_b <> 0 AND (v_a <> 10 OR v_b <> 10) THEN
      RAISE EXCEPTION 'Season 2 Championship B needs A full (10) and exactly 10 clubs (A %, B %)', v_a, v_b;
    END IF;
  ELSE
    IF v_a <> 0 AND (v_a < 10 OR v_a > 20) THEN
      RAISE EXCEPTION 'Championship A needs 0 or 10–20 clubs (has %)', v_a;
    END IF;
    IF v_b <> 0 AND (v_a <> 20 OR v_b < 10 OR v_b > 20) THEN
      RAISE EXCEPTION 'Championship B needs Championship A full (20) and 10–20 clubs (A %, B %)', v_a, v_b;
    END IF;
  END IF;

  IF v_pool > 0 THEN
    RAISE EXCEPTION '% clubs still in the Championship pool — draw A/B or move them to standby', v_pool;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.competition_season_calendar_config WHERE season_id = p_season_id
  ) INTO v_has_calendar;

  IF NOT v_has_calendar THEN
    RAISE EXCEPTION 'Set the real-world season calendar (first Friday 19:00 UK) before starting the season';
  END IF;

  UPDATE public.competition_seasons
  SET is_current = false
  WHERE is_current = true;

  UPDATE public.competition_seasons
  SET status = 'active',
      is_current = true,
      started_at = coalesce(started_at, now())
  WHERE id = p_season_id;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'competition_seasons'
      AND column_name = 'activated_at'
  ) THEN
    EXECUTE
      'UPDATE public.competition_seasons
       SET activated_at = coalesce(activated_at, now())
       WHERE id = $1'
    USING p_season_id;
  END IF;

  UPDATE public.global_settings
  SET league_phase = NULL, updated_at = now()
  WHERE id = 1;

  IF to_regprocedure('public.competition_stadium_snapshot_season_start(bigint)') IS NOT NULL THEN
    PERFORM public.competition_stadium_snapshot_season_start(p_season_id);
  END IF;

  IF to_regprocedure('public.competition_club_prestige_lock_season(bigint)') IS NOT NULL THEN
    PERFORM public.competition_club_prestige_lock_season(p_season_id);
  END IF;

  IF to_regprocedure('public.competition_reset_club_season_quotas()') IS NOT NULL THEN
    PERFORM public.competition_reset_club_season_quotas();
  ELSE
    IF to_regprocedure('public.club_reset_voluntary_contract_releases()') IS NOT NULL THEN
      PERFORM public.club_reset_voluntary_contract_releases();
    END IF;
    IF to_regprocedure('public.manager_reset_season_quotas()') IS NOT NULL THEN
      PERFORM public.manager_reset_season_quotas();
    END IF;
  END IF;

  IF to_regprocedure('public.club_owner_availability_carry_forward(bigint)') IS NOT NULL THEN
    PERFORM public.club_owner_availability_carry_forward(p_season_id);
  END IF;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_activate_season(bigint) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5) Slot assign / shuffle — size from ruleset
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_set_division_slots(
  p_season_id bigint,
  p_division text,
  p_slots jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_item jsonb;
  v_pos int;
  v_club text;
  v_seen_pos int[];
  v_seen_club text[];
  v_n int := public.competition_division_team_count(p_season_id, p_division);
BEGIN
  PERFORM public.competition_assert_fixture_season(p_season_id);
  PERFORM public.competition_assert_league_division(p_division);

  IF p_slots IS NULL OR jsonb_typeof(p_slots) <> 'array' THEN
    RAISE EXCEPTION 'Slots must be a JSON array';
  END IF;

  IF jsonb_array_length(p_slots) <> v_n THEN
    RAISE EXCEPTION 'Exactly % slot assignments required', v_n;
  END IF;

  v_seen_pos := ARRAY[]::int[];
  v_seen_club := ARRAY[]::text[];

  UPDATE public.competition_club_seasons
  SET league_position = NULL
  WHERE season_id = p_season_id
    AND division = p_division;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_slots)
  LOOP
    v_pos := (v_item ->> 'position')::int;
    v_club := trim(both '"' FROM (v_item ->> 'club'));

    IF v_pos IS NULL OR v_pos < 1 OR v_pos > v_n THEN
      RAISE EXCEPTION 'Each slot needs position 1–%', v_n;
    END IF;

    IF v_club IS NULL OR v_club = '' THEN
      RAISE EXCEPTION 'Each slot needs a club';
    END IF;

    IF v_pos = ANY (v_seen_pos) THEN
      RAISE EXCEPTION 'Duplicate position %', v_pos;
    END IF;

    IF v_club = ANY (v_seen_club) THEN
      RAISE EXCEPTION 'Duplicate club %', v_club;
    END IF;

    v_seen_pos := v_seen_pos || v_pos;
    v_seen_club := v_seen_club || v_club;

    UPDATE public.competition_club_seasons
    SET league_position = v_pos
    WHERE season_id = p_season_id
      AND club_short_name = v_club
      AND division = p_division;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Club % is not in division % for this season', v_club, p_division;
    END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_shuffle_division_slots(
  p_season_id bigint,
  p_division text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_clubs text[];
  v_slots jsonb := '[]'::jsonb;
  v_i int;
  v_n int := public.competition_division_team_count(p_season_id, p_division);
BEGIN
  PERFORM public.competition_assert_fixture_season(p_season_id);
  PERFORM public.competition_assert_league_division(p_division);

  SELECT array_agg(club_short_name ORDER BY random())
  INTO v_clubs
  FROM public.competition_club_seasons
  WHERE season_id = p_season_id
    AND division = p_division;

  IF coalesce(array_length(v_clubs, 1), 0) <> v_n THEN
    RAISE EXCEPTION 'Division must have exactly % clubs', v_n;
  END IF;

  FOR v_i IN 1..v_n
  LOOP
    v_slots := v_slots || jsonb_build_object(
      'position', v_i,
      'club', v_clubs[v_i]
    );
  END LOOP;

  PERFORM public.competition_set_division_slots(p_season_id, p_division, v_slots);

  RETURN v_slots;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_set_division_slots(bigint, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_shuffle_division_slots(bigint, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6) S2 Championship phase-1 fixtures (10 clubs × 3 = 27 MDs)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_generate_championship_s2_phase1(
  p_season_id bigint,
  p_division text,
  p_shuffle_slots boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_teams text[];
  v_rot text[];
  v_round int;
  v_leg int;
  v_matchday int;
  v_i int;
  v_home text;
  v_away text;
  v_a text;
  v_b text;
  v_cal record;
  v_weather text;
  v_inserted bigint := 0;
  v_home_count jsonb := '{}'::jsonb;
  v_h int;
  v_aw int;
BEGIN
  IF public.competition_season_ruleset(p_season_id) <> 's2_ch10' THEN
    RAISE EXCEPTION 'S2 Championship generator requires ruleset s2_ch10';
  END IF;
  IF p_division NOT IN ('championship_a', 'championship_b') THEN
    RAISE EXCEPTION 'S2 phase-1 generator is Championship only';
  END IF;

  PERFORM public.competition_assert_fixture_season(p_season_id);
  PERFORM public.competition_assert_league_division(p_division);

  IF p_shuffle_slots THEN
    PERFORM public.competition_shuffle_division_slots(p_season_id, p_division);
  END IF;

  SELECT count(*) INTO v_i
  FROM public.competition_club_seasons
  WHERE season_id = p_season_id
    AND division = p_division
    AND league_position BETWEEN 1 AND 10;

  IF v_i <> 10 THEN
    RAISE EXCEPTION 'Assign all 10 table slots before generating (have %)', v_i;
  END IF;

  SELECT array_agg(club_short_name ORDER BY league_position)
  INTO v_teams
  FROM public.competition_club_seasons
  WHERE season_id = p_season_id
    AND division = p_division;

  DELETE FROM public.competition_fixtures
  WHERE season_id = p_season_id
    AND division = p_division
    AND competition_type = 'league';

  DELETE FROM public.competition_championship_splits
  WHERE season_id = p_season_id
    AND division = p_division;

  -- Three single round-robins (9+9+9). Legs 1–2 mirror venues; leg 3 balances homes.
  FOR v_leg IN 1..3
  LOOP
    v_rot := v_teams;
    FOR v_round IN 1..9
    LOOP
      v_matchday := (v_leg - 1) * 9 + v_round;
      SELECT * INTO v_cal FROM public.competition_matchday_calendar(v_matchday);
      v_weather := public.competition_weather_for_month(v_cal.gpsl_month);

      FOR v_i IN 1..5
      LOOP
        IF v_i = 1 THEN
          v_a := v_rot[1];
          v_b := v_rot[10];
        ELSE
          v_a := v_rot[v_i];
          v_b := v_rot[11 - v_i];
        END IF;

        IF v_leg = 1 THEN
          IF (v_round % 2) = 1 THEN
            v_home := v_a; v_away := v_b;
          ELSE
            v_home := v_b; v_away := v_a;
          END IF;
        ELSIF v_leg = 2 THEN
          -- Mirror of leg 1 pairing parity
          IF (v_round % 2) = 1 THEN
            v_home := v_b; v_away := v_a;
          ELSE
            v_home := v_a; v_away := v_b;
          END IF;
        ELSE
          -- Prefer the side with fewer homes so far
          v_h := coalesce((v_home_count ->> v_a)::int, 0);
          v_aw := coalesce((v_home_count ->> v_b)::int, 0);
          IF v_h <= v_aw THEN
            v_home := v_a; v_away := v_b;
          ELSE
            v_home := v_b; v_away := v_a;
          END IF;
        END IF;

        INSERT INTO public.competition_fixtures (
          season_id, division, competition_type, matchday,
          gpsl_month, week_in_month,
          home_club_short_name, away_club_short_name, weather,
          league_phase
        )
        VALUES (
          p_season_id, p_division, 'league', v_matchday,
          v_cal.gpsl_month, v_cal.week_in_month,
          v_home, v_away, v_weather,
          1
        );

        v_home_count := jsonb_set(
          v_home_count,
          ARRAY[v_home],
          to_jsonb(coalesce((v_home_count ->> v_home)::int, 0) + 1)
        );
        v_inserted := v_inserted + 1;
      END LOOP;

      v_rot := ARRAY[v_rot[1], v_rot[10]] || v_rot[2:9];
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'division', p_division,
    'ruleset', 's2_ch10',
    'phase', 1,
    'fixtures_created', v_inserted,
    'matchdays', 27,
    'note', 'Generate phase 2 after MD27 via competition_lock_championship_split + competition_generate_championship_s2_phase2'
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_generate_championship_s2_phase1(bigint, text, boolean)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 7) Lock split (top 5 / bottom 5) after MD27 — positions cannot cross
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_lock_championship_split(
  p_season_id bigint,
  p_division text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_top text[];
  v_bottom text[];
  v_left int;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF public.competition_season_ruleset(p_season_id) <> 's2_ch10' THEN
    RAISE EXCEPTION 'Split lock is only for ruleset s2_ch10';
  END IF;
  IF p_division NOT IN ('championship_a', 'championship_b') THEN
    RAISE EXCEPTION 'Championship division required';
  END IF;

  SELECT count(*) INTO v_left
  FROM public.competition_fixtures f
  WHERE f.season_id = p_season_id
    AND f.division = p_division
    AND f.competition_type = 'league'
    AND f.league_phase = 1
    AND f.matchday <= 27
    AND f.status IS DISTINCT FROM 'played';

  IF v_left > 0 THEN
    RAISE EXCEPTION 'Phase 1 incomplete — % fixtures still unplayed through MD27', v_left;
  END IF;

  SELECT array_agg(s.club_short_name ORDER BY s.table_position)
  INTO v_top
  FROM public.competition_standings_live s
  WHERE s.season_id = p_season_id
    AND s.division = p_division
    AND s.table_position BETWEEN 1 AND 5;

  SELECT array_agg(s.club_short_name ORDER BY s.table_position)
  INTO v_bottom
  FROM public.competition_standings_live s
  WHERE s.season_id = p_season_id
    AND s.division = p_division
    AND s.table_position BETWEEN 6 AND 10;

  IF coalesce(array_length(v_top, 1), 0) <> 5 OR coalesce(array_length(v_bottom, 1), 0) <> 5 THEN
    RAISE EXCEPTION 'Need standings for 10 clubs to lock split (top %, bottom %)',
      coalesce(array_length(v_top, 1), 0),
      coalesce(array_length(v_bottom, 1), 0);
  END IF;

  INSERT INTO public.competition_championship_splits AS t (
    season_id, division, locked_at, locked_after_matchday, top_clubs, bottom_clubs
  )
  VALUES (p_season_id, p_division, now(), 27, v_top, v_bottom)
  ON CONFLICT (season_id, division) DO UPDATE
  SET locked_at = excluded.locked_at,
      top_clubs = excluded.top_clubs,
      bottom_clubs = excluded.bottom_clubs,
      phase2_generated_at = NULL;

  RETURN jsonb_build_object(
    'ok', true,
    'division', p_division,
    'top', v_top,
    'bottom', v_bottom
  );
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.competition_lock_championship_split(bigint, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8) Phase 2 — each half single RR (5 MDs, 4 games + 1 bye each)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_generate_championship_s2_phase2(
  p_season_id bigint,
  p_division text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_split public.competition_championship_splits%ROWTYPE;
  v_group text[];
  v_rot text[];
  v_round int;
  v_matchday int;
  v_i int;
  v_a text;
  v_b text;
  v_home text;
  v_away text;
  v_cal record;
  v_weather text;
  v_inserted bigint := 0;
  v_half text;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  IF public.competition_season_ruleset(p_season_id) <> 's2_ch10' THEN
    RAISE EXCEPTION 'Phase 2 generator requires ruleset s2_ch10';
  END IF;

  SELECT * INTO v_split
  FROM public.competition_championship_splits
  WHERE season_id = p_season_id AND division = p_division;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lock the Championship split first';
  END IF;

  DELETE FROM public.competition_fixtures
  WHERE season_id = p_season_id
    AND division = p_division
    AND competition_type = 'league'
    AND league_phase = 2;

  FOREACH v_half IN ARRAY ARRAY['top', 'bottom']
  LOOP
    IF v_half = 'top' THEN
      v_group := v_split.top_clubs;
    ELSE
      v_group := v_split.bottom_clubs;
    END IF;

    -- 5 clubs → pad with NULL bye sentinel for circle method
    v_rot := v_group || ARRAY[NULL::text];

    FOR v_round IN 1..5
    LOOP
      v_matchday := 27 + v_round;
      SELECT * INTO v_cal FROM public.competition_matchday_calendar(v_matchday);
      v_weather := public.competition_weather_for_month(v_cal.gpsl_month);

      FOR v_i IN 1..3
      LOOP
        IF v_i = 1 THEN
          v_a := v_rot[1];
          v_b := v_rot[6];
        ELSE
          v_a := v_rot[v_i];
          v_b := v_rot[7 - v_i];
        END IF;

        IF v_a IS NULL OR v_b IS NULL THEN
          CONTINUE; -- bye
        END IF;

        IF (v_round % 2) = 1 THEN
          v_home := v_a; v_away := v_b;
        ELSE
          v_home := v_b; v_away := v_a;
        END IF;

        INSERT INTO public.competition_fixtures (
          season_id, division, competition_type, matchday,
          gpsl_month, week_in_month,
          home_club_short_name, away_club_short_name, weather,
          league_phase
        )
        VALUES (
          p_season_id, p_division, 'league', v_matchday,
          v_cal.gpsl_month, v_cal.week_in_month,
          v_home, v_away, v_weather,
          2
        );
        v_inserted := v_inserted + 1;
      END LOOP;

      v_rot := ARRAY[v_rot[1], v_rot[6]] || v_rot[2:5];
    END LOOP;
  END LOOP;

  UPDATE public.competition_championship_splits
  SET phase2_generated_at = now()
  WHERE season_id = p_season_id AND division = p_division;

  RETURN jsonb_build_object(
    'ok', true,
    'division', p_division,
    'phase', 2,
    'fixtures_created', v_inserted,
    'matchdays', '28-32',
    'note', 'Table bands locked: places 1–5 and 6–10 cannot cross after the split'
  );
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.competition_generate_championship_s2_phase2(bigint, text)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 9) Dispatch generate_league_fixtures — S1 / SL unchanged
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_generate_league_fixtures(
  p_season_id bigint,
  p_division text,
  p_shuffle_slots boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_teams text[];
  v_round int;
  v_matchday int;
  v_i int;
  v_home text;
  v_away text;
  v_a text;
  v_b text;
  v_cal record;
  v_weather text;
  v_inserted bigint := 0;
BEGIN
  IF public.competition_season_ruleset(p_season_id) = 's2_ch10'
     AND p_division IN ('championship_a', 'championship_b') THEN
    RETURN public.competition_generate_championship_s2_phase1(
      p_season_id, p_division, p_shuffle_slots
    );
  END IF;

  PERFORM public.competition_assert_fixture_season(p_season_id);
  PERFORM public.competition_assert_league_division(p_division);

  IF p_shuffle_slots THEN
    PERFORM public.competition_shuffle_division_slots(p_season_id, p_division);
  END IF;

  SELECT count(*) INTO v_i
  FROM public.competition_club_seasons
  WHERE season_id = p_season_id
    AND division = p_division
    AND league_position BETWEEN 1 AND 20;

  IF v_i <> 20 THEN
    RAISE EXCEPTION 'Assign all 20 table slots before generating (have %)', v_i;
  END IF;

  SELECT array_agg(club_short_name ORDER BY league_position)
  INTO v_teams
  FROM public.competition_club_seasons
  WHERE season_id = p_season_id
    AND division = p_division;

  DELETE FROM public.competition_fixtures
  WHERE season_id = p_season_id
    AND division = p_division
    AND competition_type = 'league';

  FOR v_round IN 1..19
  LOOP
    v_matchday := v_round;
    SELECT * INTO v_cal FROM public.competition_matchday_calendar(v_matchday);
    v_weather := public.competition_weather_for_month(v_cal.gpsl_month);

    FOR v_i IN 1..10
    LOOP
      IF v_i = 1 THEN
        v_a := v_teams[1];
        v_b := v_teams[20];
      ELSE
        v_a := v_teams[v_i];
        v_b := v_teams[21 - v_i];
      END IF;

      IF (v_round % 2) = 1 THEN
        v_home := v_a;
        v_away := v_b;
      ELSE
        v_home := v_b;
        v_away := v_a;
      END IF;

      INSERT INTO public.competition_fixtures (
        season_id, division, competition_type, matchday,
        gpsl_month, week_in_month,
        home_club_short_name, away_club_short_name, weather,
        league_phase
      )
      VALUES (
        p_season_id, p_division, 'league', v_matchday,
        v_cal.gpsl_month, v_cal.week_in_month,
        v_home, v_away, v_weather,
        1
      );

      v_inserted := v_inserted + 1;
    END LOOP;

    v_teams := ARRAY[v_teams[1], v_teams[20]] || v_teams[2:19];
  END LOOP;

  v_teams := NULL;
  SELECT array_agg(club_short_name ORDER BY league_position)
  INTO v_teams
  FROM public.competition_club_seasons
  WHERE season_id = p_season_id
    AND division = p_division;

  FOR v_round IN 1..19
  LOOP
    v_matchday := v_round + 19;
    SELECT * INTO v_cal FROM public.competition_matchday_calendar(v_matchday);
    v_weather := public.competition_weather_for_month(v_cal.gpsl_month);

    FOR v_i IN 1..10
    LOOP
      IF v_i = 1 THEN
        v_a := v_teams[1];
        v_b := v_teams[20];
      ELSE
        v_a := v_teams[v_i];
        v_b := v_teams[21 - v_i];
      END IF;

      IF (v_round % 2) = 1 THEN
        v_home := v_b;
        v_away := v_a;
      ELSE
        v_home := v_a;
        v_away := v_b;
      END IF;

      INSERT INTO public.competition_fixtures (
        season_id, division, competition_type, matchday,
        gpsl_month, week_in_month,
        home_club_short_name, away_club_short_name, weather,
        league_phase
      )
      VALUES (
        p_season_id, p_division, 'league', v_matchday,
        v_cal.gpsl_month, v_cal.week_in_month,
        v_home, v_away, v_weather,
        1
      );

      v_inserted := v_inserted + 1;
    END LOOP;

    v_teams := ARRAY[v_teams[1], v_teams[20]] || v_teams[2:19];
  END LOOP;

  RETURN jsonb_build_object(
    'division', p_division,
    'fixtures_created', v_inserted,
    'matchdays', 38,
    'ruleset', public.competition_season_ruleset(p_season_id)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_generate_league_fixtures(bigint, text, boolean)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 10) Prestige bands helper (JS + future cup SQL)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_prestige_cup_for_position(
  p_season_id bigint,
  p_division text,
  p_position int
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_ruleset text := public.competition_season_ruleset(p_season_id);
BEGIN
  IF p_division = 'superleague' THEN
    IF p_position <= 8 THEN RETURN 'Super8'; END IF;
    IF p_position <= 16 THEN RETURN 'Plate'; END IF;
    IF p_position <= 20 THEN RETURN 'Shield'; END IF;
    RETURN NULL;
  END IF;

  IF v_ruleset = 's2_ch10' THEN
    -- Championship 10-club bands (no 16v17 Shield/Bowl playoff)
    IF p_position <= 2 THEN RETURN 'Plate'; END IF;
    IF p_position BETWEEN 3 AND 7 THEN RETURN 'Shield'; END IF;
    IF p_position BETWEEN 8 AND 10 THEN RETURN 'Bowl'; END IF;
    RETURN NULL;
  END IF;

  IF p_position <= 4 THEN RETURN 'Plate'; END IF;
  IF p_position BETWEEN 5 AND 15 THEN RETURN 'Shield'; END IF;
  IF p_position >= 18 THEN RETURN 'Bowl'; END IF;
  RETURN NULL;
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.competition_prestige_cup_for_position(bigint, text, int)
  TO authenticated;

COMMENT ON FUNCTION public.competition_generate_championship_s2_phase1 IS
  'Season 2 only. Current season ruleset s1 never calls this.';
