-- Chat presence rail: online + recently online + offline.
-- Extends gpsl_presence_list. Keeps `people` = online for older clients.
-- Safe re-run. Must be run in the Supabase SQL editor (commit alone does not apply).

CREATE OR REPLACE FUNCTION public.gpsl_presence_list(
  p_within_seconds int,
  p_recent_seconds int
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_online int := least(greatest(coalesce(p_within_seconds, 180), 30), 900);
  -- Recently online: after online window, up to 6h by default (cap 48h).
  v_recent int := least(greatest(coalesce(p_recent_seconds, 21600), v_online + 60), 172800);
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'within_seconds', v_online,
    'recent_within_seconds', v_recent,
    'people', coalesce((
      SELECT jsonb_agg(row_to_json(q)::jsonb ORDER BY q.role_rank, lower(q.tag))
      FROM public._gpsl_presence_people_q(v_online, NULL) q
    ), '[]'::jsonb),
    'online', coalesce((
      SELECT jsonb_agg(row_to_json(q)::jsonb ORDER BY q.role_rank, lower(q.tag))
      FROM public._gpsl_presence_people_q(v_online, NULL) q
    ), '[]'::jsonb),
    'recent', coalesce((
      SELECT jsonb_agg(row_to_json(q)::jsonb ORDER BY q.last_seen_at DESC NULLS LAST, lower(q.tag))
      FROM public._gpsl_presence_people_q(v_recent, v_online) q
    ), '[]'::jsonb),
    'offline', coalesce((
      SELECT jsonb_agg(row_to_json(q)::jsonb ORDER BY q.last_seen_at DESC NULLS LAST, q.role_rank, lower(q.tag))
      FROM (
        SELECT * FROM public._gpsl_presence_offline_q(v_recent)
        LIMIT 80
      ) q
    ), '[]'::jsonb)
  );
END;
$function$;

-- Online / recent slices from gpsl_presence.
-- p_max_age: must have been seen within this many seconds.
-- p_min_age: if set, must NOT be within this many seconds (excludes currently online).
CREATE OR REPLACE FUNCTION public._gpsl_presence_people_q(
  p_max_age int,
  p_min_age int DEFAULT NULL
)
RETURNS TABLE (
  user_id uuid,
  tag text,
  club text,
  role text,
  role_rank int,
  last_seen_at timestamptz,
  page text,
  bucket text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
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
    p.page,
    CASE
      WHEN p_min_age IS NULL THEN 'online'
      ELSE 'recent'
    END AS bucket
  FROM public.gpsl_presence p
  WHERE p.last_seen_at >= now() - make_interval(secs => p_max_age)
    AND (
      p_min_age IS NULL
      OR p.last_seen_at < now() - make_interval(secs => p_min_age)
    );
$$;

-- Offline: known owners/members/visitors not in the recent window.
CREATE OR REPLACE FUNCTION public._gpsl_presence_offline_q(p_recent_seconds int)
RETURNS TABLE (
  user_id uuid,
  tag text,
  club text,
  role text,
  role_rank int,
  last_seen_at timestamptz,
  page text,
  bucket text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH roster AS (
    SELECT c.owner_id AS user_id, 'owner'::text AS role, 0 AS role_rank
    FROM public."Clubs" c
    WHERE c.owner_id IS NOT NULL
      AND coalesce(c.is_archived, false) = false
    UNION
    SELECT r.owner_id, 'member'::text, 1
    FROM public.gpsl_owner_registry r
    WHERE coalesce(r.status, '') NOT IN ('archived')
      AND NOT EXISTS (
        SELECT 1 FROM public."Clubs" c
        WHERE c.owner_id = r.owner_id AND coalesce(c.is_archived, false) = false
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.gpsl_visitors v
        WHERE v.user_id = r.owner_id AND coalesce(v.is_blocked, false) = false
      )
    UNION
    SELECT v.user_id, 'visitor'::text, 2
    FROM public.gpsl_visitors v
    WHERE coalesce(v.is_blocked, false) = false
  )
  SELECT
    r.user_id,
    public.gpsl_chat_resolve_tag(r.user_id) AS tag,
    public.gpsl_chat_resolve_club(r.user_id) AS club,
    r.role,
    r.role_rank,
    pr.last_seen_at,
    pr.page,
    'offline'::text AS bucket
  FROM roster r
  LEFT JOIN public.gpsl_presence pr ON pr.user_id = r.user_id
  WHERE pr.last_seen_at IS NULL
     OR pr.last_seen_at < now() - make_interval(secs => p_recent_seconds);
$$;

REVOKE ALL ON FUNCTION public._gpsl_presence_people_q(int, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._gpsl_presence_offline_q(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._gpsl_presence_people_q(int, int) TO service_role;
GRANT EXECUTE ON FUNCTION public._gpsl_presence_offline_q(int) TO service_role;

-- Keep single-arg overload working for PostgREST / older clients.
CREATE OR REPLACE FUNCTION public.gpsl_presence_list(p_within_seconds int DEFAULT 180)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.gpsl_presence_list(p_within_seconds, 21600);
$$;

GRANT EXECUTE ON FUNCTION public.gpsl_presence_list(int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_presence_list(int, int) TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT
  (public.gpsl_presence_list(180)->>'ok') AS ok,
  jsonb_array_length(coalesce(public.gpsl_presence_list(180)->'online', '[]'::jsonb)) AS online_n,
  jsonb_array_length(coalesce(public.gpsl_presence_list(180)->'recent', '[]'::jsonb)) AS recent_n,
  jsonb_array_length(coalesce(public.gpsl_presence_list(180)->'offline', '[]'::jsonb)) AS offline_n;
