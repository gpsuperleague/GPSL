-- Besiktas and Jeju MS Store hold refund.
-- Treat BES and JEJ as delayed. From 3 December 2026 00:00 UK:
--   refund fixture fines, and remove the season strikes those fixtures produced.
-- Winter cups are left alone. Fines with no fixture are left alone.
-- Boca and Corinthians are not touched.
--
-- The delay clear time was not stored. The public ledger shows no Besiktas
-- fixture fine from 3 December, and no Jeju fixture fine after 7 December.
-- This file therefore takes every open BES and JEJ fixture fine from 3 December.
--
-- Safe re-run: already refunded rows are skipped.
-- Run in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk.

DO $refund$
DECLARE
  v_start timestamptz := timestamptz '2026-12-03 00:00:00+00';
  v_end timestamptz := now() + interval '1 second';
  v_marker text := 'MS Store hold BES JEJ — refunded 2026-12-23';
  v_hold record;
  v_fine record;
  v_bank_id bigint;
  v_bank_n int;
  v_bank_amt numeric;
  v_ledger_amt numeric;
  v_owner uuid;
  v_strikes int;
  v_voided int;
  v_new_count int;
  v_fifth record;
  v_n int;
  v_refund_total numeric := 0;
  v_club_refund numeric;
  v_season bigint;
  v_jej_n int;
  v_jej_amt numeric;
BEGIN
  SELECT s.id INTO v_season
  FROM public.competition_seasons s
  WHERE s.is_current
  ORDER BY s.id DESC
  LIMIT 1;

  IF v_season IS NULL THEN
    RAISE EXCEPTION 'No current season';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.gpsl_bank_account WHERE id = 1) THEN
    RAISE EXCEPTION 'Bank account row is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."Clubs" c WHERE c."ShortName" IN ('BES', 'JEJ')
    GROUP BY true
    HAVING count(*) = 2
  ) THEN
    RAISE EXCEPTION 'BES or JEJ is missing from Clubs';
  END IF;

  SELECT count(*)::int, coalesce(sum(l.amount), 0)
  INTO v_jej_n, v_jej_amt
  FROM public.competition_finance_ledger l
  WHERE l.club_short_name = 'JEJ'
    AND l.entry_type = 'gov_fine_compensation'
    AND l.fixture_id IS NOT NULL
    AND l.created_at >= v_start;

  IF EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.club_short_name = 'JEJ'
      AND a.note LIKE '%MS Store hold BES JEJ — refunded 2026-12-23%'
  ) THEN
    NULL;
  ELSIF v_jej_n <> 4 OR v_jej_amt <> -2500000 THEN
    RAISE EXCEPTION 'Jeju fixture fines from 3 December are % rows totalling %, expected 4 rows totalling -2500000', v_jej_n, v_jej_amt;
  END IF;

  FOR v_hold IN
    SELECT c."ShortName" AS club_short_name
    FROM public."Clubs" c
    WHERE c."ShortName" IN ('BES', 'JEJ')
    ORDER BY c."ShortName"
  LOOP
    SELECT c.owner_id INTO v_owner
    FROM public."Clubs" c
    WHERE c."ShortName" = v_hold.club_short_name;

    IF v_owner IS NULL THEN
      RAISE EXCEPTION '% has no owner, so the season strike count cannot be reduced', v_hold.club_short_name;
    END IF;

    v_club_refund := 0;

    FOR v_fine IN
      SELECT
        a.id,
        a.amount,
        a.ledger_id,
        a.fixture_id,
        a.tariff_code
      FROM public.competition_fine_applied a
      JOIN public.competition_fixtures f ON f.id = a.fixture_id
      WHERE a.club_short_name = v_hold.club_short_name
        AND a.direction = 'fine'
        AND a.fixture_id IS NOT NULL
        AND NOT coalesce(a.waived, false)
        AND a.applied_at >= v_start
        AND a.applied_at < v_end
        AND lower(coalesce(f.cup_code, '')) NOT IN ('champions_league', 'europa_league')
      ORDER BY a.id
    LOOP
      IF v_fine.ledger_id IS NULL THEN
        RAISE EXCEPTION 'Fine % for % has no ledger row', v_fine.id, v_hold.club_short_name;
      END IF;

      SELECT l.amount INTO v_ledger_amt
      FROM public.competition_finance_ledger l
      WHERE l.id = v_fine.ledger_id
        AND l.club_short_name = v_hold.club_short_name
        AND l.fixture_id = v_fine.fixture_id
        AND l.entry_type = 'gov_fine_compensation';

      IF v_ledger_amt IS DISTINCT FROM -abs(v_fine.amount) THEN
        RAISE EXCEPTION 'Ledger % does not match fine %', v_fine.ledger_id, v_fine.id;
      END IF;

      SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
      INTO v_bank_n, v_bank_amt, v_bank_id
      FROM public.bank_ledger b
      WHERE b.club_ledger_id = v_fine.ledger_id;

      IF v_bank_n <> 1 OR v_bank_amt <> abs(v_fine.amount) THEN
        RAISE EXCEPTION 'Bank leg for ledger % is % rows totalling %', v_fine.ledger_id, v_bank_n, v_bank_amt;
      END IF;

      PERFORM public.competition_credit_club_balance(v_hold.club_short_name, abs(v_fine.amount));

      UPDATE public.competition_fine_applied a
      SET waived = true,
          ledger_id = NULL,
          note = concat_ws(
            E'\n',
            nullif(btrim(coalesce(a.note, '')), ''),
            v_marker
          )
      WHERE a.id = v_fine.id
        AND NOT coalesce(a.waived, false);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Fine % was not waived', v_fine.id;
      END IF;

      UPDATE public.gpsl_bank_account
      SET reserves = reserves - abs(v_fine.amount),
          updated_at = now()
      WHERE id = 1;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Bank reserves were not reduced for fine %', v_fine.id;
      END IF;

      DELETE FROM public.bank_ledger b
      WHERE b.id = v_bank_id
        AND b.club_ledger_id = v_fine.ledger_id
        AND b.amount = abs(v_fine.amount);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Bank ledger row for fine % was not removed', v_fine.id;
      END IF;

      DELETE FROM public.competition_finance_ledger l
      WHERE l.id = v_fine.ledger_id
        AND l.club_short_name = v_hold.club_short_name
        AND l.amount = -abs(v_fine.amount);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION 'Club ledger row % was not removed', v_fine.ledger_id;
      END IF;

      IF v_fine.tariff_code = 'match_video_missing' THEN
        UPDATE public.fixture_match_video_failures fail
        SET pts_status = 'cleared'
        WHERE fail.fixture_id = v_fine.fixture_id
          AND fail.club_short_name = v_hold.club_short_name
          AND fail.pts_status IS DISTINCT FROM 'full'
          AND fail.pts_status IS DISTINCT FROM 'cleared';
      END IF;

      v_club_refund := v_club_refund + abs(v_fine.amount);
    END LOOP;

    UPDATE public.competition_fixture_reply_strikes r
    SET ease_in_void = true
    WHERE r.club_short_name = v_hold.club_short_name
      AND r.created_at >= v_start
      AND r.created_at < v_end
      AND NOT coalesce(r.ease_in_void, false);
    GET DIAGNOSTICS v_voided = ROW_COUNT;

    UPDATE public.competition_fixture_proposal_strikes s
    SET ease_in_void = true
    WHERE s.club_short_name = v_hold.club_short_name
      AND s.created_at >= v_start
      AND s.created_at < v_end
      AND NOT coalesce(s.ease_in_void, false);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_voided := v_voided + v_n;

    UPDATE public.competition_fixture_no_show_events e
    SET ease_in_void = true
    WHERE e.club_short_name = v_hold.club_short_name
      AND e.created_at >= v_start
      AND e.created_at < v_end
      AND NOT coalesce(e.ease_in_void, false);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_voided := v_voided + v_n;

    IF v_voided > 0 THEN
      SELECT os.strike_count INTO v_strikes
      FROM public.competition_owner_season_strikes os
      WHERE os.season_id = v_season
        AND os.owner_id = v_owner;

      IF v_strikes IS NULL OR v_strikes < v_voided THEN
        RAISE EXCEPTION '% season strikes are %, cannot remove %', v_hold.club_short_name, v_strikes, v_voided;
      END IF;

      UPDATE public.competition_owner_season_strikes os
      SET strike_count = os.strike_count - v_voided,
          updated_at = now()
      WHERE os.season_id = v_season
        AND os.owner_id = v_owner
        AND os.strike_count = v_strikes;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n <> 1 THEN
        RAISE EXCEPTION '% season strike count was not reduced', v_hold.club_short_name;
      END IF;
    END IF;

    SELECT coalesce(os.strike_count, 0) INTO v_new_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = v_season
      AND os.owner_id = v_owner;
    v_new_count := coalesce(v_new_count, 0);

    FOR v_fifth IN
      SELECT
        a.id,
        a.amount,
        a.ledger_id,
        nullif(substring(coalesce(a.note, '') || ' ' || coalesce(a.description, '') from 'Season strike #([0-9]+)'), '')::int AS strike_no
      FROM public.competition_fine_applied a
      WHERE a.club_short_name = v_hold.club_short_name
        AND a.tariff_code = 'match_strike_season_fifth'
        AND a.direction = 'fine'
        AND NOT coalesce(a.waived, false)
      ORDER BY a.id
    LOOP
      IF v_fifth.strike_no IS NULL THEN
        RAISE EXCEPTION 'Season strike fine % has no strike number', v_fifth.id;
      END IF;
      IF v_fifth.strike_no <= v_new_count THEN
        CONTINUE;
      END IF;
      IF v_fifth.ledger_id IS NULL THEN
        RAISE EXCEPTION 'Season strike fine % has no ledger row', v_fifth.id;
      END IF;

      SELECT count(*), coalesce(sum(b.amount), 0), min(b.id)
      INTO v_bank_n, v_bank_amt, v_bank_id
      FROM public.bank_ledger b
      WHERE b.club_ledger_id = v_fifth.ledger_id;

      IF v_bank_n <> 1 OR v_bank_amt <> abs(v_fifth.amount) THEN
        RAISE EXCEPTION 'Bank leg for season strike fine % is missing', v_fifth.id;
      END IF;

      PERFORM public.competition_credit_club_balance(v_hold.club_short_name, abs(v_fifth.amount));

      UPDATE public.competition_fine_applied a
      SET waived = true,
          ledger_id = NULL,
          note = concat_ws(E'\n', nullif(btrim(coalesce(a.note, '')), ''), v_marker)
      WHERE a.id = v_fifth.id
        AND NOT coalesce(a.waived, false);

      UPDATE public.gpsl_bank_account
      SET reserves = reserves - abs(v_fifth.amount),
          updated_at = now()
      WHERE id = 1;

      DELETE FROM public.bank_ledger b
      WHERE b.id = v_bank_id
        AND b.club_ledger_id = v_fifth.ledger_id;

      DELETE FROM public.competition_finance_ledger l
      WHERE l.id = v_fifth.ledger_id
        AND l.club_short_name = v_hold.club_short_name;

      v_club_refund := v_club_refund + abs(v_fifth.amount);
    END LOOP;

    IF v_club_refund > 0 OR v_voided > 0 THEN
      PERFORM public.owner_inbox_send(
        'fine_applied',
        'Hold fines and strikes removed',
        'Fixture fines and season strikes from 3 December have been taken off. Amount returned: ₿'
          || trim(to_char(v_club_refund, '999,999,999'))
          || '. Season strikes removed: ' || v_voided::text || '.',
        v_hold.club_short_name,
        NULL, NULL, NULL, NULL, NULL,
        'finances.html',
        'ms_store_hold_refund_bes_jej:20261223:' || v_hold.club_short_name,
        NULL, v_season, NULL
      );
    END IF;

    v_refund_total := v_refund_total + v_club_refund;
  END LOOP;

  RAISE NOTICE 'BES and JEJ hold refund total %', v_refund_total;
END;
$refund$;

SELECT
  c."ShortName" AS club,
  (
    SELECT count(*)
    FROM public.competition_fine_applied a
    WHERE a.club_short_name = c."ShortName"
      AND a.note LIKE '%MS Store hold BES JEJ — refunded 2026-12-23%'
  ) AS fines_waived,
  (
    SELECT coalesce(sum(a.amount), 0)
    FROM public.competition_fine_applied a
    WHERE a.club_short_name = c."ShortName"
      AND a.note LIKE '%MS Store hold BES JEJ — refunded 2026-12-23%'
  ) AS amount_waived,
  (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.owner_id = c.owner_id
      AND os.season_id = (SELECT id FROM public.competition_seasons WHERE is_current ORDER BY id DESC LIMIT 1)
  ) AS season_strikes_now,
  (
    SELECT count(*)
    FROM public.competition_finance_ledger l
    WHERE l.club_short_name = c."ShortName"
      AND l.entry_type = 'gov_fine_compensation'
      AND l.fixture_id IS NOT NULL
      AND l.created_at >= timestamptz '2026-12-03 00:00:00+00'
  ) AS fixture_fines_still_on_ledger
FROM public."Clubs" c
WHERE c."ShortName" IN ('BES', 'JEJ')
ORDER BY c."ShortName";
