-- =============================================================================
-- Owner ↔ owner private messages via competition_inbox (standard Inbox)
--
-- Adds message types owner_dm / owner_dm_sent, optional from_owner_id,
-- send + recipient-list RPCs. Safe to re-run.
-- =============================================================================

ALTER TABLE public.competition_inbox
  ADD COLUMN IF NOT EXISTS from_owner_id uuid;

CREATE INDEX IF NOT EXISTS competition_inbox_from_owner_idx
  ON public.competition_inbox (from_owner_id)
  WHERE from_owner_id IS NOT NULL;

DO $inbox$
DECLARE
  v_def text;
  v_list text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'public.competition_inbox'::regclass
    AND c.conname = 'competition_inbox_message_type_check';

  IF v_def IS NOT NULL
     AND position('''owner_dm''' IN v_def) > 0
     AND position('''owner_dm_sent''' IN v_def) > 0 THEN
    RAISE NOTICE 'owner_dm types already allowed on competition_inbox';
    RETURN;
  END IF;

  SELECT string_agg(quote_literal(t), ', ' ORDER BY t) INTO v_list
  FROM (
    SELECT DISTINCT message_type AS t
    FROM public.competition_inbox
    WHERE message_type IS NOT NULL
    UNION
    SELECT (regexp_matches(coalesce(v_def, ''), '''([^'']+)''', 'g'))[1]
    UNION SELECT 'owner_dm'
    UNION SELECT 'owner_dm_sent'
  ) s
  WHERE t IS NOT NULL AND btrim(t) <> '';

  ALTER TABLE public.competition_inbox
    DROP CONSTRAINT IF EXISTS competition_inbox_message_type_check;
  EXECUTE format(
    'ALTER TABLE public.competition_inbox ADD CONSTRAINT competition_inbox_message_type_check CHECK (message_type IN (%s)) NOT VALID',
    v_list
  );
  ALTER TABLE public.competition_inbox
    VALIDATE CONSTRAINT competition_inbox_message_type_check;
END
$inbox$;

CREATE OR REPLACE FUNCTION public.owner_inbox_dm_recipients(p_q text DEFAULT '', p_limit int DEFAULT 40)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_q text := lower(btrim(coalesce(p_q, '')));
  v_lim int := least(greatest(coalesce(p_limit, 40), 1), 80);
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."Clubs" c
    WHERE c.owner_id = v_uid AND coalesce(c.is_archived, false) = false
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_owner');
  END IF;

  IF left(v_q, 1) = '@' THEN
    v_q := substr(v_q, 2);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'owners', coalesce((
      SELECT jsonb_agg(to_jsonb(q) ORDER BY lower(q.tag))
      FROM (
        SELECT
          c.owner_id,
          nullif(btrim(public.owner_registry_resolve_tag(c.owner_id)), '') AS tag,
          c."ShortName" AS club_short_name
        FROM public."Clubs" c
        WHERE c.owner_id IS NOT NULL
          AND c.owner_id IS DISTINCT FROM v_uid
          AND coalesce(c.is_archived, false) = false
          AND nullif(btrim(public.owner_registry_resolve_tag(c.owner_id)), '') IS NOT NULL
          AND (
            v_q = ''
            OR lower(public.owner_registry_resolve_tag(c.owner_id)) LIKE '%' || v_q || '%'
            OR lower(c."ShortName") LIKE '%' || v_q || '%'
          )
        ORDER BY lower(public.owner_registry_resolve_tag(c.owner_id))
        LIMIT v_lim
      ) q
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.owner_inbox_dm_send(p_to_owner_id uuid, p_body text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from uuid := auth.uid();
  v_to uuid := p_to_owner_id;
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_from_club text;
  v_to_club text;
  v_from_tag text;
  v_to_tag text;
  v_recv_id bigint;
  v_sent_id bigint;
  v_recent int;
BEGIN
  IF v_from IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF v_to IS NULL OR v_to = v_from THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_to');
  END IF;
  IF v_body IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty');
  END IF;
  IF char_length(v_body) > 1000 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long');
  END IF;

  SELECT c."ShortName" INTO v_from_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_from AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName"
  LIMIT 1;

  SELECT c."ShortName" INTO v_to_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_to AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName"
  LIMIT 1;

  IF v_from_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_owner');
  END IF;
  IF v_to_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'to_not_owner');
  END IF;

  SELECT count(*)::int INTO v_recent
  FROM public.competition_inbox i
  WHERE i.from_owner_id = v_from
    AND i.message_type = 'owner_dm'
    AND i.created_at > now() - interval '1 hour';
  IF coalesce(v_recent, 0) >= 30 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate');
  END IF;

  v_from_tag := coalesce(nullif(btrim(public.owner_registry_resolve_tag(v_from)), ''), 'owner');
  v_to_tag := coalesce(nullif(btrim(public.owner_registry_resolve_tag(v_to)), ''), 'owner');

  INSERT INTO public.competition_inbox (
    recipient_club_short_name,
    owner_id,
    from_owner_id,
    message_type,
    title,
    body,
    action_href,
    dedupe_key
  ) VALUES (
    v_to_club,
    v_to,
    v_from,
    'owner_dm',
    format('Message from @%s (%s)', v_from_tag, v_from_club),
    v_body,
    'inbox.html?dm=' || v_from::text,
    'owner_dm:' || v_from::text || ':' || v_to::text || ':' || extract(epoch from clock_timestamp())::text
  )
  RETURNING id INTO v_recv_id;

  INSERT INTO public.competition_inbox (
    recipient_club_short_name,
    owner_id,
    from_owner_id,
    message_type,
    title,
    body,
    action_href,
    dedupe_key,
    read_at
  ) VALUES (
    v_from_club,
    v_from,
    v_from,
    'owner_dm_sent',
    format('Message to @%s (%s)', v_to_tag, v_to_club),
    v_body,
    'inbox.html?dm=' || v_to::text,
    'owner_dm_sent:' || v_from::text || ':' || v_to::text || ':' || extract(epoch from clock_timestamp())::text,
    now()
  )
  RETURNING id INTO v_sent_id;

  RETURN jsonb_build_object(
    'ok', true,
    'inbox_id', v_recv_id,
    'sent_id', v_sent_id,
    'to_tag', v_to_tag,
    'to_club', v_to_club
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.owner_inbox_dm_recipients(text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_inbox_dm_send(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
