-- Admin test draw: same seeding + pair logic, no fixtures, edition stays open.
-- Optional p_simulate_count uses pool shorts as placeholders (seeds 1..N).
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.champions_league_admin_test_draw(
  p_simulate_count integer DEFAULT NULL
)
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
  v_k integer;
  v_rule text;
  v_seeds jsonb := '[]'::jsonb;
  v_fixtures jsonb := '[]'::jsonb;
  v_simulate boolean := p_simulate_count IS NOT NULL;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1;

  IF v_simulate THEN
    v_count := p_simulate_count;
    IF v_count < 4 OR v_count > 30 THEN
      RAISE EXCEPTION 'Simulate with between 4 and 30 clubs';
    END IF;
    IF v_count >= 8 AND v_count % 2 <> 0 THEN
      RAISE EXCEPTION 'For 8 or more clubs use an even number so the pots split cleanly';
    END IF;

    SELECT array_agg(x.short_name ORDER BY x.sort_order, x.short_name)
    INTO v_clubs
    FROM (
      SELECT a.short_name, a.sort_order
      FROM public.champions_league_auth_clubs a
      WHERE a.active
      ORDER BY a.sort_order, a.short_name
      LIMIT v_count
    ) x;

    IF cardinality(v_clubs) < v_count THEN
      RAISE EXCEPTION 'Not enough authentic clubs in the pool to simulate %', v_count;
    END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'seed', s.seed,
      'pot', CASE WHEN v_count >= 8 AND s.seed <= v_count / 2 THEN 1
                  WHEN v_count >= 8 THEN 2
                  ELSE NULL END,
      'club', s.club,
      'name', coalesce(ac.name, s.club),
      'owner_tag', 'Sim ' || s.seed::text,
      'division', NULL,
      'place', s.seed,
      'pts', NULL
    ) ORDER BY s.seed), '[]'::jsonb)
    INTO v_seeds
    FROM (
      SELECT c AS club, ordinality::integer AS seed
      FROM unnest(v_clubs) WITH ORDINALITY AS u(c, ordinality)
    ) s
    LEFT JOIN public.champions_league_auth_clubs ac
      ON upper(ac.short_name) = upper(s.club);
  ELSE
    IF v_ed.status IN ('drawn', 'complete') THEN
      RAISE EXCEPTION 'The real draw has already been made. Clear it before testing against the live field.';
    END IF;

    -- Same standings seed as the real draw (read-only preview — no entry updates).
    WITH ranked AS (
      SELECT
        e.club_short_name AS club,
        coalesce(ac.name, e.club_short_name) AS name,
        r.owner_tag,
        s.division,
        s.table_position AS place,
        s.pts,
        row_number() OVER (
          ORDER BY s.pts DESC NULLS LAST,
            s.gd DESC NULLS LAST,
            s.gf DESC NULLS LAST,
            s.table_position ASC NULLS LAST,
            e.club_short_name
        )::integer AS seed
      FROM public.champions_league_entries e
      LEFT JOIN public.champions_league_auth_clubs ac ON ac.id = e.auth_club_id
      LEFT JOIN public.gpsl_owner_registry r ON r.owner_id = e.owner_id
      JOIN public."Clubs" c
        ON c.owner_id = e.owner_id
       AND coalesce(c.is_archived, false) = false
       AND upper(c."ShortName") <> 'FOREIGN'
      JOIN public.competition_standings_public s
        ON s.season_id = v_ed.season_id
       AND upper(s.club_short_name) = upper(c."ShortName")
       AND s.division IN ('superleague', 'championship_a', 'championship_b')
      WHERE e.edition_id = 1
        AND e.auth_club_id IS NOT NULL
    )
    SELECT
      count(*)::integer,
      array_agg(club ORDER BY seed),
      coalesce(jsonb_agg(jsonb_build_object(
        'seed', seed,
        'pot', NULL,
        'club', club,
        'name', name,
        'owner_tag', owner_tag,
        'division', division,
        'place', place,
        'pts', pts
      ) ORDER BY seed), '[]'::jsonb)
    INTO v_count, v_clubs, v_seeds
    FROM ranked;

    IF v_count IS NULL OR v_count < 4 THEN
      RAISE EXCEPTION 'Need at least 4 chosen authentic clubs for a live-field test draw (or pick a simulate size).';
    END IF;
    IF v_count >= 8 AND v_count % 2 <> 0 THEN
      RAISE EXCEPTION 'For 8 or more clubs the field must be even so the pots split cleanly. % are in.', v_count;
    END IF;

    IF v_count >= 8 THEN
      SELECT coalesce(jsonb_agg(
        jsonb_set(
          row_to_json(x)::jsonb,
          '{pot}',
          to_jsonb(CASE WHEN (x.seed <= v_count / 2) THEN 1 ELSE 2 END)
        )
        ORDER BY x.seed
      ), '[]'::jsonb)
      INTO v_seeds
      FROM jsonb_to_recordset(v_seeds) AS x(
        seed integer, pot integer, club text, name text,
        owner_tag text, division text, place integer, pts bigint
      );
    END IF;
  END IF;

  v_need := public.champions_league_games_each(v_count);
  v_k := CASE WHEN v_count >= 8 THEN v_count / 2 ELSE NULL END;
  v_rule := CASE
    WHEN v_count = 4 THEN 'home_and_away_all'
    WHEN v_count < 8 THEN 'single_round_robin'
    WHEN (v_count / 2) % 2 = 0 THEN 'pots_3_and_3'
    ELSE 'pots_2_and_4'
  END;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'round', p.round_no,
    'match', p.match_no,
    'home', p.home_club,
    'away', p.away_club,
    'home_name', coalesce(h.name, p.home_club),
    'away_name', coalesce(a.name, p.away_club)
  ) ORDER BY p.round_no, p.match_no), '[]'::jsonb)
  INTO v_fixtures
  FROM public.champions_league_build_pairs(v_clubs) p
  LEFT JOIN public.champions_league_auth_clubs h
    ON upper(h.short_name) = upper(p.home_club)
  LEFT JOIN public.champions_league_auth_clubs a
    ON upper(a.short_name) = upper(p.away_club);

  RETURN jsonb_build_object(
    'ok', true,
    'test', true,
    'simulate', v_simulate,
    'clubs', v_count,
    'matches', jsonb_array_length(v_fixtures),
    'games_each', v_need,
    'pot_size', v_k,
    'rule', v_rule,
    'swiss_from', v_ed.swiss_from,
    'swiss_until', v_ed.swiss_until,
    'seeds', v_seeds,
    'fixtures', v_fixtures,
    'note', 'Test only — no fixtures written and the edition is not marked drawn.'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_admin_test_draw(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_test_draw(integer) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
