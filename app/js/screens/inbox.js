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

function fromLabel(m) {
  if (m.message_type === "owner_dm" || m.message_type === "owner_dm_sent") {
    return m.message_type === "owner_dm_sent" ? "You" : "Owner";
  }
  return typeLabel(m.message_type);
}

export async function renderInbox(root) {
  root.innerHTML = `
    <section class="screen screen-inbox">
      <div class="ol-layout">
        <aside class="ol-folders" id="inboxFolders">
          <button type="button" class="ol-folder is-on" data-filter="all">
            <span>Inbox</span><em id="foldAll"></em>
          </button>
          <button type="button" class="ol-folder" data-filter="unread">
            <span>Unread</span><em id="foldUnread"></em>
          </button>
          <button type="button" class="ol-folder" data-filter="messages">
            <span>Messages</span><em id="foldMsg"></em>
          </button>
        </aside>
        <div class="ol-main">
          <header class="ol-toolbar">
            <div class="ol-toolbar-title">
              <h1 id="olTitle">Inbox</h1>
              <p class="screen-sub" id="inboxCount"></p>
            </div>
            <button type="button" class="btn-ghost" id="inboxMarkAll">Mark all read</button>
          </header>
          <p class="status" id="inboxStatus">Loading…</p>
          <div id="inboxList" class="ol-list"></div>
          <div id="inboxDetail" class="ol-reading" hidden></div>
        </div>
      </div>
    </section>
  `;

  const status = root.querySelector("#inboxStatus");
  const listEl = root.querySelector("#inboxList");
  const detailEl = root.querySelector("#inboxDetail");
  const countEl = root.querySelector("#inboxCount");
  const titleEl = root.querySelector("#olTitle");
  let items = [];
  let filter = "all";

  function visibleItems() {
    if (filter === "unread") return items.filter((m) => !m.read_at);
    if (filter === "messages") {
      return items.filter((m) =>
        ["owner_dm", "owner_dm_sent", "chat_mention"].includes(String(m.message_type || ""))
      );
    }
    return items;
  }

  function updateFolderCounts() {
    const unread = items.filter((m) => !m.read_at).length;
    const msgs = items.filter((m) =>
      ["owner_dm", "owner_dm_sent", "chat_mention"].includes(String(m.message_type || ""))
    ).length;
    root.querySelector("#foldAll").textContent = String(items.length || "");
    root.querySelector("#foldUnread").textContent = unread ? String(unread) : "";
    root.querySelector("#foldMsg").textContent = msgs ? String(msgs) : "";
  }

  function showList() {
    detailEl.hidden = true;
    listEl.hidden = false;
  }

  function renderList() {
    const rows = visibleItems();
    const unread = items.filter((m) => !m.read_at).length;
    const labels = { all: "Inbox", unread: "Unread", messages: "Messages" };
    titleEl.textContent = labels[filter] || "Inbox";
    countEl.textContent = unread
      ? `${unread} unread · ${rows.length} shown`
      : `${rows.length} messages`;
    updateFolderCounts();

    if (!rows.length) {
      listEl.innerHTML = `<p class="empty">${
        filter === "unread" ? "No unread mail." : "No messages in this folder."
      }</p>`;
      return;
    }

    listEl.innerHTML = `
      <div class="ol-list-head" aria-hidden="true">
        <span>From</span><span>Subject</span><span>Received</span>
      </div>
      ${rows
        .map((m) => {
          const unreadCls = m.read_at ? "" : " is-unread";
          const snip = String(m.body || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 90);
          return (
            `<button type="button" class="ol-row${unreadCls}" data-id="${escapeHtml(String(m.id))}">` +
            `<span class="ol-from">${escapeHtml(fromLabel(m))}</span>` +
            `<span class="ol-subj">` +
            `<strong>${escapeHtml(m.title || "(no subject)")}</strong>` +
            `<em>${escapeHtml(snip)}</em>` +
            `</span>` +
            `<span class="ol-date">${escapeHtml(formatWhen(m.created_at))}</span>` +
            `</button>`
          );
        })
        .join("")}
    `;
  }

  async function openMessage(id) {
    const msg = items.find((m) => String(m.id) === String(id));
    if (!msg) return;
    listEl.hidden = true;
    detailEl.hidden = false;
    detailEl.innerHTML = `
      <div class="ol-reading-bar">
        <button type="button" class="btn-ghost" id="mailBack">← Back to list</button>
      </div>
      <article class="ol-article">
        <h2>${escapeHtml(msg.title || "(no subject)")}</h2>
        <div class="ol-article-meta">
          <div><span class="ol-meta-k">From</span> ${escapeHtml(fromLabel(msg))}</div>
          <div><span class="ol-meta-k">Received</span> ${escapeHtml(formatWhen(msg.created_at))}</div>
          <div><span class="ol-meta-k">Type</span> ${escapeHtml(typeLabel(msg.message_type))}</div>
        </div>
        <pre class="ol-body">${escapeHtml(msg.body || "")}</pre>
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

  root.querySelector("#inboxFolders")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    filter = btn.dataset.filter;
    root.querySelectorAll(".ol-folder").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.filter === filter);
    });
    showList();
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
