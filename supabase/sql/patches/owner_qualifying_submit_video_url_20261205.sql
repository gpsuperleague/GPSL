-- Let qualifying members post their film URL from the Qualifying page.
-- Discord ingest stays available; this is the same review queue.

DROP FUNCTION IF EXISTS public.owner_qualifying_submit_video();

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

REVOKE ALL ON FUNCTION public.owner_qualifying_submit_video(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_qualifying_submit_video(text) TO authenticated;
