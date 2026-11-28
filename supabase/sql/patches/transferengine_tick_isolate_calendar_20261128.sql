-- The 5-minute transfer tick was calling the calendar month tick in the same
-- transaction. Squad-minimum work inside that tick hits the 20s statement
-- timeout and rolls the whole tick back, so ended auctions never reach
-- seller review. Settle the market first. Run the calendar tick on its own.

CREATE OR REPLACE FUNCTION public.gpsl_transferengine_cron_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '20s'
AS $function$
DECLARE
  v_lock_key bigint := 4242424242;
BEGIN
  IF NOT pg_try_advisory_lock(v_lock_key) THEN
    RAISE LOG 'gpsl_transferengine_cron_tick skipped — previous tick still running';
    RETURN;
  END IF;

  BEGIN
    PERFORM public.transferengine_run();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gpsl_transferengine_cron_tick transferengine_run: %', SQLERRM;
  END;

  BEGIN
    IF to_regprocedure('public.manager_window_fa_month_tick()') IS NOT NULL THEN
      PERFORM public.manager_window_fa_month_tick();
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'gpsl_transferengine_cron_tick manager window: %', SQLERRM;
  END;

  PERFORM pg_advisory_unlock(v_lock_key);
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_advisory_unlock(v_lock_key);
  RAISE WARNING 'gpsl_transferengine_cron_tick: %', SQLERRM;
END;
$function$;

COMMENT ON FUNCTION public.gpsl_transferengine_cron_tick() IS
  'pg_cron entrypoint — settles ended listings and drafts. Calendar month tick runs separately so a slow squad job cannot roll sales back.';

REVOKE ALL ON FUNCTION public.gpsl_transferengine_cron_tick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_transferengine_cron_tick() TO postgres;

CREATE OR REPLACE FUNCTION public.gpsl_calendar_month_cron_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '90s'
AS $function$
BEGIN
  IF to_regprocedure('public.competition_calendar_month_tick()') IS NULL THEN
    RETURN;
  END IF;
  PERFORM public.competition_calendar_month_tick();
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'gpsl_calendar_month_cron_tick: %', SQLERRM;
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_calendar_month_cron_tick() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gpsl_calendar_month_cron_tick() TO postgres;

DO $do$
DECLARE
  v_job record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RETURN;
  END IF;

  FOR v_job IN
    SELECT jobid FROM cron.job WHERE jobname = 'gpsl-calendar-month-tick'
  LOOP
    PERFORM cron.unschedule(v_job.jobid);
  END LOOP;

  PERFORM cron.schedule(
    'gpsl-calendar-month-tick',
    '2-59/5 * * * *',
    $$SELECT public.gpsl_calendar_month_cron_tick();$$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Could not schedule calendar month tick: %', SQLERRM;
END;
$do$;

SELECT jobname, schedule, active
FROM cron.job
WHERE jobname LIKE 'gpsl-%tick%'
   OR jobname LIKE 'gpsl-transfer-engine%'
   OR jobname LIKE 'gpsl-calendar-month%'
ORDER BY jobname;
