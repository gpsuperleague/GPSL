-- Restore GPSL match scheduling: remove winter-cup identity hooks from shared
-- fixture_schedule_accept / fixture_schedule_propose. Winter cup stays separate.
-- Safe re-run.

DO $strip$
DECLARE
  v_name text;
  v_oid oid;
  v_def text;
  v_from text;
  v_to text := 'v_club := public.my_club_shortname();';
BEGIN
  -- Accept (proposal id only)
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_accept'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NOT NULL THEN
    v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
    IF position('champions_league_entry_short_for_fixture' IN v_def) > 0 THEN
      v_def := regexp_replace(
        v_def,
        'v_club := coalesce\(public\.champions_league_entry_short_for_fixture\([^\n;]+\), public\.my_club_shortname\(\)\);',
        v_to,
        'g'
      );
      EXECUTE v_def;
      RAISE NOTICE 'fixture_schedule_accept restored to GPSL-only club resolve';
    END IF;
  END IF;

  -- Propose (has p_fixture_id — still must not call CL from GPSL core)
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_propose'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NOT NULL THEN
    v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
    IF position('champions_league_entry_short_for_fixture' IN v_def) > 0 THEN
      v_def := regexp_replace(
        v_def,
        'v_club := coalesce\(public\.champions_league_entry_short_for_fixture\([^\n;]+\), public\.my_club_shortname\(\)\);',
        v_to,
        'g'
      );
      -- Manager assert was wrapped to skip for CL — restore plain assert if present in wrapped form
      v_def := replace(
        v_def,
        E'IF public.champions_league_entry_short_for_fixture(p_fixture_id) IS NULL\n     AND to_regprocedure(''public.club_assert_has_manager_for_matches(text)'') IS NOT NULL THEN\n    PERFORM public.club_assert_has_manager_for_matches(v_club);\n  END IF;',
        E'IF to_regprocedure(''public.club_assert_has_manager_for_matches(text)'') IS NOT NULL THEN\n    PERFORM public.club_assert_has_manager_for_matches(v_club);\n  END IF;'
      );
      EXECUTE v_def;
      RAISE NOTICE 'fixture_schedule_propose restored to GPSL-only club resolve';
    END IF;
  END IF;
END
$strip$;

SELECT jsonb_build_object(
  'accept_clean', position(
    'champions_league_entry_short_for_fixture'
    IN pg_get_functiondef('public.fixture_schedule_accept(bigint)'::regprocedure)
  ) = 0,
  'propose_clean', (
    SELECT position('champions_league_entry_short_for_fixture' IN pg_get_functiondef(p.oid)) = 0
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_propose'
    ORDER BY length(p.prosrc) DESC
    LIMIT 1
  )
) AS ok;

NOTIFY pgrst, 'reload schema';
