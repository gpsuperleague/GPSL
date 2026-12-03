-- =============================================================================
-- Transfer Centre — private Discord DMs (never a channel post)
--
-- Seller: a bid needs your decision (listing review, or a direct offer).
-- High bidder: you are waiting on the seller, you won, or the seller declined.
-- Auction wins that never go through seller review also ping the winner.
--
-- Deploy supabase/functions/discord-sky-feed BEFORE running this.
-- An owner_dm row posted by the old function would land in #gpsl-news.
-- Safe re-run. Does not backfill old bids.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.gpsl_discord_dm_owner(
  p_owner uuid,
  p_headline text,
  p_body text,
  p_dedupe_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_discord text;
BEGIN
  IF p_owner IS NULL OR nullif(btrim(coalesce(p_headline, '')), '') IS NULL THEN
    RETURN;
  END IF;

  IF to_regprocedure('public.gpsl_discord_feed_enqueue(text,text,text,integer,text,jsonb)') IS NULL THEN
    RAISE WARNING 'owner DM skipped: discord feed enqueue is missing';
    RETURN;
  END IF;

  SELECT nullif(btrim(r.discord_user_id), '')
  INTO v_discord
  FROM public.gpsl_owner_registry r
  WHERE r.owner_id = p_owner
  LIMIT 1;

  IF v_discord IS NULL THEN
    SELECT nullif(btrim(v.discord_user_id), '')
    INTO v_discord
    FROM public.gpsl_visitors v
    WHERE v.user_id = p_owner
    LIMIT 1;
  END IF;

  IF v_discord IS NULL OR v_discord !~ '^[0-9]{15,22}$' THEN
    RAISE WARNING 'owner DM skipped: no Discord id for %', p_owner;
    RETURN;
  END IF;

  PERFORM public.gpsl_discord_feed_enqueue(
    'owner_dm',
    p_headline,
    p_body,
    NULL,
    p_dedupe_key,
    jsonb_build_object(
      'dm_only', true,
      'discord_user_id', v_discord
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.gpsl_discord_dm_owner(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Listing: seller review, auction win, review declined
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_gpsl_owner_dm_listing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_was_review boolean;
  v_now_review boolean;
  v_just_won boolean;
  v_draft boolean;
  v_pid text;
  v_name text;
  v_seller text;
  v_buyer text;
  v_seller_name text;
  v_buyer_name text;
  v_seller_owner uuid;
  v_buyer_owner uuid;
  v_amt numeric;
  v_fee text;
  v_until text;
  v_tc text := 'https://gpsuperleague.github.io/GPSL/transfer_center.html';
  v_squad text := 'https://gpsuperleague.github.io/GPSL/squad.html';
BEGIN
  BEGIN
    v_was_review := lower(btrim(coalesce(OLD.status::text, ''))) IN ('review', 'seller review');
    v_now_review := lower(btrim(coalesce(NEW.status::text, ''))) IN ('review', 'seller review');
    v_just_won := coalesce(NEW.transfer_completed, false)
      AND NOT coalesce(OLD.transfer_completed, false);
    v_draft := lower(btrim(coalesce(NEW.listing_type::text, ''))) = 'draft';

    IF NOT v_was_review AND NOT v_now_review AND NOT v_just_won THEN
      RETURN NULL;
    END IF;

    v_pid := nullif(btrim(coalesce(NEW.player_id::text, '')), '');
    v_seller := upper(btrim(coalesce(NEW.seller_club_id::text, '')));
    v_buyer := upper(btrim(coalesce(
      NEW.winning_club::text,
      NEW.current_highest_bidder::text,
      ''
    )));
    v_amt := coalesce(NEW.winning_bid, NEW.current_highest_bid);
    v_fee := '₿' || to_char(coalesce(v_amt, 0), 'FM999,999,999,990');

    SELECT coalesce(nullif(btrim(p."Name"), ''), 'Player ' || coalesce(v_pid, ''))
    INTO v_name
    FROM public."Players" p
    WHERE p."Konami_ID"::text = v_pid;

    v_name := coalesce(v_name, 'Player ' || coalesce(v_pid, ''));
    v_seller_name := CASE
      WHEN v_seller = '' THEN 'the seller'
      WHEN to_regprocedure('public.club_wire_club_name(text)') IS NOT NULL
        THEN public.club_wire_club_name(v_seller)
      ELSE v_seller
    END;
    v_buyer_name := CASE
      WHEN v_buyer = '' THEN 'The high bidder'
      WHEN to_regprocedure('public.club_wire_club_name(text)') IS NOT NULL
        THEN public.club_wire_club_name(v_buyer)
      ELSE v_buyer
    END;

    v_seller_owner := CASE
      WHEN to_regprocedure('public.club_wire_owner_of(text)') IS NULL THEN NULL
      ELSE public.club_wire_owner_of(nullif(v_seller, ''))
    END;
    v_buyer_owner := CASE
      WHEN to_regprocedure('public.club_wire_owner_of(text)') IS NULL THEN NULL
      ELSE public.club_wire_owner_of(nullif(v_buyer, ''))
    END;

    IF NEW.seller_review_deadline IS NOT NULL THEN
      v_until := to_char(
        NEW.seller_review_deadline AT TIME ZONE 'Europe/London',
        'Dy DD Mon HH24:MI'
      ) || ' UK';
    END IF;

    -- Entering seller review. Draft auctions have no seller.
    IF v_now_review AND NOT v_was_review AND NOT v_draft THEN
      IF v_seller_owner IS NOT NULL THEN
        PERFORM public.gpsl_discord_dm_owner(
          v_seller_owner,
          'Transfer Centre — decision needed',
          format(
            E'%s needs your decision.\n%s leads at %s.%s\n%s#seller-review',
            v_name,
            v_buyer_name,
            v_fee,
            CASE WHEN v_until IS NULL THEN '' ELSE E'\nReply before ' || v_until || '.' END,
            v_tc
          ),
          'dm:review:seller:' || NEW.id::text || ':' || coalesce(v_until, 'open')
        );
      END IF;

      IF v_buyer_owner IS NOT NULL AND v_buyer IS DISTINCT FROM v_seller THEN
        PERFORM public.gpsl_discord_dm_owner(
          v_buyer_owner,
          'Transfer Centre — bid with the seller',
          format(
            E'You lead the bidding for %s at %s.\n%s has to accept or reject.%s\n%s#awaiting-seller',
            v_name,
            v_fee,
            v_seller_name,
            CASE WHEN v_until IS NULL THEN '' ELSE E'\nTheir cutoff is ' || v_until || '.' END,
            v_tc
          ),
          'dm:review:buyer:' || NEW.id::text || ':' || coalesce(v_until, 'open')
        );
      END IF;
    END IF;

    -- Highest bidder won (review accepted, or the bid met reserve at the close).
    IF v_just_won AND v_buyer_owner IS NOT NULL AND v_buyer IS DISTINCT FROM v_seller THEN
      IF NOT v_was_review
         AND to_regprocedure('public.club_wire_push(uuid,text,text,text,text,text,numeric,text,text)') IS NOT NULL THEN
        PERFORM public.club_wire_push(
          v_buyer_owner,
          v_buyer,
          CASE WHEN v_draft THEN 'player_draft' ELSE 'transfer_list' END,
          'won',
          'listing:' || NEW.id::text,
          v_name,
          v_amt,
          v_seller_name,
          'squad.html'
        );
      END IF;

      PERFORM public.gpsl_discord_dm_owner(
        v_buyer_owner,
        'Transfer Centre — you won',
        format(
          E'You won %s for %s.\n%s',
          v_name,
          v_fee,
          v_squad
        ),
        'dm:won:listing:' || NEW.id::text
      );
    END IF;

    -- Seller declined. The bidder should hear it privately.
    IF v_was_review AND NOT v_now_review AND NOT v_just_won
       AND v_buyer_owner IS NOT NULL AND v_buyer IS DISTINCT FROM v_seller THEN
      PERFORM public.gpsl_discord_dm_owner(
        v_buyer_owner,
        'Transfer Centre — bid declined',
        format(
          E'%s declined the bid for %s (%s).\n%s#awaiting-seller',
          v_seller_name,
          v_name,
          v_fee,
          v_tc
        ),
        'dm:declined:buyer:' || NEW.id::text || ':' || coalesce(v_until, 'closed')
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'owner DM (listing %): %', NEW.id, SQLERRM;
  END;

  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS player_transfer_listings_zz_owner_dm
  ON public."Player_Transfer_Listings";
CREATE TRIGGER player_transfer_listings_zz_owner_dm
  AFTER UPDATE OF status, transfer_completed
  ON public."Player_Transfer_Listings"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_gpsl_owner_dm_listing();

-- ---------------------------------------------------------------------------
-- Direct offer: no listing yet, seller still has 24 hours
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_gpsl_owner_dm_direct_offer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_seller text;
  v_buyer text;
  v_seller_name text;
  v_buyer_name text;
  v_seller_owner uuid;
  v_buyer_owner uuid;
  v_name text;
  v_fee text;
  v_until text;
  v_tc text := 'https://gpsuperleague.github.io/GPSL/transfer_center.html';
BEGIN
  BEGIN
    IF NOT coalesce(NEW.is_direct, false)
       OR NEW.listing_id IS NOT NULL
       OR nullif(btrim(NEW.seller_club_id), '') IS NULL
       OR coalesce(NEW.is_first_draft_bid, false)
       OR coalesce(NEW.is_draft_join, false)
       OR lower(coalesce(NEW.status, '')) <> 'active' THEN
      RETURN NULL;
    END IF;

    IF upper(btrim(coalesce(NEW.bidder_club_id, '')))
       = upper(btrim(NEW.seller_club_id)) THEN
      RETURN NULL;
    END IF;

    v_seller := upper(btrim(NEW.seller_club_id));
    v_buyer := upper(btrim(coalesce(NEW.bidder_club_id, '')));
    v_fee := '₿' || to_char(coalesce(NEW.bid_amount, 0), 'FM999,999,999,990');
    v_until := to_char(
      (coalesce(NEW.bid_time, now()) + interval '24 hours') AT TIME ZONE 'Europe/London',
      'Dy DD Mon HH24:MI'
    ) || ' UK';

    SELECT coalesce(nullif(btrim(p."Name"), ''), 'Player ' || btrim(coalesce(NEW.player_id::text, '')))
    INTO v_name
    FROM public."Players" p
    WHERE p."Konami_ID"::text = btrim(coalesce(NEW.player_id::text, ''));

    v_name := coalesce(v_name, 'Player');
    v_seller_name := CASE
      WHEN to_regprocedure('public.club_wire_club_name(text)') IS NOT NULL
        THEN public.club_wire_club_name(v_seller)
      ELSE v_seller
    END;
    v_buyer_name := CASE
      WHEN v_buyer = '' THEN 'A club'
      WHEN to_regprocedure('public.club_wire_club_name(text)') IS NOT NULL
        THEN public.club_wire_club_name(v_buyer)
      ELSE v_buyer
    END;

    v_seller_owner := CASE
      WHEN to_regprocedure('public.club_wire_owner_of(text)') IS NULL THEN NULL
      ELSE public.club_wire_owner_of(v_seller)
    END;
    v_buyer_owner := CASE
      WHEN v_buyer = '' OR to_regprocedure('public.club_wire_owner_of(text)') IS NULL THEN NULL
      ELSE public.club_wire_owner_of(v_buyer)
    END;

    IF v_seller_owner IS NOT NULL THEN
      PERFORM public.gpsl_discord_dm_owner(
        v_seller_owner,
        'Transfer Centre — offer to review',
        format(
          E'%s offered %s for %s.\nAccept or reject before %s.\n%s#seller-review',
          v_buyer_name, v_fee, v_name, v_until, v_tc
        ),
        'dm:offer:seller:' || NEW.bid_id::text
      );
    END IF;

    IF v_buyer_owner IS NOT NULL THEN
      IF to_regprocedure('public.club_wire_push(uuid,text,text,text,text,text,numeric,text,text)') IS NOT NULL THEN
        PERFORM public.club_wire_push(
          v_buyer_owner,
          v_buyer,
          'direct_offer',
          'under_review',
          'bid:' || NEW.bid_id::text,
          v_name,
          NEW.bid_amount,
          v_seller_name,
          'transfer_center.html#awaiting-seller'
        );
      END IF;

      PERFORM public.gpsl_discord_dm_owner(
        v_buyer_owner,
        'Transfer Centre — offer with the seller',
        format(
          E'Your offer of %s for %s is with %s.\nThey have until %s.\n%s#awaiting-seller',
          v_fee, v_name, v_seller_name, v_until, v_tc
        ),
        'dm:offer:buyer:' || NEW.bid_id::text
      );
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'owner DM (direct offer %): %', NEW.bid_id, SQLERRM;
  END;

  RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS player_transfer_bids_zz_owner_dm
  ON public."Player_Transfer_Bids";
CREATE TRIGGER player_transfer_bids_zz_owner_dm
  AFTER INSERT ON public."Player_Transfer_Bids"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_gpsl_owner_dm_direct_offer();
