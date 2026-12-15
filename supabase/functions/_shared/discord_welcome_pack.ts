/** Welcome pack copy + Discord DM / Great Hall helpers. */

export const GPSL_SITE = "https://gpsuperleague.github.io/GPSL";
/** Square GPSL mark for Discord author icons (wide wordmark gets crushed). */
export const GPSL_BADGE =
  "https://omyyogfumrjoaweuawjn.supabase.co/storage/v1/object/public/owner-badges/gpsl-icon.png";
export const GPSL_ORANGE = 0xff9900;

export type WelcomePackAudience = "visitor" | "member";

/** Matches public.gpsl_owner_intake_mode(): live season → mid_season, else pre_season. */
export type WelcomeIntakeMode = "mid_season" | "pre_season";

export type WelcomePackContext = {
  audience?: WelcomePackAudience;
  /** mid_season → claim vacant + handpick; pre_season → wait for club auction. */
  intakeMode?: WelcomeIntakeMode | null;
  /** Reserved for callers; phase copy no longer embeds the label. */
  seasonLabel?: string | null;
};

function link(label: string, path: string): string {
  const href = path.startsWith("http") ? path : `${GPSL_SITE}/${path.replace(/^\//, "")}`;
  return `[${label}](${href})`;
}

function packContext(ctx: WelcomePackContext | WelcomePackAudience = "visitor"): WelcomePackContext {
  return typeof ctx === "string" ? { audience: ctx } : ctx || {};
}

const FRIENDLIES_CHANNEL =
  "https://discord.com/channels/1483974134361886802/1572203558500311040";
const VIDEOS_CHANNEL =
  "https://discord.com/channels/1483974134361886802/1572211108230463639";
const QA_CHANNEL =
  "https://discord.com/channels/1483974134361886802/1536360993368580136";

/** Structured pack used for embeds (and plain-text fallback). */
export function welcomePackSections(
  ctx: WelcomePackContext | WelcomePackAudience = "visitor"
): {
  pitch: string;
  links: string;
  stagesIntro: string;
  stages: Array<{ name: string; value: string }>;
  then: string;
} {
  packContext(ctx);
  return {
    pitch:
      "Want a club — match nights, a boardroom to impress, Europe if you earn it? Hit expectations → prestige. Miss them → pressure.",
    links: [
      link("Browse", "login.html"),
      link("Apply", "join_gpsl.html"),
      link("Guide", "getting_started.html"),
      `[Q&A](${QA_CHANNEL})`,
    ].join(" · "),
    stagesIntro: `**Stages to qualify first** — complete on ${link("qualifying", "qualifying.html")}:`,
    stages: [
      {
        name: "1",
        value: "Set your tag, availability & how you found us.",
      },
      {
        name: "2",
        value: `Play 5 friendlies — matchday rules on qualifying. Arrange via [Discord](${FRIENDLIES_CHANNEL}) or ${link("GPSL Chat", "chat.html?room=friendlies")}.`,
      },
      {
        name: "3",
        value: `Film the final friendly — checklist on qualifying. Upload via [Discord](${VIDEOS_CHANNEL}) or ${link("GPSL", "qualifying.html")}.`,
      },
      {
        name: "4",
        value:
          "Waiting list — in season choose a vacant club, or await next season’s new-owner auctions.",
      },
    ],
    then: "Kick-offs, check-in, play, film, results. Chase the boardroom — prestige follows.",
  };
}

/** Plain-text pack (fallback / previews). */
export function welcomePackParts(ctx: WelcomePackContext | WelcomePackAudience = "visitor"): string[] {
  const s = welcomePackSections(ctx);
  const body = [
    s.pitch,
    "",
    s.links,
    "",
    s.stagesIntro,
    ...s.stages.map((st) => `**${st.name}** ${st.value}`),
    "",
    `**Then** ${s.then}`,
  ].join("\n");

  return [body];
}

export function welcomePackBody(ctx: WelcomePackContext | WelcomePackAudience = "visitor"): string {
  return welcomePackParts(ctx).join("\n\n");
}

/** GPSL-themed Discord embed for DM + Great Hall. */
export function welcomePackEmbed(
  ctx: WelcomePackContext | WelcomePackAudience = "visitor"
): Record<string, unknown> {
  const s = welcomePackSections(ctx);
  return {
    // Square badge left of brand line (Discord author icons are tiny squares).
    author: {
      name: "GP Super League",
      icon_url: GPSL_BADGE,
      url: GPSL_SITE,
    },
    title: "Welcome to GPSL",
    description: [s.pitch, "", s.links, "", s.stagesIntro].join("\n").slice(0, 4096),
    color: GPSL_ORANGE,
    fields: [
      ...s.stages.map((st) => ({
        name: st.name.slice(0, 256),
        value: st.value.slice(0, 1024),
        inline: false,
      })),
      {
        name: "Then",
        value: s.then.slice(0, 1024),
        inline: false,
      },
    ],
    footer: { text: "GPSL · Qualifying & arrivals" },
    timestamp: new Date().toISOString(),
    url: `${GPSL_SITE}/qualifying.html`,
  };
}

/** Default Visitor copy (static fallback when intake mode unknown). */
export const WELCOME_PACK_BODY = welcomePackBody("visitor");

/** @deprecated use WELCOME_PACK_BODY / welcomePackBody */
export const WELCOME_PACK_CONTENT = WELCOME_PACK_BODY;

const DISCORD_API = "https://discord.com/api/v10";

export function welcomePackMessages(
  discordUserId: string,
  ctx: WelcomePackContext | WelcomePackAudience = "visitor"
): string[] {
  const [body] = welcomePackParts(ctx);
  return [`${welcomeHello(discordUserId)}\n\n${body}`];
}

export function welcomePackWithMention(
  discordUserId: string,
  ctx: WelcomePackContext | WelcomePackAudience = "visitor"
): string {
  return welcomePackMessages(discordUserId, ctx).join("\n\n");
}

/** Message content — Discord pings from `<@id>`. Dynamic per joiner. */
export function welcomeHello(
  discordUserId: string,
  _forChannel = false
): string {
  const id = String(discordUserId || "").trim();
  if (!id) return "**Welcome to GPSL**";
  return `**Welcome to GPSL** <@${id}> who joined`;
}

export async function discordApi(
  botToken: string,
  path: string,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {
  const res = await fetch(`${DISCORD_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text };
}

export async function resolveGreatHallChannelId(
  botToken: string,
  guildId: string
): Promise<string | null> {
  const fromEnv = (
    Deno.env.get("DISCORD_GREAT_HALL_CHANNEL_ID") ||
    Deno.env.get("DISCORD_WELCOME_CHANNEL_ID") ||
    ""
  ).trim();
  if (fromEnv) return fromEnv;

  const res = await discordApi(botToken, `/guilds/${guildId}/channels`);
  if (!res.ok || !Array.isArray(res.json)) return null;

  const channels = res.json as Array<{
    id?: string;
    name?: string;
    type?: number;
  }>;
  // Guild text = 0
  const textChannels = channels.filter((c) => c.type === 0 && c.id && c.name);
  // Discord channel names often use Mathematical Bold (𝐓𝐡𝐞-𝐆𝐫𝐞𝐚𝐭-𝐇𝐚𝐥𝐥).
  const foldMath = (s: string) => {
    let out = "";
    for (const ch of s) {
      const cp = ch.codePointAt(0)!;
      const blocks: Array<[number, number, number]> = [
        [0x1d400, 0x1d419, 65], // bold A–Z
        [0x1d41a, 0x1d433, 97], // bold a–z
        [0x1d434, 0x1d44d, 65], // italic A–Z
        [0x1d44e, 0x1d467, 97],
        [0x1d468, 0x1d481, 65], // bold italic A–Z
        [0x1d482, 0x1d49b, 97],
        [0x1d5d4, 0x1d5ed, 65], // sans bold A–Z
        [0x1d5ee, 0x1d607, 97],
        [0x1d63c, 0x1d655, 65], // sans bold italic A–Z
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
    return out;
  };
  const norm = (s: string) =>
    foldMath(s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");

  const preferredExact = [
    "greathall",
    "thegreathall",
    "greathallgpsl",
    "gpslgreathall",
    "welcome",
    "arrivals",
  ];
  for (const key of preferredExact) {
    const hit = textChannels.find((c) => norm(String(c.name)) === key);
    if (hit?.id) return String(hit.id);
  }
  // Fuzzy: channel name contains "great" + "hall", or greathall
  const fuzzy = textChannels.find((c) => {
    const n = norm(String(c.name));
    return (
      n.includes("greathall") ||
      (n.includes("great") && n.includes("hall"))
    );
  });
  if (fuzzy?.id) return String(fuzzy.id);
  return null;
}

/** Admin helper: list text channels + which one resolveGreatHall would pick. */
export async function listGreatHallCandidates(
  botToken: string,
  guildId: string
): Promise<{
  resolved_id: string | null;
  from_env: string | null;
  text_channels: Array<{ id: string; name: string }>;
}> {
  const fromEnv = (
    Deno.env.get("DISCORD_GREAT_HALL_CHANNEL_ID") ||
    Deno.env.get("DISCORD_WELCOME_CHANNEL_ID") ||
    ""
  ).trim() || null;

  const res = await discordApi(botToken, `/guilds/${guildId}/channels`);
  const text_channels: Array<{ id: string; name: string }> = [];
  if (res.ok && Array.isArray(res.json)) {
    for (const c of res.json as Array<{
      id?: string;
      name?: string;
      type?: number;
    }>) {
      if (c.type === 0 && c.id && c.name) {
        text_channels.push({ id: String(c.id), name: String(c.name) });
      }
    }
    text_channels.sort((a, b) => a.name.localeCompare(b.name));
  }

  const resolved_id = fromEnv || (await resolveGreatHallChannelId(botToken, guildId));
  return { resolved_id, from_env: fromEnv, text_channels };
}

async function postWelcomeMessage(
  botToken: string,
  channelId: string,
  discordUserId: string,
  opts: {
    content: string;
    embed?: Record<string, unknown>;
  }
): Promise<{ ok: boolean; error?: string; message_id?: string }> {
  const payload: Record<string, unknown> = {
    content: opts.content.slice(0, 2000),
    allowed_mentions: { parse: [], users: [discordUserId] },
  };
  if (opts.embed) payload.embeds = [opts.embed];

  const msg = await discordApi(botToken, `/channels/${channelId}/messages`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!msg.ok && msg.status !== 200) {
    return {
      ok: false,
      error: `${msg.status}: ${msg.text.slice(0, 160)}`,
    };
  }
  return {
    ok: true,
    message_id: String((msg.json as { id?: string })?.id || "") || undefined,
  };
}

/** Edit an existing Great Hall / channel welcome post in place (bot's own message). */
export async function editWelcomeMessage(
  botToken: string,
  channelId: string,
  messageId: string,
  discordUserId: string,
  ctx: WelcomePackContext | WelcomePackAudience = "visitor"
): Promise<{ ok: boolean; error?: string }> {
  const payload: Record<string, unknown> = {
    content: welcomeHello(discordUserId, true).slice(0, 2000),
    embeds: [welcomePackEmbed(ctx)],
    allowed_mentions: { parse: [], users: [discordUserId] },
  };
  const msg = await discordApi(
    botToken,
    `/channels/${channelId}/messages/${messageId}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
  if (!msg.ok && msg.status !== 200) {
    return {
      ok: false,
      error: `${msg.status}: ${msg.text.slice(0, 160)}`,
    };
  }
  return { ok: true };
}

export async function sendWelcomeDm(
  botToken: string,
  discordUserId: string,
  content?: string,
  ctx: WelcomePackContext | WelcomePackAudience = "visitor"
): Promise<{ ok: boolean; channel_id?: string; error?: string }> {
  const dm = await discordApi(botToken, "/users/@me/channels", {
    method: "POST",
    body: JSON.stringify({ recipient_id: discordUserId }),
  });
  if (!dm.ok) {
    return {
      ok: false,
      error: `dm_open_${dm.status}: ${dm.text.slice(0, 160)}`,
    };
  }
  const channelId = String(
    (dm.json as { id?: string })?.id || ""
  ).trim();
  if (!channelId) {
    return { ok: false, error: "dm_channel_missing" };
  }

  // Custom content = plain fallback; otherwise branded embed + short hello.
  const posted = content
    ? await postWelcomeMessage(botToken, channelId, discordUserId, {
        content,
      })
    : await postWelcomeMessage(botToken, channelId, discordUserId, {
        content: welcomeHello(discordUserId, false),
        embed: welcomePackEmbed(ctx),
      });
  if (!posted.ok) {
    return {
      ok: false,
      channel_id: channelId,
      error: `dm_send_${posted.error}`,
    };
  }
  return { ok: true, channel_id: channelId };
}

export async function sendWelcomeChannel(
  botToken: string,
  guildId: string,
  discordUserId: string,
  channelId?: string | null,
  ctx: WelcomePackContext | WelcomePackAudience = "visitor"
): Promise<{
  ok: boolean;
  channel_id?: string;
  message_id?: string;
  skipped?: string;
  error?: string;
}> {
  const resolved =
    (channelId && String(channelId).trim()) ||
    (await resolveGreatHallChannelId(botToken, guildId));
  if (!resolved) {
    return {
      ok: false,
      skipped: "great_hall_channel_not_found",
      error:
        "Set DISCORD_GREAT_HALL_CHANNEL_ID or name a text channel great-hall",
    };
  }

  const posted = await postWelcomeMessage(botToken, resolved, discordUserId, {
    content: welcomeHello(discordUserId, true),
    embed: welcomePackEmbed(ctx),
  });
  if (!posted.ok) {
    return {
      ok: false,
      channel_id: resolved,
      error: `channel_send_${posted.error}`,
    };
  }
  return {
    ok: true,
    channel_id: resolved,
    message_id: posted.message_id,
  };
}

export async function ensureVisitorRole(
  botToken: string,
  guildId: string,
  discordUserId: string,
  visitorRoleId: string,
  memberRoleId: string,
  ownerRoleId: string
): Promise<{ ok: boolean; assigned: boolean; skipped?: string; error?: string }> {
  const member = await discordApi(
    botToken,
    `/guilds/${guildId}/members/${discordUserId}`
  );
  if (member.status === 404) {
    return { ok: false, assigned: false, skipped: "not_in_guild" };
  }
  if (!member.ok) {
    return {
      ok: false,
      assigned: false,
      error: `member_lookup_${member.status}`,
    };
  }
  const roles = new Set<string>(
    Array.isArray((member.json as { roles?: string[] })?.roles)
      ? ((member.json as { roles: string[] }).roles || []).map(String)
      : []
  );
  if (
    (ownerRoleId && roles.has(ownerRoleId)) ||
    (memberRoleId && roles.has(memberRoleId))
  ) {
    return { ok: true, assigned: false, skipped: "already_member_or_owner" };
  }
  if (visitorRoleId && roles.has(visitorRoleId)) {
    return { ok: true, assigned: false, skipped: "already_visitor" };
  }
  if (!visitorRoleId) {
    return { ok: true, assigned: false, skipped: "visitor_role_not_configured" };
  }
  const put = await discordApi(
    botToken,
    `/guilds/${guildId}/members/${discordUserId}/roles/${visitorRoleId}`,
    { method: "PUT" }
  );
  if (put.ok || put.status === 204) {
    return { ok: true, assigned: true };
  }
  return {
    ok: false,
    assigned: false,
    error: `assign_visitor_${put.status}: ${put.text.slice(0, 160)}`,
  };
}
