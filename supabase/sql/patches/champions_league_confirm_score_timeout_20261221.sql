-- Champions League / Europa Confirm.
--
-- These winter cups are separate from GPSL. The only GPSL link is prize money
-- paid to the holiday entrant's owner wealth.
--
-- Confirm writes the winter score and advances the winter draw. It must not
-- run GPSL result work: Bookies, clinch, Matchday chat, Discord, Play now,
-- no-show, manager gate, video, or GPSL cup-final inbox.
--
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.champions_league_is_winter_cup(p_cup text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT lower(btrim(coalesce(p_cup, ''))) IN ('champions_league', 'europa_league');
$function$;

-- GPSL played-fixture work skips winter cups.
CREATE OR REPLACE FUNCTION public.trg_competition_fixtures_bookies_reprice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF current_setting('gpsl.skip_bookies_reprice', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'played'
     AND coalesce(OLD.status, '') IS DISTINCT FROM 'played'
     AND coalesce(NEW.competition_type, 'league') IN ('league', 'cup')
     AND EXISTS (
       SELECT 1 FROM public.bookies_markets m
       WHERE m.season_id = NEW.season_id
         AND m.status IN ('open', 'closed')
     ) THEN
    BEGIN
      PERFORM public.admin_bookies_recompute_all_odds(NEW.season_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'bookies reprice after fixture % failed: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_fixture_stamp_result_posted_month()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_month text;
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'played'
     AND OLD.status IS DISTINCT FROM 'played' THEN
    IF NEW.result_posted_at IS NULL THEN
      NEW.result_posted_at := now();
    END IF;
    IF nullif(btrim(coalesce(NEW.result_posted_gpsl_month, '')), '') IS NULL THEN
      BEGIN
        v_month := public.competition_active_gpsl_month(NEW.season_id, now());
      EXCEPTION WHEN OTHERS THEN
        v_month := NULL;
      END;
      NEW.result_posted_gpsl_month := coalesce(
        nullif(btrim(lower(coalesce(v_month, ''))), ''),
        nullif(btrim(lower(coalesce(NEW.gpsl_month, ''))), '')
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_fixture_play_requires_manager()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text;
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM 'played' OR OLD.status IS NOT DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  v_club := public.my_club_shortname();
  IF v_club IS NULL OR v_club = '' THEN
    RETURN NEW;
  END IF;
  IF v_club IN (NEW.home_club_short_name, NEW.away_club_short_name)
     AND NOT public.club_has_signed_manager(v_club) THEN
    RAISE EXCEPTION
      'Matches cannot be played without an active manager. Sign one before this result can be entered.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.competition_fixtures_clear_admin_replay_on_played()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'played'
     AND OLD.status IS DISTINCT FROM 'played' THEN
    NEW.admin_replay_reset_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_play_now_on_fixture_played()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'played' AND coalesce(OLD.status, '') IS DISTINCT FROM 'played' THEN
    IF to_regprocedure('public.match_schedule_play_now_mark_played(bigint)') IS NOT NULL THEN
      PERFORM public.match_schedule_play_now_mark_played(NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_fixture_played_clear_no_show_trg()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'played'
     AND NEW.is_forfeit = false
     AND (OLD.status IS DISTINCT FROM 'played' OR OLD.is_forfeit = true)
  THEN
    PERFORM public.match_schedule_clear_no_show(NEW.id);
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_match_video_promote_on_played()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'played'
     AND OLD.status IS DISTINCT FROM 'played'
     AND NEW.home_goals IS NOT NULL
     AND NEW.away_goals IS NOT NULL
  THEN
    BEGIN
      PERFORM public.match_video_promote_pending_for_fixture(NEW.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'match_video_promote_pending_for_fixture(%) failed: %',
        NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_discord_feed_on_fixture_played()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF NEW.home_goals IS NULL OR NEW.away_goals IS NULL THEN
    RETURN NEW;
  END IF;

  IF current_setting('gpsl.skip_clinch_scan', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF coalesce(NEW.competition_type, 'league') = 'league'
     AND nullif(btrim(coalesce(NEW.cup_code, '')), '') IS NULL THEN
    BEGIN
      PERFORM public.competition_process_league_clinches(NEW.season_id);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_matchday_on_fixture_played()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF NEW.home_goals IS NULL OR NEW.away_goals IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM public.gpsl_chat_matchday_post_result(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'matchday chat result post failed for %: %', NEW.id, SQLERRM;
  END;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_cup_fixture_final_inbox()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.competition_type IS DISTINCT FROM 'cup' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status = 'played'
     AND OLD.home_goals IS NOT DISTINCT FROM NEW.home_goals
     AND OLD.away_goals IS NOT DISTINCT FROM NEW.away_goals
     AND OLD.cup_pen_winner_club_short_name IS NOT DISTINCT FROM NEW.cup_pen_winner_club_short_name
  THEN
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM public.owner_inbox_notify_cup_final(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.gpsl_discord_feed_on_cup_final_played()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_winner text;
  v_club text;
  v_cup text;
  v_is_final boolean := false;
BEGIN
  IF public.champions_league_is_winter_cup(NEW.cup_code) THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM 'played' THEN
    RETURN NEW;
  END IF;
  IF NEW.competition_type IS DISTINCT FROM 'cup' THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_is_final := public.competition_fixture_is_cup_final(NEW);
  EXCEPTION WHEN OTHERS THEN
    v_is_final := false;
  END;
  IF NOT v_is_final THEN
    RETURN NEW;
  END IF;

  IF NEW.cup_pen_winner_club_short_name IS NOT NULL THEN
    v_winner := NEW.cup_pen_winner_club_short_name;
  ELSIF NEW.home_goals > NEW.away_goals THEN
    v_winner := NEW.home_club_short_name;
  ELSIF NEW.away_goals > NEW.home_goals THEN
    v_winner := NEW.away_club_short_name;
  ELSE
    RETURN NEW;
  END IF;

  v_club := public.gpsl_discord_feed_club_name(v_winner);
  v_cup := CASE lower(coalesce(NEW.cup_code, ''))
    WHEN 'super8' THEN 'Super 8 Cup'
    WHEN 'plate' THEN 'Plate Cup'
    WHEN 'shield' THEN 'Shield Cup'
    WHEN 'bowl' THEN 'Bowl Cup'
    WHEN 'spoon' THEN 'Bowl Cup'
    WHEN 'league_cup' THEN 'League Cup'
    ELSE coalesce(nullif(btrim(NEW.cup_code), ''), 'Cup')
  END;

  PERFORM public.gpsl_discord_feed_enqueue(
    'cup',
    format('🏆 %s WINNERS — %s', upper(v_cup), v_club),
    format('%s win the %s.', v_club, v_cup),
    16766720,
    'cup_winner:' || coalesce(NEW.season_id::text, 'x') || ':' || coalesce(NEW.cup_code, 'cup'),
    jsonb_build_object('fixture_id', NEW.id, 'cup_code', NEW.cup_code, 'winner', v_winner)
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_apply_score(
  p_fixture_id bigint,
  p_home_goals integer,
  p_away_goals integer,
  p_pen_winner text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_pen text;
  v_updated integer;
BEGIN
  v_pen := public.champions_league_score_check(p_fixture_id, p_home_goals, p_away_goals, p_pen_winner);

  UPDATE public.competition_fixtures
  SET status = 'played',
      home_goals = p_home_goals,
      away_goals = p_away_goals,
      cup_pen_winner_club_short_name = v_pen
  WHERE id = p_fixture_id
    AND status IS DISTINCT FROM 'played';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RAISE EXCEPTION 'That match already has a score';
  END IF;

  DELETE FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id;

  PERFORM public.champions_league_advance();
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_confirm_score(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := public.champions_league_my_winter_club();
  v_fixture public.competition_fixtures;
  v_report public.champions_league_score_reports;
  v_admin boolean := public.is_gpsl_admin();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to confirm a winter cup score';
  END IF;

  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = p_fixture_id
  FOR UPDATE;

  SELECT * INTO v_report
  FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no score waiting to be confirmed';
  END IF;
  IF v_fixture.status = 'played' THEN
    RAISE EXCEPTION 'That match already has a score';
  END IF;

  IF NOT v_admin THEN
    IF v_club IS NULL
       OR upper(v_club) NOT IN (upper(v_fixture.home_club_short_name), upper(v_fixture.away_club_short_name)) THEN
      RAISE EXCEPTION 'That match is not yours';
    END IF;
    IF v_report.submitted_by = auth.uid() THEN
      RAISE EXCEPTION 'The other player has to confirm this score';
    END IF;
  END IF;

  PERFORM public.champions_league_apply_score(
    p_fixture_id,
    v_report.home_goals,
    v_report.away_goals,
    v_report.pen_winner
  );

  RETURN jsonb_build_object('ok', true, 'played', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_admin_set_score(
  p_fixture_id bigint,
  p_home_goals integer,
  p_away_goals integer,
  p_pen_winner text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  PERFORM public.champions_league_apply_score(p_fixture_id, p_home_goals, p_away_goals, p_pen_winner);
  RETURN jsonb_build_object('ok', true, 'played', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_pay(
  p_cup text,
  p_award text,
  p_club text,
  p_amount numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_owner uuid;
  v_prize bigint;
  v_ledger bigint;
  v_label text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.champions_league_prizes p
    WHERE p.edition_id = 1 AND p.cup = p_cup AND p.award = p_award
      AND upper(p.club_short_name) = upper(p_club)
  ) THEN
    RETURN;
  END IF;

  SELECT e.owner_id INTO v_owner
  FROM public.champions_league_entries e
  WHERE e.edition_id = 1 AND upper(e.club_short_name) = upper(p_club)
  LIMIT 1;

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'No holiday entrant on % for the % prize', p_club, p_award;
  END IF;

  v_label := CASE p_cup
    WHEN 'europa_league' THEN 'Europa League'
    ELSE 'Champions League'
  END || ' ' || CASE p_award
    WHEN 'winner' THEN 'winner'
    WHEN 'runner_up' THEN 'runner-up'
    ELSE 'semi-final'
  END;

  INSERT INTO public.champions_league_prizes (
    edition_id, cup, award, club_short_name, owner_id, amount
  ) VALUES (
    1, p_cup, p_award, upper(p_club), v_owner, p_amount
  )
  RETURNING id INTO v_prize;

  v_ledger := public._post_owner_ledger_internal(
    v_owner,
    CASE WHEN p_cup = 'europa_league' THEN 'europa_league_prize' ELSE 'champions_league_prize' END,
    p_amount,
    v_label,
    jsonb_build_object('cup', p_cup, 'award', p_award, 'club', upper(p_club), 'prize_id', v_prize),
    (SELECT season_id FROM public.champions_league_edition WHERE id = 1),
    true
  );

  UPDATE public.champions_league_prizes
  SET ledger_id = v_ledger
  WHERE id = v_prize;
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_apply_score(bigint, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.champions_league_confirm_score(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_admin_set_score(bigint, integer, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_pay(text, text, text, numeric) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.champions_league_confirm_score(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_set_score(bigint, integer, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_is_winter_cup(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT
  position('champions_league_is_winter_cup' IN pg_get_functiondef('public.trg_competition_fixtures_bookies_reprice()'::regprocedure)) > 0 AS bookies_skips_winter_cup,
  position('champions_league_is_winter_cup' IN pg_get_functiondef('public.gpsl_chat_matchday_on_fixture_played()'::regprocedure)) > 0 AS chat_skips_winter_cup,
  position('champions_league_is_winter_cup' IN pg_get_functiondef('public.trg_fixture_play_requires_manager()'::regprocedure)) > 0 AS manager_skips_winter_cup,
  position('champions_league_advance' IN pg_get_functiondef('public.champions_league_apply_score(bigint,integer,integer,text)'::regprocedure)) > 0 AS apply_advances_winter_cup,
  position('champions_league_entries' IN pg_get_functiondef('public.champions_league_pay(text,text,text,numeric)'::regprocedure)) > 0 AS pay_uses_holiday_entrant;
