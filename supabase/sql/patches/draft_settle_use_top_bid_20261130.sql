-- Auto-bid places the next step, which places the one after that.
-- When those calls unwind, each one wrote its own amount back onto the
-- listing. The first counter-bid was left as the stored high bid, and
-- settlement trusted that figure.
-- Keep a higher bid that a nested call already recorded, and settle from
-- the bid rows rather than the stored high bid.
-- Safe to re-run.

DO $patch$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_n int;
BEGIN
  v_def := pg_get_functiondef('public.player_draft_place_auto_bid(text,text,numeric)'::regprocedure);
  v_old := 'WHERE id = v_listing_id;';
  v_new := 'WHERE id = v_listing_id AND (current_highest_bid IS NULL OR current_highest_bid <= p_amount);';
  IF position(v_new IN v_def) = 0 THEN
    SELECT count(*) INTO v_n FROM regexp_matches(v_def, v_old, 'g');
    IF v_n IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'place_auto_bid listing update matched % times', coalesce(v_n, 0);
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;

  v_def := pg_get_functiondef('public.transferengine_accept_draft_sale(bigint)'::regprocedure);
  v_old := 'v_amount := v_listing.current_highest_bid;';
  v_new := 'v_buyer := NULL; v_amount := NULL;';
  IF position(v_new IN v_def) = 0 THEN
    SELECT count(*) INTO v_n FROM regexp_matches(v_def, v_old, 'g');
    IF v_n IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'accept_draft_sale high-bid read matched % times', coalesce(v_n, 0);
    END IF;
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END;
$patch$;
