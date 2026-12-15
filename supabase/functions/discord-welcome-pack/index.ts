import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { isGpslAdminOrMod } from "../_shared/gpsl_staff.ts";
import {
  welcomePackBody,
  welcomePackWithMention,
  ensureVisitorRole,
  listGreatHallCandidates,
  discordApi,
  resolveGreatHallChannelId,
  sendWelcomeChannel,
  sendWelcomeDm,
  editWelcomeMessage,
  type WelcomePackAudience,
  type WelcomeIntakeMode,
  type WelcomePackContext,
} from "../_shared/discord_welcome_pack.ts";

/** Live season → mid_season (claim vacant); otherwise auction / pre_season. */
async function resolveWelcomeIntake(
  // deno-lint-ignore no-explicit-any
  admin: any
): Promise<{ intakeMode: WelcomeIntakeMode; seasonLabel: string | null }> {
  try {
    const { data } = await admin
      .from("competition_seasons")
      .select("status, label")
      .eq("is_current", true)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    const status = String(data?.status || "")
      .trim()
      .toLowerCase();
    const seasonLabel = data?.label ? String(data.label).trim() : null;
    return {
      intakeMode: status === "active" ? "mid_season" : "pre_season",
      seasonLabel,
    };
  } catch {
    return { intakeMode: "pre_season", seasonLabel: null };
  }
}

/**
 * Welcome pack for new Discord Visitors: DM + Great Hall channel, both with <@tag>.
 *
 * Actions:
 *   welcome_newcomers — cron/poll (no VPS bot needed)
 *   welcome_members — Members role, exclude Owners (backfill new pack).
 *     Optional: min_joined_days (both roles), exclude_club_within_days, dm_only.
 *   on_join / welcome_one — single user
 *
 * Secrets: DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_ROLE_*,
 *   DISCORD_GREAT_HALL_CHANNEL_ID (optional — else looks for #great-hall),
 *   DISCORD_FEED_INVOKE_KEY or CRON_API_KEY
 */

type GuildHuman = {
  id: string;
  roles: string[];
  username?: string;
  display_name?: string;
  joined_at?: string | null;
};

type WelcomeTarget = GuildHuman & {
  audience: WelcomePackAudience;
  bucket: "member_not_owner" | "visitor_week_plus";
};

async function fetchGuildHumans(
  botToken: string,
  guildId: string
): Promise<GuildHuman[]> {
  const out: GuildHuman[] = [];
  let after: string | null = null;
  for (let page = 0; page < 20; page++) {
    const url = new URL(`https://discord.com/api/v10/guilds/${guildId}/members`);
    url.searchParams.set("limit", "1000");
    if (after) url.searchParams.set("after", after);
    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Discord members ${res.status}: ${text.slice(0, 200)}`);
    }
    const batch = (await res.json()) as Array<{
      nick?: string | null;
      joined_at?: string | null;
      user?: {
        id?: string;
        bot?: boolean;
        username?: string;
        global_name?: string | null;
      };
      roles?: string[];
    }>;
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const m of batch) {
      const id = m.user?.id ? String(m.user.id) : "";
      if (!id || m.user?.bot) continue;
      const username = m.user?.username ? String(m.user.username) : undefined;
      const display =
        (m.nick && String(m.nick).trim()) ||
        (m.user?.global_name && String(m.user.global_name).trim()) ||
        username;
      out.push({
        id,
        roles: Array.isArray(m.roles) ? m.roles.map(String) : [],
        username,
        display_name: display,
        joined_at: m.joined_at || null,
      });
      after = id;
    }
    if (batch.length < 1000) break;
  }
  return out;
}

function daysInGuild(joinedAt: string | null | undefined): number | null {
  if (!joinedAt) return null;
  const t = Date.parse(joinedAt);
  if (!Number.isFinite(t)) return null;
  return (Date.now() - t) / (1000 * 60 * 60 * 24);
}

type ClubCharge = {
  status: string;
  statusChangedAt: string | null;
  hasClub: boolean;
};

/** Current club, active registry, or left within `withinDays`. No row = never in charge. */
function recentlyInCharge(
  charge: ClubCharge | undefined,
  withinDays: number
): boolean {
  if (!charge) return false;
  if (charge.hasClub || charge.status === "active") return true;
  if (charge.status !== "on_break" && charge.status !== "archived") return false;
  const t = charge.statusChangedAt ? Date.parse(charge.statusChangedAt) : NaN;
  if (!Number.isFinite(t)) return true;
  const days = (Date.now() - t) / (1000 * 60 * 60 * 24);
  return days < withinDays;
}

// deno-lint-ignore no-explicit-any
async function loadClubChargeByDiscord(admin: any): Promise<Map<string, ClubCharge>> {
  const map = new Map<string, ClubCharge>();
  const { data: regs } = await admin
    .from("gpsl_owner_registry")
    .select("discord_user_id, status, status_changed_at, owner_id")
    .not("discord_user_id", "is", null);
  const rows = (regs || []) as Array<{
    discord_user_id?: string | null;
    status?: string | null;
    status_changed_at?: string | null;
    owner_id?: string | null;
  }>;
  const { data: clubs } = await admin
    .from("Clubs")
    .select("owner_id")
    .not("owner_id", "is", null);
  const clubOwners = new Set<string>();
  for (const club of clubs || []) {
    if (club?.owner_id) clubOwners.add(String(club.owner_id));
  }
  for (const row of rows) {
    const id = String(row.discord_user_id || "").trim();
    if (!id) continue;
    const ownerId = row.owner_id ? String(row.owner_id) : null;
    map.set(id, {
      status: String(row.status || ""),
      statusChangedAt: row.status_changed_at ? String(row.status_changed_at) : null,
      hasClub: !!(ownerId && clubOwners.has(ownerId)),
    });
  }
  return map;
}

async function fetchGuildHumanIds(
  botToken: string,
  guildId: string
): Promise<string[]> {
  const humans = await fetchGuildHumans(botToken, guildId);
  return humans.map((h) => h.id);
}

async function welcomeOneUser(opts: {
  // deno-lint-ignore no-explicit-any
  admin: any;
  botToken: string;
  guildId: string;
  discordUserId: string;
  visitorRole: string;
  memberRole: string;
  ownerRole: string;
  assignVisitor: boolean;
  force: boolean;
  via: string;
  audience?: WelcomePackAudience;
  packCtx?: WelcomePackContext;
  dmOnly?: boolean;
}): Promise<Record<string, unknown>> {
  const {
    admin,
    botToken,
    guildId,
    discordUserId,
    visitorRole,
    memberRole,
    ownerRole,
    assignVisitor,
    force,
    via,
    audience = via === "welcome_members" ? "member" : "visitor",
    packCtx,
    dmOnly = false,
  } = opts;

  const intake =
    packCtx?.intakeMode != null
      ? {
          intakeMode: packCtx.intakeMode,
          seasonLabel: packCtx.seasonLabel ?? null,
        }
      : await resolveWelcomeIntake(admin);
  const welcomeCtx: WelcomePackContext = {
    audience,
    intakeMode: intake.intakeMode,
    seasonLabel: intake.seasonLabel,
  };

  const { data: reg } = await admin
    .from("gpsl_owner_registry")
    .select("owner_id, status")
    .eq("discord_user_id", discordUserId)
    .maybeSingle();
  if (reg?.owner_id && !force) {
    return {
      ok: true,
      skipped: "already_gpsl_owner",
      discord_user_id: discordUserId,
      status: reg.status,
    };
  }

  if (!force) {
    const { data: prior } = await admin
      .from("gpsl_discord_welcome_sent")
      .select("discord_user_id, sent_at")
      .eq("discord_user_id", discordUserId)
      .maybeSingle();
    if (prior?.discord_user_id) {
      return {
        ok: true,
        skipped: "already_sent",
        discord_user_id: discordUserId,
        sent_at: prior.sent_at,
      };
    }
  }
  // force=true is used for rejoins (joined_at after last sent_at) and admin resends.

  let roleResult: Awaited<ReturnType<typeof ensureVisitorRole>> | null = null;
  if (assignVisitor) {
    roleResult = await ensureVisitorRole(
      botToken,
      guildId,
      discordUserId,
      visitorRole,
      memberRole,
      ownerRole
    );
  }

  const dm = await sendWelcomeDm(botToken, discordUserId, undefined, welcomeCtx);
  const hall = dmOnly
    ? {
        ok: false,
        skipped: "dm_only",
        error: undefined as string | undefined,
        channel_id: undefined as string | undefined,
        message_id: undefined as string | undefined,
      }
    : await sendWelcomeChannel(
        botToken,
        guildId,
        discordUserId,
        null,
        welcomeCtx
      );

  const ok = dm.ok || hall.ok;
  const errParts = [
    dm.error ? `dm:${dm.error}` : null,
    hall.error ? `hall:${hall.error}` : null,
    roleResult?.error ? `role:${roleResult.error}` : null,
  ].filter(Boolean);

  await admin.from("gpsl_discord_welcome_sent").upsert(
    {
      discord_user_id: discordUserId,
      sent_at: new Date().toISOString(),
      ok,
      via,
      dm_channel_id: dm.channel_id || null,
      hall_channel_id: hall.channel_id || null,
      hall_message_id: hall.message_id || null,
      error: errParts.length ? errParts.join(" | ") : null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "discord_user_id" }
  );

  return {
    ok,
    discord_user_id: discordUserId,
    audience,
    intake_mode: welcomeCtx.intakeMode,
    season_label: welcomeCtx.seasonLabel,
    visitor_role: roleResult,
    dm,
    great_hall: hall,
  };
}

const ADMIN_EMAIL = "rotavator66@outlook.com";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-discord-feed-key, x-discord-welcome-key",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type PresenceTier = "visitor" | "member" | "owner";

type SeenRow = {
  discord_user_id: string;
  display_name: string | null;
  tier: PresenceTier;
  joined_at: string | null;
  first_seen_at: string;
};

function presenceTier(
  roles: string[],
  ownerRole: string,
  memberRole: string
): PresenceTier {
  if (ownerRole && roles.includes(ownerRole)) return "owner";
  if (memberRole && roles.includes(memberRole)) return "member";
  return "visitor";
}

function presenceName(raw: string | null | undefined): string {
  const name = String(raw || "").replace(/^@+/, "").trim();
  return name || "Someone";
}

function joinStamp(joinedAt: string | null | undefined): string {
  const ms = joinedAt ? Date.parse(joinedAt) : NaN;
  if (!Number.isFinite(ms)) return "first";
  return String(Math.floor(ms / 1000));
}

// deno-lint-ignore no-explicit-any
async function registryForDiscord(admin: any, ids: string[]) {
  const map = new Map<
    string,
    { tag: string | null; club: string | null }
  >();
  if (!ids.length) return map;
  const { data: regs } = await admin
    .from("gpsl_owner_registry")
    .select("owner_id, owner_tag, discord_user_id")
    .in("discord_user_id", ids);
  const rows = (regs || []) as Array<{
    owner_id?: string | null;
    owner_tag?: string | null;
    discord_user_id?: string | null;
  }>;
  const ownerIds = [
    ...new Set(rows.map((r) => r.owner_id).filter((id): id is string => !!id)),
  ];
  const clubByOwner = new Map<string, string>();
  if (ownerIds.length) {
    const { data: clubs } = await admin
      .from("Clubs")
      .select("owner_id, Club, ShortName")
      .in("owner_id", ownerIds);
    for (const club of clubs || []) {
      const label = String(club.Club || club.ShortName || "").trim();
      if (club.owner_id && label) clubByOwner.set(String(club.owner_id), label);
    }
  }
  for (const row of rows) {
    const id = String(row.discord_user_id || "").trim();
    if (!id) continue;
    map.set(id, {
      tag: row.owner_tag ? String(row.owner_tag).replace(/^@+/, "").trim() : null,
      club: row.owner_id ? clubByOwner.get(String(row.owner_id)) || null : null,
    });
  }
  return map;
}

function leaveCopy(
  tier: PresenceTier,
  name: string,
  reg: { tag: string | null; club: string | null } | undefined
): { headline: string; body: string; color: number } {
  if (tier === "owner") {
    const who = reg?.tag || name;
    const club = reg?.club ? ` (${reg.club})` : "";
    return {
      headline: "Owner left the server",
      body: `${who}${club} left the Discord server.`,
      color: 10038562,
    };
  }
  if (tier === "member") {
    return {
      headline: "Member left the server",
      body: `${reg?.tag || name} left the Discord server.`,
      color: 16753920,
    };
  }
  return {
    headline: "Visitor left the server",
    body: `${name} left the Discord server.`,
    color: 9807270,
  };
}

// deno-lint-ignore no-explicit-any
async function enqueuePresenceNews(
  admin: any,
  eventType: "discord_join" | "discord_leave",
  headline: string,
  body: string,
  color: number,
  dedupeKey: string
) {
  const { error } = await admin.rpc("gpsl_discord_feed_enqueue", {
    p_event_type: eventType,
    p_headline: headline,
    p_body: body,
    p_color: color,
    p_dedupe_key: dedupeKey,
    p_metadata: { channel: "news", ping: false },
  });
  if (error) throw new Error(error.message);
}

// deno-lint-ignore no-explicit-any
async function flushPresenceNews(admin: any) {
  try {
    await admin.rpc("gpsl_discord_feed_request_flush");
  } catch {
    /* the news cron will pick the row up */
  }
}

// deno-lint-ignore no-explicit-any
async function upsertSeen(admin: any, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await admin
      .from("gpsl_discord_guild_seen")
      .upsert(rows.slice(i, i + 100), { onConflict: "discord_user_id" });
    if (error) throw new Error(error.message);
  }
}

/** First successful member list is stored with no news. Later diffs post. */
// deno-lint-ignore no-explicit-any
async function syncGuildPresenceNews(
  admin: any,
  humans: GuildHuman[],
  ownerRole: string,
  memberRole: string
) {
  const { data: seenRows, error: seenError } = await admin
    .from("gpsl_discord_guild_seen")
    .select("discord_user_id, display_name, tier, joined_at, first_seen_at");
  if (seenError) {
    return { ok: false, error: seenError.message };
  }
  const seen = (seenRows || []) as SeenRow[];
  const now = new Date().toISOString();

  if (seen.length === 0) {
    await upsertSeen(
      admin,
      humans.map((h) => ({
        discord_user_id: h.id,
        display_name: h.display_name || h.username || null,
        tier: presenceTier(h.roles, ownerRole, memberRole),
        joined_at: h.joined_at || null,
        seen_at: now,
      }))
    );
    return { ok: true, seeded: humans.length, joined: 0, left: 0 };
  }

  if (seen.length > 30 && humans.length < seen.length * 0.5) {
    return { ok: true, skipped: "member_list_too_small", joined: 0, left: 0 };
  }

  const seenById = new Map(seen.map((row) => [row.discord_user_id, row]));
  const current = new Set(humans.map((h) => h.id));
  const leavers = seen.filter((row) => !current.has(row.discord_user_id)).slice(0, 20);
  const joiners = humans.filter((h) => !seenById.has(h.id)).slice(0, 20);
  const reg = await registryForDiscord(admin, [
    ...leavers.map((row) => row.discord_user_id),
    ...joiners.map((h) => h.id),
  ]);

  let joined = 0;
  let left = 0;

  for (const row of leavers) {
    const info = reg.get(row.discord_user_id);
    const tier: PresenceTier = info?.club
      ? "owner"
      : info
        ? "member"
        : row.tier;
    const copy = leaveCopy(tier, presenceName(row.display_name), info);
    const stamp = row.joined_at || row.first_seen_at;
    await enqueuePresenceNews(
      admin,
      "discord_leave",
      copy.headline,
      copy.body,
      copy.color,
      `discord_leave:${row.discord_user_id}:${stamp}`
    );
    await admin
      .from("gpsl_discord_guild_seen")
      .delete()
      .eq("discord_user_id", row.discord_user_id);
    left += 1;
  }

  const postedJoinerIds = new Set<string>();
  for (const h of joiners) {
    const info = reg.get(h.id);
    const tier: PresenceTier = info?.club
      ? "owner"
      : info
        ? "member"
        : presenceTier(h.roles, ownerRole, memberRole);
    if (tier === "visitor") {
      const name = presenceName(h.display_name || h.username);
      await enqueuePresenceNews(
        admin,
        "discord_join",
        "Visitor joined",
        `${name} joined the Discord server.`,
        5763719,
        `discord_join:${h.id}:${joinStamp(h.joined_at)}`
      );
      joined += 1;
    }
    postedJoinerIds.add(h.id);
  }

  const keep = humans.filter(
    (h) => seenById.has(h.id) || postedJoinerIds.has(h.id)
  );
  await upsertSeen(
    admin,
    keep.map((h) => ({
      discord_user_id: h.id,
      display_name: h.display_name || h.username || null,
      tier: presenceTier(h.roles, ownerRole, memberRole),
      joined_at: h.joined_at || null,
      seen_at: now,
    }))
  );

  if (joined || left) await flushPresenceNews(admin);
  return { ok: true, seeded: 0, joined, left };
}

// deno-lint-ignore no-explicit-any
async function announceVisitorJoin(
  admin: any,
  person: {
    id: string;
    display_name?: string | null;
    joined_at?: string | null;
  }
) {
  const { data: existing } = await admin
    .from("gpsl_discord_guild_seen")
    .select("discord_user_id")
    .eq("discord_user_id", person.id)
    .maybeSingle();
  if (existing) return { skipped: "already_seen" };

  const reg = await registryForDiscord(admin, [person.id]);
  if (reg.has(person.id)) return { skipped: "not_a_visitor" };

  const name = presenceName(person.display_name);
  const stamp = joinStamp(person.joined_at);
  await enqueuePresenceNews(
    admin,
    "discord_join",
    "Visitor joined",
    `${name} joined the Discord server.`,
    5763719,
    `discord_join:${person.id}:${stamp}`
  );
  await flushPresenceNews(admin);
  return { ok: true };
}

// deno-lint-ignore no-explicit-any
async function announceMemberLeft(
  admin: any,
  person: { id: string; display_name?: string | null }
) {
  const { data: row } = await admin
    .from("gpsl_discord_guild_seen")
    .select("discord_user_id, display_name, tier, joined_at, first_seen_at")
    .eq("discord_user_id", person.id)
    .maybeSingle();

  if (!row) {
    const since = new Date(Date.now() - 3 * 60 * 1000).toISOString();
    const { data: recent } = await admin
      .from("gpsl_discord_feed_queue")
      .select("id")
      .like("dedupe_key", `discord_leave:${person.id}:%`)
      .gte("created_at", since)
      .limit(1);
    if (recent && recent.length) return { skipped: "already_posted" };
  }

  const seen = row as SeenRow | null;
  const reg = await registryForDiscord(admin, [person.id]);
  const info = reg.get(person.id);
  const tier: PresenceTier = info?.club
    ? "owner"
    : info
      ? "member"
      : seen?.tier || "visitor";
  const copy = leaveCopy(
    tier,
    presenceName(person.display_name || seen?.display_name),
    info
  );
  const stamp = seen?.joined_at || seen?.first_seen_at || new Date().toISOString();
  await enqueuePresenceNews(
    admin,
    "discord_leave",
    copy.headline,
    copy.body,
    copy.color,
    `discord_leave:${person.id}:${stamp}`
  );
  if (seen) {
    await admin
      .from("gpsl_discord_guild_seen")
      .delete()
      .eq("discord_user_id", person.id);
  }
  await flushPresenceNews(admin);
  return { ok: true, tier };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const botToken = (Deno.env.get("DISCORD_BOT_TOKEN") || "").trim();
    const guildId = (Deno.env.get("DISCORD_GUILD_ID") || "").trim();
    const visitorRole = (Deno.env.get("DISCORD_ROLE_VISITOR_ID") || "").trim();
    const memberRole = (Deno.env.get("DISCORD_ROLE_MEMBER_ID") || "").trim();
    const ownerRole = (Deno.env.get("DISCORD_ROLE_OWNER_ID") || "").trim();
    const feedKey =
      Deno.env.get("DISCORD_FEED_INVOKE_KEY") ||
      Deno.env.get("DISCORD_WELCOME_INVOKE_KEY") ||
      Deno.env.get("CRON_API_KEY") ||
      Deno.env.get("DISCORD_MATCH_VIDEOS_INVOKE_KEY") ||
      "";
    const refreshKey = (Deno.env.get("DISCORD_WELCOME_REFRESH_KEY") || "").trim();

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }

    const invokeHeader = (
      req.headers.get("x-discord-feed-key") ||
      req.headers.get("x-discord-welcome-key") ||
      req.headers.get("apikey") ||
      ""
    ).trim();
    const authBearer = (req.headers.get("Authorization") || "")
      .replace(/^Bearer\s+/i, "")
      .trim();

    let authorized = false;
    let isAdminJwt = false;
    if (feedKey && (invokeHeader === feedKey || authBearer === feedKey)) {
      authorized = true;
    } else if (
      refreshKey &&
      (invokeHeader === refreshKey || authBearer === refreshKey)
    ) {
      authorized = true;
    } else if (authBearer && authBearer === serviceRoleKey) {
      authorized = true;
    } else if (authBearer.startsWith("eyJ")) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${authBearer}` } },
      });
      const {
        data: { user },
      } = await userClient.auth.getUser();
      if (user && (await isGpslAdminOrMod(userClient, user, ADMIN_EMAIL))) {
        authorized = true;
        isAdminJwt = true;
      }
    }

    if (!authorized) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    if (!botToken || !guildId) {
      return jsonResponse(
        {
          ok: false,
          reason: "discord_bot_not_configured",
          error: "DISCORD_BOT_TOKEN / DISCORD_GUILD_ID missing",
        },
        200
      );
    }

    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const action = String(body.action || "welcome_newcomers").trim();
    const discordUserId = String(body.discord_user_id || "").trim();
    // Allow force for admin JWT, service role, or invoke/feed key (cron/SQL kicks).
    const force =
      body.force === true &&
      (isAdminJwt ||
        authBearer === serviceRoleKey ||
        (!!feedKey &&
          (invokeHeader === feedKey || authBearer === feedKey)));
    const assignVisitor = body.assign_visitor !== false;
    const admin = createClient(supabaseUrl, serviceRoleKey);
    const intake = await resolveWelcomeIntake(admin);

    if (action === "diagnose_pending") {
      const humans = await fetchGuildHumans(botToken, guildId);
      const { data: sentRows } = await admin
        .from("gpsl_discord_welcome_sent")
        .select("discord_user_id, via, ok, sent_at, error");
      const sentMap = new Map(
        (sentRows || []).map(
          (r: {
            discord_user_id: string;
            via?: string;
            ok?: boolean;
            sent_at?: string;
            error?: string;
          }) => [String(r.discord_user_id), r]
        )
      );
      const { data: regRows } = await admin
        .from("gpsl_owner_registry")
        .select("discord_user_id, status")
        .not("discord_user_id", "is", null);
      const ownerMap = new Map(
        (regRows || [])
          .map((r: { discord_user_id: string | null; status?: string }) => [
            String(r.discord_user_id || "").trim(),
            String(r.status || ""),
          ])
          .filter((x: [string, string]) => x[0])
      );

      const newest = [...humans]
        .filter((h) => h.joined_at)
        .sort(
          (a, b) =>
            Date.parse(String(b.joined_at)) - Date.parse(String(a.joined_at))
        )
        .slice(0, 10)
        .map((h) => {
          const sent = sentMap.get(h.id);
          const regStatus = ownerMap.get(h.id);
          const roles = new Set(h.roles);
          return {
            discord_user_id: h.id,
            username: h.username || null,
            display_name: h.display_name || null,
            joined_at: h.joined_at,
            days_in_server:
              daysInGuild(h.joined_at) != null
                ? Math.floor(daysInGuild(h.joined_at) as number)
                : null,
            in_welcome_sent: !!sent,
            welcome_via: sent?.via || null,
            welcome_ok: sent?.ok ?? null,
            in_owner_registry: regStatus != null,
            registry_status: regStatus ?? null,
            has_visitor_role: !!(visitorRole && roles.has(visitorRole)),
            has_member_role: !!(memberRole && roles.has(memberRole)),
            has_owner_role: !!(ownerRole && roles.has(ownerRole)),
            would_be_pending: !sent && regStatus == null,
          };
        });

      const pendingCount = humans.filter(
        (h) => !sentMap.has(h.id) && !ownerMap.has(h.id)
      ).length;

      return jsonResponse({
        ok: true,
        action: "diagnose_pending",
        guild_humans: humans.length,
        welcome_sent_rows: sentMap.size,
        registry_discord_ids: ownerMap.size,
        pending_for_welcome_newcomers: pendingCount,
        newest_joiners: newest,
        great_hall_env: !!(
          Deno.env.get("DISCORD_GREAT_HALL_CHANNEL_ID") ||
          Deno.env.get("DISCORD_WELCOME_CHANNEL_ID")
        ),
      });
    }

    if (action === "resolve_great_hall") {
      const info = await listGreatHallCandidates(botToken, guildId);
      const hallish = info.text_channels.filter((c) => {
        const n = c.name.toLowerCase();
        return (
          n.includes("great") ||
          n.includes("hall") ||
          n.includes("welcome") ||
          n.includes("arrival")
        );
      });
      return jsonResponse({
        ok: true,
        action: "resolve_great_hall",
        resolved_id: info.resolved_id,
        from_env: info.from_env,
        hallish_channels: hallish,
        text_channels: info.text_channels,
        text_channel_count: info.text_channels.length,
        note: info.resolved_id
          ? "Resolved — set Edge secret DISCORD_GREAT_HALL_CHANNEL_ID to this id if from_env is null."
          : "No match — pick a text channel id from text_channels and set DISCORD_GREAT_HALL_CHANNEL_ID.",
      });
    }

    // Admin/cron: find by Discord username or display name, then DM + Great Hall
    // if not already successfully welcomed. Optional force re-send.
    if (action === "welcome_by_username") {
      const rawQuery = String(
        body.query || body.username || body.display_name || ""
      ).trim();
      const q = rawQuery.toLowerCase();
      if (!q) {
        return jsonResponse(
          { ok: false, error: "query / username required" },
          400
        );
      }

      const humans = await fetchGuildHumans(botToken, guildId);
      let hits = humans.filter((h) => {
        const u = String(h.username || "").toLowerCase();
        const d = String(h.display_name || "").toLowerCase();
        return u === q || d === q || u.includes(q) || d.includes(q);
      });

      // Guild member search (catches people list pagination / nick quirks)
      if (!hits.length) {
        const searchUrl = new URL(
          `https://discord.com/api/v10/guilds/${guildId}/members/search`
        );
        searchUrl.searchParams.set("query", rawQuery);
        searchUrl.searchParams.set("limit", "10");
        const searchRes = await fetch(searchUrl.toString(), {
          headers: {
            Authorization: `Bot ${botToken}`,
            "Content-Type": "application/json",
          },
        });
        if (searchRes.ok) {
          const batch = (await searchRes.json()) as Array<{
            nick?: string | null;
            joined_at?: string | null;
            user?: {
              id?: string;
              bot?: boolean;
              username?: string;
              global_name?: string | null;
            };
            roles?: string[];
          }>;
          for (const m of batch || []) {
            const id = m.user?.id ? String(m.user.id) : "";
            if (!id || m.user?.bot) continue;
            const username = m.user?.username
              ? String(m.user.username)
              : undefined;
            const display =
              (m.nick && String(m.nick).trim()) ||
              (m.user?.global_name && String(m.user.global_name).trim()) ||
              username;
            hits.push({
              id,
              roles: Array.isArray(m.roles) ? m.roles.map(String) : [],
              username,
              display_name: display,
              joined_at: m.joined_at || null,
            });
          }
        }
      }

      if (!hits.length) {
        return jsonResponse({
          ok: false,
          action: "welcome_by_username",
          error: "not_in_guild",
          query: rawQuery,
          guild_humans: humans.length,
          note: "No guild member matched that username/display name. They may have left.",
        });
      }

      // Prefer exact username match
      hits.sort((a, b) => {
        const au = String(a.username || "").toLowerCase() === q ? 0 : 1;
        const bu = String(b.username || "").toLowerCase() === q ? 0 : 1;
        return au - bu;
      });
      const target = hits[0];

      const { data: prior } = await admin
        .from("gpsl_discord_welcome_sent")
        .select(
          "discord_user_id, sent_at, ok, via, hall_message_id, dm_channel_id, error"
        )
        .eq("discord_user_id", target.id)
        .maybeSingle();

      const alreadyOk =
        !!prior?.ok &&
        (!!prior?.hall_message_id || !!prior?.dm_channel_id) &&
        body.force !== true;

      if (alreadyOk) {
        return jsonResponse({
          ok: true,
          action: "welcome_by_username",
          skipped: "already_sent",
          query: rawQuery,
          discord_user_id: target.id,
          username: target.username || null,
          display_name: target.display_name || null,
          prior,
        });
      }

      const one = await welcomeOneUser({
        admin,
        botToken,
        guildId,
        discordUserId: target.id,
        visitorRole,
        memberRole,
        ownerRole,
        assignVisitor: true,
        force: true,
        via: "welcome_by_username",
        audience: "visitor",
        packCtx: { audience: "visitor", ...intake },
      });

      return jsonResponse({
        ...one,
        action: "welcome_by_username",
        query: rawQuery,
        matched: hits.slice(0, 5).map((h) => ({
          discord_user_id: h.id,
          username: h.username || null,
          display_name: h.display_name || null,
          joined_at: h.joined_at,
        })),
      });
    }

    if (
      action === "seed_existing" ||
      action === "welcome_newcomers" ||
      action === "welcome_members"
    ) {
      const humans = await fetchGuildHumans(botToken, guildId);
      const humanIds = humans.map((h) => h.id);
      const { data: sentRows } = await admin
        .from("gpsl_discord_welcome_sent")
        .select("discord_user_id, sent_at");
      const sent = new Set(
        (sentRows || []).map((r: { discord_user_id: string }) =>
          String(r.discord_user_id)
        )
      );
      const sentAt = new Map(
        (sentRows || []).map(
          (r: { discord_user_id: string; sent_at?: string }) => [
            String(r.discord_user_id),
            r.sent_at ? String(r.sent_at) : "",
          ]
        )
      );

      const { data: regRows } = await admin
        .from("gpsl_owner_registry")
        .select("discord_user_id")
        .not("discord_user_id", "is", null);
      const owners = new Set(
        (regRows || [])
          .map((r: { discord_user_id: string | null }) =>
            String(r.discord_user_id || "").trim()
          )
          .filter(Boolean)
      );

      // One-shot: mark everyone already in the server as "sent" so cron only
      // DMs people who join after this. Does not send messages.
      if (action === "seed_existing") {
        const toSeed = humanIds.filter((id) => !sent.has(id));
        const now = new Date().toISOString();
        let seeded = 0;
        for (let i = 0; i < toSeed.length; i += 50) {
          const chunk = toSeed.slice(i, i + 50).map((id) => ({
            discord_user_id: id,
            sent_at: now,
            ok: true,
            via: "seed_existing",
            dm_channel_id: null,
            error: null,
            updated_at: now,
          }));
          const { error } = await admin
            .from("gpsl_discord_welcome_sent")
            .upsert(chunk, { onConflict: "discord_user_id" });
          if (error) {
            return jsonResponse({ error: error.message, seeded }, 500);
          }
          seeded += chunk.length;
        }
        return jsonResponse({
          ok: true,
          action: "seed_existing",
          guild_humans: humanIds.length,
          seeded,
          note: "Existing members marked; cron will only welcome future joiners.",
        });
      }

      // Members∩¬Owners + Visitors in server ≥7 days — backfill pack.
      if (action === "welcome_members") {
        if (!memberRole && !visitorRole) {
          return jsonResponse(
            {
              ok: false,
              reason: "roles_not_configured",
              error: "DISCORD_ROLE_MEMBER_ID / DISCORD_ROLE_VISITOR_ID missing",
            },
            200
          );
        }
        const limitRaw = Number(body.limit);
        const offsetRaw = Number(body.offset);
        const dryRun = body.dry_run === true || body.preview === true;
        // Dry run can list a larger set; live send stays batched.
        const limit = Math.min(
          Math.max(Number.isFinite(limitRaw) ? limitRaw : dryRun ? 100 : 12, 1),
          dryRun ? 500 : 25
        );
        const offset = Math.max(
          Number.isFinite(offsetRaw) ? Math.floor(offsetRaw) : 0,
          0
        );
        const onlyUnsent = body.only_unsent === true;
        const minVisitorDaysRaw = Number(body.min_visitor_days);
        const minVisitorDays = Number.isFinite(minVisitorDaysRaw)
          ? Math.max(minVisitorDaysRaw, 0)
          : 7;
        const includeVisitors = body.include_visitors !== false;
        const minJoinedDaysRaw = Number(body.min_joined_days);
        const minJoinedDays = Number.isFinite(minJoinedDaysRaw)
          ? Math.max(minJoinedDaysRaw, 0)
          : null;
        const excludeClubRaw = Number(body.exclude_club_within_days);
        const excludeClubWithinDays = Number.isFinite(excludeClubRaw)
          ? Math.max(excludeClubRaw, 0)
          : null;
        const dmOnly = body.dm_only === true;
        const clubCharge =
          excludeClubWithinDays != null
            ? await loadClubChargeByDiscord(admin)
            : null;
        let skippedOwnerRole = 0;
        let skippedRecentJoin = 0;
        let skippedClubCharge = 0;

        const targets: WelcomeTarget[] = [];
        for (const h of humans) {
          if (onlyUnsent && sent.has(h.id)) continue;
          const roles = new Set(h.roles);
          if (ownerRole && roles.has(ownerRole)) {
            skippedOwnerRole += 1;
            continue;
          }

          const isMember = !!(memberRole && roles.has(memberRole));
          const isVisitor =
            includeVisitors &&
            !!visitorRole &&
            roles.has(visitorRole) &&
            !isMember;
          if (!isMember && !isVisitor) continue;

          if (minJoinedDays != null) {
            const days = daysInGuild(h.joined_at);
            if (days == null || days < minJoinedDays) {
              skippedRecentJoin += 1;
              continue;
            }
          } else if (isVisitor) {
            const days = daysInGuild(h.joined_at);
            if (days == null || days < minVisitorDays) continue;
          }

          if (
            excludeClubWithinDays != null &&
            recentlyInCharge(clubCharge?.get(h.id), excludeClubWithinDays)
          ) {
            skippedClubCharge += 1;
            continue;
          }

          targets.push({
            ...h,
            audience: isMember ? "member" : "visitor",
            bucket: isMember ? "member_not_owner" : "visitor_week_plus",
          });
        }

        const filterNote =
          minJoinedDays != null || excludeClubWithinDays != null || dmOnly
            ? "Qualifying nudge — Members and Visitors in the server at least min_joined_days, not in charge of a club within exclude_club_within_days. DM only when dm_only."
            : null;

        const memberCount = targets.filter(
          (t) => t.bucket === "member_not_owner"
        ).length;
        const visitorCount = targets.filter(
          (t) => t.bucket === "visitor_week_plus"
        ).length;
        const batch = targets.slice(offset, offset + limit);

        // Preview only — no DMs, no Great Hall, no welcome_sent writes
        if (dryRun) {
          const memberSample =
            batch.find((t) => t.audience === "member")?.id ||
            "123456789012345678";
          const visitorSample =
            batch.find((t) => t.audience === "visitor")?.id ||
            "123456789012345678";
          return jsonResponse({
            ok: true,
            dry_run: true,
            action: "welcome_members",
            guild_humans: humans.length,
            member_not_owner: memberCount,
            visitors_week_plus: visitorCount,
            matching_total: targets.length,
            offset,
            would_send_this_batch: batch.length,
            remaining_after_batch: Math.max(
              targets.length - (offset + batch.length),
              0
            ),
            only_unsent: onlyUnsent,
            include_visitors: includeVisitors,
            min_visitor_days: minVisitorDays,
            min_joined_days: minJoinedDays,
            exclude_club_within_days: excludeClubWithinDays,
            dm_only: dmOnly,
            skipped_owner_role: skippedOwnerRole,
            skipped_recent_join: skippedRecentJoin,
            skipped_club_charge: skippedClubCharge,
            delivers_to: dmOnly
              ? ["discord_dm"]
              : ["discord_dm", "great_hall_channel"],
            recipients: batch.map((h) => ({
              discord_user_id: h.id,
              username: h.username || null,
              display_name: h.display_name || null,
              audience: h.audience,
              bucket: h.bucket,
              joined_at: h.joined_at || null,
              days_in_server:
                daysInGuild(h.joined_at) != null
                  ? Math.floor(daysInGuild(h.joined_at) as number)
                  : null,
              already_in_welcome_sent: sent.has(h.id),
              mention: `<@${h.id}>`,
            })),
            all_matching_ids: targets.map((h) => h.id),
            message_preview_member: welcomePackWithMention(memberSample, {
              audience: "member",
              ...intake,
            }),
            message_preview_visitor: welcomePackWithMention(visitorSample, {
              audience: "visitor",
              ...intake,
            }),
            intake_mode: intake.intakeMode,
            season_label: intake.seasonLabel,
            note: filterNote
              ? `Dry run — nothing sent. ${filterNote}`
              : "Dry run — nothing sent. Members (no Owner) + Visitors in server ≥ min_visitor_days.",
          });
        }

        const results: Record<string, unknown>[] = [];
        let welcomed = 0;
        let errors = 0;
        let skipped = 0;

        for (const h of batch) {
          const r = await welcomeOneUser({
            admin,
            botToken,
            guildId,
            discordUserId: h.id,
            visitorRole,
            memberRole,
            ownerRole,
            assignVisitor: false,
            force: true,
            via: "welcome_members",
            audience: h.audience,
            packCtx: { audience: h.audience, ...intake },
            dmOnly,
          });
          results.push(r);
          if (r.ok && !r.skipped) welcomed += 1;
          else if (r.skipped) skipped += 1;
          if (r.ok === false) errors += 1;
          await new Promise((res) => setTimeout(res, 400));
        }

        return jsonResponse({
          ok: true,
          action: "welcome_members",
          guild_humans: humans.length,
          member_not_owner: memberCount,
          visitors_week_plus: visitorCount,
          matching_total: targets.length,
          offset,
          processed: batch.length,
          welcomed,
          skipped,
          errors,
          remaining: Math.max(targets.length - (offset + batch.length), 0),
          only_unsent: onlyUnsent,
          include_visitors: includeVisitors,
          min_visitor_days: minVisitorDays,
          min_joined_days: minJoinedDays,
          exclude_club_within_days: excludeClubWithinDays,
          dm_only: dmOnly,
          skipped_owner_role: skippedOwnerRole,
          skipped_recent_join: skippedRecentJoin,
          skipped_club_charge: skippedClubCharge,
          note: filterNote
            ? `${filterNote} Next batch: pass offset += processed.`
            : "Members∩¬Owners + Visitors (≥7d by default). Next batch: pass offset += processed.",
          results: results.slice(0, 20),
        });
      }

      let presence: Record<string, unknown> = { ok: false, skipped: "not_run" };
      try {
        presence = await syncGuildPresenceNews(
          admin,
          humans,
          ownerRole,
          memberRole
        );
      } catch (err) {
        presence = {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      // Poll guild for people who never got the welcome pack (Supabase-only; no VPS).
      const limitRaw = Number(body.limit);
      const limit = Math.min(
        Math.max(Number.isFinite(limitRaw) ? limitRaw : 12, 1),
        25
      );

      // Never sent, or rejoined after last welcome (left + came back).
      const pendingHumans = humans.filter((h) => {
        if (owners.has(h.id)) return false;
        const prev = sentAt.get(h.id);
        if (!prev) return true;
        if (!h.joined_at) return false;
        const joinedMs = Date.parse(h.joined_at);
        const sentMs = Date.parse(prev);
        return (
          Number.isFinite(joinedMs) &&
          Number.isFinite(sentMs) &&
          joinedMs > sentMs
        );
      });
      const batch = pendingHumans.slice(0, limit);
      const results: Record<string, unknown>[] = [];
      let welcomed = 0;
      let errors = 0;
      let rejoins = 0;

      for (const h of batch) {
        const isRejoin = sent.has(h.id);
        if (isRejoin) rejoins += 1;
        const r = await welcomeOneUser({
          admin,
          botToken,
          guildId,
          discordUserId: h.id,
          visitorRole,
          memberRole,
          ownerRole,
          assignVisitor: true,
          force: isRejoin, // rejoin must bypass already_sent
          via: "welcome_newcomers",
          audience: "visitor",
          packCtx: { audience: "visitor", ...intake },
        });
        results.push(r);
        if (r.ok && !r.skipped) welcomed += 1;
        if (r.ok === false) errors += 1;
        await new Promise((res) => setTimeout(res, 400));
      }

      return jsonResponse({
        ok: true,
        action: "welcome_newcomers",
        presence,
        guild_humans: humanIds.length,
        pending: pendingHumans.length,
        rejoins,
        processed: batch.length,
        welcomed,
        errors,
        remaining: Math.max(pendingHumans.length - batch.length, 0),
        results: results.slice(0, 20),
      });
    }

    if (action === "member_left") {
      if (!discordUserId) {
        return jsonResponse({ error: "discord_user_id required" }, 400);
      }
      try {
        const left = await announceMemberLeft(admin, {
          id: discordUserId,
          display_name: body.display_name ? String(body.display_name) : null,
        });
        return jsonResponse({ ok: true, action, ...left });
      } catch (err) {
        return jsonResponse(
          {
            ok: false,
            action,
            error: err instanceof Error ? err.message : String(err),
          },
          500
        );
      }
    }

    if (action === "refresh_great_hall") {
      const dryRun = body.dry_run === true || body.preview === true;
      const viaFilter = String(body.via || "").trim();
      const limitRaw = Number(body.limit);
      const limit = Math.min(
        Math.max(Number.isFinite(limitRaw) ? limitRaw : 10, 1),
        25
      );
      const welcomeCtx: WelcomePackContext = {
        audience: body.audience === "member" ? "member" : "visitor",
        intakeMode: intake.intakeMode,
        seasonLabel: intake.seasonLabel,
      };

      let query = admin
        .from("gpsl_discord_welcome_sent")
        .select("discord_user_id, hall_channel_id, hall_message_id, sent_at, via")
        .not("hall_message_id", "is", null)
        .order("sent_at", { ascending: false })
        .limit(limit);
      if (viaFilter) query = query.eq("via", viaFilter);

      const { data: rows, error: listError } = await query;
      if (listError) {
        return jsonResponse({ ok: false, error: listError.message }, 500);
      }

      const posts = (rows || []) as Array<{
        discord_user_id?: string;
        hall_channel_id?: string | null;
        hall_message_id?: string | null;
        sent_at?: string | null;
        via?: string | null;
      }>;

      if (dryRun) {
        return jsonResponse({
          ok: true,
          dry_run: true,
          action: "refresh_great_hall",
          via: viaFilter || "any",
          listed: posts.length,
          posts: posts.map((row) => ({
            discord_user_id: row.discord_user_id || null,
            hall_channel_id: row.hall_channel_id || null,
            hall_message_id: row.hall_message_id || null,
            sent_at: row.sent_at || null,
            via: row.via || null,
          })),
          note: "Dry run — Great Hall posts not edited.",
        });
      }

      let hallChannel = "";
      try {
        hallChannel = (await resolveGreatHallChannelId(botToken, guildId)) || "";
      } catch {
        hallChannel = "";
      }

      let updated = 0;
      let errors = 0;
      const results: Record<string, unknown>[] = [];
      for (const row of posts) {
        const messageId = String(row.hall_message_id || "").trim();
        const channelId = String(row.hall_channel_id || hallChannel || "").trim();
        const discordUserIdRow = String(row.discord_user_id || "").trim();
        if (!messageId || !channelId || !discordUserIdRow) {
          errors += 1;
          results.push({
            discord_user_id: discordUserIdRow || null,
            ok: false,
            error: "missing_channel_or_message",
          });
          continue;
        }
        let edited = await editWelcomeMessage(
          botToken,
          channelId,
          messageId,
          discordUserIdRow,
          welcomeCtx
        );
        // Discord caps edits on messages older than 1 hour — delete + repost instead.
        const editBlocked =
          !edited.ok &&
          /30046|older than 1 hour|Maximum number of edits/i.test(
            String(edited.error || "")
          );
        if (editBlocked) {
          await discordApi(
            botToken,
            `/channels/${channelId}/messages/${messageId}`,
            { method: "DELETE" }
          );
          await new Promise((res) => setTimeout(res, 600));
          const posted = await sendWelcomeChannel(
            botToken,
            guildId,
            discordUserIdRow,
            channelId,
            welcomeCtx
          );
          if (posted.ok && posted.message_id) {
            edited = { ok: true };
            await admin
              .from("gpsl_discord_welcome_sent")
              .update({
                hall_channel_id: posted.channel_id || channelId,
                hall_message_id: posted.message_id,
                updated_at: new Date().toISOString(),
              })
              .eq("discord_user_id", discordUserIdRow);
            updated += 1;
            results.push({
              discord_user_id: discordUserIdRow,
              ok: true,
              replaced: true,
              hall_message_id: posted.message_id,
            });
            await new Promise((res) => setTimeout(res, 800));
            continue;
          }
          edited = {
            ok: false,
            error: posted.error || "replace_failed",
          };
        }
        if (!edited.ok) {
          errors += 1;
          results.push({
            discord_user_id: discordUserIdRow,
            ok: false,
            error: edited.error || "edit_failed",
          });
        } else {
          updated += 1;
          await admin
            .from("gpsl_discord_welcome_sent")
            .update({ updated_at: new Date().toISOString() })
            .eq("discord_user_id", discordUserIdRow);
          results.push({
            discord_user_id: discordUserIdRow,
            ok: true,
            hall_message_id: messageId,
          });
        }
        await new Promise((res) => setTimeout(res, 800));
      }

      return jsonResponse({
        ok: true,
        action: "refresh_great_hall",
        via: viaFilter || "any",
        processed: posts.length,
        updated,
        errors,
        note: "Great Hall posts rewritten with the current welcome pack. DMs unchanged.",
        results,
      });
    }

    if (action === "remove_great_hall") {
      const dryRun = body.dry_run === true || body.preview === true;
      const via = String(body.via || "welcome_members").trim() || "welcome_members";
      const hoursRaw = Number(body.within_hours);
      const withinHours = Number.isFinite(hoursRaw)
        ? Math.min(Math.max(hoursRaw, 1), 24 * 30)
        : 72;
      const since = new Date(Date.now() - withinHours * 60 * 60 * 1000).toISOString();
      const limitRaw = Number(body.limit);
      const limit = Math.min(
        Math.max(Number.isFinite(limitRaw) ? limitRaw : dryRun ? 100 : 15, 1),
        dryRun ? 200 : 25
      );

      const base = () =>
        admin
          .from("gpsl_discord_welcome_sent")
          .select("discord_user_id, hall_channel_id, hall_message_id, sent_at, via")
          .eq("via", via)
          .not("hall_message_id", "is", null)
          .gte("sent_at", since);

      const { count: matching } = await admin
        .from("gpsl_discord_welcome_sent")
        .select("discord_user_id", { count: "exact", head: true })
        .eq("via", via)
        .not("hall_message_id", "is", null)
        .gte("sent_at", since);

      const { data: rows, error: listError } = await base()
        .order("sent_at", { ascending: true })
        .limit(limit);
      if (listError) {
        return jsonResponse({ ok: false, error: listError.message }, 500);
      }

      const posts = (rows || []) as Array<{
        discord_user_id?: string;
        hall_channel_id?: string | null;
        hall_message_id?: string | null;
        sent_at?: string | null;
        via?: string | null;
      }>;

      if (dryRun) {
        return jsonResponse({
          ok: true,
          dry_run: true,
          action: "remove_great_hall",
          via,
          within_hours: withinHours,
          since,
          matching: matching ?? posts.length,
          listed: posts.length,
          posts: posts.map((row) => ({
            discord_user_id: row.discord_user_id || null,
            hall_channel_id: row.hall_channel_id || null,
            hall_message_id: row.hall_message_id || null,
            sent_at: row.sent_at || null,
          })),
          note: "Dry run — Great Hall posts not deleted. DMs are left as they are.",
        });
      }

      let hallChannel = "";
      try {
        hallChannel = (await resolveGreatHallChannelId(botToken, guildId)) || "";
      } catch {
        hallChannel = "";
      }

      let deleted = 0;
      let missing = 0;
      let errors = 0;
      const results: Record<string, unknown>[] = [];
      for (const row of posts) {
        const messageId = String(row.hall_message_id || "").trim();
        const channelId = String(row.hall_channel_id || hallChannel || "").trim();
        const discordUserIdRow = String(row.discord_user_id || "").trim();
        if (!messageId || !channelId || !discordUserIdRow) {
          errors += 1;
          results.push({
            discord_user_id: discordUserIdRow || null,
            ok: false,
            error: "missing_channel_or_message",
          });
          continue;
        }
        const del = await discordApi(
          botToken,
          `/channels/${channelId}/messages/${messageId}`,
          { method: "DELETE" }
        );
        const gone = del.ok || del.status === 404;
        if (!gone) {
          errors += 1;
          results.push({
            discord_user_id: discordUserIdRow,
            ok: false,
            status: del.status,
            error: del.text.slice(0, 160),
          });
        } else {
          if (del.status === 404) missing += 1;
          else deleted += 1;
          await admin
            .from("gpsl_discord_welcome_sent")
            .update({
              hall_channel_id: null,
              hall_message_id: null,
              updated_at: new Date().toISOString(),
            })
            .eq("discord_user_id", discordUserIdRow);
          results.push({
            discord_user_id: discordUserIdRow,
            ok: true,
            already_gone: del.status === 404,
          });
        }
        await new Promise((res) => setTimeout(res, 400));
      }

      const remaining = Math.max((matching ?? posts.length) - deleted - missing, 0);
      return jsonResponse({
        ok: true,
        action: "remove_great_hall",
        via,
        within_hours: withinHours,
        since,
        matching: matching ?? posts.length,
        processed: posts.length,
        deleted,
        already_gone: missing,
        errors,
        remaining,
        note: "Great Hall copies removed. Direct messages are left in place.",
        results: results.slice(0, 20),
      });
    }

    if (action !== "welcome_one" && action !== "on_join") {
      return jsonResponse(
        {
          error:
            "Unknown action — use welcome_newcomers, welcome_members, refresh_great_hall, remove_great_hall, diagnose_pending, resolve_great_hall, welcome_by_username, on_join, or welcome_one",
        },
        400
      );
    }

    if (!discordUserId) {
      return jsonResponse({ error: "discord_user_id required" }, 400);
    }

    let joinNews: Record<string, unknown> | null = null;
    if (action === "on_join") {
      try {
        joinNews = await announceVisitorJoin(admin, {
          id: discordUserId,
          display_name: body.display_name ? String(body.display_name) : null,
          joined_at: body.joined_at ? String(body.joined_at) : null,
        });
      } catch (err) {
        joinNews = {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    const oneAudience: WelcomePackAudience =
      action === "welcome_members" ? "member" : "visitor";
    const one = await welcomeOneUser({
      admin,
      botToken,
      guildId,
      discordUserId,
      visitorRole,
      memberRole,
      ownerRole,
      assignVisitor,
      force,
      via: action,
      audience: oneAudience,
      packCtx: { audience: oneAudience, ...intake },
    });

    return jsonResponse({
      ...one,
      join_news: joinNews,
      action,
      content_preview:
        welcomePackBody({
          audience: oneAudience,
          ...intake,
        }).slice(0, 160) + "…",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: message }, 500);
  }
});
