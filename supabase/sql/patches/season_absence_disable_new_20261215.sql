-- =============================================================================
-- Disable new season absences — 2026-12-15
--
-- Owners can no longer request season absence. Staff can no longer activate new
-- freezes. Existing active/requested rows can still be ended or rejected.
--
-- Must be run in the Supabase SQL editor (does not apply from a commit alone).
-- Open fresh from disk / do not reuse an old paste buffer.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.owner_club_season_absence_request(p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  RAISE EXCEPTION 'Season absence is no longer available';
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.owner_club_season_absence_request(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_club_season_absence_activate(
  p_club_short_name text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;
  RAISE EXCEPTION 'Season absence is no longer available — new activations are disabled';
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.admin_club_season_absence_activate(text, text) TO authenticated;

COMMENT ON FUNCTION public.owner_club_season_absence_request(text) IS
  'Disabled 2026-12-15 — season absence option removed.';

COMMENT ON FUNCTION public.admin_club_season_absence_activate(text, text) IS
  'Disabled 2026-12-15 — season absence option removed; use club_season_absence_return for legacy actives.';
