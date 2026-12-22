-- Winter cup: group stage runs until Mon 29 Dec 19:00 UK.
-- Knockout starts at that same time and still ends Wed 31 Dec 19:00 UK.
-- Overall cup window stays 17–31 December.
--
-- Run this in the Supabase SQL editor. A commit alone does not apply it.
-- Open this file fresh from disk. Do not reuse an old paste buffer.
-- Safe to re-run.

ALTER TABLE public.champions_league_edition
  ALTER COLUMN swiss_until SET DEFAULT '2026-12-29 19:00:00+00',
  ALTER COLUMN knock_from SET DEFAULT '2026-12-29 19:00:00+00';

UPDATE public.champions_league_edition
SET
  swiss_until = '2026-12-29 19:00:00+00',
  knock_from = '2026-12-29 19:00:00+00'
WHERE id = 1;

-- First knockout round waits until knock_from, even if every group match
-- is already played. Later knockout rounds still advance as soon as they finish.
CREATE OR REPLACE FUNCTION public.champions_league_advance()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_ed public.champions_league_edition;
  v_count integer;
  v_shape record;
  v_open integer;
  v_cup text;
  v_home text;
  v_away text;
  v_winner text;
  v_loser text;
  v_tie public.champions_league_ties;
  v_made integer := 0;
BEGIN
  SELECT * INTO v_ed FROM public.champions_league_edition WHERE id = 1 FOR UPDATE;
  IF NOT FOUND OR v_ed.status NOT IN ('drawn', 'complete') THEN
    RETURN jsonb_build_object('ok', true, 'advanced', 0);
  END IF;

  SELECT count(*) INTO v_count FROM public.champions_league_entries WHERE edition_id = 1;
  SELECT * INTO v_shape FROM public.champions_league_shape(v_count);

  IF NOT EXISTS (
    SELECT 1 FROM public.champions_league_ties WHERE edition_id = 1 AND phase <> 'swiss'
  ) AND now() >= v_ed.knock_from THEN
    SELECT count(*) INTO v_open
    FROM public.champions_league_ties t
    WHERE t.edition_id = 1
      AND t.phase = 'swiss'
      AND NOT public.champions_league_match_played(t.fixture_id);

    IF coalesce(v_open, 0) = 0 AND EXISTS (
      SELECT 1 FROM public.champions_league_ties WHERE edition_id = 1 AND phase = 'swiss'
    ) THEN
      IF v_shape.el_places = 4 THEN
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 1, 1, 4);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 2, 2, 3);
        PERFORM public.champions_league_make_knockout_pair('europa_league', 'sf', 8, 1, 5, 8);
        PERFORM public.champions_league_make_knockout_pair('europa_league', 'sf', 8, 2, 6, 7);
        v_made := v_made + 4;
      ELSIF v_shape.first_phase = 'sf' THEN
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 1, 1, 4);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'sf', 8, 2, 2, 3);
        v_made := v_made + 2;
      ELSE
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 1, 1, 8);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 2, 2, 7);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 3, 3, 6);
        PERFORM public.champions_league_make_knockout_pair('champions_league', 'qf', 7, 4, 4, 5);
        v_made := v_made + 4;
        IF v_shape.el_places = 8 THEN
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 1, 9, 16);
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 2, 10, 15);
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 3, 11, 14);
          PERFORM public.champions_league_make_knockout_pair('europa_league', 'qf', 7, 4, 12, 13);
          v_made := v_made + 4;
        END IF;
      END IF;
    END IF;
  END IF;

  FOR v_cup IN SELECT unnest(ARRAY['champions_league', 'europa_league']::text[]) LOOP
    IF EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'qf'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'sf'
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.champions_league_ties t
      WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'qf'
        AND public.champions_league_winner(t.fixture_id) IS NULL
    ) THEN
      v_home := public.champions_league_pair_winner(v_cup, 'qf', 1);
      v_away := public.champions_league_pair_winner(v_cup, 'qf', 4);
      PERFORM public.champions_league_make_club_tie(v_cup, 'sf', 8, 1, v_home, v_away);
      v_home := public.champions_league_pair_winner(v_cup, 'qf', 2);
      v_away := public.champions_league_pair_winner(v_cup, 'qf', 3);
      PERFORM public.champions_league_make_club_tie(v_cup, 'sf', 8, 2, v_home, v_away);
      v_made := v_made + 2;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'sf'
    ) AND NOT EXISTS (
      SELECT 1 FROM public.champions_league_ties
      WHERE edition_id = 1 AND cup = v_cup AND phase = 'final'
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.champions_league_ties t
      WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'sf'
        AND public.champions_league_winner(t.fixture_id) IS NULL
    ) THEN
      v_home := public.champions_league_pair_winner(v_cup, 'sf', 1);
      v_away := public.champions_league_pair_winner(v_cup, 'sf', 2);
      PERFORM public.champions_league_make_club_tie(v_cup, 'final', 9, 1, v_home, v_away);
      v_made := v_made + 1;
    END IF;

    FOR v_tie IN
      SELECT t.*
      FROM public.champions_league_ties t
      WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'sf'
        AND public.champions_league_match_played(t.fixture_id)
    LOOP
      v_winner := public.champions_league_winner(v_tie.fixture_id);
      IF v_winner IS NOT NULL THEN
        v_loser := CASE
          WHEN upper(v_tie.home_club) = v_winner THEN upper(v_tie.away_club)
          ELSE upper(v_tie.home_club)
        END;
        PERFORM public.champions_league_pay(
          v_cup, 'semi', v_loser,
          CASE WHEN v_cup = 'europa_league' THEN 500 ELSE 2500 END
        );
      END IF;
    END LOOP;

    v_winner := NULL;
    v_loser := NULL;
    SELECT public.champions_league_winner(t.fixture_id),
      CASE
        WHEN public.champions_league_winner(t.fixture_id) IS NULL THEN NULL
        WHEN upper(t.home_club) = public.champions_league_winner(t.fixture_id) THEN upper(t.away_club)
        ELSE upper(t.home_club)
      END
    INTO v_winner, v_loser
    FROM public.champions_league_ties t
    WHERE t.edition_id = 1 AND t.cup = v_cup AND t.phase = 'final'
      AND public.champions_league_match_played(t.fixture_id)
    LIMIT 1;

    IF v_winner IS NOT NULL AND v_loser IS NOT NULL THEN
      PERFORM public.champions_league_pay(
        v_cup, 'winner', v_winner,
        CASE WHEN v_cup = 'europa_league' THEN 2500 ELSE 10000 END
      );
      PERFORM public.champions_league_pay(
        v_cup, 'runner_up', v_loser,
        CASE WHEN v_cup = 'europa_league' THEN 1000 ELSE 5000 END
      );
    END IF;
  END LOOP;

  IF v_ed.status = 'drawn'
     AND EXISTS (
       SELECT 1 FROM public.champions_league_ties
       WHERE edition_id = 1 AND cup = 'champions_league' AND phase = 'final'
     )
     AND (
       v_shape.el_places = 0
       OR EXISTS (
         SELECT 1 FROM public.champions_league_ties
         WHERE edition_id = 1 AND cup = 'europa_league' AND phase = 'final'
       )
     )
     AND NOT EXISTS (
       SELECT 1
       FROM public.champions_league_ties t
       WHERE t.edition_id = 1 AND t.phase = 'final'
         AND public.champions_league_winner(t.fixture_id) IS NULL
     )
  THEN
    UPDATE public.champions_league_edition SET status = 'complete' WHERE id = 1;
  END IF;

  RETURN jsonb_build_object('ok', true, 'advanced', v_made);
END;
$function$;

REVOKE ALL ON FUNCTION public.champions_league_advance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.champions_league_advance() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT
  e.swiss_from,
  e.swiss_until,
  e.knock_from,
  e.knock_until,
  e.swiss_until = '2026-12-29 19:00:00+00'::timestamptz AS group_lock_is_29_dec,
  e.knock_from = e.swiss_until AS knockout_starts_when_group_locks,
  e.knock_until = '2026-12-31 19:00:00+00'::timestamptz AS knockout_still_ends_31_dec,
  position('now() >= v_ed.knock_from' IN pg_get_functiondef('public.champions_league_advance()'::regprocedure)) > 0 AS knockout_waits_for_start
FROM public.champions_league_edition e
WHERE e.id = 1;
