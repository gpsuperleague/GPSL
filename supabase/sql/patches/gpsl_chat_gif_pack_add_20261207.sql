-- Staff can save a GIF URL into the shared chat pack (visible to everyone).

CREATE OR REPLACE FUNCTION public.gpsl_chat_gif_pack_add(
  p_gif_url text,
  p_label text DEFAULT NULL,
  p_sort_order int DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_url text := nullif(btrim(coalesce(p_gif_url, '')), '');
  v_label text := nullif(btrim(coalesce(p_label, '')), '');
  v_id bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_gpsl_admin_or_mod() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staff_only');
  END IF;

  IF v_url IS NULL OR NOT public.gpsl_chat_gif_url_ok(v_url) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_gif');
  END IF;

  IF v_label IS NULL THEN
    v_label := 'GIF';
  END IF;

  -- Reactivate if same URL already exists.
  UPDATE public.gpsl_chat_gif_pack g
  SET active = true,
      label = v_label,
      sort_order = coalesce(p_sort_order, g.sort_order)
  WHERE lower(g.gif_url) = lower(v_url)
  RETURNING g.id INTO v_id;

  IF v_id IS NULL THEN
    INSERT INTO public.gpsl_chat_gif_pack (label, gif_url, sort_order, active)
    VALUES (v_label, v_url, coalesce(p_sort_order, 100), true)
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_gif_pack_remove(p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_gpsl_admin_or_mod() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staff_only');
  END IF;
  UPDATE public.gpsl_chat_gif_pack
  SET active = false
  WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_gif_pack_add(text, text, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_gif_pack_remove(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_gif_pack_add(text, text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_gif_pack_remove(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_gif_pack_list() TO authenticated;

SELECT jsonb_build_object(
  'add', to_regprocedure('public.gpsl_chat_gif_pack_add(text,text,int)') IS NOT NULL,
  'remove', to_regprocedure('public.gpsl_chat_gif_pack_remove(bigint)') IS NOT NULL
) AS report;
