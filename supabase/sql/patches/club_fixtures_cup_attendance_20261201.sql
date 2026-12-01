-- Played cup matches store the crowd on gate_cup_share (home and away each
-- take half the money; both rows carry the same capacity and attendance_rate).
-- My Club Fixtures and the match report only read gate_league_home, so a
-- played cup showed Attendance —. League rows are unchanged.
-- Cups with no gate receipt still return no attendance.
-- Safe re-run.

DO $cup_attendance$
DECLARE
  v_def text;
  v_old text := $old$AND l.entry_type = 'gate_league_home'$old$;
  v_new text := $new$AND l.entry_type IN ('gate_league_home', 'gate_cup_share')$new$;
  v_hits int;
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('club_fixtures_my_club', 'competition_match_report')
    ORDER BY p.proname
  LOOP
    v_def := replace(pg_get_functiondef(r.sig), E'\r\n', E'\n');

    IF position(v_new IN v_def) > 0 AND position(v_old IN v_def) = 0 THEN
      RAISE NOTICE '% already reads cup gate attendance', r.sig;
      CONTINUE;
    END IF;

    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION '% attendance filter found % times, expected 1', r.sig, v_hits;
    END IF;

    EXECUTE replace(v_def, v_old, v_new);
    RAISE NOTICE 'widened attendance lookup on %', r.sig;
  END LOOP;
END
$cup_attendance$;

NOTIFY pgrst, 'reload schema';
