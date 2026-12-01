-- Catch-up matches are played now. The club's current players can be the
-- lineup, including players signed in January after the fixture's month.
-- Players who have since left do not count towards that lineup.
-- Safe re-run.

DO $patch$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.club_matchday_checkin_ready(bigint)'::regprocedure),
    E'\r\n',
    E'\n'
  );

  v_old := 'ON p."Konami_ID"::text = sp.player_id';
  v_new := $new$ON p."Konami_ID"::text = sp.player_id
     AND (
       NOT public.match_schedule_fixture_is_catch_up(p_fixture_id)
       OR upper(btrim(p."Contracted_Team")) = upper(btrim(v_club))
     )$new$;

  IF position('match_schedule_fixture_is_catch_up(p_fixture_id)' IN v_def) = 0 THEN
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'check-in squad join did not match';
    END IF;
    v_def := replace(v_def, v_old, v_new);

    v_old := $old$format('Your saved matchday XI must have exactly 11 starters (currently %s).', v_pitch)$old$;
    v_new := $new$format(
        'Your saved matchday XI must have exactly 11 starters (currently %s).%s',
        v_pitch,
        CASE
          WHEN public.match_schedule_fixture_is_catch_up(p_fixture_id) THEN
            ' Catch-up uses the players you have now, including January signings. Players who have left do not count. Save this match from the current squad.'
          ELSE ''
        END
      )$new$;
    IF position(v_old IN v_def) = 0 THEN
      RAISE EXCEPTION 'check-in starter message did not match';
    END IF;
    v_def := replace(v_def, v_old, v_new);
    EXECUTE v_def;
  END IF;

  v_def := replace(
    pg_get_functiondef('public.matchday_squad_issues_for_club(text,bigint)'::regprocedure),
    E'\r\n',
    E'\n'
  );

  IF position('match_schedule_fixture_is_catch_up(p_fixture_id)' IN v_def) > 0 THEN
    RETURN;
  END IF;

  v_old := 'ON p."Konami_ID"::text = sp.player_id';
  v_new := $new$ON p."Konami_ID"::text = sp.player_id
     AND (
       NOT public.match_schedule_fixture_is_catch_up(p_fixture_id)
       OR upper(btrim(p."Contracted_Team")) = upper(btrim(v_club))
     )$new$;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'squad-issues join did not match';
  END IF;
  v_def := replace(v_def, v_old, v_new);

  v_old := $old$format('%s/11 starters saved (exactly 11 needed).', v_pitch)$old$;
  v_new := $new$format(
      '%s/11 starters saved (exactly 11 needed).%s',
      v_pitch,
      CASE
        WHEN public.match_schedule_fixture_is_catch_up(p_fixture_id) THEN
          ' Catch-up uses the players you have now, including January signings. Players who have left do not count.'
        ELSE ''
      END
    )$new$;
  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'squad-issues starter message did not match';
  END IF;
  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$patch$;
