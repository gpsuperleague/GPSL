-- Fix: gpsl_training_ground_my_board 405 Method Not Allowed
-- Cause: STABLE RPCs are GET-only in PostgREST; supabase-js always POSTs.
-- Also: board must not INSERT (read path) — that caused read-only transaction errors.
SET statement_timeout = '60s';
NOTIFY pgrst, 'reload schema';

-- Read-only club lookup (no INSERT)
CREATE OR REPLACE FUNCTION public.gpsl_training_ground_club_row(p_club text)
RETURNS public.gpsl_club_training_ground
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.gpsl_club_training_ground;
  v_club text := nullif(btrim(p_club), '');
BEGIN
  IF v_club IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_row
  FROM public.gpsl_club_training_ground
  WHERE club_short_name = v_club;

  IF NOT FOUND THEN
    v_row.club_short_name := v_club;
    v_row.level_id := 'none';
    v_row.purchased_at := NULL;
    v_row.purchase_season_id := NULL;
    v_row.last_purchase_season_id := NULL;
    v_row.updated_at := NULL;
  END IF;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_club_row(text) TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.gpsl_training_ground_base_chance(p_club text)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.gpsl_club_training_ground;
  v_meta jsonb;
BEGIN
  v_row := public.gpsl_training_ground_club_row(p_club);
  v_meta := public.gpsl_training_ground_level_meta(coalesce(v_row.level_id, 'none'));
  RETURN coalesce((v_meta ->> 'risk')::numeric, 0.20);
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_base_chance(text) TO authenticated;

-- VOLATILE so PostgREST accepts POST from supabase-js
CREATE OR REPLACE FUNCTION public.gpsl_training_ground_status()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.gpsl_training_ground_settings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'enabled', false);
  END IF;

  SELECT * INTO v_row FROM public.gpsl_training_ground_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'enabled', false, 'reason', 'no_settings');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'enabled', v_row.enabled,
    'cooldown_matches', v_row.cooldown_matches,
    'physio_max_reduction_pct', round(v_row.physio_max_reduction * 100, 2),
    'notes', v_row.notes
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.gpsl_training_ground_my_board(p_club text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_club text;
  v_settings public.gpsl_training_ground_settings%ROWTYPE;
  v_row public.gpsl_club_training_ground;
  v_tier text;
  v_max text;
  v_meta jsonb;
  v_physio numeric := 0;
  v_season_id bigint;
  v_bought_this boolean := false;
  v_levels jsonb := '[]'::jsonb;
  v_preview text;
  v_level_id text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  v_preview := nullif(btrim(p_club), '');
  IF v_preview IS NOT NULL AND public.is_gpsl_admin_or_mod() THEN
    v_club := upper(v_preview);
  ELSE
    v_club := nullif(btrim(public.my_club_shortname()), '');
  END IF;

  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;

  SELECT * INTO v_settings FROM public.gpsl_training_ground_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_settings', 'enabled', false);
  END IF;

  v_row := public.gpsl_training_ground_club_row(v_club);
  v_level_id := coalesce(v_row.level_id, 'none');
  v_tier := public.competition_club_tier(v_club);
  v_max := public.gpsl_training_ground_max_for_tier(v_tier);
  v_meta := public.gpsl_training_ground_level_meta(v_level_id);

  IF to_regprocedure('public.gpsl_training_ground_physio_reduction(text)') IS NOT NULL THEN
    v_physio := public.gpsl_training_ground_physio_reduction(v_club);
  END IF;

  BEGIN
    v_season_id := public.competition_finances_current_season_id();
  EXCEPTION WHEN OTHERS THEN
    v_season_id := NULL;
  END;

  v_bought_this := (
    v_season_id IS NOT NULL
    AND v_row.last_purchase_season_id IS NOT NULL
    AND v_row.last_purchase_season_id = v_season_id
  );

  SELECT coalesce(jsonb_agg(x.obj ORDER BY (x.obj ->> 'sort')::int), '[]'::jsonb)
  INTO v_levels
  FROM (
    SELECT public.gpsl_training_ground_level_meta(lvl) || jsonb_build_object(
      'allowed',
        (public.gpsl_training_ground_level_meta(lvl) ->> 'sort')::int
          <= (public.gpsl_training_ground_level_meta(v_max) ->> 'sort')::int
        AND (public.gpsl_training_ground_level_meta(lvl) ->> 'sort')::int > 0,
      'current', lvl = v_level_id,
      'upgrade',
        (public.gpsl_training_ground_level_meta(lvl) ->> 'sort')::int
          > (public.gpsl_training_ground_level_meta(v_level_id) ->> 'sort')::int
        AND (public.gpsl_training_ground_level_meta(lvl) ->> 'sort')::int
          <= (public.gpsl_training_ground_level_meta(v_max) ->> 'sort')::int
    ) AS obj
    FROM unnest(ARRAY['none', 'local_field', 'pitch_3g', 'managed', 'club_facility']) AS lvl
  ) x;

  RETURN jsonb_build_object(
    'ok', true,
    'enabled', v_settings.enabled,
    'purchases_open', v_settings.enabled,
    'club_short_name', v_club,
    'club_tier', v_tier,
    'max_level_id', v_max,
    'level_id', v_level_id,
    'level', v_meta,
    'physio_reduction_pct', round(v_physio * 100, 2),
    'physio_max_pct', round(v_settings.physio_max_reduction * 100, 2),
    'combined_risk_pct', round(
      greatest(0, coalesce((v_meta ->> 'risk')::numeric, 0.20) - v_physio) * 100,
      2
    ),
    'cooldown_matches', v_settings.cooldown_matches,
    'bought_this_season', v_bought_this,
    'season_id', v_season_id,
    'levels', v_levels
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_my_board(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
