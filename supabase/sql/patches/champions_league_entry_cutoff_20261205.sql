-- Winter cup applications close 16 Dec 2026 19:00 UK. Draw after that; play from 17th.
-- Safe re-run.

ALTER TABLE public.champions_league_edition
  ADD COLUMN IF NOT EXISTS entry_closes_at timestamptz;

UPDATE public.champions_league_edition
SET entry_closes_at = timestamptz '2026-12-16 19:00:00 Europe/London'
WHERE id = 1;

CREATE OR REPLACE FUNCTION public.champions_league_accepting_applications()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.champions_league_edition e
    WHERE e.id = 1
      AND e.entry_open = true
      AND e.status NOT IN ('drawn', 'complete')
      AND (e.entry_closes_at IS NULL OR now() < e.entry_closes_at)
  );
$function$;

CREATE OR REPLACE FUNCTION public.champions_league_apply()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ed public.champions_league_edition;
  v_uid uuid := auth.uid();
  v_id bigint;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to apply';
  END IF;

  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1 FOR UPDATE;
  IF NOT public.champions_league_accepting_applications() THEN
    RAISE EXCEPTION 'Applications closed at 16 Dec 2026, 19:00 UK';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.champions_league_entries e
    WHERE e.edition_id = 1 AND e.owner_id = v_uid
  ) THEN
    RAISE EXCEPTION 'You already have a club in this cup';
  END IF;

  SELECT a.id, a.status INTO v_id, v_status
  FROM public.champions_league_applications a
  WHERE a.edition_id = 1 AND a.owner_id = v_uid;

  IF v_id IS NOT NULL THEN
    IF v_status = 'pending' THEN
      RETURN jsonb_build_object('ok', true, 'status', 'pending', 'already', true);
    END IF;
    IF v_status = 'approved' THEN
      RETURN jsonb_build_object('ok', true, 'status', 'approved', 'already', true);
    END IF;
    UPDATE public.champions_league_applications
    SET status = 'pending',
        applied_at = now(),
        decided_at = NULL,
        decided_by = NULL,
        note = NULL
    WHERE id = v_id;
    RETURN jsonb_build_object('ok', true, 'status', 'pending', 'id', v_id, 'reapplied', true);
  END IF;

  INSERT INTO public.champions_league_applications (edition_id, owner_id, status)
  VALUES (1, v_uid, 'pending')
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'status', 'pending', 'id', v_id);
END;
$function$;

-- Patch board can_apply + expose entry_closes_at (full replace of live board).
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
        'home_goals', f.home_goals,
        'away_goals', f.away_goals,
        'status', f.status,
        'fixture_id', t.fixture_id
      ) ORDER BY t.cup, t.round_no, t.match_no), '[]'::jsonb)
      FROM public.champions_league_ties t
      LEFT JOIN public.competition_fixtures f ON f.id = t.fixture_id
      LEFT JOIN public.champions_league_auth_clubs hc ON upper(hc.short_name) = upper(t.home_club)
      LEFT JOIN public.champions_league_auth_clubs ac ON upper(ac.short_name) = upper(t.away_club)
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

GRANT EXECUTE ON FUNCTION public.champions_league_accepting_applications() TO authenticated;
GRANT EXECUTE ON FUNCTION public.champions_league_apply() TO authenticated;
GRANT EXECUTE ON FUNCTION public.champions_league_board() TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'entry_closes_at', (SELECT entry_closes_at FROM public.champions_league_edition WHERE id = 1),
  'accepting', public.champions_league_accepting_applications()
) AS ok;
