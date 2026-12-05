-- Fix accept: CL patch wrongly referenced p_fixture_id (accept only has p_proposal_id).
-- Safe re-run.

DO $fix$
DECLARE
  v_name text;
  v_oid oid;
  v_def text;
  v_bad text := 'champions_league_entry_short_for_fixture(p_fixture_id)';
  v_good text := 'champions_league_entry_short_for_fixture((SELECT p.fixture_id FROM public.competition_fixture_schedule_proposal p WHERE p.id = p_proposal_id))';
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
    IF position(v_bad IN v_def) > 0 THEN
      v_def := replace(v_def, v_bad, v_good);
      EXECUTE v_def;
      RAISE NOTICE '% fixed', v_name;
    ELSE
      RAISE NOTICE '% already ok or different shape', v_name;
    END IF;
  END LOOP;
END
$fix$;

-- Also harden the source patch needle for future re-applies of the CL accept patch.
-- (No-op here beyond the live fix.)

SELECT jsonb_build_object(
  'accept_ok', position(
    'champions_league_entry_short_for_fixture(p_fixture_id)'
    IN pg_get_functiondef('public.fixture_schedule_accept(bigint)'::regprocedure)
  ) = 0,
  'choice_ok', position(
    'champions_league_entry_short_for_fixture(p_fixture_id)'
    IN pg_get_functiondef('public.fixture_schedule_accept_choice(bigint,integer)'::regprocedure)
  ) = 0
) AS ok;

NOTIFY pgrst, 'reload schema';
