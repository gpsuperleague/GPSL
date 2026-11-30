-- League FA sales call manager_release_from_club before the signing.
-- That release rejects a manager who is not at a club, so the 19:00
-- board step aborted and the winning bid never completed.
-- Skip the release when he is already a free agent.
-- Safe to re-run.

DO $patch$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_nl text := chr(13) || chr(10);
BEGIN
  v_old := '  PERFORM public.manager_release_from_club(v_mgr_id, NULL, NULL, ''transfer_sale'');';
  v_new :=
    '  IF EXISTS (' || v_nl
    || '    SELECT 1 FROM public."Managers" m' || v_nl
    || '    WHERE m.id = v_mgr_id' || v_nl
    || '      AND nullif(btrim(m.contracted_club), '''') IS NOT NULL' || v_nl
    || '  ) THEN' || v_nl
    || '    PERFORM public.manager_release_from_club(v_mgr_id, NULL, NULL, ''transfer_sale'');' || v_nl
    || '  END IF;';

  v_def := pg_get_functiondef('public.manager_settle_listing(bigint)'::regprocedure);

  IF position(v_old IN v_def) = 0 THEN
    IF position('nullif(btrim(m.contracted_club)' IN v_def) > 0 THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'manager_settle_listing release call did not match';
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$patch$;

-- 2 and 0 are integers. The live assign function wants smallint and numeric.
DO $cast$
DECLARE
  v_def text;
  v_old text := 'public.manager_assign_to_club(v_mgr_id, v_buyer, 2, 0, false)';
  v_new text := 'public.manager_assign_to_club(v_mgr_id, v_buyer, 2::smallint, 0::numeric, false)';
BEGIN
  v_def := pg_get_functiondef('public.manager_settle_listing(bigint)'::regprocedure);
  IF position(v_old IN v_def) = 0 THEN
    IF position(v_new IN v_def) > 0 THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'assign call did not match';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$cast$;
