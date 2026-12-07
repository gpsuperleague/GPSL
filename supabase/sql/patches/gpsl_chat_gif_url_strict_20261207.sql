-- Reject bare tenor.com / view pages; require real media URLs.
CREATE OR REPLACE FUNCTION public.gpsl_chat_gif_url_ok(p_url text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    p_url IS NOT NULL
    AND length(p_url) BETWEEN 16 AND 500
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
      OR lower(p_url) ~ '\.(gif|webp)(\?|#|$)'
    );
$$;

SELECT jsonb_build_object(
  'home_rejected', NOT public.gpsl_chat_gif_url_ok('https://tenor.com/'),
  'view_rejected', NOT public.gpsl_chat_gif_url_ok('https://tenor.com/view/abc'),
  'media_ok', public.gpsl_chat_gif_url_ok('https://media.tenor.com/abc/something.gif'),
  'c_ok', public.gpsl_chat_gif_url_ok('https://c.tenor.com/x/yy.gif')
) AS checks;
