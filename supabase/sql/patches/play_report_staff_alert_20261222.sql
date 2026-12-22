-- No-show reports were saved for Admin → No-show reports, but filing one
-- never created a Staff alert. This adds that alert, and backfills any
-- report that is still open. Safe re-run.
-- Apply after schedule_play_coverage_20261123.sql and gpsl_staff_alerts.sql.

NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.gpsl_staff_alert_play_report(p_report_id bigint)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $gpsl$
DECLARE
  v_row public.competition_fixture_play_reports;
  v_fixture public.competition_fixtures;
  v_reporter text;
  v_accused text;
  v_fmt text;
  v_body text;
  v_id bigint;
BEGIN
  IF p_report_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF to_regprocedure('public.gpsl_staff_alert_create(text,text,text,text,jsonb,text)') IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_row
  FROM public.competition_fixture_play_reports
  WHERE id = p_report_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = v_row.fixture_id;

  v_reporter := coalesce(public.club_display_name(v_row.reporter_club), v_row.reporter_club);
  v_accused := coalesce(public.club_display_name(v_row.accused_club), v_row.accused_club);
  v_fmt := public.match_schedule_format_kickoff_uk(v_row.kickoff_at);
  v_body := v_reporter || ' reported ' || v_accused || ' for not turning up at ' || v_fmt || '.'
    || CASE
      WHEN v_row.match_played THEN ' They say the match was played.'
      ELSE ' They say the match was not played.'
    END
    || CASE
      WHEN nullif(btrim(coalesce(v_row.video_url, '')), '') IS NOT NULL
        THEN E'\nVideo: ' || v_row.video_url
      ELSE ''
    END
    || E'\nNothing is applied until you uphold or dismiss it on No-show reports.';

  v_id := public.gpsl_staff_alert_create(
    'play_report',
    'No-show report: ' || v_reporter || ' vs ' || v_accused,
    v_body,
    'admin_play_reports.html',
    jsonb_build_object(
      'report_id', v_row.id,
      'fixture_id', v_row.fixture_id,
      'reporter_club', v_row.reporter_club,
      'accused_club', v_row.accused_club,
      'kickoff_at', v_row.kickoff_at,
      'match_played', v_row.match_played,
      'status', v_row.status
    ),
    'play_report:' || v_row.id::text
  );

  RETURN v_id;
END;
$gpsl$;

REVOKE ALL ON FUNCTION public.gpsl_staff_alert_play_report(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_staff_alert_play_report(bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.fixture_play_report_file(
  p_fixture_id bigint,
  p_match_played boolean,
  p_video_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $gpsl$
DECLARE
  v_state jsonb;
  v_fixture public.competition_fixtures;
  v_club text;
  v_opp text;
  v_kickoff timestamptz;
  v_url text;
  v_id bigint;
  v_href text;
  v_fmt text;
  v_played boolean := coalesce(p_match_played, false);
BEGIN
  v_state := public.fixture_play_report_state(p_fixture_id);
  IF coalesce((v_state->>'can_report')::boolean, false) = false THEN
    RAISE EXCEPTION 'A no-show report is not open on this fixture right now';
  END IF;

  v_url := nullif(btrim(p_video_url), '');
  IF v_played THEN
    IF v_url IS NULL OR NOT public.match_video_url_allowed(v_url) THEN
      RAISE EXCEPTION 'Match video link must be https YouTube, MEGA, or a Discord video attachment';
    END IF;
  ELSE
    v_url := NULL;
  END IF;

  SELECT * INTO v_fixture FROM public.competition_fixtures WHERE id = p_fixture_id FOR UPDATE;
  v_club := upper(nullif(btrim(public.my_club_shortname()), ''));
  v_opp := CASE
    WHEN v_club = upper(v_fixture.home_club_short_name) THEN v_fixture.away_club_short_name
    ELSE v_fixture.home_club_short_name
  END;
  v_kickoff := (v_state->>'kickoff_at')::timestamptz;
  v_href := 'fixture_schedule.html?fixture=' || p_fixture_id::text;
  v_fmt := public.match_schedule_format_kickoff_uk(v_kickoff);

  INSERT INTO public.competition_fixture_play_reports (
    fixture_id, kickoff_at, reporter_club, accused_club, kind, match_played, video_url, status
  )
  VALUES (p_fixture_id, v_kickoff, v_club, v_opp, 'no_show', v_played, v_url, 'open')
  RETURNING id INTO v_id;

  BEGIN
    PERFORM public.owner_inbox_send(
      'match_noshow_fine',
      'Check-in report sent to admin',
      'Your no-show report is with admin. No extra strike until they uphold it.'
        || CASE
          WHEN v_played THEN ' They have the match video. You can still enter the result on Match Day.'
          ELSE ' If the match was not played, pick a new time on Schedule.'
        END,
      v_club,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'playreport-filed:' || v_id::text || ':reporter',
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
    PERFORM public.owner_inbox_send(
      'match_noshow_fine',
      'Opponent filed a check-in report',
      coalesce(public.club_display_name(v_club), v_club)
        || ' reported you for not turning up at ' || v_fmt || '. Admin reviews it before any extra strike.'
        || CASE WHEN v_url IS NOT NULL THEN E'\nVideo: ' || v_url ELSE '' END,
      v_opp,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'playreport-filed:' || v_id::text || ':accused',
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  BEGIN
    PERFORM public.gpsl_staff_alert_play_report(v_id);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', 'open');
END;
$gpsl$;

CREATE OR REPLACE FUNCTION public.admin_play_report_decide(
  p_id bigint,
  p_uphold boolean,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $gpsl$
DECLARE
  v_row public.competition_fixture_play_reports;
  v_fixture public.competition_fixtures;
  v_new boolean := false;
  v_already boolean := false;
  v_href text;
  v_fmt text;
  v_status text;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT * INTO v_row
  FROM public.competition_fixture_play_reports
  WHERE id = p_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found';
  END IF;
  IF v_row.status <> 'open' THEN
    RAISE EXCEPTION 'That report is already decided';
  END IF;

  SELECT * INTO v_fixture FROM public.competition_fixtures WHERE id = v_row.fixture_id;
  v_href := 'fixture_schedule.html?fixture=' || v_row.fixture_id::text;
  v_fmt := public.match_schedule_format_kickoff_uk(v_row.kickoff_at);

  IF coalesce(p_uphold, false) THEN
    v_already := EXISTS (
      SELECT 1
      FROM public.competition_fixture_no_show_events e
      WHERE e.fixture_id = v_row.fixture_id
        AND e.club_short_name = v_row.accused_club
        AND e.kickoff_at = v_row.kickoff_at
    );
    IF NOT v_already THEN
      v_new := public.match_schedule_apply_reported_strike(
        v_row.fixture_id, v_row.accused_club, v_row.kickoff_at
      );
    END IF;

    UPDATE public.competition_fixture_play_reports
    SET
      status = 'upheld',
      admin_note = nullif(btrim(p_note), ''),
      decided_at = now(),
      updated_at = now()
    WHERE id = p_id;

    BEGIN
      PERFORM public.owner_inbox_send(
        'match_noshow_fine',
        'Check-in report upheld — ₿500k',
        CASE
          WHEN v_already THEN
            'Admin upheld the no-show report for ' || v_fmt
            || '. That kick-off was already fined, so no second strike.'
          ELSE
            'Admin upheld the no-show report for ' || v_fmt
            || '. ₿500k and a season strike.'
        END,
        v_row.accused_club,
        NULL, v_row.fixture_id, NULL, NULL, NULL, v_href,
        'playreport-upheld:' || p_id::text || ':accused',
        v_fixture.gpsl_month, v_fixture.season_id, NULL
      );
      PERFORM public.owner_inbox_send(
        'match_noshow_fine',
        'Check-in report upheld',
        CASE
          WHEN v_already THEN
            'Admin upheld your no-show report for ' || v_fmt
            || '. That kick-off was already fined, so no second strike.'
          ELSE
            'Admin upheld your no-show report for ' || v_fmt
            || '. The other club has the ₿500k strike.'
        END,
        v_row.reporter_club,
        NULL, v_row.fixture_id, NULL, NULL, NULL, v_href,
        'playreport-upheld:' || p_id::text || ':reporter',
        v_fixture.gpsl_month, v_fixture.season_id, NULL
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    v_status := 'upheld';
  ELSE
    UPDATE public.competition_fixture_play_reports
    SET
      status = 'dismissed',
      admin_note = nullif(btrim(p_note), ''),
      decided_at = now(),
      updated_at = now()
    WHERE id = p_id;

    BEGIN
      PERFORM public.owner_inbox_send(
        'match_noshow_fine',
        'Check-in report dismissed',
        'Admin dismissed the check-in report for ' || v_fmt || '. No strike from that report.',
        v_row.reporter_club,
        NULL, v_row.fixture_id, NULL, NULL, NULL, v_href,
        'playreport-dismiss:' || p_id::text || ':reporter',
        v_fixture.gpsl_month, v_fixture.season_id, NULL
      );
      PERFORM public.owner_inbox_send(
        'match_noshow_fine',
        'Check-in report dismissed',
        'Admin dismissed the check-in report for ' || v_fmt || '. No strike.',
        v_row.accused_club,
        NULL, v_row.fixture_id, NULL, NULL, NULL, v_href,
        'playreport-dismiss:' || p_id::text || ':accused',
        v_fixture.gpsl_month, v_fixture.season_id, NULL
      );
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    v_status := 'dismissed';
  END IF;

  BEGIN
    UPDATE public.gpsl_staff_alerts
    SET
      title = CASE
        WHEN v_status = 'upheld' THEN 'No-show report upheld'
        ELSE 'No-show report dismissed'
      END,
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
        'resolved', true,
        'status', v_status
      )
    WHERE metadata ->> 'dedupe_key' = 'play_report:' || p_id::text;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  IF v_status = 'upheld' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'upheld',
      'strike_new', v_new,
      'already_fined', v_already
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', 'dismissed');
END;
$gpsl$;

REVOKE ALL ON FUNCTION public.fixture_play_report_file(bigint, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_play_report_decide(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixture_play_report_file(bigint, boolean, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_play_report_decide(bigint, boolean, text) TO authenticated, service_role;

-- Existing open reports, including one already filed, get a Staff alert now.
DO $backfill$
DECLARE
  v_id bigint;
BEGIN
  IF to_regclass('public.competition_fixture_play_reports') IS NULL THEN
    RETURN;
  END IF;
  FOR v_id IN
    SELECT r.id
    FROM public.competition_fixture_play_reports r
    WHERE r.status = 'open'
    ORDER BY r.id
  LOOP
    BEGIN
      PERFORM public.gpsl_staff_alert_play_report(v_id);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;
END;
$backfill$;
