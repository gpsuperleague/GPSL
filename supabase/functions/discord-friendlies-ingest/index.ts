import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const DISCORD_API = "https://discord.com/api/v10";
const GPSL_ADMIN_EMAIL = "rotavator66@outlook.com";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-discord-friendlies-key",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type DiscordUser = {
  id: string;
  username?: string;
  global_name?: string | null;
  discriminator?: string;
  bot?: boolean;
};

type DiscordMember = {
  user?: DiscordUser;
  nick?: string | null;
};

type DiscordMessage = {
  id: string;
  content?: string;
  timestamp?: string;
  author?: DiscordUser;
  member?: DiscordMember;
};

function cleanContent(raw: string): string {
  return String(raw || "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[\u2013\u2014\u2212\u2010\u2011]/g, "-")
    .trim();
}

/** A) JUB 2 - 2 BEN  or  B) ROS 2 - JUB 3 */
function scorelineLooksValid(content: string): boolean {
  const c = cleanContent(content);
  return (
    /^[A-Za-z0-9]{2,8}\s+\d{1,2}\s*-\s*\d{1,2}\s+[A-Za-z0-9]{2,8}$/.test(c) ||
    /^[A-Za-z0-9]{2,8}\s+\d{1,2}\s*-\s*[A-Za-z0-9]{2,8}\s+\d{1,2}$/.test(c)
  );
}

/** Club↔club or member↔club after mention expand (tags up to 32). */
function anyFriendlyScorelineLooksValid(content: string): boolean {
  const c = cleanContent(content);
  const tok = "[A-Za-z0-9._-]{2,32}";
  return (
    new RegExp(`^${tok}\\s+\\d{1,2}\\s*-\\s*\\d{1,2}\\s+${tok}$`).test(c) ||
    new RegExp(`^${tok}\\s+\\d{1,2}\\s*-\\s*${tok}\\s+\\d{1,2}$`).test(c)
  );
}

function expandFriendliesMentions(
  content: string,
  byDiscordMember: Map<string, { owner_id: string; tag: string }>
): string {
  return content.replace(/<@!?(\d{5,})>/g, (full, id: string) => {
    const hit = byDiscordMember.get(String(id));
    return hit?.tag || full;
  });
}

type ParsedSides = {
  left: string;
  right: string;
  scoreLeft: number;
  scoreRight: number;
};

function parseFriendlySides(content: string): ParsedSides | null {
  const c = cleanContent(content);
  const a = c.match(
    /^([A-Za-z0-9._-]{2,32})\s+(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z0-9._-]{2,32})$/i
  );
  if (a) {
    return {
      left: a[1],
      scoreLeft: Number(a[2]),
      scoreRight: Number(a[3]),
      right: a[4],
    };
  }
  const b = c.match(
    /^([A-Za-z0-9._-]{2,32})\s+(\d{1,2})\s*-\s*([A-Za-z0-9._-]{2,32})\s+(\d{1,2})$/i
  );
  if (b) {
    return {
      left: b[1],
      scoreLeft: Number(b[2]),
      right: b[3],
      scoreRight: Number(b[4]),
    };
  }
  return null;
}

function usernameTag(u: DiscordUser | undefined): string {
  if (!u?.username) return "";
  if (u.discriminator && u.discriminator !== "0") {
    return `${u.username}#${u.discriminator}`;
  }
  return u.username;
}

/**
 * Map Discord identity → club.
 * Registry tags are usually plain ("croroshi"); nicks are often decorated
 * ("croroshi - Marseille | MAR"). Match exact, then "| CODE", then tag prefix.
 */
function matchClubByTags(
  byTag: Map<string, string>,
  clubShorts: Set<string>,
  keys: string[]
): string | null {
  for (const key of keys) {
    const k = key.trim().toLowerCase();
    if (!k) continue;
    const club = byTag.get(k);
    if (club) return club;
  }

  for (const key of keys) {
    const pipe = String(key || "").match(/\|\s*([A-Za-z0-9]{2,8})\s*$/i);
    if (pipe) {
      const code = pipe[1].toUpperCase();
      if (clubShorts.has(code)) return code;
    }
    // "Wortho - PSG" / "Nick - JUB" (club code after dash, no pipe)
    const dashCode = String(key || "").match(
      /\s[-–—]\s+([A-Za-z0-9]{2,8})\s*$/i
    );
    if (dashCode) {
      const code = dashCode[1].toUpperCase();
      if (clubShorts.has(code)) return code;
    }
  }

  for (const key of keys) {
    const k = key.trim().toLowerCase();
    if (!k) continue;
    const head = k.split(/\s+-\s+/)[0]?.trim();
    if (head) {
      const byHead = byTag.get(head);
      if (byHead) return byHead;
    }
    for (const [tag, club] of byTag) {
      if (tag.length < 2) continue;
      if (
        k === tag ||
        k.startsWith(`${tag} `) ||
        k.startsWith(`${tag}-`) ||
        k.startsWith(`${tag} -`)
      ) {
        return club;
      }
    }
  }

  return null;
}

async function fetchChannelMessages(
  botToken: string,
  channelId: string,
  limit = 40,
  afterMessageId?: string | null
): Promise<DiscordMessage[]> {
  const url = new URL(`${DISCORD_API}/channels/${channelId}/messages`);
  url.searchParams.set("limit", String(Math.max(1, Math.min(limit, 100))));
  if (afterMessageId) {
    url.searchParams.set("after", afterMessageId);
  }

  const res = await fetch(url, {
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
    },
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(
      `Discord channel messages ${res.status}: ${text.slice(0, 300)}`
    );
  }

  const batch = (await res.json()) as DiscordMessage[];
  return Array.isArray(batch) ? batch : [];
}

function maxSnowflake(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b || null;
  if (!b) return a;
  try {
    return BigInt(a) >= BigInt(b) ? a : b;
  } catch {
    return a > b ? a : b;
  }
}

async function fetchGuildMember(
  botToken: string,
  guildId: string,
  userId: string
): Promise<DiscordMember | null> {
  const res = await fetch(
    `${DISCORD_API}/guilds/${guildId}/members/${userId}`,
    {
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
    }
  );
  if (!res.ok) return null;
  return (await res.json()) as DiscordMember;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function asIdList(value: unknown, fallback?: string): string[] {
  const out: string[] = [];
  if (Array.isArray(value)) {
    for (const v of value) {
      const id = String(v || "").trim();
      if (id) out.push(id);
    }
  } else if (typeof value === "string" && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        for (const v of parsed) {
          const id = String(v || "").trim();
          if (id) out.push(id);
        }
      }
    } catch {
      out.push(value.trim());
    }
  }
  if (fallback) out.push(fallback);
  return [...new Set(out)];
}

async function addReaction(
  botToken: string,
  channelId: string,
  messageId: string,
  emoji: string
) {
  const encoded = encodeURIComponent(emoji);
  const url =
    `${DISCORD_API}/channels/${channelId}/messages/${messageId}/reactions/${encoded}/@me`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Length": "0",
        },
      });
      if (res.status === 204 || res.status === 200) return;
      if (res.status === 429) {
        const retry = Number(res.headers.get("retry-after") || "1");
        await sleep(Math.max(300, retry * 1000));
        continue;
      }
      // Already reacted / unknown — stop retrying
      return;
    } catch {
      await sleep(300);
    }
  }
}

async function removeReaction(
  botToken: string,
  channelId: string,
  messageId: string,
  emoji: string
) {
  const encoded = encodeURIComponent(emoji);
  const url =
    `${DISCORD_API}/channels/${channelId}/messages/${messageId}/reactions/${encoded}/@me`;
  try {
    await fetch(url, {
      method: "DELETE",
      headers: { Authorization: `Bot ${botToken}` },
    });
  } catch {
    /* the tick is what matters if the waiting mark stays */
  }
}

async function reactMany(
  botToken: string,
  channelId: string,
  messageIds: string[],
  emoji: string
) {
  for (const id of messageIds) {
    if (!id) continue;
    await addReaction(botToken, channelId, id, emoji);
    await sleep(250);
  }
}

type MemberHit = { owner_id: string; tag: string };

async function buildOwnerTagMap(
  adminClient: ReturnType<typeof createClient>
): Promise<{
  byTag: Map<string, string>;
  byDiscordId: Map<string, string>;
  clubShorts: Set<string>;
  memberByTag: Map<string, MemberHit>;
  memberByDiscordId: Map<string, MemberHit>;
}> {
  const byTag = new Map<string, string>();
  const byDiscordId = new Map<string, string>();
  const clubShorts = new Set<string>();
  const memberByTag = new Map<string, MemberHit>();
  const memberByDiscordId = new Map<string, MemberHit>();

  const { data: clubRows } = await adminClient
    .from("Clubs")
    .select("ShortName, owner, owner_id");

  const { data: registryRows } = await adminClient
    .from("gpsl_owner_registry")
    .select("owner_id, owner_tag, discord_user_id");

  const clubByOwner = new Map<string, string>();
  for (const row of clubRows || []) {
    const short = String(row.ShortName || "")
      .trim()
      .toUpperCase();
    if (!short) continue;
    clubShorts.add(short);
    if (row.owner_id) clubByOwner.set(String(row.owner_id), short);

    const tag = String(row.owner || "")
      .trim()
      .toLowerCase();
    if (tag) byTag.set(tag, short);
  }

  const tagCounts = new Map<string, number>();
  for (const row of registryRows || []) {
    const tag = String(row.owner_tag || "").trim().toLowerCase();
    if (!tag || !row.owner_id) continue;
    tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
  }

  for (const row of registryRows || []) {
    if (!row.owner_id) continue;
    const ownerId = String(row.owner_id);
    const club = clubByOwner.get(ownerId);
    const tagRaw = String(row.owner_tag || "").trim();
    const tagKey = tagRaw.toLowerCase();
    const discordId = String(row.discord_user_id || "").trim();

    if (club) {
      if (tagKey) byTag.set(tagKey, club);
      if (discordId) byDiscordId.set(discordId, club);
      continue;
    }

    // Clubless GPSL accounts — members friendlies opponents / reporters
    if (tagRaw && tagCounts.get(tagKey) === 1) {
      const hit = { owner_id: ownerId, tag: tagRaw };
      memberByTag.set(tagKey, hit);
      if (discordId) memberByDiscordId.set(discordId, hit);
    }
  }

  return { byTag, byDiscordId, clubShorts, memberByTag, memberByDiscordId };
}

function resolveMemberToken(
  token: string,
  clubShorts: Set<string>,
  memberByTag: Map<string, MemberHit>
): MemberHit | null {
  const raw = String(token || "").trim();
  if (!raw) return null;
  if (clubShorts.has(raw.toUpperCase())) return null;
  return memberByTag.get(raw.toLowerCase()) || null;
}

function authorized(
  req: Request,
  serviceRoleKey: string,
  invokeKey: string | undefined
): boolean {
  const auth = req.headers.get("Authorization") || "";
  const bearer = auth.replace(/^Bearer\s+/i, "").trim();
  if (bearer && bearer === serviceRoleKey) return true;

  const headerKey =
    req.headers.get("x-discord-friendlies-key") ||
    req.headers.get("x-discord-feed-key") ||
    "";
  if (invokeKey && (bearer === invokeKey || headerKey === invokeKey)) {
    return true;
  }

  return false;
}

type OwnerHit = { owner_id: string; tag: string };

function foldChannelName(raw: string): string {
  let out = "";
  for (const ch of raw) {
    const cp = ch.codePointAt(0)!;
    const blocks: Array<[number, number, number]> = [
      [0x1d400, 0x1d419, 65],
      [0x1d41a, 0x1d433, 97],
      [0x1d434, 0x1d44d, 65],
      [0x1d44e, 0x1d467, 97],
      [0x1d468, 0x1d481, 65],
      [0x1d482, 0x1d49b, 97],
      [0x1d5d4, 0x1d5ed, 65],
      [0x1d5ee, 0x1d607, 97],
      [0x1d63c, 0x1d655, 65],
      [0x1d656, 0x1d66f, 97],
    ];
    let mapped = false;
    for (const [lo, hi, base] of blocks) {
      if (cp >= lo && cp <= hi) {
        out += String.fromCharCode(base + (cp - lo));
        mapped = true;
        break;
      }
    }
    if (!mapped) out += ch;
  }
  return out.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function qualifyingScorelineLooksValid(content: string): boolean {
  const c = cleanContent(content);
  // Owner tags can include _ and . (Flip_Klopps, mirec.official).
  // A Discord nick after the tag (" - Barcelona | BAR") is display text, not part of the tag.
  const token = "[A-Za-z0-9._]{2,32}";
  const nick = "(?:\\s+-\\s+[^|]+\\|\\s*[A-Za-z0-9]{2,8})?";
  return (
    new RegExp(`^@?${token}${nick}\\s+\\d{1,2}\\s*-\\s*\\d{1,2}\\s+@?${token}${nick}$`).test(c) ||
    new RegExp(`^@?${token}${nick}\\s+\\d{1,2}\\s*-\\s*@?${token}${nick}\\s+\\d{1,2}$`).test(c)
  );
}

/** <@id> written in the scoreline is that owner's tag, when the id is linked. */
function expandQualifyingMentions(
  content: string,
  byDiscord: Map<string, OwnerHit>
): string {
  return content.replace(/<@!?(\d{5,})>/g, (full, id: string) => {
    const hit = byDiscord.get(String(id));
    return hit?.tag || full;
  });
}

async function resolveQualifyingFriendliesChannelId(
  botToken: string,
  guildId: string
): Promise<string | null> {
  const fromEnv = (Deno.env.get("DISCORD_QUALIFYING_FRIENDLIES_CHANNEL_ID") || "").trim();
  if (fromEnv) return fromEnv;
  const res = await fetch(`${DISCORD_API}/guilds/${guildId}/channels`, {
    headers: { Authorization: `Bot ${botToken}` },
  });
  if (!res.ok) return null;
  const channels = (await res.json()) as Array<{ id?: string; name?: string; type?: number }>;
  const hit = channels.find((c) => {
    if (!c.id || !c.name || (c.type !== 0 && c.type !== 5)) return false;
    const name = foldChannelName(c.name);
    return name.includes("qualifying") && name.includes("friendl");
  });
  return hit?.id ? String(hit.id) : null;
}

async function resolveQualifyingVideosChannelId(
  botToken: string,
  guildId: string
): Promise<string | null> {
  const fromEnv = (Deno.env.get("DISCORD_QUALIFYING_VIDEOS_CHANNEL_ID") || "").trim();
  if (fromEnv) return fromEnv;
  const res = await fetch(`${DISCORD_API}/guilds/${guildId}/channels`, {
    headers: { Authorization: `Bot ${botToken}` },
  });
  if (!res.ok) return null;
  const channels = (await res.json()) as Array<{ id?: string; name?: string; type?: number }>;
  const hit = channels.find((c) => {
    if (!c.id || !c.name || (c.type !== 0 && c.type !== 5)) return false;
    const name = foldChannelName(c.name);
    return name.includes("qualifying") && name.includes("video") && !name.includes("friendl");
  });
  return hit?.id ? String(hit.id) : null;
}

function parseQualifyingVideoLink(content: string): { code: string; url: string } | null {
  const match = String(content || "").match(
    /\[(QUAL-[A-Fa-f0-9]{8}-\d+)\]+\(\s*(https:\/\/[^)\s]+)\s*\)/i
  );
  if (!match) return null;
  return { code: match[1].toUpperCase(), url: match[2] };
}

function qualifyingVideoAttempt(content: string): boolean {
  return /QUAL-[A-Fa-f0-9]{8}-\d+/i.test(content) && /https?:\/\//i.test(content);
}

async function buildQualifyingOwnerIndex(
  adminClient: ReturnType<typeof createClient>
): Promise<{ byDiscord: Map<string, OwnerHit>; byTag: Map<string, OwnerHit> }> {
  const byDiscord = new Map<string, OwnerHit>();
  const byTag = new Map<string, OwnerHit>();
  const { data } = await adminClient
    .from("gpsl_owner_registry")
    .select("owner_id, owner_tag, discord_user_id");
  const counts = new Map<string, number>();
  for (const row of data || []) {
    const tag = String(row.owner_tag || "").trim().toLowerCase();
    if (!tag || !row.owner_id) continue;
    counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  for (const row of data || []) {
    const tag = String(row.owner_tag || "").trim();
    const key = tag.toLowerCase();
    if (!tag || !row.owner_id || counts.get(key) !== 1) continue;
    const hit = { owner_id: String(row.owner_id), tag };
    byTag.set(key, hit);
    const discordId = String(row.discord_user_id || "").trim();
    if (discordId) byDiscord.set(discordId, hit);
  }
  return { byDiscord, byTag };
}

function matchQualifyingOwner(
  byTag: Map<string, OwnerHit>,
  byDiscord: Map<string, OwnerHit>,
  discordId: string,
  keys: string[]
): OwnerHit | null {
  const byId = byDiscord.get(discordId);
  if (byId) return byId;
  for (const key of keys) {
    const hit = byTag.get(key.trim().toLowerCase());
    if (hit) return hit;
  }
  for (const key of keys) {
    const k = key.trim().toLowerCase();
    if (!k) continue;
    const head = k.split(/\s+-\s+/)[0]?.trim();
    if (head && byTag.get(head)) return byTag.get(head)!;
    for (const [tag, hit] of byTag) {
      if (tag.length < 2) continue;
      if (
        k === tag ||
        k.startsWith(`${tag} `) ||
        k.startsWith(`${tag}-`) ||
        k.startsWith(`${tag} -`)
      ) {
        return hit;
      }
    }
  }
  return null;
}

async function scanQualifyingFriendlies(
  adminClient: ReturnType<typeof createClient>,
  botToken: string,
  guildId: string,
  forceRescan: boolean
): Promise<Record<string, unknown>> {
  const channelId = await resolveQualifyingFriendliesChannelId(botToken, guildId);
  if (!channelId) {
    return { ok: false, error: "Qualifying friendlies channel not found" };
  }

  const { byDiscord, byTag } = await buildQualifyingOwnerIndex(adminClient);
  const { data: settingsRow } = await adminClient
    .from("gpsl_qualifying_settings")
    .select("last_ingested_message_id")
    .eq("id", 1)
    .maybeSingle();
  const lastIngestedId = forceRescan
    ? null
    : ((settingsRow?.last_ingested_message_id as string | null) || null);
  const messages = await fetchChannelMessages(
    botToken,
    channelId,
    40,
    lastIngestedId
  );
  const ordered = lastIngestedId ? [...messages] : [...messages].reverse();

  let watermarkTo = lastIngestedId;
  let stopWatermark = false;
  let scanned = 0;
  let matched = 0;
  let pending = 0;
  let ignored = 0;
  let duplicates = 0;
  let errors = 0;
  const memberCache = new Map<string, DiscordMember | null>();

  for (const msg of ordered) {
    if (!msg?.id) continue;
    const bumpWatermark = () => {
      if (!stopWatermark) watermarkTo = maxSnowflake(watermarkTo, msg.id);
    };
    if (!msg.author || msg.author.bot) {
      bumpWatermark();
      continue;
    }
    const content = expandQualifyingMentions(
      cleanContent(String(msg.content || "")),
      byDiscord
    );
    if (!content || !qualifyingScorelineLooksValid(content)) {
      if (content && /<@!?\d{5,}>/.test(content) && /\d/.test(content)) {
        await addReaction(botToken, channelId, msg.id, "❌");
      }
      bumpWatermark();
      continue;
    }
    scanned += 1;
    if (!memberCache.has(msg.author.id)) {
      memberCache.set(
        msg.author.id,
        msg.member || (await fetchGuildMember(botToken, guildId, msg.author.id))
      );
    }
    const member = memberCache.get(msg.author.id) || null;
    const keys = [
      member?.nick || "",
      msg.author.global_name || "",
      usernameTag(msg.author),
      msg.author.username || "",
    ];
    const owner = matchQualifyingOwner(byTag, byDiscord, String(msg.author.id), keys);
    if (!owner) {
      ignored += 1;
      await addReaction(botToken, channelId, msg.id, "❌");
      bumpWatermark();
      continue;
    }

    const { data, error } = await adminClient.rpc("qualifying_friendlies_ingest_post", {
      p_discord_message_id: msg.id,
      p_discord_user_id: msg.author.id,
      p_reporter_owner_id: owner.owner_id,
      p_content: content,
      p_posted_at: msg.timestamp || new Date().toISOString(),
    });
    if (error) {
      errors += 1;
      stopWatermark = true;
      await addReaction(botToken, channelId, msg.id, "❌");
      continue;
    }
    const status = String((data as { status?: string } | null)?.status || "");
    if (status === "matched") {
      matched += 1;
      const ids = asIdList(
        (data as { discord_message_ids?: unknown }).discord_message_ids,
        msg.id
      );
      await reactMany(botToken, channelId, ids, "✅");
      for (const id of ids) {
        await removeReaction(botToken, channelId, id, "⏳");
      }
    } else if (status === "pending") {
      pending += 1;
      await addReaction(botToken, channelId, msg.id, "⏳");
    } else if (status === "duplicate") {
      duplicates += 1;
    } else {
      ignored += 1;
      await addReaction(botToken, channelId, msg.id, "❌");
    }
    bumpWatermark();
  }

  if (!forceRescan && watermarkTo && watermarkTo !== lastIngestedId) {
    await adminClient
      .from("gpsl_qualifying_settings")
      .update({ last_ingested_message_id: watermarkTo })
      .eq("id", 1);
  }

  return {
    ok: errors === 0,
    channel_id: channelId,
    scanned,
    matched,
    pending,
    ignored,
    duplicates,
    errors,
  };
}

async function scanQualifyingVideos(
  adminClient: ReturnType<typeof createClient>,
  botToken: string,
  guildId: string,
  forceRescan: boolean
): Promise<Record<string, unknown>> {
  const channelId = await resolveQualifyingVideosChannelId(botToken, guildId);
  if (!channelId) {
    return { ok: false, error: "Qualifying videos channel not found" };
  }

  const { data: settingsRow } = await adminClient
    .from("gpsl_qualifying_settings")
    .select("last_video_message_id")
    .eq("id", 1)
    .maybeSingle();
  const lastIngestedId = forceRescan
    ? null
    : ((settingsRow?.last_video_message_id as string | null) || null);
  const messages = await fetchChannelMessages(botToken, channelId, 40, lastIngestedId);
  const ordered = lastIngestedId ? [...messages] : [...messages].reverse();

  let watermarkTo = lastIngestedId;
  let stopWatermark = false;
  let scanned = 0;
  let accepted = 0;
  let ignored = 0;
  let duplicates = 0;
  let errors = 0;

  for (const msg of ordered) {
    if (!msg?.id) continue;
    const bumpWatermark = () => {
      if (!stopWatermark) watermarkTo = maxSnowflake(watermarkTo, msg.id);
    };
    if (!msg.author || msg.author.bot) {
      bumpWatermark();
      continue;
    }
    const content = cleanContent(String(msg.content || ""));
    const link = parseQualifyingVideoLink(content);
    if (!link) {
      if (content && qualifyingVideoAttempt(content)) {
        ignored += 1;
        await addReaction(botToken, channelId, msg.id, "❌");
      }
      bumpWatermark();
      continue;
    }

    scanned += 1;
    const { data, error } = await adminClient.rpc("qualifying_videos_ingest_post", {
      p_discord_message_id: msg.id,
      p_discord_user_id: msg.author.id,
      p_upload_code: link.code,
      p_video_url: link.url,
      p_posted_at: msg.timestamp || new Date().toISOString(),
    });
    if (error) {
      errors += 1;
      stopWatermark = true;
      await addReaction(botToken, channelId, msg.id, "❌");
      continue;
    }
    const status = String((data as { status?: string } | null)?.status || "");
    if (status === "accepted") {
      accepted += 1;
      await addReaction(botToken, channelId, msg.id, "✅");
    } else if (status === "duplicate") {
      duplicates += 1;
    } else {
      ignored += 1;
      await addReaction(botToken, channelId, msg.id, "❌");
    }
    bumpWatermark();
  }

  if (!forceRescan && watermarkTo && watermarkTo !== lastIngestedId) {
    await adminClient
      .from("gpsl_qualifying_settings")
      .update({ last_video_message_id: watermarkTo })
      .eq("id", 1);
  }

  return {
    ok: errors === 0,
    channel_id: channelId,
    scanned,
    accepted,
    ignored,
    duplicates,
    errors,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
    const guildId = Deno.env.get("DISCORD_GUILD_ID");
    const channelId = Deno.env.get("DISCORD_FRIENDLIES_CHANNEL_ID");
    const invokeKey =
      Deno.env.get("DISCORD_FRIENDLIES_INVOKE_KEY") ||
      Deno.env.get("DISCORD_FEED_INVOKE_KEY");

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }

    const authHeader = req.headers.get("Authorization") || "";
    let allow = authorized(req, serviceRoleKey, invokeKey);

    if (!allow && authHeader) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const {
        data: { user },
      } = await userClient.auth.getUser();
      if (user) {
        const { data: staffFlag, error: staffErr } = await userClient.rpc(
          "is_gpsl_admin_or_mod"
        );
        if (!staffErr && staffFlag === true) allow = true;
        if (!allow) {
          const { data: adminFlag, error: adminErr } = await userClient.rpc(
            "is_gpsl_admin"
          );
          if (!adminErr && adminFlag === true) allow = true;
        }
        if (
          !allow &&
          (user.email || "").toLowerCase() === GPSL_ADMIN_EMAIL
        ) {
          allow = true;
        }
      }
    }

    if (!allow) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    if (!botToken || !guildId || !channelId) {
      return jsonResponse(
        {
          error:
            "Missing Discord secrets — set DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_FRIENDLIES_CHANNEL_ID",
        },
        500
      );
    }

    let body: Record<string, unknown> = {};
    if (req.method === "POST") {
      try {
        body = (await req.json()) as Record<string, unknown>;
      } catch {
        body = {};
      }
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);
    const {
      byTag,
      byDiscordId,
      clubShorts,
      memberByTag,
      memberByDiscordId,
    } = await buildOwnerTagMap(adminClient);
    const memberCache = new Map<string, DiscordMember | null>();

    const results: Record<string, unknown>[] = [];
    let scanned = 0;
    let matched = 0;
    let pending = 0;
    let ignored = 0;
    let duplicates = 0;
    let skipped_format = 0;
    let empty_content = 0;

    const inject = body.message as DiscordMessage | undefined;
    const forceRescan = body.rescan === true || body.force === true;
    let lastIngestedId: string | null = null;

    if (!inject?.id && !forceRescan) {
      const { data: settingsRow } = await adminClient
        .from("gpsl_discord_friendlies_settings")
        .select("last_ingested_message_id")
        .eq("id", 1)
        .maybeSingle();
      lastIngestedId =
        (settingsRow?.last_ingested_message_id as string | null) || null;
    }

    const useAfter = Boolean(lastIngestedId) && !forceRescan && !inject?.id;
    const messages = inject?.id
      ? [inject]
      : await fetchChannelMessages(
          botToken,
          channelId,
          Number(body.limit) > 0 ? Number(body.limit) : 40,
          useAfter ? lastIngestedId : null
        );

    // Discord: with `after` → oldest first; default/force → newest first.
    // Always process oldest → newest so poster 1 is pending before poster 2 matches.
    const ordered = useAfter ? [...messages] : [...messages].reverse();

    // Only advance watermark through a contiguous prefix of handled messages.
    // If the 2nd post errors, do NOT jump the watermark past it (was the bug).
    let watermarkTo = lastIngestedId;
    let stopWatermark = false;
    let errors = 0;

    for (const msg of ordered) {
      if (!msg?.id) continue;

      const bumpWatermark = () => {
        if (!stopWatermark) watermarkTo = maxSnowflake(watermarkTo, msg.id);
      };

      if (!msg.author || msg.author.bot) {
        bumpWatermark();
        continue;
      }
      const rawContent = cleanContent(String(msg.content || ""));
      if (!rawContent) {
        empty_content += 1;
        bumpWatermark();
        continue;
      }

      const content = expandFriendliesMentions(rawContent, memberByDiscordId);
      if (!anyFriendlyScorelineLooksValid(content)) {
        skipped_format += 1;
        bumpWatermark();
        continue;
      }

      scanned += 1;

      if (!memberCache.has(msg.author.id)) {
        memberCache.set(
          msg.author.id,
          msg.member ||
            (await fetchGuildMember(botToken, guildId, msg.author.id))
        );
      }
      const member = memberCache.get(msg.author.id) || null;

      const keys = [
        member?.nick || "",
        msg.author.global_name || "",
        usernameTag(msg.author),
        msg.author.username || "",
      ];

      const sides = parseFriendlySides(content);
      if (!sides) {
        skipped_format += 1;
        bumpWatermark();
        continue;
      }

      const leftIsClub = clubShorts.has(sides.left.toUpperCase());
      const rightIsClub = clubShorts.has(sides.right.toUpperCase());
      const leftMember = leftIsClub
        ? null
        : resolveMemberToken(sides.left, clubShorts, memberByTag);
      const rightMember = rightIsClub
        ? null
        : resolveMemberToken(sides.right, clubShorts, memberByTag);

      const isClubVsClub = leftIsClub && rightIsClub;
      const isMemberVsClub =
        (leftIsClub && rightMember && !rightIsClub) ||
        (rightIsClub && leftMember && !leftIsClub);

      // Prefer Discord snowflake (reliable); then nick/tag / "| MAR" decoration
      const club =
        byDiscordId.get(String(msg.author.id)) ||
        matchClubByTags(byTag, clubShorts, keys);
      const reporterMember =
        memberByDiscordId.get(String(msg.author.id)) ||
        (() => {
          for (const key of keys) {
            const hit = memberByTag.get(String(key || "").trim().toLowerCase());
            if (hit) return hit;
          }
          return null;
        })();

      let data: Record<string, unknown> | null = null;
      let error: { message: string } | null = null;
      let reporterLabel: string | null = null;

      if (isClubVsClub) {
        if (!club) {
          ignored += 1;
          await addReaction(botToken, channelId, msg.id, "❌");
          results.push({
            message_id: msg.id,
            status: "ignored",
            reason: "No GPSL club for Discord user",
            content,
            discord_user: usernameTag(msg.author) || msg.author.username,
            discord_user_id: msg.author.id,
            lookup_keys: keys.filter(Boolean),
            hint:
              "Link gpsl_owner_registry.discord_user_id, or match owner_tag / nick (including '| MAR' or 'Name - PSG' style).",
          });
          bumpWatermark();
          continue;
        }
        reporterLabel = club;
        const res = await adminClient.rpc("gpsl_friendlies_ingest_post", {
          p_discord_message_id: msg.id,
          p_discord_user_id: msg.author.id,
          p_reporter_club: club,
          p_content: content,
          p_posted_at: msg.timestamp || new Date().toISOString(),
        });
        data = (res.data || null) as Record<string, unknown> | null;
        error = res.error;
      } else if (isMemberVsClub) {
        const clubShort = leftIsClub
          ? sides.left.toUpperCase()
          : sides.right.toUpperCase();
        const memberHit = leftIsClub ? rightMember! : leftMember!;
        const clubScore = leftIsClub ? sides.scoreLeft : sides.scoreRight;
        const memberScore = leftIsClub ? sides.scoreRight : sides.scoreLeft;
        const clubOnLeft = leftIsClub;

        let reporterKind: "club" | "member" | null = null;
        if (club && club === clubShort) reporterKind = "club";
        else if (reporterMember && reporterMember.owner_id === memberHit.owner_id) {
          reporterKind = "member";
        }

        if (!reporterKind) {
          ignored += 1;
          await addReaction(botToken, channelId, msg.id, "❌");
          results.push({
            message_id: msg.id,
            status: "ignored",
            reason:
              "Poster must be the club owner or the tagged clubless member",
            content,
            club_short: clubShort,
            member_tag: memberHit.tag,
            discord_user: usernameTag(msg.author) || msg.author.username,
            discord_user_id: msg.author.id,
          });
          bumpWatermark();
          continue;
        }

        reporterLabel =
          reporterKind === "club" ? clubShort : `member:${memberHit.tag}`;
        const res = await adminClient.rpc("gpsl_friendlies_ingest_member_post", {
          p_discord_message_id: msg.id,
          p_discord_user_id: msg.author.id,
          p_posted_at: msg.timestamp || new Date().toISOString(),
          p_content: content,
          p_club_short: clubShort,
          p_club_score: clubScore,
          p_member_owner_id: memberHit.owner_id,
          p_member_tag: memberHit.tag,
          p_member_score: memberScore,
          p_club_on_left: clubOnLeft,
          p_reporter_kind: reporterKind,
        });
        data = (res.data || null) as Record<string, unknown> | null;
        error = res.error;
      } else {
        ignored += 1;
        await addReaction(botToken, channelId, msg.id, "❌");
        results.push({
          message_id: msg.id,
          status: "ignored",
          reason:
            "Scoreline must be club vs club, or club vs a clubless GPSL member tag",
          content,
        });
        bumpWatermark();
        continue;
      }

      if (error) {
        errors += 1;
        stopWatermark = true; // retry this message next poll
        await addReaction(botToken, channelId, msg.id, "❌");
        results.push({
          message_id: msg.id,
          status: "error",
          reason: error.message,
          content,
          reporter: reporterLabel,
        });
        continue;
      }

      const row = (data || {}) as Record<string, unknown>;
      const status = String(row.status || "");

      if (status === "matched") {
        matched += 1;
        // React only on first match — never on later polls (stops Discord ping spam)
        const ids = asIdList(row.discord_message_ids, msg.id);
        await reactMany(botToken, channelId, ids, "✅");
      } else if (status === "pending") {
        pending += 1;
        await addReaction(botToken, channelId, msg.id, "⏳");
      } else if (status === "duplicate") {
        duplicates += 1;
        // Already ingested — do not re-react (was notifying posters every 2 min)
      } else {
        ignored += 1;
        // Bad format / unknown club / reporter not in scoreline / no month, etc.
        await addReaction(botToken, channelId, msg.id, "❌");
      }

      bumpWatermark();
      results.push({
        message_id: msg.id,
        reporter: reporterLabel,
        content,
        ...row,
      });
    }

    // Advance watermark so the 2-minute cron only sees new posts
    if (
      !inject?.id &&
      !forceRescan &&
      watermarkTo &&
      watermarkTo !== lastIngestedId
    ) {
      const { error: wmErr } = await adminClient
        .from("gpsl_discord_friendlies_settings")
        .update({
          last_ingested_message_id: watermarkTo,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1);
      if (wmErr) {
        console.warn("friendlies watermark update failed:", wmErr.message);
      }
    }

    let qualifying: Record<string, unknown> = { skipped: true };
    let qualifyingVideos: Record<string, unknown> = { skipped: true };
    if (!inject?.id) {
      try {
        qualifying = await scanQualifyingFriendlies(
          adminClient,
          botToken,
          guildId,
          forceRescan
        );
      } catch (qErr) {
        qualifying = {
          ok: false,
          error: qErr instanceof Error ? qErr.message : String(qErr),
        };
      }
      try {
        qualifyingVideos = await scanQualifyingVideos(
          adminClient,
          botToken,
          guildId,
          forceRescan
        );
      } catch (vErr) {
        qualifyingVideos = {
          ok: false,
          error: vErr instanceof Error ? vErr.message : String(vErr),
        };
      }
    }

    return jsonResponse({
      ok: true,
      messages_fetched: messages.length,
      qualifying,
      qualifying_videos: qualifyingVideos,
      scanned,
      matched,
      pending,
      ignored,
      duplicates,
      skipped_format,
      empty_content,
      errors,
      watermark_stopped: stopWatermark,
      last_ingested_message_id: watermarkTo,
      hint:
        empty_content > 0 && scanned === 0
          ? "Discord returned messages with empty content — enable Message Content Intent and ensure the bot can read #gpsl-friendly-results"
          : scanned === 0 && messages.length > 0
            ? "Messages found but none matched CLUB score - score CLUB format"
            : messages.length === 0
              ? lastIngestedId
                ? "No new messages since last poll"
                : "No messages in channel — check DISCORD_FRIENDLIES_CHANNEL_ID"
              : null,
      results: results.slice(-30),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return jsonResponse({ error: message }, 500);
  }
});
