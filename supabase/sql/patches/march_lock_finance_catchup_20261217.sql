-- March GPSL month locked at 19:00 UK on 17 December 2026.
-- The full calendar lock tick has been failing every 5 minutes on a
-- vacant-walkover fixture lock timeout, so the whole month-lock transaction
-- rolls back. Interest, balance snapshots, April TV selection, window awards,
-- and related finance hooks never stamped.
--
-- This catchup posts the March finance pieces that are safe on their own:
--   1) month-end balance snapshot
--   2) monthly balance / overdraft interest
--   3) interest health backfill
--   4) credit probation tick
--
-- It does NOT stamp month_lock_on_calendar:march, so the normal tick can still
-- finish awards, TV, loans, tables, and vacant walkovers once the lock fight
-- clears.
--
-- Run AFTER the Besiktas vs Tigres strike refund / hold if you still need that
-- (bes_tig_cup_strike_refund_hold_20261217.sql). Window awards are not in this
-- file; keep that hold on before awards catch up.
--
-- Safe to re-run. Open fresh from disk. Must be run in the Supabase SQL editor.

DO $catchup$
DECLARE
  v_season bigint := 1;
  v_snap jsonb;
  v_interest jsonb;
  v_health jsonb;
  v_prob jsonb := jsonb_build_object('ok', true, 'skipped', true);
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season
      AND lower(btrim(c.gpsl_month)) = 'march'
      AND c.lock_at IS NOT NULL
      AND c.lock_at <= now()
  ) THEN
    RAISE EXCEPTION 'March is not locked yet';
  END IF;

  IF to_regprocedure('public.club_balance_snapshot_gpsl_month(bigint,text)') IS NULL THEN
    RAISE EXCEPTION 'club_balance_snapshot_gpsl_month missing';
  END IF;
  IF to_regprocedure('public.competition_post_monthly_interest(bigint,text)') IS NULL THEN
    RAISE EXCEPTION 'competition_post_monthly_interest missing';
  END IF;

  v_snap := public.club_balance_snapshot_gpsl_month(v_season, 'march');
  v_interest := public.competition_post_monthly_interest(v_season, 'march');

  IF to_regprocedure('public.competition_monthly_interest_health(bigint,text)') IS NOT NULL THEN
    v_health := public.competition_monthly_interest_health(v_season, 'march');
  ELSE
    v_health := jsonb_build_object('ok', true, 'skipped', 'health_fn_missing');
  END IF;

  IF to_regprocedure('public.club_credit_probation_tick(bigint)') IS NOT NULL THEN
    BEGIN
      PERFORM public.club_credit_probation_tick(v_season);
      v_prob := jsonb_build_object('ok', true);
    EXCEPTION WHEN OTHERS THEN
      v_prob := jsonb_build_object('ok', false, 'error', SQLERRM);
    END;
  END IF;

  RAISE NOTICE 'march finance catchup snap=% interest=% health=% probation=%',
    v_snap, v_interest, v_health, v_prob;
END;
$catchup$;

SELECT jsonb_build_object(
  'march_snapshots', (
    SELECT count(*) FROM public.club_month_end_balances
    WHERE season_id = 1 AND lower(gpsl_month) = 'march'
  ),
  'march_interest_balance', (
    SELECT count(*) FROM public.club_monthly_interest
    WHERE season_id = 1 AND lower(gpsl_month) = 'march' AND kind = 'balance'
  ),
  'march_interest_debt', (
    SELECT count(*) FROM public.club_monthly_interest
    WHERE season_id = 1 AND lower(gpsl_month) = 'march' AND kind = 'debt'
  ),
  'march_interest_net', (
    SELECT coalesce(round(sum(amount), 2), 0)
    FROM public.club_monthly_interest
    WHERE season_id = 1 AND lower(gpsl_month) = 'march'
  ),
  'april_tv_rows', (
    SELECT count(*) FROM public.competition_tv_fixture_selection
    WHERE season_id = 1 AND lower(gpsl_month) = 'april'
  ),
  'march_full_lock_stamped', EXISTS (
    SELECT 1 FROM public.competition_season_calendar_jobs
    WHERE job_key = 'month_lock_on_calendar:march'
      AND coalesce((result->>'ok')::boolean, false)
  ),
  'still_missing_job_keys', (
    SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb)
    FROM (
      VALUES
        ('league_tables:march'),
        ('scheduling_window_awards:march'),
        ('scheduling_checkin_fines:march'),
        ('scheduling_response_fines:march'),
        ('scheduling_attempt3_window:march'),
        ('tv_select_next:march'),
        ('month_lock_on_calendar:march')
    ) AS v(x)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.competition_season_calendar_jobs j
      WHERE j.job_key = v.x
    )
  )
) AS report;
