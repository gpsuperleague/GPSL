-- Hotfix: club_squad_designations_state 500 after naturalised OooO patch.
-- Cause: bulk player_naturalisation_refresh on every state read was unsafe /
-- heavy under PostgREST; a failure there blanked OooO + FF on Squad.
--
-- Fix: read-only state again (STABLE); soft-fail naturalised_player_ids;
-- case-insensitive club privilege check. Must be run in Supabase SQL editor
-- (commit alone does not apply). Safe re-run.

CREATE OR REPLACE FUNCTION public.club_squad_designations_state(p_club_short_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := coalesce(nullif(btrim(p_club_short_name), ''), public.my_club_shortname());
  v_cap smallint;
  v_star_count integer;
  v_ooo text;
  v_ff text;
  v_tier text;
  v_min smallint;
  v_ooo_allowed boolean;
  v_reason text;
  v_edit_open boolean;
  v_nat_ids jsonb := '[]'::jsonb;
  v_club_nation text;
BEGIN
  IF v_club IS NULL OR v_club = '' THEN
    RAISE EXCEPTION 'Club required';
  END IF;

  IF NOT public.club_squad_designations_is_privileged()
     AND upper(coalesce(public.my_club_shortname(), '')) IS DISTINCT FROM upper(v_club) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  v_cap := public.club_squad_star_cap(v_club);
  v_tier := public.competition_club_division_tier(v_club);
  v_min := public.club_squad_star_min_rating();

  -- Naturalised OooO ids (read-only; never block core designations on failure).
  BEGIN
    v_club_nation := public.player_naturalisation_club_nation(v_club);
    IF v_club_nation IS NOT NULL AND v_club_nation <> '' THEN
      SELECT coalesce(jsonb_agg(n.player_id ORDER BY n.player_id), '[]'::jsonb)
      INTO v_nat_ids
      FROM public.player_naturalisation n
      JOIN public."Players" p ON p."Konami_ID"::text = n.player_id
      WHERE n.active
        AND upper(btrim(p."Contracted_Team")) = upper(v_club)
        AND n.nation = v_club_nation
        AND coalesce(
          nullif(regexp_replace(coalesce(btrim(p."Rating"::text), ''), '[^0-9]', '', 'g'), '')::integer,
          0
        ) >= v_min;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_nat_ids := '[]'::jsonb;
  END;

  v_ooo_allowed := public.club_nation_has_gpdb_star(v_club)
    OR jsonb_array_length(coalesce(v_nat_ids, '[]'::jsonb)) > 0;

  v_reason := public.club_squad_designation_edit_reason(v_club);
  -- Admin bypass only on the admin's own club.
  IF v_reason = 'closed'
     AND public.is_gpsl_admin()
     AND upper(coalesce(public.my_club_shortname(), '')) = upper(v_club) THEN
    v_reason := 'admin';
  END IF;
  v_edit_open := v_reason IS DISTINCT FROM 'closed';

  SELECT d.player_id INTO v_ooo
  FROM public.club_squad_player_designations d
  JOIN public."Players" p
    ON p."Konami_ID"::text = d.player_id AND p."Contracted_Team" = d.club_short_name
  WHERE d.club_short_name = v_club
    AND d.designation = 'one_of_our_own'
  LIMIT 1;

  SELECT d.player_id INTO v_ff
  FROM public.club_squad_player_designations d
  JOIN public."Players" p
    ON p."Konami_ID"::text = d.player_id AND p."Contracted_Team" = d.club_short_name
  WHERE d.club_short_name = v_club
    AND d.designation = 'fan_favourite'
  LIMIT 1;

  SELECT count(*)::integer INTO v_star_count
  FROM public."Players" p
  WHERE p."Contracted_Team" = v_club
    AND nullif(regexp_replace(coalesce(btrim(p."Rating"::text), ''), '[^0-9]', '', 'g'), '')::integer >= v_min
    AND (v_ooo IS NULL OR p."Konami_ID"::text <> v_ooo);

  RETURN jsonb_build_object(
    'club_short_name', v_club,
    'division_tier', v_tier,
    'star_cap', v_cap,
    'star_count', coalesce(v_star_count, 0),
    'star_min_rating', v_min,
    'one_of_our_own_player_id', v_ooo,
    'fan_favourite_player_id', v_ff,
    'ooo_allowed', v_ooo_allowed,
    'fan_favourite_allowed', true,
    'naturalised_player_ids', coalesce(v_nat_ids, '[]'::jsonb),
    'designation_edit_open', v_edit_open,
    'designation_edit_reason', v_reason,
    'designation_edit_months', jsonb_build_array(1, 6, 7),
    'designations', coalesce(
      (
        SELECT jsonb_object_agg(d.player_id, d.designation)
        FROM public.club_squad_player_designations d
        INNER JOIN public."Players" p
          ON p."Konami_ID"::text = d.player_id
          AND p."Contracted_Team" = d.club_short_name
        WHERE d.club_short_name = v_club
      ),
      '{}'::jsonb
    )
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.club_squad_designations_state(text) TO authenticated;

-- eligible list must be VOLATILE because OooO eligibility can refresh naturalisation.
CREATE OR REPLACE FUNCTION public.club_squad_eligible_oooo_players(p_club_short_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := coalesce(nullif(btrim(p_club_short_name), ''), public.my_club_shortname());
BEGIN
  IF v_club IS NULL OR v_club = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_club');
  END IF;

  IF NOT public.club_squad_designations_is_privileged()
     AND upper(coalesce(public.my_club_shortname(), '')) IS DISTINCT FROM upper(v_club) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'club', upper(v_club),
    'players', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'player_id', p."Konami_ID"::text,
        'name', p."Name",
        'rating', public.club_squad_player_rating(p."Konami_ID"::text),
        'nation', p."Nation",
        'homegrown', public.is_player_homegrown(p."Konami_ID"::text, upper(v_club)),
        'naturalised', public.is_player_naturalised_for_club(p."Konami_ID"::text, upper(v_club)),
        'seasons_at_club', public.player_naturalisation_seasons_at_club(p."Konami_ID"::text, upper(v_club))
      ) ORDER BY public.club_squad_player_rating(p."Konami_ID"::text) DESC NULLS LAST, p."Name")
      FROM public."Players" p
      WHERE upper(btrim(p."Contracted_Team")) = upper(v_club)
        AND public.club_squad_player_eligible_one_of_our_own(p."Konami_ID"::text, upper(v_club))
    ), '[]'::jsonb)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.club_squad_eligible_oooo_players(text) TO authenticated;

-- Keep the original naturalised patch in sync for future re-runs.
-- (designations_state body above is the source of truth going forward.)

NOTIFY pgrst, 'reload schema';

-- Smoke
SELECT
  (public.club_squad_designations_state('ARS')->>'one_of_our_own_player_id') AS ars_ooo,
  (public.club_squad_designations_state('JUB')->>'fan_favourite_player_id') AS jub_ff,
  (public.club_squad_designations_state('ARS') ? 'naturalised_player_ids') AS has_nat_ids;
