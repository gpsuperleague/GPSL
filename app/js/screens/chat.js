import { loadChatPage, sendChat } from "../api.js?v=20261214-chat-send";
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

  function noteSend(text, isErr = false) {
    if (!sendNote) return;
    sendNote.hidden = !text;
    sendNote.textContent = text || "";
    sendNote.classList.toggle("is-err", Boolean(isErr && text));
    setStatus(status, text, isErr);
  }

  async function refresh() {
    setStatus(status, "Loading…");
    const data = await loadChatPage({ room, page: 1, pageSize: 50 });
    const me = await getSessionUser();
    const msgs = Array.isArray(data.messages) ? data.messages : [];
    setStatus(status, "");

    if (data.transfers_open === false && room === "transfers") {
      feed.innerHTML = `<p class="empty">Transfers room opens in the transfer window (Jun–Aug / Jan).</p>`;
      return;
    }

    if (!msgs.length) {
      feed.innerHTML = `<p class="empty">No messages in ${room} yet.</p>`;
      return;
    }

    // API often returns newest-first; show oldest at top for chat feel
    const ordered = [...msgs].reverse();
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
    feed.scrollTop = feed.scrollHeight;
  }

  tabs.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-room]");
    if (!btn) return;
    room = btn.dataset.room;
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
      await refresh();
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

  try {
    await refresh();
  } catch (err) {
    setStatus(status, err?.message || "Could not load chat", true);
  }
}
