-- Discord spectator logins use email discord-{id}@visitor.gpsl.invalid and have no owner tag.
-- Show the Discord display name on the season owner board, and whether they are in the server.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.admin_qualifying_progress()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF NOT public.is_gpsl_admin_or_mod()
     AND current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION 'Staff only';
  END IF;

  RETURN coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.stage_sort, x.owner_tag, x.owner_id)
    FROM (
      SELECT
        s.owner_id,
        s.email,
        coalesce(
          nullif(btrim(s.visitor_display_name), ''),
          nullif(btrim(s.visitor_username), ''),
          CASE
            WHEN s.email::text ILIKE 'discord-%@visitor.gpsl.invalid' THEN NULL
            ELSE nullif(btrim(public.owner_registry_resolve_tag(s.owner_id)), '')
          END,
          '—'
        ) AS owner_tag,
        s.tag_done,
        s.availability_slots,
        s.friendly_count,
        s.video_status,
        s.upload_code,
        s.handpick_club,
        s.handpick_due_at,
        s.friendly_deadline,
        s.video_deadline,
        s.reset_count,
        s.in_discord,
        s.discord_joined_at,
        CASE
          WHEN s.handpick_club IS NOT NULL THEN 'handpick'
          WHEN s.video_status = 'approved' THEN 'waiting_list'
          WHEN s.video_status = 'submitted' THEN 'with_staff'
          WHEN s.friendly_count >= 5 THEN 'record'
          WHEN s.tag_done AND s.availability_slots > 0 THEN 'friendlies'
          ELSE 'who_you_are'
        END AS stage,
        CASE
          WHEN s.handpick_club IS NOT NULL THEN 6
          WHEN s.video_status = 'approved' THEN 5
          WHEN s.video_status = 'submitted' THEN 4
          WHEN s.friendly_count >= 5 THEN 3
          WHEN s.tag_done AND s.availability_slots > 0 THEN 2
          ELSE 1
        END AS stage_sort
      FROM (
        SELECT
          u.id AS owner_id,
          u.email,
          vis.display_name AS visitor_display_name,
          vis.discord_username AS visitor_username,
          seen.discord_user_id IS NOT NULL AS in_discord,
          seen.joined_at AS discord_joined_at,
          CASE
            WHEN u.email::text ILIKE 'discord-%@visitor.gpsl.invalid' THEN
              EXISTS (
                SELECT 1
                FROM public.gpsl_owner_registry r
                WHERE r.owner_id = u.id
                  AND nullif(btrim(r.owner_tag), '') IS NOT NULL
              )
            ELSE nullif(btrim(public.owner_registry_resolve_tag(u.id)), '') IS NOT NULL
          END AS tag_done,
          (
            SELECT count(*)::int
            FROM public.gpsl_owner_registry_availability_slot sl
            WHERE sl.owner_id = u.id
          ) AS availability_slots,
          (
            SELECT count(*)::int
            FROM public.gpsl_qualifying_friendly f
            WHERE f.owner_id = u.id
          ) AS friendly_count,
          v.status AS video_status,
          public.owner_qualifying_upload_code(u.id) AS upload_code,
          CASE
            WHEN g.handpick_due_at IS NULL OR g.handpick_due_at >= now()
              THEN nullif(upper(btrim(g.handpick_club)), '')
            ELSE NULL
          END AS handpick_club,
          CASE
            WHEN g.handpick_due_at IS NULL OR g.handpick_due_at >= now()
              THEN g.handpick_due_at
            ELSE NULL
          END AS handpick_due_at,
          public.qualifying_window_started_at(u.id) + interval '7 days' AS friendly_deadline,
          public.qualifying_window_started_at(u.id) + interval '7 days' + interval '72 hours' AS video_deadline,
          coalesce(w.reset_count, 0) AS reset_count
        FROM auth.users u
        JOIN public.gpsl_qualifying_settings qs ON qs.id = 1
        LEFT JOIN public.gpsl_visitors vis ON vis.user_id = u.id
        LEFT JOIN public.gpsl_discord_guild_seen seen
          ON seen.discord_user_id = coalesce(
            vis.discord_user_id,
            substring(u.email::text FROM '^discord-(\d+)@visitor\.gpsl\.invalid$')
          )
        LEFT JOIN LATERAL (
          SELECT v.status
          FROM public.gpsl_qualifying_video v
          WHERE v.owner_id = u.id
          ORDER BY v.created_at DESC
          LIMIT 1
        ) v ON true
        LEFT JOIN public.gpsl_qualifying_grant g ON g.owner_id = u.id
        LEFT JOIN public.gpsl_qualifying_window w ON w.owner_id = u.id
        WHERE u.created_at >= qs.required_from
          AND NOT EXISTS (
            SELECT 1 FROM public."Clubs" c WHERE c.owner_id = u.id
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.gpsl_visitors vis_skip WHERE vis_skip.user_id = u.id
          )
          AND u.email::text NOT ILIKE 'discord-%@visitor.gpsl.invalid'
          AND NOT EXISTS (
            SELECT 1
            FROM public.gpsl_owner_registry r_skip
            WHERE r_skip.owner_id = u.id
              AND r_skip.status IN ('archived', 'on_break')
          )
      ) s
    ) x
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_owner_board_discord_visitors()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_gpsl_admin_or_mod() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  RETURN coalesce(
    (
      SELECT jsonb_agg(to_jsonb(q) ORDER BY q.joined_at DESC NULLS LAST, q.display_name)
      FROM (
        SELECT
          s.discord_user_id,
          s.display_name,
          s.tier,
          s.joined_at,
          s.seen_at,
          s.season2_check_status,
          s.season2_check_sent_at,
          s.season2_check_deadline_at
        FROM public.gpsl_discord_guild_seen s
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.gpsl_owner_registry r
          WHERE nullif(btrim(r.discord_user_id), '') = s.discord_user_id
             OR (
               nullif(btrim(s.display_name), '') IS NOT NULL
               AND lower(btrim(r.owner_tag)) = lower(btrim(s.display_name))
             )
        )
          AND NOT EXISTS (
            SELECT 1
            FROM public.gpsl_visitors v
            WHERE v.discord_user_id = s.discord_user_id
          )
      ) q
    ),
    '[]'::jsonb
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_qualifying_progress() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_qualifying_progress() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_owner_board_discord_visitors() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_owner_board_discord_visitors() TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT to_regprocedure('public.admin_qualifying_progress()') IS NOT NULL AS ready;
