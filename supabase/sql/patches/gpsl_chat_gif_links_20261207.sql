-- Widen allowed GIF / media link hosts for chat.
CREATE OR REPLACE FUNCTION public.gpsl_chat_gif_url_ok(p_url text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    p_url IS NOT NULL
    AND length(p_url) BETWEEN 12 AND 500
    AND lower(p_url) ~ '^https://'
    AND (
      lower(p_url) ~ '^https://([a-z0-9-]+\.)?tenor\.com/'
      OR lower(p_url) ~ '^https://media\d*\.tenor\.com/'
      OR lower(p_url) ~ '^https://c\.tenor\.com/'
      OR lower(p_url) ~ '^https://([a-z0-9-]+\.)?giphy\.com/'
      OR lower(p_url) ~ '^https://i\.giphy\.com/'
      OR lower(p_url) ~ '^https://media\d*\.giphy\.com/'
      OR lower(p_url) ~ '^https://media\d*\.giphy\.com/'
      OR lower(p_url) ~ '\.(gif|webp)(\?|#|$)'
    );
$$;

SELECT public.gpsl_chat_gif_url_ok('https://media.tenor.com/abc.gif') AS tenor_ok,
       public.gpsl_chat_gif_url_ok('https://c.tenor.com/x/gif.gif') AS c_tenor_ok,
       public.gpsl_chat_gif_url_ok('https://example.com/a.gif') AS direct_gif_ok;
