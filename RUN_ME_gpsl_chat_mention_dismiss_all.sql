-- =============================================================================
-- Chat mentions: dismiss one or all open tags
--
-- Adds gpsl_chat_mention_dismiss_all(). Per-id dismiss already exists.
-- Safe to re-run. Run in the Supabase SQL editor (does not apply from a commit alone).
-- Open fresh from disk / do not reuse an old paste buffer.
-- =============================================================================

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

CREATE OR REPLACE FUNCTION public.gpsl_chat_mention_dismiss_all()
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
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'dismissed', 0);
  END IF;

  UPDATE public.gpsl_chat_mention_notices
  SET dismissed_at = now()
  WHERE recipient_user_id = v_uid
    AND dismissed_at IS NULL;

  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'dismissed', coalesce(v_n, 0));
END;
$$;

-- List all rooms by default (p_room null) so the Mentions panel can discard everywhere.
-- Passing a room still filters when callers want that.
CREATE OR REPLACE FUNCTION public.gpsl_chat_mention_list(
  p_limit integer DEFAULT 40,
  p_room text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lim int := least(greatest(coalesce(p_limit, 40), 1), 80);
  v_room text := CASE
    WHEN p_room IS NULL OR btrim(p_room) = '' THEN NULL
    ELSE public.gpsl_chat_normalize_room(p_room)
  END;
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
      n.room_key,
      EXISTS (
        SELECT 1 FROM public.gpsl_chat_messages m
        WHERE m.id = n.message_id AND m.deleted_at IS NULL
      ) AS message_alive
    FROM public.gpsl_chat_mention_notices n
    WHERE n.recipient_user_id = v_uid
      AND n.dismissed_at IS NULL
      AND (v_room IS NULL OR n.room_key = v_room)
    ORDER BY n.created_at DESC
    LIMIT v_lim
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
    'room_key', v_room,
    'mentions', coalesce(v_rows, '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_mention_dismiss(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mention_dismiss_all() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mention_list(integer, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_dismiss(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_dismiss_all() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_list(integer, text) TO authenticated;
