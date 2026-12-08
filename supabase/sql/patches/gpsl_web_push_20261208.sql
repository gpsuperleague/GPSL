-- =============================================================================
-- Browser Web Push for chat mentions (no Discord)
--
-- After applying:
-- 1) Deploy edge function: supabase/functions/web-push-dispatch
-- 2) Supabase Dashboard → Edge Functions → Secrets:
--      VAPID_PUBLIC_KEY  = (same as vapid_public_key below)
--      VAPID_PRIVATE_KEY = (staff-only; from coordinator / generate script)
--      VAPID_SUBJECT     = mailto:gp.superleague@gmail.com  (or your contact)
-- 3) Update gpsl_push_settings.edge_function_url + invoke_key (service_role)
--    the same way Discord feed auto-flush is wired, OR leave blank and rely
--    on client kick after chat post + optional pg_cron on gpsl_push_request_flush.
-- 4) Owners tap Alerts on Chat (or follow Learning GPSL → Browser alerts).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.gpsl_push_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT true,
  vapid_public_key text,
  edge_function_url text,
  invoke_key text,
  last_flush_at timestamptz,
  last_flush_request_id bigint,
  last_flush_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.gpsl_push_settings (id, enabled, vapid_public_key)
VALUES (
  1,
  true,
  'BBQnoXn3IMz3YF09NAdUkQoqk1XfegO_iIyradMeShahI-4dgmLkh9u2l7FB5JH4eSH_7Oa2yk2CDS3JI_mkrf8'
)
ON CONFLICT (id) DO UPDATE
SET vapid_public_key = coalesce(
      nullif(btrim(public.gpsl_push_settings.vapid_public_key), ''),
      excluded.vapid_public_key
    ),
    updated_at = now();

CREATE TABLE IF NOT EXISTS public.gpsl_push_subscriptions (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gpsl_push_subscriptions_endpoint_uidx UNIQUE (endpoint)
);

CREATE INDEX IF NOT EXISTS gpsl_push_subscriptions_user_idx
  ON public.gpsl_push_subscriptions (user_id);

ALTER TABLE public.gpsl_push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_push_subscriptions_own ON public.gpsl_push_subscriptions;
CREATE POLICY gpsl_push_subscriptions_own
  ON public.gpsl_push_subscriptions
  FOR ALL
  TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.gpsl_push_outbox (
  id bigserial PRIMARY KEY,
  recipient_user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  url text,
  collapse_tag text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS gpsl_push_outbox_pending_idx
  ON public.gpsl_push_outbox (status, id)
  WHERE status = 'pending';

ALTER TABLE public.gpsl_push_outbox ENABLE ROW LEVEL SECURITY;

-- No direct client access; service role / SECURITY DEFINER only.
DROP POLICY IF EXISTS gpsl_push_outbox_deny ON public.gpsl_push_outbox;
CREATE POLICY gpsl_push_outbox_deny
  ON public.gpsl_push_outbox
  FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.gpsl_push_public_config()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s record;
BEGIN
  SELECT enabled, nullif(btrim(vapid_public_key), '') AS vapid_public_key
  INTO s
  FROM public.gpsl_push_settings
  WHERE id = 1;

  IF NOT FOUND OR NOT coalesce(s.enabled, false) OR s.vapid_public_key IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'enabled', false, 'vapid_public_key', null);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'enabled', true,
    'vapid_public_key', s.vapid_public_key
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_push_subscribe(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_endpoint text := nullif(btrim(coalesce(p_endpoint, '')), '');
  v_p256dh text := nullif(btrim(coalesce(p_p256dh, '')), '');
  v_auth text := nullif(btrim(coalesce(p_auth, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF v_endpoint IS NULL OR v_p256dh IS NULL OR v_auth IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_args');
  END IF;
  IF NOT coalesce((SELECT enabled FROM public.gpsl_push_settings WHERE id = 1), false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'disabled');
  END IF;

  INSERT INTO public.gpsl_push_subscriptions (
    user_id, endpoint, p256dh, auth, user_agent, updated_at
  ) VALUES (
    v_uid, v_endpoint, v_p256dh, v_auth,
    nullif(left(btrim(coalesce(p_user_agent, '')), 400), ''),
    now()
  )
  ON CONFLICT (endpoint) DO UPDATE
  SET user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_agent = excluded.user_agent,
      updated_at = now();

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_push_unsubscribe(p_endpoint text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_endpoint text := nullif(btrim(coalesce(p_endpoint, '')), '');
  v_n int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  IF v_endpoint IS NULL THEN
    DELETE FROM public.gpsl_push_subscriptions WHERE user_id = v_uid;
  ELSE
    DELETE FROM public.gpsl_push_subscriptions
    WHERE user_id = v_uid AND endpoint = v_endpoint;
  END IF;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  RETURN jsonb_build_object('ok', true, 'removed', v_n);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_push_my_status()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_n int := 0;
  v_enabled boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT coalesce(enabled, false) INTO v_enabled
  FROM public.gpsl_push_settings WHERE id = 1;

  SELECT count(*)::int INTO v_n
  FROM public.gpsl_push_subscriptions
  WHERE user_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'enabled', v_enabled,
    'subscribed', v_n > 0,
    'devices', v_n
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_push_enqueue_mention()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_title text;
  v_body text;
  v_url text;
  v_tag text;
BEGIN
  IF NOT coalesce((SELECT enabled FROM public.gpsl_push_settings WHERE id = 1), false) THEN
    RETURN NEW;
  END IF;

  -- Skip self-push for group tags you posted (Mentions still rises in-app).
  IF NEW.recipient_user_id IS NOT DISTINCT FROM NEW.from_user_id THEN
    RETURN NEW;
  END IF;

  v_title := 'GPSL chat';
  IF nullif(btrim(coalesce(NEW.from_tag, '')), '') IS NOT NULL THEN
    v_title := '@' || btrim(NEW.from_tag) || ' mentioned you';
  ELSE
    v_title := 'You were mentioned in chat';
  END IF;

  v_body := left(coalesce(NEW.body_snip, 'Open Chat to read it.'), 160);
  v_url := 'chat.html?mentions=1';
  v_tag := 'gpsl-mention-' || NEW.recipient_user_id::text;

  INSERT INTO public.gpsl_push_outbox (
    recipient_user_id, title, body, url, collapse_tag, status
  ) VALUES (
    NEW.recipient_user_id, v_title, v_body, v_url, v_tag, 'pending'
  );

  BEGIN
    PERFORM public.gpsl_push_request_flush();
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gpsl_push_enqueue_mention_trg ON public.gpsl_chat_mention_notices;
CREATE TRIGGER gpsl_push_enqueue_mention_trg
  AFTER INSERT ON public.gpsl_chat_mention_notices
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_push_enqueue_mention();

-- Re-raise: dismissed cleared, or created_at bumped by ON CONFLICT DO UPDATE.
CREATE OR REPLACE FUNCTION public.gpsl_push_enqueue_mention_upd()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reraised boolean := false;
BEGIN
  IF OLD.dismissed_at IS NOT NULL AND NEW.dismissed_at IS NULL THEN
    v_reraised := true;
  ELSIF NEW.created_at IS DISTINCT FROM OLD.created_at AND NEW.dismissed_at IS NULL THEN
    v_reraised := true;
  END IF;

  IF NOT v_reraised THEN
    RETURN NEW;
  END IF;

  IF NOT coalesce((SELECT enabled FROM public.gpsl_push_settings WHERE id = 1), false) THEN
    RETURN NEW;
  END IF;
  IF NEW.recipient_user_id IS NOT DISTINCT FROM NEW.from_user_id THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.gpsl_push_outbox (
    recipient_user_id, title, body, url, collapse_tag, status
  ) VALUES (
    NEW.recipient_user_id,
    CASE
      WHEN nullif(btrim(coalesce(NEW.from_tag, '')), '') IS NOT NULL
        THEN '@' || btrim(NEW.from_tag) || ' mentioned you'
      ELSE 'You were mentioned in chat'
    END,
    left(coalesce(NEW.body_snip, 'Open Chat to read it.'), 160),
    'chat.html?mentions=1',
    'gpsl-mention-' || NEW.recipient_user_id::text,
    'pending'
  );

  BEGIN
    PERFORM public.gpsl_push_request_flush();
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gpsl_push_enqueue_mention_upd_trg ON public.gpsl_chat_mention_notices;
CREATE TRIGGER gpsl_push_enqueue_mention_upd_trg
  AFTER UPDATE OF dismissed_at, created_at ON public.gpsl_chat_mention_notices
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_push_enqueue_mention_upd();

CREATE OR REPLACE FUNCTION public.gpsl_push_request_flush()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, net
AS $function$
DECLARE
  v_url text;
  v_key text;
  v_enabled boolean;
  v_pending int;
  v_req_id bigint;
BEGIN
  SELECT s.edge_function_url, s.invoke_key, s.enabled
  INTO v_url, v_key, v_enabled
  FROM public.gpsl_push_settings s
  WHERE s.id = 1;

  IF NOT coalesce(v_enabled, false) THEN
    UPDATE public.gpsl_push_settings
    SET last_flush_error = 'push disabled',
        last_flush_at = now()
    WHERE id = 1;
    RETURN;
  END IF;

  IF v_url IS NULL OR btrim(v_url) = '' OR v_key IS NULL OR btrim(v_key) = '' THEN
    UPDATE public.gpsl_push_settings
    SET last_flush_error = 'missing edge_function_url or invoke_key',
        last_flush_at = now()
    WHERE id = 1;
    RETURN;
  END IF;

  SELECT count(*)::int INTO v_pending
  FROM public.gpsl_push_outbox
  WHERE status = 'pending';

  IF coalesce(v_pending, 0) < 1 THEN
    RETURN;
  END IF;

  v_req_id := net.http_post(
    url := btrim(v_url),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', btrim(v_key),
      'Authorization', 'Bearer ' || btrim(v_key),
      'x-gpsl-push-key', btrim(v_key)
    ),
    body := jsonb_build_object('source', 'gpsl_push_request_flush'),
    timeout_milliseconds := 15000
  );

  UPDATE public.gpsl_push_settings
  SET last_flush_at = now(),
      last_flush_request_id = v_req_id,
      last_flush_error = NULL
  WHERE id = 1;
EXCEPTION WHEN OTHERS THEN
  UPDATE public.gpsl_push_settings
  SET last_flush_at = now(),
      last_flush_error = left(SQLERRM, 400)
  WHERE id = 1;
END;
$function$;

-- Claim a batch for the edge worker (service role only).
CREATE OR REPLACE FUNCTION public.gpsl_push_claim_outbox(p_limit int DEFAULT 40)
RETURNS TABLE (
  outbox_id bigint,
  recipient_user_id uuid,
  title text,
  body text,
  url text,
  collapse_tag text,
  endpoint text,
  p256dh text,
  auth text,
  subscription_id bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lim int := least(greatest(coalesce(p_limit, 40), 1), 100);
BEGIN
  RETURN QUERY
  WITH pending AS (
    SELECT o.id
    FROM public.gpsl_push_outbox o
    WHERE o.status = 'pending'
    ORDER BY o.id
    LIMIT v_lim
    FOR UPDATE SKIP LOCKED
  ),
  bumped AS (
    UPDATE public.gpsl_push_outbox o
    SET attempts = o.attempts + 1
    FROM pending p
    WHERE o.id = p.id
    RETURNING o.id, o.recipient_user_id, o.title, o.body, o.url, o.collapse_tag
  )
  SELECT
    b.id,
    b.recipient_user_id,
    b.title,
    b.body,
    b.url,
    b.collapse_tag,
    s.endpoint,
    s.p256dh,
    s.auth,
    s.id
  FROM bumped b
  LEFT JOIN public.gpsl_push_subscriptions s
    ON s.user_id = b.recipient_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_push_mark_outbox(
  p_ids bigint[],
  p_status text,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN;
  END IF;
  UPDATE public.gpsl_push_outbox
  SET status = p_status,
      last_error = nullif(left(btrim(coalesce(p_error, '')), 400), ''),
      sent_at = CASE WHEN p_status = 'sent' THEN now() ELSE sent_at END
  WHERE id = ANY (p_ids);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_push_drop_subscription(p_endpoint text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.gpsl_push_subscriptions
  WHERE endpoint = nullif(btrim(coalesce(p_endpoint, '')), '');
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_push_public_config() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_push_subscribe(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_push_unsubscribe(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_push_my_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_push_request_flush() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_push_claim_outbox(int) TO service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_push_mark_outbox(bigint[], text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_push_drop_subscription(text) TO service_role;

-- Optional: wire auto-flush (same pattern as Discord feed). Paste service_role as invoke_key.
-- UPDATE public.gpsl_push_settings
-- SET edge_function_url = 'https://omyyogfumrjoaweuawjn.supabase.co/functions/v1/web-push-dispatch',
--     invoke_key = '<service_role_jwt>',
--     updated_at = now()
-- WHERE id = 1;

NOTIFY pgrst, 'reload schema';
