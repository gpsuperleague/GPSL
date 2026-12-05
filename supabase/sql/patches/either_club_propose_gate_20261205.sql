-- Drop home-only first proposal gate. Safe re-run.

DO $propose$
DECLARE
  v_oid oid;
  v_def text;
  v_old text;
  v_new text;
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
  IF position('Either club in the fixture may propose' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := $old$IF v_club <> v_fixture.home_club_short_name
       AND NOT public.match_schedule_club_opened_reschedule(p_fixture_id, v_club)
       AND NOT public.match_schedule_away_may_open_proposal(p_fixture_id)
    THEN
      RAISE EXCEPTION 'Home club must propose the first kick-off time (or the club that dropped the previous agreed time)';
    END IF;$old$;

  v_new := $new$-- either-club propose: home-only first proposal removed
    NULL;$new$;

  v_old := replace(v_old, E'\r\n', E'\n');
  v_new := replace(v_new, E'\r\n', E'\n');
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'propose home-only gate needle not found';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$propose$;

DO $ctx$
DECLARE
  v_oid oid;
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'match_schedule_fixture_context'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'match_schedule_fixture_context not found';
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  IF position('v_role IN (''home'', ''away'')' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := $old$v_role = 'home'
        OR public.match_schedule_club_opened_reschedule(p_fixture_id, v_club)
        OR (
          v_role = 'away'
          AND public.match_schedule_away_may_open_proposal(p_fixture_id)
        )$old$;

  v_new := $new$v_role IN ('home', 'away')
        OR public.match_schedule_club_opened_reschedule(p_fixture_id, v_club)$new$;

  v_old := replace(v_old, E'\r\n', E'\n');
  v_new := replace(v_new, E'\r\n', E'\n');
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'can_propose_first needle not found';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$ctx$;

SELECT jsonb_build_object(
  'propose_either', (
    SELECT position('either-club propose' IN replace(pg_get_functiondef(p.oid), E'\r\n', E'\n')) > 0
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'fixture_schedule_propose'
    ORDER BY length(p.prosrc) DESC LIMIT 1
  ),
  'context_either', (
    SELECT position('v_role IN (''home'', ''away'')' IN replace(pg_get_functiondef(p.oid), E'\r\n', E'\n')) > 0
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'match_schedule_fixture_context'
    ORDER BY length(p.prosrc) DESC LIMIT 1
  )
) AS ready;
