-- Chat @mention notices: badge count + dismissible index (replaces inbox pings).

CREATE TABLE IF NOT EXISTS public.gpsl_chat_mention_notices (
  id bigserial PRIMARY KEY,
  recipient_user_id uuid NOT NULL,
  message_id bigint NOT NULL REFERENCES public.gpsl_chat_messages(id) ON DELETE CASCADE,
  from_user_id uuid NULL,
  from_tag text NULL,
  body_snip text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  dismissed_at timestamptz NULL,
  CONSTRAINT gpsl_chat_mention_notices_unique UNIQUE (recipient_user_id, message_id)
);

CREATE INDEX IF NOT EXISTS gpsl_chat_mention_notices_recipient_open_idx
  ON public.gpsl_chat_mention_notices (recipient_user_id, created_at DESC)
  WHERE dismissed_at IS NULL;

ALTER TABLE public.gpsl_chat_mention_notices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_chat_mention_notices_select ON public.gpsl_chat_mention_notices;
CREATE POLICY gpsl_chat_mention_notices_select ON public.gpsl_chat_mention_notices
  FOR SELECT TO authenticated
  USING (recipient_user_id = auth.uid());

GRANT SELECT ON public.gpsl_chat_mention_notices TO authenticated;
GRANT ALL ON public.gpsl_chat_mention_notices TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.gpsl_chat_mention_notices_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.gpsl_chat_notify_mentions(
  p_message_id bigint,
  p_from_uid uuid,
  p_from_tag text,
  p_body text
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_body text := coalesce(p_body, '');
  v_tag text;
  v_snip text;
  v_sent int := 0;
  v_seen uuid[] := ARRAY[]::uuid[];
  r record;
BEGIN
  IF p_message_id IS NULL OR btrim(v_body) = '' OR position('@' IN v_body) = 0 THEN
    RETURN 0;
  END IF;

  v_snip := left(regexp_replace(btrim(v_body), '\s+', ' ', 'g'), 180);

  FOR r IN
    SELECT
      nullif(btrim(public.owner_registry_resolve_tag(reg.owner_id)), '') AS tag,
      reg.owner_id
    FROM public.gpsl_owner_registry reg
    WHERE nullif(btrim(public.owner_registry_resolve_tag(reg.owner_id)), '') IS NOT NULL
    ORDER BY char_length(nullif(btrim(public.owner_registry_resolve_tag(reg.owner_id)), '')) DESC NULLS LAST
  LOOP
    v_tag := r.tag;
    IF v_tag IS NULL OR r.owner_id = p_from_uid THEN
      CONTINUE;
    END IF;
    IF r.owner_id = ANY (v_seen) THEN
      CONTINUE;
    END IF;
    IF position(lower('@' || v_tag) IN lower(v_body)) = 0 THEN
      CONTINUE;
    END IF;

    v_seen := array_append(v_seen, r.owner_id);

    INSERT INTO public.gpsl_chat_mention_notices (
      recipient_user_id, message_id, from_user_id, from_tag, body_snip
    ) VALUES (
      r.owner_id, p_message_id, p_from_uid,
      nullif(btrim(coalesce(p_from_tag, '')), ''),
      v_snip
    )
    ON CONFLICT (recipient_user_id, message_id) DO UPDATE
    SET dismissed_at = NULL,
        from_user_id = excluded.from_user_id,
        from_tag = excluded.from_tag,
        body_snip = excluded.body_snip,
        created_at = now();

    v_sent := v_sent + 1;
  END LOOP;

  RETURN v_sent;
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_mention_unread_count()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_count int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'count', 0);
  END IF;

  SELECT count(*)::int INTO v_count
  FROM public.gpsl_chat_mention_notices n
  WHERE n.recipient_user_id = v_uid
    AND n.dismissed_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'count', coalesce(v_count, 0));
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_mention_list(p_limit int DEFAULT 40)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lim int := least(greatest(coalesce(p_limit, 40), 1), 80);
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      n.id,
      n.message_id,
      n.from_tag,
      n.body_snip,
      n.created_at,
      EXISTS (
        SELECT 1 FROM public.gpsl_chat_messages m
        WHERE m.id = n.message_id AND m.deleted_at IS NULL
      ) AS message_alive
    FROM public.gpsl_chat_mention_notices n
    WHERE n.recipient_user_id = v_uid
      AND n.dismissed_at IS NULL
    ORDER BY n.created_at DESC
    LIMIT v_lim
  ) q;

  RETURN jsonb_build_object('ok', true, 'mentions', coalesce(v_rows, '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_mention_dismiss(p_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_n int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF p_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_id');
  END IF;

  UPDATE public.gpsl_chat_mention_notices
  SET dismissed_at = now()
  WHERE id = p_id
    AND recipient_user_id = v_uid
    AND dismissed_at IS NULL;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'dismissed', v_n > 0);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mention_unread_count() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mention_list(int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mention_dismiss(bigint) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_unread_count() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_list(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_dismiss(bigint) TO authenticated;

-- Backfill open notices from recent @ messages (covers tags that happened before this table existed).
DO $backfill$
DECLARE
  r record;
  v_n int := 0;
  v_got int;
BEGIN
  FOR r IN
    SELECT m.id, m.user_id, m.display_tag, m.body
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.body IS NOT NULL
      AND position('@' IN m.body) > 0
      AND m.created_at > now() - interval '14 days'
    ORDER BY m.id
  LOOP
    v_got := public.gpsl_chat_notify_mentions(r.id, r.user_id, r.display_tag, r.body);
    v_n := v_n + coalesce(v_got, 0);
  END LOOP;
  RAISE NOTICE 'chat mention backfill notices touched: %', v_n;
END
$backfill$;

SELECT jsonb_build_object(
  'table', to_regclass('public.gpsl_chat_mention_notices') IS NOT NULL,
  'count_fn', to_regprocedure('public.gpsl_chat_mention_unread_count()') IS NOT NULL,
  'list_fn', to_regprocedure('public.gpsl_chat_mention_list(int)') IS NOT NULL,
  'dismiss_fn', to_regprocedure('public.gpsl_chat_mention_dismiss(bigint)') IS NOT NULL,
  'open_notices', (
    SELECT count(*)::int FROM public.gpsl_chat_mention_notices WHERE dismissed_at IS NULL
  )
) AS report;
