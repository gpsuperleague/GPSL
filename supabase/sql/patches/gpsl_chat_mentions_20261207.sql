-- Chat @mentions: tag autocomplete + inbox ping to mentioned owners.

CREATE OR REPLACE FUNCTION public.gpsl_chat_tag_suggest(p_q text DEFAULT '', p_limit int DEFAULT 12)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_q text := lower(btrim(coalesce(p_q, '')));
  v_lim int := least(greatest(coalesce(p_limit, 12), 1), 20);
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  -- Strip leading @ from the query fragment.
  IF left(v_q, 1) = '@' THEN
    v_q := substr(v_q, 2);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'tags', coalesce((
      SELECT jsonb_agg(to_jsonb(q) ORDER BY q.rank, q.tag)
      FROM (
        SELECT
          t.tag,
          t.owner_id,
          t.club_short_name,
          CASE
            WHEN v_q = '' THEN 2
            WHEN lower(t.tag) = v_q THEN 0
            WHEN lower(t.tag) LIKE v_q || '%' THEN 1
            ELSE 3
          END AS rank
        FROM (
          SELECT DISTINCT ON (lower(public.owner_registry_resolve_tag(r.owner_id)))
            nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), '') AS tag,
            r.owner_id,
            (
              SELECT c."ShortName"
              FROM public."Clubs" c
              WHERE c.owner_id = r.owner_id
              ORDER BY c."ShortName"
              LIMIT 1
            ) AS club_short_name
          FROM public.gpsl_owner_registry r
          WHERE nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), '') IS NOT NULL
            AND (
              v_q = ''
              OR lower(public.owner_registry_resolve_tag(r.owner_id)) LIKE '%' || v_q || '%'
              OR EXISTS (
                SELECT 1 FROM public."Clubs" c
                WHERE c.owner_id = r.owner_id
                  AND lower(c."ShortName") LIKE '%' || v_q || '%'
              )
            )
          ORDER BY lower(public.owner_registry_resolve_tag(r.owner_id)), r.owner_id
        ) t
        WHERE t.tag IS NOT NULL
        ORDER BY 4, t.tag
        LIMIT v_lim
      ) q
    ), '[]'::jsonb)
  );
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
  v_tag text;
  v_owner uuid;
  v_club text;
  v_snip text;
  v_sent int := 0;
  v_seen text[] := ARRAY[]::text[];
BEGIN
  IF p_body IS NULL OR btrim(p_body) = '' THEN
    RETURN 0;
  END IF;

  v_snip := left(regexp_replace(btrim(p_body), '\s+', ' ', 'g'), 180);

  FOR v_tag IN
    SELECT DISTINCT lower(m[1])
    FROM regexp_matches(p_body, '@([A-Za-z0-9_]{2,32})', 'g') AS m
  LOOP
    IF v_tag = ANY (v_seen) THEN
      CONTINUE;
    END IF;
    v_seen := array_append(v_seen, v_tag);

    SELECT r.owner_id
    INTO v_owner
    FROM public.gpsl_owner_registry r
    WHERE lower(btrim(public.owner_registry_resolve_tag(r.owner_id))) = v_tag
    LIMIT 1;

    IF v_owner IS NULL OR v_owner = p_from_uid THEN
      CONTINUE;
    END IF;

    SELECT c."ShortName" INTO v_club
    FROM public."Clubs" c
    WHERE c.owner_id = v_owner
    ORDER BY c."ShortName"
    LIMIT 1;

    BEGIN
      PERFORM public.owner_inbox_send(
        'chat_mention',
        'You were mentioned in Chat',
        format(
          '@%s mentioned you in Chat:%s%s',
          coalesce(nullif(btrim(p_from_tag), ''), 'someone'),
          E'\n\n',
          coalesce(v_snip, '')
        ),
        v_club,
        v_owner,
        NULL, NULL, NULL, NULL,
        'chat.html',
        'chat_mention:' || p_message_id::text || ':' || v_owner::text,
        NULL,
        NULL
      );
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END LOOP;

  RETURN v_sent;
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_post(p_body text DEFAULT NULL, p_gif_url text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_gif text := nullif(btrim(coalesce(p_gif_url, '')), '');
  v_tag text;
  v_club text;
  v_id bigint;
  v_last timestamptz;
  v_recent int;
  v_mentions int := 0;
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
    user_id, display_tag, club_short_name, body, gif_url
  ) VALUES (
    v_uid, v_tag, v_club, v_body, v_gif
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
    'mentions', v_mentions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_tag_suggest(text, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_tag_suggest(text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_post(text, text) TO authenticated;
-- notify is internal; keep executable for authenticated in case of direct use by staff tools
GRANT EXECUTE ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) TO service_role;

SELECT jsonb_build_object(
  'suggest', to_regprocedure('public.gpsl_chat_tag_suggest(text,int)') IS NOT NULL,
  'post_mentions', position(
    'gpsl_chat_notify_mentions' IN
    pg_get_functiondef('public.gpsl_chat_post(text,text)'::regprocedure)
  ) > 0
) AS report;
