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

-- Recover member owner_id from internal side key M:<uuidhex>
CREATE OR REPLACE FUNCTION public.gpsl_member_owner_id_from_side_key(p_key text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_hex text;
  v_uuid text;
BEGIN
  v_hex := lower(nullif(btrim(coalesce(p_key, '')), ''));
  IF v_hex IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_hex LIKE 'm:%' THEN
    v_hex := substr(v_hex, 3);
  END IF;
  v_hex := replace(v_hex, '-', '');
  IF v_hex !~ '^[0-9a-f]{32}$' THEN
    RETURN NULL;
  END IF;
  v_uuid := substr(v_hex, 1, 8) || '-' ||
            substr(v_hex, 9, 4) || '-' ||
            substr(v_hex, 13, 4) || '-' ||
            substr(v_hex, 17, 4) || '-' ||
            substr(v_hex, 21, 12);
  BEGIN
    RETURN v_uuid::uuid;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
END;
$$;

-- Display label for a friendly side: @Tag for members, club code for clubs.
CREATE OR REPLACE FUNCTION public.gpsl_friendly_side_label(
  p_kind text,
  p_club_code text,
  p_member_owner_id uuid DEFAULT NULL,
  p_member_tag text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kind text := lower(nullif(btrim(coalesce(p_kind, '')), ''));
  v_code text := nullif(btrim(coalesce(p_club_code, '')), '');
  v_owner uuid := p_member_owner_id;
  v_tag text;
BEGIN
  IF v_kind IS NULL AND v_code LIKE 'M:%' THEN
    v_kind := 'member';
  END IF;
  IF v_kind IS NULL AND v_code LIKE '@%' THEN
    RETURN v_code;
  END IF;
  IF coalesce(v_kind, 'club') <> 'member' AND (v_code IS NULL OR v_code NOT LIKE 'M:%') THEN
    RETURN coalesce(v_code, '?');
  END IF;

  IF v_owner IS NULL AND v_code LIKE 'M:%' THEN
    v_owner := public.gpsl_member_owner_id_from_side_key(v_code);
  END IF;

  v_tag := nullif(btrim(coalesce(p_member_tag, '')), '');
  IF v_tag LIKE '@%' THEN
    v_tag := substr(v_tag, 2);
  END IF;

  IF v_tag IS NULL AND v_owner IS NOT NULL THEN
    BEGIN
      v_tag := nullif(btrim(public.owner_registry_resolve_tag(v_owner)), '');
    EXCEPTION WHEN OTHERS THEN
      v_tag := NULL;
    END;
  END IF;

  IF v_tag IS NULL AND v_owner IS NOT NULL THEN
    SELECT nullif(btrim(r.owner_tag), '') INTO v_tag
    FROM public.gpsl_owner_registry r
    WHERE r.owner_id = v_owner;
  END IF;

  IF v_tag IS NULL AND v_code LIKE '@%' THEN
    v_tag := substr(v_code, 2);
  END IF;

  IF v_tag IS NULL OR lower(v_tag) IN ('member', 'members') THEN
    -- Last resort: any chat display_tag for this user
    IF v_owner IS NOT NULL THEN
      SELECT nullif(btrim(m.display_tag), '') INTO v_tag
      FROM public.gpsl_chat_messages m
      WHERE m.user_id = v_owner
        AND m.deleted_at IS NULL
        AND nullif(btrim(m.display_tag), '') IS NOT NULL
        AND lower(m.display_tag) NOT IN ('gpsl', 'member', 'members')
      ORDER BY m.id DESC
      LIMIT 1;
    END IF;
  END IF;

  IF v_tag IS NULL OR lower(v_tag) = 'member' THEN
    RETURN '@member';
  END IF;
  RETURN '@' || v_tag;
END;
$$;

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
          public.gpsl_friendly_side_label(
            f.left_kind, f.club_left, f.left_member_owner_id, f.left_member_tag
          ) AS club_left,
          f.score_left,
          public.gpsl_friendly_side_label(
            f.right_kind, f.club_right, f.right_member_owner_id, f.right_member_tag
          ) AS club_right,
          f.score_right,
          f.gpsl_month,
          f.paid_left,
          f.paid_right,
          CASE
            WHEN coalesce(f.left_kind, 'club') = 'member' OR f.club_left LIKE 'M:%' THEN 'member'
            ELSE 'club'
          END AS left_kind,
          CASE
            WHEN coalesce(f.right_kind, 'club') = 'member' OR f.club_right LIKE 'M:%' THEN 'member'
            ELSE 'club'
          END AS right_kind,
          nullif(
            ltrim(
              public.gpsl_friendly_side_label(
                f.left_kind, f.club_left, f.left_member_owner_id, f.left_member_tag
              ),
              '@'
            ),
            ''
          ) AS left_member_tag,
          nullif(
            ltrim(
              public.gpsl_friendly_side_label(
                f.right_kind, f.club_right, f.right_member_owner_id, f.right_member_tag
              ),
              '@'
            ),
            ''
          ) AS right_member_tag
        FROM public.gpsl_friendlies f
        WHERE (v_month IS NULL OR f.gpsl_month = v_month)
          AND (
            (v_club IS NOT NULL AND (
              (coalesce(f.left_kind, 'club') = 'club' AND f.club_left NOT LIKE 'M:%'
                AND upper(f.club_left) = upper(v_club))
              OR (coalesce(f.right_kind, 'club') = 'club' AND f.club_right NOT LIKE 'M:%'
                AND upper(f.club_right) = upper(v_club))
            ))
            OR f.left_member_owner_id = v_uid
            OR f.right_member_owner_id = v_uid
            OR public.gpsl_member_owner_id_from_side_key(f.club_left) = v_uid
            OR public.gpsl_member_owner_id_from_side_key(f.club_right) = v_uid
          )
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
      'blurb', 'Post @TagA 2 - 1 @TagB — club owners or clubless members; both sides must post the same score.',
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
-- Club↔club or clubless-member↔club (member side stored/displayed as @tag).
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
  v_my_club text;
  v_owner_l uuid;
  v_owner_r uuid;
  v_club_l text;
  v_club_r text;
  v_kind_l text;
  v_kind_r text;
  v_member_id uuid;
  v_member_tag text;
  v_member_score int;
  v_club_code text;
  v_club_score int;
  v_club_on_left boolean;
  v_reporter_kind text;
  v_side_l text;
  v_side_r text;
  v_left_member_id uuid;
  v_right_member_id uuid;
  v_left_member_tag text;
  v_right_member_tag text;
  v_reporter_club text;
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
  v_label_l text;
  v_label_r text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'auth');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.gpsl_owner_registry r WHERE r.owner_id = v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'GPSL account required');
  END IF;

  SELECT upper(c."ShortName") INTO v_my_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_uid AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName"
  LIMIT 1;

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
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Unknown tag in scoreline');
  END IF;
  IF v_owner_l = v_owner_r THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Both sides must be different people');
  END IF;

  SELECT upper(c."ShortName") INTO v_club_l
  FROM public."Clubs" c
  WHERE c.owner_id = v_owner_l AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName" LIMIT 1;
  SELECT upper(c."ShortName") INTO v_club_r
  FROM public."Clubs" c
  WHERE c.owner_id = v_owner_r AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName" LIMIT 1;

  v_kind_l := CASE WHEN v_club_l IS NULL THEN 'member' ELSE 'club' END;
  v_kind_r := CASE WHEN v_club_r IS NULL THEN 'member' ELSE 'club' END;

  IF v_kind_l = 'member' AND v_kind_r = 'member' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'ignored',
      'reason', 'Member vs member friendlies are not supported — one side needs a club'
    );
  END IF;

  -- Reporter must be one of the two tagged sides
  IF v_uid <> v_owner_l AND v_uid <> v_owner_r THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'ignored',
      'reason', 'Your @tag must be one of the two sides in the scoreline'
    );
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

  UPDATE public.gpsl_friendly_reports
  SET status = 'expired',
      note = 'Expired — no matching opponent post'
  WHERE status = 'pending'
    AND season_id = v_season_id
    AND posted_at < now() - make_interval(hours => public.gpsl_friendlies_pending_hours());

  -- ---------- Club ↔ club ----------
  IF v_kind_l = 'club' AND v_kind_r = 'club' THEN
    IF v_my_club IS NULL OR (v_my_club <> v_club_l AND v_my_club <> v_club_r) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 'ignored',
        'reason', format('Your club (%s) is not in this scoreline', coalesce(v_my_club, 'none'))
      );
    END IF;

    v_canon := public.gpsl_friendlies_canonical(v_club_l, v_score_l, v_club_r, v_score_r);
    v_canon_a := v_canon ->> 'canon_club_a';
    v_canon_b := v_canon ->> 'canon_club_b';
    v_score_a := (v_canon ->> 'canon_score_a')::int;
    v_score_b := (v_canon ->> 'canon_score_b')::int;
    v_label_l := v_club_l;
    v_label_r := v_club_r;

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
        AND coalesce(r.left_kind, 'club') = 'club'
        AND coalesce(r.right_kind, 'club') = 'club'
        AND upper(coalesce(r.reporter_club_short_name, '')) = v_my_club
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
      AND coalesce(r.left_kind, 'club') = 'club'
      AND coalesce(r.right_kind, 'club') = 'club'
      AND upper(coalesce(r.reporter_club_short_name, '')) <> v_my_club
      AND (
        upper(coalesce(r.reporter_club_short_name, '')) = v_club_l
        OR upper(coalesce(r.reporter_club_short_name, '')) = v_club_r
      )
      AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
    ORDER BY r.posted_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    INSERT INTO public.gpsl_friendly_reports (
      season_id, gpsl_month, discord_message_id, discord_user_id,
      reporter_club_short_name, reporter_member_owner_id,
      club_left, score_left, club_right, score_right,
      left_kind, right_kind,
      canon_club_a, canon_score_a, canon_club_b, canon_score_b,
      status, posted_at, note
    ) VALUES (
      v_season_id, v_month, v_msg_key, NULL,
      v_my_club, NULL,
      v_club_l, v_score_l, v_club_r, v_score_r,
      'club', 'club',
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
        'scoreline', format('%s %s - %s %s', v_label_l, v_score_l, v_score_r, v_label_r),
        'reason', 'Waiting for opponent to post the matching result'
      );
    END IF;

    v_scoreline := format(
      '%s %s - %s %s',
      v_match.club_left, v_match.score_left, v_match.score_right, v_match.club_right
    );

    INSERT INTO public.gpsl_friendlies (
      season_id, gpsl_month,
      club_left, score_left, club_right, score_right,
      left_kind, right_kind,
      report_1_id, report_2_id
    ) VALUES (
      v_season_id, v_month,
      v_match.club_left, v_match.score_left, v_match.club_right, v_match.score_right,
      'club', 'club',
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
      'kind', 'club',
      'friendly_id', v_friendly_id,
      'scoreline', v_scoreline,
      'paid_left', coalesce((v_pay_l ->> 'paid')::numeric, 0),
      'paid_right', coalesce((v_pay_r ->> 'paid')::numeric, 0),
      'left_skipped', v_pay_l ->> 'skipped',
      'right_skipped', v_pay_r ->> 'skipped',
      'report_id', v_report.id,
      'matched_report_id', v_match.id
    );
  END IF;

  -- ---------- Clubless member ↔ club ----------
  IF v_kind_l = 'member' THEN
    v_member_id := v_owner_l;
    v_member_tag := v_tag_l;
    v_member_score := v_score_l;
    v_club_code := v_club_r;
    v_club_score := v_score_r;
    v_club_on_left := false;
  ELSE
    v_member_id := v_owner_r;
    v_member_tag := v_tag_r;
    v_member_score := v_score_r;
    v_club_code := v_club_l;
    v_club_score := v_score_l;
    v_club_on_left := true;
  END IF;

  IF v_uid = v_member_id THEN
    v_reporter_kind := 'member';
    v_reporter_club := NULL;
  ELSE
    v_reporter_kind := 'club';
    IF v_my_club IS NULL OR v_my_club <> v_club_code THEN
      RETURN jsonb_build_object(
        'ok', false,
        'status', 'ignored',
        'reason', format('Your club (%s) is not in this scoreline', coalesce(v_my_club, 'none'))
      );
    END IF;
    v_reporter_club := v_my_club;
  END IF;

  IF v_club_on_left THEN
    v_side_l := v_club_code;
    v_side_r := public.gpsl_member_side_key(v_member_id);
    v_kind_l := 'club';
    v_kind_r := 'member';
    v_left_member_id := NULL;
    v_right_member_id := v_member_id;
    v_left_member_tag := NULL;
    v_right_member_tag := v_member_tag;
    v_score_l := v_club_score;
    v_score_r := v_member_score;
  ELSE
    v_side_l := public.gpsl_member_side_key(v_member_id);
    v_side_r := v_club_code;
    v_kind_l := 'member';
    v_kind_r := 'club';
    v_left_member_id := v_member_id;
    v_right_member_id := NULL;
    v_left_member_tag := v_member_tag;
    v_right_member_tag := NULL;
    v_score_l := v_member_score;
    v_score_r := v_club_score;
  END IF;

  v_label_l := CASE WHEN v_kind_l = 'member' THEN '@' || v_left_member_tag ELSE v_side_l END;
  v_label_r := CASE WHEN v_kind_r = 'member' THEN '@' || v_right_member_tag ELSE v_side_r END;

  v_canon := public.gpsl_friendlies_canonical(v_side_l, v_score_l, v_side_r, v_score_r);
  v_canon_a := v_canon ->> 'canon_club_a';
  v_canon_b := v_canon ->> 'canon_club_b';
  v_score_a := (v_canon ->> 'canon_score_a')::int;
  v_score_b := (v_canon ->> 'canon_score_b')::int;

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
      AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
      AND (
        (v_reporter_kind = 'club' AND upper(coalesce(r.reporter_club_short_name, '')) = v_reporter_club)
        OR (v_reporter_kind = 'member' AND r.reporter_member_owner_id = v_member_id)
      )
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
    AND r.posted_at >= now() - make_interval(hours => public.gpsl_friendlies_pending_hours())
    AND (
      (v_reporter_kind = 'club'
        AND r.reporter_member_owner_id = v_member_id
        AND (
          (r.left_kind = 'member' AND r.left_member_owner_id = v_member_id)
          OR (r.right_kind = 'member' AND r.right_member_owner_id = v_member_id)
        ))
      OR (v_reporter_kind = 'member'
        AND upper(coalesce(r.reporter_club_short_name, '')) = v_club_code
        AND (
          (r.left_kind = 'club' AND upper(r.club_left) = v_club_code)
          OR (r.right_kind = 'club' AND upper(r.club_right) = v_club_code)
        ))
    )
  ORDER BY r.posted_at ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  INSERT INTO public.gpsl_friendly_reports (
    season_id, gpsl_month, discord_message_id, discord_user_id,
    reporter_club_short_name, reporter_member_owner_id,
    club_left, score_left, club_right, score_right,
    left_kind, right_kind,
    left_member_owner_id, right_member_owner_id,
    left_member_tag, right_member_tag,
    canon_club_a, canon_score_a, canon_club_b, canon_score_b,
    status, posted_at, note
  ) VALUES (
    v_season_id, v_month, v_msg_key, NULL,
    v_reporter_club,
    CASE WHEN v_reporter_kind = 'member' THEN v_member_id ELSE NULL END,
    v_side_l, v_score_l, v_side_r, v_score_r,
    v_kind_l, v_kind_r,
    v_left_member_id, v_right_member_id,
    v_left_member_tag, v_right_member_tag,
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
      'kind', 'member',
      'report_id', v_report.id,
      'scoreline', format('%s %s - %s %s', v_label_l, v_score_l, v_score_r, v_label_r),
      'reason', 'Waiting for opponent to post the matching result'
    );
  END IF;

  v_scoreline := format(
    '%s %s - %s %s',
    CASE WHEN v_match.left_kind = 'member' THEN '@' || coalesce(v_match.left_member_tag, 'member')
         ELSE v_match.club_left END,
    v_match.score_left,
    v_match.score_right,
    CASE WHEN v_match.right_kind = 'member' THEN '@' || coalesce(v_match.right_member_tag, 'member')
         ELSE v_match.club_right END
  );

  INSERT INTO public.gpsl_friendlies (
    season_id, gpsl_month,
    club_left, score_left, club_right, score_right,
    left_kind, right_kind,
    left_member_owner_id, right_member_owner_id,
    left_member_tag, right_member_tag,
    report_1_id, report_2_id
  ) VALUES (
    v_season_id, v_month,
    v_match.club_left, v_match.score_left, v_match.club_right, v_match.score_right,
    v_match.left_kind, v_match.right_kind,
    v_match.left_member_owner_id, v_match.right_member_owner_id,
    v_match.left_member_tag, v_match.right_member_tag,
    v_match.id, v_report.id
  )
  RETURNING id INTO v_friendly_id;

  BEGIN
    IF v_match.left_kind = 'club' THEN
      v_pay_l := public.gpsl_friendlies_pay_club(
        v_season_id, v_month, v_match.club_left, v_friendly_id, v_scoreline
      );
    ELSE
      v_pay_l := public.gpsl_friendlies_pay_member(
        v_season_id, v_month, v_match.left_member_owner_id, v_friendly_id, v_scoreline
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_pay_l := jsonb_build_object('paid', 0, 'skipped', left('Pay error: ' || SQLERRM, 200));
  END;

  BEGIN
    IF v_match.right_kind = 'club' THEN
      v_pay_r := public.gpsl_friendlies_pay_club(
        v_season_id, v_month, v_match.club_right, v_friendly_id, v_scoreline
      );
    ELSE
      v_pay_r := public.gpsl_friendlies_pay_member(
        v_season_id, v_month, v_match.right_member_owner_id, v_friendly_id, v_scoreline
      );
    END IF;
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
    'kind', 'member',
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

-- Backfill member owner ids from M:<hex> keys, then tags.
UPDATE public.gpsl_friendlies f
SET left_member_owner_id = coalesce(
      f.left_member_owner_id,
      public.gpsl_member_owner_id_from_side_key(f.club_left)
    ),
    left_kind = 'member'
WHERE f.club_left LIKE 'M:%'
  AND (f.left_member_owner_id IS NULL OR coalesce(f.left_kind, 'club') <> 'member');

UPDATE public.gpsl_friendlies f
SET right_member_owner_id = coalesce(
      f.right_member_owner_id,
      public.gpsl_member_owner_id_from_side_key(f.club_right)
    ),
    right_kind = 'member'
WHERE f.club_right LIKE 'M:%'
  AND (f.right_member_owner_id IS NULL OR coalesce(f.right_kind, 'club') <> 'member');

UPDATE public.gpsl_friendlies f
SET left_member_tag = nullif(
      ltrim(
        public.gpsl_friendly_side_label(
          'member', f.club_left, f.left_member_owner_id, f.left_member_tag
        ),
        '@'
      ),
      ''
    )
WHERE coalesce(f.left_kind, 'club') = 'member'
  OR f.club_left LIKE 'M:%';

UPDATE public.gpsl_friendlies f
SET right_member_tag = nullif(
      ltrim(
        public.gpsl_friendly_side_label(
          'member', f.club_right, f.right_member_owner_id, f.right_member_tag
        ),
        '@'
      ),
      ''
    )
WHERE coalesce(f.right_kind, 'club') = 'member'
  OR f.club_right LIKE 'M:%';

UPDATE public.gpsl_friendly_reports r
SET left_member_owner_id = coalesce(
      r.left_member_owner_id,
      public.gpsl_member_owner_id_from_side_key(r.club_left)
    ),
    left_kind = 'member'
WHERE r.club_left LIKE 'M:%'
  AND (r.left_member_owner_id IS NULL OR coalesce(r.left_kind, 'club') <> 'member');

UPDATE public.gpsl_friendly_reports r
SET right_member_owner_id = coalesce(
      r.right_member_owner_id,
      public.gpsl_member_owner_id_from_side_key(r.club_right)
    ),
    right_kind = 'member'
WHERE r.club_right LIKE 'M:%'
  AND (r.right_member_owner_id IS NULL OR coalesce(r.right_kind, 'club') <> 'member');

UPDATE public.gpsl_friendly_reports r
SET left_member_tag = nullif(
      ltrim(
        public.gpsl_friendly_side_label(
          'member', r.club_left, r.left_member_owner_id, r.left_member_tag
        ),
        '@'
      ),
      ''
    )
WHERE coalesce(r.left_kind, 'club') = 'member'
  OR r.club_left LIKE 'M:%';

UPDATE public.gpsl_friendly_reports r
SET right_member_tag = nullif(
      ltrim(
        public.gpsl_friendly_side_label(
          'member', r.club_right, r.right_member_owner_id, r.right_member_tag
        ),
        '@'
      ),
      ''
    )
WHERE coalesce(r.right_kind, 'club') = 'member'
  OR r.club_right LIKE 'M:%';

-- Don't persist the literal fallback "member" as if it were a real tag.
UPDATE public.gpsl_friendlies
SET left_member_tag = NULL
WHERE lower(nullif(btrim(left_member_tag), '')) = 'member';
UPDATE public.gpsl_friendlies
SET right_member_tag = NULL
WHERE lower(nullif(btrim(right_member_tag), '')) = 'member';
UPDATE public.gpsl_friendly_reports
SET left_member_tag = NULL
WHERE lower(nullif(btrim(left_member_tag), '')) = 'member';
UPDATE public.gpsl_friendly_reports
SET right_member_tag = NULL
WHERE lower(nullif(btrim(right_member_tag), '')) = 'member';

REVOKE ALL ON FUNCTION public.gpsl_member_owner_id_from_side_key(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_friendly_side_label(text, text, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_side_preview(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_friendlies_chat_report_score(text, bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_matchday_post_due_prompts(int) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_member_owner_id_from_side_key(text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_friendly_side_label(text, text, uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_side_preview(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_friendlies_chat_report_score(text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_matchday_post_due_prompts(int) TO authenticated;

NOTIFY pgrst, 'reload schema';
