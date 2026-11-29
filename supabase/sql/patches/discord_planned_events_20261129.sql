-- =============================================================================
-- Admin events planner → Discord Events list
--
-- Visible future rows in gpsl_planned_events become external guild scheduled
-- events (link back to the site). Edits update the same Discord event.
-- Hiding or deleting the row cancels it. Match kick-offs are not touched.
--
-- Deploy first: supabase functions deploy discord-planned-events
-- Bot role needs Create Events and Manage Events.
-- Safe re-run.
-- =============================================================================

ALTER TABLE public.gpsl_planned_events
  ADD COLUMN IF NOT EXISTS discord_event_id text,
  ADD COLUMN IF NOT EXISTS discord_sync_status text,
  ADD COLUMN IF NOT EXISTS discord_sync_error text,
  ADD COLUMN IF NOT EXISTS discord_content_hash text,
  ADD COLUMN IF NOT EXISTS discord_claimed_at timestamptz;

UPDATE public.gpsl_planned_events
SET discord_sync_status = 'pending'
WHERE discord_sync_status IS NULL;

ALTER TABLE public.gpsl_planned_events
  ALTER COLUMN discord_sync_status SET DEFAULT 'pending';

ALTER TABLE public.gpsl_planned_events
  ALTER COLUMN discord_sync_status SET NOT NULL;

ALTER TABLE public.gpsl_planned_events
  DROP CONSTRAINT IF EXISTS gpsl_planned_events_discord_sync_status_check;

ALTER TABLE public.gpsl_planned_events
  ADD CONSTRAINT gpsl_planned_events_discord_sync_status_check
  CHECK (discord_sync_status IN ('pending', 'syncing', 'synced', 'error', 'skipped'));

CREATE INDEX IF NOT EXISTS gpsl_planned_events_discord_pending_idx
  ON public.gpsl_planned_events (starts_at)
  WHERE discord_sync_status = 'pending';

CREATE TABLE IF NOT EXISTS public.gpsl_discord_event_cancels (
  id bigserial PRIMARY KEY,
  discord_event_id text NOT NULL,
  planned_event_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  synced_at timestamptz,
  sync_error text
);

CREATE INDEX IF NOT EXISTS gpsl_discord_event_cancels_open_idx
  ON public.gpsl_discord_event_cancels (id)
  WHERE synced_at IS NULL;

ALTER TABLE public.gpsl_discord_event_cancels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_discord_event_cancels_admin ON public.gpsl_discord_event_cancels;
CREATE POLICY gpsl_discord_event_cancels_admin ON public.gpsl_discord_event_cancels
  FOR SELECT TO authenticated
  USING (public.is_gpsl_admin());

GRANT SELECT ON public.gpsl_discord_event_cancels TO authenticated;
GRANT ALL ON public.gpsl_discord_event_cancels TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.gpsl_discord_event_cancels_id_seq TO service_role;

-- ---------------------------------------------------------------------------
-- Mark a row pending when the fields Discord shows actually change.
-- Sync-status writes (claim / success / error) do not re-queue the row.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_planned_events_discord_touch()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.detail IS DISTINCT FROM OLD.detail
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.link_href IS DISTINCT FROM OLD.link_href
     OR NEW.visible IS DISTINCT FROM OLD.visible
  THEN
    NEW.discord_sync_status := 'pending';
    NEW.discord_sync_error := NULL;
    NEW.discord_content_hash := NULL;
    NEW.discord_claimed_at := NULL;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_planned_events_discord_touch ON public.gpsl_planned_events;
CREATE TRIGGER gpsl_planned_events_discord_touch
  BEFORE INSERT OR UPDATE ON public.gpsl_planned_events
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_planned_events_discord_touch();

CREATE OR REPLACE FUNCTION public.gpsl_planned_events_discord_queue_cancel()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF nullif(btrim(coalesce(OLD.discord_event_id, '')), '') IS NOT NULL THEN
    INSERT INTO public.gpsl_discord_event_cancels (discord_event_id, planned_event_id)
    VALUES (OLD.discord_event_id, OLD.id);
  END IF;
  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_planned_events_discord_queue_cancel ON public.gpsl_planned_events;
CREATE TRIGGER gpsl_planned_events_discord_queue_cancel
  BEFORE DELETE ON public.gpsl_planned_events
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_planned_events_discord_queue_cancel();

-- ---------------------------------------------------------------------------
-- Claim a batch so two flushes cannot create the same Discord event twice.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.gpsl_planned_events_discord_claim()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_events jsonb;
  v_cancels jsonb;
BEGIN
  WITH picked AS (
    SELECT e.id
    FROM public.gpsl_planned_events e
    WHERE e.discord_sync_status = 'pending'
    ORDER BY e.starts_at
    LIMIT 25
    FOR UPDATE SKIP LOCKED
  ),
  marked AS (
    UPDATE public.gpsl_planned_events e
    SET discord_sync_status = 'syncing',
        discord_claimed_at = now()
    FROM picked
    WHERE e.id = picked.id
    RETURNING e.*
  )
  SELECT coalesce(jsonb_agg(to_jsonb(marked)), '[]'::jsonb)
  INTO v_events
  FROM marked;

  WITH picked AS (
    SELECT c.id
    FROM public.gpsl_discord_event_cancels c
    WHERE c.synced_at IS NULL
      AND (c.claimed_at IS NULL OR c.claimed_at < now() - interval '10 minutes')
    ORDER BY c.id
    LIMIT 25
    FOR UPDATE SKIP LOCKED
  ),
  marked AS (
    UPDATE public.gpsl_discord_event_cancels c
    SET claimed_at = now()
    FROM picked
    WHERE c.id = picked.id
    RETURNING c.*
  )
  SELECT coalesce(jsonb_agg(to_jsonb(marked)), '[]'::jsonb)
  INTO v_cancels
  FROM marked;

  RETURN jsonb_build_object('events', coalesce(v_events, '[]'::jsonb), 'cancels', coalesce(v_cancels, '[]'::jsonb));
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_planned_events_discord_claim() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_planned_events_discord_claim() TO service_role;

-- ---------------------------------------------------------------------------
-- Settings + cron kick (same invoke key as the sky feed)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gpsl_discord_planned_events_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  edge_function_url text,
  invoke_key text,
  auto_poll_enabled boolean NOT NULL DEFAULT false,
  last_run_at timestamptz,
  last_run_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.gpsl_discord_planned_events_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.gpsl_discord_planned_events_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_discord_planned_events_settings_admin
  ON public.gpsl_discord_planned_events_settings;
CREATE POLICY gpsl_discord_planned_events_settings_admin
  ON public.gpsl_discord_planned_events_settings
  FOR ALL TO authenticated
  USING (public.is_gpsl_admin())
  WITH CHECK (public.is_gpsl_admin());

GRANT SELECT, UPDATE ON public.gpsl_discord_planned_events_settings TO authenticated;
GRANT ALL ON public.gpsl_discord_planned_events_settings TO service_role;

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
  -- Retry a failed sync, and free a claim the function never finished.
  UPDATE public.gpsl_planned_events
  SET discord_sync_status = 'pending'
  WHERE discord_sync_status = 'error'
    AND coalesce(discord_claimed_at, updated_at) < now() - interval '5 minutes';

  UPDATE public.gpsl_planned_events
  SET discord_sync_status = 'pending'
  WHERE discord_sync_status = 'syncing'
    AND coalesce(discord_claimed_at, updated_at) < now() - interval '10 minutes';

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
  WHEN OTHERS THEN
    RAISE WARNING 'gpsl_discord_planned_events_request failed: %', SQLERRM;
    UPDATE public.gpsl_discord_planned_events_settings
    SET last_run_error = left(SQLERRM, 400),
        updated_at = now()
    WHERE id = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_discord_planned_events_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_discord_planned_events_request() TO postgres, service_role;

-- Kick as soon as a planner row is saved, edited, or deleted.
CREATE OR REPLACE FUNCTION public.gpsl_planned_events_discord_kick()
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

DROP TRIGGER IF EXISTS gpsl_planned_events_discord_kick_upd ON public.gpsl_planned_events;
CREATE TRIGGER gpsl_planned_events_discord_kick_upd
  AFTER INSERT OR UPDATE OF title, detail, kind, starts_at, ends_at, link_href, visible
  ON public.gpsl_planned_events
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.gpsl_planned_events_discord_kick();

DROP TRIGGER IF EXISTS gpsl_planned_events_discord_kick_del ON public.gpsl_planned_events;
CREATE TRIGGER gpsl_planned_events_discord_kick_del
  AFTER DELETE ON public.gpsl_planned_events
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.gpsl_planned_events_discord_kick();

DO $boot$
DECLARE
  v_feed_url text;
  v_feed_key text;
  v_url text;
BEGIN
  BEGIN
    SELECT nullif(btrim(edge_function_url), ''), nullif(btrim(invoke_key), '')
    INTO v_feed_url, v_feed_key
    FROM public.gpsl_discord_feed_settings
    WHERE id = 1;
  EXCEPTION WHEN undefined_table THEN
    v_feed_url := NULL;
    v_feed_key := NULL;
  END;

  v_url := 'https://omyyogfumrjoaweuawjn.supabase.co/functions/v1/discord-planned-events';
  IF v_feed_url IS NOT NULL THEN
    v_url := regexp_replace(v_feed_url, 'discord-sky-feed/?$', 'discord-planned-events');
    IF v_url = v_feed_url THEN
      v_url := 'https://omyyogfumrjoaweuawjn.supabase.co/functions/v1/discord-planned-events';
    END IF;
  END IF;

  UPDATE public.gpsl_discord_planned_events_settings
  SET edge_function_url = coalesce(nullif(btrim(edge_function_url), ''), v_url),
      invoke_key = coalesce(nullif(btrim(invoke_key), ''), v_feed_key),
      auto_poll_enabled = CASE
        WHEN coalesce(nullif(btrim(invoke_key), ''), v_feed_key) IS NOT NULL THEN true
        ELSE auto_poll_enabled
      END,
      updated_at = now()
  WHERE id = 1;
END;
$boot$;

-- Future visible rows go out on the next flush. Ended or hidden rows stay off Discord.
UPDATE public.gpsl_planned_events
SET discord_sync_status = 'pending',
    discord_sync_error = NULL,
    discord_content_hash = NULL
WHERE visible
  AND (
    CASE
      WHEN ends_at IS NOT NULL THEN ends_at
      WHEN kind IN ('player_draft', 'limited_draft', 'manager_draft', 'club_auction')
        THEN starts_at + interval '24 hours'
      ELSE starts_at + interval '1 hour'
    END
  ) > now();

UPDATE public.gpsl_planned_events
SET discord_sync_status = 'skipped',
    discord_sync_error = NULL
WHERE discord_event_id IS NULL
  AND (
    NOT visible
    OR (
      CASE
        WHEN ends_at IS NOT NULL THEN ends_at
        WHEN kind IN ('player_draft', 'limited_draft', 'manager_draft', 'club_auction')
          THEN starts_at + interval '24 hours'
        ELSE starts_at + interval '1 hour'
      END
    ) <= now()
  );

DO $do$
DECLARE
  v_job record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE WARNING 'pg_cron not enabled';
    RETURN;
  END IF;

  FOR v_job IN
    SELECT jobid FROM cron.job WHERE jobname = 'gpsl-discord-planned-events'
  LOOP
    PERFORM cron.unschedule(v_job.jobid);
  END LOOP;

  PERFORM cron.schedule(
    'gpsl-discord-planned-events',
    '*/5 * * * *',
    $$SELECT public.gpsl_discord_planned_events_request();$$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Could not schedule planned-events cron: %', SQLERRM;
END;
$do$;

-- Send anything already pending. Later saves kick the same function themselves.
SELECT public.gpsl_discord_planned_events_request();

NOTIFY pgrst, 'reload schema';
