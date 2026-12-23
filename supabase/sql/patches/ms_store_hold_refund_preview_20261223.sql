-- MS Store hold refund — preview only.
-- Read only. Does not refund, waive, or change a strike.
--
-- Rule: from 3 December 2026, only clubs placed on hold, only fixture fines
-- and the season strikes those produced, and only until that club's delay
-- was cleared.
--
-- Clearing a delay wipes the fixture delay time. The delay notice in the
-- inbox is the remaining record that a kick-off was cleared for delay.
-- Both clubs on that fixture receive the notice, so a club on this list is
-- not automatically a held club. Confirm the held clubs, and the moment
-- each club's delay was removed, before the refund file is filled in.
--
-- Run in the Supabase SQL editor. A commit alone does not apply it.

-- Delay notices. The notice time is when delay cleared an agreed kick-off.
SELECT
  i.created_at AS noticed_at,
  i.recipient_club_short_name AS recipient,
  i.fixture_id,
  f.competition_type,
  f.cup_code,
  f.matchday,
  f.home_club_short_name AS home,
  f.away_club_short_name AS away,
  i.title,
  i.dedupe_key
FROM public.competition_inbox i
LEFT JOIN public.competition_fixtures f ON f.id = i.fixture_id
WHERE i.dedupe_key LIKE 'delay_clear_ko:%'
   OR i.title = 'Kick-off cleared — fixture delayed'
ORDER BY i.created_at, i.fixture_id, i.recipient_club_short_name;

-- Clubs named on those notices, with the first and last notice time.
SELECT
  i.recipient_club_short_name AS club,
  count(*)::int AS notices,
  count(DISTINCT i.fixture_id)::int AS fixtures,
  min(i.created_at) AS first_notice,
  max(i.created_at) AS last_notice
FROM public.competition_inbox i
WHERE i.dedupe_key LIKE 'delay_clear_ko:%'
   OR i.title = 'Kick-off cleared — fixture delayed'
GROUP BY i.recipient_club_short_name
ORDER BY i.recipient_club_short_name;

-- Fixture fines from 3 December 2026 00:00 UK onward.
-- Includes every club. The refund uses only confirmed held clubs.
SELECT
  a.id AS fine_id,
  a.applied_at,
  a.club_short_name AS club,
  a.tariff_code,
  a.amount,
  a.fixture_id,
  f.matchday,
  f.home_club_short_name AS home,
  f.away_club_short_name AS away,
  a.description,
  a.note,
  a.ledger_id,
  a.waived
FROM public.competition_fine_applied a
LEFT JOIN public.competition_fixtures f ON f.id = a.fixture_id
WHERE a.direction = 'fine'
  AND a.fixture_id IS NOT NULL
  AND a.applied_at >= timestamptz '2026-12-03 00:00:00+00'
  AND lower(coalesce(f.cup_code, '')) NOT IN ('champions_league', 'europa_league')
ORDER BY a.club_short_name, a.applied_at, a.id;

-- Season-strike rows from 3 December 2026 00:00 UK onward.
SELECT 'reply' AS kind, r.club_short_name AS club, r.fixture_id, r.created_at, r.ease_in_void
FROM public.competition_fixture_reply_strikes r
WHERE r.created_at >= timestamptz '2026-12-03 00:00:00+00'
UNION ALL
SELECT 'proposal', s.club_short_name, s.fixture_id, s.created_at, s.ease_in_void
FROM public.competition_fixture_proposal_strikes s
WHERE s.created_at >= timestamptz '2026-12-03 00:00:00+00'
UNION ALL
SELECT 'check_in', e.club_short_name, e.fixture_id, e.created_at, e.ease_in_void
FROM public.competition_fixture_no_show_events e
WHERE e.created_at >= timestamptz '2026-12-03 00:00:00+00'
ORDER BY 2, 4, 3;
