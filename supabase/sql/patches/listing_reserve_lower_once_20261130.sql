-- Selling club may lower an open listing's reserve once.
-- The new reserve is what expiry compares with the leading bid.
-- The sale still waits for end_time (including any bid extension).

ALTER TABLE public."Player_Transfer_Listings"
  ADD COLUMN IF NOT EXISTS reserve_lowered_at timestamptz;

COMMENT ON COLUMN public."Player_Transfer_Listings".reserve_lowered_at IS
  'Set when the seller uses their one-time reserve cut. Null means the cut is still available.';

CREATE OR REPLACE FUNCTION public.club_lower_listing_reserve(
  p_listing_id bigint,
  p_reserve numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_listing public."Player_Transfer_Listings"%rowtype;
  v_club text;
  v_new numeric;
  v_bid numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_listing_id IS NULL THEN
    RAISE EXCEPTION 'Listing not found';
  END IF;

  v_new := trunc(p_reserve);
  IF p_reserve IS NULL OR v_new IS DISTINCT FROM p_reserve OR v_new <= 0 THEN
    RAISE EXCEPTION 'Enter a whole reserve above zero';
  END IF;

  SELECT *
  INTO v_listing
  FROM public."Player_Transfer_Listings"
  WHERE id = p_listing_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Listing not found';
  END IF;

  IF NOT public.is_gpsl_admin() THEN
    v_club := public.my_club_shortname();
    IF v_club IS NULL
       OR upper(btrim(v_club)) IS DISTINCT FROM upper(btrim(v_listing.seller_club_id::text)) THEN
      RAISE EXCEPTION 'Only the selling club can lower this reserve';
    END IF;
  END IF;

  IF lower(coalesce(v_listing.listing_type::text, 'standard')) = 'draft' THEN
    RAISE EXCEPTION 'Draft auctions do not use this reserve';
  END IF;

  IF coalesce(v_listing.perpetual_renew, false) THEN
    RAISE EXCEPTION 'This listing is a forced transfer. The reserve cannot be changed.';
  END IF;

  IF v_listing.status NOT IN ('Active', 'Pending Window') THEN
    RAISE EXCEPTION 'The reserve can only be lowered while the listing is still open';
  END IF;

  IF v_listing.reserve_lowered_at IS NOT NULL THEN
    RAISE EXCEPTION 'The reserve has already been lowered once';
  END IF;

  IF v_listing.reserve_price IS NULL OR v_new >= v_listing.reserve_price THEN
    RAISE EXCEPTION 'The new reserve must be below the current reserve';
  END IF;

  UPDATE public."Player_Transfer_Listings"
  SET reserve_price = v_new,
      reserve_lowered_at = now()
  WHERE id = p_listing_id;

  IF to_regprocedure('public.transferengine_sync_listing_high_bid(bigint)') IS NOT NULL THEN
    PERFORM public.transferengine_sync_listing_high_bid(p_listing_id);
  END IF;

  SELECT current_highest_bid
  INTO v_bid
  FROM public."Player_Transfer_Listings"
  WHERE id = p_listing_id;

  RETURN jsonb_build_object(
    'ok', true,
    'listing_id', p_listing_id,
    'previous_reserve', v_listing.reserve_price,
    'reserve_price', v_new,
    'current_highest_bid', v_bid,
    'meets_reserve', v_bid IS NOT NULL AND v_bid >= v_new,
    'status', v_listing.status,
    'end_time', v_listing.end_time
  );
END;
$function$;

COMMENT ON FUNCTION public.club_lower_listing_reserve(bigint, numeric) IS
  'Seller lowers an open standard listing reserve once. Expiry uses the new reserve; the deal is not completed early.';

REVOKE ALL ON FUNCTION public.club_lower_listing_reserve(bigint, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.club_lower_listing_reserve(bigint, numeric) TO authenticated;

NOTIFY pgrst, 'reload schema';
