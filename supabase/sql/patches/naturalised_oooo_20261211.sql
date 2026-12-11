-- Naturalised One of Our Own (OooO)
--
-- After 5 consecutive GPSL seasons on one club's books, a player may be
-- treated as naturalised for that club's nation for OooO eligibility only
-- (does NOT count toward the ≥8 HG quota).
--
-- Rules:
--   · Consecutive seasons on that club’s books only (Season_Signed → now,
--     inclusive — current season counts).
--   · Same-nation club→club move (incl. listed then bought by same-nation
--     club): keep naturalisation if already qualified; otherwise streak
--     restarts via Season_Signed reset on assign.
--   · FA / foreign sale / return to DB (Contracted_Team cleared) → wipe.
--   · Different-nation club → wipe.
--   · Still must be a star; only set in normal OooO/FF windows.
--
-- Safe re-run. Must be run in the Supabase SQL editor (commit alone does not apply).

CREATE TABLE IF NOT EXISTS public.player_naturalisation (
  player_id text PRIMARY KEY,
  nation text NOT NULL,
  source_club_short_name text NOT NULL,
  streak_start_season_id bigint,
  qualified_at_season_id bigint NOT NULL,
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS player_naturalisation_nation_active_idx
  ON public.player_naturalisation (nation)
  WHERE active;

COMMENT ON TABLE public.player_naturalisation IS
  'OooO-only naturalisation: 5 consecutive seasons at one club. Survives same-nation club moves; wiped on FA/foreign/DB or other-nation move.';

ALTER TABLE public.player_naturalisation ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS player_naturalisation_select ON public.player_naturalisation;
CREATE POLICY player_naturalisation_select ON public.player_naturalisation
  FOR SELECT TO authenticated USING (true);

GRANT SELECT ON public.player_naturalisation TO authenticated;
GRANT ALL ON public.player_naturalisation TO service_role, postgres;

-- ---------------------------------------------------------------------------
-- Season helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.player_naturalisation_season_id_for_label(p_label text)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id
  FROM public.competition_seasons s
  WHERE btrim(coalesce(s.label, '')) = btrim(coalesce(p_label, ''))
  ORDER BY s.id
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.player_naturalisation_current_season_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id
  FROM public.competition_seasons s
  WHERE s.is_current = true
  ORDER BY s.id DESC
  LIMIT 1;
$$;

-- Inclusive seasons on current club books (Season_Signed → current).
-- Current season always counts. Missing/unknown Season_Signed → 1 if contracted.
CREATE OR REPLACE FUNCTION public.player_naturalisation_seasons_at_club(
  p_player_id text,
  p_club_short_name text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_pid text := btrim(coalesce(p_player_id, ''));
  v_club text;
  v_signed text;
  v_signed_id bigint;
  v_cur bigint;
BEGIN
  IF v_pid = '' THEN
    RETURN 0;
  END IF;

  SELECT
    upper(btrim(p."Contracted_Team")),
    nullif(btrim(p."Season_Signed"), '')
  INTO v_club, v_signed
  FROM public."Players" p
  WHERE p."Konami_ID"::text = v_pid;

  IF v_club IS NULL OR v_club = '' THEN
    RETURN 0;
  END IF;

  IF p_club_short_name IS NOT NULL
     AND upper(btrim(p_club_short_name)) IS DISTINCT FROM v_club THEN
    RETURN 0;
  END IF;

  v_cur := public.player_naturalisation_current_season_id();
  IF v_cur IS NULL THEN
    RETURN 0;
  END IF;

  v_signed_id := public.player_naturalisation_season_id_for_label(v_signed);
  IF v_signed_id IS NULL THEN
    RETURN 1;
  END IF;

  RETURN greatest(1, (v_cur - v_signed_id + 1)::int);
END;
$function$;

CREATE OR REPLACE FUNCTION public.player_naturalisation_club_nation(p_club text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.normalize_nation_key(c."Nation")
  FROM public."Clubs" c
  WHERE upper(btrim(c."ShortName")) = upper(btrim(coalesce(p_club, '')))
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_player_naturalised_for_club(
  p_player_id text,
  p_club_short_name text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.player_naturalisation n
    JOIN public."Players" p ON p."Konami_ID"::text = btrim(p_player_id)
    JOIN public."Clubs" c ON upper(btrim(c."ShortName")) = upper(btrim(p_club_short_name))
    WHERE n.player_id = btrim(p_player_id)
      AND n.active
      AND n.nation <> ''
      AND n.nation = public.normalize_nation_key(c."Nation")
      AND upper(btrim(p."Contracted_Team")) = upper(btrim(p_club_short_name))
  );
$$;

CREATE OR REPLACE FUNCTION public.player_naturalisation_wipe(
  p_player_id text,
  p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  UPDATE public.player_naturalisation n
  SET active = false,
      updated_at = now()
  WHERE n.player_id = btrim(coalesce(p_player_id, ''))
    AND n.active;
END;
$function$;

-- Qualify if 5+ consecutive seasons on current club books.
CREATE OR REPLACE FUNCTION public.player_naturalisation_refresh(p_player_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_pid text := btrim(coalesce(p_player_id, ''));
  v_club text;
  v_nation text;
  v_seasons int;
  v_cur bigint;
  v_signed_id bigint;
  v_signed text;
BEGIN
  IF v_pid = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_player');
  END IF;

  SELECT
    upper(btrim(p."Contracted_Team")),
    nullif(btrim(p."Season_Signed"), '')
  INTO v_club, v_signed
  FROM public."Players" p
  WHERE p."Konami_ID"::text = v_pid;

  IF v_club IS NULL OR v_club = '' THEN
    RETURN jsonb_build_object('ok', true, 'qualified', false, 'reason', 'not_contracted');
  END IF;

  v_nation := public.player_naturalisation_club_nation(v_club);
  IF v_nation IS NULL OR v_nation = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'club_nation_missing');
  END IF;

  -- Already naturalised HG for this nation: still record tenure qualify (harmless for OooO).
  v_seasons := public.player_naturalisation_seasons_at_club(v_pid, v_club);
  v_cur := public.player_naturalisation_current_season_id();
  v_signed_id := coalesce(
    public.player_naturalisation_season_id_for_label(v_signed),
    v_cur
  );

  IF v_seasons < 5 OR v_cur IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'qualified', false,
      'seasons_at_club', v_seasons,
      'club', v_club,
      'nation', v_nation
    );
  END IF;

  INSERT INTO public.player_naturalisation (
    player_id, nation, source_club_short_name,
    streak_start_season_id, qualified_at_season_id, active, updated_at
  )
  VALUES (
    v_pid, v_nation, v_club, v_signed_id, v_cur, true, now()
  )
  ON CONFLICT (player_id) DO UPDATE
    SET nation = excluded.nation,
        source_club_short_name = excluded.source_club_short_name,
        streak_start_season_id = coalesce(
          public.player_naturalisation.streak_start_season_id,
          excluded.streak_start_season_id
        ),
        qualified_at_season_id = coalesce(
          public.player_naturalisation.qualified_at_season_id,
          excluded.qualified_at_season_id
        ),
        active = true,
        updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'qualified', true,
    'seasons_at_club', v_seasons,
    'club', v_club,
    'nation', v_nation
  );
END;
$function$;

-- Club change: wipe on leave / other nation; keep on same-nation move if qualified.
CREATE OR REPLACE FUNCTION public.trg_player_naturalisation_on_club_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_old text := upper(btrim(coalesce(OLD."Contracted_Team", '')));
  v_new text := upper(btrim(coalesce(NEW."Contracted_Team", '')));
  v_old_nation text;
  v_new_nation text;
  v_had boolean;
BEGIN
  IF v_old IS NOT DISTINCT FROM v_new THEN
    RETURN NEW;
  END IF;

  -- Left club (FA / foreign / DB / release)
  IF v_new = '' THEN
    PERFORM public.player_naturalisation_wipe(OLD."Konami_ID"::text, 'left_club');
    RETURN NEW;
  END IF;

  v_new_nation := public.player_naturalisation_club_nation(v_new);
  v_old_nation := CASE
    WHEN v_old = '' THEN NULL
    ELSE public.player_naturalisation_club_nation(v_old)
  END;

  SELECT n.active INTO v_had
  FROM public.player_naturalisation n
  WHERE n.player_id = NEW."Konami_ID"::text;

  IF coalesce(v_had, false)
     AND v_old_nation IS NOT NULL
     AND v_new_nation IS NOT NULL
     AND v_old_nation = v_new_nation
     AND v_old_nation <> '' THEN
    -- Same-nation club move: retain qualification; Season_Signed restart handles non-qualified.
    UPDATE public.player_naturalisation
    SET updated_at = now()
    WHERE player_id = NEW."Konami_ID"::text
      AND active;
    RETURN NEW;
  END IF;

  -- Other-nation move or first signing after wipe path
  IF coalesce(v_had, false) THEN
    PERFORM public.player_naturalisation_wipe(NEW."Konami_ID"::text, 'other_nation_or_reset');
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_player_naturalisation_on_club_change ON public."Players";
CREATE TRIGGER trg_player_naturalisation_on_club_change
  AFTER UPDATE OF "Contracted_Team" ON public."Players"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_player_naturalisation_on_club_change();

-- ---------------------------------------------------------------------------
-- OooO eligibility: HG star OR naturalised star (on books)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.club_squad_player_eligible_one_of_our_own(
  p_player_id text,
  p_club_short_name text
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_pid text := btrim(coalesce(p_player_id, ''));
  v_club text := btrim(coalesce(p_club_short_name, ''));
BEGIN
  IF v_pid = '' OR v_club = '' THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."Players" p
    WHERE p."Konami_ID"::text = v_pid
      AND upper(btrim(p."Contracted_Team")) = upper(v_club)
  ) THEN
    RETURN false;
  END IF;

  IF coalesce(public.club_squad_player_rating(v_pid), 0)
       < public.club_squad_star_min_rating() THEN
    RETURN false;
  END IF;

  -- Lazy qualify on check (covers season roll without a separate cron).
  PERFORM public.player_naturalisation_refresh(v_pid);

  IF public.is_player_homegrown(v_pid, v_club) THEN
    RETURN true;
  END IF;

  RETURN public.is_player_naturalised_for_club(v_pid, v_club);
END;
$function$;

GRANT EXECUTE ON FUNCTION public.player_naturalisation_season_id_for_label(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.player_naturalisation_current_season_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.player_naturalisation_seasons_at_club(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.player_naturalisation_club_nation(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_player_naturalised_for_club(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.player_naturalisation_wipe(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.player_naturalisation_refresh(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.club_squad_player_eligible_one_of_our_own(text, text) TO authenticated;

-- Eligible OooO candidates for a club (HG star or naturalised star).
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

-- Random OooO assign: use full eligibility (HG or naturalised star).
CREATE OR REPLACE FUNCTION public.club_assign_random_one_of_our_own(p_club_short_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := btrim(p_club_short_name);
  v_player text;
BEGIN
  IF NOT public.club_squad_designations_is_privileged()
     AND public.my_club_shortname() IS DISTINCT FROM v_club THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.club_squad_player_designations d
    WHERE d.club_short_name = v_club AND d.designation = 'one_of_our_own'
  ) THEN
    RETURN public.club_squad_designations_state(v_club);
  END IF;

  SELECT p."Konami_ID"::text INTO v_player
  FROM public."Players" p
  WHERE upper(btrim(p."Contracted_Team")) = upper(v_club)
    AND public.club_squad_player_eligible_one_of_our_own(p."Konami_ID"::text, v_club)
  ORDER BY
    CASE
      WHEN public.club_squad_player_age(p."Konami_ID"::text) IS NOT NULL
           AND public.club_squad_player_age(p."Konami_ID"::text) <= 28 THEN 0
      ELSE 1
    END,
    public.club_squad_player_rating(p."Konami_ID"::text) DESC NULLS LAST,
    random()
  LIMIT 1;

  IF v_player IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_eligible_oooo');
  END IF;

  INSERT INTO public.club_squad_player_designations (club_short_name, player_id, designation)
  VALUES (v_club, v_player, 'one_of_our_own')
  ON CONFLICT (club_short_name, player_id) DO UPDATE
    SET designation = 'one_of_our_own',
        assigned_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'player_id', v_player,
    'state', public.club_squad_designations_state(v_club)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.club_assign_random_one_of_our_own(text) TO authenticated;

-- Designations state: OooO allowed if GPDB stars OR a naturalised star on books.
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

  -- Naturalised OooO ids (read-only; soft-fail so core OooO/FF still load).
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

-- Backfill / refresh all contracted players (season 1 counts toward the 5).
DO $backfill$
DECLARE
  v_pid text;
  v_n int := 0;
  v_q int := 0;
  v_r jsonb;
BEGIN
  FOR v_pid IN
    SELECT p."Konami_ID"::text
    FROM public."Players" p
    WHERE nullif(btrim(p."Contracted_Team"), '') IS NOT NULL
  LOOP
    v_r := public.player_naturalisation_refresh(v_pid);
    v_n := v_n + 1;
    IF coalesce((v_r->>'qualified')::boolean, false) THEN
      v_q := v_q + 1;
    END IF;
  END LOOP;
  RAISE NOTICE 'Naturalisation refresh: players=% newly_or_still_qualified=%', v_n, v_q;
END;
$backfill$;

SELECT jsonb_build_object(
  'eligible_fn', to_regprocedure('public.club_squad_player_eligible_one_of_our_own(text,text)') IS NOT NULL,
  'naturalised_fn', to_regprocedure('public.is_player_naturalised_for_club(text,text)') IS NOT NULL,
  'eligible_list_fn', to_regprocedure('public.club_squad_eligible_oooo_players(text)') IS NOT NULL,
  'active_naturalised', (SELECT count(*) FROM public.player_naturalisation WHERE active),
  'sample_seasons', (
    SELECT jsonb_agg(x)
    FROM (
      SELECT p."Name" AS name,
             p."Contracted_Team" AS club,
             p."Season_Signed" AS signed,
             public.player_naturalisation_seasons_at_club(p."Konami_ID"::text) AS seasons
      FROM public."Players" p
      WHERE nullif(btrim(p."Contracted_Team"), '') IS NOT NULL
        AND p."Season_Signed" IS NOT NULL
      ORDER BY public.player_naturalisation_seasons_at_club(p."Konami_ID"::text) DESC
      LIMIT 5
    ) x
  )
);
