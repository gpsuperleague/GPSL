-- 3rd video miss = −3 total (not −1 plus a separate −3).
-- Escalation row still records once-per-season, but points live on the failure adjustment only.

CREATE OR REPLACE FUNCTION public.match_video_process_suspended_points(p_season_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_season_id bigint := p_season_id;
  v_fail record;
  v_cleared int := 0;
  v_converted int := 0;
  v_escalated int := 0;
  v_full_before int;
  v_adj_id bigint;
  v_esc_id bigint;
  v_opponent text;
  v_md text;
  v_nov_ok boolean;
  v_is_third boolean;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role'
     AND NOT public.is_gpsl_admin_or_mod() THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  IF v_season_id IS NULL THEN
    SELECT id INTO v_season_id
    FROM public.competition_seasons
    WHERE is_current = true AND status = 'active'
    ORDER BY id DESC
    LIMIT 1;
  END IF;

  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'No active season');
  END IF;

  -- Clear if video uploaded during suspended window
  FOR v_fail IN
    SELECT fail.*
    FROM public.fixture_match_video_failures fail
    WHERE fail.season_id = v_season_id
      AND fail.pts_status = 'suspended'
      AND EXISTS (
        SELECT 1
        FROM public.fixture_match_videos v
        WHERE v.fixture_id = fail.fixture_id
          AND v.side = fail.side
      )
  LOOP
    UPDATE public.fixture_match_video_failures
    SET pts_status = 'cleared',
        pts_cleared_at = now()
    WHERE id = v_fail.id;

    BEGIN
      PERFORM public.owner_inbox_send(
        'points_deduction',
        'Match video — suspended point cleared',
        CASE
          WHEN public.competition_gpsl_month_sort((
            SELECT fx.gpsl_month FROM public.competition_fixtures fx WHERE fx.id = v_fail.fixture_id
          )) >= public.competition_gpsl_month_sort('november')
          THEN 'Your match video was uploaded within the suspended-point window. The 1 point deduction will not be applied.'
          ELSE 'Your match video was uploaded in time. The fine stands. It will not count as a strike, and no point is deducted.'
        END,
        v_fail.club_short_name,
        NULL,
        NULL, NULL, NULL, NULL,
        'fixtures.html',
        'mv_pts_clear:' || v_fail.id::text,
        NULL,
        v_season_id
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    v_cleared := v_cleared + 1;
  END LOOP;

  -- Convert expired suspensions
  FOR v_fail IN
    SELECT fail.*, f.matchday, f.home_club_short_name, f.away_club_short_name
    FROM public.fixture_match_video_failures fail
    JOIN public.competition_fixtures f ON f.id = fail.fixture_id
    WHERE fail.season_id = v_season_id
      AND fail.pts_status = 'suspended'
      AND fail.pts_suspend_until IS NOT NULL
      AND fail.pts_suspend_until <= now()
      AND NOT EXISTS (
        SELECT 1
        FROM public.fixture_match_videos v
        WHERE v.fixture_id = fail.fixture_id
          AND v.side = fail.side
      )
  LOOP
    v_opponent := CASE
      WHEN v_fail.side = 'home' THEN coalesce(
        public.club_display_name(v_fail.away_club_short_name),
        v_fail.away_club_short_name
      )
      ELSE coalesce(
        public.club_display_name(v_fail.home_club_short_name),
        v_fail.home_club_short_name
      )
    END;
    v_md := coalesce(v_fail.matchday::text, '?');

    v_nov_ok := public.competition_gpsl_month_sort((
      SELECT fx.gpsl_month FROM public.competition_fixtures fx WHERE fx.id = v_fail.fixture_id
    )) >= public.competition_gpsl_month_sort('november');

    SELECT count(*)::int INTO v_full_before
    FROM public.fixture_match_video_failures
    WHERE season_id = v_season_id
      AND upper(btrim(club_short_name)) = upper(btrim(v_fail.club_short_name))
      AND pts_status = 'full';

    v_is_third :=
      v_nov_ok
      AND v_full_before = 2
      AND NOT EXISTS (
        SELECT 1
        FROM public.match_video_strike_escalations e
        WHERE e.season_id = v_season_id
          AND upper(btrim(e.club_short_name)) = upper(btrim(v_fail.club_short_name))
      );

    IF v_nov_ok THEN
      IF v_is_third THEN
        -- Third miss: −3 total (not −1 plus a separate escalate).
        v_adj_id := public.match_video_apply_league_points(
          v_fail.club_short_name,
          (-3)::smallint,
          format(
            'Missing match video — 3rd miss this season (−3 pts; MD%s %s vs %s)',
            v_md,
            v_fail.side,
            coalesce(v_opponent, '?')
          ),
          v_season_id
        );
      ELSE
        v_adj_id := public.match_video_apply_league_points(
          v_fail.club_short_name,
          (-1)::smallint,
          format(
            'Missing match video — full 1 pt after suspended window (MD%s %s vs %s)',
            v_md,
            v_fail.side,
            coalesce(v_opponent, '?')
          ),
          v_season_id
        );
      END IF;
    ELSE
      v_adj_id := NULL;
    END IF;

    UPDATE public.fixture_match_video_failures
    SET pts_status = 'full',
        pts_converted_at = now(),
        pts_adjustment_id = v_adj_id
    WHERE id = v_fail.id;

    v_converted := v_converted + 1;

    IF v_is_third THEN
      INSERT INTO public.match_video_strike_escalations (
        season_id, club_short_name, third_failure_id,
        season_points_delta, season_adjustment_id
      ) VALUES (
        v_season_id,
        upper(btrim(v_fail.club_short_name)),
        v_fail.id,
        -3,
        v_adj_id
      )
      RETURNING id INTO v_esc_id;

      v_escalated := v_escalated + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'season_id', v_season_id,
    'cleared', v_cleared,
    'converted', v_converted,
    'escalated', v_escalated
  );
END;
$function$;

-- Retrospective: third miss was stored as failure −1 + escalate −3 → single −3 on the failure.
WITH esc AS (
  SELECT
    e.id AS esc_id,
    e.club_short_name,
    e.season_adjustment_id AS esc_adj_id,
    f.pts_adjustment_id AS fail_adj_id
  FROM public.match_video_strike_escalations e
  JOIN public.fixture_match_video_failures f ON f.id = e.third_failure_id
  JOIN public.competition_league_points_adjustments fa ON fa.id = f.pts_adjustment_id
  JOIN public.competition_league_points_adjustments ea ON ea.id = e.season_adjustment_id
  WHERE fa.points_delta = -1
    AND ea.points_delta = -3
    AND e.season_adjustment_id IS DISTINCT FROM f.pts_adjustment_id
),
fail_upd AS (
  UPDATE public.competition_league_points_adjustments a
  SET points_delta = -3,
      reason = regexp_replace(
        a.reason,
        'full 1 pt after suspended window',
        '3rd miss this season (−3 pts)'
      ) || ' [rule clarify 7 Dec 2026: 3rd miss is −3 total]'
  FROM esc
  WHERE a.id = esc.fail_adj_id
  RETURNING a.id, a.club_short_name
),
esc_adj_upd AS (
  UPDATE public.competition_league_points_adjustments a
  SET points_delta = 0,
      reason = a.reason || ' [zeroed — folded into 3rd-miss −3 on failure adj]'
  FROM esc
  WHERE a.id = esc.esc_adj_id
  RETURNING a.id, a.club_short_name
),
esc_link AS (
  UPDATE public.match_video_strike_escalations e
  SET season_adjustment_id = esc.fail_adj_id,
      season_points_delta = -3
  FROM esc
  WHERE e.id = esc.esc_id
  RETURNING e.id, e.club_short_name, e.season_adjustment_id
)
SELECT jsonb_build_object(
  'failures_now_minus3', (SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY id), '[]'::jsonb) FROM fail_upd f),
  'old_esc_adj_zeroed', (SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY id), '[]'::jsonb) FROM esc_adj_upd a),
  'escalations_relinked', (SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY id), '[]'::jsonb) FROM esc_link e),
  'fn_third_is_minus3_total', position(
    '3rd miss this season (−3 pts' IN
    pg_get_functiondef('public.match_video_process_suspended_points(bigint)'::regprocedure)
  ) > 0,
  'mon_video_pts', (
    SELECT coalesce(sum(points_delta), 0)
    FROM public.competition_league_points_adjustments
    WHERE club_short_name = 'MON' AND applied_by = 'MATCH_VIDEO'
  )
) AS report;
