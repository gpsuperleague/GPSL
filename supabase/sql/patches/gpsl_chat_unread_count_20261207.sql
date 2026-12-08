-- Nav badge: unread message count per room (after last_read). No read-state → 0 (avoid first-visit spam).
NOTIFY pgrst, 'reload schema';

-- VOLATILE: supabase-js POSTs; STABLE would 405 after apply.
CREATE OR REPLACE FUNCTION public.gpsl_chat_unread_count(p_room text DEFAULT 'league')
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_last bigint;
  v_count int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'count', 0);
  END IF;

  IF to_regclass('public.gpsl_chat_read_state') IS NULL
     OR to_regclass('public.gpsl_chat_messages') IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'count', 0, 'room_key', v_room);
  END IF;

  SELECT r.last_read_message_id INTO v_last
  FROM public.gpsl_chat_read_state r
  WHERE r.user_id = v_uid
    AND r.room_key = v_room;

  -- Never opened this room → no nav badge spam.
  IF v_last IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'count', 0, 'room_key', v_room, 'seen', false);
  END IF;

  SELECT count(*)::int INTO v_count
  FROM public.gpsl_chat_messages m
  WHERE m.deleted_at IS NULL
    AND m.room_key = v_room
    AND m.id > v_last
    AND m.user_id IS DISTINCT FROM v_uid;

  IF v_count > 999 THEN
    v_count := 999;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'count', coalesce(v_count, 0),
    'room_key', v_room,
    'seen', true,
    'last_read_message_id', v_last
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_unread_count(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_unread_count(text) TO authenticated;

SELECT to_regprocedure('public.gpsl_chat_unread_count(text)') IS NOT NULL AS unread_fn;
