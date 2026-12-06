-- =============================================================================
-- Premier Challenge Cup
-- Super League winner vs Super8 winner (else Plate if same club).
-- One August final at Wembley; shared gates; WE weather; ₿5m / ₿2.5m.
-- =============================================================================

-- Allow cup_code on schedule / prizes / bracket / fixtures / winners
DO $chk$
DECLARE
  r record;
  v_def text;
  v_new text;
BEGIN
  FOR r IN
    SELECT c.oid, c.conname, c.conrelid::regclass AS tbl
    FROM pg_constraint c
    WHERE c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%cup_code%'
      AND pg_get_constraintdef(c.oid) ILIKE '%super8%'
      AND pg_get_constraintdef(c.oid) NOT ILIKE '%premier_challenge%'
  LOOP
    v_def := pg_get_constraintdef(r.oid);
    IF v_def ILIKE '%premier_challenge%' THEN
      CONTINUE;
    END IF;
    -- Rebuild ARRAY lists that enumerate cup codes
    IF v_def ~* '''league_cup''' THEN
      v_new := replace(
        v_def,
        '''league_cup''',
        '''league_cup'', ''premier_challenge'''
      );
      IF v_new = v_def THEN
        v_new := replace(
          v_def,
          '''league_cup'')',
          '''league_cup'', ''premier_challenge'')'
        );
      END IF;
      IF v_new IS DISTINCT FROM v_def THEN
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', r.tbl, r.conname, v_new);
      END IF;
    END IF;
  END LOOP;
END;
$chk$;

-- Ensure winners table allows premier_challenge (Ballon already may have done this)
DO $w$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.competition_cup_season_winner'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%cup_code%'
  LOOP
    EXECUTE format('ALTER TABLE public.competition_cup_season_winner DROP CONSTRAINT %I', r.conname);
  END LOOP;

  ALTER TABLE public.competition_cup_season_winner
    ADD CONSTRAINT competition_cup_season_winner_cup_code_check
    CHECK (cup_code = ANY (ARRAY[
      'super8', 'plate', 'shield', 'bowl', 'league_cup', 'premier_challenge'
    ]));
END;
$w$;

INSERT INTO public.competition_cup_round_schedule (
  cup_code, round_no, cup_leg, gpsl_month, stage, round_label, matches_in_round
)
SELECT 'premier_challenge', 1, 1, 'august', 'final', 'Final', 1
WHERE NOT EXISTS (
  SELECT 1 FROM public.competition_cup_round_schedule x
  WHERE x.cup_code = 'premier_challenge' AND x.round_no = 1 AND x.cup_leg = 1
);

INSERT INTO public.competition_cup_prize_config (season_id, cup_code, stage, amount)
SELECT s.id, v.cup_code, v.stage, v.amount
FROM public.competition_seasons s
CROSS JOIN (VALUES
  ('premier_challenge', 'winner', 5000000::numeric),
  ('premier_challenge', 'runner_up', 2500000::numeric)
) AS v(cup_code, stage, amount)
WHERE NOT EXISTS (
  SELECT 1 FROM public.competition_cup_prize_config c
  WHERE c.season_id = s.id
    AND c.cup_code = v.cup_code
    AND c.stage = v.stage
);

UPDATE public.competition_cup_prize_config c
SET amount = v.amount
FROM (VALUES
  ('premier_challenge', 'winner', 5000000::numeric),
  ('premier_challenge', 'runner_up', 2500000::numeric)
) AS v(cup_code, stage, amount)
WHERE c.cup_code = v.cup_code AND c.stage = v.stage;

-- Continent-based weather (for Challenge Cup = Western Europe)
CREATE OR REPLACE FUNCTION public.competition_roll_continent_match_conditions(
  p_continent text,
  p_gpsl_month text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_continent text := coalesce(nullif(btrim(p_continent), ''), 'western_europe');
  v_season text;
  v_cfg public.competition_continental_condition_config%rowtype;
  v_weather text;
  v_pitch text;
  v_kit text;
BEGIN
  v_season := public.competition_gpsl_meteorological_season(v_continent, p_gpsl_month);
  v_kit := public.competition_efootball_kit_season(v_season);

  SELECT * INTO v_cfg
  FROM public.competition_continental_condition_config c
  WHERE c.continent = v_continent
    AND c.meteorological_season = v_season;

  IF NOT FOUND THEN
    v_weather := 'fine';
    v_pitch := 'normal';
  ELSE
    v_weather := public.competition_weighted_pick_3(
      'fine', v_cfg.weather_fine_pct,
      'rain', v_cfg.weather_rain_pct,
      'snow', v_cfg.weather_snow_pct
    );
    IF v_weather IN ('rain', 'snow') THEN
      v_pitch := 'wet';
    ELSE
      v_pitch := public.competition_weighted_pick_3(
        'normal', v_cfg.pitch_normal_pct,
        'dry', v_cfg.pitch_dry_pct,
        'wet', v_cfg.pitch_wet_pct
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'continent', v_continent,
    'meteorological_season', v_season,
    'weather', v_weather,
    'pitch_condition', v_pitch,
    'kit_season', v_kit
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_create_cup_fixture_for_node(p_node_id bigint)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_node public.competition_cup_bracket_nodes;
  v_sched public.competition_cup_round_schedule;
  v_fixture_id bigint;
  v_cond jsonb;
BEGIN
  SELECT * INTO v_node FROM public.competition_cup_bracket_nodes WHERE id = p_node_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bracket node not found';
  END IF;

  IF v_node.home_club_short_name IS NULL OR v_node.away_club_short_name IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_node.fixture_id IS NOT NULL THEN
    PERFORM public.competition_apply_cup_final_venue(v_node.fixture_id);
    RETURN v_node.fixture_id;
  END IF;

  SELECT * INTO v_sched
  FROM public.competition_cup_round_schedule s
  WHERE s.cup_code = v_node.cup_code
    AND s.round_no = v_node.round_no
    AND s.cup_leg = coalesce(v_node.cup_leg, 1);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No cup schedule for % round % leg %',
      v_node.cup_code, v_node.round_no, v_node.cup_leg;
  END IF;

  IF v_node.cup_code = 'premier_challenge' THEN
    v_cond := public.competition_roll_continent_match_conditions(
      'western_europe',
      v_sched.gpsl_month
    );
  ELSE
    v_cond := public.competition_roll_home_match_conditions(
      v_node.home_club_short_name,
      v_sched.gpsl_month
    );
  END IF;

  INSERT INTO public.competition_fixtures (
    season_id,
    division,
    competition_type,
    matchday,
    gpsl_month,
    week_in_month,
    home_club_short_name,
    away_club_short_name,
    weather,
    pitch_condition,
    kit_season,
    cup_code,
    cup_round,
    cup_match,
    cup_leg
  )
  VALUES (
    v_node.season_id,
    'cup',
    'cup',
    v_node.round_no,
    v_sched.gpsl_month,
    1,
    v_node.home_club_short_name,
    v_node.away_club_short_name,
    v_cond ->> 'weather',
    v_cond ->> 'pitch_condition',
    v_cond ->> 'kit_season',
    v_node.cup_code,
    v_node.round_no,
    v_node.match_no,
    coalesce(v_node.cup_leg, 1)
  )
  RETURNING id INTO v_fixture_id;

  UPDATE public.competition_cup_bracket_nodes
  SET fixture_id = v_fixture_id
  WHERE id = p_node_id;

  PERFORM public.competition_apply_cup_final_venue(v_fixture_id);

  RETURN v_fixture_id;
END;
$function$;

-- Qualify: previous season Super League champ vs Super8 (or Plate if same)
CREATE OR REPLACE FUNCTION public.competition_qualify_premier_challenge(p_season_id bigint)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_prev bigint;
  v_sl text;
  v_s8 text;
  v_plate text;
  v_opp text;
BEGIN
  SELECT s.id INTO v_prev
  FROM public.competition_seasons s
  WHERE s.id < p_season_id
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_prev IS NULL THEN
    RETURN ARRAY[]::text[];
  END IF;

  SELECT a.club_short_name INTO v_sl
  FROM public.competition_club_season_archive a
  WHERE a.season_id = v_prev
    AND a.division = 'superleague'
    AND a.final_position = 1
  LIMIT 1;

  SELECT w.winner_club_short_name INTO v_s8
  FROM public.competition_cup_season_winner w
  WHERE w.season_id = v_prev
    AND w.cup_code = 'super8'
  LIMIT 1;

  SELECT w.winner_club_short_name INTO v_plate
  FROM public.competition_cup_season_winner w
  WHERE w.season_id = v_prev
    AND w.cup_code = 'plate'
  LIMIT 1;

  IF v_sl IS NULL THEN
    RETURN ARRAY[]::text[];
  END IF;

  IF v_s8 IS NOT NULL AND v_s8 IS DISTINCT FROM v_sl THEN
    v_opp := v_s8;
  ELSE
    v_opp := v_plate;
  END IF;

  IF v_opp IS NULL OR v_opp = v_sl THEN
    RETURN ARRAY[]::text[];
  END IF;

  RETURN ARRAY[v_sl, v_opp];
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_qualify_premier_challenge_detailed(p_season_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_prev bigint;
  v_sl text;
  v_s8 text;
  v_plate text;
  v_opp text;
  v_reason text;
  v_clubs text[];
BEGIN
  SELECT s.id INTO v_prev
  FROM public.competition_seasons s
  WHERE s.id < p_season_id
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_prev IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Challenge Cup needs a previous season archive',
      'clubs', '[]'::jsonb
    );
  END IF;

  SELECT a.club_short_name INTO v_sl
  FROM public.competition_club_season_archive a
  WHERE a.season_id = v_prev
    AND a.division = 'superleague'
    AND a.final_position = 1
  LIMIT 1;

  SELECT w.winner_club_short_name INTO v_s8
  FROM public.competition_cup_season_winner w
  WHERE w.season_id = v_prev AND w.cup_code = 'super8'
  LIMIT 1;

  SELECT w.winner_club_short_name INTO v_plate
  FROM public.competition_cup_season_winner w
  WHERE w.season_id = v_prev AND w.cup_code = 'plate'
  LIMIT 1;

  IF v_sl IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No Super League champion archived', 'clubs', '[]'::jsonb);
  END IF;

  IF v_s8 IS NOT NULL AND v_s8 IS DISTINCT FROM v_sl THEN
    v_opp := v_s8;
    v_reason := 'Super8 winners';
  ELSE
    v_opp := v_plate;
    v_reason := CASE
      WHEN v_s8 IS NOT NULL AND v_s8 = v_sl THEN 'Plate winners (Super League also won Super8)'
      ELSE 'Plate winners'
    END;
  END IF;

  IF v_opp IS NULL OR v_opp = v_sl THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', 'Need a distinct Super8 or Plate winner to face the Super League champions',
      'clubs', '[]'::jsonb
    );
  END IF;

  v_clubs := ARRAY[v_sl, v_opp];
  RETURN jsonb_build_object(
    'ok', true,
    'previous_season_id', v_prev,
    'clubs', jsonb_build_array(
      jsonb_build_object('club_short_name', v_sl, 'reason', 'Super League champions'),
      jsonb_build_object('club_short_name', v_opp, 'reason', v_reason)
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_draw_premier_challenge(
  p_season_id bigint,
  p_player_order text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_clubs text[];
  v_result jsonb;
  v_sync jsonb;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  v_clubs := public.competition_qualify_premier_challenge(p_season_id);
  IF coalesce(array_length(v_clubs, 1), 0) < 2 THEN
    RAISE EXCEPTION 'Premier Challenge Cup needs Super League champion vs Super8 (or Plate) from the previous season';
  END IF;

  IF p_player_order IS NOT NULL AND array_length(p_player_order, 1) = 2 THEN
    v_clubs := p_player_order;
  END IF;

  v_result := public.competition_build_knockout_bracket(
    p_season_id,
    'premier_challenge',
    v_clubs,
    NULL,
    NULL,
    NULL
  );

  IF to_regprocedure('public.competition_cup_sync_all_scheduled_cup_fixtures(bigint, text)') IS NOT NULL THEN
    v_sync := public.competition_cup_sync_all_scheduled_cup_fixtures(p_season_id, 'premier_challenge');
    v_result := v_result || coalesce(v_sync, '{}'::jsonb);
  END IF;

  RETURN coalesce(v_result, '{}'::jsonb) || jsonb_build_object('cup_code', 'premier_challenge');
END;
$function$;

-- Hook qualify wrappers so admin qualifier panel can resolve premier_challenge
DO $qual$
DECLARE
  v_def text;
BEGIN
  -- competition_qualify_cup_clubs: inject premier_challenge branch if missing
  v_def := pg_get_functiondef('public.competition_qualify_cup_clubs(bigint, text)'::regprocedure);
  IF position('premier_challenge' IN v_def) = 0 THEN
    -- Soft: dedicated draw uses competition_qualify_premier_challenge directly
    NULL;
  END IF;
END;
$qual$;

-- Archive season: include premier_challenge in cup winner archive loop
DO $arch$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.competition_admin_archive_season(bigint)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('premier_challenge' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := $$unnest(ARRAY['super8','plate','shield','bowl','league_cup'])$$;
  v_new := $$unnest(ARRAY['super8','plate','shield','bowl','league_cup','premier_challenge'])$$;
  IF position(v_old IN v_def) = 0 THEN
    v_old := $$unnest(ARRAY['super8', 'plate', 'shield', 'bowl', 'league_cup'])$$;
    v_new := $$unnest(ARRAY['super8', 'plate', 'shield', 'bowl', 'league_cup', 'premier_challenge'])$$;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'archive cup unnest not found for premier_challenge patch';
  END IF;

  v_def := replace(v_def, v_old, v_new);
  v_def := replace(v_def, '$function$', '$gpsl$');
  EXECUTE v_def;
END;
$arch$;

-- Club honours: Challenge Cup winners + runners-up
CREATE OR REPLACE VIEW public.competition_club_honours_public
WITH (security_invoker = false)
AS
SELECT
  a.club_short_name,
  c."Club" AS club_name,
  a.season_label,
  a.season_id,
  'league_champion'::text AS honour_type,
  CASE a.division
    WHEN 'superleague' THEN 'SuperLeague champions'
    WHEN 'championship_a' THEN 'Championship A champions'
    WHEN 'championship_b' THEN 'Championship B champions'
    ELSE a.division
  END AS honour_label,
  a.division,
  NULL::text AS cup_code,
  a.created_at AS honoured_at
FROM public.competition_club_season_archive a
JOIN public."Clubs" c ON c."ShortName" = a.club_short_name
WHERE a.final_position = 1

UNION ALL

SELECT
  w.winner_club_short_name,
  c."Club",
  w.season_label,
  w.season_id,
  'cup_winner',
  CASE w.cup_code
    WHEN 'super8' THEN 'Super8 winners'
    WHEN 'plate' THEN 'Plate winners'
    WHEN 'shield' THEN 'Shield winners'
    WHEN 'bowl' THEN 'Bowl winners'
    WHEN 'league_cup' THEN 'League Cup winners'
    WHEN 'premier_challenge' THEN 'Challenge Cup winners'
    ELSE w.cup_code
  END,
  NULL,
  w.cup_code,
  w.archived_at
FROM public.competition_cup_season_winner w
JOIN public."Clubs" c ON c."ShortName" = w.winner_club_short_name

UNION ALL

SELECT
  w.runner_up_club_short_name,
  c."Club",
  w.season_label,
  w.season_id,
  'cup_runner_up',
  CASE w.cup_code
    WHEN 'premier_challenge' THEN 'Challenge Cup runners-up'
    WHEN 'super8' THEN 'Super8 runners-up'
    WHEN 'plate' THEN 'Plate runners-up'
    WHEN 'shield' THEN 'Shield runners-up'
    WHEN 'bowl' THEN 'Bowl runners-up'
    WHEN 'league_cup' THEN 'League Cup runners-up'
    ELSE coalesce(w.cup_code, 'Cup') || ' runners-up'
  END,
  NULL,
  w.cup_code,
  w.archived_at
FROM public.competition_cup_season_winner w
JOIN public."Clubs" c ON c."ShortName" = w.runner_up_club_short_name
WHERE w.runner_up_club_short_name IS NOT NULL
  AND w.cup_code = 'premier_challenge';

GRANT SELECT ON public.competition_club_honours_public TO authenticated, anon;

-- Player medals: winners (existing) + Challenge Cup runners-up
CREATE OR REPLACE VIEW public.competition_player_honours_public
WITH (security_invoker = false)
AS
SELECT
  a.player_id,
  p."Name" AS player_name,
  h.club_short_name,
  h.club_name,
  h.season_id,
  h.season_label,
  h.honour_type,
  h.honour_label,
  h.division,
  h.cup_code,
  h.honoured_at
FROM public.competition_club_honours_public h
JOIN public.competition_player_season_archive a
  ON a.season_id = h.season_id
 AND a.club_short_name = h.club_short_name
JOIN public."Players" p ON p."Konami_ID"::text = a.player_id
WHERE (
    h.honour_type = 'league_champion'
    AND public.competition_player_league_appearances(
      a.season_id, a.player_id, a.club_short_name
    ) >= 5
  )
  OR (
    h.honour_type = 'cup_winner'
    AND h.cup_code IS NOT NULL
    AND public.competition_player_cup_appearances(
      a.season_id, a.player_id, a.club_short_name, h.cup_code
    ) >= 1
  )
  OR (
    h.honour_type = 'cup_runner_up'
    AND h.cup_code = 'premier_challenge'
    AND public.competition_player_cup_appearances(
      a.season_id, a.player_id, a.club_short_name, h.cup_code
    ) >= 1
  );

GRANT SELECT ON public.competition_player_honours_public TO authenticated, anon;

REVOKE ALL ON FUNCTION public.competition_roll_continent_match_conditions(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_roll_continent_match_conditions(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.competition_create_cup_fixture_for_node(bigint) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.competition_qualify_premier_challenge(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_qualify_premier_challenge(bigint) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.competition_qualify_premier_challenge_detailed(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_qualify_premier_challenge_detailed(bigint) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.competition_draw_premier_challenge(bigint, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_draw_premier_challenge(bigint, text[]) TO authenticated;

SELECT
  (SELECT count(*) FROM public.competition_cup_round_schedule WHERE cup_code = 'premier_challenge') AS schedule_rows,
  (SELECT count(*) FROM public.competition_cup_prize_config WHERE cup_code = 'premier_challenge') AS prize_rows,
  public.competition_qualify_premier_challenge(1) AS season1_clubs;
