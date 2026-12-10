-- ONLY the delayed-list RPC used by Admin → Fixture scheduling history.
-- Fix for: POST .../rpc/admin_list_discipline_delayed 404
-- Safe re-run. Run this alone in Supabase SQL editor, then hard-refresh admin.

NOTIFY pgrst, 'reload schema';

CREATE OR REPLACE FUNCTION public.admin_list_discipline_delayed()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clubs jsonb := '[]'::jsonb;
  v_fixtures jsonb := '[]'::jsonb;
  v_fixture_n integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;
  IF to_regprocedure('public.is_gpsl_admin()') IS NULL
     OR NOT public.is_gpsl_admin() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'forbidden');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'competition_fixtures'
      AND column_name = 'discipline_delayed'
  ) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'missing_column',
      'hint', 'run fixture_discipline_delay_20261209.sql first'
    );
  END IF;

  SELECT coalesce(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.id), '[]'::jsonb),
         coalesce(count(*)::int, 0)
  INTO v_fixtures, v_fixture_n
  FROM (
    SELECT
      f.id,
      f.home_club_short_name AS home,
      f.away_club_short_name AS away,
      f.gpsl_month,
      f.status,
      f.competition_type,
      f.matchday,
      f.discipline_delayed_note AS note,
      f.discipline_delayed_at AS delayed_at
    FROM public.competition_fixtures f
    JOIN public.competition_seasons s ON s.id = f.season_id
    WHERE s.is_current = true
      AND s.status = 'active'
      AND coalesce(f.discipline_delayed, false) = true
      AND f.competition_type IN ('league', 'cup')
  ) t;

  SELECT coalesce(
           jsonb_agg(row_to_json(c)::jsonb ORDER BY c.delayed_count DESC, c.club),
           '[]'::jsonb
         )
  INTO v_clubs
  FROM (
    SELECT
      x.club,
      coalesce(cl."Club", x.club) AS club_name,
      count(*)::int AS delayed_count,
      max(x.delayed_at) AS latest_at,
      nullif(
        string_agg(DISTINCT nullif(btrim(x.note), ''), ' · '),
        ''
      ) AS notes
    FROM (
      SELECT
        f.home_club_short_name AS club,
        f.discipline_delayed_note AS note,
        f.discipline_delayed_at AS delayed_at
      FROM public.competition_fixtures f
      JOIN public.competition_seasons s ON s.id = f.season_id
      WHERE s.is_current = true
        AND s.status = 'active'
        AND coalesce(f.discipline_delayed, false) = true
        AND f.competition_type IN ('league', 'cup')
      UNION ALL
      SELECT
        f.away_club_short_name AS club,
        f.discipline_delayed_note AS note,
        f.discipline_delayed_at AS delayed_at
      FROM public.competition_fixtures f
      JOIN public.competition_seasons s ON s.id = f.season_id
      WHERE s.is_current = true
        AND s.status = 'active'
        AND coalesce(f.discipline_delayed, false) = true
        AND f.competition_type IN ('league', 'cup')
    ) x
    LEFT JOIN public."Clubs" cl ON cl."ShortName" = x.club
    GROUP BY x.club, cl."Club"
  ) c;

  RETURN jsonb_build_object(
    'ok', true,
    'fixture_count', v_fixture_n,
    'club_count', coalesce(jsonb_array_length(v_clubs), 0),
    'clubs', v_clubs,
    'fixtures', v_fixtures
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_discipline_delayed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_discipline_delayed() TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'ok', to_regprocedure('public.admin_list_discipline_delayed()') IS NOT NULL,
  'granted_to_authenticated', EXISTS (
    SELECT 1
    FROM information_schema.routine_privileges
    WHERE routine_schema = 'public'
      AND routine_name = 'admin_list_discipline_delayed'
      AND grantee = 'authenticated'
      AND privilege_type = 'EXECUTE'
  )
) AS report;
