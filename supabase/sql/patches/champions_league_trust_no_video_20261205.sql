-- Holiday CL/EL: already-played does not require match video (trust).
-- Also resolve the authentic club short for the filing owner.
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.fixture_already_played_press(
  p_fixture_id bigint,
  p_video_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_sched public.competition_fixture_schedule;
  v_row public.competition_fixture_already_played;
  v_club text;
  v_is_home boolean;
  v_url text;
  v_home_owner uuid;
  v_away_owner uuid;
  v_home_strikes integer := 0;
  v_away_strikes integer := 0;
  v_href text;
  v_ko timestamptz;
  v_trust boolean := false;
  v_note text;
  v_inbox text;
BEGIN
  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = p_fixture_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fixture not found';
  END IF;

  v_trust := lower(coalesce(v_fixture.cup_code, '')) IN ('champions_league', 'europa_league');

  v_club := upper(nullif(btrim(coalesce(
    CASE WHEN v_trust THEN public.champions_league_entry_short_for_fixture(p_fixture_id) ELSE NULL END,
    public.my_club_shortname()
  )), ''));
  IF v_club IS NULL THEN
    RAISE EXCEPTION 'No club linked to this account';
  END IF;

  v_url := nullif(btrim(p_video_url), '');
  IF v_trust THEN
    IF v_url IS NOT NULL AND NOT public.match_video_url_allowed(v_url) THEN
      RAISE EXCEPTION 'Match video link must be https YouTube, MEGA, or a Discord video attachment';
    END IF;
  ELSIF v_url IS NULL OR NOT public.match_video_url_allowed(v_url) THEN
    RAISE EXCEPTION 'Match video link must be https YouTube, MEGA, or a Discord video attachment';
  END IF;

  IF v_fixture.status <> 'scheduled' THEN
    RAISE EXCEPTION 'Fixture is not open';
  END IF;
  IF v_club NOT IN (
       upper(v_fixture.home_club_short_name),
       upper(v_fixture.away_club_short_name)
     )
  THEN
    RAISE EXCEPTION 'Your club is not in this fixture';
  END IF;

  IF to_regprocedure('public.fixture_is_manual_black_box(bigint)') IS NOT NULL
     AND public.fixture_is_manual_black_box(p_fixture_id) THEN
    RAISE EXCEPTION 'Use Match Day directly — both clubs have match system OFF';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.competition_result_submissions rs
    WHERE rs.fixture_id = p_fixture_id AND rs.status = 'pending'
  ) THEN
    RAISE EXCEPTION 'A result is already pending confirmation';
  END IF;

  SELECT * INTO v_sched
  FROM public.competition_fixture_schedule s
  WHERE s.fixture_id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    PERFORM public.match_schedule_ensure_row(p_fixture_id);
    SELECT * INTO v_sched
    FROM public.competition_fixture_schedule s
    WHERE s.fixture_id = p_fixture_id
    FOR UPDATE;
  END IF;

  IF coalesce(v_sched.status, 'unscheduled') = 'agreed'
     AND v_sched.agreed_kickoff_at IS NOT NULL THEN
    RAISE EXCEPTION 'Kick-off is already agreed — use the normal check-in / result path';
  END IF;

  SELECT * INTO v_row
  FROM public.competition_fixture_already_played a
  WHERE a.fixture_id = p_fixture_id
  FOR UPDATE;

  IF v_row.status = 'completed' THEN
    RETURN jsonb_build_object('ok', true, 'completed', true, 'already_done', true);
  END IF;

  v_is_home := v_club = upper(v_fixture.home_club_short_name);
  v_ko := now();
  v_note := CASE
    WHEN v_trust THEN 'already_played_one: holiday cup trust filing; ₿500k + season strike each'
    ELSE 'already_played_one: filed with video; ₿500k + season strike each'
  END;

  BEGIN
    UPDATE public.competition_fixture_mutual_override
    SET status = 'cancelled'
    WHERE fixture_id = p_fixture_id AND status = 'pending';
  EXCEPTION WHEN undefined_table OR undefined_column THEN
    NULL;
  END;

  BEGIN
    UPDATE public.competition_fixture_schedule_proposal
    SET status = 'superseded'
    WHERE fixture_id = p_fixture_id
      AND status = 'pending';
  EXCEPTION WHEN undefined_table OR undefined_column THEN
    NULL;
  END;

  UPDATE public.competition_fixture_schedule
  SET
    status = 'agreed',
    agreed_kickoff_at = v_ko,
    pending_proposal_id = NULL,
    response_due_at = NULL,
    response_required_club_short_name = NULL,
    response_miss_count = 0,
    admin_result_unlock_at = coalesce(admin_result_unlock_at, now()),
    admin_result_unlock_note = coalesce(admin_result_unlock_note, v_note),
    updated_at = now()
  WHERE fixture_id = p_fixture_id;

  INSERT INTO public.competition_fixture_checkin (fixture_id, club_short_name)
  VALUES
    (p_fixture_id, v_fixture.home_club_short_name),
    (p_fixture_id, v_fixture.away_club_short_name)
  ON CONFLICT (fixture_id, club_short_name) DO NOTHING;

  PERFORM public.competition_apply_club_fine_tariff(
    v_fixture.home_club_short_name,
    'match_already_played_bypass',
    NULL,
    CASE WHEN v_trust
      THEN 'Already played without arranging (holiday cup — trust)'
      ELSE 'Already played without arranging (filed with video)'
    END,
    p_fixture_id,
    v_fixture.season_id
  );
  PERFORM public.competition_apply_club_fine_tariff(
    v_fixture.away_club_short_name,
    'match_already_played_bypass',
    NULL,
    CASE WHEN v_trust
      THEN 'Already played without arranging (holiday cup — trust)'
      ELSE 'Already played without arranging (filed with video)'
    END,
    p_fixture_id,
    v_fixture.season_id
  );

  v_home_owner := public.match_schedule_club_owner_id(v_fixture.home_club_short_name);
  v_away_owner := public.match_schedule_club_owner_id(v_fixture.away_club_short_name);
  v_home_strikes := public.match_schedule_add_season_strike(
    v_fixture.season_id, v_home_owner, p_fixture_id, v_fixture.home_club_short_name
  );
  v_away_strikes := public.match_schedule_add_season_strike(
    v_fixture.season_id, v_away_owner, p_fixture_id, v_fixture.away_club_short_name
  );

  IF v_row.fixture_id IS NULL THEN
    INSERT INTO public.competition_fixture_already_played (
      fixture_id, home_pressed_at, away_pressed_at, status, completed_at,
      home_strike_after, away_strike_after, video_url, filed_by_club, updated_at
    )
    VALUES (
      p_fixture_id, now(), now(), 'completed', now(),
      v_home_strikes, v_away_strikes, v_url, v_club, now()
    );
  ELSE
    UPDATE public.competition_fixture_already_played
    SET
      home_pressed_at = coalesce(home_pressed_at, CASE WHEN v_is_home THEN now() ELSE now() END),
      away_pressed_at = coalesce(away_pressed_at, now()),
      status = 'completed',
      completed_at = now(),
      home_strike_after = v_home_strikes,
      away_strike_after = v_away_strikes,
      video_url = v_url,
      filed_by_club = v_club,
      updated_at = now()
    WHERE fixture_id = p_fixture_id;
  END IF;

  v_href := 'matchday.html?fixture=' || p_fixture_id::text;
  v_inbox := coalesce(public.club_display_name(v_club), v_club)
    || ' filed this fixture as already played. ₿500k and 1 season strike each. '
    || 'Match Day is open for the result.'
    || CASE WHEN v_url IS NOT NULL THEN ' Video: ' || v_url ELSE ' Holiday cup — no video required.' END;

  BEGIN
    PERFORM public.owner_inbox_send(
      'match_already_played',
      'Already played — ₿500k + strike',
      v_inbox,
      v_fixture.home_club_short_name,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'already_played_done:' || p_fixture_id::text || ':home',
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
    PERFORM public.owner_inbox_send(
      'match_already_played',
      'Already played — ₿500k + strike',
      v_inbox,
      v_fixture.away_club_short_name,
      NULL, p_fixture_id, NULL, NULL, NULL, v_href,
      'already_played_done:' || p_fixture_id::text || ':away',
      v_fixture.gpsl_month, v_fixture.season_id, NULL
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'completed', true,
    'kickoff_at', v_ko,
    'fine_each', 500000,
    'video_url', v_url,
    'trust_no_video', v_trust,
    'home_season_strikes', v_home_strikes,
    'away_season_strikes', v_away_strikes,
    'matchday_href', v_href
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
