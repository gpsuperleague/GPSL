-- DM room labels use the other owner's tag (Clubs.owner, then registry tag).
-- Safe re-run. Apply after gpsl_fixture_dm_20261222.sql.

NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.gpsl_dm_owner_tag(p_club text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tag text;
  v_owner uuid;
BEGIN
  SELECT nullif(btrim(c.owner), ''), c.owner_id
    INTO v_tag, v_owner
  FROM public."Clubs" c
  WHERE upper(btrim(c."ShortName")) = upper(btrim(coalesce(p_club, '')))
  LIMIT 1;

  IF v_tag IS NOT NULL THEN
    RETURN v_tag;
  END IF;

  IF v_owner IS NOT NULL AND to_regprocedure('public.owner_registry_resolve_tag(uuid)') IS NOT NULL THEN
    v_tag := nullif(btrim(public.owner_registry_resolve_tag(v_owner)), '');
  END IF;

  RETURN v_tag;
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_dm_owner_tag(text) FROM PUBLIC, anon;

-- Re-apply room JSON so opp_owner_tag uses the resolved owner name.
CREATE OR REPLACE FUNCTION public.gpsl_dm_room_json(p_room_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room public.gpsl_dm_rooms%ROWTYPE;
  v_my_club text;
  v_opp_club text;
  v_opp_name text;
  v_opp_tag text;
  v_last jsonb;
  v_unread int := 0;
  v_last_read bigint;
BEGIN
  IF v_uid IS NULL OR NOT public.gpsl_dm_can_access_room(p_room_id) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_room FROM public.gpsl_dm_rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF public.gpsl_dm_club_owner(v_room.home_club_short_name) = v_uid THEN
    v_my_club := v_room.home_club_short_name;
    v_opp_club := v_room.away_club_short_name;
  ELSE
    v_my_club := v_room.away_club_short_name;
    v_opp_club := v_room.home_club_short_name;
  END IF;

  SELECT coalesce(nullif(btrim(c."Club"), ''), v_opp_club)
    INTO v_opp_name
  FROM public."Clubs" c
  WHERE upper(btrim(c."ShortName")) = upper(btrim(v_opp_club))
  LIMIT 1;

  v_opp_tag := public.gpsl_dm_owner_tag(v_opp_club);

  SELECT r.last_read_message_id INTO v_last_read
  FROM public.gpsl_dm_read_state r
  WHERE r.user_id = v_uid AND r.room_id = p_room_id;

  SELECT count(*)::int INTO v_unread
  FROM public.gpsl_dm_messages m
  WHERE m.room_id = p_room_id
    AND m.deleted_at IS NULL
    AND m.user_id IS DISTINCT FROM v_uid
    AND (v_last_read IS NULL OR m.id > v_last_read);

  SELECT jsonb_build_object(
    'id', m.id,
    'body', m.body,
    'gif_url', m.gif_url,
    'display_tag', m.display_tag,
    'created_at', m.created_at
  )
  INTO v_last
  FROM public.gpsl_dm_messages m
  WHERE m.room_id = p_room_id
    AND m.deleted_at IS NULL
  ORDER BY m.id DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'id', v_room.id,
    'fixture_id', v_room.fixture_id,
    'home_club_short_name', v_room.home_club_short_name,
    'away_club_short_name', v_room.away_club_short_name,
    'my_club_short_name', v_my_club,
    'opp_club_short_name', v_opp_club,
    'opp_club_name', coalesce(v_opp_name, v_opp_club),
    'opp_owner_tag', v_opp_tag,
    'opp_vacant', v_opp_tag IS NULL AND public.gpsl_dm_club_owner(v_opp_club) IS NULL,
    'created_at', v_room.created_at,
    'unread_count', coalesce(v_unread, 0),
    'last_message', v_last
  );
END;
$$;
