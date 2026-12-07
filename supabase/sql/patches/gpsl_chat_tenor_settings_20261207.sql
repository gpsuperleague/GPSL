-- Chat Tenor settings: staff can store API key for the GIF picker edge function.

CREATE TABLE IF NOT EXISTS public.gpsl_chat_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  tenor_api_key text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL
);

INSERT INTO public.gpsl_chat_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.gpsl_chat_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_chat_settings_staff ON public.gpsl_chat_settings;
CREATE POLICY gpsl_chat_settings_staff ON public.gpsl_chat_settings
  FOR ALL TO authenticated
  USING (public.is_gpsl_admin_or_mod())
  WITH CHECK (public.is_gpsl_admin_or_mod());

GRANT SELECT, UPDATE ON public.gpsl_chat_settings TO authenticated;
GRANT ALL ON public.gpsl_chat_settings TO service_role;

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
  SELECT nullif(btrim(tenor_api_key), '') INTO v_key
  FROM public.gpsl_chat_settings WHERE id = 1;
  RETURN jsonb_build_object(
    'ok', true,
    'configured', v_key IS NOT NULL,
    'is_staff', public.is_gpsl_admin_or_mod()
  );
END;
$$;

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

  INSERT INTO public.gpsl_chat_settings (id, tenor_api_key, updated_at, updated_by)
  VALUES (1, v_key, now(), auth.uid())
  ON CONFLICT (id) DO UPDATE
  SET tenor_api_key = excluded.tenor_api_key,
      updated_at = now(),
      updated_by = auth.uid();

  RETURN jsonb_build_object('ok', true, 'configured', v_key IS NOT NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_tenor_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_set_tenor_key(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_tenor_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_set_tenor_key(text) TO authenticated;

SELECT jsonb_build_object(
  'settings', to_regclass('public.gpsl_chat_settings') IS NOT NULL,
  'status_fn', to_regprocedure('public.gpsl_chat_tenor_status()') IS NOT NULL
) AS report;
