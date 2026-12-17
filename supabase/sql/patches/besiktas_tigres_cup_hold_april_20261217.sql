-- Hold Besiktas vs Tigres, League Cup fixture 10015.
-- Corinthians vs Jeju, fixture 10012, is already held.
-- Leave both ties on February. The seasonal break is the extra time:
-- from 19:00 UK on 17 December until 19:00 UK on 31 December, a February
-- tie that is still scheduled can be arranged, with kick-off through the
-- April lock on 7 January 19:00 UK.
-- Delay only stops March lock from awarding the tie. Clear the delay after
-- the March award job has run, and only while the break is on, so the
-- play month stays February.
-- Safe to re-run. Does not clear any delay.
-- Run before March locks at 19:00 UK on 17 December 2026.
-- Open fresh from disk. Do not reuse an older paste of this file.

DO $hold$
DECLARE
  v_bes public.competition_fixtures%ROWTYPE;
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

  UPDATE public.competition_fixtures
  SET discipline_delayed = true,
      discipline_delayed_at = coalesce(discipline_delayed_at, now()),
      discipline_delayed_note = 'Club fixture hold — February cup kept for the break'
  WHERE id = 10015
    AND status = 'scheduled';

  IF NOT EXISTS (
    SELECT 1
    FROM public.competition_fixtures
    WHERE id = 10015
      AND status = 'scheduled'
      AND discipline_delayed
      AND gpsl_month = 'february'
  ) THEN
    RAISE EXCEPTION 'Besiktas vs Tigres was not left delayed on February';
  END IF;
END;
$hold$;

SELECT id, home_club_short_name, away_club_short_name, gpsl_month, status, discipline_delayed, discipline_delayed_note
FROM public.competition_fixtures
WHERE id IN (10012, 10015)
ORDER BY id;
