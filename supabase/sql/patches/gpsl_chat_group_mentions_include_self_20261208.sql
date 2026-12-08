-- =============================================================================
-- Group @tags include the sender in Mentions
--
-- When you post @everyone / @owners / @members / @visitors, your own Mentions
-- badge should rise too (individual @you tags still skip self).
--
-- Safe to re-run. If you have not yet applied gpsl_chat_group_mentions_20261208.sql,
-- apply that first (or only that file — it already includes this behaviour now).
-- =============================================================================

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

  RETURN v_sent;
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
