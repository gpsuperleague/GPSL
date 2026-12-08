-- =============================================================================
-- Fix: permission denied for function gpsl_chat_list
--
-- That error means the caller is not allowed to EXECUTE the RPC (often the
-- browser session is anon / signed out, or grants were dropped).
-- Safe to re-run. Does not change chat behaviour beyond restoring grants.
-- =============================================================================

-- Current page/list signatures used by chat.js / chat_dock.js
GRANT EXECUTE ON FUNCTION public.gpsl_chat_list(bigint, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_page(int, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mark_read(bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_list(int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_mention_unread_count(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gpsl_chat_post(text, text, bigint, text) TO authenticated;

-- Older overloads (harmless if missing — wrapped)
DO $$
BEGIN
  GRANT EXECUTE ON FUNCTION public.gpsl_chat_list(bigint, int) TO authenticated;
EXCEPTION WHEN undefined_function THEN
  NULL;
END $$;

DO $$
BEGIN
  GRANT EXECUTE ON FUNCTION public.gpsl_chat_page(int, int) TO authenticated;
EXCEPTION WHEN undefined_function THEN
  NULL;
END $$;

-- Push RPCs (if web-push SQL already applied)
DO $$
BEGIN
  GRANT EXECUTE ON FUNCTION public.gpsl_push_public_config() TO authenticated, anon;
  GRANT EXECUTE ON FUNCTION public.gpsl_push_subscribe(text, text, text, text) TO authenticated;
  GRANT EXECUTE ON FUNCTION public.gpsl_push_unsubscribe(text) TO authenticated;
  GRANT EXECUTE ON FUNCTION public.gpsl_push_my_status() TO authenticated;
  GRANT EXECUTE ON FUNCTION public.gpsl_push_request_flush() TO authenticated, service_role;
EXCEPTION WHEN undefined_function THEN
  NULL;
END $$;

NOTIFY pgrst, 'reload schema';
