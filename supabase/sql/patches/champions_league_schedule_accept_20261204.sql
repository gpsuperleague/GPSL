-- Holiday cup schedule identity for accept paths. Safe re-run.

DO $acc$
DECLARE
  v_name text;
  v_oid oid;
  v_def text;
  v_old text := E'v_club := public.my_club_shortname();';
  v_new text := E'v_club := coalesce(public.champions_league_entry_short_for_fixture(p_fixture_id), public.my_club_shortname());';
BEGIN
  FOREACH v_name IN ARRAY ARRAY['fixture_schedule_accept', 'fixture_schedule_accept_choice'] LOOP
    SELECT p.oid INTO v_oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = v_name
    ORDER BY length(p.prosrc) DESC
    LIMIT 1;
    IF v_oid IS NULL THEN
      CONTINUE;
    END IF;
    v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
    IF position('champions_league_entry_short_for_fixture' IN v_def) = 0 THEN
      IF position(v_old IN v_def) = 0 THEN
        RAISE NOTICE '% club assignment needle not found', v_name;
      ELSE
        v_def := replace(v_def, v_old, v_new);
        EXECUTE v_def;
      END IF;
    END IF;
  END LOOP;
END
$acc$;

SELECT true AS accept_patched;
