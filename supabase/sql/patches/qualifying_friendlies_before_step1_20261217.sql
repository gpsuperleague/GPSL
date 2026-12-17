-- Qualifying friendlies count before step 1.
-- A matched result is credited even if the tag or the times are not saved yet.
-- The member page hides those results, and the film stays locked, until step 1 is done.
-- Staff still see the held count.
-- Already-matched Discord results inside the current attempt are credited now.
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.qualifying_friendlies_credit(
  p_owner_id uuid,
  p_opponent text,
  p_played_on date,
  p_match_key text,
  p_scoreline text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF p_owner_id IS NULL OR p_match_key IS NULL THEN
    RETURN false;
  END IF;
  IF NOT public.owner_qualifying_is_subject(p_owner_id) THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.gpsl_qualifying_video v
    WHERE v.owner_id = p_owner_id AND v.status = 'approved'
  ) THEN
    RETURN false;
  END IF;

  PERFORM public.qualifying_enforce_deadlines(p_owner_id);

  INSERT INTO public.gpsl_qualifying_friendly (
    owner_id, played_on, opponent, match_key, scoreline
  )
  VALUES (
    p_owner_id,
    coalesce(p_played_on, CURRENT_DATE),
    left(btrim(coalesce(p_opponent, '')), 80),
    p_match_key,
    left(btrim(coalesce(p_scoreline, '')), 80)
  )
  ON CONFLICT (owner_id, match_key) WHERE match_key IS NOT NULL DO NOTHING;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_qualifying_state()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_subject boolean;
  v_tag text;
  v_slots int;
  v_step1 boolean;
  v_friendlies jsonb;
  v_friendly_count int;
  v_pending jsonb;
  v_video jsonb;
  v_approved boolean;
  v_grant_club text;
  v_grant_due timestamptz;
  v_window timestamptz;
  v_resets int;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('authenticated', false);
  END IF;

  PERFORM public.qualifying_enforce_deadlines(v_uid);

  v_subject := public.owner_qualifying_is_subject(v_uid);
  v_tag := nullif(btrim(coalesce(public.owner_registry_resolve_tag(v_uid), '')), '');
  v_window := public.qualifying_window_started_at(v_uid);

  SELECT w.reset_count INTO v_resets
  FROM public.gpsl_qualifying_window w
  WHERE w.owner_id = v_uid;

  SELECT count(*)::int INTO v_slots
  FROM public.gpsl_owner_registry_availability_slot s
  WHERE s.owner_id = v_uid;

  v_step1 := v_tag IS NOT NULL AND coalesce(v_slots, 0) > 0;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'id', f.id,
      'played_on', f.played_on,
      'opponent', f.opponent,
      'scoreline', f.scoreline
    )
    ORDER BY f.played_on, f.id
  ), '[]'::jsonb), count(*)::int
  INTO v_friendlies, v_friendly_count
  FROM public.gpsl_qualifying_friendly f
  WHERE f.owner_id = v_uid;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'scoreline', format('%s %s - %s %s', r.tag_left, r.score_left, r.score_right, r.tag_right),
      'posted_at', r.posted_at
    )
    ORDER BY r.posted_at DESC
  ), '[]'::jsonb)
  INTO v_pending
  FROM public.gpsl_qualifying_friendly_reports r
  WHERE r.status = 'pending'
    AND r.reporter_owner_id = v_uid
    AND r.posted_at >= now() - interval '48 hours';

  -- Held until step 1. The rows stay in the table and appear after the tag and times are saved.
  IF NOT v_step1 THEN
    v_friendlies := '[]'::jsonb;
    v_friendly_count := 0;
    v_pending := '[]'::jsonb;
  END IF;

  SELECT jsonb_build_object(
    'id', v.id,
    'status', v.status,
    'upload_code', v.upload_code,
    'video_url', v.video_url,
    'review_note', v.review_note,
    'checklist', v.checklist,
    'created_at', v.created_at
  )
  INTO v_video
  FROM public.gpsl_qualifying_video v
  WHERE v.owner_id = v_uid
  ORDER BY v.created_at DESC
  LIMIT 1;

  v_approved := coalesce(v_video->>'status', '') = 'approved';

  IF v_approved
     AND public.gpsl_owner_intake_mode() IS DISTINCT FROM 'mid_season'
     AND NOT EXISTS (
       SELECT 1 FROM public."Clubs" c
       WHERE c.owner_id = v_uid
         AND upper(c."ShortName") <> 'FOREIGN'
         AND coalesce(c.is_archived, false) = false
     )
  THEN
    UPDATE public.gpsl_owner_registry r
    SET status = 'awaiting_club_auction',
        status_changed_at = now()
    WHERE r.owner_id = v_uid
      AND r.status = 'member';
  END IF;

  SELECT upper(btrim(g.handpick_club)), g.handpick_due_at
  INTO v_grant_club, v_grant_due
  FROM public.gpsl_qualifying_grant g
  WHERE g.owner_id = v_uid
    AND (g.handpick_due_at IS NULL OR g.handpick_due_at >= now());

  RETURN jsonb_build_object(
    'authenticated', true,
    'subject', v_subject,
    'tag_done', v_tag IS NOT NULL,
    'owner_tag', v_tag,
    'availability_done', coalesce(v_slots, 0) > 0,
    'availability_slots', coalesce(v_slots, 0),
    'step1_done', v_step1,
    'friendlies', v_friendlies,
    'friendly_count', coalesce(v_friendly_count, 0),
    'friendlies_done', v_step1 AND coalesce(v_friendly_count, 0) >= 5,
    'pending', coalesce(v_pending, '[]'::jsonb),
    'upload_code', public.owner_qualifying_upload_code(v_uid),
    'video', v_video,
    'video_open', coalesce(v_video->>'status', '') = 'submitted',
    'video_approved', v_approved,
    'handpick_club', NULLIF(v_grant_club, ''),
    'handpick_due_at', v_grant_due,
    'window_started_at', v_window,
    'friendly_deadline', v_window + interval '7 days',
    'video_deadline', v_window + interval '7 days' + interval '72 hours',
    'qualifying_resets', coalesce(v_resets, 0),
    'friendly_channel', '［𝐆𝐏𝐒𝐋］𝐐𝐮𝐚𝐥𝐢𝐟𝐲𝐢𝐧𝐠-𝐅𝐫𝐢𝐞𝐧𝐝𝐥𝐢𝐞𝐬',
    'video_channel', '𝐐𝐮𝐚𝐥𝐢𝐟𝐲𝐢𝐧𝐠-𝐕𝐢𝐝𝐞𝐨𝐬'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.owner_qualifying_submit_video(p_video_url text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_state jsonb;
  v_code text;
  v_id bigint;
  v_tag text;
  v_body text;
  v_url text := btrim(coalesce(p_video_url, ''));
  v_host text;
  v_friendlies int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_state := public.owner_qualifying_state();
  IF NOT coalesce((v_state->>'subject')::boolean, false) THEN
    RAISE EXCEPTION 'Qualifying does not apply to this account';
  END IF;
  IF NOT coalesce((v_state->>'step1_done')::boolean, false) THEN
    RAISE EXCEPTION 'Set your owner tag and match availability first';
  END IF;
  IF NOT coalesce((v_state->>'friendlies_done')::boolean, false) THEN
    RAISE EXCEPTION 'Log five friendlies first';
  END IF;
  IF coalesce((v_state->>'video_approved')::boolean, false) THEN
    RAISE EXCEPTION 'Your video is already approved';
  END IF;
  IF coalesce((v_state->>'video_open')::boolean, false) THEN
    RAISE EXCEPTION 'A video is already waiting for review';
  END IF;

  IF v_url = '' THEN
    RAISE EXCEPTION 'Paste a YouTube or MEGA link';
  END IF;
  IF v_url !~ '^https://' OR v_url ~ '\s' OR position('@' IN v_url) > 0 THEN
    RAISE EXCEPTION 'Use an https YouTube or MEGA link';
  END IF;

  v_host := lower(substring(v_url from '^https://([^/]+)'));
  v_host := regexp_replace(v_host, '^www\.', '');
  IF v_host NOT IN (
    'youtu.be', 'youtube.com', 'm.youtube.com', 'youtube-nocookie.com',
    'mega.nz', 'mega.co.nz'
  ) THEN
    RAISE EXCEPTION 'Use a YouTube or MEGA link';
  END IF;

  SELECT count(*)::int INTO v_friendlies
  FROM public.gpsl_qualifying_friendly f
  WHERE f.owner_id = v_uid;
  IF coalesce(v_friendlies, 0) < 5 THEN
    RAISE EXCEPTION 'Log five friendlies first';
  END IF;

  v_code := v_state->>'upload_code';
  v_tag := coalesce(v_state->>'owner_tag', 'New member');

  INSERT INTO public.gpsl_qualifying_video (
    owner_id, upload_code, status, video_url, created_at
  )
  VALUES (
    v_uid, v_code, 'submitted', left(v_url, 500), now()
  )
  RETURNING id INTO v_id;

  v_body := format(
    E'Video: %s\n%s posted qualifying code %s from the Qualifying page.\nFriendlies logged: %s\n\nTick the matchday card on Qualifying videos.',
    v_url,
    v_tag,
    v_code,
    v_friendlies
  );

  IF to_regprocedure('public.gpsl_staff_alert_create(text,text,text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.gpsl_staff_alert_create(
      'qualifying_video',
      format('Qualifying video: %s', v_tag),
      v_body,
      'admin_qualifying.html',
      jsonb_build_object(
        'video_id', v_id,
        'owner_id', v_uid,
        'upload_code', v_code,
        'video_url', v_url,
        'source', 'site'
      ),
      format('qualifying_video:%s', v_id)
    );
  END IF;

  RETURN public.owner_qualifying_state();
END;
$function$;

CREATE OR REPLACE FUNCTION public.qualifying_videos_ingest_post(
  p_discord_message_id text,
  p_discord_user_id text,
  p_upload_code text,
  p_video_url text,
  p_posted_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_msg text := nullif(btrim(coalesce(p_discord_message_id, '')), '');
  v_discord text := nullif(btrim(coalesce(p_discord_user_id, '')), '');
  v_code text := upper(btrim(coalesce(p_upload_code, '')));
  v_url text := btrim(coalesce(p_video_url, ''));
  v_host text;
  v_hits int;
  v_owner uuid;
  v_linked text;
  v_tag text;
  v_slots int;
  v_friendlies int;
  v_id bigint;
  v_body text;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' AND NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  IF v_msg IS NULL OR v_discord IS NULL OR v_code IS NULL OR v_url = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Missing link');
  END IF;

  IF v_code !~ '^QUAL-[A-F0-9]{8}-[0-9]+$' THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Use the code from the qualifying page');
  END IF;

  IF v_url !~ '^https://' OR v_url ~ '\s' OR position('@' IN v_url) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Use an https YouTube or MEGA link');
  END IF;

  v_host := lower(substring(v_url from '^https://([^/]+)'));
  v_host := regexp_replace(v_host, '^www\.', '');
  IF v_host NOT IN (
    'youtu.be', 'youtube.com', 'm.youtube.com', 'youtube-nocookie.com',
    'mega.nz', 'mega.co.nz'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Use a YouTube or MEGA link');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gpsl_qualifying_video v
    WHERE v.discord_message_id = v_msg
  ) THEN
    RETURN jsonb_build_object('ok', true, 'status', 'duplicate', 'reason', 'Already ingested');
  END IF;

  SELECT count(*)::int,
         (array_agg(c.owner_id))[1],
         (array_agg(c.discord_user_id))[1]
  INTO v_hits, v_owner, v_linked
  FROM (
    SELECT r.owner_id, nullif(btrim(r.discord_user_id), '') AS discord_user_id
    FROM public.gpsl_owner_registry r
    JOIN auth.users u ON u.id = r.owner_id
    JOIN public.gpsl_qualifying_settings s ON s.id = 1
    WHERE u.created_at >= s.required_from
      AND (
        'QUAL-' || upper(substr(replace(r.owner_id::text, '-', ''), 1, 8))
        || '-' || (
          1 + coalesce((
            SELECT count(*)::int
            FROM public.gpsl_qualifying_video v
            WHERE v.owner_id = r.owner_id
              AND v.status = 'rejected'
          ), 0)
        )::text
      ) = v_code
  ) c;

  IF coalesce(v_hits, 0) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'That code is not the current one for a qualifying member');
  END IF;
  IF v_hits > 1 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'That code matches more than one member');
  END IF;

  IF v_linked IS NULL OR v_linked IS DISTINCT FROM v_discord THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'ignored',
      'reason', 'Post this from the Discord account linked to that GPSL profile'
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gpsl_qualifying_video v
    WHERE v.owner_id = v_owner AND v.status = 'approved'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'That recording is already approved');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gpsl_qualifying_video v
    WHERE v.owner_id = v_owner AND v.status = 'submitted'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'A recording is already with staff');
  END IF;

  IF now() > public.qualifying_window_started_at(v_owner) + interval '7 days' + interval '72 hours' THEN
    PERFORM public.qualifying_enforce_deadlines(v_owner);
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'ignored',
      'reason', 'The 72 hours after day 7 have passed. The five friendlies start again.'
    );
  END IF;

  PERFORM public.qualifying_enforce_deadlines(v_owner);

  v_tag := nullif(btrim(coalesce(public.owner_registry_resolve_tag(v_owner), '')), '');
  SELECT count(*)::int INTO v_slots
  FROM public.gpsl_owner_registry_availability_slot s
  WHERE s.owner_id = v_owner;
  IF v_tag IS NULL OR coalesce(v_slots, 0) = 0 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 'ignored',
      'reason', 'Set your owner tag and match availability first'
    );
  END IF;

  SELECT count(*)::int INTO v_friendlies
  FROM public.gpsl_qualifying_friendly f
  WHERE f.owner_id = v_owner;
  IF coalesce(v_friendlies, 0) < 5 THEN
    RETURN jsonb_build_object('ok', false, 'status', 'ignored', 'reason', 'Five friendlies have to be registered first');
  END IF;

  v_tag := coalesce(v_tag, 'New member');

  INSERT INTO public.gpsl_qualifying_video (
    owner_id, upload_code, status, video_url, discord_message_id, discord_user_id, created_at
  )
  VALUES (
    v_owner, v_code, 'submitted', left(v_url, 500), v_msg, v_discord, coalesce(p_posted_at, now())
  )
  RETURNING id INTO v_id;

  v_body := format(
    E'Video: %s\n%s posted qualifying code %s.\nFriendlies logged: %s\n\nOn the open recording, tick:\nPA3 or PA4\nAdvanced skill only\nMatch-room settings clearly shown\nManager clearly shown\nSubtactic clearly shown\nFluid formation clearly shown\nDefault formations only\nSquad clearly shown\nNo individual player instructions\nNo dragging players on the formation\nRecording runs from the settings through to the ratings',
    v_url,
    v_tag,
    v_code,
    v_friendlies
  );

  IF to_regprocedure('public.gpsl_staff_alert_create(text,text,text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.gpsl_staff_alert_create(
      'qualifying_video',
      format('Qualifying video: %s', v_tag),
      v_body,
      'admin_qualifying.html',
      jsonb_build_object('video_id', v_id, 'owner_id', v_owner, 'upload_code', v_code, 'video_url', v_url),
      format('qualifying_video:%s', v_id)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'video_id', v_id,
    'upload_code', v_code,
    'video_url', v_url
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', true, 'status', 'duplicate', 'reason', 'Already ingested');
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_qualifying_progress()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin_or_mod()
     AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION 'Staff only';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.stage_sort, x.owner_tag, x.owner_id)
    FROM (
      SELECT
        s.owner_id,
        s.email,
        coalesce(
          nullif(btrim(s.visitor_display_name), ''),
          nullif(btrim(s.visitor_username), ''),
          CASE
            WHEN s.email::text ILIKE 'discord-%@visitor.gpsl.invalid' THEN NULL
            ELSE nullif(btrim(public.owner_registry_resolve_tag(s.owner_id)), '')
          END,
          '—'
        ) AS owner_tag,
        s.tag_done,
        s.availability_slots,
        s.friendly_count,
        s.video_status,
        s.upload_code,
        s.handpick_club,
        s.handpick_due_at,
        s.friendly_deadline,
        s.video_deadline,
        s.reset_count,
        s.in_discord,
        s.discord_joined_at,
        CASE
          WHEN s.handpick_club IS NOT NULL THEN 'handpick'
          WHEN s.video_status = 'approved' THEN 'waiting_list'
          WHEN s.video_status = 'submitted' THEN 'with_staff'
          WHEN NOT (s.tag_done AND s.availability_slots > 0) THEN 'who_you_are'
          WHEN s.friendly_count >= 5 THEN 'record'
          ELSE 'friendlies'
        END AS stage,
        CASE
          WHEN s.handpick_club IS NOT NULL THEN 6
          WHEN s.video_status = 'approved' THEN 5
          WHEN s.video_status = 'submitted' THEN 4
          WHEN NOT (s.tag_done AND s.availability_slots > 0) THEN 1
          WHEN s.friendly_count >= 5 THEN 3
          ELSE 2
        END AS stage_sort
      FROM (
        SELECT
          u.id AS owner_id,
          u.email,
          vis.display_name AS visitor_display_name,
          vis.discord_username AS visitor_username,
          seen.discord_user_id IS NOT NULL AS in_discord,
          seen.joined_at AS discord_joined_at,
          CASE
            WHEN u.email::text ILIKE 'discord-%@visitor.gpsl.invalid' THEN
              EXISTS (
                SELECT 1
                FROM public.gpsl_owner_registry r
                WHERE r.owner_id = u.id
                  AND nullif(btrim(r.owner_tag), '') IS NOT NULL
              )
            ELSE nullif(btrim(public.owner_registry_resolve_tag(u.id)), '') IS NOT NULL
          END AS tag_done,
          (
            SELECT count(*)::int
            FROM public.gpsl_owner_registry_availability_slot sl
            WHERE sl.owner_id = u.id
          ) AS availability_slots,
          (
            SELECT count(*)::int
            FROM public.gpsl_qualifying_friendly f
            WHERE f.owner_id = u.id
          ) AS friendly_count,
          v.status AS video_status,
          public.owner_qualifying_upload_code(u.id) AS upload_code,
          CASE
            WHEN g.handpick_due_at IS NULL OR g.handpick_due_at >= now()
              THEN nullif(upper(btrim(g.handpick_club)), '')
            ELSE NULL
          END AS handpick_club,
          CASE
            WHEN g.handpick_due_at IS NULL OR g.handpick_due_at >= now()
              THEN g.handpick_due_at
            ELSE NULL
          END AS handpick_due_at,
          public.qualifying_window_started_at(u.id) + interval '7 days' AS friendly_deadline,
          public.qualifying_window_started_at(u.id) + interval '7 days' + interval '72 hours' AS video_deadline,
          coalesce(w.reset_count, 0) AS reset_count
        FROM auth.users u
        JOIN public.gpsl_qualifying_settings qs ON qs.id = 1
        LEFT JOIN public.gpsl_visitors vis ON vis.user_id = u.id
        LEFT JOIN public.gpsl_discord_guild_seen seen
          ON seen.discord_user_id = coalesce(
            vis.discord_user_id,
            substring(u.email::text FROM '^discord-(\d+)@visitor\.gpsl\.invalid$')
          )
        LEFT JOIN LATERAL (
          SELECT v.status
          FROM public.gpsl_qualifying_video v
          WHERE v.owner_id = u.id
          ORDER BY v.created_at DESC
          LIMIT 1
        ) v ON true
        LEFT JOIN public.gpsl_qualifying_grant g ON g.owner_id = u.id
        LEFT JOIN public.gpsl_qualifying_window w ON w.owner_id = u.id
        WHERE u.created_at >= qs.required_from
          AND NOT EXISTS (
            SELECT 1 FROM public."Clubs" c WHERE c.owner_id = u.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.gpsl_visitors vis_skip WHERE vis_skip.user_id = u.id
          )
          AND u.email::text NOT ILIKE 'discord-%@visitor.gpsl.invalid'
          AND NOT EXISTS (
            SELECT 1
            FROM public.gpsl_owner_registry r_skip
            WHERE r_skip.owner_id = u.id
              AND r_skip.status IN ('archived', 'on_break')
          )
      ) s
    ) x
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.owner_qualifying_submit_video(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_qualifying_submit_video(text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_qualifying_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_qualifying_progress() TO authenticated, service_role;

-- Credit matched results that were refused while step 1 was still open.
-- Only matches posted inside the current attempt are kept.
DO $backfill$
DECLARE
  v_key text;
  v_left_id uuid;
  v_right_id uuid;
  v_left_n int;
  v_right_n int;
  v_left_tag text;
  v_right_tag text;
  v_score_l int;
  v_score_r int;
  v_posted timestamptz;
  v_played date;
  v_scoreline text;
BEGIN
  FOR v_key IN
    SELECT DISTINCT r.matched_key
    FROM public.gpsl_qualifying_friendly_reports r
    WHERE r.status = 'matched'
      AND r.matched_key IS NOT NULL
  LOOP
    SELECT
      a.tag_left,
      a.tag_right,
      a.score_left,
      a.score_right,
      greatest(a.posted_at, b.posted_at)
    INTO
      v_left_tag, v_right_tag, v_score_l, v_score_r, v_posted
    FROM public.gpsl_qualifying_friendly_reports a
    JOIN public.gpsl_qualifying_friendly_reports b
      ON b.matched_key = a.matched_key
     AND b.id <> a.id
     AND b.status = 'matched'
    WHERE a.matched_key = v_key
      AND a.status = 'matched'
    ORDER BY a.posted_at DESC, a.id DESC
    LIMIT 1;

    IF v_left_tag IS NULL OR v_right_tag IS NULL THEN
      CONTINUE;
    END IF;

    SELECT count(*)::int INTO v_left_n
    FROM public.gpsl_owner_registry r
    WHERE upper(btrim(r.owner_tag)) = upper(btrim(v_left_tag));
    SELECT count(*)::int INTO v_right_n
    FROM public.gpsl_owner_registry r
    WHERE upper(btrim(r.owner_tag)) = upper(btrim(v_right_tag));
    IF v_left_n <> 1 OR v_right_n <> 1 THEN
      CONTINUE;
    END IF;

    SELECT r.owner_id INTO v_left_id
    FROM public.gpsl_owner_registry r
    WHERE upper(btrim(r.owner_tag)) = upper(btrim(v_left_tag));
    SELECT r.owner_id INTO v_right_id
    FROM public.gpsl_owner_registry r
    WHERE upper(btrim(r.owner_tag)) = upper(btrim(v_right_tag));

    IF v_left_id IS NULL OR v_right_id IS NULL OR v_left_id = v_right_id THEN
      CONTINUE;
    END IF;

    v_played := (coalesce(v_posted, now()) AT TIME ZONE 'Europe/London')::date;
    v_scoreline := format('%s %s - %s %s', v_left_tag, v_score_l, v_score_r, v_right_tag);

    IF public.owner_qualifying_is_subject(v_left_id) THEN
      PERFORM public.qualifying_enforce_deadlines(v_left_id);
      IF v_posted >= public.qualifying_window_started_at(v_left_id) THEN
        PERFORM public.qualifying_friendlies_credit(
          v_left_id, v_right_tag, v_played, v_key, v_scoreline
        );
      END IF;
    END IF;

    IF public.owner_qualifying_is_subject(v_right_id) THEN
      PERFORM public.qualifying_enforce_deadlines(v_right_id);
      IF v_posted >= public.qualifying_window_started_at(v_right_id) THEN
        PERFORM public.qualifying_friendlies_credit(
          v_right_id, v_left_tag, v_played, v_key, v_scoreline
        );
      END IF;
    END IF;
  END LOOP;
END;
$backfill$;

NOTIFY pgrst, 'reload schema';

SELECT
  position('v_slots' IN pg_get_functiondef('public.qualifying_friendlies_credit(uuid,text,date,text,text)'::regprocedure)) = 0 AS credit_allows_before_step1,
  position('IF NOT v_step1 THEN' IN pg_get_functiondef('public.owner_qualifying_state()'::regprocedure)) > 0 AS member_state_hides_until_step1,
  position('Set your owner tag and match availability first' IN pg_get_functiondef('public.owner_qualifying_submit_video(text)'::regprocedure)) > 0 AS site_video_needs_step1,
  position('Set your owner tag and match availability first' IN pg_get_functiondef('public.qualifying_videos_ingest_post(text,text,text,text,timestamptz)'::regprocedure)) > 0 AS discord_video_needs_step1;
