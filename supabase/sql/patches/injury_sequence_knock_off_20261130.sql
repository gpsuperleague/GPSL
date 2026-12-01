-- =============================================================================
-- Injury absences: one slot per match, in calendar order (2026-11-30)
--
-- The length is fixed when the injury is issued (matches_out, then
-- recovery_matches). A club doctor's automatic −1 is already in matches_out.
-- A specialist token already used stays off, taken from the out phase first.
--
-- Those slots stick to the next that many club matches after the injury
-- match: GPSL month, cup before league, matchday, fixture id. A played match,
-- a completed match, and a walkover knock off that slot. A void or a
-- cancelled match is not in the sequence. Later matchdays do not take the
-- place of one already played.
--
-- Safe re-run. Then rebuilds every active injury in the current season.
-- =============================================================================

SET statement_timeout = '180s';

CREATE OR REPLACE FUNCTION public.competition_injury_assign_fixtures(
  p_injury_id bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_inj public.competition_player_injuries%rowtype;
  v_season_id bigint;
  v_fx record;
  v_out int;
  v_rec int;
  v_cut int := 0;
  v_from_out int;
  v_len int;
  v_seq int := 0;
  v_left_out int := 0;
  v_left_rec int := 0;
  v_phase text;
  v_has_src boolean;
BEGIN
  SELECT * INTO v_inj FROM public.competition_player_injuries WHERE id = p_injury_id;
  IF NOT FOUND OR v_inj.status IS DISTINCT FROM 'active' THEN
    RETURN;
  END IF;

  v_out := greatest(coalesce(v_inj.matches_out, v_inj.matches_out_remaining, 0), 0);
  v_rec := greatest(coalesce(v_inj.recovery_matches, v_inj.recovery_remaining, 0), 0);

  IF to_regclass('public.club_medical_token_use') IS NOT NULL THEN
    SELECT coalesce(sum(u.matches_removed), 0)
    INTO v_cut
    FROM public.club_medical_token_use u
    WHERE u.injury_id = p_injury_id;
  END IF;

  v_from_out := least(greatest(v_cut, 0), v_out);
  v_out := v_out - v_from_out;
  v_rec := greatest(v_rec - least(greatest(v_cut, 0) - v_from_out, v_rec), 0);
  v_len := v_out + v_rec;

  SELECT s.id INTO v_season_id
  FROM public.competition_seasons s
  WHERE s.is_current = true
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_season_id IS NULL THEN
    v_season_id := coalesce(v_inj.season_id, v_inj.incurred_season_id);
  END IF;

  v_has_src := v_inj.source_fixture_id IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.competition_fixtures src
      WHERE src.id = v_inj.source_fixture_id
    );

  DELETE FROM public.competition_player_injury_fixtures
  WHERE injury_id = p_injury_id;

  IF v_len > 0 AND v_season_id IS NOT NULL THEN
    FOR v_fx IN
      SELECT q.id, q.knocked
      FROM (
        SELECT
          f.id,
          (
            lower(coalesce(f.status, '')) IN ('played', 'completed', 'forfeit')
            OR coalesce(f.is_forfeit, false)
          ) AS knocked,
          row_number() OVER (
            ORDER BY
              coalesce(public.competition_gpsl_month_sort(f.gpsl_month), 99),
              CASE WHEN f.competition_type = 'cup' THEN 0 ELSE 1 END,
              coalesce(f.matchday, 9999),
              f.id
          ) AS rn
        FROM public.competition_fixtures f
        WHERE f.season_id = v_season_id
          AND (
            f.home_club_short_name = v_inj.club_short_name
            OR f.away_club_short_name = v_inj.club_short_name
          )
          AND coalesce(f.is_void, false) = false
          AND lower(coalesce(f.status, '')) IS DISTINCT FROM 'cancelled'
          AND (
            to_regprocedure('public.competition_injury_is_preseason_month(text)') IS NULL
            OR NOT public.competition_injury_is_preseason_month(f.gpsl_month)
          )
          AND (
            NOT v_has_src
            OR (
              coalesce(public.competition_gpsl_month_sort(f.gpsl_month), 99),
              CASE WHEN f.competition_type = 'cup' THEN 0 ELSE 1 END,
              coalesce(f.matchday, 9999),
              f.id
            ) > (
              SELECT
                coalesce(public.competition_gpsl_month_sort(src.gpsl_month), 99),
                CASE WHEN src.competition_type = 'cup' THEN 0 ELSE 1 END,
                coalesce(src.matchday, 9999),
                src.id
              FROM public.competition_fixtures src
              WHERE src.id = v_inj.source_fixture_id
            )
          )
      ) q
      WHERE q.rn <= v_len
      ORDER BY q.rn
    LOOP
      v_seq := v_seq + 1;
      v_phase := CASE WHEN v_seq <= v_out THEN 'out' ELSE 'recovery' END;

      INSERT INTO public.competition_player_injury_fixtures (
        injury_id, fixture_id, phase, served
      ) VALUES (
        p_injury_id, v_fx.id, v_phase, v_fx.knocked
      );

      IF NOT v_fx.knocked THEN
        IF v_phase = 'out' THEN
          v_left_out := v_left_out + 1;
        ELSE
          v_left_rec := v_left_rec + 1;
        END IF;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.competition_player_injuries
  SET matches_out_remaining = v_left_out,
      recovery_remaining = v_left_rec
  WHERE id = p_injury_id;

  IF v_left_out <= 0 AND v_left_rec <= 0 THEN
    UPDATE public.competition_player_injuries
    SET status = 'recovered',
        recovered_at = coalesce(recovered_at, now())
    WHERE id = p_injury_id
      AND status = 'active';

    IF to_regprocedure('public.competition_match_fitness_replay_after_injury(bigint)') IS NOT NULL THEN
      PERFORM public.competition_match_fitness_replay_after_injury(p_injury_id);
    ELSIF to_regprocedure('public.competition_match_fitness_sync_from_injury(bigint)') IS NOT NULL THEN
      PERFORM public.competition_match_fitness_sync_from_injury(p_injury_id);
    END IF;
    RETURN;
  END IF;

  IF to_regprocedure('public.competition_match_fitness_sync_from_injury(bigint)') IS NOT NULL THEN
    PERFORM public.competition_match_fitness_sync_from_injury(p_injury_id);
  END IF;
END;
$function$;

COMMENT ON FUNCTION public.competition_injury_assign_fixtures(bigint) IS
  'Pin the injury to the next matches_out + recovery_matches club matches after the source, in calendar order. Played matches and walkovers are served in place. The sequence does not slide onto later matchdays.';

REVOKE ALL ON FUNCTION public.competition_injury_assign_fixtures(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_injury_assign_fixtures(bigint)
  TO authenticated, service_role;

-- Catch-up is the same rebuild. Decrementing here as well would count twice.
CREATE OR REPLACE FUNCTION public.competition_injury_catch_up_played(
  p_injury_id bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  PERFORM public.competition_injury_assign_fixtures(p_injury_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_injury_catch_up_played(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_injury_catch_up_played(bigint)
  TO service_role;

-- A walkover is a result. Rebuild both clubs so that slot is knocked off.
CREATE OR REPLACE FUNCTION public.competition_injury_knock_off_fixture(
  p_fixture_id bigint
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_f public.competition_fixtures%rowtype;
  r record;
BEGIN
  IF to_regprocedure('public.competition_injury_assign_fixtures(bigint)') IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_f FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND OR coalesce(v_f.is_void, false) THEN
    RETURN;
  END IF;

  FOR r IN
    SELECT i.id
    FROM public.competition_player_injuries i
    WHERE i.status = 'active'
      AND i.club_short_name IN (v_f.home_club_short_name, v_f.away_club_short_name)
      AND (
        i.season_id = v_f.season_id
        OR i.incurred_season_id = v_f.season_id
      )
  LOOP
    PERFORM public.competition_injury_assign_fixtures(r.id);
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.competition_injury_knock_off_fixture(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_injury_knock_off_fixture(bigint)
  TO service_role;

DO $wire$
DECLARE
  v_proc text;
  v_def text;
  v_old text := $needle$  RETURN jsonb_build_object(
    'ok', true, 'fixture_id', p_fixture_id, 'result', 'walkover',
    'winner', v_winner, 'loser', v_loser$needle$;
  v_new text := $insert$  PERFORM public.competition_injury_knock_off_fixture(p_fixture_id);

  RETURN jsonb_build_object(
    'ok', true, 'fixture_id', p_fixture_id, 'result', 'walkover',
    'winner', v_winner, 'loser', v_loser$insert$;
  v_hits int;
BEGIN
  v_old := replace(v_old, E'\r\n', E'\n');
  v_new := replace(v_new, E'\r\n', E'\n');

  FOREACH v_proc IN ARRAY ARRAY[
    'public.competition_apply_vacant_fixture_result_fast(bigint)',
    'public.competition_apply_vacant_fixture_result(bigint)'
  ]
  LOOP
    IF to_regprocedure(v_proc) IS NULL THEN
      CONTINUE;
    END IF;

    v_def := replace(pg_get_functiondef(v_proc::regprocedure), E'\r\n', E'\n');
    IF position('competition_injury_knock_off_fixture' IN v_def) > 0 THEN
      CONTINUE;
    END IF;

    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION 'walkover needle missing or not unique on % (% hits)', v_proc, v_hits;
    END IF;

    EXECUTE replace(v_def, v_old, v_new);
  END LOOP;
END
$wire$;

-- Rebuild every active injury. The select underneath is the check.
CREATE TEMP TABLE IF NOT EXISTS _injury_seq_before (
  injury_id bigint PRIMARY KEY,
  before_out int,
  before_rec int
);
TRUNCATE _injury_seq_before;

INSERT INTO _injury_seq_before (injury_id, before_out, before_rec)
SELECT i.id,
       coalesce(i.matches_out_remaining, 0),
       coalesce(i.recovery_remaining, 0)
FROM public.competition_player_injuries i
JOIN public.competition_seasons s ON s.is_current = true
WHERE i.status = 'active'
  AND (
    i.season_id = s.id
    OR i.incurred_season_id = s.id
  );

DO $repair$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT b.injury_id
    FROM _injury_seq_before b
    ORDER BY b.injury_id
  LOOP
    PERFORM public.competition_injury_assign_fixtures(r.injury_id);
  END LOOP;
END
$repair$;

SELECT
  i.club_short_name AS club,
  coalesce(p."Name", i.player_id) AS player,
  i.label,
  i.severity,
  i.matches_out AS stored_out,
  i.recovery_matches AS stored_light,
  b.before_out,
  b.before_rec,
  i.matches_out_remaining AS out_left,
  i.recovery_remaining AS light_left,
  i.status,
  (
    SELECT coalesce(string_agg(
      CASE
        WHEN f.competition_type = 'cup'
          THEN coalesce(f.cup_code, 'cup') || ' R' || coalesce(f.cup_round::text, '?')
            || ' M' || coalesce(f.cup_match::text, '?')
        ELSE 'MD' || coalesce(f.matchday::text, '?')
      END,
      ', ' ORDER BY
        coalesce(public.competition_gpsl_month_sort(f.gpsl_month), 99),
        CASE WHEN f.competition_type = 'cup' THEN 0 ELSE 1 END,
        coalesce(f.matchday, 9999),
        f.id
    ), '')
    FROM public.competition_player_injury_fixtures iff
    JOIN public.competition_fixtures f ON f.id = iff.fixture_id
    WHERE iff.injury_id = i.id
      AND iff.served = true
  ) AS knocked_off,
  (
    SELECT coalesce(string_agg(
      CASE WHEN iff.phase = 'recovery' THEN 'light ' ELSE 'out ' END ||
      CASE
        WHEN f.competition_type = 'cup'
          THEN coalesce(f.cup_code, 'cup') || ' R' || coalesce(f.cup_round::text, '?')
            || ' M' || coalesce(f.cup_match::text, '?')
        ELSE 'MD' || coalesce(f.matchday::text, '?')
      END,
      ', ' ORDER BY
        coalesce(public.competition_gpsl_month_sort(f.gpsl_month), 99),
        CASE WHEN f.competition_type = 'cup' THEN 0 ELSE 1 END,
        coalesce(f.matchday, 9999),
        f.id
    ), '')
    FROM public.competition_player_injury_fixtures iff
    JOIN public.competition_fixtures f ON f.id = iff.fixture_id
    WHERE iff.injury_id = i.id
      AND iff.served = false
  ) AS still_owed
FROM _injury_seq_before b
JOIN public.competition_player_injuries i ON i.id = b.injury_id
LEFT JOIN public."Players" p ON p."Konami_ID"::text = i.player_id
ORDER BY i.club_short_name, coalesce(p."Name", i.player_id), i.id;
