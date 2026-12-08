-- Training grounds CORE only (UI + admin + purchase RPCs). Safe re-run.
-- Skip Close Finances inject + injury-roll rewrite (those caused statement timeouts).
-- Run this in Supabase SQL editor. Purchases stay locked until admin enables.
SET statement_timeout = '180s';
SET lock_timeout = '30s';

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------
-- Settings (admin on/off like Club Youth)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gpsl_training_ground_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  cooldown_matches int NOT NULL DEFAULT 3 CHECK (cooldown_matches BETWEEN 0 AND 20),
  physio_max_reduction numeric(6, 4) NOT NULL DEFAULT 0.0500
    CHECK (physio_max_reduction >= 0 AND physio_max_reduction <= 0.20),
  notes text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL
);

INSERT INTO public.gpsl_training_ground_settings (id, enabled)
VALUES (1, false)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.gpsl_training_ground_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_training_ground_settings_select ON public.gpsl_training_ground_settings;
CREATE POLICY gpsl_training_ground_settings_select ON public.gpsl_training_ground_settings
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS gpsl_training_ground_settings_staff ON public.gpsl_training_ground_settings;
CREATE POLICY gpsl_training_ground_settings_staff ON public.gpsl_training_ground_settings
  FOR ALL TO authenticated
  USING (public.is_gpsl_admin_or_mod())
  WITH CHECK (public.is_gpsl_admin_or_mod());

GRANT SELECT ON public.gpsl_training_ground_settings TO authenticated;
GRANT ALL ON public.gpsl_training_ground_settings TO service_role;

-- ---------------------------------------------------------------------------
-- Per-club level
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gpsl_club_training_ground (
  club_short_name text PRIMARY KEY,
  level_id text NOT NULL DEFAULT 'none'
    CHECK (level_id IN ('none', 'local_field', 'pitch_3g', 'managed', 'club_facility')),
  purchased_at timestamptz NULL,
  purchase_season_id bigint NULL,
  last_purchase_season_id bigint NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.gpsl_club_training_ground ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_club_training_ground_select ON public.gpsl_club_training_ground;
CREATE POLICY gpsl_club_training_ground_select ON public.gpsl_club_training_ground
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS gpsl_club_training_ground_staff ON public.gpsl_club_training_ground;
CREATE POLICY gpsl_club_training_ground_staff ON public.gpsl_club_training_ground
  FOR ALL TO authenticated
  USING (public.is_gpsl_admin_or_mod())
  WITH CHECK (public.is_gpsl_admin_or_mod());

GRANT SELECT ON public.gpsl_club_training_ground TO authenticated;
GRANT ALL ON public.gpsl_club_training_ground TO service_role;

-- Ledger types (soft — skip if lock/timeout; re-run later if needed)
DO $ledger$
BEGIN
  PERFORM set_config('statement_timeout', '60s', true);
  PERFORM public.gpsl_ledger_ensure_entry_types(
    ARRAY['training_ground_purchase', 'training_ground_maintenance']
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'ledger ensure skipped: %', SQLERRM;
END;
$ledger$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_training_ground_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT s.enabled FROM public.gpsl_training_ground_settings s WHERE s.id = 1),
    false
  );
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_enabled() TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.gpsl_training_ground_level_meta(p_level text)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE coalesce(p_level, 'none')
    WHEN 'local_field' THEN jsonb_build_object(
      'id', 'local_field', 'label', 'Local Field',
      'buy', 1000000, 'maintain', 500000, 'risk', 0.175, 'sort', 1
    )
    WHEN 'pitch_3g' THEN jsonb_build_object(
      'id', 'pitch_3g', 'label', '3G Training Pitch',
      'buy', 2500000, 'maintain', 1250000, 'risk', 0.150, 'sort', 2
    )
    WHEN 'managed' THEN jsonb_build_object(
      'id', 'managed', 'label', 'Managed Training Ground',
      'buy', 7500000, 'maintain', 2500000, 'risk', 0.125, 'sort', 3
    )
    WHEN 'club_facility' THEN jsonb_build_object(
      'id', 'club_facility', 'label', 'Club developed Training facility',
      'buy', 15000000, 'maintain', 3500000, 'risk', 0.100, 'sort', 4
    )
    ELSE jsonb_build_object(
      'id', 'none', 'label', 'None',
      'buy', 0, 'maintain', 0, 'risk', 0.200, 'sort', 0
    )
  END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_level_meta(text) TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.gpsl_training_ground_max_for_tier(p_tier text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(coalesce(p_tier, 'low'))
    WHEN 'big' THEN 'club_facility'
    WHEN 'medium' THEN 'managed'
    ELSE 'pitch_3g'
  END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_max_for_tier(text) TO authenticated, anon;

CREATE OR REPLACE FUNCTION public.gpsl_training_ground_ensure_club(p_club text)
RETURNS public.gpsl_club_training_ground
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.gpsl_club_training_ground;
  v_club text := nullif(btrim(p_club), '');
BEGIN
  IF v_club IS NULL THEN
    RAISE EXCEPTION 'club required';
  END IF;

  INSERT INTO public.gpsl_club_training_ground (club_short_name, level_id)
  VALUES (v_club, 'none')
  ON CONFLICT (club_short_name) DO NOTHING;

  SELECT * INTO v_row
  FROM public.gpsl_club_training_ground
  WHERE club_short_name = v_club;

  RETURN v_row;
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_ensure_club(text) TO authenticated;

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
  SELECT * INTO v_row FROM public.gpsl_club_training_ground WHERE club_short_name = v_club;
  IF NOT FOUND THEN
    v_row.club_short_name := v_club;
    v_row.level_id := 'none';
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

-- Physio cut under S2: scale today's ladder (~4.15%) up to settings.physio_max_reduction (5%).
CREATE OR REPLACE FUNCTION public.gpsl_training_ground_physio_reduction(p_club text)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw numeric := 0;
  v_max numeric := 0.05;
  v_scale numeric := 0.05 / 0.0415;
BEGIN
  IF to_regprocedure('public.medical_injury_chance_reduction(text)') IS NOT NULL THEN
    v_raw := coalesce(public.medical_injury_chance_reduction(p_club), 0);
  END IF;

  SELECT coalesce(s.physio_max_reduction, 0.05)
  INTO v_max
  FROM public.gpsl_training_ground_settings s
  WHERE s.id = 1;

  v_scale := v_max / 0.0415;
  RETURN least(v_max, greatest(0, v_raw * v_scale));
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_physio_reduction(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Admin + owner board RPCs
-- ---------------------------------------------------------------------------
-- VOLATILE: PostgREST rejects POST on STABLE (supabase-js always POSTs → 405)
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

CREATE OR REPLACE FUNCTION public.gpsl_training_ground_set_enabled(p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR NOT public.is_gpsl_admin_or_mod() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staff_only');
  END IF;

  INSERT INTO public.gpsl_training_ground_settings (id, enabled, updated_at, updated_by)
  VALUES (1, coalesce(p_enabled, false), now(), v_uid)
  ON CONFLICT (id) DO UPDATE
  SET enabled = excluded.enabled,
      updated_at = now(),
      updated_by = excluded.updated_by;

  RETURN jsonb_build_object('ok', true, 'enabled', coalesce(p_enabled, false));
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_set_enabled(boolean) TO authenticated;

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

  IF to_regprocedure('public.medical_injury_chance_reduction(text)') IS NOT NULL THEN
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

CREATE OR REPLACE FUNCTION public.gpsl_training_ground_purchase(p_level_id text)
RETURNS jsonb
LANGUAGE plpgsql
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
  v_cur_sort int;
  v_new_sort int;
  v_max_sort int;
  v_meta jsonb;
  v_cost numeric;
  v_season_id bigint;
  v_balance numeric;
  v_ledger_id bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT * INTO v_settings FROM public.gpsl_training_ground_settings WHERE id = 1;
  IF NOT FOUND OR NOT coalesce(v_settings.enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'season2_locked');
  END IF;

  v_club := nullif(btrim(public.my_club_shortname()), '');
  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;

  v_meta := public.gpsl_training_ground_level_meta(p_level_id);
  IF (v_meta ->> 'id') = 'none' OR (v_meta ->> 'sort')::int <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_level');
  END IF;

  v_row := public.gpsl_training_ground_ensure_club(v_club);
  v_tier := public.competition_club_tier(v_club);
  v_max := public.gpsl_training_ground_max_for_tier(v_tier);
  v_cur_sort := (public.gpsl_training_ground_level_meta(v_row.level_id) ->> 'sort')::int;
  v_new_sort := (v_meta ->> 'sort')::int;
  v_max_sort := (public.gpsl_training_ground_level_meta(v_max) ->> 'sort')::int;

  IF v_new_sort > v_max_sort THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'tier_cap', 'max_level_id', v_max);
  END IF;

  IF v_new_sort <= v_cur_sort THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_upgrade');
  END IF;

  BEGIN
    v_season_id := public.competition_finances_current_season_id();
  EXCEPTION WHEN OTHERS THEN
    v_season_id := NULL;
  END;

  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_season');
  END IF;

  IF v_row.last_purchase_season_id IS NOT NULL
     AND v_row.last_purchase_season_id = v_season_id THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'one_per_season');
  END IF;

  v_cost := coalesce((v_meta ->> 'buy')::numeric, 0);
  IF v_cost <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_cost');
  END IF;

  SELECT balance INTO v_balance
  FROM public."Club_Finances"
  WHERE club_name = v_club
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_finances');
  END IF;

  v_ledger_id := public.post_club_ledger(
    v_club,
    'training_ground_purchase',
    -v_cost,
    format('Training ground purchase — %s', v_meta ->> 'label'),
    jsonb_build_object(
      'level_id', v_meta ->> 'id',
      'from_level_id', v_row.level_id,
      'buy', v_cost
    ),
    v_season_id,
    NULL,
    false,
    true
  );

  UPDATE public.gpsl_club_training_ground
  SET level_id = v_meta ->> 'id',
      purchased_at = now(),
      purchase_season_id = v_season_id,
      last_purchase_season_id = v_season_id,
      updated_at = now()
  WHERE club_short_name = v_club;

  RETURN jsonb_build_object(
    'ok', true,
    'level_id', v_meta ->> 'id',
    'label', v_meta ->> 'label',
    'cost', v_cost,
    'ledger_id', v_ledger_id
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_training_ground_purchase(text) TO authenticated;
