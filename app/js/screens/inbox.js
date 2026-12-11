import { loadInbox } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

export async function renderInbox(root) {
  root.innerHTML = `
    <section class="screen">
      <header class="screen-head">
        <h1>Inbox</h1>
        <p class="screen-sub">DMs, fixtures, bank &amp; more</p>
      </header>
      <p class="status" id="inboxStatus">Loading…</p>
      <div id="inboxBody" class="list-wrap"></div>
    </section>
  `;
  const status = root.querySelector("#inboxStatus");
  const body = root.querySelector("#inboxBody");

  try {
    const { items } = await loadInbox({ limit: 50 });
    setStatus(status, "");
    if (!items.length) {
      body.innerHTML = `<p class="empty">Inbox is clear.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${items
      .map((m) => {
        const unread = !m.read_at ? " is-unread" : "";
        return (
          `<li class="list-row card${unread}">` +
          `<div class="list-main">` +
          `<div class="list-title">${escapeHtml(m.title || m.message_type || "Message")}</div>` +
          `<div class="list-snip">${escapeHtml(m.body || "")}</div>` +
          `</div>` +
          `<div class="list-meta">${escapeHtml(formatWhen(m.created_at))}</div>` +
          `</li>`
        );
      })
      .join("")}</ul>`;
  } catch (err) {
    setStatus(status, err?.message || "Could not load inbox", true);
  }
}
