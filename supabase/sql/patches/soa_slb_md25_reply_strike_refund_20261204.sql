-- SOA vs SLB, Superleague MD25 (fixture 9204).
-- The 3 Dec missed-reply charge landed while Schedule was timing out.
-- Omnisports have since accepted Bratislava's 15:30 UK offer.
-- Refund the ₿500,000 and stop that reply strike counting.
-- The season-fifth ₿1m on the same fixture was already waived. Leave it.
-- The agreed kick-off stays.

DO $refund$
DECLARE
  v_n int;
  v_bank numeric;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 3852406
      AND a.waived
      AND a.note LIKE '%Schedule timeout — refunded 2026-12-04%'
  ) THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 3852406
      AND a.club_short_name = 'SOA'
      AND a.fixture_id = 9204
      AND a.tariff_code = 'match_strike'
      AND a.direction = 'fine'
      AND a.amount = 500000
      AND a.ledger_id = 2210512
      AND a.note = 'Missed reply'
      AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Fine 3852406 is not the expected SOA missed reply';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 3852407
      AND a.fixture_id = 9204
      AND a.tariff_code = 'match_strike_season_fifth'
      AND a.waived
      AND a.ledger_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Season-fifth fine 3852407 was not already waived';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_finance_ledger l
    WHERE l.id = 2210512
      AND l.club_short_name = 'SOA'
      AND l.fixture_id = 9204
      AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation'
  ) THEN
    RAISE EXCEPTION 'Ledger 2210512 does not match the fine';
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0)
  INTO v_n, v_bank
  FROM public.bank_ledger b
  WHERE b.club_ledger_id = 2210512;

  IF v_n <> 1 OR v_bank <> 500000 THEN
    RAISE EXCEPTION 'Bank leg for 2210512 is % rows totalling %', v_n, v_bank;
  END IF;

  IF (
    SELECT count(*) FROM public.gpsl_bank_account
  ) <> 1 THEN
    RAISE EXCEPTION 'Expected one bank account';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixture_reply_strikes s
    WHERE s.fixture_id = 9204
      AND s.club_short_name = 'SOA'
      AND s.pending_proposal_id = 819
      AND s.kind = 'deadline'
      AND NOT coalesce(s.ease_in_void, false)
  ) OR (
    SELECT count(*)
    FROM public.competition_fixture_reply_strikes s
    WHERE s.fixture_id = 9204
  ) <> 1 THEN
    RAISE EXCEPTION 'Reply strike on 9204 is not the single SOA deadline row';
  END IF;

  IF (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = 1
      AND os.owner_id = '92c8d019-3444-409b-8578-30089a34df2b'
  ) IS DISTINCT FROM 4 THEN
    RAISE EXCEPTION 'SOA season strikes were not 4';
  END IF;

  IF (
    SELECT f.balance
    FROM public."Club_Finances" f
    WHERE upper(f.club_name) = 'SOA'
  ) IS DISTINCT FROM 55390184 THEN
    RAISE EXCEPTION 'SOA balance was not 55390184';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixture_schedule s
    WHERE s.fixture_id = 9204
      AND s.status = 'agreed'
      AND s.agreed_kickoff_at = '2026-12-04 15:30:00+00'
  ) THEN
    RAISE EXCEPTION 'Fixture 9204 is not agreed for 15:30 UK';
  END IF;

  PERFORM public.competition_credit_club_balance('SOA', 500000);

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'Schedule timeout — refunded 2026-12-04'
      )
  WHERE a.id = 3852406
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Fine 3852406 was not waived';
  END IF;

  UPDATE public.gpsl_bank_account
  SET reserves = reserves - 500000,
      updated_at = now()
  WHERE id = 1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Bank reserves were not reduced';
  END IF;

  DELETE FROM public.bank_ledger b
  WHERE b.club_ledger_id = 2210512
    AND b.id = 2175702
    AND b.amount = 500000
    AND b.club_short_name = 'SOA';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Bank ledger row was not removed';
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id = 2210512
    AND l.club_short_name = 'SOA'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Club ledger row was not removed';
  END IF;

  UPDATE public.competition_fixture_reply_strikes s
  SET ease_in_void = true
  WHERE s.fixture_id = 9204
    AND s.club_short_name = 'SOA'
    AND s.pending_proposal_id = 819
    AND s.kind = 'deadline'
    AND NOT coalesce(s.ease_in_void, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Reply strike was not voided';
  END IF;

  UPDATE public.competition_owner_season_strikes os
  SET strike_count = os.strike_count - 1,
      updated_at = now()
  WHERE os.season_id = 1
    AND os.owner_id = '92c8d019-3444-409b-8578-30089a34df2b'
    AND os.strike_count = 4;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Season strike count was not reduced';
  END IF;
END;
$refund$;

SELECT jsonb_build_object(
  'fine_waived', (
    SELECT a.waived FROM public.competition_fine_applied a WHERE a.id = 3852406
  ),
  'fine_note', (
    SELECT a.note FROM public.competition_fine_applied a WHERE a.id = 3852406
  ),
  'ledger_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l WHERE l.id = 2210512
  ),
  'bank_gone', NOT EXISTS (
    SELECT 1 FROM public.bank_ledger b WHERE b.club_ledger_id = 2210512
  ),
  'balance', (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'SOA'
  ),
  'season_strikes', (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = 1
      AND os.owner_id = '92c8d019-3444-409b-8578-30089a34df2b'
  ),
  'strike_void', (
    SELECT s.ease_in_void
    FROM public.competition_fixture_reply_strikes s
    WHERE s.fixture_id = 9204 AND s.club_short_name = 'SOA'
  ),
  'kickoff', (
    SELECT s.agreed_kickoff_at
    FROM public.competition_fixture_schedule s
    WHERE s.fixture_id = 9204
  )
) AS result;
