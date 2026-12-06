-- Blank-playstyle DMFs use Box-to-Box weights, not Build Up (CB fallback).

CREATE OR REPLACE FUNCTION public.competition_ballon_playstyle_key(
  p_playstyle text,
  p_position text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $gpsl$
  SELECT CASE regexp_replace(lower(btrim(coalesce(p_playstyle, ''))), '[^a-z0-9]+', '', 'g')
    WHEN 'goalpoacher' THEN 'goal_poacher'
    WHEN 'foxinthebox' THEN 'fox_in_the_box'
    WHEN 'deeplyingforward' THEN 'deep_lying_forward'
    WHEN 'targetman' THEN 'target_man'
    WHEN 'dummyrunner' THEN 'dummy_runner'
    WHEN 'holeplayer' THEN 'hole_player'
    WHEN 'creativeplaymaker' THEN 'creative_playmaker'
    WHEN 'classicno10' THEN 'classic_10'
    WHEN 'classic10' THEN 'classic_10'
    WHEN 'prolificwinger' THEN 'prolific_winger'
    WHEN 'roamingflank' THEN 'roaming_flank'
    WHEN 'crossspecialist' THEN 'cross_specialist'
    WHEN 'boxtobox' THEN 'box_to_box'
    WHEN 'orchestrator' THEN 'orchestrator'
    WHEN 'anchorman' THEN 'anchor_man'
    WHEN 'thedestroyer' THEN 'destroyer'
    WHEN 'destroyer' THEN 'destroyer'
    WHEN 'offensivefullback' THEN 'offensive_full_back'
    WHEN 'fullbackfinisher' THEN 'full_back_finisher'
    WHEN 'defensivefullback' THEN 'defensive_full_back'
    WHEN 'buildup' THEN 'build_up'
    WHEN 'extrafrontman' THEN 'extra_frontman'
    WHEN 'offensivegoalkeeper' THEN 'goalkeeper'
    WHEN 'defensivegoalkeeper' THEN 'goalkeeper'
    WHEN 'goalkeeper' THEN 'goalkeeper'
    ELSE CASE
      WHEN upper(btrim(coalesce(p_position, ''))) = 'DMF' THEN 'box_to_box'
      ELSE CASE public.competition_player_stat_role(p_position)
        WHEN 'goalkeeper' THEN 'goalkeeper'
        WHEN 'defender' THEN 'build_up'
        WHEN 'forward' THEN 'goal_poacher'
        ELSE 'box_to_box'
      END
    END
  END;
$gpsl$;

COMMENT ON FUNCTION public.competition_ballon_playstyle_key(text, text) IS
  'Map eFootball playstyle to Ballon weights key. Blank DMF falls back to box_to_box.';

SELECT
  public.competition_ballon_playstyle_key(NULL, 'DMF') AS dmf_blank,
  public.competition_ballon_playstyle_key('', 'DMF') AS dmf_empty,
  public.competition_ballon_playstyle_key('Destroyer', 'DMF') AS dmf_destroyer,
  public.competition_ballon_playstyle_key(NULL, 'CB') AS cb_blank,
  public.competition_player_ballon_points(
    20, 2, 5, 6.08, 0, 5, 'defender', 'DMF', 0, NULL, 78
  ) AS camara_pts_after;
