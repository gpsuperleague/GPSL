/** Thin RPC helpers for the mobile shell — same backend as the website. */
import { supabase } from "./supabase.js";

export async function loadMe() {
  const [{ data: reg, error: regErr }, { data: sessionData }] = await Promise.all([
    supabase.rpc("owner_registry_get_self"),
    supabase.auth.getSession(),
  ]);
  if (regErr) throw regErr;
  const userId = sessionData?.session?.user?.id || null;

  let club_short_name = reg?.club_short_name || null;
  if (!club_short_name && userId) {
    const { data: clubs } = await supabase
      .from("Clubs")
      .select("ShortName")
      .eq("owner_id", userId)
      .eq("is_archived", false)
      .order("ShortName")
      .limit(1);
    club_short_name = clubs?.[0]?.ShortName || null;
  }

  return {
    ...(reg || {}),
    user_id: userId,
    club_short_name,
    display_tag: reg?.owner_tag || reg?.display_tag || null,
  };
}

export async function loadInbox({ limit = 40 } = {}) {
  const me = await loadMe();
  const ownerId = me?.user_id || null;
  const club = me?.club_short_name || null;
  if (!ownerId && !club) return { me, items: [] };

  let q = supabase
    .from("competition_inbox")
    .select(
      "id, title, body, message_type, created_at, read_at, archived_at, action_href, from_owner_id, owner_id, recipient_club_short_name"
    )
    .order("created_at", { ascending: false })
    .limit(limit);

  const parts = [];
  if (ownerId) parts.push(`owner_id.eq.${ownerId}`);
  if (club) parts.push(`recipient_club_short_name.eq.${club}`);
  if (parts.length) q = q.or(parts.join(","));

  const { data, error } = await q;
  if (error) throw error;
  return {
    me,
    items: (data || []).filter((m) => m.archived_at == null || m.archived_at === ""),
  };
}

export async function loadChatPage({ room = "league", page = 1, pageSize = 30 } = {}) {
  const { data, error } = await supabase.rpc("gpsl_chat_page", {
    p_page: page,
    p_page_size: pageSize,
    p_room: room,
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "chat_failed");
  return data;
}

export async function sendChat({ body, room = "league" } = {}) {
  const text = String(body || "").trim();
  if (!text) throw new Error("empty");
  const { data, error } = await supabase.rpc("gpsl_chat_post", {
    p_body: text,
    p_room: room,
  });
  if (error) throw error;
  if (data && data.ok === false) throw new Error(data.reason || "post_failed");
  return data;
}

export async function loadCalendarDeadlines() {
  const { data, error } = await supabase.rpc("owner_calendar_deadlines");
  if (error) throw error;
  return Array.isArray(data) ? data : data?.items || data?.deadlines || [];
}

export async function loadMyFixtures({ limit = 40 } = {}) {
  const { data, error } = await supabase.rpc("club_fixtures_my_club");
  if (!error && data) {
    const rows = Array.isArray(data) ? data : data.fixtures || data.items || [];
    return rows.slice(0, limit);
  }
  console.warn("club_fixtures_my_club", error);
  return [];
}

export async function loadMentionCount() {
  const { data, error } = await supabase.rpc("gpsl_chat_mention_unread_count");
  if (error || !data?.ok) return 0;
  return Number(data.count) || 0;
}
