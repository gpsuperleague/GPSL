-- Myles Lewis-Skelly was settled to Flamengo at the stale ₿25.7m bid.
-- The bid list ended with Arsenal at ₿30.2m. That extra player pushed
-- Flamengo over 28 and foreign-sold Ryan Gravenberch to Gent.
-- Move Skelly to Arsenal at ₿30.2m, return Gravenberch, refund Flamengo
-- the Skelly fee and tax, claw back the Gent fee, and give the foreign
-- sale slot back. No overflow fine was charged.
-- Safe to re-run.

DO $repair$
DECLARE
  v_season bigint;
  v_wage numeric;
  v_bank boolean;
  v_row record;
BEGIN
  SELECT id INTO v_season
  FROM public.competition_seasons
  WHERE is_current = true
  ORDER BY id DESC
  LIMIT 1;

  IF (
    SELECT "Contracted_Team" FROM public."Players" WHERE "Konami_ID"::text = '159437'
  ) IS DISTINCT FROM 'FLA' THEN
    RAISE EXCEPTION 'Skelly is not at Flamengo — correction already applied or state changed';
  END IF;

  IF (
    SELECT "Contracted_Team" FROM public."Players" WHERE "Konami_ID"::text = '127069'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Gravenberch is already at a club';
  END IF;

  -- Flamengo: give back the Skelly fee and its tax. Take back the Gent fee.
  FOR v_row IN
    SELECT l.*
    FROM public.competition_finance_ledger l
    WHERE l.id IN (1923923, 1923924, 1923961)
    ORDER BY l.id
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.bank_ledger b WHERE b.club_ledger_id = v_row.id
    ) INTO v_bank;

    PERFORM public.post_club_ledger(
      'FLA',
      v_row.entry_type,
      -v_row.amount,
      CASE v_row.id
        WHEN 1923923 THEN 'Refund: Myles Lewis-Skelly purchase reversed — won by Arsenal at ₿30,200,000'
        WHEN 1923924 THEN 'Refund: income tax on the reversed Myles Lewis-Skelly purchase'
        ELSE 'Clawback: Ryan Gravenberch foreign sale reversed — he stays at Flamengo'
      END,
      jsonb_build_object(
        'refund_of_ledger_id', v_row.id,
        'admin_reversal', true,
        'reason', 'skelly_gravenberch_correction_20261130'
      ),
      coalesce(v_row.season_id, v_season),
      NULL,
      v_bank,
      true
    );
  END LOOP;

  PERFORM public.post_club_ledger(
    'ARS',
    'transfer_purchase',
    -30200000,
    'Purchase: Myles Lewis-Skelly',
    jsonb_build_object(
      'player_id', '159437',
      'listing_id', 3383,
      'admin_reversal', true,
      'reason', 'skelly_gravenberch_correction_20261130',
      'corrected_fee', 30200000
    ),
    v_season,
    NULL,
    true,
    true
  );

  PERFORM public.post_club_ledger(
    'ARS',
    'gov_income_tax',
    -453000,
    'Income tax — Myles Lewis-Skelly',
    jsonb_build_object(
      'player_id', '159437',
      'listing_id', 3383,
      'income_tax_pct', 1.5,
      'income_tax_source', 'transfer',
      'taxable_spend', 30200000,
      'admin_reversal', true,
      'reason', 'skelly_gravenberch_correction_20261130'
    ),
    v_season,
    NULL,
    true,
    true
  );

  UPDATE public."Transfer_History"
  SET transfer_sale_note = 'admin_reversed'
  WHERE id IN (29159, 29178)
    AND coalesce(transfer_sale_note, '') IS DISTINCT FROM 'admin_reversed';

  UPDATE public."Player_Transfer_Listings"
  SET current_highest_bid = 30200000,
      current_highest_bidder = 'ARS',
      winning_bid = 30200000,
      winning_club = 'ARS',
      transfer_completed = true,
      status = 'Closed'
  WHERE id = 3383;

  INSERT INTO public."Transfer_History" (
    player_id, seller_club_id, buyer_club_id, fee, agent_fee,
    transfer_time, listing_id, transfer_sale_note
  )
  VALUES (
    '159437', NULL, 'ARS', 30200000, 0,
    now(), 3383, 'admin_correction'
  );

  UPDATE public."Players"
  SET "Contracted_Team" = 'ARS'
  WHERE "Konami_ID"::text = '159437'
    AND "Contracted_Team" = 'FLA';

  PERFORM public.player_clear_foreign_contract_lock('127069');

  UPDATE public."Clubs"
  SET foreign_interest_remaining = foreign_interest_remaining + 1,
      foreign_tracking_teams = CASE
        WHEN 'Gent' = ANY (coalesce(foreign_tracking_teams, '{}'))
          THEN foreign_tracking_teams
        ELSE array_append(coalesce(foreign_tracking_teams, '{}'), 'Gent')
      END
  WHERE "ShortName" = 'FLA';

  v_wage := public.calculate_player_wage_for_club('127069', 'FLA');

  UPDATE public."Players"
  SET "Contracted_Team" = 'FLA',
      "Season_Signed" = public.current_gpsl_season_label(),
      contract_seasons_remaining = 3,
      contract_wage = v_wage
  WHERE "Konami_ID"::text = '127069'
    AND "Contracted_Team" IS NULL;

  -- Signed in October, before the January half. The club-change trigger
  -- treats a move made now as a January contract. Put the October terms back.
  UPDATE public."Players"
  SET contract_end_window = 'summer',
      contract_seasons_remaining = 3,
      contract_join_second_half = false
  WHERE "Konami_ID"::text = '127069';

  IF (SELECT count(*) FROM public."Players" WHERE "Contracted_Team" = 'FLA') > 28 THEN
    RAISE EXCEPTION 'Flamengo would be over 28 after the correction';
  END IF;
  IF (SELECT count(*) FROM public."Players" WHERE "Contracted_Team" = 'ARS') > 28 THEN
    RAISE EXCEPTION 'Arsenal would be over 28 after the correction';
  END IF;
END;
$repair$;
