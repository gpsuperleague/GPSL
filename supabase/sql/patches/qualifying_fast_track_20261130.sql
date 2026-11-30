-- Fast track a qualifying member.
-- Five friendlies are logged and the video is marked approved.
-- Mid-season they can choose an empty club and handpick.
-- Between seasons they go on the club auction list.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.admin_qualifying_fast_track_apply(p_owner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_mode text;
  v_have int;
  v_need int;
  v_i int;
  v_code text;
  v_checklist jsonb;
  v_video_id bigint;
  v_status text;
  v_door text;
BEGIN
  IF p_owner_id IS NULL THEN
    RAISE EXCEPTION 'Choose an owner';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.gpsl_owner_registry r WHERE r.owner_id = p_owner_id
  ) THEN
    RAISE EXCEPTION 'That person is not on the owner board';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public."Clubs" c
    WHERE c.owner_id = p_owner_id
      AND upper(c."ShortName") <> 'FOREIGN'
      AND coalesce(c.is_archived, false) = false
  ) THEN
    RAISE EXCEPTION 'They already have a club';
  END IF;

  SELECT count(*)::int INTO v_have
  FROM public.gpsl_qualifying_friendly f
  WHERE f.owner_id = p_owner_id;

  v_need := greatest(0, 5 - coalesce(v_have, 0));
  FOR v_i IN 1..v_need LOOP
    INSERT INTO public.gpsl_qualifying_friendly (owner_id, played_on, opponent)
    VALUES (
      p_owner_id,
      CURRENT_DATE - (v_i - 1),
      'Fast track'
    );
  END LOOP;

  SELECT coalesce(jsonb_object_agg(k, to_jsonb(true)), '{}'::jsonb)
  INTO v_checklist
  FROM jsonb_object_keys(public.qualifying_checklist_labels()) AS k;

  SELECT v.id INTO v_video_id
  FROM public.gpsl_qualifying_video v
  WHERE v.owner_id = p_owner_id
    AND v.status = 'approved'
  ORDER BY v.created_at DESC
  LIMIT 1;

  IF v_video_id IS NULL THEN
    SELECT v.id INTO v_video_id
    FROM public.gpsl_qualifying_video v
    WHERE v.owner_id = p_owner_id
      AND v.status = 'submitted'
    ORDER BY v.created_at DESC
    LIMIT 1
    FOR UPDATE;

    v_code := public.owner_qualifying_upload_code(p_owner_id);

    IF v_video_id IS NULL THEN
      INSERT INTO public.gpsl_qualifying_video (
        owner_id, upload_code, status, checklist, review_note, reviewed_at, reviewed_by
      )
      VALUES (
        p_owner_id,
        v_code,
        'approved',
        v_checklist,
        'Fast track. Previous member.',
        now(),
        auth.uid()
      )
      RETURNING id INTO v_video_id;
    ELSE
      UPDATE public.gpsl_qualifying_video
      SET status = 'approved',
          checklist = v_checklist,
          review_note = 'Fast track. Previous member.',
          reviewed_at = now(),
          reviewed_by = auth.uid()
      WHERE id = v_video_id;
    END IF;
  END IF;

  v_mode := public.gpsl_owner_intake_mode();
  IF v_mode = 'mid_season' THEN
    UPDATE public.gpsl_owner_registry r
    SET status = 'member',
        waiting_list_tier = coalesce(r.waiting_list_tier, 'new'),
        status_changed_at = now()
    WHERE r.owner_id = p_owner_id
      AND r.status NOT IN ('active', 'on_absence', 'member');
    v_door := 'handpick';
  ELSE
    UPDATE public.gpsl_owner_registry r
    SET status = 'awaiting_club_auction',
        status_changed_at = now()
    WHERE r.owner_id = p_owner_id
      AND r.status NOT IN ('active', 'on_absence');
    v_door := 'club_auction';
  END IF;

  SELECT r.status INTO v_status
  FROM public.gpsl_owner_registry r
  WHERE r.owner_id = p_owner_id;

  SELECT count(*)::int INTO v_have
  FROM public.gpsl_qualifying_friendly f
  WHERE f.owner_id = p_owner_id;

  RETURN jsonb_build_object(
    'ok', true,
    'owner_id', p_owner_id,
    'friendly_count', v_have,
    'video_id', v_video_id,
    'video_status', 'approved',
    'intake', v_mode,
    'door', v_door,
    'registry_status', v_status
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_qualifying_fast_track(p_owner_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  RETURN public.admin_qualifying_fast_track_apply(p_owner_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_qualifying_fast_track_apply(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_qualifying_fast_track(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_qualifying_fast_track(uuid) TO authenticated;

-- Ultima, previous member, waiting list. Mid-season door is handpick.
SELECT public.admin_qualifying_fast_track_apply('a8269f00-e97d-46c4-99d8-6ab3e9bc2e2e');
