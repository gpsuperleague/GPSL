-- Club history Owners row: the open season is not in the archive yet, so the
-- current owner was stuck at 0 seasons and 0-0-0. Count this season, and add
-- league games played while they have held the club. A mid-season takeover
-- does not inherit the previous owner's results. Archived seasons stay as written.

CREATE OR REPLACE FUNCTION public.competition_club_owners_roster(p_club_short_name text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := upper(btrim(p_club_short_name));
  v_current uuid;
  v_rows jsonb;
  v_season_id bigint;
  v_season_label text;
  v_assigned_at timestamptz;
  v_assigned_season bigint;
  v_include_live boolean := false;
  v_live_won int := 0;
  v_live_drawn int := 0;
  v_live_lost int := 0;
BEGIN
  IF v_club IS NULL OR v_club = '' THEN
    RETURN jsonb_build_object('ok', false, 'owners', '[]'::jsonb);
  END IF;

  SELECT c.owner_id, c.owner_assigned_at, c.owner_assigned_season_id
  INTO v_current, v_assigned_at, v_assigned_season
  FROM public."Clubs" c
  WHERE c."ShortName" = v_club;

  SELECT s.id, s.label
  INTO v_season_id, v_season_label
  FROM public.competition_seasons s
  WHERE s.is_current = true
  ORDER BY s.id DESC
  LIMIT 1;

  v_include_live := v_current IS NOT NULL
    AND v_season_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.competition_owner_season_ranking r
      WHERE r.club_short_name = v_club
        AND r.owner_id = v_current
        AND r.season_id = v_season_id
    );

  IF v_include_live THEN
    SELECT
      count(*) FILTER (WHERE gf > ga)::int,
      count(*) FILTER (WHERE gf = ga)::int,
      count(*) FILTER (WHERE gf < ga)::int
    INTO v_live_won, v_live_drawn, v_live_lost
    FROM (
      SELECT
        CASE
          WHEN f.home_club_short_name = v_club THEN f.home_goals
          ELSE f.away_goals
        END AS gf,
        CASE
          WHEN f.home_club_short_name = v_club THEN f.away_goals
          ELSE f.home_goals
        END AS ga
      FROM public.competition_fixtures f
      LEFT JOIN public.competition_fixture_schedule sch ON sch.fixture_id = f.id
      WHERE f.season_id = v_season_id
        AND (f.home_club_short_name = v_club OR f.away_club_short_name = v_club)
        AND lower(coalesce(f.status, '')) IN ('played', 'completed', 'forfeit')
        AND f.home_goals IS NOT NULL
        AND f.away_goals IS NOT NULL
        AND lower(coalesce(f.competition_type, 'league')) = 'league'
        AND (
          v_assigned_at IS NULL
          OR v_assigned_season IS DISTINCT FROM v_season_id
          OR coalesce(sch.agreed_kickoff_at, f.result_posted_at) >= v_assigned_at
        )
    ) played;
  END IF;

  WITH season_rows AS (
    SELECT
      r.owner_id,
      r.season_id,
      r.season_label,
      r.season_total,
      h.division,
      h.final_position,
      h.pts AS league_pts,
      h.won,
      h.drawn,
      h.lost
    FROM public.competition_owner_season_ranking r
    LEFT JOIN public.competition_club_season_history_public h
      ON h.season_id = r.season_id
     AND h.club_short_name = r.club_short_name
    WHERE r.club_short_name = v_club
      AND r.owner_id IS NOT NULL
  ),
  by_owner AS (
    SELECT
      s.owner_id,
      count(*)::int AS seasons_count,
      min(s.season_id) AS first_season_id,
      max(s.season_id) AS last_season_id,
      (array_agg(s.season_label ORDER BY s.season_id ASC))[1] AS first_season_label,
      (array_agg(s.season_label ORDER BY s.season_id DESC))[1] AS last_season_label,
      coalesce(sum(s.season_total), 0) AS ranking_points,
      coalesce(sum(s.won), 0)::int AS won,
      coalesce(sum(s.drawn), 0)::int AS drawn,
      coalesce(sum(s.lost), 0)::int AS lost,
      coalesce(jsonb_agg(
        jsonb_build_object(
          'season_id', s.season_id,
          'season_label', s.season_label,
          'division', s.division,
          'final_position', s.final_position,
          'league_pts', s.league_pts,
          'ranking_points', s.season_total
        )
        ORDER BY s.season_id DESC
      ), '[]'::jsonb) AS seasons
    FROM season_rows s
    GROUP BY s.owner_id
  ),
  trophies AS (
    SELECT
      r.owner_id,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'season_id', h.season_id,
            'season_label', h.season_label,
            'honour_type', h.honour_type,
            'honour_label', h.honour_label,
            'division', h.division,
            'cup_code', h.cup_code
          )
          ORDER BY h.season_id DESC, h.honour_label
        ),
        '[]'::jsonb
      ) AS trophies,
      count(*)::int AS trophy_count
    FROM public.competition_club_honours_public h
    JOIN public.competition_owner_season_ranking r
      ON r.season_id = h.season_id
     AND r.club_short_name = h.club_short_name
    WHERE h.club_short_name = v_club
      AND r.owner_id IS NOT NULL
    GROUP BY r.owner_id
  ),
  combined AS (
    SELECT
      b.owner_id,
      coalesce(
        nullif(btrim(public.owner_registry_resolve_tag(b.owner_id)), ''),
        nullif(btrim(public.competition_owner_display_name(b.owner_id)), ''),
        left(b.owner_id::text, 8)
      ) AS owner_tag,
      public.competition_owner_display_name(b.owner_id) AS owner_name,
      b.seasons_count
        + CASE
            WHEN v_include_live AND b.owner_id = v_current THEN 1
            ELSE 0
          END AS seasons_count,
      b.first_season_id,
      CASE
        WHEN v_include_live AND b.owner_id = v_current THEN v_season_id
        ELSE b.last_season_id
      END AS last_season_id,
      b.first_season_label,
      CASE
        WHEN v_include_live AND b.owner_id = v_current THEN v_season_label
        ELSE b.last_season_label
      END AS last_season_label,
      b.ranking_points,
      b.won + CASE WHEN v_include_live AND b.owner_id = v_current THEN v_live_won ELSE 0 END AS won,
      b.drawn + CASE WHEN v_include_live AND b.owner_id = v_current THEN v_live_drawn ELSE 0 END AS drawn,
      b.lost + CASE WHEN v_include_live AND b.owner_id = v_current THEN v_live_lost ELSE 0 END AS lost,
      b.seasons,
      coalesce(t.trophies, '[]'::jsonb) AS trophies,
      coalesce(t.trophy_count, 0) AS trophy_count,
      (v_current IS NOT NULL AND b.owner_id = v_current) AS is_current
    FROM by_owner b
    LEFT JOIN trophies t ON t.owner_id = b.owner_id
  ),
  with_current AS (
    SELECT * FROM combined
    UNION ALL
    SELECT
      v_current,
      coalesce(
        nullif(btrim(c.owner), ''),
        nullif(btrim(public.owner_registry_resolve_tag(v_current)), ''),
        nullif(btrim(public.competition_owner_display_name(v_current)), ''),
        'Current owner'
      ),
      public.competition_owner_display_name(v_current),
      CASE WHEN v_include_live THEN 1 ELSE 0 END,
      CASE WHEN v_include_live THEN v_season_id ELSE NULL::bigint END,
      CASE WHEN v_include_live THEN v_season_id ELSE NULL::bigint END,
      CASE WHEN v_include_live THEN v_season_label ELSE NULL::text END,
      CASE WHEN v_include_live THEN v_season_label ELSE NULL::text END,
      0::numeric,
      CASE WHEN v_include_live THEN v_live_won ELSE 0 END,
      CASE WHEN v_include_live THEN v_live_drawn ELSE 0 END,
      CASE WHEN v_include_live THEN v_live_lost ELSE 0 END,
      '[]'::jsonb,
      '[]'::jsonb,
      0,
      true
    FROM public."Clubs" c
    WHERE c."ShortName" = v_club
      AND v_current IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM by_owner b WHERE b.owner_id = v_current)
  )
  SELECT coalesce(
    jsonb_agg(
      to_jsonb(w)
      ORDER BY w.is_current DESC, w.last_season_id DESC NULLS LAST, w.trophy_count DESC
    ),
    '[]'::jsonb
  )
  INTO v_rows
  FROM with_current w;

  RETURN jsonb_build_object(
    'ok', true,
    'club_short_name', v_club,
    'owners', coalesce(v_rows, '[]'::jsonb)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_club_owners_roster(text)
  TO authenticated, anon;
