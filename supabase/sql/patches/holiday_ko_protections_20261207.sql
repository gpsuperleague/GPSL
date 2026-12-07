-- =============================================================================
-- Holiday ∩ kick-off protections (2026-12-07)
--
-- 1) Hard rule: if either club holiday overlaps the agreed KO UK day, clear the
--    agreed KO (force rearrange) and void check-in / result / video deadline path.
-- 2) Holiday book/amend guard: overlapping agreed KOs need one-tap confirm, then clear.
-- 3) Result-late only for played fixtures (not still-scheduled).
-- 4) Soft admin queue: holiday_ko + both_miss_checkin flagged before fines fire.
-- 5) Matchday checklist flags: Opponent on holiday / Opponent no-show / You must rearrange.
--
-- Safe re-run. Apply LIVE via: supabase db query --linked --file …
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Soft admin review queue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fixture_admin_review_queue (
  id bigserial PRIMARY KEY,
  fixture_id bigint NOT NULL REFERENCES public.competition_fixtures(id) ON DELETE CASCADE,
  reason text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  cleared_at timestamptz,
  cleared_by uuid,
  clear_note text,
  allow_fines boolean NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS fixture_admin_review_queue_open_uidx
  ON public.fixture_admin_review_queue (fixture_id, reason)
  WHERE cleared_at IS NULL;

CREATE INDEX IF NOT EXISTS fixture_admin_review_queue_open_created_idx
  ON public.fixture_admin_review_queue (created_at DESC)
  WHERE cleared_at IS NULL;

COMMENT ON TABLE public.fixture_admin_review_queue IS
  'Soft admin queue: holiday-cleared KOs and double-miss check-ins held for review before fines.';

ALTER TABLE public.fixture_admin_review_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fixture_admin_review_queue_admin_select
  ON public.fixture_admin_review_queue;

CREATE POLICY fixture_admin_review_queue_admin_select
  ON public.fixture_admin_review_queue
  FOR SELECT
  TO authenticated
  USING (public.is_gpsl_admin_or_mod());

REVOKE ALL ON TABLE public.fixture_admin_review_queue FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.fixture_admin_review_queue TO authenticated;
GRANT ALL ON TABLE public.fixture_admin_review_queue TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.fixture_admin_review_queue_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.fixture_admin_review_enqueue(
  p_fixture_id bigint,
  p_reason text,
  p_details jsonb DEFAULT '{}'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_id bigint;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF p_fixture_id IS NULL OR v_reason IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT q.id INTO v_id
  FROM public.fixture_admin_review_queue q
  WHERE q.fixture_id = p_fixture_id
    AND q.reason = v_reason
    AND q.cleared_at IS NULL
  ORDER BY q.id DESC
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    UPDATE public.fixture_admin_review_queue
    SET details = coalesce(p_details, '{}'::jsonb)
    WHERE id = v_id;
    RETURN v_id;
  END IF;

  INSERT INTO public.fixture_admin_review_queue (fixture_id, reason, details)
  VALUES (p_fixture_id, v_reason, coalesce(p_details, '{}'::jsonb))
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fixture_admin_review_open(
  p_fixture_id bigint,
  p_reason text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.fixture_admin_review_queue q
    WHERE q.fixture_id = p_fixture_id
      AND q.cleared_at IS NULL
      AND (p_reason IS NULL OR q.reason = p_reason)
  );
$function$;

CREATE OR REPLACE FUNCTION public.fixture_admin_review_fines_held(
  p_fixture_id bigint,
  p_reason text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.fixture_admin_review_queue q
    WHERE q.fixture_id = p_fixture_id
      AND q.reason = p_reason
      AND q.cleared_at IS NULL
      AND coalesce(q.allow_fines, false) = false
  );
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_fixture_review_queue(
  p_include_cleared boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin_or_mod() THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC)
    FROM (
      SELECT
        q.id,
        q.fixture_id,
        q.reason,
        q.details,
        q.created_at,
        q.cleared_at,
        q.clear_note,
        q.allow_fines,
        f.home_club_short_name,
        f.away_club_short_name,
        f.matchday,
        f.gpsl_month,
        f.status AS fixture_status,
        s.status AS schedule_status,
        s.agreed_kickoff_at
      FROM public.fixture_admin_review_queue q
      JOIN public.competition_fixtures f ON f.id = q.fixture_id
      LEFT JOIN public.competition_fixture_schedule s ON s.fixture_id = q.fixture_id
      WHERE p_include_cleared OR q.cleared_at IS NULL
      ORDER BY q.created_at DESC
      LIMIT 200
    ) x
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_clear_fixture_review(
  p_queue_id bigint,
  p_allow_fines boolean DEFAULT false,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_row public.fixture_admin_review_queue;
BEGIN
  IF NOT public.is_gpsl_admin_or_mod() THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  SELECT * INTO v_row
  FROM public.fixture_admin_review_queue
  WHERE id = p_queue_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found');
  END IF;

  IF v_row.cleared_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'code', 'already_cleared');
  END IF;

  UPDATE public.fixture_admin_review_queue
  SET
    cleared_at = now(),
    cleared_by = auth.uid(),
    clear_note = nullif(btrim(coalesce(p_note, '')), ''),
    allow_fines = coalesce(p_allow_fines, false)
  WHERE id = p_queue_id;

  RETURN jsonb_build_object(
    'ok', true,
    'fixture_id', v_row.fixture_id,
    'reason', v_row.reason,
    'allow_fines', coalesce(p_allow_fines, false)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fixture_admin_review_enqueue(bigint, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixture_admin_review_enqueue(bigint, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.fixture_admin_review_open(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixture_admin_review_open(bigint, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.fixture_admin_review_fines_held(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixture_admin_review_fines_held(bigint, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_list_fixture_review_queue(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_fixture_review_queue(boolean) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_clear_fixture_review(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_clear_fixture_review(bigint, boolean, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Holiday ↔ kick-off helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_schedule_club_on_holiday_at(
  p_season_id bigint,
  p_club text,
  p_at timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_owner_holidays h
    WHERE h.season_id = p_season_id
      AND upper(btrim(h.club_short_name)) = upper(btrim(coalesce(p_club, '')))
      AND p_at IS NOT NULL
      AND h.starts_at <= p_at
      AND h.ends_at > p_at
  );
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_holiday_overlaps_ko_day(
  p_season_id bigint,
  p_club text,
  p_kickoff timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_day_start timestamptz;
  v_day_end timestamptz;
BEGIN
  IF p_season_id IS NULL OR nullif(btrim(coalesce(p_club, '')), '') IS NULL OR p_kickoff IS NULL THEN
    RETURN false;
  END IF;

  -- UK calendar day of the kick-off (inclusive of that match night).
  v_day_start := date_trunc('day', p_kickoff AT TIME ZONE 'Europe/London') AT TIME ZONE 'Europe/London';
  v_day_end := v_day_start + interval '1 day';

  RETURN EXISTS (
    SELECT 1
    FROM public.club_owner_holidays h
    WHERE h.season_id = p_season_id
      AND upper(btrim(h.club_short_name)) = upper(btrim(p_club))
      AND h.starts_at < v_day_end
      AND h.ends_at > v_day_start
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_holiday_blocks_kickoff(
  p_fixture_id bigint,
  p_kickoff timestamptz DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_ko timestamptz := p_kickoff;
BEGIN
  SELECT * INTO v_fixture
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF coalesce(v_fixture.competition_type, 'league') NOT IN ('league', 'cup') THEN
    RETURN false;
  END IF;

  IF v_fixture.status <> 'scheduled' THEN
    RETURN false;
  END IF;

  IF v_ko IS NULL THEN
    v_ko := public.match_schedule_agreed_kickoff(p_fixture_id);
  END IF;

  IF v_ko IS NULL THEN
    RETURN false;
  END IF;

  RETURN public.match_schedule_holiday_overlaps_ko_day(
           v_fixture.season_id, v_fixture.home_club_short_name, v_ko
         )
      OR public.match_schedule_holiday_overlaps_ko_day(
           v_fixture.season_id, v_fixture.away_club_short_name, v_ko
         );
END;
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_list_agreed_kos_overlapping_holiday(
  p_season_id bigint,
  p_club text,
  p_starts timestamptz,
  p_ends timestamptz
)
RETURNS TABLE (
  fixture_id bigint,
  matchday smallint,
  gpsl_month text,
  home_club_short_name text,
  away_club_short_name text,
  agreed_kickoff_at timestamptz,
  opponent_short_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT
    f.id,
    f.matchday,
    f.gpsl_month,
    f.home_club_short_name,
    f.away_club_short_name,
    s.agreed_kickoff_at,
    CASE
      WHEN upper(btrim(f.home_club_short_name)) = upper(btrim(p_club))
        THEN f.away_club_short_name
      ELSE f.home_club_short_name
    END
  FROM public.competition_fixtures f
  JOIN public.competition_fixture_schedule s ON s.fixture_id = f.id
  WHERE f.season_id = p_season_id
    AND f.status = 'scheduled'
    AND coalesce(f.is_void, false) = false
    AND coalesce(f.competition_type, 'league') IN ('league', 'cup')
    AND p_club IN (f.home_club_short_name, f.away_club_short_name)
    AND s.status = 'agreed'
    AND s.agreed_kickoff_at IS NOT NULL
    AND exists (
      SELECT 1
      WHERE (
        date_trunc('day', s.agreed_kickoff_at AT TIME ZONE 'Europe/London')
          AT TIME ZONE 'Europe/London'
      ) < p_ends
        AND (
          date_trunc('day', s.agreed_kickoff_at AT TIME ZONE 'Europe/London')
            AT TIME ZONE 'Europe/London'
          + interval '1 day'
        ) > p_starts
    )
  ORDER BY s.agreed_kickoff_at, f.id;
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_clear_agreed_for_holiday(
  p_fixture_id bigint,
  p_reason text DEFAULT 'holiday_blocks_ko',
  p_details jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_ko timestamptz;
  v_fmt text;
  v_body text;
  v_queue_id bigint;
BEGIN
  SELECT * INTO v_fixture
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF NOT FOUND OR v_fixture.status <> 'scheduled' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_scheduled');
  END IF;

  v_ko := public.match_schedule_agreed_kickoff(p_fixture_id);
  IF v_ko IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'cleared', false, 'reason', 'no_agreed_ko');
  END IF;

  v_queue_id := public.fixture_admin_review_enqueue(
    p_fixture_id,
    coalesce(nullif(btrim(p_reason), ''), 'holiday_blocks_ko'),
    coalesce(p_details, '{}'::jsonb) || jsonb_build_object(
      'cleared_kickoff_at', v_ko,
      'home', v_fixture.home_club_short_name,
      'away', v_fixture.away_club_short_name,
      'matchday', v_fixture.matchday
    )
  );

  PERFORM public.match_schedule_reset_to_unscheduled(p_fixture_id);

  UPDATE public.competition_fixture_schedule s
  SET
    admin_result_unlock_at = coalesce(s.admin_result_unlock_at, now()),
    admin_result_unlock_note = coalesce(
      s.admin_result_unlock_note,
      'holiday_blocks_ko: agreed kick-off cleared — rearrange required; deadlines void'
    ),
    updated_at = now()
  WHERE s.fixture_id = p_fixture_id;

  -- Drop any result-deadline tracking so a later tick cannot fine an unplayed match.
  DELETE FROM public.fixture_result_deadline WHERE fixture_id = p_fixture_id;

  BEGIN
    v_fmt := public.match_schedule_format_kickoff_uk(v_ko);
  EXCEPTION WHEN OTHERS THEN
    v_fmt := coalesce(v_ko::text, '?');
  END;

  v_body := format(
    E'Agreed kick-off %s was cleared because it falls on a club holiday.\n'
    || E'Check-in, result and video deadlines for that time are void.\n'
    || E'You must rearrange this fixture.',
    v_fmt
  );

  BEGIN
    PERFORM public.match_schedule_notify_pair(
      v_fixture,
      'match_rescheduled',
      'Kick-off cleared — rearrange',
      v_body,
      NULL,
      'holiday_clear:' || p_fixture_id::text || ':' || coalesce(v_ko::text, '')
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'holiday clear notify %: %', p_fixture_id, SQLERRM;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'cleared', true,
    'fixture_id', p_fixture_id,
    'queue_id', v_queue_id,
    'cleared_kickoff_at', v_ko
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_holiday_ko_guard_tick()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_id bigint;
  v_n int := 0;
  v_err int := 0;
  v_res jsonb;
BEGIN
  IF NOT (
    coalesce(auth.role(), '') = 'service_role'
    OR coalesce(public.is_gpsl_admin(), false)
    OR session_user IN ('postgres', 'supabase_admin')
  ) THEN
    RAISE EXCEPTION 'Not allowed';
  END IF;

  FOR v_id IN
    SELECT f.id
    FROM public.competition_fixtures f
    JOIN public.competition_seasons sz
      ON sz.id = f.season_id
     AND sz.is_current
     AND sz.status IN ('active', 'preseason')
    JOIN public.competition_fixture_schedule s ON s.fixture_id = f.id
    WHERE f.status = 'scheduled'
      AND coalesce(f.is_void, false) = false
      AND coalesce(f.competition_type, 'league') IN ('league', 'cup')
      AND s.status = 'agreed'
      AND s.agreed_kickoff_at IS NOT NULL
      AND public.match_schedule_holiday_blocks_kickoff(f.id, s.agreed_kickoff_at)
    ORDER BY s.agreed_kickoff_at
    LIMIT 40
  LOOP
    BEGIN
      v_res := public.match_schedule_clear_agreed_for_holiday(
        v_id,
        'holiday_blocks_ko',
        jsonb_build_object('source', 'holiday_ko_guard_tick')
      );
      IF coalesce((v_res->>'cleared')::boolean, false) THEN
        v_n := v_n + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_err := v_err + 1;
      RAISE WARNING 'holiday ko guard %: %', v_id, SQLERRM;
    END;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'cleared', v_n, 'errors', v_err);
END;
$function$;

REVOKE ALL ON FUNCTION public.match_schedule_club_on_holiday_at(bigint, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_club_on_holiday_at(bigint, text, timestamptz)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.match_schedule_holiday_overlaps_ko_day(bigint, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_holiday_overlaps_ko_day(bigint, text, timestamptz)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.match_schedule_holiday_blocks_kickoff(bigint, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_holiday_blocks_kickoff(bigint, timestamptz)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.match_schedule_list_agreed_kos_overlapping_holiday(bigint, text, timestamptz, timestamptz)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_list_agreed_kos_overlapping_holiday(bigint, text, timestamptz, timestamptz)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.match_schedule_clear_agreed_for_holiday(bigint, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_clear_agreed_for_holiday(bigint, text, jsonb)
  TO service_role;

REVOKE ALL ON FUNCTION public.match_schedule_holiday_ko_guard_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_schedule_holiday_ko_guard_tick() TO service_role;

-- Preview RPC for holiday book UI
CREATE OR REPLACE FUNCTION public.club_holiday_agreed_ko_conflicts(
  p_start_date date,
  p_end_date date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text;
  v_season_id bigint;
  v_starts timestamptz;
  v_ends timestamptz;
BEGIN
  v_club := public.my_club_shortname();
  IF v_club IS NULL OR v_club = '' THEN
    RAISE EXCEPTION 'No club linked to this account';
  END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL THEN
    RAISE EXCEPTION 'Start and end dates are required';
  END IF;
  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date';
  END IF;

  SELECT s.id INTO v_season_id
  FROM public.competition_seasons s
  WHERE s.is_current = true
    AND s.status IN ('active', 'preseason')
  LIMIT 1;

  IF v_season_id IS NULL THEN
    RAISE EXCEPTION 'No current competition season';
  END IF;

  v_starts := (p_start_date::timestamp AT TIME ZONE 'Europe/London');
  v_ends := ((p_end_date + 1)::timestamp AT TIME ZONE 'Europe/London');

  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'fixture_id', x.fixture_id,
      'matchday', x.matchday,
      'gpsl_month', x.gpsl_month,
      'home_club_short_name', x.home_club_short_name,
      'away_club_short_name', x.away_club_short_name,
      'agreed_kickoff_at', x.agreed_kickoff_at,
      'opponent_short_name', x.opponent_short_name
    ) ORDER BY x.agreed_kickoff_at, x.fixture_id)
    FROM public.match_schedule_list_agreed_kos_overlapping_holiday(
      v_season_id, v_club, v_starts, v_ends
    ) x
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.club_holiday_agreed_ko_conflicts(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_holiday_agreed_ko_conflicts(date, date) TO authenticated;

-- ---------------------------------------------------------------------------
-- Holiday book / amend: confirm clears overlapping agreed KOs
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.club_holiday_book(date, date);

CREATE OR REPLACE FUNCTION public.club_holiday_book(
  p_start_date date,
  p_end_date date,
  p_confirm_clear boolean DEFAULT false
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text;
  v_season_id bigint;
  v_starts timestamptz;
  v_ends timestamptz;
  v_days integer;
  v_used integer;
  v_max integer := public.club_holiday_max_days_per_season(auth.uid());
  v_id bigint;
  v_conflicts jsonb;
  v_labels text;
  v_row record;
BEGIN
  v_club := public.my_club_shortname();
  IF v_club IS NULL OR v_club = '' THEN
    RAISE EXCEPTION 'No club linked to this account';
  END IF;

  IF p_start_date IS NULL OR p_end_date IS NULL THEN
    RAISE EXCEPTION 'Start and end dates are required';
  END IF;

  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date';
  END IF;

  IF p_start_date < (timezone('Europe/London', now()))::date THEN
    RAISE EXCEPTION 'Holiday cannot start on a past day';
  END IF;

  SELECT s.id INTO v_season_id
  FROM public.competition_seasons s
  WHERE s.is_current = true
    AND s.status IN ('active', 'preseason')
  LIMIT 1;

  IF v_season_id IS NULL THEN
    RAISE EXCEPTION 'No current competition season';
  END IF;

  v_starts := (p_start_date::timestamp AT TIME ZONE 'Europe/London');
  v_ends := ((p_end_date + 1)::timestamp AT TIME ZONE 'Europe/London');
  v_days := public.club_holiday_inclusive_days(v_starts, v_ends);

  IF v_days > v_max THEN
    RAISE EXCEPTION 'A single booking cannot exceed % days', v_max;
  END IF;

  v_used := public.club_holiday_days_used(v_season_id, v_club);
  IF v_used + v_days > v_max THEN
    RAISE EXCEPTION 'Only % days of holiday per season (% used, % requested)',
      v_max, v_used, v_days;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_season_calendar cal
    WHERE cal.season_id = v_season_id
      AND cal.unlock_at < v_ends
      AND cal.lock_at > v_starts
      AND now() >= cal.unlock_at
  ) THEN
    RAISE EXCEPTION 'Cannot book holiday for a GPSL month that has already started (Fri 19:00 UK)';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.club_owner_holidays h
    WHERE h.season_id = v_season_id
      AND h.club_short_name = v_club
      AND h.starts_at < v_ends
      AND h.ends_at > v_starts
  ) THEN
    RAISE EXCEPTION 'Holiday overlaps an existing booking for this season';
  END IF;

  IF v_ends <= now() THEN
    RAISE EXCEPTION 'Holiday must end in the future';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'fixture_id', x.fixture_id,
           'matchday', x.matchday,
           'opponent', x.opponent_short_name,
           'agreed_kickoff_at', x.agreed_kickoff_at
         ) ORDER BY x.agreed_kickoff_at), '[]'::jsonb)
  INTO v_conflicts
  FROM public.match_schedule_list_agreed_kos_overlapping_holiday(
    v_season_id, v_club, v_starts, v_ends
  ) x;

  IF jsonb_array_length(v_conflicts) > 0 AND NOT coalesce(p_confirm_clear, false) THEN
    SELECT string_agg(
             format('MD%s vs %s', coalesce(c->>'matchday', '?'), coalesce(c->>'opponent', '?')),
             ', '
           )
    INTO v_labels
    FROM jsonb_array_elements(v_conflicts) c;

    RAISE EXCEPTION
      'HOLIDAY_CLEARS_KO: These matches will be cleared / must rearrange: %. Confirm to continue.',
      coalesce(v_labels, 'agreed kick-offs');
  END IF;

  INSERT INTO public.club_owner_holidays (
    season_id, club_short_name, owner_id, starts_at, ends_at, day_count
  )
  VALUES (
    v_season_id, v_club, auth.uid(), v_starts, v_ends, v_days::smallint
  )
  RETURNING id INTO v_id;

  IF jsonb_array_length(v_conflicts) > 0 THEN
    FOR v_row IN
      SELECT (c->>'fixture_id')::bigint AS fixture_id
      FROM jsonb_array_elements(v_conflicts) c
    LOOP
      PERFORM public.match_schedule_clear_agreed_for_holiday(
        v_row.fixture_id,
        'holiday_book_clears_ko',
        jsonb_build_object('holiday_id', v_id, 'source', 'club_holiday_book')
      );
    END LOOP;
  END IF;

  RETURN v_id;
END;
$function$;

DROP FUNCTION IF EXISTS public.club_holiday_amend(bigint, date, date);

CREATE OR REPLACE FUNCTION public.club_holiday_amend(
  p_holiday_id bigint,
  p_start_date date,
  p_end_date date,
  p_confirm_clear boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text;
  v_row public.club_owner_holidays;
  v_starts timestamptz;
  v_ends timestamptz;
  v_days integer;
  v_used integer;
  v_max integer;
  v_conflicts jsonb;
  v_labels text;
  v_fx record;
BEGIN
  v_club := public.my_club_shortname();
  IF v_club IS NULL OR v_club = '' THEN
    RAISE EXCEPTION 'No club linked to this account';
  END IF;

  IF p_start_date IS NULL OR p_end_date IS NULL THEN
    RAISE EXCEPTION 'Start and end dates are required';
  END IF;

  IF p_end_date < p_start_date THEN
    RAISE EXCEPTION 'End date must be on or after start date';
  END IF;

  IF p_start_date < (timezone('Europe/London', now()))::date THEN
    RAISE EXCEPTION 'Holiday cannot start on a past day';
  END IF;

  SELECT * INTO v_row
  FROM public.club_owner_holidays h
  WHERE h.id = p_holiday_id
    AND h.club_short_name = v_club
    AND h.owner_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Holiday booking not found';
  END IF;

  IF v_row.starts_at <= now() THEN
    RAISE EXCEPTION 'Cannot amend a holiday that has already started — ask an admin';
  END IF;

  v_max := public.club_holiday_max_days_per_season(v_row.owner_id);
  v_starts := (p_start_date::timestamp AT TIME ZONE 'Europe/London');
  v_ends := ((p_end_date + 1)::timestamp AT TIME ZONE 'Europe/London');
  v_days := public.club_holiday_inclusive_days(v_starts, v_ends);

  IF v_days > v_max THEN
    RAISE EXCEPTION 'A single booking cannot exceed % days', v_max;
  END IF;

  v_used := public.club_holiday_days_used(v_row.season_id, v_club) - v_row.day_count;
  IF v_used + v_days > v_max THEN
    RAISE EXCEPTION 'Only % days of holiday per season (% used by other bookings, % requested)',
      v_max, greatest(v_used, 0), v_days;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_season_calendar cal
    WHERE cal.season_id = v_row.season_id
      AND cal.unlock_at < v_ends
      AND cal.lock_at > v_starts
      AND now() >= cal.unlock_at
  ) THEN
    RAISE EXCEPTION 'Cannot move holiday onto a GPSL month that has already started (Fri 19:00 UK)';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.club_owner_holidays h
    WHERE h.season_id = v_row.season_id
      AND h.club_short_name = v_club
      AND h.id <> p_holiday_id
      AND h.starts_at < v_ends
      AND h.ends_at > v_starts
  ) THEN
    RAISE EXCEPTION 'Holiday overlaps another booking for this season';
  END IF;

  IF v_ends <= now() THEN
    RAISE EXCEPTION 'Holiday must end in the future';
  END IF;

  IF v_starts <= now() THEN
    RAISE EXCEPTION 'Amended holiday must still start in the future';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'fixture_id', x.fixture_id,
           'matchday', x.matchday,
           'opponent', x.opponent_short_name,
           'agreed_kickoff_at', x.agreed_kickoff_at
         ) ORDER BY x.agreed_kickoff_at), '[]'::jsonb)
  INTO v_conflicts
  FROM public.match_schedule_list_agreed_kos_overlapping_holiday(
    v_row.season_id, v_club, v_starts, v_ends
  ) x;

  IF jsonb_array_length(v_conflicts) > 0 AND NOT coalesce(p_confirm_clear, false) THEN
    SELECT string_agg(
             format('MD%s vs %s', coalesce(c->>'matchday', '?'), coalesce(c->>'opponent', '?')),
             ', '
           )
    INTO v_labels
    FROM jsonb_array_elements(v_conflicts) c;

    RAISE EXCEPTION
      'HOLIDAY_CLEARS_KO: These matches will be cleared / must rearrange: %. Confirm to continue.',
      coalesce(v_labels, 'agreed kick-offs');
  END IF;

  UPDATE public.club_owner_holidays
  SET starts_at = v_starts, ends_at = v_ends, day_count = v_days::smallint
  WHERE id = p_holiday_id;

  IF jsonb_array_length(v_conflicts) > 0 THEN
    FOR v_fx IN
      SELECT (c->>'fixture_id')::bigint AS fixture_id
      FROM jsonb_array_elements(v_conflicts) c
    LOOP
      PERFORM public.match_schedule_clear_agreed_for_holiday(
        v_fx.fixture_id,
        'holiday_amend_clears_ko',
        jsonb_build_object('holiday_id', p_holiday_id, 'source', 'club_holiday_amend')
      );
    END LOOP;
  END IF;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.club_holiday_book(date, date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.club_holiday_amend(bigint, date, date, boolean) TO authenticated;

-- ---------------------------------------------------------------------------
-- Result-late: played fixtures only (surgical)
-- ---------------------------------------------------------------------------
DO $result$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('status = ''played''' IN v_def) > 0
     AND position('status IN (''scheduled'', ''played'')' IN v_def) = 0 THEN
    RAISE NOTICE 'result tick already played-only';
    RETURN;
  END IF;

  v_old := 'WHERE f.status IN (''scheduled'', ''played'')';
  v_new := 'WHERE f.status = ''played''';

  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'result tick: status filter needle not found';
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$result$;

-- Also skip if holiday would have blocked the play-at / agreed KO (belt + braces)
DO $result2$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('holiday_blocks_kickoff' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$
      v_play := public.match_video_play_at(v_r.id);
      v_lock := public.match_video_due_lock_at(v_r.id);
      IF v_play IS NULL OR v_lock IS NULL OR v_play > now() OR v_lock > now() THEN
        CONTINUE;
      END IF;
$old$, E'\r\n', E'\n');

  v_new := replace($new$
      v_play := public.match_video_play_at(v_r.id);
      v_lock := public.match_video_due_lock_at(v_r.id);
      IF v_play IS NULL OR v_lock IS NULL OR v_play > now() OR v_lock > now() THEN
        CONTINUE;
      END IF;

      -- Hard rule: holiday covering the play/KO day voids result deadlines
      IF to_regprocedure('public.match_schedule_holiday_blocks_kickoff(bigint,timestamptz)') IS NOT NULL
         AND public.match_schedule_holiday_blocks_kickoff(v_r.id, v_play) THEN
        v_skipped := v_skipped + 1;
        CONTINUE;
      END IF;
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE WARNING 'result tick: play/lock needle not found — holiday skip not injected';
    RETURN;
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$result2$;

-- ---------------------------------------------------------------------------
-- Check-in forfeit: holiday clears KO; both-miss soft-holds fines
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fixture_try_checkin_forfeit(p_fixture_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures;
  v_kickoff timestamptz;
  v_window_end timestamptz;
  v_home_in boolean;
  v_away_in boolean;
  v_loser text;
  v_winner text;
  v_attempt integer := 1;
  v_manual boolean := false;
  v_home_res jsonb;
  v_away_res jsonb;
  v_one_res jsonb;
  v_new_event boolean := false;
  v_clear jsonb;
BEGIN
  SELECT * INTO v_fixture FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND OR v_fixture.status <> 'scheduled' THEN
    RETURN false;
  END IF;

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

  PERFORM public.match_schedule_clear_no_show_if_played(p_fixture_id);

  IF to_regprocedure('public.match_schedule_play_now_session_tick(bigint)') IS NOT NULL THEN
    PERFORM public.match_schedule_play_now_session_tick(p_fixture_id);
  END IF;

  IF to_regprocedure('public.match_schedule_play_now_ko_suspended(bigint)') IS NOT NULL
     AND public.match_schedule_play_now_ko_suspended(p_fixture_id) THEN
    RETURN false;
  END IF;

  IF to_regprocedure('public.fixture_is_manual_black_box(bigint)') IS NOT NULL THEN
    v_manual := public.fixture_is_manual_black_box(p_fixture_id);
  END IF;

  v_kickoff := public.match_schedule_agreed_kickoff(p_fixture_id);
  IF v_kickoff IS NULL THEN
    PERFORM public.match_schedule_clear_no_show(p_fixture_id);
    RETURN false;
  END IF;

  -- Hard rule: holiday ∩ KO day → clear KO, no check-in fine, force rearrange
  IF public.match_schedule_holiday_blocks_kickoff(p_fixture_id, v_kickoff) THEN
    v_clear := public.match_schedule_clear_agreed_for_holiday(
      p_fixture_id,
      'holiday_blocks_ko',
      jsonb_build_object('source', 'fixture_try_checkin_forfeit', 'kickoff_at', v_kickoff)
    );
    RETURN coalesce((v_clear->>'cleared')::boolean, false);
  END IF;

  v_window_end := v_kickoff + (public.match_schedule_checkin_minutes() || ' minutes')::interval;
  IF now() < v_window_end THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = p_fixture_id AND c.club_short_name = v_fixture.home_club_short_name
  ) INTO v_home_in;
  SELECT EXISTS (
    SELECT 1 FROM public.competition_fixture_checkin c
    WHERE c.fixture_id = p_fixture_id AND c.club_short_name = v_fixture.away_club_short_name
  ) INTO v_away_in;

  IF v_home_in AND v_away_in THEN
    PERFORM public.match_schedule_clear_no_show(p_fixture_id);
    RETURN false;
  END IF;

  IF v_manual THEN
    RETURN false;
  END IF;

  SELECT coalesce(s.play_attempt_count, 1) INTO v_attempt
  FROM public.competition_fixture_schedule s WHERE s.fixture_id = p_fixture_id;
  IF v_attempt < 1 THEN v_attempt := 1; END IF;

  IF NOT v_home_in AND NOT v_away_in THEN
    -- Soft admin queue: hold noshow fines until admin clears allow_fines for this KO
    IF NOT EXISTS (
      SELECT 1
      FROM public.fixture_admin_review_queue q
      WHERE q.fixture_id = p_fixture_id
        AND q.reason = 'both_miss_checkin'
        AND q.cleared_at IS NOT NULL
        AND coalesce(q.allow_fines, false) = true
        AND q.details->>'kickoff_at' IS NOT DISTINCT FROM v_kickoff::text
    ) THEN
      PERFORM public.fixture_admin_review_enqueue(
        p_fixture_id,
        'both_miss_checkin',
        jsonb_build_object(
          'kickoff_at', v_kickoff,
          'source', 'fixture_try_checkin_forfeit'
        )
      );

      IF public.fixture_admin_review_fines_held(p_fixture_id, 'both_miss_checkin') THEN
        UPDATE public.competition_fixture_schedule s
        SET admin_result_unlock_at = coalesce(s.admin_result_unlock_at, now()),
            admin_result_unlock_note = coalesce(
              s.admin_result_unlock_note,
              'both_miss_held: admin review before fines; either club may submit or reschedule'
            ),
            updated_at = now()
        WHERE s.fixture_id = p_fixture_id;

        PERFORM public.match_schedule_clear_no_show(p_fixture_id);
        RETURN true;
      END IF;
    END IF;

    v_home_res := public.match_schedule_apply_club_noshow(
      p_fixture_id, v_fixture.home_club_short_name, v_kickoff, v_attempt, true
    );
    v_away_res := public.match_schedule_apply_club_noshow(
      p_fixture_id, v_fixture.away_club_short_name, v_kickoff, v_attempt, true
    );
    v_new_event := NOT (
      coalesce((v_home_res->>'deduped')::boolean, false)
      AND coalesce((v_away_res->>'deduped')::boolean, false)
    );
    IF v_new_event THEN
      PERFORM public.match_schedule_bump_attempt_on_noshow(p_fixture_id);
      PERFORM public.gpsl_discord_post_club_fixture_checkin_miss(p_fixture_id, 'both');
    END IF;

    PERFORM public.match_schedule_clear_no_show(p_fixture_id);

    UPDATE public.competition_fixture_schedule s
    SET admin_result_unlock_at = coalesce(s.admin_result_unlock_at, now()),
        admin_result_unlock_note = coalesce(
          s.admin_result_unlock_note,
          'both_miss_auto: either club may submit or reschedule; fines/strikes kept'
        ),
        updated_at = now()
    WHERE s.fixture_id = p_fixture_id;

    RETURN true;
  END IF;

  IF v_home_in AND NOT v_away_in THEN
    v_loser := v_fixture.away_club_short_name;
    v_winner := v_fixture.home_club_short_name;
  ELSE
    v_loser := v_fixture.home_club_short_name;
    v_winner := v_fixture.away_club_short_name;
  END IF;

  UPDATE public.competition_fixture_schedule
  SET no_show_club_short_name = v_loser,
      no_show_kickoff_at = v_kickoff,
      updated_at = now()
  WHERE fixture_id = p_fixture_id;

  v_one_res := public.match_schedule_apply_club_noshow(
    p_fixture_id, v_loser, v_kickoff, v_attempt, false
  );

  IF coalesce((v_one_res->>'ok')::boolean, false)
     AND NOT coalesce((v_one_res->>'deduped')::boolean, false)
     AND NOT coalesce((v_one_res->>'skipped')::boolean, false)
     AND EXISTS (
       SELECT 1 FROM public.competition_fixtures f
       WHERE f.id = p_fixture_id AND f.status = 'scheduled'
     )
  THEN
    PERFORM public.match_schedule_bump_attempt_on_noshow(p_fixture_id);
    PERFORM public.gpsl_discord_post_club_fixture_checkin_miss(
      p_fixture_id,
      CASE WHEN v_home_in THEN 'away' ELSE 'home' END
    );
  END IF;

  UPDATE public.competition_fixture_schedule s
  SET admin_result_unlock_at = coalesce(s.admin_result_unlock_at, now()),
      admin_result_unlock_note = coalesce(
        s.admin_result_unlock_note,
        format(
          'onesided_checkin_auto: %s may submit or either may reschedule; %s missed check-in',
          upper(v_winner),
          upper(v_loser)
        )
      ),
      updated_at = now()
  WHERE s.fixture_id = p_fixture_id;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.fixture_try_checkin_forfeit(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fixture_try_checkin_forfeit(bigint)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Accept KO inside a known holiday → block (must rearrange / pick another time)
-- ---------------------------------------------------------------------------
DO $accept$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.fixture_schedule_accept(bigint)'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('holiday_blocks_ko' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$
  IF v_proposal.kickoff_at <= now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'kickoff_passed',
      'message', 'That kick-off has already passed, so it cannot be accepted. Press Counter / schedule and send a new time.'
    );
  END IF;

  PERFORM public.match_schedule_assert_kickoff_valid(v_proposal.fixture_id, v_proposal.kickoff_at);
$old$, E'\r\n', E'\n');

  v_new := replace($new$
  IF v_proposal.kickoff_at <= now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'kickoff_passed',
      'message', 'That kick-off has already passed, so it cannot be accepted. Press Counter / schedule and send a new time.'
    );
  END IF;

  IF to_regprocedure('public.match_schedule_holiday_blocks_kickoff(bigint,timestamptz)') IS NOT NULL
     AND public.match_schedule_holiday_blocks_kickoff(v_proposal.fixture_id, v_proposal.kickoff_at) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'holiday_blocks_ko',
      'message', 'That kick-off falls on a club holiday. Pick another time — this match must rearrange.'
    );
  END IF;

  PERFORM public.match_schedule_assert_kickoff_valid(v_proposal.fixture_id, v_proposal.kickoff_at);
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'fixture_schedule_accept: kickoff_passed needle not found';
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$accept$;

-- Mutual override apply: block holiday KO
DO $mutual$
DECLARE
  v_oid regprocedure;
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_oid := to_regprocedure('public.match_schedule_mutual_override_apply(bigint)');
  IF v_oid IS NULL THEN
    RETURN;
  END IF;

  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  IF position('holiday_blocks_ko' IN v_def) > 0 THEN
    RETURN;
  END IF;

  -- Best-effort: inject before agreed_kickoff update if present
  IF position('agreed_kickoff_at =' IN v_def) = 0 THEN
    RAISE WARNING 'mutual override apply: no agreed_kickoff_at assignment';
    RETURN;
  END IF;

  -- Skip surgical if too risky; holiday_ko_guard_tick will clear after apply
  RAISE NOTICE 'mutual override: relying on holiday_ko_guard_tick post-clear';
END;
$mutual$;

-- ---------------------------------------------------------------------------
-- Checklist flags: Opponent on holiday / Opponent no-show / You must rearrange
-- ---------------------------------------------------------------------------
DO $check$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('''must_rearrange''' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$
    IF FOUND THEN
      v_flags := v_flags || jsonb_build_array(jsonb_build_object('key', 'opp_holiday', 'level', 'info',
        'text', 'Opponent on holiday until ' || to_char(v_hol.ends_at AT TIME ZONE 'Europe/London', 'Dy DD Mon')));
    END IF;

    -- Summarise
$old$, E'\r\n', E'\n');

  v_new := replace($new$
    IF FOUND THEN
      v_flags := v_flags || jsonb_build_array(jsonb_build_object('key', 'opp_holiday', 'level', 'info',
        'text', 'Opponent on holiday until ' || to_char(v_hol.ends_at AT TIME ZONE 'Europe/London', 'Dy DD Mon')));
    END IF;

    IF v_sch_found
       AND v_sch.no_show_club_short_name IS NOT NULL
       AND upper(btrim(v_sch.no_show_club_short_name)) = v_opp THEN
      v_flags := v_flags || jsonb_build_array(jsonb_build_object(
        'key', 'opp_noshow',
        'level', 'warn',
        'text', 'Opponent no-show',
        'href', v_schedule_href
      ));
    END IF;

    IF (
         v_sch_found
         AND coalesce(v_sch.status, '') = 'unscheduled'
         AND (
           position('holiday_blocks_ko' IN coalesce(v_sch.admin_result_unlock_note, '')) > 0
           OR (
             to_regprocedure('public.fixture_admin_review_open(bigint,text)') IS NOT NULL
             AND (
               public.fixture_admin_review_open(r.id, 'holiday_blocks_ko')
               OR public.fixture_admin_review_open(r.id, 'holiday_book_clears_ko')
               OR public.fixture_admin_review_open(r.id, 'holiday_amend_clears_ko')
             )
           )
         )
       )
       OR (
         to_regprocedure('public.match_schedule_holiday_blocks_kickoff(bigint,timestamptz)') IS NOT NULL
         AND v_sch_found
         AND v_sch.agreed_kickoff_at IS NOT NULL
         AND public.match_schedule_holiday_blocks_kickoff(r.id, v_sch.agreed_kickoff_at)
       )
    THEN
      v_flags := v_flags || jsonb_build_array(jsonb_build_object(
        'key', 'must_rearrange',
        'level', 'warn',
        'text', 'You must rearrange',
        'href', v_schedule_href
      ));
    END IF;

    -- Summarise
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE WARNING 'checklist: opp_holiday needle not found — flags not injected';
    RETURN;
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$check$;

-- ---------------------------------------------------------------------------
-- Wire holiday KO guard into check-in close cron path
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_schedule_process_closed_checkins()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_id bigint;
  v_n int := 0;
  v_err int := 0;
  v_holiday jsonb := '{}'::jsonb;
BEGIN
  IF to_regprocedure('public.match_schedule_holiday_ko_guard_tick()') IS NOT NULL THEN
    BEGIN
      v_holiday := public.match_schedule_holiday_ko_guard_tick();
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'holiday ko guard in checkin close: %', SQLERRM;
      v_holiday := jsonb_build_object('ok', false, 'error', SQLERRM);
    END;
  END IF;

  FOR v_id IN
    SELECT f.id
    FROM public.competition_fixtures f
    JOIN public.competition_fixture_schedule sch ON sch.fixture_id = f.id
    WHERE f.status = 'scheduled'
      AND sch.status = 'agreed'
      AND sch.agreed_kickoff_at IS NOT NULL
      AND sch.agreed_kickoff_at
          + (public.match_schedule_checkin_minutes() || ' minutes')::interval
          <= now()
      AND sch.agreed_kickoff_at > now() - interval '24 hours'
      AND NOT (
        EXISTS (
          SELECT 1 FROM public.competition_fixture_checkin c
          WHERE c.fixture_id = f.id
            AND c.club_short_name = f.home_club_short_name
        )
        AND EXISTS (
          SELECT 1 FROM public.competition_fixture_checkin c
          WHERE c.fixture_id = f.id
            AND c.club_short_name = f.away_club_short_name
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.competition_fixture_no_show_events e
        WHERE e.fixture_id = f.id
          AND e.kickoff_at = sch.agreed_kickoff_at
      )
    ORDER BY sch.agreed_kickoff_at
    LIMIT 20
  LOOP
    BEGIN
      PERFORM public.fixture_try_checkin_forfeit(v_id);
      v_n := v_n + 1;
    EXCEPTION WHEN OTHERS THEN
      v_err := v_err + 1;
      RAISE WARNING 'closed check-in %: %', v_id, SQLERRM;
    END;
  END LOOP;

  IF v_n > 0 AND to_regprocedure('public.gpsl_discord_feed_request_flush()') IS NOT NULL THEN
    BEGIN
      PERFORM public.gpsl_discord_feed_request_flush();
    EXCEPTION WHEN OTHERS THEN
    END;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'checked', v_n,
    'errors', v_err,
    'holiday_guard', v_holiday
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.match_schedule_process_closed_checkins() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_process_closed_checkins() TO postgres, service_role;

DO $cron$
DECLARE
  v_job record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    RAISE WARNING 'pg_cron not enabled';
    RETURN;
  END IF;

  FOR v_job IN
    SELECT jobid FROM cron.job WHERE jobname = 'gpsl-holiday-ko-guard'
  LOOP
    PERFORM cron.unschedule(v_job.jobid);
  END LOOP;

  PERFORM cron.schedule(
    'gpsl-holiday-ko-guard',
    '*/15 * * * *',
    $$SELECT public.match_schedule_holiday_ko_guard_tick();$$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Could not schedule holiday ko guard: %', SQLERRM;
END;
$cron$;

-- First pass now
SELECT public.match_schedule_holiday_ko_guard_tick() AS holiday_guard_first_run;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'holiday_blocks', to_regprocedure('public.match_schedule_holiday_blocks_kickoff(bigint,timestamptz)') IS NOT NULL,
  'holiday_book_3arg', to_regprocedure('public.club_holiday_book(date,date,boolean)') IS NOT NULL,
  'admin_queue', to_regprocedure('public.admin_list_fixture_review_queue(boolean)') IS NOT NULL,
  'result_played_only',
    position('status = ''played''' IN pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure)) > 0
    AND position('status IN (''scheduled'', ''played'')' IN pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure)) = 0,
  'accept_holiday',
    position('holiday_blocks_ko' IN pg_get_functiondef('public.fixture_schedule_accept(bigint)'::regprocedure)) > 0,
  'checklist_rearrange',
    position('must_rearrange' IN pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure)) > 0,
  'cron_holiday',
    EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'gpsl-holiday-ko-guard')
) AS verify;
