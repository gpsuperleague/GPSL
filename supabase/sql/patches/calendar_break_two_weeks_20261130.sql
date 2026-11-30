-- =============================================================================
-- Calendar break: 1 or 2 weeks, after the live month
--
-- The old function shifted every month whose lock was still in the future.
-- A GPSL month is only 7 days, so that also pushed the live month's unlock
-- into the future and closed it immediately.
--
-- This shifts only months that have not started (unlock_at > now()).
-- The live month keeps its unlock and lock. The pause is the gap between
-- that lock and the next month's new unlock.
-- Weeks other than 1 or 2 are rejected.
-- Safe re-run. Does not move any dates by itself.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.competition_admin_insert_calendar_break(
  p_season_id bigint,
  p_weeks integer DEFAULT 1
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_weeks int;
  v_shift interval;
  v_count int;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  v_weeks := coalesce(p_weeks, 1);
  IF v_weeks NOT IN (1, 2) THEN
    RAISE EXCEPTION 'Calendar break must be 1 or 2 weeks';
  END IF;

  v_shift := (v_weeks * interval '7 days');

  UPDATE public.competition_season_calendar m
  SET
    unlock_at = m.unlock_at + v_shift,
    lock_at = m.lock_at + v_shift
  WHERE m.season_id = p_season_id
    AND m.unlock_at > now();

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_admin_insert_calendar_break(bigint, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
