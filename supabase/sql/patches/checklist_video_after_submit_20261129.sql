-- Matchday checklist hid the video URL and Discord link until the fixture
-- was played (opponent confirmed). The club that already submitted the
-- result can enter the URL and copy the Discord line while they wait.
-- Discord still holds the post until the result is confirmed.
-- Safe re-run.

DO $checklist_video_after_submit$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_changed boolean := false;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure),
    E'\r\n', E'\n'
  );

  IF position('NOT v_played AND NOT (' IN v_def) = 0 THEN
    v_old := replace($old$      ELSIF NOT v_played THEN
        v_step := jsonb_build_object('key', 'video', 'label', 'Upload match video (+₿200k)', 'state', 'upcoming',
          'filename', v_filename, 'detail', 'After the match — within 72h of month lock');
      ELSE$old$, E'\r\n', E'\n');
    v_new := replace($new$      ELSIF NOT v_played AND NOT (
        v_sub_found AND upper(btrim(v_sub.submitted_by_club)) = v_club
      ) THEN
        v_step := jsonb_build_object('key', 'video', 'label', 'Upload match video (+₿200k)', 'state', 'upcoming',
          'filename', v_filename, 'detail', 'After the match — within 72h of month lock');
      ELSE$new$, E'\r\n', E'\n');
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'checklist video-after-submit gate needle not found';
    END IF;
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION 'checklist video-after-submit gate needle not unique';
    END IF;
    v_def := replace(v_def, v_old, v_new);
    v_changed := true;
  END IF;

  IF position('Posting now is held until the result is confirmed' IN v_def) = 0 THEN
    v_old := replace($old$          'detail', CASE WHEN v_ingest_bad THEN 'Last upload did not match this fixture — check the filename' END);$old$, E'\r\n', E'\n');
    v_new := replace($new$          'detail', CASE
            WHEN v_ingest_bad THEN 'Last upload did not match this fixture — check the filename'
            WHEN NOT v_played THEN 'Opponent still has to confirm. Posting now is held until the result is confirmed.'
          END);$new$, E'\r\n', E'\n');
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'checklist video-after-submit detail needle not found';
    END IF;
    IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
      RAISE EXCEPTION 'checklist video-after-submit detail needle not unique';
    END IF;
    v_def := replace(v_def, v_old, v_new);
    v_changed := true;
  END IF;

  IF v_changed THEN
    EXECUTE v_def;
  END IF;
END;
$checklist_video_after_submit$;

NOTIFY pgrst, 'reload schema';

SELECT jsonb_build_object(
  'gate', position(
    'NOT v_played AND NOT ('
    IN pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure)
  ) > 0,
  'held', position(
    'Posting now is held until the result is confirmed'
    IN pg_get_functiondef('public.matchday_checklist_for_club(text,boolean)'::regprocedure)
  ) > 0
) AS video_after_submit;
