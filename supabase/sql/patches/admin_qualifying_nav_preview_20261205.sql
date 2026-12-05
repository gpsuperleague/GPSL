-- Staff: light nav gate + read-only owner journey for qualifying.html?owner=
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.admin_qualifying_anyone_active()
RETURNS boolean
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

  RETURN EXISTS (
    SELECT 1
    FROM auth.users u
    JOIN public.gpsl_qualifying_settings qs ON qs.id = 1
    WHERE u.created_at >= qs.required_from
      AND NOT EXISTS (
        SELECT 1 FROM public."Clubs" c WHERE c.owner_id = u.id
      )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_qualifying_anyone_active() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_qualifying_anyone_active() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_qualifying_owner_state(p_owner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := p_owner_id;
  v_subject boolean;
  v_tag text;
  v_slots int;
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
  IF NOT public.is_gpsl_admin_or_mod()
     AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION 'Staff only';
  END IF;

  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing_owner');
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

  SELECT upper(btrim(g.handpick_club)), g.handpick_due_at
  INTO v_grant_club, v_grant_due
  FROM public.gpsl_qualifying_grant g
  WHERE g.owner_id = v_uid
    AND (g.handpick_due_at IS NULL OR g.handpick_due_at >= now());

  RETURN jsonb_build_object(
    'ok', true,
    'authenticated', true,
    'staff_preview', true,
    'owner_id', v_uid,
    'subject', v_subject,
    'tag_done', v_tag IS NOT NULL,
    'owner_tag', v_tag,
    'availability_done', coalesce(v_slots, 0) > 0,
    'availability_slots', coalesce(v_slots, 0),
    'step1_done', v_tag IS NOT NULL AND coalesce(v_slots, 0) > 0,
    'friendlies', v_friendlies,
    'friendly_count', coalesce(v_friendly_count, 0),
    'friendlies_done', coalesce(v_friendly_count, 0) >= 5,
    'pending', coalesce(v_pending, '[]'::jsonb),
    'upload_code', public.owner_qualifying_upload_code(v_uid),
    'video', v_video,
    'video_open', coalesce(v_video->>'status', '') = 'submitted',
    'video_approved', v_approved,
    'handpick_club', NULLIF(v_grant_club, ''),
    'handpick_due_at', v_grant_due,
    'window_started_at', v_window,
    'friendly_deadline', CASE WHEN v_window IS NULL THEN NULL ELSE v_window + interval '7 days' END,
    'video_deadline', CASE WHEN v_window IS NULL THEN NULL ELSE v_window + interval '7 days' + interval '72 hours' END,
    'qualifying_resets', coalesce(v_resets, 0),
    'friendly_channel', '［𝐆𝐏𝐒𝐋］𝐐𝐮𝐚𝐥𝐢𝐟𝐲𝐢𝐧𝐠-𝐅𝐫𝐢𝐞𝐧𝐝𝐥𝐢𝐞𝐬',
    'video_channel', '𝐐𝐮𝐚𝐥𝐢𝐟𝐲𝐢𝐧𝐠-𝐕𝐢𝐝𝐞𝐨𝐬'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_qualifying_owner_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_qualifying_owner_state(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
