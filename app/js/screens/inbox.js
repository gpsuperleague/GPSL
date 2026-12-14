import {
  loadInbox,
  markInboxRead,
  markInboxAllRead,
  archiveInbox,
  restoreInbox,
  toggleInboxFavourite,
  sendOwnerDm,
} from "../api.js?v=20261214-inbox-select";
import { appPageHref, escapeHtml, formatWhen, setStatus } from "../util.js?v=20261214-app-pages";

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
  return appPageHref(href);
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
    return {
      label: type === "result_to_confirm" ? "Confirm result" : "Match Day",
      href: appPageHref(`matchday.html?${q}`),
    };
  }
  if (type.includes("match_time") || type.includes("match_resched") || type === "match_checkin_open") {
    if (fid) return { label: "Schedule match", href: appPageHref(`fixture_schedule.html?fixture=${fid}`) };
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
            <div class="ol-toolbar-actions">
              <button type="button" class="btn-ghost" id="inboxSelectAll">Select all</button>
              <button type="button" class="btn-ghost" id="inboxClearSel" hidden>Clear</button>
              <button type="button" class="btn-ghost" id="inboxMarkAll">Mark all read</button>
              <button type="button" class="btn-ghost" id="inboxRestoreAll" hidden>Restore all</button>
            </div>
          </header>
          <p class="status" id="inboxStatus">Loading…</p>
          <div id="inboxList" class="ol-list"></div>
          <div class="ol-bulk" id="inboxBulk" hidden>
            <span id="inboxBulkCount">0 selected</span>
            <button type="button" class="btn" id="inboxMarkSel">Mark read</button>
            <button type="button" class="btn btn-primary" id="inboxArchiveSel">Archive</button>
            <button type="button" class="btn btn-primary" id="inboxRestoreSel" hidden>Restore</button>
          </div>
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
  const selectAllBtn = root.querySelector("#inboxSelectAll");
  const clearSelBtn = root.querySelector("#inboxClearSel");
  const bulkEl = root.querySelector("#inboxBulk");
  const bulkCount = root.querySelector("#inboxBulkCount");
  const markSelBtn = root.querySelector("#inboxMarkSel");
  const archiveSelBtn = root.querySelector("#inboxArchiveSel");
  const restoreSelBtn = root.querySelector("#inboxRestoreSel");
  let inboxItems = [];
  let archivedItems = [];
  let filter = "all";
  let meClub = "";
  const selected = new Set();

  function selectedIds() {
    return [...selected].map(Number).filter((id) => Number.isFinite(id) && id > 0);
  }

  function isReadyForArchive(msg) {
    if (!msg || filter === "archive") return false;
    if (msg.is_favourite) return false;
    const pendingConfirm =
      msg.message_type === "result_to_confirm" &&
      !msg.read_at &&
      meClub &&
      String(msg.recipient_club_short_name || "").toUpperCase() === String(meClub).toUpperCase();
    return !pendingConfirm;
  }

  function paintBulk() {
    const count = selected.size;
    const archivedView = filter === "archive";
    const listOpen = !listEl.hidden;
    if (bulkEl) bulkEl.hidden = !listOpen || count === 0;
    if (bulkCount) bulkCount.textContent = `${count} selected`;
    if (clearSelBtn) clearSelBtn.hidden = count === 0;
    if (markSelBtn) {
      markSelBtn.hidden = archivedView;
      markSelBtn.disabled = count === 0;
    }
    if (archiveSelBtn) {
      archiveSelBtn.hidden = archivedView;
      archiveSelBtn.disabled = count === 0;
      archiveSelBtn.textContent = count ? `Archive (${count})` : "Archive";
    }
    if (restoreSelBtn) {
      restoreSelBtn.hidden = !archivedView;
      restoreSelBtn.disabled = count === 0;
      restoreSelBtn.textContent = count ? `Restore (${count})` : "Restore";
    }
    if (selectAllBtn) {
      const rows = visibleItems();
      const selectable = archivedView ? rows : rows.filter(isReadyForArchive);
      selectAllBtn.disabled = !selectable.length;
      selectAllBtn.textContent = archivedView ? "Select all" : "Select all";
    }
  }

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
    paintBulk();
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

    const visibleIds = new Set(rows.map((m) => String(m.id)));
    for (const id of [...selected]) {
      if (!visibleIds.has(String(id))) selected.delete(id);
    }

    if (!rows.length) {
      listEl.innerHTML = `<p class="empty">${
        filter === "unread"
          ? "No unread mail."
          : filter === "archive"
            ? "No archived messages."
            : "No messages in this folder."
      }</p>`;
      paintBulk();
      return;
    }

    listEl.innerHTML = `
      <div class="ol-list-head" aria-hidden="true">
        <span></span><span>From</span><span>Subject</span><span>Received</span>
      </div>
      ${rows
        .map((m) => {
          const id = String(m.id);
          const unreadCls = m.read_at ? "" : " is-unread";
          const on = selected.has(id) ? " is-selected" : "";
          const fav = m.is_favourite ? " is-favourite" : "";
          const ready = archivedView || isReadyForArchive(m) ? "1" : "0";
          const snip = String(m.body || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 90);
          return (
            `<div class="ol-row${unreadCls}${on}${fav}" data-id="${escapeHtml(id)}">` +
            `<label class="ol-check">` +
            `<input type="checkbox" data-select="${escapeHtml(id)}" data-ready-archive="${ready}" ${
              selected.has(id) ? "checked" : ""
            } aria-label="Select ${escapeHtml(m.title || "message")}" />` +
            `</label>` +
            `<button type="button" class="ol-open" data-open="${escapeHtml(id)}">` +
            `<span class="ol-from">${escapeHtml(fromLabel(m))}</span>` +
            `<span class="ol-subj">` +
            `<strong>${escapeHtml(m.title || "(no subject)")}</strong>` +
            `<em>${escapeHtml(snip)}</em>` +
            `</span>` +
            `<span class="ol-date">${escapeHtml(formatWhen(m.created_at))}</span>` +
            `</button>` +
            `</div>`
          );
        })
        .join("")}
    `;
    paintBulk();
  }

  async function openMessage(id) {
    const msg = currentPool().find((m) => String(m.id) === String(id));
    if (!msg) return;
    listEl.hidden = true;
    detailEl.hidden = false;
    paintBulk();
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
          <button type="button" class="btn" id="mailFav">${msg.is_favourite ? "Unfavourite" : "Favourite"}</button>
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
    detailEl.querySelector("#mailFav")?.addEventListener("click", async () => {
      try {
        msg.is_favourite = await toggleInboxFavourite(msg.id);
        const favBtn = detailEl.querySelector("#mailFav");
        if (favBtn) favBtn.textContent = msg.is_favourite ? "Unfavourite" : "Favourite";
        setStatus(status, msg.is_favourite ? "Favourited." : "Favourite removed.");
      } catch (err) {
        setStatus(status, err?.message || "Could not update favourite", true);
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
      meClub = live.me?.club_short_name || archived.me?.club_short_name || "";
      selected.clear();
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
    selected.clear();
    root.querySelectorAll(".ol-folder").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.filter === filter);
    });
    showList();
    renderList();
  });

  listEl.addEventListener("click", (e) => {
    const box = e.target.closest("input[data-select]");
    if (box) return;
    const open = e.target.closest("[data-open]");
    if (!open) return;
    void openMessage(open.dataset.open);
  });

  listEl.addEventListener("change", (e) => {
    const box = e.target.closest("input[data-select]");
    if (!box) return;
    const id = String(box.dataset.select || "");
    if (!id) return;
    if (box.checked) selected.add(id);
    else selected.delete(id);
    box.closest(".ol-row")?.classList.toggle("is-selected", box.checked);
    paintBulk();
  });

  selectAllBtn?.addEventListener("click", () => {
    const rows = visibleItems();
    const picks = filter === "archive" ? rows : rows.filter(isReadyForArchive);
    picks.forEach((m) => selected.add(String(m.id)));
    renderList();
  });

  clearSelBtn?.addEventListener("click", () => {
    selected.clear();
    renderList();
  });

  markSelBtn?.addEventListener("click", async () => {
    const ids = selectedIds();
    if (!ids.length) return;
    try {
      await markInboxRead(ids);
      const now = new Date().toISOString();
      inboxItems.forEach((m) => {
        if (selected.has(String(m.id))) m.read_at = m.read_at || now;
      });
      selected.clear();
      setStatus(status, `Marked ${ids.length} message${ids.length === 1 ? "" : "s"} read.`);
      renderList();
    } catch (err) {
      setStatus(status, err?.message || "Could not mark read", true);
    }
  });

  archiveSelBtn?.addEventListener("click", async () => {
    const ids = selectedIds();
    if (!ids.length) return;
    if (!window.confirm(`Archive ${ids.length} selected message${ids.length === 1 ? "" : "s"}?`)) return;
    try {
      const n = await archiveInbox(ids);
      setStatus(status, `Archived ${n ?? ids.length} message${(n ?? ids.length) === 1 ? "" : "s"}.`);
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Could not archive", true);
    }
  });

  restoreSelBtn?.addEventListener("click", async () => {
    const ids = selectedIds();
    if (!ids.length) return;
    try {
      const n = await restoreInbox(ids);
      setStatus(status, `Restored ${n ?? ids.length} message${(n ?? ids.length) === 1 ? "" : "s"}.`);
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Could not restore", true);
    }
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
