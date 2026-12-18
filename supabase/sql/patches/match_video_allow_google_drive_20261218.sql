-- Allow Google Drive share links for match videos and qualifying videos.
-- Hosts: drive.google.com, docs.google.com, drive.usercontent.google.com.
-- The file must be shared as anyone with the link.
-- Safe re-run. Open fresh from disk. Do not reuse the earlier paste:
-- that copy failed because the host-list check kept Windows line endings.
-- Must be run in the Supabase SQL editor. A commit alone does not apply it.
-- Discord ingest also needs:
--   supabase functions deploy discord-match-videos-ingest
--   supabase functions deploy discord-friendlies-ingest

CREATE OR REPLACE FUNCTION public.match_video_url_allowed(p_url text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  v text := btrim(coalesce(p_url, ''));
  v_host text;
BEGIN
  IF v = '' OR length(v) > 2000 THEN
    RETURN false;
  END IF;
  IF v !~* '^https://' THEN
    RETURN false;
  END IF;
  IF v ~ '[[:space:]]' OR position('@' in v) > 0 THEN
    RETURN false;
  END IF;

  v_host := lower(substring(v from '^https://([^/?:#]+)'));
  IF v_host IS NULL OR v_host = '' THEN
    RETURN false;
  END IF;
  IF left(v_host, 4) = 'www.' THEN
    v_host := substring(v_host from 5);
  END IF;

  IF v_host IN (
    'youtube.com',
    'm.youtube.com',
    'youtu.be',
    'youtube-nocookie.com'
  ) THEN
    RETURN true;
  END IF;

  IF v_host IN (
    'mega.nz',
    'mega.co.nz'
  ) THEN
    RETURN true;
  END IF;

  IF v_host IN (
    'drive.google.com',
    'docs.google.com',
    'drive.usercontent.google.com'
  ) THEN
    RETURN true;
  END IF;

  IF v_host IN (
    'cdn.discordapp.com',
    'media.discordapp.net'
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$function$;

COMMENT ON FUNCTION public.match_video_url_allowed(text) IS
  'Match videos: https YouTube, MEGA, Google Drive, or Discord CDN.';

DO $hosts$
DECLARE
  def text;
  old_hosts text := replace(replace(
    $old$'youtu.be', 'youtube.com', 'm.youtube.com', 'youtube-nocookie.com',
    'mega.nz', 'mega.co.nz'$old$,
    E'\r\n', E'\n'), E'\r', E'\n');
  new_hosts text := replace(replace(
    $new$'youtu.be', 'youtube.com', 'm.youtube.com', 'youtube-nocookie.com',
    'mega.nz', 'mega.co.nz',
    'drive.google.com', 'docs.google.com', 'drive.usercontent.google.com'$new$,
    E'\r\n', E'\n'), E'\r', E'\n');
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.owner_qualifying_submit_video(text)',
    'public.qualifying_videos_ingest_post(text,text,text,text,timestamptz)'
  ]
  LOOP
    IF to_regprocedure(fn) IS NULL THEN
      RAISE NOTICE '% missing — skipped', fn;
      CONTINUE;
    END IF;

    def := pg_get_functiondef(fn::regprocedure);
    def := replace(replace(def, E'\r\n', E'\n'), E'\r', E'\n');

    IF position('drive.google.com' in def) > 0 THEN
      RAISE NOTICE '% already allows Google Drive', fn;
      CONTINUE;
    END IF;

    IF position(old_hosts in def) = 0 THEN
      RAISE EXCEPTION '% host list was not the expected YouTube/MEGA list', fn;
    END IF;

    def := replace(def, old_hosts, new_hosts);
    def := replace(def, 'Paste a YouTube or MEGA link', 'Paste a YouTube, MEGA, or Google Drive link');
    def := replace(def, 'Use an https YouTube or MEGA link', 'Use an https YouTube, MEGA, or Google Drive link');
    def := replace(def, 'Use a YouTube or MEGA link', 'Use a YouTube, MEGA, or Google Drive link');
    EXECUTE def;
  END LOOP;
END;
$hosts$;

DO $ingest$
DECLARE
  def text;
BEGIN
  SELECT pg_get_functiondef(p.oid)
  INTO def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'match_video_ingest_attachment'
  LIMIT 1;

  IF def IS NULL THEN
    RAISE NOTICE 'match_video_ingest_attachment not found — skipped message update';
    RETURN;
  END IF;

  IF position('Google Drive' in def) > 0 THEN
    RAISE NOTICE 'ingest URL-not-allowed message already mentions Google Drive';
    RETURN;
  END IF;

  def := regexp_replace(
    def,
    'URL not allowed[^'']*',
    'URL not allowed — use https YouTube, MEGA (mega.nz), Google Drive, or a Discord video attachment'
  );
  EXECUTE def;
END;
$ingest$;

NOTIFY pgrst, 'reload schema';

SELECT
  public.match_video_url_allowed('https://drive.google.com/file/d/abc/view?usp=sharing') AS drive_ok,
  public.match_video_url_allowed('https://docs.google.com/file/d/abc/view') AS docs_ok,
  public.match_video_url_allowed('https://mega.nz/file/AbCdEfGh#key') AS mega_ok,
  public.match_video_url_allowed('https://youtu.be/xxxxxxxxxxx') AS yt_ok,
  public.match_video_url_allowed('https://example.com/video') AS other_blocked;
