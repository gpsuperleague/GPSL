-- Switch chat GIF search from Tenor (closed to new clients) to Giphy.

ALTER TABLE public.gpsl_chat_settings
  ADD COLUMN IF NOT EXISTS giphy_api_key text NULL;

CREATE OR REPLACE FUNCTION public.gpsl_chat_tenor_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  SELECT nullif(btrim(coalesce(giphy_api_key, tenor_api_key)), '') INTO v_key
  FROM public.gpsl_chat_settings WHERE id = 1;
  RETURN jsonb_build_object(
    'ok', true,
    'configured', v_key IS NOT NULL,
    'provider', 'giphy',
    'is_staff', public.is_gpsl_admin_or_mod()
  );
END;
$$;

-- Keep old name for the chat UI; stores Giphy key.
CREATE OR REPLACE FUNCTION public.gpsl_chat_set_tenor_key(p_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text := nullif(btrim(coalesce(p_key, '')), '');
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_gpsl_admin_or_mod() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'staff_only');
  END IF;

  INSERT INTO public.gpsl_chat_settings (id, giphy_api_key, updated_at, updated_by)
  VALUES (1, v_key, now(), auth.uid())
  ON CONFLICT (id) DO UPDATE
  SET giphy_api_key = excluded.giphy_api_key,
      updated_at = now(),
      updated_by = auth.uid();

  RETURN jsonb_build_object('ok', true, 'configured', v_key IS NOT NULL, 'provider', 'giphy');
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_set_giphy_key(p_key text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.gpsl_chat_set_tenor_key(p_key);
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_tenor_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_set_tenor_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_set_giphy_key(text) TO authenticated;

SELECT jsonb_build_object(
  'giphy_col', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gpsl_chat_settings' AND column_name='giphy_api_key'
  )
) AS report;
