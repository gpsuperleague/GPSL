import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

/**
 * Keeps two pinned indexes, and edits the same messages. No extra secret.
 * Discord Index (#discord-index, or the old #index / #where-to-go): every channel,
 * grouped by category. The admin category and check-pins reminders are left out.
 * GPSL Index (#gpsl-index): this GPSL month, then the site pages owners need.
 *
 * Purpose: the channel topic if one is set, otherwise a built-in line.
 */

const DISCORD_API = "https://discord.com/api/v10";
const GPSL_ADMIN_EMAIL = "rotavator66@outlook.com";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-discord-feed-key",
};

const MONTHS = new Set([
  "june", "july", "august", "september", "october", "november",
  "december", "january", "february", "march", "april", "may",
]);

const PURPOSES: Record<string, string> = {
  thegreathall: "Main chat.",
  whattodo: "What to do next if you are new or stuck.",
  index: "This index. The bot keeps it up to date.",
  discordindex: "Where each Discord channel is. The bot keeps it up to date.",
  channelindex: "This index. The bot keeps it up to date.",
  wheretogo: "This index. The bot keeps it up to date.",
  gpslindex: "Where to click on the GPSL site. The bot keeps it up to date.",
  whatisgpsl: "What GPSL is.",
  news: "League news, posted by the bot.",
  results: "League results, posted when a score is confirmed.",
  natter: "Colour and lines from the match reports.",
  calendar: "GPSL month dates and deadlines.",
  tables: "League tables.",
  friendlyresults: "Friendly results.",
  friendlies: "Arrange and report friendlies.",
  transfergossip: "Transfer talk. The site posts listings and interest here.",
  whoswho: "Owner tag next to each club. The bot updates it.",
  fonts: "The styled letters used for channel names.",
  checkpins: "Pinned info for this area. Read the pins.",
  announcements: "League announcements.",
  qanda: "Questions. A new thread gets a pointer to the handbook.",
  scheduled: "Fixtures with a kick-off locked in.",
  donedeals: "Completed transfers.",
  contracts: "Contract news.",
  jobcenter: "Managers available and clubs looking.",
  nationpicker: "World Cup nation picks.",
  uploadcodes: "Codes for uploading a match video.",
  recording: "How to record your match.",
  youtubeupload: "Where match videos go.",
  donationsmemberships: "Ko-fi and memberships.",
  matchdays: "Matchday talk.",
  playoffs: "Playoff matches.",
  whattoshow: "What a match recording should show.",
  agreematchesfinaliseingpsl: "Agree a kick-off here, then lock it on the GPSL site.",
  highlights: "Match highlights.",
  gpslsoftware: "The GPSL site and tools.",
  themodroom: "Moderators.",
  reportbugs: "Report a bug on the site.",
  suggestions: "Suggestions.",
  polls: "Polls.",
  devtodo: "Dev to-do. Not an owner channel.",
};

type DiscordChannel = {
  id: string;
  name?: string;
  type?: number;
  position?: number;
  parent_id?: string | null;
  topic?: string | null;
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function foldStyledLetters(name: string): string {
  let out = "";
  for (const ch of String(name || "")) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x1d400 && cp <= 0x1d419) {
      out += String.fromCharCode(65 + (cp - 0x1d400));
    } else if (cp >= 0x1d41a && cp <= 0x1d433) {
      out += String.fromCharCode(97 + (cp - 0x1d41a));
    } else {
      out += ch;
    }
  }
  return out;
}

function channelSlug(name: string): string {
  return foldStyledLetters(String(name || "").normalize("NFKD"))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function isAdminCategory(name: string): boolean {
  const slug = channelSlug(name);
  return slug === "admin" || slug.startsWith("admin");
}

function isCheckPins(name: string): boolean {
  return channelSlug(name).includes("checkpin");
}

function purposeFor(ch: DiscordChannel): string {
  const topic = String(ch.topic || "").replace(/\s+/g, " ").trim();
  if (topic) return topic.slice(0, 180);
  const slug = channelSlug(ch.name || "");
  if (MONTHS.has(slug)) return "Match videos for this GPSL month.";
  return PURPOSES[slug] || "No description yet.";
}

async function discordFetch(
  botToken: string,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bot ${botToken}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${DISCORD_API}${path}`, { ...init, headers });
    if (res.status !== 429) return res;
    let waitSec = Number(res.headers.get("retry-after") || "1");
    try {
      const body = await res.clone().json();
      if (typeof body?.retry_after === "number") waitSec = body.retry_after;
    } catch {
      /* ignore */
    }
    await sleep(Math.ceil(waitSec * 1000) + 200);
  }
  return new Response("rate limited", { status: 429 });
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

function buildEmbeds(channels: DiscordChannel[]): Record<string, unknown>[] {
  const categories = channels
    .filter((c) => c.type === 4 && !isAdminCategory(c.name || ""))
    .sort((a, b) => (a.position || 0) - (b.position || 0));
  const hiddenParents = new Set(
    channels
      .filter((c) => c.type === 4 && isAdminCategory(c.name || ""))
      .map((c) => c.id)
  );
  const listed = channels
    .filter(
      (c) =>
        (c.type === 0 || c.type === 5 || c.type === 15 || c.type === 2) &&
        !hiddenParents.has(c.parent_id || "") &&
        !isCheckPins(c.name || "")
    )
    .sort((a, b) => (a.position || 0) - (b.position || 0));

  const groups: { title: string; lines: string[] }[] = [];
  const loose = listed.filter((c) => !c.parent_id);
  if (loose.length) {
    groups.push({
      title: "Channels",
      lines: loose.map((c) => `<#${c.id}> — ${purposeFor(c)}`),
    });
  }
  for (const cat of categories) {
    const kids = listed.filter((c) => c.parent_id === cat.id);
    if (!kids.length) continue;
    groups.push({
      title: cat.name || "Category",
      lines: kids.map((c) => `<#${c.id}> — ${purposeFor(c)}`),
    });
  }

  const embeds: Record<string, unknown>[] = [];
  for (const group of groups) {
    let chunk: string[] = [];
    let size = 0;
    const flush = () => {
      if (!chunk.length) return;
      embeds.push({
        title: embeds.some((e) => e.title === group.title) ? undefined : group.title,
        description: chunk.join("\n").slice(0, 4000),
        color: 0xf5b041,
      });
      chunk = [];
      size = 0;
    };
    for (const line of group.lines) {
      if (chunk.length && size + line.length + 1 > 3900) flush();
      chunk.push(line);
      size += line.length + 1;
    }
    flush();
  }
  if (!embeds.length) {
    embeds.push({
      title: "GPSL channels",
      description: "No channels found.",
      color: 0xf5b041,
    });
  }
  return embeds;
}

function packMessages(embeds: Record<string, unknown>[]): Record<string, unknown>[][] {
  const out: Record<string, unknown>[][] = [];
  let cur: Record<string, unknown>[] = [];
  for (const embed of embeds) {
    if (cur.length >= 10) {
      out.push(cur);
      cur = [];
    }
    cur.push(embed);
  }
  if (cur.length) out.push(cur);
  return out;
}

const SITE = "https://gpsuperleague.github.io/GPSL";

const MONTH_LABELS: Record<string, string> = {
  june: "June",
  july: "July",
  august: "August",
  september: "September",
  october: "October",
  november: "November",
  december: "December",
  january: "January",
  february: "February",
  march: "March",
  april: "April",
  may: "May",
  playoffs: "Playoffs",
};

const MONTH_ORDER = [
  "june", "july", "august", "september", "october", "november",
  "december", "january", "february", "march", "april", "may", "playoffs",
];

const LEAGUE_LINE: Record<string, string> = {
  august: "League matchdays 1–3",
  september: "League matchdays 4–7",
  october: "League matchdays 8–11",
  november: "League matchdays 12–15",
  december: "League matchdays 16–19",
  january: "League matchdays 20–23",
  february: "League matchdays 24–27",
  march: "League matchdays 28–31",
  april: "League matchdays 32–35",
  may: "League matchdays 36–38",
  playoffs: "Playoffs — promotion, relegation, and Shield/Bowl places",
};

const CUP_LINES: Record<string, string[]> = {
  august: ["Shield — Last 32"],
  september: [
    "Super8 and Spoon — Quarter-final (1st leg)",
    "Plate — Last 16",
    "Shield — Last 16",
  ],
  october: [
    "Super8 and Spoon — Quarter-final (2nd leg)",
    "Plate — Quarter-final",
    "Shield — Quarter-final",
  ],
  november: ["Super8 and Spoon — Semi-final", "Plate — Semi-final", "Shield — Semi-final"],
  december: ["Super8, Spoon, Plate and Shield — Finals", "League Cup — Last 64"],
  january: ["League Cup — Last 32"],
  february: ["League Cup — Last 16"],
  march: ["League Cup — Quarter-final"],
  april: ["League Cup — Semi-final"],
  may: ["League Cup — Final"],
};

const WINDOW_OPEN = new Set(["june", "july", "august", "january"]);

type CalendarMonth = {
  gpsl_month: string;
  unlock_at: string;
  lock_at: string;
  sort_order?: number;
};

function siteLink(path: string, label: string): string {
  const href = `${SITE}/${path.replace(/^\//, "")}`;
  return `[${label}](${href})`;
}

function monthLabel(key: string): string {
  return MONTH_LABELS[key] || key;
}

function formatUk(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const text = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  return `${text} UK`;
}

function findChannel(channels: DiscordChannel[], slugs: string[]): DiscordChannel | undefined {
  const want = new Set(slugs);
  return channels.find((c) => want.has(channelSlug(c.name || "")) && (c.type === 0 || c.type === 5));
}

async function loadCalendar(admin: ReturnType<typeof createClient>): Promise<{
  active: CalendarMonth | null;
  next: CalendarMonth | null;
}> {
  const { data: season } = await admin
    .from("competition_seasons")
    .select("id")
    .eq("is_current", true)
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!season?.id) return { active: null, next: null };

  const { data: rows } = await admin
    .from("competition_season_calendar")
    .select("gpsl_month, unlock_at, lock_at, sort_order")
    .eq("season_id", season.id)
    .order("sort_order", { ascending: true });
  const months = (rows || []) as CalendarMonth[];
  const now = Date.now();
  const active = months.find((m) => {
    const open = new Date(m.unlock_at).getTime();
    const lock = new Date(m.lock_at).getTime();
    return Number.isFinite(open) && Number.isFinite(lock) && now >= open && now < lock;
  }) || null;
  const next = active
    ? months.find((m) => new Date(m.unlock_at).getTime() >= new Date(active.lock_at).getTime()) || null
    : months.find((m) => new Date(m.unlock_at).getTime() > now) || null;
  return { active, next };
}

function thisMonthLines(active: CalendarMonth | null, next: CalendarMonth | null): string {
  if (!active) {
    const opens = next ? ` Next up is **${monthLabel(next.gpsl_month)}**, ${formatUk(next.unlock_at)}.` : "";
    return `No GPSL month is open right now.${opens}`;
  }
  const key = String(active.gpsl_month || "").toLowerCase();
  const label = monthLabel(key);
  const following = next ? monthLabel(String(next.gpsl_month || "").toLowerCase()) : "";
  const bullets: string[] = [];
  if (LEAGUE_LINE[key]) bullets.push(LEAGUE_LINE[key]);
  for (const cup of CUP_LINES[key] || []) bullets.push(cup);
  if (key === "june" || key === "july") {
    bullets.push("League matches start in August. Use this month to build the squad and agree kick-offs.");
  }
  bullets.push(WINDOW_OPEN.has(key) ? "Transfer window is open" : "Transfer window is closed");
  if (key === "june" || key === "july" || key === "january") {
    bullets.push("Manager auctions can run this month");
  }
  const orderIndex = MONTH_ORDER.indexOf(key);
  const arrange = orderIndex >= 0 ? MONTH_ORDER[orderIndex + 1] : "";
  if (arrange && arrange !== "playoffs") {
    bullets.push(`Arrange ${monthLabel(arrange)} fixtures before ${label} locks`);
  } else if (key === "may") {
    bullets.push("Finish the last league games and the League Cup final before May locks");
  } else if (key === "playoffs") {
    bullets.push("Finish the playoff ties before Playoffs locks");
  }

  const links = [
    siteLink("season_calendar.html", "Season calendar"),
    siteLink(`club_fixtures.html?month=${encodeURIComponent(key)}`, `Your ${label} fixtures`),
    siteLink(`fixtures.html?view=league&month=${encodeURIComponent(key)}`, "League fixtures"),
  ].join(" · ");

  return [
    `**GPSL ${label}** is the open month.`,
    `It locks **${formatUk(active.lock_at)}**. After that, a league game still unplayed can be awarded.`,
    following ? `**${following}** opens when ${label} locks.` : "",
    "",
    "**This month**",
    ...bullets.map((line) => `• ${line}`),
    "",
    links,
  ].filter((line) => line !== undefined).join("\n");
}

function buildGpslEmbeds(active: CalendarMonth | null, next: CalendarMonth | null): Record<string, unknown>[] {
  const sections: { title: string; description: string }[] = [
    { title: "This month", description: thisMonthLines(active, next) },
    {
      title: "If you are stuck",
      description: [
        `• ${siteLink("inbox.html", "Inbox")} — reply to a kick-off, confirm a score, read a fine or a bid`,
        `• ${siteLink("dashboard.html", "Dashboard")} — your home page`,
        `• ${siteLink("dashboard.html#clubWire", "Club Wire")} — outbid, offers, and result alerts. It sits on the Dashboard`,
        `• ${siteLink("learning_gpsl.html", "Learning GPSL")} — the rules in plain language`,
        `• ${siteLink("video_tutorials.html", "Video tutorials")} — the same jobs, on video`,
        `• ${siteLink("getting_started.html", "Getting started")} — brand new here`,
        `• No club yet? ${siteLink("waiting_list.html", "Waiting list")} and ${siteLink("awaiting_club.html", "Owner details")}`,
      ].join("\n"),
    },
    {
      title: "Matchday essentials",
      description: [
        "**Before you play**",
        "• You need an active manager. No manager, no kick-off.",
        "• Save the Match Day squad before kick-off. 11 starters, one of them a goalkeeper, 12 subs.",
        `• Set ${siteLink("owner_details.html", "weekly availability")} or the site cannot offer a time.`,
        "• The home club proposes. The away club replies. Do it on the site, not only in chat.",
        "• Both clubs check in from 10 minutes before kick-off until 10 minutes after.",
        "• Ignoring a proposal can be a strike and a fine when the month locks.",
        "",
        "**Open these**",
        `• ${siteLink("learning_gpsl.html#matchday-checklist", "Matchday checklist")} — the short list`,
        `• ${siteLink("learning_gpsl.html#match-scheduling", "Scheduling rules")} — deadlines and strikes`,
        `• ${siteLink("learning_gpsl.html#matchday", "Match day rules")} — squad, score, confirm`,
        `• ${siteLink("docs/gpsl-arrange-a-match.html", "How to arrange a match")}`,
        `• ${siteLink("docs/gpsl-month-end-unplayed.html", "Month end if you do not play")}`,
        `• ${siteLink("club_fixtures.html", "Your fixtures")} — Schedule and Enter result are on each match`,
        `• ${siteLink("matchday.html", "Match Day")} — enter the score and the player stats`,
        `• ${siteLink("fixtures.html", "League fixtures")} — one division, then one club or one month`,
        `• ${siteLink("inbox.html", "Inbox")} — confirm the other club's score`,
      ].join("\n"),
    },
    {
      title: "Transfer essentials",
      description: [
        "**Players**",
        `• ${siteLink("GPDB.html", "Player database")}`,
        `• ${siteLink("all_listings.html", "Transfer market")} — who is for sale`,
        `• ${siteLink("transfer_center.html", "Transfer Centre")} — your bids, listings, and offers`,
        `• ${siteLink("learning_gpsl.html#transfers", "Transfer rules")}`,
        "",
        "**Managers**",
        `• ${siteLink("MGDB.html", "Manager database")}`,
        `• ${siteLink("manager_listings.html", "Manager market")}`,
        `• ${siteLink("manager_draftauction.html", "Manager draft")}`,
        `• ${siteLink("learning_gpsl.html#managers", "Manager rules")}`,
        "",
        "**Clubs**",
        `• ${siteLink("club_database.html", "Club database")}`,
        `• ${siteLink("club_auction.html", "Club auction")}`,
      ].join("\n"),
    },
    {
      title: "Finances",
      description: [
        `• ${siteLink("finances.html", "Finances")} — cash now, and where the season is heading`,
        `• ${siteLink("finances_incoming.html", "Incoming")} — money in`,
        `• ${siteLink("finances_outgoing.html", "Outgoing")} — money out`,
        `• ${siteLink("finances_ledger.html", "Ledger")} — every line`,
        `• ${siteLink("learning_gpsl.html#finances", "Money rules")}`,
        `• ${siteLink("central_bank.html", "Central Bank")}`,
        `• ${siteLink("central_bank_loans.html", "Loans")}`,
        `• ${siteLink("learning_gpsl.html#central-bank", "Bank rules")}`,
        `• ${siteLink("learning_gpsl.html#discipline", "Fines")} — what they cost, and how to avoid them`,
      ].join("\n"),
    },
    {
      title: "Your club",
      description: [
        `• ${siteLink("squad.html", "Squad")} — home-grown, under-21, and the 28-player cap`,
        `• ${siteLink("learning_gpsl.html#squad", "Squad rules")}`,
        `• ${siteLink("owner_details.html", "Owner details")} — Discord tag, timezone, availability, holidays`,
        `• ${siteLink("boardroom.html", "Boardroom")} — what the board expects`,
        `• ${siteLink("stadium.html", "Stadium")}`,
        `• ${siteLink("progress.html", "League tables")}`,
        `• ${siteLink("cups.html", "Cups")}`,
        `• ${siteLink("natter.html", "Natter")} — lines from the match reports`,
        `• ${siteLink("learning_gpsl.html#medical-room", "Injuries")} — an injured player cannot start`,
      ].join("\n"),
    },
  ];

  return sections.map((section) => ({
    title: section.title,
    description: section.description.slice(0, 4000),
    color: 0xf5b041,
  }));
}

function embedHash(embeds: Record<string, unknown>[]): string {
  return embeds.map((e) => `${e.title || ""}\n${e.description || ""}`).join("\n---\n");
}

async function syncChannelMessages(
  botToken: string,
  channel: DiscordChannel,
  packs: Record<string, unknown>[][],
  previousIds: string[],
  intro: string
): Promise<{ ids: string[]; error?: string }> {
  const ids: string[] = [];
  for (let i = 0; i < packs.length; i++) {
    const payload: Record<string, unknown> = {
      embeds: packs[i],
      allowed_mentions: { parse: [] },
    };
    if (i === 0) payload.content = intro;
    const body = JSON.stringify(payload);
    const existing = previousIds[i];
    if (existing) {
      const edited = await discordFetch(botToken, `/channels/${channel.id}/messages/${existing}`, {
        method: "PATCH",
        body,
      });
      if (edited.ok) {
        ids.push(existing);
        continue;
      }
    }
    const posted = await discordFetch(botToken, `/channels/${channel.id}/messages`, {
      method: "POST",
      body,
    });
    if (!posted.ok) {
      const text = await posted.text();
      const denied = posted.status === 403;
      return {
        ids,
        error: denied
          ? "The bot cannot send messages in that channel. Allow it View Channel, Send Messages, and Embed Links."
          : `Post ${posted.status} ${text.slice(0, 180)}`,
      };
    }
    const created = (await posted.json()) as { id?: string };
    if (!created.id) return { ids, error: "Discord returned no message id" };
    ids.push(created.id);
    if (i === 0) {
      await discordFetch(botToken, `/channels/${channel.id}/pins/${created.id}`, { method: "PUT" });
    }
    await sleep(400);
  }

  for (const stale of previousIds.slice(packs.length)) {
    await discordFetch(botToken, `/channels/${channel.id}/messages/${stale}`, { method: "DELETE" });
  }
  return { ids };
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
    const invokeKey = Deno.env.get("DISCORD_FEED_INVOKE_KEY");

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }

    const authHeader = req.headers.get("Authorization") || "";
    let allow = authorized(req, serviceRoleKey, invokeKey);
    if (!allow && authHeader) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user } } = await userClient.auth.getUser();
      if (user) {
        const { data: adminFlag } = await userClient.rpc("is_gpsl_admin");
        if (adminFlag === true) allow = true;
        if (!allow && (user.email || "").toLowerCase() === GPSL_ADMIN_EMAIL) {
          allow = true;
        }
      }
    }
    if (!allow) return jsonResponse({ error: "Unauthorized" }, 401);
    if (!botToken || !guildId) {
      return jsonResponse({ error: "Missing DISCORD_BOT_TOKEN or DISCORD_GUILD_ID" }, 500);
    }

    const listRes = await discordFetch(botToken, `/guilds/${guildId}/channels`);
    if (!listRes.ok) {
      const text = await listRes.text();
      return jsonResponse({ error: `List channels ${listRes.status} ${text.slice(0, 180)}` }, 502);
    }
    const channels = (await listRes.json()) as DiscordChannel[];
    const discordHome = findChannel(channels, ["discordindex", "index", "channelindex", "wheretogo"]);
    const gpslHome = findChannel(channels, ["gpslindex"]);
    if (!discordHome && !gpslHome) {
      return jsonResponse({
        error: "No Discord Index or GPSL Index channel. Name them Discord Index and GPSL Index, and allow the bot to send messages there.",
      }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);
    const { data: settings, error: settingsError } = await admin
      .from("gpsl_discord_channel_index_settings")
      .select("message_ids, content_hash, site_message_ids, site_content_hash")
      .eq("id", 1)
      .maybeSingle();
    if (settingsError) {
      return jsonResponse(
        {
          error: settingsError.message,
          hint: "Run supabase/sql/patches/discord_gpsl_index_20261128.sql",
        },
        500
      );
    }

    const result: Record<string, unknown> = { ok: true };

    if (discordHome) {
      const embeds = buildEmbeds(channels);
      const packs = packMessages(embeds);
      const hash = embedHash(embeds);
      const previousIds = Array.isArray(settings?.message_ids)
        ? (settings.message_ids as string[])
        : [];
      if (settings?.content_hash === hash && previousIds.length === packs.length) {
        result.discord = {
          unchanged: true,
          channel_id: discordHome.id,
          channel_name: discordHome.name,
          messages: previousIds.length,
        };
      } else {
        const posted = await syncChannelMessages(
          botToken,
          discordHome,
          packs,
          previousIds,
          "GPSL channels. The bot updates this list."
        );
        if (posted.error) {
          result.discord = {
            error: posted.error,
            channel_id: discordHome.id,
            channel_name: discordHome.name,
          };
        } else {
          const { error: saveError } = await admin
            .from("gpsl_discord_channel_index_settings")
            .update({
              message_ids: posted.ids,
              content_hash: hash,
              updated_at: new Date().toISOString(),
            })
            .eq("id", 1);
          result.discord = saveError
            ? { error: saveError.message, posted: posted.ids }
            : {
              channel_id: discordHome.id,
              channel_name: discordHome.name,
              messages: posted.ids,
              sections: embeds.length,
            };
        }
      }
    }

    if (gpslHome) {
      const calendar = await loadCalendar(admin);
      const embeds = buildGpslEmbeds(calendar.active, calendar.next);
      const packs = packMessages(embeds);
      const hash = embedHash(embeds);
      const previousIds = Array.isArray(settings?.site_message_ids)
        ? (settings.site_message_ids as string[])
        : [];
      if (settings?.site_content_hash === hash && previousIds.length === packs.length) {
        result.gpsl = {
          unchanged: true,
          channel_id: gpslHome.id,
          channel_name: gpslHome.name,
          messages: previousIds.length,
          month: calendar.active?.gpsl_month || null,
        };
      } else {
        const posted = await syncChannelMessages(
          botToken,
          gpslHome,
          packs,
          previousIds,
          "GPSL site. Where to click. The bot updates this when the month changes."
        );
        if (posted.error) {
          result.gpsl = {
            error: posted.error,
            channel_id: gpslHome.id,
            channel_name: gpslHome.name,
          };
        } else {
          const { error: saveError } = await admin
            .from("gpsl_discord_channel_index_settings")
            .update({
              site_message_ids: posted.ids,
              site_content_hash: hash,
              updated_at: new Date().toISOString(),
            })
            .eq("id", 1);
          result.gpsl = saveError
            ? { error: saveError.message, posted: posted.ids }
            : {
              channel_id: gpslHome.id,
              channel_name: gpslHome.name,
              messages: posted.ids,
              sections: embeds.length,
              month: calendar.active?.gpsl_month || null,
            };
        }
      }
    } else {
      result.gpsl = { error: "No channel named GPSL Index." };
    }

    const discordError = (result.discord as { error?: string } | undefined)?.error;
    const gpslError = (result.gpsl as { error?: string } | undefined)?.error;
    if (discordError && gpslError) {
      return jsonResponse(result, 502);
    }
    return jsonResponse(result);
  } catch (e) {
    console.error("discord-channel-index:", e);
    return jsonResponse(
      { error: e instanceof Error ? e.message : String(e) },
      500
    );
  }
});
