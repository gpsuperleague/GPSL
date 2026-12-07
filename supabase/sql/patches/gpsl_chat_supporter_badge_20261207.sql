-- Show Ko-fi Supporter status in chat (me + message list).

CREATE OR REPLACE FUNCTION public.gpsl_chat_me()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'user_id', v_uid,
    'display_tag', public.gpsl_chat_resolve_tag(v_uid),
    'club_short_name', public.gpsl_chat_resolve_club(v_uid),
    'is_staff', public.is_gpsl_admin_or_mod(),
    'is_visitor', public.is_gpsl_visitor(),
    'is_supporter',
      CASE
        WHEN to_regprocedure('public.owner_is_supporter_active(uuid)') IS NOT NULL
          THEN public.owner_is_supporter_active(v_uid)
        ELSE false
      END,
    'muted', public.gpsl_chat_is_muted(v_uid),
    'max_body', 500,
    'rate_seconds', 3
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
      CASE
        WHEN to_regprocedure('public.owner_is_supporter_active(uuid)') IS NOT NULL
          THEN public.owner_is_supporter_active(m.user_id)
        ELSE false
      END AS is_supporter,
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

GRANT EXECUTE ON FUNCTION public.gpsl_chat_me() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_list(bigint, int) TO authenticated;

SELECT jsonb_build_object(
  'me', to_regprocedure('public.gpsl_chat_me()') IS NOT NULL,
  'list', to_regprocedure('public.gpsl_chat_list(bigint,int)') IS NOT NULL
) AS report;
