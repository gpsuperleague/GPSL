-- Queue every existing GPSL Sport edition for the GPSL Sport channel,
-- oldest season month first. Safe to re-run: the dedupe key skips a month
-- that is already queued. Does not rebuild the papers.
-- The queue flush trigger is off for this insert so the rows stay in month
-- order until one flush posts them.

ALTER TABLE public.gpsl_discord_feed_queue
  DISABLE TRIGGER trg_gpsl_discord_feed_queue_flush;

DO $backfill$
DECLARE
  r record;
  v_label text;
  v_url text;
  v_img text := 'https://omyyogfumrjoaweuawjn.supabase.co/storage/v1/object/public/posters/gpsl-sport-paper.png';
BEGIN
  FOR r IN
    SELECT e.id, e.season_id, e.gpsl_month, e.edition_label
    FROM public.gpsl_sport_editions e
    ORDER BY e.season_id,
      public.competition_gpsl_month_sort(e.gpsl_month) NULLS LAST,
      e.id
  LOOP
    v_label := coalesce(
      nullif(btrim(r.edition_label), ''),
      nullif(btrim(public.gpsl_sport_month_label(r.gpsl_month)), ''),
      initcap(r.gpsl_month)
    );
    v_url := 'https://gpsuperleague.github.io/GPSL/gpsl_sport_open.html?edition=' || r.id::text;
    PERFORM public.gpsl_discord_feed_enqueue(
      'sport',
      'GPSL Sport — ' || v_label,
      'The ' || v_label || ' paper is out.' || E'\n' || v_url,
      1118481,
      'gpsl_sport:' || r.season_id::text || ':' || lower(r.gpsl_month),
      jsonb_build_object(
        'channel', 'sport',
        'image_url', v_img,
        'link_url', v_url,
        'edition_id', r.id,
        'gpsl_month', r.gpsl_month
      )
    );
  END LOOP;
END
$backfill$;

ALTER TABLE public.gpsl_discord_feed_queue
  ENABLE TRIGGER trg_gpsl_discord_feed_queue_flush;

SELECT q.id,
  q.status,
  q.metadata->>'gpsl_month' AS gpsl_month,
  (SELECT count(*) FROM public.gpsl_discord_feed_queue p WHERE p.status = 'pending') AS pending_all
FROM public.gpsl_discord_feed_queue q
WHERE q.dedupe_key LIKE 'gpsl_sport:%'
ORDER BY q.id;
