-- When a GPSL Sport month is first created, post the paper graphic to the GPSL Sport channel.
-- A rebuild of the same month updates the row and does not post again.
-- Safe to re-run. Does not announce editions that already exist.

CREATE OR REPLACE FUNCTION public.gpsl_sport_edition_month_is_open(
  p_season_id bigint,
  p_month text
)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.competition_season_calendar c
    WHERE c.season_id = p_season_id
      AND lower(c.gpsl_month) = lower(btrim(coalesce(p_month, '')))
      AND c.lock_at IS NOT NULL
      AND c.lock_at > now()
  );
$$;

CREATE OR REPLACE FUNCTION public.gpsl_sport_enqueue_edition(p_edition_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v public.gpsl_sport_editions%ROWTYPE;
  v_label text;
  v_url text;
  v_img text := 'https://omyyogfumrjoaweuawjn.supabase.co/storage/v1/object/public/posters/gpsl-sport-paper.png';
BEGIN
  SELECT * INTO v
  FROM public.gpsl_sport_editions e
  WHERE e.id = p_edition_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF public.gpsl_sport_edition_month_is_open(v.season_id, v.gpsl_month) THEN
    RETURN;
  END IF;

  v_label := coalesce(
    nullif(btrim(v.edition_label), ''),
    nullif(btrim(public.gpsl_sport_month_label(v.gpsl_month)), ''),
    initcap(v.gpsl_month)
  );
  v_url := 'https://gpsuperleague.github.io/GPSL/gpsl_sport_open.html?edition=' || v.id::text;

  PERFORM public.gpsl_discord_feed_enqueue(
    'sport',
    'GPSL Sport — ' || v_label,
    'The ' || v_label || ' paper is out.',
    1118481,
    'gpsl_sport:' || v.season_id::text || ':' || lower(v.gpsl_month),
    jsonb_build_object(
      'channel', 'sport',
      'image_url', v_img,
      'link_url', v_url,
      'edition_id', v.id,
      'gpsl_month', v.gpsl_month
    )
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'gpsl sport channel post failed: %', SQLERRM;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_sport_enqueue_locked_editions()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_id bigint;
BEGIN
  FOR v_id IN
    SELECT e.id
    FROM public.gpsl_sport_editions e
    JOIN public.competition_season_calendar c
      ON c.season_id = e.season_id
     AND lower(c.gpsl_month) = lower(e.gpsl_month)
    WHERE c.lock_at IS NOT NULL
      AND c.lock_at <= now()
  LOOP
    PERFORM public.gpsl_sport_enqueue_edition(v_id);
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'gpsl sport locked enqueue failed: %', SQLERRM;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_sport_announce_edition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  PERFORM public.gpsl_sport_enqueue_edition(NEW.id);
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_sport_announce_edition ON public.gpsl_sport_editions;
CREATE TRIGGER gpsl_sport_announce_edition
  AFTER INSERT ON public.gpsl_sport_editions
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_sport_announce_edition();

CREATE OR REPLACE FUNCTION public.gpsl_discord_feed_request_flush()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, net
AS $function$
DECLARE
  v_url text;
  v_key text;
  v_enabled boolean;
  v_pending int;
  v_req_id bigint;
BEGIN
  BEGIN
    PERFORM public.gpsl_sport_enqueue_locked_editions();
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  SELECT s.edge_function_url, s.invoke_key, s.auto_flush_enabled
  INTO v_url, v_key, v_enabled
  FROM public.gpsl_discord_feed_settings s
  WHERE s.id = 1;

  IF NOT coalesce(v_enabled, false) THEN
    UPDATE public.gpsl_discord_feed_settings
    SET last_flush_error = 'auto_flush_enabled is false',
        last_flush_at = now()
    WHERE id = 1;
    RETURN;
  END IF;

  IF v_url IS NULL OR v_key IS NULL THEN
    UPDATE public.gpsl_discord_feed_settings
    SET last_flush_error = 'missing edge_function_url or invoke_key',
        last_flush_at = now()
    WHERE id = 1;
    RETURN;
  END IF;

  SELECT count(*)::int INTO v_pending
  FROM public.gpsl_discord_feed_queue
  WHERE status = 'pending';

  IF coalesce(v_pending, 0) < 1 THEN
    RETURN;
  END IF;

  v_req_id := net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', v_key,
      'Authorization', 'Bearer ' || v_key,
      'x-discord-feed-key', v_key
    ),
    body := jsonb_build_object('source', 'gpsl_discord_feed_request_flush'),
    timeout_milliseconds := 10000
  );

  UPDATE public.gpsl_discord_feed_settings
  SET last_flush_at = now(),
      last_flush_request_id = v_req_id,
      last_flush_error = NULL
  WHERE id = 1;
EXCEPTION
  WHEN undefined_function THEN
    UPDATE public.gpsl_discord_feed_settings
    SET last_flush_at = now(),
        last_flush_error = 'pg_net net.http_post missing — enable pg_net extension'
    WHERE id = 1;
  WHEN OTHERS THEN
    UPDATE public.gpsl_discord_feed_settings
    SET last_flush_at = now(),
        last_flush_error = left(SQLERRM, 500)
    WHERE id = 1;
END;
$function$;

DELETE FROM public.gpsl_discord_feed_queue
WHERE dedupe_key = 'gpsl_sport:1:january';

SELECT tgname IS NOT NULL AS ready
FROM pg_trigger
WHERE tgname = 'gpsl_sport_announce_edition'
  AND tgrelid = 'public.gpsl_sport_editions'::regclass
  AND NOT tgisinternal;
