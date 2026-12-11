-- =============================================================================
-- Season 2 stay/leave check — Inbox DM to every current club owner
--
-- Sends a real owner↔from @Rotavator66) so each owner gets Reply, which opens
-- compose back to you (inbox.html?dm=<your uuid>).
-- Also marks Season 2 Check = sent (1-week deadline) on the admin owners board.
--
-- Safe to re-run (dedupe keys). Run in the Supabase SQL editor
-- (commit alone does not apply). Open fresh from disk / do not reuse an old paste.
-- =============================================================================

DO $s2$
DECLARE
  v_from uuid := 'a9f09a33-67bc-488c-8b98-4ad4e9596cbe'; -- @Rotavator66 (JUB)
  v_from_tag text;
  v_from_club text;
  v_deadline timestamptz := now() + interval '7 days';
  v_deadline_label text;
  v_body text;
  v_sent int := 0;
  v_skipped int := 0;
  r record;
BEGIN
  SELECT nullif(btrim(public.owner_registry_resolve_tag(v_from)), ''),
         (
           SELECT c."ShortName"
           FROM public."Clubs" c
           WHERE c.owner_id = v_from
             AND coalesce(c.is_archived, false) IS NOT TRUE
           ORDER BY c."ShortName"
           LIMIT 1
         )
  INTO v_from_tag, v_from_club;

  IF v_from_tag IS NULL OR v_from_club IS NULL THEN
    RAISE EXCEPTION 'Sender @Rotavator66 / club not found — check v_from uuid';
  END IF;

  v_deadline_label := to_char(
    v_deadline AT TIME ZONE 'Europe/London',
    'Dy DD Mon YYYY, HH24:MI'
  ) || ' UK';

  FOR r IN
    SELECT DISTINCT ON (c.owner_id)
      c.owner_id,
      c."ShortName" AS club_short,
      nullif(btrim(public.owner_registry_resolve_tag(c.owner_id)), '') AS tag
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND coalesce(c.is_archived, false) IS NOT TRUE
      AND c.owner_id IS DISTINCT FROM v_from
      AND nullif(btrim(public.owner_registry_resolve_tag(c.owner_id)), '') IS NOT NULL
    ORDER BY c.owner_id, c."ShortName"
  LOOP
    IF EXISTS (
      SELECT 1
      FROM public.competition_inbox i
      WHERE i.dedupe_key = 'owner_dm_s2_stay_20261211:' || v_from::text || ':' || r.owner_id::text
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_body :=
      'Hi @' || r.tag || ',' || E'\n\n'
      || 'Quick check before Season 2 — are you staying with '
      || coalesce(r.club_short, 'your club') || '?' || E'\n\n'
      || 'Please reply with one of:' || E'\n'
      || '• Staying for Season 2' || E'\n'
      || '• Leaving / stepping away' || E'\n'
      || '• Not sure yet' || E'\n\n'
      || 'Use Reply on this message to DM me directly (@'
      || v_from_tag || ').' || E'\n\n'
      || 'Please reply by ' || v_deadline_label || '.';

    IF char_length(v_body) > 1000 THEN
      RAISE EXCEPTION 'Body over 1000 chars for %', r.tag;
    END IF;

    -- Recipient copy (shows Reply → DM you)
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
      r.club_short,
      r.owner_id,
      v_from,
      'owner_dm',
      format('Message from @%s (%s)', v_from_tag, v_from_club),
      v_body,
      'inbox.html?dm=' || v_from::text,
      'owner_dm_s2_stay_20261211:' || v_from::text || ':' || r.owner_id::text
    );

    -- Your sent copy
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
      format('Message to @%s (%s)', r.tag, r.club_short),
      v_body,
      'inbox.html?dm=' || r.owner_id::text,
      'owner_dm_sent_s2_stay_20261211:' || v_from::text || ':' || r.owner_id::text,
      now()
    );

    -- Season 2 Check board: mark sent + 1-week deadline (only if still empty / sent)
    UPDATE public.gpsl_owner_registry reg
    SET season2_check_status = 'sent',
        season2_check_sent_at = now(),
        season2_check_deadline_at = v_deadline
    WHERE reg.owner_id = r.owner_id
      AND (
        reg.season2_check_status IS NULL
        OR reg.season2_check_status = 'sent'
      );

    v_sent := v_sent + 1;
  END LOOP;

  RAISE NOTICE 'Season 2 stay check: sent=% skipped(already)=% deadline=%',
    v_sent, v_skipped, v_deadline_label;
END
$s2$;

-- Confirm counts
SELECT
  (SELECT count(*) FROM public.competition_inbox
   WHERE dedupe_key LIKE 'owner_dm_s2_stay_20261211:%') AS recipient_dms,
  (SELECT count(*) FROM public.competition_inbox
   WHERE dedupe_key LIKE 'owner_dm_sent_s2_stay_20261211:%') AS sent_copies,
  (SELECT count(*) FROM public.gpsl_owner_registry
   WHERE season2_check_status = 'sent'
     AND season2_check_sent_at > now() - interval '1 hour') AS marked_sent_board;
