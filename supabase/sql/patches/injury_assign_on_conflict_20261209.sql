-- Fix 409 on competition_fixture_unavailable_players when League fixtures
-- loads many rows at once: parallel resyncs for the same injury race on
-- competition_player_injury_fixtures_unique (injury_id, fixture_id).
-- Make assign idempotent with ON CONFLICT.
-- Safe to re-run. Re-applies the 2026-11-30 knock-off assign body + conflict clause.
NOTIFY pgrst, 'reload schema';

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
      )
      ON CONFLICT (injury_id, fixture_id) DO UPDATE
      SET phase = excluded.phase,
          served = excluded.served;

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
  'Pin the injury to the next matches_out + recovery_matches club matches after the source, in calendar order. Idempotent under concurrent League fixtures loads (ON CONFLICT).';

REVOKE ALL ON FUNCTION public.competition_injury_assign_fixtures(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.competition_injury_assign_fixtures(bigint)
  TO authenticated, service_role;

-- Soften the read RPC so a residual conflict never blanks the page.
CREATE OR REPLACE FUNCTION public.competition_fixture_unavailable_players(
  p_fixture_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_fixture public.competition_fixtures%rowtype;
  v_home jsonb;
  v_away jsonb;
  v_played boolean := false;
BEGIN
  SELECT * INTO v_fixture
  FROM public.competition_fixtures
  WHERE id = p_fixture_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fixture not found';
  END IF;

  v_played := lower(coalesce(v_fixture.status, '')) IN ('played', 'completed', 'forfeit');

  IF NOT v_played
     AND to_regprocedure('public.competition_resync_pending_suspensions(bigint, text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.competition_resync_pending_suspensions(
        v_fixture.season_id, v_fixture.home_club_short_name
      );
      PERFORM public.competition_resync_pending_suspensions(
        v_fixture.season_id, v_fixture.away_club_short_name
      );
    EXCEPTION
      WHEN unique_violation THEN
        NULL; -- concurrent page load; links already present
    END;
  END IF;

  IF NOT v_played
     AND to_regprocedure('public.competition_resync_pending_injuries(bigint, text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.competition_resync_pending_injuries(
        v_fixture.season_id, v_fixture.home_club_short_name
      );
      PERFORM public.competition_resync_pending_injuries(
        v_fixture.season_id, v_fixture.away_club_short_name
      );
    EXCEPTION
      WHEN unique_violation THEN
        NULL;
    END;
  END IF;

  WITH suspended AS (
    SELECT
      s.club_short_name,
      s.player_id,
      p."Name" AS player_name,
      p."Position" AS position,
      'suspended'::text AS reason,
      CASE
        WHEN s.reason = 'red_card' THEN 'Suspended — red card (2-match ban)'
        WHEN s.reason = 'yellow_accumulation' THEN
          format(
            'Suspended — %s yellows (2-match ban)',
            coalesce(s.yellow_count_at_issue, 8)
          )
        ELSE 'Suspended'
      END AS detail,
      s.id AS source_id
    FROM public.competition_player_suspension_matches sm
    JOIN public.competition_player_suspensions s ON s.id = sm.suspension_id
    LEFT JOIN public."Players" p ON p."Konami_ID"::text = s.player_id
    WHERE sm.fixture_id = p_fixture_id
      AND (s.status = 'active' OR v_played)
  ),
  injured AS (
    SELECT
      i.club_short_name,
      i.player_id,
      p."Name" AS player_name,
      p."Position" AS position,
      CASE
        WHEN iff.phase = 'recovery' THEN 'recovery'
        ELSE 'injured'
      END AS reason,
      CASE
        WHEN iff.phase = 'recovery' THEN
          format('Gaining match fitness — %s', coalesce(i.label, 'Injury'))
        ELSE
          format('Injured — %s', coalesce(i.label, 'Injured'))
      END AS detail,
      i.id AS source_id
    FROM public.competition_player_injury_fixtures iff
    JOIN public.competition_player_injuries i ON i.id = iff.injury_id
    LEFT JOIN public."Players" p ON p."Konami_ID"::text = i.player_id
    WHERE iff.fixture_id = p_fixture_id
      AND (i.status = 'active' OR v_played)
  ),
  combined AS (
    SELECT * FROM suspended
    UNION ALL
    SELECT * FROM injured
  )
  SELECT
    coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'player_id', c.player_id,
          'player_name', coalesce(c.player_name, c.player_id),
          'position', c.position,
          'reason', c.reason,
          'detail', c.detail,
          'source_id', c.source_id
        )
        ORDER BY c.reason, c.player_name
      )
      FROM combined c
      WHERE upper(btrim(c.club_short_name)) = upper(btrim(v_fixture.home_club_short_name))
    ), '[]'::jsonb),
    coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'player_id', c.player_id,
          'player_name', coalesce(c.player_name, c.player_id),
          'position', c.position,
          'reason', c.reason,
          'detail', c.detail,
          'source_id', c.source_id
        )
        ORDER BY c.reason, c.player_name
      )
      FROM combined c
      WHERE upper(btrim(c.club_short_name)) = upper(btrim(v_fixture.away_club_short_name))
    ), '[]'::jsonb)
  INTO v_home, v_away;

  RETURN jsonb_build_object(
    'fixture_id', p_fixture_id,
    'home_club_short_name', v_fixture.home_club_short_name,
    'away_club_short_name', v_fixture.away_club_short_name,
    'home', coalesce(v_home, '[]'::jsonb),
    'away', coalesce(v_away, '[]'::jsonb)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_fixture_unavailable_players(bigint)
  TO authenticated, service_role;

SELECT position(
  'ON CONFLICT (injury_id, fixture_id)' IN
  pg_get_functiondef('public.competition_injury_assign_fixtures(bigint)'::regprocedure)
) > 0 AS assign_has_on_conflict;
