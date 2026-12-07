-- Match video 3rd full strike: extra −3 (was −9), no next-season carry.
-- Retrospectively reduces ACM / POR / MON escalations already applied this season.

ALTER TABLE public.match_video_strike_escalations
  ALTER COLUMN season_points_delta SET DEFAULT -3;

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
  v_full_count int;
  v_adj_id bigint;
  v_esc_id bigint;
  v_esc_adj bigint;
  v_opponent text;
  v_md text;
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

    IF public.competition_gpsl_month_sort((
         SELECT fx.gpsl_month FROM public.competition_fixtures fx WHERE fx.id = v_fail.fixture_id
       )) >= public.competition_gpsl_month_sort('november') THEN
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
    ELSE
      v_adj_id := NULL;
    END IF;

    UPDATE public.fixture_match_video_failures
    SET pts_status = 'full',
        pts_converted_at = now(),
        pts_adjustment_id = v_adj_id
    WHERE id = v_fail.id;

    v_converted := v_converted + 1;

    SELECT count(*)::int INTO v_full_count
    FROM public.fixture_match_video_failures
    WHERE season_id = v_season_id
      AND upper(btrim(club_short_name)) = upper(btrim(v_fail.club_short_name))
      AND pts_status = 'full';

    IF v_full_count >= 3
       AND public.competition_gpsl_month_sort((
             SELECT fx.gpsl_month FROM public.competition_fixtures fx WHERE fx.id = v_fail.fixture_id
           )) >= public.competition_gpsl_month_sort('november')
       AND NOT EXISTS (
         SELECT 1
         FROM public.match_video_strike_escalations e
         WHERE e.season_id = v_season_id
           AND upper(btrim(e.club_short_name)) = upper(btrim(v_fail.club_short_name))
       )
    THEN
      v_esc_adj := public.match_video_apply_league_points(
        v_fail.club_short_name,
        (-3)::smallint,
        format(
          'Missing match video — 3rd full strike this season (extra −3 pts; MD%s %s vs %s)',
          v_md,
          v_fail.side,
          coalesce(v_opponent, '?')
        ),
        v_season_id
      );

      INSERT INTO public.match_video_strike_escalations (
        season_id, club_short_name, third_failure_id,
        season_points_delta, season_adjustment_id
      ) VALUES (
        v_season_id,
        upper(btrim(v_fail.club_short_name)),
        v_fail.id,
        -3,
        v_esc_adj
      )
      RETURNING id INTO v_esc_id;

      -- No next-season points carry.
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

-- Soften rescind copy if still hard-coded to −9 (amount itself comes from the adjustment row).
DO $copy$
DECLARE
  v_oid regprocedure;
  v_def text;
  v_old text;
  v_new text;
BEGIN
  FOR v_oid IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'match_video_rescind_fines_inside_grace',
        'match_video_due_month_catchup_rescind'  -- may not exist; loop skips missing
      )
  LOOP
    BEGIN
      v_def := pg_get_functiondef(v_oid);
    EXCEPTION WHEN undefined_function THEN
      CONTINUE;
    END;
    v_old := 'Match video — rescinded 3-strike −9 (still within %sh grace)';
    v_new := 'Match video — rescinded 3-strike −3 (still within %sh grace)';
    IF position(v_old IN v_def) > 0 THEN
      EXECUTE replace(v_def, v_old, v_new);
    END IF;
  END LOOP;
END;
$copy$;

-- Retrospective: existing 3rd-strike rows were −9 → −3; cancel pending next-season carries.
WITH touched AS (
  UPDATE public.competition_league_points_adjustments a
  SET points_delta = -3,
      reason = replace(
        replace(a.reason, 'extra −9 pts', 'extra −3 pts'),
        'extra -9 pts', 'extra −3 pts'
      ) || ' [rule change 7 Dec 2026: −9→−3, no carry]'
  WHERE a.applied_by = 'MATCH_VIDEO'
    AND a.points_delta = -9
    AND (
      a.reason ILIKE '%3rd full strike%'
      OR a.reason ILIKE '%extra −9%'
      OR a.reason ILIKE '%extra -9%'
    )
  RETURNING a.id, a.club_short_name, a.season_id
),
esc AS (
  UPDATE public.match_video_strike_escalations e
  SET season_points_delta = -3
  WHERE e.season_points_delta = -9
    AND e.season_adjustment_id IN (SELECT id FROM touched)
  RETURNING e.id, e.club_short_name, e.season_adjustment_id
),
carry AS (
  UPDATE public.match_video_points_carry c
  SET points_delta = 0,
      reason = CASE
        WHEN c.reason LIKE '%(cancelled — no next-season carry)%' THEN c.reason
        ELSE c.reason || ' (cancelled — no next-season carry)'
      END
  WHERE c.applied_at IS NULL
    AND c.points_delta <> 0
    AND (
      c.escalation_id IN (SELECT id FROM esc)
      OR c.club_short_name IN (SELECT club_short_name FROM touched)
    )
  RETURNING c.id, c.club_short_name, c.escalation_id
)
SELECT jsonb_build_object(
  'adjustments_reduced', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY id), '[]'::jsonb) FROM touched t),
  'escalations_updated', (SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY id), '[]'::jsonb) FROM esc e),
  'carries_cancelled', (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY id), '[]'::jsonb) FROM carry c),
  'fn_is_minus3', position(
    '(-3)::smallint' IN
    pg_get_functiondef('public.match_video_process_suspended_points(bigint)'::regprocedure)
  ) > 0,
  'fn_no_carry_insert', position(
    'INSERT INTO public.match_video_points_carry' IN
    pg_get_functiondef('public.match_video_process_suspended_points(bigint)'::regprocedure)
  ) = 0
) AS report;
