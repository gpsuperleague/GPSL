-- =============================================================================
-- Match video reports close 7 days after that side's video was posted.
--
-- Upload instant matches late-video counts: Discord snowflake on
-- discord_message_id, otherwise created_at. matched_at is not used.
-- A replacement Discord post starts a new week because the message id changes.
-- Reports already saved stay in the staff queue.
--
-- Safe re-run.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.match_video_submit_breach_report(
  p_fixture_id bigint,
  p_side text,
  p_breaches jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_side text := lower(btrim(p_side));
  v_f record;
  v_accused text;
  v_reporter_club text;
  v_id bigint;
  v_item jsonb;
  v_code text;
  v_note text;
  v_label text;
  v_instances int;
  v_clean jsonb := '[]'::jsonb;
  v_n int := 0;
  v_first_code text;
  v_alert_id bigint;
  v_body text;
  v_summary text;
  v_uploaded timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_fixture_id IS NULL OR v_side NOT IN ('home', 'away') THEN
    RAISE EXCEPTION 'fixture_id and side (home|away) required';
  END IF;
  IF p_breaches IS NULL OR jsonb_typeof(p_breaches) <> 'array' OR jsonb_array_length(p_breaches) < 1 THEN
    RAISE EXCEPTION 'Select at least one breach';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.match_video_breach_reports r
    WHERE r.fixture_id = p_fixture_id AND r.side = v_side
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'already_reported',
      'message', 'This match side has already been reported and cannot be reported again.'
    );
  END IF;

  SELECT f.* INTO v_f
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fixture not found';
  END IF;
  IF v_f.status <> 'played' THEN
    RAISE EXCEPTION 'Fixture must be played';
  END IF;

  SELECT coalesce(
    public.discord_snowflake_timestamptz(v.discord_message_id),
    v.created_at
  )
  INTO v_uploaded
  FROM public.fixture_match_videos v
  WHERE v.fixture_id = p_fixture_id AND v.side = v_side;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No uploaded video on that side to report';
  END IF;

  IF v_uploaded IS NOT NULL AND now() >= v_uploaded + interval '7 days' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'report_window_closed',
      'message', 'This video was posted more than 7 days ago. The report window is closed.'
    );
  END IF;

  v_accused := CASE
    WHEN v_side = 'home' THEN upper(btrim(v_f.home_club_short_name))
    ELSE upper(btrim(v_f.away_club_short_name))
  END;

  SELECT upper(btrim(c."ShortName"))
  INTO v_reporter_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_uid
  ORDER BY c."ShortName"
  LIMIT 1;

  IF v_reporter_club IS NULL THEN
    RAISE EXCEPTION 'You must own a club to submit a report';
  END IF;
  IF v_reporter_club = v_accused THEN
    RAISE EXCEPTION 'You cannot report your own club video';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_breaches)
  LOOP
    v_code := btrim(coalesce(v_item->>'code', ''));
    v_note := btrim(coalesce(v_item->>'note', ''));
    IF v_code = '' THEN
      RAISE EXCEPTION 'Each breach must include a code';
    END IF;
    IF v_note = '' THEN
      RAISE EXCEPTION 'Every selected breach must include a note';
    END IF;

    SELECT t.label INTO v_label
    FROM public.competition_fine_tariff t
    WHERE t.code = v_code
      AND t.is_active
      AND t.direction = 'fine'
      AND t.on_video_report
      AND t.code <> 'match_video_missing';

    IF v_label IS NULL THEN
      RAISE EXCEPTION 'Invalid breach code: %', v_code;
    END IF;

    v_instances := NULL;
    IF v_code = 'formation_player_drag' THEN
      BEGIN
        v_instances := greatest(1, least(20, coalesce(nullif(v_item->>'instances', '')::int, 1)));
      EXCEPTION WHEN OTHERS THEN
        v_instances := 1;
      END;
    END IF;

    IF v_first_code IS NULL THEN
      v_first_code := v_code;
    END IF;

    v_clean := v_clean || jsonb_build_array(
      jsonb_strip_nulls(jsonb_build_object(
        'code', v_code,
        'note', v_note,
        'label', v_label,
        'instances', v_instances
      ))
    );
    v_n := v_n + 1;
  END LOOP;

  IF v_n < 1 THEN
    RAISE EXCEPTION 'Select at least one breach';
  END IF;

  BEGIN
    INSERT INTO public.match_video_breach_reports (
      season_id, fixture_id, side, accused_club_short_name,
      reporter_owner_id, reporter_club_short_name,
      breach_tariff_code, note, breaches, status
    ) VALUES (
      v_f.season_id,
      p_fixture_id,
      v_side,
      v_accused,
      v_uid,
      v_reporter_club,
      v_first_code,
      (v_clean->0->>'note'),
      v_clean,
      'open'
    )
    RETURNING id INTO v_id;
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'already_reported',
        'message', 'This match side has already been reported and cannot be reported again.'
      );
  END;

  IF to_regprocedure('public.gpsl_staff_alert_create(text,text,text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      SELECT string_agg(
        format(
          '%s%s — %s',
          coalesce(b->>'label', b->>'code'),
          CASE
            WHEN b->>'code' = 'formation_player_drag'
              THEN format(' (%s drag%s)', coalesce(b->>'instances', '1'), CASE WHEN coalesce(b->>'instances', '1') = '1' THEN '' ELSE 's' END)
            ELSE ''
          END,
          coalesce(b->>'note', '')
        ),
        E'\n'
      )
      INTO v_summary
      FROM jsonb_array_elements(v_clean) b;

      v_body := format(
        E'%s reported %s (%s video).\nFixture %s vs %s.\n\n%s\n\nNothing is applied until you approve it on Match video reports.',
        v_reporter_club,
        v_accused,
        v_side,
        v_f.home_club_short_name,
        v_f.away_club_short_name,
        coalesce(v_summary, '')
      );
      v_alert_id := public.gpsl_staff_alert_create(
        'match_video_report',
        format('Match video report: %s', v_accused),
        v_body,
        'admin_match_video_reports.html',
        jsonb_build_object(
          'report_id', v_id,
          'fixture_id', p_fixture_id,
          'side', v_side,
          'accused', v_accused,
          'reporter', v_reporter_club
        ),
        format('match_video_report:%s', v_id)
      );
    EXCEPTION WHEN OTHERS THEN
      v_alert_id := NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'report_id', v_id,
    'breach_count', v_n,
    'staff_alert_id', v_alert_id
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.match_video_submit_breach_report(bigint, text, jsonb) TO authenticated;

-- Pending holds need the same post time so the R button can close before the result is confirmed.
DROP FUNCTION IF EXISTS public.match_video_pending_sides(bigint[]);

CREATE OR REPLACE FUNCTION public.match_video_pending_sides(p_fixture_ids bigint[])
RETURNS TABLE (
  fixture_id bigint,
  side text,
  video_url text,
  discord_message_id text,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.fixture_id, p.side, p.video_url, p.discord_message_id, p.created_at
  FROM public.fixture_match_video_pending p
  WHERE cardinality(coalesce(p_fixture_ids, '{}'::bigint[])) > 0
    AND p.fixture_id = ANY (p_fixture_ids);
$$;

REVOKE ALL ON FUNCTION public.match_video_pending_sides(bigint[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_video_pending_sides(bigint[]) TO authenticated, service_role;
