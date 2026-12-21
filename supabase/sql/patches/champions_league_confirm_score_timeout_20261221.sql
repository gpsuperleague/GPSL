-- Champions League / Europa: Confirm on a posted score returned HTTP 500
-- and the score stayed waiting.
--
-- Marking the winter fixture played runs the same Bookies reprice that already
-- timed out GPSL result confirm. That timeout cancels the statement, PostgREST
-- returns 500, and the confirm rolls back. GPSL confirm skips the reprice.
-- Winter confirm did not.
--
-- Winter results do not move GPSL club form, so the played trigger now skips
-- the Bookies reprice for Champions League and Europa. Confirm, apply, and
-- admin set-score also skip that reprice and raise the statement timeout.
-- Prize pay uses the holiday entrant, not a GPSL Clubs row.
--
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.trg_competition_fixtures_bookies_reprice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF current_setting('gpsl.skip_bookies_reprice', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF lower(coalesce(NEW.cup_code, '')) IN ('champions_league', 'europa_league') THEN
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
SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_pen text;
  v_updated integer;
BEGIN
  PERFORM set_config('statement_timeout', '120s', true);
  PERFORM set_config('gpsl.skip_clinch_scan', 'on', true);
  PERFORM set_config('gpsl.skip_bookies_reprice', 'on', true);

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
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_confirm_score(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_club text := public.champions_league_my_winter_club();
  v_fixture public.competition_fixtures;
  v_report public.champions_league_score_reports;
  v_admin boolean := public.is_gpsl_admin();
BEGIN
  PERFORM set_config('statement_timeout', '120s', true);
  PERFORM set_config('gpsl.skip_clinch_scan', 'on', true);
  PERFORM set_config('gpsl.skip_bookies_reprice', 'on', true);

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
SET statement_timeout TO '120s'
AS $function$
BEGIN
  PERFORM set_config('statement_timeout', '120s', true);
  PERFORM set_config('gpsl.skip_clinch_scan', 'on', true);
  PERFORM set_config('gpsl.skip_bookies_reprice', 'on', true);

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

NOTIFY pgrst, 'reload schema';

SELECT
  position('champions_league' IN pg_get_functiondef('public.trg_competition_fixtures_bookies_reprice()'::regprocedure)) > 0 AS bookies_skips_winter_cup,
  position('gpsl.skip_bookies_reprice' IN pg_get_functiondef('public.champions_league_apply_score(bigint,integer,integer,text)'::regprocedure)) > 0 AS apply_skips_bookies,
  position('gpsl.skip_bookies_reprice' IN pg_get_functiondef('public.champions_league_confirm_score(bigint)'::regprocedure)) > 0 AS confirm_skips_bookies,
  position('champions_league_entries' IN pg_get_functiondef('public.champions_league_pay(text,text,text,numeric)'::regprocedure)) > 0 AS pay_uses_holiday_entrant;
