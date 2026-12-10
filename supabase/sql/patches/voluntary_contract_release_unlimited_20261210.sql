-- Voluntary contract releases: unlimited (no season cap).
-- Must run in Supabase SQL editor.
-- Safe re-run.

NOTIFY pgrst, 'reload schema';

ALTER TABLE public."Clubs"
  DROP CONSTRAINT IF EXISTS clubs_voluntary_contract_releases_remaining_check;

-- Keep column for older clients; treat as unused once unlimited RPCs are live.
ALTER TABLE public."Clubs"
  ADD CONSTRAINT clubs_voluntary_contract_releases_remaining_check
  CHECK (voluntary_contract_releases_remaining >= 0);

COMMENT ON COLUMN public."Clubs".voluntary_contract_releases_remaining IS
  'Legacy counter. Voluntary contract releases are unlimited from 2026-12-10; RPCs no longer decrement this.';

UPDATE public."Clubs"
SET voluntary_contract_releases_remaining = 99
WHERE "ShortName" <> 'FOREIGN';

CREATE OR REPLACE FUNCTION public.club_reset_voluntary_contract_releases()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  UPDATE public."Clubs" c
  SET voluntary_contract_releases_remaining = 99
  WHERE c."ShortName" <> 'FOREIGN';
END;
$function$;

CREATE OR REPLACE FUNCTION public.club_voluntary_contract_release_state()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_club text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  v_club := public.my_club_shortname();
  IF v_club IS NULL OR btrim(v_club) = '' THEN
    RAISE EXCEPTION 'No club linked to this account';
  END IF;

  RETURN jsonb_build_object(
    'club_shortname', v_club,
    'voluntary_contract_releases_remaining', NULL,
    'unlimited', true,
    'max_per_season', NULL
  );
END;
$function$;

DO $patch$
DECLARE
  v_oid oid;
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF to_regprocedure('public.player_voluntary_contract_release(text)') IS NULL THEN
    RAISE NOTICE 'player_voluntary_contract_release missing';
    RETURN;
  END IF;

  v_def := replace(
    pg_get_functiondef('public.player_voluntary_contract_release(text)'::regprocedure),
    E'\r\n', E'\n'
  );

  -- Drop remaining gate
  v_old := replace($o$  IF coalesce(v_remaining, 0) <= 0 THEN
    RAISE EXCEPTION
      'No voluntary contract releases remaining this season (maximum 3).';
  END IF;
$o$, E'\r\n', E'\n');
  IF position(v_old IN v_def) > 0 THEN
    v_def := replace(v_def, v_old, E'  -- Unlimited voluntary releases (no season cap).\n');
  END IF;

  -- Stop decrementing the legacy counter
  v_old := replace($o$  UPDATE public."Clubs" c
  SET voluntary_contract_releases_remaining = voluntary_contract_releases_remaining - 1
  WHERE c."ShortName" = v_club
  RETURNING c.voluntary_contract_releases_remaining INTO v_remaining;
$o$, E'\r\n', E'\n');
  v_new := replace($n$  -- Unlimited: leave legacy counter alone
  v_remaining := NULL;
$n$, E'\r\n', E'\n');
  IF position(v_old IN v_def) > 0 THEN
    v_def := replace(v_def, v_old, v_new);
  END IF;

  EXECUTE v_def;
END;
$patch$;

GRANT EXECUTE ON FUNCTION public.club_voluntary_contract_release_state() TO authenticated;
GRANT EXECUTE ON FUNCTION public.player_voluntary_contract_release(text) TO authenticated;

SELECT jsonb_build_object(
  'state_unlimited', position(
    '''unlimited'', true' IN replace(
      pg_get_functiondef('public.club_voluntary_contract_release_state()'::regprocedure),
      E'\r\n', E'\n'
    )
  ) > 0
  OR position(
    '"unlimited", true' IN replace(
      pg_get_functiondef('public.club_voluntary_contract_release_state()'::regprocedure),
      E'\r\n', E'\n'
    )
  ) > 0
  OR position(
    'unlimited' IN pg_get_functiondef('public.club_voluntary_contract_release_state()'::regprocedure)
  ) > 0,
  'release_fn', to_regprocedure('public.player_voluntary_contract_release(text)') IS NOT NULL
) AS report;
