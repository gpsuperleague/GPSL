-- Champions League Winter Cup announcement
-- Posts to: league chat (@GPSL, multi-part), owner inbox, news ticker.
-- Safe re-run (dedupe keys). Must be run in the Supabase SQL editor
-- (commit alone does not apply) — already applied live by agent if noted.

DO $announce$
DECLARE
  v_uid uuid := public.gpsl_chat_bot_user_id();
  v_mid bigint;
  v_inbox int;
  v_ticker bigint;
  v_p1 text;
  v_p2 text;
  v_p3 text;
  v_p4 text;
  v_inbox_body text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'GPSL chat bot user missing';
  END IF;

  v_p1 :=
    E'🏆 CHAMPIONS LEAGUE — WINTER CUP\n\n'
    || E'Authentic eFootball clubs only — separate from your GPSL league side. '
    || E'Apply → get approved → pick a club (first approved, first pick). '
    || E'Even field, up to 30.\n\n'
    || E'📅 Entry closes Wed 16 Dec, 19:00 UK\n'
    || E'🎲 Draw after that on 16 Dec\n'
    || E'⚽ League phase from Thu 17 Dec\n\n'
    || E'Page: champions_league.html';

  v_p2 :=
    E'👥 IN THE FIELD — 9 clubs so far\n\n'
    || E'Liverpool — @Rotavator66\n'
    || E'Napoli — @Corsario\n'
    || E'Tottenham — @Matjaz\n'
    || E'Barcelona — @Viper\n'
    || E'Real Madrid — @Magreivas\n'
    || E'AC Milan — @Johan L Xbox\n'
    || E'Arsenal — @timmehs.\n'
    || E'Dortmund — @Johnny Rainbow\n'
    || E'Juventus — @Alafama\n\n'
    || E'(+ @Dbyrne approved — still to pick)\n'
    || E'Draw needs an even field. Spots still open.';

  v_p3 :=
    E'📋 TWO-WEEK SCHEDULE (UK)\n\n'
    || E'LEAGUE PHASE · Thu 17 Dec 19:00 → Fri 26 Dec 19:00\n'
    || E'• Every league fixture unlocks in this window\n'
    || E'• Arrange on fixture schedule (propose / accept / counter)\n'
    || E'• 8+ clubs: two pots from GPSL form; 6 games each '
    || E'(3 own pot + 3 other, 3H/3A)\n'
    || E'• Pace tip: ~3 games by ~22 Dec, rest by the 26 Dec lock\n\n'
    || E'KNOCKOUT · Fri 26 Dec 19:00 → Wed 31 Dec 19:00\n'
    || E'• Higher table place at home · level → pens';

  v_p4 :=
    E'🎥 AUTHENTIC + TRUST\n'
    || E'This winter cup only: NO match video required — results on trust. '
    || E'GPSL league & other cups still need recordings.\n\n'
    || E'🏆 PRIZES (owner wealth)\n'
    || E'CL: W ₿10,000 · RU ₿5,000 · SF losers ₿2,500 each\n'
    || E'EL: W ₿2,500 · RU ₿1,000 · SF losers ₿500 each\n\n'
    || E'Knockout: 4–6 → CL semis · 8–14 → CL+EL semis · 16+ → quarters too\n\n'
    || E'Apply / pick: champions_league.html';

  IF char_length(v_p1) > 500 OR char_length(v_p2) > 500
     OR char_length(v_p3) > 500 OR char_length(v_p4) > 500 THEN
    RAISE EXCEPTION 'Announcement part over 500 chars: %, %, %, %',
      char_length(v_p1), char_length(v_p2), char_length(v_p3), char_length(v_p4);
  END IF;

  v_mid := public.gpsl_chat_post_system(
    v_p1, v_uid, 'league', 'cl_winter_announce_20261211_p1',
    jsonb_build_object('kind', 'champions_league_announce', 'part', 1)
  );
  v_mid := public.gpsl_chat_post_system(
    v_p2, v_uid, 'league', 'cl_winter_announce_20261211_p2',
    jsonb_build_object('kind', 'champions_league_announce', 'part', 2)
  );
  v_mid := public.gpsl_chat_post_system(
    v_p3, v_uid, 'league', 'cl_winter_announce_20261211_p3',
    jsonb_build_object('kind', 'champions_league_announce', 'part', 3)
  );
  v_mid := public.gpsl_chat_post_system(
    v_p4, v_uid, 'league', 'cl_winter_announce_20261211_p4',
    jsonb_build_object('kind', 'champions_league_announce', 'part', 4)
  );

  v_inbox_body :=
    E'The Champions League Winter Cup is open — authentic eFootball clubs only '
    || E'(not your GPSL league side).\n\n'
    || E'📅 Entry closes Wed 16 Dec, 19:00 UK. Draw on 16 Dec after close.\n'
    || E'⚽ League phase Thu 17 Dec 19:00 → Fri 26 Dec 19:00 UK — arrange all '
    || E'league fixtures in that window (propose/accept on fixture schedule). '
    || E'With 8+ clubs you play 6 games; aim ~3 by ~22 Dec, rest by the 26 Dec lock.\n'
    || E'🏆 Knockout Fri 26 Dec 19:00 → Wed 31 Dec 19:00 UK. Higher place at home; '
    || E'draws go to pens.\n\n'
    || E'🎥 This winter cup only: no match video required (trust). '
    || E'GPSL league/other cups still need recordings.\n\n'
    || E'In the field so far (9):\n'
    || E'• Liverpool — @Rotavator66\n'
    || E'• Napoli — @Corsario\n'
    || E'• Tottenham — @Matjaz\n'
    || E'• Barcelona — @Viper\n'
    || E'• Real Madrid — @Magreivas\n'
    || E'• AC Milan — @Johan L Xbox\n'
    || E'• Arsenal — @timmehs.\n'
    || E'• Dortmund — @Johnny Rainbow\n'
    || E'• Juventus — @Alafama\n'
    || E'(+ @Dbyrne approved, still to pick a club)\n\n'
    || E'Prizes (owner wealth):\n'
    || E'CL winner ₿10,000 · RU ₿5,000 · SF losers ₿2,500 each\n'
    || E'EL winner ₿2,500 · RU ₿1,000 · SF losers ₿500 each\n\n'
    || E'Draw needs an even field (max 30). Apply and pick on the Champions League page.';

  v_inbox := public.owner_inbox_notify_all_clubs(
    'champions_league_invite',
    '🏆 Champions League Winter Cup — open now',
    v_inbox_body,
    'champions_league.html',
    'cl_winter_announce_20261211',
    (SELECT id FROM public.competition_seasons WHERE is_current = true ORDER BY id DESC LIMIT 1)
  );

  v_ticker := public.gpsl_league_ticker_add(
    'champions_league',
    '🏆 Champions League Winter Cup — applications open',
    'Authentic clubs · entry closes Wed 16 Dec 19:00 UK · league phase 17–26 Dec · knockout to 31 Dec · no video this cup · prizes to owner wealth',
    'champions_league.html',
    jsonb_build_object('dedupe', 'cl_winter_announce_20261211'),
    'cl_winter_announce_20261211',
    14
  );

  RAISE NOTICE 'CL winter announce: chat parts posted, inbox=% ticker=%', v_inbox, v_ticker;
END;
$announce$;

SELECT
  m.id,
  left(m.body, 80) AS snip,
  m.payload->>'part' AS part,
  m.created_at
FROM public.gpsl_chat_messages m
WHERE m.display_tag = 'GPSL'
  AND m.payload->>'kind' = 'champions_league_announce'
  AND m.deleted_at IS NULL
ORDER BY m.id DESC
LIMIT 8;
