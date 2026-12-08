-- Chat group @tags: @everyone, @owners, @members, @visitors
-- Creates mention notices for each matching recipient (skips sender).
-- Safe re-run.
SET statement_timeout = '120s';

CREATE OR REPLACE FUNCTION public.gpsl_chat_body_has_group_tag(p_body text, p_tag text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT coalesce(p_body, '') ~*
    ('(^|[[:space:]\[\(\{])@' || lower(btrim(p_tag)) || '($|[^A-Za-z0-9_.\-])');
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_group_mention_recipients(p_group text)
RETURNS TABLE (user_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_g text := lower(btrim(coalesce(p_group, '')));
BEGIN
  IF v_g = 'owners' THEN
    RETURN QUERY
    SELECT DISTINCT c.owner_id
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND coalesce(c.is_archived, false) = false;
    RETURN;
  END IF;

  IF v_g = 'members' THEN
    -- Waiting-list / pre-club registry accounts (not visitors, not current club owners)
    RETURN QUERY
    SELECT DISTINCT r.owner_id
    FROM public.gpsl_owner_registry r
    WHERE r.owner_id IS NOT NULL
      AND coalesce(r.status, '') NOT IN ('archived')
      AND NOT EXISTS (
        SELECT 1 FROM public.gpsl_visitors v
        WHERE v.user_id = r.owner_id AND coalesce(v.is_blocked, false) = false
      )
      AND NOT EXISTS (
        SELECT 1 FROM public."Clubs" c
        WHERE c.owner_id = r.owner_id
      );
    RETURN;
  END IF;

  IF v_g = 'visitors' THEN
    RETURN QUERY
    SELECT DISTINCT v.user_id
    FROM public.gpsl_visitors v
    WHERE v.user_id IS NOT NULL
      AND coalesce(v.is_blocked, false) = false;
    RETURN;
  END IF;

  IF v_g = 'everyone' THEN
    RETURN QUERY
    SELECT x.user_id FROM (
      SELECT DISTINCT c.owner_id AS user_id
      FROM public."Clubs" c
      WHERE c.owner_id IS NOT NULL
        AND coalesce(c.is_archived, false) = false
      UNION
      SELECT DISTINCT r.owner_id
      FROM public.gpsl_owner_registry r
      WHERE r.owner_id IS NOT NULL
        AND coalesce(r.status, '') NOT IN ('archived')
      UNION
      SELECT DISTINCT v.user_id
      FROM public.gpsl_visitors v
      WHERE v.user_id IS NOT NULL
        AND coalesce(v.is_blocked, false) = false
    ) x
    WHERE x.user_id IS NOT NULL;
    RETURN;
  END IF;

  RETURN;
END;
$$;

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
  v_groups jsonb := '[]'::jsonb;
  v_people jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  IF left(v_q, 1) = '@' THEN
    v_q := substr(v_q, 2);
  END IF;

  SELECT coalesce(jsonb_agg(g.obj ORDER BY g.rank, g.tag), '[]'::jsonb)
  INTO v_groups
  FROM (
    SELECT *
    FROM (
      VALUES
        ('everyone', 'Everyone in chat', 'Notify owners, members and visitors', 0),
        ('owners', 'Club owners', 'Notify current club owners', 1),
        ('members', 'Members', 'Notify waiting-list / pre-club members', 2),
        ('visitors', 'Visitors', 'Notify visitor accounts', 3)
    ) AS t(tag, label, blurb, rank)
    WHERE v_q = ''
       OR t.tag LIKE v_q || '%'
       OR t.label ILIKE '%' || v_q || '%'
  ) x
  CROSS JOIN LATERAL (
    SELECT jsonb_build_object(
      'tag', x.tag,
      'kind', 'group',
      'label', x.label,
      'blurb', x.blurb,
      'owner_id', NULL,
      'club_short_name', NULL,
      'rank', x.rank
    ) AS obj,
    x.tag,
    x.rank
  ) g;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.rank, q.tag), '[]'::jsonb)
  INTO v_people
  FROM (
    SELECT
      t.tag,
      t.owner_id,
      t.club_short_name,
      'user'::text AS kind,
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
      -- Avoid colliding with reserved group tags as personal autocomplete hits
      AND lower(t.tag) NOT IN ('everyone', 'owners', 'members', 'visitors')
    ORDER BY 5, t.tag
    LIMIT v_lim
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
    'tags', (
      SELECT coalesce(jsonb_agg(e.elem), '[]'::jsonb)
      FROM (
        SELECT elem
        FROM jsonb_array_elements(v_groups) AS elem
        UNION ALL
        SELECT elem
        FROM jsonb_array_elements(v_people) AS elem
      ) e
      LIMIT v_lim
    )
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
  v_body text := coalesce(p_body, '');
  v_tag text;
  v_snip text;
  v_room text := 'league';
  v_sent int := 0;
  v_seen uuid[] := ARRAY[]::uuid[];
  r record;
  g text;
  u record;
BEGIN
  IF p_message_id IS NULL OR btrim(v_body) = '' OR position('@' IN v_body) = 0 THEN
    RETURN 0;
  END IF;

  SELECT coalesce(nullif(btrim(m.room_key), ''), 'league') INTO v_room
  FROM public.gpsl_chat_messages m
  WHERE m.id = p_message_id;
  v_room := public.gpsl_chat_normalize_room(coalesce(v_room, 'league'));

  v_snip := left(regexp_replace(btrim(v_body), '\s+', ' ', 'g'), 180);

  -- Group tags first
  FOREACH g IN ARRAY ARRAY['everyone', 'owners', 'members', 'visitors']
  LOOP
    IF NOT public.gpsl_chat_body_has_group_tag(v_body, g) THEN
      CONTINUE;
    END IF;
    -- Include the sender: group tags should raise Mentions on your own account too.
    FOR u IN
      SELECT rec.user_id
      FROM public.gpsl_chat_group_mention_recipients(g) rec
      WHERE rec.user_id IS NOT NULL
    LOOP
      IF u.user_id = ANY (v_seen) THEN
        CONTINUE;
      END IF;
      v_seen := array_append(v_seen, u.user_id);

      INSERT INTO public.gpsl_chat_mention_notices (
        recipient_user_id, message_id, from_user_id, from_tag, body_snip, room_key
      ) VALUES (
        u.user_id, p_message_id, p_from_uid,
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
  END LOOP;

  -- Individual owner tags (existing behaviour)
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
    IF lower(v_tag) IN ('everyone', 'owners', 'members', 'visitors') THEN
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

GRANT EXECUTE ON FUNCTION public.gpsl_chat_tag_suggest(text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_group_mention_recipients(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_body_has_group_tag(text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
