-- Champions League video link: also accept YouTube (unlisted works). Safe re-run.
-- A YouTube link plays inside the page with autoplay. A new-style OneDrive share cannot stream into a page.

CREATE OR REPLACE FUNCTION public.champions_league_admin_set_video_url(p_url text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  IF v_url IS NOT NULL AND (
    length(v_url) > 2000
    OR NOT (
      v_url ~* '^https://([^/?#]+\.)?1drv\.ms/'
      OR v_url ~* '^https://([^/?#]+\.)?onedrive\.live\.com/'
      OR v_url ~* '^https://[^/?#]+\.sharepoint\.com/'
      OR v_url ~* '^https://(www\.|m\.)?youtube\.com/'
      OR v_url ~* '^https://youtu\.be/'
      OR v_url ~* '^https://(www\.)?youtube-nocookie\.com/'
      OR v_url ~* '^https://github\.com/gpsuperleague/GPSL/releases/download/'
    )
  ) THEN
    RAISE EXCEPTION 'Paste a GitHub release file link for this site, a YouTube link, or a OneDrive or SharePoint share link';
  END IF;

  UPDATE public.champions_league_edition
  SET video_url = v_url
  WHERE id = 1;

  RETURN jsonb_build_object('ok', true, 'video_url', v_url);
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_admin_set_video_url(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_set_video_url(text) TO authenticated;

SELECT true AS ready;
