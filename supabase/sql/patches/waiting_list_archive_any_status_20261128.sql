-- Archive from the season owner board was returning 400 when the account
-- was already archived, or had no registry row, or had a status outside
-- member / on absence / auction / on break.
-- Club owners still have to be removed from the club first.
-- Safe to re-run.

CREATE OR REPLACE FUNCTION public.admin_waiting_list_remove(
  p_owner_email text DEFAULT NULL,
  p_owner_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_user_id uuid;
  v_email text;
  v_tag text;
  v_status text;
  v_cleared integer;
BEGIN
  IF NOT public.is_gpsl_admin() THEN
    RAISE EXCEPTION 'Admin only';
  END IF;

  IF p_owner_id IS NOT NULL THEN
    v_user_id := p_owner_id;
  ELSIF nullif(btrim(p_owner_email), '') IS NOT NULL THEN
    SELECT u.id INTO v_user_id
    FROM auth.users u
    WHERE lower(u.email) = lower(btrim(p_owner_email))
    LIMIT 1;
  ELSE
    RAISE EXCEPTION 'Provide owner email or owner id';
  END IF;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'No auth user found';
  END IF;

  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_user_id;

  IF EXISTS (SELECT 1 FROM public."Clubs" c WHERE c.owner_id = v_user_id) THEN
    RAISE EXCEPTION 'User still has a club — remove from club first';
  END IF;

  SELECT r.status,
         coalesce(nullif(btrim(r.owner_tag), ''), nullif(btrim(v_email), '')),
         r.season1_invite_queue_num
  INTO v_status, v_tag, v_cleared
  FROM public.gpsl_owner_registry r
  WHERE r.owner_id = v_user_id;

  IF NOT FOUND THEN
    v_tag := nullif(btrim(public.owner_registry_resolve_tag(v_user_id)), '');
    INSERT INTO public.gpsl_owner_registry (
      owner_id, status, owner_tag, status_note, status_changed_at
    ) VALUES (
      v_user_id,
      'archived',
      v_tag,
      'Removed from waiting list',
      now()
    );
    RETURN jsonb_build_object(
      'ok', true,
      'owner_id', v_user_id,
      'email', v_email,
      'owner_tag', coalesce(v_tag, v_email),
      'previous_status', NULL,
      'status', 'archived',
      'cleared_s1_num', NULL
    );
  END IF;

  IF v_status = 'archived' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'owner_id', v_user_id,
      'email', v_email,
      'owner_tag', v_tag,
      'previous_status', v_status,
      'status', 'archived',
      'already', true
    );
  END IF;

  UPDATE public.gpsl_owner_registry
  SET status = 'archived',
      waiting_list_tier = NULL,
      waiting_list_admin_sort = NULL,
      waiting_list_use_admin_sort = false,
      returned_to_list_at = NULL,
      absence_note = NULL,
      pending_starting_balance = 0,
      season1_invite_queue_num = NULL,
      status_note = CASE
        WHEN v_status = 'on_break' THEN coalesce(nullif(btrim(status_note), ''), 'Archived from on break')
        ELSE coalesce(status_note, 'Removed from waiting list')
      END,
      status_changed_at = now()
  WHERE owner_id = v_user_id;

  IF v_cleared IS NOT NULL THEN
    PERFORM public.season1_invite_renumber_from(v_cleared);
    PERFORM public.season1_invite_log_event(
      v_user_id, 'queue_cleared_on_archive', v_cleared, '{}'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'owner_id', v_user_id,
    'email', v_email,
    'owner_tag', v_tag,
    'previous_status', v_status,
    'status', 'archived',
    'cleared_s1_num', v_cleared
  );
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.admin_waiting_list_remove(text, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

SELECT to_regprocedure('public.admin_waiting_list_remove(text, uuid)') IS NOT NULL AS ready;
