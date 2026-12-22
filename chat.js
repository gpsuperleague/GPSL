import {
  supabase,
  initGlobal,
  getAuthUserFast,
  isGpslAdminUser,
  refreshChatNavBadge,
  GLOBAL_JS_VERSION,
} from "./global.js";
import { bindPushToggleButton, kickPushDispatch } from "./push_notifications.js?v=20261209-per-device";
import {
  renderSystemCard,
  systemCardFoldSummary,
} from "./chat_system_cards.js?v=20261211-card-fold";

const MAX_CHARS = 500;
const POLL_MS = 4000;
/** Full-page Chat rooms — docks on other pages keep their own room keys. */
const CHAT_ROOMS = {
  league: {
    key: "league",
    title: "Chat",
    tagline: "League room — owners, members & visitors",
  },
  matchday: {
    key: "matchday",
    title: "Matchday",
    tagline: "Live results, 9pm tables, room numbers and kick-off prompts",
  },
  friendlies: {
    key: "friendlies",
    title: "Friendlies",
    tagline: "Dual-confirm with @TagA 2 - 1 @TagB (clubs or clubless members)",
  },
  transfers: {
    key: "transfers",
    title: "Transfers",
    tagline: "Sky desk — live only in Jun–Aug / Jan while the window is open",
  },
  dms: {
    key: "dms",
    title: "DMs",
    tagline: "Private fixture chats — only the two club owners",
  },
};
let chatRoom = "league";
/** Open private fixture room. Null while the DMs list is showing. */
let activeDmId = null;
let activeDmRoom = null;
let dmRooms = [];
/** Cached Transfers room gate (Jun/Jul/Aug/Jan UK + transfer_window_open). */
let transfersRoomStatus = {
  open: false,
  blurb: "Transfers chat opens in June, July, August, and January (UK).",
  reason: "unknown",
};
/** Same set as Natter (server may refresh via natter_allowed_reaction_emojis). */
const REACTION_EMOJIS = [
  "👍", "😂", "🔥", "⚽", "👏", "❤️",
  "🥅", "🧤", "🥇", "🥈", "🏆", "🏟️", "🚩", "🟥", "🟨",
  "💥", "💨", "🧊", "🕶️", "🧠", "🪄", "🕰️", "⏱️", "🧨",
  "😍", "🤯", "😤", "😎", "😱", "🤩", "😡", "🤔", "🥳", "😭",
  "🧢", "👕", "🧣", "🎽", "🧭", "🏴", "🗺️", "🧾", "💼",
  "🧍‍♂️🧍‍♀️",
  "gpsl:empty-pockets", "💯", "💵", "🤷‍♂️",
  "💬", "🗣️", "📣", "🧍‍♂️💬", "🕺", "🎤", "🧃", "🪩", "🧱", "🧩",
];

const CUSTOM_REACTIONS = {
  "gpsl:empty-pockets": {
    src: "images/natter/empty-pockets.svg",
    label: "Empty pockets",
  },
};

async function loadReactionEmojis() {
  try {
    const { data, error } = await supabase.rpc("natter_allowed_reaction_emojis");
    if (error || !Array.isArray(data) || !data.length) return;
    REACTION_EMOJIS.splice(0, REACTION_EMOJIS.length, ...data);
  } catch {
    /* keep local defaults */
  }
}

let me = null;
let isStaff = false;
let messages = [];
let pollTimer = null;
let reactTargetId = null;
let sending = false;
let mentionHits = [];
let mentionIndex = -1;
let mentionQuery = null;
let mentionStart = -1;
let mentionTimer = null;
let pendingGifUrl = null;
let pendingGifPreview = null;
let tenorNext = null;
let tenorQuery = "";
let tenorLoading = false;
let pollTick = 0;
/** Once GIF search returns results, never nag for the API key again this session. */
let gifSearchReady = false;
let mentionNotices = [];
let pendingReply = null;
let editingMessageId = null;
/** Draft text while editing — survives accidental re-renders. */
let editingDraft = null;
const CHAT_PAGE_SIZE = 20;
let chatPage = null; // null = ask server for landing page
let chatTotalPages = 1;
let chatTotalCount = 0;
let lastReadMessageId = null;
let firstUnreadId = null;
let unreadCount = 0;
let markReadTimer = null;
/** User is watching the live bottom — only then may poll stick to latest. */
let stickToLatest = true;
/** Bumps on every page load so stale poll/jump responses cannot overwrite a newer one. */
let chatLoadSeq = 0;

function sameChatUser(a, b) {
  const x = String(a || "").trim().toLowerCase();
  const y = String(b || "").trim().toLowerCase();
  return Boolean(x && y && x === y);
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clubBadgeUrl(short) {
  const code = String(short || "").trim().toUpperCase();
  return code ? `images/club_badges/${code}.png` : null;
}

const CHAT_GROUP_TAGS = new Set(["everyone", "owners", "members", "visitors"]);

function trimShareUrlTrail(full) {
  let url = String(full || "");
  let trail = "";
  while (/[),.;!?]$/.test(url)) {
    trail = url.slice(-1) + trail;
    url = url.slice(0, -1);
  }
  return { url, trail };
}

function isChatShareHref(url) {
  try {
    const u = new URL(url, window.location.href);
    return /\/chat\.html$/i.test(u.pathname) || /chat\.html$/i.test(u.pathname);
  } catch {
    return /chat\.html/i.test(String(url || ""));
  }
}

function parseChatShareLabel(label) {
  const raw = String(label || "").trim();
  if (!raw) return { room: "", when: "", snip: "" };
  // "Matchday · 10 Dec, 16:18 — yep…"
  const full = raw.match(/^(.+?)\s*·\s*(.+?)\s*[—–-]\s*(.+)$/);
  if (full) {
    return {
      room: full[1].trim(),
      when: full[2].trim(),
      snip: full[3].trim().replace(/^["“]|["”]$/g, ""),
    };
  }
  const roomOnly = raw.match(/^(.+?)\s+room$/i);
  if (roomOnly) return { room: roomOnly[1].trim(), when: "", snip: "" };
  return { room: raw, when: "", snip: "" };
}

function renderChatShareChip(url, label) {
  const parts = parseChatShareLabel(label);
  let room = parts.room;
  let when = parts.when;
  let snip = parts.snip;
  if (!room) {
    try {
      const u = new URL(url, window.location.href);
      const key = normalizeChatRoom(u.searchParams.get("room") || "league");
      room = (CHAT_ROOMS[key] || CHAT_ROOMS.league).title;
      if (!snip && u.searchParams.get("msg")) snip = "Open message";
      else if (!snip) snip = "Open room";
    } catch {
      room = "Chat";
    }
  }
  return (
    `<a class="chat-share-chip" href="${escapeHtml(url)}">` +
    `<span class="chat-share-chip-room">${escapeHtml(room)}</span>` +
    (when ? `<span class="chat-share-chip-when">${escapeHtml(when)}</span>` : "") +
    (snip ? `<span class="chat-share-chip-snip">${escapeHtml(snip)}</span>` : "") +
    `</a>`
  );
}

/** Long / multi-line posts start collapsed to one line with a +/- fold control. */
const CHAT_FOLD_CHARS = 88;
/** Keys like "body:123" / "reply:123" stay open across feed re-renders. */
const chatFoldOpen = new Set();

function chatTextNeedsFold(text) {
  const s = String(text || "");
  if (!s) return false;
  if (s.includes("\n")) return true;
  return s.trim().length > CHAT_FOLD_CHARS;
}

function chatFoldKey(kind, id) {
  return `${String(kind || "")}:${Number(id)}`;
}

function wrapChatFold({ kind, id, innerHtml, wrapClass }) {
  const key = chatFoldKey(kind, id);
  const open = chatFoldOpen.has(key);
  const label = open ? "Collapse" : "Expand";
  return (
    `<div class="${wrapClass} ${open ? "is-expanded" : "is-collapsed"}" data-chat-fold-wrap="${escapeHtml(key)}">` +
    innerHtml +
    `<button type="button" class="chat-msg-fold" data-chat-fold="${escapeHtml(kind)}" data-chat-fold-id="${Number(id)}" aria-expanded="${open ? "true" : "false"}" title="${label}" aria-label="${label}">${open ? "−" : "+"}</button>` +
    `</div>`
  );
}

function toggleChatFold(btn) {
  const kind = String(btn?.dataset?.chatFold || "");
  const id = Number(btn?.dataset?.chatFoldId);
  if (!kind || !id) return;
  const key = chatFoldKey(kind, id);
  const wrap =
    btn.closest("[data-chat-fold-wrap]") ||
    document.querySelector(`[data-chat-fold-wrap="${key.replace(/"/g, "")}"]`);
  const open = !chatFoldOpen.has(key);
  if (open) chatFoldOpen.add(key);
  else chatFoldOpen.delete(key);
  if (wrap) {
    wrap.classList.toggle("is-expanded", open);
    wrap.classList.toggle("is-collapsed", !open);
  }
  btn.textContent = open ? "−" : "+";
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  const label = open ? "Collapse" : "Expand";
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

function formatChatBody(text) {
  const raw = String(text ?? "");
  if (!raw) return "";
  const myTag = String(me?.display_tag || "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();

  // Pull out labelled chat share pastes before escaping:
  // Matchday · 10 Dec, 16:18 — yep… https://…/chat.html?room=matchday&msg=1
  const chips = [];
  let work = raw.replace(
    /(^|[\n\s])([^\n]+?)\s+(https?:\/\/[^\s]+chat\.html[^\s]*)/gi,
    (full, pre, label, urlRaw) => {
      const { url, trail } = trimShareUrlTrail(urlRaw);
      if (!isChatShareHref(url)) return full;
      const i = chips.length;
      chips.push(renderChatShareChip(url, label.trim()));
      return `${pre}%%GPSLCHIP${i}%%${trail}`;
    }
  );

  let html = escapeHtml(work).replace(
    /(^|[\s([{])@([A-Za-z0-9_.\-]{2,48})/g,
    (_, pre, tag) => {
      const lower = String(tag).toLowerCase();
      const group = CHAT_GROUP_TAGS.has(lower);
      const mine = myTag && lower === myTag;
      const cls = [
        "chat-at",
        group ? "chat-at-group" : "",
        mine ? "chat-at-me" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `${pre}<span class="${cls}">@${tag}</span>`;
    }
  );

  // Bare http(s) links (incl. unlabelled chat.html).
  html = html.replace(/(https?:\/\/[^\s<]+)/gi, (full) => {
    const { url, trail } = trimShareUrlTrail(full);
    if (!/^https?:\/\//i.test(url)) return full;
    if (isChatShareHref(url)) {
      return renderChatShareChip(url, "") + trail;
    }
    return (
      `<a class="chat-inline-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`
    );
  });

  chips.forEach((chip, i) => {
    html = html.split(`%%GPSLCHIP${i}%%`).join(chip);
  });
  return html;
}

/** Absolute link to a room and/or message — pasteable into other chats. */
function chatShareUrl({ room = chatRoom, msgId = null, page = null } = {}) {
  const url = new URL("chat.html", window.location.href);
  if (activeDmId) {
    url.searchParams.set("dm", String(activeDmId));
    url.searchParams.delete("room");
  } else {
    url.searchParams.delete("dm");
    const r = normalizeChatRoom(room);
    if (r && r !== "league") url.searchParams.set("room", r);
    else url.searchParams.delete("room");
  }
  const mid = Number(msgId);
  if (mid) url.searchParams.set("msg", String(mid));
  else url.searchParams.delete("msg");
  const pg = Number(page);
  if (mid && pg > 0) url.searchParams.set("page", String(pg));
  else url.searchParams.delete("page");
  return url.href;
}

function messageSharePaste(m, room = chatRoom) {
  const meta = CHAT_ROOMS[normalizeChatRoom(room)] || CHAT_ROOMS.league;
  const when = formatWhen(m?.created_at) || "";
  let snip = String(m?.body || "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!snip && m?.gif_url) snip = "GIF";
  if (!snip && m?.payload) snip = "System update";
  if (!snip) snip = "Message";
  if (snip.length > 72) snip = `${snip.slice(0, 69)}…`;
  const url = chatShareUrl({
    room,
    msgId: m?.id,
    page: chatPage || null,
  });
  return `${meta.title} · ${when} — ${snip} ${url}`;
}

function roomSharePaste(room = chatRoom) {
  if (activeDmId) {
    const name = dmTitle(activeDmRoom);
    return `${name} DM ${chatShareUrl({ room: "dms" })}`;
  }
  const meta = CHAT_ROOMS[normalizeChatRoom(room)] || CHAT_ROOMS.league;
  return `${meta.title} room ${chatShareUrl({ room })}`;
}

function dmTitle(room) {
  const tag = String(room?.opp_owner_tag || "")
    .replace(/^@/, "")
    .trim();
  if (tag) return tag;
  if (room?.opp_vacant) return "Vacant";
  return room?.opp_club_name || "Private chat";
}

async function fillDmOwnerTags(rooms) {
  const list = (rooms || []).filter((room) => room && !String(room.opp_owner_tag || "").trim());
  const shorts = [
    ...new Set(list.map((room) => String(room.opp_club_short_name || "").trim()).filter(Boolean)),
  ];
  if (!shorts.length) return rooms;
  const { data, error } = await supabase.from("Clubs").select("ShortName, owner, owner_id").in("ShortName", shorts);
  if (error || !Array.isArray(data)) return rooms;
  const tags = new Map();
  for (const row of data) {
    const tag = String(row.owner || "").trim();
    if (!tag) continue;
    tags.set(String(row.ShortName || "").trim(), tag);
    tags.set(String(row.ShortName || "").trim().toUpperCase(), tag);
  }
  for (const room of list) {
    const key = String(room.opp_club_short_name || "").trim();
    const tag = tags.get(key) || tags.get(key.toUpperCase());
    if (tag) room.opp_owner_tag = tag;
  }
  return rooms;
}

function setComposeVisible(on) {
  const compose = document.getElementById("chatCompose");
  if (compose) compose.hidden = !on;
  const bar = document.getElementById("chatDmToolbar");
  if (bar) bar.hidden = !(on && activeDmId);
}

async function refreshDmList() {
  const { data, error } = await supabase.rpc("gpsl_dm_list");
  if (error || !data?.ok) {
    dmRooms = [];
    if (error && !/gpsl_dm_list|schema cache|could not find/i.test(error.message || "")) {
      setError(error.message || "Could not load DMs.");
    }
    return dmRooms;
  }
  dmRooms = Array.isArray(data.rooms) ? data.rooms.filter(Boolean) : [];
  await fillDmOwnerTags(dmRooms);
  return dmRooms;
}

function renderDmList() {
  const feed = document.getElementById("chatFeed");
  if (!feed) return;
  setComposeVisible(false);
  if (!dmRooms.length) {
    feed.innerHTML =
      `<p class="chat-empty">No private chats yet. Open one from Club Wire with the chat icon next to a fixture.</p>`;
    return;
  }
  feed.innerHTML =
    `<div class="chat-dm-list">` +
    dmRooms
      .map((room) => {
        const last = room.last_message;
        const preview = last
          ? last.body || (last.gif_url ? "GIF" : "Message")
          : "No messages yet";
        const unread = Number(room.unread_count) || 0;
        return (
          `<div class="chat-dm-row">` +
          `<button type="button" class="chat-dm-open" data-dm-open="${escapeHtml(String(room.id))}">` +
          `<strong>${escapeHtml(dmTitle(room))}${unread ? ` · ${unread} new` : ""}</strong>` +
          `<span>${escapeHtml(String(preview).slice(0, 90))}</span>` +
          `</button>` +
          `<button type="button" class="chat-dm-del" data-dm-del="${escapeHtml(String(room.id))}">Delete</button>` +
          `</div>`
        );
      })
      .join("") +
    `</div>`;
}

async function showDmList() {
  activeDmId = null;
  activeDmRoom = null;
  chatRoom = "dms";
  messages = [];
  syncRoomChrome();
  setComposeVisible(false);
  const feed = document.getElementById("chatFeed");
  if (feed) feed.innerHTML = `<p class="chat-empty">Loading DMs…</p>`;
  await refreshDmList();
  renderDmList();
}

async function openDmRoom(roomId) {
  const id = Number(roomId);
  if (!Number.isFinite(id) || id <= 0) return;
  activeDmId = id;
  chatRoom = "dms";
  messages = [];
  chatPage = null;
  stickToLatest = true;
  clearPendingReply();
  syncRoomChrome();
  setComposeVisible(true);
  const feed = document.getElementById("chatFeed");
  if (feed) feed.innerHTML = `<p class="chat-empty">Loading private chat…</p>`;
  await loadChatPage({ page: null, stickBottom: true, scrollToNew: true, markRead: true });
}

async function deleteDmRoom(roomId) {
  const id = Number(roomId);
  if (!Number.isFinite(id) || id <= 0) return;
  if (!confirm("Delete this private chat for both owners?")) return;
  const { data, error } = await supabase.rpc("gpsl_dm_delete_room", { p_room_id: id });
  if (error || !data?.ok) {
    setHint(error?.message || "Could not delete that chat.", true);
    return;
  }
  if (Number(activeDmId) === id) {
    await showDmList();
    return;
  }
  await refreshDmList();
  renderDmList();
}

async function copyChatLink(text, okHint) {
  const value = String(text || "").trim();
  if (!value) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setHint(okHint || "Link copied — paste it in another chat.");
    return true;
  } catch (err) {
    console.warn("copyChatLink", err);
    setHint("Could not copy — long-press the address bar instead.", true);
    return false;
  }
}

function hideMentions() {
  const panel = document.getElementById("chatMentionPanel");
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = "";
  }
  mentionHits = [];
  mentionIndex = -1;
  mentionQuery = null;
  mentionStart = -1;
}

function renderMentionPanel() {
  const panel = document.getElementById("chatMentionPanel");
  if (!panel) return;
  if (!mentionHits.length) {
    panel.hidden = false;
    panel.innerHTML = `<div class="chat-mention-empty">No matching tags</div>`;
    return;
  }
  panel.hidden = false;
  panel.innerHTML = mentionHits
    .map((h, i) => {
      const isGroup = h.kind === "group" || CHAT_GROUP_TAGS.has(String(h.tag || "").toLowerCase());
      const badge = !isGroup ? clubBadgeUrl(h.club_short_name) : null;
      const active = i === mentionIndex ? " active" : "";
      const clubSub = [h.club_name, h.club_short_name].filter(Boolean).join(" · ");
      const sub = isGroup
        ? h.label || h.blurb || "Group notify"
        : clubSub;
      return (
        `<button type="button" class="chat-mention-item${active}${
          isGroup ? " chat-mention-item-group" : ""
        }" role="option" data-mention-i="${i}">` +
        (badge
          ? `<img src="${escapeHtml(badge)}" alt="" onerror="this.remove()">`
          : `<span class="chat-avatar-fallback${
              isGroup ? " chat-avatar-group" : ""
            }" style="width:22px;height:22px;font-size:11px;display:grid;place-items:center">${
              isGroup ? "#" : "@"
            }</span>`) +
        `<span class="chat-mention-tag">@${escapeHtml(h.tag)}</span>` +
        (sub ? `<span class="chat-mention-club">${escapeHtml(sub)}</span>` : "") +
        `</button>`
      );
    })
    .join("");
}

function insertMention(hit) {
  const ta = document.getElementById("chatBody");
  if (!ta || !hit?.tag || mentionStart < 0) return;
  const before = ta.value.slice(0, mentionStart);
  const after = ta.value.slice(ta.selectionStart);
  const insert = `@${hit.tag} `;
  ta.value = before + insert + after;
  const pos = (before + insert).length;
  ta.setSelectionRange(pos, pos);
  ta.focus();
  hideMentions();
  updateCharCount();
  autoGrowTextarea();
}

async function fetchMentions(q) {
  const panel = document.getElementById("chatMentionPanel");
  if (panel) {
    panel.hidden = false;
    if (!mentionHits.length) {
      panel.innerHTML = `<div class="chat-mention-empty">Looking up tags…</div>`;
    }
  }
  const { data, error } = await supabase.rpc("gpsl_chat_tag_suggest", {
    p_q: q || "",
    p_limit: 12,
  });
  if (error) {
    console.warn("gpsl_chat_tag_suggest", error);
    if (panel) {
      panel.hidden = false;
      panel.innerHTML = `<div class="chat-mention-empty">Could not load tags</div>`;
    }
    setHint(error.message || "Mention lookup failed.", true);
    return;
  }
  if (!data?.ok) {
    if (panel) {
      panel.hidden = false;
      panel.innerHTML = `<div class="chat-mention-empty">${
        data?.reason === "auth" ? "Sign in to mention people" : "No tags available"
      }</div>`;
    }
    return;
  }
  mentionHits = Array.isArray(data.tags) ? data.tags : [];
  mentionIndex = mentionHits.length ? 0 : -1;
  renderMentionPanel();
}

/** Active @query: from the @ before the cursor through the cursor (allows spaces/dots). */
function onComposeInputForMentions() {
  const ta = document.getElementById("chatBody");
  if (!ta) return;
  const pos = ta.selectionStart ?? 0;
  const left = ta.value.slice(0, pos);
  // Allow real GPSL tags: letters, numbers, spaces, dots, underscores, hyphens, emoji.
  const m = left.match(/(^|[\s([{])@([^\n@]{0,40})$/);
  if (!m) {
    hideMentions();
    return;
  }
  mentionStart = pos - m[2].length - 1;
  mentionQuery = m[2];
  window.clearTimeout(mentionTimer);
  mentionTimer = window.setTimeout(() => fetchMentions(mentionQuery), 100);
}

function formatWhen(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function setHint(text, isErr = false) {
  const el = document.getElementById("chatComposeHint");
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("err", Boolean(isErr && text));
}

function setMentionsOpen(open) {
  const panel = document.getElementById("chatMentionsPanel");
  const btn = document.getElementById("chatMentionsBtn");
  if (panel) panel.hidden = !open;
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
  document.body.classList.toggle("chat-mentions-open", Boolean(open));
}

function mentionRoomLabel(roomKey) {
  const key = normalizeChatRoom(roomKey || "league");
  return CHAT_ROOMS[key]?.title || key;
}

function renderMentionsPanel() {
  const list = document.getElementById("chatMentionsList");
  const btn = document.getElementById("chatMentionsBtn");
  const countEl = document.getElementById("chatMentionsCount");
  const clearAll = document.getElementById("chatMentionsDismissAll");
  const n = mentionNotices.length;
  if (countEl) countEl.textContent = n > 99 ? "99+" : String(n);
  if (btn) btn.hidden = n === 0;
  if (clearAll) clearAll.hidden = n === 0;
  if (!list) return;
  if (!n) {
    list.innerHTML = `<p class="chat-empty" style="margin:12px">No open tags.</p>`;
    setMentionsOpen(false);
    return;
  }
  list.innerHTML = mentionNotices
    .map((m) => {
      const gone = m.message_alive === false;
      const room = mentionRoomLabel(m.room_key);
      return (
        `<div class="chat-mention-row${gone ? " chat-mention-row-gone" : ""}" ` +
        `data-mention-id="${Number(m.id)}">` +
        `<button type="button" class="chat-mention-row-open" data-mention-open="${Number(
          m.id
        )}" data-mention-msg="${Number(m.message_id)}" data-mention-room="${escapeHtml(
          String(m.room_key || "league")
        )}">` +
        `<span class="chat-mention-row-badge" aria-hidden="true">@</span>` +
        `<span class="chat-mention-row-main">` +
        `<span class="chat-mention-row-from">@${escapeHtml(m.from_tag || "someone")}</span>` +
        `<span class="chat-mention-row-when">${escapeHtml(formatWhen(m.created_at))}` +
        ` · ${escapeHtml(room)}</span>` +
        `<span class="chat-mention-row-snip">${escapeHtml(
          gone
            ? "Message no longer in the room — discard to clear"
            : m.body_snip || "Mentioned you"
        )}</span>` +
        `</span>` +
        `<span class="chat-mention-row-go">${gone ? "Gone" : "Open →"}</span>` +
        `</button>` +
        `<button type="button" class="chat-mention-row-discard" data-mention-dismiss="${Number(
          m.id
        )}" title="Discard" aria-label="Discard mention">Discard</button>` +
        `</div>`
      );
    })
    .join("");
}

async function refreshMentionNotices({ openIfAny = false } = {}) {
  // All rooms — badge counts every open tag; panel must match so you can discard.
  const { data, error } = await supabase.rpc("gpsl_chat_mention_list", {
    p_limit: 40,
    p_room: null,
  });
  if (error || !data?.ok) {
    console.warn("gpsl_chat_mention_list", error || data);
    return;
  }
  mentionNotices = Array.isArray(data.mentions) ? data.mentions : [];
  renderMentionsPanel();
  if (openIfAny && mentionNotices.length) setMentionsOpen(true);
  try {
    await refreshChatNavBadge();
  } catch {
    /* nav optional */
  }
}

function normalizeChatRoom(raw) {
  const key = String(raw || "")
    .trim()
    .toLowerCase();
  return CHAT_ROOMS[key] ? key : "league";
}

function roomFromLocation() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("dm")) return "dms";
    const q = params.get("room");
    if (q) return normalizeChatRoom(q);
  } catch {
    /* ignore */
  }
  const hash = String(window.location.hash || "")
    .replace(/^#/, "")
    .toLowerCase();
  if (hash && CHAT_ROOMS[hash]) return hash;
  return "league";
}

function transfersRoomAccessible() {
  return Boolean(transfersRoomStatus?.open) || Boolean(isStaff);
}

function syncTransfersTabUi() {
  const btn = document.querySelector('#chatRoomTabs [data-room="transfers"]');
  if (!btn) return;
  const openPublic = Boolean(transfersRoomStatus?.open_public);
  const accessible = transfersRoomAccessible();
  const adminOnly = accessible && !openPublic && Boolean(isStaff);
  btn.disabled = !accessible;
  btn.classList.toggle("is-locked", !accessible);
  btn.classList.toggle("is-live", openPublic);
  btn.classList.toggle("is-admin-preview", adminOnly);
  btn.title = openPublic
    ? "Transfer window LIVE"
    : adminOnly
      ? "Admin preview — closed for everyone else"
      : transfersRoomStatus?.blurb ||
        "Opens in Jun–Aug / Jan when the transfer window is on";
  let live = btn.querySelector(".chat-transfers-live");
  if (openPublic) {
    if (!live) {
      live = document.createElement("span");
      live.className = "chat-transfers-live";
      btn.appendChild(live);
    }
    live.textContent = "LIVE";
  } else if (adminOnly) {
    if (!live) {
      live = document.createElement("span");
      live.className = "chat-transfers-live";
      btn.appendChild(live);
    }
    live.textContent = "ADMIN";
  } else if (live) {
    live.remove();
  }
}

function syncRoomChrome() {
  const meta = CHAT_ROOMS[chatRoom] || CHAT_ROOMS.league;
  const title = document.getElementById("chatTitle");
  const tagline = document.getElementById("chatTagline");
  const mark = document.querySelector(".chat-mark");
  if (title) {
    title.textContent = activeDmId ? dmTitle(activeDmRoom) : meta.title;
  }
  if (tagline) {
    tagline.textContent = activeDmId
      ? "Private chat — only the two club owners"
      : chatRoom === "transfers" && transfersRoomStatus?.blurb
        ? transfersRoomStatus.blurb
        : meta.tagline;
  }
  if (mark) mark.textContent = chatRoom === "transfers" ? "📺" : chatRoom === "dms" ? "✉️" : "💬";
  document.body.classList.toggle("chat-room-transfers", chatRoom === "transfers");
  document.querySelectorAll("#chatRoomTabs [data-room]").forEach((btn) => {
    const on = btn.dataset.room === chatRoom;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  syncTransfersTabUi();
  const ta = document.getElementById("chatBody");
  if (ta) {
    const ph =
      ta.getAttribute(`data-placeholder-${chatRoom}`) ||
      ta.getAttribute("data-placeholder-league") ||
      ta.placeholder;
    ta.placeholder = ph;
  }
  try {
    const url = new URL(window.location.href);
    if (activeDmId) {
      url.searchParams.set("dm", String(activeDmId));
      url.searchParams.delete("room");
    } else if (chatRoom === "league") {
      url.searchParams.delete("room");
      url.searchParams.delete("dm");
    } else {
      url.searchParams.set("room", chatRoom);
      url.searchParams.delete("dm");
    }
    // Keep ?msg= / ?page= so shared deep links still jump after chrome sync.
    url.hash = "";
    window.history.replaceState(null, "", url.pathname + url.search);
  } catch {
    /* ignore */
  }
}

async function refreshTransfersRoomStatus({ bounceIfClosed = true } = {}) {
  try {
    const { data, error } = await supabase.rpc("gpsl_chat_transfers_room_status");
    if (error || !data?.ok) {
      // Fallback: calendar months UK + global_settings flag
      const month = Number(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: "Europe/London",
          month: "numeric",
        }).format(new Date())
      );
      const inMonths = [1, 6, 7, 8].includes(month);
      let flag = false;
      try {
        const { data: gs } = await supabase
          .from("global_settings")
          .select("transfer_window_open")
          .eq("id", 1)
          .maybeSingle();
        flag = gs?.transfer_window_open === true;
      } catch {
        /* ignore */
      }
      const openPublic = inMonths && flag;
      transfersRoomStatus = {
        open: openPublic || Boolean(isStaff),
        open_public: openPublic,
        admin_bypass: Boolean(isStaff) && !openPublic,
        blurb: openPublic
          ? "Transfer window is LIVE."
          : isStaff
            ? "Admin preview — closed for everyone else until Jun–Aug / Jan with the window on."
            : inMonths
              ? "Transfer window is closed — room unlocks when admin opens it."
              : "Transfers chat opens in June, July, August, and January (UK).",
        reason: openPublic
          ? "open"
          : isStaff
            ? "admin_bypass"
            : !inMonths
              ? "outside_months"
              : "window_closed",
      };
    } else {
      const openPublic =
        data.open_public != null
          ? Boolean(data.open_public)
          : Boolean(data.open) && data.reason !== "admin_bypass";
      transfersRoomStatus = {
        open: Boolean(data.open) || Boolean(isStaff),
        open_public: openPublic,
        admin_bypass:
          Boolean(data.admin_bypass) || (Boolean(isStaff) && !openPublic),
        blurb: data.blurb || CHAT_ROOMS.transfers.tagline,
        reason: data.reason || (data.open ? "open" : "closed"),
        calendar_month: data.calendar_month,
        transfer_window_open: data.transfer_window_open,
      };
      if (isStaff && !openPublic) {
        transfersRoomStatus.open = true;
        transfersRoomStatus.admin_bypass = true;
        if (data.reason !== "admin_bypass") {
          transfersRoomStatus.blurb =
            "Admin preview — closed for everyone else until Jun–Aug / Jan with the window on.";
          transfersRoomStatus.reason = "admin_bypass";
        }
      }
    }
  } catch (err) {
    console.warn("transfers room status", err);
  }
  syncTransfersTabUi();
  if (bounceIfClosed && chatRoom === "transfers" && !transfersRoomAccessible()) {
    setHint(transfersRoomStatus.blurb || "Transfers room is closed.", true);
    chatRoom = "league";
    syncRoomChrome();
    messages = [];
    chatPage = null;
    await loadSidePreview();
    await loadChatPage({ page: null, stickBottom: true, scrollToNew: true, markRead: true });
    await refreshMentionNotices();
  }
}

function formatPreviewKickoff(iso) {
  if (!iso) return "TBC";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

function renderSidePreview(data) {
  const panel = document.getElementById("chatPreview");
  const title = document.getElementById("chatPreviewTitle");
  const blurb = document.getElementById("chatPreviewBlurb");
  const body = document.getElementById("chatPreviewBody");
  const open = document.getElementById("chatPreviewOpen");
  const secondary = document.getElementById("chatPreviewSecondary");
  if (!panel || !body) return;

  // Phones: Friendlies board off — keep the feed + composer only.
  const hideFriendliesBoard =
    chatRoom === "friendlies" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 720px)").matches;

  if (!data || chatRoom === "league" || hideFriendliesBoard) {
    panel.hidden = true;
    body.innerHTML = "";
    if (open) open.hidden = true;
    if (secondary) secondary.hidden = true;
    return;
  }

  panel.hidden = false;
  if (title) title.textContent = data.title || "Preview";
  if (blurb) blurb.textContent = data.blurb || "";

  if (open) {
    if (data.open_href) {
      open.href = data.open_href;
      open.textContent = data.open_label || "Open full page";
      open.hidden = false;
    } else {
      open.hidden = true;
    }
  }
  if (secondary) {
    if (data.secondary_href) {
      secondary.href = data.secondary_href;
      secondary.textContent = data.secondary_label || "More";
      secondary.hidden = false;
    } else {
      secondary.hidden = true;
    }
  }

  if (chatRoom === "matchday") {
    const fixtures = Array.isArray(data.fixtures) ? data.fixtures : [];
    if (!fixtures.length) {
      body.innerHTML = `<p class="chat-preview-empty">No upcoming fixtures for your club right now.</p>`;
      return;
    }
    body.innerHTML = fixtures
      .map((f) => {
        const line = `${f.home || "?"} vs ${f.away || "?"}`;
        const meta = [f.competition, formatPreviewKickoff(f.kickoff_at)]
          .filter(Boolean)
          .join(" · ");
        return (
          `<div class="chat-preview-row">` +
          `<span class="chat-preview-row-main">${escapeHtml(line)}</span>` +
          `<span class="chat-preview-row-meta">${escapeHtml(meta)}</span>` +
          `</div>`
        );
      })
      .join("");
    return;
  }

  if (chatRoom === "friendlies") {
    const recent = Array.isArray(data.recent) ? data.recent : [];
    const pending = Number(data.pending_reports) || 0;
    // Month lives in the room menu — don't repeat it here.
    const head =
      pending > 0
        ? `<p class="chat-preview-empty">You have <span class="chat-preview-badge">${pending} pending</span> waiting for a match.</p>`
        : "";
    if (!recent.length) {
      // No month banner — empty board stays header-only unless pending.
      body.innerHTML = head;
      return;
    }
    body.innerHTML =
      head +
      recent
        .slice(0, 4)
        .map((r) => {
          const line = `${friendlySideLabel(r, "left")} ${r.score_left ?? "?"} - ${
            r.score_right ?? "?"
          } ${friendlySideLabel(r, "right")}`;
          const paid =
            Number(r.paid_left) || Number(r.paid_right)
              ? "paid"
              : "";
          return (
            `<div class="chat-preview-row">` +
            `<span class="chat-preview-row-main">${escapeHtml(line)}</span>` +
            (paid
              ? `<span class="chat-preview-row-meta">${escapeHtml(paid)}</span>`
              : "") +
            `</div>`
          );
        })
        .join("");
    return;
  }

  if (chatRoom === "transfers") {
    const stories = Array.isArray(data.stories) ? data.stories : [];
    if (!stories.length) {
      body.innerHTML = `<p class="chat-preview-empty">${escapeHtml(
        data.empty || "Transfer desk is live — open Transfer Centre for the full board."
      )}</p>`;
      return;
    }
    body.innerHTML = stories
      .slice(0, 6)
      .map((s) => {
        const line = s.headline || s.body || s.title || "Update";
        const meta = s.kind || s.category || s.cat || "NEWS";
        return (
          `<div class="chat-preview-row chat-preview-row-transfers">` +
          `<span class="chat-preview-row-main">${escapeHtml(line)}</span>` +
          `<span class="chat-preview-row-meta">${escapeHtml(String(meta).toUpperCase())}</span>` +
          `</div>`
        );
      })
      .join("");
  }
}

/** Prefer @memberTag over internal M:<uuid> side keys / literal @member. */
function friendlySideLabel(row, side) {
  const kindKey = side === "left" ? "left_kind" : "right_kind";
  const tagKey = side === "left" ? "left_member_tag" : "right_member_tag";
  const codeKey = side === "left" ? "club_left" : "club_right";
  const code = String(row?.[codeKey] ?? "").trim();
  const kind = String(row?.[kindKey] || "").toLowerCase();
  let tag = String(row?.[tagKey] || "").trim().replace(/^@+/, "");
  if ((!tag || /^member$/i.test(tag)) && code.startsWith("@")) {
    tag = code.slice(1);
  }
  if (/^member$/i.test(tag)) tag = "";
  const isMember =
    kind === "member" || code.startsWith("M:") || code.startsWith("@");
  if (isMember) {
    return tag ? `@${tag}` : code.startsWith("@") && !/^@member$/i.test(code) ? code : "@member";
  }
  return code || "?";
}

async function loadTransfersPreview() {
  const base = {
    title: "TRANSFER NEWS",
    blurb: transfersRoomStatus.blurb || "Sky desk — deals & deadlines.",
    open_href: "transfer_center.html",
    open_label: "Open Transfer Centre",
    secondary_href: "all_listings.html",
    secondary_label: "All listings",
    stories: [],
  };
  try {
    const { data } = await supabase.rpc("gpsl_transfer_news_feed");
    const stories = Array.isArray(data?.stories) ? data.stories : [];
    renderSidePreview({
      ...base,
      blurb:
        data?.visible === false
          ? transfersRoomStatus.blurb || base.blurb
          : data?.month_label
            ? `${data.month_label} — live ticker`
            : base.blurb,
      stories,
      empty:
        data?.visible === false
          ? "Ticker quiet outside transfer news months — room still open for chat."
          : "No ticker stories right now — talk deals in the room.",
    });
  } catch (err) {
    console.warn("gpsl_transfer_news_feed", err);
    renderSidePreview(base);
  }
}

async function loadSidePreview() {
  if (chatRoom === "league" || chatRoom === "dms") {
    renderSidePreview(null);
    return;
  }
  if (chatRoom === "transfers") {
    await loadTransfersPreview();
    return;
  }
  try {
    const { data, error } = await supabase.rpc("gpsl_chat_side_preview", {
      p_room: chatRoom,
    });
    if (error || !data?.ok) {
      renderSidePreview({
        title: CHAT_ROOMS[chatRoom]?.title || "Preview",
        blurb:
          chatRoom === "friendlies"
            ? "Post @TagA 2 - 1 @TagB — club owners or clubless members; both sides confirm."
            : "Arrange matches and share room numbers.",
        open_href:
          chatRoom === "friendlies"
            ? "club_friendlies.html"
            : "matchday_experience.html",
        open_label:
          chatRoom === "friendlies"
            ? "Open Friendlies page"
            : "Open Matchday Experience",
        fixtures: [],
        recent: [],
      });
      return;
    }
    renderSidePreview(data);
  } catch (err) {
    console.warn("gpsl_chat_side_preview", err);
    renderSidePreview(null);
  }
}

async function maybePostMatchdayPrompts() {
  if (chatRoom !== "matchday") return;
  try {
    await supabase.rpc("gpsl_chat_matchday_post_due_prompts", {
      p_within_hours: 36,
    });
  } catch (err) {
    console.warn("gpsl_chat_matchday_post_due_prompts", err);
  }
}

const FRIENDLY_SCORE_RE =
  /^@([A-Za-z0-9_.\-]{2,48})\s+(\d{1,2})\s*[-–]\s*(\d{1,2})\s+@([A-Za-z0-9_.\-]{2,48})\s*$/;

async function maybeReportFriendlyScore(body, messageId) {
  if (chatRoom !== "friendlies") return;
  const text = String(body || "").trim();
  if (!FRIENDLY_SCORE_RE.test(text)) return;
  try {
    const { data, error } = await supabase.rpc("gpsl_friendlies_chat_report_score", {
      p_body: text,
      p_message_id: messageId != null ? Number(messageId) : null,
    });
    if (error) {
      console.warn("gpsl_friendlies_chat_report_score", error);
      return;
    }
    if (!data || data.status === "ignored" || data.reason === "not_scoreline") {
      return;
    }
    if (data.status === "pending") {
      setHint(data.reason || "Waiting for opponent to confirm the same score.");
    } else if (data.status === "matched") {
      setHint(
        `Confirmed ${data.scoreline || "friendly"}${
          data.paid_left || data.paid_right ? " — payouts applied." : "."
        }`
      );
    } else if (data.status === "duplicate") {
      setHint(data.reason || "Already recorded.");
    } else if (data.reason) {
      setHint(data.reason, !data.ok);
    }
    loadSidePreview().catch(() => {});
  } catch (err) {
    console.warn("gpsl_friendlies_chat_report_score", err);
  }
}

async function switchChatRoom(nextRoom) {
  const room = normalizeChatRoom(nextRoom);
  if (room === "dms") {
    if (chatRoom === "dms" && !activeDmId) return;
    await showDmList();
    return;
  }
  if (room === chatRoom && !activeDmId) return;
  activeDmId = null;
  activeDmRoom = null;
  setComposeVisible(true);
  if (room === "transfers") {
    await refreshTransfersRoomStatus({ bounceIfClosed: false });
    if (!transfersRoomAccessible()) {
      setHint(
        transfersRoomStatus.blurb ||
          "Transfers chat only opens in Jun–Aug / Jan when the window is on.",
        true
      );
      syncTransfersTabUi();
      return;
    }
  }
  chatRoom = room;
  syncRoomChrome();
  messages = [];
  chatPage = null;
  firstUnreadId = null;
  unreadCount = 0;
  stickToLatest = true;
  clearPendingReply();
  hideMentions();
  setMentionsOpen(false);
  const feed = document.getElementById("chatFeed");
  if (feed) feed.innerHTML = `<p class="chat-empty">Loading ${CHAT_ROOMS[room].title}…</p>`;
  await loadSidePreview();
  await maybePostMatchdayPrompts();
  await loadChatPage({ page: null, stickBottom: true, scrollToNew: true, markRead: true });
  await refreshMentionNotices();
}

async function pingPresence() {
  try {
    await supabase.rpc("gpsl_presence_ping", { p_page: "chat" });
  } catch {
    /* optional until SQL applied */
  }
}

function canDmPresenceRole(role) {
  return role === "owner" || role === "member";
}

async function dmFromPresence(userId, tag, role) {
  if (!me?.club_short_name) {
    setHint("Only club owners can send inbox messages.", true);
    return;
  }
  if (!canDmPresenceRole(role)) {
    setHint("You can message owners and members, not visitors.", true);
    return;
  }
  const toId = String(userId || "").trim();
  if (!toId || sameChatUser(toId, me?.user_id)) {
    setHint("Pick someone else to message.", true);
    return;
  }
  const body = window.prompt(`Private inbox message to @${tag || "user"}:`);
  if (body == null) return;
  const text = String(body).trim();
  if (!text) {
    setHint("Message was empty.", true);
    return;
  }
  const { data, error } = await supabase.rpc("owner_inbox_dm_send", {
    p_to_owner_id: toId,
    p_body: text,
  });
  if (error || !data?.ok) {
    const reasons = {
      visitor: "Visitors cannot be messaged.",
      to_not_allowed: "That account cannot receive owner messages.",
      to_not_owner: "That account cannot receive owner messages.",
      not_owner: "Only club owners can send inbox messages.",
      rate: "Slow down — too many messages in the last hour.",
      too_long: "Message is too long (max 1000).",
    };
    setHint(
      reasons[data?.reason] || error?.message || data?.reason || "Could not send.",
      true
    );
    return;
  }
  setHint(`Inbox message sent to @${data.to_tag || tag}.`);
}

async function adminRenameFromPresence(userId, tag, role) {
  if (!isStaff) {
    setHint("Admin only.", true);
    return;
  }
  if (role === "visitor") {
    setHint("Visitor tags are not renamed from Online now.", true);
    return;
  }
  const current = String(tag || "").replace(/^@/, "");
  const next = window.prompt(`Admin rename @${current}`, current);
  if (next == null) return;
  const cleaned = String(next).trim().replace(/^@/, "");
  if (!cleaned) {
    setHint("Tag cannot be empty.", true);
    return;
  }
  const { data, error } = await supabase.rpc("admin_owner_set_tag_by_id", {
    p_owner_id: userId,
    p_tag: cleaned,
  });
  if (error || !data?.ok) {
    setHint(
      data?.reason === "visitor"
        ? "Cannot rename visitors here."
        : error?.message || data?.reason || "Rename failed.",
      true
    );
    return;
  }
  setHint(`Renamed to @${data.tag || cleaned}.`);
  await refreshPresenceList();
}

/** Expanded presence sections (recent / offline) survive list refreshes. */
const presenceSectionOpen = new Set();
const PRESENCE_PREVIEW = 4;

function presenceSeenLabel(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

function presenceRowHtml(p, { bucket = "online" } = {}) {
  const orderRole = ["owner", "member", "visitor", "user"];
  const role = orderRole.includes(p.role) ? p.role : "user";
  const uid = String(p.user_id || "");
  const tag = escapeHtml(p.tag || "user");
  const club = p.club ? escapeHtml(p.club) : "";
  const self = sameChatUser(uid, me?.user_id);
  const iAmOwner = Boolean(me?.club_short_name);
  const actions = [];
  const dmBtn =
    iAmOwner && !self && canDmPresenceRole(role)
      ? `<button type="button" class="chat-presence-dm" data-presence-dm="${escapeHtml(uid)}" data-presence-tag="${tag}" data-presence-role="${escapeHtml(role)}" title="Message @${tag}" aria-label="Message @${tag}">` +
        `<svg class="chat-presence-dm-icon" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9.2L5 20.5V17H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v9h3v2.1L9.9 15H20V6H4z"/></svg>` +
        `</button>`
      : "";
  if (isStaff && !self && role !== "visitor") {
    actions.push(
      `<button type="button" class="chat-presence-act" data-presence-rename="${escapeHtml(uid)}" data-presence-tag="${tag}" data-presence-role="${escapeHtml(role)}" title="Admin rename tag">Rename</button>`
    );
  }
  const seen =
    bucket === "online" ? "" : presenceSeenLabel(p.last_seen_at);
  const metaBits = [club, seen].filter(Boolean);
  return (
    `<div class="chat-presence-row chat-presence-row--${escapeHtml(bucket)}" title="@${tag}">` +
    `<span class="chat-presence-dot" aria-hidden="true"></span>` +
    `<div class="chat-presence-main">` +
    `<div class="chat-presence-tag-row">` +
    `<div class="chat-presence-tag">@${tag}</div>` +
    dmBtn +
    `</div>` +
    (metaBits.length
      ? `<div class="chat-presence-meta">${metaBits.join(" · ")}</div>`
      : "") +
    `</div>` +
    (actions.length
      ? `<div class="chat-presence-actions">${actions.join("")}</div>`
      : `<div class="chat-presence-actions"></div>`) +
    `</div>`
  );
}

function presenceOnlineByRoleHtml(people) {
  const order = ["owner", "member", "visitor", "user"];
  const labels = {
    owner: "Owners",
    member: "Members",
    visitor: "Visitors",
    user: "Others",
  };
  const groups = new Map();
  for (const p of people) {
    const role = order.includes(p.role) ? p.role : "user";
    if (!groups.has(role)) groups.set(role, []);
    groups.get(role).push(p);
  }
  let html = "";
  for (const role of order) {
    const rows = groups.get(role);
    if (!rows?.length) continue;
    html += `<div class="chat-presence-group">${labels[role]}</div>`;
    html += rows.map((p) => presenceRowHtml(p, { bucket: "online" })).join("");
  }
  return html;
}

function presenceCollapsibleSectionHtml(key, title, people, bucket) {
  const rows = Array.isArray(people) ? people : [];
  if (!rows.length) {
    return (
      `<div class="chat-presence-section" data-presence-section="${escapeHtml(key)}">` +
      `<div class="chat-presence-group">${escapeHtml(title)}</div>` +
      `<p class="chat-presence-empty">None right now.</p>` +
      `</div>`
    );
  }
  const open = presenceSectionOpen.has(key);
  const preview = rows.slice(0, PRESENCE_PREVIEW);
  const rest = rows.slice(PRESENCE_PREVIEW);
  const shown = open ? rows : preview;
  let html =
    `<div class="chat-presence-section${open ? " is-expanded" : " is-collapsed"}" data-presence-section="${escapeHtml(key)}">` +
    `<div class="chat-presence-group">${escapeHtml(title)}` +
    `<span class="chat-presence-section-count">${rows.length}</span></div>` +
    shown.map((p) => presenceRowHtml(p, { bucket })).join("");
  if (rest.length) {
    html +=
      `<div class="chat-presence-more-fade" aria-hidden="true"></div>` +
      `<button type="button" class="chat-presence-more" data-presence-expand="${escapeHtml(key)}" aria-expanded="${open ? "true" : "false"}">` +
      (open ? `− Show less` : `+ Show ${rest.length} more`) +
      `</button>`;
  }
  html += `</div>`;
  return html;
}

async function refreshPresenceList() {
  const list = document.getElementById("chatPresenceList");
  const countEl = document.getElementById("chatPresenceCount");
  if (!list) return;
  const { data, error } = await supabase.rpc("gpsl_presence_list", {
    p_within_seconds: 180,
  });
  if (error || !data?.ok) {
    list.innerHTML = `<p class="chat-empty">Online list needs the presence SQL.</p>`;
    if (countEl) countEl.textContent = "0";
    return;
  }
  const online = Array.isArray(data.online)
    ? data.online
    : Array.isArray(data.people)
      ? data.people
      : [];
  const recent = Array.isArray(data.recent) ? data.recent : [];
  const offline = Array.isArray(data.offline) ? data.offline : [];
  if (countEl) countEl.textContent = String(online.length);

  let html = "";
  if (!online.length) {
    html += `<p class="chat-presence-empty">Nobody active in the last few minutes.</p>`;
  } else {
    html += presenceOnlineByRoleHtml(online);
  }
  // Older SQL without recent/offline still works — only online shows.
  if (data.recent != null || data.offline != null) {
    html += presenceCollapsibleSectionHtml(
      "recent",
      "Recently online",
      recent,
      "recent"
    );
    html += presenceCollapsibleSectionHtml(
      "offline",
      "Offline",
      offline,
      "offline"
    );
  }
  list.innerHTML = html;
}

async function editMyChatTag() {
  if (!me?.club_short_name) {
    setHint("Only club owners can change their @tag here.", true);
    return;
  }
  const current = String(me.display_tag || "").replace(/^@/, "");
  const club = String(me.club_short_name || "");
  const next = window.prompt(
    `Your chat @tag (how people mention you).\nTip: include your club, e.g. ${current}_${club} or ${club}_${current}`,
    current
  );
  if (next == null) return;
  const tag = String(next).trim().replace(/^@/, "");
  if (!tag) {
    setHint("Tag cannot be empty.", true);
    return;
  }
  if (tag.length > 64) {
    setHint("Tag is too long (max 64).", true);
    return;
  }
  const { error } = await supabase.rpc("club_owner_set_tag", { p_tag: tag });
  if (error) {
    setHint(error.message || "Could not save tag.", true);
    return;
  }
  me = { ...me, display_tag: tag };
  renderWho();
  setHint(`Tag updated to @${tag}. New messages will use it.`);
}

async function dismissMentionNotice(noticeId) {
  const id = Number(noticeId);
  if (!id) return false;
  const { data, error } = await supabase.rpc("gpsl_chat_mention_dismiss", {
    p_id: id,
  });
  if (error || !data?.ok) {
    setHint(error?.message || "Could not discard mention.", true);
    return false;
  }
  mentionNotices = mentionNotices.filter((m) => Number(m.id) !== id);
  renderMentionsPanel();
  try {
    await refreshChatNavBadge();
  } catch {
    /* ignore */
  }
  return true;
}

async function dismissAllMentionNotices() {
  if (!mentionNotices.length) return;
  const { data, error } = await supabase.rpc("gpsl_chat_mention_dismiss_all");
  if (error || !data?.ok) {
    setHint(error?.message || "Could not discard mentions.", true);
    return;
  }
  mentionNotices = [];
  renderMentionsPanel();
  try {
    await refreshChatNavBadge();
  } catch {
    /* ignore */
  }
  setHint(
    data.dismissed > 0
      ? `Discarded ${data.dismissed} mention${data.dismissed === 1 ? "" : "s"}.`
      : "No open mentions."
  );
}

/** Page 1 = newest ids. Find which page holds messageId (binary search). */
async function findChatPageForMessage(messageId) {
  const mid = Number(messageId);
  if (!mid) return null;
  if (messages.some((m) => Number(m.id) === mid)) return chatPage || 1;

  await loadChatPage({ page: 1, stickBottom: false, scrollToNew: false, markRead: false });
  if (messages.some((m) => Number(m.id) === mid)) return 1;

  let lo = 1;
  let hi = Math.max(1, Number(chatTotalPages) || 1);
  while (lo <= hi) {
    const midPage = (lo + hi) >> 1;
    await loadChatPage({
      page: midPage,
      stickBottom: false,
      scrollToNew: false,
      markRead: false,
    });
    if (!messages.length) return null;
    if (messages.some((m) => Number(m.id) === mid)) return midPage;
    const ids = messages.map((m) => Number(m.id) || 0);
    const maxId = Math.max(...ids);
    const minId = Math.min(...ids);
    // Newer messages live on lower page numbers.
    if (mid > maxId) hi = midPage - 1;
    else if (mid < minId) lo = midPage + 1;
    else return null;
  }
  return null;
}

/** Find a message across pages and scroll/flash it. */
async function jumpToChatMessage(
  messageId,
  { mentionStyle = false, preferPage = null } = {}
) {
  const mid = Number(messageId);
  if (!mid) return false;

  // Don't keep pinning to "latest" while we hunt / highlight a specific post.
  stickToLatest = false;

  let el = document.querySelector(`.chat-msg[data-id="${mid}"]`);
  if (!el && preferPage > 0) {
    await loadChatPage({
      page: Number(preferPage),
      stickBottom: false,
      scrollToNew: false,
      markRead: false,
    });
    el = document.querySelector(`.chat-msg[data-id="${mid}"]`);
  }
  if (!el) {
    const page = await findChatPageForMessage(mid);
    if (page) el = document.querySelector(`.chat-msg[data-id="${mid}"]`);
  }

  if (!el) {
    setHint("That message is no longer in the room (rolled off or deleted).", true);
    return false;
  }

  setMentionsOpen(false);
  syncJumpLatestBtn();
  // Layout settle — then scroll (fixed chat shell can miss the first pass).
  window.requestAnimationFrame(() => {
    scrollFeedToEl(el, { behavior: "smooth", block: "center" });
  });
  el.classList.remove("chat-msg-flash", "chat-msg-mention-hit");
  void el.offsetWidth;
  el.classList.add("chat-msg-flash");
  if (mentionStyle) el.classList.add("chat-msg-mention-hit");
  window.setTimeout(() => {
    el.classList.remove("chat-msg-flash", "chat-msg-mention-hit");
  }, 2800);
  return true;
}

/** Open a copied chat.html?room=&msg= link inside this page. */
async function openChatShareHref(href) {
  let u;
  try {
    u = new URL(href, window.location.href);
  } catch {
    window.location.href = href;
    return;
  }
  if (!isChatShareHref(u.href)) {
    window.location.href = href;
    return;
  }
  const room = normalizeChatRoom(u.searchParams.get("room") || "league");
  const msgId = Number(u.searchParams.get("msg")) || 0;
  const preferPage = Number(u.searchParams.get("page")) || 0;

  stickToLatest = false;
  if (room !== chatRoom) {
    if (room === "transfers") {
      await refreshTransfersRoomStatus({ bounceIfClosed: false });
      if (!transfersRoomAccessible()) {
        setHint(
          transfersRoomStatus.blurb ||
            "Transfers chat only opens in Jun–Aug / Jan when the window is on.",
          true
        );
        return;
      }
    }
    chatRoom = room;
    syncRoomChrome();
    messages = [];
    chatPage = null;
    firstUnreadId = null;
    unreadCount = 0;
    clearPendingReply();
    hideMentions();
    setMentionsOpen(false);
  } else {
    try {
      const next = new URL(window.location.href);
      if (room === "league") next.searchParams.delete("room");
      else next.searchParams.set("room", room);
      if (msgId) next.searchParams.set("msg", String(msgId));
      else next.searchParams.delete("msg");
      if (preferPage > 0 && msgId) next.searchParams.set("page", String(preferPage));
      else next.searchParams.delete("page");
      window.history.replaceState(null, "", next.pathname + next.search);
    } catch {
      /* ignore */
    }
  }

  if (msgId) {
    await jumpToChatMessage(msgId, { preferPage });
  } else {
    await loadChatPage({ page: 1, stickBottom: true, scrollToNew: false, markRead: true });
  }
}

async function jumpToMention(noticeId, messageId, roomKey = null) {
  const mid = Number(messageId);
  const nid = Number(noticeId);
  if (!mid) return;
  const wantRoom = normalizeChatRoom(roomKey || chatRoom);
  if (wantRoom !== chatRoom) {
    if (wantRoom === "transfers") {
      await refreshTransfersRoomStatus({ bounceIfClosed: false });
      if (!transfersRoomAccessible()) {
        setHint(
          transfersRoomStatus.blurb ||
            "That mention is in Transfers chat, which is closed right now.",
          true
        );
        return;
      }
    }
    chatRoom = wantRoom;
    syncRoomChrome();
    await loadChatPage({
      page: 1,
      stickBottom: false,
      scrollToNew: false,
      markRead: false,
    });
  }
  const found = await jumpToChatMessage(mid, { mentionStyle: true });
  if (nid && found) await dismissMentionNotice(nid);
  else if (nid && !found) {
    // Still allow discard of dead / rolled-off tags after a failed jump.
    await dismissMentionNotice(nid);
  }
}

function setError(text) {
  const el = document.getElementById("chatError");
  if (!el) return;
  if (!text) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = text;
}

function renderReactionGlyph(emoji) {
  const custom = CUSTOM_REACTIONS[emoji];
  if (custom) {
    return `<img src="${escapeHtml(custom.src)}" alt="" width="16" height="16" loading="lazy">`;
  }
  return `<span aria-hidden="true">${emoji}</span>`;
}

function isNarrowChat() {
  return window.matchMedia("(max-width: 720px)").matches;
}

/** Keep chat shell sized to the visible viewport so the keyboard doesn’t leave a gap. */
function syncChatVisualViewport() {
  if (!document.body?.classList.contains("chat-page")) return;
  const vv = window.visualViewport;
  if (!vv || !isNarrowChat()) {
    document.documentElement.style.removeProperty("--gpsl-vv-height");
    document.body.style.removeProperty("transform");
    return;
  }
  document.documentElement.style.setProperty(
    "--gpsl-vv-height",
    `${Math.max(240, Math.round(vv.height))}px`
  );
  const offset = Math.max(0, Math.round(vv.offsetTop || 0));
  document.body.style.transform = offset ? `translateY(${offset}px)` : "";
  if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
}

function autoGrowTextarea() {
  const ta = document.getElementById("chatBody");
  if (!ta) return;
  const narrow = isNarrowChat();
  const focused = document.activeElement === ta;
  // Mobile: expand when typing, collapse when idle / after send.
  const minH = narrow ? (focused ? 88 : 36) : 44;
  const maxH = narrow ? 140 : 180;
  ta.style.height = "auto";
  ta.style.height = `${Math.min(Math.max(ta.scrollHeight, minH), maxH)}px`;
}

function replySnipFromMessage(m) {
  const body = String(m?.body || "").trim();
  if (body) return body.slice(0, 120);
  if (m?.gif_url) return "GIF";
  return "Message";
}

function setPendingReply(m) {
  if (!m?.id) {
    pendingReply = null;
  } else {
    pendingReply = {
      id: Number(m.id),
      tag: m.display_tag || "user",
      snip: replySnipFromMessage(m),
    };
  }
  const wrap = document.getElementById("chatPendingReply");
  const tagEl = document.getElementById("chatPendingReplyTag");
  const snipEl = document.getElementById("chatPendingReplySnip");
  if (!wrap) return;
  if (!pendingReply) {
    wrap.hidden = true;
    if (tagEl) tagEl.textContent = "@user";
    if (snipEl) snipEl.textContent = "";
    return;
  }
  if (tagEl) tagEl.textContent = `@${pendingReply.tag}`;
  if (snipEl) snipEl.textContent = pendingReply.snip;
  wrap.hidden = false;
}

function clearPendingReply() {
  setPendingReply(null);
}

function startReply(messageId) {
  const m = messages.find((x) => Number(x.id) === Number(messageId));
  if (!m) return;
  closeReactFloating();
  document.getElementById("chatGifPanel").hidden = true;
  setPendingReply(m);
  setHint(`Replying to @${m.display_tag || "user"} — write your message and Send.`);
  const ta = document.getElementById("chatBody");
  ta?.focus();
}

function jumpToMessageId(messageId) {
  const mid = Number(messageId);
  if (!mid) return;
  const el = document.querySelector(`.chat-msg[data-id="${mid}"]`);
  if (!el) {
    setHint("Original message isn’t loaded in this view.", true);
    return;
  }
  scrollFeedToEl(el, { behavior: "smooth", block: "center" });
  el.classList.add("chat-msg-flash");
  window.setTimeout(() => el.classList.remove("chat-msg-flash"), 1600);
}

function updateCharCount() {
  const ta = document.getElementById("chatBody");
  const el = document.getElementById("chatCharCount");
  if (!ta || !el) return;
  el.textContent = `${ta.value.length} / ${MAX_CHARS}`;
}

function renderWho() {
  const el = document.getElementById("chatWho");
  const ctx = document.getElementById("chatContext");
  const tagBtn = document.getElementById("chatEditTagBtn");
  if (!el || !me) return;
  const badge = clubBadgeUrl(me.club_short_name);
  el.innerHTML =
    (badge
      ? `<img src="${escapeHtml(badge)}" alt="" onerror="this.remove()">`
      : "") +
    `<span>@${escapeHtml(me.display_tag || "user")}` +
    (me.club_short_name ? ` · ${escapeHtml(me.club_short_name)}` : "") +
    (me.is_supporter
      ? ` · <span class="chat-supporter-pill" title="Ko-fi Supporter">Supporter</span>`
      : "") +
    `</span>`;
  if (tagBtn) {
    // Club owners can rename the @tag via club_owner_set_tag (same as Owner Details).
    tagBtn.hidden = Boolean(me.is_visitor || !me.club_short_name || me.muted);
  }
  if (ctx) {
    ctx.textContent = me.muted
      ? "You are muted"
      : me.is_visitor
        ? "Visitor account"
        : me.club_short_name
          ? me.is_supporter
            ? "Club owner · Supporter"
            : "Club owner"
          : me.is_supporter
            ? "Member · Supporter"
            : "Member";
  }
}

function reactionRowHtml(m) {
  const reactions = Array.isArray(m.reactions) ? m.reactions : [];
  return reactions
    .map((r) => {
      const mine = r.mine ? " mine" : "";
      return (
        `<button type="button" class="chat-react-chip${mine}" data-react-emoji="${escapeHtml(r.emoji)}" data-msg="${Number(m.id)}" title="${escapeHtml(r.emoji)}">` +
        `${renderReactionGlyph(r.emoji)} ${Number(r.count) || 1}` +
        `</button>`
      );
    })
    .join("");
}

function patchMessageReactions(messageId) {
  const id = Number(messageId);
  const m = messages.find((x) => Number(x.id) === id);
  const row = document.querySelector(`.chat-msg[data-id="${id}"] .chat-react-row`);
  if (!m || !row) return false;
  row.innerHTML = reactionRowHtml(m);
  return true;
}

function applyReactionLocally(messageId, emoji, on) {
  const id = Number(messageId);
  const idx = messages.findIndex((m) => Number(m.id) === id);
  if (idx < 0) return;
  const prev = messages[idx];
  const reactions = (Array.isArray(prev.reactions) ? prev.reactions : []).map((r) => ({
    ...r,
  }));
  const ri = reactions.findIndex((r) => r.emoji === emoji);
  if (on) {
    if (ri >= 0) {
      reactions[ri].count = (Number(reactions[ri].count) || 0) + 1;
      reactions[ri].mine = true;
    } else {
      reactions.push({ emoji, count: 1, mine: true });
    }
  } else if (ri >= 0) {
    const next = (Number(reactions[ri].count) || 1) - 1;
    if (next <= 0) reactions.splice(ri, 1);
    else {
      reactions[ri].count = next;
      reactions[ri].mine = false;
    }
  }
  messages[idx] = { ...prev, reactions };
  if (!patchMessageReactions(id)) renderFeed();
}

function renderMessage(m) {
  const badge = clubBadgeUrl(m.club_short_name);
  const letter = escapeHtml(String(m.display_tag || "?").replace(/^@/, "").slice(0, 1).toUpperCase());
  const avatar = badge
    ? `<img class="chat-avatar" src="${escapeHtml(badge)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.hidden=false">`
    : "";
  const fallback = `<div class="chat-avatar-fallback"${badge ? " hidden" : ""}>${letter}</div>`;

  const isOwn = sameChatUser(me?.user_id, m.user_id);
  // Visible feed is already within the 1000-message cap; server re-checks.
  const staffHere = isStaff && !activeDmId;
  const canOwnMod = isOwn && (activeDmId ? true : !me?.muted);
  const canDelete = staffHere || canOwnMod;
  // Own posts always; staff can edit any public-room post.
  const canEdit = canOwnMod || staffHere;

  const mid = Number(m.id);
  const menuItem = (attrs, ico, label) =>
    `<button type="button" class="chat-msg-menu-item" role="menuitem" ${attrs} title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">` +
    `<span class="chat-msg-menu-ico" aria-hidden="true">${ico}</span>` +
    `<span class="chat-msg-menu-label">${escapeHtml(label)}</span>` +
    `</button>`;
  const reactBtn = menuItem(
    `data-react-open="${mid}" aria-expanded="false"`,
    "+",
    "Add reaction"
  );
  const replyBtn = menuItem(`data-reply="${mid}"`, "↩", "Reply");
  const linkBtn = menuItem(`data-copy-msg="${mid}"`, "🔗", "Copy link");
  const editBtn = canEdit ? menuItem(`data-edit="${mid}"`, "✎", "Edit") : "";
  const delBtn = canDelete ? menuItem(`data-del="${mid}"`, "🗑", "Delete") : "";
  const staffMute =
    staffHere && me?.user_id && !sameChatUser(me.user_id, m.user_id)
      ? menuItem(
          `data-mute="${escapeHtml(m.user_id)}" data-tag="${escapeHtml(m.display_tag)}"`,
          "🔇",
          "Mute"
        )
      : "";

  const replyRaw = m.reply_to
    ? m.reply_to.deleted
      ? "Original message deleted"
      : m.reply_to.body
        ? String(m.reply_to.body)
        : m.reply_to.gif_url
          ? "GIF"
          : "Message"
    : "";
  const replyQuote = m.reply_to
    ? `<button type="button" class="chat-msg-reply" data-jump-msg="${Number(m.reply_to.id || m.reply_to_id)}" title="Jump to original">` +
      `<span class="chat-msg-reply-tag">@${escapeHtml(m.reply_to.display_tag || "user")}</span>` +
      `<span class="chat-msg-reply-snip">${escapeHtml(replyRaw)}</span>` +
      `</button>`
    : "";
  const reply =
    replyQuote && chatTextNeedsFold(replyRaw) && !m.reply_to?.deleted
      ? wrapChatFold({
          kind: "reply",
          id: mid,
          wrapClass: "chat-msg-reply-wrap",
          innerHtml: replyQuote,
        })
      : replyQuote
        ? `<div class="chat-msg-reply-wrap chat-msg-reply-wrap--short">${replyQuote}</div>`
        : "";

  const editing = Number(editingMessageId) === Number(m.id);
  const editedNote = m.edited_at
    ? `<span class="chat-msg-edited" title="Edited ${escapeHtml(formatWhen(m.edited_at))}">edited</span>`
    : "";
  const editText =
    editing && editingDraft != null ? editingDraft : m.body || "";
  const systemCard = !editing ? renderSystemCard(m.payload, { prefix: "gpsl" }) : "";
  const cardSnip = systemCard ? systemCardFoldSummary(m.payload) : "";
  let body = editing
    ? `<div class="chat-msg-edit-box">` +
      `<textarea class="chat-msg-edit-input" data-edit-input="${Number(m.id)}" maxlength="500" rows="3">${escapeHtml(editText)}</textarea>` +
      `<div class="chat-msg-edit-actions">` +
      `<button type="button" class="chat-msg-edit-save" data-edit-save="${Number(m.id)}">Save</button>` +
      `<button type="button" class="chat-msg-edit-cancel" data-edit-cancel="${Number(m.id)}">Cancel</button>` +
      `</div></div>`
    : systemCard
      ? systemCard
      : m.body
        ? `<div class="chat-msg-body">${formatChatBody(m.body)}</div>`
        : "";
  if (!editing && systemCard) {
    body = wrapChatFold({
      kind: "card",
      id: mid,
      wrapClass: "chat-msg-body-wrap chat-msg-card-wrap",
      innerHtml:
        `<div class="chat-msg-card-snip">${escapeHtml(cardSnip || "System card")}</div>` +
        `<div class="chat-msg-card-full">${systemCard}</div>`,
    });
  } else if (!editing && m.body && chatTextNeedsFold(m.body)) {
    body = wrapChatFold({
      kind: "body",
      id: mid,
      wrapClass: "chat-msg-body-wrap",
      innerHtml: body,
    });
  }
  const gif = m.gif_url
    ? `<a class="chat-msg-gif-link" href="${escapeHtml(m.gif_url)}" target="_blank" rel="noopener noreferrer">` +
      `<img class="chat-msg-gif" src="${escapeHtml(m.gif_url)}" alt="GIF" loading="lazy">` +
      `</a>`
    : "";

  const reactChips = reactionRowHtml(m);
  const systemCls = systemCard ? " chat-msg--system-card" : "";
  const sideCls = systemCard ? "" : isOwn ? " chat-msg-mine" : " chat-msg-other";

  return `
    <article class="chat-msg${systemCls}${sideCls}" data-id="${Number(m.id)}">
      <div class="chat-avatar-slot">${avatar}${fallback}</div>
      <div class="chat-msg-main">
        <div class="chat-msg-head">
          <div class="chat-msg-head-meta">
            <span class="chat-msg-tag">${
              isOwn ? "You" : `@${escapeHtml(m.display_tag || "user")}`
            }</span>
            ${m.club_short_name ? `<span class="chat-msg-club">${escapeHtml(m.club_short_name)}</span>` : ""}
            ${m.is_supporter ? `<span class="chat-supporter-pill" title="Ko-fi Supporter">Supporter</span>` : ""}
            <span class="chat-msg-time">${escapeHtml(formatWhen(m.created_at))}</span>
            ${editedNote}
          </div>
          <div class="chat-msg-menu">
            <button
              type="button"
              class="chat-msg-menu-btn"
              data-msg-menu="${mid}"
              title="Message actions"
              aria-label="Message actions"
              aria-haspopup="menu"
              aria-expanded="false"
            >⋯</button>
            <div class="chat-msg-menu-drop" role="menu" hidden>
              ${reactBtn}
              ${replyBtn}
              ${linkBtn}
              ${editBtn}
              ${delBtn}
              ${staffMute}
            </div>
          </div>
        </div>
        ${reply}
        ${body}
        ${gif}
        ${
          reactChips
            ? `<div class="chat-msg-actions"><div class="chat-react-row">${reactChips}</div></div>`
            : ""
        }
      </div>
    </article>`;
}

function pinFeedBottom(feed) {
  if (!feed) return;
  feed.scrollTop = feed.scrollHeight;
}

/** Scroll inside the feed only — never scroll the page (that clips chat under the nav). */
function scrollFeedToEl(el, { behavior = "smooth", block = "center" } = {}) {
  const feed = document.getElementById("chatFeed");
  if (!feed || !el) return;
  // Reset any accidental page scroll from older scrollIntoView calls.
  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;

  const feedRect = feed.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const elTopInFeed = elRect.top - feedRect.top + feed.scrollTop;
  let nextTop;
  if (block === "start") {
    nextTop = elTopInFeed - 8;
  } else if (block === "end") {
    nextTop = elTopInFeed - (feed.clientHeight - elRect.height) + 8;
  } else {
    nextTop = elTopInFeed - (feed.clientHeight - elRect.height) / 2;
  }
  nextTop = Math.max(0, Math.min(nextTop, feed.scrollHeight - feed.clientHeight));
  if (behavior === "smooth" && typeof feed.scrollTo === "function") {
    feed.scrollTo({ top: nextTop, behavior: "smooth" });
  } else {
    feed.scrollTop = nextTop;
  }
}

function scrollToUnreadDivider(feed) {
  if (!feed) return;
  const line = feed.querySelector(".chat-new-divider");
  if (line) {
    scrollFeedToEl(line, { block: "center", behavior: "auto" });
    return;
  }
  pinFeedBottom(feed);
}

function renderPager() {
  const pager = document.getElementById("chatPager");
  if (!pager) return;
  if (chatTotalPages <= 1) {
    pager.hidden = true;
    pager.innerHTML = "";
    return;
  }
  pager.hidden = false;
  const page = chatPage || 1;
  const parts = [];
  parts.push(
    `<button type="button" class="chat-page-btn" data-chat-page="${page + 1}" ${
      page >= chatTotalPages ? "disabled" : ""
    } title="Older messages">Older</button>`
  );

  const windowSize = 5;
  let start = Math.max(1, page - Math.floor(windowSize / 2));
  let end = Math.min(chatTotalPages, start + windowSize - 1);
  start = Math.max(1, end - windowSize + 1);

  if (start > 1) {
    parts.push(`<button type="button" class="chat-page-btn" data-chat-page="1">1</button>`);
    if (start > 2) parts.push(`<span class="chat-page-gap">…</span>`);
  }
  for (let p = start; p <= end; p += 1) {
    parts.push(
      `<button type="button" class="chat-page-btn${p === page ? " is-active" : ""}" data-chat-page="${p}">${p}</button>`
    );
  }
  if (end < chatTotalPages) {
    if (end < chatTotalPages - 1) parts.push(`<span class="chat-page-gap">…</span>`);
    parts.push(
      `<button type="button" class="chat-page-btn" data-chat-page="${chatTotalPages}">${chatTotalPages}</button>`
    );
  }

  parts.push(
    `<button type="button" class="chat-page-btn" data-chat-page="${page - 1}" ${
      page <= 1 ? "disabled" : ""
    } title="Newer messages">Newer</button>`
  );
  if (page > 1) {
    parts.push(
      `<button type="button" class="chat-page-btn chat-page-btn-latest" data-chat-latest="1" title="Jump to newest on page 1">Latest</button>`
    );
  }

  const unreadLabel =
    unreadCount > 0 ? `<span class="chat-page-unread">${unreadCount} new</span>` : "";

  pager.innerHTML =
    `<div class="chat-pager-row">${parts.join("")}</div>` +
    `<div class="chat-pager-meta">Page ${page} of ${chatTotalPages} · ${chatTotalCount} messages ${unreadLabel}</div>`;
}

function feedIsNearBottom(feed, threshold = 80) {
  if (!feed) return true;
  // Not scrollable yet — treat as bottom without forcing a follow.
  if (feed.scrollHeight <= feed.clientHeight + 4) return true;
  return feed.scrollHeight - feed.scrollTop - feed.clientHeight < threshold;
}

function captureFeedAnchor(feed) {
  if (!feed) return null;
  const nodes = feed.querySelectorAll(".chat-msg[data-id]");
  for (const el of nodes) {
    const bottom = el.offsetTop + el.offsetHeight;
    if (bottom > feed.scrollTop + 8) {
      return {
        id: Number(el.dataset.id),
        offset: el.offsetTop - feed.scrollTop,
      };
    }
  }
  return { top: feed.scrollTop };
}

function restoreFeedAnchor(feed, anchor) {
  if (!feed || !anchor) return;
  const prev = feed.style.scrollBehavior;
  feed.style.scrollBehavior = "auto";
  if (anchor.id) {
    const el = feed.querySelector(`.chat-msg[data-id="${anchor.id}"]`);
    if (el) {
      feed.scrollTop = Math.max(0, el.offsetTop - (anchor.offset || 0));
      feed.style.scrollBehavior = prev;
      return;
    }
  }
  if (anchor.top != null) feed.scrollTop = anchor.top;
  feed.style.scrollBehavior = prev;
}

function updateStickToLatestFromScroll() {
  const feed = document.getElementById("chatFeed");
  if (!feed) return;
  // Only auto-follow while on the newest page and actually at the bottom.
  stickToLatest = Number(chatPage || 1) === 1 && feedIsNearBottom(feed, 100);
  syncJumpLatestBtn();
}

function syncJumpLatestBtn() {
  const btn = document.getElementById("chatJumpLatest");
  const feed = document.getElementById("chatFeed");
  if (!btn || !feed) return;
  const away =
    Number(chatPage || 1) > 1 || !feedIsNearBottom(feed, 100) || !stickToLatest;
  btn.hidden = !away;
}

async function jumpToLatest() {
  stickToLatest = true;
  // Explicit Latest means the live bottom — not the unread divider mid-page.
  firstUnreadId = null;
  if (window.history?.replaceState) {
    try {
      const url = new URL(window.location.href);
      let changed = false;
      for (const key of ["page", "msg"]) {
        if (url.searchParams.has(key)) {
          url.searchParams.delete(key);
          changed = true;
        }
      }
      if (changed) {
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    } catch {
      /* ignore */
    }
  }
  await loadChatPage({
    page: 1,
    stickBottom: true,
    scrollToNew: false,
    markRead: true,
  });
  const feed = document.getElementById("chatFeed");
  pinFeedBottom(feed);
  requestAnimationFrame(() => {
    pinFeedBottom(feed);
    syncJumpLatestBtn();
  });
}

function renderFeed({ stickBottom = false, scrollToNew = false } = {}) {
  const feed = document.getElementById("chatFeed");
  if (!feed) return;
  const anchor = captureFeedAnchor(feed);
  const shouldStick = stickBottom === true || stickToLatest;

  if (!messages.length) {
    feed.innerHTML = `<p class="chat-empty">No messages yet — say hello.</p>`;
    renderPager();
    syncJumpLatestBtn();
    return;
  }

  // Oldest at top, newest at bottom
  const ordered = [...messages].sort((a, b) => Number(a.id) - Number(b.id));
  const unreadCut =
    firstUnreadId != null ? Number(firstUnreadId) : null;
  const html = [];
  for (const m of ordered) {
    if (unreadCut != null && Number(m.id) === unreadCut) {
      html.push(
        `<div class="chat-new-divider" role="separator">` +
          `<span>New messages</span>` +
          `</div>`
      );
    }
    html.push(renderMessage(m));
  }
  feed.innerHTML = html.join("");
  renderPager();

  // Never pin just because we're on page 1 — only when following latest.
  if (scrollToNew && unreadCut != null) {
    scrollToUnreadDivider(feed);
    stickToLatest = feedIsNearBottom(feed, 100);
  } else if (shouldStick) {
    pinFeedBottom(feed);
    feed.querySelectorAll(".chat-msg-gif").forEach((img) => {
      if (img.complete) return;
      img.addEventListener(
        "load",
        () => {
          if (stickToLatest) pinFeedBottom(feed);
        },
        { once: true }
      );
    });
  } else {
    restoreFeedAnchor(feed, anchor);
  }
  syncJumpLatestBtn();
}

function applyMeFromPage(data) {
  if (!data?.me?.ok) return;
  me = data.me;
  isStaff = Boolean(me.is_staff);
  renderWho();
  syncGifStaffUi();
  const compose = document.getElementById("chatCompose");
  if (compose) compose.hidden = chatRoom === "dms" && !activeDmId;
  const sendBtn = document.getElementById("chatSendBtn");
  if (sendBtn) sendBtn.disabled = Boolean(me.muted) && !activeDmId;
  if (me.muted && !activeDmId) setHint("You are muted in chat.", true);
}

async function markChatRead(messageId) {
  const id = Number(messageId);
  if (!id) return;
  if (lastReadMessageId != null && Number(lastReadMessageId) >= id) return;
  try {
    const { data } = activeDmId
      ? await supabase.rpc("gpsl_dm_mark_read", {
          p_room_id: activeDmId,
          p_message_id: id,
        })
      : await supabase.rpc("gpsl_chat_mark_read", {
          p_message_id: id,
        });
    if (data?.ok && data.last_read_message_id != null) {
      lastReadMessageId = Number(data.last_read_message_id);
      if (firstUnreadId != null && Number(firstUnreadId) <= lastReadMessageId) {
        firstUnreadId = null;
        unreadCount = 0;
      }
      refreshChatNavBadge().catch(() => {});
    }
  } catch (err) {
    console.warn("gpsl_chat_mark_read", err);
  }
}

function scheduleMarkReadForVisible() {
  window.clearTimeout(markReadTimer);
  markReadTimer = window.setTimeout(() => {
    if (!messages.length) return;
    const maxId = Math.max(...messages.map((m) => Number(m.id) || 0));
    if (maxId > 0) markChatRead(maxId);
  }, 1200);
}

async function loadChatPage({
  page = chatPage,
  stickBottom = null,
  scrollToNew = false,
  markRead = false,
} = {}) {
  if (chatRoom === "dms" && !activeDmId) {
    await refreshDmList();
    renderDmList();
    return;
  }
  const seq = ++chatLoadSeq;
  const args = activeDmId
    ? { p_room_id: activeDmId, p_page_size: CHAT_PAGE_SIZE }
    : { p_page_size: CHAT_PAGE_SIZE, p_room: chatRoom };
  if (page != null) args.p_page = Number(page);

  const { data, error } = activeDmId
    ? await supabase.rpc("gpsl_dm_page", args)
    : await supabase.rpc("gpsl_chat_page", args);
  // Newer jump/poll started while we were in flight — drop this stale result.
  if (seq !== chatLoadSeq) return;

  if (error) {
    // Fallback while SQL patch is pending.
    if (!activeDmId && /gpsl_chat_page|schema cache|could not find/i.test(error.message || "")) {
      return refreshMessagesLegacy({ full: true, stickBottom });
    }
    setError(
      activeDmId && /gpsl_dm_page|schema cache|could not find/i.test(error.message || "")
        ? "Private chats need the fixture DM SQL patch."
        : error.message || "Could not load chat."
    );
    return;
  }
  if (!data?.ok) {
    setError(
      data?.reason === "auth"
        ? "Sign in to use chat."
        : data?.reason === "forbidden"
          ? "This private chat is only for the two club owners."
          : "Could not load chat."
    );
    if (activeDmId && data?.reason === "forbidden") {
      activeDmId = null;
      activeDmRoom = null;
    }
    return;
  }

  setError("");
  if (activeDmId && data.room) {
    activeDmRoom = data.room;
    await fillDmOwnerTags([activeDmRoom]);
    syncRoomChrome();
  }
  applyMeFromPage(data);
  messages = Array.isArray(data.messages) ? data.messages : [];
  chatPage = Number(data.page) || 1;
  chatTotalPages = Number(data.total_pages) || 1;
  chatTotalCount = Number(data.total_count) || messages.length;
  lastReadMessageId =
    data.last_read_message_id != null ? Number(data.last_read_message_id) : null;
  // Explicit Latest (stick + page 1) stays on the live bottom, not the unread cut.
  if (stickToLatest && stickBottom === true && chatPage === 1) {
    firstUnreadId = null;
  } else {
    firstUnreadId =
      data.first_unread_id != null ? Number(data.first_unread_id) : null;
  }
  unreadCount = Number(data.unread_count) || 0;

  // Preserve scroll unless caller asks to stick/jump. Poll must not yank the view.
  const stick = stickBottom === true;
  const jumpNew = scrollToNew === true;

  renderFeed({ stickBottom: stick, scrollToNew: jumpNew });

  // Don't auto-mark-read while browsing older history on page 1.
  if (markRead || (chatPage === 1 && stickToLatest)) scheduleMarkReadForVisible();
}

/** Legacy list RPC until gpsl_chat_page is applied. */
async function refreshMessagesLegacy({ full = false, stickBottom = null } = {}) {
  const afterId = !full && messages.length
    ? Math.max(...messages.map((m) => Number(m.id) || 0))
    : null;

  const { data, error } = await supabase.rpc("gpsl_chat_list", {
    p_after_id: afterId,
    p_limit: full ? 100 : 50,
    p_room: chatRoom,
  });

  if (error) {
    setError(error.message || "Could not load chat.");
    return;
  }
  if (!data?.ok) {
    setError(data?.reason === "auth" ? "Sign in to use chat." : "Could not load chat.");
    return;
  }

  setError("");
  applyMeFromPage(data);
  const incoming = Array.isArray(data.messages) ? data.messages : [];
  const stick =
    stickBottom != null
      ? stickBottom
      : (() => {
          const feed = document.getElementById("chatFeed");
          return feed
            ? feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80
            : true;
        })();

  if (full || !afterId) {
    messages = incoming;
    chatPage = 1;
    chatTotalPages = 1;
    chatTotalCount = incoming.length;
    renderFeed({ stickBottom: stick });
    return;
  }

  if (!incoming.length) return;
  const byId = new Map(messages.map((m) => [Number(m.id), m]));
  for (const m of incoming) byId.set(Number(m.id), m);
  messages = [...byId.values()];
  renderFeed({ stickBottom: stick });
}

async function refreshMessages(opts = {}) {
  // Prefer paged API; legacy path only if page RPC missing.
  if (opts.full === false && chatPage != null) {
    return loadChatPage({
      page: chatPage,
      stickBottom: opts.stickBottom,
      markRead: false,
    });
  }
  return loadChatPage({
    page: opts.page != null ? opts.page : chatPage,
    stickBottom: opts.stickBottom,
    scrollToNew: opts.scrollToNew,
    markRead: opts.markRead,
  });
}

function closeMsgMenus(exceptBtn = null) {
  document.querySelectorAll(".chat-msg-menu.is-open").forEach((wrap) => {
    const btn = wrap.querySelector("[data-msg-menu]");
    if (exceptBtn && btn === exceptBtn) return;
    wrap.classList.remove("is-open");
    const drop = wrap.querySelector(".chat-msg-menu-drop");
    if (drop) drop.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  });
}

function toggleMsgMenu(btn) {
  if (!btn) return;
  const wrap = btn.closest(".chat-msg-menu");
  const drop = wrap?.querySelector(".chat-msg-menu-drop");
  if (!wrap || !drop) return;
  const open = !wrap.classList.contains("is-open");
  closeMsgMenus(open ? btn : null);
  wrap.classList.toggle("is-open", open);
  drop.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function closeReactFloating() {
  const pop = document.getElementById("chatReactFloating");
  if (pop) {
    pop.hidden = true;
    pop.innerHTML = "";
    pop.style.cssText = "";
  }
  document.querySelectorAll("[data-react-open]").forEach((btn) => {
    btn.setAttribute("aria-expanded", "false");
  });
  reactTargetId = null;
}

function openReactPopover(messageId, anchorEl) {
  const pop = document.getElementById("chatReactFloating");
  if (!pop) return;
  const id = Number(messageId);
  if (reactTargetId === id && !pop.hidden) {
    closeReactFloating();
    return;
  }

  pop.innerHTML = REACTION_EMOJIS.map((emoji) => {
    const custom = CUSTOM_REACTIONS[emoji];
    const inner = custom
      ? `<img src="${escapeHtml(custom.src)}" alt="" width="20" height="20">`
      : emoji;
    return (
      `<button type="button" class="chat-react-pick" data-pick-emoji="${escapeHtml(emoji)}" data-msg="${id}" title="${escapeHtml(custom?.label || emoji)}">${inner}</button>`
    );
  }).join("");

  pop.hidden = false;
  reactTargetId = id;
  document.querySelectorAll(`[data-react-open="${id}"]`).forEach((btn) => {
    btn.setAttribute("aria-expanded", "true");
  });

  const anchor =
    anchorEl?.closest?.(".chat-msg") ||
    document.querySelector(`.chat-msg[data-id="${id}"]`) ||
    anchorEl;
  const rect = (anchorEl || anchor)?.getBoundingClientRect?.();
  if (rect) {
    const approxH = Math.min(window.innerHeight * 0.44, 240);
    let top = rect.bottom + 6;
    if (top + approxH > window.innerHeight - 8) {
      top = Math.max(8, rect.top - approxH - 6);
    }
    const left = Math.min(window.innerWidth - 300, Math.max(8, rect.left));
    pop.style.position = "fixed";
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    pop.style.right = "auto";
    pop.style.bottom = "auto";
  }
}

function looksLikeGifUrl(text) {
  const u = String(text || "").trim();
  if (!/^https:\/\//i.test(u)) return false;
  const lower = u.toLowerCase();
  if (/^https:\/\/(www\.)?tenor\.com\/?$/i.test(lower)) return false;
  if (/^https:\/\/(www\.)?tenor\.com\/view\//i.test(lower)) return false;
  if (/^https:\/\/(www\.)?giphy\.com\/?$/i.test(lower)) return false;
  if (/\/storage\/v1\/object\/public\/gpsl-chat-media\//i.test(lower)) return true;
  if (/\.(gif|webp|png|jpe?g)(\?|#|$)/i.test(lower)) return true;
  return (
    lower.includes("media.tenor.com") ||
    lower.includes("media1.tenor.com") ||
    lower.includes("c.tenor.com") ||
    lower.includes("i.giphy.com") ||
    lower.includes("media.giphy.com") ||
    /giphy\.com\/media\//i.test(lower)
  );
}

const CHAT_IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const CHAT_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

function extForImageType(mime) {
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "jpg";
}

async function uploadChatImageFile(file) {
  if (!file) return { ok: false, reason: "empty" };
  const mime = String(file.type || "").toLowerCase();
  if (!CHAT_IMAGE_TYPES.has(mime)) {
    return { ok: false, reason: "type" };
  }
  if (file.size > CHAT_IMAGE_MAX_BYTES) {
    return { ok: false, reason: "too_big" };
  }
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  const uid = userData?.user?.id;
  if (userErr || !uid) return { ok: false, reason: "auth" };

  const ext = extForImageType(mime);
  const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  const { error: upErr } = await supabase.storage
    .from("gpsl-chat-media")
    .upload(path, file, {
      contentType: mime,
      cacheControl: "3600",
      upsert: false,
    });
  if (upErr) {
    return { ok: false, reason: "upload", detail: upErr.message };
  }
  const { data: pub } = supabase.storage.from("gpsl-chat-media").getPublicUrl(path);
  const url = pub?.publicUrl;
  if (!url) return { ok: false, reason: "url" };
  return { ok: true, url };
}

async function attachChatImageFile(file) {
  setHint("Uploading image…");
  const res = await uploadChatImageFile(file);
  if (!res.ok) {
    const reasons = {
      type: "Use PNG, JPG, WebP, or GIF.",
      too_big: "Image is too large (max 3 MB).",
      auth: "Sign in again, then attach the image.",
      upload: res.detail || "Upload failed — run the chat image SQL if you have not.",
      url: "Upload finished but no public URL came back.",
      empty: "No image selected.",
    };
    setHint(reasons[res.reason] || "Could not attach image.", true);
    return false;
  }
  setPendingGif(res.url, res.url);
  setHint("Image attached — add a message if you want, then hit Send.");
  return true;
}

function syncGifStaffUi() {
  const saveBtn = document.getElementById("chatGifSavePack");
  const label = document.getElementById("chatGifLabel");
  if (saveBtn) saveBtn.hidden = !isStaff;
  if (label) label.hidden = !isStaff;
}

function setPendingGif(url, preview = null) {
  pendingGifUrl = url || null;
  pendingGifPreview = preview || url || null;
  const wrap = document.getElementById("chatPendingGif");
  const img = document.getElementById("chatPendingGifImg");
  const label = document.getElementById("chatPendingGifLabel");
  if (!wrap || !img) return;
  if (!pendingGifUrl) {
    wrap.hidden = true;
    img.removeAttribute("src");
    return;
  }
  img.src = pendingGifPreview;
  if (label) {
    const isGif = /\.gif(\?|#|$)/i.test(pendingGifUrl) || /giphy|tenor/i.test(pendingGifUrl);
    label.textContent = isGif
      ? "GIF attached — Send to post with your message"
      : "Image attached — Send to post with your message";
  }
  wrap.hidden = false;
}

function clearPendingGif() {
  setPendingGif(null);
}

function renderTenorGrid(gifs, { append = false } = {}) {
  const grid = document.getElementById("chatGifGrid");
  if (!grid) return;
  const html = (Array.isArray(gifs) ? gifs : [])
    .map(
      (g) =>
        `<button type="button" title="${escapeHtml(g.title || "GIF")}" ` +
        `data-tenor-url="${escapeHtml(g.url)}" data-tenor-preview="${escapeHtml(g.preview || g.url)}">` +
        `<img src="${escapeHtml(g.preview || g.url)}" alt="" loading="lazy">` +
        `</button>`
    )
    .join("");
  if (append) grid.insertAdjacentHTML("beforeend", html);
  else grid.innerHTML = html || `<p class="chat-empty" style="margin:8px">No GIFs found.</p>`;
}

function setGifKeyUi(configured) {
  if (gifSearchReady) configured = true;
  const statusEl = document.getElementById("chatGifTenorStatus");
  const staffKey = document.getElementById("chatGifStaffKey");
  if (staffKey) {
    // Only staff need the one-time key box, and only when search is not working yet.
    staffKey.hidden = !(isStaff && !configured);
    if (configured) {
      const keyInput = document.getElementById("chatTenorKey");
      if (keyInput) keyInput.value = "";
    }
  }
  if (!statusEl) return;
  if (configured) {
    statusEl.hidden = true;
    statusEl.textContent = "";
    return;
  }
  statusEl.hidden = false;
  statusEl.innerHTML = isStaff
    ? `GIF search needs a <b>Giphy</b> key (Tenor closed new API clients). Create one free at <a href="https://developers.giphy.com/dashboard/?create=true" target="_blank" rel="noopener noreferrer">developers.giphy.com</a>, paste below, then click <b>Save key</b> — then everyone can browse.`
    : `GIF search isn’t set up yet — ask staff to add a Giphy API key. You can still use Pack / paste link below.`;
}

async function refreshTenorStatus() {
  // If browse already works, never re-open the key prompt from a lagging status RPC.
  if (gifSearchReady) {
    setGifKeyUi(true);
    return;
  }
  const { data } = await supabase.rpc("gpsl_chat_tenor_status");
  setGifKeyUi(Boolean(data?.configured));
}

async function searchTenor({ q = "", append = false } = {}) {
  if (tenorLoading) return;
  const grid = document.getElementById("chatGifGrid");
  const moreBtn = document.getElementById("chatGifMore");
  if (!append && grid) {
    grid.innerHTML = `<p class="chat-empty" style="margin:8px">Loading GIFs…</p>`;
  }
  tenorLoading = true;
  try {
    const body = {
      q: q || "",
      limit: 24,
      offset: append && tenorNext ? Number(tenorNext) || 0 : 0,
    };
    const { data, error } = await supabase.functions.invoke("chat-gif-search", {
      body,
    });
    if (error) {
      if (grid && !append) {
        grid.innerHTML = `<p class="chat-empty" style="margin:8px">Could not reach GIF search.</p>`;
      }
      setHint(error.message || "GIF search failed.", true);
      return;
    }
    if (!data?.ok) {
      if (data?.reason === "no_key") {
        gifSearchReady = false;
        setGifKeyUi(false);
        if (grid && !append) {
          grid.innerHTML = `<p class="chat-empty" style="margin:8px">Connect Giphy to browse GIFs.</p>`;
        }
      } else if (grid && !append) {
        grid.innerHTML = `<p class="chat-empty" style="margin:8px">${escapeHtml(data?.message || "No GIFs.")}</p>`;
      }
      return;
    }
    // Search works → key is live; hide the setup prompt even if status RPC lags.
    gifSearchReady = true;
    setGifKeyUi(true);
    tenorNext = data.next || null;
    tenorQuery = q || "";
    renderTenorGrid(data.gifs || [], { append });
    if (moreBtn) moreBtn.hidden = !tenorNext;
  } finally {
    tenorLoading = false;
  }
}

async function loadGifPack() {
  const pack = document.getElementById("chatGifPack");
  if (!pack) return;
  syncGifStaffUi();
  const { data, error } = await supabase.rpc("gpsl_chat_gif_pack_list");
  if (error) {
    pack.innerHTML = `<p class="chat-empty" style="margin:8px">Pack unavailable.</p>`;
    return;
  }
  const rows = Array.isArray(data) ? data : [];
  if (!rows.length) {
    pack.innerHTML = `<p class="chat-empty" style="margin:8px">Shared pack empty.</p>`;
    return;
  }
  pack.innerHTML = rows
    .map((g) => {
      const remove = isStaff
        ? `<button type="button" class="chat-gif-pack-remove" data-pack-remove="${Number(g.id)}" title="Remove from pack">×</button>`
        : "";
      return (
        `<div class="chat-gif-pack-item">` +
        `<button type="button" data-pack-gif="${escapeHtml(g.gif_url)}" data-pack-preview="${escapeHtml(g.gif_url)}" title="${escapeHtml(g.label)}">` +
        `<img src="${escapeHtml(g.gif_url)}" alt="${escapeHtml(g.label)}" loading="lazy">` +
        `</button>${remove}</div>`
      );
    })
    .join("");
}

async function saveGifToPack() {
  if (!isStaff) return;
  const url = String(document.getElementById("chatGifUrl")?.value || "").trim();
  const label = String(document.getElementById("chatGifLabel")?.value || "").trim();
  if (!url) {
    setHint("Paste a GIF link first.", true);
    return;
  }
  const { data, error } = await supabase.rpc("gpsl_chat_gif_pack_add", {
    p_gif_url: url,
    p_label: label || null,
    p_sort_order: 100,
  });
  if (error || !data?.ok) {
    setHint(
      data?.reason === "bad_gif"
        ? "That link isn’t allowed — use Tenor/Giphy/direct .gif HTTPS."
        : error?.message || "Could not save to pack.",
      true
    );
    return;
  }
  setHint("Saved to shared GIF pack.");
  await loadGifPack();
}

async function removeGifFromPack(id) {
  if (!isStaff || !id) return;
  if (!confirm("Remove this GIF from the shared pack?")) return;
  const { data, error } = await supabase.rpc("gpsl_chat_gif_pack_remove", {
    p_id: Number(id),
  });
  if (error || !data?.ok) {
    setHint(error?.message || "Could not remove.", true);
    return;
  }
  await loadGifPack();
}

async function sendMessage({ body = null, gifUrl = null } = {}) {
  if (sending || (me?.muted && !activeDmId)) return;
  if (chatRoom === "dms" && !activeDmId) return;
  let text = body != null ? String(body).trim() : String(document.getElementById("chatBody")?.value || "").trim();
  let gif = gifUrl != null ? String(gifUrl).trim() : pendingGifUrl || "";
  // Paste a GIF/Tenor/Giphy URL in the box → send as GIF.
  if (!gif && looksLikeGifUrl(text)) {
    gif = text;
    text = "";
  }
  if (!text && !gif) {
    setHint("Write something, or pick a GIF.", true);
    return;
  }
  if (text.length > MAX_CHARS) {
    setHint(`Max ${MAX_CHARS} characters.`, true);
    return;
  }

  sending = true;
  const sendBtn = document.getElementById("chatSendBtn");
  if (sendBtn) sendBtn.disabled = true;
  setHint("Sending…");

  const postArgs = activeDmId
    ? {
        p_room_id: activeDmId,
        p_body: text || null,
        p_gif_url: gif || null,
      }
    : {
        p_body: text || null,
        p_gif_url: gif || null,
        p_room: chatRoom,
      };
  // Only send reply arg when set — otherwise PostgREST requires the 3-arg RPC.
  if (pendingReply?.id) postArgs.p_reply_to_id = Number(pendingReply.id);

  let { data, error } = activeDmId
    ? await supabase.rpc("gpsl_dm_post", postArgs)
    : await supabase.rpc("gpsl_chat_post", postArgs);
  // If replies SQL isn’t applied yet, retry without the reply arg.
  if (
    !activeDmId &&
    error &&
    pendingReply?.id &&
    /gpsl_chat_post|schema cache|could not find/i.test(error.message || "")
  ) {
    const retry = await supabase.rpc("gpsl_chat_post", {
      p_body: text || null,
      p_gif_url: gif || null,
      p_room: chatRoom,
    });
    data = retry.data;
    error = retry.error;
    if (!error && data?.ok) {
      clearPendingReply();
      setHint("Sent (reply link needs SQL patch — message posted without reply).", true);
    }
  }

  sending = false;
  if (sendBtn) sendBtn.disabled = Boolean(me?.muted) && !activeDmId;

  if (error) {
    const msg = error.message || "Could not send.";
    if (/Transfers chat is only open|transfer window/i.test(msg)) {
      setHint(
        transfersRoomStatus.blurb ||
          "Transfers chat only opens in Jun–Aug / Jan when the window is on.",
        true
      );
      refreshTransfersRoomStatus({ bounceIfClosed: true }).catch(() => {});
      return;
    }
    setHint(msg, true);
    return;
  }
  if (!data?.ok) {
    const reasons = {
      muted: "You are muted.",
      empty: "Write something or add a GIF.",
      too_long: `Max ${MAX_CHARS} characters.`,
      bad_gif:
        "Need the GIF image URL (media.tenor.com / c.tenor.com), not tenor.com itself.",
      rate: "Slow down — wait a few seconds.",
      rate_burst: "Too many messages — wait a few minutes.",
      auth: "Sign in again.",
      forbidden: "This private chat is only for the two club owners.",
      vacant: "That club has no owner, so this chat is closed.",
    };
    setHint(reasons[data?.reason] || "Could not send.", true);
    return;
  }

  // Staff: sending a valid GIF also saves it into the shared pack.
  // Private DMs stay out of the shared pack.
  if (!activeDmId && isStaff && gif && looksLikeGifUrl(gif)) {
    try {
      await supabase.rpc("gpsl_chat_gif_pack_add", {
        p_gif_url: gif,
        p_label: null,
        p_sort_order: 100,
      });
      await loadGifPack();
    } catch (_) {
      /* pack save is best-effort */
    }
  }

  const ta = document.getElementById("chatBody");
  if (ta && (text || gif)) {
    ta.value = "";
    updateCharCount();
    if (isNarrowChat()) ta.blur();
    autoGrowTextarea();
    syncChatVisualViewport();
  }
  clearPendingGif();
  clearPendingReply();
  document.getElementById("chatGifPanel").hidden = true;
  const gifUrlInput = document.getElementById("chatGifUrl");
  if (gifUrlInput) gifUrlInput.value = "";
  setHint(gif && isStaff ? "GIF sent (and saved to pack if new)." : "");
  chatPage = 1;
  await loadChatPage({ page: 1, stickBottom: true, markRead: true });
  if (text && !activeDmId) {
    await maybeReportFriendlyScore(text, data?.id ?? data?.message_id);
  }
  if (text && text.includes("@") && !activeDmId) {
    refreshMentionNotices().catch(() => {});
    kickPushDispatch().catch(() => {});
  }
}

async function deleteMessage(id) {
  if (!id) return;
  if (!confirm("Delete this message?")) return;
  const { data, error } = activeDmId
    ? await supabase.rpc("gpsl_dm_delete", { p_message_id: Number(id) })
    : await supabase.rpc("gpsl_chat_delete", { p_message_id: Number(id) });
  if (error || !data?.ok) {
    const reason = data?.reason;
    setHint(
      reason === "rolled_off"
        ? "Message has scrolled off the room cap."
        : error?.message || reason || "Could not delete.",
      true
    );
    return;
  }
  if (Number(editingMessageId) === Number(id)) {
    editingMessageId = null;
    editingDraft = null;
  }
  messages = messages.filter((m) => Number(m.id) !== Number(id));
  renderFeed();
  setHint("Deleted.");
}

function startEditMessage(id) {
  editingMessageId = Number(id) || null;
  const prev = messages.find((m) => Number(m.id) === editingMessageId);
  editingDraft = prev?.body != null ? String(prev.body) : "";
  renderFeed({ stickBottom: false });
  window.setTimeout(() => {
    const ta = document.querySelector(
      `.chat-msg-edit-input[data-edit-input="${editingMessageId}"]`
    );
    ta?.focus();
    if (ta) {
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
    }
  }, 0);
}

function cancelEditMessage() {
  editingMessageId = null;
  editingDraft = null;
  renderFeed({ stickBottom: false });
}

async function saveEditMessage(id) {
  const mid = Number(id);
  if (!mid || (me?.muted && !activeDmId)) return;
  const ta = document.querySelector(`.chat-msg-edit-input[data-edit-input="${mid}"]`);
  const text = String(ta?.value || "").trim();
  const prev = messages.find((m) => Number(m.id) === mid);
  if (!text && !prev?.gif_url) {
    setHint("Message can’t be empty.", true);
    return;
  }
  const { data, error } = activeDmId
    ? await supabase.rpc("gpsl_dm_edit", { p_message_id: mid, p_body: text || null })
    : await supabase.rpc("gpsl_chat_edit", {
        p_message_id: mid,
        p_body: text || null,
      });
  if (error || !data?.ok) {
    const reason = data?.reason;
    setHint(
      reason === "rolled_off"
        ? "Message has scrolled off the room cap."
        : reason === "too_long"
          ? "Max 500 characters."
          : error?.message || reason || "Could not edit.",
      true
    );
    return;
  }
  editingMessageId = null;
  editingDraft = null;
  const idx = messages.findIndex((m) => Number(m.id) === mid);
  if (idx >= 0) {
    messages[idx] = {
      ...messages[idx],
      body: data.body != null ? data.body : text || null,
      edited_at: data.edited_at || messages[idx].edited_at || new Date().toISOString(),
    };
  }
  setHint(data.changed === false ? "" : "Edited.");
  renderFeed({ stickBottom: false });
}

async function muteUser(userId, tag) {
  if (!isStaff || !userId) return;
  const hoursRaw = prompt(
    `Mute @${tag || "user"} for how many hours?\n(Leave blank for until unmuted)`,
    "24"
  );
  if (hoursRaw === null) return;
  const hours = String(hoursRaw).trim() === "" ? null : Number(hoursRaw);
  if (hours != null && (!Number.isFinite(hours) || hours <= 0)) {
    setHint("Enter a positive number of hours, or blank.", true);
    return;
  }
  const { data, error } = await supabase.rpc("gpsl_chat_mute", {
    p_user_id: userId,
    p_hours: hours,
    p_reason: "Chat mute",
  });
  if (error || !data?.ok) {
    setHint(error?.message || "Could not mute.", true);
    return;
  }
  setHint(`Muted @${tag || "user"}.`);
}

async function toggleReaction(messageId, emoji) {
  if (!messageId || !emoji || (me?.muted && !activeDmId)) return;
  const { data, error } = activeDmId
    ? await supabase.rpc("gpsl_dm_react_toggle", {
        p_message_id: Number(messageId),
        p_emoji: emoji,
      })
    : await supabase.rpc("gpsl_chat_react_toggle", {
        p_message_id: Number(messageId),
        p_emoji: emoji,
      });
  if (error || !data?.ok) {
    const reasons = {
      muted: "You are muted.",
      max_reactions: "Max 3 different reactions per message.",
      emoji: "That emoji isn’t allowed.",
    };
    setHint(reasons[data?.reason] || error?.message || "Could not react.", true);
    return;
  }
  closeReactFloating();
  applyReactionLocally(messageId, emoji, Boolean(data.on));
}

function bindUi() {
  document.getElementById("chatCopyRoomLink")?.addEventListener("click", () => {
    const meta = CHAT_ROOMS[chatRoom] || CHAT_ROOMS.league;
    copyChatLink(
      roomSharePaste(chatRoom),
      `Copied ${meta.title} room link — paste it in another chat.`
    );
  });

  document.getElementById("chatRoomTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-room]");
    if (!btn) return;
    if (btn.disabled || btn.classList.contains("is-locked")) {
      if (btn.dataset.room === "transfers") {
        setHint(
          transfersRoomStatus.blurb ||
            "Transfers chat only opens in Jun–Aug / Jan when the window is on.",
          true
        );
      }
      return;
    }
    switchChatRoom(btn.dataset.room);
  });

  document.getElementById("chatDmBack")?.addEventListener("click", () => {
    void showDmList();
  });
  document.getElementById("chatDmDelete")?.addEventListener("click", () => {
    if (activeDmId) void deleteDmRoom(activeDmId);
  });

  document.getElementById("chatFeed")?.addEventListener("click", (e) => {
    const openBtn = e.target.closest("[data-dm-open]");
    if (openBtn) {
      void openDmRoom(openBtn.dataset.dmOpen);
      return;
    }
    const delBtn = e.target.closest("[data-dm-del]");
    if (delBtn) {
      void deleteDmRoom(delBtn.dataset.dmDel);
    }
  });

  document.getElementById("chatJumpLatest")?.addEventListener("click", () => {
    jumpToLatest();
  });
  document.getElementById("chatFeed")?.addEventListener(
    "scroll",
    () => {
      updateStickToLatestFromScroll();
    },
    { passive: true }
  );

  document.getElementById("chatPager")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-chat-latest]")) {
      e.preventDefault();
      jumpToLatest();
      return;
    }
    const btn = e.target.closest("[data-chat-page]");
    if (!btn || btn.disabled) return;
    const next = Number(btn.dataset.chatPage);
    if (!Number.isFinite(next) || next < 1) return;
    // Mark what you've seen on this page before leaving.
    if (messages.length) {
      const maxId = Math.max(...messages.map((m) => Number(m.id) || 0));
      if (maxId) markChatRead(maxId);
    }
    if (next === 1) {
      stickToLatest = true;
      firstUnreadId = null;
    } else {
      stickToLatest = false;
    }
    loadChatPage({
      page: next,
      stickBottom: next === 1,
      scrollToNew: false,
      markRead: next === 1,
    });
  });

  const ta = document.getElementById("chatBody");
  syncChatVisualViewport();
  window.visualViewport?.addEventListener("resize", syncChatVisualViewport);
  window.visualViewport?.addEventListener("scroll", syncChatVisualViewport);
  window.addEventListener("orientationchange", () => {
    window.setTimeout(syncChatVisualViewport, 120);
  });
  ta?.addEventListener("input", () => {
    updateCharCount();
    autoGrowTextarea();
    onComposeInputForMentions();
  });
  ta?.addEventListener("focus", () => {
    autoGrowTextarea();
    window.requestAnimationFrame(() => {
      syncChatVisualViewport();
      window.scrollTo(0, 0);
    });
  });
  ta?.addEventListener("blur", () => {
    autoGrowTextarea();
    window.requestAnimationFrame(syncChatVisualViewport);
  });
  ta?.addEventListener("keydown", (e) => {
    const panel = document.getElementById("chatMentionPanel");
    const open = panel && !panel.hidden && mentionHits.length;
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (e.key === "ArrowDown") {
        mentionIndex = (mentionIndex + 1) % mentionHits.length;
      } else {
        mentionIndex = (mentionIndex - 1 + mentionHits.length) % mentionHits.length;
      }
      renderMentionPanel();
      return;
    }
    if (open && (e.key === "Enter" || e.key === "Tab")) {
      e.preventDefault();
      if (mentionIndex >= 0 && mentionHits[mentionIndex]) {
        insertMention(mentionHits[mentionIndex]);
      }
      return;
    }
    if (open && e.key === "Escape") {
      e.preventDefault();
      hideMentions();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });
  document.getElementById("chatMentionPanel")?.addEventListener("mousedown", (e) => {
    const btn = e.target.closest("[data-mention-i]");
    if (!btn) return;
    e.preventDefault();
    const i = Number(btn.dataset.mentionI);
    if (mentionHits[i]) insertMention(mentionHits[i]);
  });

  document.getElementById("chatSendBtn")?.addEventListener("click", () => sendMessage());
  document.getElementById("chatEditTagBtn")?.addEventListener("click", () => {
    editMyChatTag();
  });
  document.getElementById("chatImgBtn")?.addEventListener("click", () => {
    document.getElementById("chatImgFile")?.click();
  });
  document.getElementById("chatImgFile")?.addEventListener("change", async (e) => {
    const file = e.target?.files?.[0];
    e.target.value = "";
    if (!file) return;
    await attachChatImageFile(file);
    document.getElementById("chatBody")?.focus();
  });
  document.getElementById("chatBody")?.addEventListener("paste", async (e) => {
    const items = e.clipboardData?.items;
    if (!items?.length) return;
    let imageFile = null;
    for (const item of items) {
      if (item.kind === "file" && String(item.type || "").startsWith("image/")) {
        imageFile = item.getAsFile();
        break;
      }
    }
    if (!imageFile) return;
    e.preventDefault();
    await attachChatImageFile(imageFile);
  });
  document.getElementById("chatMentionsBtn")?.addEventListener("click", () => {
    const panel = document.getElementById("chatMentionsPanel");
    setMentionsOpen(Boolean(panel?.hidden));
  });
  document.getElementById("chatMentionsClose")?.addEventListener("click", () => {
    setMentionsOpen(false);
  });
  document.getElementById("chatMentionsDismissAll")?.addEventListener("click", () => {
    void dismissAllMentionNotices();
  });
  document.getElementById("chatMentionsList")?.addEventListener("click", (e) => {
    const discard = e.target.closest("[data-mention-dismiss]");
    if (discard) {
      e.preventDefault();
      e.stopPropagation();
      void dismissMentionNotice(discard.dataset.mentionDismiss);
      return;
    }
    const open = e.target.closest("[data-mention-open]");
    if (!open) return;
    jumpToMention(
      open.dataset.mentionOpen,
      open.dataset.mentionMsg,
      open.dataset.mentionRoom
    );
  });
  document.getElementById("chatPresenceList")?.addEventListener("click", (e) => {
    const expandBtn = e.target.closest("[data-presence-expand]");
    if (expandBtn) {
      e.preventDefault();
      const key = String(expandBtn.dataset.presenceExpand || "");
      if (!key) return;
      if (presenceSectionOpen.has(key)) presenceSectionOpen.delete(key);
      else presenceSectionOpen.add(key);
      refreshPresenceList();
      return;
    }
    const dmBtn = e.target.closest("[data-presence-dm]");
    if (dmBtn) {
      dmFromPresence(dmBtn.dataset.presenceDm, dmBtn.dataset.presenceTag, dmBtn.dataset.presenceRole);
      return;
    }
    const renameBtn = e.target.closest("[data-presence-rename]");
    if (renameBtn) {
      adminRenameFromPresence(
        renameBtn.dataset.presenceRename,
        renameBtn.dataset.presenceTag,
        renameBtn.dataset.presenceRole
      );
    }
  });
  document.getElementById("chatGifBtn")?.addEventListener("click", async () => {
    closeReactFloating();
    const panel = document.getElementById("chatGifPanel");
    if (!panel) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      const searchEl = document.getElementById("chatGifSearch");
      // Browsers treat nearby key fields as login forms and dump the account email here.
      if (searchEl) searchEl.value = "";
      await loadGifPack();
      // Browse first. Key box only appears if search returns no_key.
      await searchTenor({ q: "" });
      if (gifSearchReady) setGifKeyUi(true);
      else await refreshTenorStatus();
      // Focus after a tick so autofill doesn't refill the email.
      setTimeout(() => {
        if (searchEl) {
          searchEl.value = "";
          searchEl.focus();
        }
        if (gifSearchReady) setGifKeyUi(true);
      }, 0);
    }
  });
  document.getElementById("chatGifClose")?.addEventListener("click", () => {
    document.getElementById("chatGifPanel").hidden = true;
  });
  document.getElementById("chatGifSearchBtn")?.addEventListener("click", () => {
    const q = String(document.getElementById("chatGifSearch")?.value || "").trim();
    if (/@/.test(q)) {
      setHint("That’s an email — type a GIF search like “goal” or “celebrate”.", true);
      return;
    }
    searchTenor({ q });
  });
  document.getElementById("chatGifSearch")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const q = String(e.currentTarget.value || "").trim();
    if (/@/.test(q)) {
      setHint("That’s an email — type a GIF search like “goal” or “celebrate”.", true);
      return;
    }
    searchTenor({ q });
  });
  document.getElementById("chatGifMore")?.addEventListener("click", () => {
    searchTenor({ q: tenorQuery, append: true });
  });
  document.getElementById("chatGifGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tenor-url]");
    if (!btn) return;
    const url = btn.dataset.tenorUrl;
    const preview = btn.dataset.tenorPreview || url;
    setPendingGif(url, preview);
    document.getElementById("chatGifPanel").hidden = true;
    setHint("GIF attached — add a message if you want, then hit Send.");
    document.getElementById("chatBody")?.focus();
  });
  document.getElementById("chatPendingGifClear")?.addEventListener("click", () => {
    clearPendingGif();
  });
  document.getElementById("chatPendingReplyClear")?.addEventListener("click", () => {
    clearPendingReply();
    setHint("");
  });
  async function saveGiphyKey() {
    const key = String(document.getElementById("chatTenorKey")?.value || "").trim();
    if (key && /@/.test(key)) {
      setHint("Paste the Giphy API key (not your email) into the key box, then Save key.", true);
      return;
    }
    const { data, error } = await supabase.rpc("gpsl_chat_set_tenor_key", { p_key: key });
    if (error || !data?.ok) {
      setHint(error?.message || data?.reason || "Could not save Giphy key.", true);
      return;
    }
    setHint(key ? "Giphy key saved — loading GIFs…" : "Giphy key cleared.");
    setGifKeyUi(Boolean(data?.configured));
    if (key) await searchTenor({ q: "" });
    else await refreshTenorStatus();
  }
  document.getElementById("chatTenorKeySave")?.addEventListener("click", () => {
    saveGiphyKey();
  });
  document.getElementById("chatTenorKey")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    saveGiphyKey();
  });
  document.getElementById("chatGifSend")?.addEventListener("click", () => {
    const url = document.getElementById("chatGifUrl")?.value || "";
    if (!url) {
      setHint("Paste a GIF link or pick from the grid.", true);
      return;
    }
    setPendingGif(url, url);
    document.getElementById("chatGifPanel").hidden = true;
    setHint("GIF attached — add a message if you want, then hit Send.");
    document.getElementById("chatBody")?.focus();
  });
  document.getElementById("chatGifSavePack")?.addEventListener("click", () => {
    saveGifToPack();
  });

  document.getElementById("chatReactFloating")?.addEventListener("click", (e) => {
    const pick = e.target.closest("[data-pick-emoji]");
    if (!pick) return;
    e.stopPropagation();
    toggleReaction(pick.dataset.msg, pick.dataset.pickEmoji);
  });

  document.getElementById("chatFeed")?.addEventListener("input", (e) => {
    const ta = e.target.closest(".chat-msg-edit-input");
    if (!ta || !editingMessageId) return;
    if (Number(ta.dataset.editInput) !== Number(editingMessageId)) return;
    editingDraft = ta.value;
  });

  document.getElementById("chatFeed")?.addEventListener("click", (e) => {
    const foldBtn = e.target.closest("[data-chat-fold]");
    if (foldBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleChatFold(foldBtn);
      return;
    }
    const share = e.target.closest("a.chat-share-chip");
    if (share?.href) {
      e.preventDefault();
      closeReactFloating();
      closeMsgMenus();
      openChatShareHref(share.href);
      return;
    }
    const menuBtn = e.target.closest("[data-msg-menu]");
    if (menuBtn) {
      e.preventDefault();
      e.stopPropagation();
      closeReactFloating();
      toggleMsgMenu(menuBtn);
      return;
    }
    const t = e.target.closest(
      "[data-del],[data-mute],[data-react-open],[data-react-emoji],[data-reply],[data-jump-msg],[data-edit],[data-edit-save],[data-edit-cancel],[data-copy-msg]"
    );
    if (!t) {
      closeReactFloating();
      closeMsgMenus();
      return;
    }
    // Keep menu open only for the emoji picker trigger; close for other actions.
    if (!t.dataset.reactOpen) closeMsgMenus();
    if (t.dataset.copyMsg) {
      const mid = Number(t.dataset.copyMsg);
      const m = messages.find((x) => Number(x.id) === mid);
      copyChatLink(
        m
          ? messageSharePaste(m, chatRoom)
          : chatShareUrl({ room: chatRoom, msgId: mid }),
        "Message link copied — paste it in another chat."
      );
      return;
    }
    if (t.dataset.del) {
      deleteMessage(t.dataset.del);
      return;
    }
    if (t.dataset.editSave) {
      saveEditMessage(t.dataset.editSave);
      return;
    }
    if (t.dataset.editCancel) {
      cancelEditMessage();
      return;
    }
    if (t.dataset.edit) {
      startEditMessage(t.dataset.edit);
      return;
    }
    if (t.dataset.mute) {
      muteUser(t.dataset.mute, t.dataset.tag);
      return;
    }
    if (t.dataset.reply) {
      startReply(t.dataset.reply);
      return;
    }
    if (t.dataset.jumpMsg) {
      jumpToMessageId(t.dataset.jumpMsg);
      return;
    }
    if (t.dataset.reactOpen) {
      e.stopPropagation();
      document.getElementById("chatGifPanel").hidden = true;
      closeMsgMenus();
      openReactPopover(t.dataset.reactOpen, t);
      return;
    }
    if (t.dataset.reactEmoji) {
      toggleReaction(t.dataset.msg, t.dataset.reactEmoji);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (editingMessageId) {
        cancelEditMessage();
        return;
      }
      closeMsgMenus();
      closeReactFloating();
    }
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest(".chat-msg-menu, #chatReactFloating, [data-react-open]")) return;
    closeMsgMenus();
    closeReactFloating();
  });

  document.getElementById("chatGifPack")?.addEventListener("click", (e) => {
    const remove = e.target.closest("[data-pack-remove]");
    if (remove) {
      e.preventDefault();
      e.stopPropagation();
      removeGifFromPack(remove.dataset.packRemove);
      return;
    }
    const btn = e.target.closest("[data-pack-gif]");
    if (!btn) return;
    const url = btn.dataset.packGif;
    const preview = btn.dataset.packPreview || url;
    setPendingGif(url, preview);
    document.getElementById("chatGifPanel").hidden = true;
    setHint("GIF attached — add a message if you want, then hit Send.");
    document.getElementById("chatBody")?.focus();
  });
}

async function main() {
  await initGlobal();
  const user = await getAuthUserFast();
  if (!user) {
    setError("Sign in to use chat.");
    return;
  }

  // Staff check also comes from RPC; this helps first paint for admins.
  isStaff = Boolean(isGpslAdminUser(user));

  const wantMentions =
    window.location.hash === "#mentions" ||
    new URLSearchParams(window.location.search).has("mentions");
  let focusMsgId = 0;
  let focusPage = 0;
  try {
    const params = new URLSearchParams(window.location.search);
    focusMsgId = Number(params.get("msg")) || 0;
    focusPage = Number(params.get("page")) || 0;
  } catch {
    focusMsgId = 0;
    focusPage = 0;
  }
  chatRoom = roomFromLocation();
  let wantDmId = 0;
  try {
    wantDmId = Number(new URLSearchParams(window.location.search).get("dm")) || 0;
  } catch {
    wantDmId = 0;
  }
  if (wantMentions) chatRoom = "league";
  await refreshTransfersRoomStatus({ bounceIfClosed: false });
  if (chatRoom === "transfers" && !transfersRoomAccessible()) {
    chatRoom = "league";
    setHint(
      transfersRoomStatus.blurb ||
        "Transfers chat only opens in Jun–Aug / Jan when the window is on.",
      true
    );
  }
  syncRoomChrome();

  bindUi();
  updateCharCount();
  await loadReactionEmojis();
  await loadGifPack();
  await bindPushToggleButton(document.getElementById("chatPushBtn"), {
    onHint: (text, isErr) => {
      setHint(text, isErr);
      if (isErr && text) setError(text);
      else if (!isErr) setError("");
    },
  });
  await pingPresence();
  window.setInterval(() => {
    if (document.hidden) return;
    pingPresence();
    refreshPresenceList();
  }, 45000);
  // null page → server picks landing page at first unread / last-read.
  chatPage = null;
  await loadSidePreview();
  await maybePostMatchdayPrompts();
  if (wantDmId) {
    await openDmRoom(wantDmId);
  } else if (chatRoom === "dms") {
    await showDmList();
  } else if (focusMsgId) {
    stickToLatest = false;
    await loadChatPage({
      page: focusPage > 0 ? focusPage : null,
      stickBottom: false,
      scrollToNew: false,
      markRead: false,
    });
  } else {
    await loadChatPage({
      page: null,
      scrollToNew: true,
      markRead: false,
    });
  }
  await refreshPresenceList();

  if (focusMsgId) {
    await jumpToChatMessage(focusMsgId, { preferPage: focusPage || null });
  }

  await refreshMentionNotices({ openIfAny: wantMentions && !focusMsgId });
  if (wantMentions && window.history?.replaceState) {
    const url = new URL(window.location.href);
    url.searchParams.delete("mentions");
    url.hash = "";
    window.history.replaceState(null, "", url.pathname + url.search);
  }

  pollTimer = window.setInterval(() => {
    if (document.hidden) return;
    // Don't rebuild the feed while an edit textarea is open.
    if (editingMessageId) return;
    pollTick += 1;
    // Refresh the page you're on (reactions + new posts on page 1).
    if (chatRoom === "dms" && !activeDmId) {
      refreshDmList().then(() => renderDmList()).catch(() => {});
    } else {
      loadChatPage({
        page: chatPage || 1,
        stickBottom: false,
        scrollToNew: false,
        markRead: chatPage === 1 && stickToLatest,
      });
    }
    if (pollTick % 3 === 0) refreshMentionNotices();
    if (pollTick % 5 === 0) {
      refreshTransfersRoomStatus({ bounceIfClosed: true }).catch(() => {});
    }
    if (pollTick % 8 === 0) loadSidePreview().catch(() => {});
  }, POLL_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (messages.length) {
        const maxId = Math.max(...messages.map((m) => Number(m.id) || 0));
        if (maxId) markChatRead(maxId);
      }
      return;
    }
    if (editingMessageId) return;
    // Quiet refresh — don't yank scroll back to latest / unread.
    loadChatPage({
      page: chatPage || 1,
      stickBottom: false,
      scrollToNew: false,
      markRead: false,
    });
    refreshMentionNotices();
  });

  window.addEventListener("pagehide", () => {
    if (!messages.length) return;
    const maxId = Math.max(...messages.map((m) => Number(m.id) || 0));
    if (maxId) markChatRead(maxId);
  });
}

main()
  .then(() =>
    import("./qualifying_walkthrough.js?v=20261217-qual-held")
      .then((m) => m.resumeQualifyingWalkthrough())
      .catch(() => {})
  )
  .catch((err) => {
    console.error(err);
    setError(err?.message || "Chat failed to start.");
  });

// Keep GLOBAL_JS_VERSION referenced so bundlers / audits see the import used.
void GLOBAL_JS_VERSION;
