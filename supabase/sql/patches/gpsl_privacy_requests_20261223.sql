-- GPSL privacy enquiries and account deletion requests.
-- Public web forms and signed-in app requests both use gpsl_privacy_request_submit.
-- Apply in the Supabase SQL editor. Safe re-run.
-- Needs gpsl_staff_alerts.sql first so admin gets a Staff alert.

CREATE TABLE IF NOT EXISTS public.gpsl_privacy_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('privacy', 'deletion')),
  email text NOT NULL,
  owner_tag text,
  message text,
  owner_id uuid,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid
);

CREATE INDEX IF NOT EXISTS gpsl_privacy_requests_email_created_idx
  ON public.gpsl_privacy_requests (lower(email), created_at DESC);

CREATE INDEX IF NOT EXISTS gpsl_privacy_requests_status_idx
  ON public.gpsl_privacy_requests (status, created_at DESC);

ALTER TABLE public.gpsl_privacy_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.gpsl_privacy_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.gpsl_privacy_requests TO service_role;

CREATE OR REPLACE FUNCTION public.gpsl_privacy_request_submit(
  p_kind text,
  p_email text,
  p_owner_tag text DEFAULT NULL,
  p_message text DEFAULT NULL,
  p_confirm text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_tag text := nullif(btrim(coalesce(p_owner_tag, '')), '');
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
  v_uid uuid := auth.uid();
  v_recent int := 0;
  v_id bigint;
  v_title text;
  v_body text;
BEGIN
  IF v_kind NOT IN ('privacy', 'deletion') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'kind');
  END IF;

  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'email');
  END IF;

  IF v_tag IS NOT NULL AND length(v_tag) > 80 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'tag');
  END IF;

  IF v_message IS NOT NULL AND length(v_message) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'message');
  END IF;

  IF v_kind = 'privacy' AND v_message IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'message_required');
  END IF;

  IF v_kind = 'deletion' AND lower(btrim(coalesce(p_confirm, ''))) <> 'delete my account' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'confirm', 'need', 'type delete my account');
  END IF;

  SELECT count(*) INTO v_recent
  FROM public.gpsl_privacy_requests r
  WHERE lower(r.email) = v_email
    AND r.created_at > now() - interval '24 hours';

  IF v_recent >= 3 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate');
  END IF;

  INSERT INTO public.gpsl_privacy_requests (
    kind, email, owner_tag, message, owner_id
  ) VALUES (
    v_kind, v_email, v_tag, v_message, v_uid
  )
  RETURNING id INTO v_id;

  v_title := CASE
    WHEN v_kind = 'deletion' THEN 'Account deletion request'
    ELSE 'Privacy enquiry'
  END;
  v_body := format(
    '%s from %s%s. %s',
    v_title,
    v_email,
    CASE WHEN v_tag IS NULL THEN '' ELSE ' · ' || v_tag END,
    coalesce(v_message, 'No extra message.')
  );

  BEGIN
    PERFORM public.gpsl_staff_alert_create(
      CASE WHEN v_kind = 'deletion' THEN 'account_deletion_request' ELSE 'privacy_enquiry' END,
      v_title,
      v_body,
      'admin_privacy_requests.html',
      jsonb_build_object('request_id', v_id, 'kind', v_kind, 'email', v_email),
      'privacy_request:' || v_id::text
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'kind', v_kind);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_privacy_requests_list()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT id, kind, email, owner_tag, message, owner_id, status, created_at, resolved_at
    FROM public.gpsl_privacy_requests
    ORDER BY created_at DESC
    LIMIT 200
  ) r;

  RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_privacy_request_resolve(p_request_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  UPDATE public.gpsl_privacy_requests
  SET status = 'resolved',
      resolved_at = now(),
      resolved_by = auth.uid()
  WHERE id = p_request_id
    AND status = 'open';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing');
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', p_request_id);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_privacy_request_submit(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_privacy_request_submit(text, text, text, text, text) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_privacy_requests_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_privacy_requests_list() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_privacy_request_resolve(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_privacy_request_resolve(bigint) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
