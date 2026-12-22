-- One private DM room per pair of owners, like a Discord DM.
-- Existing fixture rooms between the same two owners are merged, and the
-- earlier messages stay in that single room. Safe re-run.
-- Apply after gpsl_fixture_dm_20261222.sql and gpsl_dm_owner_name_20261222.sql.

NOTIFY pgrst, 'reload schema';

ALTER TABLE public.gpsl_dm_rooms
  ADD COLUMN IF NOT EXISTS owner_lo uuid NULL,
  ADD COLUMN IF NOT EXISTS owner_hi uuid NULL;

CREATE INDEX IF NOT EXISTS gpsl_dm_rooms_pair_idx
  ON public.gpsl_dm_rooms (owner_lo, owner_hi);

CREATE OR REPLACE FUNCTION public.gpsl_dm_user_tag(p_uid uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tag text;
BEGIN
  IF p_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT nullif(btrim(c.owner), '')
    INTO v_tag
  FROM public."Clubs" c
  WHERE c.owner_id = p_uid
  LIMIT 1;

  IF v_tag IS NOT NULL THEN
    RETURN v_tag;
  END IF;

  IF to_regprocedure('public.owner_registry_resolve_tag(uuid)') IS NOT NULL THEN
    v_tag := nullif(btrim(public.owner_registry_resolve_tag(p_uid)), '');
  END IF;

  IF v_tag IS NULL AND to_regprocedure('public.gpsl_chat_resolve_tag(uuid)') IS NOT NULL THEN
    v_tag := nullif(btrim(public.gpsl_chat_resolve_tag(p_uid)), '');
  END IF;

  RETURN v_tag;
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_dm_user_club(p_uid uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c."ShortName"
  FROM public."Clubs" c
  WHERE c.owner_id = p_uid
  ORDER BY c."ShortName"
  LIMIT 1;
$$;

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

  IF v_owner IS NOT NULL THEN
    RETURN public.gpsl_dm_user_tag(v_owner);
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_dm_user_tag(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_dm_user_club(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_dm_owner_tag(text) FROM PUBLIC, anon;

-- Backfill the two people in each existing room.
UPDATE public.gpsl_dm_rooms r
SET
  owner_lo = CASE
    WHEN public.gpsl_dm_club_owner(r.home_club_short_name) < public.gpsl_dm_club_owner(r.away_club_short_name)
      THEN public.gpsl_dm_club_owner(r.home_club_short_name)
    ELSE public.gpsl_dm_club_owner(r.away_club_short_name)
  END,
  owner_hi = CASE
    WHEN public.gpsl_dm_club_owner(r.home_club_short_name) < public.gpsl_dm_club_owner(r.away_club_short_name)
      THEN public.gpsl_dm_club_owner(r.away_club_short_name)
    ELSE public.gpsl_dm_club_owner(r.home_club_short_name)
  END
WHERE r.owner_lo IS NULL
  AND public.gpsl_dm_club_owner(r.home_club_short_name) IS NOT NULL
  AND public.gpsl_dm_club_owner(r.away_club_short_name) IS NOT NULL
  AND public.gpsl_dm_club_owner(r.home_club_short_name) IS DISTINCT FROM public.gpsl_dm_club_owner(r.away_club_short_name);

UPDATE public.gpsl_dm_rooms r
SET
  owner_lo = pair.lo,
  owner_hi = pair.hi
FROM (
  SELECT
    m.room_id,
    CASE
      WHEN min(m.user_id::text)::uuid < max(m.user_id::text)::uuid THEN min(m.user_id::text)::uuid
      ELSE max(m.user_id::text)::uuid
    END AS lo,
    CASE
      WHEN min(m.user_id::text)::uuid < max(m.user_id::text)::uuid THEN max(m.user_id::text)::uuid
      ELSE min(m.user_id::text)::uuid
    END AS hi
  FROM public.gpsl_dm_messages m
  GROUP BY m.room_id
  HAVING count(DISTINCT m.user_id) = 2
) pair
WHERE r.id = pair.room_id
  AND r.owner_lo IS NULL;

-- Merge every room for the same two owners into one conversation.
DO $$
DECLARE
  grp record;
  v_keep bigint;
  v_other bigint;
  v_live boolean;
BEGIN
  FOR grp IN
    SELECT owner_lo, owner_hi
    FROM public.gpsl_dm_rooms
    WHERE owner_lo IS NOT NULL
      AND owner_hi IS NOT NULL
    GROUP BY owner_lo, owner_hi
    HAVING count(*) > 1
  LOOP
    SELECT r.id INTO v_keep
    FROM public.gpsl_dm_rooms r
    WHERE r.owner_lo = grp.owner_lo
      AND r.owner_hi = grp.owner_hi
    ORDER BY (r.deleted_at IS NULL) DESC, r.id ASC
    LIMIT 1;

    SELECT bool_or(r.deleted_at IS NULL) INTO v_live
    FROM public.gpsl_dm_rooms r
    WHERE r.owner_lo = grp.owner_lo
      AND r.owner_hi = grp.owner_hi;

    FOR v_other IN
      SELECT r.id
      FROM public.gpsl_dm_rooms r
      WHERE r.owner_lo = grp.owner_lo
        AND r.owner_hi = grp.owner_hi
        AND r.id <> v_keep
    LOOP
      UPDATE public.gpsl_dm_messages
      SET room_id = v_keep
      WHERE room_id = v_other;

      INSERT INTO public.gpsl_dm_read_state (user_id, room_id, last_read_message_id, updated_at)
      SELECT s.user_id, v_keep, s.last_read_message_id, s.updated_at
      FROM public.gpsl_dm_read_state s
      WHERE s.room_id = v_other
      ON CONFLICT (user_id, room_id) DO UPDATE
      SET last_read_message_id = GREATEST(
            public.gpsl_dm_read_state.last_read_message_id,
            excluded.last_read_message_id
          ),
          updated_at = now();

      DELETE FROM public.gpsl_dm_read_state WHERE room_id = v_other;

      UPDATE public.gpsl_dm_rooms
      SET deleted_at = coalesce(deleted_at, now()),
          deleted_by = coalesce(deleted_by, created_by)
      WHERE id = v_other;
    END LOOP;

    IF v_live THEN
      UPDATE public.gpsl_dm_rooms
      SET deleted_at = NULL,
          deleted_by = NULL
      WHERE id = v_keep;
    END IF;
  END LOOP;
END;
$$;

DROP INDEX IF EXISTS public.gpsl_dm_rooms_fixture_live_uidx;

CREATE UNIQUE INDEX IF NOT EXISTS gpsl_dm_rooms_pair_live_uidx
  ON public.gpsl_dm_rooms (owner_lo, owner_hi)
  WHERE deleted_at IS NULL
    AND owner_lo IS NOT NULL
    AND owner_hi IS NOT NULL;

CREATE OR REPLACE FUNCTION public.gpsl_dm_can_access_room(p_room_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.gpsl_dm_rooms r
    WHERE r.id = p_room_id
      AND r.deleted_at IS NULL
      AND auth.uid() IS NOT NULL
      AND auth.uid() IN (r.owner_lo, r.owner_hi)
  );
$$;

DROP POLICY IF EXISTS gpsl_dm_rooms_select ON public.gpsl_dm_rooms;
CREATE POLICY gpsl_dm_rooms_select ON public.gpsl_dm_rooms
  FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND auth.uid() IN (owner_lo, owner_hi)
  );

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
  v_opp uuid;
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

  v_opp := CASE WHEN v_room.owner_lo = v_uid THEN v_room.owner_hi ELSE v_room.owner_lo END;
  v_my_club := public.gpsl_dm_user_club(v_uid);
  v_opp_club := public.gpsl_dm_user_club(v_opp);
  v_opp_tag := public.gpsl_dm_user_tag(v_opp);

  IF v_opp_club IS NOT NULL THEN
    SELECT coalesce(nullif(btrim(c."Club"), ''), v_opp_club)
      INTO v_opp_name
    FROM public."Clubs" c
    WHERE upper(btrim(c."ShortName")) = upper(btrim(v_opp_club))
    LIMIT 1;
  END IF;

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
    'opp_owner_id', v_opp,
    'opp_vacant', v_opp_club IS NULL,
    'created_at', v_room.created_at,
    'unread_count', coalesce(v_unread, 0),
    'last_message', v_last
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_dm_wire_contacts(p_fixture_ids bigint[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ids bigint[];
  v_rows jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'contacts', '[]'::jsonb);
  END IF;

  SELECT coalesce(array_agg(DISTINCT x), ARRAY[]::bigint[])
    INTO v_ids
  FROM unnest(coalesce(p_fixture_ids, ARRAY[]::bigint[])) AS x
  WHERE x IS NOT NULL AND x > 0;

  IF coalesce(array_length(v_ids, 1), 0) > 40 THEN
    v_ids := v_ids[1:40];
  END IF;

  SELECT coalesce(jsonb_agg(q.row ORDER BY q.fixture_id), '[]'::jsonb)
    INTO v_rows
  FROM (
    SELECT
      f.id AS fixture_id,
      jsonb_build_object(
        'fixture_id', f.id,
        'home_club_short_name', f.home_club_short_name,
        'away_club_short_name', f.away_club_short_name,
        'my_club_short_name', CASE
          WHEN public.gpsl_dm_club_owner(f.home_club_short_name) = v_uid THEN f.home_club_short_name
          WHEN public.gpsl_dm_club_owner(f.away_club_short_name) = v_uid THEN f.away_club_short_name
          ELSE NULL
        END,
        'opp_club_short_name', CASE
          WHEN public.gpsl_dm_club_owner(f.home_club_short_name) = v_uid THEN f.away_club_short_name
          WHEN public.gpsl_dm_club_owner(f.away_club_short_name) = v_uid THEN f.home_club_short_name
          ELSE NULL
        END,
        'opp_club_name', (
          SELECT coalesce(nullif(btrim(c."Club"), ''), c."ShortName")
          FROM public."Clubs" c
          WHERE upper(btrim(c."ShortName")) = upper(btrim(
            CASE
              WHEN public.gpsl_dm_club_owner(f.home_club_short_name) = v_uid THEN f.away_club_short_name
              WHEN public.gpsl_dm_club_owner(f.away_club_short_name) = v_uid THEN f.home_club_short_name
              ELSE NULL
            END
          ))
          LIMIT 1
        ),
        'opp_owner_tag', public.gpsl_dm_owner_tag(
          CASE
            WHEN public.gpsl_dm_club_owner(f.home_club_short_name) = v_uid THEN f.away_club_short_name
            WHEN public.gpsl_dm_club_owner(f.away_club_short_name) = v_uid THEN f.home_club_short_name
            ELSE NULL
          END
        ),
        'can_chat',
          public.gpsl_dm_is_fixture_owner(f.id)
          AND public.gpsl_dm_club_owner(f.home_club_short_name) IS NOT NULL
          AND public.gpsl_dm_club_owner(f.away_club_short_name) IS NOT NULL,
        'room_id', (
          SELECT r.id
          FROM public.gpsl_dm_rooms r
          WHERE r.deleted_at IS NULL
            AND r.owner_lo = CASE
              WHEN public.gpsl_dm_club_owner(f.home_club_short_name) < public.gpsl_dm_club_owner(f.away_club_short_name)
                THEN public.gpsl_dm_club_owner(f.home_club_short_name)
              ELSE public.gpsl_dm_club_owner(f.away_club_short_name)
            END
            AND r.owner_hi = CASE
              WHEN public.gpsl_dm_club_owner(f.home_club_short_name) < public.gpsl_dm_club_owner(f.away_club_short_name)
                THEN public.gpsl_dm_club_owner(f.away_club_short_name)
              ELSE public.gpsl_dm_club_owner(f.home_club_short_name)
            END
          LIMIT 1
        )
      ) AS row
    FROM public.competition_fixtures f
    WHERE f.id = ANY (v_ids)
      AND public.gpsl_dm_is_fixture_owner(f.id)
  ) q;

  RETURN jsonb_build_object('ok', true, 'contacts', coalesce(v_rows, '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_dm_open(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_fix public.competition_fixtures%ROWTYPE;
  v_home uuid;
  v_away uuid;
  v_lo uuid;
  v_hi uuid;
  v_room_id bigint;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF p_fixture_id IS NULL OR p_fixture_id <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'bad_fixture');
  END IF;

  SELECT * INTO v_fix
  FROM public.competition_fixtures
  WHERE id = p_fixture_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  IF NOT public.gpsl_dm_is_fixture_owner(p_fixture_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;

  v_home := public.gpsl_dm_club_owner(v_fix.home_club_short_name);
  v_away := public.gpsl_dm_club_owner(v_fix.away_club_short_name);

  IF v_home IS NULL OR v_away IS NULL OR v_home = v_away THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'vacant');
  END IF;

  IF v_home < v_away THEN
    v_lo := v_home;
    v_hi := v_away;
  ELSE
    v_lo := v_away;
    v_hi := v_home;
  END IF;

  SELECT r.id INTO v_room_id
  FROM public.gpsl_dm_rooms r
  WHERE r.owner_lo = v_lo
    AND r.owner_hi = v_hi
    AND r.deleted_at IS NULL
  LIMIT 1;

  -- Reopening restores the same conversation and its earlier messages.
  IF v_room_id IS NULL THEN
    SELECT r.id INTO v_room_id
    FROM public.gpsl_dm_rooms r
    WHERE r.owner_lo = v_lo
      AND r.owner_hi = v_hi
    ORDER BY r.id DESC
    LIMIT 1;

    IF v_room_id IS NOT NULL THEN
      UPDATE public.gpsl_dm_rooms
      SET deleted_at = NULL,
          deleted_by = NULL
      WHERE id = v_room_id;
    END IF;
  END IF;

  IF v_room_id IS NULL THEN
    BEGIN
      INSERT INTO public.gpsl_dm_rooms (
        fixture_id, home_club_short_name, away_club_short_name, created_by, owner_lo, owner_hi
      ) VALUES (
        p_fixture_id, v_fix.home_club_short_name, v_fix.away_club_short_name, v_uid, v_lo, v_hi
      )
      RETURNING id INTO v_room_id;
    EXCEPTION WHEN unique_violation THEN
      SELECT r.id INTO v_room_id
      FROM public.gpsl_dm_rooms r
      WHERE r.owner_lo = v_lo
        AND r.owner_hi = v_hi
        AND r.deleted_at IS NULL
      LIMIT 1;
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'room', public.gpsl_dm_room_json(v_room_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_dm_list()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth', 'rooms', '[]'::jsonb);
  END IF;

  SELECT coalesce(jsonb_agg(public.gpsl_dm_room_json(r.id) ORDER BY coalesce(
    (SELECT max(m.created_at) FROM public.gpsl_dm_messages m WHERE m.room_id = r.id AND m.deleted_at IS NULL),
    r.created_at
  ) DESC), '[]'::jsonb)
  INTO v_rows
  FROM public.gpsl_dm_rooms r
  WHERE r.deleted_at IS NULL
    AND v_uid IN (r.owner_lo, r.owner_hi);

  RETURN jsonb_build_object('ok', true, 'rooms', coalesce(v_rows, '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_dm_post(
  p_room_id bigint,
  p_body text DEFAULT NULL,
  p_gif_url text DEFAULT NULL,
  p_reply_to_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
  v_gif text := nullif(btrim(coalesce(p_gif_url, '')), '');
  v_reply bigint := p_reply_to_id;
  v_tag text;
  v_club text;
  v_id bigint;
  v_last timestamptz;
  v_recent int;
  v_reply_ok boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF NOT public.gpsl_dm_can_access_room(p_room_id) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;

  IF v_body IS NULL AND v_gif IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'empty');
  END IF;
  IF v_body IS NOT NULL AND char_length(v_body) > 500 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'too_long', 'max', 500);
  END IF;
  IF v_gif IS NOT NULL THEN
    IF to_regprocedure('public.gpsl_chat_gif_url_ok(text)') IS NULL
       OR NOT public.gpsl_chat_gif_url_ok(v_gif) THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'bad_gif');
    END IF;
  END IF;

  IF v_reply IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.gpsl_dm_messages m
      WHERE m.id = v_reply
        AND m.room_id = p_room_id
        AND m.deleted_at IS NULL
    ) INTO v_reply_ok;
    IF NOT v_reply_ok THEN
      v_reply := NULL;
    END IF;
  END IF;

  SELECT max(m.created_at) INTO v_last
  FROM public.gpsl_dm_messages m
  WHERE m.user_id = v_uid
    AND m.deleted_at IS NULL
    AND m.created_at > now() - interval '1 minute';

  IF v_last IS NOT NULL AND v_last > now() - interval '3 seconds' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate', 'wait_seconds', 3);
  END IF;

  SELECT count(*)::int INTO v_recent
  FROM public.gpsl_dm_messages m
  WHERE m.user_id = v_uid
    AND m.deleted_at IS NULL
    AND m.created_at > now() - interval '5 minutes';

  IF v_recent >= 20 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'rate_burst');
  END IF;

  IF to_regprocedure('public.gpsl_chat_resolve_tag(uuid)') IS NOT NULL THEN
    v_tag := public.gpsl_chat_resolve_tag(v_uid);
  ELSE
    v_tag := 'user';
  END IF;

  v_club := public.gpsl_dm_user_club(v_uid);

  INSERT INTO public.gpsl_dm_messages (
    room_id, user_id, display_tag, club_short_name, body, gif_url, reply_to_id
  ) VALUES (
    p_room_id, v_uid, coalesce(nullif(btrim(v_tag), ''), 'user'), v_club, v_body, v_gif, v_reply
  )
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'message_id', v_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_dm_can_access_room(bigint) TO authenticated;
