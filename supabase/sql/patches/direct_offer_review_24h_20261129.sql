-- A direct offer gives the seller 24 hours from the bid to accept or reject.
-- After that, accept is refused. Reject still clears it.
-- Safe re-run.

DO $direct_offer_24h$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.accept_direct_offer(bigint,timestamptz)'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('Direct offer review window has expired' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := replace($old$  IF v_player_id = '' THEN
    RAISE EXCEPTION 'Direct offer missing player id';
  END IF;

  PERFORM public.assert_player_transferable(v_player_id);$old$, E'\r\n', E'\n');
  v_new := replace($new$  IF v_player_id = '' THEN
    RAISE EXCEPTION 'Direct offer missing player id';
  END IF;

  IF v_bid.bid_time IS NOT NULL
     AND v_bid.bid_time + interval '24 hours' < v_now THEN
    RAISE EXCEPTION 'Direct offer review window has expired';
  END IF;

  PERFORM public.assert_player_transferable(v_player_id);$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'direct offer 24h needle not found';
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'direct offer 24h needle not unique';
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$direct_offer_24h$;

SELECT position(
  'Direct offer review window has expired'
  IN pg_get_functiondef('public.accept_direct_offer(bigint,timestamptz)'::regprocedure)
) > 0 AS direct_offer_review_24h;
