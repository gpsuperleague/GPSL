-- =============================================================================
-- World Cup trophy cabinet holder
-- When a nation wins the World Cup, the highest-prestige club from that nation
-- shows the World Cup in its trophy cabinet until the next cycle sets a champion.
-- If another club of that nation takes a better prestige rank, the trophy moves.
-- Live honour only — not a club win for owner/player medals (NULL season_id).
-- =============================================================================

CREATE OR REPLACE VIEW public.competition_club_honours_public
WITH (security_invoker = false)
AS
SELECT
  a.club_short_name,
  c."Club" AS club_name,
  a.season_label,
  a.season_id,
  'league_champion'::text AS honour_type,
  CASE a.division
    WHEN 'superleague' THEN 'SuperLeague champions'
    WHEN 'championship_a' THEN 'Championship A champions'
    WHEN 'championship_b' THEN 'Championship B champions'
    ELSE a.division
  END AS honour_label,
  a.division,
  NULL::text AS cup_code,
  a.created_at AS honoured_at
FROM public.competition_club_season_archive a
JOIN public."Clubs" c ON c."ShortName" = a.club_short_name
WHERE a.final_position = 1

UNION ALL

SELECT
  w.winner_club_short_name,
  c."Club",
  w.season_label,
  w.season_id,
  'cup_winner',
  CASE w.cup_code
    WHEN 'super8' THEN 'Super8 winners'
    WHEN 'plate' THEN 'Plate winners'
    WHEN 'shield' THEN 'Shield winners'
    WHEN 'bowl' THEN 'Bowl winners'
    WHEN 'league_cup' THEN 'League Cup winners'
    WHEN 'premier_challenge' THEN 'Challenge Cup winners'
    ELSE w.cup_code
  END,
  NULL,
  w.cup_code,
  w.archived_at
FROM public.competition_cup_season_winner w
JOIN public."Clubs" c ON c."ShortName" = w.winner_club_short_name

UNION ALL

SELECT
  w.runner_up_club_short_name,
  c."Club",
  w.season_label,
  w.season_id,
  'cup_runner_up',
  CASE w.cup_code
    WHEN 'premier_challenge' THEN 'Challenge Cup runners-up'
    WHEN 'super8' THEN 'Super8 runners-up'
    WHEN 'plate' THEN 'Plate runners-up'
    WHEN 'shield' THEN 'Shield runners-up'
    WHEN 'bowl' THEN 'Bowl runners-up'
    WHEN 'league_cup' THEN 'League Cup runners-up'
    ELSE coalesce(w.cup_code, 'Cup') || ' runners-up'
  END,
  NULL,
  w.cup_code,
  w.archived_at
FROM public.competition_cup_season_winner w
JOIN public."Clubs" c ON c."ShortName" = w.runner_up_club_short_name
WHERE w.runner_up_club_short_name IS NOT NULL
  AND w.cup_code = 'premier_challenge'

UNION ALL

-- Live World Cup holder: top prestige club of the current champion nation
SELECT
  holder.club_short_name,
  holder.club_name,
  holder.season_label,
  NULL::bigint AS season_id,
  'world_cup_holder'::text AS honour_type,
  'World Cup'::text AS honour_label,
  NULL::text AS division,
  'world_cup'::text AS cup_code,
  holder.honoured_at
FROM (
  SELECT
    c."ShortName" AS club_short_name,
    c."Club" AS club_name,
    coalesce(nullif(btrim(wc.label), ''), 'World Cup') AS season_label,
    coalesce(wc.created_at, now()) AS honoured_at,
    row_number() OVER (
      ORDER BY p.prestige_rank ASC NULLS LAST, c."ShortName"
    ) AS nation_rank
  FROM public.international_wc_cycles wc
  LEFT JOIN public.international_nations n ON n.code = wc.champion_nation
  JOIN public."Clubs" c
    ON coalesce(c.is_archived, false) = false
   AND (
     public.normalize_nation_key(c."Nation")
       = public.normalize_nation_key(coalesce(n.name, wc.champion_nation))
     OR public.normalize_nation_key(c."Nation")
       = public.normalize_nation_key(wc.champion_nation)
     OR upper(btrim(c."Nation")) = upper(btrim(wc.champion_nation))
     OR upper(btrim(c."Nation")) = upper(btrim(coalesce(n.name, '')))
   )
  LEFT JOIN public.competition_club_prestige_public p
    ON p.club_short_name = c."ShortName"
  WHERE wc.id = (
      SELECT c2.id
      FROM public.international_wc_cycles c2
      WHERE nullif(btrim(c2.champion_nation), '') IS NOT NULL
      ORDER BY coalesce(c2.finals_after_season_id, 0) DESC,
               c2.cycle_no DESC,
               c2.id DESC
      LIMIT 1
    )
) holder
WHERE holder.nation_rank = 1;

GRANT SELECT ON public.competition_club_honours_public TO authenticated, anon;

-- Sanity: with no champion cycle this returns 0 rows (expected until a WC is won).
SELECT count(*)::int AS world_cup_holder_rows
FROM public.competition_club_honours_public
WHERE honour_type = 'world_cup_holder';
