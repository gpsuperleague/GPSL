-- =============================================================================
-- Chat @mentions: resolve club full name / short name (partial match)
--
-- Typing @jubilo / @Jubilo Iwata / @JUB suggests the club owner tag (e.g. @Rotavator66)
-- with club subtitle. Partial / full club name and short name all reverse-lookup to owner.
-- Sending @jubilo / @Jubilo Iwata / @JUB without picking a suggestion still notifies.
--
-- Safe to re-run. Run in the Supabase SQL editor (does not apply from a commit alone).
-- Open fresh from disk / do not reuse an old paste buffer.
-- =============================================================================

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
      'club_name', NULL,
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
      t.club_name,
      'user'::text AS kind,
      CASE
        WHEN v_q = '' THEN 5
        WHEN lower(t.tag) = v_q THEN 0
        WHEN lower(coalesce(t.club_name, '')) = v_q
          OR lower(coalesce(t.club_short_name, '')) = v_q THEN 1
        WHEN lower(t.tag) LIKE v_q || '%' THEN 2
        WHEN lower(coalesce(t.club_name, '')) LIKE v_q || '%'
          OR lower(coalesce(t.club_short_name, '')) LIKE v_q || '%' THEN 3
        WHEN lower(t.tag) LIKE '%' || v_q || '%' THEN 4
        ELSE 6
      END AS rank
    FROM (
      SELECT DISTINCT ON (lower(public.owner_registry_resolve_tag(r.owner_id)))
        nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), '') AS tag,
        r.owner_id,
        (
          SELECT nullif(btrim(c."ShortName"), '')
          FROM public."Clubs" c
          WHERE c.owner_id = r.owner_id
            AND coalesce(c.is_archived, false) IS NOT TRUE
          ORDER BY c."ShortName"
          LIMIT 1
        ) AS club_short_name,
        (
          SELECT nullif(btrim(c."Club"), '')
          FROM public."Clubs" c
          WHERE c.owner_id = r.owner_id
            AND coalesce(c.is_archived, false) IS NOT TRUE
          ORDER BY c."ShortName"
          LIMIT 1
        ) AS club_name
      FROM public.gpsl_owner_registry r
      WHERE nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), '') IS NOT NULL
        AND (
          v_q = ''
          OR lower(public.owner_registry_resolve_tag(r.owner_id)) LIKE '%' || v_q || '%'
          OR EXISTS (
            SELECT 1
            FROM public."Clubs" c
            WHERE c.owner_id = r.owner_id
              AND coalesce(c.is_archived, false) IS NOT TRUE
              AND (
                lower(coalesce(c."ShortName", '')) LIKE '%' || v_q || '%'
                OR lower(coalesce(c."Club", '')) LIKE '%' || v_q || '%'
              )
          )
        )
      ORDER BY lower(public.owner_registry_resolve_tag(r.owner_id)), r.owner_id
    ) t
    WHERE t.tag IS NOT NULL
      -- Avoid colliding with reserved group tags as personal autocomplete hits
      AND lower(t.tag) NOT IN ('everyone', 'owners', 'members', 'visitors')
    ORDER BY 6, t.tag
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

  -- Group tags first (include sender so Mentions rises on your own account)
  FOREACH g IN ARRAY ARRAY['everyone', 'owners', 'members', 'visitors']
  LOOP
    IF NOT public.gpsl_chat_body_has_group_tag(v_body, g) THEN
      CONTINUE;
    END IF;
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

  -- Individual owner tags (still skip tagging yourself)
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

  -- Club full name / short name aliases → owner (skip vacant / self / already notified)
  FOR r IN
    SELECT
      c.owner_id,
      nullif(btrim(c."Club"), '') AS club_name,
      nullif(btrim(c."ShortName"), '') AS club_short
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND coalesce(c.is_archived, false) IS NOT TRUE
      AND c.owner_id <> p_from_uid
      AND (
        (
          nullif(btrim(c."Club"), '') IS NOT NULL
          AND position(lower('@' || btrim(c."Club")) IN lower(v_body)) > 0
        )
        OR (
          -- First word of club name (e.g. @jubilo → Jubilo Iwata)
          char_length(split_part(lower(btrim(c."Club")), ' ', 1)) >= 3
          AND position(
            lower('@' || split_part(btrim(c."Club"), ' ', 1))
            IN lower(v_body)
          ) > 0
        )
        OR (
          nullif(btrim(c."ShortName"), '') IS NOT NULL
          AND position(lower('@' || btrim(c."ShortName")) IN lower(v_body)) > 0
        )
      )
    ORDER BY greatest(
      char_length(coalesce(nullif(btrim(c."Club"), ''), '')),
      char_length(coalesce(nullif(btrim(c."ShortName"), ''), ''))
    ) DESC NULLS LAST
  LOOP
    IF r.owner_id = ANY (v_seen) THEN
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
