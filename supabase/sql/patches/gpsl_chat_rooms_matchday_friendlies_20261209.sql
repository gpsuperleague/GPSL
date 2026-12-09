-- =============================================================================
-- Chat rooms: matchday + friendlies side preview, friendly score dual-confirm,
-- matchday approaching-fixture prompts.
-- Safe to re-run. Requires existing chat rooms + friendlies gate SQL.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.gpsl_chat_matchday_prompts (
  fixture_id bigint PRIMARY KEY,
  message_id bigint,
  posted_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.gpsl_chat_side_preview(p_room text DEFAULT 'league')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_club text;
  v_fixtures jsonb := '[]'::jsonb;
  v_friendlies jsonb := '[]'::jsonb;
  v_pending int := 0;
  v_month text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT c."ShortName" INTO v_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_uid AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName"
  LIMIT 1;

  IF v_room = 'matchday' THEN
    BEGIN
      SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.sort_ts NULLS LAST, q.id), '[]'::jsonb)
      INTO v_fixtures
      FROM (
        SELECT
          f.id,
          f.competition,
          f.gpsl_month,
          f.home_club_short_name AS home,
          f.away_club_short_name AS away,
          f.kickoff_at,
          f.status,
          coalesce(f.kickoff_at, f.created_at) AS sort_ts
        FROM public.competition_fixtures f
        WHERE v_club IS NOT NULL
          AND (
            upper(f.home_club_short_name) = upper(v_club)
            OR upper(f.away_club_short_name) = upper(v_club)
          )
          AND coalesce(f.status, '') NOT IN ('played', 'cancelled', 'forfeit')
          AND (
            f.kickoff_at IS NULL
            OR f.kickoff_at >= now() - interval '6 hours'
          )
        ORDER BY coalesce(f.kickoff_at, now() + interval '30 days') ASC, f.id
        LIMIT 6
      ) q;
    EXCEPTION WHEN OTHERS THEN
      v_fixtures := '[]'::jsonb;
    END;

    RETURN jsonb_build_object(
      'ok', true,
      'room', v_room,
      'club', v_club,
      'title', 'Your upcoming fixtures',
      'blurb', 'Arrange league & cup matches, share room numbers.',
      'open_href', 'matchday_experience.html',
      'open_label', 'Open Matchday Experience',
      'secondary_href', 'fixtures.html',
      'secondary_label', 'My fixtures',
      'fixtures', coalesce(v_fixtures, '[]'::jsonb)
    );
  END IF;

  IF v_room = 'friendlies' THEN
    BEGIN
      v_month := public.competition_active_gpsl_month(
        public.gpsl_friendlies_live_season_id(),
        now()
      );
    EXCEPTION WHEN OTHERS THEN
      v_month := NULL;
    END;

    BEGIN
      SELECT count(*)::int INTO v_pending
      FROM public.gpsl_friendly_reports r
      WHERE r.status = 'pending'
        AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
        AND (
          (v_club IS NOT NULL AND upper(coalesce(r.reporter_club_short_name, '')) = upper(v_club))
          OR r.reporter_member_owner_id = v_uid
        );
    EXCEPTION WHEN OTHERS THEN
      v_pending := 0;
    END;

    BEGIN
      SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id DESC), '[]'::jsonb)
      INTO v_friendlies
      FROM (
        SELECT
          f.id,
          f.club_left,
          f.score_left,
          f.club_right,
          f.score_right,
          f.gpsl_month,
          f.paid_left,
          f.paid_right
        FROM public.gpsl_friendlies f
        WHERE v_club IS NOT NULL
          AND (
            upper(f.club_left) = upper(v_club)
            OR upper(f.club_right) = upper(v_club)
          )
          AND (v_month IS NULL OR f.gpsl_month = v_month)
        ORDER BY f.id DESC
        LIMIT 8
      ) q;
    EXCEPTION WHEN OTHERS THEN
      v_friendlies := '[]'::jsonb;
    END;

    RETURN jsonb_build_object(
      'ok', true,
      'room', v_room,
      'club', v_club,
      'title', 'Friendlies board',
      'blurb', 'Post @OwnerA 2 - 1 @OwnerB — both owners must post the same score to confirm.',
      'open_href', 'club_friendlies.html',
      'open_label', 'Open Friendlies page',
      'gpsl_month', v_month,
      'pending_reports', coalesce(v_pending, 0),
      'recent', coalesce(v_friendlies, '[]'::jsonb)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'room', v_room,
    'club', v_club,
    'title', 'League chat',
    'blurb', 'General chat for owners, members & visitors.',
    'open_href', NULL
  );
END;
$$;

-- Dual-confirm friendly from chat: @TagA 1 - 1 @TagB
CREATE OR REPLACE FUNCTION public.gpsl_friendlies_chat_report_score(
  p_body text,
  p_message_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_msg_key text;
  v_tag_l text;
  v_tag_r text;
  v_score_l int;
  v_score_r int;
  v_club text;
  v_club_l text;
  v_club_r text;
  v_owner_l uuid;
  v_owner_r uuid;
  v_season_id bigint;
  v_month text;
  v_canon jsonb;
  v_canon_a text;
  v_canon_b text;
  v_score_a int;
  v_score_b int;
  v_report public.gpsl_friendly_reports%ROWTYPE;
  v_match public.gpsl_friendly_reports%ROWTYPE;
  v_friendly_id bigint;
  v_scoreline text;
  v_pay_l jsonb;
  v_pay_r jsonb;
  v_m text[];
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'auth');
  END IF;

  SELECT upper(c."ShortName") INTO v_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_uid AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName"
  LIMIT 1;
  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Only club owners can confirm friendlies');
  END IF;

  v_m := regexp_match(
    v_body,
    '^@([A-Za-z0-9_.\-]{2,48})\s+(\d{1,2})\s*[-–]\s*(\d{1,2})\s+@([A-Za-z0-9_.\-]{2,48})\s*$'
  );
  IF v_m IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'not_scoreline');
  END IF;

  v_tag_l := v_m[1];
  v_score_l := v_m[2]::int;
  v_score_r := v_m[3]::int;
  v_tag_r := v_m[4];

  SELECT reg.owner_id INTO v_owner_l
  FROM public.gpsl_owner_registry reg
  WHERE lower(public.owner_registry_resolve_tag(reg.owner_id)) = lower(v_tag_l)
  LIMIT 1;
  SELECT reg.owner_id INTO v_owner_r
  FROM public.gpsl_owner_registry reg
  WHERE lower(public.owner_registry_resolve_tag(reg.owner_id)) = lower(v_tag_r)
  LIMIT 1;

  IF v_owner_l IS NULL OR v_owner_r IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Unknown owner tag in scoreline');
  END IF;

  SELECT upper(c."ShortName") INTO v_club_l
  FROM public."Clubs" c
  WHERE c.owner_id = v_owner_l AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName" LIMIT 1;
  SELECT upper(c."ShortName") INTO v_club_r
  FROM public."Clubs" c
  WHERE c.owner_id = v_owner_r AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName" LIMIT 1;

  IF v_club_l IS NULL OR v_club_r IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Both tagged accounts need a club');
  END IF;
  IF v_club <> v_club_l AND v_club <> v_club_r THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', format('Your club (%s) is not in this scoreline', v_club));
  END IF;

  v_msg_key := 'chat:' || coalesce(p_message_id::text, md5(v_uid::text || ':' || v_body || ':' || clock_timestamp()::text));

  IF EXISTS (
    SELECT 1 FROM public.gpsl_friendly_reports r WHERE r.discord_message_id = v_msg_key
  ) THEN
    RETURN jsonb_build_object('ok', true, 'status', 'duplicate', 'reason', 'Already recorded');
  END IF;

  v_season_id := public.gpsl_friendlies_live_season_id();
  IF v_season_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'No live season');
  END IF;

  BEGIN
    IF to_regprocedure('public.gpsl_friendlies_resolve_month(bigint,timestamptz)') IS NOT NULL THEN
      v_month := public.gpsl_friendlies_resolve_month(v_season_id, now());
    ELSE
      v_month := public.competition_active_gpsl_month(v_season_id, now());
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_month := public.competition_active_gpsl_month(v_season_id, now());
  END;
  IF v_month IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'No active GPSL month');
  END IF;

  v_canon := public.gpsl_friendlies_canonical(v_club_l, v_score_l, v_club_r, v_score_r);
  v_canon_a := v_canon ->> 'canon_club_a';
  v_canon_b := v_canon ->> 'canon_club_b';
  v_score_a := (v_canon ->> 'canon_score_a')::int;
  v_score_b := (v_canon ->> 'canon_score_b')::int;

  UPDATE public.gpsl_friendly_reports
  SET status = 'expired',
      note = 'Expired — no matching opponent post'
  WHERE status = 'pending'
    AND season_id = v_season_id
    AND posted_at < now() - make_interval(hours => public.gpsl_friendlies_pending_hours());

  IF EXISTS (
    SELECT 1
    FROM public.gpsl_friendly_reports r
    WHERE r.status = 'pending'
      AND r.season_id = v_season_id
      AND r.gpsl_month = v_month
      AND r.canon_club_a = v_canon_a
      AND r.canon_club_b = v_canon_b
      AND r.canon_score_a = v_score_a
      AND r.canon_score_b = v_score_b
      AND upper(r.reporter_club_short_name) = upper(v_club)
      AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
  ) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'duplicate',
      'reason', 'You already have a pending post for this scoreline'
    );
  END IF;

  SELECT r.* INTO v_match
  FROM public.gpsl_friendly_reports r
  WHERE r.status = 'pending'
    AND r.season_id = v_season_id
    AND r.gpsl_month = v_month
    AND r.canon_club_a = v_canon_a
    AND r.canon_club_b = v_canon_b
    AND r.canon_score_a = v_score_a
    AND r.canon_score_b = v_score_b
    AND upper(r.reporter_club_short_name) <> upper(v_club)
    AND (
      upper(r.reporter_club_short_name) = upper(v_club_l)
      OR upper(r.reporter_club_short_name) = upper(v_club_r)
    )
    AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
  ORDER BY r.posted_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  INSERT INTO public.gpsl_friendly_reports (
    season_id, gpsl_month, discord_message_id, discord_user_id,
    reporter_club_short_name,
    club_left, score_left, club_right, score_right,
    canon_club_a, canon_score_a, canon_club_b, canon_score_b,
    status, posted_at, note
  ) VALUES (
    v_season_id, v_month, v_msg_key, NULL,
    v_club,
    v_club_l, v_score_l, v_club_r, v_score_r,
    v_canon_a, v_score_a, v_canon_b, v_score_b,
    CASE WHEN v_match.id IS NULL THEN 'pending' ELSE 'matched' END,
    now(),
    'Via Chat Friendlies room'
  )
  RETURNING * INTO v_report;

  IF v_match.id IS NULL THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'pending',
      'report_id', v_report.id,
      'scoreline', format('%s %s - %s %s', v_club_l, v_score_l, v_score_r, v_club_r),
      'reason', 'Waiting for opponent to post the matching result'
    );
  END IF;

  v_scoreline := format('%s %s - %s %s', v_match.club_left, v_match.score_left, v_match.score_right, v_match.club_right);

  INSERT INTO public.gpsl_friendlies (
    season_id, gpsl_month,
    club_left, score_left, club_right, score_right,
    report_1_id, report_2_id
  ) VALUES (
    v_season_id, v_month,
    v_match.club_left, v_match.score_left, v_match.club_right, v_match.score_right,
    v_match.id, v_report.id
  )
  RETURNING id INTO v_friendly_id;

  BEGIN
    v_pay_l := public.gpsl_friendlies_pay_club(
      v_season_id, v_month, v_match.club_left, v_friendly_id, v_scoreline
    );
  EXCEPTION WHEN OTHERS THEN
    v_pay_l := jsonb_build_object('paid', 0, 'skipped', left('Pay error: ' || SQLERRM, 200));
  END;

  BEGIN
    v_pay_r := public.gpsl_friendlies_pay_club(
      v_season_id, v_month, v_match.club_right, v_friendly_id, v_scoreline
    );
  EXCEPTION WHEN OTHERS THEN
    v_pay_r := jsonb_build_object('paid', 0, 'skipped', left('Pay error: ' || SQLERRM, 200));
  END;

  UPDATE public.gpsl_friendlies
  SET paid_left = coalesce((v_pay_l ->> 'paid')::numeric, 0),
      paid_right = coalesce((v_pay_r ->> 'paid')::numeric, 0),
      left_skipped_reason = v_pay_l ->> 'skipped',
      right_skipped_reason = v_pay_r ->> 'skipped'
  WHERE id = v_friendly_id;

  UPDATE public.gpsl_friendly_reports
  SET status = 'matched',
      matched_friendly_id = v_friendly_id
  WHERE id IN (v_match.id, v_report.id);

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'matched',
    'friendly_id', v_friendly_id,
    'scoreline', v_scoreline,
    'paid_left', coalesce((v_pay_l ->> 'paid')::numeric, 0),
    'paid_right', coalesce((v_pay_r ->> 'paid')::numeric, 0),
    'left_skipped', v_pay_l ->> 'skipped',
    'right_skipped', v_pay_r ->> 'skipped',
    'report_id', v_report.id,
    'matched_report_id', v_match.id
  );
END;
$$;

-- Post approaching-fixture prompts into the matchday room (idempotent per fixture).
CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_post_due_prompts(
  p_within_hours int DEFAULT 36
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_hours int := least(greatest(coalesce(p_within_hours, 36), 1), 72);
  v_as uuid;
  r record;
  v_home_tag text;
  v_away_tag text;
  v_body text;
  v_mid bigint;
  v_n int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  -- Reuse any stable user as system poster (prefer current user)
  v_as := v_uid;

  FOR r IN
    SELECT f.id,
           f.home_club_short_name,
           f.away_club_short_name,
           f.kickoff_at,
           f.competition,
           f.gpsl_month
    FROM public.competition_fixtures f
    WHERE f.kickoff_at IS NOT NULL
      AND f.kickoff_at BETWEEN now() - interval '1 hour' AND now() + make_interval(hours => v_hours)
      AND coalesce(f.status, '') NOT IN ('played', 'cancelled', 'forfeit')
      AND NOT EXISTS (
        SELECT 1 FROM public.gpsl_chat_matchday_prompts p WHERE p.fixture_id = f.id
      )
    ORDER BY f.kickoff_at ASC
    LIMIT 20
  LOOP
    SELECT public.owner_registry_resolve_tag(c.owner_id) INTO v_home_tag
    FROM public."Clubs" c WHERE c."ShortName" = r.home_club_short_name LIMIT 1;
    SELECT public.owner_registry_resolve_tag(c.owner_id) INTO v_away_tag
    FROM public."Clubs" c WHERE c."ShortName" = r.away_club_short_name LIMIT 1;

    v_body := format(
      E'Matchday approaching — %s vs %s%s%s\n@%s @%s\nHome (%s): please share the eFootball room number here.\nMatchday Experience: matchday_experience.html?fixture=%s',
      r.home_club_short_name,
      r.away_club_short_name,
      CASE WHEN r.competition IS NOT NULL THEN ' · ' || r.competition ELSE '' END,
      CASE WHEN r.kickoff_at IS NOT NULL THEN E'\nKick-off: ' || to_char(r.kickoff_at AT TIME ZONE 'Europe/London', 'Dy DD Mon HH24:MI') || ' UK' ELSE '' END,
      coalesce(nullif(btrim(v_home_tag), ''), r.home_club_short_name),
      coalesce(nullif(btrim(v_away_tag), ''), r.away_club_short_name),
      r.home_club_short_name,
      r.id::text
    );

    BEGIN
      v_mid := public.gpsl_chat_post_system(
        v_body,
        v_as,
        'matchday',
        'matchday_prompt:' || r.id::text
      );
    EXCEPTION WHEN OTHERS THEN
      v_mid := NULL;
    END;

    IF v_mid IS NOT NULL THEN
      INSERT INTO public.gpsl_chat_matchday_prompts (fixture_id, message_id)
      VALUES (r.id, v_mid)
      ON CONFLICT (fixture_id) DO NOTHING;
      v_n := v_n + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'posted', v_n);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_side_preview(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_friendlies_chat_report_score(text, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_matchday_post_due_prompts(int) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_side_preview(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_friendlies_chat_report_score(text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_matchday_post_due_prompts(int) TO authenticated;

NOTIFY pgrst, 'reload schema';
