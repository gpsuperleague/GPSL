-- Admin: clear approved qualifying recordings from the admin queue
-- (e.g. AnoneMouse · QUAL-76C9C45F-1) without wiping approval history.
-- Safe re-run.
SET statement_timeout = '60s';

ALTER TABLE public.gpsl_qualifying_video
  ADD COLUMN IF NOT EXISTS queue_cleared_at timestamptz;

COMMENT ON COLUMN public.gpsl_qualifying_video.queue_cleared_at IS
  'When set, approved rows are hidden from admin_qualifying_queue.';

CREATE OR REPLACE FUNCTION public.admin_qualifying_queue()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin_or_mod() THEN
    RAISE EXCEPTION 'Staff only';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at)
    FROM (
      SELECT
        v.id,
        v.owner_id,
        v.upload_code,
        v.video_url,
        v.status,
        v.created_at,
        v.review_note,
        v.checklist,
        v.queue_cleared_at,
        public.owner_registry_resolve_tag(v.owner_id) AS owner_tag,
        (
          SELECT count(*)::int
          FROM public.gpsl_qualifying_friendly f
          WHERE f.owner_id = v.owner_id
        ) AS friendly_count,
        g.handpick_club,
        g.handpick_due_at
      FROM public.gpsl_qualifying_video v
      LEFT JOIN public.gpsl_qualifying_grant g ON g.owner_id = v.owner_id
      WHERE v.queue_cleared_at IS NULL
        AND (
          v.status = 'submitted'
          OR (
            v.status = 'approved'
            AND v.created_at = (
              SELECT max(v2.created_at)
              FROM public.gpsl_qualifying_video v2
              WHERE v2.owner_id = v.owner_id
            )
            AND NOT EXISTS (
              SELECT 1 FROM public."Clubs" c WHERE c.owner_id = v.owner_id
            )
          )
        )
    ) x
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_qualifying_clear_from_queue(
  p_video_id bigint DEFAULT NULL,
  p_upload_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id bigint;
  v_code text;
  v_tag text;
BEGIN
  IF NOT public.is_gpsl_admin_or_mod() THEN
    RAISE EXCEPTION 'Staff only';
  END IF;

  SELECT v.id, v.upload_code, public.owner_registry_resolve_tag(v.owner_id)
  INTO v_id, v_code, v_tag
  FROM public.gpsl_qualifying_video v
  WHERE (p_video_id IS NOT NULL AND v.id = p_video_id)
     OR (
       p_upload_code IS NOT NULL
       AND upper(btrim(v.upload_code)) = upper(btrim(p_upload_code))
     )
  ORDER BY v.created_at DESC
  LIMIT 1;

  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  END IF;

  UPDATE public.gpsl_qualifying_video
  SET queue_cleared_at = now(),
      review_note = nullif(
        btrim(
          coalesce(review_note, '') ||
          CASE WHEN coalesce(review_note, '') = '' THEN '' ELSE ' · ' END ||
          'Cleared from admin queue'
        ),
        ''
      )
  WHERE id = v_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_id,
    'upload_code', v_code,
    'owner_tag', v_tag
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_qualifying_clear_from_queue(bigint, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_qualifying_clear_from_queue(bigint, text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_qualifying_queue() TO authenticated;

-- One-shot: remove AnoneMouse · QUAL-76C9C45F-1 from the recordings list
SELECT public.admin_qualifying_clear_from_queue(
  NULL,
  'QUAL-76C9C45F-1'
) AS cleared_anonemouse;

NOTIFY pgrst, 'reload schema';
