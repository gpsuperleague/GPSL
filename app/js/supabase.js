/**
 * Same Supabase project + default auth storage as the website.
 * Shared localStorage key so login in the app works inside app/pages copies
 * (same origin when served from repo root / GitHub Pages).
 */
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

export const SUPABASE_URL = "https://omyyogfumrjoaweuawjn.supabase.co";
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9teXlvZ2Z1bXJqb2F3ZXVhd2puIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ5NTUxMzUsImV4cCI6MjA5MDUzMTEzNX0.7UVkpi4DOtC9VNjFLnE_ZnK6vhDtlfesZ_8rfnrkno4";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    // Default key — must match website supabase_client.js so sessions share.
  },
});

export async function getSessionUser() {
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData?.session?.user) return sessionData.session.user;
  const { data: userData } = await supabase.auth.getUser();
  return userData?.user ?? null;
}

export async function waitForSession(maxAttempts = 8) {
  for (let i = 0; i < maxAttempts; i += 1) {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.user) return data.session;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}
