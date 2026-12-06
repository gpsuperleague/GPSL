import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { publishLeagueTables, publishIntlTables, type StandingRow } from "./league_tables.ts";
import {
  publishWhosWho,
  rosterContentHash,
  type WhosWhoRoster,
} from "./whos_who.ts";
import {
  directoryContentHash,
  publishClubDirectory,
  type ClubDirectory,
} from "./club_directory.ts";
import {
  CLEAR_CHANNEL_LABELS,
  clearDiscordChannel,
  resolveChannelIdFromWebhook,
  type ClearChannelKey,
} from "./clear_channel.ts";

const DISCORD_API = "https://discord.com/api/v10";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-discord-feed-key",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type FeedRow = {
  id: number;
  event_type: string;
  headline: string;
  body: string | null;
  color: number | null;
  metadata: Record<string, unknown> | null;
};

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

function isResultsEvent(row: FeedRow): boolean {
  if (isIntlResultsEvent(row)) return false;
  if (row.event_type === "result" || row.event_type === "results_digest") {
    return true;
  }
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "results";
}

function isIntlResultsEvent(row: FeedRow): boolean {
  if (
    row.event_type === "intl_result" ||
    row.event_type === "intl_results" ||
    row.event_type === "intl_results_digest" ||
    row.event_type === "international_result"
  ) {
    return true;
  }
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return (
    channel === "intl_results" ||
    channel === "international_results" ||
    channel === "intl-results"
  );
}

function isNatterEvent(row: FeedRow): boolean {
  if (row.event_type === "natter") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "natter";
}

function isNotificationsEvent(row: FeedRow): boolean {
  if (row.event_type === "notification") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "notifications" || channel === "notification";
}

function isTablesEvent(row: FeedRow): boolean {
  if (isIntlTablesEvent(row)) return false;
  if (row.event_type === "tables" || row.event_type === "table") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "tables" || channel === "table";
}

function isIntlTablesEvent(row: FeedRow): boolean {
  if (
    row.event_type === "intl_tables" ||
    row.event_type === "intl_table" ||
    row.event_type === "international_tables"
  ) {
    return true;
  }
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return (
    channel === "intl_tables" ||
    channel === "international_tables" ||
    channel === "intl-tables"
  );
}

function isScheduledEvent(row: FeedRow): boolean {
  if (row.event_type === "scheduled") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "scheduled" || channel === "schedule";
}

function isIntlScheduledEvent(row: FeedRow): boolean {
  if (
    row.event_type === "intl_scheduled" ||
    row.event_type === "international_scheduled"
  ) {
    return true;
  }
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return (
    channel === "intl_scheduled" ||
    channel === "international_scheduled" ||
    channel === "intl-scheduled"
  );
}

function isDealsEvent(row: FeedRow): boolean {
  if (
    row.event_type === "deals_digest" ||
    row.event_type === "deals" ||
    row.event_type === "completed_deals"
  ) {
    return true;
  }
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "deals" || channel === "completed_deals";
}

function isContractsEvent(row: FeedRow): boolean {
  if (
    row.event_type === "contracts" ||
    row.event_type === "contracts_digest" ||
    row.event_type === "release"
  ) {
    const channel = String(row.metadata?.channel || "").toLowerCase();
    if (channel === "news") return false;
    if (channel === "contracts") return true;
    return (
      row.event_type === "contracts" || row.event_type === "contracts_digest"
    );
  }
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "contracts";
}

function isJobCenterEvent(row: FeedRow): boolean {
  if (row.event_type === "job_center") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "job_center" || channel === "job-center";
}

function isFriendliesTableEvent(row: FeedRow): boolean {
  if (row.event_type === "friendlies_table") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "friendlies_table" || channel === "friendlies-table";
}

function isNationPickEvent(row: FeedRow): boolean {
  if (row.event_type === "nation_pick") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "nation_pick" || channel === "nation-pick";
}

function isSportEvent(row: FeedRow): boolean {
  if (row.event_type === "sport") return true;
  const channel = String(row.metadata?.channel || "").toLowerCase();
  return channel === "sport" || channel === "gpsl-sport" || channel === "gpsl_sport";
}

function sportPaperBlurb(headline: string, body: string | null): string {
  const month = String(headline || "")
    .replace(/^GPSL Sport\s*[—–-]\s*/i, "")
    .trim();
  const line = String(body || "")
    .split("\n")
    .map((s) => s.trim())
    .find((s) => s && !/^https?:\/\//i.test(s));
  return (line || (month ? `The ${month} paper is out.` : "The paper is out.")).slice(0, 4000);
}

function wantsOwnerPing(row: FeedRow): boolean {
  if (row.event_type === "owner") return true;
  if (row.metadata?.ping === true || row.metadata?.ping === "true") return true;
  if (row.metadata?.owner_tag || row.metadata?.mention) return true;
  const tags = row.metadata?.owner_tags;
  if (Array.isArray(tags) && tags.some((t) => String(t || "").trim())) return true;
  const ids = row.metadata?.discord_user_ids;
  if (Array.isArray(ids) && ids.some((id) => String(id || "").trim())) return true;
  return false;
}

function resolveOwnerMentions(
  row: FeedRow,
  guildMembers: DiscordMember[] | null
): {
  content?: string;
  allowedMentions?: { users?: string[]; parse?: string[] };
  userIds: string[];
} {
  const tags: string[] = [];
  const addTag = (raw: unknown) => {
    const s = String(raw || "")
      .replace(/^@+/, "")
      .trim();
    if (s && !tags.includes(s)) tags.push(s);
  };

  if (Array.isArray(row.metadata?.owner_tags)) {
    for (const t of row.metadata.owner_tags) addTag(t);
  }
  addTag(row.metadata?.owner_tag);
  addTag(row.metadata?.mention);

  const knownIds = new Set<string>();
  const addId = (raw: unknown) => {
    const s = String(raw || "").trim();
    if (/^\d{15,22}$/.test(s)) knownIds.add(s);
  };
  if (Array.isArray(row.metadata?.discord_user_ids)) {
    for (const id of row.metadata.discord_user_ids) addId(id);
  }
  addId(row.metadata?.discord_user_id);

  const parts: string[] = [];
  const mentionIds: string[] = [];

  for (const tag of tags) {
    const uid = guildMembers ? matchMemberId(guildMembers, tag) : null;
    if (uid) {
      if (!mentionIds.includes(uid)) {
        parts.push(`<@${uid}>`);
        mentionIds.push(uid);
      }
      knownIds.add(uid);
    } else {
      parts.push(`@${tag}`);
    }
  }

  for (const uid of knownIds) {
    if (!mentionIds.includes(uid)) {
      parts.push(`<@${uid}>`);
      mentionIds.push(uid);
    }
  }

  if (!parts.length) return { userIds: mentionIds };

  return {
    content: parts.join(" "),
    allowedMentions: mentionIds.length
      ? { users: mentionIds }
      : { parse: [] },
    userIds: mentionIds,
  };
}

const GPSL_ORANGE = 0xff9900;
const GPSL_SITE = "https://gpsuperleague.github.io/GPSL";
/** Square GPSL mark for Discord author icons (wide wordmark gets crushed). */
const GPSL_BADGE =
  "https://omyyogfumrjoaweuawjn.supabase.co/storage/v1/object/public/owner-badges/gpsl-icon.png";

function ownerAlertEmbed(headline: string, body: string) {
  const lines = String(body || "")
    .replace(/\r\n/g, "\n")
    .trim()
    .split("\n");
  let link = "";
  while (lines.length && /^https?:\/\//i.test(lines[lines.length - 1].trim())) {
    link = lines.pop()!.trim().slice(0, 2048);
  }
  const description =
    lines.join("\n").trim().slice(0, 4000) || "Open GPSL for details.";
  return {
    // Square badge left of the brand line (Discord author icons are tiny squares).
    author: {
      name: "GP Super League",
      icon_url: GPSL_BADGE,
      url: GPSL_SITE,
    },
    title: String(headline || "GPSL alert").slice(0, 256),
    description,
    color: GPSL_ORANGE,
    ...(link ? { url: link } : {}),
    footer: { text: "GPSL · Owner alert" },
    timestamp: new Date().toISOString(),
  };
}

async function sendOwnerDm(
  botToken: string,
  userId: string,
  headline: string,
  body: string
): Promise<{ ok: boolean; error?: string }> {
  const chRes = await fetch(`${DISCORD_API}/users/@me/channels`, {
    method: "POST",
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ recipient_id: userId }),
  });
  if (!chRes.ok) {
    const t = await chRes.text();
    return { ok: false, error: `dm_open_${chRes.status}: ${t.slice(0, 180)}` };
  }
  const ch = (await chRes.json()) as { id?: string };
  if (!ch?.id) return { ok: false, error: "dm_channel_missing" };
  const embed = ownerAlertEmbed(headline, body);
  const msgRes = await fetch(`${DISCORD_API}/channels/${ch.id}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ embeds: [embed] }),
  });
  if (!msgRes.ok) {
    const t = await msgRes.text();
    return { ok: false, error: `dm_send_${msgRes.status}: ${t.slice(0, 180)}` };
  }
  return { ok: true };
}

function isOwnerDm(row: FeedRow): boolean {
  return (
    row.event_type === "owner_dm" ||
    row.metadata?.dm_only === true ||
    row.metadata?.dm_only === "true"
  );
}

async function tryDmOwners(
  botToken: string,
  userIds: string[],
  message: string
): Promise<void> {
  if (!botToken || !userIds.length) return;
  const text = message.slice(0, 2000);
  for (const uid of userIds) {
    try {
      const chRes = await fetch(`${DISCORD_API}/users/@me/channels`, {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ recipient_id: uid }),
      });
      if (!chRes.ok) continue;
      const ch = (await chRes.json()) as { id?: string };
      if (!ch?.id) continue;
      await fetch(`${DISCORD_API}/channels/${ch.id}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ content: text }),
      });
      await sleep(400);
    } catch {
      /* best-effort — privacy settings often block DMs */
    }
  }
}

function publicDirectImageUrl(
  metadata: Record<string, unknown> | null
): string | null {
  const direct = String(metadata?.image_url || "").trim();
  if (/^https?:\/\//i.test(direct)) return direct.slice(0, 2048);
  return null;
}

function publicNatterImageUrl(
  supabaseUrl: string,
  metadata: Record<string, unknown> | null
): string | null {
  if (!metadata) return null;
  const direct = String(metadata.image_url || "").trim();
  if (/^https?:\/\//i.test(direct)) return direct.slice(0, 2048);

  const path = String(metadata.image_path || "")
    .trim()
    .replace(/^\/+/, "");
  if (!path || path.includes("..")) return null;

  const base = (supabaseUrl || "").replace(/\/+$/, "");
  if (!base) return null;
  return `${base}/storage/v1/object/public/natter-media/${path}`.slice(0, 2048);
}

function embedFor(row: FeedRow, supabaseUrl = "") {
  const colors: Record<string, number> = {
    result: 0xe10600, // Sky-ish red
    transfer: 0x00a651, // green
    listing: 0xffcc00, // amber
    auction: 0x0057b8, // blue
    draft: 0x7b2cbf, // purple
    manager: 0x3498db,
    owner: 0xf1c40f,
    title: 0xffd700,
    cup: 0xffd700,
    relegation: 0x995533,
    playoff: 0x9b59b6,
    release: 0xbcbc80,
    natter: 0x57f287,
    notification: 0x5865f2,
    tables: 0x5865f2,
    scheduled: 0x3498db,
    intl_scheduled: 0x9b59b6,
    deals_digest: 0x00a651,
    deals: 0x00a651,
    contracts: 0xbcbc80,
    contracts_digest: 0xbcbc80,
    job_center: 0x995533,
    nation_pick: 0x5865f2,
    other: 0x111111,
  };
  const color =
    row.color ??
    colors[row.event_type] ??
    colors.other;

  const results = isResultsEvent(row);
  const intlResults = isIntlResultsEvent(row);
  const natter = isNatterEvent(row);
  const notifications = isNotificationsEvent(row);
  const tables = isTablesEvent(row);
  const intlTables = isIntlTablesEvent(row);
  const scheduled = isScheduledEvent(row);
  const intlScheduled = isIntlScheduledEvent(row);
  const deals = isDealsEvent(row);
  const contracts = isContractsEvent(row);
  const jobCenter = isJobCenterEvent(row);
  const nationPick = isNationPickEvent(row);
  const sport = isSportEvent(row);
  const imageUrl = natter
    ? publicNatterImageUrl(supabaseUrl, row.metadata)
    : publicDirectImageUrl(row.metadata);
  const link = String(row.metadata?.link_url || "").trim();
  const linked = /^https?:\/\//i.test(link) ? link.slice(0, 2048) : "";
  const description = sport
    ? sportPaperBlurb(row.headline, row.body)
    : (row.body || "").slice(0, 4000) || undefined;

  return {
    title: row.headline.slice(0, 256),
    description,
    color,
    ...(linked ? { url: linked } : {}),
    ...(imageUrl ? { image: { url: imageUrl } } : {}),
    footer: {
      text: results
        ? row.metadata?.digest
          ? "GPSL Results · Daily digest"
          : "GPSL Results"
        : intlResults
          ? row.metadata?.digest
            ? "GPSL Intl Results · Daily digest"
            : "GPSL Intl Results"
          : deals
            ? "GPSL Completed Deals · Daily digest"
            : contracts
              ? "GPSL Contracts"
              : jobCenter
                ? "GPSL Job Center"
                : nationPick
                  ? "GPSL Nation Pick"
                  : natter
                    ? "GPSL Natter"
                    : intlTables
                      ? "GPSL Intl Tables"
                      : tables
                        ? "GPSL Tables"
                        : notifications
                          ? "GPSL Calendar"
                          : intlScheduled
                            ? "GPSL Intl Scheduled"
                            : scheduled
                              ? "GPSL Scheduled"
                              : sport
                                ? "GPSL Sport"
                                : "GPSL News",
    },
    timestamp: new Date().toISOString(),
  };
}

async function fetchGuildMembers(
  botToken: string,
  guildId: string
): Promise<DiscordMember[]> {
  const members: DiscordMember[] = [];
  let after: string | null = null;

  for (let page = 0; page < 50; page++) {
    const url = new URL(`${DISCORD_API}/guilds/${guildId}/members`);
    url.searchParams.set("limit", "1000");
    if (after) url.searchParams.set("after", after);

    const res = await fetch(url, {
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(
        `Discord guild members ${res.status}: ${text.slice(0, 200)}`
      );
    }

    const batch = (await res.json()) as DiscordMember[];
    if (!Array.isArray(batch) || batch.length === 0) break;

    members.push(...batch);
    const last = batch[batch.length - 1]?.user?.id;
    if (!last || batch.length < 1000) break;
    after = last;
  }

  return members;
}

function matchMemberId(
  members: DiscordMember[],
  ownerTag: string
): string | null {
  const needle = ownerTag.replace(/^@+/, "").trim().toLowerCase();
  if (!needle) return null;

  for (const m of members) {
    const u = m.user;
    if (!u || u.bot) continue;
    const candidates = [
      m.nick,
      u.global_name,
      u.username,
      u.discriminator && u.discriminator !== "0"
        ? `${u.username}#${u.discriminator}`
        : null,
    ]
      .filter(Boolean)
      .map((s) => String(s).trim().toLowerCase());

    if (candidates.includes(needle)) return u.id;
  }
  return null;
}

class DiscordRateLimitError extends Error {
  retryAfterMs: number;
  constructor(retryAfterSec: number, detail: string) {
    super(`Discord webhook 429: ${detail}`);
    this.name = "DiscordRateLimitError";
    this.retryAfterMs = Math.max(300, Math.ceil(retryAfterSec * 1000));
  }
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryAfterSec(res: Response, bodyText: string): number {
  const header = res.headers.get("retry-after");
  if (header && Number.isFinite(Number(header))) {
    return Math.max(0.3, Number(header));
  }
  try {
    const j = JSON.parse(bodyText) as { retry_after?: number };
    if (typeof j.retry_after === "number" && Number.isFinite(j.retry_after)) {
      return Math.max(0.3, j.retry_after);
    }
  } catch {
    /* ignore */
  }
  return 1;
}

async function postWebhook(
  webhookUrl: string,
  embeds: Record<string, unknown>[],
  opts?: {
    username?: string;
    content?: string;
    avatarUrl?: string | null;
    allowedMentions?: { users?: string[]; parse?: string[] };
  }
) {
  const payload: Record<string, unknown> = {
    username: opts?.username || "GPSL News",
    // Per-message avatar so Scheduled / News / etc. show GPSL, not Clyde.
    avatar_url: opts?.avatarUrl === null ? undefined : (opts?.avatarUrl || GPSL_BADGE),
    embeds,
  };
  if (opts?.content) {
    payload.content = opts.content.slice(0, 2000);
  }
  if (opts?.allowedMentions) {
    payload.allowed_mentions = opts.allowedMentions;
  }
  // Discord ignores undefined keys inconsistently — drop empty avatar_url
  if (!payload.avatar_url) delete payload.avatar_url;

  // Discord webhooks are ~5 req / 2s per webhook. Retry 429s instead of failing the queue.
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) return;

    const text = await res.text();
    if (res.status === 429) {
      const waitSec = parseRetryAfterSec(res, text);
      if (attempt < 5) {
        await sleep(Math.ceil(waitSec * 1000) + 150);
        continue;
      }
      throw new DiscordRateLimitError(waitSec, text.slice(0, 300));
    }

    throw new Error(`Discord webhook ${res.status}: ${text.slice(0, 300)}`);
  }
}

let sportChannelId = "";
let sportChannelList:
  | { id: string; name: string; type: number }[]
  | null = null;

function channelSlug(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function listGuildChannels(
  botToken: string,
  guildId: string
): Promise<{ id: string; name: string; type: number }[]> {
  if (sportChannelList) return sportChannelList;
  if (!botToken || !guildId) {
    throw new Error(
      "DISCORD_BOT_TOKEN or DISCORD_GUILD_ID missing — cannot post to the GPSL Sport channel"
    );
  }
  const res = await fetch(`${DISCORD_API}/guilds/${guildId}/channels`, {
    headers: { Authorization: `Bot ${botToken}` },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `Could not list Discord channels (${res.status}) ${text.slice(0, 180)}`
    );
  }
  const channels = JSON.parse(text) as {
    id?: string;
    name?: string;
    type?: number;
  }[];
  sportChannelList = channels
    .filter((c) => c.id && c.name)
    .map((c) => ({
      id: String(c.id),
      name: String(c.name),
      type: Number(c.type || 0),
    }));
  return sportChannelList;
}

async function resolveGpslSportChannelId(
  botToken: string,
  guildId: string
): Promise<string> {
  if (sportChannelId) return sportChannelId;
  const channels = await listGuildChannels(botToken, guildId);
  const ranked = channels
    .map((c) => ({ ...c, slug: channelSlug(c.name) }))
    .filter(
      (c) =>
        c.slug === "gpsl-sport" ||
        c.slug === "sport" ||
        c.slug.endsWith("-sport") ||
        (c.slug.includes("gpsl") && c.slug.includes("sport"))
    );
  const named =
    ranked.find((c) => c.slug === "gpsl-sport" && (c.type === 0 || c.type === 5)) ||
    ranked.find((c) => c.slug === "gpsl-sport") ||
    ranked.find(
      (c) =>
        c.slug.includes("gpsl") &&
        c.slug.includes("sport") &&
        (c.type === 0 || c.type === 5)
    ) ||
    ranked.find((c) => c.type === 0 || c.type === 5) ||
    ranked[0];
  if (!named?.id) {
    const hints = channels
      .filter((c) => {
        const slug = channelSlug(c.name);
        return slug.includes("gpsl") || slug.includes("sport") || slug.includes("paper");
      })
      .map((c) => `${channelSlug(c.name)}:${c.type}`)
      .join(", ");
    const tail = channels.slice(-8).map((c) => {
      const codes = [...c.name]
        .slice(0, 16)
        .map((ch) => ch.codePointAt(0)?.toString(16))
        .join(".");
      return `${c.type}:${codes}`;
    });
    throw new Error(
      `GPSL Sport channel was not found among ${channels.length}. ${hints || "no gpsl slugs"}. Tail ${tail.join(" | ")}`.slice(0, 1700)
    );
  }
  sportChannelId = named.id;
  return named.id;
}

async function tidyGpslSportPosts(
  botToken: string,
  guildId: string
): Promise<number> {
  const channelId = await resolveGpslSportChannelId(botToken, guildId);
  let before = "";
  let edited = 0;
  for (let page = 0; page < 4; page++) {
    const url = new URL(`${DISCORD_API}/channels/${channelId}/messages`);
    url.searchParams.set("limit", "50");
    if (before) url.searchParams.set("before", before);
    const res = await fetch(url, {
      headers: { Authorization: `Bot ${botToken}` },
    });
    if (!res.ok) {
      throw new Error(`Could not read the GPSL Sport channel (${res.status})`);
    }
    const messages = (await res.json()) as Array<{
      id?: string;
      embeds?: Array<Record<string, unknown>>;
    }>;
    if (!messages.length) break;
    before = String(messages[messages.length - 1]?.id || "");
    for (const msg of messages) {
      const embed = msg.embeds?.[0];
      const title = String(embed?.title || "");
      if (!msg.id || !/^GPSL Sport\b/i.test(title)) continue;
      const description = String(embed?.description || "");
      if (!/https?:\/\//i.test(description)) continue;
      const image = embed?.image as { url?: string } | undefined;
      const footer = embed?.footer as { text?: string } | undefined;
      const payload: Record<string, unknown> = {
        title: title.slice(0, 256),
        description: sportPaperBlurb(title, description),
        ...(embed?.url ? { url: String(embed.url) } : {}),
        ...(typeof embed?.color === "number" ? { color: embed.color } : {}),
        ...(image?.url ? { image: { url: image.url } } : {}),
        ...(footer?.text ? { footer: { text: String(footer.text) } } : {}),
      };
      const edit = await fetch(
        `${DISCORD_API}/channels/${channelId}/messages/${msg.id}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bot ${botToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ embeds: [payload] }),
        }
      );
      if (!edit.ok) {
        const text = await edit.text();
        throw new Error(
          `Could not tidy a Sport post (${edit.status}) ${text.slice(0, 160)}`
        );
      }
      edited += 1;
      await sleep(350);
    }
    if (messages.length < 50 || !before) break;
  }
  return edited;
}

async function removeGpslSportMonthPosts(
  botToken: string,
  guildId: string,
  month: string
): Promise<number> {
  const wanted = month.trim().toLowerCase();
  if (!wanted) throw new Error("Month is required");
  const channelId = await resolveGpslSportChannelId(botToken, guildId);
  let before = "";
  let removed = 0;
  for (let page = 0; page < 4; page++) {
    const url = new URL(`${DISCORD_API}/channels/${channelId}/messages`);
    url.searchParams.set("limit", "50");
    if (before) url.searchParams.set("before", before);
    const res = await fetch(url, {
      headers: { Authorization: `Bot ${botToken}` },
    });
    if (!res.ok) {
      throw new Error(`Could not read the GPSL Sport channel (${res.status})`);
    }
    const messages = (await res.json()) as Array<{
      id?: string;
      embeds?: Array<{ title?: string }>;
    }>;
    if (!messages.length) break;
    before = String(messages[messages.length - 1]?.id || "");
    for (const msg of messages) {
      const title = String(msg.embeds?.[0]?.title || "");
      const titleMonth = title
        .replace(/^GPSL Sport\s*[—–-]\s*/i, "")
        .trim()
        .toLowerCase();
      if (!msg.id || titleMonth !== wanted) continue;
      const del = await fetch(
        `${DISCORD_API}/channels/${channelId}/messages/${msg.id}`,
        { method: "DELETE", headers: { Authorization: `Bot ${botToken}` } }
      );
      if (!del.ok && del.status !== 404) {
        const text = await del.text();
        throw new Error(
          `Could not remove a Sport post (${del.status}) ${text.slice(0, 160)}`
        );
      }
      removed += 1;
      await sleep(350);
    }
    if (messages.length < 50 || !before) break;
  }
  return removed;
}

let sportWebhookMem = "";

async function resolveSportWebhook(
  botToken: string,
  channelId: string
): Promise<string> {
  if (sportWebhookMem) return sportWebhookMem;
  const headers = {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
  };
  const listRes = await fetch(`${DISCORD_API}/channels/${channelId}/webhooks`, {
    headers,
  });
  if (listRes.ok) {
    const hooks = (await listRes.json()) as {
      id?: string;
      token?: string;
      name?: string;
    }[];
    const named =
      hooks.find(
        (h) => h.id && h.token && channelSlug(String(h.name || "")) === "gpsl-sport"
      ) || hooks.find((h) => h.id && h.token);
    if (named?.id && named.token) {
      sportWebhookMem = `${DISCORD_API}/webhooks/${named.id}/${named.token}`;
      return sportWebhookMem;
    }
  }
  const createRes = await fetch(`${DISCORD_API}/channels/${channelId}/webhooks`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "GPSL Sport" }),
  });
  if (!createRes.ok) {
    throw new Error(
      `The GPSL bot cannot post in the GPSL Sport channel (${createRes.status}). It needs Send Messages and Embed Links there, or a webhook.`
    );
  }
  const created = (await createRes.json()) as { id?: string; token?: string };
  if (!created.id || !created.token) {
    throw new Error("Discord did not return a GPSL Sport webhook");
  }
  sportWebhookMem = `${DISCORD_API}/webhooks/${created.id}/${created.token}`;
  return sportWebhookMem;
}

async function postBotChannel(
  botToken: string,
  channelId: string,
  embeds: Record<string, unknown>[],
  content?: string
) {
  const payload: Record<string, unknown> = { embeds };
  if (content) payload.content = content.slice(0, 2000);
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (res.ok) return;
    const text = await res.text();
    if (res.status === 429) {
      const waitSec = parseRetryAfterSec(res, text);
      if (attempt < 5) {
        await sleep(Math.ceil(waitSec * 1000) + 150);
        continue;
      }
      throw new DiscordRateLimitError(waitSec, text.slice(0, 300));
    }
    throw new Error(`Discord channel ${res.status}: ${text.slice(0, 300)}`);
  }
}

function webhookForRow(
  row: FeedRow,
  newsUrl: string,
  resultsUrl: string | null,
  natterUrl: string | null,
  notificationsUrl: string | null,
  tablesUrl: string | null,
  scheduledUrl: string | null = null,
  intlScheduledUrl: string | null = null,
  intlResultsUrl: string | null = null,
  intlTablesUrl: string | null = null,
  dealsUrl: string | null = null,
  contractsUrl: string | null = null,
  jobCenterUrl: string | null = null,
  nationPickUrl: string | null = null,
  friendliesTableUrl: string | null = null
): { url: string; username: string } {
  if (isSportEvent(row)) {
    throw new Error(
      "GPSL Sport posts use the GPSL Sport channel, not #gpsl-news"
    );
  }
  if (isFriendliesTableEvent(row)) {
    // Own channel if DISCORD_FRIENDLIES_TABLE_WEBHOOK_URL is set, else #gpsl-news
    return { url: friendliesTableUrl || newsUrl, username: "GPSL Friendlies Table" };
  }
  if (isIntlResultsEvent(row)) {
    if (!intlResultsUrl) {
      throw new Error(
        "DISCORD_INTL_RESULTS_WEBHOOK_URL secret missing — intl result not posted. Add the #gpsl-intl-results webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: intlResultsUrl, username: "GPSL Intl Results" };
  }
  if (isResultsEvent(row)) {
    if (!resultsUrl) {
      throw new Error(
        "DISCORD_RESULTS_WEBHOOK_URL secret missing — result not posted to #gpsl-news. Add the #gpsl-results webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: resultsUrl, username: "GPSL Results" };
  }
  if (isDealsEvent(row)) {
    if (!dealsUrl) {
      throw new Error(
        "DISCORD_DEALS_WEBHOOK_URL secret missing — deals digest not posted. Add the #gpsl-deals webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: dealsUrl, username: "GPSL Completed Deals" };
  }
  if (isContractsEvent(row)) {
    if (!contractsUrl) {
      throw new Error(
        "DISCORD_CONTRACTS_WEBHOOK_URL secret missing — contracts not posted. Add the #gpsl-contracts webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: contractsUrl, username: "GPSL Contracts" };
  }
  if (isJobCenterEvent(row)) {
    if (!jobCenterUrl) {
      throw new Error(
        "DISCORD_JOB_CENTER_WEBHOOK_URL secret missing — job center not posted. Add the #gpsl-job-center webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: jobCenterUrl, username: "GPSL Job Center" };
  }
  if (isNationPickEvent(row)) {
    if (!nationPickUrl) {
      throw new Error(
        "DISCORD_NATION_PICK_WEBHOOK_URL secret missing — nation pick not posted. Add the #gpsl-nation-pick webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: nationPickUrl, username: "GPSL Nation Pick" };
  }
  if (isNatterEvent(row)) {
    if (!natterUrl) {
      throw new Error(
        "DISCORD_NATTER_WEBHOOK_URL secret missing — natter not posted to #gpsl-news. Add the #gpsl-natter webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: natterUrl, username: "GPSL Natter" };
  }
  if (isIntlTablesEvent(row)) {
    if (!intlTablesUrl) {
      throw new Error(
        "DISCORD_INTL_TABLES_WEBHOOK_URL secret missing — intl tables not posted. Add the #gpsl-intl-tables webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: intlTablesUrl, username: "GPSL Intl Tables" };
  }
  if (isTablesEvent(row)) {
    if (!tablesUrl) {
      throw new Error(
        "DISCORD_TABLES_WEBHOOK_URL secret missing — tables not posted. Add the #gpsl-tables webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: tablesUrl, username: "GPSL Tables" };
  }
  if (isNotificationsEvent(row)) {
    if (!notificationsUrl) {
      throw new Error(
        "DISCORD_NOTIFICATIONS_WEBHOOK_URL secret missing — notification not posted to #gpsl-news. Add the #gpsl-notifications webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: notificationsUrl, username: "GPSL Calendar" };
  }
  if (isIntlScheduledEvent(row)) {
    if (!intlScheduledUrl) {
      throw new Error(
        "DISCORD_INTL_SCHEDULED_WEBHOOK_URL secret missing — intl schedule not posted. Add the #gpsl-intl-scheduled webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: intlScheduledUrl, username: "GPSL Intl Scheduled" };
  }
  if (isScheduledEvent(row)) {
    if (!scheduledUrl) {
      throw new Error(
        "DISCORD_SCHEDULED_WEBHOOK_URL secret missing — schedule not posted. Add the #gpsl-scheduled webhook secret and redeploy discord-sky-feed."
      );
    }
    return { url: scheduledUrl, username: "GPSL Scheduled" };
  }
  return { url: newsUrl, username: "GPSL News" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const webhookUrl = Deno.env.get("DISCORD_WEBHOOK_URL");
    const resultsWebhookUrl =
      Deno.env.get("DISCORD_RESULTS_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_RESULTS_URL") ||
      "";
    const natterWebhookUrl =
      Deno.env.get("DISCORD_NATTER_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_NATTER_URL") ||
      "";
    const notificationsWebhookUrl =
      Deno.env.get("DISCORD_NOTIFICATIONS_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_NOTIFICATIONS_URL") ||
      "";
    const tablesWebhookUrl =
      Deno.env.get("DISCORD_TABLES_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_TABLES_URL") ||
      "";
    const whosWhoWebhookUrl =
      Deno.env.get("DISCORD_WHOS_WHO_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WHOSWHO_WEBHOOK_URL") ||
      "";
    const clubDirectoryWebhookUrl =
      Deno.env.get("DISCORD_CLUB_DIRECTORY_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_CLUB_DIRECTORY_URL") ||
      "";
    const scheduledWebhookUrl =
      Deno.env.get("DISCORD_SCHEDULED_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_SCHEDULED_URL") ||
      "";
    const intlScheduledWebhookUrl =
      Deno.env.get("DISCORD_INTL_SCHEDULED_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_INTL_SCHEDULED_URL") ||
      Deno.env.get("DISCORD_INTERNATIONAL_SCHEDULED_WEBHOOK_URL") ||
      "";
    const intlResultsWebhookUrl =
      Deno.env.get("DISCORD_INTL_RESULTS_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_INTL_RESULTS_URL") ||
      Deno.env.get("DISCORD_INTERNATIONAL_RESULTS_WEBHOOK_URL") ||
      "";
    const intlTablesWebhookUrl =
      Deno.env.get("DISCORD_INTL_TABLES_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_INTL_TABLES_URL") ||
      Deno.env.get("DISCORD_INTERNATIONAL_TABLES_WEBHOOK_URL") ||
      "";
    const dealsWebhookUrl =
      Deno.env.get("DISCORD_DEALS_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_DEALS_URL") ||
      Deno.env.get("DISCORD_COMPLETED_DEALS_WEBHOOK_URL") ||
      "";
    const contractsWebhookUrl =
      Deno.env.get("DISCORD_CONTRACTS_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_CONTRACTS_URL") ||
      "";
    const jobCenterWebhookUrl =
      Deno.env.get("DISCORD_JOB_CENTER_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_JOB_CENTER_URL") ||
      Deno.env.get("DISCORD_JOBCENTRE_WEBHOOK_URL") ||
      "";
    const nationPickWebhookUrl =
      Deno.env.get("DISCORD_NATION_PICK_WEBHOOK_URL") ||
      Deno.env.get("DISCORD_WEBHOOK_NATION_PICK_URL") ||
      "";
    const friendliesTableWebhookUrl =
      Deno.env.get("DISCORD_FRIENDLIES_TABLE_WEBHOOK_URL") || "";
    const feedKey = Deno.env.get("DISCORD_FEED_INVOKE_KEY") ||
      Deno.env.get("CRON_API_KEY") ||
      "";
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN") || "";
    const guildId = Deno.env.get("DISCORD_GUILD_ID") || "";
    const adminEmail = "rotavator66@outlook.com";

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }
    if (!webhookUrl) {
      return jsonResponse(
        {
          error:
            "DISCORD_WEBHOOK_URL secret missing — add it under Edge Functions → Secrets",
        },
        500
      );
    }

    // Auth: invoke key (cron/webhook/SQL) OR admin JWT
    const invokeHeader = (
      req.headers.get("x-discord-feed-key") ||
      req.headers.get("apikey") ||
      ""
    ).trim();
    const authBearer = (req.headers.get("Authorization") || "")
      .replace(/^Bearer\s+/i, "")
      .trim();

    let authorized = false;
    let callerIsModOnly = false;
    if (feedKey && (invokeHeader === feedKey || authBearer === feedKey)) {
      authorized = true;
    } else if (authBearer && authBearer === serviceRoleKey) {
      // Database Webhooks / server-side callers
      authorized = true;
    } else if (authBearer.startsWith("eyJ")) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${authBearer}` } },
      });
      const {
        data: { user },
      } = await userClient.auth.getUser();
      if (user && (user.email || "").toLowerCase() === adminEmail) {
        authorized = true;
      } else if (user) {
        const { data: staffFlag } = await userClient.rpc("is_gpsl_admin_or_mod");
        if (staffFlag === true) {
          authorized = true;
          const { data: adminFlag } = await userClient.rpc("is_gpsl_admin");
          callerIsModOnly = adminFlag !== true;
        }
      }
    }

    if (!authorized) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    if (
      body?.action === "set_all_webhook_avatars" ||
      body?.action === "set_webhook_avatars"
    ) {
      const avatarUrl = String(
        body?.avatar_url || GPSL_BADGE
      ).trim();
      const imgRes = await fetch(avatarUrl);
      if (!imgRes.ok) {
        return jsonResponse(
          { ok: false, error: `avatar_fetch_${imgRes.status}`, avatar_url: avatarUrl },
          500
        );
      }
      const bytes = new Uint8Array(await imgRes.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      const b64 = btoa(binary);
      const contentType = (imgRes.headers.get("content-type") || "image/png")
        .split(";")[0]
        .trim();
      const dataUri = `data:${contentType};base64,${b64}`;

      const webhookUrls = [
        webhookUrl,
        resultsWebhookUrl,
        natterWebhookUrl,
        notificationsWebhookUrl,
        tablesWebhookUrl,
        whosWhoWebhookUrl,
        clubDirectoryWebhookUrl,
        scheduledWebhookUrl,
        intlScheduledWebhookUrl,
        intlResultsWebhookUrl,
        intlTablesWebhookUrl,
        dealsWebhookUrl,
        contractsWebhookUrl,
        jobCenterWebhookUrl,
        nationPickWebhookUrl,
        friendliesTableWebhookUrl,
      ]
        .map((u) => String(u || "").trim())
        .filter(Boolean);

      const unique = [...new Set(webhookUrls)];
      const results: Array<Record<string, unknown>> = [];

      for (const url of unique) {
        const m = url.match(
          /discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([^/?#]+)/i
        );
        if (!m) {
          results.push({ url: url.slice(0, 48), ok: false, error: "bad_webhook_url" });
          continue;
        }
        const patchUrl = `${DISCORD_API}/webhooks/${m[1]}/${m[2]}`;
        const patch = await fetch(patchUrl, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ avatar: dataUri }),
        });
        const text = await patch.text();
        results.push({
          webhook_id: m[1],
          ok: patch.ok,
          status: patch.status,
          error: patch.ok ? null : text.slice(0, 180),
        });
        await sleep(400);
      }

      // Also refresh the bot user avatar (DMs / bot-posted channels).
      let bot: Record<string, unknown> | null = null;
      if (botToken) {
        const botPatch = await fetch(`${DISCORD_API}/users/@me`, {
          method: "PATCH",
          headers: {
            Authorization: `Bot ${botToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ avatar: dataUri }),
        });
        const botText = await botPatch.text();
        bot = {
          ok: botPatch.ok,
          status: botPatch.status,
          detail: botPatch.ok ? null : botText.slice(0, 180),
        };
      }

      return jsonResponse({
        ok: results.every((r) => r.ok === true) && (bot ? bot.ok === true : true),
        avatar_url: avatarUrl,
        webhooks: results,
        bot,
        count: results.length,
      });
    }

    if (body?.action === "set_bot_avatar" || body?.action === "set_bot_profile") {
      if (!botToken) {
        return jsonResponse(
          { ok: false, error: "DISCORD_BOT_TOKEN secret missing" },
          500
        );
      }
      const avatarUrl = String(
        body?.avatar_url ||
          "https://omyyogfumrjoaweuawjn.supabase.co/storage/v1/object/public/owner-badges/gpsl-icon.png"
      ).trim();
      const imgRes = await fetch(avatarUrl);
      if (!imgRes.ok) {
        return jsonResponse(
          {
            ok: false,
            error: `avatar_fetch_${imgRes.status}`,
            avatar_url: avatarUrl,
          },
          500
        );
      }
      const bytes = new Uint8Array(await imgRes.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      const b64 = btoa(binary);
      const contentType = (imgRes.headers.get("content-type") || "image/png")
        .split(";")[0]
        .trim();
      const patchBody: Record<string, unknown> = {
        avatar: `data:${contentType};base64,${b64}`,
      };
      const wantName = String(body?.username || "").trim();
      if (wantName) patchBody.username = wantName.slice(0, 32);

      const patch = await fetch(`${DISCORD_API}/users/@me`, {
        method: "PATCH",
        headers: {
          Authorization: `Bot ${botToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(patchBody),
      });
      const patchText = await patch.text();
      let patchJson: Record<string, unknown> = {};
      try {
        patchJson = patchText ? JSON.parse(patchText) : {};
      } catch {
        patchJson = {};
      }
      if (!patch.ok) {
        return jsonResponse(
          {
            ok: false,
            error: `discord_${patch.status}`,
            detail: patchText.slice(0, 400),
          },
          500
        );
      }
      return jsonResponse({
        ok: true,
        username: patchJson.username || null,
        avatar: patchJson.avatar || null,
        id: patchJson.id || null,
      });
    }

    if (body?.action === "tidy_sport_posts") {
      const edited = await tidyGpslSportPosts(botToken, guildId);
      return jsonResponse({ ok: true, edited });
    }

    if (body?.action === "remove_sport_month") {
      const removed = await removeGpslSportMonthPosts(
        botToken,
        guildId,
        String(body?.month || "")
      );
      return jsonResponse({ ok: true, removed });
    }

    // Destructive: clear Discord channel messages (admin JWT only — not cron key)
    if (
      body?.action === "clear_channel" ||
      body?.clear_channel === true
    ) {
      if (!authBearer.startsWith("eyJ")) {
        return jsonResponse(
          {
            ok: false,
            error:
              "Clear channel requires a signed-in admin session (not the auto-flush invoke key).",
          },
          403
        );
      }
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${authBearer}` } },
      });
      const {
        data: { user },
      } = await userClient.auth.getUser();
      const { data: isAdmin } = await userClient.rpc("is_gpsl_admin");
      const emailOk =
        user && (user.email || "").toLowerCase() === adminEmail;
      if (!user || (isAdmin !== true && !emailOk)) {
        return jsonResponse(
          { ok: false, error: "Admin only — channel clear is restricted." },
          403
        );
      }
      if (!botToken) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_BOT_TOKEN secret missing — bot must have Manage Messages on the target channel.",
          },
          400
        );
      }
      if (body?.confirm !== true) {
        return jsonResponse(
          {
            ok: false,
            error: 'Pass confirm: true to clear a channel (safety check).',
          },
          400
        );
      }

      const channelKeyRaw = String(body?.channel || "")
        .toLowerCase()
        .replace(/^#/, "")
        .replace(/^gpsl-/, "")
        .replace(/-/g, "_");
      // Aliases for transfer gossip (uses channel id secret, not webhook)
      const channelKey = (
        channelKeyRaw === "gossip" ||
        channelKeyRaw === "transfergossip" ||
        channelKeyRaw === "transfer_gossip_channel"
          ? "transfer_gossip"
          : channelKeyRaw
      ) as ClearChannelKey;

      const transferGossipChannelId = String(
        Deno.env.get("DISCORD_TRANSFER_GOSSIP_CHANNEL_ID") || ""
      ).trim();

      const webhookByKey: Record<string, string> = {
        news: webhookUrl,
        results: resultsWebhookUrl,
        intl_results: intlResultsWebhookUrl,
        natter: natterWebhookUrl,
        notifications: notificationsWebhookUrl,
        tables: tablesWebhookUrl,
        intl_tables: intlTablesWebhookUrl,
        scheduled: scheduledWebhookUrl,
        intl_scheduled: intlScheduledWebhookUrl,
        deals: dealsWebhookUrl,
        contracts: contractsWebhookUrl,
        job_center: jobCenterWebhookUrl,
        jobcenter: jobCenterWebhookUrl,
        nation_pick: nationPickWebhookUrl,
        nationpick: nationPickWebhookUrl,
        whos_who: whosWhoWebhookUrl,
        whoswho: whosWhoWebhookUrl,
        club_directory: clubDirectoryWebhookUrl,
      };

      const label =
        CLEAR_CHANNEL_LABELS[channelKey] ||
        (channelKey ? `#${channelKey}` : "");

      let channelId = "";
      let resolvedGuildId: string | undefined;

      if (channelKey === "transfer_gossip") {
        if (!/^\d{15,22}$/.test(transferGossipChannelId)) {
          return jsonResponse(
            {
              ok: false,
              error:
                "DISCORD_TRANSFER_GOSSIP_CHANNEL_ID secret missing or invalid — set the #gpsl-transfer-gossip channel snowflake (same secret as gossip ingest).",
              channel: "transfer_gossip",
            },
            400
          );
        }
        channelId = transferGossipChannelId;
      } else {
        const targetWebhook = webhookByKey[channelKey] || "";
        if (!targetWebhook) {
          return jsonResponse(
            {
              ok: false,
              error: `Unknown or unconfigured channel "${channelKey}". Choose news, results, intl_results, natter, notifications, tables, intl_tables, scheduled, intl_scheduled, deals, contracts, job_center, nation_pick, transfer_gossip, whos_who, or club_directory.`,
              channels: Object.keys(CLEAR_CHANNEL_LABELS),
            },
            400
          );
        }

        const resolved = await resolveChannelIdFromWebhook(targetWebhook);
        if ("error" in resolved) {
          return jsonResponse(
            { ok: false, error: resolved.error, channel: channelKey },
            400
          );
        }
        channelId = resolved.channelId;
        resolvedGuildId = resolved.guildId;
      }

      if (guildId && resolvedGuildId && resolvedGuildId !== guildId) {
        return jsonResponse(
          {
            ok: false,
            error:
              "Webhook channel is not in DISCORD_GUILD_ID — refusing to clear.",
            channel: channelKey,
          },
          400
        );
      }

      const result = await clearDiscordChannel({
        botToken,
        channelId,
        maxDelete:
          typeof body?.max_delete === "number" ? body.max_delete : 100,
        timeBudgetMs:
          typeof body?.time_budget_ms === "number"
            ? body.time_budget_ms
            : 22000,
        keepPinned: body?.keep_pinned !== false,
      });

      if (result.ok && channelKey === "whos_who" && !result.more_remain) {
        // Roster message was wiped — clear stored message id so next publish creates fresh
        try {
          await adminClient
            .from("gpsl_discord_whos_who_state")
            .update({
              webhook_message_id: null,
              last_content_hash: null,
              last_error: "cleared via admin clear_channel",
              last_action: "cleared",
            })
            .eq("id", 1);
        } catch {
          /* ignore */
        }
      }
      if (result.ok && channelKey === "club_directory" && !result.more_remain) {
        try {
          await adminClient
            .from("gpsl_discord_club_directory_state")
            .update({
              webhook_message_ids: [],
              last_content_hash: null,
              last_error: "cleared via admin clear_channel",
              last_action: "cleared",
            })
            .eq("id", 1);
        } catch {
          /* ignore */
        }
      }

      // Always 200 so the browser can read progress (gateway 504s otherwise lose the body)
      return jsonResponse({
        ok: result.ok || result.deleted > 0,
        clear_channel: true,
        channel: channelKey,
        channel_label: label,
        channel_id_tail: channelId.slice(-6),
        deleted: result.deleted,
        scanned: result.scanned,
        skipped_pinned: result.skipped_pinned,
        more_remain: result.more_remain,
        timed_out_budget: result.timed_out_budget,
        error: result.error || null,
        hint: result.more_remain
          ? "More messages remain — click Clear again (or wait for auto-continue)."
          : result.ok
            ? "Channel cleared (pinned messages kept by default)."
            : null,
      });
    }

    // Optional: routing / secrets check (no Discord post)
    if (body?.diagnose === true) {
      return jsonResponse({
        ok: true,
        diagnose: true,
        news_webhook_configured: Boolean(webhookUrl),
        results_webhook_configured: Boolean(resultsWebhookUrl),
        natter_webhook_configured: Boolean(natterWebhookUrl),
        notifications_webhook_configured: Boolean(notificationsWebhookUrl),
        tables_webhook_configured: Boolean(tablesWebhookUrl),
        intl_tables_webhook_configured: Boolean(intlTablesWebhookUrl),
        whos_who_webhook_configured: Boolean(whosWhoWebhookUrl),
        club_directory_webhook_configured: Boolean(clubDirectoryWebhookUrl),
        scheduled_webhook_configured: Boolean(scheduledWebhookUrl),
        intl_scheduled_webhook_configured: Boolean(intlScheduledWebhookUrl),
        intl_results_webhook_configured: Boolean(intlResultsWebhookUrl),
        deals_webhook_configured: Boolean(dealsWebhookUrl),
        contracts_webhook_configured: Boolean(contractsWebhookUrl),
        job_center_webhook_configured: Boolean(jobCenterWebhookUrl),
        nation_pick_webhook_configured: Boolean(nationPickWebhookUrl),
        routing: {
          result_events: resultsWebhookUrl
            ? "DISCORD_RESULTS_WEBHOOK_URL → #gpsl-results"
            : "BLOCKED until DISCORD_RESULTS_WEBHOOK_URL is set",
          intl_result_events: intlResultsWebhookUrl
            ? "DISCORD_INTL_RESULTS_WEBHOOK_URL → #gpsl-intl-results"
            : "BLOCKED until DISCORD_INTL_RESULTS_WEBHOOK_URL is set",
          natter_events: natterWebhookUrl
            ? "DISCORD_NATTER_WEBHOOK_URL → #gpsl-natter"
            : "BLOCKED until DISCORD_NATTER_WEBHOOK_URL is set",
          notification_events: notificationsWebhookUrl
            ? "DISCORD_NOTIFICATIONS_WEBHOOK_URL → #gpsl-notifications"
            : "BLOCKED until DISCORD_NOTIFICATIONS_WEBHOOK_URL is set",
          table_events: tablesWebhookUrl
            ? "DISCORD_TABLES_WEBHOOK_URL → #gpsl-tables"
            : "BLOCKED until DISCORD_TABLES_WEBHOOK_URL is set",
          intl_table_events: intlTablesWebhookUrl
            ? "DISCORD_INTL_TABLES_WEBHOOK_URL → #gpsl-intl-tables"
            : "BLOCKED until DISCORD_INTL_TABLES_WEBHOOK_URL is set",
          scheduled_events: scheduledWebhookUrl
            ? "DISCORD_SCHEDULED_WEBHOOK_URL → #gpsl-scheduled"
            : "BLOCKED until DISCORD_SCHEDULED_WEBHOOK_URL is set",
          intl_scheduled_events: intlScheduledWebhookUrl
            ? "DISCORD_INTL_SCHEDULED_WEBHOOK_URL → #gpsl-intl-scheduled"
            : "BLOCKED until DISCORD_INTL_SCHEDULED_WEBHOOK_URL is set",
          deals_events: dealsWebhookUrl
            ? "DISCORD_DEALS_WEBHOOK_URL → #gpsl-deals"
            : "BLOCKED until DISCORD_DEALS_WEBHOOK_URL is set",
          contracts_events: contractsWebhookUrl
            ? "DISCORD_CONTRACTS_WEBHOOK_URL → #gpsl-contracts"
            : "BLOCKED until DISCORD_CONTRACTS_WEBHOOK_URL is set",
          job_center_events: jobCenterWebhookUrl
            ? "DISCORD_JOB_CENTER_WEBHOOK_URL → #gpsl-job-center"
            : "BLOCKED until DISCORD_JOB_CENTER_WEBHOOK_URL is set",
          nation_pick_events: nationPickWebhookUrl
            ? "DISCORD_NATION_PICK_WEBHOOK_URL → #gpsl-nation-pick"
            : "BLOCKED until DISCORD_NATION_PICK_WEBHOOK_URL is set",
          friendlies_table_events: friendliesTableWebhookUrl
            ? "DISCORD_FRIENDLIES_TABLE_WEBHOOK_URL → friendlies table channel (21:00 UK daily)"
            : "DISCORD_WEBHOOK_URL → #gpsl-news (21:00 UK daily)",
          whos_who: whosWhoWebhookUrl
            ? "DISCORD_WHOS_WHO_WEBHOOK_URL → #whos-who (silent daily edit)"
            : "BLOCKED until DISCORD_WHOS_WHO_WEBHOOK_URL is set",
          club_directory: clubDirectoryWebhookUrl
            ? "DISCORD_CLUB_DIRECTORY_WEBHOOK_URL → club directory (silent daily edit)"
            : "BLOCKED until DISCORD_CLUB_DIRECTORY_WEBHOOK_URL is set",
          other_events: "DISCORD_WEBHOOK_URL → #gpsl-news",
          calendar_note:
            "DISCORD_NOTIFICATIONS_WEBHOOK_URL → #gpsl-notifications (GPSL calendar feed)",
        },
        note:
          "Create each webhook inside its Discord channel. Secrets live under Edge Functions → Secrets (project-wide), then redeploy discord-sky-feed.",
      });
    }

    if (
      callerIsModOnly &&
      (body?.action === "whos_who" ||
        body?.whos_who === true ||
        body?.publish_whos_who === true ||
        body?.action === "club_directory" ||
        body?.club_directory === true ||
        body?.publish_club_directory === true ||
        body?.test === true)
    ) {
      return jsonResponse({ ok: false, error: "Admin only" }, 403);
    }

    // Who's Who roster — post once, then edit daily (no @pings)
    if (
      body?.action === "whos_who" ||
      body?.whos_who === true ||
      body?.publish_whos_who === true
    ) {
      if (!whosWhoWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_WHOS_WHO_WEBHOOK_URL secret missing — create a webhook in #whos-who, add the secret, redeploy discord-sky-feed.",
          },
          500
        );
      }

      const { data: rosterRaw, error: rosterErr } = await adminClient.rpc(
        "competition_whos_who_roster",
        { p_season_id: body?.season_id ?? null }
      );
      if (rosterErr) {
        return jsonResponse(
          {
            ok: false,
            error: rosterErr.message,
            hint: "Run gpsl_discord_whos_who.sql in Supabase SQL Editor.",
          },
          500
        );
      }
      const roster = (rosterRaw || {}) as WhosWhoRoster;
      if (!roster.ok) {
        return jsonResponse({
          ok: false,
          error: roster.reason || "roster_failed",
          roster,
        });
      }

      const { data: stateRow } = await adminClient
        .from("gpsl_discord_whos_who_state")
        .select("webhook_message_id, last_content_hash")
        .eq("id", 1)
        .maybeSingle();

      const contentHash = rosterContentHash(roster);
      const force = body?.force === true;
      const pub = await publishWhosWho({
        webhookUrl: whosWhoWebhookUrl,
        roster,
        existingMessageId: stateRow?.webhook_message_id || null,
        previousHash: stateRow?.last_content_hash || null,
        contentHash,
        force,
      });

      await adminClient.from("gpsl_discord_whos_who_state").upsert({
        id: 1,
        season_id: roster.season_id ?? null,
        last_synced_at: new Date().toISOString(),
        last_content_hash: pub.ok
          ? contentHash
          : stateRow?.last_content_hash ?? null,
        webhook_message_id:
          pub.message_id || stateRow?.webhook_message_id || null,
        last_error: pub.ok ? null : pub.error || "publish_failed",
        last_action: pub.action,
      });

      return jsonResponse(
        {
          ok: pub.ok,
          whos_who: true,
          action: pub.action,
          message_id: pub.message_id || null,
          club_count: pub.club_count ?? null,
          season_id: roster.season_id ?? null,
          season_label: roster.season_label ?? null,
          error: pub.error || null,
        },
        pub.ok ? 200 : 500
      );
    }

    // Club directory — short code · club · owner · league; post once, then edit (no @pings)
    if (
      body?.action === "club_directory" ||
      body?.club_directory === true ||
      body?.publish_club_directory === true
    ) {
      if (!clubDirectoryWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_CLUB_DIRECTORY_WEBHOOK_URL secret missing — create a webhook in the club directory channel, add the secret, redeploy discord-sky-feed.",
          },
          500
        );
      }

      const { data: dirRaw, error: dirErr } = await adminClient.rpc(
        "competition_club_directory"
      );
      if (dirErr) {
        return jsonResponse(
          {
            ok: false,
            error: dirErr.message,
            hint: "Run gpsl_discord_club_directory_20260929.sql in Supabase SQL Editor.",
          },
          500
        );
      }
      const roster = (dirRaw || {}) as ClubDirectory;
      if (!roster.ok) {
        return jsonResponse({
          ok: false,
          error: roster.reason || "directory_failed",
        });
      }

      const { data: stateRow } = await adminClient
        .from("gpsl_discord_club_directory_state")
        .select("webhook_message_ids, last_content_hash")
        .eq("id", 1)
        .maybeSingle();

      const existingIds = Array.isArray(stateRow?.webhook_message_ids)
        ? (stateRow.webhook_message_ids as unknown[]).map(String).filter(Boolean)
        : [];
      const contentHash = directoryContentHash(roster);
      const pub = await publishClubDirectory({
        webhookUrl: clubDirectoryWebhookUrl,
        roster,
        existingMessageIds: existingIds,
        previousHash: stateRow?.last_content_hash || null,
        contentHash,
        force: body?.force === true,
      });

      await adminClient.from("gpsl_discord_club_directory_state").upsert({
        id: 1,
        last_synced_at: new Date().toISOString(),
        last_content_hash: pub.ok ? contentHash : stateRow?.last_content_hash ?? null,
        webhook_message_ids: pub.message_ids,
        last_error: pub.ok ? null : pub.error || "publish_failed",
        last_action: pub.action,
      });

      return jsonResponse(
        {
          ok: pub.ok,
          club_directory: true,
          action: pub.action,
          message_ids: pub.message_ids,
          club_count: pub.club_count ?? null,
          season_label: roster.season_label ?? null,
          error: pub.error || null,
        },
        pub.ok ? 200 : 500
      );
    }

    // Optional: post a one-off test embed
    if (body?.test === true) {
      const channel = String(body?.channel || "news").toLowerCase();
      const toResults = channel === "results";
      const toNatter = channel === "natter";
      const toNotifications =
        channel === "notifications" || channel === "notification";
      const toTables = channel === "tables" || channel === "table";
      const toIntlTables =
        channel === "intl_tables" ||
        channel === "international_tables" ||
        channel === "intl-tables";
      const toScheduled = channel === "scheduled" || channel === "schedule";
      const toIntlScheduled =
        channel === "intl_scheduled" ||
        channel === "international_scheduled" ||
        channel === "intl-scheduled";
      const toIntlResults =
        channel === "intl_results" ||
        channel === "international_results" ||
        channel === "intl-results";
      const toDeals =
        channel === "deals" ||
        channel === "completed_deals" ||
        channel === "deals_digest";
      const toContracts = channel === "contracts";
      const toJobCenter =
        channel === "job_center" ||
        channel === "job-center" ||
        channel === "jobcenter";
      const toNationPick =
        channel === "nation_pick" ||
        channel === "nation-pick" ||
        channel === "nationpick";
      if (toResults && !resultsWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_RESULTS_WEBHOOK_URL secret missing — cannot test #gpsl-results. Add it under Edge Functions → Secrets and redeploy.",
            channel: "results",
            used_results_webhook: false,
            results_webhook_configured: false,
          },
          400
        );
      }
      if (toNatter && !natterWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_NATTER_WEBHOOK_URL secret missing — cannot test #gpsl-natter. Add it under Edge Functions → Secrets and redeploy.",
            channel: "natter",
            used_natter_webhook: false,
            natter_webhook_configured: false,
          },
          400
        );
      }
      if (toNotifications && !notificationsWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_NOTIFICATIONS_WEBHOOK_URL secret missing — cannot test #gpsl-notifications. Add it under Edge Functions → Secrets and redeploy.",
            channel: "notifications",
            used_notifications_webhook: false,
            notifications_webhook_configured: false,
          },
          400
        );
      }
      if (toTables && !tablesWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_TABLES_WEBHOOK_URL secret missing — cannot test #gpsl-tables. Add it under Edge Functions → Secrets and redeploy.",
            channel: "tables",
            used_tables_webhook: false,
            tables_webhook_configured: false,
          },
          400
        );
      }
      if (toIntlTables && !intlTablesWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_INTL_TABLES_WEBHOOK_URL secret missing — cannot test #gpsl-intl-tables. Add it under Edge Functions → Secrets and redeploy.",
            channel: "intl_tables",
            used_intl_tables_webhook: false,
            intl_tables_webhook_configured: false,
          },
          400
        );
      }
      if (toScheduled && !scheduledWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_SCHEDULED_WEBHOOK_URL secret missing — cannot test #gpsl-scheduled. Add it under Edge Functions → Secrets and redeploy.",
            channel: "scheduled",
            used_scheduled_webhook: false,
            scheduled_webhook_configured: false,
          },
          400
        );
      }
      if (toIntlScheduled && !intlScheduledWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_INTL_SCHEDULED_WEBHOOK_URL secret missing — cannot test #gpsl-intl-scheduled. Add it under Edge Functions → Secrets and redeploy.",
            channel: "intl_scheduled",
            used_intl_scheduled_webhook: false,
            intl_scheduled_webhook_configured: false,
          },
          400
        );
      }
      if (toIntlResults && !intlResultsWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_INTL_RESULTS_WEBHOOK_URL secret missing — cannot test #gpsl-intl-results. Add it under Edge Functions → Secrets and redeploy.",
            channel: "intl_results",
            used_intl_results_webhook: false,
            intl_results_webhook_configured: false,
          },
          400
        );
      }
      if (toDeals && !dealsWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_DEALS_WEBHOOK_URL secret missing — cannot test #gpsl-deals. Add it under Edge Functions → Secrets and redeploy.",
            channel: "deals",
            used_deals_webhook: false,
            deals_webhook_configured: false,
          },
          400
        );
      }
      if (toContracts && !contractsWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_CONTRACTS_WEBHOOK_URL secret missing — cannot test #gpsl-contracts. Add it under Edge Functions → Secrets and redeploy.",
            channel: "contracts",
            used_contracts_webhook: false,
            contracts_webhook_configured: false,
          },
          400
        );
      }
      if (toJobCenter && !jobCenterWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_JOB_CENTER_WEBHOOK_URL secret missing — cannot test #gpsl-job-center. Add it under Edge Functions → Secrets and redeploy.",
            channel: "job_center",
            used_job_center_webhook: false,
            job_center_webhook_configured: false,
          },
          400
        );
      }
      if (toNationPick && !nationPickWebhookUrl) {
        return jsonResponse(
          {
            ok: false,
            error:
              "DISCORD_NATION_PICK_WEBHOOK_URL secret missing — cannot test #gpsl-nation-pick. Add it under Edge Functions → Secrets and redeploy.",
            channel: "nation_pick",
            used_nation_pick_webhook: false,
            nation_pick_webhook_configured: false,
          },
          400
        );
      }
      const target = toResults
        ? resultsWebhookUrl
        : toNatter
          ? natterWebhookUrl
          : toNotifications
            ? notificationsWebhookUrl
            : toIntlTables
              ? intlTablesWebhookUrl
              : toTables
                ? tablesWebhookUrl
                : toIntlResults
                  ? intlResultsWebhookUrl
                  : toIntlScheduled
                    ? intlScheduledWebhookUrl
                    : toScheduled
                      ? scheduledWebhookUrl
                      : toDeals
                        ? dealsWebhookUrl
                        : toContracts
                          ? contractsWebhookUrl
                          : toJobCenter
                            ? jobCenterWebhookUrl
                            : toNationPick
                              ? nationPickWebhookUrl
                              : webhookUrl;
      const label = toResults
        ? "RESULTS"
        : toNatter
          ? "NATTER"
          : toNotifications
            ? "CALENDAR"
            : toIntlTables
              ? "INTL TABLES"
              : toTables
                ? "TABLES"
                : toIntlResults
                  ? "INTL RESULTS"
                  : toIntlScheduled
                    ? "INTL SCHEDULED"
                    : toScheduled
                      ? "SCHEDULED"
                      : toDeals
                        ? "COMPLETED DEALS"
                        : toContracts
                          ? "CONTRACTS"
                          : toJobCenter
                            ? "JOB CENTER"
                            : toNationPick
                              ? "NATION PICK"
                              : "NEWS";
      const channelName = toResults
        ? "#gpsl-results"
        : toNatter
          ? "#gpsl-natter"
          : toNotifications
            ? "#gpsl-notifications (calendar)"
            : toIntlTables
              ? "#gpsl-intl-tables"
              : toTables
                ? "#gpsl-tables"
                : toIntlResults
                  ? "#gpsl-intl-results"
                  : toIntlScheduled
                    ? "#gpsl-intl-scheduled"
                    : toScheduled
                      ? "#gpsl-scheduled"
                      : toDeals
                        ? "#gpsl-deals"
                        : toContracts
                          ? "#gpsl-contracts"
                          : toJobCenter
                            ? "#gpsl-job-center"
                            : toNationPick
                              ? "#gpsl-nation-pick"
                              : "#gpsl-news";
      await postWebhook(
        target,
        [
          {
            title: `🚨 GPSL ${label} — TEST`,
            description: `${channelName} webhook is connected. This message must appear in ${channelName} only.`,
            color: toNatter
              ? 0x57f287
              : toIntlScheduled || toIntlTables
                ? 0x9b59b6
                : toScheduled
                  ? 0x3498db
                  : toNotifications || toTables
                    ? 0x5865f2
                    : 0xe10600,
            footer: {
              text: toResults
                ? "GPSL Results"
                : toIntlResults
                  ? "GPSL Intl Results"
                  : toNatter
                    ? "GPSL Natter"
                    : toIntlTables
                      ? "GPSL Intl Tables"
                      : toTables
                        ? "GPSL Tables"
                        : toNotifications
                          ? "GPSL Notifications"
                          : toIntlScheduled
                            ? "GPSL Intl Scheduled"
                            : toScheduled
                              ? "GPSL Scheduled"
                              : "GPSL News",
            },
            timestamp: new Date().toISOString(),
          },
        ],
        {
          username: toResults
            ? "GPSL Results"
            : toIntlResults
              ? "GPSL Intl Results"
              : toNatter
                ? "GPSL Natter"
                : toIntlTables
                  ? "GPSL Intl Tables"
                  : toTables
                    ? "GPSL Tables"
                    : toNotifications
                      ? "GPSL Notifications"
                      : toIntlScheduled
                        ? "GPSL Intl Scheduled"
                        : toScheduled
                          ? "GPSL Scheduled"
                          : "GPSL News",
        }
      );
      return jsonResponse({
        ok: true,
        test: true,
        channel: toResults
          ? "results"
          : toNatter
            ? "natter"
            : toIntlTables
              ? "intl_tables"
              : toTables
                ? "tables"
                : toNotifications
                  ? "notifications"
                  : toIntlResults
                    ? "intl_results"
                    : toIntlScheduled
                      ? "intl_scheduled"
                      : toScheduled
                        ? "scheduled"
                        : "news",
        used_results_webhook: Boolean(toResults && resultsWebhookUrl),
        used_intl_results_webhook: Boolean(
          toIntlResults && intlResultsWebhookUrl
        ),
        used_natter_webhook: Boolean(toNatter && natterWebhookUrl),
        used_notifications_webhook: Boolean(
          toNotifications && notificationsWebhookUrl
        ),
        used_tables_webhook: Boolean(toTables && tablesWebhookUrl),
        used_intl_tables_webhook: Boolean(toIntlTables && intlTablesWebhookUrl),
        used_scheduled_webhook: Boolean(toScheduled && scheduledWebhookUrl),
        used_intl_scheduled_webhook: Boolean(
          toIntlScheduled && intlScheduledWebhookUrl
        ),
        used_deals_webhook: Boolean(toDeals && dealsWebhookUrl),
        results_webhook_configured: Boolean(resultsWebhookUrl),
        intl_results_webhook_configured: Boolean(intlResultsWebhookUrl),
        natter_webhook_configured: Boolean(natterWebhookUrl),
        notifications_webhook_configured: Boolean(notificationsWebhookUrl),
        tables_webhook_configured: Boolean(tablesWebhookUrl),
        intl_tables_webhook_configured: Boolean(intlTablesWebhookUrl),
        scheduled_webhook_configured: Boolean(scheduledWebhookUrl),
        intl_scheduled_webhook_configured: Boolean(intlScheduledWebhookUrl),
        deals_webhook_configured: Boolean(dealsWebhookUrl),
      });
    }

    // Optional: direct event (from SQL/webhook payload)
    if (body?.headline && body?.event_type) {
      const directRow: FeedRow = {
        id: 0,
        event_type: String(body.event_type),
        headline: String(body.headline),
        body: body.body != null ? String(body.body) : null,
        color: typeof body.color === "number" ? body.color : null,
        metadata:
          body.metadata && typeof body.metadata === "object"
            ? (body.metadata as Record<string, unknown>)
            : body.channel
              ? { channel: body.channel }
              : null,
      };
      const target = webhookForRow(
        directRow,
        webhookUrl,
        resultsWebhookUrl || null,
        natterWebhookUrl || null,
        notificationsWebhookUrl || null,
        tablesWebhookUrl || null,
        scheduledWebhookUrl || null,
        intlScheduledWebhookUrl || null,
        intlResultsWebhookUrl || null,
        intlTablesWebhookUrl || null,
        dealsWebhookUrl || null,
        contractsWebhookUrl || null,
        jobCenterWebhookUrl || null,
        nationPickWebhookUrl || null,
        friendliesTableWebhookUrl || null
      );
      await postWebhook(target.url, [embedFor(directRow, supabaseUrl)], {
        username: target.username,
      });
    }

    let posted = 0;
    let postedDms = 0;
    let postedResults = 0;
    let postedIntlResults = 0;
    let postedNatter = 0;
    let postedNotifications = 0;
    let postedTables = 0;
    let postedIntlTables = 0;
    let postedScheduled = 0;
    let postedIntlScheduled = 0;
    let postedDeals = 0;
    let postedContracts = 0;
    let postedJobCenter = 0;
    let postedNationPick = 0;
    let postedNews = 0;
    const errors: string[] = [];
    const warnings: string[] = [];

    // Claim rows atomically so concurrent flushes cannot double-post the same item
    let pending: FeedRow[] = [];
    const { data: claimed, error: claimError } = await adminClient.rpc(
      "gpsl_discord_feed_claim_pending",
      { p_limit: 10 }
    );
    if (claimError) {
      // Fallback for DBs that have not run the claim patch yet
      const { data: rows, error } = await adminClient
        .from("gpsl_discord_feed_queue")
        .select("id, event_type, headline, body, color, metadata, attempts")
        .eq("status", "pending")
        .order("id", { ascending: true })
        .limit(10);
      if (error) {
        return jsonResponse({ error: error.message }, 500);
      }
      pending = (rows || []) as FeedRow[];
      if (pending.length) {
        warnings.push(
          "gpsl_discord_feed_claim_pending missing — run gpsl_discord_feed_claim_pending.sql to stop double Discord posts"
        );
      }
    } else {
      pending = (claimed || []) as FeedRow[];
    }

    if (
      pending.some((r) => isResultsEvent(r)) &&
      !resultsWebhookUrl
    ) {
      warnings.push(
        "DISCORD_RESULTS_WEBHOOK_URL not set — result items will stay in error until the #gpsl-results webhook secret is added"
      );
    }
    if (
      pending.some((r) => isIntlResultsEvent(r)) &&
      !intlResultsWebhookUrl
    ) {
      warnings.push(
        "DISCORD_INTL_RESULTS_WEBHOOK_URL not set — intl result items will stay in error until the #gpsl-intl-results webhook secret is added"
      );
    }
    if (pending.some((r) => isNatterEvent(r)) && !natterWebhookUrl) {
      warnings.push(
        "DISCORD_NATTER_WEBHOOK_URL not set — natter items will stay in error until the #gpsl-natter webhook secret is added"
      );
    }
    if (
      pending.some((r) => isNotificationsEvent(r)) &&
      !notificationsWebhookUrl
    ) {
      warnings.push(
        "DISCORD_NOTIFICATIONS_WEBHOOK_URL not set — notification items will stay in error until the #gpsl-notifications webhook secret is added"
      );
    }
    if (pending.some((r) => isTablesEvent(r)) && !tablesWebhookUrl) {
      warnings.push(
        "DISCORD_TABLES_WEBHOOK_URL not set — table items will stay in error until the #gpsl-tables webhook secret is added"
      );
    }
    if (pending.some((r) => isIntlTablesEvent(r)) && !intlTablesWebhookUrl) {
      warnings.push(
        "DISCORD_INTL_TABLES_WEBHOOK_URL not set — intl table items will stay in error until the #gpsl-intl-tables webhook secret is added"
      );
    }
    if (pending.some((r) => isScheduledEvent(r)) && !scheduledWebhookUrl) {
      warnings.push(
        "DISCORD_SCHEDULED_WEBHOOK_URL not set — scheduled items will stay in error until the #gpsl-scheduled webhook secret is added"
      );
    }
    if (
      pending.some((r) => isIntlScheduledEvent(r)) &&
      !intlScheduledWebhookUrl
    ) {
      warnings.push(
        "DISCORD_INTL_SCHEDULED_WEBHOOK_URL not set — intl scheduled items will stay in error until the #gpsl-intl-scheduled webhook secret is added"
      );
    }
    if (pending.some((r) => isDealsEvent(r)) && !dealsWebhookUrl) {
      warnings.push(
        "DISCORD_DEALS_WEBHOOK_URL not set — deals digest items will stay in error until the #gpsl-deals webhook secret is added"
      );
    }
    if (pending.some((r) => isContractsEvent(r)) && !contractsWebhookUrl) {
      warnings.push(
        "DISCORD_CONTRACTS_WEBHOOK_URL not set — contracts items will stay in error until the #gpsl-contracts webhook secret is added"
      );
    }
    if (pending.some((r) => isJobCenterEvent(r)) && !jobCenterWebhookUrl) {
      warnings.push(
        "DISCORD_JOB_CENTER_WEBHOOK_URL not set — job center items will stay in error until the #gpsl-job-center webhook secret is added"
      );
    }
    if (pending.some((r) => isNationPickEvent(r)) && !nationPickWebhookUrl) {
      warnings.push(
        "DISCORD_NATION_PICK_WEBHOOK_URL not set — nation pick items will stay in error until the #gpsl-nation-pick webhook secret is added"
      );
    }

    // Lazy-load guild members once if any posts need a real ping
    let guildMembers: DiscordMember[] | null = null;
    const needsOwnerResolve = pending.some((r) => wantsOwnerPing(r));

    if (needsOwnerResolve && botToken && guildId) {
      try {
        guildMembers = await fetchGuildMembers(botToken, guildId);
      } catch {
        guildMembers = null;
      }
    }

    const claimedIds = pending.map((r) => r.id);
    const settledIds = new Set<number>();

    const releaseUnsettled = async (reason: string) => {
      const stuck = claimedIds.filter((id) => !settledIds.has(id));
      if (!stuck.length) return;
      const { error: relErr } = await adminClient
        .from("gpsl_discord_feed_queue")
        .update({
          status: "pending",
          claimed_at: null,
          last_error: reason.slice(0, 500),
        })
        .in("id", stuck)
        .eq("status", "posting");
      if (relErr) {
        warnings.push(`Could not release stuck posting rows: ${relErr.message}`);
      } else {
        warnings.push(
          `Released ${stuck.length} unposted claimed row(s) back to pending (${reason})`
        );
      }
    };

    try {
    for (const row of pending) {
      try {
        if (isOwnerDm(row)) {
          const uid = String(row.metadata?.discord_user_id || "").trim();
          if (!/^\d{15,22}$/.test(uid)) {
            const { error: skipErr } = await adminClient
              .from("gpsl_discord_feed_queue")
              .update({
                status: "skipped",
                posted_at: new Date().toISOString(),
                claimed_at: null,
                last_error: "No Discord user id for this owner",
              })
              .eq("id", row.id);
            if (skipErr) throw new Error(skipErr.message);
            settledIds.add(row.id);
            warnings.push(`#${row.id}: owner DM skipped — no Discord id`);
            continue;
          }
          if (!botToken) {
            throw new Error(
              "DISCORD_BOT_TOKEN secret missing — owner DM not sent"
            );
          }
          const sent = await sendOwnerDm(
            botToken,
            uid,
            String(row.headline || "GPSL alert"),
            String(row.body || "")
          );
          if (!sent.ok) {
            const closed = /50007|Cannot send messages to this user/i.test(
              sent.error || ""
            );
            if (closed) {
              const { error: skipErr } = await adminClient
                .from("gpsl_discord_feed_queue")
                .update({
                  status: "skipped",
                  posted_at: new Date().toISOString(),
                  claimed_at: null,
                  last_error: (sent.error || "DMs closed").slice(0, 1800),
                })
                .eq("id", row.id);
              if (skipErr) throw new Error(skipErr.message);
              settledIds.add(row.id);
              warnings.push(`#${row.id}: owner DM blocked by privacy settings`);
              continue;
            }
            throw new Error(sent.error || "owner DM failed");
          }
          const { error: updErr } = await adminClient
            .from("gpsl_discord_feed_queue")
            .update({
              status: "posted",
              posted_at: new Date().toISOString(),
              claimed_at: null,
              last_error: null,
            })
            .eq("id", row.id);
          if (updErr) throw new Error(updErr.message);
          settledIds.add(row.id);
          posted += 1;
          postedDms += 1;
          // Discord rate-limits DM channel opens; space owner DMs out.
          await sleep(1500);
          continue;
        }

        let content: string | undefined;
        let allowedMentions: { users?: string[]; parse?: string[] } |
          undefined;

        if (wantsOwnerPing(row)) {
          const resolved = resolveOwnerMentions(row, guildMembers);
          content = resolved.content;
          allowedMentions = resolved.allowedMentions;

          // Soft display name in embed body (no @) — real ping stays in content above
          const softTag = String(
            row.metadata?.owner_tag || row.metadata?.mention || ""
          )
            .replace(/^@+/, "")
            .trim();
          const displayName = softTag || "";
          if (displayName && row.body && !row.body.includes(displayName)) {
            row.body = row.body.replace(
              /(have appointed )([^.]+)\./i,
              `$1${displayName}.`
            );
          } else if (displayName && row.body && /@\S/.test(row.body)) {
            // Strip leading @ from names already in body (legacy queued rows)
            row.body = row.body.replace(
              /(have appointed )@+([^.]+)\./i,
              `$1$2.`
            );
            row.body = row.body.replace(
              /^@+(\S+)( has joined GPSL)/im,
              `$1$2`
            );
          }

          // Headline: NEW MEMBER — @Tag → plain name
          if (row.headline && /NEW MEMBER/i.test(row.headline)) {
            row.headline = row.headline.replace(
              /(NEW MEMBER\s*[—\-–]\s*)@+/i,
              "$1"
            );
          }

          // Drop Discord reference lines from member_joined bodies (legacy queue)
          if (
            row.body &&
            (row.metadata?.kind === "member_joined" ||
              /NEW MEMBER/i.test(String(row.headline || "")))
          ) {
            row.body = row.body
              .replace(/^Discord:.*$/gim, "")
              .replace(/^Discord server joined:.*$/gim, "")
              .replace(/^Server joined:.*$/gim, "")
              .replace(/\n{3,}/g, "\n\n")
              .trim();
          }

          (row as FeedRow & { _resolvedUserIds?: string[] })._resolvedUserIds =
            resolved.userIds;
        }

        if (isIntlTablesEvent(row) && row.metadata?.render) {
          if (!intlTablesWebhookUrl) {
            throw new Error(
              "DISCORD_INTL_TABLES_WEBHOOK_URL secret missing — cannot publish intl tables"
            );
          }
          let groups = (row.metadata?.groups || []) as Array<{
            table_key?: string;
            title?: string;
            phase?: string;
            group_code?: string;
            standings?: StandingRow[];
          }>;
          if (!Array.isArray(groups) || !groups.length) {
            const { data: snap } = await adminClient.rpc(
              "international_tables_snapshot"
            );
            groups = (snap?.groups || []) as typeof groups;
          }
          const pub = await publishIntlTables({
            adminClient,
            tablesWebhookUrl: intlTablesWebhookUrl,
            monthLabel: String(
              row.metadata?.month_label ||
                row.metadata?.gpsl_month ||
                "Month"
            ),
            gpslMonth: String(row.metadata?.gpsl_month || "month"),
            seasonId: Number(row.metadata?.season_id || 0),
            cycleLabel: row.metadata?.cycle_label
              ? String(row.metadata.cycle_label)
              : null,
            groups,
            postWebhook,
          });
          if (!pub.ok) {
            throw new Error(pub.error || "intl tables publish failed");
          }
          if (pub.fallback_text) {
            warnings.push(
              `#${row.id}: PNG render unavailable — posted text intl tables`
            );
          }
          const { error: updErr } = await adminClient
            .from("gpsl_discord_feed_queue")
            .update({
              status: "posted",
              posted_at: new Date().toISOString(),
              claimed_at: null,
              last_error: null,
            })
            .eq("id", row.id);
          if (updErr) throw new Error(updErr.message);
          settledIds.add(row.id);
          posted += 1;
          postedIntlTables += 1;
          await sleep(700);
          continue;
        }

        if (isTablesEvent(row) && row.metadata?.render) {
          if (!tablesWebhookUrl) {
            throw new Error(
              "DISCORD_TABLES_WEBHOOK_URL secret missing — cannot publish league tables"
            );
          }
          let standings = (row.metadata?.standings || []) as StandingRow[];
          if (!Array.isArray(standings) || !standings.length) {
            const { data: snap } = await adminClient.rpc(
              "competition_league_tables_snapshot",
              { p_season_id: row.metadata?.season_id ?? null }
            );
            standings = (snap?.standings || []) as StandingRow[];
          }
          const pub = await publishLeagueTables({
            adminClient,
            supabaseUrl,
            tablesWebhookUrl,
            monthLabel: String(
              row.metadata?.month_label ||
                row.metadata?.gpsl_month ||
                "Month"
            ),
            gpslMonth: String(row.metadata?.gpsl_month || "month"),
            seasonId: Number(row.metadata?.season_id || 0),
            standings,
            highlightDivision: row.metadata?.highlight_division
              ? String(row.metadata.highlight_division)
              : null,
            highlightClub: row.metadata?.highlight_club
              ? String(row.metadata.highlight_club)
              : null,
            subtitle: row.metadata?.clinch
              ? String(row.headline || "League clinch")
              : null,
            embedTitlePrefix: row.metadata?.clinch
              ? String(row.headline || "").slice(0, 250)
              : null,
            postWebhook,
          });
          if (!pub.ok) {
            throw new Error(pub.error || "league tables publish failed");
          }
          if (pub.fallback_text) {
            warnings.push(
              `#${row.id}: PNG render unavailable — posted text tables`
            );
          }
          const { error: updErr } = await adminClient
            .from("gpsl_discord_feed_queue")
            .update({
              status: "posted",
              posted_at: new Date().toISOString(),
              claimed_at: null,
              last_error: null,
            })
            .eq("id", row.id);
          if (updErr) throw new Error(updErr.message);
          settledIds.add(row.id);
          posted += 1;
          postedTables += 1;
          await sleep(700);
          continue;
        }

        if (isSportEvent(row)) {
          const embed = embedFor(row, supabaseUrl);
          const postSport = async (embeds: Record<string, unknown>[]) => {
            const envHook = (
              Deno.env.get("DISCORD_SPORT_WEBHOOK_URL") || ""
            ).trim();
            const knownHook = envHook || sportWebhookMem;
            if (knownHook) {
              await postWebhook(knownHook, embeds, {
                username: "GPSL Sport",
                content,
                allowedMentions,
              });
              if (envHook) sportWebhookMem = envHook;
              return;
            }
            const channelId = await resolveGpslSportChannelId(
              botToken,
              guildId
            );
            try {
              await postBotChannel(botToken, channelId, embeds, content);
            } catch (botErr) {
              const botMsg =
                botErr instanceof Error ? botErr.message : String(botErr);
              if (!/403|50013|Missing Permissions/i.test(botMsg)) throw botErr;
              const made = await resolveSportWebhook(botToken, channelId);
              await postWebhook(made, embeds, {
                username: "GPSL Sport",
                content,
                allowedMentions,
              });
            }
          };
          try {
            await postSport([embed]);
          } catch (postErr) {
            const postMsg =
              postErr instanceof Error ? postErr.message : String(postErr);
            const rateLimited =
              postErr instanceof DiscordRateLimitError ||
              /\b429\b/.test(postMsg) ||
              /rate limited/i.test(postMsg);
            if (!rateLimited && embed.image) {
              const { image: _drop, ...textOnly } = embed;
              await postSport([textOnly]);
              warnings.push(
                `#${row.id}: sport image failed (${postMsg}) — posted text only`
              );
            } else {
              throw postErr;
            }
          }
          const { error: sportUpdErr } = await adminClient
            .from("gpsl_discord_feed_queue")
            .update({
              status: "posted",
              posted_at: new Date().toISOString(),
              claimed_at: null,
              last_error: null,
            })
            .eq("id", row.id);
          if (sportUpdErr) throw new Error(sportUpdErr.message);
          settledIds.add(row.id);
          posted += 1;
          await sleep(700);
          continue;
        }

        const target = webhookForRow(
          row,
          webhookUrl,
          resultsWebhookUrl || null,
          natterWebhookUrl || null,
          notificationsWebhookUrl || null,
          tablesWebhookUrl || null,
          scheduledWebhookUrl || null,
          intlScheduledWebhookUrl || null,
          intlResultsWebhookUrl || null,
          intlTablesWebhookUrl || null,
          dealsWebhookUrl || null,
          contractsWebhookUrl || null,
          jobCenterWebhookUrl || null,
          nationPickWebhookUrl || null,
          friendliesTableWebhookUrl || null
        );
        const embed = embedFor(row, supabaseUrl);
        try {
          await postWebhook(target.url, [embed], {
            username: target.username,
            content,
            allowedMentions,
          });
        } catch (postErr) {
          const postMsg =
            postErr instanceof Error ? postErr.message : String(postErr);
          const rateLimited =
            postErr instanceof DiscordRateLimitError ||
            /\b429\b/.test(postMsg) ||
            /rate limited/i.test(postMsg);
          // Discord sometimes rejects embed images (size/URL). Still post text.
          // Do not retry text-only on 429 — that burns the rate limit further.
          if (!rateLimited && embed.image) {
            const { image: _drop, ...textOnly } = embed;
            await postWebhook(target.url, [textOnly], {
              username: target.username,
              content,
              allowedMentions,
            });
            warnings.push(
              `#${row.id}: natter image failed (${postMsg}) — posted text only`
            );
          } else {
            throw postErr;
          }
        }
        const { error: updErr } = await adminClient
          .from("gpsl_discord_feed_queue")
          .update({
            status: "posted",
            posted_at: new Date().toISOString(),
            claimed_at: null,
            last_error: null,
          })
          .eq("id", row.id);
        if (updErr) throw new Error(updErr.message);
        settledIds.add(row.id);
        posted += 1;

        // Best-effort DM for check-in (and similar) when metadata asks for it
        if (
          (row.metadata?.try_dm === true || row.metadata?.try_dm === "true") &&
          botToken
        ) {
          const ids =
            (row as FeedRow & { _resolvedUserIds?: string[] })._resolvedUserIds ||
            [];
          if (ids.length) {
            const dmText = [
              row.headline || "GPSL",
              row.body || "",
            ]
              .filter(Boolean)
              .join("\n")
              .slice(0, 1900);
            await tryDmOwners(botToken, ids, dmText);
          }
        }

        if (isResultsEvent(row)) postedResults += 1;
        else if (isIntlResultsEvent(row)) postedIntlResults += 1;
        else if (isDealsEvent(row)) postedDeals += 1;
        else if (isContractsEvent(row)) postedContracts += 1;
        else if (isJobCenterEvent(row)) postedJobCenter += 1;
        else if (isNationPickEvent(row)) postedNationPick += 1;
        else if (isNatterEvent(row)) postedNatter += 1;
        else if (isTablesEvent(row)) postedTables += 1;
        else if (isIntlTablesEvent(row)) postedIntlTables += 1;
        else if (isNotificationsEvent(row)) postedNotifications += 1;
        else if (isIntlScheduledEvent(row)) postedIntlScheduled += 1;
        else if (isScheduledEvent(row)) postedScheduled += 1;
        else postedNews += 1;
        // Discord webhooks: stay under ~5/2s — pause between successful posts
        await sleep(700);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const rateLimited =
          err instanceof DiscordRateLimitError ||
          /\b429\b/.test(message) ||
          /rate limited/i.test(message);

        if (rateLimited) {
          // Keep pending so the next flush/cron can retry — do not mark as error
          warnings.push(`#${row.id}: rate limited — left pending for retry`);
          await adminClient
            .from("gpsl_discord_feed_queue")
            .update({
              status: "pending",
              claimed_at: null,
              last_error: message.slice(0, 1800),
              attempts: Number((row as { attempts?: number }).attempts || 0) + 1,
            })
            .eq("id", row.id);
          settledIds.add(row.id);
          const waitMs =
            err instanceof DiscordRateLimitError ? err.retryAfterMs : 1000;
          await sleep(waitMs);
          // Stop this batch; release remaining claimed rows so they are not stuck
          break;
        }

        errors.push(`#${row.id}: ${message}`);
        await adminClient
          .from("gpsl_discord_feed_queue")
          .update({
            status: "error",
            claimed_at: null,
            last_error: message.slice(0, 1800),
            attempts: Number((row as { attempts?: number }).attempts || 0) + 1,
          })
          .eq("id", row.id);
        settledIds.add(row.id);
      }
    }
    } finally {
      await releaseUnsettled(
        "Batch ended early (rate limit or interrupt) — reclaimed for retry"
      );
    }

    return jsonResponse({
      ok: true,
      pending: pending.length,
      posted,
      posted_dms: postedDms,
      posted_news: postedNews,
      posted_results: postedResults,
      posted_intl_results: postedIntlResults,
      posted_natter: postedNatter,
      posted_notifications: postedNotifications,
      posted_tables: postedTables,
      posted_intl_tables: postedIntlTables,
      posted_scheduled: postedScheduled,
      posted_intl_scheduled: postedIntlScheduled,
      posted_deals: postedDeals,
      posted_contracts: postedContracts,
      posted_job_center: postedJobCenter,
      posted_nation_pick: postedNationPick,
      results_webhook_configured: Boolean(resultsWebhookUrl),
      intl_results_webhook_configured: Boolean(intlResultsWebhookUrl),
      natter_webhook_configured: Boolean(natterWebhookUrl),
      notifications_webhook_configured: Boolean(notificationsWebhookUrl),
      tables_webhook_configured: Boolean(tablesWebhookUrl),
      intl_tables_webhook_configured: Boolean(intlTablesWebhookUrl),
      scheduled_webhook_configured: Boolean(scheduledWebhookUrl),
      intl_scheduled_webhook_configured: Boolean(intlScheduledWebhookUrl),
      warnings,
      errors,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected error";
    return jsonResponse({ error: message }, 500);
  }
});
