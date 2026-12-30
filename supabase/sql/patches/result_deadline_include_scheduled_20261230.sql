-- Result deadline job: chase scheduled fixtures again, and keep stats a club
-- already entered.
--
-- A submitted result stays scheduled until the opponent confirms. On 7 Dec
-- the holiday patch limited this job to fixtures already marked played, so
-- an unconfirmed score was never chased or closed.
--
-- When a submitted score is closed because the opponent did not confirm,
-- the old close deleted every player stat and rated both sides' starters 3.
-- Stats already entered stay. Only a club with no stats gets its starters
-- rated 3, with no goals, assists, cards, or player of the match.
--
-- This does not run the job. The job itself still runs every 15 minutes.
-- The first run after this patch will close any submitted result whose
-- confirm deadline has already passed, including Wolves 1–0 Dortmund,
-- March MD30, fixture 9251.
--
-- Safe re-run. Run in the Supabase SQL editor. Do not run it until the
-- MD30 close has been accepted.

DO $filter$
DECLARE
  v_def text;
  v_old text := 'WHERE f.status = ''played''';
  v_new text := 'WHERE f.status IN (''scheduled'', ''played'')';
  v_hits int;
BEGIN
  v_def := replace(
    pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure),
    E'\r\n',
    E'\n'
  );

  IF position(v_new IN v_def) > 0 THEN
    RAISE NOTICE 'result tick already includes scheduled fixtures';
    RETURN;
  END IF;

  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'result tick played-only filter count is %, not 1', v_hits;
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$filter$;

DO $stats$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.competition_apply_submission_player_stats(bigint)') IS NULL THEN
    RAISE EXCEPTION 'competition_apply_submission_player_stats is missing';
  END IF;

  v_def := replace(
    pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure),
    E'\r\n',
    E'\n'
  );

  IF position('keep entered stats' IN v_def) > 0 THEN
    RAISE NOTICE 'result tick already keeps entered stats';
    RETURN;
  END IF;

  v_old := replace($old$
      DELETE FROM public.competition_match_player_stats
      WHERE fixture_id = v_r.id;

      IF to_regprocedure('public.club_matchday_squad_for_fixture(text,bigint)') IS NOT NULL THEN
        FOR v_player IN
          SELECT q.club_short_name, q.player_id
          FROM (
            SELECT v_r.home_club_short_name AS club_short_name, sp.player_id
            FROM public.club_matchday_squad_for_fixture(v_r.home_club_short_name, v_r.id) sp
            WHERE sp.slot_kind = 'pitch'
            UNION ALL
            SELECT v_r.away_club_short_name, sp.player_id
            FROM public.club_matchday_squad_for_fixture(v_r.away_club_short_name, v_r.id) sp
            WHERE sp.slot_kind = 'pitch'
          ) q
          WHERE q.player_id IS NOT NULL
            AND btrim(q.player_id) <> ''
        LOOP
$old$, E'\r\n', E'\n');

  v_new := replace($new$
      -- keep entered stats: apply the submitter's stats, and leave any
      -- stats already stored for a club. Only a club with no stats is filled.
      IF v_sub.id IS NOT NULL THEN
        PERFORM public.competition_apply_submission_player_stats(v_sub.id);
      END IF;

      IF to_regprocedure('public.club_matchday_squad_for_fixture(text,bigint)') IS NOT NULL THEN
        FOR v_player IN
          SELECT q.club_short_name, q.player_id
          FROM (
            SELECT v_r.home_club_short_name AS club_short_name, sp.player_id
            FROM public.club_matchday_squad_for_fixture(v_r.home_club_short_name, v_r.id) sp
            WHERE sp.slot_kind = 'pitch'
            UNION ALL
            SELECT v_r.away_club_short_name, sp.player_id
            FROM public.club_matchday_squad_for_fixture(v_r.away_club_short_name, v_r.id) sp
            WHERE sp.slot_kind = 'pitch'
          ) q
          WHERE q.player_id IS NOT NULL
            AND btrim(q.player_id) <> ''
            AND NOT EXISTS (
              SELECT 1
              FROM public.competition_match_player_stats s
              WHERE s.fixture_id = v_r.id
                AND s.club_short_name = q.club_short_name
            )
        LOOP
$new$, E'\r\n', E'\n');

  IF position(v_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'result tick close stats block not found';
  END IF;

  v_def := replace(v_def, v_old, v_new);

  v_def := replace(
    v_def,
    'the score already submitted is confirmed. Starters are rated 3 with no goals or assists, and it cannot be edited.',
    'the score already submitted is confirmed. Stats already entered stay. A club that entered no stats has its starters rated 3 with no goals or assists, and it cannot be edited.'
  );
  v_def := replace(
    v_def,
    'You are not charged. Starters are rated 3, with no goals or assists, and the result cannot be edited.',
    'You are not charged. Your entered stats stay. A club that entered no stats has its starters rated 3, with no goals or assists, and the result cannot be edited.'
  );
  v_def := replace(
    v_def,
    'Your result was still missing after %sh. Closed %s–%s. Starters rated 3.',
    'Your result was still missing after %sh. Closed %s–%s. Your starters rated 3.'
  );
  v_def := replace(
    v_def,
    E'Starters are rated 3. No goals, assists, cards, or player of the match were recorded.\n'
      || E'This result cannot be edited.',
    E'Your starters are rated 3. No goals, assists, cards, or player of the match were recorded for your club.\n'
      || E'Stats the other club entered stay. This result cannot be edited.'
  );

  IF position('keep entered stats' IN v_def) = 0
     OR position('Starters are rated 3 with no goals or assists' IN v_def) > 0
     OR position('You are not charged. Starters are rated 3' IN v_def) > 0 THEN
    RAISE EXCEPTION 'result tick stats wording was not updated';
  END IF;

  EXECUTE v_def;
END;
$stats$;

DO $calendar$
DECLARE
  v_oid oid;
  v_def text;
  v_old text := 'If you still have not confirmed, another ₿500,000 and their score is confirmed. Starters are rated 3. It cannot be edited.';
  v_new text := 'If you still have not confirmed, another ₿500,000 and their score is confirmed. Stats already entered stay. A club that entered no stats has its starters rated 3. It cannot be edited.';
BEGIN
  v_oid := to_regprocedure('public.owner_calendar_deadlines()');
  IF v_oid IS NULL THEN
    RAISE NOTICE 'owner_calendar_deadlines missing — calendar wording left unchanged';
    RETURN;
  END IF;

  v_def := pg_get_functiondef(v_oid);
  IF position(v_new IN v_def) > 0 THEN
    RAISE NOTICE 'calendar deadline wording already updated';
    RETURN;
  END IF;
  IF position(v_old IN v_def) = 0 THEN
    RAISE NOTICE 'calendar deadline wording not found — left unchanged';
    RETURN;
  END IF;

  EXECUTE replace(v_def, v_old, v_new);
END;
$calendar$;

SELECT jsonb_build_object(
  'includes_scheduled',
    position(
      'status IN (''scheduled'', ''played'')'
      IN pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure)
    ) > 0,
  'played_only',
    position(
      'WHERE f.status = ''played'''
      IN replace(pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure), E'\r\n', E'\n')
    ) > 0,
  'keeps_entered_stats',
    position(
      'keep entered stats'
      IN pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure)
    ) > 0,
  'wipes_all_stats_on_close',
    position(
      'DELETE FROM public.competition_match_player_stats'
      || E'\n'
      || '      WHERE fixture_id = v_r.id;'
      || E'\n\n'
      || '      IF to_regprocedure(''public.club_matchday_squad_for_fixture(text,bigint)'')'
      IN replace(pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure), E'\r\n', E'\n')
    ) > 0,
  'holiday_skip_kept',
    position(
      'holiday_blocks_kickoff'
      IN pg_get_functiondef('public.match_result_deadline_tick()'::regprocedure)
    ) > 0,
  'tick_was_not_run', true
) AS result_deadline_filter;
