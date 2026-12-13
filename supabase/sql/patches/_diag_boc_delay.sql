-- Read-only diagnosis. Rolls back. Do not leave this file in the delivery.
BEGIN;

DO $$
DECLARE
  v_id bigint;
  v_err text;
BEGIN
  FOR v_id IN
    SELECT f.id
    FROM public.competition_fixtures f
    JOIN public.competition_seasons s ON s.id = f.season_id
    WHERE s.is_current = true
      AND s.status = 'active'
      AND f.competition_type IN ('league', 'cup')
      AND f.status = 'scheduled'
      AND (
        upper(f.home_club_short_name) = 'BOC'
        OR upper(f.away_club_short_name) = 'BOC'
      )
    ORDER BY f.id
  LOOP
    BEGIN
      PERFORM public.match_schedule_agreed_kickoff(v_id);
      UPDATE public.competition_fixtures
      SET discipline_delayed = true,
          discipline_delayed_at = now(),
          discipline_delayed_note = 'diag'
      WHERE id = v_id;
      PERFORM public.match_schedule_reset_to_unscheduled(v_id);
      UPDATE public.competition_fixture_schedule_proposal p
      SET status = 'withdrawn'
      WHERE p.fixture_id = v_id
        AND p.status = 'pending';
      DELETE FROM public.fixture_result_deadline WHERE fixture_id = v_id;
      PERFORM public.competition_fixture_involves_vacant_club(v_id);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'fixture % failed: %', v_id, SQLERRM;
    END;
  END LOOP;
END $$;

ROLLBACK;
