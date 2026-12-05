-- Qualifying: how did you find GPSL? Friend recommended → pick bringer from list.
-- Safe re-run.

ALTER TABLE public.gpsl_owner_registry
  ADD COLUMN IF NOT EXISTS how_found_gpsl text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gpsl_owner_registry_how_found_chk'
  ) THEN
    ALTER TABLE public.gpsl_owner_registry
      ADD CONSTRAINT gpsl_owner_registry_how_found_chk
      CHECK (
        how_found_gpsl IS NULL
        OR how_found_gpsl IN ('reddit', 'discord', 'friend', 'other')
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.owner_referral_bringer_options()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  -- Current club owners + other members with a public tag (waiting list / pre-club).
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('tag', x.tag) ORDER BY lower(x.tag))
    FROM (
      SELECT DISTINCT public.owner_registry_resolve_tag(c.owner_id) AS tag
      FROM public."Clubs" c
      WHERE c.owner_id IS NOT NULL
        AND c.owner_id <> v_uid
        AND upper(c."ShortName") <> 'FOREIGN'
        AND coalesce(c.is_archived, false) = false
      UNION
      SELECT DISTINCT public.owner_registry_resolve_tag(r.owner_id) AS tag
      FROM public.gpsl_owner_registry r
      WHERE r.owner_id <> v_uid
        AND nullif(btrim(coalesce(r.owner_tag, public.owner_registry_resolve_tag(r.owner_id))), '') IS NOT NULL
    ) x
    WHERE nullif(btrim(x.tag), '') IS NOT NULL
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_how_found_get()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_src text;
  v_nom jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT r.how_found_gpsl INTO v_src
  FROM public.gpsl_owner_registry r
  WHERE r.owner_id = v_uid;

  v_nom := public.owner_referral_my_nomination();

  RETURN jsonb_build_object(
    'ok', true,
    'how_found', v_src,
    'can_edit', NOT public.owner_referral_has_ever_owned_club(v_uid),
    'nomination', v_nom,
    'reward', public.owner_referral_reward_amount()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_how_found_set(
  p_source text,
  p_brought_by_tag text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_src text := lower(nullif(btrim(p_source), ''));
  v_tag text := nullif(btrim(p_brought_by_tag), '');
  v_nom jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first';
  END IF;
  IF v_src IS NULL OR v_src NOT IN ('reddit', 'discord', 'friend', 'other') THEN
    RAISE EXCEPTION 'Pick how you found GPSL';
  END IF;
  IF public.owner_referral_has_ever_owned_club(v_uid) THEN
    RAISE EXCEPTION 'This can only be set before you take a club';
  END IF;

  INSERT INTO public.gpsl_owner_registry (owner_id, how_found_gpsl)
  VALUES (v_uid, v_src)
  ON CONFLICT (owner_id) DO UPDATE
  SET how_found_gpsl = excluded.how_found_gpsl;

  IF v_src = 'friend' THEN
    IF v_tag IS NULL THEN
      RAISE EXCEPTION 'Pick who recommended you';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.gpsl_owner_referrals x WHERE x.new_owner_id = v_uid
    ) THEN
      -- Already named — keep existing; still saved how_found.
      v_nom := public.owner_referral_my_nomination();
    ELSE
      v_nom := public.owner_referral_nominate(v_tag);
    END IF;
  ELSE
    v_nom := public.owner_referral_my_nomination();
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'how_found', v_src,
    'nomination', v_nom,
    'reward', public.owner_referral_reward_amount()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_referral_bringer_options() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.owner_how_found_get() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.owner_how_found_set(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_referral_bringer_options() TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_how_found_get() TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_how_found_set(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
