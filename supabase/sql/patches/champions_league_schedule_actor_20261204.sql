-- Holiday cup schedule identity: use the authentic club short for CL/EL fixtures.
-- Safe re-run. Patches one function at a time to avoid long locks.

DO $one$
DECLARE
  v_oid oid;
  v_def text;
  v_old text := E'v_club := public.my_club_shortname();';
  v_new text := E'v_club := coalesce(public.champions_league_entry_short_for_fixture(p_fixture_id), public.my_club_shortname());';
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_propose'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'fixture_schedule_propose not found';
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  IF position('champions_league_entry_short_for_fixture' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'propose club assignment needle not found';
    END IF;
    v_def := replace(v_def, v_old, v_new);
  END IF;
  IF position('champions_league_entry_short_for_fixture(p_fixture_id) IS NULL' IN v_def) = 0
     AND position('club_assert_has_manager_for_matches(v_club)' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      E'IF to_regprocedure(''public.club_assert_has_manager_for_matches(text)'') IS NOT NULL THEN\n    PERFORM public.club_assert_has_manager_for_matches(v_club);\n  END IF;',
      E'IF public.champions_league_entry_short_for_fixture(p_fixture_id) IS NULL\n     AND to_regprocedure(''public.club_assert_has_manager_for_matches(text)'') IS NOT NULL THEN\n    PERFORM public.club_assert_has_manager_for_matches(v_club);\n  END IF;'
    );
  END IF;
  EXECUTE v_def;
END
$one$;

SELECT true AS propose_patched;
