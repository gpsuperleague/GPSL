-- Holiday-early play during a season break, including this one.
--
-- A qualifying holiday unlocks early play when no GPSL month is active.
-- The break play month stands in for the active month. A later fixture can
-- then be arranged, played, checked in, and have a result saved.
-- Schedule Check in now follows may_play, which is true when holiday-early is true.
--
-- Reconstructed for the Desktop clone from the 20 Dec 2026 cloud notes and the
-- live helpers for fixture 9333. The original cloud file was not on this PC.
-- Safe re-run. Run in the Supabase SQL editor before the Wolves refund.
-- A commit alone does not apply it.

CREATE OR REPLACE FUNCTION public.match_schedule_fixture_is_holiday_early(p_fixture_id bigint)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_active text;
BEGIN
  SELECT * INTO v_fixture
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_fixture.status <> 'scheduled' THEN
    RETURN false;
  END IF;

  -- Catch-up already moves scheduling into the active month
  IF public.match_schedule_fixture_is_catch_up(p_fixture_id) THEN
    RETURN false;
  END IF;

  v_active := public.competition_active_gpsl_month(v_fixture.season_id, now());
  IF v_active IS NULL THEN
    SELECT lower(btrim(b.play_gpsl_month))
    INTO v_active
    FROM public.competition_calendar_breaks b
    WHERE b.season_id = v_fixture.season_id
      AND now() >= b.starts_at
      AND now() < b.ends_at
    ORDER BY b.starts_at
    LIMIT 1;
  END IF;

  IF v_active IS NULL THEN
    RETURN false;
  END IF;

  -- Already in the fixture’s play month → normal path
  IF lower(btrim(v_active)) = lower(btrim(v_fixture.gpsl_month)) THEN
    RETURN false;
  END IF;

  -- Early play is only for a fixture month later than the month now in force.
  IF public.competition_gpsl_month_sort(v_fixture.gpsl_month)
     IS NULL
     OR public.competition_gpsl_month_sort(v_active) IS NULL
     OR public.competition_gpsl_month_sort(v_fixture.gpsl_month)
        <= public.competition_gpsl_month_sort(v_active) THEN
    RETURN false;
  END IF;

  RETURN public.club_holiday_allows_fixture_early(
           p_fixture_id, v_fixture.home_club_short_name
         )
      OR public.club_holiday_allows_fixture_early(
           p_fixture_id, v_fixture.away_club_short_name
         );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.match_schedule_fixture_is_holiday_early(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.match_schedule_holiday_corridor_window(
  p_fixture_id bigint
)
RETURNS TABLE (
  unlock_at timestamptz,
  lock_at timestamptz,
  gpsl_month text,
  is_catch_up boolean,
  is_holiday_early boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_play_sort int;
  v_grace int;
  v_end_sort int;
  v_max_sort int;
  v_unlock timestamptz;
  v_lock timestamptz;
  v_end_month text;
  v_active text;
  v_active_sort int;
  v_early boolean := false;
  v_catch_up boolean := false;
BEGIN
  SELECT * INTO v_fixture
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT public.match_schedule_fixture_is_holiday_impacted(p_fixture_id) THEN
    RETURN;
  END IF;

  v_play_sort := public.competition_gpsl_month_sort(v_fixture.gpsl_month);
  IF v_play_sort IS NULL THEN
    RETURN;
  END IF;

  v_grace := public.match_schedule_play_grace_months(
    v_fixture.competition_type,
    v_fixture.gpsl_month
  );

  SELECT max(public.competition_gpsl_month_sort(cal.gpsl_month))
  INTO v_max_sort
  FROM public.competition_season_calendar cal
  WHERE cal.season_id = v_fixture.season_id;

  v_end_sort := least(v_play_sort + coalesce(v_grace, 0), coalesce(v_max_sort, v_play_sort));

  SELECT cal.lock_at, cal.gpsl_month
  INTO v_lock, v_end_month
  FROM public.competition_season_calendar cal
  WHERE cal.season_id = v_fixture.season_id
    AND public.competition_gpsl_month_sort(cal.gpsl_month) = v_end_sort
  ORDER BY cal.sort_order DESC
  LIMIT 1;

  IF v_lock IS NULL THEN
    RETURN;
  END IF;

  IF now() >= v_lock THEN
    RETURN;
  END IF;

  v_active := public.competition_active_gpsl_month(v_fixture.season_id, now());
  IF v_active IS NULL THEN
    SELECT lower(btrim(b.play_gpsl_month))
    INTO v_active
    FROM public.competition_calendar_breaks b
    WHERE b.season_id = v_fixture.season_id
      AND now() >= b.starts_at
      AND now() < b.ends_at
    ORDER BY b.starts_at
    LIMIT 1;
  END IF;
  v_active_sort := public.competition_gpsl_month_sort(v_active);

  IF public.match_schedule_fixture_play_month_closed(p_fixture_id) THEN
    v_catch_up := true;
  ELSIF v_active_sort IS NOT NULL AND v_active_sort < v_play_sort THEN
    v_early := true;
  END IF;

  -- Before play month: allow KO from earliest open month through corridor end.
  -- In play month / catch-up: only from the active month forward (no past KOs).
  IF v_active_sort IS NOT NULL AND v_active_sort >= v_play_sort THEN
    SELECT cal.unlock_at
    INTO v_unlock
    FROM public.competition_season_calendar cal
    WHERE cal.season_id = v_fixture.season_id
      AND lower(btrim(cal.gpsl_month)) = lower(btrim(v_active))
    LIMIT 1;
  ELSE
    SELECT min(cal.unlock_at)
    INTO v_unlock
    FROM public.competition_season_calendar cal
    WHERE cal.season_id = v_fixture.season_id
      AND public.competition_gpsl_month_sort(cal.gpsl_month) <= v_play_sort
      AND cal.unlock_at IS NOT NULL;
  END IF;

  IF v_unlock IS NULL THEN
    RETURN;
  END IF;

  unlock_at := v_unlock;
  lock_at := v_lock;
  gpsl_month := coalesce(v_end_month, v_fixture.gpsl_month);
  is_catch_up := v_catch_up;
  is_holiday_early := v_early;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.match_schedule_holiday_corridor_window(bigint)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_holiday_corridor_window(bigint)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
