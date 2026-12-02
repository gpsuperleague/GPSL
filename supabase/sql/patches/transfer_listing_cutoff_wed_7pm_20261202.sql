-- =============================================================================
-- January window close: no new transfer-market listings or direct bids
-- after 19:00 UK Wednesday 2 Dec 2026.
--
-- A listing started after that finishes on Friday 19:00, after the window
-- closes on Thursday 19:00. Direct bids started after it give the seller
-- 24 hours that also run past Thursday.
--
-- Auctions already Active keep their clock, including a late-bid extension
-- of an hour or five minutes. Accepting a direct offer already in review
-- still works (listing_type direct, bypass flag). Draft bids are untouched.
-- Forced underperformance relists (perpetual_renew) are untouched.
--
-- The block lifts when transfer_window_open is turned off, and in any case
-- after 19:00 UK Wednesday 10 Dec 2026 so the next window is not affected.
--
-- Run once in the Supabase SQL Editor. Safe re-run.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.transfer_new_listing_cutoff_active(
  p_at timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT coalesce(
      (SELECT g.transfer_window_open FROM public.global_settings g WHERE g.id = 1),
      false
    )
    AND coalesce(p_at, now()) >= timestamptz '2026-12-02 19:00:00 Europe/London'
    AND coalesce(p_at, now()) <  timestamptz '2026-12-10 19:00:00 Europe/London';
$function$;

CREATE OR REPLACE FUNCTION public.trg_player_transfer_listings_wed_cutoff()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_kind text := lower(coalesce(NEW.listing_type::text, 'standard'));
  v_status text := lower(coalesce(NEW.status::text, ''));
BEGIN
  IF current_setting('gpsl.bypass_bid_owner_check', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF v_kind IN ('draft', 'direct') OR coalesce(NEW.perpetual_renew, false) THEN
    RETURN NEW;
  END IF;

  IF v_status = 'pending window' THEN
    RETURN NEW;
  END IF;

  IF NOT public.transfer_new_listing_cutoff_active(now()) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Late-bid extensions add 1 hour, then 5 minutes. A fresh extend
    -- jumps the clock by a day.
    IF NEW.end_time IS NULL
       OR (
         OLD.end_time IS NOT NULL
         AND NEW.end_time <= OLD.end_time + interval '6 hours'
       ) THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION
    'New transfer listings and direct bids closed at 7pm Wednesday. Auctions already on the market still finish at 7pm Thursday.';
END;
$function$;

DROP TRIGGER IF EXISTS player_transfer_listings_wed_cutoff
  ON public."Player_Transfer_Listings";

CREATE TRIGGER player_transfer_listings_wed_cutoff
  BEFORE INSERT OR UPDATE OF end_time, status, start_time
  ON public."Player_Transfer_Listings"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_player_transfer_listings_wed_cutoff();

CREATE OR REPLACE FUNCTION public.trg_player_transfer_bids_wed_cutoff()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF current_setting('gpsl.bypass_bid_owner_check', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NOT public.transfer_new_listing_cutoff_active(now()) THEN
    RETURN NEW;
  END IF;

  -- Direct offer to a contracted club. Bids on a room already running,
  -- and draft bids, stay open.
  IF coalesce(NEW.is_direct, false)
     AND NEW.listing_id IS NULL
     AND nullif(btrim(coalesce(NEW.seller_club_id::text, '')), '') IS NOT NULL
     AND NOT coalesce(NEW.is_first_draft_bid, false)
     AND NOT coalesce(NEW.is_draft_join, false) THEN
    RAISE EXCEPTION
      'New transfer listings and direct bids closed at 7pm Wednesday. Auctions already on the market still finish at 7pm Thursday.';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS player_transfer_bids_wed_cutoff
  ON public."Player_Transfer_Bids";

CREATE TRIGGER player_transfer_bids_wed_cutoff
  BEFORE INSERT ON public."Player_Transfer_Bids"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_player_transfer_bids_wed_cutoff();
