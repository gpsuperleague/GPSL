-- Fix chat @suggest + mention notify for real GPSL tags (spaces, dots, emoji).
NOTIFY pgrst, 'reload schema';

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
  v_tags jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  IF left(v_q, 1) = '@' THEN
    v_q := substr(v_q, 2);
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'tag', x.tag,
      'owner_id', x.owner_id,
      'club_short_name', x.club_short_name
    )
    ORDER BY x.rank, x.tag
  ), '[]'::jsonb)
  INTO v_tags
  FROM (
    SELECT
      s.tag,
      s.owner_id,
      s.club_short_name,
      CASE
        WHEN v_q = '' THEN 2
        WHEN lower(s.tag) = v_q THEN 0
        WHEN lower(s.tag) LIKE v_q || '%' THEN 1
        ELSE 3
      END AS rank
    FROM (
      SELECT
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
    ) s
    WHERE s.tag IS NOT NULL
      AND (
        v_q = ''
        OR lower(s.tag) LIKE '%' || v_q || '%'
        OR lower(coalesce(s.club_short_name, '')) LIKE '%' || v_q || '%'
      )
    ORDER BY
      CASE
        WHEN v_q = '' THEN 2
        WHEN lower(s.tag) = v_q THEN 0
        WHEN lower(s.tag) LIKE v_q || '%' THEN 1
        ELSE 3
      END,
      s.tag
    LIMIT v_lim
  ) x;

  RETURN jsonb_build_object('ok', true, 'tags', coalesce(v_tags, '[]'::jsonb));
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
  v_owner uuid;
  v_club text;
  v_tag text;
  v_snip text;
  v_sent int := 0;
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

REVOKE ALL ON FUNCTION public.gpsl_chat_tag_suggest(text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_tag_suggest(text, int) TO authenticated;

SELECT to_regprocedure('public.gpsl_chat_tag_suggest(text,int)') IS NOT NULL AS suggest_fn;
