-- Tigres vs Wydad, Championship A March MD28, fixture 9617.
-- The 3–0 forfeit becomes 3–2 to Tigres. Both clubs can enter or edit
-- their match stats until the April lock, Thursday 7 January 2027 19:00 UK.
-- Each club still gets one stats save. The score stays locked.
-- Inbox both owners. Safe re-run.
-- Run in the Supabase SQL editor. Publishing the site does not apply this.

ALTER TABLE public.competition_fixtures
  ADD COLUMN IF NOT EXISTS stats_edit_until timestamptz;

COMMENT ON COLUMN public.competition_fixtures.stats_edit_until IS
  'When set, that club may use its one-time stats edit until this time, even if the posted GPSL month has moved on.';

CREATE OR REPLACE FUNCTION public.competition_match_stats_edit_info(p_fixture_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := upper(nullif(btrim(coalesce(public.my_club_shortname(), '')), ''));
  v_f public.competition_fixtures;
  v_active text;
  v_side text;
  v_used timestamptz;
  v_can boolean := false;
  v_reason text := NULL;
  v_until_open boolean := false;
BEGIN
  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'can_edit', false, 'reason', 'No club linked');
  END IF;

  SELECT * INTO v_f FROM public.competition_fixtures WHERE id = p_fixture_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'can_edit', false, 'reason', 'Fixture not found');
  END IF;

  IF upper(v_f.home_club_short_name) = v_club THEN
    v_side := 'home';
    v_used := v_f.home_stats_edit_used_at;
  ELSIF upper(v_f.away_club_short_name) = v_club THEN
    v_side := 'away';
    v_used := v_f.away_stats_edit_used_at;
  ELSE
    RETURN jsonb_build_object('ok', false, 'can_edit', false, 'reason', 'Not your fixture');
  END IF;

  IF v_f.status IS DISTINCT FROM 'played' THEN
    RETURN jsonb_build_object(
      'ok', true, 'can_edit', false, 'side', v_side,
      'reason', 'Result not confirmed yet',
      'window_month', v_f.result_posted_gpsl_month,
      'edit_used', v_used IS NOT NULL,
      'edit_until', v_f.stats_edit_until
    );
  END IF;

  BEGIN
    v_active := lower(nullif(btrim(coalesce(
      public.competition_active_gpsl_month(v_f.season_id, now()), ''
    )), ''));
  EXCEPTION WHEN OTHERS THEN
    v_active := NULL;
  END;

  v_until_open := v_f.stats_edit_until IS NOT NULL AND now() < v_f.stats_edit_until;

  IF v_used IS NOT NULL THEN
    v_reason := 'You already used your one-time stats edit for this match';
  ELSIF v_until_open THEN
    v_can := true;
  ELSIF nullif(btrim(coalesce(v_f.result_posted_gpsl_month, '')), '') IS NULL THEN
    v_reason := 'No edit window on this fixture';
  ELSIF v_active IS NULL THEN
    v_reason := 'No active GPSL month';
  ELSIF v_active <> lower(btrim(v_f.result_posted_gpsl_month)) THEN
    v_reason := format(
      'Edit window was GPSL %s (when the result was posted) — current month is %s',
      initcap(v_f.result_posted_gpsl_month),
      initcap(v_active)
    );
  ELSE
    v_can := true;
  END IF;

  IF v_f.stats_edit_until IS NOT NULL AND now() >= v_f.stats_edit_until AND v_used IS NULL THEN
    v_can := false;
    v_reason := 'The stats edit window for this match has closed';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'can_edit', v_can,
    'side', v_side,
    'reason', v_reason,
    'window_month', lower(v_f.result_posted_gpsl_month),
    'active_month', v_active,
    'edit_used', v_used IS NOT NULL,
    'edit_used_at', v_used,
    'edit_until', v_f.stats_edit_until,
    'home_goals', v_f.home_goals,
    'away_goals', v_f.away_goals,
    'fixture_gpsl_month', lower(v_f.gpsl_month)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_match_stats_edit_info(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.competition_match_stats_edit_list()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text := upper(nullif(btrim(coalesce(public.my_club_shortname(), '')), ''));
  v_season bigint;
  v_active text;
BEGIN
  IF v_club IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'fixtures', '[]'::jsonb);
  END IF;

  SELECT s.id,
         lower(nullif(btrim(coalesce(
           public.competition_active_gpsl_month(s.id, now()), ''
         )), ''))
  INTO v_season, v_active
  FROM public.competition_seasons s
  WHERE s.is_current
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_season IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'fixtures', '[]'::jsonb, 'active_month', v_active);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'active_month', v_active,
    'fixtures', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id DESC)
      FROM (
        SELECT
          f.id,
          f.matchday,
          f.gpsl_month,
          f.division,
          f.competition_type,
          f.cup_code,
          f.cup_round,
          f.home_club_short_name,
          f.away_club_short_name,
          ch."Club" AS home_club_name,
          ca."Club" AS away_club_name,
          f.home_goals,
          f.away_goals,
          f.result_posted_gpsl_month,
          f.stats_edit_until,
          CASE
            WHEN upper(f.home_club_short_name) = v_club THEN 'home'
            ELSE 'away'
          END AS side
        FROM public.competition_fixtures f
        LEFT JOIN public."Clubs" ch ON ch."ShortName" = f.home_club_short_name
        LEFT JOIN public."Clubs" ca ON ca."ShortName" = f.away_club_short_name
        WHERE f.season_id = v_season
          AND f.status = 'played'
          AND (
            upper(f.home_club_short_name) = v_club
            OR upper(f.away_club_short_name) = v_club
          )
          AND (
            (f.stats_edit_until IS NOT NULL AND now() < f.stats_edit_until)
            OR (
              f.stats_edit_until IS NULL
              AND v_active IS NOT NULL
              AND lower(btrim(coalesce(f.result_posted_gpsl_month, ''))) = v_active
            )
          )
          AND (
            (upper(f.home_club_short_name) = v_club AND f.home_stats_edit_used_at IS NULL)
            OR (upper(f.away_club_short_name) = v_club AND f.away_stats_edit_used_at IS NULL)
          )
      ) x
    ), '[]'::jsonb)
  );
END;
$function$;

GRANT EXECUTE ON FUNCTION public.competition_match_stats_edit_list() TO authenticated;

DO $open$
DECLARE
  v_until timestamptz := timestamptz '2027-01-07 19:00:00 Europe/London';
  v_body text :=
    E'March MD28 — Tigres UANL vs Wydad AC\n'
    || E'The result is now 3–2 to Tigres. Match Day is open for your match stats until the April lock, Thursday 7 January at 7:00pm UK. The score stays 3–2. Each club can save stats once.';
  v_n int;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9617
      AND f.home_club_short_name = 'TIG'
      AND f.away_club_short_name = 'WYD'
      AND f.gpsl_month = 'march'
      AND f.matchday = 28
      AND f.competition_type = 'league'
  ) THEN
    RAISE EXCEPTION 'Fixture 9617 is not Tigres vs Wydad March MD28';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9617
      AND f.status = 'played'
      AND NOT coalesce(f.is_forfeit, false)
      AND f.home_goals = 3
      AND f.away_goals = 2
      AND f.stats_edit_until = v_until
  ) THEN
    NULL;
  ELSIF EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9617
      AND f.status = 'played'
      AND f.is_forfeit
      AND f.home_goals = 3
      AND f.away_goals = 0
      AND f.forfeit_loser_club = 'WYD'
  ) THEN
    UPDATE public.competition_fixtures f
    SET home_goals = 3,
        away_goals = 2,
        is_forfeit = false,
        forfeit_loser_club = NULL,
        award_note = NULL,
        result_posted_gpsl_month = 'april',
        result_auto_closed = false,
        home_stats_edit_used_at = NULL,
        away_stats_edit_used_at = NULL,
        stats_edit_until = v_until
    WHERE f.id = 9617
      AND f.status = 'played'
      AND f.is_forfeit
      AND f.home_goals = 3
      AND f.away_goals = 0;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n <> 1 THEN
      RAISE EXCEPTION 'Fixture 9617 was not updated to 3–2';
    END IF;
  ELSE
    RAISE EXCEPTION 'Fixture 9617 is not the 3–0 forfeit or the reopened 3–2';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 9617
      AND f.is_forfeit
  ) AND EXISTS (
    SELECT 1
    FROM public.competition_match_player_stats s
    WHERE s.fixture_id = 9617
  ) THEN
    RAISE EXCEPTION 'Fixture 9617 already has player stats — stop and check before opening the edit';
  END IF;

  IF to_regprocedure('public.admin_bookies_recompute_all_odds(bigint)') IS NOT NULL THEN
    PERFORM public.admin_bookies_recompute_all_odds(1);
  END IF;

  PERFORM public.owner_inbox_send(
    'result_confirmed',
    'Tigres vs Wydad open for stats',
    v_body,
    'TIG',
    NULL, 9617, NULL, NULL, NULL,
    'matchday.html?fixture=9617',
    'wyd-tig-9617-stats-open-tig-20261231',
    'april', 1, NULL
  );

  PERFORM public.owner_inbox_send(
    'result_confirmed',
    'Tigres vs Wydad open for stats',
    v_body,
    'WYD',
    NULL, 9617, NULL, NULL, NULL,
    'matchday.html?fixture=9617',
    'wyd-tig-9617-stats-open-wyd-20261231',
    'april', 1, NULL
  );
END;
$open$;

SELECT jsonb_build_object(
  'fixture', (
    SELECT jsonb_build_object(
      'id', f.id,
      'home', f.home_club_short_name,
      'away', f.away_club_short_name,
      'home_goals', f.home_goals,
      'away_goals', f.away_goals,
      'status', f.status,
      'is_forfeit', f.is_forfeit,
      'forfeit_loser_club', f.forfeit_loser_club,
      'award_note', f.award_note,
      'result_posted_gpsl_month', f.result_posted_gpsl_month,
      'stats_edit_until', f.stats_edit_until,
      'home_stats_edit_used_at', f.home_stats_edit_used_at,
      'away_stats_edit_used_at', f.away_stats_edit_used_at
    )
    FROM public.competition_fixtures f
    WHERE f.id = 9617
  ),
  'player_stats', (
    SELECT count(*) FROM public.competition_match_player_stats s WHERE s.fixture_id = 9617
  ),
  'inbox', (
    SELECT jsonb_agg(jsonb_build_object(
      'club', i.recipient_club_short_name,
      'title', i.title,
      'dedupe_key', i.dedupe_key
    ) ORDER BY i.recipient_club_short_name)
    FROM public.competition_inbox i
    WHERE i.dedupe_key IN (
      'wyd-tig-9617-stats-open-tig-20261231',
      'wyd-tig-9617-stats-open-wyd-20261231'
    )
  )
) AS result;

NOTIFY pgrst, 'reload schema';
