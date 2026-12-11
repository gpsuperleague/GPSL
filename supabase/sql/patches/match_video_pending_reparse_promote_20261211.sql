-- Stuck amber H/A ticks: Match Day URL / Discord pending rows often stored
-- parsed = {} even when the filename has a valid score. Promote then fails with
-- score_missing forever after the result is confirmed.
--
-- Fix:
--   1) Re-parse empty/incomplete pending.parsed from filename
--   2) Promote re-parses inside match_video_promote_pending_for_fixture
--   3) Promote all currently stuck played fixtures
--
-- Safe re-run. Must be run in the Supabase SQL editor (commit alone does not apply).
-- Live admin already promoted ARS vs TIG (9596) on 2026-12-11; this still heals others.

-- ---------------------------------------------------------------------------
-- Backfill empty parsed from filename
-- ---------------------------------------------------------------------------
UPDATE public.fixture_match_video_pending p
SET parsed = public.match_video_parse_filename(coalesce(p.filename, ''))
WHERE (
    p.parsed IS NULL
    OR p.parsed = '{}'::jsonb
    OR nullif(btrim(coalesce(p.parsed->>'score_a', p.parsed->>'score_home', '')), '') IS NULL
  )
  AND nullif(btrim(coalesce(p.filename, '')), '') IS NOT NULL
  AND public.match_video_parse_filename(coalesce(p.filename, '')) IS NOT NULL
  AND public.match_video_parse_filename(coalesce(p.filename, '')) <> '{}'::jsonb;

-- ---------------------------------------------------------------------------
-- Promote: re-parse if needed before score check
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_video_promote_pending_for_fixture(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures%ROWTYPE;
  v_pend public.fixture_match_video_pending%ROWTYPE;
  v_parsed jsonb;
  v_check jsonb;
  v_n int := 0;
  v_fail int := 0;
  v_ingest jsonb;
  v_msgs jsonb := '[]'::jsonb;
  v_chan text;
  v_msg text;
  v_discord jsonb;
BEGIN
  PERFORM set_config('gpsl.match_video_internal', '1', true);

  SELECT * INTO v_fixture
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'fixture_not_found');
  END IF;

  IF v_fixture.status IS DISTINCT FROM 'played'
     OR v_fixture.home_goals IS NULL
     OR v_fixture.away_goals IS NULL
  THEN
    RETURN jsonb_build_object('ok', true, 'promoted', 0, 'reason', 'not_played_yet');
  END IF;

  FOR v_pend IN
    SELECT * FROM public.fixture_match_video_pending p
    WHERE p.fixture_id = p_fixture_id
    ORDER BY p.id
  LOOP
    v_parsed := coalesce(v_pend.parsed, '{}'::jsonb);
    IF v_parsed = '{}'::jsonb
       OR nullif(btrim(coalesce(v_parsed->>'score_a', v_parsed->>'score_home', '')), '') IS NULL THEN
      v_parsed := coalesce(
        public.match_video_parse_filename(coalesce(v_pend.filename, '')),
        '{}'::jsonb
      );
      IF v_parsed <> '{}'::jsonb THEN
        UPDATE public.fixture_match_video_pending
        SET parsed = v_parsed
        WHERE id = v_pend.id;
      END IF;
    END IF;

    v_check := public.match_video_scores_match_fixture(v_fixture, v_parsed);
    IF coalesce((v_check->>'ok')::boolean, false) IS NOT TRUE THEN
      v_fail := v_fail + 1;
      CONTINUE;
    END IF;

    v_ingest := public.match_video_ingest_attachment(
      v_pend.discord_message_id,
      v_pend.discord_channel_id,
      v_pend.discord_attachment_id,
      v_pend.discord_user_id,
      v_pend.club_short_name,
      coalesce(v_pend.filename, ''),
      v_pend.video_url,
      v_pend.gpsl_month,
      v_pend.source
    );

    IF coalesce((v_ingest->>'ok')::boolean, false)
       AND coalesce(v_ingest->>'status', '') IN ('matched', 'duplicate') THEN
      DELETE FROM public.fixture_match_video_pending WHERE id = v_pend.id;
      v_n := v_n + 1;

      v_chan := nullif(btrim(coalesce(v_pend.discord_channel_id, '')), '');
      v_msg := nullif(btrim(coalesce(v_pend.discord_message_id, '')), '');
      IF v_chan IS NOT NULL AND v_msg IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(v_msgs) x
          WHERE x->>'channel_id' = v_chan
            AND x->>'message_id' = v_msg
        ) THEN
          v_msgs := v_msgs || jsonb_build_array(
            jsonb_build_object(
              'channel_id', v_chan,
              'message_id', v_msg
            )
          );
        END IF;
      END IF;
    ELSE
      v_fail := v_fail + 1;
    END IF;
  END LOOP;

  IF jsonb_array_length(v_msgs) > 0
     AND to_regprocedure(
           'public.gpsl_discord_match_videos_request_upgrade_reactions(jsonb)'
         ) IS NOT NULL THEN
    BEGIN
      v_discord := public.gpsl_discord_match_videos_request_upgrade_reactions(v_msgs);
    EXCEPTION WHEN OTHERS THEN
      v_discord := jsonb_build_object('ok', false, 'reason', SQLERRM);
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'fixture_id', p_fixture_id,
    'promoted', v_n,
    'failed', v_fail,
    'discord_upgrade', coalesce(v_discord, jsonb_build_object('queued', 0))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.match_video_promote_pending_for_fixture(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_video_promote_pending_for_fixture(bigint)
  TO service_role, postgres;

-- ---------------------------------------------------------------------------
-- Promote all played fixtures still holding pending rows
-- ---------------------------------------------------------------------------
DO $heal$
DECLARE
  v_fid bigint;
  v_r jsonb;
  v_promoted int := 0;
  v_failed int := 0;
BEGIN
  FOR v_fid IN
    SELECT DISTINCT p.fixture_id
    FROM public.fixture_match_video_pending p
    JOIN public.competition_fixtures f ON f.id = p.fixture_id
    WHERE f.status = 'played'
      AND f.home_goals IS NOT NULL
      AND f.away_goals IS NOT NULL
    ORDER BY 1
  LOOP
    v_r := public.match_video_promote_pending_for_fixture(v_fid);
    v_promoted := v_promoted + coalesce((v_r->>'promoted')::int, 0);
    v_failed := v_failed + coalesce((v_r->>'failed')::int, 0);
    RAISE NOTICE 'promote % → %', v_fid, v_r;
  END LOOP;

  RAISE NOTICE 'Healed pending videos: promoted=% failed=%', v_promoted, v_failed;
END;
$heal$;

SELECT jsonb_build_object(
  'pending_left', (SELECT count(*) FROM public.fixture_match_video_pending),
  'empty_parsed_left', (
    SELECT count(*) FROM public.fixture_match_video_pending p
    WHERE p.parsed = '{}'::jsonb OR p.parsed->>'score_a' IS NULL
  ),
  'ars_tig_home', (
    SELECT exists(
      SELECT 1 FROM public.fixture_match_videos v
      WHERE v.fixture_id = 9596 AND v.side = 'home'
    )
  )
);
