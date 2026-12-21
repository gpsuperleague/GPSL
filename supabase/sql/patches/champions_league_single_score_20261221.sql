-- Champions League / Europa: one entered score is enough.
--
-- These winter cups are separate from GPSL. The only GPSL link is prize money
-- paid to the holiday entrant's owner wealth.
--
-- Either player enters the score. It goes onto the winter table at once.
-- The opponent can flag a discrepancy, and that removes the result.
-- Scores stay on the winter cup tables. This does not mark a GPSL fixture
-- played, so it does not run GPSL result work.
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

CREATE TABLE IF NOT EXISTS public.champions_league_results (
  fixture_id bigint PRIMARY KEY REFERENCES public.competition_fixtures (id) ON DELETE CASCADE,
  home_goals smallint NOT NULL,
  away_goals smallint NOT NULL,
  pen_winner text,
  submitted_by uuid,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT champions_league_results_goals_chk
    CHECK (home_goals >= 0 AND home_goals <= 30 AND away_goals >= 0 AND away_goals <= 30)
);

ALTER TABLE public.champions_league_results
  ADD COLUMN IF NOT EXISTS submitted_by uuid;

ALTER TABLE public.champions_league_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.champions_league_results FROM PUBLIC, anon, authenticated;

INSERT INTO public.champions_league_results (fixture_id, home_goals, away_goals, pen_winner)
SELECT f.id, f.home_goals, f.away_goals, nullif(btrim(f.cup_pen_winner_club_short_name), '')
FROM public.competition_fixtures f
JOIN public.champions_league_ties t ON t.fixture_id = f.id AND t.edition_id = 1
WHERE f.status = 'played'
  AND f.home_goals IS NOT NULL
  AND f.away_goals IS NOT NULL
ON CONFLICT (fixture_id) DO NOTHING;

INSERT INTO public.champions_league_results (fixture_id, home_goals, away_goals, pen_winner, submitted_by)
SELECT r.fixture_id, r.home_goals, r.away_goals, r.pen_winner, r.submitted_by
FROM public.champions_league_score_reports r
JOIN public.champions_league_ties t ON t.fixture_id = r.fixture_id AND t.edition_id = 1
ON CONFLICT (fixture_id) DO NOTHING;

DELETE FROM public.champions_league_score_reports r
WHERE EXISTS (
  SELECT 1 FROM public.champions_league_results s WHERE s.fixture_id = r.fixture_id
);

CREATE OR REPLACE FUNCTION public.champions_league_match_played(p_fixture_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.champions_league_results r WHERE r.fixture_id = p_fixture_id
  );
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_match_home_goals(p_fixture_id bigint)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT r.home_goals
  FROM public.champions_league_results r
  WHERE r.fixture_id = p_fixture_id;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_match_away_goals(p_fixture_id bigint)
RETURNS smallint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT r.away_goals
  FROM public.champions_league_results r
  WHERE r.fixture_id = p_fixture_id;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_match_pen(p_fixture_id bigint)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT nullif(btrim(r.pen_winner), '')
  FROM public.champions_league_results r
  WHERE r.fixture_id = p_fixture_id;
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
BEGIN
  v_pen := public.champions_league_score_check(p_fixture_id, p_home_goals, p_away_goals, p_pen_winner);

  IF public.champions_league_match_played(p_fixture_id) THEN
    RAISE EXCEPTION 'That match already has a score';
  END IF;

  INSERT INTO public.champions_league_results (fixture_id, home_goals, away_goals, pen_winner)
  VALUES (p_fixture_id, p_home_goals, p_away_goals, v_pen);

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
  IF public.champions_league_match_played(p_fixture_id) THEN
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

  UPDATE public.champions_league_results
  SET submitted_by = v_report.submitted_by
  WHERE fixture_id = p_fixture_id;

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

  DELETE FROM public.champions_league_results
  WHERE fixture_id = p_fixture_id;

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

CREATE OR REPLACE FUNCTION public.champions_league_winner(p_fixture_id bigint)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT CASE
    WHEN NOT public.champions_league_match_played(p_fixture_id) THEN NULL
    WHEN coalesce(public.champions_league_match_pen(p_fixture_id), '') <> '' THEN upper(public.champions_league_match_pen(p_fixture_id))
    WHEN public.champions_league_match_home_goals(p_fixture_id) > public.champions_league_match_away_goals(p_fixture_id)
      THEN upper(f.home_club_short_name)
    WHEN public.champions_league_match_away_goals(p_fixture_id) > public.champions_league_match_home_goals(p_fixture_id)
      THEN upper(f.away_club_short_name)
    ELSE NULL
  END
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_table()
RETURNS TABLE (
  club_short_name text,
  rank integer,
  mp integer,
  pts integer,
  gf integer,
  ga integer,
  gd integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  WITH games AS (
    SELECT
      e.club_short_name,
      e.seed,
      CASE
        WHEN t.fixture_id IS NULL OR NOT public.champions_league_match_played(t.fixture_id) THEN 0
        ELSE 1
      END AS played,
      CASE
        WHEN t.fixture_id IS NULL OR NOT public.champions_league_match_played(t.fixture_id) THEN 0
        WHEN upper(e.club_short_name) = upper(t.home_club) THEN
          CASE
            WHEN public.champions_league_match_home_goals(t.fixture_id) > public.champions_league_match_away_goals(t.fixture_id) THEN 3
            WHEN public.champions_league_match_home_goals(t.fixture_id) = public.champions_league_match_away_goals(t.fixture_id) THEN 1
            ELSE 0
          END
        ELSE
          CASE
            WHEN public.champions_league_match_away_goals(t.fixture_id) > public.champions_league_match_home_goals(t.fixture_id) THEN 3
            WHEN public.champions_league_match_away_goals(t.fixture_id) = public.champions_league_match_home_goals(t.fixture_id) THEN 1
            ELSE 0
          END
      END AS pts,
      CASE
        WHEN t.fixture_id IS NULL OR NOT public.champions_league_match_played(t.fixture_id) THEN 0
        WHEN upper(e.club_short_name) = upper(t.home_club) THEN public.champions_league_match_home_goals(t.fixture_id)
        ELSE public.champions_league_match_away_goals(t.fixture_id)
      END AS gf,
      CASE
        WHEN t.fixture_id IS NULL OR NOT public.champions_league_match_played(t.fixture_id) THEN 0
        WHEN upper(e.club_short_name) = upper(t.home_club) THEN public.champions_league_match_away_goals(t.fixture_id)
        ELSE public.champions_league_match_home_goals(t.fixture_id)
      END AS ga
    FROM public.champions_league_entries e
    LEFT JOIN public.champions_league_ties t
      ON t.edition_id = e.edition_id
     AND t.phase = 'swiss'
     AND (
       upper(t.home_club) = upper(e.club_short_name)
       OR upper(t.away_club) = upper(e.club_short_name)
     )
    WHERE e.edition_id = 1
  ),
  rolled AS (
    SELECT
      g.club_short_name,
      min(g.seed) AS seed,
      coalesce(sum(g.played), 0)::integer AS mp,
      coalesce(sum(g.pts), 0)::integer AS pts,
      coalesce(sum(g.gf), 0)::integer AS gf,
      coalesce(sum(g.ga), 0)::integer AS ga,
      coalesce(sum(g.gf - g.ga), 0)::integer AS gd
    FROM games g
    GROUP BY g.club_short_name
  )
  SELECT
    r.club_short_name,
    row_number() OVER (
      ORDER BY r.pts DESC, r.gd DESC, r.gf DESC, r.seed ASC, r.club_short_name
    )::integer AS rank,
    r.mp, r.pts, r.gf, r.ga, r.gd
  FROM rolled r;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_advance()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ed public.champions_league_edition;
  v_count integer;
  v_shape record;
  v_open integer;
  v_cup text;
  v_home text;
  v_away text;
  v_winner text;
  v_loser text;
  v_tie public.champions_league_ties;
  v_made integer := 0;
BEGIN
  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1 FOR UPDATE;
  IF NOT FOUND OR v_ed.status NOT IN ('drawn', 'complete') THEN
    RETURN jsonb_build_object('ok', true, 'advanced', 0);
  END IF;

  SELECT count(*) INTO v_count FROM public.champions_league_entries WHERE edition_id = 1;
  SELECT * INTO v_shape FROM public.champions_league_shape(v_count);

  IF NOT EXISTS (
    SELECT 1 FROM public.champions_league_ties WHERE edition_id = 1 AND phase <> 'swiss'
  ) THEN
    SELECT count(*) INTO v_open
    FROM public.champions_league_ties t
    WHERE t.edition_id = 1
      AND t.phase = 'swiss'
      AND NOT public.champions_league_match_played(t.fixture_id);

    IF coalesce(v_open, 0) = 0 AND EXISTS (
      SELECT 1 FROM public.champions_league_ties WHERE edition_id = 1 AND phase = 'swiss'
    ) THEN
      IF v_shape.el_places = 4 THEN
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 1, 1, 4);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 2, 2, 3);
        PERFORM public.champions_league_make_knockout_pair('europa_league', 'sf', 8, 1, 5, 8);
        PERFORM public.champions_league_make_knockout_pair('europa_league', 'sf', 8, 2, 6, 7);
        v_made := v_made + 4;
      ELSIF v_shape.first_phase = 'sf' THEN
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 1, 1, 4);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 2, 2, 3);
        v_made := v_made + 2;
      ELSE
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 1, 1, 8);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 2, 2, 7);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 3, 3, 6);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 4, 4, 5);
        v_made := v_made + 4;
        IF v_shape.el_places = 8 THEN
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 1, 9, 16);
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 2, 10, 15);
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 3, 11, 14);
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 4, 12, 13);
          v_made := v_made + 4;
        END IF;
      END IF;
    END IF;
  END IF;

  FOR v_cup IN SELECT unnest(ARRAY['champions_league', 'europa_league']::text[]) LOOP
    IF EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'qf'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'sf'
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.champions_league_ties t
      WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'qf'
        AND public.champions_league_winner(t.fixture_id) IS NULL
    ) THEN
      v_home := public.champions_league_pair_winner(v_cup, 'qf', 1);
      v_away := public.champions_league_pair_winner(v_cup, 'qf', 4);
      PERFORM public.champions_league_make_club_tie(v_cup, 'sf', 8, 1, v_home, v_away);
      v_home := public.champions_league_pair_winner(v_cup, 'qf', 2);
      v_away := public.champions_league_pair_winner(v_cup, 'qf', 3);
      PERFORM public.champions_league_make_club_tie(v_cup, 'sf', 8, 2, v_home, v_away);
      v_made := v_made + 2;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'sf'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'final'
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.champions_league_ties t
      WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'sf'
        AND public.champions_league_winner(t.fixture_id) IS NULL
    ) THEN
      v_home := public.champions_league_pair_winner(v_cup, 'sf', 1);
      v_away := public.champions_league_pair_winner(v_cup, 'sf', 2);
      PERFORM public.champions_league_make_club_tie(v_cup, 'final', 9, 1, v_home, v_away);
      v_made := v_made + 1;
    END IF;

    FOR v_tie IN
      SELECT t.*
      FROM public.champions_league_ties t
      WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'sf'
        AND public.champions_league_match_played(t.fixture_id)
    LOOP
      v_winner := public.champions_league_winner(v_tie.fixture_id);
      IF v_winner IS NOT NULL THEN
        v_loser := CASE
          WHEN upper(v_tie.home_club) = v_winner THEN upper(v_tie.away_club)
          ELSE upper(v_tie.home_club)
        END;
        PERFORM public.champions_league_pay(
          v_cup, 'semi', v_loser,
          CASE WHEN v_cup = 'europa_league' THEN 500 ELSE 2500 END
        );
      END IF;
    END LOOP;

    v_winner := NULL;
    v_loser := NULL;
    SELECT public.champions_league_winner(t.fixture_id),
      CASE
        WHEN public.champions_league_winner(t.fixture_id) IS NULL THEN NULL
        WHEN upper(t.home_club) = public.champions_league_winner(t.fixture_id) THEN upper(t.away_club)
        ELSE upper(t.home_club)
      END
    INTO v_winner, v_loser
    FROM public.champions_league_ties t
    WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'final'
      AND public.champions_league_match_played(t.fixture_id)
    LIMIT 1;

    IF v_winner IS NOT NULL AND v_loser IS NOT NULL THEN
      PERFORM public.champions_league_pay(
        v_cup, 'winner', v_winner,
        CASE WHEN v_cup = 'europa_league' THEN 2500 ELSE 10000 END
      );
      PERFORM public.champions_league_pay(
        v_cup, 'runner_up', v_loser,
        CASE WHEN v_cup = 'europa_league' THEN 1000 ELSE 5000 END
      );
    END IF;
  END LOOP;

  IF v_ed.status = 'drawn'
     AND EXISTS (
       SELECT 1 FROM public.champions_league_ties
       WHERE edition_id = 1 AND cup = 'champions_league' AND phase = 'final'
     )
     AND (
       v_shape.el_places = 0
       OR EXISTS (
         SELECT 1 FROM public.champions_league_ties
         WHERE edition_id = 1 AND cup = 'europa_league' AND phase = 'final'
       )
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.champions_league_ties t
       WHERE t.edition_id = 1 AND t.phase = 'final'
         AND public.champions_league_winner(t.fixture_id) IS NULL
     )
  THEN
    UPDATE public.champions_league_edition SET status = 'complete' WHERE id = 1;
  END IF;

  RETURN jsonb_build_object('ok', true, 'advanced', v_made);
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_report_score(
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
DECLARE
  v_club text := public.champions_league_my_winter_club();
  v_fixture public.competition_fixtures;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to enter a winter cup score';
  END IF;
  IF v_club IS NULL THEN
    RAISE EXCEPTION 'You are not in this winter cup';
  END IF;

  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'That match is not a winter cup fixture';
  END IF;
  IF public.champions_league_match_played(p_fixture_id) THEN
    RAISE EXCEPTION 'That match already has a score';
  END IF;
  IF upper(v_club) NOT IN (upper(v_fixture.home_club_short_name), upper(v_fixture.away_club_short_name)) THEN
    RAISE EXCEPTION 'That match is not yours';
  END IF;

  PERFORM public.champions_league_apply_score(
    p_fixture_id, p_home_goals, p_away_goals, p_pen_winner
  );

  UPDATE public.champions_league_results
  SET submitted_by = auth.uid()
  WHERE fixture_id = p_fixture_id;

  RETURN jsonb_build_object('ok', true, 'played', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_flag_score(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := public.champions_league_my_winter_club();
  v_fixture public.competition_fixtures;
  v_tie public.champions_league_ties;
  v_result public.champions_league_results;
  v_admin boolean := public.is_gpsl_admin();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to flag a winter cup score';
  END IF;

  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = p_fixture_id
  FOR UPDATE;

  SELECT * INTO v_tie
  FROM public.champions_league_ties
  WHERE edition_id = 1
    AND fixture_id = p_fixture_id;

  SELECT * INTO v_result
  FROM public.champions_league_results
  WHERE fixture_id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'That match has no score to flag';
  END IF;
  IF v_tie.fixture_id IS NULL THEN
    RAISE EXCEPTION 'That match is not on the winter cup draw';
  END IF;

  IF NOT v_admin THEN
    IF v_club IS NULL
       OR upper(v_club) NOT IN (upper(v_fixture.home_club_short_name), upper(v_fixture.away_club_short_name)) THEN
      RAISE EXCEPTION 'That match is not yours';
    END IF;
    IF v_result.submitted_by IS NOT NULL AND v_result.submitted_by = auth.uid() THEN
      RAISE EXCEPTION 'The other player flags a score they disagree with';
    END IF;
  END IF;

  IF v_tie.phase = 'swiss' AND EXISTS (
    SELECT 1 FROM public.champions_league_ties t
    WHERE t.edition_id = 1 AND t.phase <> 'swiss'
  ) THEN
    RAISE EXCEPTION 'The knockout is already drawn. Ask an admin to change this group score.';
  END IF;

  IF v_tie.phase IN ('qf', 'sf') AND EXISTS (
    SELECT 1 FROM public.champions_league_ties t
    WHERE t.edition_id = 1
      AND t.cup = v_tie.cup
      AND (
        (v_tie.phase = 'qf' AND t.phase IN ('sf', 'final'))
        OR (v_tie.phase = 'sf' AND t.phase = 'final')
      )
  ) THEN
    RAISE EXCEPTION 'The next round is already drawn. Ask an admin to change this score.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.champions_league_prizes p
    WHERE p.edition_id = 1 AND p.cup = v_tie.cup
  ) THEN
    RAISE EXCEPTION 'Prize money is already paid for this cup. Ask an admin to change this score.';
  END IF;

  DELETE FROM public.champions_league_results
  WHERE fixture_id = p_fixture_id;

  DELETE FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id;

  RETURN jsonb_build_object('ok', true, 'removed', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_played_scores()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'fixture_id', t.fixture_id,
    'status', 'played',
    'home_goals', public.champions_league_match_home_goals(t.fixture_id),
    'away_goals', public.champions_league_match_away_goals(t.fixture_id),
    'pen_winner', public.champions_league_match_pen(t.fixture_id)
  ) ORDER BY t.fixture_id), '[]'::jsonb)
  FROM public.champions_league_ties t
  WHERE t.edition_id = 1
    AND public.champions_league_match_played(t.fixture_id);
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_score_desk()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := public.champions_league_my_winter_club();
  v_admin boolean := coalesce(public.is_gpsl_admin(), false);
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('my_club', NULL, 'admin', false, 'matches', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'my_club', v_club,
    'admin', v_admin,
    'matches', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'fixture_id', t.fixture_id,
        'cup', t.cup,
        'phase', t.phase,
        'round', t.round_no,
        'home', t.home_club,
        'away', t.away_club,
        'home_name', coalesce(hc.name, t.home_club),
        'away_name', coalesce(ac.name, t.away_club),
        'status', CASE WHEN public.champions_league_match_played(t.fixture_id) THEN 'played' ELSE 'scheduled' END,
        'home_goals', public.champions_league_match_home_goals(t.fixture_id),
        'away_goals', public.champions_league_match_away_goals(t.fixture_id),
        'pen_winner', public.champions_league_match_pen(t.fixture_id),
        'pending_home_goals', r.home_goals,
        'pending_away_goals', r.away_goals,
        'pending_pen_winner', r.pen_winner,
        'pending_by_me', r.submitted_by = auth.uid(),
        'entered_by_me', res.submitted_by = auth.uid(),
        'can_flag', public.champions_league_match_played(t.fixture_id)
          AND (
            v_admin
            OR (
              v_club IS NOT NULL
              AND upper(v_club) IN (upper(t.home_club), upper(t.away_club))
              AND (res.submitted_by IS NULL OR res.submitted_by IS DISTINCT FROM auth.uid())
            )
          ),
        'i_am_home', v_club IS NOT NULL AND upper(v_club) = upper(t.home_club),
        'mine', v_club IS NOT NULL AND upper(v_club) IN (upper(t.home_club), upper(t.away_club))
      ) ORDER BY
        CASE WHEN public.champions_league_match_played(t.fixture_id) THEN 1 ELSE 0 END,
        t.cup,
        t.round_no,
        t.match_no)
      FROM public.champions_league_ties t
      LEFT JOIN public.champions_league_auth_clubs hc ON upper(hc.short_name) = upper(t.home_club)
      LEFT JOIN public.champions_league_auth_clubs ac ON upper(ac.short_name) = upper(t.away_club)
      LEFT JOIN public.champions_league_results res ON res.fixture_id = t.fixture_id
      LEFT JOIN public.champions_league_score_reports r ON r.fixture_id = t.fixture_id
      WHERE t.edition_id = 1
        AND t.fixture_id IS NOT NULL
        AND (
          v_admin
          OR (
            v_club IS NOT NULL
            AND upper(v_club) IN (upper(t.home_club), upper(t.away_club))
          )
        )
    ), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_board()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ed public.champions_league_edition;
  v_count integer;
  v_shape record;
  v_uid uuid := auth.uid();
  v_app public.champions_league_applications;
  v_my_entry public.champions_league_entries;
  v_accepting boolean;
BEGIN
  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1;
  SELECT count(*) INTO v_count FROM public.champions_league_entries WHERE edition_id = 1;
  SELECT * INTO v_shape FROM public.champions_league_shape(v_count);
  v_accepting := public.champions_league_accepting_applications();

  IF v_uid IS NOT NULL THEN
    SELECT * INTO v_app
    FROM public.champions_league_applications
    WHERE edition_id = 1 AND owner_id = v_uid;
    SELECT * INTO v_my_entry
    FROM public.champions_league_entries
    WHERE edition_id = 1 AND owner_id = v_uid;
  END IF;

  RETURN jsonb_build_object(
    'status', v_ed.status,
    'entry_open', v_ed.entry_open AND v_accepting,
    'entry_closes_at', v_ed.entry_closes_at,
    'entry_cap', v_ed.entry_cap,
    'joined', v_count,
    'my_club', v_my_entry.club_short_name,
    'my_club_name', (
      SELECT a.name FROM public.champions_league_auth_clubs a
      WHERE a.id = v_my_entry.auth_club_id
    ),
    'my_joined', v_my_entry.club_short_name IS NOT NULL,
    'my_application', CASE
      WHEN v_app.id IS NULL THEN NULL
      ELSE jsonb_build_object(
        'id', v_app.id,
        'status', v_app.status,
        'applied_at', v_app.applied_at,
        'decided_at', v_app.decided_at
      )
    END,
    'can_apply', v_accepting
      AND v_uid IS NOT NULL
      AND v_my_entry.club_short_name IS NULL
      AND (v_app.id IS NULL OR v_app.status IN ('rejected', 'withdrawn')),
    'can_choose', v_ed.status NOT IN ('drawn', 'complete')
      AND v_uid IS NOT NULL
      AND v_my_entry.club_short_name IS NULL
      AND v_app.status = 'approved',
    'admin', public.is_gpsl_admin(),
    'swiss_from', v_ed.swiss_from,
    'swiss_until', v_ed.swiss_until,
    'knock_from', v_ed.knock_from,
    'knock_until', v_ed.knock_until,
    'music_path', v_ed.music_path,
    'video_path', v_ed.video_path,
    'video_url', v_ed.video_url,
    'cl_places', CASE WHEN v_ed.status IN ('drawn', 'complete') THEN v_shape.cl_places ELSE NULL END,
    'el_places', CASE WHEN v_ed.status IN ('drawn', 'complete') THEN v_shape.el_places ELSE NULL END,
    'pool', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id,
        'short', a.short_name,
        'name', a.name,
        'taken', EXISTS (
          SELECT 1 FROM public.champions_league_entries e
          WHERE e.edition_id = 1 AND e.auth_club_id = a.id
        ),
        'taken_by', (
          SELECT r.owner_tag
          FROM public.champions_league_entries e
          LEFT JOIN public.gpsl_owner_registry r ON r.owner_id = e.owner_id
          WHERE e.edition_id = 1 AND e.auth_club_id = a.id
          LIMIT 1
        )
      ) ORDER BY a.sort_order), '[]'::jsonb)
      FROM public.champions_league_auth_clubs a
      WHERE a.active
    ),
    'applications', CASE WHEN public.is_gpsl_admin() THEN (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id,
        'owner_id', a.owner_id,
        'owner_tag', r.owner_tag,
        'status', a.status,
        'applied_at', a.applied_at,
        'decided_at', a.decided_at,
        'has_club', EXISTS (
          SELECT 1 FROM public.champions_league_entries e
          WHERE e.edition_id = 1 AND e.owner_id = a.owner_id
        )
      ) ORDER BY
        CASE a.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
        a.applied_at
      ), '[]'::jsonb)
      FROM public.champions_league_applications a
      LEFT JOIN public.gpsl_owner_registry r ON r.owner_id = a.owner_id
      WHERE a.edition_id = 1
    ) ELSE '[]'::jsonb END,
    'entries', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'club', e.club_short_name,
        'name', coalesce(ac.name, e.club_short_name),
        'seed', e.seed,
        'owner_tag', r.owner_tag,
        'owner_id', e.owner_id,
        'chosen_at', e.chosen_at
      ) ORDER BY e.seed NULLS LAST, e.chosen_at NULLS LAST, e.joined_at), '[]'::jsonb)
      FROM public.champions_league_entries e
      LEFT JOIN public.champions_league_auth_clubs ac ON ac.id = e.auth_club_id
      LEFT JOIN public.gpsl_owner_registry r ON r.owner_id = e.owner_id
      WHERE e.edition_id = 1
    ),
    'table', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'club', t.club_short_name,
        'name', coalesce(ac.name, t.club_short_name),
        'rank', t.rank,
        'mp', t.mp,
        'pts', t.pts,
        'gf', t.gf,
        'ga', t.ga,
        'gd', t.gd
      ) ORDER BY t.rank), '[]'::jsonb)
      FROM public.champions_league_table() t
      LEFT JOIN public.champions_league_auth_clubs ac
        ON upper(ac.short_name) = upper(t.club_short_name)
      WHERE v_ed.status IN ('drawn', 'complete')
    ),
    'ties', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'cup', t.cup,
        'phase', t.phase,
        'round', t.round_no,
        'match', t.match_no,
        'home', t.home_club,
        'away', t.away_club,
        'home_name', coalesce(hc.name, t.home_club),
        'away_name', coalesce(ac.name, t.away_club),
        'home_owner_tag', hr.owner_tag,
        'away_owner_tag', ar.owner_tag,
        'home_goals', public.champions_league_match_home_goals(t.fixture_id),
        'away_goals', public.champions_league_match_away_goals(t.fixture_id),
        'status', CASE WHEN public.champions_league_match_played(t.fixture_id) THEN 'played' ELSE coalesce(f.status, 'scheduled') END,
        'fixture_id', t.fixture_id
      ) ORDER BY t.cup, t.round_no, t.match_no), '[]'::jsonb)
      FROM public.champions_league_ties t
      LEFT JOIN public.competition_fixtures f ON f.id = t.fixture_id
      LEFT JOIN public.champions_league_auth_clubs hc ON upper(hc.short_name) = upper(t.home_club)
      LEFT JOIN public.champions_league_auth_clubs ac ON upper(ac.short_name) = upper(t.away_club)
      LEFT JOIN public.champions_league_entries he
        ON he.edition_id = 1 AND upper(he.club_short_name) = upper(t.home_club)
      LEFT JOIN public.champions_league_entries ae
        ON ae.edition_id = 1 AND upper(ae.club_short_name) = upper(t.away_club)
      LEFT JOIN public.gpsl_owner_registry hr ON hr.owner_id = he.owner_id
      LEFT JOIN public.gpsl_owner_registry ar ON ar.owner_id = ae.owner_id
      WHERE t.edition_id = 1
    ),
    'paid', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'cup', p.cup,
        'award', p.award,
        'club', p.club_short_name,
        'amount', p.amount
      ) ORDER BY p.created_at), '[]'::jsonb)
      FROM public.champions_league_prizes p
      WHERE p.edition_id = 1
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_apply_score(bigint, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.champions_league_confirm_score(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_admin_set_score(bigint, integer, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_flag_score(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_pay(text, text, text, numeric) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.champions_league_confirm_score(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_set_score(bigint, integer, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_report_score(bigint, integer, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_flag_score(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_played_scores() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_score_desk() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.champions_league_is_winter_cup(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT
  position('champions_league_apply_score' IN pg_get_functiondef('public.champions_league_report_score(bigint,integer,integer,text)'::regprocedure)) > 0 AS report_saves_score,
  to_regprocedure('public.champions_league_flag_score(bigint)') IS NOT NULL AS flag_removes_score,
  position('champions_league_results' IN pg_get_functiondef('public.champions_league_apply_score(bigint,integer,integer,text)'::regprocedure)) > 0 AS apply_stores_winter_score,
  position('competition_fixtures' IN pg_get_functiondef('public.champions_league_apply_score(bigint,integer,integer,text)'::regprocedure)) = 0 AS apply_leaves_gpsl_fixture,
  to_regclass('public.champions_league_results') IS NOT NULL AS winter_results_table;
