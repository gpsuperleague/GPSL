-- Winter cup: admin can void an unplayed Champions League or Europa match.
-- Neither club gets the result. The match counts as played on the table,
-- with no points and no goals.
--
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

ALTER TABLE public.champions_league_results
  ADD COLUMN IF NOT EXISTS is_void boolean NOT NULL DEFAULT false;

ALTER TABLE public.champions_league_results
  ALTER COLUMN home_goals DROP NOT NULL,
  ALTER COLUMN away_goals DROP NOT NULL;

ALTER TABLE public.champions_league_results
  DROP CONSTRAINT IF EXISTS champions_league_results_goals_chk;

ALTER TABLE public.champions_league_results
  ADD CONSTRAINT champions_league_results_goals_chk
  CHECK (
    (
      is_void
      AND home_goals IS NULL
      AND away_goals IS NULL
      AND pen_winner IS NULL
    )
    OR (
      NOT is_void
      AND home_goals IS NOT NULL
      AND away_goals IS NOT NULL
      AND home_goals >= 0 AND home_goals <= 30
      AND away_goals >= 0 AND away_goals <= 30
    )
  );

CREATE OR REPLACE FUNCTION public.champions_league_match_void(p_fixture_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT coalesce((
    SELECT r.is_void
    FROM public.champions_league_results r
    WHERE r.fixture_id = p_fixture_id
  ), false);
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
        WHEN public.champions_league_match_void(t.fixture_id) THEN 0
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
        WHEN public.champions_league_match_void(t.fixture_id) THEN 0
        WHEN upper(e.club_short_name) = upper(t.home_club) THEN public.champions_league_match_home_goals(t.fixture_id)
        ELSE public.champions_league_match_away_goals(t.fixture_id)
      END AS gf,
      CASE
        WHEN t.fixture_id IS NULL OR NOT public.champions_league_match_played(t.fixture_id) THEN 0
        WHEN public.champions_league_match_void(t.fixture_id) THEN 0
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
    'is_void', public.champions_league_match_void(t.fixture_id),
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
        'is_void', public.champions_league_match_void(t.fixture_id),
        'home_goals', public.champions_league_match_home_goals(t.fixture_id),
        'away_goals', public.champions_league_match_away_goals(t.fixture_id),
        'pen_winner', public.champions_league_match_pen(t.fixture_id),
        'pending_home_goals', r.home_goals,
        'pending_away_goals', r.away_goals,
        'pending_pen_winner', r.pen_winner,
        'pending_by_me', r.submitted_by = auth.uid(),
        'entered_by_me', res.submitted_by = auth.uid(),
        'can_flag', public.champions_league_match_played(t.fixture_id)
          AND NOT public.champions_league_match_void(t.fixture_id)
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
        'is_void', public.champions_league_match_void(t.fixture_id),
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
  IF coalesce(v_result.is_void, false) THEN
    RAISE EXCEPTION 'That match is void. Ask an admin to set a score if it was played.';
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

CREATE OR REPLACE FUNCTION public.champions_league_admin_void_match(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_tie public.champions_league_ties;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  SELECT * INTO v_tie
  FROM public.champions_league_ties
  WHERE edition_id = 1
    AND fixture_id = p_fixture_id;

  IF NOT FOUND OR v_tie.fixture_id IS NULL THEN
    RAISE EXCEPTION 'That match is not on the winter cup draw';
  END IF;

  IF public.champions_league_match_void(p_fixture_id) THEN
    RAISE EXCEPTION 'That match is already void';
  END IF;

  IF public.champions_league_match_played(p_fixture_id) THEN
    RAISE EXCEPTION 'That match already has a score. Void is only for a match that was not played.';
  END IF;

  INSERT INTO public.champions_league_results (
    fixture_id, home_goals, away_goals, pen_winner, is_void
  ) VALUES (
    p_fixture_id, NULL, NULL, NULL, true
  );

  DELETE FROM public.champions_league_score_reports
  WHERE fixture_id = p_fixture_id;

  PERFORM public.champions_league_advance();

  RETURN jsonb_build_object('ok', true, 'void', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_match_void(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_admin_void_match(bigint) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.champions_league_flag_score(bigint) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.champions_league_match_void(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_admin_void_match(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_flag_score(bigint) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_played_scores() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_score_desk() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.champions_league_board() TO authenticated;
GRANT EXECUTE ON FUNCTION public.champions_league_table() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT
  to_regprocedure('public.champions_league_admin_void_match(bigint)') IS NOT NULL AS void_rpc,
  EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'champions_league_results'
      AND column_name = 'is_void'
  ) AS void_column,
  position('champions_league_match_void' IN pg_get_functiondef('public.champions_league_table()'::regprocedure)) > 0 AS table_counts_void_as_played;
