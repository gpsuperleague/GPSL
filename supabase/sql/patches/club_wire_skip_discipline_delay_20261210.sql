-- Skip admin-delayed fixtures on Club Wire / arrange boards / deadline DMs.
-- Delayed matches must not nag for propose / reply / check-in / play window.
-- Safe re-run. Requires fixture_is_discipline_delayed(bigint).

NOTIFY pgrst, 'reload schema';

DO $patch$
DECLARE
  v_name text;
  v_oid oid;
  v_def text;
  v_old text;
  v_new text;
  v_guard text;
  v_count int := 0;
BEGIN
  IF to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NULL THEN
    RAISE NOTICE 'fixture_is_discipline_delayed missing — run fixture_discipline_delay_20261209.sql first';
    RETURN;
  END IF;

  v_guard := replace($g$
      AND NOT (
        to_regprocedure('public.fixture_is_discipline_delayed(bigint)') IS NOT NULL
        AND public.fixture_is_discipline_delayed(f.id)
      )$g$, E'\r\n', E'\n');

  -- Primary: after deadline-suppress helper (club_wire / personal deadlines / warn DMs)
  v_old := 'AND NOT public.match_schedule_fixture_deadlines_suppressed_for_club(f.id, v_club)';
  v_new := v_old || v_guard;

  FOREACH v_name IN ARRAY ARRAY[
    'club_wire_cutoffs',
    'owner_personal_deadlines',
    'owner_calendar_deadlines',
    'competition_notify_scheduling_deadline_warnings'
  ]
  LOOP
    FOR v_oid IN
      SELECT p.oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = v_name
    LOOP
      v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
      IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
        CONTINUE;
      END IF;
      IF position(v_old IN v_def) = 0 THEN
        RAISE NOTICE '%: suppress needle not found', v_oid::regprocedure;
        CONTINUE;
      END IF;
      EXECUTE replace(v_def, v_old, v_new);
      v_count := v_count + 1;
    END LOOP;
  END LOOP;

  -- owner_upcoming_arrangements + guidance reminders: inject after vacant skip when present
  v_old := 'AND NOT public.competition_fixture_involves_vacant_club(f.id)';
  v_new := v_old || v_guard;

  FOREACH v_name IN ARRAY ARRAY[
    'owner_upcoming_arrangements',
    'match_owner_guidance_reminders',
    'competition_notify_scheduling_deadline_warnings'
  ]
  LOOP
    FOR v_oid IN
      SELECT p.oid
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = v_name
    LOOP
      v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
      IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
        CONTINUE;
      END IF;
      IF position(v_old IN v_def) = 0 THEN
        CONTINUE;
      END IF;
      EXECUTE replace(v_def, v_old, v_new);
      v_count := v_count + 1;
    END LOOP;
  END LOOP;

  -- Fallback for arrangements: after status = scheduled (once per body if still unguarded)
  IF to_regprocedure('public.owner_upcoming_arrangements()') IS NOT NULL THEN
    v_def := replace(
      pg_get_functiondef('public.owner_upcoming_arrangements()'::regprocedure),
      E'\r\n', E'\n'
    );
    IF position('fixture_is_discipline_delayed' IN v_def) = 0
       AND position('AND f.status = ''scheduled''' IN v_def) > 0 THEN
      v_def := replace(
        v_def,
        'AND f.status = ''scheduled''',
        'AND f.status = ''scheduled''' || v_guard
      );
      IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
        EXECUTE v_def;
        v_count := v_count + 1;
      END IF;
    ELSIF position('fixture_is_discipline_delayed' IN v_def) = 0 THEN
      RAISE NOTICE 'owner_upcoming_arrangements: no inject needle found';
    END IF;
  END IF;

  -- Fallback: inject after black-box blocks where still unguarded
  v_old := replace($o$AND NOT (
        to_regprocedure('public.fixture_is_manual_black_box(bigint)') IS NOT NULL
        AND public.fixture_is_manual_black_box(f.id)
      )$o$, E'\r\n', E'\n');
  v_new := v_old || v_guard;

  FOR v_oid IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'club_wire_cutoffs',
        'owner_personal_deadlines',
        'owner_calendar_deadlines',
        'matchday_checklist_for_club',
        'dashboard_matchday_checklist'
      )
  LOOP
    v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
    IF position('fixture_is_discipline_delayed' IN v_def) > 0 THEN
      CONTINUE;
    END IF;
    IF position(v_old IN v_def) = 0 THEN
      CONTINUE;
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
    v_count := v_count + 1;
  END LOOP;

  RAISE NOTICE 'discipline_delay wire skips applied on % function body rewrite(s)', v_count;
END;
$patch$;

SELECT jsonb_build_object(
  'wire_guarded', CASE
    WHEN to_regprocedure('public.club_wire_cutoffs()') IS NULL THEN false
    ELSE position(
      'fixture_is_discipline_delayed' IN pg_get_functiondef('public.club_wire_cutoffs()'::regprocedure)
    ) > 0
  END,
  'arrange_guarded', CASE
    WHEN to_regprocedure('public.owner_upcoming_arrangements()') IS NULL THEN false
    ELSE position(
      'fixture_is_discipline_delayed' IN pg_get_functiondef('public.owner_upcoming_arrangements()'::regprocedure)
    ) > 0
  END,
  'calendar_guarded', CASE
    WHEN to_regprocedure('public.owner_personal_deadlines(text)') IS NULL THEN false
    ELSE position(
      'fixture_is_discipline_delayed' IN pg_get_functiondef('public.owner_personal_deadlines(text)'::regprocedure)
    ) > 0
  END,
  'guidance_guarded', CASE
    WHEN to_regprocedure('public.match_owner_guidance_reminders()') IS NULL THEN false
    ELSE position(
      'fixture_is_discipline_delayed' IN pg_get_functiondef('public.match_owner_guidance_reminders()'::regprocedure)
    ) > 0
  END
) AS report;
