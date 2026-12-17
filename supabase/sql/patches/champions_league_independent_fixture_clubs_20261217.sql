-- Winter Champions League / Europa is separate from GPSL.
-- Authentic club shorts (XACM, XRM, …) are not GPSL Clubs.
-- Saving the draw failed with 409 because competition_fixtures required a GPSL club.
-- Keep those shorts off the GPSL Clubs table. GPSL fixtures still require a GPSL club.
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.champions_league_is_winter_cup(p_cup text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT lower(btrim(coalesce(p_cup, ''))) IN ('champions_league', 'europa_league');
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_auth_short_ok(p_club text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.champions_league_auth_clubs a
    WHERE upper(btrim(a.short_name)) = upper(btrim(coalesce(p_club, '')))
  );
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_club_short_ok(p_club text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public."Clubs" c
    WHERE c."ShortName" = p_club
  );
$function$;

CREATE OR REPLACE FUNCTION public.competition_fixtures_club_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    IF NOT public.champions_league_auth_short_ok(NEW.home_club_short_name)
       OR NOT public.champions_league_auth_short_ok(NEW.away_club_short_name) THEN
      RAISE EXCEPTION 'Winter cup fixtures use authentic clubs only';
    END IF;
    IF NEW.forfeit_loser_club IS NOT NULL
       AND NOT public.champions_league_auth_short_ok(NEW.forfeit_loser_club) THEN
      RAISE EXCEPTION 'Winter cup fixtures use authentic clubs only';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT public.gpsl_club_short_ok(NEW.home_club_short_name)
     OR NOT public.gpsl_club_short_ok(NEW.away_club_short_name) THEN
    RAISE EXCEPTION 'GPSL fixtures use GPSL clubs only';
  END IF;
  IF NEW.forfeit_loser_club IS NOT NULL
     AND NOT public.gpsl_club_short_ok(NEW.forfeit_loser_club) THEN
    RAISE EXCEPTION 'GPSL fixtures use GPSL clubs only';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_fixture_schedule_club_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cup text;
BEGIN
  SELECT f.cup_code INTO v_cup
  FROM public.competition_fixtures f
  WHERE f.id = NEW.fixture_id;

  IF public.champions_league_is_winter_cup(v_cup) THEN
    IF NEW.no_show_club_short_name IS NOT NULL
       AND NOT public.champions_league_auth_short_ok(NEW.no_show_club_short_name) THEN
      RAISE EXCEPTION 'Winter cup fixtures use authentic clubs only';
    END IF;
    IF NEW.response_required_club_short_name IS NOT NULL
       AND NOT public.champions_league_auth_short_ok(NEW.response_required_club_short_name) THEN
      RAISE EXCEPTION 'Winter cup fixtures use authentic clubs only';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.no_show_club_short_name IS NOT NULL
     AND NOT public.gpsl_club_short_ok(NEW.no_show_club_short_name) THEN
    RAISE EXCEPTION 'GPSL fixtures use GPSL clubs only';
  END IF;
  IF NEW.response_required_club_short_name IS NOT NULL
     AND NOT public.gpsl_club_short_ok(NEW.response_required_club_short_name) THEN
    RAISE EXCEPTION 'GPSL fixtures use GPSL clubs only';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS competition_fixtures_club_identity_trg ON public.competition_fixtures;
CREATE TRIGGER competition_fixtures_club_identity_trg
  BEFORE INSERT OR UPDATE OF cup_code, home_club_short_name, away_club_short_name, forfeit_loser_club
  ON public.competition_fixtures
  FOR EACH ROW
  EXECUTE FUNCTION public.competition_fixtures_club_identity();

DROP TRIGGER IF EXISTS competition_fixture_schedule_club_identity_trg ON public.competition_fixture_schedule;
CREATE TRIGGER competition_fixture_schedule_club_identity_trg
  BEFORE INSERT OR UPDATE OF fixture_id, no_show_club_short_name, response_required_club_short_name
  ON public.competition_fixture_schedule
  FOR EACH ROW
  EXECUTE FUNCTION public.competition_fixture_schedule_club_identity();

ALTER TABLE public.competition_fixtures
  DROP CONSTRAINT IF EXISTS competition_fixtures_home_club_short_name_fkey;
ALTER TABLE public.competition_fixtures
  DROP CONSTRAINT IF EXISTS competition_fixtures_away_club_short_name_fkey;
ALTER TABLE public.competition_fixtures
  DROP CONSTRAINT IF EXISTS competition_fixtures_forfeit_loser_club_fkey;

ALTER TABLE public.competition_fixture_schedule
  DROP CONSTRAINT IF EXISTS competition_fixture_schedule_no_show_club_short_name_fkey;
ALTER TABLE public.competition_fixture_schedule
  DROP CONSTRAINT IF EXISTS competition_fixture_schedule_response_required_club_short__fkey;

-- Winter cup fixtures must not resync GPSL injuries.
CREATE OR REPLACE FUNCTION public.trg_cup_fixture_resync_injuries()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NEW.competition_type IS DISTINCT FROM 'cup' THEN
    RETURN NEW;
  END IF;

  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF to_regprocedure('public.competition_resync_pending_injuries(bigint, text)') IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM public.competition_resync_pending_injuries(NEW.season_id, NEW.home_club_short_name);
  PERFORM public.competition_resync_pending_injuries(NEW.season_id, NEW.away_club_short_name);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_is_winter_cup(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_auth_short_ok(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_club_short_ok(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_is_winter_cup(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT
  to_regprocedure('public.competition_fixtures_club_identity()') IS NOT NULL AS fixture_club_check,
  NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'competition_fixtures_home_club_short_name_fkey'
  ) AS gpsl_club_fk_removed,
  position('champions_league_is_winter_cup' IN pg_get_functiondef('public.trg_cup_fixture_resync_injuries()'::regprocedure)) > 0 AS winter_cup_skips_gpsl_injuries;
