-- Hold Besiktas vs Tigres, League Cup fixture 10015, with the club fixture lock.
-- Corinthians vs Jeju, fixture 10012, is already on that hold.
-- Both are February ties. A February cup closes when March locks.
-- Move both ties to April so the hold can last past tonight and the clubs
-- can play them in April. The usual cup grace still leaves the following month.
-- Does not clear the hold. Safe to re-run.
-- Run before March locks at 19:00 UK on 17 December 2026.

DO $hold$
DECLARE
  v_bes public.competition_fixtures%ROWTYPE;
  v_cor public.competition_fixtures%ROWTYPE;
BEGIN
  SELECT * INTO v_bes
  FROM public.competition_fixtures
  WHERE id = 10015
  FOR UPDATE;

  IF NOT FOUND
     OR v_bes.home_club_short_name IS DISTINCT FROM 'BES'
     OR v_bes.away_club_short_name IS DISTINCT FROM 'TIG'
     OR v_bes.cup_code IS DISTINCT FROM 'league_cup'
     OR v_bes.status IS DISTINCT FROM 'scheduled' THEN
    RAISE EXCEPTION '10015 is not the unplayed Besiktas vs Tigres League Cup tie';
  END IF;

  SELECT * INTO v_cor
  FROM public.competition_fixtures
  WHERE id = 10012
  FOR UPDATE;

  IF NOT FOUND
     OR v_cor.home_club_short_name IS DISTINCT FROM 'COR'
     OR v_cor.away_club_short_name IS DISTINCT FROM 'JEJ'
     OR v_cor.cup_code IS DISTINCT FROM 'league_cup'
     OR v_cor.status IS DISTINCT FROM 'scheduled' THEN
    RAISE EXCEPTION '10012 is not the unplayed Corinthians vs Jeju League Cup tie';
  END IF;

  UPDATE public.competition_fixtures
  SET discipline_delayed = true,
      discipline_delayed_at = coalesce(discipline_delayed_at, now()),
      discipline_delayed_note = 'Club fixture hold — League Cup tie given April',
      gpsl_month = 'april'
  WHERE id IN (10012, 10015)
    AND status = 'scheduled';

  IF (
    SELECT count(*)
    FROM public.competition_fixtures
    WHERE id IN (10012, 10015)
      AND status = 'scheduled'
      AND discipline_delayed
      AND gpsl_month = 'april'
  ) <> 2 THEN
    RAISE EXCEPTION 'Cup hold did not leave both ties delayed on April';
  END IF;
END;
$hold$;

SELECT id, home_club_short_name, away_club_short_name, gpsl_month, status, discipline_delayed, discipline_delayed_note
FROM public.competition_fixtures
WHERE id IN (10012, 10015)
ORDER BY id;
