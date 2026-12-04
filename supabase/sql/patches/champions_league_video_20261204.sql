-- Admin-only Champions League page video.
-- Public can play it. Only an admin can replace or remove it.
-- Safe re-run.

ALTER TABLE public.champions_league_edition
  ADD COLUMN IF NOT EXISTS video_path text;

UPDATE storage.buckets
SET file_size_limit = 52428800,
    allowed_mime_types = ARRAY['audio/mpeg', 'audio/mp3', 'video/mp4', 'video/webm']::text[]
WHERE id = 'champions-league';

CREATE OR REPLACE FUNCTION public.champions_league_admin_set_video(p_path text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_path text := nullif(btrim(coalesce(p_path, '')), '');
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  IF v_path IS NOT NULL AND v_path !~ '^video-[0-9]+\.(mp4|webm)$' THEN
    RAISE EXCEPTION 'That video file is not allowed';
  END IF;

  UPDATE public.champions_league_edition
  SET video_path = v_path
  WHERE id = 1;

  RETURN jsonb_build_object('ok', true, 'video_path', v_path);
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_admin_set_video(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_set_video(text) TO authenticated;

DO $board$
DECLARE
  v_def text;
  v_old text := $old$'music_path', v_ed.music_path,$old$;
  v_new text := $new$'music_path', v_ed.music_path,
    'video_path', v_ed.video_path,$new$;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.champions_league_board()'::regprocedure),
    E'\r\n',
    E'\n'
  );
  IF position('''video_path'', v_ed.video_path' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'champions_league_board music line was not found';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$board$;

SELECT jsonb_build_object(
  'column', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'champions_league_edition'
      AND column_name = 'video_path'
  ),
  'board', position(
    'video_path' IN pg_get_functiondef('public.champions_league_board()'::regprocedure)
  ) > 0
) AS ready;
