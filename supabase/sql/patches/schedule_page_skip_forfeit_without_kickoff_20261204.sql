-- Opening Schedule calls fixture_try_checkin_forfeit before the page can draw.
-- With no agreed kick-off that work has nothing to decide, but it still took
-- the schedule locks and ran long enough to hit the 8s API statement timeout.
-- Return immediately when there is no kick-off. Give the schedule context
-- the same 60s ceiling the propose function already has.
-- Safe re-run.

DO $skip$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.fixture_try_checkin_forfeit(bigint)'::regprocedure),
    E'\r\n', E'\n'
  );
  IF position('no kick-off yet' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$  IF NOT FOUND OR v_fixture.status <> 'scheduled' THEN
    RETURN false;
  END IF;

  PERFORM public.match_schedule_clear_no_show_if_played(p_fixture_id);$old$, E'\r\n', E'\n');

  v_new := replace($new$  IF NOT FOUND OR v_fixture.status <> 'scheduled' THEN
    RETURN false;
  END IF;

  -- no kick-off yet: arranging, nothing to forfeit
  IF public.match_schedule_agreed_kickoff(p_fixture_id) IS NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.competition_fixture_schedule s
      WHERE s.fixture_id = p_fixture_id
        AND s.no_show_club_short_name IS NOT NULL
    ) THEN
      PERFORM public.match_schedule_clear_no_show(p_fixture_id);
    END IF;
    RETURN false;
  END IF;

  PERFORM public.match_schedule_clear_no_show_if_played(p_fixture_id);$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'check-in forfeit start not found';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END;
$skip$;

ALTER FUNCTION public.match_schedule_fixture_context(bigint)
  SET statement_timeout TO '60s';

SELECT jsonb_build_object(
  'skips', position(
    'no kick-off yet' IN pg_get_functiondef('public.fixture_try_checkin_forfeit(bigint)'::regprocedure)
  ) > 0,
  'context_timeout', (
    SELECT c
    FROM unnest(p.proconfig) c
    WHERE c LIKE 'statement_timeout%'
  )
) AS info
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'match_schedule_fixture_context';
