-- Re-run mention notify over recent chat messages (safe if notices patch already applied).

DO $backfill$
DECLARE
  r record;
  v_n int := 0;
  v_got int;
BEGIN
  IF to_regclass('public.gpsl_chat_mention_notices') IS NULL THEN
    RAISE EXCEPTION 'Run gpsl_chat_mention_notices_20261207.sql first';
  END IF;

  FOR r IN
    SELECT m.id, m.user_id, m.display_tag, m.body
    FROM public.gpsl_chat_messages m
    WHERE m.deleted_at IS NULL
      AND m.body IS NOT NULL
      AND position('@' IN m.body) > 0
      AND m.created_at > now() - interval '14 days'
    ORDER BY m.id
  LOOP
    v_got := public.gpsl_chat_notify_mentions(r.id, r.user_id, r.display_tag, r.body);
    v_n := v_n + coalesce(v_got, 0);
  END LOOP;

  RAISE NOTICE 'chat mention backfill notices touched: %', v_n;
END
$backfill$;

SELECT jsonb_build_object(
  'open_notices', (
    SELECT count(*)::int FROM public.gpsl_chat_mention_notices WHERE dismissed_at IS NULL
  ),
  'for_me_hint', 'After this, hard-refresh Chat — Mentions button / nav badge should show open tags'
) AS report;
