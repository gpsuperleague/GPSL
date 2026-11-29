-- Admin can rewrite any Natter post body. Image, club, and month stay put.
-- Same admin gate as natter_admin_delete_post. Safe re-run.

CREATE OR REPLACE FUNCTION public.natter_admin_update_post(
  p_post_id bigint,
  p_body text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_role text := coalesce(auth.jwt() ->> 'role', '');
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_row public.natter_posts%ROWTYPE;
BEGIN
  IF public.is_gpsl_admin() IS NOT TRUE
     AND current_user NOT IN ('postgres', 'service_role')
     AND v_role <> 'service_role' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'admin_only');
  END IF;

  IF p_post_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_id');
  END IF;

  IF v_body IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty');
  END IF;

  IF char_length(v_body) > 1500 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long', 'max_chars', 1500);
  END IF;

  UPDATE public.natter_posts p
  SET body = v_body
  WHERE p.id = p_post_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'post_id', p_post_id,
    'body', v_row.body,
    'club_short_name', v_row.club_short_name,
    'gpsl_month', v_row.gpsl_month
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.natter_admin_update_post(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.natter_admin_update_post(bigint, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT to_regprocedure('public.natter_admin_update_post(bigint,text)') IS NOT NULL AS admin_edit_post;
