-- =============================================================================
-- Stadium fill: replay this season from August through the latest locked month.
--
-- Starts each league club at its season-start fill, then applies one month-end
-- move for every locked GPSL month from August onward:
--   league place better than expected  → +2.5%
--   league place equal to expected     → 0%
--   league place worse than expected   → −5%
--
-- Table place uses the same league order as the live table, including vacant
-- clubs sitting at the bottom. Points deductions count once they existed at
-- that month's lock.
--
-- Unassigned clubs have no league table, so their fill is left as it is,
-- apart from the club floor.
--
-- Also changes the ongoing fill sync so a month moves fill only after that
-- month has locked. April will not move fill when April opens.
--
-- Safe to re-run. Run once in the Supabase SQL editor.
-- =============================================================================

DROP FUNCTION IF EXISTS public.competition_stadium_month_name(smallint);

CREATE OR REPLACE FUNCTION public.competition_stadium_month_name(p_sort integer)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_sort
    WHEN 1 THEN 'august'
    WHEN 2 THEN 'september'
    WHEN 3 THEN 'october'
    WHEN 4 THEN 'november'
    WHEN 5 THEN 'december'
    WHEN 6 THEN 'january'
    WHEN 7 THEN 'february'
    WHEN 8 THEN 'march'
    WHEN 9 THEN 'april'
    WHEN 10 THEN 'may'
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.competition_stadium_latest_locked_month(p_season_id bigint)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT max(public.competition_gpsl_month_sort(cal.gpsl_month))::smallint
  FROM public.competition_season_calendar cal
  WHERE cal.season_id = p_season_id
    AND cal.lock_at <= now()
    AND public.competition_gpsl_month_sort(cal.gpsl_month) BETWEEN 1 AND 10;
$$;

CREATE OR REPLACE FUNCTION public.competition_stadium_club_month_position(
  p_season_id bigint,
  p_club_short_name text,
  p_month text
)
RETURNS smallint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_division text;
  v_sort smallint;
  v_lock timestamptz;
  v_pos smallint;
BEGIN
  v_sort := public.competition_gpsl_month_sort(p_month);
  IF p_season_id IS NULL OR v_sort IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT ccs.division INTO v_division
  FROM public.competition_club_seasons ccs
  WHERE ccs.season_id = p_season_id
    AND ccs.club_short_name = p_club_short_name
  LIMIT 1;

  IF v_division IS NULL OR v_division NOT IN ('superleague', 'championship_a', 'championship_b') THEN
    RETURN NULL;
  END IF;

  SELECT cal.lock_at INTO v_lock
  FROM public.competition_season_calendar cal
  WHERE cal.season_id = p_season_id
    AND lower(btrim(cal.gpsl_month)) = lower(btrim(p_month))
  LIMIT 1;

  WITH registered AS (
    SELECT
      ccs.club_short_name,
      c."Club" AS club_name,
      (c.owner_id IS NULL) AS is_vacant
    FROM public.competition_club_seasons ccs
    JOIN public."Clubs" c ON c."ShortName" = ccs.club_short_name
    WHERE ccs.season_id = p_season_id
      AND ccs.division = v_division
  ),
  played AS (
    SELECT f.*
    FROM public.competition_fixtures f
    WHERE f.season_id = p_season_id
      AND f.division = v_division
      AND f.competition_type = 'league'
      AND f.status = 'played'
      AND (coalesce(f.is_void, false) OR (f.home_goals IS NOT NULL AND f.away_goals IS NOT NULL))
      AND public.competition_gpsl_month_sort(f.gpsl_month) IS NOT NULL
      AND public.competition_gpsl_month_sort(f.gpsl_month) <= v_sort
  ),
  apps AS (
    SELECT
      home_club_short_name AS club_short_name,
      CASE WHEN NOT coalesce(is_void, false) AND home_goals > away_goals THEN 1 ELSE 0 END AS w,
      CASE WHEN NOT coalesce(is_void, false) AND home_goals = away_goals THEN 1 ELSE 0 END AS d,
      CASE WHEN coalesce(is_void, false) THEN 0 ELSE home_goals END AS gf,
      CASE WHEN coalesce(is_void, false) THEN 0 ELSE away_goals END AS ga
    FROM played
    UNION ALL
    SELECT
      away_club_short_name,
      CASE WHEN NOT coalesce(is_void, false) AND away_goals > home_goals THEN 1 ELSE 0 END,
      CASE WHEN NOT coalesce(is_void, false) AND away_goals = home_goals THEN 1 ELSE 0 END,
      CASE WHEN coalesce(is_void, false) THEN 0 ELSE away_goals END,
      CASE WHEN coalesce(is_void, false) THEN 0 ELSE home_goals END
    FROM played
  ),
  totals AS (
    SELECT
      club_short_name,
      sum(gf)::int AS gf,
      sum(ga)::int AS ga,
      (sum(w) * 3 + sum(d))::int AS pts
    FROM apps
    GROUP BY club_short_name
  ),
  point_adj AS (
    SELECT a.club_short_name, sum(a.points_delta)::int AS adj_pts
    FROM public.competition_league_points_adjustments a
    WHERE a.season_id = p_season_id
      AND (v_lock IS NULL OR a.created_at <= v_lock)
    GROUP BY a.club_short_name
  ),
  ranked AS (
    SELECT
      r.club_short_name,
      row_number() OVER (
        ORDER BY
          CASE WHEN r.is_vacant THEN 1 ELSE 0 END ASC,
          CASE WHEN r.is_vacant THEN r.club_name ELSE NULL END ASC NULLS LAST,
          CASE WHEN NOT r.is_vacant THEN coalesce(t.pts, 0) + coalesce(pa.adj_pts, 0) ELSE NULL END DESC NULLS LAST,
          CASE WHEN NOT r.is_vacant THEN coalesce(t.gf, 0) - coalesce(t.ga, 0) ELSE NULL END DESC NULLS LAST,
          CASE WHEN NOT r.is_vacant THEN coalesce(t.gf, 0) ELSE NULL END DESC NULLS LAST,
          r.club_name ASC
      )::smallint AS table_position
    FROM registered r
    LEFT JOIN totals t ON t.club_short_name = r.club_short_name
    LEFT JOIN point_adj pa ON pa.club_short_name = r.club_short_name
  )
  SELECT ranked.table_position INTO v_pos
  FROM ranked
  WHERE ranked.club_short_name = p_club_short_name;

  RETURN v_pos;
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_stadium_month_delta(
  p_club_short_name text,
  p_season_id bigint,
  p_month text
)
RETURNS numeric
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cfg public.global_settings;
  v_metrics jsonb;
  v_expected smallint;
  v_actual smallint;
BEGIN
  SELECT * INTO v_cfg FROM public.global_settings WHERE id = 1;
  v_metrics := public.competition_stadium_season_metrics(p_club_short_name, p_season_id);

  IF v_metrics ? 'error' THEN
    RETURN 0;
  END IF;

  v_expected := nullif(v_metrics ->> 'expected_position', '')::smallint;
  v_actual := public.competition_stadium_club_month_position(
    p_season_id,
    p_club_short_name,
    p_month
  );

  IF v_expected IS NULL OR v_actual IS NULL THEN
    RETURN 0;
  END IF;

  IF v_actual < v_expected THEN
    RETURN coalesce(v_cfg.stadium_month_above_pct, 2.5);
  ELSIF v_actual = v_expected THEN
    RETURN coalesce(v_cfg.stadium_month_met_pct, 0);
  END IF;

  RETURN -abs(coalesce(v_cfg.stadium_month_below_pct, 5));
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_stadium_sync_fill_state(
  p_club_short_name text,
  p_season_id bigint DEFAULT NULL
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cfg public.global_settings;
  v_season_id bigint;
  v_display numeric;
  v_floor numeric;
  v_locked smallint;
  v_last_month smallint;
  v_stored_season bigint;
  v_sort smallint;
  v_month text;
  v_delta numeric;
BEGIN
  SELECT * INTO v_cfg FROM public.global_settings WHERE id = 1;

  v_season_id := public.competition_stadium_resolve_season_id(p_season_id);
  IF v_season_id IS NULL OR p_club_short_name = 'FOREIGN' THEN
    RETURN NULL;
  END IF;

  v_floor := public.competition_stadium_club_floor(p_club_short_name);
  v_locked := public.competition_stadium_latest_locked_month(v_season_id);

  SELECT
    c.stadium_display_fill_pct,
    c.stadium_fill_last_month,
    c.stadium_fill_season_id
  INTO v_display, v_last_month, v_stored_season
  FROM public."Clubs" c
  WHERE c."ShortName" = p_club_short_name;

  IF v_display IS NULL THEN
    v_display := v_floor;
  END IF;

  IF v_stored_season IS DISTINCT FROM v_season_id THEN
    UPDATE public."Clubs"
    SET
      stadium_season_start_fill_pct = round(v_display, 2),
      stadium_fill_season_id = v_season_id,
      stadium_fill_last_month = coalesce(v_locked, stadium_fill_last_month)
    WHERE "ShortName" = p_club_short_name;

    v_last_month := v_locked;
  END IF;

  IF v_last_month IS NULL THEN
    v_last_month := coalesce(v_locked, 0);
  END IF;

  IF v_locked IS NOT NULL AND v_locked > v_last_month THEN
    FOR v_sort IN (v_last_month + 1)..v_locked LOOP
      v_month := public.competition_stadium_month_name(v_sort::integer);
      v_delta := public.competition_stadium_month_delta(p_club_short_name, v_season_id, v_month);
      v_display := v_display + coalesce(v_delta, 0);
      v_display := greatest(
        v_floor,
        least(v_cfg.stadium_max_display_fill_pct, round(v_display, 2))
      );
    END LOOP;
  END IF;

  v_display := greatest(
    v_floor,
    least(v_cfg.stadium_max_display_fill_pct, round(v_display, 2))
  );

  UPDATE public."Clubs"
  SET
    stadium_display_fill_pct = v_display,
    stadium_fill_target_pct = round(v_cfg.stadium_max_display_fill_pct, 2),
    stadium_fill_last_month = coalesce(v_locked, stadium_fill_last_month),
    stadium_fill_season_id = v_season_id,
    stadium_fill_updated_at = now()
  WHERE "ShortName" = p_club_short_name;

  RETURN v_display;
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_stadium_replay_season_fill(p_season_id bigint DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_cfg public.global_settings;
  v_season_id bigint;
  v_locked smallint;
  v_club record;
  v_display numeric;
  v_floor numeric;
  v_sort smallint;
  v_month text;
  v_count int := 0;
  v_skipped int := 0;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT * INTO v_cfg FROM public.global_settings WHERE id = 1;
  v_season_id := public.competition_stadium_resolve_season_id(p_season_id);
  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_season');
  END IF;

  v_locked := public.competition_stadium_latest_locked_month(v_season_id);
  IF v_locked IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_locked_month');
  END IF;

  FOR v_club IN
    SELECT
      c."ShortName" AS club_short_name,
      c.stadium_season_start_fill_pct,
      c.stadium_display_fill_pct,
      ccs.division
    FROM public."Clubs" c
    LEFT JOIN public.competition_club_seasons ccs
      ON ccs.season_id = v_season_id
     AND ccs.club_short_name = c."ShortName"
    WHERE c."ShortName" <> 'FOREIGN'
  LOOP
    v_floor := public.competition_stadium_club_floor(v_club.club_short_name);

    IF v_club.division IN ('superleague', 'championship_a', 'championship_b') THEN
      v_display := coalesce(v_club.stadium_season_start_fill_pct, v_club.stadium_display_fill_pct, 90);
      FOR v_sort IN 1..v_locked LOOP
        v_month := public.competition_stadium_month_name(v_sort::integer);
        v_display := v_display + public.competition_stadium_month_delta(
          v_club.club_short_name,
          v_season_id,
          v_month
        );
        v_display := greatest(
          v_floor,
          least(v_cfg.stadium_max_display_fill_pct, round(v_display, 2))
        );
      END LOOP;
      v_count := v_count + 1;
    ELSE
      v_display := greatest(
        v_floor,
        least(
          v_cfg.stadium_max_display_fill_pct,
          round(coalesce(v_club.stadium_display_fill_pct, v_floor), 2)
        )
      );
      v_skipped := v_skipped + 1;
    END IF;

    UPDATE public."Clubs"
    SET
      stadium_display_fill_pct = v_display,
      stadium_fill_target_pct = round(v_cfg.stadium_max_display_fill_pct, 2),
      stadium_fill_last_month = v_locked,
      stadium_fill_season_id = v_season_id,
      stadium_fill_updated_at = now()
    WHERE "ShortName" = v_club.club_short_name;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'season_id', v_season_id,
    'locked_month', public.competition_stadium_month_name(v_locked::integer),
    'league_clubs_replayed', v_count,
    'unassigned_clubs_left', v_skipped
  );
END;
$function$;

SELECT public.admin_stadium_replay_season_fill(NULL);

GRANT EXECUTE ON FUNCTION public.competition_stadium_month_name(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_stadium_latest_locked_month(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_stadium_club_month_position(bigint, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_stadium_month_delta(text, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_stadium_sync_fill_state(text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_stadium_replay_season_fill(bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
