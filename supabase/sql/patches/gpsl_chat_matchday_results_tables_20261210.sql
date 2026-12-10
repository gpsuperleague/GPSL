-- =============================================================================
-- Matchday chat: live FULL TIME result posts + daily 21:00 UK league tables
--
-- • On competition_fixtures → status=played: post a vidi-printer result card
--   into room_key = matchday (badges / clubs / owner tags / score in payload).
-- • Every day at 21:00 UK: post SuperLeague + Champ A/B standings into matchday.
--
-- Run in Supabase SQL Editor (does not apply from git alone). Safe re-run.
-- =============================================================================

-- Structured cards for system posts (client renders badges / tables)
ALTER TABLE public.gpsl_chat_messages
  ADD COLUMN IF NOT EXISTS payload jsonb;

COMMENT ON COLUMN public.gpsl_chat_messages.payload IS
  'Optional structured card: {kind: match_result|league_tables, ...}. Body stays a short plain fallback.';

-- Idempotent result posts
CREATE TABLE IF NOT EXISTS public.gpsl_chat_matchday_results (
  fixture_id bigint PRIMARY KEY,
  message_id bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gpsl_chat_matchday_table_posts (
  uk_date date PRIMARY KEY,
  message_ids bigint[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Bot / system poster (confirm path has auth.uid; cron needs a fallback)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_chat_bot_user_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v uuid;
BEGIN
  v := auth.uid();
  IF v IS NOT NULL THEN
    RETURN v;
  END IF;

  BEGIN
    SELECT u.id INTO v
    FROM auth.users u
    WHERE lower(u.email) = 'rotavator66@outlook.com'
    LIMIT 1;
  EXCEPTION WHEN OTHERS THEN
    v := NULL;
  END;
  IF v IS NOT NULL THEN
    RETURN v;
  END IF;

  SELECT m.user_id INTO v
  FROM public.gpsl_chat_messages m
  WHERE m.display_tag = 'GPSL'
    AND m.deleted_at IS NULL
  ORDER BY m.id DESC
  LIMIT 1;

  RETURN v;
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_bot_user_id() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_bot_user_id() TO service_role;

-- ---------------------------------------------------------------------------
-- System post with optional payload (keeps 4-arg callers working via DEFAULT)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.gpsl_chat_post_system(text, uuid, text, text);

CREATE OR REPLACE FUNCTION public.gpsl_chat_post_system(
  p_body text,
  p_as_user_id uuid,
  p_room text DEFAULT 'league',
  p_dedupe_key text DEFAULT NULL,
  p_payload jsonb DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room text := coalesce(nullif(btrim(p_room), ''), 'league');
  v_body text := nullif(btrim(p_body), '');
  v_uid uuid := coalesce(p_as_user_id, public.gpsl_chat_bot_user_id());
  v_id bigint;
BEGIN
  IF v_body IS NULL OR v_uid IS NULL OR to_regclass('public.gpsl_chat_messages') IS NULL THEN
    RETURN NULL;
  END IF;

  IF p_dedupe_key IS NOT NULL THEN
    SELECT m.id INTO v_id
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.room_key = v_room
      AND m.display_tag = 'GPSL'
      AND (
        (p_payload IS NOT NULL AND m.payload->>'dedupe_key' = p_dedupe_key)
        OR (p_payload IS NULL AND m.body = v_body)
      )
      AND m.created_at > now() - interval '2 days'
    LIMIT 1;
    IF v_id IS NOT NULL THEN
      RETURN v_id;
    END IF;
  END IF;

  INSERT INTO public.gpsl_chat_messages (
    user_id, display_tag, club_short_name, body, gif_url, reply_to_id, room_key, payload
  ) VALUES (
    v_uid,
    'GPSL',
    NULL,
    left(v_body, 500),
    NULL,
    NULL,
    v_room,
    CASE
      WHEN p_payload IS NULL AND p_dedupe_key IS NULL THEN NULL
      WHEN p_payload IS NULL THEN jsonb_build_object('dedupe_key', p_dedupe_key)
      WHEN p_dedupe_key IS NULL THEN p_payload
      ELSE p_payload || jsonb_build_object('dedupe_key', p_dedupe_key)
    END
  )
  RETURNING id INTO v_id;

  BEGIN
    PERFORM public.gpsl_chat_trim_to_cap(1000, v_room);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_post_system(text, uuid, text, text, jsonb)
  TO service_role;

-- ---------------------------------------------------------------------------
-- List / page: include payload
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_chat_list(
  p_after_id bigint DEFAULT NULL,
  p_limit int DEFAULT 80,
  p_room text DEFAULT 'league'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lim int := least(greatest(coalesce(p_limit, 80), 1), 150);
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      m.id,
      m.user_id,
      m.display_tag,
      m.club_short_name,
      m.body,
      m.gif_url,
      m.payload,
      m.created_at,
      m.edited_at,
      m.reply_to_id,
      m.room_key,
      CASE
        WHEN to_regprocedure('public.owner_is_supporter_active(uuid)') IS NOT NULL
          THEN public.owner_is_supporter_active(m.user_id)
        ELSE false
      END AS is_supporter,
      CASE
        WHEN m.reply_to_id IS NULL THEN NULL
        ELSE (
          SELECT jsonb_build_object(
            'id', p.id,
            'display_tag', p.display_tag,
            'body', left(coalesce(p.body, ''), 120),
            'gif_url', p.gif_url,
            'deleted', p.deleted_at IS NOT NULL
          )
          FROM public.gpsl_chat_messages p
          WHERE p.id = m.reply_to_id
        )
      END AS reply_to,
      (
        SELECT coalesce(jsonb_agg(
          jsonb_build_object(
            'emoji', r.emoji,
            'count', r.cnt,
            'mine', r.mine
          )
          ORDER BY r.cnt DESC, r.emoji
        ), '[]'::jsonb)
        FROM (
          SELECT
            x.emoji,
            count(*)::int AS cnt,
            bool_or(x.user_id = v_uid) AS mine
          FROM public.gpsl_chat_reactions x
          WHERE x.message_id = m.id
          GROUP BY x.emoji
        ) r
      ) AS reactions
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.room_key = v_room
      AND (p_after_id IS NULL OR m.id > p_after_id)
    ORDER BY m.id DESC
    LIMIT v_lim
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
    'room_key', v_room,
    'messages', coalesce(v_rows, '[]'::jsonb),
    'me', public.gpsl_chat_me()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_page(
  p_page int DEFAULT NULL,
  p_page_size int DEFAULT 20,
  p_room text DEFAULT 'league'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_room text := public.gpsl_chat_normalize_room(p_room);
  v_size int := least(greatest(coalesce(p_page_size, 20), 5), 50);
  v_page int;
  v_total int := 0;
  v_pages int := 1;
  v_last_read bigint;
  v_first_unread bigint;
  v_unread int := 0;
  v_unread_rn int;
  v_landing int := 1;
  v_rows jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  SELECT count(*)::int INTO v_total
  FROM public.gpsl_chat_messages m
  WHERE m.deleted_at IS NULL
    AND m.room_key = v_room;

  IF v_total > 1000 THEN
    v_total := 1000;
  END IF;

  v_pages := greatest(1, ceil(v_total::numeric / v_size::numeric)::int);

  SELECT r.last_read_message_id INTO v_last_read
  FROM public.gpsl_chat_read_state r
  WHERE r.user_id = v_uid AND r.room_key = v_room;

  SELECT min(m.id) INTO v_first_unread
  FROM public.gpsl_chat_messages m
  WHERE m.deleted_at IS NULL
    AND m.room_key = v_room
    AND (v_last_read IS NULL OR m.id > v_last_read);

  IF v_first_unread IS NOT NULL THEN
    SELECT count(*)::int INTO v_unread
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.room_key = v_room
      AND m.id >= v_first_unread;

    SELECT x.rn INTO v_unread_rn
    FROM (
      SELECT m.id, row_number() OVER (ORDER BY m.id DESC) AS rn
      FROM public.gpsl_chat_messages m
      WHERE m.deleted_at IS NULL
        AND m.room_key = v_room
      ORDER BY m.id DESC
      LIMIT 1000
    ) x
    WHERE x.id = v_first_unread;

    IF v_unread_rn IS NOT NULL THEN
      v_landing := greatest(1, ceil(v_unread_rn::numeric / v_size::numeric)::int);
    END IF;
  END IF;

  v_page := coalesce(nullif(p_page, 0), v_landing);
  IF v_page < 1 THEN v_page := 1; END IF;
  IF v_page > v_pages THEN v_page := v_pages; END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      z.id,
      z.user_id,
      z.display_tag,
      z.club_short_name,
      z.body,
      z.gif_url,
      z.payload,
      z.created_at,
      z.edited_at,
      z.reply_to_id,
      z.room_key,
      CASE
        WHEN to_regprocedure('public.owner_is_supporter_active(uuid)') IS NOT NULL
          THEN public.owner_is_supporter_active(z.user_id)
        ELSE false
      END AS is_supporter,
      CASE
        WHEN z.reply_to_id IS NULL THEN NULL
        ELSE (
          SELECT jsonb_build_object(
            'id', p.id,
            'display_tag', p.display_tag,
            'body', left(coalesce(p.body, ''), 120),
            'gif_url', p.gif_url,
            'deleted', p.deleted_at IS NOT NULL
          )
          FROM public.gpsl_chat_messages p
          WHERE p.id = z.reply_to_id
        )
      END AS reply_to,
      (
        SELECT coalesce(jsonb_agg(
          jsonb_build_object(
            'emoji', r.emoji,
            'count', r.cnt,
            'mine', r.mine
          )
          ORDER BY r.cnt DESC, r.emoji
        ), '[]'::jsonb)
        FROM (
          SELECT
            x.emoji,
            count(*)::int AS cnt,
            bool_or(x.user_id = v_uid) AS mine
          FROM public.gpsl_chat_reactions x
          WHERE x.message_id = z.id
          GROUP BY x.emoji
        ) r
      ) AS reactions
    FROM (
      SELECT y.*
      FROM (
        SELECT m.*, row_number() OVER (ORDER BY m.id DESC) AS rn
        FROM public.gpsl_chat_messages m
        WHERE m.deleted_at IS NULL
          AND m.room_key = v_room
        ORDER BY m.id DESC
        LIMIT 1000
      ) y
      WHERE y.rn > (v_page - 1) * v_size
        AND y.rn <= v_page * v_size
    ) z
  ) q;

  RETURN jsonb_build_object(
    'ok', true,
    'room_key', v_room,
    'messages', coalesce(v_rows, '[]'::jsonb),
    'page', v_page,
    'page_size', v_size,
    'total_count', v_total,
    'total_pages', v_pages,
    'last_read_message_id', v_last_read,
    'first_unread_id', v_first_unread,
    'unread_count', coalesce(v_unread, 0),
    'landing_page', v_landing,
    'me', public.gpsl_chat_me()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_list(bigint, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_page(int, int, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Live FULL TIME → Matchday chat
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_post_result(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  f public.competition_fixtures%ROWTYPE;
  v_home_name text;
  v_away_name text;
  v_home_tag text;
  v_away_tag text;
  v_month text;
  v_comp text;
  v_detail text;
  v_body text;
  v_mid bigint;
  v_uid uuid;
  v_payload jsonb;
BEGIN
  IF p_fixture_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_fixture');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.gpsl_chat_matchday_results r WHERE r.fixture_id = p_fixture_id
  ) THEN
    RETURN jsonb_build_object('ok', true, 'posted', false, 'reason', 'already');
  END IF;

  SELECT * INTO f FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing');
  END IF;
  IF coalesce(f.status, '') <> 'played' OR f.home_goals IS NULL OR f.away_goals IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_played');
  END IF;

  v_uid := public.gpsl_chat_bot_user_id();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_bot_user');
  END IF;

  SELECT c."Club", public.owner_registry_resolve_tag(c.owner_id)
    INTO v_home_name, v_home_tag
  FROM public."Clubs" c WHERE c."ShortName" = f.home_club_short_name LIMIT 1;
  SELECT c."Club", public.owner_registry_resolve_tag(c.owner_id)
    INTO v_away_name, v_away_tag
  FROM public."Clubs" c WHERE c."ShortName" = f.away_club_short_name LIMIT 1;

  v_home_name := coalesce(nullif(btrim(v_home_name), ''), f.home_club_short_name, 'Home');
  v_away_name := coalesce(nullif(btrim(v_away_name), ''), f.away_club_short_name, 'Away');
  v_home_tag := nullif(btrim(v_home_tag), '');
  v_away_tag := nullif(btrim(v_away_tag), '');

  BEGIN
    v_month := public.competition_gpsl_month_label(f.gpsl_month);
  EXCEPTION WHEN OTHERS THEN
    v_month := NULL;
  END;
  v_month := coalesce(
    nullif(btrim(v_month), ''),
    nullif(initcap(btrim(coalesce(f.gpsl_month, ''))), ''),
    'Unknown month'
  );

  IF f.competition_type = 'cup' OR nullif(btrim(coalesce(f.cup_code, '')), '') IS NOT NULL THEN
    BEGIN
      v_comp := public.competition_cup_fixture_label(f);
    EXCEPTION WHEN OTHERS THEN
      v_comp := NULL;
    END;
    IF nullif(btrim(coalesce(v_comp, '')), '') IS NULL THEN
      v_comp := coalesce(
        nullif(btrim(
          CASE lower(coalesce(f.cup_code, ''))
            WHEN 'super8' THEN 'Super8'
            WHEN 'plate' THEN 'Plate'
            WHEN 'shield' THEN 'Shield'
            WHEN 'bowl' THEN 'Bowl'
            WHEN 'league_cup' THEN 'League Cup'
            ELSE initcap(replace(coalesce(f.cup_code, 'Cup'), '_', ' '))
          END
        ), ''),
        'Cup'
      );
    END IF;
  ELSE
    v_comp := CASE lower(coalesce(f.division, ''))
      WHEN 'superleague' THEN 'SuperLeague'
      WHEN 'championship_a' THEN 'Championship A'
      WHEN 'championship_b' THEN 'Championship B'
      ELSE coalesce(nullif(btrim(f.division), ''), 'League')
    END;
    IF f.matchday IS NOT NULL THEN
      v_detail := 'MD' || f.matchday::text;
    END IF;
  END IF;
  v_comp := coalesce(nullif(btrim(v_comp), ''), 'Competition');

  v_body := format(
    'FULL TIME — %s %s–%s %s · %s%s',
    v_home_name,
    f.home_goals,
    f.away_goals,
    v_away_name,
    v_comp,
    CASE WHEN v_detail IS NOT NULL THEN ' · ' || v_detail ELSE '' END
  );

  v_payload := jsonb_build_object(
    'kind', 'match_result',
    'fixture_id', f.id,
    'month', v_month,
    'competition', v_comp,
    'detail', v_detail,
    'home', jsonb_build_object(
      'short', f.home_club_short_name,
      'name', v_home_name,
      'tag', v_home_tag,
      'goals', f.home_goals
    ),
    'away', jsonb_build_object(
      'short', f.away_club_short_name,
      'name', v_away_name,
      'tag', v_away_tag,
      'goals', f.away_goals
    ),
    'pens_winner', f.cup_pen_winner_club_short_name
  );

  BEGIN
    v_mid := public.gpsl_chat_post_system(
      v_body,
      v_uid,
      'matchday',
      'matchday_result:' || f.id::text,
      v_payload
    );
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'post_failed', 'error', SQLERRM);
  END;

  IF v_mid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'post_null');
  END IF;

  INSERT INTO public.gpsl_chat_matchday_results (fixture_id, message_id)
  VALUES (f.id, v_mid)
  ON CONFLICT (fixture_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'posted', true, 'message_id', v_mid);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_matchday_post_result(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_matchday_post_result(bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_on_fixture_played()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF NEW.home_goals IS NULL OR NEW.away_goals IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM public.gpsl_chat_matchday_post_result(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'matchday chat result post failed for %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gpsl_chat_matchday_fixture_played ON public.competition_fixtures;
CREATE TRIGGER trg_gpsl_chat_matchday_fixture_played
  AFTER INSERT OR UPDATE OF status, home_goals, away_goals
  ON public.competition_fixtures
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_chat_matchday_on_fixture_played();

-- ---------------------------------------------------------------------------
-- Daily 21:00 UK league tables → Matchday chat
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_division_label(p_division text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(coalesce(p_division, ''))
    WHEN 'superleague' THEN 'SuperLeague'
    WHEN 'championship_a' THEN 'Championship A'
    WHEN 'championship_b' THEN 'Championship B'
    ELSE coalesce(nullif(btrim(p_division), ''), 'League')
  END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_post_tables(
  p_force boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uk date := (now() AT TIME ZONE 'Europe/London')::date;
  v_uid uuid;
  v_div text;
  v_label text;
  v_rows jsonb;
  v_body text;
  v_mid bigint;
  v_ids bigint[] := '{}';
  v_n int := 0;
  v_line text;
  r record;
BEGIN
  IF NOT p_force AND EXISTS (
    SELECT 1 FROM public.gpsl_chat_matchday_table_posts t WHERE t.uk_date = v_uk
  ) THEN
    RETURN jsonb_build_object('ok', true, 'posted', false, 'reason', 'already_today');
  END IF;

  v_uid := public.gpsl_chat_bot_user_id();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_bot_user');
  END IF;

  FOREACH v_div IN ARRAY ARRAY['superleague', 'championship_a', 'championship_b']
  LOOP
    v_label := public.gpsl_chat_matchday_division_label(v_div);

    SELECT coalesce(jsonb_agg(
      jsonb_build_object(
        'pos', s.table_position,
        'short', s.club_short_name,
        'name', s.club_name,
        'tag', nullif(btrim(public.owner_registry_resolve_tag(c.owner_id)), ''),
        'mp', s.mp,
        'w', s.w,
        'd', s.d,
        'l', s.l,
        'gf', s.gf,
        'ga', s.ga,
        'gd', s.gd,
        'pts', s.pts
      )
      ORDER BY s.table_position
    ), '[]'::jsonb)
    INTO v_rows
    FROM public.competition_standings_public s
    LEFT JOIN public."Clubs" c ON c."ShortName" = s.club_short_name
    WHERE s.division = v_div;

    IF v_rows IS NULL OR jsonb_array_length(v_rows) = 0 THEN
      CONTINUE;
    END IF;

    v_body := 'TABLE · ' || v_label || ' · ' || to_char(v_uk, 'DD Mon YYYY');
    -- Short plain fallback (first few lines) for clients without card UI
    v_line := '';
    FOR r IN
      SELECT *
      FROM jsonb_to_recordset(v_rows) AS x(
        pos int, short text, name text, tag text,
        mp int, w int, d int, l int, gf int, ga int, gd int, pts int
      )
      ORDER BY pos
      LIMIT 3
    LOOP
      v_line := v_line || format(' %s %s %s', r.pos, coalesce(r.short, '?'), r.pts);
    END LOOP;
    v_body := left(v_body || ' —' || v_line || ' …', 500);

    BEGIN
      v_mid := public.gpsl_chat_post_system(
        v_body,
        v_uid,
        'matchday',
        format('matchday_table:%s:%s', v_uk::text, v_div),
        jsonb_build_object(
          'kind', 'league_tables',
          'uk_date', v_uk::text,
          'division', v_div,
          'title', v_label,
          'rows', v_rows
        )
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'matchday table post % failed: %', v_div, SQLERRM;
      v_mid := NULL;
    END;

    IF v_mid IS NOT NULL THEN
      v_ids := array_append(v_ids, v_mid);
      v_n := v_n + 1;
    END IF;
  END LOOP;

  IF v_n > 0 THEN
    INSERT INTO public.gpsl_chat_matchday_table_posts (uk_date, message_ids)
    VALUES (v_uk, v_ids)
    ON CONFLICT (uk_date) DO UPDATE
      SET message_ids = EXCLUDED.message_ids,
          created_at = now();
  END IF;

  RETURN jsonb_build_object('ok', true, 'posted', v_n > 0, 'count', v_n, 'message_ids', to_jsonb(v_ids));
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_matchday_post_tables(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_matchday_post_tables(boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_tables_daily_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uk timestamp := now() AT TIME ZONE 'Europe/London';
BEGIN
  IF extract(hour FROM v_uk) <> 21 THEN
    RETURN jsonb_build_object('ok', true, 'posted', false, 'reason', 'not 21:00 UK');
  END IF;
  RETURN public.gpsl_chat_matchday_post_tables(false);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_matchday_tables_daily_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_matchday_tables_daily_tick() TO service_role;

CREATE OR REPLACE FUNCTION public.admin_chat_matchday_tables_now()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_gpsl_admin()
     AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  RETURN public.gpsl_chat_matchday_post_tables(true);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_chat_matchday_tables_now() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_chat_matchday_tables_now() TO authenticated, service_role;

-- Cron: 20:00 + 21:00 UTC (covers 21:00 UK in GMT and BST); tick filters on UK hour
DO $cron$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('gpsl-chat-matchday-tables-daily');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule(
      'gpsl-chat-matchday-tables-daily',
      '0 20,21 * * *',
      $$SELECT public.gpsl_chat_matchday_tables_daily_tick();$$
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron schedule skipped: %', SQLERRM;
END;
$cron$;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'payload_col', EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'gpsl_chat_messages'
      AND column_name = 'payload'
  ),
  'post_result', to_regprocedure('public.gpsl_chat_matchday_post_result(bigint)') IS NOT NULL,
  'tables_tick', to_regprocedure('public.gpsl_chat_matchday_tables_daily_tick()') IS NOT NULL,
  'admin_now', to_regprocedure('public.admin_chat_matchday_tables_now()') IS NOT NULL
);
