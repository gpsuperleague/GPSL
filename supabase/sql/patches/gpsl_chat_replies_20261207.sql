-- Chat replies: reply_to_id on messages + post/list support.
NOTIFY pgrst, 'reload schema';

ALTER TABLE public.gpsl_chat_messages
  ADD COLUMN IF NOT EXISTS reply_to_id bigint NULL
    REFERENCES public.gpsl_chat_messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS gpsl_chat_messages_reply_to_idx
  ON public.gpsl_chat_messages (reply_to_id)
  WHERE reply_to_id IS NOT NULL AND deleted_at IS NULL;

DROP FUNCTION IF EXISTS public.gpsl_chat_post(text, text);
DROP FUNCTION IF EXISTS public.gpsl_chat_post(text, text, bigint);

CREATE OR REPLACE FUNCTION public.gpsl_chat_post(
  p_body text DEFAULT NULL,
  p_gif_url text DEFAULT NULL,
  p_reply_to_id bigint DEFAULT NULL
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
      WHERE m.id = v_reply AND m.deleted_at IS NULL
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
    user_id, display_tag, club_short_name, body, gif_url, reply_to_id
  ) VALUES (
    v_uid, v_tag, v_club, v_body, v_gif, v_reply
  )
  RETURNING id INTO v_id;

  PERFORM public.gpsl_chat_trim_to_cap(1000);

  IF v_body IS NOT NULL THEN
    v_mentions := public.gpsl_chat_notify_mentions(v_id, v_uid, v_tag, v_body);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'display_tag', v_tag,
    'club_short_name', v_club,
    'reply_to_id', v_reply,
    'mentions', v_mentions
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_list(p_after_id bigint DEFAULT NULL, p_limit int DEFAULT 80)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lim int := least(greatest(coalesce(p_limit, 80), 1), 150);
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
      AND (p_after_id IS NULL OR m.id > p_after_id)
    ORDER BY m.id DESC
    LIMIT v_lim
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
    'messages', coalesce(v_rows, '[]'::jsonb),
    'me', public.gpsl_chat_me()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_post(text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_post(text, text, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_list(bigint, int) TO authenticated;

SELECT jsonb_build_object(
  'reply_col', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'gpsl_chat_messages'
      AND column_name = 'reply_to_id'
  ),
  'post_fn', to_regprocedure('public.gpsl_chat_post(text,text,bigint)') IS NOT NULL
) AS report;
