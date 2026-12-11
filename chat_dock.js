/**
 * Compact page Chat dock — same RPCs as chat.js, scoped to a mount root + room_key.
 * Usage: mountChatDock(root, { sheet, room: 'gpdb', title: 'Player chat' })
 */
import {
  supabase,
  getAuthUserFast,
  isGpslAdminUser,
  refreshChatNavBadge,
} from "./global.js";
import {
  renderSystemCard,
  systemCardFoldSummary,
} from "./chat_system_cards.js?v=20261211-card-fold";

const MAX_CHARS = 500;
const POLL_MS = 5000;
const PAGE_SIZE = 20;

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

const CHAT_GROUP_TAGS = new Set(["everyone", "owners", "members", "visitors"]);

function formatBody(text) {
  const raw = String(text ?? "");
  if (!raw) return "";
  return escapeHtml(raw).replace(
    /(^|[\s([{])@([A-Za-z0-9_.\-]{2,48})/g,
    (_, pre, tag) => {
      const group = CHAT_GROUP_TAGS.has(String(tag).toLowerCase());
      return `${pre}<span class="cd-at${group ? " cd-at-group" : ""}">@${tag}</span>`;
    }
  );
}

function looksLikeGifUrl(text) {
  const u = String(text || "").trim();
  if (!/^https:\/\//i.test(u)) return false;
  const lower = u.toLowerCase();
  if (/^https:\/\/(www\.)?tenor\.com\/?$/i.test(lower)) return false;
  if (/^https:\/\/(www\.)?tenor\.com\/view\//i.test(lower)) return false;
  if (/\.(gif|webp)(\?|#|$)/i.test(lower)) return true;
  return (
    lower.includes("media.tenor.com") ||
    lower.includes("c.tenor.com") ||
    lower.includes("i.giphy.com") ||
    lower.includes("media.giphy.com") ||
    /giphy\.com\/media\//i.test(lower)
  );
}

function dockMarkup({
  title = "Chat",
  leagueLink = true,
  fullChatHref = "chat.html",
  fullChatLabel = "Full chat",
} = {}) {
  const link = leagueLink
    ? `<a class="cd-link" href="${escapeHtml(fullChatHref)}" title="${escapeHtml(fullChatLabel)}">${escapeHtml(fullChatLabel)}</a>`
    : "";
  return `
  <div class="cd-root">
    <header class="cd-head">
      <h2 class="cd-head-title">${escapeHtml(title)}</h2>
      <div class="cd-head-actions">
        <button type="button" class="cd-mentions-btn" data-cd="mentionsBtn" hidden>
          Mentions <span class="cd-mentions-count" data-cd="mentionsCount">0</span>
        </button>
        ${link}
        <button type="button" class="cd-icon-btn" data-cd="sheetClose" hidden aria-label="Close">×</button>
      </div>
    </header>
    <section class="cd-mentions-panel" data-cd="mentionsPanel" hidden>
      <div class="cd-mentions-head">
        <div>
          <strong>Tagged you</strong>
          <span class="cd-mentions-sub">Open to jump, or Discard to clear</span>
        </div>
        <button type="button" class="cd-mentions-clear" data-cd="mentionsDismissAll" hidden>
          Discard all
        </button>
      </div>
      <div data-cd="mentionsList"></div>
    </section>
    <div class="cd-error" data-cd="error" hidden></div>
    <div class="cd-feed-wrap">
      <main class="cd-feed" data-cd="feed" aria-live="polite">
        <p class="cd-empty">Loading…</p>
      </main>
      <button type="button" class="cd-jump-latest" data-cd="jumpLatest" hidden>Latest ↓</button>
    </div>
    <nav class="cd-pager" data-cd="pager" hidden></nav>
    <section class="cd-compose" data-cd="compose" hidden>
      <div class="cd-gif-panel" data-cd="gifPanel" hidden>
        <div class="cd-gif-head">
          <span>GIFs</span>
          <button type="button" class="cd-icon-btn" data-cd="gifClose" aria-label="Close">×</button>
        </div>
        <div class="cd-gif-search-row">
          <input type="text" class="cd-gif-url" data-cd="gifSearch" placeholder="Search Giphy…" autocomplete="off">
          <button type="button" class="cd-tool" data-cd="gifSearchBtn">Go</button>
        </div>
        <div data-cd="gifStaffKey" hidden style="display:flex;gap:4px;margin-bottom:6px;">
          <input type="text" class="cd-gif-url" data-cd="gifKey" placeholder="Giphy API key" autocomplete="off">
          <button type="button" class="cd-tool" data-cd="gifKeySave">Save</button>
        </div>
        <div class="cd-gif-grid" data-cd="gifGrid"></div>
        <button type="button" class="cd-tool" data-cd="gifMore" hidden style="width:100%;margin-top:6px;">More</button>
      </div>
      <div class="cd-pending" data-cd="pendingGif" hidden>
        <img data-cd="pendingGifImg" alt="">
        <span>GIF attached</span>
        <button type="button" class="cd-icon-btn" data-cd="pendingGifClear" aria-label="Remove">×</button>
      </div>
      <div class="cd-pending cd-pending-reply" data-cd="pendingReply" hidden>
        <div style="flex:1;min-width:0;">
          <div>Replying to <b data-cd="pendingReplyTag">@user</b></div>
          <div data-cd="pendingReplySnip" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></div>
        </div>
        <button type="button" class="cd-icon-btn" data-cd="pendingReplyClear" aria-label="Cancel">×</button>
      </div>
      <div class="cd-mention-suggest" data-cd="mentionSuggest" hidden role="listbox"></div>
      <div class="cd-hint" data-cd="hint" role="status"></div>
      <div class="cd-compose-row">
        <button type="button" class="cd-gif-btn" data-cd="gifBtn">GIF</button>
        <textarea class="cd-textarea" data-cd="body" maxlength="500" rows="2" placeholder="Message… @ to tag"></textarea>
        <button type="button" class="cd-send" data-cd="send">Send</button>
      </div>
      <div class="cd-meta">
        <span data-cd="who"></span>
        <span data-cd="chars">0 / 500</span>
      </div>
    </section>
  </div>
  <div class="cd-react-float" data-cd="reactFloat" hidden></div>`;
}

export function mountChatDock(
  root,
  {
    sheet = false,
    room = "league",
    title = "Chat",
    leagueLink = true,
    fullChatHref = null,
    fullChatLabel = null,
    onClose = null,
  } = {}
) {
  if (!root) return { destroy() {} };
  const roomKey = String(room || "league")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 32) || "league";
  const href =
    fullChatHref ||
    (roomKey === "league" ? "chat.html" : `chat.html?room=${encodeURIComponent(roomKey)}`);
  const label =
    fullChatLabel ||
    (roomKey === "league" ? "League" : roomKey === "transfers" ? "Transfers page" : "Full chat");
  root.innerHTML = dockMarkup({
    title,
    leagueLink: leagueLink && roomKey !== "league",
    fullChatHref: href,
    fullChatLabel: label,
  });
  const $ = (sel) => root.querySelector(`[data-cd="${sel}"]`);
  const closeBtn = $("sheetClose");
  if (closeBtn) closeBtn.hidden = !sheet;

  let me = null;
  let isStaff = false;
  let messages = [];
  let pollTimer = null;
  let reactTargetId = null;
  let sending = false;
  let mentionHits = [];
  let mentionIndex = -1;
  let mentionStart = -1;
  let mentionTimer = null;
  let pendingGifUrl = null;
  let pendingGifPreview = null;
  let pendingReply = null;
  let tenorNext = null;
  let tenorQuery = "";
  let tenorLoading = false;
  let gifSearchReady = false;
  let mentionNotices = [];
  let chatPage = null;
  let chatTotalPages = 1;
  let chatTotalCount = 0;
  let lastReadMessageId = null;
  let firstUnreadId = null;
  let unreadCount = 0;
  let markReadTimer = null;
  let destroyed = false;
  let editingMessageId = null;
  let editingDraft = null;
  /** Only follow the live bottom when the user is actually there. */
  let stickToLatest = true;
  /** Bumps on every page load so stale poll/jump responses cannot overwrite a newer one. */
  let chatLoadSeq = 0;
  /** Long posts / reply quotes: "body:12" / "reply:12" stay open across re-renders. */
  const CHAT_FOLD_CHARS = 88;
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
      `<button type="button" class="cd-msg-fold" data-chat-fold="${escapeHtml(kind)}" data-chat-fold-id="${Number(id)}" aria-expanded="${open ? "true" : "false"}" title="${label}" aria-label="${label}">${open ? "−" : "+"}</button>` +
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
      root.querySelector(`[data-chat-fold-wrap="${key}"]`);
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

  function setHint(text, isErr = false) {
    const el = $("hint");
    if (!el) return;
    el.textContent = text || "";
    el.classList.toggle("err", Boolean(isErr && text));
  }

  function setError(text) {
    const el = $("error");
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = text;
  }

  function renderGlyph(emoji) {
    const custom = CUSTOM_REACTIONS[emoji];
    if (custom) {
      return `<img src="${escapeHtml(custom.src)}" alt="" width="14" height="14">`;
    }
    return `<span>${emoji}</span>`;
  }

  function reactionRow(m) {
    const reactions = Array.isArray(m.reactions) ? m.reactions : [];
    return (
      reactions
        .map((r) => {
          const mine = r.mine ? " mine" : "";
          return `<button type="button" class="cd-react-chip${mine}" data-react-emoji="${escapeHtml(r.emoji)}" data-msg="${Number(m.id)}">${renderGlyph(r.emoji)} ${Number(r.count) || 1}</button>`;
        })
        .join("") +
      `<button type="button" class="cd-tool" data-react-open="${Number(m.id)}" title="React">+</button>`
    );
  }

  function renderMessage(m) {
    const badge = clubBadgeUrl(m.club_short_name);
    const letter = escapeHtml(
      String(m.display_tag || "?").replace(/^@/, "").slice(0, 1).toUpperCase()
    );
    const avatar = badge
      ? `<img class="cd-avatar" src="${escapeHtml(badge)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.hidden=false">`
      : "";
    const fallback = `<div class="cd-avatar-fallback"${badge ? " hidden" : ""}>${letter}</div>`;
    const isOwn = sameChatUser(me?.user_id, m.user_id);
    const canOwnMod = isOwn && !me?.muted;
    const canDelete = isStaff || canOwnMod;
    const canEdit = canOwnMod || isStaff;
    const del = canDelete
      ? `<button type="button" class="cd-del-btn" data-del="${Number(m.id)}">Del</button>`
      : "";
    const edit = canEdit
      ? `<button type="button" class="cd-reply-btn" data-edit="${Number(m.id)}">Edit</button>`
      : "";
    const mute =
      isStaff && me?.user_id && m.user_id !== me.user_id
        ? `<button type="button" class="cd-del-btn" data-mute="${escapeHtml(m.user_id)}" data-tag="${escapeHtml(m.display_tag)}">Mute</button>`
        : "";
    const replyBtn = `<button type="button" class="cd-reply-btn" data-reply="${Number(m.id)}">Reply</button>`;
    const mid = Number(m.id);
    const replyRaw = m.reply_to
      ? m.reply_to.deleted
        ? "deleted"
        : m.reply_to.body
          ? String(m.reply_to.body)
          : m.reply_to.gif_url
            ? "GIF"
            : "Message"
      : "";
    const replyQuote = m.reply_to
      ? `<button type="button" class="cd-msg-reply" data-jump-msg="${Number(m.reply_to.id || m.reply_to_id)}">` +
        `<span class="cd-msg-reply-tag">@${escapeHtml(m.reply_to.display_tag || "user")}</span>` +
        `<span class="cd-msg-reply-snip">${escapeHtml(replyRaw)}</span>` +
        `</button>`
      : "";
    const reply =
      replyQuote && chatTextNeedsFold(replyRaw) && !m.reply_to?.deleted
        ? wrapChatFold({
            kind: "reply",
            id: mid,
            wrapClass: "cd-msg-reply-wrap",
            innerHtml: replyQuote,
          })
        : replyQuote
          ? `<div class="cd-msg-reply-wrap cd-msg-reply-wrap--short">${replyQuote}</div>`
          : "";
    const editing = Number(editingMessageId) === Number(m.id);
    const editedNote = m.edited_at
      ? `<span class="cd-msg-edited" title="Edited ${escapeHtml(formatWhen(m.edited_at))}">edited</span>`
      : "";
    const editText =
      editing && editingDraft != null ? editingDraft : m.body || "";
    const systemCard = !editing
      ? renderSystemCard(m.payload, { prefix: "gpsl" })
      : "";
    const cardSnip = systemCard ? systemCardFoldSummary(m.payload) : "";
    let body = editing
      ? `<div class="cd-msg-edit-box">` +
        `<textarea class="cd-msg-edit-input" data-edit-input="${Number(m.id)}" maxlength="500" rows="2">${escapeHtml(editText)}</textarea>` +
        `<div class="cd-msg-edit-actions">` +
        `<button type="button" class="cd-reply-btn" data-edit-save="${Number(m.id)}">Save</button>` +
        `<button type="button" class="cd-del-btn" data-edit-cancel="${Number(m.id)}">Cancel</button>` +
        `</div></div>`
      : systemCard
        ? systemCard
        : m.body
          ? `<div class="cd-msg-body">${formatBody(m.body)}</div>`
          : "";
    if (!editing && systemCard) {
      body = wrapChatFold({
        kind: "card",
        id: mid,
        wrapClass: "cd-msg-body-wrap cd-msg-card-wrap",
        innerHtml:
          `<div class="cd-msg-card-snip">${escapeHtml(cardSnip || "System card")}</div>` +
          `<div class="cd-msg-card-full">${systemCard}</div>`,
      });
    } else if (!editing && m.body && chatTextNeedsFold(m.body)) {
      body = wrapChatFold({
        kind: "body",
        id: mid,
        wrapClass: "cd-msg-body-wrap",
        innerHtml: body,
      });
    }
    const gif = m.gif_url
      ? `<a href="${escapeHtml(m.gif_url)}" target="_blank" rel="noopener noreferrer"><img class="cd-msg-gif" src="${escapeHtml(m.gif_url)}" alt="GIF" loading="lazy"></a>`
      : "";

    const systemCls = systemCard ? " cd-msg--system-card" : "";
    const sideCls = systemCard ? "" : isOwn ? " cd-msg-mine" : " cd-msg-other";

    return `<article class="cd-msg${systemCls}${sideCls}" data-id="${Number(m.id)}">
      <div class="cd-avatar-slot">${avatar}${fallback}</div>
      <div class="cd-msg-main">
        <div class="cd-msg-head">
          <span class="cd-msg-tag">${
            isOwn ? "You" : `@${escapeHtml(m.display_tag || "user")}`
          }</span>
          ${m.club_short_name ? `<span class="cd-msg-club">${escapeHtml(m.club_short_name)}</span>` : ""}
          ${m.is_supporter ? `<span class="cd-supporter">Supporter</span>` : ""}
          <span class="cd-msg-time">${escapeHtml(formatWhen(m.created_at))}</span>
          ${editedNote}
        </div>
        ${reply}${body}${gif}
        <div class="cd-msg-actions">${reactionRow(m)}${replyBtn}${edit}${del}${mute}</div>
      </div>
    </article>`;
  }

  function scrollFeedToEl(el) {
    const feed = $("feed");
    if (!feed || !el) return;
    const feedRect = feed.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const top = elRect.top - feedRect.top + feed.scrollTop - (feed.clientHeight - elRect.height) / 2;
    feed.scrollTop = Math.max(0, top);
  }

  function renderPager() {
    const pager = $("pager");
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
      `<button type="button" class="cd-page-btn" data-chat-page="${page + 1}" ${page >= chatTotalPages ? "disabled" : ""}>Older</button>`
    );
    let start = Math.max(1, page - 2);
    let end = Math.min(chatTotalPages, start + 4);
    start = Math.max(1, end - 4);
    for (let p = start; p <= end; p += 1) {
      parts.push(
        `<button type="button" class="cd-page-btn${p === page ? " is-active" : ""}" data-chat-page="${p}">${p}</button>`
      );
    }
    parts.push(
      `<button type="button" class="cd-page-btn" data-chat-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>Newer</button>`
    );
    if (page > 1) {
      parts.push(
        `<button type="button" class="cd-page-btn cd-page-btn-latest" data-chat-latest="1" title="Jump to newest on page 1">Latest</button>`
      );
    }
    pager.innerHTML =
      `<div class="cd-pager-row">${parts.join("")}</div>` +
      `<div class="cd-pager-meta">Page ${page}/${chatTotalPages}${unreadCount ? ` · ${unreadCount} new` : ""}</div>`;
  }

  function feedNearBottom(feed, threshold = 100) {
    if (!feed) return true;
    if (feed.scrollHeight <= feed.clientHeight + 4) return true;
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight < threshold;
  }

  function captureFeedAnchor(feed) {
    if (!feed) return null;
    const nodes = feed.querySelectorAll(".cd-msg[data-id]");
    for (const el of nodes) {
      if (el.offsetTop + el.offsetHeight > feed.scrollTop + 8) {
        return { id: Number(el.dataset.id), offset: el.offsetTop - feed.scrollTop };
      }
    }
    return { top: feed.scrollTop };
  }

  function restoreFeedAnchor(feed, anchor) {
    if (!feed || !anchor) return;
    if (anchor.id) {
      const el = feed.querySelector(`.cd-msg[data-id="${anchor.id}"]`);
      if (el) {
        feed.scrollTop = Math.max(0, el.offsetTop - (anchor.offset || 0));
        return;
      }
    }
    if (anchor.top != null) feed.scrollTop = anchor.top;
  }

  function updateStickToLatestFromScroll() {
    const feed = $("feed");
    if (!feed) return;
    stickToLatest = Number(chatPage || 1) === 1 && feedNearBottom(feed, 100);
    syncJumpLatestBtn();
  }

  function syncJumpLatestBtn() {
    const btn = $("jumpLatest");
    const feed = $("feed");
    if (!btn || !feed) return;
    const away =
      Number(chatPage || 1) > 1 || !feedNearBottom(feed, 100) || !stickToLatest;
    btn.hidden = !away;
  }

  function renderFeed({ stickBottom = false, scrollToNew = false } = {}) {
    const feed = $("feed");
    if (!feed) return;
    const anchor = captureFeedAnchor(feed);
    const shouldStick = stickBottom === true || stickToLatest;
    if (!messages.length) {
      feed.innerHTML = `<p class="cd-empty">No messages yet.</p>`;
      renderPager();
      syncJumpLatestBtn();
      return;
    }
    const ordered = [...messages].sort((a, b) => Number(a.id) - Number(b.id));
    const cut = firstUnreadId != null ? Number(firstUnreadId) : null;
    const html = [];
    for (const m of ordered) {
      if (cut != null && Number(m.id) === cut) {
        html.push(`<div class="cd-new-divider"><span>New messages</span></div>`);
      }
      html.push(renderMessage(m));
    }
    feed.innerHTML = html.join("");
    renderPager();
    if (scrollToNew && cut != null) {
      const line = feed.querySelector(".cd-new-divider");
      if (line) scrollFeedToEl(line);
      else feed.scrollTop = feed.scrollHeight;
      stickToLatest = feedNearBottom(feed, 100);
    } else if (shouldStick) {
      feed.scrollTop = feed.scrollHeight;
    } else {
      restoreFeedAnchor(feed, anchor);
    }
    syncJumpLatestBtn();
  }

  function applyMe(data) {
    if (!data?.me?.ok) return;
    me = data.me;
    isStaff = Boolean(me.is_staff);
    const who = $("who");
    if (who) {
      who.textContent =
        `@${me.display_tag || "user"}` +
        (me.club_short_name ? ` · ${me.club_short_name}` : "");
    }
    const compose = $("compose");
    if (compose) compose.hidden = false;
    const send = $("send");
    if (send) send.disabled = Boolean(me.muted);
    if (me.muted) setHint("You are muted.", true);
  }

  async function markRead(id) {
    const mid = Number(id);
    if (!mid) return;
    if (lastReadMessageId != null && Number(lastReadMessageId) >= mid) return;
    try {
      const { data } = await supabase.rpc("gpsl_chat_mark_read", {
        p_message_id: mid,
      });
      if (data?.ok && data.last_read_message_id != null) {
        lastReadMessageId = Number(data.last_read_message_id);
      }
    } catch {
      /* ignore */
    }
  }

  function scheduleMarkRead() {
    window.clearTimeout(markReadTimer);
    markReadTimer = window.setTimeout(() => {
      if (!messages.length) return;
      markRead(Math.max(...messages.map((m) => Number(m.id) || 0)));
    }, 1000);
  }

  async function jumpToLatest() {
    stickToLatest = true;
    firstUnreadId = null;
    await loadPage({ page: 1, stickBottom: true, scrollToNew: false, mark: true });
    const feed = $("feed");
    if (feed) feed.scrollTop = feed.scrollHeight;
    requestAnimationFrame(() => {
      if (feed) feed.scrollTop = feed.scrollHeight;
      syncJumpLatestBtn();
    });
  }

  async function loadPage({
    page = chatPage,
    stickBottom = false,
    scrollToNew = false,
    mark = false,
  } = {}) {
    if (destroyed) return;
    const seq = ++chatLoadSeq;
    const args = { p_page_size: PAGE_SIZE, p_room: roomKey };
    if (page != null) args.p_page = Number(page);
    let { data, error } = await supabase.rpc("gpsl_chat_page", args);
    if (seq !== chatLoadSeq) return;
    if (error && /p_room|gpsl_chat_page|schema cache|could not find/i.test(error.message || "")) {
      if (roomKey !== "league") {
        setError("Player chat needs the rooms SQL patch applied.");
        return;
      }
      const legacy = await supabase.rpc("gpsl_chat_list", {
        p_after_id: null,
        p_limit: 40,
      });
      if (seq !== chatLoadSeq) return;
      data = legacy.data;
      error = legacy.error;
      if (data?.ok) {
        messages = Array.isArray(data.messages) ? data.messages : [];
        chatPage = 1;
        chatTotalPages = 1;
        chatTotalCount = messages.length;
        applyMe(data);
        renderFeed({ stickBottom: true });
        return;
      }
    }
    if (error || !data?.ok) {
      setError(error?.message || "Could not load chat.");
      return;
    }
    setError("");
    applyMe(data);
    messages = Array.isArray(data.messages) ? data.messages : [];
    chatPage = Number(data.page) || 1;
    chatTotalPages = Number(data.total_pages) || 1;
    chatTotalCount = Number(data.total_count) || messages.length;
    lastReadMessageId =
      data.last_read_message_id != null ? Number(data.last_read_message_id) : null;
    if (stickToLatest && stickBottom === true && chatPage === 1) {
      firstUnreadId = null;
    } else {
      firstUnreadId =
        data.first_unread_id != null ? Number(data.first_unread_id) : null;
    }
    unreadCount = Number(data.unread_count) || 0;
    renderFeed({
      stickBottom: stickBottom === true,
      scrollToNew: scrollToNew === true,
    });
    if (mark || (chatPage === 1 && stickToLatest)) scheduleMarkRead();
    updateFabUnread();
  }

  function updateFabUnread() {
    const fab = document.getElementById("gpslChatFab");
    if (!fab) return;
    fab.classList.toggle("has-unread", unreadCount > 0);
    if (unreadCount > 0) {
      fab.dataset.unread = unreadCount > 99 ? "99+" : String(unreadCount);
    } else {
      delete fab.dataset.unread;
    }
  }

  function setMentionsOpen(open) {
    const panel = $("mentionsPanel");
    const btn = $("mentionsBtn");
    const root = panel?.closest(".cd-root");
    if (panel) panel.hidden = !open;
    if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    root?.classList.toggle("cd-mentions-open", Boolean(open));
  }

  function renderMentions() {
    const list = $("mentionsList");
    const btn = $("mentionsBtn");
    const count = $("mentionsCount");
    const clearAll = $("mentionsDismissAll");
    const n = mentionNotices.length;
    if (count) count.textContent = n > 99 ? "99+" : String(n);
    if (btn) btn.hidden = n === 0;
    if (clearAll) clearAll.hidden = n === 0;
    if (!list) return;
    if (!n) {
      list.innerHTML = "";
      setMentionsOpen(false);
      return;
    }
    list.innerHTML = mentionNotices
      .map((m) => {
        const gone = m.message_alive === false;
        return (
          `<div class="cd-mention-row${gone ? " cd-mention-row-gone" : ""}" data-mention-id="${Number(m.id)}">` +
          `<button type="button" class="cd-mention-row-open" data-mention-open="${Number(
            m.id
          )}" data-mention-msg="${Number(m.message_id)}">` +
          `<span class="cd-mention-badge" aria-hidden="true">@</span>` +
          `<span class="cd-mention-main">` +
          `<span class="cd-mention-from">@${escapeHtml(m.from_tag || "someone")}</span>` +
          `<span class="cd-mention-snip">${escapeHtml(
            gone
              ? "Message gone — discard to clear"
              : m.body_snip || "Mentioned you"
          )}</span>` +
          `</span>` +
          `<span class="cd-mention-go">${gone ? "Gone" : "Open →"}</span>` +
          `</button>` +
          `<button type="button" class="cd-mention-discard" data-mention-dismiss="${Number(
            m.id
          )}" title="Discard" aria-label="Discard mention">Discard</button>` +
          `</div>`
        );
      })
      .join("");
  }

  async function refreshMentions({ openIfAny = false } = {}) {
    const { data, error } = await supabase.rpc("gpsl_chat_mention_list", {
      p_limit: 40,
      p_room: null,
    });
    if (error || !data?.ok) return;
    mentionNotices = Array.isArray(data.mentions) ? data.mentions : [];
    renderMentions();
    if (openIfAny && mentionNotices.length) setMentionsOpen(true);
    try {
      await refreshChatNavBadge();
    } catch {
      /* ignore */
    }
  }

  async function dismissMention(id) {
    const { data, error } = await supabase.rpc("gpsl_chat_mention_dismiss", {
      p_id: Number(id),
    });
    if (error || !data?.ok) return;
    mentionNotices = mentionNotices.filter((m) => Number(m.id) !== Number(id));
    renderMentions();
    try {
      await refreshChatNavBadge();
    } catch {
      /* ignore */
    }
  }

  async function dismissAllMentions() {
    if (!mentionNotices.length) return;
    const { data, error } = await supabase.rpc("gpsl_chat_mention_dismiss_all");
    if (error || !data?.ok) {
      setHint(error?.message || "Could not discard mentions.", true);
      return;
    }
    mentionNotices = [];
    renderMentions();
    try {
      await refreshChatNavBadge();
    } catch {
      /* ignore */
    }
  }

  async function jumpMention(noticeId, messageId) {
    const mid = Number(messageId);
    let el = root.querySelector(`.cd-msg[data-id="${mid}"]`);
    if (!el) {
      await loadPage({ page: 1 });
      el = root.querySelector(`.cd-msg[data-id="${mid}"]`);
    }
    if (!el) {
      for (let p = 2; p <= Math.min(chatTotalPages || 1, 10); p += 1) {
        await loadPage({ page: p });
        el = root.querySelector(`.cd-msg[data-id="${mid}"]`);
        if (el) break;
      }
    }
    if (el) {
      setMentionsOpen(false);
      scrollFeedToEl(el);
      el.classList.remove("cd-msg-flash", "cd-msg-mention-hit");
      void el.offsetWidth;
      el.classList.add("cd-msg-flash", "cd-msg-mention-hit");
      window.setTimeout(() => {
        el.classList.remove("cd-msg-flash", "cd-msg-mention-hit");
      }, 2800);
    } else {
      setHint("Message not in room.", true);
    }
    if (noticeId) await dismissMention(noticeId);
  }

  function clearPendingGif() {
    pendingGifUrl = null;
    pendingGifPreview = null;
    const wrap = $("pendingGif");
    if (wrap) wrap.hidden = true;
  }

  function setPendingGif(url, preview) {
    pendingGifUrl = url || null;
    pendingGifPreview = preview || url || null;
    const wrap = $("pendingGif");
    const img = $("pendingGifImg");
    if (!wrap || !img) return;
    if (!pendingGifUrl) {
      wrap.hidden = true;
      return;
    }
    img.src = pendingGifPreview;
    wrap.hidden = false;
  }

  function clearPendingReply() {
    pendingReply = null;
    const wrap = $("pendingReply");
    if (wrap) wrap.hidden = true;
  }

  function startReply(id) {
    const m = messages.find((x) => Number(x.id) === Number(id));
    if (!m) return;
    pendingReply = {
      id: Number(m.id),
      tag: m.display_tag || "user",
      snip: String(m.body || "").trim().slice(0, 80) || (m.gif_url ? "GIF" : "Message"),
    };
    const wrap = $("pendingReply");
    const tag = $("pendingReplyTag");
    const snip = $("pendingReplySnip");
    if (tag) tag.textContent = `@${pendingReply.tag}`;
    if (snip) snip.textContent = pendingReply.snip;
    if (wrap) wrap.hidden = false;
    $("body")?.focus();
  }

  function updateChars() {
    const ta = $("body");
    const el = $("chars");
    if (!ta || !el) return;
    el.textContent = `${ta.value.length} / ${MAX_CHARS}`;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(Math.max(ta.scrollHeight, 40), 96)}px`;
  }

  async function sendMessage() {
    if (sending || me?.muted) return;
    let text = String($("body")?.value || "").trim();
    let gif = pendingGifUrl || "";
    if (!gif && looksLikeGifUrl(text)) {
      gif = text;
      text = "";
    }
    if (!text && !gif) {
      setHint("Write something or pick a GIF.", true);
      return;
    }
    sending = true;
    const send = $("send");
    if (send) send.disabled = true;
    const postArgs = {
      p_body: text || null,
      p_gif_url: gif || null,
      p_room: roomKey,
    };
    if (pendingReply?.id) postArgs.p_reply_to_id = Number(pendingReply.id);
    let { data, error } = await supabase.rpc("gpsl_chat_post", postArgs);
    if (
      error &&
      pendingReply?.id &&
      /gpsl_chat_post|schema cache|could not find/i.test(error.message || "")
    ) {
      const retry = await supabase.rpc("gpsl_chat_post", {
        p_body: text || null,
        p_gif_url: gif || null,
        p_room: roomKey,
      });
      data = retry.data;
      error = retry.error;
    }
    if (
      error &&
      roomKey !== "league" &&
      /p_room|gpsl_chat_post|schema cache|could not find/i.test(error.message || "")
    ) {
      setHint("Player chat needs the rooms SQL patch applied.", true);
      return;
    }
    sending = false;
    if (send) send.disabled = Boolean(me?.muted);
    if (error || !data?.ok) {
      setHint(error?.message || data?.reason || "Could not send.", true);
      return;
    }
    if (isStaff && gif && looksLikeGifUrl(gif)) {
      try {
        await supabase.rpc("gpsl_chat_gif_pack_add", {
          p_gif_url: gif,
          p_label: null,
          p_sort_order: 100,
        });
      } catch {
        /* ignore */
      }
    }
    const ta = $("body");
    if (ta) ta.value = "";
    updateChars();
    clearPendingGif();
    clearPendingReply();
    const gifPanel = $("gifPanel");
    if (gifPanel) gifPanel.hidden = true;
    setHint("");
    chatPage = 1;
    await loadPage({ page: 1, stickBottom: true, mark: true });
  }

  async function toggleReaction(messageId, emoji) {
    if (!messageId || !emoji || me?.muted) return;
    const { data, error } = await supabase.rpc("gpsl_chat_react_toggle", {
      p_message_id: Number(messageId),
      p_emoji: emoji,
    });
    if (error || !data?.ok) {
      setHint(error?.message || "Could not react.", true);
      return;
    }
    closeReact();
    await loadPage({ page: chatPage || 1 });
  }

  function closeReact() {
    const pop = $("reactFloat");
    if (pop) {
      pop.hidden = true;
      pop.innerHTML = "";
      pop.style.cssText = "";
    }
    reactTargetId = null;
  }

  function openReact(messageId, anchorEl) {
    const pop = $("reactFloat");
    if (!pop) return;
    const id = Number(messageId);
    if (reactTargetId === id && !pop.hidden) {
      closeReact();
      return;
    }
    pop.innerHTML = REACTION_EMOJIS.map((emoji) => {
      const custom = CUSTOM_REACTIONS[emoji];
      const inner = custom
        ? `<img src="${escapeHtml(custom.src)}" width="16" height="16" alt="">`
        : emoji;
      return `<button type="button" class="cd-react-pick" data-pick-emoji="${escapeHtml(emoji)}" data-msg="${id}" title="${escapeHtml(custom?.label || emoji)}">${inner}</button>`;
    }).join("");
    pop.hidden = false;
    reactTargetId = id;
    const rect = anchorEl?.getBoundingClientRect?.();
    if (rect) {
      let top = rect.bottom + 4;
      if (top + 160 > window.innerHeight) top = Math.max(8, rect.top - 164);
      pop.style.left = `${Math.min(window.innerWidth - 280, Math.max(8, rect.left))}px`;
      pop.style.top = `${top}px`;
    }
  }

  async function searchGifs({ q = "", append = false } = {}) {
    if (tenorLoading) return;
    const grid = $("gifGrid");
    if (!append && grid) grid.innerHTML = `<p class="cd-empty">Loading…</p>`;
    tenorLoading = true;
    try {
      const { data, error } = await supabase.functions.invoke("chat-gif-search", {
        body: {
          q: q || "",
          limit: 18,
          offset: append && tenorNext ? Number(tenorNext) || 0 : 0,
        },
      });
      if (error || !data?.ok) {
        if (data?.reason === "no_key") {
          gifSearchReady = false;
          const staff = $("gifStaffKey");
          if (staff && isStaff) {
            staff.hidden = false;
            staff.style.display = "flex";
          }
          if (grid && !append) grid.innerHTML = `<p class="cd-empty">Need Giphy key.</p>`;
        } else if (grid && !append) {
          grid.innerHTML = `<p class="cd-empty">No GIFs.</p>`;
        }
        return;
      }
      gifSearchReady = true;
      const staff = $("gifStaffKey");
      if (staff) {
        staff.hidden = true;
        staff.style.display = "none";
      }
      tenorNext = data.next || null;
      tenorQuery = q || "";
      const more = $("gifMore");
      if (more) more.hidden = !tenorNext;
      const html = (data.gifs || [])
        .map(
          (g) =>
            `<button type="button" data-gif-url="${escapeHtml(g.url)}" data-gif-preview="${escapeHtml(g.preview || g.url)}">` +
            `<img src="${escapeHtml(g.preview || g.url)}" alt="" loading="lazy"></button>`
        )
        .join("");
      if (!grid) return;
      if (append) grid.insertAdjacentHTML("beforeend", html);
      else grid.innerHTML = html || `<p class="cd-empty">No GIFs.</p>`;
    } finally {
      tenorLoading = false;
    }
  }

  function hideMentionSuggest() {
    const panel = $("mentionSuggest");
    if (panel) {
      panel.hidden = true;
      panel.innerHTML = "";
    }
    mentionHits = [];
    mentionIndex = -1;
  }

  async function fetchMentions(q) {
    const { data } = await supabase.rpc("gpsl_chat_tag_suggest", {
      p_q: q || "",
      p_limit: 8,
    });
    mentionHits = Array.isArray(data?.tags) ? data.tags : [];
    mentionIndex = mentionHits.length ? 0 : -1;
    const panel = $("mentionSuggest");
    if (!panel) return;
    if (!mentionHits.length) {
      panel.hidden = false;
      panel.innerHTML = `<div class="cd-empty" style="margin:8px">No tags</div>`;
      return;
    }
    panel.hidden = false;
    panel.innerHTML = mentionHits
      .map((h, i) => {
        const isGroup =
          h.kind === "group" || CHAT_GROUP_TAGS.has(String(h.tag || "").toLowerCase());
        const clubSub = [h.club_name, h.club_short_name].filter(Boolean).join(" · ");
        const sub = isGroup ? h.label || h.blurb || "Group" : clubSub;
        return (
          `<button type="button" class="cd-mention-item${i === mentionIndex ? " active" : ""}${
            isGroup ? " cd-mention-item-group" : ""
          }" data-mention-i="${i}">` +
          `<span>@${escapeHtml(h.tag)}</span>` +
          (sub
            ? `<span style="color:var(--cd-accent);font-size:11px">${escapeHtml(sub)}</span>`
            : "") +
          `</button>`
        );
      })
      .join("");
  }

  function insertMention(hit) {
    const ta = $("body");
    if (!ta || !hit?.tag || mentionStart < 0) return;
    const before = ta.value.slice(0, mentionStart);
    const after = ta.value.slice(ta.selectionStart);
    const insert = `@${hit.tag} `;
    ta.value = before + insert + after;
    const pos = (before + insert).length;
    ta.setSelectionRange(pos, pos);
    ta.focus();
    hideMentionSuggest();
    updateChars();
  }

  function onBodyInput() {
    updateChars();
    const ta = $("body");
    if (!ta) return;
    const pos = ta.selectionStart;
    const before = ta.value.slice(0, pos);
    // Allow spaces/dots so club full names (e.g. Jubilo Iwata) can resolve while typing
    const m = before.match(/(^|[\s([{])@([^\n@]{0,40})$/);
    if (!m) {
      hideMentionSuggest();
      return;
    }
    mentionStart = pos - m[2].length - 1;
    window.clearTimeout(mentionTimer);
    mentionTimer = window.setTimeout(() => fetchMentions(m[2]), 100);
  }

  function bind() {
    $("jumpLatest")?.addEventListener("click", () => {
      jumpToLatest();
    });
    $("feed")?.addEventListener(
      "scroll",
      () => {
        updateStickToLatestFromScroll();
      },
      { passive: true }
    );

    $("send")?.addEventListener("click", () => sendMessage());
    $("body")?.addEventListener("input", onBodyInput);
    $("body")?.addEventListener("keydown", (e) => {
      const panel = $("mentionSuggest");
      const open = panel && !panel.hidden && mentionHits.length;
      if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        mentionIndex =
          e.key === "ArrowDown"
            ? (mentionIndex + 1) % mentionHits.length
            : (mentionIndex - 1 + mentionHits.length) % mentionHits.length;
        fetchMentions(
          String($("body")?.value || "")
            .slice(0, $("body").selectionStart)
            .match(/@([^\s@]{0,32})$/)?.[1] || ""
        );
        return;
      }
      if (open && (e.key === "Enter" || e.key === "Tab")) {
        e.preventDefault();
        if (mentionHits[mentionIndex]) insertMention(mentionHits[mentionIndex]);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && !open) {
        e.preventDefault();
        sendMessage();
      }
    });

    $("mentionSuggest")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mention-i]");
      if (!btn) return;
      const i = Number(btn.dataset.mentionI);
      if (mentionHits[i]) insertMention(mentionHits[i]);
    });

    $("pager")?.addEventListener("click", (e) => {
      if (e.target.closest("[data-chat-latest]")) {
        e.preventDefault();
        jumpToLatest();
        return;
      }
      const btn = e.target.closest("[data-chat-page]");
      if (!btn || btn.disabled) return;
      const next = Number(btn.dataset.chatPage);
      if (!Number.isFinite(next) || next < 1) return;
      if (messages.length) {
        markRead(Math.max(...messages.map((m) => Number(m.id) || 0)));
      }
      if (next === 1) {
        stickToLatest = true;
        firstUnreadId = null;
      } else {
        stickToLatest = false;
      }
      loadPage({ page: next, stickBottom: next === 1, mark: next === 1 });
    });

    $("feed")?.addEventListener("input", (e) => {
      const ta = e.target.closest(".cd-msg-edit-input");
      if (!ta || !editingMessageId) return;
      if (Number(ta.dataset.editInput) !== Number(editingMessageId)) return;
      editingDraft = ta.value;
    });

    $("feed")?.addEventListener("click", (e) => {
      const foldBtn = e.target.closest("[data-chat-fold]");
      if (foldBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleChatFold(foldBtn);
        return;
      }
      const t = e.target.closest(
        "[data-del],[data-mute],[data-react-open],[data-react-emoji],[data-reply],[data-jump-msg],[data-edit],[data-edit-save],[data-edit-cancel]"
      );
      if (!t) {
        closeReact();
        return;
      }
      if (t.dataset.del) {
        if (!confirm("Delete this message?")) return;
        supabase
          .rpc("gpsl_chat_delete", { p_message_id: Number(t.dataset.del) })
          .then(({ data, error }) => {
            if (error || !data?.ok) {
              setHint(
                data?.reason === "rolled_off"
                  ? "Message has scrolled off the room cap."
                  : error?.message || data?.reason || "Could not delete.",
                true
              );
              return;
            }
            if (Number(editingMessageId) === Number(t.dataset.del)) {
              editingMessageId = null;
            }
            loadPage({ page: chatPage || 1 });
          });
        return;
      }
      if (t.dataset.editSave) {
        const mid = Number(t.dataset.editSave);
        const ta = root.querySelector(`.cd-msg-edit-input[data-edit-input="${mid}"]`);
        const text = String(ta?.value || "").trim();
        const prev = messages.find((m) => Number(m.id) === mid);
        if (!text && !prev?.gif_url) {
          setHint("Message can’t be empty.", true);
          return;
        }
        supabase
          .rpc("gpsl_chat_edit", { p_message_id: mid, p_body: text || null })
          .then(({ data, error }) => {
            if (error || !data?.ok) {
              setHint(
                data?.reason === "rolled_off"
                  ? "Message has scrolled off the room cap."
                  : error?.message || data?.reason || "Could not edit.",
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
                edited_at:
                  data.edited_at ||
                  messages[idx].edited_at ||
                  new Date().toISOString(),
              };
            }
            renderFeed({ stickBottom: false });
          });
        return;
      }
      if (t.dataset.editCancel) {
        editingMessageId = null;
        editingDraft = null;
        renderFeed({ stickBottom: false });
        return;
      }
      if (t.dataset.edit) {
        editingMessageId = Number(t.dataset.edit) || null;
        const prev = messages.find((m) => Number(m.id) === editingMessageId);
        editingDraft = prev?.body != null ? String(prev.body) : "";
        renderFeed({ stickBottom: false });
        window.setTimeout(() => {
          root
            .querySelector(`.cd-msg-edit-input[data-edit-input="${editingMessageId}"]`)
            ?.focus();
        }, 0);
        return;
      }
      if (t.dataset.mute) {
        const hoursRaw = prompt(
          `Mute @${t.dataset.tag || "user"} hours? (blank = until unmute)`,
          "24"
        );
        if (hoursRaw === null) return;
        const hours =
          String(hoursRaw).trim() === "" ? null : Number(hoursRaw);
        supabase.rpc("gpsl_chat_mute", {
          p_user_id: t.dataset.mute,
          p_hours: hours,
          p_reason: "Chat mute",
        });
        return;
      }
      if (t.dataset.reply) {
        startReply(t.dataset.reply);
        return;
      }
      if (t.dataset.jumpMsg) {
        const el = root.querySelector(`.cd-msg[data-id="${t.dataset.jumpMsg}"]`);
        if (el) {
          scrollFeedToEl(el);
          el.classList.add("cd-msg-flash");
          window.setTimeout(() => el.classList.remove("cd-msg-flash"), 1400);
        }
        return;
      }
      if (t.dataset.reactOpen) {
        e.stopPropagation();
        openReact(t.dataset.reactOpen, t);
        return;
      }
      if (t.dataset.reactEmoji) {
        toggleReaction(t.dataset.msg, t.dataset.reactEmoji);
      }
    });

    $("reactFloat")?.addEventListener("click", (e) => {
      const pick = e.target.closest("[data-pick-emoji]");
      if (!pick) return;
      toggleReaction(pick.dataset.msg, pick.dataset.pickEmoji);
    });

    $("mentionsBtn")?.addEventListener("click", () => {
      const panel = $("mentionsPanel");
      setMentionsOpen(Boolean(panel?.hidden));
    });
    $("mentionsDismissAll")?.addEventListener("click", () => {
      void dismissAllMentions();
    });
    $("mentionsList")?.addEventListener("click", (e) => {
      const discard = e.target.closest("[data-mention-dismiss]");
      if (discard) {
        e.preventDefault();
        e.stopPropagation();
        void dismissMention(discard.dataset.mentionDismiss);
        return;
      }
      const open = e.target.closest("[data-mention-open]");
      if (!open) return;
      jumpMention(open.dataset.mentionOpen, open.dataset.mentionMsg);
    });

    $("gifBtn")?.addEventListener("click", async () => {
      const panel = $("gifPanel");
      if (!panel) return;
      panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        const search = $("gifSearch");
        if (search) search.value = "";
        await searchGifs({ q: "" });
      }
    });
    $("gifClose")?.addEventListener("click", () => {
      const panel = $("gifPanel");
      if (panel) panel.hidden = true;
    });
    $("gifSearchBtn")?.addEventListener("click", () => {
      searchGifs({ q: String($("gifSearch")?.value || "").trim() });
    });
    $("gifSearch")?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      searchGifs({ q: String(e.currentTarget.value || "").trim() });
    });
    $("gifMore")?.addEventListener("click", () => {
      searchGifs({ q: tenorQuery, append: true });
    });
    $("gifGrid")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-gif-url]");
      if (!btn) return;
      setPendingGif(btn.dataset.gifUrl, btn.dataset.gifPreview);
      const panel = $("gifPanel");
      if (panel) panel.hidden = true;
      setHint("GIF attached — add text if you want, then Send.");
      $("body")?.focus();
    });
    $("gifKeySave")?.addEventListener("click", async () => {
      const key = String($("gifKey")?.value || "").trim();
      const { data, error } = await supabase.rpc("gpsl_chat_set_tenor_key", {
        p_key: key,
      });
      if (error || !data?.ok) {
        setHint(error?.message || "Could not save key.", true);
        return;
      }
      setHint("Giphy key saved.");
      if ($("gifKey")) $("gifKey").value = "";
      await searchGifs({ q: "" });
    });
    $("pendingGifClear")?.addEventListener("click", () => clearPendingGif());
    $("pendingReplyClear")?.addEventListener("click", () => clearPendingReply());
    $("sheetClose")?.addEventListener("click", () => {
      if (typeof onClose === "function") onClose();
      else closeChatSheet();
    });

    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onDocKey);
  }

  function onDocClick(e) {
    if (e.target.closest("[data-cd='reactFloat'], [data-react-open]")) return;
    closeReact();
  }

  function onDocKey(e) {
    if (e.key === "Escape") {
      if (editingMessageId) {
        editingMessageId = null;
        editingDraft = null;
        renderFeed({ stickBottom: false });
        return;
      }
      closeReact();
    }
  }

  async function start() {
    const user = await getAuthUserFast();
    if (!user) {
      setError("Sign in to use chat.");
      return;
    }
    isStaff = Boolean(isGpslAdminUser(user));
    bind();
    updateChars();
    try {
      const { data } = await supabase.rpc("natter_allowed_reaction_emojis");
      if (Array.isArray(data) && data.length) {
        REACTION_EMOJIS.splice(0, REACTION_EMOJIS.length, ...data);
      }
    } catch {
      /* keep defaults */
    }
    chatPage = null;
    await loadPage({ page: null, scrollToNew: true });
    await refreshMentions();
    pollTimer = window.setInterval(() => {
      if (document.hidden || destroyed) return;
      if (editingMessageId) return;
      loadPage({
        page: chatPage || 1,
        stickBottom: false,
        scrollToNew: false,
        mark: chatPage === 1 && stickToLatest,
      });
      refreshMentions();
    }, POLL_MS);
  }

  function destroy() {
    destroyed = true;
    window.clearInterval(pollTimer);
    window.clearTimeout(markReadTimer);
    document.removeEventListener("click", onDocClick);
    document.removeEventListener("keydown", onDocKey);
    if (messages.length) {
      markRead(Math.max(...messages.map((m) => Number(m.id) || 0)));
    }
  }

  start().catch((err) => {
    console.error(err);
    setError(err?.message || "Chat failed.");
  });

  return { destroy, reload: () => loadPage({ page: chatPage || 1 }) };
}

let sheetMounted = null;
const GPDB_DOCK_OPTS = {
  room: "gpdb",
  title: "Player chat",
  leagueLink: true,
};

export function openChatSheet(opts = GPDB_DOCK_OPTS) {
  const backdrop = document.getElementById("gpslChatSheetBackdrop");
  const sheet = document.getElementById("gpslChatSheet");
  if (!sheet) return;
  if (backdrop) backdrop.hidden = false;
  sheet.hidden = false;
  document.body.style.overflow = "hidden";
  if (!sheetMounted) {
    sheetMounted = mountChatDock(sheet, { sheet: true, ...opts });
  } else {
    sheetMounted.reload?.();
  }
}

export function closeChatSheet() {
  const backdrop = document.getElementById("gpslChatSheetBackdrop");
  const sheet = document.getElementById("gpslChatSheet");
  if (backdrop) backdrop.hidden = true;
  if (sheet) sheet.hidden = true;
  document.body.style.overflow = "";
}

export function initGpdbChatDock() {
  const mq = window.matchMedia("(min-width: 1100px)");
  let railMounted = null;

  const syncRail = () => {
    const rail = document.getElementById("gpslChatDock");
    if (mq.matches) {
      if (rail && !railMounted) {
        railMounted = mountChatDock(rail, { sheet: false, ...GPDB_DOCK_OPTS });
      }
      closeChatSheet();
    } else if (railMounted) {
      railMounted.destroy();
      railMounted = null;
      if (rail) rail.innerHTML = "";
    }
  };

  syncRail();
  if (typeof mq.addEventListener === "function") {
    mq.addEventListener("change", syncRail);
  } else {
    mq.addListener(syncRail);
  }

  document.getElementById("gpslChatFab")?.addEventListener("click", () => {
    openChatSheet(GPDB_DOCK_OPTS);
  });

  document
    .getElementById("gpslChatSheetBackdrop")
    ?.addEventListener("click", () => closeChatSheet());
}
