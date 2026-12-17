-- Besiktas vs Tigres, League Cup fixture 10015.
-- March lock at 19:02 UK applied a no-proposal match strike to both clubs
-- before the cup could be put on the club fixture hold.
-- Undo both strikes and ₿500k fines, then put the tie on delay so later
-- March award work skips it. Leave the tie on February.
-- Safe to re-run. Open fresh from disk. Do not reuse an older paste.
-- Must be run in the Supabase SQL editor. A commit alone does not apply it.

DO $undo$
DECLARE
  v_season bigint;
  v_n int;
  v_bank numeric;
  v_bes_bal numeric;
  v_tig_bal numeric;
BEGIN
  SELECT id INTO v_season
  FROM public.competition_seasons
  WHERE is_current = true AND status = 'active'
  ORDER BY id DESC
  LIMIT 1;

  IF v_season IS NULL THEN
    RAISE EXCEPTION 'No active current season';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id IN (5053303, 5053304)
      AND a.waived
      AND a.note LIKE '%Club hold — refunded 2026-12-17%'
  ) THEN
    UPDATE public.competition_fixtures
    SET discipline_delayed = true,
        discipline_delayed_at = coalesce(discipline_delayed_at, now()),
        discipline_delayed_note = coalesce(
          nullif(btrim(discipline_delayed_note), ''),
          'Club fixture hold — February cup kept for the break'
        )
    WHERE id = 10015
      AND status = 'scheduled'
      AND NOT coalesce(discipline_delayed, false);
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures f
    WHERE f.id = 10015
      AND f.home_club_short_name = 'BES'
      AND f.away_club_short_name = 'TIG'
      AND f.cup_code = 'league_cup'
      AND f.status = 'scheduled'
      AND f.gpsl_month = 'february'
      AND NOT coalesce(f.is_forfeit, false)
      AND f.home_goals IS NULL
      AND f.away_goals IS NULL
  ) THEN
    RAISE EXCEPTION 'Fixture 10015 is not the open Besiktas vs Tigres League Cup tie';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 5053303
      AND a.club_short_name = 'BES'
      AND a.fixture_id = 10015
      AND a.tariff_code = 'match_strike'
      AND a.direction = 'fine'
      AND a.amount = 500000
      AND a.ledger_id = 3589403
      AND a.note = 'No proposal'
      AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Fine 5053303 is not the Besiktas no-proposal strike';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fine_applied a
    WHERE a.id = 5053304
      AND a.club_short_name = 'TIG'
      AND a.fixture_id = 10015
      AND a.tariff_code = 'match_strike'
      AND a.direction = 'fine'
      AND a.amount = 500000
      AND a.ledger_id = 3589404
      AND a.note = 'No proposal'
      AND NOT coalesce(a.waived, false)
  ) THEN
    RAISE EXCEPTION 'Fine 5053304 is not the Tigres no-proposal strike';
  END IF;

  IF (
    SELECT count(*)
    FROM public.competition_fine_applied a
    WHERE a.fixture_id = 10015
      AND NOT coalesce(a.waived, false)
  ) <> 2 THEN
    RAISE EXCEPTION 'Fixture 10015 has unexpected open fines';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l
    WHERE l.id = 3589403 AND l.club_short_name = 'BES'
      AND l.fixture_id = 10015 AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l
    WHERE l.id = 3589404 AND l.club_short_name = 'TIG'
      AND l.fixture_id = 10015 AND l.amount = -500000
      AND l.entry_type = 'gov_fine_compensation'
  ) THEN
    RAISE EXCEPTION 'Finance ledger rows for 10015 do not match';
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0)
  INTO v_n, v_bank
  FROM public.bank_ledger b
  WHERE b.club_ledger_id = 3589403;
  IF v_n <> 1 OR v_bank <> 500000 THEN
    RAISE EXCEPTION 'Bank leg for Besiktas ledger 3589403 is % rows totalling %', v_n, v_bank;
  END IF;

  SELECT count(*), coalesce(sum(b.amount), 0)
  INTO v_n, v_bank
  FROM public.bank_ledger b
  WHERE b.club_ledger_id = 3589404;
  IF v_n <> 1 OR v_bank <> 500000 THEN
    RAISE EXCEPTION 'Bank leg for Tigres ledger 3589404 is % rows totalling %', v_n, v_bank;
  END IF;

  IF (
    SELECT count(*) FROM public.gpsl_bank_account
  ) <> 1 THEN
    RAISE EXCEPTION 'Expected one bank account';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixture_proposal_strikes s
    WHERE s.id = 889 AND s.fixture_id = 10015
      AND s.club_short_name = 'BES' AND s.gpsl_month = 'march'
      AND NOT coalesce(s.ease_in_void, false)
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.competition_fixture_proposal_strikes s
    WHERE s.id = 890 AND s.fixture_id = 10015
      AND s.club_short_name = 'TIG' AND s.gpsl_month = 'march'
      AND NOT coalesce(s.ease_in_void, false)
  ) OR (
    SELECT count(*)
    FROM public.competition_fixture_proposal_strikes s
    WHERE s.fixture_id = 10015
  ) <> 2 THEN
    RAISE EXCEPTION 'Proposal strikes on 10015 are not the expected March pair';
  END IF;

  IF (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = v_season
      AND os.owner_id = '52a576b1-9efe-4bb8-875a-74eb1ab0963b'
  ) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Besiktas season strikes were not 1';
  END IF;

  IF (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.season_id = v_season
      AND os.owner_id = '27eecac0-8b3b-475b-8392-8541ea125537'
  ) IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'Tigres season strikes were not 3';
  END IF;

  SELECT f.balance INTO v_bes_bal
  FROM public."Club_Finances" f
  WHERE upper(f.club_name) = 'BES';
  SELECT f.balance INTO v_tig_bal
  FROM public."Club_Finances" f
  WHERE upper(f.club_name) = 'TIG';

  IF v_bes_bal IS NULL OR v_tig_bal IS NULL THEN
    RAISE EXCEPTION 'Club finance rows missing for BES or TIG';
  END IF;

  PERFORM public.competition_credit_club_balance('BES', 500000);
  PERFORM public.competition_credit_club_balance('TIG', 500000);

  UPDATE public.competition_fine_applied a
  SET waived = true,
      ledger_id = NULL,
      note = concat_ws(
        E'\n',
        nullif(btrim(coalesce(a.note, '')), ''),
        'Club hold — refunded 2026-12-17'
      )
  WHERE a.id IN (5053303, 5053304)
    AND NOT coalesce(a.waived, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Waived % fines, expected 2', v_n;
  END IF;

  UPDATE public.gpsl_bank_account
  SET reserves = reserves - 1000000,
      updated_at = now()
  WHERE id = 1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Bank reserves were not reduced';
  END IF;

  DELETE FROM public.bank_ledger b
  WHERE b.id = 3554156
    AND b.club_ledger_id = 3589403
    AND b.amount = 500000
    AND b.club_short_name = 'BES';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Besiktas bank ledger row was not removed';
  END IF;

  DELETE FROM public.bank_ledger b
  WHERE b.id = 3554157
    AND b.club_ledger_id = 3589404
    AND b.amount = 500000
    AND b.club_short_name = 'TIG';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Tigres bank ledger row was not removed';
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id = 3589403
    AND l.club_short_name = 'BES'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Besiktas club ledger row was not removed';
  END IF;

  DELETE FROM public.competition_finance_ledger l
  WHERE l.id = 3589404
    AND l.club_short_name = 'TIG'
    AND l.amount = -500000;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Tigres club ledger row was not removed';
  END IF;

  UPDATE public.competition_fixture_proposal_strikes s
  SET ease_in_void = true
  WHERE s.id IN (889, 890)
    AND s.fixture_id = 10015
    AND NOT coalesce(s.ease_in_void, false);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 2 THEN
    RAISE EXCEPTION 'Voided % proposal strikes, expected 2', v_n;
  END IF;

  UPDATE public.competition_owner_season_strikes os
  SET strike_count = os.strike_count - 1,
      updated_at = now()
  WHERE os.season_id = v_season
    AND os.owner_id = '52a576b1-9efe-4bb8-875a-74eb1ab0963b'
    AND os.strike_count = 1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Besiktas season strike was not reduced';
  END IF;

  UPDATE public.competition_owner_season_strikes os
  SET strike_count = os.strike_count - 1,
      updated_at = now()
  WHERE os.season_id = v_season
    AND os.owner_id = '27eecac0-8b3b-475b-8392-8541ea125537'
    AND os.strike_count = 3;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'Tigres season strike was not reduced';
  END IF;

  UPDATE public.competition_fixtures
  SET discipline_delayed = true,
      discipline_delayed_at = coalesce(discipline_delayed_at, now()),
      discipline_delayed_note = 'Club fixture hold — February cup kept for the break'
  WHERE id = 10015
    AND status = 'scheduled';

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures
    WHERE id = 10015
      AND status = 'scheduled'
      AND discipline_delayed
      AND gpsl_month = 'february'
  ) THEN
    RAISE EXCEPTION 'Fixture 10015 was not left delayed on February';
  END IF;

  IF (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'BES'
  ) IS DISTINCT FROM (v_bes_bal + 500000)
  OR (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'TIG'
  ) IS DISTINCT FROM (v_tig_bal + 500000) THEN
    RAISE EXCEPTION 'Club balances did not rise by ₿500k each';
  END IF;
END;
$undo$;

SELECT jsonb_build_object(
  'fixture', (
    SELECT jsonb_build_object(
      'id', f.id,
      'status', f.status,
      'gpsl_month', f.gpsl_month,
      'discipline_delayed', f.discipline_delayed,
      'discipline_delayed_note', f.discipline_delayed_note
    )
    FROM public.competition_fixtures f
    WHERE f.id = 10015
  ),
  'fines', (
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'club', a.club_short_name,
        'waived', a.waived,
        'note', a.note
      )
      ORDER BY a.id
    )
    FROM public.competition_fine_applied a
    WHERE a.id IN (5053303, 5053304)
  ),
  'proposal_strikes_void', (
    SELECT bool_and(s.ease_in_void)
    FROM public.competition_fixture_proposal_strikes s
    WHERE s.id IN (889, 890)
  ),
  'bes_season_strikes', (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.owner_id = '52a576b1-9efe-4bb8-875a-74eb1ab0963b'
      AND os.season_id = (
        SELECT id FROM public.competition_seasons
        WHERE is_current AND status = 'active'
        ORDER BY id DESC LIMIT 1
      )
  ),
  'tig_season_strikes', (
    SELECT os.strike_count
    FROM public.competition_owner_season_strikes os
    WHERE os.owner_id = '27eecac0-8b3b-475b-8392-8541ea125537'
      AND os.season_id = (
        SELECT id FROM public.competition_seasons
        WHERE is_current AND status = 'active'
        ORDER BY id DESC LIMIT 1
      )
  ),
  'bes_balance', (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'BES'
  ),
  'tig_balance', (
    SELECT f.balance FROM public."Club_Finances" f WHERE upper(f.club_name) = 'TIG'
  ),
  'ledger_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger l WHERE l.id IN (3589403, 3589404)
  ),
  'bank_gone', NOT EXISTS (
    SELECT 1 FROM public.bank_ledger b WHERE b.id IN (3554156, 3554157)
  )
) AS report;
