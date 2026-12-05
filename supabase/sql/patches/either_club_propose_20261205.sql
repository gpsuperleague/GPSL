-- Either club may propose kick-off times (including before the play month).
-- No fine for missing an advance / prior-month proposal.
-- If nobody has proposed by the end of the play window, both clubs take a no-proposal strike.
-- Safe re-run.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_schedule_anyone_first_proposal_at(
  p_fixture_id bigint,
  p_before timestamptz DEFAULT now()
)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT min(p.created_at)
  FROM public.competition_fixture_schedule_proposal p
  WHERE p.fixture_id = p_fixture_id
    AND p.status <> 'withdrawn'
    AND p.created_at < p_before;
$function$;

CREATE OR REPLACE FUNCTION public.match_schedule_anyone_has_proposed(
  p_fixture_id bigint,
  p_before timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT public.match_schedule_anyone_first_proposal_at(p_fixture_id, p_before) IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION public.match_schedule_anyone_first_proposal_at(bigint, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.match_schedule_anyone_has_proposed(bigint, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_anyone_first_proposal_at(bigint, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.match_schedule_anyone_has_proposed(bigint, timestamptz) TO authenticated, service_role;

-- Away may open whenever the match is still scheduled and unblocked.
CREATE OR REPLACE FUNCTION public.match_schedule_away_may_open_proposal(p_fixture_id bigint)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_f public.competition_fixtures;
BEGIN
  SELECT * INTO v_f FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND OR v_f.status IS DISTINCT FROM 'scheduled' THEN
    RETURN false;
  END IF;
  IF to_regprocedure('public.fixture_is_manual_black_box(bigint)') IS NOT NULL
     AND public.fixture_is_manual_black_box(p_fixture_id) THEN
    RETURN false;
  END IF;
  IF to_regprocedure('public.competition_fixture_involves_vacant_club(bigint)') IS NOT NULL
     AND public.competition_fixture_involves_vacant_club(p_fixture_id) THEN
    RETURN false;
  END IF;
  -- Either club can open; a live pending proposal is handled by schedule status.
  RETURN true;
END;
$function$;

-- Strike note label: drop "home only" wording (keep forfeit body intact).
DO $strike$
DECLARE
  v_oid oid;
  v_def text;
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'match_schedule_on_strike'
  ORDER BY length(p.prosrc) DESC
  LIMIT 1;
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'match_schedule_on_strike not found';
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), E'\r\n', E'\n');
  IF position('WHEN p_reason = ''no_proposal'' THEN ''No home proposal''' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'WHEN p_reason = ''no_proposal'' THEN ''No home proposal''',
      'WHEN p_reason = ''no_proposal'' THEN ''No proposal'''
    );
  END IF;
  IF position('Either club can propose.' IN v_def) = 0
     AND position('A third on this fixture forfeits it and adds ₿1m.' IN v_def) > 0 THEN
    v_def := replace(
      v_def,
      'A third on this fixture forfeits it and adds ₿1m.',
      'A third on this fixture forfeits it and adds ₿1m. Either club can propose.'
    );
  END IF;
  EXECUTE v_def;
END
$strike$;

-- Propose/context gates are in either_club_propose_gate_20261205.sql

-- ---------------------------------------------------------------------------
-- Deadlines: propose-by is end of play window; either-club rule label
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_schedule_fixture_deadlines(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_f public.competition_fixtures;
  v_play_unlock timestamptz;
  v_play_lock timestamptz;
  v_play_sort int;
  v_grace int;
  v_final_lock timestamptz;
  v_final_month text;
  v_agreed boolean;
  v_anyone_proposed boolean := false;
  v_is_cup boolean;
BEGIN
  SELECT * INTO v_f FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  SELECT cal.unlock_at, cal.lock_at
  INTO v_play_unlock, v_play_lock
  FROM public.competition_season_calendar cal
  WHERE cal.season_id = v_f.season_id
    AND lower(btrim(cal.gpsl_month)) = lower(btrim(v_f.gpsl_month));

  v_play_sort := public.competition_gpsl_month_sort(v_f.gpsl_month);
  v_grace := public.match_schedule_play_grace_months(v_f.competition_type, v_f.gpsl_month);
  v_is_cup := lower(btrim(coalesce(v_f.competition_type, ''))) = 'cup';

  SELECT cal.lock_at, cal.gpsl_month
  INTO v_final_lock, v_final_month
  FROM public.competition_season_calendar cal
  WHERE cal.season_id = v_f.season_id
    AND public.competition_gpsl_month_sort(cal.gpsl_month) <= v_play_sort + v_grace
  ORDER BY public.competition_gpsl_month_sort(cal.gpsl_month) DESC
  LIMIT 1;

  v_agreed := EXISTS (
    SELECT 1 FROM public.competition_fixture_schedule s
    WHERE s.fixture_id = p_fixture_id AND s.status = 'agreed'
  );

  v_anyone_proposed := public.match_schedule_anyone_has_proposed(p_fixture_id, now());

  RETURN jsonb_build_object(
    'ok', true,
    'fixture_id', p_fixture_id,
    'gpsl_month', v_f.gpsl_month,
    'propose_by', CASE WHEN v_is_cup THEN v_final_lock ELSE v_play_lock END,
    'late_fee_from', NULL,
    'arrangement_rule', 'either_club_play_lock',
    'play_month_lock', v_play_lock,
    'final_play_lock', v_final_lock,
    'final_play_month', v_final_month,
    'grace_months', v_grace,
    'home_has_proposed', v_anyone_proposed,
    'anyone_has_proposed', v_anyone_proposed,
    'agreed', v_agreed
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.match_schedule_fixture_deadlines(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_schedule_fixture_deadlines(bigint) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Arrangement fines: no prior-month advance fine; both clubs at play-window end
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_enforce_scheduling_arrangement_fines(
  p_season_id bigint,
  p_closed_gpsl_month text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_closed_sort smallint;
  v_closed_lock timestamptz;
  v_f record;
  v_first_at timestamptz;
  v_is_arrangement_deadline boolean;
  v_tariff_code text;
  v_note_key text;
  v_note_body text;
  v_opponent text;
  v_apply jsonb;
  v_fined jsonb := '[]'::jsonb;
  v_skipped int := 0;
  v_holiday int := 0;
  v_grace int := 0;
  v_play_label text;
  v_closed_label text;
  v_club text;
  v_clubs text[];
BEGIN
  v_closed_sort := public.competition_gpsl_month_sort(p_closed_gpsl_month);
  IF v_closed_sort IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_closed_month');
  END IF;

  SELECT c.lock_at INTO v_closed_lock
  FROM public.competition_season_calendar c
  WHERE c.season_id = p_season_id
    AND c.gpsl_month = p_closed_gpsl_month;

  IF v_closed_lock IS NULL OR v_closed_lock > now() THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'month_not_closed',
      'closed_gpsl_month', p_closed_gpsl_month
    );
  END IF;

  v_closed_label := public.competition_gpsl_month_label(p_closed_gpsl_month);

  FOR v_f IN
    SELECT
      f.id,
      f.matchday,
      f.gpsl_month,
      f.competition_type,
      f.home_club_short_name,
      f.away_club_short_name,
      public.competition_gpsl_month_sort(f.gpsl_month) AS play_sort,
      cal_play.unlock_at AS play_unlock_at
    FROM public.competition_fixtures f
    JOIN public.competition_season_calendar cal_play
      ON cal_play.season_id = f.season_id
     AND cal_play.gpsl_month = f.gpsl_month
    WHERE f.season_id = p_season_id
      AND f.competition_type IN ('league', 'cup')
      AND f.status = 'scheduled'
      AND public.competition_gpsl_month_sort(f.gpsl_month) <= v_closed_sort + 1
      AND (
        EXISTS (
          SELECT 1 FROM public."Clubs" c
          WHERE c."ShortName" = f.home_club_short_name AND c.owner_id IS NOT NULL
        )
        OR EXISTS (
          SELECT 1 FROM public."Clubs" c
          WHERE c."ShortName" = f.away_club_short_name AND c.owner_id IS NOT NULL
        )
      )
  LOOP
    IF EXISTS (
      SELECT 1 FROM public.competition_fixture_schedule s
      WHERE s.fixture_id = v_f.id AND s.status = 'agreed'
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_first_at := public.match_schedule_anyone_first_proposal_at(v_f.id, v_closed_lock);
    v_play_label := public.competition_gpsl_month_label(v_f.gpsl_month);
    v_is_arrangement_deadline := (v_f.play_sort = v_closed_sort + 1);
    v_tariff_code := NULL;

    -- Cup: fine only when the full play + grace window has closed with no proposal.
    IF lower(coalesce(v_f.competition_type, 'league')) = 'cup' THEN
      IF v_first_at IS NULL
         AND v_closed_sort >= v_f.play_sort
             + public.match_schedule_play_grace_months(v_f.competition_type, v_f.gpsl_month)
      THEN
        v_tariff_code := 'match_mgmt_no_proposal';
      END IF;
    -- League: no fine for missing the old prior-month / advance proposal.
    ELSIF v_is_arrangement_deadline THEN
      v_tariff_code := NULL;
    -- League: both clubs if the play month itself closed with nobody proposing.
    ELSIF v_closed_sort >= v_f.play_sort THEN
      IF v_first_at IS NULL THEN
        v_tariff_code := 'match_mgmt_no_proposal';
      END IF;
    END IF;

    -- proposal strike cutover: 2026-11-12 19:00:00+00 — both clubs
    IF v_tariff_code = 'match_mgmt_no_proposal'
       AND v_closed_lock >= '2026-11-12 19:00:00+00'::timestamptz
       AND NOT (
         to_regprocedure('public.fixture_is_manual_black_box(bigint)') IS NOT NULL
         AND public.fixture_is_manual_black_box(v_f.id)
       ) THEN
      IF v_first_at IS NOT NULL THEN
        v_tariff_code := NULL;
      ELSE
        v_clubs := ARRAY[v_f.home_club_short_name, v_f.away_club_short_name];
        FOREACH v_club IN ARRAY v_clubs LOOP
          IF NOT EXISTS (
            SELECT 1 FROM public."Clubs" c
            WHERE c."ShortName" = v_club AND c.owner_id IS NOT NULL
          ) THEN
            CONTINUE;
          END IF;
          IF public.match_schedule_club_on_holiday_for_month(
            p_season_id, v_club, p_closed_gpsl_month
          ) THEN
            v_holiday := v_holiday + 1;
            CONTINUE;
          END IF;
          IF public.club_scheduling_fines_in_new_owner_grace(
            p_season_id, v_club, p_closed_gpsl_month
          ) THEN
            v_grace := v_grace + 1;
            CONTINUE;
          END IF;
          IF to_regprocedure('public.match_schedule_fixture_deadlines_suppressed_for_club(bigint,text)') IS NOT NULL
             AND public.match_schedule_fixture_deadlines_suppressed_for_club(v_f.id, v_club) THEN
            v_skipped := v_skipped + 1;
            CONTINUE;
          END IF;
          PERFORM public.match_schedule_record_proposal_strike(
            v_f.id, v_club, p_closed_gpsl_month
          );
          v_fined := v_fined || jsonb_build_array(
            jsonb_build_object(
              'fixture_id', v_f.id,
              'club', v_club,
              'tariff', 'match_strike',
              'reason', 'no_proposal_both'
            )
          );
        END LOOP;
        v_tariff_code := NULL;
      END IF;
    END IF;

    IF v_tariff_code IS NOT NULL
       AND to_regprocedure('public.fixture_is_manual_black_box(bigint)') IS NOT NULL
       AND public.fixture_is_manual_black_box(v_f.id) THEN
      v_tariff_code := NULL;
    END IF;

    IF v_tariff_code IS NULL THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    -- Legacy tariff path (pre-cutover locks only).
    v_note_key := format(
      'sched_arrangement:%s:%s:%s',
      p_closed_gpsl_month, v_f.id, v_tariff_code
    );

    IF EXISTS (
      SELECT 1 FROM public.competition_fine_applied fa
      WHERE fa.fixture_id = v_f.id
        AND fa.tariff_code = v_tariff_code
        AND fa.note LIKE v_note_key || '%'
    ) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    v_opponent := coalesce(
      public.club_display_name(v_f.away_club_short_name),
      v_f.away_club_short_name
    );

    v_note_body := format(
      '%s|GPSL %s closed · %s fixture · MD%s vs %s · No proposal',
      v_note_key,
      v_closed_label,
      v_play_label,
      v_f.matchday,
      v_opponent
    );

    v_apply := public.competition_apply_club_fine_tariff(
      v_f.home_club_short_name,
      v_tariff_code,
      NULL,
      v_note_body,
      v_f.id,
      p_season_id
    );

    v_fined := v_fined || jsonb_build_array(
      jsonb_build_object(
        'fixture_id', v_f.id,
        'club', v_f.home_club_short_name,
        'tariff', v_tariff_code,
        'apply', v_apply
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'closed_gpsl_month', p_closed_gpsl_month,
    'fined', v_fined,
    'skipped', v_skipped,
    'holiday_suppressed', v_holiday,
    'new_owner_grace_suppressed', v_grace,
    'rule', 'either_club_play_lock'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_enforce_scheduling_arrangement_fines(bigint, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_enforce_scheduling_arrangement_fines(bigint, text)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Neutralise old advance-proposal strikes that already landed this week cycle
-- (prior-month lock fines where strike month is before the fixture play month).
-- Money already taken is left alone; ease_in_void stops them counting.
-- ---------------------------------------------------------------------------
UPDATE public.competition_fixture_proposal_strikes s
SET ease_in_void = true
FROM public.competition_fixtures f
WHERE s.fixture_id = f.id
  AND f.season_id = 1
  AND NOT coalesce(s.ease_in_void, false)
  AND public.competition_gpsl_month_sort(s.gpsl_month)
      < public.competition_gpsl_month_sort(f.gpsl_month)
  AND s.created_at >= '2026-11-26 00:00:00+00'::timestamptz;

SELECT jsonb_build_object(
  'anyone_fn', to_regprocedure('public.match_schedule_anyone_has_proposed(bigint,timestamptz)') IS NOT NULL,
  'away_open', (
    SELECT position('Either club can open' IN replace(prosrc, E'\r\n', E'\n')) > 0
      OR position('RETURN true' IN replace(prosrc, E'\r\n', E'\n')) > 0
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'match_schedule_away_may_open_proposal'
    LIMIT 1
  ),
  'fines_rule', (
    SELECT position('either_club_play_lock' IN replace(prosrc, E'\r\n', E'\n')) > 0
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'competition_enforce_scheduling_arrangement_fines'
    ORDER BY length(p.prosrc) DESC LIMIT 1
  ),
  'voided_prior_month_strikes', (
    SELECT count(*) FROM public.competition_fixture_proposal_strikes s
    JOIN public.competition_fixtures f ON f.id = s.fixture_id
    WHERE s.ease_in_void
      AND public.competition_gpsl_month_sort(s.gpsl_month)
          < public.competition_gpsl_month_sort(f.gpsl_month)
      AND s.created_at >= '2026-11-26 00:00:00+00'::timestamptz
  ),
  'ready', true
) AS ready;
