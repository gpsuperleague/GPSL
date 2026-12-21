-- Winter Champions League / Europa scores.
-- Entered on the Champions League page, separate from GPSL Match Day.
-- One player enters the score. The other player confirms it.
-- An admin can set a score if the two players cannot agree.
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.champions_league_score_reports (
  fixture_id bigint PRIMARY KEY REFERENCES public.competition_fixtures (id) ON DELETE CASCADE,
  edition_id smallint NOT NULL DEFAULT 1,
  submitted_by uuid NOT NULL,
  submitted_club text NOT NULL,
  home_goals smallint NOT NULL,
  away_goals smallint NOT NULL,
  pen_winner text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT champions_league_score_reports_goals_chk
    CHECK (home_goals >= 0 AND home_goals <= 30 AND away_goals >= 0 AND away_goals <= 30)
);

ALTER TABLE public.champions_league_score_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.champions_league_score_reports FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.champions_league_my_winter_club()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT e.club_short_name
  FROM public.champions_league_entries e
  WHERE e.edition_id = 1
    AND e.owner_id = auth.uid()
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_score_check(
  p_fixture_id bigint,
  p_home_goals integer,
  p_away_goals integer,
  p_pen_winner text
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_tie public.champions_league_ties;
  v_pen text := nullif(upper(btrim(coalesce(p_pen_winner, ''))), '');
BEGIN
  IF p_home_goals IS NULL OR p_away_goals IS NULL
     OR p_home_goals < 0 OR p_away_goals < 0
     OR p_home_goals > 30 OR p_away_goals > 30 THEN
    RAISE EXCEPTION 'Enter a score from 0 to 30 for each club';
  END IF;

  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = p_fixture_id;

  IF NOT FOUND OR lower(coalesce(v_fixture.cup_code, '')) NOT IN ('champions_league', 'europa_league') THEN
    RAISE EXCEPTION 'That match is not a winter cup fixture';
  END IF;

  SELECT * INTO v_tie
  FROM public.champions_league_ties
  WHERE edition_id = 1
    AND fixture_id = p_fixture_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'That match is not on the winter cup draw';
  END IF;

  IF v_tie.phase = 'swiss' THEN
    IF v_pen IS NOT NULL THEN
      RAISE EXCEPTION 'League-phase matches do not use penalties';
    END IF;
    RETURN NULL;
  END IF;

  IF p_home_goals = p_away_goals THEN
    IF v_pen IS NULL
       OR v_pen NOT IN (upper(v_fixture.home_club_short_name), upper(v_fixture.away_club_short_name)) THEN
      RAISE EXCEPTION 'A knockout draw needs the penalty winner';
    END IF;
    RETURN v_pen;
  END IF;

  IF v_pen IS NOT NULL THEN
    RAISE EXCEPTION 'Penalties are only needed when the knockout score is level';
  END IF;

  RETURN NULL;
END;
$function$;

CREATE TABLE IF NOT EXISTS public.champions_league_results (
  fixture_id bigint PRIMARY KEY REFERENCES public.competition_fixtures (id) ON DELETE CASCADE,
  home_goals smallint NOT NULL,
  away_goals smallint NOT NULL,
  pen_winner text,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT champions_league_results_goals_chk
    CHECK (home_goals >= 0 AND home_goals <= 30 AND away_goals >= 0 AND away_goals <= 30)
);

ALTER TABLE public.champions_league_results ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.champions_league_results FROM PUBLIC, anon, authenticated;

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

  IF EXISTS (SELECT 1 FROM public.champions_league_results r WHERE r.fixture_id = p_fixture_id)
     OR EXISTS (
       SELECT 1 FROM public.competition_fixtures f
       WHERE f.id = p_fixture_id AND f.status = 'played'
     ) THEN
    RAISE EXCEPTION 'That match already has a score';
  END IF;

  INSERT INTO public.champions_league_results (fixture_id, home_goals, away_goals, pen_winner)
  VALUES (p_fixture_id, p_home_goals, p_away_goals, v_pen);

  DELETE FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id;

  PERFORM public.champions_league_advance();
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
  v_pen text;
  v_existing public.champions_league_score_reports;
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
  IF v_fixture.status = 'played'
     OR EXISTS (SELECT 1 FROM public.champions_league_results r WHERE r.fixture_id = p_fixture_id) THEN
    RAISE EXCEPTION 'That match already has a score';
  END IF;
  IF upper(v_club) NOT IN (upper(v_fixture.home_club_short_name), upper(v_fixture.away_club_short_name)) THEN
    RAISE EXCEPTION 'That match is not yours';
  END IF;

  v_pen := public.champions_league_score_check(p_fixture_id, p_home_goals, p_away_goals, p_pen_winner);

  SELECT * INTO v_existing
  FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id;

  IF FOUND AND v_existing.submitted_by IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'The other player already entered a score. Confirm it or mark it wrong.';
  END IF;

  INSERT INTO public.champions_league_score_reports (
    fixture_id, edition_id, submitted_by, submitted_club, home_goals, away_goals, pen_winner
  ) VALUES (
    p_fixture_id, 1, auth.uid(), upper(v_club), p_home_goals, p_away_goals, v_pen
  )
  ON CONFLICT (fixture_id) DO UPDATE
  SET submitted_by = excluded.submitted_by,
      submitted_club = excluded.submitted_club,
      home_goals = excluded.home_goals,
      away_goals = excluded.away_goals,
      pen_winner = excluded.pen_winner,
      created_at = now();

  RETURN jsonb_build_object('ok', true, 'waiting_for_confirm', true);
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
  IF v_fixture.status = 'played'
     OR EXISTS (SELECT 1 FROM public.champions_league_results r WHERE r.fixture_id = p_fixture_id) THEN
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

CREATE OR REPLACE FUNCTION public.champions_league_reject_score(p_fixture_id bigint)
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
    RAISE EXCEPTION 'Sign in to answer a winter cup score';
  END IF;

  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = p_fixture_id;

  SELECT * INTO v_report
  FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no score waiting to be confirmed';
  END IF;

  IF NOT v_admin THEN
    IF v_club IS NULL
       OR upper(v_club) NOT IN (upper(v_fixture.home_club_short_name), upper(v_fixture.away_club_short_name)) THEN
      RAISE EXCEPTION 'That match is not yours';
    END IF;
    IF v_report.submitted_by = auth.uid() THEN
      RAISE EXCEPTION 'Use cancel to take back your own score';
    END IF;
  END IF;

  DELETE FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id;

  RETURN jsonb_build_object('ok', true, 'rejected', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_cancel_score(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_report public.champions_league_score_reports;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to cancel a winter cup score';
  END IF;

  SELECT * INTO v_report
  FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no score waiting to be confirmed';
  END IF;
  IF v_report.submitted_by IS DISTINCT FROM auth.uid() AND NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Only the player who entered this score can cancel it';
  END IF;

  DELETE FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id;

  RETURN jsonb_build_object('ok', true, 'cancelled', true);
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
    'home_goals', coalesce(res.home_goals, f.home_goals),
    'away_goals', coalesce(res.away_goals, f.away_goals),
    'pen_winner', coalesce(nullif(btrim(res.pen_winner), ''), f.cup_pen_winner_club_short_name)
  ) ORDER BY t.fixture_id), '[]'::jsonb)
  FROM public.champions_league_ties t
  JOIN public.competition_fixtures f ON f.id = t.fixture_id
  LEFT JOIN public.champions_league_results res ON res.fixture_id = t.fixture_id
  WHERE t.edition_id = 1
    AND (res.fixture_id IS NOT NULL OR f.status = 'played');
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
        'status', CASE WHEN res.fixture_id IS NOT NULL OR f.status = 'played' THEN 'played' ELSE f.status END,
        'home_goals', coalesce(res.home_goals, f.home_goals),
        'away_goals', coalesce(res.away_goals, f.away_goals),
        'pen_winner', coalesce(nullif(btrim(res.pen_winner), ''), f.cup_pen_winner_club_short_name),
        'pending_home_goals', r.home_goals,
        'pending_away_goals', r.away_goals,
        'pending_pen_winner', r.pen_winner,
        'pending_by_me', r.submitted_by = auth.uid(),
        'i_am_home', v_club IS NOT NULL AND upper(v_club) = upper(t.home_club),
        'mine', v_club IS NOT NULL AND upper(v_club) IN (upper(t.home_club), upper(t.away_club))
      ) ORDER BY
        CASE WHEN res.fixture_id IS NOT NULL OR f.status = 'played' THEN 1 ELSE 0 END,
        t.cup,
        t.round_no,
        t.match_no)
      FROM public.champions_league_ties t
      JOIN public.competition_fixtures f ON f.id = t.fixture_id
      LEFT JOIN public.champions_league_results res ON res.fixture_id = t.fixture_id
      LEFT JOIN public.champions_league_auth_clubs hc ON upper(hc.short_name) = upper(t.home_club)
      LEFT JOIN public.champions_league_auth_clubs ac ON upper(ac.short_name) = upper(t.away_club)
      LEFT JOIN public.champions_league_score_reports r ON r.fixture_id = t.fixture_id
      WHERE t.edition_id = 1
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

REVOKE ALL ON FUNCTION public.champions_league_my_winter_club() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_score_check(bigint, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.champions_league_apply_score(bigint, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.champions_league_report_score(bigint, integer, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_confirm_score(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_reject_score(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_cancel_score(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_admin_set_score(bigint, integer, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_played_scores() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_score_desk() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.champions_league_my_winter_club() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_report_score(bigint, integer, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_confirm_score(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_reject_score(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_cancel_score(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_set_score(bigint, integer, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_played_scores() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_score_desk() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT
  to_regclass('public.champions_league_score_reports') IS NOT NULL AS score_table,
  to_regprocedure('public.champions_league_report_score(bigint,integer,integer,text)') IS NOT NULL AS report_score,
  to_regprocedure('public.champions_league_confirm_score(bigint)') IS NOT NULL AS confirm_score,
  to_regprocedure('public.champions_league_score_desk()') IS NOT NULL AS score_desk,
  to_regprocedure('public.champions_league_played_scores()') IS NOT NULL AS played_scores;
