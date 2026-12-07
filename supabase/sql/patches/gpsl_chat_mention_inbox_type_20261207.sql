-- Allow chat @mention inbox messages (was silently failing the message_type check).

DO $inbox$
DECLARE
  v_def text;
  v_list text;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'public.competition_inbox'::regclass
    AND c.conname = 'competition_inbox_message_type_check';

  IF v_def IS NOT NULL AND position('''chat_mention''' IN v_def) > 0 THEN
    RAISE NOTICE 'chat_mention already allowed on competition_inbox';
    RETURN;
  END IF;

  SELECT string_agg(quote_literal(t), ', ' ORDER BY t) INTO v_list
  FROM (
    SELECT DISTINCT message_type AS t
    FROM public.competition_inbox
    WHERE message_type IS NOT NULL
    UNION
    SELECT (regexp_matches(coalesce(v_def, ''), '''([^'']+)''', 'g'))[1]
    UNION SELECT 'chat_mention'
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

-- Ensure post still notifies, and surface send failures instead of always swallowing.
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
  v_owner uuid;
  v_club text;
  v_tag text;
  v_snip text;
  v_sent int := 0;
  v_inbox_id bigint;
  v_seen uuid[] := ARRAY[]::uuid[];
  r record;
BEGIN
  IF btrim(v_body) = '' OR position('@' IN v_body) = 0 THEN
    RETURN 0;
  END IF;

  v_snip := left(regexp_replace(btrim(v_body), '\s+', ' ', 'g'), 180);

  -- Longest-tag-first so "@Johan L Xbox" wins over "@Johan".
  FOR r IN
    SELECT
      nullif(btrim(public.owner_registry_resolve_tag(reg.owner_id)), '') AS tag,
      reg.owner_id
    FROM public.gpsl_owner_registry reg
    WHERE nullif(btrim(public.owner_registry_resolve_tag(reg.owner_id)), '') IS NOT NULL
      AND position('@' IN v_body) > 0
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
    v_owner := r.owner_id;

    SELECT c."ShortName" INTO v_club
    FROM public."Clubs" c
    WHERE c.owner_id = v_owner
    ORDER BY c."ShortName"
    LIMIT 1;

    v_inbox_id := public.owner_inbox_send(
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
    IF v_inbox_id IS NOT NULL THEN
      v_sent := v_sent + 1;
    END IF;
  END LOOP;

  RETURN v_sent;
END;
$$;

-- Keep post wired to notify (idempotent replace of mentions body path).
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

GRANT EXECUTE ON FUNCTION public.gpsl_chat_notify_mentions(bigint, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_post(text, text) TO authenticated;

SELECT jsonb_build_object(
  'chat_mention_allowed', EXISTS (
    SELECT 1
    FROM pg_constraint c
    WHERE c.conrelid = 'public.competition_inbox'::regclass
      AND c.conname = 'competition_inbox_message_type_check'
      AND position('''chat_mention''' IN pg_get_constraintdef(c.oid)) > 0
  ),
  'notify_fn', to_regprocedure('public.gpsl_chat_notify_mentions(bigint,uuid,text,text)') IS NOT NULL
) AS report;
