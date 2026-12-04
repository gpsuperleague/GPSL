-- Window shut: owner foreign sales stop. Contract releases stay (they set a note).
-- New-owner release in June–January also follows the same switch.
-- Pre-season new-owner release is unchanged.
-- Safe re-run.

CREATE OR REPLACE FUNCTION public.trg_transfer_history_release_needs_window()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_open boolean;
  v_note text;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF current_setting('gpsl.bypass_bid_owner_check', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF upper(btrim(coalesce(NEW.buyer_club_id, ''))) IS DISTINCT FROM 'FOREIGN' THEN
    RETURN NEW;
  END IF;

  -- Voluntary contract release, overflow, expiry, loans and FFP set a note.
  -- An owner foreign sale does not.
  v_note := btrim(coalesce(NEW.transfer_sale_note, ''));
  IF v_note <> '' THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(g.transfer_window_open, false)
  INTO v_open
  FROM public.global_settings g
  WHERE g.id = 1;

  IF NOT coalesce(v_open, false) THEN
    RAISE EXCEPTION
      'Transfer window is closed. Foreign sales stay shut until it opens. Contract releases stay available.';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS transfer_history_release_needs_window
  ON public."Transfer_History";

CREATE TRIGGER transfer_history_release_needs_window
  BEFORE INSERT ON public."Transfer_History"
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_transfer_history_release_needs_window();

DO $patch$
DECLARE
  v_def text;
  v_new text;
  v_from text := E'IF v_month IN (''june'', ''july'', ''august'', ''january'') THEN\r\n    RETURN true;';
  v_to text := E'IF v_month IN (''june'', ''july'', ''august'', ''january'')\r\n     AND coalesce((SELECT g.transfer_window_open FROM public.global_settings g WHERE g.id = 1), false) THEN\r\n    RETURN true;';
BEGIN
  SELECT pg_get_functiondef(p.oid)
  INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'club_new_owner_release_window_open'
    AND pg_get_function_identity_arguments(p.oid) = '';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'club_new_owner_release_window_open() was not found';
  END IF;

  IF position(v_to in v_def) > 0 THEN
    RETURN;
  END IF;

  v_new := replace(v_def, v_from, v_to);
  IF v_new = v_def THEN
    v_new := replace(
      v_def,
      E'IF v_month IN (''june'', ''july'', ''august'', ''january'') THEN\n    RETURN true;',
      v_to
    );
  END IF;

  IF v_new = v_def THEN
    RAISE EXCEPTION 'new-owner window month check was not found to patch';
  END IF;

  EXECUTE v_new;
END;
$patch$;

SELECT jsonb_build_object(
  'window_open', (SELECT transfer_window_open FROM public.global_settings WHERE id = 1),
  'foreign_sale_blocked', (
    SELECT t.tgenabled = 'O'
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relname = 'Transfer_History'
      AND t.tgname = 'transfer_history_release_needs_window'
  ),
  'new_owner_needs_flag', (
    SELECT position(
      'january'')' || E'\n' in pg_get_functiondef(p.oid)
    ) >= 0
    AND position('transfer_window_open' in pg_get_functiondef(p.oid)) > 0
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'club_new_owner_release_window_open'
  ),
  'new_owner_open_now', public.club_new_owner_release_window_open()
) AS ready;
