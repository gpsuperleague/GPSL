-- Nav Chat badge + room-tab mention badges across league / matchday / friendlies / transfers.
-- Safe to re-run. VOLATILE so supabase-js POST works after apply.
NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.gpsl_chat_activity_badge()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rooms text[] := ARRAY['league', 'matchday', 'friendlies', 'transfers'];
  v_room text;
  v_last bigint;
  v_unread int;
  v_mentions int;
  v_unread_total int := 0;
  v_mention_total int := 0;
  v_rooms_json jsonb := '{}'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'auth',
      'unread_total', 0,
      'mention_total', 0,
      'nav_count', 0,
      'nav_kind', 'none',
      'rooms', '{}'::jsonb
    );
  END IF;

  FOREACH v_room IN ARRAY v_rooms LOOP
    v_unread := 0;
    v_mentions := 0;
    v_last := NULL;

    IF to_regclass('public.gpsl_chat_read_state') IS NOT NULL
       AND to_regclass('public.gpsl_chat_messages') IS NOT NULL THEN
      SELECT r.last_read_message_id INTO v_last
      FROM public.gpsl_chat_read_state r
      WHERE r.user_id = v_uid
        AND r.room_key = v_room;

      IF v_last IS NOT NULL THEN
        SELECT count(*)::int INTO v_unread
        FROM public.gpsl_chat_messages m
        WHERE m.deleted_at IS NULL
          AND m.room_key = v_room
          AND m.id > v_last
          AND m.user_id IS DISTINCT FROM v_uid;
      END IF;
    END IF;

    IF to_regclass('public.gpsl_chat_mention_notices') IS NOT NULL THEN
      SELECT count(*)::int INTO v_mentions
      FROM public.gpsl_chat_mention_notices n
      WHERE n.recipient_user_id = v_uid
        AND n.dismissed_at IS NULL
        AND n.room_key = v_room;
    END IF;

    IF v_unread > 999 THEN
      v_unread := 999;
    END IF;
    IF v_mentions > 999 THEN
      v_mentions := 999;
    END IF;

    v_unread_total := v_unread_total + coalesce(v_unread, 0);
    v_mention_total := v_mention_total + coalesce(v_mentions, 0);

    v_rooms_json := v_rooms_json || jsonb_build_object(
      v_room,
      jsonb_build_object(
        'unread', coalesce(v_unread, 0),
        'mentions', coalesce(v_mentions, 0)
      )
    );
  END LOOP;

  IF v_unread_total > 999 THEN
    v_unread_total := 999;
  END IF;
  IF v_mention_total > 999 THEN
    v_mention_total := 999;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'unread_total', v_unread_total,
    'mention_total', v_mention_total,
    'nav_count', CASE
      WHEN v_unread_total > 0 THEN v_unread_total
      ELSE v_mention_total
    END,
    'nav_kind', CASE
      WHEN v_unread_total > 0 THEN 'unread'
      WHEN v_mention_total > 0 THEN 'mentions'
      ELSE 'none'
    END,
    'rooms', v_rooms_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_activity_badge() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_activity_badge() TO authenticated;

SELECT to_regprocedure('public.gpsl_chat_activity_badge()') IS NOT NULL AS activity_badge_fn;
