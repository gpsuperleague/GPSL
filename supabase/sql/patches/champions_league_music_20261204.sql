-- Admin-only Champions League music upload.
-- Public can play the file. Only an admin can replace or remove it.
-- Safe re-run.

ALTER TABLE public.champions_league_edition
  ADD COLUMN IF NOT EXISTS music_path text;

INSERT INTO storage.buckets (id, name, public)
VALUES ('champions-league', 'champions-league', true)
ON CONFLICT (id) DO UPDATE SET public = true;

UPDATE storage.buckets
SET file_size_limit = 12582912,
    allowed_mime_types = ARRAY['audio/mpeg', 'audio/mp3']::text[]
WHERE id = 'champions-league';

DROP POLICY IF EXISTS champions_league_music_read ON storage.objects;
CREATE POLICY champions_league_music_read ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'champions-league');

DROP POLICY IF EXISTS champions_league_music_admin_write ON storage.objects;
CREATE POLICY champions_league_music_admin_write ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'champions-league' AND public.is_gpsl_admin())
  WITH CHECK (bucket_id = 'champions-league' AND public.is_gpsl_admin());

CREATE OR REPLACE FUNCTION public.champions_league_admin_set_music(p_path text)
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

  IF v_path IS NOT NULL AND v_path !~ '^track-[0-9]+\.mp3$' THEN
    RAISE EXCEPTION 'That music file is not allowed';
  END IF;

  UPDATE public.champions_league_edition
  SET music_path = v_path
  WHERE id = 1;

  RETURN jsonb_build_object('ok', true, 'music_path', v_path);
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_admin_set_music(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_set_music(text) TO authenticated;

DO $board$
DECLARE
  v_def text;
  v_old text := $old$'status', v_ed.status,$old$;
  v_new text := $new$'status', v_ed.status,
    'music_path', v_ed.music_path,$new$;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.champions_league_board()'::regprocedure),
    E'\r\n',
    E'\n'
  );
  IF position('''music_path'', v_ed.music_path' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'champions_league_board status line was not found';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$board$;

SELECT jsonb_build_object(
  'column', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'champions_league_edition'
      AND column_name = 'music_path'
  ),
  'board', position(
    'music_path' IN pg_get_functiondef('public.champions_league_board()'::regprocedure)
  ) > 0,
  'bucket', EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'champions-league' AND public
  )
) AS ready;
