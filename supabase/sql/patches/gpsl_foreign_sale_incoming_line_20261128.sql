-- Incoming lines for paid foreign sales whose cash is already in the balance.
-- apply_balance false, so the fee is not added again.
-- Safe to re-run: post_transfer_ledger_for_history returns if the line exists.

CREATE TEMP TABLE _fee_before AS
SELECT f.club_name, f.balance
FROM public."Club_Finances" f
WHERE f.club_name IN ('JUB', 'ATM', 'BES', 'VIL');

CREATE TEMP TABLE _gap AS
SELECT h.id, h.transfer_time
FROM public."Transfer_History" h
WHERE h.transfer_time >= (
  SELECT s.started_at
  FROM public.competition_seasons s
  WHERE s.is_current IS TRUE
  ORDER BY s.id DESC
  LIMIT 1
)
  AND h.buyer_club_id = 'FOREIGN'
  AND coalesce(h.fee, 0) > 0
  AND coalesce(h.transfer_sale_note, '') IS DISTINCT FROM 'new_owner_release'
  AND h.seller_club_id IN ('JUB', 'ATM', 'BES', 'VIL')
  AND NOT EXISTS (
    SELECT 1
    FROM public.competition_finance_ledger l
    WHERE l.metadata->>'transfer_history_id' = h.id::text
      AND l.entry_type = 'transfer_foreign_sale'
      AND l.club_short_name = h.seller_club_id
  );

DO $post$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM _gap LOOP
    PERFORM public.post_transfer_ledger_for_history(r.id, false);
  END LOOP;
END
$post$;

UPDATE public.competition_finance_ledger l
SET created_at = g.transfer_time
FROM _gap g
WHERE l.metadata->>'transfer_history_id' = g.id::text
  AND l.entry_type = 'transfer_foreign_sale';

SELECT h.seller_club_id AS club,
  p."Name" AS player,
  h.foreign_buyer_name AS buyer,
  l.amount,
  l.description,
  b.balance AS balance_before,
  f.balance AS balance_after,
  (f.balance = b.balance) AS balance_unchanged
FROM _gap g
JOIN public."Transfer_History" h ON h.id = g.id
JOIN public.competition_finance_ledger l
  ON l.metadata->>'transfer_history_id' = h.id::text
 AND l.entry_type = 'transfer_foreign_sale'
 AND l.club_short_name = h.seller_club_id
LEFT JOIN public."Players" p ON p."Konami_ID"::text = h.player_id::text
JOIN _fee_before b ON b.club_name = h.seller_club_id
JOIN public."Club_Finances" f ON f.club_name = h.seller_club_id
ORDER BY h.seller_club_id, p."Name";
