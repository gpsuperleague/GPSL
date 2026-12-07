-- Per-page chat rooms (league / gpdb / …). Messages, read-state, mentions scoped by room_key.
NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.gpsl_chat_normalize_room(p_room text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN lower(btrim(coalesce(p_room, ''))) ~ '^[a-z][a-z0-9_]{1,31}$'
      THEN lower(btrim(p_room))
    ELSE 'league'
  END;
$$;

ALTER TABLE public.gpsl_chat_messages
  ADD COLUMN IF NOT EXISTS room_key text;

UPDATE public.gpsl_chat_messages
SET room_key = 'league'
WHERE room_key IS NULL OR btrim(room_key) = '';

ALTER TABLE public.gpsl_chat_messages
  ALTER COLUMN room_key SET DEFAULT 'league';

ALTER TABLE public.gpsl_chat_messages
  ALTER COLUMN room_key SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gpsl_chat_messages_room_key_check'
      AND conrelid = 'public.gpsl_chat_messages'::regclass
  ) THEN
    ALTER TABLE public.gpsl_chat_messages
      ADD CONSTRAINT gpsl_chat_messages_room_key_check
      CHECK (room_key ~ '^[a-z][a-z0-9_]{1,31}$');
  END IF;
END $$;

DROP INDEX IF EXISTS public.gpsl_chat_messages_created_idx;
CREATE INDEX IF NOT EXISTS gpsl_chat_messages_room_id_idx
  ON public.gpsl_chat_messages (room_key, id DESC)
  WHERE deleted_at IS NULL;

-- Read state: one cursor per user per room
ALTER TABLE public.gpsl_chat_read_state
  ADD COLUMN IF NOT EXISTS room_key text;

UPDATE public.gpsl_chat_read_state
SET room_key = 'league'
WHERE room_key IS NULL OR btrim(room_key) = '';

ALTER TABLE public.gpsl_chat_read_state
  ALTER COLUMN room_key SET DEFAULT 'league';

ALTER TABLE public.gpsl_chat_read_state
  ALTER COLUMN room_key SET NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gpsl_chat_read_state_pkey'
      AND conrelid = 'public.gpsl_chat_read_state'::regclass
  ) THEN
    ALTER TABLE public.gpsl_chat_read_state DROP CONSTRAINT gpsl_chat_read_state_pkey;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gpsl_chat_read_state_pkey'
      AND conrelid = 'public.gpsl_chat_read_state'::regclass
  ) THEN
    ALTER TABLE public.gpsl_chat_read_state
      ADD CONSTRAINT gpsl_chat_read_state_pkey PRIMARY KEY (user_id, room_key);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'gpsl_chat_read_state_room_key_check'
      AND conrelid = 'public.gpsl_chat_read_state'::regclass
  ) THEN
    ALTER TABLE public.gpsl_chat_read_state
      ADD CONSTRAINT gpsl_chat_read_state_room_key_check
      CHECK (room_key ~ '^[a-z][a-z0-9_]{1,31}$');
  END IF;
END $$;

-- Mentions: store room so lists can filter
ALTER TABLE public.gpsl_chat_mention_notices
  ADD COLUMN IF NOT EXISTS room_key text;

UPDATE public.gpsl_chat_mention_notices n
SET room_key = coalesce(
  (
    SELECT m.room_key
    FROM public.gpsl_chat_messages m
    WHERE m.id = n.message_id
  ),
  'league'
)
WHERE n.room_key IS NULL OR btrim(n.room_key) = '';

ALTER TABLE public.gpsl_chat_mention_notices
  ALTER COLUMN room_key SET DEFAULT 'league';

ALTER TABLE public.gpsl_chat_mention_notices
  ALTER COLUMN room_key SET NOT NULL;

DROP FUNCTION IF EXISTS public.gpsl_chat_trim_to_cap(int);
DROP FUNCTION IF EXISTS public.gpsl_chat_trim_to_cap(int, text);

CREATE OR REPLACE FUNCTION public.gpsl_chat_trim_to_cap(
  p_keep int DEFAULT 1000,
  p_room text DEFAULT 'league'
)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_deleted int := 0;
BEGIN
  WITH doomed AS (
    SELECT id
    FROM public.gpsl_chat_messages
    WHERE deleted_at IS NULL
      AND room_key = v_room
    ORDER BY id DESC
    OFFSET greatest(p_keep, 100)
  ),
  soft AS (
    UPDATE public.gpsl_chat_messages m
    SET deleted_at = now(),
        deleted_by = null
    WHERE m.id IN (SELECT id FROM doomed)
    RETURNING m.id
  )
  SELECT count(*)::int INTO v_deleted FROM soft;
  RETURN coalesce(v_deleted, 0);
END;
$$;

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
  v_room text := 'league';
  v_sent int := 0;
  v_seen uuid[] := ARRAY[]::uuid[];
  r record;
BEGIN
  IF p_message_id IS NULL OR btrim(v_body) = '' OR position('@' IN v_body) = 0 THEN
    RETURN 0;
  END IF;

  SELECT coalesce(nullif(btrim(m.room_key), ''), 'league') INTO v_room
  FROM public.gpsl_chat_messages m
  WHERE m.id = p_message_id;
  v_room := public.gpsl_chat_normalize_room(coalesce(v_room, 'league'));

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
      recipient_user_id, message_id, from_user_id, from_tag, body_snip, room_key
    ) VALUES (
      r.owner_id, p_message_id, p_from_uid,
      nullif(btrim(coalesce(p_from_tag, '')), ''),
      v_snip,
      v_room
    )
    ON CONFLICT (recipient_user_id, message_id) DO UPDATE
    SET dismissed_at = NULL,
        from_user_id = excluded.from_user_id,
        from_tag = excluded.from_tag,
        body_snip = excluded.body_snip,
        room_key = excluded.room_key,
        created_at = now();

    v_sent := v_sent + 1;
  END LOOP;

  RETURN v_sent;
END;
$$;

DROP FUNCTION IF EXISTS public.gpsl_chat_post(text, text);
DROP FUNCTION IF EXISTS public.gpsl_chat_post(text, text, bigint);
DROP FUNCTION IF EXISTS public.gpsl_chat_post(text, text, bigint, text);

CREATE OR REPLACE FUNCTION public.gpsl_chat_post(
  p_body text DEFAULT NULL,
  p_gif_url text DEFAULT NULL,
  p_reply_to_id bigint DEFAULT NULL,
  p_room text DEFAULT 'league'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_gif text := nullif(btrim(coalesce(p_gif_url, '')), '');
  v_reply bigint := p_reply_to_id;
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_tag text;
  v_club text;
  v_id bigint;
  v_last timestamptz;
  v_recent int;
  v_mentions int := 0;
  v_reply_ok boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  IF public.gpsl_chat_is_muted(v_uid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'muted');
  END IF;

  IF v_body IS NULL AND v_gif IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty');
  END IF;

  IF v_body IS NOT NULL AND char_length(v_body) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long', 'max', 500);
  END IF;

  IF v_gif IS NOT NULL AND NOT public.gpsl_chat_gif_url_ok(v_gif) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_gif');
  END IF;

  IF v_reply IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.gpsl_chat_messages m
      WHERE m.id = v_reply
        AND m.deleted_at IS NULL
        AND m.room_key = v_room
    ) INTO v_reply_ok;
    IF NOT v_reply_ok THEN
      v_reply := NULL;
    END IF;
  END IF;

  SELECT max(m.created_at) INTO v_last
  FROM public.gpsl_chat_messages m
  WHERE m.user_id = v_uid
    AND m.deleted_at IS NULL
    AND m.created_at > now() - interval '1 minute';

  IF v_last IS NOT NULL AND v_last > now() - interval '3 seconds' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate', 'wait_seconds', 3);
  END IF;

  SELECT count(*)::int INTO v_recent
  FROM public.gpsl_chat_messages m
  WHERE m.user_id = v_uid
    AND m.deleted_at IS NULL
    AND m.created_at > now() - interval '5 minutes';

  IF v_recent >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate_burst');
  END IF;

  v_tag := public.gpsl_chat_resolve_tag(v_uid);
  v_club := public.gpsl_chat_resolve_club(v_uid);

  INSERT INTO public.gpsl_chat_messages (
    user_id, display_tag, club_short_name, body, gif_url, reply_to_id, room_key
  ) VALUES (
    v_uid, v_tag, v_club, v_body, v_gif, v_reply, v_room
  )
  RETURNING id INTO v_id;

  PERFORM public.gpsl_chat_trim_to_cap(1000, v_room);

  IF v_body IS NOT NULL THEN
    v_mentions := public.gpsl_chat_notify_mentions(v_id, v_uid, v_tag, v_body);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'display_tag', v_tag,
    'club_short_name', v_club,
    'reply_to_id', v_reply,
    'room_key', v_room,
    'mentions', v_mentions
  );
END;
$$;

DROP FUNCTION IF EXISTS public.gpsl_chat_list(bigint, int);
DROP FUNCTION IF EXISTS public.gpsl_chat_list(bigint, int, text);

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

DROP FUNCTION IF EXISTS public.gpsl_chat_mark_read(bigint);
DROP FUNCTION IF EXISTS public.gpsl_chat_mark_read(bigint, text);

CREATE OR REPLACE FUNCTION public.gpsl_chat_mark_read(p_message_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id bigint := p_message_id;
  v_room text;
  v_prev bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_id');
  END IF;

  SELECT m.room_key INTO v_room
  FROM public.gpsl_chat_messages m
  WHERE m.id = v_id AND m.deleted_at IS NULL;

  IF v_room IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  SELECT r.last_read_message_id INTO v_prev
  FROM public.gpsl_chat_read_state r
  WHERE r.user_id = v_uid AND r.room_key = v_room;

  IF v_prev IS NOT NULL AND v_prev >= v_id THEN
    RETURN jsonb_build_object(
      'ok', true,
      'last_read_message_id', v_prev,
      'room_key', v_room,
      'changed', false
    );
  END IF;

  INSERT INTO public.gpsl_chat_read_state (user_id, room_key, last_read_message_id, updated_at)
  VALUES (v_uid, v_room, v_id, now())
  ON CONFLICT (user_id, room_key) DO UPDATE
  SET last_read_message_id = GREATEST(
        coalesce(public.gpsl_chat_read_state.last_read_message_id, 0),
        excluded.last_read_message_id
      ),
      updated_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'last_read_message_id', v_id,
    'room_key', v_room,
    'changed', true
  );
END;
$$;

DROP FUNCTION IF EXISTS public.gpsl_chat_page(int, int);
DROP FUNCTION IF EXISTS public.gpsl_chat_page(int, int, text);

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

DROP FUNCTION IF EXISTS public.gpsl_chat_mention_list(int);
DROP FUNCTION IF EXISTS public.gpsl_chat_mention_list(int, text);

CREATE OR REPLACE FUNCTION public.gpsl_chat_mention_list(
  p_limit int DEFAULT 40,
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

DROP FUNCTION IF EXISTS public.gpsl_chat_mention_unread_count();
DROP FUNCTION IF EXISTS public.gpsl_chat_mention_unread_count(text);

CREATE OR REPLACE FUNCTION public.gpsl_chat_mention_unread_count(p_room text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_count int := 0;
  v_room text := CASE
    WHEN p_room IS NULL OR btrim(p_room) = '' THEN NULL
    ELSE public.gpsl_chat_normalize_room(p_room)
  END;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'count', 0);
  END IF;

  SELECT count(*)::int INTO v_count
  FROM public.gpsl_chat_mention_notices n
  WHERE n.recipient_user_id = v_uid
    AND n.dismissed_at IS NULL
    AND (v_room IS NULL OR n.room_key = v_room);

  RETURN jsonb_build_object(
    'ok', true,
    'count', coalesce(v_count, 0),
    'room_key', v_room
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_normalize_room(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_trim_to_cap(int, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_post(text, text, bigint, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_list(bigint, int, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mark_read(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_page(int, int, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mention_list(int, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_mention_unread_count(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_normalize_room(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_trim_to_cap(int, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_post(text, text, bigint, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_list(bigint, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mark_read(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_page(int, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_list(int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_unread_count(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) TO authenticated, service_role;

SELECT jsonb_build_object(
  'room_col', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'gpsl_chat_messages'
      AND column_name = 'room_key'
  ),
  'post_fn', to_regprocedure('public.gpsl_chat_post(text,text,bigint,text)') IS NOT NULL,
  'page_fn', to_regprocedure('public.gpsl_chat_page(int,int,text)') IS NOT NULL,
  'mention_list_fn', to_regprocedure('public.gpsl_chat_mention_list(int,text)') IS NOT NULL
) AS report;
