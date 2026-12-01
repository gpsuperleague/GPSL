-- Hat-trick-on-a-matchday: if that league opponent has no owner, the attempt
-- moves to this club's next league matchday, and keeps moving while the
-- opponent is vacant. Other clubs stay on the published matchday.
-- Fixture lists can ask which challenges this game can still complete.
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.competition_challenge_hattrick_fixture(
  p_season_id bigint,
  p_club text,
  p_matchday int
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT f.id
  FROM public.competition_fixtures f
  WHERE f.season_id = p_season_id
    AND f.competition_type = 'league'
    AND f.matchday >= p_matchday
    AND (
      f.home_club_short_name = btrim(p_club)
      OR f.away_club_short_name = btrim(p_club)
    )
    AND NOT public.competition_club_is_vacant(
      CASE
        WHEN f.home_club_short_name = btrim(p_club) THEN f.away_club_short_name
        ELSE f.home_club_short_name
      END
    )
    AND NOT coalesce(f.is_void, false)
  ORDER BY f.matchday, f.id
  LIMIT 1;
$function$;

COMMENT ON FUNCTION public.competition_challenge_hattrick_fixture(bigint, text, int) IS
  'League fixture where this club can attempt a matchday hat-trick. Skips vacant opponents and keeps rolling forward.';

REVOKE ALL ON FUNCTION public.competition_challenge_hattrick_fixture(bigint, text, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.competition_challenge_hattrick_fixture(bigint, text, int) TO authenticated;

DO $hattrick_roll$
DECLARE
  v_def text;
  v_old text := $old$        AND f.matchday = v_matchday
        AND public.competition_challenge_month_sort(f.gpsl_month)
              BETWEEN v_from_sort AND v_to_sort$old$;
  v_new text := $new$        AND f.id = public.competition_challenge_hattrick_fixture(
          p_season_id, p_club_short_name, v_matchday
        )$new$;
BEGIN
  v_def := replace(replace(
    pg_get_functiondef('public.competition_challenge_stat_value(bigint,text,text,text,text,boolean,boolean,text)'::regprocedure),
    E'\r\n', E'\n'), E'\r', E'\n');
  v_old := replace(replace(v_old, E'\r\n', E'\n'), E'\r', E'\n');
  v_new := replace(replace(v_new, E'\r\n', E'\n'), E'\r', E'\n');

  IF position('competition_challenge_hattrick_fixture' IN v_def) > 0 THEN
    RAISE NOTICE 'hat-trick stat already uses the rolled fixture';
    RETURN;
  END IF;

  IF position(v_old IN v_def) <> 1 AND position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'hat-trick matchday filter not found';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'hat-trick matchday filter found more than once';
  END IF;

  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;
END
$hattrick_roll$;

-- Hover text for every live challenge is in challenge_fixture_hints_all_live_20261201.sql
