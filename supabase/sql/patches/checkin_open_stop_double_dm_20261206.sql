-- Check-in open was DMing twice:
-- 1) owner_inbox_send → owner_dm embed ("Check-in open — match ready")
-- 2) scheduled feed row with try_dm true → plain "⏰ CHECK-IN OPEN" DM
-- Keep the inbox DM; channel #gpsl-scheduled post/pings stay; stop try_dm.
-- Safe re-run.

DO $patch$
DECLARE
  v_def text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.match_schedule_notify_checkin_open(bigint)'::regprocedure);

  IF position('''try_dm'', true' IN v_def) = 0
     AND position('''try_dm'', true' IN replace(v_def, ' ', '')) = 0
     AND position('''try_dm'', true' IN v_def) = 0 THEN
    -- Also accept formatting with newline/spaces around true
    NULL;
  END IF;

  IF position('''try_dm'', true' IN v_def) = 0 THEN
    RAISE NOTICE 'try_dm true not found — checking alternate spacing';
  END IF;

  IF position('''try_dm'', true' IN v_def) > 0 THEN
    v_new := replace(v_def, '''try_dm'', true', '''try_dm'', false');
  ELSIF position(E'''try_dm'', true' IN v_def) > 0 THEN
    v_new := replace(v_def, E'''try_dm'', true', E'''try_dm'', false');
  ELSE
    -- Already fixed or different shape
    IF position('''try_dm'', false' IN v_def) > 0 THEN
      RAISE NOTICE 'check-in open try_dm already false';
      RETURN;
    END IF;
    RAISE EXCEPTION 'Could not find try_dm true in match_schedule_notify_checkin_open';
  END IF;

  IF v_new IS NOT DISTINCT FROM v_def THEN
    RAISE EXCEPTION 'try_dm replace made no change';
  END IF;

  EXECUTE v_new;
END;
$patch$;

SELECT
  position('''try_dm'', false' IN pg_get_functiondef('public.match_schedule_notify_checkin_open(bigint)'::regprocedure)) > 0 AS try_dm_false,
  position('''try_dm'', true' IN pg_get_functiondef('public.match_schedule_notify_checkin_open(bigint)'::regprocedure)) > 0 AS try_dm_true_still;
