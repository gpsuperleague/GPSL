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

CREATE OR REPLACE FUNCTION public.competition_fixture_challenge_hints(p_fixture_ids bigint[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fx record;
  v_ch record;
  v_club text;
  v_other text;
  v_lines jsonb;
  v_out jsonb := '[]'::jsonb;
  v_attempt bigint;
  v_md int;
  v_have int;
  v_name text;
  v_other_name text;
  v_rank int;
  v_other_rank int;
  v_goal_line text;
BEGIN
  IF p_fixture_ids IS NULL OR cardinality(p_fixture_ids) = 0 THEN
    RETURN '[]'::jsonb;
  END IF;

  FOR v_fx IN
    SELECT
      f.id,
      f.season_id,
      f.competition_type,
      f.status,
      f.matchday,
      f.gpsl_month,
      f.home_club_short_name,
      f.away_club_short_name,
      hc."Club" AS home_name,
      ac."Club" AS away_name,
      coalesce(f.is_void, false) AS is_void
    FROM public.competition_fixtures f
    JOIN public."Clubs" hc ON hc."ShortName" = f.home_club_short_name
    JOIN public."Clubs" ac ON ac."ShortName" = f.away_club_short_name
    WHERE f.id = ANY (p_fixture_ids)
  LOOP
    v_lines := '[]'::jsonb;

    IF v_fx.is_void
       OR public.competition_club_is_vacant(v_fx.home_club_short_name)
       OR public.competition_club_is_vacant(v_fx.away_club_short_name)
       OR v_fx.status = 'played' THEN
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'fixture_id', v_fx.id,
        'lines', v_lines
      ));
      CONTINUE;
    END IF;

    FOR v_ch IN
      SELECT
        c.title,
        c.stat_type,
        c.stat_param,
        c.target_value,
        c.include_league,
        c.include_cup,
        c.gpsl_month_from,
        c.gpsl_month_to
      FROM public.competition_challenge_config c
      WHERE c.season_id = v_fx.season_id
        AND coalesce(c.is_active, true)
        AND c.stat_type IN ('player_hattrick_matchday', 'player_max_goals')
    LOOP
      IF v_ch.stat_type = 'player_hattrick_matchday' THEN
        IF NOT (
          (coalesce(v_ch.include_league, true) AND v_fx.competition_type = 'league')
          OR (coalesce(v_ch.include_cup, false) AND v_fx.competition_type = 'cup')
        ) THEN
          CONTINUE;
        END IF;

        v_md := nullif(regexp_replace(coalesce(v_ch.stat_param, ''), '[^0-9]', '', 'g'), '')::int;
        IF v_md IS NULL THEN
          CONTINUE;
        END IF;

        FOREACH v_club IN ARRAY ARRAY[v_fx.home_club_short_name, v_fx.away_club_short_name]
        LOOP
          v_attempt := public.competition_challenge_hattrick_fixture(v_fx.season_id, v_club, v_md);
          IF v_attempt IS DISTINCT FROM v_fx.id THEN
            CONTINUE;
          END IF;

          v_have := public.competition_challenge_stat_value(
            v_fx.season_id,
            v_club,
            'player_hattrick_matchday',
            v_ch.gpsl_month_from,
            v_ch.gpsl_month_to,
            coalesce(v_ch.include_league, true),
            coalesce(v_ch.include_cup, false),
            v_ch.stat_param
          );
          IF v_have >= coalesce(v_ch.target_value, 1) THEN
            CONTINUE;
          END IF;

          SELECT c."Club" INTO v_name
          FROM public."Clubs" c
          WHERE c."ShortName" = v_club;

          v_lines := v_lines || jsonb_build_array(
            format(
              '%s: a hat-trick in this match counts for %s%s',
              v_ch.title,
              coalesce(v_name, v_club),
              CASE
                WHEN v_fx.matchday IS DISTINCT FROM v_md THEN
                  format(' (moved from matchday %s, vacant opponent)', v_md)
                ELSE ''
              END
            )
          );
        END LOOP;
      ELSE
        IF NOT (
          (coalesce(v_ch.include_league, true) AND v_fx.competition_type = 'league')
          OR (coalesce(v_ch.include_cup, false) AND v_fx.competition_type = 'cup')
        ) THEN
          CONTINUE;
        END IF;
        IF public.competition_challenge_month_sort(v_fx.gpsl_month)
             NOT BETWEEN public.competition_challenge_month_sort(v_ch.gpsl_month_from)
                 AND public.competition_challenge_month_sort(v_ch.gpsl_month_to) THEN
          CONTINUE;
        END IF;

        FOREACH v_club IN ARRAY ARRAY[v_fx.home_club_short_name, v_fx.away_club_short_name]
        LOOP
          SELECT string_agg(
            format('%s %s/%s', q.player_name, q.goals, v_ch.target_value),
            ', ' ORDER BY q.goals DESC, q.player_name
          )
          INTO v_goal_line
          FROM (
            SELECT
              coalesce(p."Name", g.player_id) AS player_name,
              g.goals
            FROM (
              SELECT m.player_id, coalesce(sum(m.goals), 0)::int AS goals
              FROM public.competition_match_player_stats m
              JOIN public.competition_fixtures pf ON pf.id = m.fixture_id
              WHERE m.season_id = v_fx.season_id
                AND m.club_short_name = v_club
                AND pf.status = 'played'
                AND (
                  (coalesce(v_ch.include_league, true) AND pf.competition_type = 'league')
                  OR (coalesce(v_ch.include_cup, false) AND pf.competition_type = 'cup')
                )
                AND public.competition_challenge_month_sort(pf.gpsl_month)
                      BETWEEN public.competition_challenge_month_sort(v_ch.gpsl_month_from)
                          AND public.competition_challenge_month_sort(v_ch.gpsl_month_to)
              GROUP BY m.player_id
            ) g
            LEFT JOIN public."Players" p ON p."Konami_ID"::text = g.player_id
            WHERE g.goals < v_ch.target_value
              AND v_ch.target_value - g.goals <= 3
            ORDER BY g.goals DESC, coalesce(p."Name", g.player_id)
            LIMIT 3
          ) q;

          IF v_goal_line IS NULL THEN
            CONTINUE;
          END IF;

          SELECT c."Club" INTO v_name
          FROM public."Clubs" c
          WHERE c."ShortName" = v_club;

          v_lines := v_lines || jsonb_build_array(
            format(
              '%s: %s can finish it for %s in this match',
              v_ch.title,
              v_goal_line,
              coalesce(v_name, v_club)
            )
          );
        END LOOP;
      END IF;
    END LOOP;

    IF v_fx.competition_type = 'cup' THEN
      SELECT ph.prestige_rank, pa.prestige_rank
      INTO v_rank, v_other_rank
      FROM (SELECT 1) s
      LEFT JOIN public.competition_club_prestige_public ph
        ON ph.club_short_name = v_fx.home_club_short_name
      LEFT JOIN public.competition_club_prestige_public pa
        ON pa.club_short_name = v_fx.away_club_short_name;

      IF v_rank IS NOT NULL AND v_other_rank IS NOT NULL
         AND abs(v_rank - v_other_rank) >= 8 THEN
        IF v_rank > v_other_rank THEN
          v_name := v_fx.home_name;
          v_other_name := v_fx.away_name;
        ELSE
          v_name := v_fx.away_name;
          v_other_name := v_fx.home_name;
        END IF;
        v_lines := v_lines || jsonb_build_array(
          format('Cup shock possible: %s can shock %s', v_name, v_other_name)
        );
      END IF;
    END IF;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'fixture_id', v_fx.id,
      'lines', v_lines
    ));
  END LOOP;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_fixture_challenge_hints(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.competition_fixture_challenge_hints(bigint[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
