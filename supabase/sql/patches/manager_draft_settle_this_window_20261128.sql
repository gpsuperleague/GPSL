-- Manager draft settlement must use this listing and this window only.
-- A higher bid on an older listing for the same manager is not a bid in
-- the new auction.

CREATE OR REPLACE FUNCTION public.transferengine_accept_manager_draft_sale(p_listing_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_listing public."Manager_Transfer_Listings"%rowtype;
  v_amount  numeric;
  v_buyer   text;
  v_mgr     public."Managers"%rowtype;
  v_buyer_balance numeric;
  v_season_id bigint;
  v_wage bigint;
  v_mgr_name text;
  v_meta jsonb;
  v_window_start timestamptz;
  v_window_end timestamptz;
BEGIN
  SELECT * INTO v_listing
  FROM public."Manager_Transfer_Listings"
  WHERE id = p_listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Manager draft listing % not found', p_listing_id;
  END IF;

  IF v_listing.listing_type IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Manager listing % is not a draft listing', p_listing_id;
  END IF;

  IF v_listing.status NOT IN ('Active', 'Review') THEN
    RETURN;
  END IF;

  SELECT w.draft_start, w.draft_window_end
  INTO v_window_start, v_window_end
  FROM public.manager_draft_auction_window_bounds() w;

  SELECT b.bid_amount, b.bidder_club_id
  INTO v_amount, v_buyer
  FROM public."Manager_Transfer_Bids" b
  WHERE b.is_direct = true
    AND b.listing_id = v_listing.id
    AND (v_window_start IS NULL OR b.bid_time >= v_window_start)
    AND (v_window_end IS NULL OR b.bid_time < v_window_end)
  ORDER BY b.bid_amount DESC, b.bid_time ASC
  LIMIT 1;

  IF v_buyer IS NULL OR v_amount IS NULL OR v_amount <= 0 THEN
    UPDATE public."Manager_Transfer_Listings"
    SET status = 'Closed', transfer_completed = false, updated_at = now()
    WHERE id = v_listing.id;
    RETURN;
  END IF;

  UPDATE public."Manager_Transfer_Listings"
  SET current_highest_bid = v_amount,
      current_highest_bidder = v_buyer,
      updated_at = now()
  WHERE id = v_listing.id;

  SELECT * INTO v_mgr
  FROM public."Managers"
  WHERE id = v_listing.manager_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Manager % not found for draft listing %', v_listing.manager_id, p_listing_id;
  END IF;

  IF v_mgr.contracted_club IS NOT NULL AND btrim(v_mgr.contracted_club) <> '' THEN
    UPDATE public."Manager_Transfer_Listings"
    SET status = 'Closed',
        transfer_completed = (upper(btrim(v_mgr.contracted_club)) = upper(btrim(v_buyer))),
        updated_at = now()
    WHERE id = v_listing.id;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public."Managers" m WHERE m.contracted_club = v_buyer
  ) OR EXISTS (
    SELECT 1 FROM public."Clubs" c
    WHERE c."ShortName" = v_buyer AND c.manager_id IS NOT NULL
  ) THEN
    UPDATE public."Manager_Transfer_Listings"
    SET status = 'Closed', transfer_completed = false, updated_at = now()
    WHERE id = v_listing.id;
    RAISE EXCEPTION 'Buyer % already has a manager — cannot settle draft listing %', v_buyer, p_listing_id;
  END IF;

  SELECT balance
  INTO v_buyer_balance
  FROM public."Club_Finances"
  WHERE club_name = v_buyer
  FOR UPDATE;

  IF v_buyer_balance IS NULL THEN
    RAISE EXCEPTION 'Club finances not found for % (listing %)', v_buyer, p_listing_id;
  END IF;

  v_mgr_name := coalesce(nullif(btrim(v_mgr.name), ''), 'Manager #' || v_listing.manager_id::text);

  v_meta := jsonb_build_object(
    'manager_draft', true,
    'listing_id', v_listing.id,
    'manager_id', v_listing.manager_id,
    'kind', 'manager'
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_finance_ledger l
    WHERE l.entry_type = 'contract_signing_offer'
      AND l.metadata->>'listing_id' = v_listing.id::text
      AND coalesce(l.metadata->>'manager_draft', '') IN ('true', 't', '1')
      AND upper(btrim(l.club_short_name)) = upper(btrim(v_buyer))
      AND l.amount < 0
  ) THEN
    PERFORM public.post_club_ledger(
      v_buyer,
      'contract_signing_offer',
      -abs(v_amount),
      format('Manager draft signing — %s', v_mgr_name),
      v_meta,
      NULL,
      NULL,
      true,
      true
    );
  END IF;

  SELECT id INTO v_season_id
  FROM public.competition_seasons
  WHERE is_current = true
  ORDER BY id DESC
  LIMIT 1;

  v_wage := public.manager_weekly_wage_for(v_mgr.market_value);

  UPDATE public."Managers"
  SET contracted_club = v_buyer,
      contract_seasons_remaining = 2,
      weekly_wage = v_wage,
      signed_season_id = v_season_id,
      updated_at = now()
  WHERE id = v_listing.manager_id;

  PERFORM public.manager_sync_club_rating(v_buyer);

  UPDATE public."Manager_Transfer_Listings"
  SET status = 'Closed',
      transfer_completed = true,
      updated_at = now()
  WHERE id = v_listing.id;

  IF to_regprocedure(
    'public.manager_stint_open(bigint, text, numeric, text, bigint, timestamp with time zone)'
  ) IS NOT NULL THEN
    PERFORM public.manager_stint_open(
      v_listing.manager_id,
      v_buyer,
      v_amount,
      'draft',
      v_season_id,
      now()
    );
  END IF;
END;
$function$;
