import {
  loadInbox,
  markInboxRead,
  markInboxAllRead,
  archiveInbox,
  restoreInbox,
  sendOwnerDm,
} from "../api.js?v=20261214-app-tabs";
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

function siteHref(href) {
  const h = String(href || "").trim();
  if (!h || h.startsWith("#") || h.startsWith("http") || h.startsWith("../")) return h;
  if (h.includes(".html")) return `../${h.replace(/^\.\//, "")}`;
  return h;
}

function actionFor(msg) {
  if (msg?.action_href) {
    return { label: "Open", href: siteHref(msg.action_href) };
  }
  const type = String(msg?.message_type || "");
  const fid = msg?.fixture_id;
  if ((type === "result_to_confirm" || type === "result_submitted" || type === "result_rejected") && fid) {
    const q = new URLSearchParams();
    q.set("fixture", String(fid));
    if (type === "result_to_confirm" && msg.submission_id) q.set("confirm", String(msg.submission_id));
    return { label: type === "result_to_confirm" ? "Confirm result" : "Match Day", href: `../matchday.html?${q}` };
  }
  if (type.includes("match_time") || type.includes("match_resched") || type === "match_checkin_open") {
    if (fid) return { label: "Schedule match", href: `../fixture_schedule.html?fixture=${fid}` };
  }
  if (type.includes("transfer") || type.includes("auction") || type === "direct_offer_received") {
    return { label: "Transfers", href: "#transfers" };
  }
  if (type.includes("fine") || type.includes("loan") || type.includes("cash")) {
    return { label: "Bank", href: "#finances" };
  }
  return null;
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
          <button type="button" class="ol-folder" data-filter="archive">
            <span>Archive</span><em id="foldArchive"></em>
          </button>
        </aside>
        <div class="ol-main">
          <header class="ol-toolbar">
            <div class="ol-toolbar-title">
              <h1 id="olTitle">Inbox</h1>
              <p class="screen-sub" id="inboxCount"></p>
            </div>
            <button type="button" class="btn-ghost" id="inboxMarkAll">Mark all read</button>
            <button type="button" class="btn-ghost" id="inboxRestoreAll" hidden>Restore all</button>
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
  const markAllBtn = root.querySelector("#inboxMarkAll");
  const restoreAllBtn = root.querySelector("#inboxRestoreAll");
  let inboxItems = [];
  let archivedItems = [];
  let filter = "all";

  function currentPool() {
    return filter === "archive" ? archivedItems : inboxItems;
  }

  function visibleItems() {
    const pool = currentPool();
    if (filter === "unread") return pool.filter((m) => !m.read_at);
    if (filter === "messages") {
      return pool.filter((m) =>
        ["owner_dm", "owner_dm_sent", "chat_mention"].includes(String(m.message_type || ""))
      );
    }
    return pool;
  }

  function updateFolderCounts() {
    const unread = inboxItems.filter((m) => !m.read_at).length;
    const msgs = inboxItems.filter((m) =>
      ["owner_dm", "owner_dm_sent", "chat_mention"].includes(String(m.message_type || ""))
    ).length;
    root.querySelector("#foldAll").textContent = String(inboxItems.length || "");
    root.querySelector("#foldUnread").textContent = unread ? String(unread) : "";
    root.querySelector("#foldMsg").textContent = msgs ? String(msgs) : "";
    root.querySelector("#foldArchive").textContent = archivedItems.length
      ? String(archivedItems.length)
      : "";
  }

  function showList() {
    detailEl.hidden = true;
    listEl.hidden = false;
  }

  function renderList() {
    const rows = visibleItems();
    const unread = inboxItems.filter((m) => !m.read_at).length;
    const labels = { all: "Inbox", unread: "Unread", messages: "Messages", archive: "Archive" };
    titleEl.textContent = labels[filter] || "Inbox";
    const archivedView = filter === "archive";
    markAllBtn.hidden = archivedView;
    restoreAllBtn.hidden = !archivedView || !archivedItems.length;
    countEl.textContent = archivedView
      ? `${rows.length} archived`
      : unread
        ? `${unread} unread · ${rows.length} shown`
        : `${rows.length} messages`;
    updateFolderCounts();

    if (!rows.length) {
      listEl.innerHTML = `<p class="empty">${
        filter === "unread"
          ? "No unread mail."
          : filter === "archive"
            ? "No archived messages."
            : "No messages in this folder."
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
    const msg = currentPool().find((m) => String(m.id) === String(id));
    if (!msg) return;
    listEl.hidden = true;
    detailEl.hidden = false;
    const archived = filter === "archive" || !(msg.archived_at == null || msg.archived_at === "");
    const action = actionFor(msg);
    const canReply = msg.message_type === "owner_dm" && msg.from_owner_id;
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
          <div><span class="ol-meta-k">Status</span> ${msg.read_at ? "Read" : "Unread"}</div>
        </div>
        <div class="mail-actions">
          <button type="button" class="btn" id="mailRead">Mark read</button>
          ${
            archived
              ? `<button type="button" class="btn btn-primary" id="mailRestore">Restore</button>`
              : `<button type="button" class="btn btn-primary" id="mailArchive">Archive</button>`
          }
          ${
            action
              ? `<a class="btn" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a>`
              : ""
          }
        </div>
        <pre class="ol-body">${escapeHtml(msg.body || "")}</pre>
        ${
          canReply
            ? `<form class="mail-reply" id="mailReply">
                <label>Reply<textarea id="mailReplyBody" maxlength="1000" placeholder="Write a reply…"></textarea></label>
                <button type="submit" class="btn btn-primary">Send reply</button>
                <p class="ow-msg" id="mailReplyMsg"></p>
              </form>`
            : msg.message_type === "owner_dm_sent"
              ? `<p class="hint">This is a message you sent.</p>`
              : `<p class="hint">League notices can be opened or archived. Owner messages can be replied to.</p>`
        }
      </article>
    `;
    detailEl.querySelector("#mailBack")?.addEventListener("click", () => {
      showList();
      renderList();
    });
    detailEl.querySelector("#mailRead")?.addEventListener("click", async () => {
      try {
        await markInboxRead([msg.id]);
        msg.read_at = msg.read_at || new Date().toISOString();
        setStatus(status, "Marked read.");
      } catch (err) {
        setStatus(status, err?.message || "Could not mark read", true);
      }
    });
    detailEl.querySelector("#mailArchive")?.addEventListener("click", async () => {
      try {
        await archiveInbox([msg.id]);
        await refresh();
      } catch (err) {
        setStatus(status, err?.message || "Could not archive", true);
      }
    });
    detailEl.querySelector("#mailRestore")?.addEventListener("click", async () => {
      try {
        await restoreInbox([msg.id]);
        filter = "all";
        root.querySelectorAll(".ol-folder").forEach((c) => {
          c.classList.toggle("is-on", c.dataset.filter === filter);
        });
        await refresh();
      } catch (err) {
        setStatus(status, err?.message || "Could not restore", true);
      }
    });
    detailEl.querySelector("#mailReply")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = detailEl.querySelector("#mailReplyBody")?.value || "";
      const note = detailEl.querySelector("#mailReplyMsg");
      try {
        await sendOwnerDm(msg.from_owner_id, text);
        if (note) note.textContent = "Reply sent.";
        const box = detailEl.querySelector("#mailReplyBody");
        if (box) box.value = "";
      } catch (err) {
        if (note) {
          note.textContent = err?.message || "Could not send reply";
          note.classList.add("is-err");
        }
      }
    });

    if (!msg.read_at && !archived) {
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
      const [live, archived] = await Promise.all([
        loadInbox({ limit: 80 }),
        loadInbox({ limit: 80, archived: true }),
      ]);
      inboxItems = live.items || [];
      archivedItems = archived.items || [];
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

  markAllBtn?.addEventListener("click", async () => {
    try {
      await markInboxAllRead();
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Mark all failed", true);
    }
  });

  restoreAllBtn?.addEventListener("click", async () => {
    try {
      await restoreInbox(archivedItems.map((m) => m.id));
      filter = "all";
      root.querySelectorAll(".ol-folder").forEach((c) => {
        c.classList.toggle("is-on", c.dataset.filter === filter);
      });
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Could not restore archive", true);
    }
  });

  await refresh();
}
