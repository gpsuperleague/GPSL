-- Commit the exact winter-cup ceremony fixtures (not a fresh random redraw).
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.champions_league_admin_commit_draw(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ed public.champions_league_edition;
  v_count integer;
  v_need integer;
  v_seed jsonb;
  v_fix jsonb;
  v_club text;
  v_id bigint;
  v_round integer;
  v_match integer;
  v_home text;
  v_away text;
  v_matches integer := 0;
  v_seen text[] := ARRAY[]::text[];
  v_key text;
  v_games int;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1 FOR UPDATE;
  IF v_ed.status IN ('drawn', 'complete') THEN
    RAISE EXCEPTION 'The draw has already been made';
  END IF;

  IF p_payload IS NULL OR coalesce(p_payload->>'ok', '') <> 'true' THEN
    RAISE EXCEPTION 'Missing ceremony payload';
  END IF;
  IF coalesce((p_payload->>'simulate')::boolean, false) THEN
    RAISE EXCEPTION 'Cannot save a simulated ceremony — use the live field';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.champions_league_entries
  WHERE edition_id = 1 AND auth_club_id IS NOT NULL;
  IF v_count IS DISTINCT FROM coalesce((p_payload->>'clubs')::int, -1) THEN
    RAISE EXCEPTION 'Ceremony club count no longer matches the field';
  END IF;

  -- Apply seeds / places from the ceremony board.
  FOR v_seed IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'seeds', '[]'::jsonb))
  LOOP
    v_club := upper(nullif(btrim(v_seed->>'club'), ''));
    IF v_club IS NULL THEN
      RAISE EXCEPTION 'Ceremony seed missing club';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.champions_league_entries e
      WHERE e.edition_id = 1 AND upper(e.club_short_name) = v_club
    ) THEN
      RAISE EXCEPTION 'Ceremony club % is not in the field', v_club;
    END IF;
    UPDATE public.champions_league_entries e
    SET seed = (v_seed->>'seed')::integer,
        league_place = coalesce((v_seed->>'place')::integer, e.league_place),
        division = coalesce(nullif(v_seed->>'division', ''), e.division)
    WHERE e.edition_id = 1 AND upper(e.club_short_name) = v_club;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM public.champions_league_entries
    WHERE edition_id = 1 AND (seed IS NULL OR auth_club_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'Every entrant needs an authentic club and seed before save';
  END IF;

  v_need := public.champions_league_games_each(v_count);
  DELETE FROM public.champions_league_ties WHERE edition_id = 1;

  FOR v_fix IN SELECT * FROM jsonb_array_elements(coalesce(p_payload->'fixtures', '[]'::jsonb))
  LOOP
    v_round := (v_fix->>'round')::integer;
    v_match := (v_fix->>'match')::integer;
    v_home := nullif(btrim(v_fix->>'home'), '');
    v_away := nullif(btrim(v_fix->>'away'), '');
    IF v_home IS NULL OR v_away IS NULL OR upper(v_home) = upper(v_away) THEN
      RAISE EXCEPTION 'Bad ceremony fixture';
    END IF;
    SELECT e.club_short_name INTO v_home
    FROM public.champions_league_entries e
    WHERE e.edition_id = 1 AND upper(e.club_short_name) = upper(v_home);
    SELECT e.club_short_name INTO v_away
    FROM public.champions_league_entries e
    WHERE e.edition_id = 1 AND upper(e.club_short_name) = upper(v_away);
    IF v_home IS NULL OR v_away IS NULL THEN
      RAISE EXCEPTION 'Ceremony fixture uses a club outside the field';
    END IF;

    v_key := public.champions_league_edge_key(upper(v_home), upper(v_away));
    IF v_count >= 8 AND v_key = ANY (v_seen) THEN
      RAISE EXCEPTION 'Ceremony produced a rematch';
    END IF;
    v_seen := v_seen || v_key;

    v_id := public.champions_league_make_fixture(
      v_ed.season_id, 'champions_league', v_round, v_match, v_home, v_away
    );
    INSERT INTO public.champions_league_ties (
      edition_id, cup, phase, round_no, match_no, home_club, away_club, fixture_id
    ) VALUES (
      1, 'champions_league', 'swiss', v_round, v_match, v_home, v_away, v_id
    );
    v_matches := v_matches + 1;
  END LOOP;

  SELECT count(*) INTO v_games
  FROM (
    SELECT club, count(*) AS c
    FROM (
      SELECT home_club AS club FROM public.champions_league_ties WHERE edition_id = 1 AND phase = 'swiss'
      UNION ALL
      SELECT away_club FROM public.champions_league_ties WHERE edition_id = 1 AND phase = 'swiss'
    ) x
    GROUP BY club
  ) y
  WHERE y.c <> v_need;
  IF v_games <> 0 THEN
    RAISE EXCEPTION 'Saved ceremony fixtures are not balanced';
  END IF;

  UPDATE public.champions_league_edition
  SET status = 'drawn',
      entry_open = false,
      drawn_at = now()
  WHERE id = 1;

  RETURN jsonb_build_object(
    'ok', true,
    'clubs', v_count,
    'matches', v_matches,
    'games_each', v_need,
    'from_ceremony', true
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_admin_commit_draw(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_commit_draw(jsonb) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
