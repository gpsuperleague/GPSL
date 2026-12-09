-- =============================================================================
-- 1) Owner DMs may target club owners AND waiting-list members (not visitors)
-- 2) Admin can rename an owner/member by user id (for Online now)
-- Safe to re-run. Apply after owner_inbox_dm_20261208.sql
-- =============================================================================

CREATE OR REPLACE FUNCTION public.admin_owner_set_tag_by_id(p_owner_id uuid, p_tag text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := p_owner_id;
  v_tag text := nullif(btrim(coalesce(p_tag, '')), '');
  v_club_short text;
  v_registry_status text;
  v_via text := 'registry';
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'admin');
  END IF;
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_id');
  END IF;
  IF v_tag IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty');
  END IF;
  IF length(v_tag) > 64 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long');
  END IF;

  -- Refuse renaming pure visitors (no registry / no club)
  IF EXISTS (
    SELECT 1 FROM public.gpsl_visitors v
    WHERE v.user_id = v_uid AND coalesce(v.is_blocked, false) = false
  ) AND NOT EXISTS (
    SELECT 1 FROM public.gpsl_owner_registry r WHERE r.owner_id = v_uid
  ) AND NOT EXISTS (
    SELECT 1 FROM public."Clubs" c WHERE c.owner_id = v_uid
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'visitor');
  END IF;

  SELECT c."ShortName" INTO v_club_short
  FROM public."Clubs" c
  WHERE c.owner_id = v_uid
  LIMIT 1;

  IF v_club_short IS NOT NULL THEN
    UPDATE public."Clubs"
    SET owner = v_tag
    WHERE owner_id = v_uid;
    v_via := 'club';
  END IF;

  SELECT r.status INTO v_registry_status
  FROM public.gpsl_owner_registry r
  WHERE r.owner_id = v_uid;

  INSERT INTO public.gpsl_owner_registry (
    owner_id, status, owner_tag, last_club_short_name, status_changed_at
  ) VALUES (
    v_uid,
    CASE
      WHEN v_club_short IS NOT NULL THEN 'active'
      WHEN v_registry_status IS NOT NULL THEN v_registry_status
      ELSE 'waiting'
    END,
    v_tag,
    v_club_short,
    now()
  )
  ON CONFLICT (owner_id) DO UPDATE
  SET owner_tag = excluded.owner_tag,
      last_club_short_name = coalesce(excluded.last_club_short_name, gpsl_owner_registry.last_club_short_name),
      status = CASE
        WHEN excluded.last_club_short_name IS NOT NULL THEN 'active'
        ELSE gpsl_owner_registry.status
      END,
      status_changed_at = now();

  RETURN jsonb_build_object(
    'ok', true,
    'owner_id', v_uid,
    'tag', v_tag,
    'via', v_via,
    'club', v_club_short
  );
END;
$$;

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
      SELECT jsonb_agg(to_jsonb(q) ORDER BY q.kind_rank, lower(q.tag))
      FROM (
        SELECT * FROM (
          -- Club owners
          SELECT
            c.owner_id,
            nullif(btrim(public.owner_registry_resolve_tag(c.owner_id)), '') AS tag,
            c."ShortName" AS club_short_name,
            'owner'::text AS kind,
            0 AS kind_rank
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
          UNION ALL
          -- Waiting-list / pre-club members (not visitors, not current club owners)
          SELECT
            r.owner_id,
            nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), '') AS tag,
            nullif(btrim(r.last_club_short_name), '') AS club_short_name,
            'member'::text AS kind,
            1 AS kind_rank
          FROM public.gpsl_owner_registry r
          WHERE r.owner_id IS NOT NULL
            AND r.owner_id IS DISTINCT FROM v_uid
            AND coalesce(r.status, '') NOT IN ('archived')
            AND nullif(btrim(public.owner_registry_resolve_tag(r.owner_id)), '') IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM public."Clubs" c
              WHERE c.owner_id = r.owner_id AND coalesce(c.is_archived, false) = false
            )
            AND NOT EXISTS (
              SELECT 1 FROM public.gpsl_visitors v
              WHERE v.user_id = r.owner_id AND coalesce(v.is_blocked, false) = false
            )
            AND (
              v_q = ''
              OR lower(public.owner_registry_resolve_tag(r.owner_id)) LIKE '%' || v_q || '%'
            )
        ) u
        ORDER BY u.kind_rank, lower(u.tag)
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
  v_to_kind text;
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

  IF v_from_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_owner');
  END IF;

  -- Block visitors as recipients
  IF EXISTS (
    SELECT 1 FROM public.gpsl_visitors v
    WHERE v.user_id = v_to AND coalesce(v.is_blocked, false) = false
  ) AND NOT EXISTS (
    SELECT 1 FROM public."Clubs" c
    WHERE c.owner_id = v_to AND coalesce(c.is_archived, false) = false
  ) AND NOT EXISTS (
    SELECT 1 FROM public.gpsl_owner_registry r
    WHERE r.owner_id = v_to AND coalesce(r.status, '') NOT IN ('archived')
  ) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'visitor');
  END IF;

  SELECT c."ShortName" INTO v_to_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_to AND coalesce(c.is_archived, false) = false
  ORDER BY c."ShortName"
  LIMIT 1;

  IF v_to_club IS NOT NULL THEN
    v_to_kind := 'owner';
  ELSIF EXISTS (
    SELECT 1 FROM public.gpsl_owner_registry r
    WHERE r.owner_id = v_to AND coalesce(r.status, '') NOT IN ('archived')
  ) THEN
    v_to_kind := 'member';
  ELSE
    RETURN jsonb_build_object('ok', false, 'reason', 'to_not_allowed');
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
    v_to_club, -- null for members (owner_id alone is enough)
    v_to,
    v_from,
    'owner_dm',
    CASE
      WHEN v_to_club IS NOT NULL THEN format('Message from @%s (%s)', v_from_tag, v_from_club)
      ELSE format('Message from @%s (%s)', v_from_tag, v_from_club)
    END,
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
    CASE
      WHEN v_to_club IS NOT NULL THEN format('Message to @%s (%s)', v_to_tag, v_to_club)
      ELSE format('Message to @%s (member)', v_to_tag)
    END,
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
    'to_club', v_to_club,
    'to_kind', v_to_kind
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_owner_set_tag_by_id(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_inbox_dm_recipients(text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.owner_inbox_dm_send(uuid, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
