-- OneDrive (or SharePoint) link for the Champions League video.
-- The file stays on OneDrive. Only an admin can set or clear the link.
-- Safe re-run.

ALTER TABLE public.champions_league_edition
  ADD COLUMN IF NOT EXISTS video_url text;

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
    )
  ) THEN
    RAISE EXCEPTION 'Paste a OneDrive share link that starts with https://1drv.ms, onedrive.live.com, or a SharePoint address';
  END IF;

  UPDATE public.champions_league_edition
  SET video_url = v_url
  WHERE id = 1;

  RETURN jsonb_build_object('ok', true, 'video_url', v_url);
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_admin_set_video_url(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_set_video_url(text) TO authenticated;

DO $board$
DECLARE
  v_def text;
  v_old text := $old$'video_path', v_ed.video_path,$old$;
  v_new text := $new$'video_path', v_ed.video_path,
    'video_url', v_ed.video_url,$new$;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.champions_league_board()'::regprocedure),
    E'\r\n',
    E'\n'
  );
  IF position('''video_url'', v_ed.video_url' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'champions_league_board video line was not found';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$board$;

SELECT position(
  'video_url' IN pg_get_functiondef('public.champions_league_board()'::regprocedure)
) > 0 AS ready;
