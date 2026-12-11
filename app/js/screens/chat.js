import { loadChatPage, sendChat } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";
import { getSessionUser } from "../supabase.js";

export async function renderChat(root) {
  root.innerHTML = `
    <section class="screen screen-chat">
      <header class="screen-head">
        <h1>Chat</h1>
        <p class="screen-sub">League room</p>
      </header>
      <p class="status" id="chatStatus">Loading…</p>
      <div id="chatFeed" class="chat-feed" aria-live="polite"></div>
      <form class="chat-compose" id="chatForm">
        <input id="chatInput" type="text" maxlength="500" placeholder="Message…" autocomplete="off" />
        <button type="submit" class="btn btn-primary">Send</button>
      </form>
    </section>
  `;
  const status = root.querySelector("#chatStatus");
  const feed = root.querySelector("#chatFeed");
  const form = root.querySelector("#chatForm");
  const input = root.querySelector("#chatInput");

  async function refresh() {
    const data = await loadChatPage({ room: "league", page: 1, pageSize: 40 });
    const me = await getSessionUser();
    const msgs = Array.isArray(data.messages) ? data.messages : [];
    setStatus(status, "");
    if (!msgs.length) {
      feed.innerHTML = `<p class="empty">No messages yet.</p>`;
      return;
    }
    feed.innerHTML = msgs
      .map((m) => {
        const mine = me?.id && String(m.user_id) === String(me.id);
        return (
          `<article class="chat-bubble${mine ? " mine" : ""}">` +
          `<div class="chat-meta">` +
          `<span>${mine ? "You" : `@${escapeHtml(m.display_tag || "user")}`}</span>` +
          `<span>${escapeHtml(formatWhen(m.created_at))}</span>` +
          `</div>` +
          `<div class="chat-body">${escapeHtml(m.body || (m.gif_url ? "GIF" : ""))}</div>` +
          `</article>`
        );
      })
      .join("");
    feed.scrollTop = feed.scrollHeight;
  }

  try {
    await refresh();
  } catch (err) {
    setStatus(status, err?.message || "Could not load chat", true);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    try {
      await sendChat({ body: text, room: "league" });
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Send failed", true);
    }
  });
}
