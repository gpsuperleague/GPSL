-- Holiday Champions League draw: league-seeded pots + size-based fixtures.
-- 4: H&A vs all. Under 8: single round-robin (6→5 games, 7→6).
-- 8+: two equal pots from combined SL+Championship form; 3 own + 3 other when
-- pot size even, else 2 own + 4 other; no rematches; home/away balanced.
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.champions_league_shuffle_text(p_items text[])
RETURNS text[]
LANGUAGE sql
VOLATILE
AS $function$
  SELECT coalesce(array_agg(x ORDER BY random()), ARRAY[]::text[])
  FROM unnest(coalesce(p_items, ARRAY[]::text[])) AS t(x);
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_games_each(p_count integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_count IS NULL OR p_count < 4 THEN NULL
    WHEN p_count = 4 THEN 6
    WHEN p_count < 8 THEN p_count - 1
    ELSE 6
  END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_edge_key(p_a text, p_b text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_a < p_b THEN p_a || '|' || p_b
    ELSE p_b || '|' || p_a
  END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_build_rr_edges(
  p_clubs text[],
  p_double boolean
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  v_n integer := cardinality(p_clubs);
  v_i integer;
  v_j integer;
  v_edges text[] := ARRAY[]::text[];
  v_key text;
BEGIN
  FOR v_i IN 1..v_n LOOP
    FOR v_j IN (v_i + 1)..v_n LOOP
      v_key := public.champions_league_edge_key(p_clubs[v_i], p_clubs[v_j]);
      v_edges := v_edges || v_key;
      IF p_double THEN
        v_edges := v_edges || v_key;
      END IF;
    END LOOP;
  END LOOP;
  RETURN v_edges;
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_pairs_from_edges(
  p_clubs text[],
  p_edges text[]
)
RETURNS TABLE (round_no integer, match_no integer, home_club text, away_club text)
LANGUAGE plpgsql
VOLATILE
AS $function$
DECLARE
  v_n integer := cardinality(p_clubs);
  v_games integer := public.champions_league_games_each(v_n);
  v_edge text;
  v_a text;
  v_b text;
  v_ai int;
  v_bi int;
  v_home text;
  v_away text;
  v_homes int[];
  v_home_need int[];
  v_round int;
  v_match int;
  v_busy boolean[];
  v_edges text[];
  v_unique text[] := ARRAY[]::text[];
  v_dupes text[] := ARRAY[]::text[];
  v_have text[] := ARRAY[]::text[];
  v_max_round int := 0;
  v_rounds int[] := ARRAY[]::integer[];
  v_homes_arr text[] := ARRAY[]::text[];
  v_aways_arr text[] := ARRAY[]::text[];
  v_i int;
  v_found boolean;
  v_ok boolean;
  v_attempt int;
  v_left_a int;
  v_left_b int;
BEGIN
  IF v_n IS NULL OR v_n < 4 OR v_games IS NULL THEN
    RAISE EXCEPTION 'Champions League draw needs at least 4 clubs';
  END IF;

  v_home_need := array_fill(v_games / 2, ARRAY[v_n]);
  IF v_games % 2 = 1 THEN
    FOR v_i IN 1..(v_n / 2) LOOP
      v_home_need[v_i] := v_home_need[v_i] + 1;
    END LOOP;
  END IF;

  -- Split rematch legs from first meetings.
  FOREACH v_edge IN ARRAY p_edges LOOP
    IF v_edge = ANY (v_have) THEN
      v_dupes := v_dupes || v_edge;
    ELSE
      v_have := v_have || v_edge;
      v_unique := v_unique || v_edge;
    END IF;
  END LOOP;

  FOR v_attempt IN 1..250 LOOP
    v_homes := array_fill(0, ARRAY[v_n]);
    v_homes_arr := ARRAY[]::text[];
    v_aways_arr := ARRAY[]::text[];
    v_edges := public.champions_league_shuffle_text(v_unique);
    v_ok := true;

    FOREACH v_edge IN ARRAY v_edges LOOP
      v_a := split_part(v_edge, '|', 1);
      v_b := split_part(v_edge, '|', 2);
      v_ai := array_position(p_clubs, v_a);
      v_bi := array_position(p_clubs, v_b);
      IF v_ai IS NULL OR v_bi IS NULL THEN
        RAISE EXCEPTION 'Unknown club in draw edge %', v_edge;
      END IF;

      v_left_a := v_home_need[v_ai] - v_homes[v_ai];
      v_left_b := v_home_need[v_bi] - v_homes[v_bi];
      IF v_left_a <= 0 AND v_left_b <= 0 THEN
        v_ok := false;
        EXIT;
      ELSIF v_left_a > v_left_b OR (v_left_a = v_left_b AND random() < 0.5) THEN
        IF v_left_a <= 0 THEN
          v_home := v_b;
          v_away := v_a;
        ELSE
          v_home := v_a;
          v_away := v_b;
        END IF;
      ELSE
        IF v_left_b <= 0 THEN
          v_home := v_a;
          v_away := v_b;
        ELSE
          v_home := v_b;
          v_away := v_a;
        END IF;
      END IF;

      v_homes[array_position(p_clubs, v_home)] :=
        v_homes[array_position(p_clubs, v_home)] + 1;
      v_homes_arr := v_homes_arr || v_home;
      v_aways_arr := v_aways_arr || v_away;
    END LOOP;

    IF NOT v_ok THEN
      CONTINUE;
    END IF;

    -- Rematch legs: always reverse the first meeting.
    FOREACH v_edge IN ARRAY v_dupes LOOP
      v_a := split_part(v_edge, '|', 1);
      v_b := split_part(v_edge, '|', 2);
      v_found := false;
      FOR v_i IN 1..cardinality(v_homes_arr) LOOP
        IF (v_homes_arr[v_i] = v_a AND v_aways_arr[v_i] = v_b)
           OR (v_homes_arr[v_i] = v_b AND v_aways_arr[v_i] = v_a) THEN
          v_home := v_aways_arr[v_i];
          v_away := v_homes_arr[v_i];
          v_found := true;
          EXIT;
        END IF;
      END LOOP;
      IF NOT v_found THEN
        v_ok := false;
        EXIT;
      END IF;
      v_homes[array_position(p_clubs, v_home)] :=
        v_homes[array_position(p_clubs, v_home)] + 1;
      v_homes_arr := v_homes_arr || v_home;
      v_aways_arr := v_aways_arr || v_away;
    END LOOP;

    IF NOT v_ok THEN
      CONTINUE;
    END IF;

    FOR v_i IN 1..v_n LOOP
      IF v_homes[v_i] <> v_home_need[v_i] THEN
        v_ok := false;
        EXIT;
      END IF;
    END LOOP;

    IF v_ok THEN
      EXIT;
    END IF;
  END LOOP;

  IF NOT v_ok THEN
    RAISE EXCEPTION 'Could not balance home and away';
  END IF;

  v_rounds := ARRAY[]::integer[];
  v_busy := array_fill(false, ARRAY[v_n * 20]);
  v_max_round := 0;
  FOR v_i IN 1..cardinality(v_homes_arr) LOOP
    v_a := v_homes_arr[v_i];
    v_b := v_aways_arr[v_i];
    v_ai := array_position(p_clubs, v_a);
    v_bi := array_position(p_clubs, v_b);
    v_found := false;
    FOR v_round IN 1..20 LOOP
      IF NOT v_busy[(v_round - 1) * v_n + v_ai]
         AND NOT v_busy[(v_round - 1) * v_n + v_bi] THEN
        v_busy[(v_round - 1) * v_n + v_ai] := true;
        v_busy[(v_round - 1) * v_n + v_bi] := true;
        v_rounds := v_rounds || v_round;
        IF v_round > v_max_round THEN
          v_max_round := v_round;
        END IF;
        v_found := true;
        EXIT;
      END IF;
    END LOOP;
    IF NOT v_found THEN
      RAISE EXCEPTION 'Could not pack Champions League rounds';
    END IF;
  END LOOP;

  FOR v_round IN 1..v_max_round LOOP
    v_match := 0;
    FOR v_i IN 1..cardinality(v_homes_arr) LOOP
      IF v_rounds[v_i] = v_round THEN
        v_match := v_match + 1;
        round_no := v_round;
        match_no := v_match;
        home_club := v_homes_arr[v_i];
        away_club := v_aways_arr[v_i];
        RETURN NEXT;
      END IF;
    END LOOP;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_try_regular_edges(
  p_nodes text[],
  p_degree integer
)
RETURNS text[]
LANGUAGE plpgsql
VOLATILE
AS $function$
DECLARE
  v_m integer := cardinality(p_nodes);
  v_deg int[];
  v_edges text[] := ARRAY[]::text[];
  v_have text[] := ARRAY[]::text[];
  v_order text[];
  v_u text;
  v_v text;
  v_ui int;
  v_vi int;
  v_need int;
  v_pick int;
  v_cands text[];
  v_key text;
  v_attempt int;
  v_ok boolean;
BEGIN
  IF p_degree < 0 OR p_degree >= v_m THEN
    RAISE EXCEPTION 'Bad intra-pot degree % for % clubs', p_degree, v_m;
  END IF;
  IF (v_m * p_degree) % 2 <> 0 THEN
    RAISE EXCEPTION 'Cannot build regular graph degree % on % clubs', p_degree, v_m;
  END IF;

  FOR v_attempt IN 1..100 LOOP
    v_deg := array_fill(0, ARRAY[v_m]);
    v_edges := ARRAY[]::text[];
    v_have := ARRAY[]::text[];
    v_order := public.champions_league_shuffle_text(p_nodes);
    v_ok := true;

    FOREACH v_u IN ARRAY v_order LOOP
      v_ui := array_position(p_nodes, v_u);
      v_need := p_degree - v_deg[v_ui];
      IF v_need <= 0 THEN
        CONTINUE;
      END IF;
      v_cands := ARRAY[]::text[];
      FOREACH v_v IN ARRAY public.champions_league_shuffle_text(p_nodes) LOOP
        IF v_v = v_u THEN
          CONTINUE;
        END IF;
        v_vi := array_position(p_nodes, v_v);
        IF v_deg[v_vi] >= p_degree THEN
          CONTINUE;
        END IF;
        v_key := public.champions_league_edge_key(v_u, v_v);
        IF v_key = ANY (v_have) THEN
          CONTINUE;
        END IF;
        v_cands := v_cands || v_v;
      END LOOP;
      IF cardinality(v_cands) < v_need THEN
        v_ok := false;
        EXIT;
      END IF;
      FOR v_pick IN 1..v_need LOOP
        v_v := v_cands[v_pick];
        v_vi := array_position(p_nodes, v_v);
        v_key := public.champions_league_edge_key(v_u, v_v);
        v_have := v_have || v_key;
        v_edges := v_edges || v_key;
        v_deg[v_ui] := v_deg[v_ui] + 1;
        v_deg[v_vi] := v_deg[v_vi] + 1;
      END LOOP;
    END LOOP;

    IF v_ok THEN
      FOR v_ui IN 1..v_m LOOP
        IF v_deg[v_ui] <> p_degree THEN
          v_ok := false;
          EXIT;
        END IF;
      END LOOP;
    END IF;
    IF v_ok THEN
      RETURN v_edges;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'Could not build pot fixtures (same pot)';
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_try_bipartite_edges(
  p_left text[],
  p_right text[],
  p_degree integer
)
RETURNS text[]
LANGUAGE plpgsql
VOLATILE
AS $function$
DECLARE
  v_l integer := cardinality(p_left);
  v_r integer := cardinality(p_right);
  v_deg_l int[];
  v_deg_r int[];
  v_edges text[] := ARRAY[]::text[];
  v_have text[] := ARRAY[]::text[];
  v_order text[];
  v_u text;
  v_v text;
  v_ui int;
  v_vi int;
  v_need int;
  v_pick int;
  v_cands text[];
  v_key text;
  v_attempt int;
  v_ok boolean;
BEGIN
  IF p_degree < 0 OR p_degree > v_r OR p_degree > v_l THEN
    RAISE EXCEPTION 'Bad cross-pot degree % for pots % / %', p_degree, v_l, v_r;
  END IF;
  IF v_l * p_degree <> v_r * p_degree THEN
    RAISE EXCEPTION 'Cross-pot stubs do not match';
  END IF;

  FOR v_attempt IN 1..120 LOOP
    v_deg_l := array_fill(0, ARRAY[v_l]);
    v_deg_r := array_fill(0, ARRAY[v_r]);
    v_edges := ARRAY[]::text[];
    v_have := ARRAY[]::text[];
    v_order := public.champions_league_shuffle_text(p_left);
    v_ok := true;

    FOREACH v_u IN ARRAY v_order LOOP
      v_ui := array_position(p_left, v_u);
      v_need := p_degree - v_deg_l[v_ui];
      IF v_need <= 0 THEN
        CONTINUE;
      END IF;
      v_cands := ARRAY[]::text[];
      FOREACH v_v IN ARRAY public.champions_league_shuffle_text(p_right) LOOP
        v_vi := array_position(p_right, v_v);
        IF v_deg_r[v_vi] >= p_degree THEN
          CONTINUE;
        END IF;
        v_key := public.champions_league_edge_key(v_u, v_v);
        IF v_key = ANY (v_have) THEN
          CONTINUE;
        END IF;
        v_cands := v_cands || v_v;
      END LOOP;
      IF cardinality(v_cands) < v_need THEN
        v_ok := false;
        EXIT;
      END IF;
      FOR v_pick IN 1..v_need LOOP
        v_v := v_cands[v_pick];
        v_vi := array_position(p_right, v_v);
        v_key := public.champions_league_edge_key(v_u, v_v);
        v_have := v_have || v_key;
        v_edges := v_edges || v_key;
        v_deg_l[v_ui] := v_deg_l[v_ui] + 1;
        v_deg_r[v_vi] := v_deg_r[v_vi] + 1;
      END LOOP;
    END LOOP;

    IF v_ok THEN
      FOR v_ui IN 1..v_l LOOP
        IF v_deg_l[v_ui] <> p_degree THEN
          v_ok := false;
          EXIT;
        END IF;
      END LOOP;
    END IF;
    IF v_ok THEN
      FOR v_vi IN 1..v_r LOOP
        IF v_deg_r[v_vi] <> p_degree THEN
          v_ok := false;
          EXIT;
        END IF;
      END LOOP;
    END IF;
    IF v_ok THEN
      RETURN v_edges;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'Could not build pot fixtures (cross pot)';
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_build_pairs(p_clubs text[])
RETURNS TABLE (round_no integer, match_no integer, home_club text, away_club text)
LANGUAGE plpgsql
VOLATILE
AS $function$
DECLARE
  v_n integer := cardinality(p_clubs);
  v_k integer;
  v_pot1 text[];
  v_pot2 text[];
  v_own integer;
  v_other integer;
  v_edges text[];
  v_attempt integer;
BEGIN
  IF v_n IS NULL OR v_n < 4 OR v_n > 30 THEN
    RAISE EXCEPTION 'Champions League draw needs between 4 and 30 clubs';
  END IF;

  IF v_n = 4 THEN
    RETURN QUERY
    SELECT *
    FROM public.champions_league_pairs_from_edges(
      p_clubs,
      public.champions_league_build_rr_edges(p_clubs, true)
    );
    RETURN;
  END IF;

  IF v_n < 8 THEN
    RETURN QUERY
    SELECT *
    FROM public.champions_league_pairs_from_edges(
      p_clubs,
      public.champions_league_build_rr_edges(p_clubs, false)
    );
    RETURN;
  END IF;

  IF v_n % 2 <> 0 THEN
    RAISE EXCEPTION 'For 8 or more clubs the field must be even so the pots split cleanly';
  END IF;

  v_k := v_n / 2;
  v_pot1 := p_clubs[1:v_k];
  v_pot2 := p_clubs[(v_k + 1):v_n];

  IF v_k % 2 = 0 THEN
    v_own := 3;
    v_other := 3;
  ELSE
    v_own := 2;
    v_other := 4;
  END IF;

  FOR v_attempt IN 1..50 LOOP
    BEGIN
      v_edges :=
        public.champions_league_try_regular_edges(v_pot1, v_own)
        || public.champions_league_try_regular_edges(v_pot2, v_own)
        || public.champions_league_try_bipartite_edges(v_pot1, v_pot2, v_other);

      RETURN QUERY
      SELECT *
      FROM public.champions_league_pairs_from_edges(p_clubs, v_edges);
      RETURN;
    EXCEPTION WHEN others THEN
      IF v_attempt = 50 THEN
        RAISE;
      END IF;
    END;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_admin_draw()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ed public.champions_league_edition;
  v_clubs text[];
  v_count integer;
  v_need integer;
  v_pair record;
  v_id bigint;
  v_bad integer;
  v_pot1 integer;
  v_matches integer := 0;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1 FOR UPDATE;
  IF v_ed.status IN ('drawn', 'complete') THEN
    RAISE EXCEPTION 'The draw has already been made';
  END IF;

  UPDATE public.champions_league_entries e
  SET division = NULL,
      league_place = NULL
  WHERE e.edition_id = 1;

  UPDATE public.champions_league_entries e
  SET division = s.division,
      league_place = s.table_position
  FROM public."Clubs" c
  JOIN public.competition_standings_public s
    ON s.season_id = v_ed.season_id
   AND upper(s.club_short_name) = upper(c."ShortName")
   AND s.division IN ('superleague', 'championship_a', 'championship_b')
  WHERE e.edition_id = 1
    AND c.owner_id = e.owner_id
    AND coalesce(c.is_archived, false) = false
    AND upper(c."ShortName") <> 'FOREIGN';

  IF EXISTS (
    SELECT 1 FROM public.champions_league_entries e
    WHERE e.edition_id = 1 AND e.league_place IS NULL
  ) THEN
    RAISE EXCEPTION 'Every entrant needs a current Super League or Championship place before the draw';
  END IF;

  WITH ranked AS (
    SELECT
      e.club_short_name,
      row_number() OVER (
        ORDER BY s.pts DESC NULLS LAST,
          s.gd DESC NULLS LAST,
          s.gf DESC NULLS LAST,
          s.table_position ASC NULLS LAST,
          e.club_short_name
      )::integer AS seed
    FROM public.champions_league_entries e
    JOIN public."Clubs" c
      ON c.owner_id = e.owner_id
     AND coalesce(c.is_archived, false) = false
     AND upper(c."ShortName") <> 'FOREIGN'
    JOIN public.competition_standings_public s
      ON s.season_id = v_ed.season_id
     AND upper(s.club_short_name) = upper(c."ShortName")
     AND s.division IN ('superleague', 'championship_a', 'championship_b')
    WHERE e.edition_id = 1
  )
  UPDATE public.champions_league_entries e
  SET seed = r.seed
  FROM ranked r
  WHERE e.edition_id = 1 AND e.club_short_name = r.club_short_name;

  SELECT count(*) INTO v_count FROM public.champions_league_entries WHERE edition_id = 1;
  IF v_count < 4 OR v_count > 30 THEN
    RAISE EXCEPTION 'Need between 4 and 30 clubs. % are in.', v_count;
  END IF;
  IF v_count >= 8 AND v_count % 2 <> 0 THEN
    RAISE EXCEPTION 'For 8 or more clubs the field must be even so the pots split cleanly. % are in.', v_count;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.champions_league_entries
    WHERE edition_id = 1 AND (seed IS NULL OR auth_club_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'Every entrant needs an authentic club and a seed before the draw';
  END IF;

  SELECT array_agg(e.club_short_name ORDER BY e.seed)
  INTO v_clubs
  FROM public.champions_league_entries e
  WHERE e.edition_id = 1;

  v_need := public.champions_league_games_each(v_count);

  CREATE TEMP TABLE IF NOT EXISTS _cl_draw_pairs (
    round_no integer,
    match_no integer,
    home_club text,
    away_club text
  ) ON COMMIT DROP;
  DELETE FROM _cl_draw_pairs;

  INSERT INTO _cl_draw_pairs (round_no, match_no, home_club, away_club)
  SELECT p.round_no, p.match_no, p.home_club, p.away_club
  FROM public.champions_league_build_pairs(v_clubs) p;

  SELECT count(*) INTO v_bad
  FROM (
    SELECT club, count(*) AS c
    FROM (
      SELECT home_club AS club FROM _cl_draw_pairs
      UNION ALL
      SELECT away_club FROM _cl_draw_pairs
    ) x
    GROUP BY club
  ) y
  WHERE y.c <> v_need;
  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'The league-phase draw did not balance';
  END IF;

  IF v_count >= 8 THEN
    SELECT count(*) INTO v_bad
    FROM (
      SELECT least(home_club, away_club) AS a,
             greatest(home_club, away_club) AS b,
             count(*) AS c
      FROM _cl_draw_pairs
      GROUP BY 1, 2
      HAVING count(*) > 1
    ) d;
    IF v_bad <> 0 THEN
      RAISE EXCEPTION 'The pot draw produced a rematch';
    END IF;
  END IF;

  DELETE FROM public.champions_league_ties WHERE edition_id = 1;

  FOR v_pair IN
    SELECT * FROM _cl_draw_pairs
    ORDER BY round_no, match_no
  LOOP
    v_id := public.champions_league_make_fixture(
      v_ed.season_id, 'champions_league', v_pair.round_no, v_pair.match_no,
      v_pair.home_club, v_pair.away_club
    );
    INSERT INTO public.champions_league_ties (
      edition_id, cup, phase, round_no, match_no, home_club, away_club, fixture_id
    ) VALUES (
      1, 'champions_league', 'swiss', v_pair.round_no, v_pair.match_no,
      v_pair.home_club, v_pair.away_club, v_id
    );
    v_matches := v_matches + 1;
  END LOOP;

  UPDATE public.champions_league_edition
  SET status = 'drawn',
      entry_open = false,
      drawn_at = now()
  WHERE id = 1;

  v_pot1 := CASE WHEN v_count >= 8 THEN v_count / 2 ELSE NULL END;

  RETURN jsonb_build_object(
    'ok', true,
    'clubs', v_count,
    'matches', v_matches,
    'games_each', v_need,
    'pot_size', v_pot1,
    'rule', CASE
      WHEN v_count = 4 THEN 'home_and_away_all'
      WHEN v_count < 8 THEN 'single_round_robin'
      WHEN (v_count / 2) % 2 = 0 THEN 'pots_3_and_3'
      ELSE 'pots_2_and_4'
    END
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
