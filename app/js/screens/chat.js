import { loadChatPage, sendChat } from "../api.js?v=20261214-chat-pages";
import { escapeHtml, formatWhen, setStatus } from "../util.js";
import { getSessionUser } from "../supabase.js";

const ROOMS = [
  { id: "league", label: "League" },
  { id: "matchday", label: "Matchday" },
  { id: "friendlies", label: "Friendlies" },
  { id: "transfers", label: "Transfers" },
];

export async function renderChat(root) {
  let room = "league";
  try {
    const wanted = sessionStorage.getItem("gpslAppChatRoom");
    if (wanted && ROOMS.some((r) => r.id === wanted)) room = wanted;
    sessionStorage.removeItem("gpslAppChatRoom");
  } catch {
    room = "league";
  }

  root.innerHTML = `
    <section class="screen screen-chat">
      <header class="chat-app-head">
        <h1>Chat</h1>
        <p class="screen-sub">Chat rooms</p>
        <div class="room-tabs" id="roomTabs" role="tablist">
          ${ROOMS.map(
            (r) =>
              `<button type="button" class="room-tab${r.id === room ? " is-on" : ""}" data-room="${r.id}">${r.label}</button>`
          ).join("")}
        </div>
      </header>
      <p class="status" id="chatStatus">Loading…</p>
      <div class="chat-pager" id="chatPager" hidden></div>
      <div id="chatFeed" class="chat-feed" aria-live="polite"></div>
      <p class="chat-send-note" id="chatSendNote" hidden></p>
      <form class="chat-compose" id="chatForm">
        <input id="chatInput" type="text" maxlength="500" placeholder="Message…" autocomplete="off" enterkeyhint="send" />
        <button type="button" class="btn btn-primary" id="chatSendBtn">Send</button>
      </form>
    </section>
  `;

  const status = root.querySelector("#chatStatus");
  const feed = root.querySelector("#chatFeed");
  const form = root.querySelector("#chatForm");
  const input = root.querySelector("#chatInput");
  const sendBtn = root.querySelector("#chatSendBtn");
  const sendNote = root.querySelector("#chatSendNote");
  const tabs = root.querySelector("#roomTabs");
  const pager = root.querySelector("#chatPager");
  let page = 1;
  let totalPages = 1;
  let totalCount = 0;
  let shownKey = "";
  let pollTimer = 0;
  let polling = false;

  function nearBottom() {
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  }

  function messageKey(msgs) {
    return (msgs || [])
      .map((m) => `${m.id}:${m.body || ""}:${m.gif_url || ""}:${m.display_tag || ""}:${m.created_at || ""}`)
      .join("|");
  }

  function onChatVisible() {
    if (!document.hidden) void pollChat();
  }

  function stopPoll() {
    if (pollTimer) window.clearInterval(pollTimer);
    pollTimer = 0;
    document.removeEventListener("visibilitychange", onChatVisible);
  }

  function paintPager() {
    if (!pager) return;
    pager.hidden = false;
    const windowSize = 5;
    let start = Math.max(1, page - Math.floor(windowSize / 2));
    let end = Math.min(totalPages, start + windowSize - 1);
    start = Math.max(1, end - windowSize + 1);
    const parts = [];
    parts.push(
      `<button type="button" class="btn" data-chat-page="${page + 1}" ${
        page >= totalPages ? "disabled" : ""
      }>Older</button>`
    );
    if (start > 1) {
      parts.push(`<button type="button" class="btn" data-chat-page="1">1</button>`);
      if (start > 2) parts.push(`<span>…</span>`);
    }
    for (let p = start; p <= end; p += 1) {
      parts.push(
        `<button type="button" class="btn${p === page ? " is-on" : ""}" data-chat-page="${p}">${p}</button>`
      );
    }
    if (end < totalPages) {
      if (end < totalPages - 1) parts.push(`<span>…</span>`);
      parts.push(
        `<button type="button" class="btn" data-chat-page="${totalPages}">${totalPages}</button>`
      );
    }
    parts.push(
      `<button type="button" class="btn" data-chat-page="${page - 1}" ${
        page <= 1 ? "disabled" : ""
      }>Newer</button>`
    );
    if (page > 1) {
      parts.push(`<button type="button" class="btn" data-chat-page="1">Latest</button>`);
    }
    pager.innerHTML =
      `<div class="chat-pager-row">${parts.join("")}</div>` +
      `<div class="chat-pager-meta">Page ${page} of ${totalPages} · ${totalCount} messages</div>`;
  }

  function noteSend(text, isErr = false) {
    if (!sendNote) return;
    sendNote.hidden = !text;
    sendNote.textContent = text || "";
    sendNote.classList.toggle("is-err", Boolean(isErr && text));
    setStatus(status, text, isErr);
  }

  async function refresh(nextPage = page, { quiet = false } = {}) {
    if (!quiet) setStatus(status, "Loading…");
    const stick = page === 1 && nearBottom();
    const keepTop = feed.scrollTop;
    const data = await loadChatPage({ room, page: nextPage, pageSize: 40 });
    const me = await getSessionUser();
    const msgs = Array.isArray(data.messages) ? data.messages : [];
    page = Number(data.page) || nextPage || 1;
    totalPages = Math.max(1, Number(data.total_pages) || 1);
    totalCount = Number(data.total_count) || msgs.length;
    paintPager();
    if (!quiet) setStatus(status, "");
    const key = `${room}:${page}:${messageKey(msgs)}:${data.transfers_open === false ? "closed" : "open"}`;
    if (quiet && key === shownKey) return;
    shownKey = key;

    if (data.transfers_open === false && room === "transfers") {
      feed.innerHTML = `<p class="empty">Transfers room opens in the transfer window (Jun–Aug / Jan).</p>`;
      return;
    }

    if (!msgs.length) {
      feed.innerHTML = `<p class="empty">No messages in ${room} yet.</p>`;
      return;
    }

    const ordered = [...msgs].sort((a, b) => {
      const idDiff = Number(a.id) - Number(b.id);
      if (idDiff) return idDiff;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
    feed.innerHTML = ordered
      .map((m) => {
        const mine = me?.id && String(m.user_id) === String(me.id);
        const body = m.body || (m.gif_url ? "GIF" : "");
        return (
          `<article class="chat-bubble${mine ? " mine" : ""}">` +
          `<div class="chat-meta">` +
          `<span>${mine ? "You" : `@${escapeHtml(m.display_tag || "user")}`}</span>` +
          `<span>${escapeHtml(formatWhen(m.created_at))}</span>` +
          `</div>` +
          `<div class="chat-body">${escapeHtml(body)}</div>` +
          `</article>`
        );
      })
      .join("");
    if (!quiet) {
      feed.scrollTop = page === 1 ? feed.scrollHeight : 0;
    } else if (page === 1 && stick) {
      feed.scrollTop = feed.scrollHeight;
    } else {
      feed.scrollTop = keepTop;
    }
  }

  tabs.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-room]");
    if (!btn) return;
    room = btn.dataset.room;
    page = 1;
    tabs.querySelectorAll(".room-tab").forEach((t) => {
      t.classList.toggle("is-on", t.dataset.room === room);
    });
    void refresh().catch((err) => setStatus(status, err?.message || "Could not load chat", true));
  });

  let sending = false;
  async function sendCurrent() {
    if (sending) return;
    const text = input.value.trim();
    if (!text) {
      noteSend("Write a message first.", true);
      return;
    }
    sending = true;
    if (sendBtn) sendBtn.disabled = true;
    noteSend("Sending…");
    try {
      await sendChat({ body: text, room });
      input.value = "";
      noteSend("");
      await refresh(1);
    } catch (err) {
      noteSend(err?.message || "Send failed", true);
    } finally {
      sending = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void sendCurrent();
  });
  sendBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    void sendCurrent();
  });
  sendBtn?.addEventListener("pointerup", (e) => {
    e.preventDefault();
    void sendCurrent();
  });
  input?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void sendCurrent();
  });

  pager?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-chat-page]");
    if (!btn || btn.disabled) return;
    const next = Number(btn.dataset.chatPage);
    if (!Number.isFinite(next) || next < 1 || next > totalPages) return;
    void refresh(next).catch((err) => setStatus(status, err?.message || "Could not load chat", true));
  });

  try {
    await refresh(1);
  } catch (err) {
    setStatus(status, err?.message || "Could not load chat", true);
  }

  async function pollChat() {
    if (!feed.isConnected) {
      stopPoll();
      return;
    }
    if (document.hidden || polling || sending) return;
    polling = true;
    try {
      await refresh(page, { quiet: true });
    } catch {
      /* keep the messages already on screen */
    } finally {
      polling = false;
    }
  }

  pollTimer = window.setInterval(() => {
    void pollChat();
  }, 4000);
  document.addEventListener("visibilitychange", onChatVisible);
}
