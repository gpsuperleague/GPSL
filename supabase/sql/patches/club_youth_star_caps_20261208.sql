-- Club Youth Setup: tiered caps by club size (1★/low=3, 2★/medium=4, 3★/big=5).
-- Safe to run after club_youth_scaffold_20261208.sql. Leaves enabled = false.
NOTIFY pgrst, 'reload schema';

ALTER TABLE public.gpsl_club_youth_settings
  ADD COLUMN IF NOT EXISTS max_star1 int NOT NULL DEFAULT 3
    CHECK (max_star1 BETWEEN 1 AND 11),
  ADD COLUMN IF NOT EXISTS max_star2 int NOT NULL DEFAULT 4
    CHECK (max_star2 BETWEEN 1 AND 11),
  ADD COLUMN IF NOT EXISTS max_star3 int NOT NULL DEFAULT 5
    CHECK (max_star3 BETWEEN 1 AND 11);

UPDATE public.gpsl_club_youth_settings
SET
  max_star1 = coalesce(max_star1, 3),
  max_star2 = coalesce(max_star2, 4),
  max_star3 = coalesce(max_star3, 5),
  max_per_club = greatest(coalesce(max_per_club, 5), coalesce(max_star3, 5))
WHERE id = 1;

CREATE OR REPLACE FUNCTION public.gpsl_club_youth_cap_for_club(p_club_short_name text)
RETURNS int
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tier text;
  v_settings public.gpsl_club_youth_settings%ROWTYPE;
  v_cap int;
BEGIN
  SELECT * INTO v_settings FROM public.gpsl_club_youth_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN 3;
  END IF;

  BEGIN
    v_tier := public.competition_club_tier(p_club_short_name);
  EXCEPTION WHEN OTHERS THEN
    v_tier := 'low';
  END;

  IF v_tier = 'big' THEN
    v_cap := coalesce(v_settings.max_star3, 5);
  ELSIF v_tier = 'medium' THEN
    v_cap := coalesce(v_settings.max_star2, 4);
  ELSE
    v_cap := coalesce(v_settings.max_star1, 3);
  END IF;

  RETURN least(v_cap, coalesce(v_settings.max_per_club, 5));
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_club_youth_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.gpsl_club_youth_settings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'enabled', false);
  END IF;

  SELECT * INTO v_row FROM public.gpsl_club_youth_settings WHERE id = 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'enabled', false,
      'active', false,
      'reason', 'no_settings',
      'max_star1', 3,
      'max_star2', 4,
      'max_star3', 5
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'enabled', v_row.enabled,
    'active', false,
    'max_per_club', v_row.max_per_club,
    'max_star1', coalesce(v_row.max_star1, 3),
    'max_star2', coalesce(v_row.max_star2, 4),
    'max_star3', coalesce(v_row.max_star3, 5),
    'max_age', v_row.max_age,
    'max_ovr', v_row.max_ovr,
    'contract_seasons', v_row.contract_seasons,
    'sign_month', v_row.sign_month,
    'notes', v_row.notes,
    'tier_map', jsonb_build_object(
      'star1', 'low / small clubs',
      'star2', 'medium clubs',
      'star3', 'big clubs'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_club_youth_cap_for_club(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_club_youth_cap_for_club(text) TO authenticated;

SELECT jsonb_build_object(
  'star_caps', true,
  'cap_fn', to_regprocedure('public.gpsl_club_youth_cap_for_club(text)') IS NOT NULL
);
