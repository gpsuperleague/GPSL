-- Undo accidental anon probe grant on JUB (+1 foreign slot / +1 purchased)
-- and lock club_grant_foreign_release_slots to service_role only.
-- Must run in Supabase SQL editor.
-- Safe if JUB never received the probe grant (only decrements when purchased > 0).

NOTIFY pgrst, 'reload schema';

UPDATE public."Clubs"
SET foreign_interest_purchased_season = greatest(0, foreign_interest_purchased_season - 1),
    foreign_interest_remaining = greatest(0, foreign_interest_remaining - 1)
WHERE "ShortName" = 'JUB'
  AND coalesce(foreign_interest_purchased_season, 0) > 0;

REVOKE ALL ON FUNCTION public.club_grant_foreign_release_slots(text, int)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_grant_foreign_release_slots(text, int)
  TO service_role;

SELECT jsonb_build_object(
  'jub', (
    SELECT jsonb_build_object(
      'remaining', foreign_interest_remaining,
      'purchased', foreign_interest_purchased_season
    )
    FROM public."Clubs"
    WHERE "ShortName" = 'JUB'
  ),
  'grant_executors', (
    SELECT coalesce(jsonb_agg(grantee ORDER BY grantee), '[]'::jsonb)
    FROM (
      SELECT r.rolname AS grantee
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_depend d ON d.objid = p.oid
      -- fallback: acl list
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
      JOIN pg_roles r ON r.oid = a.grantee
      WHERE n.nspname = 'public'
        AND p.proname = 'club_grant_foreign_release_slots'
        AND a.privilege_type = 'EXECUTE'
    ) x
  )
) AS report;
