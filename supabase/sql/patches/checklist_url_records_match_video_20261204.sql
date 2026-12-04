-- Saving a YouTube or MEGA link on the matchday checklist records that
-- club's match video, the same as a Discord post.
--
-- Discord ingest still works. It updates this row and pays only if this
-- save has not already paid. Clearing the box removes the draft only.
-- The recorded video stays.
--
-- Links already sitting in the draft table are not replayed.

CREATE OR REPLACE FUNCTION public.match_video_save_discord_link(
  p_fixture_id bigint,
  p_url text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := public.my_club_shortname();
  v_url text := nullif(btrim(p_url), '');
  v_side text;
  v_home text;
  v_away text;
  v_status text;
  v_season bigint;
  v_month text;
  v_line text;
  v_filename text;
  v_existing public.fixture_match_videos%ROWTYPE;
  v_row_id bigint;
  v_amount numeric;
  v_ledger_id bigint;
  v_opp text;
BEGIN
  IF v_club IS NULL OR btrim(v_club) = '' THEN
    RAISE EXCEPTION 'No club on this account';
  END IF;

  SELECT f.home_club_short_name, f.away_club_short_name, f.status, f.season_id, f.gpsl_month
    INTO v_home, v_away, v_status, v_season, v_month
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF v_home IS NULL THEN
    RAISE EXCEPTION 'Fixture not found';
  END IF;

  IF upper(v_club) = upper(v_home) THEN
    v_side := 'home';
  ELSIF upper(v_club) = upper(v_away) THEN
    v_side := 'away';
  ELSE
    RAISE EXCEPTION 'Not your fixture';
  END IF;

  IF v_url IS NULL THEN
    DELETE FROM public.fixture_video_link_drafts
    WHERE fixture_id = p_fixture_id
      AND upper(club_short_name) = upper(v_club);
    RETURN public.matchday_checklist_video_filename(p_fixture_id);
  END IF;

  IF position(')' IN v_url) > 0 OR NOT public.match_video_url_allowed(v_url) THEN
    RAISE EXCEPTION 'Use an https YouTube or MEGA link';
  END IF;

  INSERT INTO public.fixture_video_link_drafts (fixture_id, club_short_name, video_url, updated_at)
  VALUES (p_fixture_id, upper(v_club), v_url, now())
  ON CONFLICT (fixture_id, club_short_name) DO UPDATE
    SET video_url = EXCLUDED.video_url,
        updated_at = now();

  v_line := public.matchday_checklist_video_filename(p_fixture_id);
  v_filename := substring(v_line FROM '^\[(.+)\]\(https');
  IF v_filename IS NULL OR btrim(v_filename) = '' THEN
    v_filename := upper(v_club) || ' match video';
  END IF;

  SELECT * INTO v_existing
  FROM public.fixture_match_videos v
  WHERE v.fixture_id = p_fixture_id
    AND v.side = v_side;

  IF FOUND AND (v_existing.source = 'discord' OR v_existing.discord_message_id IS NOT NULL) THEN
    RETURN v_line;
  END IF;

  IF FOUND THEN
    UPDATE public.fixture_match_videos
    SET video_url = v_url,
        filename = v_filename,
        updated_at = now()
    WHERE fixture_id = p_fixture_id
      AND side = v_side;
    RETURN v_line;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.fixture_match_video_pending p
    WHERE p.fixture_id = p_fixture_id
      AND p.side = v_side
      AND (p.source = 'discord' OR p.discord_message_id IS NOT NULL)
  ) THEN
    RETURN v_line;
  END IF;

  IF v_status IS DISTINCT FROM 'played' THEN
    PERFORM public.match_video_store_pending(
      v_season,
      p_fixture_id,
      v_side,
      upper(v_club),
      v_url,
      v_filename,
      '{}'::jsonb,
      v_month,
      NULL,
      NULL,
      NULL,
      NULL,
      'manual'
    );
    RETURN v_line;
  END IF;

  INSERT INTO public.fixture_match_videos (
    season_id, fixture_id, side, club_short_name, video_url,
    filename, tag, gpsl_month, source, updated_at
  ) VALUES (
    v_season, p_fixture_id, v_side, upper(v_club), v_url,
    v_filename, substring(v_filename FROM '\[([A-Za-z0-9-]+)\]\s*$'), v_month, 'manual', now()
  )
  RETURNING id INTO v_row_id;

  DELETE FROM public.fixture_match_video_pending
  WHERE fixture_id = p_fixture_id
    AND side = v_side
    AND source = 'manual'
    AND discord_message_id IS NULL;

  v_amount := public.match_video_payout_amount();
  v_opp := CASE WHEN v_side = 'home' THEN v_away ELSE v_home END;

  IF coalesce(v_amount, 0) > 0
     AND NOT EXISTS (
       SELECT 1
       FROM public.competition_finance_ledger l
       WHERE l.season_id = v_season
         AND l.fixture_id = p_fixture_id
         AND upper(l.club_short_name) = upper(v_club)
         AND l.entry_type = 'gate_match_video'
     )
  THEN
    PERFORM public.competition_credit_club_balance(upper(v_club), v_amount);
    INSERT INTO public.competition_finance_ledger (
      season_id, fixture_id, club_short_name, entry_type, amount, description, metadata
    ) VALUES (
      v_season,
      p_fixture_id,
      upper(v_club),
      'gate_match_video',
      v_amount,
      format('Match video upload — vs %s', v_opp),
      jsonb_build_object(
        'fixture_match_video_id', v_row_id,
        'side', v_side,
        'filename', v_filename,
        'source', 'checklist'
      )
    )
    RETURNING id INTO v_ledger_id;

    UPDATE public.fixture_match_videos
    SET credited_amount = v_amount,
        ledger_entry_id = v_ledger_id,
        updated_at = now()
    WHERE id = v_row_id;
  END IF;

  RETURN v_line;
END;
$function$;

COMMENT ON FUNCTION public.match_video_save_discord_link(bigint, text) IS
  'Saves the checklist video link and records that side''s match video. Discord can still post the same match; the ₿ credit is paid once.';

SELECT position('Match video upload' IN pg_get_functiondef('public.match_video_save_discord_link(bigint, text)'::regprocedure)) > 0 AS records_checklist_video;
