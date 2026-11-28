-- When a GPSL Sport month is first created, post the paper graphic to the GPSL Sport channel.
-- A rebuild of the same month updates the row and does not post again.
-- Safe to re-run. Does not announce editions that already exist.

CREATE OR REPLACE FUNCTION public.gpsl_sport_announce_edition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_label text;
  v_url text;
  v_img text := 'https://omyyogfumrjoaweuawjn.supabase.co/storage/v1/object/public/posters/gpsl-sport-paper.png';
BEGIN
  BEGIN
    v_label := coalesce(
      nullif(btrim(NEW.edition_label), ''),
      nullif(btrim(public.gpsl_sport_month_label(NEW.gpsl_month)), ''),
      initcap(NEW.gpsl_month)
    );
    v_url := 'https://gpsuperleague.github.io/GPSL/gpsl_sport_open.html?edition=' || NEW.id::text;

    PERFORM public.gpsl_discord_feed_enqueue(
      'sport',
      'GPSL Sport — ' || v_label,
      'The ' || v_label || ' paper is out.' || E'\n' || v_url,
      1118481,
      'gpsl_sport:' || NEW.season_id::text || ':' || lower(NEW.gpsl_month),
      jsonb_build_object(
        'channel', 'sport',
        'image_url', v_img,
        'link_url', v_url,
        'edition_id', NEW.id,
        'gpsl_month', NEW.gpsl_month
      )
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gpsl sport channel post failed: %', SQLERRM;
  END;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS gpsl_sport_announce_edition ON public.gpsl_sport_editions;
CREATE TRIGGER gpsl_sport_announce_edition
  AFTER INSERT ON public.gpsl_sport_editions
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_sport_announce_edition();

SELECT tgname IS NOT NULL AS ready
FROM pg_trigger
WHERE tgname = 'gpsl_sport_announce_edition'
  AND tgrelid = 'public.gpsl_sport_editions'::regclass
  AND NOT tgisinternal;
