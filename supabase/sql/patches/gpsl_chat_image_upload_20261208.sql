-- =============================================================================
-- Chat screenshots / images (paste or file pick)
--
-- Adds public storage bucket gpsl-chat-media and allows those HTTPS URLs
-- (plus .png/.jpg/.jpeg/.webp) through the existing gif_url message field.
-- Safe to re-run.
-- =============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('gpsl-chat-media', 'gpsl-chat-media', true)
ON CONFLICT (id) DO UPDATE SET public = true;

UPDATE storage.buckets
SET file_size_limit = 3145728, -- 3 MiB
    allowed_mime_types = ARRAY[
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif'
    ]::text[]
WHERE id = 'gpsl-chat-media';

DROP POLICY IF EXISTS gpsl_chat_media_read ON storage.objects;
CREATE POLICY gpsl_chat_media_read ON storage.objects
  FOR SELECT TO public
  USING (bucket_id = 'gpsl-chat-media');

DROP POLICY IF EXISTS gpsl_chat_media_insert_own ON storage.objects;
CREATE POLICY gpsl_chat_media_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'gpsl-chat-media'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS gpsl_chat_media_update_own ON storage.objects;
CREATE POLICY gpsl_chat_media_update_own ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'gpsl-chat-media'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_gpsl_admin()
    )
  )
  WITH CHECK (
    bucket_id = 'gpsl-chat-media'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_gpsl_admin()
    )
  );

DROP POLICY IF EXISTS gpsl_chat_media_delete_own ON storage.objects;
CREATE POLICY gpsl_chat_media_delete_own ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'gpsl-chat-media'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_gpsl_admin()
    )
  );

CREATE OR REPLACE FUNCTION public.gpsl_chat_gif_url_ok(p_url text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    p_url IS NOT NULL
    AND length(p_url) BETWEEN 16 AND 800
    AND lower(p_url) ~ '^https://'
    AND lower(p_url) !~ '^https://(www\.)?tenor\.com/?$'
    AND lower(p_url) !~ '^https://(www\.)?tenor\.com/view/'
    AND lower(p_url) !~ '^https://(www\.)?giphy\.com/?$'
    AND (
      lower(p_url) ~ '^https://media\d*\.tenor\.com/'
      OR lower(p_url) ~ '^https://c\.tenor\.com/'
      OR lower(p_url) ~ '^https://media\.tenor\.com/'
      OR lower(p_url) ~ '^https://i\.giphy\.com/'
      OR lower(p_url) ~ '^https://media\d*\.giphy\.com/'
      OR lower(p_url) ~ '^https://([a-z0-9-]+\.)?giphy\.com/media/'
      OR lower(p_url) ~ '^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/gpsl-chat-media/'
      OR lower(p_url) ~ '\.(gif|webp|png|jpe?g)(\?|#|$)'
    );
$$;

NOTIFY pgrst, 'reload schema';
