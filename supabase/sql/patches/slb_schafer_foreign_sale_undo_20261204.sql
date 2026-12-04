-- Undo Slovan Bratislava's foreign sale of András Schäfer to Torino.
-- History 29213, ledger 2308160, inbox 3973695. Window was shut.
-- Puts him back on the October contract: season 1, 3 seasons, summer window.
-- Safe re-run: stops once the history row is marked admin_reversed.

DO $undo$
DECLARE
  v_hist public."Transfer_History"%rowtype;
  v_balance numeric;
  v_ledger_amount numeric;
  v_ledger_club text;
  v_ledger_type text;
  v_wage numeric;
  v_label text;
  v_inbox jsonb;
  v_player public."Players"%rowtype;
BEGIN
  SELECT * INTO v_hist
  FROM public."Transfer_History"
  WHERE id = 29213
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer history 29213 is missing';
  END IF;

  IF coalesce(v_hist.transfer_sale_note, '') = 'admin_reversed' THEN
    RETURN;
  END IF;

  IF v_hist.player_id::text IS DISTINCT FROM '128479'
     OR v_hist.seller_club_id IS DISTINCT FROM 'SLB'
     OR v_hist.buyer_club_id IS DISTINCT FROM 'FOREIGN'
     OR v_hist.foreign_buyer_name IS DISTINCT FROM 'Torino'
     OR v_hist.fee IS DISTINCT FROM 11900000
     OR v_hist.transfer_sale_note IS NOT NULL THEN
    RAISE EXCEPTION 'History 29213 is not the Schäfer sale to Torino';
  END IF;

  SELECT balance INTO v_balance
  FROM public."Club_Finances"
  WHERE club_name = 'SLB'
  FOR UPDATE;

  IF v_balance IS DISTINCT FROM -56894772.5 THEN
    RAISE EXCEPTION 'SLB balance is %, expected -56894772.5', v_balance;
  END IF;

  SELECT l.amount, l.club_short_name, l.entry_type
  INTO v_ledger_amount, v_ledger_club, v_ledger_type
  FROM public.competition_finance_ledger l
  WHERE l.id = 2308160
  FOR UPDATE;

  IF NOT FOUND
     OR v_ledger_amount IS DISTINCT FROM 11900000
     OR v_ledger_club IS DISTINCT FROM 'SLB'
     OR v_ledger_type IS DISTINCT FROM 'transfer_foreign_sale'
     OR NOT EXISTS (
       SELECT 1
       FROM public.competition_finance_ledger l
       WHERE l.id = 2308160
         AND l.metadata->>'transfer_history_id' = '29213'
         AND l.metadata->>'player_id' = '128479'
     ) THEN
    RAISE EXCEPTION 'Ledger 2308160 is not the Schäfer foreign-sale credit';
  END IF;

  SELECT * INTO v_player
  FROM public."Players"
  WHERE "Konami_ID"::text = '128479'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player 128479 is missing';
  END IF;

  IF v_player."Contracted_Team" IS NOT NULL THEN
    RAISE EXCEPTION 'Schäfer is already at %', v_player."Contracted_Team";
  END IF;

  IF v_player.foreign_contract_club IS DISTINCT FROM 'Torino' THEN
    RAISE EXCEPTION 'Foreign lock is %, expected Torino', v_player.foreign_contract_club;
  END IF;

  v_label := public.current_gpsl_season_label();
  IF v_label IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Season label is %, expected 1', v_label;
  END IF;

  v_wage := public.calculate_player_wage_for_club('128479', 'SLB');
  IF v_wage IS NULL OR v_wage <= 0 THEN
    RAISE EXCEPTION 'Could not calculate Schäfer wage at Bratislava';
  END IF;

  UPDATE public."Club_Finances"
  SET balance = v_balance - 11900000
  WHERE club_name = 'SLB';

  DELETE FROM public.competition_finance_ledger
  WHERE id = 2308160;

  UPDATE public."Transfer_History"
  SET transfer_sale_note = 'admin_reversed'
  WHERE id = 29213;

  UPDATE public."Clubs"
  SET foreign_interest_remaining = foreign_interest_remaining + 1,
      foreign_tracking_teams = CASE
        WHEN 'Torino' = ANY (coalesce(foreign_tracking_teams, '{}'))
          THEN foreign_tracking_teams
        ELSE array_append(coalesce(foreign_tracking_teams, '{}'), 'Torino')
      END
  WHERE "ShortName" = 'SLB'
    AND foreign_interest_remaining = 2;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Bratislava foreign-sale slots were not 2';
  END IF;

  -- Club change in February would stamp a new January contract.
  -- Set the club first, then put the October terms back.
  UPDATE public."Players"
  SET "Contracted_Team" = 'SLB',
      "Season_Signed" = v_label,
      contract_seasons_remaining = 3,
      contract_wage = v_wage,
      foreign_contract_club = NULL,
      foreign_contract_sold_season_id = NULL,
      foreign_contract_unlock_season_label = NULL,
      foreign_contract_unlock_window = NULL,
      foreign_contract_lock_kind = NULL
  WHERE "Konami_ID"::text = '128479';

  UPDATE public."Players"
  SET contract_join_second_half = false,
      contract_end_window = 'summer',
      contract_seasons_remaining = 3
  WHERE "Konami_ID"::text = '128479'
    AND "Contracted_Team" = 'SLB';

  SELECT to_jsonb(i) INTO v_inbox
  FROM public.competition_inbox i
  WHERE i.id = 3973695
  FOR UPDATE;

  IF v_inbox IS NULL
     OR v_inbox->>'title' IS DISTINCT FROM 'Sold András Schäfer'
     OR v_inbox->>'message_type' IS DISTINCT FROM 'transfer_sold'
     OR (v_inbox->>'created_at')::timestamptz IS DISTINCT FROM timestamptz '2026-12-04 18:56:54.734789+00' THEN
    RAISE EXCEPTION 'Inbox 3973695 is not the Schäfer sold message';
  END IF;

  IF v_inbox ? 'club_short_name'
     AND upper(coalesce(v_inbox->>'club_short_name', '')) IS DISTINCT FROM 'SLB' THEN
    RAISE EXCEPTION 'Inbox 3973695 belongs to %', v_inbox->>'club_short_name';
  END IF;

  DELETE FROM public.competition_inbox
  WHERE id = 3973695;

  SELECT * INTO v_player
  FROM public."Players"
  WHERE "Konami_ID"::text = '128479';

  IF v_player."Contracted_Team" IS DISTINCT FROM 'SLB'
     OR v_player."Season_Signed" IS DISTINCT FROM '1'
     OR v_player.contract_seasons_remaining IS DISTINCT FROM 3
     OR v_player.contract_join_second_half IS DISTINCT FROM false
     OR v_player.contract_end_window IS DISTINCT FROM 'summer'
     OR v_player.foreign_contract_club IS NOT NULL
     OR v_player.foreign_contract_lock_kind IS NOT NULL THEN
    RAISE EXCEPTION 'Schäfer contract was not restored';
  END IF;
END;
$undo$;

SELECT jsonb_build_object(
  'player', (
    SELECT jsonb_build_object(
      'club', p."Contracted_Team",
      'season', p."Season_Signed",
      'seasons_left', p.contract_seasons_remaining,
      'end', p.contract_end_window,
      'second_half', p.contract_join_second_half,
      'wage', p.contract_wage,
      'lock', p.foreign_contract_club
    )
    FROM public."Players" p
    WHERE p."Konami_ID"::text = '128479'
  ),
  'balance', (
    SELECT balance FROM public."Club_Finances" WHERE club_name = 'SLB'
  ),
  'slots', (
    SELECT jsonb_build_object(
      'left', c.foreign_interest_remaining,
      'tracking', c.foreign_tracking_teams
    )
    FROM public."Clubs" c
    WHERE c."ShortName" = 'SLB'
  ),
  'history_note', (
    SELECT transfer_sale_note FROM public."Transfer_History" WHERE id = 29213
  ),
  'ledger_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_finance_ledger WHERE id = 2308160
  ),
  'inbox_gone', NOT EXISTS (
    SELECT 1 FROM public.competition_inbox WHERE id = 3973695
  )
) AS undone;
