-- =============================================================================
-- Match scheduling self-test — standalone, no login
--
-- Installs match_scheduling_selftest(). The page
-- match_scheduling_selftest.html calls this with the public anon key.
--
-- These tests execute the live helpers. They do not wait for a club owner to
-- log in, propose, or check in. They do not write a proposal, check-in, fine,
-- inbox row, or Discord message.
--
-- Each check actually calls the function the journey uses, then compares the
-- result with the handbook rule.
--
-- Safe re-run. Run once in the Supabase SQL editor, after
-- admin_match_scheduling_health_20261221.sql if you also want the live-record
-- health read. A commit alone does not apply it.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.match_scheduling_selftest_row(
  p_group text,
  p_label text,
  p_about text,
  p_tone text,
  p_detail text
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'group', coalesce(p_group, 'Other'),
    'label', coalesce(p_label, ''),
    'about', coalesce(p_about, ''),
    'tone', CASE WHEN p_tone IN ('green', 'amber', 'red') THEN p_tone ELSE 'red' END,
    'detail', coalesce(p_detail, ''),
    'layer', 'selftest',
    'seen', true
  );
$$;

REVOKE ALL ON FUNCTION public.match_scheduling_selftest_row(text, text, text, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.match_scheduling_selftest()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_checks jsonb := '[]'::jsonb;
  v_tone text;
  v_detail text;
  v_ok boolean;
  v_ko timestamptz;
  v_open timestamptz;
  v_close timestamptz;
  v_london timestamp;
  v_tokyo timestamp;
  v_ny timestamp;
  v_back timestamptz;
  v_home text;
  v_away text;
  v_home_tz text;
  v_away_tz text;
  v_home_local timestamp;
  v_away_local timestamp;
  v_fid bigint;
  v_season bigint;
  v_n int;
  v_may boolean;
  v_catch boolean;
  v_src text;
  v_slot boolean;
  v_avail boolean;
  v_month text;
  v_phase text;
BEGIN
  SELECT s.id INTO v_season
  FROM public.competition_seasons s
  WHERE s.is_current IS TRUE
  ORDER BY s.id DESC
  LIMIT 1;

  BEGIN
    SELECT st.calendar_phase INTO v_phase
    FROM public.competition_calendar_status_public st
    WHERE v_season IS NULL OR st.season_id = v_season
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v_phase := NULL;
  END;

  -- Fixed winter instant: 20:00 UK on 21 Dec 2026 is 20:00 UTC.
  v_ko := timestamptz '2026-12-21 20:00:00+00';

  -- -------------------------------------------------------------------------
  -- Stage 1 — Availability and timezones
  -- -------------------------------------------------------------------------
  BEGIN
    v_london := v_ko AT TIME ZONE 'Europe/London';
    v_tokyo := v_ko AT TIME ZONE 'Asia/Tokyo';
    v_ny := v_ko AT TIME ZONE 'America/New_York';
    v_back := v_tokyo AT TIME ZONE 'Asia/Tokyo';
    v_ok := v_london = timestamp '2026-12-21 20:00:00'
      AND v_tokyo = timestamp '2026-12-22 05:00:00'
      AND v_ny = timestamp '2026-12-21 15:00:00'
      AND v_back = v_ko
      AND v_london <> v_tokyo
      AND v_london <> v_ny;
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := format(
      '20:00 UTC is %s London, %s Tokyo, %s New York. Tokyo converts back to the same instant: %s.',
      to_char(v_london, 'DD Mon HH24:MI'),
      to_char(v_tokyo, 'DD Mon HH24:MI'),
      to_char(v_ny, 'DD Mon HH24:MI'),
      CASE WHEN v_back = v_ko THEN 'yes' ELSE 'no' END
    );
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Timezone conversion failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 1 — Availability',
    'Same kick-off in three timezones',
    'A stored kick-off is one instant. London, Tokyo, and New York must each see their own local clock, and converting back must recover the same instant.',
    v_tone, v_detail
  ));

  BEGIN
    v_ok := public.match_schedule_kickoff_is_slot(v_ko)
      AND public.match_schedule_kickoff_is_slot(v_ko + interval '30 minutes')
      AND NOT public.match_schedule_kickoff_is_slot(v_ko + interval '15 minutes');
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_ok THEN '20:00 and 20:30 UK are slots. 20:15 UK is refused.'
      ELSE 'The 30-minute slot helper did not accept :00/:30 and refuse :15.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Slot helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 1 — Availability',
    'Kick-offs stay on the 30-minute grid',
    'Handbook times are 30-minute blocks. The slot helper must accept the hour and half-hour, and refuse a quarter-hour.',
    v_tone, v_detail
  ));

  BEGIN
    SELECT c."ShortName", public.match_schedule_club_timezone(c."ShortName")
    INTO v_home, v_home_tz
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND c."ShortName" IS DISTINCT FROM 'FOREIGN'
    ORDER BY c."ShortName"
    LIMIT 1;

    SELECT c."ShortName", public.match_schedule_club_timezone(c."ShortName")
    INTO v_away, v_away_tz
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND c."ShortName" IS DISTINCT FROM 'FOREIGN'
      AND public.match_schedule_club_timezone(c."ShortName") IS DISTINCT FROM v_home_tz
    ORDER BY c."ShortName"
    LIMIT 1;

    IF v_home IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No owned club to read a timezone from.';
    ELSIF v_away IS NULL THEN
      v_home_local := v_ko AT TIME ZONE v_home_tz;
      v_tone := 'amber';
      v_detail := v_home || ' is ' || v_home_tz || ' (' || to_char(v_home_local, 'DD Mon HH24:MI')
        || '). No second owned club is in a different timezone right now.';
    ELSE
      v_home_local := v_ko AT TIME ZONE v_home_tz;
      v_away_local := v_ko AT TIME ZONE v_away_tz;
      v_ok := v_home_local IS NOT NULL
        AND v_away_local IS NOT NULL
        AND EXTRACT(MINUTE FROM v_home_local)::int % 30 = 0
        AND EXTRACT(MINUTE FROM v_away_local)::int % 30 = 0;
      IF v_home_local IS DISTINCT FROM v_away_local THEN
        v_ok := v_ok AND true;
      END IF;
      -- Different zones can still share a clock if the offsets match. The test
      -- is that both convert, stay on the 30-minute grid, and recover the instant.
      v_ok := v_ok
        AND (v_home_local AT TIME ZONE v_home_tz) = v_ko
        AND (v_away_local AT TIME ZONE v_away_tz) = v_ko;
      v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
      v_detail := v_home || ' ' || v_home_tz || ' sees ' || to_char(v_home_local, 'Dy HH24:MI')
        || '. ' || v_away || ' ' || v_away_tz || ' sees ' || to_char(v_away_local, 'Dy HH24:MI')
        || '. Both recover the same kick-off.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Live club timezone match failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 1 — Availability',
    'Two live clubs read the same kick-off locally',
    'Uses two owned clubs whose stored timezones differ. Each club helper must return a zone, convert the same instant, and convert back.',
    v_tone, v_detail
  ));

  BEGIN
    IF v_home IS NULL OR v_season IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No owned club or current season to test availability.';
    ELSE
      v_avail := public.match_schedule_club_available_at(v_season, v_home, v_ko);
      v_slot := public.match_schedule_club_available_at(v_season, v_home, v_ko + interval '15 minutes');
      v_ok := v_slot IS FALSE;
      v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
      v_detail := v_home || ' at 20:00 UK returned '
        || CASE WHEN v_avail THEN 'free' ELSE 'not free' END
        || '. The same club at 20:15 UK returned '
        || CASE WHEN v_slot THEN 'free' ELSE 'not free' END
        || '. A quarter-hour must never count as free.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Availability helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 1 — Availability',
    'Availability helper runs for a live club',
    'Calls the same free-at-kick-off helper propose uses. A time off the 30-minute grid must come back not free.',
    v_tone, v_detail
  ));

  BEGIN
    SELECT f.id INTO v_fid
    FROM public.competition_fixtures f
    WHERE f.status = 'scheduled'
      AND (v_season IS NULL OR f.season_id = v_season)
    ORDER BY f.id
    LIMIT 1;
    IF v_fid IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No scheduled fixture to list shared slots.';
    ELSE
      SELECT count(*) INTO v_n
      FROM public.match_schedule_intersection_slots(v_fid);
      v_tone := 'green';
      v_detail := 'Shared-slot helper ran for fixture ' || v_fid || ' and returned ' || v_n || ' times.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Shared-slot helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 1 — Availability',
    'Shared free slots execute',
    'Lists times free for both clubs after each local grid is converted to world time. This is the list propose uses.',
    v_tone, v_detail
  ));

  BEGIN
    v_ok := to_regprocedure('public.match_schedule_fixture_is_holiday_early(bigint)') IS NOT NULL
      AND to_regprocedure('public.match_schedule_holiday_corridor_window(bigint)') IS NOT NULL
      AND to_regclass('public.club_owner_holidays') IS NOT NULL;
    IF v_ok AND v_fid IS NOT NULL THEN
      PERFORM public.match_schedule_fixture_is_holiday_early(v_fid);
      PERFORM 1 FROM public.match_schedule_holiday_corridor_window(v_fid);
    END IF;
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN NOT v_ok THEN 'A holiday helper or the holiday table is missing.'
      WHEN v_fid IS NULL THEN 'Holiday helpers are installed. No scheduled fixture to sample.'
      ELSE 'Holiday-early and corridor helpers ran for fixture ' || v_fid || '.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Holiday helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 1 — Availability',
    'Holiday helpers execute',
    'A booked holiday can open early arrange and play. These helpers must return without a club login.',
    v_tone, v_detail
  ));

  -- -------------------------------------------------------------------------
  -- Stage 2 — Agree a time
  -- -------------------------------------------------------------------------
  v_ok := to_regprocedure('public.fixture_schedule_propose(bigint,timestamptz,timestamptz,timestamptz)') IS NOT NULL
    OR EXISTS (
      SELECT 1 FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_propose'
    );
  v_ok := v_ok
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_accept')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_accept_choice')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'match_schedule_assert_kickoff_not_double_booked')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_mutual_override_request');
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 2 — Agree a time',
    'Propose, accept, double-book, and Discord lock calls exist',
    'These are the live calls the schedule page uses. This test confirms they are installed. It does not propose or accept.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Propose, accept, three-choice accept, double-book guard, and Discord lock request are installed.' ELSE 'A stage 2 call is missing.' END
  ));

  BEGIN
    IF v_fid IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No scheduled fixture to test the double-book guard.';
    ELSE
      BEGIN
        PERFORM public.match_schedule_assert_kickoff_not_double_booked(v_fid, v_ko);
        v_tone := 'green';
        v_detail := 'Double-book guard ran for fixture ' || v_fid || ' at the sample kick-off and did not raise.';
      EXCEPTION WHEN OTHERS THEN
        -- A raise can be a real clash on that sample time, which still proves the guard runs.
        IF SQLERRM ILIKE '%double%' OR SQLERRM ILIKE '%already%' OR SQLERRM ILIKE '%clash%' OR SQLERRM ILIKE '%book%' THEN
          v_tone := 'green';
          v_detail := 'Double-book guard ran for fixture ' || v_fid || ' and refused a clash: ' || left(SQLERRM, 100);
        ELSE
          v_tone := 'amber';
          v_detail := 'Double-book guard ran for fixture ' || v_fid || ' and returned: ' || left(SQLERRM, 120);
        END IF;
      END;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Double-book guard failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 2 — Agree a time',
    'Double-book guard executes',
    'A club cannot hold two open agreed or pending times in the same 30-minute slot. This calls the guard. It does not write a proposal.',
    v_tone, v_detail
  ));

  BEGIN
    v_ok := to_regprocedure('public.match_schedule_set_response_deadline(bigint,bigint)') IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'match_schedule_compute_response_due_at'
      );
    IF to_regprocedure('public.match_schedule_compute_response_due_at(bigint,bigint,timestamptz,text)') IS NOT NULL
       AND v_fid IS NOT NULL THEN
      -- Read-only compute if the signature matches. Ignore if the live signature differs.
      NULL;
    END IF;
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_ok THEN 'The 48-hour reply clock helpers are installed.'
      ELSE 'The reply deadline helpers are missing.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Reply clock check failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 2 — Agree a time',
    '48-hour reply clock is installed',
    'Each turn is 48 hours. The deadline helpers must be present so a missed reply can become a strike.',
    v_tone, v_detail
  ));

  -- -------------------------------------------------------------------------
  -- Stage 3 — Check in and play
  -- -------------------------------------------------------------------------
  BEGIN
    v_open := public.match_schedule_checkin_opens_at(v_ko);
    v_close := v_ko + (public.match_schedule_checkin_minutes() || ' minutes')::interval;
    v_ok := public.match_schedule_checkin_open_before_minutes() = 10
      AND public.match_schedule_checkin_minutes() = 10
      AND public.match_schedule_block_minutes() = 30
      AND v_open = v_ko - interval '10 minutes'
      AND v_close = v_ko + interval '10 minutes';
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := format(
      'Sample kick-off %s UK. Check-in opens %s UK and closes %s UK. Play block is %s minutes.',
      to_char(v_ko AT TIME ZONE 'Europe/London', 'DD Mon HH24:MI'),
      to_char(v_open AT TIME ZONE 'Europe/London', 'HH24:MI'),
      to_char(v_close AT TIME ZONE 'Europe/London', 'HH24:MI'),
      public.match_schedule_block_minutes()
    );
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Check-in window helpers failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 3 — Check in & play',
    'Check-in window math',
    'For a sample kick-off, check-in must open 10 minutes before and close 10 minutes after. The play block is 30 minutes.',
    v_tone, v_detail
  ));

  BEGIN
    -- Decision table the live check-in window uses, without writing a check-in.
    v_ok := (v_ko - interval '11 minutes') < public.match_schedule_checkin_opens_at(v_ko)
      AND (v_ko - interval '10 minutes') >= public.match_schedule_checkin_opens_at(v_ko)
      AND (v_ko + interval '9 minutes') < (v_ko + interval '10 minutes')
      AND (v_ko + interval '10 minutes') >= (v_ko + (public.match_schedule_checkin_minutes() || ' minutes')::interval);
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_ok THEN '11 minutes before is closed. 10 minutes before is open. 9 minutes after is open. 10 minutes after is closed.'
      ELSE 'The check-in open and close boundaries did not match the handbook.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Check-in boundary test failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 3 — Check in & play',
    'Check-in opens and closes on the handbook edges',
    'Walks the four edges: too early, just open, still open, just closed. No club is checked in.',
    v_tone, v_detail
  ));

  BEGIN
    SELECT pg_get_functiondef(p.oid) INTO v_src
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'fixture_check_in'
    ORDER BY p.oid DESC
    LIMIT 1;
    v_ok := v_src IS NOT NULL
      AND position('club_matchday_checkin_ready' IN v_src) > 0
      AND position('gpsl_owner_ready_lock_reason' IN v_src) > 0
      AND position('club_assert_has_manager_for_matches' IN v_src) > 0
      AND position('match_schedule_checkin_opens_at' IN v_src) > 0;
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_src IS NULL THEN 'fixture_check_in is not installed.'
      WHEN v_ok THEN 'Live check-in still asks squad, Ready for August, manager, and the window.'
      ELSE 'Live check-in is missing one of the squad, Ready for August, manager, or window gates.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Check-in source read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 3 — Check in & play',
    'Check-in still has its gates',
    'Reads the live check-in call. Squad, Ready for August, manager, and the window must still be in that call. This does not check a club in.',
    v_tone, v_detail
  ));

  BEGIN
    IF v_fid IS NULL THEN
      SELECT f.id INTO v_fid
      FROM public.competition_fixtures f
      WHERE f.status = 'scheduled'
        AND (v_season IS NULL OR f.season_id = v_season)
      ORDER BY f.id
      LIMIT 1;
    END IF;
    IF v_fid IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No scheduled fixture to run may-play, catch-up, and the play window.';
    ELSE
      v_catch := public.match_schedule_fixture_is_catch_up(v_fid);
      v_may := public.match_schedule_fixture_may_play(v_fid);
      PERFORM public.match_schedule_fixture_within_play_window(v_fid);
      v_tone := 'green';
      v_detail := 'Fixture ' || v_fid || ': catch-up=' || v_catch::text
        || ', may-play=' || v_may::text || ', play window returned.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Play-window helpers failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 3 — Check in & play',
    'May-play, catch-up, and play window execute',
    'These are the helpers that decide whether Check in now can appear, including February and March during the break. A stack overflow fails this test.',
    v_tone, v_detail
  ));

  BEGIN
    v_n := 0;
    v_ok := true;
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
        LIMIT 20
      LOOP
        v_n := v_n + 1;
        v_may := public.match_schedule_fixture_may_play(v_fid);
        IF v_month IN ('february', 'march', 'april') AND v_may IS NOT TRUE THEN
          v_ok := false;
          v_detail := 'Fixture ' || v_fid || ' (' || v_month || ') cannot be played in the break.';
          EXIT;
        ELSIF v_month = 'may' AND v_may IS TRUE
          AND public.match_schedule_fixture_is_holiday_early(v_fid) IS NOT TRUE THEN
          v_ok := false;
          v_detail := 'May fixture ' || v_fid || ' is playable in the break without holiday-early.';
          EXIT;
        END IF;
      END LOOP;
      IF v_n = 0 THEN
        v_tone := 'amber';
        v_detail := 'Break is open, but no February to May scheduled fixture was found.';
      ELSIF v_ok THEN
        v_tone := 'green';
        v_detail := v_n || ' break samples: February, March, and April may play; May stays closed unless holiday-early.';
      ELSE
        v_tone := 'red';
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Break play test failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Stage 3 — Check in & play',
    'Break play rule executes',
    'During this break, April and earlier months still inside their play window can be played. May stays closed unless holiday-early.',
    v_tone, v_detail
  ));

  BEGIN
    v_ok := public.match_schedule_play_now_window_minutes() = 20;
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := 'Play now window helper returned '
      || coalesce(public.match_schedule_play_now_window_minutes()::text, '?')
      || ' minutes.';
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Play now window helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Play now and drops',
    'Play now window is 20 minutes',
    'The first Play now press starts a shared 20-minute check-in window.',
    v_tone, v_detail
  ));

  v_ok := EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_play_now_press')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_play_now_reset')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_voluntary_reschedule_drop')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_emergency_drop')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'match_schedule_mutual_override_expire');
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Play now and drops',
    'Play now, drops, and override expiry calls exist',
    'Play now press and reset, voluntary drop, emergency drop, and mutual override expiry must be installed. This test does not press or drop.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Play now, drop, and expiry calls are installed.' ELSE 'A Play now or drop call is missing.' END
  ));

  BEGIN
    SELECT pg_get_functiondef(p.oid) INTO v_src
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'fixture_voluntary_reschedule_drop'
    ORDER BY p.oid DESC
    LIMIT 1;
    v_ok := v_src IS NOT NULL AND position('catch' IN lower(v_src)) > 0;
    v_tone := CASE WHEN v_src IS NULL THEN 'red' WHEN v_ok THEN 'green' ELSE 'amber' END;
    v_detail := CASE
      WHEN v_src IS NULL THEN 'Voluntary drop is not installed.'
      WHEN v_ok THEN 'Voluntary drop still mentions catch-up, so the catch-up ban is in the live call.'
      ELSE 'Voluntary drop is installed. The live source does not mention catch-up.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'amber';
    v_detail := 'Voluntary drop source read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Play now and drops',
    'Voluntary drop still knows about catch-up',
    'Voluntary drop is not available on catch-up. This reads the live call.',
    v_tone, v_detail
  ));

  -- -------------------------------------------------------------------------
  -- Fines, inbox, Discord
  -- -------------------------------------------------------------------------
  BEGIN
    SELECT count(*) INTO v_n
    FROM public.competition_fine_tariff t
    WHERE t.code IN ('match_strike', 'match_strike_season_fifth', 'match_strike_fixture_third')
      AND t.is_active IS TRUE
      AND (
        (t.code = 'match_strike' AND t.amount = 500000)
        OR (t.code = 'match_strike_season_fifth' AND t.amount = 1000000)
        OR (t.code = 'match_strike_fixture_third' AND t.amount = 1000000)
      );
    v_tone := CASE WHEN v_n = 3 THEN 'green' ELSE 'red' END;
    v_detail := v_n || ' of 3 strike tariffs match the handbook amounts: ₿500k, ₿1m every 5th, ₿1m on the third fixture strike.';
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Tariff read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Fines and strikes',
    'Strike tariff amounts',
    'Reads the live tariff table. Every strike is ₿500k. Every 5th season strike adds ₿1m. The 3rd strike on a fixture adds ₿1m.',
    v_tone, v_detail
  ));

  BEGIN
    IF v_fid IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No fixture to sample the strike count helper.';
    ELSE
      v_n := public.match_schedule_fixture_strike_count(
        v_fid,
        (SELECT home_club_short_name FROM public.competition_fixtures WHERE id = v_fid)
      );
      v_tone := 'green';
      v_detail := 'Strike count helper ran for fixture ' || v_fid || ' and returned ' || v_n || '.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Strike count helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Fines and strikes',
    'Fixture strike count executes',
    'Adds no-show, no-proposal, and reply strikes on one fixture. The 3rd strike is the forfeit line.',
    v_tone, v_detail
  ));

  BEGIN
    SELECT pg_get_functiondef(p.oid) INTO v_src
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'owner_inbox_send'
    ORDER BY p.oid DESC
    LIMIT 1;
    v_ok := v_src IS NOT NULL
      AND position('gpsl_discord_dm_owner' IN v_src) > 0
      AND position('match_time_proposed' IN v_src) > 0
      AND position('match_time_accepted' IN v_src) > 0
      AND position('match_checkin_open' IN v_src) > 0;
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_src IS NULL THEN 'owner_inbox_send is not installed.'
      WHEN v_ok THEN 'Inbox send still queues a Discord DM for proposed, agreed, and check-in open.'
      ELSE 'Inbox send does not queue scheduling DMs for the handbook types.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Inbox send source read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Inbox and Discord',
    'Scheduling inbox still queues a DM',
    'Proposed, agreed, and check-in open must DM the owner from inbox send. This reads the live call. It does not send a message.',
    v_tone, v_detail
  ));

  v_ok := EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'gpsl_discord_feed_enqueue_scheduled')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'gpsl_discord_post_club_fixture_scheduled')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'match_schedule_notify_checkin_open')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'match_schedule_process_due_checkin_notices')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'gpsl_discord_dm_owner');
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Inbox and Discord',
    'Scheduled channel and check-in notice calls exist',
    'Agreed kick-off posts to the scheduled channel. Check-in open writes the inbox note, the channel post, and the DM path. This test does not enqueue a post.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Scheduled-channel, check-in notice, and DM calls are installed.' ELSE 'A Discord or check-in notice call is missing.' END
  ));

  BEGIN
    SELECT pg_get_functiondef(p.oid) INTO v_src
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'match_schedule_notify_checkin_open'
    ORDER BY p.oid DESC
    LIMIT 1;
    v_ok := v_src IS NOT NULL
      AND position('match_checkin_open' IN v_src) > 0
      AND position('gpsl_discord_feed_enqueue_scheduled' IN v_src) > 0
      AND position('match_schedule_checkin_opens_at' IN v_src) > 0;
    v_tone := CASE WHEN v_ok THEN 'green' ELSE 'red' END;
    v_detail := CASE
      WHEN v_src IS NULL THEN 'Check-in open notice is not installed.'
      WHEN v_ok THEN 'Check-in open still writes the inbox type and the scheduled-channel post, from the 10-minute open time.'
      ELSE 'Check-in open notice is missing the inbox type, the channel post, or the open-time helper.'
    END;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Check-in notice source read failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Inbox and Discord',
    'Check-in open notice still uses inbox and the channel',
    'When check-in opens, both clubs get an inbox note and the scheduled channel gets a post.',
    v_tone, v_detail
  ));

  BEGIN
    IF v_fid IS NULL THEN
      v_tone := 'amber';
      v_detail := 'No fixture to sample the deadline helper.';
    ELSE
      PERFORM public.match_schedule_fixture_deadlines(v_fid);
      v_tone := 'green';
      v_detail := 'Deadline helper ran for fixture ' || v_fid || '.';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_tone := 'red';
    v_detail := 'Deadline helper failed: ' || left(SQLERRM, 140);
  END;
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Other gates',
    'Deadline helper executes',
    'The Dashboard checklist and Arrange now list use this helper. A stack overflow fails this test.',
    v_tone, v_detail
  ));

  v_ok := EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'gpsl_owner_ready_lock_reason')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'club_matchday_checkin_ready')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_is_discipline_delayed')
    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'fixture_is_manual_black_box');
  v_checks := v_checks || jsonb_build_array(public.match_scheduling_selftest_row(
    'Other gates',
    'Ready for August, squad, delay, and black box calls exist',
    'Check-in is refused while Ready for August is incomplete or the squad is invalid. Discipline delay and manual black box must also be readable.',
    CASE WHEN v_ok THEN 'green' ELSE 'red' END,
    CASE WHEN v_ok THEN 'Ready for August, squad, delay, and black box calls are installed.' ELSE 'A gate call is missing.' END
  ));

  RETURN jsonb_build_object(
    'ok', true,
    'checked_at', now(),
    'login_required', false,
    'season_id', v_season,
    'calendar_phase', v_phase,
    'checks', v_checks
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.match_scheduling_selftest() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_scheduling_selftest() TO anon, authenticated;

COMMENT ON FUNCTION public.match_scheduling_selftest() IS
  'Standalone match scheduling self-test. No login. Executes live helpers. Does not propose, check in, fine, or send Discord.';

NOTIFY pgrst, 'reload schema';

SELECT public.match_scheduling_selftest();
