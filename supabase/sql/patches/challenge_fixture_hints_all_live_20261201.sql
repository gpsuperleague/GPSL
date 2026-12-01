-- Fixture hover: every live challenge this match can still move.
-- Transfer challenges are skipped (they are not decided by a fixture).
-- Played, void, and vacant-opponent fixtures stay blank.
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.competition_fixture_challenge_hints(p_fixture_ids bigint[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '20s'
AS $function$
DECLARE
  v_fx record;
  v_ch record;
  v_club text;
  v_lines jsonb;
  v_out jsonb := '[]'::jsonb;
  v_cache jsonb := '{}'::jsonb;
  v_squad jsonb := '{}'::jsonb;
  v_attempt bigint;
  v_md int;
  v_have int;
  v_target int;
  v_name text;
  v_other_name text;
  v_rank int;
  v_other_rank int;
  v_detail text;
  v_key text;
  v_hg int;
  v_u21 int;
  v_def int;
  v_young boolean;
  v_from int;
  v_to int;
  v_month int;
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

    v_month := public.competition_challenge_month_sort(v_fx.gpsl_month);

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
        AND left(c.stat_type, 9) <> 'transfer_'
      ORDER BY
        CASE c.stat_type
          WHEN 'player_hattrick_matchday' THEN 1
          WHEN 'player_max_goals' THEN 2
          WHEN 'player_max_assists' THEN 3
          WHEN 'player_max_gk_clean_sheets' THEN 4
          WHEN 'match_win_by_3_spread' THEN 5
          WHEN 'match_defender_goal_unbeaten' THEN 6
          WHEN 'match_hg_xi_unbeaten' THEN 7
          WHEN 'match_u21_xi' THEN 8
          WHEN 'match_young_xi' THEN 9
          WHEN 'unbeaten_run_scheduled' THEN 10
          WHEN 'club_wins' THEN 11
          WHEN 'club_goals_for' THEN 12
          WHEN 'club_clean_sheets' THEN 13
          WHEN 'club_potm_awards' THEN 14
          WHEN 'league_position_held' THEN 15
          ELSE 40
        END,
        c.id
    LOOP
      IF NOT (
        (coalesce(v_ch.include_league, true) AND v_fx.competition_type = 'league')
        OR (coalesce(v_ch.include_cup, false) AND v_fx.competition_type = 'cup')
      ) THEN
        CONTINUE;
      END IF;

      v_from := public.competition_challenge_month_sort(v_ch.gpsl_month_from);
      v_to := public.competition_challenge_month_sort(v_ch.gpsl_month_to);
      v_target := greatest(coalesce(v_ch.target_value, 1)::int, 1);

      IF v_ch.stat_type <> 'player_hattrick_matchday' THEN
        IF v_month IS NULL OR v_from IS NULL OR v_to IS NULL OR v_month NOT BETWEEN v_from AND v_to THEN
          CONTINUE;
        END IF;
      END IF;

      IF v_ch.stat_type = 'league_position_held' AND v_fx.competition_type <> 'league' THEN
        CONTINUE;
      END IF;

      FOREACH v_club IN ARRAY ARRAY[v_fx.home_club_short_name, v_fx.away_club_short_name]
      LOOP
        v_name := CASE
          WHEN v_club = v_fx.home_club_short_name THEN coalesce(v_fx.home_name, v_club)
          ELSE coalesce(v_fx.away_name, v_club)
        END;

        IF v_ch.stat_type = 'player_hattrick_matchday' THEN
          v_md := nullif(regexp_replace(coalesce(v_ch.stat_param, ''), '[^0-9]', '', 'g'), '')::int;
          IF v_md IS NULL THEN
            CONTINUE;
          END IF;
          v_attempt := public.competition_challenge_hattrick_fixture(v_fx.season_id, v_club, v_md);
          IF v_attempt IS DISTINCT FROM v_fx.id THEN
            CONTINUE;
          END IF;
        END IF;

        v_key := v_club || '|' || v_ch.stat_type || '|' || coalesce(v_ch.stat_param, '')
          || '|' || coalesce(v_ch.gpsl_month_from, '') || '|' || coalesce(v_ch.gpsl_month_to, '')
          || '|' || coalesce(v_ch.include_league, true)::text
          || '|' || coalesce(v_ch.include_cup, false)::text;
        IF v_cache ? v_key THEN
          v_have := (v_cache ->> v_key)::int;
        ELSE
          v_have := coalesce(public.competition_challenge_stat_value(
            v_fx.season_id,
            v_club,
            v_ch.stat_type,
            v_ch.gpsl_month_from,
            v_ch.gpsl_month_to,
            coalesce(v_ch.include_league, true),
            coalesce(v_ch.include_cup, false),
            v_ch.stat_param
          ), 0);
          v_cache := v_cache || jsonb_build_object(v_key, v_have);
        END IF;
        IF v_have >= v_target THEN
          CONTINUE;
        END IF;

        IF v_ch.stat_type = 'player_hattrick_matchday' THEN
          v_lines := v_lines || jsonb_build_array(format(
            '%s: a hat-trick in this match counts for %s%s',
            v_ch.title,
            v_name,
            CASE
              WHEN v_fx.matchday IS DISTINCT FROM v_md THEN
                format(' (moved from matchday %s, vacant opponent)', v_md)
              ELSE ''
            END
          ));
          CONTINUE;
        END IF;

        IF v_ch.stat_type IN ('player_max_goals', 'player_max_assists') THEN
          IF v_ch.stat_type = 'player_max_goals' THEN
            SELECT string_agg(
              format('%s %s/%s', q.player_name, q.n, v_target),
              ', ' ORDER BY q.n DESC, q.player_name
            )
            INTO v_detail
            FROM (
              SELECT coalesce(p."Name", g.player_id) AS player_name, g.n
              FROM (
                SELECT m.player_id, coalesce(sum(m.goals), 0)::int AS n
                FROM public.competition_match_player_stats m
                JOIN public.competition_fixtures pf ON pf.id = m.fixture_id
                WHERE m.season_id = v_fx.season_id
                  AND m.club_short_name = v_club
                  AND pf.status = 'played'
                  AND (
                    (coalesce(v_ch.include_league, true) AND pf.competition_type = 'league')
                    OR (coalesce(v_ch.include_cup, false) AND pf.competition_type = 'cup')
                  )
                  AND public.competition_challenge_month_sort(pf.gpsl_month) BETWEEN v_from AND v_to
                GROUP BY m.player_id
              ) g
              LEFT JOIN public."Players" p ON p."Konami_ID"::text = g.player_id
              WHERE g.n < v_target
                AND v_target - g.n <= 3
              ORDER BY g.n DESC, coalesce(p."Name", g.player_id)
              LIMIT 3
            ) q;
          ELSE
            SELECT string_agg(
              format('%s %s/%s', q.player_name, q.n, v_target),
              ', ' ORDER BY q.n DESC, q.player_name
            )
            INTO v_detail
            FROM (
              SELECT coalesce(p."Name", g.player_id) AS player_name, g.n
              FROM (
                SELECT m.player_id, coalesce(sum(m.assists), 0)::int AS n
                FROM public.competition_match_player_stats m
                JOIN public.competition_fixtures pf ON pf.id = m.fixture_id
                WHERE m.season_id = v_fx.season_id
                  AND m.club_short_name = v_club
                  AND pf.status = 'played'
                  AND (
                    (coalesce(v_ch.include_league, true) AND pf.competition_type = 'league')
                    OR (coalesce(v_ch.include_cup, false) AND pf.competition_type = 'cup')
                  )
                  AND public.competition_challenge_month_sort(pf.gpsl_month) BETWEEN v_from AND v_to
                GROUP BY m.player_id
              ) g
              LEFT JOIN public."Players" p ON p."Konami_ID"::text = g.player_id
              WHERE g.n < v_target
                AND v_target - g.n <= 3
              ORDER BY g.n DESC, coalesce(p."Name", g.player_id)
              LIMIT 3
            ) q;
          END IF;

          IF v_detail IS NOT NULL THEN
            v_lines := v_lines || jsonb_build_array(format(
              '%s: %s can finish it for %s in this match',
              v_ch.title, v_detail, v_name
            ));
          ELSE
            v_lines := v_lines || jsonb_build_array(format(
              '%s: best is %s/%s, %s in this match count for %s',
              v_ch.title,
              v_have,
              v_target,
              CASE WHEN v_ch.stat_type = 'player_max_goals' THEN 'goals' ELSE 'assists' END,
              v_name
            ));
          END IF;
          CONTINUE;
        END IF;

        IF v_ch.stat_type = 'player_max_gk_clean_sheets' THEN
          SELECT string_agg(
            format('%s %s/%s', q.player_name, q.n, v_target),
            ', ' ORDER BY q.n DESC, q.player_name
          )
          INTO v_detail
          FROM (
            SELECT coalesce(p."Name", g.player_id) AS player_name, g.n
            FROM (
              SELECT m.player_id, count(DISTINCT m.fixture_id)::int AS n
              FROM public.competition_match_player_stats m
              JOIN public.competition_fixtures pf ON pf.id = m.fixture_id
              JOIN public."Players" pk ON pk."Konami_ID"::text = m.player_id::text
              WHERE m.season_id = v_fx.season_id
                AND upper(btrim(m.club_short_name)) = upper(btrim(v_club))
                AND coalesce(m.started, false)
                AND upper(btrim(pk."Position")) IN ('GK', 'GOALKEEPER')
                AND pf.status = 'played'
                AND coalesce(pf.is_void, false) = false
                AND (
                  (coalesce(v_ch.include_league, true) AND pf.competition_type = 'league')
                  OR (coalesce(v_ch.include_cup, false) AND pf.competition_type = 'cup')
                )
                AND public.competition_challenge_month_sort(pf.gpsl_month) BETWEEN v_from AND v_to
                AND CASE
                      WHEN upper(btrim(pf.home_club_short_name)) = upper(btrim(v_club))
                        THEN coalesce(pf.away_goals, 0)
                      ELSE coalesce(pf.home_goals, 0)
                    END = 0
              GROUP BY m.player_id
            ) g
            LEFT JOIN public."Players" p ON p."Konami_ID"::text = g.player_id
            WHERE g.n < v_target
              AND v_target - g.n <= 1
            ORDER BY g.n DESC, coalesce(p."Name", g.player_id)
            LIMIT 3
          ) q;

          IF v_detail IS NOT NULL THEN
            v_lines := v_lines || jsonb_build_array(format(
              '%s: %s, a clean sheet finishes it for %s',
              v_ch.title, v_detail, v_name
            ));
          ELSE
            v_lines := v_lines || jsonb_build_array(format(
              '%s: best is %s/%s, a clean sheet in this match counts for %s',
              v_ch.title, v_have, v_target, v_name
            ));
          END IF;
          CONTINUE;
        END IF;

        IF v_ch.stat_type IN (
          'match_hg_xi_unbeaten',
          'match_defender_goal_unbeaten',
          'match_u21_xi',
          'match_young_xi'
        ) THEN
          IF NOT (v_squad ? v_club) THEN
            SELECT
              count(*) FILTER (
                WHERE public.normalize_nation_key(p."Nation") = public.normalize_nation_key(c."Nation")
                  AND public.normalize_nation_key(p."Nation") <> ''
              ),
              count(*) FILTER (
                WHERE btrim(coalesce(p."Age"::text, '')) ~ '^[0-9]+(\.[0-9]+)?$'
                  AND btrim(p."Age"::text)::numeric <= 21
              ),
              count(*) FILTER (
                WHERE upper(btrim(p."Position")) IN ('CB', 'LB', 'RB', 'LWB', 'RWB')
              )
            INTO v_hg, v_u21, v_def
            FROM public."Players" p
            JOIN public."Clubs" c ON c."ShortName" = v_club
            WHERE p."Contracted_Team" = v_club;

            SELECT (count(*) >= 8 AND avg(age) < 25)
            INTO v_young
            FROM (
              SELECT btrim(p."Age"::text)::numeric AS age
              FROM public."Players" p
              WHERE p."Contracted_Team" = v_club
                AND btrim(coalesce(p."Age"::text, '')) ~ '^[0-9]+(\.[0-9]+)?$'
              ORDER BY 1
              LIMIT 11
            ) ages;

            v_squad := v_squad || jsonb_build_object(
              v_club,
              jsonb_build_object(
                'hg', coalesce(v_hg, 0),
                'u21', coalesce(v_u21, 0),
                'def', coalesce(v_def, 0),
                'young', coalesce(v_young, false)
              )
            );
          END IF;

          IF v_ch.stat_type = 'match_hg_xi_unbeaten'
             AND coalesce((v_squad -> v_club ->> 'hg')::int, 0) < 5 THEN
            CONTINUE;
          END IF;
          IF v_ch.stat_type = 'match_defender_goal_unbeaten'
             AND coalesce((v_squad -> v_club ->> 'def')::int, 0) < 1 THEN
            CONTINUE;
          END IF;
          IF v_ch.stat_type = 'match_u21_xi'
             AND coalesce((v_squad -> v_club ->> 'u21')::int, 0) < 3 THEN
            CONTINUE;
          END IF;
          IF v_ch.stat_type = 'match_young_xi'
             AND coalesce((v_squad -> v_club ->> 'young')::boolean, false) IS NOT TRUE THEN
            CONTINUE;
          END IF;
        END IF;

        v_detail := CASE v_ch.stat_type
          WHEN 'club_wins' THEN 'a win in this match counts'
          WHEN 'club_goals_for' THEN 'goals in this match count'
          WHEN 'club_clean_sheets' THEN 'a clean sheet in this match counts'
          WHEN 'club_potm_awards' THEN 'a player-of-the-match award in this match counts'
          WHEN 'match_win_by_3_spread' THEN 'a win by 3, with 3 scorers and 3 assisters, is possible'
          WHEN 'match_defender_goal_unbeaten' THEN 'a defender scoring without a loss is possible'
          WHEN 'match_hg_xi_unbeaten' THEN 'starting 5 home-grown and not losing is possible'
          WHEN 'match_u21_xi' THEN 'starting 3 under-21s is possible'
          WHEN 'match_young_xi' THEN 'a starting XI averaging under 25 is possible'
          WHEN 'unbeaten_run_scheduled' THEN 'staying unbeaten here counts'
          WHEN 'league_position_held' THEN 'this match counts toward holding your league position'
          ELSE 'possible in this match'
        END;

        IF v_ch.stat_type = 'unbeaten_run_scheduled' THEN
          v_lines := v_lines || jsonb_build_array(format(
            '%s: %s for %s (best run %s/%s)',
            v_ch.title, v_detail, v_name, v_have, v_target
          ));
        ELSIF v_ch.stat_type = 'league_position_held' THEN
          v_lines := v_lines || jsonb_build_array(format(
            '%s: %s for %s',
            v_ch.title, v_detail, v_name
          ));
        ELSE
          v_lines := v_lines || jsonb_build_array(format(
            '%s: %s for %s (%s/%s)',
            v_ch.title, v_detail, v_name, v_have, v_target
          ));
        END IF;
      END LOOP;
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
