-- Holiday + manual arrange (both match system OFF):
--   Do not apply mutual forfeit at month lock when either club's booked holiday
--   overlaps that fixture's GPSL month window (unlock → lock). Defer like the
--   new-owner hold: due on a later closed month only when the holiday no longer
--   overlaps that closed month's calendar window.
--
-- Also reopen Magreivas vs Platense (CAP / Vardy) if voided by mutual forfeit:
--   restore to scheduled (arranging), refund ₿2.5m fines, clear fixture strikes,
--   reverse any league points adjustments tied to the fixture, undo cup mutual elim.
--
-- Safe re-run. Must be run in the Supabase SQL editor (commit alone does not apply).

CREATE OR REPLACE FUNCTION public.fixture_manual_forfeit_due(
  p_fixture_id bigint,
  p_closed_gpsl_month text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_season bigint;
  v_month text;
  v_home text;
  v_away text;
  v_play int;
  v_closed int;
  v_unlock timestamptz;
  v_lock timestamptz;
  v_hold boolean := false;
  v_holiday_play boolean := false;
  v_closed_unlock timestamptz;
  v_closed_lock timestamptz;
  v_holiday_closed boolean := false;
BEGIN
  SELECT f.season_id, f.gpsl_month, f.home_club_short_name, f.away_club_short_name
  INTO v_season, v_month, v_home, v_away
  FROM public.competition_fixtures f
  WHERE f.id = p_fixture_id;

  IF v_month IS NULL OR p_closed_gpsl_month IS NULL THEN
    RETURN false;
  END IF;

  v_play := public.competition_gpsl_month_sort(v_month);
  v_closed := public.competition_gpsl_month_sort(p_closed_gpsl_month);
  IF v_play IS NULL OR v_closed IS NULL THEN
    RETURN false;
  END IF;

  SELECT c.unlock_at, c.lock_at
  INTO v_unlock, v_lock
  FROM public.competition_season_calendar c
  WHERE c.season_id = v_season
    AND lower(btrim(c.gpsl_month)) = lower(btrim(v_month))
  ORDER BY c.lock_at
  LIMIT 1;

  IF v_unlock IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public."Clubs" cl
      WHERE upper(btrim(cl."ShortName")) IN (upper(btrim(v_home)), upper(btrim(v_away)))
        AND cl.owner_id IS NOT NULL
        AND cl.owner_assigned_at IS NOT NULL
        AND cl.owner_assigned_at >= v_unlock
        AND (v_lock IS NULL OR cl.owner_assigned_at < v_lock)
    ) INTO v_hold;
  END IF;

  -- Booked holiday overlapping the fixture's GPSL month window protects
  -- manual black-box clubs from mutual forfeit for that lock.
  IF v_unlock IS NOT NULL AND v_lock IS NOT NULL
     AND to_regclass('public.club_owner_holidays') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.club_owner_holidays h
      WHERE h.season_id = v_season
        AND upper(btrim(h.club_short_name)) IN (upper(btrim(v_home)), upper(btrim(v_away)))
        AND h.starts_at < v_lock
        AND h.ends_at > v_unlock
    ) INTO v_holiday_play;
  END IF;

  IF v_hold THEN
    RETURN v_closed = v_play + 1;
  END IF;

  IF v_holiday_play THEN
    IF v_closed <= v_play THEN
      RETURN false;
    END IF;

    SELECT c.unlock_at, c.lock_at
    INTO v_closed_unlock, v_closed_lock
    FROM public.competition_season_calendar c
    WHERE c.season_id = v_season
      AND lower(btrim(c.gpsl_month)) = lower(btrim(p_closed_gpsl_month))
    ORDER BY c.lock_at
    LIMIT 1;

    IF v_closed_unlock IS NOT NULL AND v_closed_lock IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.club_owner_holidays h
        WHERE h.season_id = v_season
          AND upper(btrim(h.club_short_name)) IN (upper(btrim(v_home)), upper(btrim(v_away)))
          AND h.starts_at < v_closed_lock
          AND h.ends_at > v_closed_unlock
      ) INTO v_holiday_closed;
      IF v_holiday_closed THEN
        RETURN false;
      END IF;
    END IF;

    -- Holiday covered the play month; allow mutual forfeit only from the next
    -- closed month onward once holiday no longer covers the closed window.
    RETURN v_closed >= v_play + 1;
  END IF;

  RETURN v_closed = v_play;
END;
$function$;

REVOKE ALL ON FUNCTION public.fixture_manual_forfeit_due(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fixture_manual_forfeit_due(bigint, text) TO service_role;

COMMENT ON FUNCTION public.fixture_manual_forfeit_due(bigint, text) IS
  'True when a manual black-box fixture should mutual-forfeit on this month lock. Skips/defers when a new owner arrived mid-month or either club holiday overlaps the play (or still-closed) GPSL month window.';

-- ---------------------------------------------------------------------------
-- Reopen Magreivas vs CAP (Platense / Vardy) mutual forfeit + refunds
-- ---------------------------------------------------------------------------
DO $reopen$
DECLARE
  v_mag uuid;
  v_vardy uuid;
  v_mag_club text;
  v_fid bigint;
  v_f public.competition_fixtures%ROWTYPE;
  v_ledger record;
  v_fine record;
  v_refund numeric := 0;
  v_n int;
  v_bank_n int := 0;
  v_strike_n int := 0;
  v_pts_n int := 0;
  v_owner uuid;
  v_node_id bigint;
BEGIN
  SELECT r.owner_id INTO v_mag
  FROM public.gpsl_owner_registry r
  WHERE lower(btrim(r.owner_tag)) = 'magreivas'
  LIMIT 1;

  SELECT r.owner_id INTO v_vardy
  FROM public.gpsl_owner_registry r
  WHERE lower(btrim(r.owner_tag)) IN ('vardy_np', 'vardy')
  ORDER BY CASE lower(btrim(r.owner_tag)) WHEN 'vardy_np' THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_mag IS NULL THEN
    RAISE EXCEPTION 'Owner tag magreivas not found';
  END IF;

  SELECT upper(btrim(c."ShortName")) INTO v_mag_club
  FROM public."Clubs" c
  WHERE c.owner_id = v_mag
  ORDER BY c."ShortName"
  LIMIT 1;

  IF v_mag_club IS NULL THEN
    RAISE EXCEPTION 'No club currently owned by magreivas';
  END IF;

  -- Prefer void mutual-forfeit vs CAP; fall back to any CAP pairing if already reopened.
  SELECT f.id INTO v_fid
  FROM public.competition_fixtures f
  WHERE f.competition_type IN ('league', 'cup')
    AND (
      (upper(btrim(f.home_club_short_name)) = 'CAP' AND upper(btrim(f.away_club_short_name)) = v_mag_club)
      OR (upper(btrim(f.away_club_short_name)) = 'CAP' AND upper(btrim(f.home_club_short_name)) = v_mag_club)
    )
    AND f.status = 'played'
    AND coalesce(f.is_void, false)
    AND f.home_goals IS NULL
    AND f.away_goals IS NULL
    AND (
      f.award_note ILIKE 'Mutual forfeit%'
      OR EXISTS (
        SELECT 1
        FROM public.competition_fine_applied a
        WHERE a.fixture_id = f.id
          AND a.tariff_code = 'match_manual_mutual_forfeit'
          AND NOT coalesce(a.waived, false)
      )
    )
  ORDER BY f.id DESC
  LIMIT 1;

  IF v_fid IS NULL THEN
    RAISE NOTICE 'No void Magreivas(%) vs CAP mutual forfeit found — rule update applied; reopen skipped',
      v_mag_club;
    RETURN;
  END IF;

  SELECT * INTO v_f FROM public.competition_fixtures WHERE id = v_fid FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.competition_match_player_stats s WHERE s.fixture_id = v_fid
  ) THEN
    RAISE EXCEPTION 'Fixture % has player stats — refuse reopen', v_fid;
  END IF;

  -- Refund every non-waived fine tied to this fixture (mutual forfeit + any strikes).
  FOR v_fine IN
    SELECT a.*
    FROM public.competition_fine_applied a
    WHERE a.fixture_id = v_fid
      AND a.direction = 'fine'
      AND coalesce(a.amount, 0) > 0
      AND NOT coalesce(a.waived, false)
  LOOP
    IF v_fine.ledger_id IS NOT NULL THEN
      SELECT count(*), coalesce(sum(b.amount), 0)
      INTO v_n, v_refund
      FROM public.bank_ledger b
      WHERE b.club_ledger_id = v_fine.ledger_id;

      IF v_n > 0 THEN
        DELETE FROM public.bank_ledger b WHERE b.club_ledger_id = v_fine.ledger_id;
        v_bank_n := v_bank_n + v_n;
        UPDATE public.gpsl_bank_account
        SET reserves = reserves - v_refund,
            updated_at = now()
        WHERE id = (SELECT id FROM public.gpsl_bank_account ORDER BY id LIMIT 1);
      END IF;

      DELETE FROM public.competition_finance_ledger l WHERE l.id = v_fine.ledger_id;
    END IF;

    PERFORM public.competition_credit_club_balance(
      v_fine.club_short_name,
      coalesce(v_fine.amount, 0)
    );

    UPDATE public.competition_fine_applied a
    SET waived = true,
        ledger_id = NULL,
        note = concat_ws(
          E'\n',
          nullif(btrim(coalesce(a.note, '')), ''),
          'Admin reopen 2026-12-11 — holiday + manual arrange; mutual forfeit undone'
        )
    WHERE a.id = v_fine.id;
  END LOOP;

  -- Any leftover ledger rows on the fixture (safety).
  FOR v_ledger IN
    SELECT l.id, l.club_short_name, l.amount
    FROM public.competition_finance_ledger l
    WHERE l.fixture_id = v_fid
  LOOP
    SELECT coalesce(sum(b.amount), 0) INTO v_refund
    FROM public.bank_ledger b
    WHERE b.club_ledger_id = v_ledger.id;
    DELETE FROM public.bank_ledger b WHERE b.club_ledger_id = v_ledger.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_bank_n := v_bank_n + v_n;
    IF v_refund > 0 THEN
      UPDATE public.gpsl_bank_account
      SET reserves = reserves - v_refund,
          updated_at = now()
      WHERE id = (SELECT id FROM public.gpsl_bank_account ORDER BY id LIMIT 1);
    END IF;
    IF coalesce(v_ledger.amount, 0) <> 0 THEN
      PERFORM public.competition_credit_club_balance(
        v_ledger.club_short_name,
        -coalesce(v_ledger.amount, 0)
      );
    END IF;
    DELETE FROM public.competition_finance_ledger WHERE id = v_ledger.id;
  END LOOP;

  -- Fixture proposal / reply strikes.
  IF to_regclass('public.competition_fixture_proposal_strikes') IS NOT NULL THEN
    DELETE FROM public.competition_fixture_proposal_strikes s WHERE s.fixture_id = v_fid;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_strike_n := v_strike_n + v_n;
  END IF;
  IF to_regclass('public.competition_fixture_reply_strikes') IS NOT NULL THEN
    DELETE FROM public.competition_fixture_reply_strikes s WHERE s.fixture_id = v_fid;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_strike_n := v_strike_n + v_n;
  END IF;

  -- League points: reverse adjustments linked via video-fail rows for this fixture.
  IF to_regclass('public.fixture_match_video_failures') IS NOT NULL
     AND to_regclass('public.competition_league_points_adjustments') IS NOT NULL THEN
    INSERT INTO public.competition_league_points_adjustments (
      season_id, club_short_name, points_delta, reason, applied_by
    )
    SELECT
      a.season_id,
      a.club_short_name,
      -a.points_delta,
      'Admin reopen 2026-12-11 — reverse pts for fixture ' || v_fid::text,
      'ADMIN'
    FROM public.fixture_match_video_failures fail
    JOIN public.competition_league_points_adjustments a
      ON a.id = fail.pts_adjustment_id
    WHERE fail.fixture_id = v_fid
      AND fail.pts_adjustment_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_league_points_adjustments rev
        WHERE rev.club_short_name = a.club_short_name
          AND rev.season_id = a.season_id
          AND rev.reason = 'Admin reopen 2026-12-11 — reverse pts for fixture ' || v_fid::text
      );
    GET DIAGNOSTICS v_pts_n = ROW_COUNT;
  END IF;

  -- Cup mutual elimination undo (both out → clear; next round may need admin eye).
  IF v_f.competition_type = 'cup'
     AND to_regclass('public.competition_cup_bracket_nodes') IS NOT NULL THEN
    SELECT n.id INTO v_node_id
    FROM public.competition_cup_bracket_nodes n
    WHERE n.fixture_id = v_fid
    LIMIT 1;
    IF v_node_id IS NOT NULL THEN
      UPDATE public.competition_cup_bracket_nodes
      SET winner_club_short_name = NULL,
          both_eliminated = false
      WHERE id = v_node_id
        AND coalesce(both_eliminated, false);
    END IF;
  END IF;

  UPDATE public.competition_fixtures f
  SET status = 'scheduled',
      is_void = false,
      is_forfeit = false,
      forfeit_loser_club = NULL,
      home_goals = NULL,
      away_goals = NULL,
      award_note = NULL,
      result_posted_at = NULL,
      result_posted_gpsl_month = NULL
  WHERE f.id = v_fid;

  PERFORM public.owner_inbox_send(
    'match_rescheduled',
    'Match reopened — arrange and play',
    E'This fixture was voided as a mutual forfeit (both clubs had arranging OFF). '
      || E'Because a booked holiday overlapped that GPSL month, the void is lifted, '
      || E'fines/strikes tied to it are undone, and the match is back to arranging. '
      || E'Agree a time and play.',
    v_f.home_club_short_name, NULL, v_fid,
    NULL, NULL, NULL,
    'fixture_schedule.html?fixture=' || v_fid::text,
    'manual_void_reopened_holiday:' || v_fid::text || ':home',
    v_f.gpsl_month, v_f.season_id, NULL
  );
  PERFORM public.owner_inbox_send(
    'match_rescheduled',
    'Match reopened — arrange and play',
    E'This fixture was voided as a mutual forfeit (both clubs had arranging OFF). '
      || E'Because a booked holiday overlapped that GPSL month, the void is lifted, '
      || E'fines/strikes tied to it are undone, and the match is back to arranging. '
      || E'Agree a time and play.',
    v_f.away_club_short_name, NULL, v_fid,
    NULL, NULL, NULL,
    'fixture_schedule.html?fixture=' || v_fid::text,
    'manual_void_reopened_holiday:' || v_fid::text || ':away',
    v_f.gpsl_month, v_f.season_id, NULL
  );

  RAISE NOTICE
    'Reopened fixture % (Magreivas club % vs CAP). Strikes cleared: %. Pts reverse rows: %. Bank legs removed: %. Vardy owner %',
    v_fid, v_mag_club, v_strike_n, v_pts_n, v_bank_n, v_vardy;
END;
$reopen$;

-- Sanity probe (does not fail the patch)
SELECT jsonb_build_object(
  'due_fn', to_regprocedure('public.fixture_manual_forfeit_due(bigint,text)') IS NOT NULL,
  'holiday_in_due',
    position(
      'club_owner_holidays' IN pg_get_functiondef('public.fixture_manual_forfeit_due(bigint,text)'::regprocedure)
    ) > 0,
  'magreivas_club', (
    SELECT c."ShortName"
    FROM public.gpsl_owner_registry r
    JOIN public."Clubs" c ON c.owner_id = r.owner_id
    WHERE lower(btrim(r.owner_tag)) = 'magreivas'
    LIMIT 1
  ),
  'open_vs_cap', (
    SELECT jsonb_agg(jsonb_build_object(
      'id', f.id,
      'month', f.gpsl_month,
      'status', f.status,
      'void', f.is_void,
      'home', f.home_club_short_name,
      'away', f.away_club_short_name,
      'note', f.award_note
    ))
    FROM public.competition_fixtures f
    JOIN public.gpsl_owner_registry r ON lower(btrim(r.owner_tag)) = 'magreivas'
    JOIN public."Clubs" c ON c.owner_id = r.owner_id
    WHERE f.competition_type IN ('league', 'cup')
      AND (
        (upper(btrim(f.home_club_short_name)) = 'CAP' AND upper(btrim(f.away_club_short_name)) = upper(btrim(c."ShortName")))
        OR (upper(btrim(f.away_club_short_name)) = 'CAP' AND upper(btrim(f.home_club_short_name)) = upper(btrim(c."ShortName")))
      )
  )
);
