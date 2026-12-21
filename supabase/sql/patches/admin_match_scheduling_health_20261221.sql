-- =============================================================================
-- Admin match-scheduling health — read only
--
-- Installs admin_match_scheduling_health(). The Match scheduling tab and the
-- standalone page match_scheduling_selftest.html both call this. No login.
--
-- It walks handbook stages 1–3: Availability, Agree a time, Check in & play.
-- Each check is one of:
--   wired   — the function, table, trigger, or clock is installed
--   rule    — the live decision matches the handbook for a named circumstance
--   outcome — when that circumstance happened, the fine, strike, inbox, or
--             Discord record exists
--
-- It does not propose, accept, check a club in, post a fine, send Discord,
-- or expire a Play now session. Helper calls that can overflow are wrapped
-- so one bad fixture cannot fail the whole read.
--
-- Unseen cases stay amber: the rule can still pass, the outcome is not seen yet.
-- Discord without a posted queue row stays amber.
--
-- Safe re-run. Run once in the Supabase SQL editor. A commit alone does not
-- apply it. The SELECT at the bottom is the same read the page uses.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.admin_sched_health_fn(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = p_name
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_sched_health_table(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT to_regclass('public.' || p_name) IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.admin_sched_health_row(
  p_stage text,
  p_group text,
  p_label text,
  p_about text,
  p_tone text,
  p_detail text,
  p_layer text,
  p_seen boolean
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'stage', coalesce(p_stage, ''),
    'group', coalesce(p_group, 'Other'),
    'label', coalesce(p_label, ''),
    'about', coalesce(p_about, ''),
    'tone', CASE
      WHEN p_tone IN ('green', 'amber', 'red') THEN p_tone
      ELSE 'red'
    END,
    'detail', coalesce(p_detail, ''),
    'layer', coalesce(p_layer, 'rule'),
    'seen', coalesce(p_seen, false)
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_sched_health_src(p_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $fn$
DECLARE
  v_oid oid;
  v_src text := '';
BEGIN
  SELECT p.oid
  INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = p_name
  ORDER BY p.oid DESC
  LIMIT 1;

  IF v_oid IS NULL THEN
    RETURN '';
  END IF;

  BEGIN
    v_src := pg_get_functiondef(v_oid);
  EXCEPTION WHEN OTHERS THEN
    v_src := '';
  END;
  RETURN coalesce(v_src, '');
END;
$fn$;

REVOKE ALL ON FUNCTION public.admin_sched_health_fn(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_sched_health_table(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_sched_health_row(text, text, text, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_sched_health_src(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_match_scheduling_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_checks jsonb := '[]'::jsonb;
  v_season bigint;
  v_label text;
  v_status text;
  v_phase text;
  v_active text;
  v_next text;
  v_n int := 0;
  v_bad int := 0;
  v_seen int := 0;
  v_detail text := '';
  v_tone text := 'green';
  v_ok boolean := false;
  v_src text := '';
  v_fid bigint;
  v_month text;
  v_may boolean;
  v_catch boolean;
  v_holiday boolean;
  v_err text;
  v_home_tz text;
  v_away_tz text;
  v_ko timestamptz;
  v_jobs jsonb := '{}'::jsonb;
  v_cron_error text;
  v_stamps jsonb := '{}'::jsonb;
  v_due_month text;
  v_open_before int;
  v_close_after int;
  v_block int;
  v_play_now int;
BEGIN
  -- Read only. SQL editor, the admin tab, and the standalone page can all call this.
  -- No website login is required.

  BEGIN
    SELECT s.id, s.label, s.status
    INTO v_season, v_label, v_status
    FROM public.competition_seasons s
    WHERE s.is_current IS TRUE
    ORDER BY s.id DESC
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_season := NULL;
  END;

  BEGIN
    SELECT st.calendar_phase, st.active_gpsl_month, st.next_gpsl_month
    INTO v_phase, v_active, v_next
    FROM public.competition_calendar_status_public st
    WHERE v_season IS NULL OR st.season_id = v_season
    ORDER BY st.season_id DESC
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_phase := NULL;
  END;

  BEGIN
    SELECT c.gpsl_month
    INTO v_due_month
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season
      AND c.gpsl_month IS NOT NULL
      AND lower(btrim(c.gpsl_month)) <> 'playoffs'
      AND c.lock_at IS NOT NULL
      AND c.lock_at <= now()
    ORDER BY c.lock_at DESC
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_due_month := NULL;
  END;

  BEGIN
    SELECT coalesce(jsonb_object_agg(j.job_key, jsonb_build_object(
      'ok', CASE WHEN j.result->>'ok' IN ('true', 't', '1') THEN true ELSE false END,
      'ran_at', j.ran_at
    )), '{}'::jsonb)
    INTO v_stamps
    FROM public.competition_season_calendar_jobs j
    WHERE j.season_id = v_season
      AND (
        j.job_key LIKE 'scheduling_%'
        OR j.job_key LIKE 'manual_black_box_forfeits:%'
      );
  EXCEPTION WHEN OTHERS THEN
    v_stamps := '{}'::jsonb;
  END;

  BEGIN
    SELECT coalesce(jsonb_object_agg(s.jobname, s.payload), '{}'::jsonb)
    INTO v_jobs
    FROM (
      SELECT j.jobname,
        jsonb_build_object(
          'active', j.active,
          'schedule', j.schedule,
          'status', d.status,
          'start_time', d.start_time,
          'message', left(coalesce(d.return_message, ''), 180)
        ) AS payload
      FROM cron.job j
      LEFT JOIN LATERAL (
        SELECT r.status, r.start_time, r.return_message
        FROM cron.job_run_details r
        WHERE r.jobid = j.jobid
        ORDER BY r.start_time DESC NULLS LAST
        LIMIT 1
      ) d ON true
      WHERE j.jobname = ANY (ARRAY[
        'gpsl-match-checkin-notices',
        'gpsl-checkin-close',
        'gpsl-holiday-ko-guard',
        'gpsl-vacant-walkovers'
      ]::text[])
    ) s;
  EXCEPTION WHEN OTHERS THEN
    v_cron_error := SQLERRM;
    v_jobs := '{}'::jsonb;
  END;

  -- -------------------------------------------------------------------------
  -- Wiring
  -- -------------------------------------------------------------------------
  v_ok := public.admin_sched_health_table('club_owner_availability_slot')
    AND public.admin_sched_health_table('competition_fixture_schedule')
    AND public.admin_sched_health_table('competition_fixture_schedule_proposal')
    AND public.admin_sched_health_fn('fixture_schedule_propose')
    AND public.admin_sched_health_fn('fixture_schedule_accept')
    AND public.admin_sched_health_fn('fixture_check_in');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Wiring', 'Core scheduling tables and calls',
    'Availability slots, the fixture schedule, proposals, propose, accept, and check-in must all be installed before any later check can mean anything.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Core tables and calls are installed.' ELSE 'A core scheduling table or call is missing.' END,
    'wired', true
  ));

  v_ok := public.admin_sched_health_fn('match_schedule_club_timezone')
    AND public.admin_sched_health_fn('match_schedule_club_available_at')
    AND public.admin_sched_health_fn('match_schedule_intersection_slots')
    AND public.admin_sched_health_table('club_owner_holidays')
    AND public.admin_sched_health_fn('match_schedule_fixture_is_holiday_early')
    AND public.admin_sched_health_fn('match_schedule_holiday_corridor_window');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Wiring', 'Availability, timezone, and holiday helpers',
    'Stage 1 needs each club timezone, the weekly 30-minute grid, shared free slots, and the holiday corridor helpers.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Timezone, availability, and holiday helpers are installed.' ELSE 'A stage 1 helper is missing.' END,
    'wired', true
  ));

  v_ok := public.admin_sched_health_fn('fixture_schedule_accept_choice')
    AND public.admin_sched_health_fn('match_schedule_assert_kickoff_not_double_booked')
    AND public.admin_sched_health_fn('fixture_mutual_override_request')
    AND public.admin_sched_health_fn('match_schedule_set_response_deadline')
    AND public.admin_sched_health_table('competition_fixture_reply_strikes');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Wiring', 'Propose, reply, double-book, and Discord lock',
    'Stage 2 needs three-choice accept, the double-book guard, the Discord lock request, the 48-hour reply clock, and reply strikes.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Agree-a-time calls are installed.' ELSE 'A stage 2 call is missing.' END,
    'wired', true
  ));

  v_ok := public.admin_sched_health_fn('match_schedule_checkin_open_before_minutes')
    AND public.admin_sched_health_fn('match_schedule_checkin_minutes')
    AND public.admin_sched_health_fn('match_schedule_block_minutes')
    AND public.admin_sched_health_fn('club_matchday_checkin_ready')
    AND public.admin_sched_health_fn('gpsl_owner_ready_lock_reason')
    AND public.admin_sched_health_fn('club_assert_has_manager_for_matches')
    AND public.admin_sched_health_fn('match_schedule_fixture_may_play')
    AND public.admin_sched_health_table('competition_fixture_checkin');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Wiring', 'Check-in gates',
    'Stage 3 check-in needs the 10-minute window, the squad gate, the Ready for August lock, the manager gate, and may-play.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Check-in gates are installed.' ELSE 'A check-in gate is missing.' END,
    'wired', true
  ));

  v_ok := public.admin_sched_health_fn('fixture_play_now_press')
    AND public.admin_sched_health_fn('fixture_play_now_reset')
    AND public.admin_sched_health_fn('match_schedule_play_now_window_minutes')
    AND public.admin_sched_health_table('competition_fixture_play_now_session')
    AND public.admin_sched_health_fn('fixture_voluntary_reschedule_drop')
    AND public.admin_sched_health_fn('fixture_emergency_drop')
    AND public.admin_sched_health_table('competition_fixture_mutual_override');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Wiring', 'Play now, drops, and mutual override',
    'Play now, voluntary drop, emergency drop, and mutual Play now / new time must be installed.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Play now and drop calls are installed.' ELSE 'A Play now or drop call is missing.' END,
    'wired', true
  ));

  v_ok := public.admin_sched_health_fn('owner_inbox_send')
    AND public.admin_sched_health_fn('gpsl_discord_dm_owner')
    AND public.admin_sched_health_fn('gpsl_discord_feed_enqueue_scheduled')
    AND public.admin_sched_health_fn('match_schedule_notify_checkin_open')
    AND public.admin_sched_health_table('competition_inbox')
    AND public.admin_sched_health_table('gpsl_discord_feed_queue');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Wiring', 'Inbox and Discord paths',
    'Scheduling messages go to the club inbox, then a Discord DM. Agreed kick-offs and check-in open also post to the scheduled channel.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Inbox and Discord paths are installed.' ELSE 'An inbox or Discord path is missing.' END,
    'wired', true
  ));

  -- -------------------------------------------------------------------------
  -- Stage 1 — Availability
  -- -------------------------------------------------------------------------
  BEGIN
    SELECT count(*) INTO v_n
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND c."ShortName" IS DISTINCT FROM 'FOREIGN'
      AND nullif(btrim(coalesce(c.owner_timezone, '')), '') IS NULL;
    SELECT count(*) INTO v_bad
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND c."ShortName" IS DISTINCT FROM 'FOREIGN';
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_bad = 0 THEN 'No owned clubs to check.'
      WHEN v_n = 0 THEN v_bad || ' owned clubs have a timezone.'
      ELSE v_n || ' owned clubs have no timezone.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Timezone read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Stage 1 — Availability', 'Owned clubs have a timezone',
    'Kick-offs are stored as world time and shown in each owner’s timezone. A club with no timezone falls back to UK time and can hide a mismatch.',
    v_tone, v_detail, 'rule', true
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND c."ShortName" IS DISTINCT FROM 'FOREIGN'
      AND nullif(btrim(coalesce(c.owner_timezone, '')), '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM pg_timezone_names z WHERE z.name = btrim(c.owner_timezone)
      );
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_n = 0 THEN 'Every stored timezone is a known zone name.'
      ELSE v_n || ' owned clubs have a timezone Postgres does not recognise.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Timezone name check failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Stage 1 — Availability', 'Timezone names are valid',
    'A mistyped zone cannot convert a kick-off into that owner’s local time.',
    v_tone, v_detail, 'rule', true
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND c."ShortName" IS DISTINCT FROM 'FOREIGN'
      AND NOT EXISTS (
        SELECT 1
        FROM public.club_owner_availability_slot s
        WHERE s.club_short_name = c."ShortName"
          AND (v_season IS NULL OR s.season_id = v_season)
      );
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'amber' END;
    v_detail := CASE
      WHEN v_n = 0 THEN 'Every owned club has at least one weekly 30-minute slot.'
      ELSE v_n || ' owned clubs have no weekly availability yet.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Availability slot read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Stage 1 — Availability', 'Owned clubs have weekly slots',
    'The weekly grid is 30-minute blocks in the owner’s own timezone. A club with no slots cannot offer a shared kick-off.',
    v_tone, v_detail, 'outcome', v_n = 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.club_owner_availability_slot s
    WHERE (v_season IS NULL OR s.season_id = v_season)
      AND (s.slot_minute < 0 OR s.slot_minute > 1410 OR s.slot_minute % 30 <> 0
           OR s.iso_dow < 1 OR s.iso_dow > 7);
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_n = 0 THEN 'Every stored slot is a 30-minute block on a weekday number 1 to 7.'
      ELSE v_n || ' slots are not on the 30-minute grid.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Slot grid read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Stage 1 — Availability', 'Slots stay on the 30-minute grid',
    'Handbook times are 30-minute blocks. A slot off that grid cannot be matched cleanly.',
    v_tone, v_detail, 'rule', true
  ));

  BEGIN
    v_n := 0;
    v_bad := 0;
    v_detail := '';
    FOR v_fid, v_ko, v_home_tz, v_away_tz IN
      SELECT sch.fixture_id, sch.agreed_kickoff_at,
             public.match_schedule_club_timezone(f.home_club_short_name),
             public.match_schedule_club_timezone(f.away_club_short_name)
      FROM public.competition_fixture_schedule sch
      JOIN public.competition_fixtures f ON f.id = sch.fixture_id
      WHERE sch.status = 'agreed'
        AND sch.agreed_kickoff_at IS NOT NULL
        AND (v_season IS NULL OR f.season_id = v_season)
        AND public.match_schedule_club_timezone(f.home_club_short_name)
            IS DISTINCT FROM public.match_schedule_club_timezone(f.away_club_short_name)
      ORDER BY sch.agreed_kickoff_at DESC
      LIMIT 25
    LOOP
      v_n := v_n + 1;
      BEGIN
        PERFORM v_ko AT TIME ZONE v_home_tz;
        PERFORM v_ko AT TIME ZONE v_away_tz;
        IF (v_ko AT TIME ZONE v_home_tz) IS NULL OR (v_ko AT TIME ZONE v_away_tz) IS NULL THEN
          v_bad := v_bad + 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_bad := v_bad + 1;
        v_detail := 'Fixture ' || v_fid || ' failed timezone convert: ' || left(SQLERRM, 80);
      END;
    END LOOP;
    IF v_n = 0 THEN
      v_tone := 'amber';
      v_detail := 'No agreed kick-off yet between clubs in different timezones.';
    ELSIF v_bad = 0 THEN
      v_tone := 'green';
      v_detail := v_n || ' agreed kick-offs between different timezones convert in both clubs’ local time.';
    ELSE
      v_tone := 'red';
      IF v_detail = '' THEN
        v_detail := v_bad || ' of ' || v_n || ' cross-timezone kick-offs failed to convert.';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Cross-timezone convert failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Stage 1 — Availability', 'Kick-off converts in both clubs’ timezones',
    'When two clubs sit in different parts of the world, the same agreed instant must show as each owner’s local time.',
    v_tone, v_detail, 'rule', v_n > 0
  ));

  BEGIN
    v_fid := NULL;
    SELECT f.id INTO v_fid
    FROM public.competition_fixtures f
    WHERE f.status = 'scheduled'
      AND (v_season IS NULL OR f.season_id = v_season)
      AND public.match_schedule_club_timezone(f.home_club_short_name)
          IS DISTINCT FROM public.match_schedule_club_timezone(f.away_club_short_name)
    ORDER BY f.id DESC
    LIMIT 1;
    IF v_fid IS NULL THEN
      SELECT f.id INTO v_fid
      FROM public.competition_fixtures f
      WHERE f.status = 'scheduled'
        AND (v_season IS NULL OR f.season_id = v_season)
      ORDER BY f.id DESC
      LIMIT 1;
    END IF;
    IF v_fid IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No scheduled fixture to sample shared slots.';
      v_seen := 0;
    ELSE
      BEGIN
        SELECT count(*) INTO v_n
        FROM public.match_schedule_intersection_slots(v_fid);
        v_tone := 'green';
        v_detail := 'Shared-slot read for fixture ' || v_fid || ' returned ' || v_n || ' times.';
        v_seen := 1;
      EXCEPTION WHEN OTHERS THEN
        v_tone := 'red';
        v_detail := 'Shared-slot read for fixture ' || v_fid || ' failed: ' || left(SQLERRM, 120);
        v_seen := 1;
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Shared-slot sample failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Stage 1 — Availability', 'Shared free slots can be listed',
    'Propose uses times free for both clubs after each owner’s local grid is converted to world time.',
    v_tone, v_detail, 'rule', v_seen = 1
  ));

  BEGIN
    SELECT count(*) INTO v_n FROM public.club_owner_holidays h
    WHERE v_season IS NULL OR h.season_id = v_season;
    v_ok := public.admin_sched_health_fn('match_schedule_holiday_blocks_kickoff')
      AND public.admin_sched_health_fn('match_schedule_club_on_holiday_at');
    IF NOT v_ok THEN
      v_tone := 'red';
      v_detail := 'Holiday kick-off protection helpers are missing.';
    ELSIF v_n = 0 THEN
      v_tone := 'amber';
      v_detail := 'Holiday helpers are installed. No holiday is booked this season yet.';
    ELSE
      v_tone := 'green';
      v_detail := v_n || ' holiday bookings this season. Kick-off protection helpers are installed.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Holiday read failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Stage 1 — Availability', 'Holidays and the holiday corridor',
    'A booked holiday can open early arrange and play, and a holiday that covers kick-off day can clear an agreed time.',
    v_tone, v_detail, 'outcome', v_n > 0
  ));

  -- -------------------------------------------------------------------------
  -- Stage 2 — Agree a time
  -- -------------------------------------------------------------------------
  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.status = 'agreed'
      AND sch.agreed_kickoff_at IS NULL
      AND (v_season IS NULL OR f.season_id = v_season);
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_n = 0 THEN 'Every agreed fixture has a kick-off.'
      ELSE v_n || ' agreed fixtures have no kick-off.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Agreed kick-off read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Stage 2 — Agree a time', 'Agreed fixtures have a kick-off',
    'Accept, Discord lock, and Play now all write an agreed kick-off. Agreed with no time cannot open check-in.',
    v_tone, v_detail, 'rule', true
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_schedule_proposal p
    JOIN public.competition_fixtures f ON f.id = p.fixture_id
    WHERE p.status = 'pending'
      AND p.created_at < now() - interval '10 minutes'
      AND (v_season IS NULL OR f.season_id = v_season)
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_inbox i
        WHERE i.fixture_id = p.fixture_id
          AND i.message_type IN ('match_time_proposed', 'match_time_countered')
          AND i.created_at >= p.created_at - interval '2 minutes'
      );
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_schedule_proposal p
    JOIN public.competition_fixtures f ON f.id = p.fixture_id
    WHERE p.status = 'pending'
      AND (v_season IS NULL OR f.season_id = v_season);
    IF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No proposal is waiting for a reply right now.';
    ELSIF v_n = 0 THEN
      v_tone := 'green';
      v_detail := v_seen || ' pending proposals have a proposed or countered inbox row.';
    ELSE
      v_tone := 'red';
      v_detail := v_n || ' pending proposals have no proposed or countered inbox row.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Proposal inbox read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Stage 2 — Agree a time', 'Pending proposals reached the inbox',
    'A proposal or counter must land in the opponent inbox so they can Accept or counter.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.status = 'negotiating'
      AND sch.pending_proposal_id IS NOT NULL
      AND sch.response_due_at IS NOT NULL
      AND sch.response_due_at < now()
      AND (v_season IS NULL OR f.season_id = v_season)
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_fixture_reply_strikes s
        WHERE s.fixture_id = sch.fixture_id
          AND s.pending_proposal_id = sch.pending_proposal_id
          AND s.kind = 'deadline'
      );
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.response_due_at IS NOT NULL
      AND sch.response_due_at < now()
      AND (v_season IS NULL OR f.season_id = v_season);
    IF v_n > 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' replies are past 48 hours with no deadline strike.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No reply clock has finished yet, so the 48-hour strike has not been seen.';
    ELSE
      v_tone := 'green';
      v_detail := 'Every finished 48-hour reply clock has a deadline strike, or the proposal is no longer waiting.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Reply deadline read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Stage 2 — Agree a time', '48-hour reply strike',
    'Each turn is 48 hours. Missing it is a strike. The proposal stays open. This read does not apply the strike.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_schedule a
    JOIN public.competition_fixture_schedule b
      ON b.fixture_id <> a.fixture_id
     AND b.status = 'agreed'
     AND b.agreed_kickoff_at = a.agreed_kickoff_at
    JOIN public.competition_fixtures fa ON fa.id = a.fixture_id
    JOIN public.competition_fixtures fb ON fb.id = b.fixture_id
    WHERE a.status = 'agreed'
      AND a.agreed_kickoff_at IS NOT NULL
      AND fa.status = 'scheduled'
      AND fb.status = 'scheduled'
      AND (v_season IS NULL OR fa.season_id = v_season)
      AND (
        fa.home_club_short_name IN (fb.home_club_short_name, fb.away_club_short_name)
        OR fa.away_club_short_name IN (fb.home_club_short_name, fb.away_club_short_name)
      );
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_n = 0 THEN 'No club has two open agreed kick-offs at the same time.'
      ELSE v_n || ' overlapping agreed kick-offs share a club.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Double-book read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Stage 2 — Agree a time', 'No double-booked agreed kick-off',
    'A club cannot hold two open agreed matches in the same 30-minute slot.',
    v_tone, v_detail, 'rule', true
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_mutual_override o
    JOIN public.competition_fixtures f ON f.id = o.fixture_id
    WHERE o.kind = 'new_time'
      AND (v_season IS NULL OR f.season_id = v_season);
    v_ok := public.admin_sched_health_fn('fixture_mutual_override_request')
      AND public.admin_sched_health_fn('match_schedule_mutual_override_apply');
    IF NOT v_ok THEN
      v_tone := 'red';
      v_detail := 'Discord lock uses the mutual new-time request, and that call is missing.';
    ELSIF v_n = 0 THEN
      v_tone := 'amber';
      v_detail := 'Discord lock is wired through mutual new time. No Discord lock has been requested yet.';
    ELSE
      v_tone := 'green';
      v_detail := v_n || ' mutual new-time requests exist, including Discord locks.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Discord lock read failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Stage 2 — Agree a time', 'Discord lock needs both clubs',
    'We agreed on Discord still has to be locked on the schedule page. Both clubs confirm. Reply clocks keep running until then.',
    v_tone, v_detail, 'outcome', v_n > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.status = 'agreed'
      AND sch.updated_at >= now() - interval '21 days'
      AND (v_season IS NULL OR f.season_id = v_season)
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_inbox i
        WHERE i.fixture_id = sch.fixture_id
          AND i.message_type = 'match_time_accepted'
      );
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.status = 'agreed'
      AND sch.updated_at >= now() - interval '21 days'
      AND (v_season IS NULL OR f.season_id = v_season);
    IF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No kick-off has been agreed in the last 21 days.';
    ELSIF v_n = 0 THEN
      v_tone := 'green';
      v_detail := v_seen || ' recently agreed fixtures have a match-time-agreed inbox row.';
    ELSE
      v_tone := 'red';
      v_detail := v_n || ' recently agreed fixtures have no match-time-agreed inbox row.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Agreed inbox read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Stage 2 — Agree a time', 'Agreed time reached the inbox',
    'When a time is accepted, both clubs should get the match-time-agreed inbox note.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  -- -------------------------------------------------------------------------
  -- Stage 3 — Check in and play
  -- -------------------------------------------------------------------------
  BEGIN
    v_open_before := public.match_schedule_checkin_open_before_minutes();
    v_close_after := public.match_schedule_checkin_minutes();
    v_block := public.match_schedule_block_minutes();
    IF v_open_before = 10 AND v_close_after = 10 AND v_block = 30 THEN
      v_tone := 'green';
      v_detail := 'Check-in opens 10 minutes before kick-off, closes 10 minutes after, and the play block is 30 minutes.';
    ELSE
      v_tone := 'red';
      v_detail := 'Live windows are open ' || coalesce(v_open_before::text, '?')
        || ', close ' || coalesce(v_close_after::text, '?')
        || ', play block ' || coalesce(v_block::text, '?') || '. Handbook is 10 / 10 / 30.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Check-in window helpers failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Stage 3 — Check in & play', 'Check-in window is 10 minutes either side',
    'Both owners check in from 10 minutes before kick-off until 10 minutes after. The match is then played in the 30-minute block.',
    v_tone, v_detail, 'rule', true
  ));

  v_src := public.admin_sched_health_src('fixture_check_in');
  v_ok := v_src <> ''
    AND position('club_matchday_checkin_ready' IN v_src) > 0
    AND position('gpsl_owner_ready_lock_reason' IN v_src) > 0
    AND position('club_assert_has_manager_for_matches' IN v_src) > 0
    AND position('match_schedule_checkin_opens_at' IN v_src) > 0;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Stage 3 — Check in & play', 'Check-in still asks the live gates',
    'Check-in is refused without a valid squad, while Ready for August is incomplete, without a manager, or outside the window. Play now is the exception to the agreed kick-off window.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE
      WHEN v_src = '' THEN 'fixture_check_in is not installed.'
      WHEN v_ok THEN 'Live check-in still asks squad, Ready for August, manager, and the window.'
      ELSE 'Live check-in is missing one of the squad, Ready for August, manager, or window gates.'
    END,
    'wired', v_src <> ''
  ));

  v_src := public.admin_sched_health_src('fixture_check_in');
  v_ok := position('match_schedule_fixture_may_play' IN v_src) > 0
    OR position('match_schedule_fixture_may_play' IN public.admin_sched_health_src('match_schedule_fixture_context')) > 0;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Stage 3 — Check in & play', 'Check-in follows may-play',
    'The Check in button follows may-play, including catch-up, holiday-early, and a season break. February and March fixtures stay playable in this break.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'May-play is still asked by check-in or the fixture context.' ELSE 'Neither check-in nor fixture context asks may-play.' END,
    'wired', true
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_checkin c
    JOIN public.competition_fixture_schedule sch ON sch.fixture_id = c.fixture_id
    JOIN public.competition_fixtures f ON f.id = c.fixture_id
    WHERE sch.agreed_kickoff_at IS NOT NULL
      AND (v_season IS NULL OR f.season_id = v_season)
      AND c.checked_in_at >= now() - interval '21 days'
      AND (
        c.checked_in_at < sch.agreed_kickoff_at - interval '10 minutes'
        OR c.checked_in_at >= sch.agreed_kickoff_at + interval '10 minutes'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_fixture_play_now_session pn
        WHERE pn.fixture_id = c.fixture_id
          AND c.checked_in_at >= pn.window_started_at
          AND c.checked_in_at <= pn.window_ends_at + interval '2 minutes'
      );
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_checkin c
    JOIN public.competition_fixtures f ON f.id = c.fixture_id
    WHERE (v_season IS NULL OR f.season_id = v_season)
      AND c.checked_in_at >= now() - interval '21 days';
    IF v_n > 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' check-ins in the last 21 days sit outside the 10-minute window and outside a Play now session.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No check-in has been recorded in the last 21 days.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' recent check-ins sit inside the agreed window or a Play now session.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Check-in window outcome read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Stage 3 — Check in & play', 'Recorded check-ins sit inside a window',
    'A stored check-in should fall in the agreed 10-minute window, or inside an open Play now session.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    v_n := 0;
    v_bad := 0;
    v_err := NULL;
    FOR v_fid IN
      SELECT f.id
      FROM public.competition_fixtures f
      WHERE f.status = 'scheduled'
        AND (v_season IS NULL OR f.season_id = v_season)
      ORDER BY f.id
      LIMIT 40
    LOOP
      v_n := v_n + 1;
      BEGIN
        PERFORM public.match_schedule_fixture_is_catch_up(v_fid);
        PERFORM public.match_schedule_fixture_may_play(v_fid);
        PERFORM public.match_schedule_fixture_within_play_window(v_fid);
        PERFORM public.match_schedule_fixture_is_holiday_early(v_fid);
      EXCEPTION WHEN OTHERS THEN
        v_bad := v_bad + 1;
        v_err := 'Fixture ' || v_fid || ': ' || left(SQLERRM, 100);
      END;
    END LOOP;
    IF v_n = 0 THEN
      v_tone := 'amber';
      v_detail := 'No scheduled fixture to sample the play-window helpers.';
    ELSIF v_bad = 0 THEN
      v_tone := 'green';
      v_detail := v_n || ' scheduled fixtures ran catch-up, may-play, play window, and holiday-early without an error.';
    ELSE
      v_tone := 'red';
      v_detail := v_bad || ' sampled fixtures failed a play-window helper. ' || coalesce(v_err, '');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Play-window helper sample failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Stage 3 — Check in & play', 'Play-window helpers do not overflow',
    'Catch-up, may-play, the play window, and holiday-early must return for unplayed fixtures, including February and March during the break. One overflow hid the Dashboard checklist.',
    v_tone, v_detail, 'rule', v_n > 0
  ));

  BEGIN
    v_n := 0;
    v_bad := 0;
    v_detail := '';
    IF coalesce(v_phase, '') <> 'between_months' THEN
      v_tone := 'amber';
      v_detail := 'The calendar is not in a break right now, so the break play rule is not due.';
    ELSE
      FOR v_fid, v_month IN
        SELECT f.id, lower(btrim(f.gpsl_month))
        FROM public.competition_fixtures f
        WHERE f.status = 'scheduled'
          AND (v_season IS NULL OR f.season_id = v_season)
          AND lower(btrim(f.gpsl_month)) IN ('february', 'march', 'april', 'may')
        ORDER BY f.id
        LIMIT 40
      LOOP
        v_n := v_n + 1;
        BEGIN
          v_may := public.match_schedule_fixture_may_play(v_fid);
          v_holiday := public.match_schedule_fixture_is_holiday_early(v_fid);
          IF v_month IN ('february', 'march', 'april') AND v_may IS NOT TRUE THEN
            v_bad := v_bad + 1;
            v_detail := 'Fixture ' || v_fid || ' (' || v_month || ') cannot be played in the break.';
          ELSIF v_month = 'may' AND v_may IS TRUE AND v_holiday IS NOT TRUE THEN
            v_bad := v_bad + 1;
            v_detail := 'May fixture ' || v_fid || ' is playable in the break without holiday-early.';
          END IF;
        EXCEPTION WHEN OTHERS THEN
          v_bad := v_bad + 1;
          v_detail := 'Fixture ' || v_fid || ' may-play failed: ' || left(SQLERRM, 80);
        END;
      END LOOP;
      IF v_n = 0 THEN
        v_tone := 'amber';
        v_detail := 'Break is open, but no February, March, April, or May scheduled fixture was found to sample.';
      ELSIF v_bad = 0 THEN
        v_tone := 'green';
        v_detail := v_n || ' break samples: February, March, and April can be played; May stays closed unless holiday-early.';
      ELSE
        v_tone := 'red';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Break play rule failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Stage 3 — Check in & play', 'Break play: February to April open, May closed',
    'During the 17–31 December break, April and earlier months still inside their play window can be arranged and played. May stays closed unless a holiday corridor opens it.',
    v_tone, v_detail, 'rule', coalesce(v_phase, '') = 'between_months' AND v_n > 0
  ));

  BEGIN
    v_n := 0;
    v_bad := 0;
    v_detail := '';
    IF public.admin_sched_health_fn('match_video_due_gpsl_month') THEN
      FOR v_fid, v_ko IN
        SELECT f.id, sch.agreed_kickoff_at
        FROM public.competition_fixtures f
        JOIN public.competition_fixture_schedule sch ON sch.fixture_id = f.id
        WHERE f.status = 'played'
          AND sch.agreed_kickoff_at IS NOT NULL
          AND sch.agreed_kickoff_at >= timestamptz '2026-12-17 00:00+00'
          AND sch.agreed_kickoff_at < timestamptz '2027-01-01 00:00+00'
          AND (v_season IS NULL OR f.season_id = v_season)
        ORDER BY sch.agreed_kickoff_at DESC
        LIMIT 20
      LOOP
        v_n := v_n + 1;
        BEGIN
          IF public.match_video_due_gpsl_month(v_fid) IS DISTINCT FROM 'april' THEN
            v_bad := v_bad + 1;
            v_detail := 'Fixture ' || v_fid || ' was played in the break and is not due in April.';
          END IF;
        EXCEPTION WHEN OTHERS THEN
          v_bad := v_bad + 1;
          v_detail := 'Fixture ' || v_fid || ' video due month failed: ' || left(SQLERRM, 80);
        END;
      END LOOP;
    ELSE
      v_bad := 1;
      v_detail := 'match_video_due_gpsl_month is missing.';
    END IF;
    IF v_bad > 0 THEN
      v_tone := 'red';
    ELSIF v_n = 0 THEN
      v_tone := 'amber';
      v_detail := 'No played match with a break kick-off yet, so the April video and result deadline has not been seen.';
    ELSE
      v_tone := 'green';
      v_detail := v_n || ' matches played in the break use the April video and result deadline.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Break deadline read failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Stage 3 — Check in & play', 'Break kick-off uses the April deadline',
    'A match whose agreed kick-off falls in this break uses April: video and result due 72 hours after the April lock, then the extra 24 hours. A match played before the break keeps its earlier deadline.',
    v_tone, v_detail, 'outcome', v_n > 0
  ));

  BEGIN
    v_play_now := public.match_schedule_play_now_window_minutes();
    IF v_play_now = 20 THEN
      v_tone := 'green';
      v_detail := 'Play now opens a 20-minute ready window from the first press.';
    ELSE
      v_tone := 'red';
      v_detail := 'Play now window is ' || coalesce(v_play_now::text, '?') || ' minutes. Handbook session is 20.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Play now window helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Play now and drops', 'Play now window is 20 minutes',
    'The first Play now press starts a shared 20-minute check-in window. One press only expires with no fine and the original kick-off stays.',
    v_tone, v_detail, 'rule', true
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_play_now_session pn
    WHERE pn.window_ends_at <> pn.window_started_at + interval '20 minutes';
    SELECT count(*) INTO v_bad
    FROM public.competition_fixture_play_now_session pn
    WHERE pn.status IN ('open', 'both_ready')
      AND pn.window_ends_at < now() - interval '10 minutes';
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_play_now_session pn;
    IF v_n > 0 OR v_bad > 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' Play now sessions are not 20 minutes. ' || v_bad || ' sessions are still open after the window ended.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No Play now session has been started yet.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' Play now sessions are 20 minutes, and none are left open after the window.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Play now session read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Play now and drops', 'Play now sessions close on time',
    'An open or both-ready session should not stay open after the 20-minute window. This read does not tick or clear a session.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  v_src := public.admin_sched_health_src('fixture_play_now_press');
  v_ok := v_src <> '' AND (
    position('may_play' IN v_src) > 0
    OR position('within_play_window' IN v_src) > 0
    OR position('play_now_status' IN v_src) > 0
  );
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Play now and drops', 'Play now press is gated',
    'Play now should refuse a fixture that cannot be played yet, including a May fixture during the break.',
    CASE WHEN v_src = '' THEN 'red' WHEN v_ok THEN 'green' ELSE 'amber' END,
    CASE
      WHEN v_src = '' THEN 'fixture_play_now_press is not installed.'
      WHEN v_ok THEN 'Play now press still asks a play-window or status gate.'
      ELSE 'Play now press is installed. The live source does not name may-play or the play window, so the gate is unconfirmed.'
    END,
    'wired', v_src <> ''
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM (
      SELECT u.club_short_name
      FROM public.competition_club_emergency_drop_use u
      WHERE v_season IS NULL OR u.season_id = v_season
      GROUP BY u.club_short_name
      HAVING count(*) > 2
    ) over_allowance;
    SELECT count(*) INTO v_seen
    FROM public.competition_club_emergency_drop_use u
    WHERE v_season IS NULL OR u.season_id = v_season;
    IF v_n > 0 THEN
      v_tone := 'red';
      v_detail := 'A club has used more than 2 emergency drops this season.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No emergency drop has been used this season.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' emergency drops this season, none over the allowance of 2.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Emergency drop read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Play now and drops', 'Emergency drop allowance is 2 a season',
    'Emergency drop is inside 24 hours of kick-off. Two per season. None left means 3–0 and a fine. Not on catch-up.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    v_n := 0;
    v_seen := 0;
    FOR v_fid IN
      SELECT u.fixture_id
      FROM public.competition_club_month_reschedule_use u
      WHERE v_season IS NULL OR u.season_id = v_season
    LOOP
      v_seen := v_seen + 1;
      BEGIN
        IF public.match_schedule_fixture_is_catch_up(v_fid) THEN
          v_n := v_n + 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        v_n := v_n + 1;
      END;
    END LOOP;
    IF v_n > 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' voluntary drops were used on a catch-up fixture, or catch-up could not be read.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No voluntary drop has been used this season.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' voluntary drops this season, none on catch-up.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'Voluntary drop catch-up check could not finish: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Play now and drops', 'Voluntary drop is not used on catch-up',
    'Voluntary drop is at least 24 hours before kick-off, once per GPSL month, and not on catch-up.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_mutual_override o
    WHERE o.status = 'pending'
      AND o.expires_at < now();
    SELECT count(*) INTO v_bad
    FROM public.competition_fixture_mutual_override o
    WHERE o.expires_at > o.created_at + interval '25 hours'
       OR o.expires_at < o.created_at + interval '23 hours';
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_mutual_override o;
    IF v_n > 0 OR v_bad > 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' mutual overrides are still pending after expiry. ' || v_bad || ' do not expire about 24 hours after the request.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No mutual Play now or new-time request yet.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' mutual overrides expire about 24 hours after the request, and none are stuck pending.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Mutual override read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Play now and drops', 'Mutual override expires in 24 hours',
    'Either club can ask to play now or pick a new time. Both must confirm in Inbox. The request expires in 24 hours.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  -- -------------------------------------------------------------------------
  -- Fines and strikes
  -- -------------------------------------------------------------------------
  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_no_show_events e
    JOIN public.competition_fixtures f ON f.id = e.fixture_id
    WHERE (v_season IS NULL OR f.season_id = v_season)
      AND e.created_at >= now() - interval '30 days'
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_fine_applied a
        WHERE a.fixture_id = e.fixture_id
          AND a.club_short_name = e.club_short_name
          AND a.direction = 'fine'
          AND a.tariff_code IN (
            'match_strike', 'match_no_show_1', 'match_no_show_2', 'match_no_show_3',
            'match_agreed_no_show', 'match_noshow_fine'
          )
      );
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_no_show_events e
    JOIN public.competition_fixtures f ON f.id = e.fixture_id
    WHERE (v_season IS NULL OR f.season_id = v_season)
      AND e.created_at >= now() - interval '30 days';
    IF v_n > 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' no-show events in the last 30 days have no matching fine.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No no-show event in the last 30 days.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' recent no-show events have a matching fine.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'No-show fine read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Fines and strikes', 'Missed check-in writes a strike fine',
    'Only one club checks in: that club takes a strike, ₿500k. Both miss: each takes a strike. This read does not post a fine.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    v_n := 0;
    v_bad := 0;
    IF public.admin_sched_health_fn('match_schedule_fixture_strike_count') THEN
      FOR v_fid IN
        SELECT f.id
        FROM public.competition_fixtures f
        WHERE f.status = 'scheduled'
          AND coalesce(f.is_forfeit, false) = false
          AND (v_season IS NULL OR f.season_id = v_season)
        ORDER BY f.id DESC
        LIMIT 80
      LOOP
        BEGIN
          IF public.match_schedule_fixture_strike_count(v_fid, (
               SELECT home_club_short_name FROM public.competition_fixtures WHERE id = v_fid
             )) >= 3
             OR public.match_schedule_fixture_strike_count(v_fid, (
               SELECT away_club_short_name FROM public.competition_fixtures WHERE id = v_fid
             )) >= 3 THEN
            v_bad := v_bad + 1;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          v_n := v_n + 1;
        END;
      END LOOP;
    ELSE
      v_tone := 'red';
      v_detail := 'match_schedule_fixture_strike_count is missing.';
    END IF;
    IF v_detail = '' THEN
      SELECT count(*) INTO v_seen
      FROM public.competition_fine_applied a
      WHERE a.tariff_code = 'match_strike_fixture_third'
        AND (v_season IS NULL OR a.season_id = v_season);
      IF v_bad > 0 THEN
        v_tone := 'red';
        v_detail := v_bad || ' open fixtures already have 3 strikes and are not forfeited.';
      ELSIF v_seen = 0 THEN
        v_tone := 'amber';
        v_detail := 'No third-strike forfeit has been applied this season.';
      ELSE
        v_tone := 'green';
        v_detail := v_seen || ' third-strike forfeits this season. No open fixture is sitting on 3 strikes.';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Third-strike read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Fines and strikes', 'Third fixture strike forfeits the match',
    'Strikes on one fixture add up. The 3rd forfeits the match and adds ₿1m.',
    v_tone, v_detail, 'outcome', coalesce(v_seen, 0) > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_owner_season_strikes s
    WHERE (v_season IS NULL OR s.season_id = v_season)
      AND s.strike_count >= 5;
    SELECT count(*) INTO v_seen
    FROM public.competition_fine_applied a
    WHERE a.tariff_code = 'match_strike_season_fifth'
      AND (v_season IS NULL OR a.season_id = v_season);
    IF v_n = 0 THEN
      v_tone := 'amber';
      v_detail := 'No owner has reached 5 season strikes yet.';
    ELSIF v_seen = 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' owners have 5 or more season strikes, and no every-5th fine is recorded.';
    ELSE
      v_tone := 'green';
      v_detail := v_n || ' owners are on 5 or more season strikes. ' || v_seen || ' every-5th fines are recorded.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Season strike read failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Fines and strikes', 'Every 5th season strike adds ₿1m',
    'Every strike is ₿500k. Every 5th, 10th, 15th season strike adds another ₿1m.',
    v_tone, v_detail, 'outcome', v_n > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_proposal_strikes s
    JOIN public.competition_fixtures f ON f.id = s.fixture_id
    WHERE v_season IS NULL OR f.season_id = v_season;
    IF v_due_month IS NULL THEN
      v_tone := CASE WHEN public.admin_sched_health_fn('competition_enforce_scheduling_arrangement_fines') THEN 'amber' ELSE 'red' END;
      v_detail := 'No GPSL month has locked yet, so no-proposal strikes are not due.';
    ELSIF (v_stamps -> ('scheduling_arrangement_fines:' || v_due_month) ->> 'ok') = 'true' THEN
      v_tone := 'green';
      v_detail := 'Arrangement fines ran for ' || v_due_month || '. ' || v_n || ' no-proposal strikes are stored.';
    ELSIF public.admin_sched_health_fn('competition_enforce_scheduling_arrangement_fines') THEN
      v_tone := 'amber';
      v_detail := 'Arrangement fine call is installed. No successful stamp for ' || v_due_month || '.';
    ELSE
      v_tone := 'red';
      v_detail := 'Arrangement fine call is missing.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'No-proposal strike read failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Fines and strikes', 'No-proposal strike at month lock',
    'If nobody has proposed by the end of the play month, both clubs take a no-proposal strike, and each later lock is another until someone proposes.',
    v_tone, v_detail, 'outcome', v_due_month IS NOT NULL
  ));

  BEGIN
    IF v_due_month IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No GPSL month has locked yet, so month-lock reply and check-in fines are not due.';
    ELSIF (v_stamps -> ('scheduling_response_fines:' || v_due_month) ->> 'ok') = 'true'
      AND (v_stamps -> ('scheduling_checkin_fines:' || v_due_month) ->> 'ok') = 'true' THEN
      v_tone := 'green';
      v_detail := 'Reply and check-in fine jobs succeeded for ' || v_due_month || '.';
    ELSE
      v_tone := 'amber';
      v_detail := 'Last locked month is ' || v_due_month
        || '. Reply stamp ok=' || coalesce(v_stamps -> ('scheduling_response_fines:' || v_due_month) ->> 'ok', 'none')
        || ', check-in stamp ok=' || coalesce(v_stamps -> ('scheduling_checkin_fines:' || v_due_month) ->> 'ok', 'none') || '.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'Month-lock fine stamps could not be read: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Fines and strikes', 'Month-lock reply and check-in fines',
    'The existing mechanism health already watches these clocks. This tab repeats the last locked month so the scheduling journey stays in one place.',
    v_tone, v_detail, 'outcome', v_due_month IS NOT NULL
  ));

  BEGIN
    v_ok := public.admin_sched_health_fn('fixture_is_manual_black_box')
      AND public.admin_sched_health_fn('competition_enforce_manual_black_box_forfeits');
    IF v_due_month IS NOT NULL
       AND (v_stamps -> ('manual_black_box_forfeits:' || v_due_month) ->> 'ok') = 'true' THEN
      v_tone := 'green';
      v_detail := 'Manual black-box forfeits ran for ' || v_due_month || '.';
    ELSIF v_ok THEN
      v_tone := 'amber';
      v_detail := 'Black-box helpers are installed. No successful stamp for the last locked month.';
    ELSE
      v_tone := 'red';
      v_detail := 'A black-box helper is missing.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Black-box read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Fines and strikes', 'Manual black box at month lock',
    'If both clubs switch GPSL match system off, they arrange off-site. Still unplayed at month lock is a mutual forfeit and ₿2.5m each.',
    v_tone, v_detail, 'outcome', v_due_month IS NOT NULL
  ));

  -- -------------------------------------------------------------------------
  -- Inbox
  -- -------------------------------------------------------------------------
  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_inbox i
    WHERE i.message_type IN (
      'match_time_proposed', 'match_time_countered', 'match_time_accepted',
      'match_checkin_open', 'match_mutual_override_requested', 'match_response_deadline_warning'
    )
      AND i.created_at >= now() - interval '21 days';
    IF v_n = 0 THEN
      v_tone := 'amber';
      v_detail := 'No scheduling inbox row in the last 21 days.';
    ELSE
      v_tone := 'green';
      v_detail := v_n || ' scheduling inbox rows in the last 21 days.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Inbox read failed: ' || left(SQLERRM, 140);
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Inbox', 'Scheduling inbox types are being written',
    'Proposed, countered, agreed, check-in open, mutual override, and reply warnings should appear in the club inbox.',
    v_tone, v_detail, 'outcome', v_n > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.agreed_kickoff_at IS NOT NULL
      AND f.status = 'scheduled'
      AND public.match_schedule_checkin_opens_at(sch.agreed_kickoff_at) <= now()
      AND sch.agreed_kickoff_at + interval '10 minutes' >= now() - interval '2 days'
      AND (v_season IS NULL OR f.season_id = v_season)
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_inbox i
        WHERE i.fixture_id = sch.fixture_id
          AND i.message_type = 'match_checkin_open'
      );
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.agreed_kickoff_at IS NOT NULL
      AND public.match_schedule_checkin_opens_at(sch.agreed_kickoff_at) <= now()
      AND sch.agreed_kickoff_at >= now() - interval '2 days'
      AND (v_season IS NULL OR f.season_id = v_season);
    IF v_n > 0 THEN
      v_tone := 'red';
      v_detail := v_n || ' fixtures whose check-in opened in the last 2 days have no check-in-open inbox row.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No check-in window has opened in the last 2 days.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' recent check-in openings have an inbox row.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Check-in inbox read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Inbox', 'Check-in open writes an inbox note',
    'When check-in opens, both clubs get an inbox note. The notice clock runs every minute.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  -- -------------------------------------------------------------------------
  -- Discord
  -- -------------------------------------------------------------------------
  BEGIN
    SELECT count(*) INTO v_n
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND c."ShortName" IS DISTINCT FROM 'FOREIGN'
      AND NOT EXISTS (
        SELECT 1
        FROM public.gpsl_owner_registry r
        WHERE r.owner_id = c.owner_id
          AND nullif(btrim(coalesce(r.discord_user_id, '')), '') ~ '^[0-9]{15,22}$'
      );
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'amber' END;
    v_detail := CASE
      WHEN v_n = 0 THEN 'Every owned club has a Discord user id, so a DM can be queued.'
      ELSE v_n || ' owned clubs have no Discord user id. Inbox still sends. The DM is skipped.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'Discord id read failed: ' || left(SQLERRM, 140);
    v_n := 1;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Discord', 'Owned clubs have a Discord id',
    'A scheduling DM needs the owner’s Discord user id. Without it the inbox still arrives and the DM is skipped.',
    v_tone, v_detail, 'rule', true
  ));

  v_src := public.admin_sched_health_src('owner_inbox_send');
  v_ok := position('gpsl_discord_dm_owner' IN v_src) > 0
    AND position('match_time_proposed' IN v_src) > 0
    AND position('match_checkin_open' IN v_src) > 0;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Discord', 'Scheduling inbox also queues a DM',
    'Proposed, countered, agreed, check-in open, mutual override, fines, and no-show notes should DM the owner from the inbox send.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Inbox send still queues a Discord DM for scheduling types.' ELSE 'Inbox send does not queue scheduling DMs.' END,
    'wired', v_src <> ''
  ));

  BEGIN
    SELECT count(*) INTO v_seen
    FROM public.competition_inbox i
    WHERE i.message_type IN (
      'match_time_proposed', 'match_time_countered', 'match_time_accepted', 'match_checkin_open'
    )
      AND i.created_at >= now() - interval '14 days'
      AND i.dedupe_key IS NOT NULL;
    SELECT count(*) INTO v_n
    FROM public.competition_inbox i
    WHERE i.message_type IN (
      'match_time_proposed', 'match_time_countered', 'match_time_accepted', 'match_checkin_open'
    )
      AND i.created_at >= now() - interval '14 days'
      AND i.dedupe_key IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.gpsl_discord_feed_queue q
        WHERE q.dedupe_key = 'dm:' || i.dedupe_key
           OR q.dedupe_key = 'dm:inbox:' || i.id::text
      );
    SELECT count(*) INTO v_bad
    FROM public.gpsl_discord_feed_queue q
    WHERE q.event_type = 'owner_dm'
      AND q.created_at >= now() - interval '14 days'
      AND q.status = 'error';
    IF v_bad > 0 THEN
      v_tone := 'red';
      v_detail := v_bad || ' owner DMs failed in the last 14 days. ' || v_n || ' recent scheduling inbox rows have no DM queue row.';
    ELSIF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No scheduling inbox row with a dedupe key in the last 14 days, so DM delivery is not seen yet.';
    ELSIF v_n > 0 THEN
      v_tone := 'amber';
      v_detail := v_n || ' of ' || v_seen || ' recent scheduling inbox rows have no DM queue row. Missing Discord ids skip the DM.';
    ELSE
      SELECT count(*) INTO v_bad
      FROM public.competition_inbox i
      JOIN public.gpsl_discord_feed_queue q
        ON q.dedupe_key = 'dm:' || i.dedupe_key
      WHERE i.message_type IN (
        'match_time_proposed', 'match_time_countered', 'match_time_accepted', 'match_checkin_open'
      )
        AND i.created_at >= now() - interval '14 days'
        AND q.status = 'posted';
      IF v_bad = 0 THEN
        v_tone := 'amber';
        v_detail := v_seen || ' scheduling DMs were queued. None are marked posted yet.';
      ELSE
        v_tone := 'green';
        v_detail := v_bad || ' scheduling DMs were posted in the last 14 days.';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'DM queue read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Discord', 'Scheduling DMs reach the feed queue',
    'A queued DM is not proof Discord delivered it. Posted is green. Queued but not posted, or skipped for a missing id, stays amber. A feed error is red.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    SELECT count(*) INTO v_seen
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.status = 'agreed'
      AND sch.agreed_kickoff_at IS NOT NULL
      AND sch.updated_at >= now() - interval '21 days'
      AND (v_season IS NULL OR f.season_id = v_season);
    SELECT count(*) INTO v_n
    FROM public.competition_fixture_schedule sch
    JOIN public.competition_fixtures f ON f.id = sch.fixture_id
    WHERE sch.status = 'agreed'
      AND sch.agreed_kickoff_at IS NOT NULL
      AND sch.updated_at >= now() - interval '21 days'
      AND f.status = 'scheduled'
      AND (v_season IS NULL OR f.season_id = v_season)
      AND NOT EXISTS (
        SELECT 1
        FROM public.gpsl_discord_feed_queue q
        WHERE q.dedupe_key LIKE 'scheduled:club:' || sch.fixture_id::text || ':%'
      );
    IF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No kick-off agreed in the last 21 days, so the scheduled-channel post is not seen yet.';
    ELSIF v_n > 0 THEN
      v_tone := 'amber';
      v_detail := v_n || ' recently agreed open fixtures have no scheduled-channel queue row.';
    ELSE
      v_tone := 'green';
      v_detail := v_seen || ' recently agreed fixtures have a scheduled-channel queue row.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'Scheduled-channel read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '2', 'Discord', 'Agreed kick-off posts to the scheduled channel',
    'When both clubs agree a time, the scheduled channel should get a post. A missing queue row stays amber because older posts may have used another key.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    SELECT count(*) INTO v_seen
    FROM public.competition_inbox i
    WHERE i.message_type = 'match_checkin_open'
      AND i.created_at >= now() - interval '14 days';
    SELECT count(*) INTO v_n
    FROM public.competition_inbox i
    WHERE i.message_type = 'match_checkin_open'
      AND i.created_at >= now() - interval '14 days'
      AND i.fixture_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.gpsl_discord_feed_queue q
        WHERE q.dedupe_key = 'scheduled:checkin:' || i.fixture_id::text
      );
    IF v_seen = 0 THEN
      v_tone := 'amber';
      v_detail := 'No check-in-open inbox row in the last 14 days.';
    ELSIF v_n > 0 THEN
      v_tone := 'amber';
      v_detail := v_n || ' recent check-in-open notes have no scheduled-channel queue row.';
    ELSE
      v_tone := 'green';
      v_detail := 'Recent check-in-open notes have a scheduled-channel queue row.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'Check-in channel read failed: ' || left(SQLERRM, 140);
    v_seen := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Discord', 'Check-in open posts to the scheduled channel',
    'Check-in open posts to the scheduled channel and tags both owners. Delivery stays amber until a posted queue row exists.',
    v_tone, v_detail, 'outcome', v_seen > 0
  ));

  BEGIN
    SELECT count(*) INTO v_n
    FROM public.gpsl_discord_feed_queue q
    WHERE q.created_at >= now() - interval '14 days'
      AND q.status = 'error'
      AND (
        q.event_type IN ('owner_dm', 'scheduled')
        OR q.dedupe_key LIKE 'scheduled:%'
        OR q.dedupe_key LIKE 'dm:%'
      );
    v_tone := CASE WHEN v_n = 0 THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_n = 0 THEN 'No scheduling Discord queue row is in error in the last 14 days.'
      ELSE v_n || ' scheduling Discord queue rows are in error.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'Discord error read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Discord', 'Scheduling Discord queue has no errors',
    'A feed error means the channel post or DM did not leave the queue.',
    v_tone, v_detail, 'outcome', true
  ));

  -- -------------------------------------------------------------------------
  -- Clocks and other journey gates
  -- -------------------------------------------------------------------------
  IF v_cron_error IS NOT NULL THEN
    v_tone := 'amber';
    v_detail := 'The schedule list could not be read. ' || left(v_cron_error, 140);
  ELSIF v_jobs -> 'gpsl-match-checkin-notices' IS NULL THEN
    v_tone := 'red';
    v_detail := 'No schedule named gpsl-match-checkin-notices.';
  ELSIF coalesce((v_jobs -> 'gpsl-match-checkin-notices' ->> 'active')::boolean, false) IS NOT TRUE THEN
    v_tone := 'red';
    v_detail := 'Check-in notices clock is switched off.';
  ELSIF (v_jobs -> 'gpsl-match-checkin-notices' ->> 'status') = 'succeeded'
    AND (v_jobs -> 'gpsl-match-checkin-notices' ->> 'start_time')::timestamptz >= now() - interval '5 minutes' THEN
    v_tone := 'green';
    v_detail := 'Check-in notices last succeeded within 5 minutes.';
  ELSE
    v_tone := 'amber';
    v_detail := 'Check-in notices clock is on. Last status '
      || coalesce(v_jobs -> 'gpsl-match-checkin-notices' ->> 'status', 'unknown') || '.';
  END IF;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Clocks', 'Check-in notices clock',
    'Every minute, due check-in openings write the inbox note and the scheduled-channel post.',
    v_tone, v_detail, 'wired', true
  ));

  IF v_cron_error IS NOT NULL THEN
    v_tone := 'amber';
    v_detail := 'The schedule list could not be read.';
  ELSIF v_jobs -> 'gpsl-checkin-close' IS NULL THEN
    v_tone := 'red';
    v_detail := 'No schedule named gpsl-checkin-close.';
  ELSIF coalesce((v_jobs -> 'gpsl-checkin-close' ->> 'active')::boolean, false) IS NOT TRUE THEN
    v_tone := 'red';
    v_detail := 'Closed check-in clock is switched off.';
  ELSIF (v_jobs -> 'gpsl-checkin-close' ->> 'status') = 'succeeded'
    AND (v_jobs -> 'gpsl-checkin-close' ->> 'start_time')::timestamptz >= now() - interval '15 minutes' THEN
    v_tone := 'green';
    v_detail := 'Closed check-in processor last succeeded within 15 minutes.';
  ELSE
    v_tone := 'amber';
    v_detail := 'Closed check-in clock is on. Last status '
      || coalesce(v_jobs -> 'gpsl-checkin-close' ->> 'status', 'unknown') || '.';
  END IF;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Clocks', 'Closed check-in processor',
    'After the window closes, missed check-in is recorded. This read does not run that processor.',
    v_tone, v_detail, 'wired', true
  ));

  IF v_cron_error IS NOT NULL THEN
    v_tone := 'amber';
    v_detail := 'The schedule list could not be read.';
  ELSIF v_jobs -> 'gpsl-holiday-ko-guard' IS NULL THEN
    v_tone := 'amber';
    v_detail := 'No schedule named gpsl-holiday-ko-guard.';
  ELSIF coalesce((v_jobs -> 'gpsl-holiday-ko-guard' ->> 'active')::boolean, false) IS NOT TRUE THEN
    v_tone := 'red';
    v_detail := 'Holiday kick-off guard is switched off.';
  ELSIF (v_jobs -> 'gpsl-holiday-ko-guard' ->> 'status') = 'succeeded'
    AND (v_jobs -> 'gpsl-holiday-ko-guard' ->> 'start_time')::timestamptz >= now() - interval '40 minutes' THEN
    v_tone := 'green';
    v_detail := 'Holiday kick-off guard last succeeded within 40 minutes.';
  ELSE
    v_tone := 'amber';
    v_detail := 'Holiday kick-off guard is on. Last status '
      || coalesce(v_jobs -> 'gpsl-holiday-ko-guard' ->> 'status', 'unknown') || '.';
  END IF;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '1', 'Clocks', 'Holiday kick-off guard',
    'A holiday that covers an agreed kick-off day can clear that time so the clubs rearrange.',
    v_tone, v_detail, 'wired', true
  ));

  IF v_cron_error IS NOT NULL THEN
    v_tone := 'amber';
    v_detail := 'The schedule list could not be read.';
  ELSIF v_jobs -> 'gpsl-vacant-walkovers' IS NULL THEN
    v_tone := 'red';
    v_detail := 'No schedule named gpsl-vacant-walkovers.';
  ELSIF (v_jobs -> 'gpsl-vacant-walkovers' ->> 'status') = 'succeeded'
    AND (v_jobs -> 'gpsl-vacant-walkovers' ->> 'start_time')::timestamptz >= now() - interval '20 minutes' THEN
    v_tone := 'green';
    v_detail := 'Vacant walkovers last succeeded within 20 minutes.';
  ELSE
    v_tone := 'amber';
    v_detail := 'Vacant walkover clock last status '
      || coalesce(v_jobs -> 'gpsl-vacant-walkovers' ->> 'status', 'unknown') || '.';
  END IF;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Clocks', 'Vacant club walkovers',
    'A vacant club in the fixture is still a walkover. A holiday does not stop that.',
    v_tone, v_detail, 'wired', true
  ));

  v_ok := public.admin_sched_health_fn('gpsl_owner_ready_lock_reason')
    AND public.admin_sched_health_fn('gpsl_owner_ready_gate_active');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Other gates', 'Ready for August lock',
    'From GPSL August, an incomplete Ready for August checklist blocks check-in. Propose and reply still work. Missed check-in still counts as a no-show.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Ready for August lock helpers are installed.' ELSE 'A Ready for August lock helper is missing.' END,
    'wired', true
  ));

  v_ok := public.admin_sched_health_fn('fixture_is_discipline_delayed');
  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fixtures f
    WHERE coalesce(f.discipline_delayed, false)
      AND (v_season IS NULL OR f.season_id = v_season);
  EXCEPTION WHEN OTHERS THEN
    v_n := 0;
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '3', 'Other gates', 'Discipline delay',
    'An admin can delay discipline on a fixture. The helper must be installed so check-in and month-end jobs can see the delay.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE
      WHEN NOT v_ok THEN 'fixture_is_discipline_delayed is missing.'
      WHEN v_n = 0 THEN 'Discipline delay is installed. No fixture is delayed right now.'
      ELSE v_n || ' fixtures are discipline-delayed.'
    END,
    'wired', true
  ));

  v_ok := public.admin_sched_health_fn('match_schedule_fixture_deadlines')
    AND public.admin_sched_health_fn('dashboard_matchday_checklist')
    AND public.admin_sched_health_fn('owner_upcoming_arrangements');
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Other gates', 'Dashboard checklist and deadlines',
    'The Dashboard Matchday checklist and Arrange now list read the same play-window helpers. They must stay installed.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Checklist, arrangements, and deadline helpers are installed.' ELSE 'A Dashboard scheduling helper is missing.' END,
    'wired', true
  ));

  BEGIN
    v_fid := NULL;
    SELECT f.id INTO v_fid
    FROM public.competition_fixtures f
    WHERE f.status = 'scheduled'
      AND (v_season IS NULL OR f.season_id = v_season)
    ORDER BY f.id
    LIMIT 1;
    IF v_fid IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No scheduled fixture to sample the Dashboard helpers.';
    ELSE
      BEGIN
        PERFORM public.match_schedule_fixture_deadlines(v_fid);
        v_tone := 'green';
        v_detail := 'Deadline helper returned for fixture ' || v_fid || '.';
      EXCEPTION WHEN OTHERS THEN
        v_tone := 'red';
        v_detail := 'Deadline helper failed for fixture ' || v_fid || ': ' || left(SQLERRM, 120);
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Dashboard helper sample failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.admin_sched_health_row(
    '0', 'Other gates', 'Deadline helper returns for a live fixture',
    'A stack overflow in the deadline or play-window helpers hides the Dashboard checklist. This samples one scheduled fixture.',
    v_tone, v_detail, 'rule', v_fid IS NOT NULL
  ));

  RETURN jsonb_build_object(
    'ok', true,
    'checked_at', now(),
    'season_id', v_season,
    'season_label', v_label,
    'season_status', v_status,
    'calendar_phase', v_phase,
    'active_gpsl_month', v_active,
    'next_gpsl_month', v_next,
    'due_month', v_due_month,
    'checks', v_checks
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_match_scheduling_health() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_match_scheduling_health() TO anon, authenticated;

COMMENT ON FUNCTION public.admin_match_scheduling_health() IS
  'Read-only match scheduling health for handbook stages 1 to 3. No login required. Does not propose, check in, fine, or send Discord.';

NOTIFY pgrst, 'reload schema';

SELECT public.admin_match_scheduling_health();
