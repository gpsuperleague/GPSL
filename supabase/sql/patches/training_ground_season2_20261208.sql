-- Season 2 training grounds — DISABLED by default (enabled = false).
-- Visible in FE always; purchases + S2 injury model + yearly maintenance only when enabled.
-- If this times out in the SQL editor, run training_ground_season2_core_20261208.sql first
-- (UI/admin/purchase), then re-run this file for injury + Close Finances wiring.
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

-- Ledger types
SELECT public.gpsl_ledger_ensure_entry_types(
  ARRAY['training_ground_purchase', 'training_ground_maintenance']
);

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
  v_row := public.gpsl_training_ground_ensure_club(p_club);
  v_meta := public.gpsl_training_ground_level_meta(v_row.level_id);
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
CREATE OR REPLACE FUNCTION public.gpsl_training_ground_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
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
STABLE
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

  v_row := public.gpsl_training_ground_ensure_club(v_club);
  v_tier := public.competition_club_tier(v_club);
  v_max := public.gpsl_training_ground_max_for_tier(v_tier);
  v_meta := public.gpsl_training_ground_level_meta(v_row.level_id);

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
      'current', lvl = v_row.level_id,
      'upgrade',
        (public.gpsl_training_ground_level_meta(lvl) ->> 'sort')::int
          > (public.gpsl_training_ground_level_meta(v_row.level_id) ->> 'sort')::int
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
    'level_id', v_row.level_id,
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

-- ---------------------------------------------------------------------------
-- Yearly maintenance (Close Finances)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_post_training_ground_maintenance(p_season_id bigint)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club record;
  v_meta jsonb;
  v_cost numeric;
  v_paid int := 0;
BEGIN
  IF p_season_id IS NULL THEN
    RETURN 0;
  END IF;

  IF NOT public.gpsl_training_ground_enabled() THEN
    RETURN 0;
  END IF;

  FOR v_club IN
    SELECT ccs.club_short_name,
           coalesce(tg.level_id, 'none') AS level_id
    FROM public.competition_club_seasons ccs
    LEFT JOIN public.gpsl_club_training_ground tg
      ON tg.club_short_name = ccs.club_short_name
    WHERE ccs.season_id = p_season_id
      AND ccs.division IN ('superleague', 'championship_a', 'championship_b')
      AND ccs.club_short_name <> 'FOREIGN'
    ORDER BY ccs.club_short_name
  LOOP
    v_meta := public.gpsl_training_ground_level_meta(v_club.level_id);
    v_cost := coalesce((v_meta ->> 'maintain')::numeric, 0);
    IF v_cost <= 0 THEN
      CONTINUE;
    END IF;

    IF public.competition_post_club_charge(
      p_season_id,
      v_club.club_short_name,
      'training_ground_maintenance',
      v_cost,
      format('Training ground maintenance — %s', v_meta ->> 'label'),
      jsonb_build_object(
        'level_id', v_meta ->> 'id',
        'maintain', v_cost
      )
    ) THEN
      v_paid := v_paid + 1;
    END IF;
  END LOOP;

  RETURN v_paid;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_post_training_ground_maintenance(bigint) TO authenticated;

-- Inject into Close Finances after stadium maintenance (safe re-run).
DO $inject$
DECLARE
  v_def text;
  v_new text;
  v_needle text := 'v_maint := public.competition_post_infra_maintenance(v_season_id);';
  v_add text := $a$v_maint := public.competition_post_infra_maintenance(v_season_id);
  IF to_regprocedure('public.competition_post_training_ground_maintenance(bigint)') IS NOT NULL THEN
    PERFORM public.competition_post_training_ground_maintenance(v_season_id);
  END IF;$a$;
BEGIN
  IF to_regprocedure('public.competition_admin_close_finances(bigint)') IS NULL THEN
    RAISE NOTICE 'competition_admin_close_finances missing — skip inject';
    RETURN;
  END IF;

  v_def := pg_get_functiondef('public.competition_admin_close_finances(bigint)'::regprocedure);
  IF position('competition_post_training_ground_maintenance' IN v_def) > 0 THEN
    RAISE NOTICE 'Close Finances already posts training ground maintenance';
    RETURN;
  END IF;

  IF position(v_needle IN v_def) = 0 THEN
    RAISE NOTICE 'Could not find infra_maintenance call to inject after — run maintenance RPC manually if needed';
    RETURN;
  END IF;

  v_new := replace(v_def, v_needle, v_add);
  EXECUTE v_new;
END;
$inject$;

-- ---------------------------------------------------------------------------
-- Injury roll: Season 2 branch when enabled
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_injury_roll_for_club(
  p_fixture_id bigint,
  p_club text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures%rowtype;
  v_settings public.competition_injury_settings;
  v_state public.competition_club_injury_season;
  v_chance numeric;
  v_paced numeric;
  v_fit_mult numeric := 1.0;
  v_remaining_cap int;
  v_remaining_fix int;
  v_severity text;
  v_cat public.competition_injury_catalogue%rowtype;
  v_player_id text;
  v_injury_id bigint;
  v_fit_gk int;
  v_cooldown int;
  v_fit_level int;
  v_s2 boolean := false;
  v_tg_base numeric;
  v_physio numeric := 0;
BEGIN
  SELECT * INTO v_fixture FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'fixture_not_found');
  END IF;

  IF v_fixture.status <> 'played' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'fixture_not_played');
  END IF;

  IF public.competition_injury_is_preseason_month(v_fixture.gpsl_month) THEN
    INSERT INTO public.competition_fixture_injury_roll (fixture_id, club_short_name, did_injure)
    VALUES (p_fixture_id, p_club, false)
    ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('ok', true, 'did_injure', false, 'reason', 'preseason_month');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_match_player_stats m
    WHERE m.fixture_id = p_fixture_id
      AND m.club_short_name = p_club
      AND m.appeared = true
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_stats_yet');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.competition_fixture_injury_roll r
    WHERE r.fixture_id = p_fixture_id AND r.club_short_name = p_club
  ) THEN
    RETURN jsonb_build_object('ok', true, 'did_injure', false, 'reason', 'already_rolled');
  END IF;

  v_settings := public.competition_injury_settings_row();
  v_state := public.competition_injury_ensure_club_season(v_fixture.season_id, p_club);
  v_s2 := public.gpsl_training_ground_enabled();

  IF v_s2 THEN
    SELECT coalesce(s.cooldown_matches, 3)
    INTO v_cooldown
    FROM public.gpsl_training_ground_settings s
    WHERE s.id = 1;
    v_cooldown := greatest(0, coalesce(v_cooldown, 3));
    -- Unlimited injuries: lift season severity caps for this roll
    v_settings.max_total := 999;
    v_settings.max_minor := 999;
    v_settings.max_moderate := 999;
    v_settings.max_major := 999;
  ELSE
    v_cooldown := greatest(0, coalesce(v_settings.cooldown_matches, 5));
  END IF;

  IF NOT v_s2 AND v_state.count_total >= v_settings.max_total THEN
    INSERT INTO public.competition_fixture_injury_roll (fixture_id, club_short_name, did_injure)
    VALUES (p_fixture_id, p_club, false);
    RETURN jsonb_build_object('ok', true, 'did_injure', false, 'reason', 'cap_total');
  END IF;

  IF v_state.count_total > 0
     AND coalesce(v_state.matches_since_injury, 999) < v_cooldown THEN
    UPDATE public.competition_club_injury_season
    SET matches_since_injury = coalesce(matches_since_injury, 0) + 1
    WHERE season_id = v_fixture.season_id
      AND club_short_name = p_club;

    INSERT INTO public.competition_fixture_injury_roll (fixture_id, club_short_name, did_injure)
    VALUES (p_fixture_id, p_club, false);

    RETURN jsonb_build_object(
      'ok', true,
      'did_injure', false,
      'reason', 'cooldown',
      'matches_since_injury', coalesce(v_state.matches_since_injury, 0) + 1,
      'cooldown_matches', v_cooldown,
      'season2', v_s2
    );
  END IF;

  v_remaining_cap := greatest(0, v_settings.max_total - coalesce(v_state.count_total, 0));
  v_remaining_fix := public.competition_injury_remaining_fixtures(
    v_fixture.season_id, p_club
  );
  v_remaining_fix := greatest(1, v_remaining_fix + 1);

  IF v_s2 THEN
    v_tg_base := public.gpsl_training_ground_base_chance(p_club);
    v_chance := least(
      1.0,
      greatest(0.0, v_tg_base * coalesce(v_state.injury_risk, 1.0))
    );
  ELSIF coalesce(v_settings.pace_enabled, true) THEN
    v_paced := v_remaining_cap::numeric / v_remaining_fix::numeric;
    v_chance := least(
      coalesce(v_settings.pace_chance_cap, 0.12),
      greatest(coalesce(v_settings.pace_chance_floor, 0.03), v_paced)
    ) * coalesce(v_state.injury_risk, 1.0);
  ELSE
    v_chance := least(
      1.0,
      greatest(0.0, coalesce(v_settings.base_match_chance, 0.09) * coalesce(v_state.injury_risk, 1.0))
    );
  END IF;

  IF to_regprocedure('public.competition_injury_fitness_chance_mult(bigint, text, bigint)') IS NOT NULL THEN
    v_fit_mult := public.competition_injury_fitness_chance_mult(
      p_fixture_id, p_club, v_fixture.season_id
    );
    v_chance := least(1.0, greatest(0.0, v_chance * v_fit_mult));
  END IF;

  IF v_s2 THEN
    v_physio := public.gpsl_training_ground_physio_reduction(p_club);
    v_chance := least(1.0, greatest(0.0, v_chance - v_physio));
  ELSIF to_regprocedure('public.medical_injury_chance_reduction(text)') IS NOT NULL THEN
    v_chance := least(
      1.0,
      greatest(0.0, v_chance - coalesce(public.medical_injury_chance_reduction(p_club), 0))
    );
  END IF;

  IF random() >= v_chance THEN
    UPDATE public.competition_club_injury_season
    SET matches_since_injury = coalesce(matches_since_injury, 0) + 1
    WHERE season_id = v_fixture.season_id
      AND club_short_name = p_club;

    INSERT INTO public.competition_fixture_injury_roll (fixture_id, club_short_name, did_injure)
    VALUES (p_fixture_id, p_club, false);

    RETURN jsonb_build_object(
      'ok', true,
      'did_injure', false,
      'reason', 'no_hit',
      'chance', round(v_chance, 4),
      'fitness_chance_mult', round(v_fit_mult, 4),
      'remaining_cap', v_remaining_cap,
      'remaining_fixtures', v_remaining_fix,
      'season2', v_s2,
      'training_ground_base', CASE WHEN v_s2 THEN round(v_tg_base, 4) ELSE NULL END,
      'physio_reduction', CASE WHEN v_s2 THEN round(v_physio, 4) ELSE NULL END
    );
  END IF;

  v_fit_gk := public.competition_injury_fit_gk_count(p_club);

  SELECT x.player_id, x.fitness_level
  INTO v_player_id, v_fit_level
  FROM (
    SELECT
      m.player_id,
      coalesce(f.fitness_level, 1) AS fitness_level,
      public.competition_match_fitness_weight(
        coalesce(f.fitness_level, 1), v_settings
      ) AS w
    FROM public.competition_match_player_stats m
    JOIN public."Players" p ON p."Konami_ID"::text = m.player_id
    LEFT JOIN public.competition_player_match_fitness f
      ON f.season_id = v_fixture.season_id
     AND f.player_id = m.player_id
    WHERE m.fixture_id = p_fixture_id
      AND m.club_short_name = p_club
      AND m.appeared = true
      AND NOT public.competition_injury_player_is_out(m.player_id)
      AND NOT (
        upper(coalesce(p."Position", '')) = 'GK'
        AND v_fit_gk <= 1
      )
  ) x
  ORDER BY -ln(greatest(random(), 1e-12)) / greatest(x.w, 0.01)
  LIMIT 1;

  IF v_player_id IS NULL THEN
    INSERT INTO public.competition_fixture_injury_roll (fixture_id, club_short_name, did_injure)
    VALUES (p_fixture_id, p_club, false);
    RETURN jsonb_build_object('ok', true, 'did_injure', false, 'reason', 'no_eligible_player');
  END IF;

  v_fit_level := coalesce(v_fit_level, 1);

  IF to_regprocedure(
    'public.competition_injury_pick_severity_for_fitness(public.competition_club_injury_season,public.competition_injury_settings,int)'
  ) IS NOT NULL THEN
    v_severity := public.competition_injury_pick_severity_for_fitness(
      v_state, v_settings, v_fit_level
    );
  ELSE
    v_severity := public.competition_injury_pick_severity(v_state, v_settings);
  END IF;

  IF v_severity IS NULL THEN
    INSERT INTO public.competition_fixture_injury_roll (fixture_id, club_short_name, did_injure)
    VALUES (p_fixture_id, p_club, false);
    RETURN jsonb_build_object('ok', true, 'did_injure', false, 'reason', 'no_severity_left');
  END IF;

  SELECT * INTO v_cat
  FROM public.competition_injury_catalogue c
  WHERE c.active AND c.severity = v_severity
  ORDER BY random()
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.competition_fixture_injury_roll (fixture_id, club_short_name, did_injure)
    VALUES (p_fixture_id, p_club, false);
    RETURN jsonb_build_object('ok', true, 'did_injure', false, 'reason', 'empty_catalogue');
  END IF;

  v_injury_id := public.competition_injury_issue(
    v_fixture.season_id, p_club, v_player_id, v_cat.id, p_fixture_id
  );

  UPDATE public.competition_club_injury_season
  SET matches_since_injury = 0
  WHERE season_id = v_fixture.season_id
    AND club_short_name = p_club;

  INSERT INTO public.competition_fixture_injury_roll (
    fixture_id, club_short_name, did_injure, injury_id
  ) VALUES (p_fixture_id, p_club, true, v_injury_id);

  RETURN jsonb_build_object(
    'ok', true,
    'did_injure', true,
    'injury_id', v_injury_id,
    'player_id', v_player_id,
    'fitness_level', v_fit_level,
    'fitness_chance_mult', round(v_fit_mult, 4),
    'injury', v_cat.name,
    'severity', v_cat.severity,
    'chance', round(v_chance, 4),
    'remaining_cap', v_remaining_cap - 1,
    'cooldown_matches', v_cooldown,
    'season2', v_s2
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_injury_roll_for_club(bigint, text) TO authenticated;
