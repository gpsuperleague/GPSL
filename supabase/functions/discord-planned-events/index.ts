import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { COVERS } from "./covers.ts";

/**
 * Turns admin events-planner rows into Discord scheduled events.
 * External events only (a link back to the site, not a voice channel).
 * Match kick-offs are not handled here.
 *
 * Secrets: DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, SUPABASE_URL,
 * SUPABASE_SERVICE_ROLE_KEY. Optional DISCORD_FEED_INVOKE_KEY.
 * The bot role needs Create Events and Manage Events.
 */

const DISCORD_API = "https://discord.com/api/v10";
const SITE = "https://gpsuperleague.github.io/GPSL/";

const AUCTION_KINDS = new Set([
  "player_draft",
  "limited_draft",
  "manager_draft",
  "club_auction",
]);

const DEFAULT_LINKS: Record<string, string> = {
  player_draft: "draftauction.html",
  limited_draft: "draftauction.html",
  manager_draft: "manager_draftauction.html",
  club_auction: "club_auction.html",
  challenge: "challenges.html",
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-discord-feed-key",
};

type PlannedRow = {
  id: number;
  title: string;
  detail: string | null;
  kind: string;
  starts_at: string;
  ends_at: string | null;
  link_href: string | null;
  visible: boolean;
  discord_event_id: string | null;
  discord_content_hash: string | null;
};

type CancelRow = {
  id: number;
  discord_event_id: string;
};

type CalendarRow = {
  id: number;
  title: string;
  detail: string | null;
  image_key: string;
  starts_at: string;
  ends_at: string;
  link_href: string | null;
  discord_event_id: string | null;
  discord_content_hash: string | null;
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function authorized(
  req: Request,
  serviceRoleKey: string,
  invokeKey: string | undefined
): boolean {
  const bearer = (req.headers.get("Authorization") || "")
    .replace(/^Bearer\s+/i, "")
    .trim();
  if (bearer && bearer === serviceRoleKey) return true;
  const headerKey = req.headers.get("x-discord-feed-key") || "";
  if (invokeKey && (bearer === invokeKey || headerKey === invokeKey)) return true;
  return false;
}

function clip(value: string, max: number): string {
  const text = value.trim();
  return text.length <= max ? text : text.slice(0, max);
}

function locationFor(link: string | null, kind: string): string {
  let url = (link || "").trim();
  if (!url) url = DEFAULT_LINKS[kind] || "season_calendar.html";
  if (!/^https?:\/\//i.test(url)) url = SITE + url.replace(/^\//, "");
  return clip(url, 100);
}

function windowFor(row: PlannedRow): { start: Date; end: Date } | null {
  const start = new Date(row.starts_at);
  if (Number.isNaN(start.getTime())) return null;
  const end = row.ends_at
    ? new Date(row.ends_at)
    : new Date(start.getTime() + (AUCTION_KINDS.has(row.kind) ? 24 : 1) * 3600_000);
  if (Number.isNaN(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) {
    return { start, end: new Date(start.getTime() + 60_000) };
  }
  return { start, end };
}

function imageKeyForKind(kind: string, title = ""): string {
  if (kind === "limited_draft" && /january/i.test(title)) return "kind_limited_draft_january";
  const known = new Set([
    "player_draft",
    "limited_draft",
    "manager_draft",
    "club_auction",
    "challenge",
    "announcement",
    "deadline",
    "other",
  ]);
  return known.has(kind) ? `kind_${kind}` : "kind_other";
}

function coverImage(imageKey: string): string | null {
  const key = imageKey.replace(/[^a-z0-9_]/gi, "");
  if (!key) return null;
  return COVERS[key] || null;
}

async function contentHash(parts: string[]): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(parts.join("|"))
  );
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function discordCall(
  token: string,
  path: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null; raw: string }> {
  const res = await fetch(`${DISCORD_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const raw = await res.text();
  let body: Record<string, unknown> | null = null;
  if (raw) {
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      body = { message: raw.slice(0, 300) };
    }
  }
  return { ok: res.ok, status: res.status, body, raw };
}

function coverHash(body: Record<string, unknown> | null): string {
  return typeof body?.image === "string" ? body.image : "";
}

function discordError(result: { status: number; body: Record<string, unknown> | null; raw: string }): string {
  const message = typeof result.body?.message === "string" ? result.body.message : result.raw;
  const code = result.body?.code != null ? ` (${result.body.code})` : "";
  return clip(`Discord ${result.status}${code}: ${message || "request failed"}`, 400);
}

/** Patch the event, and if Discord drops the cover, replace the event so the image is set on create. */
async function publishDiscordEvent(
  token: string,
  guildId: string,
  existingId: string,
  fields: Record<string, unknown>,
  startIso: string,
  image: string | null
): Promise<{ id: string; error: string | null }> {
  const payload = (start: string | null) => {
    const body: Record<string, unknown> = { ...fields };
    if (start) body.scheduled_start_time = start;
    if (image) body.image = image;
    return body;
  };

  let id = existingId;
  if (id) {
    const futureStart = new Date(startIso).getTime() > Date.now() + 5000 ? startIso : null;
    const patched = await discordCall(
      token,
      `/guilds/${guildId}/scheduled-events/${id}`,
      { method: "PATCH", body: JSON.stringify(payload(futureStart)) }
    );
    if (patched.status === 404) id = "";
    else if (!patched.ok) return { id: "", error: discordError(patched) };
    else if (image && !coverHash(patched.body)) {
      const got = await discordCall(token, `/guilds/${guildId}/scheduled-events/${id}`, { method: "GET" });
      if (!coverHash(got.body)) {
        await removeDiscordEvent(token, guildId, id);
        id = "";
      } else {
        return { id, error: null };
      }
    } else {
      return { id, error: null };
    }
  }

  let start = startIso;
  if (new Date(start).getTime() < Date.now() + 5000) {
    start = new Date(Date.now() + 60_000).toISOString();
  }
  const created = await discordCall(token, `/guilds/${guildId}/scheduled-events`, {
    method: "POST",
    body: JSON.stringify({ ...payload(start), privacy_level: 2, entity_type: 3 }),
  });
  const createdId = typeof created.body?.id === "string" ? created.body.id : "";
  if (!created.ok || !createdId) return { id: "", error: discordError(created) };
  if (image && !coverHash(created.body)) {
    return { id: createdId, error: "Discord accepted the event but did not store the cover" };
  }
  return { id: createdId, error: null };
}

async function removeDiscordEvent(
  token: string,
  guildId: string,
  eventId: string
): Promise<string | null> {
  const result = await discordCall(
    token,
    `/guilds/${guildId}/scheduled-events/${eventId}`,
    { method: "DELETE" }
  );
  if (result.ok || result.status === 404) return null;
  return discordError(result);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const botToken = (Deno.env.get("DISCORD_BOT_TOKEN") || "").trim();
  const guildId = (Deno.env.get("DISCORD_GUILD_ID") || "").trim();
  const invokeKey = Deno.env.get("DISCORD_FEED_INVOKE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: "Server misconfigured" }, 500);
  }
  if (!authorized(req, serviceRoleKey, invokeKey)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  if (!botToken || !guildId) {
    return jsonResponse({ error: "DISCORD_BOT_TOKEN or DISCORD_GUILD_ID missing" }, 500);
  }

  let incoming: Record<string, unknown> = {};
  if (req.method === "POST") {
    try {
      incoming = (await req.json()) as Record<string, unknown>;
    } catch {
      incoming = {};
    }
  }
  if (typeof incoming.inspect === "string" && incoming.inspect) {
    const got = await discordCall(
      botToken,
      `/guilds/${guildId}/scheduled-events/${incoming.inspect}`,
      { method: "GET" }
    );
    return jsonResponse({
      ok: got.ok,
      status: got.status,
      name: got.body?.name ?? null,
      image: got.body?.image ?? null,
    });
  }

  const db: SupabaseClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const claimed = await db.rpc("gpsl_planned_events_discord_claim");
    if (claimed.error) {
      return jsonResponse({ error: claimed.error.message }, 500);
    }
    const payload = (claimed.data || {}) as { events?: PlannedRow[]; cancels?: CancelRow[] };
    const events = payload.events || [];
    const cancels = payload.cancels || [];

    let synced = 0;
    let cancelled = 0;
    let skipped = 0;
    let failed = 0;
    let calendar = 0;

    for (const cancel of cancels) {
      const err = await removeDiscordEvent(token, guildId, cancel.discord_event_id);
      if (err) {
        failed += 1;
        await db
          .from("gpsl_discord_event_cancels")
          .update({ sync_error: err, claimed_at: new Date().toISOString() })
          .eq("id", cancel.id);
      } else {
        cancelled += 1;
        await db
          .from("gpsl_discord_event_cancels")
          .update({ synced_at: new Date().toISOString(), sync_error: null })
          .eq("id", cancel.id);
      }
    }

    for (const row of events) {
      const outcome = await syncOne(db, botToken, guildId, row);
      if (outcome === "synced") synced += 1;
      else if (outcome === "skipped") skipped += 1;
      else failed += 1;
      await new Promise((resolve) => setTimeout(resolve, 2200));
    }

    const calendarClaim = await db.rpc("gpsl_discord_calendar_claim");
    if (!calendarClaim.error) {
      const calendarRows = ((calendarClaim.data || {}) as { events?: CalendarRow[] }).events || [];
      calendar = calendarRows.length;
      for (const row of calendarRows) {
        const outcome = await syncCalendar(db, botToken, guildId, row);
        if (outcome === "synced") synced += 1;
        else if (outcome === "skipped") skipped += 1;
        else failed += 1;
        await new Promise((resolve) => setTimeout(resolve, 2200));
      }
    } else {
      failed += 1;
    }

    return jsonResponse({
      ok: true,
      synced,
      cancelled,
      skipped,
      failed,
      calendar,
      claimed: events.length + cancels.length + calendar,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: message }, 500);
  }
});

async function syncOne(
  db: SupabaseClient,
  token: string,
  guildId: string,
  row: PlannedRow
): Promise<"synced" | "skipped" | "error"> {
  const fresh = await db
    .from("gpsl_planned_events")
    .select("id, title, detail, kind, starts_at, ends_at, link_href, visible, discord_event_id, discord_content_hash")
    .eq("id", row.id)
    .maybeSingle();

  if (fresh.error) {
    await mark(db, row.id, {
      discord_sync_status: "error",
      discord_sync_error: clip(fresh.error.message, 400),
    });
    return "error";
  }
  if (!fresh.data) return "skipped";

  const current = fresh.data as PlannedRow;
  const span = windowFor(current);
  const eventId = (current.discord_event_id || "").trim();
  const ended = !span || span.end.getTime() <= Date.now();

  if (!current.visible || ended || !span) {
    if (eventId) {
      const err = await removeDiscordEvent(token, guildId, eventId);
      if (err) {
        const wrote = await mark(db, current.id, {
          discord_sync_status: "error",
          discord_sync_error: err,
        });
        return wrote ? "error" : "skipped";
      }
    }
    await mark(db, current.id, {
      discord_event_id: null,
      discord_sync_status: "skipped",
      discord_sync_error: null,
      discord_content_hash: null,
    });
    return "skipped";
  }

  const end = span.end;
  const alreadyLive = Boolean(eventId) && span.start.getTime() <= Date.now();
  let start = span.start;
  if (!alreadyLive && start.getTime() < Date.now() + 5000) {
    start = new Date(Date.now() + 60_000);
    if (start.getTime() >= end.getTime()) {
      await mark(db, current.id, {
        discord_event_id: eventId || null,
        discord_sync_status: "skipped",
        discord_sync_error: null,
      });
      return "skipped";
    }
  }

  const name = clip(current.title || "GPSL event", 100) || "GPSL event";
  const description = clip(current.detail || "On the GPSL site.", 1000);
  const location = locationFor(current.link_href, current.kind);
  const imageKey = imageKeyForKind(current.kind, current.title || "");
  const hash = await contentHash([
    name,
    description,
    span.start.toISOString(),
    end.toISOString(),
    location,
    imageKey,
  ]);

  if (eventId && current.discord_content_hash === hash) {
    await mark(db, current.id, {
      discord_event_id: eventId,
      discord_sync_status: "synced",
      discord_sync_error: null,
      discord_content_hash: hash,
    });
    return "synced";
  }

  const image = coverImage(imageKey);
  const published = await publishDiscordEvent(
    token,
    guildId,
    eventId,
    {
      name,
      scheduled_end_time: end.toISOString(),
      description,
      entity_metadata: { location },
    },
    start.toISOString(),
    image
  );
  if (published.error || !published.id) {
    const wrote = await mark(db, current.id, {
      discord_event_id: published.id || eventId || null,
      discord_sync_status: "error",
      discord_sync_error: published.error || "Discord did not return an event id",
    });
    return wrote ? "error" : "skipped";
  }
  const discordId = published.id;

  const still = await db.from("gpsl_planned_events").select("id").eq("id", current.id).maybeSingle();
  if (!still.data) {
    await removeDiscordEvent(token, guildId, discordId);
    return "skipped";
  }

  const wrote = await mark(db, current.id, {
    discord_event_id: discordId,
    discord_sync_status: "synced",
    discord_sync_error: null,
    discord_content_hash: hash,
  });
  if (!wrote) {
    await db
      .from("gpsl_planned_events")
      .update({ discord_event_id: discordId })
      .eq("id", current.id);
    return "skipped";
  }
  return "synced";
}

async function syncCalendar(
  db: SupabaseClient,
  token: string,
  guildId: string,
  row: CalendarRow
): Promise<"synced" | "skipped" | "error"> {
  const fresh = await db
    .from("gpsl_discord_calendar_segments")
    .select("id, title, detail, image_key, starts_at, ends_at, link_href, discord_event_id, discord_content_hash")
    .eq("id", row.id)
    .maybeSingle();

  if (fresh.error) {
    await markCalendar(db, row.id, {
      discord_sync_status: "error",
      discord_sync_error: clip(fresh.error.message, 400),
    });
    return "error";
  }
  if (!fresh.data) return "skipped";

  const current = fresh.data as CalendarRow;
  const startAt = new Date(current.starts_at);
  const endAt = new Date(current.ends_at);
  const eventId = (current.discord_event_id || "").trim();
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt.getTime() <= Date.now()) {
    if (eventId) {
      const err = await removeDiscordEvent(token, guildId, eventId);
      if (err) {
        const wrote = await markCalendar(db, current.id, {
          discord_sync_status: "error",
          discord_sync_error: err,
        });
        return wrote ? "error" : "skipped";
      }
    }
    await markCalendar(db, current.id, {
      discord_event_id: null,
      discord_sync_status: "skipped",
      discord_sync_error: null,
      discord_content_hash: null,
    });
    return "skipped";
  }

  const alreadyLive = Boolean(eventId) && startAt.getTime() <= Date.now();
  let start = startAt;
  if (!alreadyLive && start.getTime() < Date.now() + 5000) {
    start = new Date(Date.now() + 60_000);
    if (start.getTime() >= endAt.getTime()) {
      await markCalendar(db, current.id, {
        discord_event_id: eventId || null,
        discord_sync_status: "skipped",
        discord_sync_error: null,
      });
      return "skipped";
    }
  }

  const name = clip(current.title || "GPSL event", 100) || "GPSL event";
  const description = clip(current.detail || "On the GPSL site.", 1000);
  const location = locationFor(current.link_href, "other");
  const imageKey = current.image_key || "kind_other";
  const hash = await contentHash([
    name,
    description,
    startAt.toISOString(),
    endAt.toISOString(),
    location,
    imageKey,
  ]);

  if (eventId && current.discord_content_hash === hash) {
    await markCalendar(db, current.id, {
      discord_event_id: eventId,
      discord_sync_status: "synced",
      discord_sync_error: null,
      discord_content_hash: hash,
    });
    return "synced";
  }

  const image = coverImage(imageKey);
  const published = await publishDiscordEvent(
    token,
    guildId,
    eventId,
    {
      name,
      scheduled_end_time: endAt.toISOString(),
      description,
      entity_metadata: { location },
    },
    start.toISOString(),
    image
  );
  if (published.error || !published.id) {
    const wrote = await markCalendar(db, current.id, {
      discord_event_id: published.id || eventId || null,
      discord_sync_status: "error",
      discord_sync_error: published.error || "Discord did not return an event id",
    });
    return wrote ? "error" : "skipped";
  }
  const discordId = published.id;

  const wrote = await markCalendar(db, current.id, {
    discord_event_id: discordId,
    discord_sync_status: "synced",
    discord_sync_error: null,
    discord_content_hash: hash,
  });
  return wrote ? "synced" : "skipped";
}

async function markCalendar(
  db: SupabaseClient,
  id: number,
  patch: Record<string, string | null>
): Promise<boolean> {
  const { data, error } = await db
    .from("gpsl_discord_calendar_segments")
    .update(patch)
    .eq("id", id)
    .eq("discord_sync_status", "syncing")
    .select("id");
  if (error) throw new Error(error.message);
  return (data || []).length > 0;
}

/** Writes only while this flush still owns the row, so a newer edit stays pending. */
async function mark(
  db: SupabaseClient,
  id: number,
  patch: Record<string, string | null>
): Promise<boolean> {
  const { data, error } = await db
    .from("gpsl_planned_events")
    .update(patch)
    .eq("id", id)
    .eq("discord_sync_status", "syncing")
    .select("id");
  if (error) throw new Error(error.message);
  return (data || []).length > 0;
}
