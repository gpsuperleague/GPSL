import { loadInbox, markInboxRead, markInboxAllRead } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

function typeLabel(t) {
  const s = String(t || "");
  if (s === "owner_dm" || s === "owner_dm_sent") return "Message";
  if (s.includes("match") || s.includes("result") || s.includes("fixture")) return "Fixture";
  if (s.includes("loan") || s.includes("bank") || s.includes("cash")) return "Bank";
  if (s.includes("transfer") || s.includes("signed") || s.includes("sold")) return "Transfer";
  if (s.includes("fine") || s.includes("deduction")) return "Fine";
  if (s.includes("auction") || s.includes("draft")) return "Auction";
  if (s.includes("mention")) return "Mention";
  return "Notice";
}

export async function renderInbox(root) {
  root.innerHTML = `
    <section class="screen screen-inbox">
      <header class="mail-head">
        <div>
          <h1>Inbox</h1>
          <p class="screen-sub" id="inboxCount"></p>
        </div>
        <button type="button" class="btn-ghost" id="inboxMarkAll">Mark all read</button>
      </header>
      <div class="mail-filters" id="inboxFilters">
        <button type="button" class="mail-chip is-on" data-filter="all">All</button>
        <button type="button" class="mail-chip" data-filter="unread">Unread</button>
        <button type="button" class="mail-chip" data-filter="messages">Messages</button>
      </div>
      <p class="status" id="inboxStatus">Loading…</p>
      <div id="inboxList" class="mail-list"></div>
      <div id="inboxDetail" class="mail-detail" hidden></div>
    </section>
  `;

  const status = root.querySelector("#inboxStatus");
  const listEl = root.querySelector("#inboxList");
  const detailEl = root.querySelector("#inboxDetail");
  const countEl = root.querySelector("#inboxCount");
  let items = [];
  let filter = "all";
  let selectedId = null;

  function visibleItems() {
    if (filter === "unread") return items.filter((m) => !m.read_at);
    if (filter === "messages") {
      return items.filter((m) =>
        ["owner_dm", "owner_dm_sent", "chat_mention"].includes(String(m.message_type || ""))
      );
    }
    return items;
  }

  function showList() {
    selectedId = null;
    detailEl.hidden = true;
    listEl.hidden = false;
    root.querySelector(".mail-filters").hidden = false;
    root.querySelector(".mail-head").hidden = false;
  }

  function renderList() {
    const rows = visibleItems();
    const unread = items.filter((m) => !m.read_at).length;
    countEl.textContent = unread ? `${unread} unread · ${items.length} total` : `${items.length} messages`;

    if (!rows.length) {
      listEl.innerHTML = `<p class="empty">${
        filter === "unread" ? "No unread messages." : "Inbox is empty."
      }</p>`;
      return;
    }

    listEl.innerHTML = rows
      .map((m) => {
        const unreadCls = m.read_at ? "" : " is-unread";
        const snip = String(m.body || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 110);
        return (
          `<button type="button" class="mail-row${unreadCls}" data-id="${escapeHtml(String(m.id))}">` +
          `<div class="mail-row-top">` +
          `<span class="mail-from">${escapeHtml(typeLabel(m.message_type))}</span>` +
          `<span class="mail-when">${escapeHtml(formatWhen(m.created_at))}</span>` +
          `</div>` +
          `<div class="mail-subject">${escapeHtml(m.title || "Untitled")}</div>` +
          `<div class="mail-snip">${escapeHtml(snip)}</div>` +
          `</button>`
        );
      })
      .join("");
  }

  async function openMessage(id) {
    const msg = items.find((m) => String(m.id) === String(id));
    if (!msg) return;
    selectedId = msg.id;
    listEl.hidden = true;
    root.querySelector(".mail-filters").hidden = true;
    root.querySelector(".mail-head").hidden = true;
    detailEl.hidden = false;
    detailEl.innerHTML = `
      <div class="mail-detail-bar">
        <button type="button" class="btn-ghost" id="mailBack">← Inbox</button>
      </div>
      <article class="mail-article">
        <div class="mail-article-meta">
          <span class="mail-from">${escapeHtml(typeLabel(msg.message_type))}</span>
          <span class="mail-when">${escapeHtml(formatWhen(msg.created_at))}</span>
        </div>
        <h2>${escapeHtml(msg.title || "Untitled")}</h2>
        <pre class="mail-body">${escapeHtml(msg.body || "")}</pre>
      </article>
    `;
    detailEl.querySelector("#mailBack")?.addEventListener("click", () => {
      showList();
      renderList();
    });

    if (!msg.read_at) {
      try {
        await markInboxRead([msg.id]);
        msg.read_at = new Date().toISOString();
      } catch {
        /* non-fatal */
      }
    }
  }

  async function refresh() {
    setStatus(status, "Loading…");
    try {
      const { items: next } = await loadInbox({ limit: 80 });
      items = next;
      setStatus(status, "");
      showList();
      renderList();
    } catch (err) {
      setStatus(status, err?.message || "Could not load inbox", true);
    }
  }

  root.querySelector("#inboxFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    filter = btn.dataset.filter;
    root.querySelectorAll(".mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.filter === filter);
    });
    renderList();
  });

  listEl.addEventListener("click", (e) => {
    const row = e.target.closest("[data-id]");
    if (!row) return;
    void openMessage(row.dataset.id);
  });

  root.querySelector("#inboxMarkAll")?.addEventListener("click", async () => {
    try {
      await markInboxAllRead();
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Mark all failed", true);
    }
  });

  await refresh();
}
