-- =============================================================================
-- Direct offer → seller Inbox (and Club Wire)
-- A contracted-club direct offer is a bid with no listing. Nothing else
-- told the selling club, so the 24-hour accept window could expire unseen.
-- Safe re-run. Also writes one message for offers already waiting.
-- =============================================================================

DO $inbox_types$
DECLARE
  v_def text;
  v_list text;
BEGIN
  SELECT pg_get_constraintdef(c.oid)
  INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'public.competition_inbox'::regclass
    AND c.conname = 'competition_inbox_message_type_check';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'competition_inbox_message_type_check is missing';
  END IF;

  SELECT string_agg(quote_literal(t), ', ' ORDER BY t)
  INTO v_list
  FROM (
    SELECT DISTINCT message_type AS t
    FROM public.competition_inbox
    WHERE message_type IS NOT NULL
    UNION
    SELECT (regexp_matches(v_def, '''([^'']+)''', 'g'))[1]
    UNION
    SELECT 'direct_offer_received'
  ) s
  WHERE t IS NOT NULL AND btrim(t) <> '';

  ALTER TABLE public.competition_inbox
    DROP CONSTRAINT IF EXISTS competition_inbox_message_type_check;

  EXECUTE format(
    'ALTER TABLE public.competition_inbox
       ADD CONSTRAINT competition_inbox_message_type_check
       CHECK (message_type IN (%s)) NOT VALID',
    v_list
  );

  ALTER TABLE public.competition_inbox
    VALIDATE CONSTRAINT competition_inbox_message_type_check;
END;
$inbox_types$;

CREATE OR REPLACE FUNCTION public.direct_offer_notify_seller(p_bid_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_bid public."Player_Transfer_Bids"%ROWTYPE;
  v_seller text;
  v_buyer text;
  v_buyer_name text;
  v_player text;
  v_fee text;
  v_until text;
  v_owner uuid;
BEGIN
  SELECT * INTO v_bid
  FROM public."Player_Transfer_Bids"
  WHERE bid_id = p_bid_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF NOT coalesce(v_bid.is_direct, false)
     OR v_bid.listing_id IS NOT NULL
     OR nullif(btrim(v_bid.seller_club_id), '') IS NULL
     OR coalesce(v_bid.is_first_draft_bid, false)
     OR coalesce(v_bid.is_draft_join, false)
     OR lower(coalesce(v_bid.status, '')) <> 'active' THEN
    RETURN;
  END IF;

  SELECT c."ShortName"
  INTO v_seller
  FROM public."Clubs" c
  WHERE upper(btrim(c."ShortName")) = upper(btrim(v_bid.seller_club_id))
     OR upper(btrim(c."Club")) = upper(btrim(v_bid.seller_club_id))
  ORDER BY CASE
    WHEN upper(btrim(c."ShortName")) = upper(btrim(v_bid.seller_club_id)) THEN 0
    ELSE 1
  END
  LIMIT 1;

  IF v_seller IS NULL OR v_seller = 'FOREIGN' THEN
    RETURN;
  END IF;

  IF upper(btrim(coalesce(v_bid.bidder_club_id, ''))) = upper(v_seller) THEN
    RETURN;
  END IF;

  SELECT coalesce(nullif(btrim(c."Club"), ''), c."ShortName")
  INTO v_buyer_name
  FROM public."Clubs" c
  WHERE upper(btrim(c."ShortName")) = upper(btrim(coalesce(v_bid.bidder_club_id, '')))
     OR upper(btrim(c."Club")) = upper(btrim(coalesce(v_bid.bidder_club_id, '')))
  ORDER BY CASE
    WHEN upper(btrim(c."ShortName")) = upper(btrim(coalesce(v_bid.bidder_club_id, ''))) THEN 0
    ELSE 1
  END
  LIMIT 1;

  v_buyer := coalesce(v_buyer_name, nullif(btrim(v_bid.bidder_club_id), ''), 'A club');

  SELECT coalesce(nullif(btrim(p."Name"), ''), 'Player ' || btrim(v_bid.player_id))
  INTO v_player
  FROM public."Players" p
  WHERE p."Konami_ID"::text = btrim(v_bid.player_id)
  LIMIT 1;

  v_player := coalesce(v_player, 'Player ' || coalesce(btrim(v_bid.player_id), ''));
  v_fee := '₿ ' || to_char(coalesce(v_bid.bid_amount, 0), 'FM999,999,999,990');
  v_until := to_char(
    (coalesce(v_bid.bid_time, now()) + interval '24 hours') AT TIME ZONE 'Europe/London',
    'Dy DD Mon HH24:MI'
  ) || ' UK';

  PERFORM public.owner_inbox_send(
    'direct_offer_received',
    format('Offer for %s', v_player),
    format(
      E'%s offered %s for %s.\nAccept or reject in Transfer Centre before %s. After that the offer expires.',
      v_buyer, v_fee, v_player, v_until
    ),
    v_seller,
    NULL,
    NULL::bigint,
    NULL::bigint,
    NULL::bigint,
    NULL::bigint,
    'transfer_center.html#seller-review',
    'direct_offer_received:' || v_bid.bid_id::text,
    NULL::text,
    NULL::bigint
  );

  v_owner := public.club_wire_owner_of(v_seller);
  IF v_owner IS NOT NULL AND to_regprocedure('public.club_wire_push(uuid,text,text,text,text,text,numeric,text,text)') IS NOT NULL THEN
    PERFORM public.club_wire_push(
      v_owner,
      v_seller,
      'direct_offer',
      'offer_received',
      'bid:' || v_bid.bid_id::text,
      v_player,
      v_bid.bid_amount,
      v_buyer,
      'transfer_center.html#seller-review'
    );
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_direct_offer_notify_seller()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT coalesce(NEW.is_direct, false)
     OR NEW.listing_id IS NOT NULL
     OR nullif(btrim(NEW.seller_club_id), '') IS NULL THEN
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM public.direct_offer_notify_seller(NEW.bid_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'direct offer inbox skipped (bid %): %', NEW.bid_id, SQLERRM;
  END;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_direct_offer_notify_seller ON public."Player_Transfer_Bids";
CREATE TRIGGER trg_direct_offer_notify_seller
  AFTER INSERT ON public."Player_Transfer_Bids"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_direct_offer_notify_seller();

-- Offers already waiting (including any sent before this patch).
DO $backfill$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT b.bid_id
    FROM public."Player_Transfer_Bids" b
    WHERE coalesce(b.is_direct, false)
      AND b.listing_id IS NULL
      AND nullif(btrim(b.seller_club_id), '') IS NOT NULL
      AND NOT coalesce(b.is_first_draft_bid, false)
      AND NOT coalesce(b.is_draft_join, false)
      AND lower(coalesce(b.status, '')) = 'active'
      AND NOT EXISTS (
        SELECT 1
        FROM public.competition_inbox i
        WHERE i.dedupe_key = 'direct_offer_received:' || b.bid_id::text
      )
  LOOP
    PERFORM public.direct_offer_notify_seller(r.bid_id);
  END LOOP;
END;
$backfill$;
