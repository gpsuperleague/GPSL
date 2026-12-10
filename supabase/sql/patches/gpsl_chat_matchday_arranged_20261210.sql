-- =============================================================================
-- Matchday chat: subtle post when a fixture is arranged (kick-off agreed)
--
-- Mirrors Discord #gpsl-scheduled timing (competition_fixture_schedule → agreed)
-- but quieter in Matchday chat: badges, clubs, @tags, kick-off time.
--
-- Depends on: gpsl_chat_matchday_results_tables_20261210.sql
--   (gpsl_chat_post_system with payload, gpsl_chat_bot_user_id)
--
-- Run in Supabase SQL Editor (does not apply from git alone). Safe re-run.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.gpsl_chat_matchday_arranged (
  fixture_id bigint NOT NULL,
  kickoff_minute text NOT NULL,
  message_id bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fixture_id, kickoff_minute)
);

CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_post_arranged(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  f public.competition_fixtures%ROWTYPE;
  v_ko timestamptz;
  v_ko_key text;
  v_ko_label text;
  v_home_name text;
  v_away_name text;
  v_home_tag text;
  v_away_tag text;
  v_comp text;
  v_detail text;
  v_body text;
  v_mid bigint;
  v_uid uuid;
  v_payload jsonb;
  v_rearrange boolean := false;
BEGIN
  IF p_fixture_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_fixture');
  END IF;

  SELECT * INTO f FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing');
  END IF;

  IF coalesce(f.status, '') IN ('played', 'void', 'cancelled')
     OR coalesce(f.is_forfeit, false) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_open');
  END IF;

  SELECT s.agreed_kickoff_at INTO v_ko
  FROM public.competition_fixture_schedule s
  WHERE s.fixture_id = p_fixture_id
    AND s.status = 'agreed'
    AND s.agreed_kickoff_at IS NOT NULL;

  IF v_ko IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_kickoff');
  END IF;

  v_ko_key := to_char(v_ko AT TIME ZONE 'UTC', 'YYYYMMDDHH24MI');

  IF EXISTS (
    SELECT 1
    FROM public.gpsl_chat_matchday_arranged a
    WHERE a.fixture_id = p_fixture_id
      AND a.kickoff_minute = v_ko_key
  ) THEN
    RETURN jsonb_build_object('ok', true, 'posted', false, 'reason', 'already');
  END IF;

  -- Any prior arranged post for this fixture → treat as rearrange (still subtle)
  SELECT EXISTS (
    SELECT 1 FROM public.gpsl_chat_matchday_arranged a WHERE a.fixture_id = p_fixture_id
  ) INTO v_rearrange;

  v_uid := public.gpsl_chat_bot_user_id();
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_bot_user');
  END IF;

  SELECT c."Club", public.owner_registry_resolve_tag(c.owner_id)
    INTO v_home_name, v_home_tag
  FROM public."Clubs" c WHERE c."ShortName" = f.home_club_short_name LIMIT 1;
  SELECT c."Club", public.owner_registry_resolve_tag(c.owner_id)
    INTO v_away_name, v_away_tag
  FROM public."Clubs" c WHERE c."ShortName" = f.away_club_short_name LIMIT 1;

  v_home_name := coalesce(nullif(btrim(v_home_name), ''), f.home_club_short_name, 'Home');
  v_away_name := coalesce(nullif(btrim(v_away_name), ''), f.away_club_short_name, 'Away');
  v_home_tag := nullif(btrim(v_home_tag), '');
  v_away_tag := nullif(btrim(v_away_tag), '');

  IF f.competition_type = 'cup' OR nullif(btrim(coalesce(f.cup_code, '')), '') IS NOT NULL THEN
    BEGIN
      v_comp := public.competition_cup_fixture_label(f);
    EXCEPTION WHEN OTHERS THEN
      v_comp := NULL;
    END;
    IF nullif(btrim(coalesce(v_comp, '')), '') IS NULL THEN
      v_comp := coalesce(
        nullif(btrim(
          CASE lower(coalesce(f.cup_code, ''))
            WHEN 'super8' THEN 'Super8'
            WHEN 'plate' THEN 'Plate'
            WHEN 'shield' THEN 'Shield'
            WHEN 'bowl' THEN 'Bowl'
            WHEN 'league_cup' THEN 'League Cup'
            ELSE initcap(replace(coalesce(f.cup_code, 'Cup'), '_', ' '))
          END
        ), ''),
        'Cup'
      );
    END IF;
  ELSE
    v_comp := CASE lower(coalesce(f.division, ''))
      WHEN 'superleague' THEN 'SuperLeague'
      WHEN 'championship_a' THEN 'Championship A'
      WHEN 'championship_b' THEN 'Championship B'
      ELSE coalesce(nullif(btrim(f.division), ''), 'League')
    END;
    IF f.matchday IS NOT NULL THEN
      v_detail := 'MD' || f.matchday::text;
    END IF;
  END IF;
  v_comp := coalesce(nullif(btrim(v_comp), ''), 'Competition');

  BEGIN
    v_ko_label := public.match_schedule_format_kickoff_uk(v_ko);
  EXCEPTION WHEN OTHERS THEN
    v_ko_label := to_char(v_ko AT TIME ZONE 'Europe/London', 'Dy DD Mon HH24:MI') || ' UK';
  END;

  v_body := left(
    format(
      '%s — %s vs %s · %s%s · %s',
      CASE WHEN v_rearrange THEN 'REARRANGED' ELSE 'ARRANGED' END,
      v_home_name,
      v_away_name,
      v_comp,
      CASE WHEN v_detail IS NOT NULL THEN ' · ' || v_detail ELSE '' END,
      v_ko_label
    ),
    500
  );

  v_payload := jsonb_build_object(
    'kind', 'match_arranged',
    'fixture_id', f.id,
    'rearrange', v_rearrange,
    'competition', v_comp,
    'detail', v_detail,
    'kickoff_at', v_ko,
    'kickoff_label', v_ko_label,
    'home', jsonb_build_object(
      'short', f.home_club_short_name,
      'name', v_home_name,
      'tag', v_home_tag
    ),
    'away', jsonb_build_object(
      'short', f.away_club_short_name,
      'name', v_away_name,
      'tag', v_away_tag
    )
  );

  BEGIN
    v_mid := public.gpsl_chat_post_system(
      v_body,
      v_uid,
      'matchday',
      'matchday_arranged:' || f.id::text || ':' || v_ko_key,
      v_payload
    );
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'post_failed', 'error', SQLERRM);
  END;

  IF v_mid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'post_null');
  END IF;

  INSERT INTO public.gpsl_chat_matchday_arranged (fixture_id, kickoff_minute, message_id)
  VALUES (p_fixture_id, v_ko_key, v_mid)
  ON CONFLICT (fixture_id, kickoff_minute) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'posted', true, 'message_id', v_mid, 'rearrange', v_rearrange);
END;
$$;

REVOKE ALL ON FUNCTION public.gpsl_chat_matchday_post_arranged(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_matchday_post_arranged(bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_on_schedule_agreed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'agreed' OR NEW.agreed_kickoff_at IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM 'agreed'
     AND OLD.agreed_kickoff_at IS NOT DISTINCT FROM NEW.agreed_kickoff_at
  THEN
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM public.gpsl_chat_matchday_post_arranged(NEW.fixture_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'matchday arranged chat post failed for %: %', NEW.fixture_id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gpsl_chat_matchday_schedule_agreed
  ON public.competition_fixture_schedule;

CREATE TRIGGER trg_gpsl_chat_matchday_schedule_agreed
  AFTER INSERT OR UPDATE OF status, agreed_kickoff_at
  ON public.competition_fixture_schedule
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_chat_matchday_on_schedule_agreed();

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'arranged_table', to_regclass('public.gpsl_chat_matchday_arranged') IS NOT NULL,
  'post_fn', to_regprocedure('public.gpsl_chat_matchday_post_arranged(bigint)') IS NOT NULL,
  'trigger', EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_gpsl_chat_matchday_schedule_agreed'
  )
);
