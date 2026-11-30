-- A player sold after the match kickoff was on the club for that match.
-- Result submit and confirm both re-check the roster through
-- competition_apply_club_player_stats. Keep the current-roster rule, and
-- also accept a player this club sold or released at or after the agreed
-- kickoff. A sale before kickoff still fails.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.player_eligible_for_match_stats(
  p_player_id text,
  p_club text,
  p_fixture_id bigint
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public."Players" p
    WHERE p."Konami_ID"::text = btrim(coalesce(p_player_id, ''))
      AND p."Contracted_Team" = p_club
  )
  OR EXISTS (
    SELECT 1
    FROM public."Transfer_History" h
    JOIN public.competition_fixture_schedule s
      ON s.fixture_id = p_fixture_id
    WHERE h.player_id::text = btrim(coalesce(p_player_id, ''))
      AND h.seller_club_id = p_club
      AND s.agreed_kickoff_at IS NOT NULL
      AND h.transfer_time >= s.agreed_kickoff_at
  );
$function$;

REVOKE ALL ON FUNCTION public.player_eligible_for_match_stats(text, text, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.player_eligible_for_match_stats(text, text, bigint) TO authenticated;

DO $patch$
DECLARE
  v_def text;
  v_old text;
  v_new text;
  v_nl text := chr(13) || chr(10);
BEGIN
  v_old :=
    '    IF NOT EXISTS (' || v_nl
    || '      SELECT 1 FROM public."Players" p' || v_nl
    || '      WHERE p."Konami_ID"::text = v_player_id' || v_nl
    || '        AND p."Contracted_Team" = p_club' || v_nl
    || '    ) THEN' || v_nl
    || '      RAISE EXCEPTION ''Player % is not on your club roster'', v_player_id;' || v_nl
    || '    END IF;';

  v_new :=
    '    IF NOT public.player_eligible_for_match_stats(v_player_id, p_club, p_fixture_id) THEN' || v_nl
    || '      RAISE EXCEPTION ''Player % is not on your club roster'', v_player_id;' || v_nl
    || '    END IF;';

  v_def := pg_get_functiondef(
    'public.competition_apply_club_player_stats(bigint,bigint,text,jsonb,integer)'::regprocedure
  );

  IF position(v_old IN v_def) = 0 THEN
    IF position('player_eligible_for_match_stats(v_player_id, p_club, p_fixture_id)' IN v_def) > 0 THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'Roster check in competition_apply_club_player_stats did not match';
  END IF;

  v_def := replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$patch$;
