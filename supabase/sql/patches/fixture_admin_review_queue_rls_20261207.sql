-- =============================================================================
-- RLS for fixture_admin_review_queue (always-on unless told otherwise).
-- Table already had RLS enabled with zero policies → locked for authenticated
-- direct reads. Add admin/mod SELECT; writes stay SECURITY DEFINER / service_role.
-- Safe re-run.
-- =============================================================================

ALTER TABLE public.fixture_admin_review_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fixture_admin_review_queue_admin_select
  ON public.fixture_admin_review_queue;

CREATE POLICY fixture_admin_review_queue_admin_select
  ON public.fixture_admin_review_queue
  FOR SELECT
  TO authenticated
  USING (public.is_gpsl_admin_or_mod());

-- Owners never need direct table access; RPCs are SECURITY DEFINER.
REVOKE ALL ON TABLE public.fixture_admin_review_queue FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.fixture_admin_review_queue TO authenticated;
GRANT ALL ON TABLE public.fixture_admin_review_queue TO service_role;

SELECT jsonb_build_object(
  'rls_on', (SELECT c.relrowsecurity FROM pg_class c
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relname = 'fixture_admin_review_queue'),
  'policies', (
    SELECT coalesce(jsonb_agg(p.policyname ORDER BY p.policyname), '[]'::jsonb)
    FROM pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'fixture_admin_review_queue'
  )
) AS verify;
