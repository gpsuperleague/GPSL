-- =============================================================================
-- Chat Transfers room: open only in Jan / Jun / Jul / Aug (UK) when the
-- transfer window flag is on. Admins can always open/preview the room.
-- Safe to re-run.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.gpsl_chat_transfers_window_active(
  p_at timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_month int;
  v_flag boolean := false;
BEGIN
  v_month := extract(month from (coalesce(p_at, now()) AT TIME ZONE 'Europe/London'))::int;
  IF v_month NOT IN (1, 6, 7, 8) THEN
    RETURN false;
  END IF;

  BEGIN
    SELECT coalesce(g.transfer_window_open, false) INTO v_flag
    FROM public.global_settings g
    WHERE g.id = 1;
  EXCEPTION WHEN OTHERS THEN
    v_flag := false;
  END;

  RETURN coalesce(v_flag, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_transfers_room_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_at timestamptz := now();
  v_month int;
  v_month_name text;
  v_flag boolean := false;
  v_in_months boolean;
  v_open_public boolean;
  v_admin boolean := false;
  v_open boolean;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'auth');
  END IF;

  BEGIN
    v_admin := coalesce(public.is_gpsl_admin(), false);
  EXCEPTION WHEN OTHERS THEN
    v_admin := false;
  END;

  v_month := extract(month from (v_at AT TIME ZONE 'Europe/London'))::int;
  v_month_name := to_char(v_at AT TIME ZONE 'Europe/London', 'FMMonth');
  v_in_months := v_month IN (1, 6, 7, 8);

  BEGIN
    SELECT coalesce(g.transfer_window_open, false) INTO v_flag
    FROM public.global_settings g
    WHERE g.id = 1;
  EXCEPTION WHEN OTHERS THEN
    v_flag := false;
  END;

  v_open_public := v_in_months AND coalesce(v_flag, false);
  v_open := v_open_public OR v_admin;

  RETURN jsonb_build_object(
    'ok', true,
    'open', v_open,
    'open_public', v_open_public,
    'admin_bypass', v_admin AND NOT v_open_public,
    'is_admin', v_admin,
    'calendar_month', v_month,
    'calendar_month_name', v_month_name,
    'in_window_months', v_in_months,
    'transfer_window_open', coalesce(v_flag, false),
    'reason', CASE
      WHEN v_open_public THEN 'open'
      WHEN v_admin THEN 'admin_bypass'
      WHEN NOT v_in_months THEN 'outside_months'
      WHEN NOT coalesce(v_flag, false) THEN 'window_closed'
      ELSE 'closed'
    END,
    'blurb', CASE
      WHEN v_open_public THEN 'Transfer window is LIVE — talk deals, bids, and deadlines.'
      WHEN v_admin THEN 'Admin preview — closed for everyone else until Jun–Aug / Jan with the window on.'
      WHEN NOT v_in_months THEN
        'Transfers chat opens in June, July, August, and January (UK).'
      ELSE 'Transfer window is closed — this room unlocks when admin opens it.'
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.gpsl_chat_messages_transfers_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin boolean := false;
BEGIN
  IF NEW.room_key IS DISTINCT FROM 'transfers' THEN
    RETURN NEW;
  END IF;

  IF public.gpsl_chat_transfers_window_active(coalesce(NEW.created_at, now())) THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_admin := coalesce(public.is_gpsl_admin(), false);
  EXCEPTION WHEN OTHERS THEN
    v_admin := false;
  END;

  IF v_admin THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'Transfers chat is only open in June–August and January while the transfer window is on'
    USING ERRCODE = 'check_violation';
END;
$$;

DROP TRIGGER IF EXISTS gpsl_chat_messages_transfers_gate ON public.gpsl_chat_messages;
CREATE TRIGGER gpsl_chat_messages_transfers_gate
  BEFORE INSERT ON public.gpsl_chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.gpsl_chat_messages_transfers_gate();

REVOKE ALL ON FUNCTION public.gpsl_chat_transfers_window_active(timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.gpsl_chat_transfers_room_status() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.gpsl_chat_transfers_window_active(timestamptz)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_transfers_room_status()
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
