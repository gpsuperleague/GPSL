-- Diagnose ACM / POR missing-video points vs latest rule:
-- full strikes 1 & 2 = −1 each; 3rd = −3 total; 4th+ = −1 each; no next-season carry.
-- Read-only. Run in Supabase SQL editor.

WITH cur AS (
  SELECT id AS season_id
  FROM public.competition_seasons
  WHERE is_current = true AND status = 'active'
  ORDER BY id DESC
  LIMIT 1
),
full_strikes AS (
  SELECT
    f.club_short_name,
    f.id AS failure_id,
    f.fixture_id,
    f.pts_adjustment_id,
    f.pts_status,
    row_number() OVER (
      PARTITION BY f.club_short_name
      ORDER BY f.id
    ) AS strike_n
  FROM public.fixture_match_video_failures f
  JOIN cur ON true
  WHERE f.club_short_name IN ('ACM', 'POR')
    AND f.pts_status = 'full'
),
expected AS (
  SELECT
    club_short_name,
    count(*)::int AS full_strikes,
    (
      SELECT coalesce(sum(
        CASE
          WHEN s.strike_n = 3 THEN -3
          ELSE -1
        END
      ), 0)
      FROM full_strikes s
      WHERE s.club_short_name = f.club_short_name
    )::int AS expected_video_delta
  FROM full_strikes f
  GROUP BY club_short_name
),
live_net AS (
  SELECT
    a.club_short_name,
    sum(a.points_delta)::int AS net_delta,
    (-sum(a.points_delta))::int AS pts_deducted_mark
  FROM public.competition_league_points_adjustments a
  JOIN cur ON a.season_id = cur.season_id
  WHERE a.club_short_name IN ('ACM', 'POR')
  GROUP BY a.club_short_name
),
video_net AS (
  SELECT
    a.club_short_name,
    sum(a.points_delta)::int AS match_video_net_delta
  FROM public.competition_league_points_adjustments a
  JOIN cur ON a.season_id = cur.season_id
  WHERE a.club_short_name IN ('ACM', 'POR')
    AND a.applied_by = 'MATCH_VIDEO'
  GROUP BY a.club_short_name
)
SELECT
  coalesce(e.club_short_name, n.club_short_name) AS club,
  coalesce(e.full_strikes, 0) AS full_strikes,
  coalesce(e.expected_video_delta, 0) AS expected_delta_from_strikes,
  coalesce(v.match_video_net_delta, 0) AS live_match_video_net,
  coalesce(n.net_delta, 0) AS live_all_adjustments_net,
  coalesce(n.pts_deducted_mark, 0) AS live_table_asterisk,
  CASE
    WHEN coalesce(e.expected_video_delta, 0) = coalesce(v.match_video_net_delta, 0)
      THEN 'MATCH_VIDEO net OK vs strike count'
    ELSE 'MISMATCH — MATCH_VIDEO net vs strike ladder'
  END AS video_check,
  CASE
    WHEN coalesce(e.expected_video_delta, 0) = -coalesce(n.pts_deducted_mark, 0)
      OR coalesce(n.net_delta, 0) = coalesce(e.expected_video_delta, 0)
      THEN 'table mark OK if only video adjustments'
    ELSE 'table mark differs (other +/- adjustments or video mismatch)'
  END AS table_check
FROM expected e
FULL OUTER JOIN live_net n USING (club_short_name)
FULL OUTER JOIN video_net v USING (club_short_name)
ORDER BY 1;

-- Detail: all point adjustments
SELECT
  a.club_short_name,
  a.id,
  a.points_delta,
  a.applied_by,
  left(a.reason, 160) AS reason
FROM public.competition_league_points_adjustments a
WHERE a.club_short_name IN ('ACM', 'POR')
  AND a.season_id = (
    SELECT id FROM public.competition_seasons
    WHERE is_current = true AND status = 'active'
    ORDER BY id DESC LIMIT 1
  )
ORDER BY a.club_short_name, a.id;

-- Detail: video failures (full + cleared)
SELECT
  f.club_short_name,
  f.id,
  f.pts_status,
  f.fixture_id,
  f.pts_adjustment_id,
  CASE WHEN f.pts_status = 'full'
    THEN row_number() OVER (
      PARTITION BY f.club_short_name, f.pts_status
      ORDER BY f.id
    )
  END AS strike_n_if_full
FROM public.fixture_match_video_failures f
WHERE f.club_short_name IN ('ACM', 'POR')
ORDER BY f.club_short_name, f.id;
