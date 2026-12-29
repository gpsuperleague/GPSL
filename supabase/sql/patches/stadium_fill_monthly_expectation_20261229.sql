-- =============================================================================
-- Stadium fill: monthly expectation move
--
-- At each GPSL month end:
--   league place better than expected  → fill +2.5%
--   league place equal to expected     → fill unchanged
--   league place worse than expected   → fill −5%
--
-- Floors: big 70%, medium 75%, low/small 80%.
-- Display can still rise to 115%. Gate revenue stays capped at 100%.
-- Prestige no longer sets a season fill ceiling.
--
-- Applying this patch does not replay months already played.
-- The next month-lock fill sync uses the new move.
-- Small clubs currently under 80% are lifted to 80%.
--
-- Run once in the Supabase SQL editor. Safe to re-run.
-- =============================================================================

ALTER TABLE public.global_settings
  ADD COLUMN IF NOT EXISTS stadium_month_above_pct numeric(5, 2) NOT NULL DEFAULT 2.50,
  ADD COLUMN IF NOT EXISTS stadium_month_met_pct numeric(5, 2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS stadium_month_below_pct numeric(5, 2) NOT NULL DEFAULT 5.00,
  ADD COLUMN IF NOT EXISTS stadium_floor_big_pct numeric(5, 2) NOT NULL DEFAULT 70.00,
  ADD COLUMN IF NOT EXISTS stadium_floor_medium_pct numeric(5, 2) NOT NULL DEFAULT 75.00,
  ADD COLUMN IF NOT EXISTS stadium_floor_low_pct numeric(5, 2) NOT NULL DEFAULT 80.00;

UPDATE public.global_settings
SET
  stadium_month_above_pct = 2.50,
  stadium_month_met_pct = 0.00,
  stadium_month_below_pct = 5.00,
  stadium_floor_big_pct = 70.00,
  stadium_floor_medium_pct = 75.00,
  stadium_floor_low_pct = 80.00,
  stadium_monthly_drift_pct = 2.50,
  updated_at = now()
WHERE id = 1;

CREATE OR REPLACE FUNCTION public.competition_stadium_club_floor(p_club_short_name text)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cfg public.global_settings;
  v_tier text;
BEGIN
  SELECT * INTO v_cfg FROM public.global_settings WHERE id = 1;
  v_tier := public.competition_club_tier(p_club_short_name);

  RETURN CASE v_tier
    WHEN 'big' THEN coalesce(v_cfg.stadium_floor_big_pct, 70)
    WHEN 'medium' THEN coalesce(v_cfg.stadium_floor_medium_pct, 75)
    ELSE coalesce(v_cfg.stadium_floor_low_pct, 80)
  END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_stadium_season_metrics(
  p_club_short_name text,
  p_season_id bigint DEFAULT NULL,
  p_division text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cfg public.global_settings;
  v_season_id bigint;
  v_division text;
  v_capacity int;
  v_tier text;
  v_prestige_rank smallint;
  v_club_count smallint;
  v_baseline_pos smallint;
  v_expected_pos smallint;
  v_actual_pos smallint;
  v_manager_rating smallint;
  v_lift numeric;
  v_lift_max numeric;
  v_league_expected numeric;
  v_league_actual numeric;
  v_cup_expected numeric;
  v_cup_actual numeric;
  v_expected_pts numeric;
  v_actual_pts numeric;
  v_gap numeric;
  v_band text;
  v_penalty numeric;
  v_prestige_base numeric;
  v_season_target numeric;
  v_rank_row record;
  v_standing_division text;
  v_status_ready boolean := false;
  v_floor numeric;
  v_level text;
  v_delta numeric;
BEGIN
  SELECT * INTO v_cfg FROM public.global_settings WHERE id = 1;

  v_season_id := public.competition_stadium_resolve_season_id(p_season_id);

  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('error', 'No competition season');
  END IF;

  IF p_division IS NULL THEN
    SELECT ccs.division INTO v_division
    FROM public.competition_club_seasons ccs
    WHERE ccs.season_id = v_season_id
      AND ccs.club_short_name = p_club_short_name
    LIMIT 1;
  ELSE
    v_division := p_division;
  END IF;

  SELECT coalesce(c."Capacity", 0)::int, c.manager_rating
  INTO v_capacity, v_manager_rating
  FROM public."Clubs" c
  WHERE c."ShortName" = p_club_short_name;

  v_tier := public.competition_club_tier(p_club_short_name);
  v_floor := public.competition_stadium_club_floor(p_club_short_name);

  SELECT count(*)::smallint INTO v_club_count
  FROM public."Clubs"
  WHERE "ShortName" <> 'FOREIGN';

  SELECT p.prestige_rank, p.rolling_points, p.composite_score, p.seasons_count
  INTO v_rank_row
  FROM public.competition_club_prestige_public p
  WHERE p.club_short_name = p_club_short_name;

  v_prestige_rank := coalesce(v_rank_row.prestige_rank, v_club_count);
  v_prestige_base := public.competition_stadium_prestige_base_fill(p_club_short_name);

  v_baseline_pos := public.competition_club_baseline_expected_position(
    v_prestige_rank,
    v_club_count
  );
  v_expected_pos := v_baseline_pos;

  IF v_tier IN ('medium', 'low')
    AND v_manager_rating IS NOT NULL
    AND v_manager_rating > v_cfg.stadium_manager_lift_threshold
  THEN
    v_lift_max := CASE v_tier
      WHEN 'low' THEN v_cfg.stadium_manager_lift_max_positions_low
      ELSE v_cfg.stadium_manager_lift_max_positions_med
    END;

    v_lift := (
      (v_manager_rating - v_cfg.stadium_manager_lift_threshold)::numeric
      / greatest(v_cfg.stadium_manager_lift_max_rating - v_cfg.stadium_manager_lift_threshold, 1)
    ) * v_lift_max;

    v_expected_pos := greatest(
      1::smallint,
      (v_baseline_pos - round(v_lift))::smallint
    );
  END IF;

  SELECT cs.division, cs.final_position
  INTO v_standing_division, v_actual_pos
  FROM public.competition_club_season_standing(v_season_id, p_club_short_name) cs;

  v_actual_pos := coalesce(v_actual_pos, 10);

  v_league_expected := public.competition_club_league_points(
    coalesce(v_division, v_standing_division, 'superleague'),
    v_expected_pos
  );

  v_cup_expected := public.competition_club_expected_cup_points(
    coalesce(v_division, v_standing_division, 'superleague'),
    v_expected_pos
  );

  SELECT
    (live ->> 'league_points')::numeric,
    (live ->> 'cup_points')::numeric
  INTO v_league_actual, v_cup_actual
  FROM public.competition_club_live_season_points(v_season_id, p_club_short_name) live;

  v_league_actual := coalesce(v_league_actual, 0);
  v_cup_actual := coalesce(v_cup_actual, 0);

  v_expected_pts :=
    v_league_expected * v_cfg.stadium_league_expect_weight
    + v_cup_expected * v_cfg.stadium_cup_expect_weight;

  v_actual_pts :=
    v_league_actual * v_cfg.stadium_league_perf_weight
    + v_cup_actual * v_cfg.stadium_cup_perf_weight;

  v_gap := v_actual_pts - v_expected_pts;
  v_status_ready := public.competition_stadium_performance_status_ready(v_season_id);

  IF v_status_ready THEN
    v_band := public.competition_stadium_performance_band(v_gap, v_expected_pts, v_cfg);
    v_penalty := public.competition_stadium_performance_penalty(v_band, v_cfg);
  ELSE
    v_band := NULL;
    v_penalty := 0;
    v_gap := NULL;
  END IF;

  -- Monthly fill uses league place against expected place.
  IF NOT v_status_ready OR v_actual_pos IS NULL OR v_expected_pos IS NULL THEN
    v_level := NULL;
    v_delta := 0;
  ELSIF v_actual_pos < v_expected_pos THEN
    v_level := 'above';
    v_delta := coalesce(v_cfg.stadium_month_above_pct, 2.5);
  ELSIF v_actual_pos = v_expected_pos THEN
    v_level := 'met';
    v_delta := coalesce(v_cfg.stadium_month_met_pct, 0);
  ELSE
    v_level := 'below';
    v_delta := -abs(coalesce(v_cfg.stadium_month_below_pct, 5));
  END IF;

  -- Any club can climb to the display ceiling. Prestige no longer caps the season.
  v_season_target := v_cfg.stadium_max_display_fill_pct;

  RETURN jsonb_build_object(
    'club_short_name', p_club_short_name,
    'season_id', v_season_id,
    'division', coalesce(v_division, v_standing_division),
    'capacity', v_capacity,
    'club_tier', v_tier,
    'prestige_rank', v_prestige_rank,
    'rolling_points', coalesce(v_rank_row.rolling_points, 0),
    'seasons_in_roll', coalesce(v_rank_row.seasons_count, 0),
    'composite_score', coalesce(v_rank_row.composite_score, 0),
    'manager_rating', v_manager_rating,
    'baseline_expected_position', v_baseline_pos,
    'expected_position', v_expected_pos,
    'actual_position', CASE WHEN v_status_ready THEN v_actual_pos ELSE NULL END,
    'league_expected_points', round(v_league_expected, 2),
    'league_actual_points', round(v_league_actual, 2),
    'cup_expected_points', round(v_cup_expected, 2),
    'cup_actual_points', round(v_cup_actual, 2),
    'expected_points', round(v_expected_pts, 2),
    'actual_points', CASE WHEN v_status_ready THEN round(v_actual_pts, 2) ELSE NULL END,
    'performance_gap', CASE WHEN v_status_ready THEN round(v_gap, 2) ELSE NULL END,
    'performance_band', v_band,
    'performance_status_ready', v_status_ready,
    'performance_penalty_pct', v_penalty,
    'prestige_base_fill_pct', v_prestige_base,
    'season_target_fill_pct', round(v_season_target, 2),
    'min_fill_pct', v_floor,
    'target_fill_pct', v_cfg.stadium_target_fill_pct,
    'max_display_fill_pct', v_cfg.stadium_max_display_fill_pct,
    'monthly_drift_pct', v_cfg.stadium_monthly_drift_pct,
    'fill_expectation_level', v_level,
    'fill_month_delta_pct', v_delta,
    'floor_big_pct', coalesce(v_cfg.stadium_floor_big_pct, 70),
    'floor_medium_pct', coalesce(v_cfg.stadium_floor_medium_pct, 75),
    'floor_low_pct', coalesce(v_cfg.stadium_floor_low_pct, 80)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_stadium_sync_fill_state(
  p_club_short_name text,
  p_season_id bigint DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cfg public.global_settings;
  v_season_id bigint;
  v_metrics jsonb;
  v_display numeric;
  v_floor numeric;
  v_delta numeric;
  v_active_month_name text;
  v_active_month smallint;
  v_last_month smallint;
  v_stored_season bigint;
  v_steps int;
  v_i int;
BEGIN
  SELECT * INTO v_cfg FROM public.global_settings WHERE id = 1;

  IF p_season_id IS NULL THEN
    v_season_id := public.competition_stadium_resolve_season_id(NULL);
  ELSE
    v_season_id := p_season_id;
  END IF;

  IF v_season_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF p_club_short_name = 'FOREIGN' THEN
    RETURN NULL;
  END IF;

  v_metrics := public.competition_stadium_season_metrics(p_club_short_name, v_season_id);

  IF v_metrics ? 'error' THEN
    RETURN NULL;
  END IF;

  v_floor := coalesce(
    (v_metrics ->> 'min_fill_pct')::numeric,
    public.competition_stadium_club_floor(p_club_short_name)
  );
  v_active_month_name := public.competition_active_gpsl_month(v_season_id, now());
  v_active_month := public.competition_gpsl_month_sort(v_active_month_name);

  SELECT
    c.stadium_display_fill_pct,
    c.stadium_fill_last_month,
    c.stadium_fill_season_id
  INTO v_display, v_last_month, v_stored_season
  FROM public."Clubs" c
  WHERE c."ShortName" = p_club_short_name;

  IF v_display IS NULL THEN
    v_display := v_floor;
  END IF;

  IF v_stored_season IS DISTINCT FROM v_season_id THEN
    UPDATE public."Clubs"
    SET
      stadium_season_start_fill_pct = round(v_display, 2),
      stadium_fill_season_id = v_season_id,
      stadium_fill_last_month = v_active_month
    WHERE "ShortName" = p_club_short_name;

    v_last_month := v_active_month;
    v_stored_season := v_season_id;
  END IF;

  IF v_last_month IS NULL AND v_active_month IS NOT NULL THEN
    v_last_month := v_active_month;
  END IF;

  v_steps := CASE
    WHEN v_active_month IS NULL OR v_last_month IS NULL THEN 0
    ELSE greatest(v_active_month - v_last_month, 0)
  END;

  FOR v_i IN 1..v_steps LOOP
    v_metrics := public.competition_stadium_season_metrics(p_club_short_name, v_season_id);
    v_delta := coalesce((v_metrics ->> 'fill_month_delta_pct')::numeric, 0);
    v_display := v_display + v_delta;
    v_display := greatest(
      v_floor,
      least(v_cfg.stadium_max_display_fill_pct, round(v_display, 2))
    );
  END LOOP;

  v_display := greatest(
    v_floor,
    least(v_cfg.stadium_max_display_fill_pct, round(v_display, 2))
  );

  UPDATE public."Clubs"
  SET
    stadium_display_fill_pct = v_display,
    stadium_fill_target_pct = round(v_cfg.stadium_max_display_fill_pct, 2),
    stadium_fill_last_month = coalesce(v_active_month, stadium_fill_last_month),
    stadium_fill_season_id = v_season_id,
    stadium_fill_updated_at = now()
  WHERE "ShortName" = p_club_short_name;

  RETURN v_display;
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_stadium_projection_note(
  p_club_short_name text,
  p_display_fill numeric,
  p_prestige_rank smallint,
  p_tier text,
  p_band text
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cfg public.global_settings;
  v_floor numeric;
  v_metrics jsonb;
  v_level text;
  v_delta numeric;
BEGIN
  SELECT * INTO v_cfg FROM public.global_settings WHERE id = 1;
  v_floor := public.competition_stadium_club_floor(p_club_short_name);
  v_metrics := public.competition_stadium_season_metrics(p_club_short_name, NULL);
  v_level := v_metrics ->> 'fill_expectation_level';
  v_delta := coalesce((v_metrics ->> 'fill_month_delta_pct')::numeric, 0);

  IF coalesce(p_display_fill, 0) > v_cfg.stadium_target_fill_pct THEN
    RETURN format(
      'Cushion %s%% above full gate. Month end: %s (%s%s%%). Floor %s%%.',
      round(p_display_fill - v_cfg.stadium_target_fill_pct, 1),
      coalesce(v_level, 'waiting'),
      CASE WHEN v_delta > 0 THEN '+' ELSE '' END,
      round(v_delta, 1),
      round(v_floor, 0)
    );
  END IF;

  RETURN format(
    '%s club, floor %s%%. Month end uses league place against expectation: above +%s%%, met %s%%, below −%s%%. Gate stays capped at %s%%.',
    coalesce(p_tier, 'club'),
    round(v_floor, 0),
    round(coalesce(v_cfg.stadium_month_above_pct, 2.5), 1),
    round(coalesce(v_cfg.stadium_month_met_pct, 0), 1),
    round(coalesce(v_cfg.stadium_month_below_pct, 5), 1),
    v_cfg.stadium_target_fill_pct::int
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_update_stadium_attendance_settings(p_settings jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  UPDATE public.global_settings
  SET
    stadium_min_fill_pct = coalesce((p_settings ->> 'stadium_min_fill_pct')::numeric, stadium_min_fill_pct),
    stadium_max_fill_pct = coalesce((p_settings ->> 'stadium_max_fill_pct')::numeric, stadium_max_fill_pct),
    stadium_neutral_fill_pct = coalesce((p_settings ->> 'stadium_neutral_fill_pct')::numeric, stadium_neutral_fill_pct),
    stadium_rolling_seasons = coalesce((p_settings ->> 'stadium_rolling_seasons')::smallint, stadium_rolling_seasons),
    stadium_big_club_max_rank = coalesce((p_settings ->> 'stadium_big_club_max_rank')::smallint, stadium_big_club_max_rank),
    stadium_medium_club_max_rank = coalesce((p_settings ->> 'stadium_medium_club_max_rank')::smallint, stadium_medium_club_max_rank),
    stadium_capacity_prestige_weight = coalesce((p_settings ->> 'stadium_capacity_prestige_weight')::numeric, stadium_capacity_prestige_weight),
    stadium_capacity_prestige_ref = coalesce((p_settings ->> 'stadium_capacity_prestige_ref')::integer, stadium_capacity_prestige_ref),
    stadium_big_club_sensitivity = coalesce((p_settings ->> 'stadium_big_club_sensitivity')::numeric, stadium_big_club_sensitivity),
    stadium_medium_club_sensitivity = coalesce((p_settings ->> 'stadium_medium_club_sensitivity')::numeric, stadium_medium_club_sensitivity),
    stadium_low_club_sensitivity = coalesce((p_settings ->> 'stadium_low_club_sensitivity')::numeric, stadium_low_club_sensitivity),
    stadium_overperform_cap = coalesce((p_settings ->> 'stadium_overperform_cap')::numeric, stadium_overperform_cap),
    stadium_points_gap_scale = coalesce((p_settings ->> 'stadium_points_gap_scale')::numeric, stadium_points_gap_scale),
    stadium_league_expect_weight = coalesce((p_settings ->> 'stadium_league_expect_weight')::numeric, stadium_league_expect_weight),
    stadium_cup_expect_weight = coalesce((p_settings ->> 'stadium_cup_expect_weight')::numeric, stadium_cup_expect_weight),
    stadium_league_perf_weight = coalesce((p_settings ->> 'stadium_league_perf_weight')::numeric, stadium_league_perf_weight),
    stadium_cup_perf_weight = coalesce((p_settings ->> 'stadium_cup_perf_weight')::numeric, stadium_cup_perf_weight),
    stadium_manager_lift_threshold = coalesce((p_settings ->> 'stadium_manager_lift_threshold')::smallint, stadium_manager_lift_threshold),
    stadium_manager_lift_max_rating = coalesce((p_settings ->> 'stadium_manager_lift_max_rating')::smallint, stadium_manager_lift_max_rating),
    stadium_manager_lift_max_positions_med = coalesce((p_settings ->> 'stadium_manager_lift_max_positions_med')::numeric, stadium_manager_lift_max_positions_med),
    stadium_manager_lift_max_positions_low = coalesce((p_settings ->> 'stadium_manager_lift_max_positions_low')::numeric, stadium_manager_lift_max_positions_low),
    stadium_expected_cup_super8_pts = coalesce((p_settings ->> 'stadium_expected_cup_super8_pts')::numeric, stadium_expected_cup_super8_pts),
    stadium_expected_cup_plate_pts = coalesce((p_settings ->> 'stadium_expected_cup_plate_pts')::numeric, stadium_expected_cup_plate_pts),
    stadium_expected_cup_shield_pts = coalesce((p_settings ->> 'stadium_expected_cup_shield_pts')::numeric, stadium_expected_cup_shield_pts),
    stadium_expected_cup_spoon_pts = coalesce((p_settings ->> 'stadium_expected_cup_spoon_pts')::numeric, stadium_expected_cup_spoon_pts),
    stadium_expected_cup_league_cup_pts = coalesce((p_settings ->> 'stadium_expected_cup_league_cup_pts')::numeric, stadium_expected_cup_league_cup_pts),
    stadium_max_display_fill_pct = coalesce((p_settings ->> 'stadium_max_display_fill_pct')::numeric, stadium_max_display_fill_pct),
    stadium_target_fill_pct = coalesce((p_settings ->> 'stadium_target_fill_pct')::numeric, stadium_target_fill_pct),
    stadium_monthly_drift_pct = coalesce((p_settings ->> 'stadium_monthly_drift_pct')::numeric, stadium_monthly_drift_pct),
    stadium_prestige_fill_step_pct = coalesce((p_settings ->> 'stadium_prestige_fill_step_pct')::numeric, stadium_prestige_fill_step_pct),
    stadium_under_slight_penalty_pct = coalesce((p_settings ->> 'stadium_under_slight_penalty_pct')::numeric, stadium_under_slight_penalty_pct),
    stadium_under_bad_penalty_pct = coalesce((p_settings ->> 'stadium_under_bad_penalty_pct')::numeric, stadium_under_bad_penalty_pct),
    stadium_under_abysmal_penalty_pct = coalesce((p_settings ->> 'stadium_under_abysmal_penalty_pct')::numeric, stadium_under_abysmal_penalty_pct),
    stadium_season_gain_on_target_pct = coalesce((p_settings ->> 'stadium_season_gain_on_target_pct')::numeric, stadium_season_gain_on_target_pct),
    stadium_new_build_max_capacity = coalesce((p_settings ->> 'stadium_new_build_max_capacity')::integer, stadium_new_build_max_capacity),
    stadium_under_slight_gap_ratio = coalesce((p_settings ->> 'stadium_under_slight_gap_ratio')::numeric, stadium_under_slight_gap_ratio),
    stadium_under_bad_gap_ratio = coalesce((p_settings ->> 'stadium_under_bad_gap_ratio')::numeric, stadium_under_bad_gap_ratio),
    stadium_month_above_pct = coalesce((p_settings ->> 'stadium_month_above_pct')::numeric, stadium_month_above_pct),
    stadium_month_met_pct = coalesce((p_settings ->> 'stadium_month_met_pct')::numeric, stadium_month_met_pct),
    stadium_month_below_pct = coalesce((p_settings ->> 'stadium_month_below_pct')::numeric, stadium_month_below_pct),
    stadium_floor_big_pct = coalesce((p_settings ->> 'stadium_floor_big_pct')::numeric, stadium_floor_big_pct),
    stadium_floor_medium_pct = coalesce((p_settings ->> 'stadium_floor_medium_pct')::numeric, stadium_floor_medium_pct),
    stadium_floor_low_pct = coalesce((p_settings ->> 'stadium_floor_low_pct')::numeric, stadium_floor_low_pct),
    updated_at = now()
  WHERE id = 1;
END;
$function$;

-- Keep the current month marker so this patch does not replay earlier months.
DO $stamp$
DECLARE
  v_season_id bigint;
  v_month smallint;
BEGIN
  v_season_id := public.competition_stadium_resolve_season_id(NULL);
  IF v_season_id IS NULL THEN
    RETURN;
  END IF;

  v_month := public.competition_gpsl_month_sort(
    public.competition_active_gpsl_month(v_season_id, now())
  );

  UPDATE public."Clubs" c
  SET
    stadium_fill_season_id = v_season_id,
    stadium_fill_last_month = coalesce(v_month, c.stadium_fill_last_month),
    stadium_fill_target_pct = (
      SELECT g.stadium_max_display_fill_pct FROM public.global_settings g WHERE g.id = 1
    ),
    stadium_fill_updated_at = now()
  WHERE c."ShortName" <> 'FOREIGN';
END;
$stamp$;

-- Lift any club sitting under its new floor. Do not lower anyone.
UPDATE public."Clubs" c
SET
  stadium_display_fill_pct = public.competition_stadium_club_floor(c."ShortName"),
  stadium_fill_updated_at = now()
WHERE c."ShortName" <> 'FOREIGN'
  AND c.stadium_display_fill_pct IS NOT NULL
  AND c.stadium_display_fill_pct < public.competition_stadium_club_floor(c."ShortName");

GRANT EXECUTE ON FUNCTION public.competition_stadium_club_floor(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_stadium_season_metrics(text, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_stadium_sync_fill_state(text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_stadium_projection_note(text, numeric, smallint, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_stadium_attendance_settings(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
