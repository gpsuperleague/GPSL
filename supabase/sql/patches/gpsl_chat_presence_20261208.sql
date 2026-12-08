-- =============================================================================
-- Chat / site presence — who's online (owners, members, visitors)
-- Client pings gpsl_presence_ping; Chat sidebar lists recent heartbeats.
-- Safe to re-run.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.gpsl_presence (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  page text
);

CREATE INDEX IF NOT EXISTS gpsl_presence_seen_idx
  ON public.gpsl_presence (last_seen_at DESC);

ALTER TABLE public.gpsl_presence ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gpsl_presence_deny ON public.gpsl_presence;
CREATE POLICY gpsl_presence_deny
  ON public.gpsl_presence
  FOR ALL TO authenticated
  USING (false)
  WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.gpsl_presence_ping(p_page text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_page text := nullif(left(btrim(coalesce(p_page, '')), 64), '');
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  INSERT INTO public.gpsl_presence (user_id, last_seen_at, page)
  VALUES (v_uid, now(), v_page)
  ON CONFLICT (user_id) DO UPDATE
  SET last_seen_at = now(),
      page = coalesce(excluded.page, public.gpsl_presence.page);

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_presence_list(p_within_seconds int DEFAULT 180)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_secs int := least(greatest(coalesce(p_within_seconds, 180), 30), 900);
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'within_seconds', v_secs,
    'people', coalesce((
      SELECT jsonb_agg(row_to_json(q)::jsonb ORDER BY q.role_rank, lower(q.tag))
      FROM (
        SELECT
          p.user_id,
          public.gpsl_chat_resolve_tag(p.user_id) AS tag,
          public.gpsl_chat_resolve_club(p.user_id) AS club,
          CASE
            WHEN EXISTS (
              SELECT 1 FROM public."Clubs" c
              WHERE c.owner_id = p.user_id AND coalesce(c.is_archived, false) = false
            ) THEN 'owner'
            WHEN EXISTS (
              SELECT 1 FROM public.gpsl_visitors v
              WHERE v.user_id = p.user_id AND coalesce(v.is_blocked, false) = false
            ) THEN 'visitor'
            WHEN EXISTS (
              SELECT 1 FROM public.gpsl_owner_registry r
              WHERE r.owner_id = p.user_id AND coalesce(r.status, '') NOT IN ('archived')
            ) THEN 'member'
            ELSE 'user'
          END AS role,
          CASE
            WHEN EXISTS (
              SELECT 1 FROM public."Clubs" c
              WHERE c.owner_id = p.user_id AND coalesce(c.is_archived, false) = false
            ) THEN 0
            WHEN EXISTS (
              SELECT 1 FROM public.gpsl_owner_registry r
              WHERE r.owner_id = p.user_id AND coalesce(r.status, '') NOT IN ('archived')
            )
            AND NOT EXISTS (
              SELECT 1 FROM public.gpsl_visitors v
              WHERE v.user_id = p.user_id AND coalesce(v.is_blocked, false) = false
            ) THEN 1
            WHEN EXISTS (
              SELECT 1 FROM public.gpsl_visitors v
              WHERE v.user_id = p.user_id AND coalesce(v.is_blocked, false) = false
            ) THEN 2
            ELSE 3
          END AS role_rank,
          p.last_seen_at,
          p.page
        FROM public.gpsl_presence p
        WHERE p.last_seen_at >= now() - make_interval(secs => v_secs)
      ) q
    ), '[]'::jsonb)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_presence_ping(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_presence_list(int) TO authenticated;

NOTIFY pgrst, 'reload schema';
