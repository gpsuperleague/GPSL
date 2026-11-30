-- =============================================================================
-- Discord Events: month start/end and the transfer window
--
-- The window is one long event for each open block (June–August, January)
-- and each closed block between them. It yields to a draft, a special
-- auction, a month boundary, or any other planner event of 36 hours or less.
-- Only the piece that is on now (or the next one, if the block has not
-- started) is sent to Discord. When a short event ends, the next flush
-- creates the window again through to its original close.
--
-- Cover images are attached by discord-planned-events.
-- Safe re-run.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.gpsl_discord_calendar_segments (
  id bigserial PRIMARY KEY,
  segment_key text NOT NULL UNIQUE,
  title text NOT NULL,
  detail text,
  image_key text NOT NULL,
  link_href text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  discord_event_id text,
  discord_sync_status text NOT NULL DEFAULT 'pending',
  discord_sync_error text,
  discord_content_hash text,
  discord_claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gpsl_discord_calendar_segments_status_check
    CHECK (discord_sync_status IN ('pending', 'syncing', 'synced', 'error', 'skipped')),
  CONSTRAINT gpsl_discord_calendar_segments_window CHECK (ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS gpsl_discord_calendar_segments_pending_idx
  ON public.gpsl_discord_calendar_segments (starts_at)
  WHERE discord_sync_status = 'pending';

ALTER TABLE public.gpsl_discord_calendar_segments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_discord_calendar_segments_admin
  ON public.gpsl_discord_calendar_segments;
CREATE POLICY gpsl_discord_calendar_segments_admin
  ON public.gpsl_discord_calendar_segments
  FOR SELECT TO authenticated
  USING (public.is_gpsl_admin());

GRANT SELECT ON public.gpsl_discord_calendar_segments TO authenticated;
GRANT ALL ON public.gpsl_discord_calendar_segments TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.gpsl_discord_calendar_segments_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.gpsl_discord_calendar_touch()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.detail IS DISTINCT FROM OLD.detail
     OR NEW.image_key IS DISTINCT FROM OLD.image_key
     OR NEW.link_href IS DISTINCT FROM OLD.link_href
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
  THEN
    NEW.discord_sync_status := 'pending';
    NEW.discord_sync_error := NULL;
    NEW.discord_content_hash := NULL;
    NEW.discord_claimed_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_discord_calendar_touch ON public.gpsl_discord_calendar_segments;
CREATE TRIGGER gpsl_discord_calendar_touch
  BEFORE INSERT OR UPDATE ON public.gpsl_discord_calendar_segments
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_discord_calendar_touch();

CREATE OR REPLACE FUNCTION public.gpsl_discord_calendar_queue_cancel()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF nullif(btrim(coalesce(OLD.discord_event_id, '')), '') IS NOT NULL THEN
    INSERT INTO public.gpsl_discord_event_cancels (discord_event_id, planned_event_id)
    VALUES (OLD.discord_event_id, NULL);
  END IF;
  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_discord_calendar_queue_cancel ON public.gpsl_discord_calendar_segments;
CREATE TRIGGER gpsl_discord_calendar_queue_cancel
  BEFORE DELETE ON public.gpsl_discord_calendar_segments
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_discord_calendar_queue_cancel();

CREATE OR REPLACE FUNCTION public.gpsl_discord_calendar_kick()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF coalesce(current_setting('gpsl.calendar_rebuild', true), '') = 'on' THEN
    RETURN NULL;
  END IF;
  PERFORM public.gpsl_discord_planned_events_request();
  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_discord_calendar_kick ON public.gpsl_discord_calendar_segments;
CREATE TRIGGER gpsl_discord_calendar_kick
  AFTER INSERT OR DELETE OR UPDATE OF title, detail, image_key, link_href, starts_at, ends_at
  ON public.gpsl_discord_calendar_segments
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.gpsl_discord_calendar_kick();

-- ---------------------------------------------------------------------------
-- Rebuild the segments Discord should be showing.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_discord_calendar_rebuild()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season bigint;
  v_month record;
  v_span record;
  v_hole record;
  v_open boolean;
  v_block_open boolean;
  v_block_start timestamptz;
  v_block_end timestamptz;
  v_label text;
  v_cursor timestamptz;
  v_first_s timestamptz;
  v_first_e timestamptz;
  v_chosen_s timestamptz;
  v_chosen_e timestamptz;
  v_span_start timestamptz;
  v_span_end timestamptz;
  v_span_key text;
  v_span_title text;
  v_span_detail text;
  v_span_image text;
  v_span_link text;
  v_moment_end timestamptz;
  v_count int;
BEGIN
  -- Stop the row trigger from flushing Discord in the middle of this rebuild.
  PERFORM set_config('gpsl.calendar_rebuild', 'on', true);

  DROP TABLE IF EXISTS _disc_spans;
  DROP TABLE IF EXISTS _disc_holes;
  DROP TABLE IF EXISTS _disc_desired;

  CREATE TEMP TABLE _disc_spans (
    span_key text PRIMARY KEY,
    title text NOT NULL,
    detail text,
    image_key text NOT NULL,
    link_href text,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    yields boolean NOT NULL
  ) ON COMMIT DROP;

  CREATE TEMP TABLE _disc_holes (
    hs timestamptz NOT NULL,
    he timestamptz NOT NULL
  ) ON COMMIT DROP;

  CREATE TEMP TABLE _disc_desired (
    segment_key text PRIMARY KEY,
    title text NOT NULL,
    detail text,
    image_key text NOT NULL,
    link_href text,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL
  ) ON COMMIT DROP;

  SELECT s.id INTO v_season
  FROM public.competition_seasons s
  WHERE s.is_current = true
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_season IS NULL THEN
    DELETE FROM public.gpsl_discord_calendar_segments;
    RETURN jsonb_build_object('ok', true, 'segments', 0, 'note', 'no current season');
  END IF;

  v_block_open := NULL;
  v_block_start := NULL;
  v_block_end := NULL;

  FOR v_month IN
    SELECT c.gpsl_month, c.unlock_at, c.lock_at
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season
    ORDER BY c.sort_order, c.unlock_at
  LOOP
    v_open := lower(v_month.gpsl_month) IN ('june', 'july', 'august', 'january');

    IF v_block_start IS NULL THEN
      v_block_open := v_open;
      v_block_start := v_month.unlock_at;
      v_block_end := v_month.lock_at;
    ELSIF v_open = v_block_open THEN
      v_block_end := v_month.lock_at;
    ELSE
      INSERT INTO _disc_spans (span_key, title, detail, image_key, link_href, starts_at, ends_at, yields)
      VALUES (
        (CASE WHEN v_block_open THEN 'window_open:' ELSE 'window_closed:' END)
          || v_season::text || ':'
          || to_char(v_block_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'),
        CASE WHEN v_block_open THEN 'Transfer window open' ELSE 'Transfer window closed' END,
        CASE WHEN v_block_open
          THEN 'The transfer window is open. It steps aside while another GPSL event is on, then returns until the window shuts.'
          ELSE 'The transfer window is shut. It steps aside while another GPSL event is on, then returns until the next window.'
        END,
        CASE WHEN v_block_open THEN 'transfer_window_open' ELSE 'transfer_window_closed' END,
        'all_listings.html',
        v_block_start,
        v_block_end,
        true
      );
      v_block_open := v_open;
      v_block_start := v_month.unlock_at;
      v_block_end := v_month.lock_at;
    END IF;

    v_label := CASE lower(v_month.gpsl_month)
      WHEN 'june' THEN 'June'
      WHEN 'july' THEN 'July'
      WHEN 'august' THEN 'August'
      WHEN 'september' THEN 'September'
      WHEN 'october' THEN 'October'
      WHEN 'november' THEN 'November'
      WHEN 'december' THEN 'December'
      WHEN 'january' THEN 'January'
      WHEN 'february' THEN 'February'
      WHEN 'march' THEN 'March'
      WHEN 'april' THEN 'April'
      WHEN 'may' THEN 'May'
      WHEN 'playoffs' THEN 'Playoffs'
      ELSE initcap(v_month.gpsl_month)
    END;

    v_moment_end := v_month.unlock_at + interval '6 hours';
    IF v_moment_end > now() AND v_moment_end > v_month.unlock_at THEN
      INSERT INTO _disc_spans (span_key, title, detail, image_key, link_href, starts_at, ends_at, yields)
      VALUES (
        'month_start:' || v_season::text || ':' || lower(v_month.gpsl_month),
        'GPSL ' || v_label || ' starts',
        'GPSL ' || v_label || ' is underway.',
        'month_start_' || lower(v_month.gpsl_month),
        'season_calendar.html',
        v_month.unlock_at,
        v_moment_end,
        false
      );
    END IF;

    IF v_month.lock_at > now() AND v_month.lock_at > v_month.lock_at - interval '6 hours' THEN
      INSERT INTO _disc_spans (span_key, title, detail, image_key, link_href, starts_at, ends_at, yields)
      VALUES (
        'month_end:' || v_season::text || ':' || lower(v_month.gpsl_month),
        'GPSL ' || v_label || ' ends',
        'GPSL ' || v_label || ' locks at the end of this event.',
        'month_end_' || lower(v_month.gpsl_month),
        'season_calendar.html',
        v_month.lock_at - interval '6 hours',
        v_month.lock_at,
        false
      );
    END IF;
  END LOOP;

  IF v_block_start IS NOT NULL AND v_block_end > v_block_start THEN
    INSERT INTO _disc_spans (span_key, title, detail, image_key, link_href, starts_at, ends_at, yields)
    VALUES (
      (CASE WHEN v_block_open THEN 'window_open:' ELSE 'window_closed:' END)
        || v_season::text || ':'
        || to_char(v_block_start AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'),
      CASE WHEN v_block_open THEN 'Transfer window open' ELSE 'Transfer window closed' END,
      CASE WHEN v_block_open
        THEN 'The transfer window is open. It steps aside while another GPSL event is on, then returns until the window shuts.'
        ELSE 'The transfer window is shut. It steps aside while another GPSL event is on, then returns until the next window.'
      END,
      CASE WHEN v_block_open THEN 'transfer_window_open' ELSE 'transfer_window_closed' END,
      'all_listings.html',
      v_block_start,
      v_block_end,
      true
    );
  END IF;

  DELETE FROM _disc_spans WHERE ends_at <= now() OR ends_at <= starts_at;

  INSERT INTO _disc_holes (hs, he)
  SELECT s.starts_at, s.ends_at
  FROM _disc_spans s
  WHERE NOT s.yields;

  INSERT INTO _disc_holes (hs, he)
  SELECT e.starts_at,
         CASE
           WHEN e.ends_at IS NOT NULL THEN e.ends_at
           WHEN e.kind IN ('player_draft', 'limited_draft', 'manager_draft', 'club_auction')
             THEN e.starts_at + interval '24 hours'
           ELSE e.starts_at + interval '1 hour'
         END
  FROM public.gpsl_planned_events e
  WHERE e.visible
    AND (
      CASE
        WHEN e.ends_at IS NOT NULL THEN e.ends_at
        WHEN e.kind IN ('player_draft', 'limited_draft', 'manager_draft', 'club_auction')
          THEN e.starts_at + interval '24 hours'
        ELSE e.starts_at + interval '1 hour'
      END
    ) > now()
    AND (
      e.kind IN ('player_draft', 'limited_draft', 'manager_draft', 'club_auction')
      OR (
        CASE
          WHEN e.ends_at IS NOT NULL THEN e.ends_at
          ELSE e.starts_at + interval '1 hour'
        END
      ) - e.starts_at <= interval '36 hours'
    );

  IF to_regclass('public.special_auctions') IS NOT NULL THEN
    INSERT INTO _disc_spans (span_key, title, detail, image_key, link_href, starts_at, ends_at, yields)
    SELECT
      'special_auction:' || a.id::text,
      left(btrim(a.title), 100),
      'Special auction.',
      'kind_special_auction',
      CASE
        WHEN a.auction_type = 'blind_gauntlet' THEN 'special_auction_gauntlet.html'
        ELSE 'special_auction.html'
      END,
      a.start_time,
      a.end_time,
      false
    FROM public.special_auctions a
    WHERE a.status IN ('scheduled', 'active', 'revealed')
      AND a.end_time > now()
      AND a.end_time > a.start_time
    ON CONFLICT (span_key) DO NOTHING;

    INSERT INTO _disc_holes (hs, he)
    SELECT a.start_time, a.end_time
    FROM public.special_auctions a
    WHERE a.status IN ('scheduled', 'active', 'revealed')
      AND a.end_time > now()
      AND a.end_time > a.start_time;
  END IF;

  FOR v_span IN
    SELECT * FROM _disc_spans WHERE yields AND ends_at > now()
  LOOP
    v_span_start := v_span.starts_at;
    v_span_end := v_span.ends_at;
    v_span_key := v_span.span_key;
    v_span_title := v_span.title;
    v_span_detail := v_span.detail;
    v_span_image := v_span.image_key;
    v_span_link := v_span.link_href;
    v_cursor := v_span_start;
    v_first_s := NULL;
    v_first_e := NULL;
    v_chosen_s := NULL;
    v_chosen_e := NULL;

    FOR v_hole IN
      WITH clipped AS (
        SELECT greatest(h.hs, v_span_start) AS hs,
               least(h.he, v_span_end) AS he
        FROM _disc_holes h
        WHERE h.he > v_span_start
          AND h.hs < v_span_end
      ),
      ordered AS (
        SELECT hs, he,
               max(he) OVER (
                 ORDER BY hs, he
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
               ) AS prev_max
        FROM clipped
        WHERE he > hs
      ),
      marked AS (
        SELECT hs, he,
               CASE WHEN prev_max IS NULL OR hs > prev_max THEN 1 ELSE 0 END AS is_new
        FROM ordered
      ),
      grouped AS (
        SELECT hs, he, sum(is_new) OVER (ORDER BY hs, he) AS grp
        FROM marked
      )
      SELECT min(hs) AS hs, max(he) AS he
      FROM grouped
      GROUP BY grp
      ORDER BY min(hs)
    LOOP
      IF v_hole.hs > v_cursor THEN
        IF v_first_s IS NULL THEN
          v_first_s := v_cursor;
          v_first_e := v_hole.hs;
        END IF;
        IF now() >= v_cursor AND now() < v_hole.hs THEN
          v_chosen_s := v_cursor;
          v_chosen_e := v_hole.hs;
        END IF;
      END IF;
      IF v_hole.he > v_cursor THEN
        v_cursor := v_hole.he;
      END IF;
    END LOOP;

    IF v_cursor < v_span_end THEN
      IF v_first_s IS NULL THEN
        v_first_s := v_cursor;
        v_first_e := v_span_end;
      END IF;
      IF now() >= v_cursor AND now() < v_span_end THEN
        v_chosen_s := v_cursor;
        v_chosen_e := v_span_end;
      END IF;
    END IF;

    IF now() < v_span_start AND v_first_s IS NOT NULL THEN
      v_chosen_s := v_first_s;
      v_chosen_e := v_first_e;
    END IF;

    IF v_chosen_s IS NOT NULL
       AND v_chosen_e > v_chosen_s + interval '2 minutes' THEN
      INSERT INTO _disc_desired (segment_key, title, detail, image_key, link_href, starts_at, ends_at)
      VALUES (
        v_span_key || ':' || to_char(v_chosen_s AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISS'),
        v_span_title,
        v_span_detail,
        v_span_image,
        v_span_link,
        v_chosen_s,
        v_chosen_e
      );
    END IF;
  END LOOP;

  INSERT INTO _disc_desired (segment_key, title, detail, image_key, link_href, starts_at, ends_at)
  SELECT s.span_key, s.title, s.detail, s.image_key, s.link_href, s.starts_at, s.ends_at
  FROM _disc_spans s
  WHERE NOT s.yields
    AND s.ends_at > s.starts_at
    AND s.ends_at > now();

  INSERT INTO public.gpsl_discord_calendar_segments (
    segment_key, title, detail, image_key, link_href, starts_at, ends_at
  )
  SELECT d.segment_key, d.title, d.detail, d.image_key, d.link_href, d.starts_at, d.ends_at
  FROM _disc_desired d
  ON CONFLICT (segment_key) DO UPDATE
  SET title = EXCLUDED.title,
      detail = EXCLUDED.detail,
      image_key = EXCLUDED.image_key,
      link_href = EXCLUDED.link_href,
      starts_at = EXCLUDED.starts_at,
      ends_at = EXCLUDED.ends_at,
      updated_at = now();

  DELETE FROM public.gpsl_discord_calendar_segments s
  WHERE NOT EXISTS (
    SELECT 1 FROM _disc_desired d WHERE d.segment_key = s.segment_key
  );

  SELECT count(*) INTO v_count FROM _disc_desired;
  RETURN jsonb_build_object('ok', true, 'segments', v_count, 'season_id', v_season);
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_discord_calendar_rebuild() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_discord_calendar_rebuild() TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.gpsl_discord_calendar_claim()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_events jsonb;
BEGIN
  WITH picked AS (
    SELECT e.id
    FROM public.gpsl_discord_calendar_segments e
    WHERE e.discord_sync_status = 'pending'
    ORDER BY e.starts_at
    LIMIT 40
    FOR UPDATE SKIP LOCKED
  ),
  marked AS (
    UPDATE public.gpsl_discord_calendar_segments e
    SET discord_sync_status = 'syncing',
        discord_claimed_at = now()
    FROM picked
    WHERE e.id = picked.id
    RETURNING e.*
  )
  SELECT coalesce(jsonb_agg(to_jsonb(marked)), '[]'::jsonb)
  INTO v_events
  FROM marked;

  RETURN jsonb_build_object('events', coalesce(v_events, '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_discord_calendar_claim() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_discord_calendar_claim() TO service_role;

-- Rebuild before each Discord flush, so a short event ending brings the window back.
CREATE OR REPLACE FUNCTION public.gpsl_discord_planned_events_request()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, net
AS $function$
DECLARE
  v_url text;
  v_key text;
  v_enabled boolean;
BEGIN
  UPDATE public.gpsl_planned_events
  SET discord_sync_status = 'pending'
  WHERE discord_sync_status = 'error'
    AND coalesce(discord_claimed_at, updated_at) < now() - interval '5 minutes';

  UPDATE public.gpsl_planned_events
  SET discord_sync_status = 'pending'
  WHERE discord_sync_status = 'syncing'
    AND coalesce(discord_claimed_at, updated_at) < now() - interval '10 minutes';

  UPDATE public.gpsl_discord_calendar_segments
  SET discord_sync_status = 'pending'
  WHERE discord_sync_status = 'error'
    AND coalesce(discord_claimed_at, updated_at) < now() - interval '5 minutes';

  UPDATE public.gpsl_discord_calendar_segments
  SET discord_sync_status = 'pending'
  WHERE discord_sync_status = 'syncing'
    AND coalesce(discord_claimed_at, updated_at) < now() - interval '10 minutes';

  PERFORM set_config('gpsl.calendar_rebuild', 'on', true);
  PERFORM public.gpsl_discord_calendar_rebuild();
  PERFORM set_config('gpsl.calendar_rebuild', 'off', true);

  SELECT s.edge_function_url, s.invoke_key, s.auto_poll_enabled
  INTO v_url, v_key, v_enabled
  FROM public.gpsl_discord_planned_events_settings s
  WHERE s.id = 1;

  IF NOT coalesce(v_enabled, false) THEN
    RETURN;
  END IF;
  IF v_url IS NULL OR btrim(v_url) = '' OR v_key IS NULL OR btrim(v_key) = '' THEN
    UPDATE public.gpsl_discord_planned_events_settings
    SET last_run_error = 'missing edge_function_url or invoke_key',
        updated_at = now()
    WHERE id = 1;
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key,
      'x-discord-feed-key', v_key
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );

  UPDATE public.gpsl_discord_planned_events_settings
  SET last_run_at = now(),
      last_run_error = NULL,
      updated_at = now()
  WHERE id = 1;
EXCEPTION
  WHEN undefined_function THEN
    RAISE WARNING 'gpsl_discord_planned_events_request: pg_net missing';
  WHEN undefined_table THEN
    RAISE WARNING 'gpsl_discord_planned_events_request: settings table missing';
  WHEN OTHERS THEN
    RAISE WARNING 'gpsl_discord_planned_events_request failed: %', SQLERRM;
    UPDATE public.gpsl_discord_planned_events_settings
    SET last_run_error = left(SQLERRM, 400),
        updated_at = now()
    WHERE id = 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_discord_calendar_source_kick()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  PERFORM public.gpsl_discord_planned_events_request();
  RETURN NULL;
END;
$function$;

DO $trg$
BEGIN
  IF to_regclass('public.special_auctions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_discord_calendar_special_auction ON public.special_auctions;
    CREATE TRIGGER trg_discord_calendar_special_auction
      AFTER INSERT OR DELETE OR UPDATE OF title, status, start_time, end_time, auction_type
      ON public.special_auctions
      FOR EACH STATEMENT
      EXECUTE FUNCTION public.gpsl_discord_calendar_source_kick();
  END IF;

  IF to_regclass('public.competition_season_calendar') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_discord_calendar_season ON public.competition_season_calendar;
    CREATE TRIGGER trg_discord_calendar_season
      AFTER INSERT OR DELETE OR UPDATE OF gpsl_month, unlock_at, lock_at, sort_order
      ON public.competition_season_calendar
      FOR EACH STATEMENT
      EXECUTE FUNCTION public.gpsl_discord_calendar_source_kick();
  END IF;
END;
$trg$;

NOTIFY pgrst, 'reload schema';
