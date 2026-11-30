-- =============================================================================
-- Calendar break from a chosen Thursday
--
-- Pick a remaining month-start (Thursday 19:00). That month and every month
-- after it move forward 1 or 2 weeks. The pause is the gap in front of them.
--
-- Deadlines that are read off the calendar (month lock, fines, wages, Sport,
-- challenges) follow the new locks, so the idle weeks are not an extra bill
-- and they do not shorten a month.
-- Stored clocks that fall on or after the break start move by the same length,
-- so the break does not use up a reply window, an auction clock, or a planned
-- event. Agreed kickoff times and owner holiday bookings stay put: those are
-- real dates already chosen.
--
-- The 2-argument form no longer moves dates. The admin page sends the start.
-- Safe re-run. Does not move any dates by itself.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.competition_admin_insert_calendar_break(
  p_season_id bigint,
  p_weeks integer DEFAULT 1
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  RAISE EXCEPTION 'Choose the Thursday the break starts on, then insert the break again';
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_admin_insert_calendar_break(
  p_season_id bigint,
  p_weeks integer,
  p_start timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_weeks int;
  v_shift interval;
  v_anchor timestamptz;
  v_months jsonb;
  v_n int;
  v_replies int := 0;
  v_gates int := 0;
  v_events int := 0;
  v_auctions int := 0;
  v_settings int := 0;
  v_videos int := 0;
  v_kickoffs int := 0;
  v_play text;
  v_holidays jsonb := '{}'::jsonb;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  v_weeks := coalesce(p_weeks, 1);
  IF v_weeks NOT IN (1, 2) THEN
    RAISE EXCEPTION 'Calendar break must be 1 or 2 weeks';
  END IF;
  IF p_start IS NULL THEN
    RAISE EXCEPTION 'Choose the Thursday the break starts on';
  END IF;

  SELECT c.unlock_at
  INTO v_anchor
  FROM public.competition_season_calendar c
  WHERE c.season_id = p_season_id
    AND c.unlock_at > now()
    AND c.unlock_at >= p_start - interval '2 minutes'
    AND c.unlock_at <= p_start + interval '2 minutes'
  ORDER BY c.unlock_at
  LIMIT 1;

  IF v_anchor IS NULL THEN
    RAISE EXCEPTION 'That Thursday is not a remaining month start on this season';
  END IF;

  v_shift := v_weeks * interval '7 days';

  SELECT c.gpsl_month
  INTO v_play
  FROM public.competition_season_calendar c
  WHERE c.season_id = p_season_id
    AND c.unlock_at = v_anchor;

  IF EXISTS (
    SELECT 1
    FROM public.competition_calendar_breaks b
    WHERE b.season_id = p_season_id
      AND b.starts_at < v_anchor + v_shift
      AND b.ends_at > v_anchor
  ) THEN
    RAISE EXCEPTION 'A break already covers that period';
  END IF;

  WITH moved AS (
    UPDATE public.competition_season_calendar m
    SET
      unlock_at = m.unlock_at + v_shift,
      lock_at = m.lock_at + v_shift
    WHERE m.season_id = p_season_id
      AND m.unlock_at >= v_anchor
    RETURNING m.gpsl_month, m.sort_order, m.unlock_at, m.lock_at
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'gpsl_month', gpsl_month,
        'unlock_at', unlock_at,
        'lock_at', lock_at
      )
      ORDER BY sort_order
    ),
    '[]'::jsonb
  )
  INTO v_months
  FROM moved;

  UPDATE public.competition_fixture_schedule s
  SET response_due_at = s.response_due_at + v_shift
  FROM public.competition_fixtures f
  WHERE f.id = s.fixture_id
    AND f.season_id = p_season_id
    AND s.response_due_at IS NOT NULL
    AND s.response_due_at >= v_anchor;
  GET DIAGNOSTICS v_replies = ROW_COUNT;

  UPDATE public.competition_fixture_schedule s
  SET admin_result_unlock_at = s.admin_result_unlock_at + v_shift
  FROM public.competition_fixtures f
  WHERE f.id = s.fixture_id
    AND f.season_id = p_season_id
    AND s.admin_result_unlock_at IS NOT NULL
    AND s.admin_result_unlock_at >= v_anchor;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_gates := v_gates + v_n;

  UPDATE public.competition_fixtures f
  SET result_sim_lock_at = f.result_sim_lock_at + v_shift
  WHERE f.season_id = p_season_id
    AND f.result_sim_lock_at IS NOT NULL
    AND f.result_sim_lock_at >= v_anchor;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_gates := v_gates + v_n;

  IF to_regclass('public.gpsl_planned_events') IS NOT NULL THEN
    UPDATE public.gpsl_planned_events e
    SET
      starts_at = CASE WHEN e.starts_at >= v_anchor THEN e.starts_at + v_shift ELSE e.starts_at END,
      ends_at = CASE WHEN e.ends_at >= v_anchor THEN e.ends_at + v_shift ELSE e.ends_at END
    WHERE e.starts_at >= v_anchor
       OR e.ends_at >= v_anchor;
    GET DIAGNOSTICS v_events = ROW_COUNT;
  END IF;

  IF to_regclass('public.special_auctions') IS NOT NULL THEN
    UPDATE public.special_auctions a
    SET
      start_time = CASE WHEN a.start_time >= v_anchor THEN a.start_time + v_shift ELSE a.start_time END,
      end_time = CASE WHEN a.end_time >= v_anchor THEN a.end_time + v_shift ELSE a.end_time END
    WHERE a.start_time >= v_anchor
       OR a.end_time >= v_anchor;
    GET DIAGNOSTICS v_auctions = ROW_COUNT;
  END IF;

  UPDATE public.global_settings g
  SET
    draft_auction_start_time = CASE
      WHEN g.draft_auction_start_time >= v_anchor THEN g.draft_auction_start_time + v_shift
      ELSE g.draft_auction_start_time END,
    draft_random_finish_time = CASE
      WHEN g.draft_random_finish_time >= v_anchor THEN g.draft_random_finish_time + v_shift
      ELSE g.draft_random_finish_time END,
    manager_draft_auction_start_time = CASE
      WHEN g.manager_draft_auction_start_time >= v_anchor THEN g.manager_draft_auction_start_time + v_shift
      ELSE g.manager_draft_auction_start_time END,
    manager_draft_random_finish_time = CASE
      WHEN g.manager_draft_random_finish_time >= v_anchor THEN g.manager_draft_random_finish_time + v_shift
      ELSE g.manager_draft_random_finish_time END,
    club_auction_start_time = CASE
      WHEN g.club_auction_start_time >= v_anchor THEN g.club_auction_start_time + v_shift
      ELSE g.club_auction_start_time END,
    club_auction_random_finish_time = CASE
      WHEN g.club_auction_random_finish_time >= v_anchor THEN g.club_auction_random_finish_time + v_shift
      ELSE g.club_auction_random_finish_time END
  WHERE g.id = 1
    AND (
      g.draft_auction_start_time >= v_anchor
      OR g.draft_random_finish_time >= v_anchor
      OR g.manager_draft_auction_start_time >= v_anchor
      OR g.manager_draft_random_finish_time >= v_anchor
      OR g.club_auction_start_time >= v_anchor
      OR g.club_auction_random_finish_time >= v_anchor
    );
  GET DIAGNOSTICS v_settings = ROW_COUNT;

  IF to_regclass('public.fixture_match_video_failures') IS NOT NULL THEN
    UPDATE public.fixture_match_video_failures v
    SET deadline_at = v.deadline_at + v_shift
    WHERE v.deadline_at IS NOT NULL
      AND v.deadline_at >= v_anchor;
    GET DIAGNOSTICS v_videos = ROW_COUNT;
  END IF;

  SELECT count(*)::int
  INTO v_kickoffs
  FROM public.competition_fixture_schedule s
  JOIN public.competition_fixtures f ON f.id = s.fixture_id
  WHERE f.season_id = p_season_id
    AND s.agreed_kickoff_at IS NOT NULL
    AND s.agreed_kickoff_at >= v_anchor
    AND s.agreed_kickoff_at < v_anchor + v_shift;

  INSERT INTO public.competition_calendar_breaks (
    season_id, starts_at, ends_at, weeks, play_gpsl_month
  )
  VALUES (p_season_id, v_anchor, v_anchor + v_shift, v_weeks, v_play);

  v_holidays := public.competition_cancel_holidays_in_window(
    p_season_id, v_anchor, v_anchor + v_shift
  );

  RETURN jsonb_build_object(
    'ok', true,
    'weeks', v_weeks,
    'break_starts', v_anchor,
    'play_resumes', v_anchor + v_shift,
    'months', v_months,
    'reply_deadlines_shifted', v_replies,
    'result_gates_shifted', v_gates,
    'planned_events_shifted', v_events,
    'auctions_shifted', v_auctions,
    'auction_clocks_shifted', v_settings,
    'video_deadlines_shifted', v_videos,
    'kickoffs_inside_pause', v_kickoffs,
    'play_gpsl_month', v_play,
    'holidays', v_holidays
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_admin_insert_calendar_break(bigint, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.competition_admin_insert_calendar_break(bigint, integer, timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';
