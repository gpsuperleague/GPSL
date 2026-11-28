-- A January signing lasts until GPSL January of the season three after
-- the one he joined. Season 1 → January of season 4. Season 2 → January
-- of season 5. That is stored as 4 seasons remaining. Summer signings
-- stay at 3 and end at the summer rollover.
-- The check still stopped at 3, so the trigger's rewrite to 4 aborted the sale.

ALTER TABLE public."Players"
  DROP CONSTRAINT IF EXISTS "Players_contract_seasons_remaining_check";

ALTER TABLE public."Players"
  ADD CONSTRAINT "Players_contract_seasons_remaining_check"
  CHECK (
    contract_seasons_remaining IS NULL
    OR (
      contract_seasons_remaining >= 0
      AND contract_seasons_remaining <= 4
    )
  );

COMMENT ON COLUMN public."Players".contract_seasons_remaining IS
  'Summer signing: 3, ends at the summer rollover. January signing: 4, ends at GPSL January of the season three after the one he joined (season 1 → season 4, season 2 → season 5). Each summer rollover ticks this down by 1.';
