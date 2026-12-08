-- Own delete/edit while message is still inside the room's 1000-message rolling cap.
-- edited_at set on body change; UI shows "edited" (time via title/tooltip).
NOTIFY pgrst, 'reload schema';

ALTER TABLE public.gpsl_chat_messages
  ADD COLUMN IF NOT EXISTS edited_at timestamptz NULL;

CREATE OR REPLACE FUNCTION public.gpsl_chat_message_in_cap(
  p_id bigint,
  p_keep int DEFAULT 1000
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room text;
  v_newer int;
  v_keep int := greatest(coalesce(p_keep, 1000), 1);
BEGIN
  IF p_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT m.room_key INTO v_room
  FROM public.gpsl_chat_messages m
  WHERE m.id = p_id
    AND m.deleted_at IS NULL;

  IF v_room IS NULL THEN
    RETURN false;
  END IF;

  SELECT count(*)::int INTO v_newer
  FROM public.gpsl_chat_messages m
  WHERE m.deleted_at IS NULL
    AND m.room_key = v_room
    AND m.id > p_id;

  RETURN coalesce(v_newer, 0) < v_keep;
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_delete(p_message_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.gpsl_chat_messages%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT * INTO v_row
  FROM public.gpsl_chat_messages
  WHERE id = p_message_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_row.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already', true);
  END IF;

  IF public.is_gpsl_admin_or_mod() THEN
    NULL;
  ELSIF v_row.user_id = v_uid THEN
    IF public.gpsl_chat_is_muted(v_uid) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'muted');
    END IF;
    IF NOT public.gpsl_chat_message_in_cap(p_message_id, 1000) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'rolled_off');
    END IF;
  ELSE
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;

  UPDATE public.gpsl_chat_messages
  SET deleted_at = now(),
      deleted_by = v_uid
  WHERE id = p_message_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_edit(
  p_message_id bigint,
  p_body text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.gpsl_chat_messages%ROWTYPE;
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  IF public.gpsl_chat_is_muted(v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'muted');
  END IF;

  SELECT * INTO v_row
  FROM public.gpsl_chat_messages
  WHERE id = p_message_id;

  IF NOT FOUND OR v_row.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF v_row.user_id IS DISTINCT FROM v_uid AND NOT public.is_gpsl_admin_or_mod() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;

  -- Authors (and staff editing) must still be inside the rolling cap.
  IF NOT public.gpsl_chat_message_in_cap(p_message_id, 1000) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rolled_off');
  END IF;

  IF v_body IS NOT NULL AND char_length(v_body) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long', 'max', 500);
  END IF;

  -- Must keep body and/or gif.
  IF v_body IS NULL AND nullif(btrim(coalesce(v_row.gif_url, '')), '') IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty');
  END IF;

  IF v_body IS NOT DISTINCT FROM v_row.body THEN
    RETURN jsonb_build_object(
      'ok', true,
      'id', v_row.id,
      'body', v_row.body,
      'edited_at', v_row.edited_at,
      'changed', false
    );
  END IF;

  UPDATE public.gpsl_chat_messages
  SET body = v_body,
      edited_at = now()
  WHERE id = p_message_id
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_row.id,
    'body', v_row.body,
    'edited_at', v_row.edited_at,
    'changed', true
  );
END;
$$;

-- Include edited_at in page payload (rooms-aware).
CREATE OR REPLACE FUNCTION public.gpsl_chat_page(
  p_page int DEFAULT NULL,
  p_page_size int DEFAULT 20,
  p_room text DEFAULT 'league'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_size int := least(greatest(coalesce(p_page_size, 20), 5), 40);
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_total int := 0;
  v_pages int := 1;
  v_page int;
  v_last_read bigint;
  v_first_unread bigint;
  v_unread int := 0;
  v_landing int := 1;
  v_unread_rn int;
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT count(*)::int INTO v_total
  FROM public.gpsl_chat_messages m
  WHERE m.deleted_at IS NULL
    AND m.room_key = v_room;

  IF v_total > 1000 THEN
    v_total := 1000;
  END IF;

  v_pages := greatest(1, ceil(v_total::numeric / v_size::numeric)::int);

  SELECT r.last_read_message_id INTO v_last_read
  FROM public.gpsl_chat_read_state r
  WHERE r.user_id = v_uid AND r.room_key = v_room;

  SELECT min(m.id) INTO v_first_unread
  FROM public.gpsl_chat_messages m
  WHERE m.deleted_at IS NULL
    AND m.room_key = v_room
    AND (v_last_read IS NULL OR m.id > v_last_read);

  IF v_first_unread IS NOT NULL THEN
    SELECT count(*)::int INTO v_unread
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.room_key = v_room
      AND m.id >= v_first_unread;

    SELECT x.rn INTO v_unread_rn
    FROM (
      SELECT m.id, row_number() OVER (ORDER BY m.id DESC) AS rn
      FROM public.gpsl_chat_messages m
      WHERE m.deleted_at IS NULL
        AND m.room_key = v_room
      ORDER BY m.id DESC
      LIMIT 1000
    ) x
    WHERE x.id = v_first_unread;

    IF v_unread_rn IS NOT NULL THEN
      v_landing := greatest(1, ceil(v_unread_rn::numeric / v_size::numeric)::int);
    END IF;
  END IF;

  v_page := coalesce(nullif(p_page, 0), v_landing);
  IF v_page < 1 THEN v_page := 1; END IF;
  IF v_page > v_pages THEN v_page := v_pages; END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      z.id,
      z.user_id,
      z.display_tag,
      z.club_short_name,
      z.body,
      z.gif_url,
      z.created_at,
      z.edited_at,
      z.reply_to_id,
      z.room_key,
      CASE
        WHEN to_regprocedure('public.owner_is_supporter_active(uuid)') IS NOT NULL
          THEN public.owner_is_supporter_active(z.user_id)
        ELSE false
      END AS is_supporter,
      CASE
        WHEN z.reply_to_id IS NULL THEN NULL
        ELSE (
          SELECT jsonb_build_object(
            'id', p.id,
            'display_tag', p.display_tag,
            'body', left(coalesce(p.body, ''), 120),
            'gif_url', p.gif_url,
            'deleted', p.deleted_at IS NOT NULL
          )
          FROM public.gpsl_chat_messages p
          WHERE p.id = z.reply_to_id
        )
      END AS reply_to,
      (
        SELECT coalesce(jsonb_agg(
          jsonb_build_object(
            'emoji', r.emoji,
            'count', r.cnt,
            'mine', r.mine
          )
          ORDER BY r.cnt DESC, r.emoji
        ), '[]'::jsonb)
        FROM (
          SELECT
            x.emoji,
            count(*)::int AS cnt,
            bool_or(x.user_id = v_uid) AS mine
          FROM public.gpsl_chat_reactions x
          WHERE x.message_id = z.id
          GROUP BY x.emoji
        ) r
      ) AS reactions
    FROM (
      SELECT y.*
      FROM (
        SELECT m.*, row_number() OVER (ORDER BY m.id DESC) AS rn
        FROM public.gpsl_chat_messages m
        WHERE m.deleted_at IS NULL
          AND m.room_key = v_room
        ORDER BY m.id DESC
        LIMIT 1000
      ) y
      WHERE y.rn > (v_page - 1) * v_size
        AND y.rn <= v_page * v_size
    ) z
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
    'room_key', v_room,
    'messages', coalesce(v_rows, '[]'::jsonb),
    'page', v_page,
    'page_size', v_size,
    'total_count', v_total,
    'total_pages', v_pages,
    'last_read_message_id', v_last_read,
    'first_unread_id', v_first_unread,
    'unread_count', coalesce(v_unread, 0),
    'landing_page', v_landing,
    'me', public.gpsl_chat_me()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_list(
  p_after_id bigint DEFAULT NULL,
  p_limit int DEFAULT 80,
  p_room text DEFAULT 'league'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lim int := least(greatest(coalesce(p_limit, 80), 1), 150);
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      m.id,
      m.user_id,
      m.display_tag,
      m.club_short_name,
      m.body,
      m.gif_url,
      m.created_at,
      m.edited_at,
      m.reply_to_id,
      m.room_key,
      CASE
        WHEN to_regprocedure('public.owner_is_supporter_active(uuid)') IS NOT NULL
          THEN public.owner_is_supporter_active(m.user_id)
        ELSE false
      END AS is_supporter,
      CASE
        WHEN m.reply_to_id IS NULL THEN NULL
        ELSE (
          SELECT jsonb_build_object(
            'id', p.id,
            'display_tag', p.display_tag,
            'body', left(coalesce(p.body, ''), 120),
            'gif_url', p.gif_url,
            'deleted', p.deleted_at IS NOT NULL
          )
          FROM public.gpsl_chat_messages p
          WHERE p.id = m.reply_to_id
        )
      END AS reply_to,
      (
        SELECT coalesce(jsonb_agg(
          jsonb_build_object(
            'emoji', r.emoji,
            'count', r.cnt,
            'mine', r.mine
          )
          ORDER BY r.cnt DESC, r.emoji
        ), '[]'::jsonb)
        FROM (
          SELECT
            x.emoji,
            count(*)::int AS cnt,
            bool_or(x.user_id = v_uid) AS mine
          FROM public.gpsl_chat_reactions x
          WHERE x.message_id = m.id
          GROUP BY x.emoji
        ) r
      ) AS reactions
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.room_key = v_room
      AND (p_after_id IS NULL OR m.id > p_after_id)
    ORDER BY m.id DESC
    LIMIT v_lim
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
    'room_key', v_room,
    'messages', coalesce(v_rows, '[]'::jsonb),
    'me', public.gpsl_chat_me()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_message_in_cap(bigint, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_delete(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_edit(bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_page(int, int, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_list(bigint, int, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_message_in_cap(bigint, int) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_delete(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_edit(bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_page(int, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_list(bigint, int, text) TO authenticated;

SELECT jsonb_build_object(
  'edited_col', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'gpsl_chat_messages'
      AND column_name = 'edited_at'
  ),
  'edit_fn', to_regprocedure('public.gpsl_chat_edit(bigint,text)') IS NOT NULL,
  'in_cap_fn', to_regprocedure('public.gpsl_chat_message_in_cap(bigint,int)') IS NOT NULL
) AS report;
