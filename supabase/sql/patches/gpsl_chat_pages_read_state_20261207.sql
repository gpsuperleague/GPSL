-- Chat pagination (20/page, up to 1000) + per-user last-read / unread divider.

NOTIFY pgrst, 'reload schema';

CREATE TABLE IF NOT EXISTS public.gpsl_chat_read_state (
  user_id uuid PRIMARY KEY,
  last_read_message_id bigint NULL REFERENCES public.gpsl_chat_messages(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.gpsl_chat_read_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_chat_read_state_select ON public.gpsl_chat_read_state;
CREATE POLICY gpsl_chat_read_state_select ON public.gpsl_chat_read_state
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT ON public.gpsl_chat_read_state TO authenticated;
GRANT ALL ON public.gpsl_chat_read_state TO service_role;

CREATE OR REPLACE FUNCTION public.gpsl_chat_mark_read(p_message_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id bigint := p_message_id;
  v_ok boolean := false;
  v_prev bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_id');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.gpsl_chat_messages m
    WHERE m.id = v_id AND m.deleted_at IS NULL
  ) INTO v_ok;
  IF NOT v_ok THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  SELECT r.last_read_message_id INTO v_prev
  FROM public.gpsl_chat_read_state r
  WHERE r.user_id = v_uid;

  IF v_prev IS NOT NULL AND v_prev >= v_id THEN
    RETURN jsonb_build_object('ok', true, 'last_read_message_id', v_prev, 'changed', false);
  END IF;

  INSERT INTO public.gpsl_chat_read_state (user_id, last_read_message_id, updated_at)
  VALUES (v_uid, v_id, now())
  ON CONFLICT (user_id) DO UPDATE
  SET last_read_message_id = GREATEST(
        coalesce(public.gpsl_chat_read_state.last_read_message_id, 0),
        excluded.last_read_message_id
      ),
      updated_at = now();

  RETURN jsonb_build_object('ok', true, 'last_read_message_id', v_id, 'changed', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_page(
  p_page int DEFAULT NULL,
  p_page_size int DEFAULT 20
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
  WHERE m.deleted_at IS NULL;

  -- Soft cap aligned with room trim.
  IF v_total > 1000 THEN
    v_total := 1000;
  END IF;

  v_pages := greatest(1, ceil(v_total::numeric / v_size::numeric)::int);

  SELECT r.last_read_message_id INTO v_last_read
  FROM public.gpsl_chat_read_state r
  WHERE r.user_id = v_uid;

  SELECT min(m.id) INTO v_first_unread
  FROM public.gpsl_chat_messages m
  WHERE m.deleted_at IS NULL
    AND (v_last_read IS NULL OR m.id > v_last_read);

  IF v_first_unread IS NOT NULL THEN
    SELECT count(*)::int INTO v_unread
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.id >= v_first_unread;

    -- Page index from newest: rn=1 is newest message.
    SELECT x.rn INTO v_unread_rn
    FROM (
      SELECT m.id, row_number() OVER (ORDER BY m.id DESC) AS rn
      FROM public.gpsl_chat_messages m
      WHERE m.deleted_at IS NULL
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
        ORDER BY m.id DESC
        LIMIT 1000
      ) y
      WHERE y.rn > (v_page - 1) * v_size
        AND y.rn <= v_page * v_size
    ) z
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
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

REVOKE ALL ON FUNCTION public.gpsl_chat_mark_read(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_page(int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mark_read(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_page(int, int) TO authenticated;

SELECT jsonb_build_object(
  'read_table', to_regclass('public.gpsl_chat_read_state') IS NOT NULL,
  'page_fn', to_regprocedure('public.gpsl_chat_page(int,int)') IS NOT NULL,
  'mark_fn', to_regprocedure('public.gpsl_chat_mark_read(bigint)') IS NOT NULL
) AS report;
