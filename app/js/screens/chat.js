import {
  loadChatPage,
  sendChat,
  listDmRooms,
  loadDmPage,
  sendDm,
  deleteDmRoom,
  editDm,
  deleteDmMessage,
  reactDm,
} from "../api.js?v=20261222-dm-owner";
import { escapeHtml, formatWhen, setStatus } from "../util.js";
import { getSessionUser } from "../supabase.js";

const ROOMS = [
  { id: "league", label: "League" },
  { id: "matchday", label: "Matchday" },
  { id: "friendlies", label: "Friendlies" },
  { id: "transfers", label: "Transfers" },
  { id: "dms", label: "DMs" },
];

const DM_REACTS = [
  "👍", "😂", "🔥", "⚽", "👏", "❤️",
  "🥅", "🧤", "🥇", "🥈", "🏆", "🏟️", "🚩", "🟥", "🟨",
  "💥", "💨", "🧊", "🕶️", "🧠", "🪄", "🕰️", "⏱️", "🧨",
  "😍", "🤯", "😤", "😎", "😱", "🤩", "😡", "🤔", "🥳", "😭",
  "🧢", "👕", "🧣", "🎽", "🧭", "🏴", "🗺️", "🧾", "💼",
  "🧍‍♂️🧍‍♀️",
  "💯", "💵", "🤷‍♂️",
  "💬", "🗣️", "📣", "🧍‍♂️💬", "🕺", "🎤", "🧃", "🪩", "🧱", "🧩",
];

function dmOwnerName(room) {
  const tag = String(room?.opp_owner_tag || "")
    .replace(/^@/, "")
    .trim();
  if (tag) return tag;
  if (room?.opp_vacant) return "Vacant";
  return room?.opp_club_name || "Private chat";
}

function looksLikeGifUrl(text) {
  return /^https?:\/\/\S+\.(gif|webp)(\?\S*)?$/i.test(String(text || "").trim())
    || /media\.tenor\.com|c\.tenor\.com|media\.giphy\.com/i.test(String(text || ""));
}

export async function renderChat(root) {
  let room = "league";
  let dmId = null;
  let dmRoom = null;
  let replyTo = null;
  try {
    const wantedDm = sessionStorage.getItem("gpslAppChatDm");
    const wanted = sessionStorage.getItem("gpslAppChatRoom");
    sessionStorage.removeItem("gpslAppChatDm");
    sessionStorage.removeItem("gpslAppChatRoom");
    if (wantedDm && Number(wantedDm) > 0) {
      room = "dms";
      dmId = Number(wantedDm);
    } else if (wanted && ROOMS.some((r) => r.id === wanted)) {
      room = wanted;
    }
  } catch {
    room = "league";
  }

  root.innerHTML = `
    <section class="screen screen-chat">
      <header class="chat-app-head">
        <h1 id="chatHeadTitle">Chat</h1>
        <p class="screen-sub" id="chatHeadSub">Chat rooms</p>
        <div class="room-tabs" id="roomTabs" role="tablist">
          ${ROOMS.map(
            (r) =>
              `<button type="button" class="room-tab${r.id === room ? " is-on" : ""}" data-room="${r.id}">${r.label}</button>`
          ).join("")}
        </div>
      </header>
      <div class="dm-toolbar" id="dmToolbar" hidden>
        <button type="button" class="dm-back" id="dmBack">All DMs</button>
        <button type="button" class="dm-del" id="dmDelete">Delete chat</button>
      </div>
      <p class="status" id="chatStatus">Loading…</p>
      <div class="chat-pager" id="chatPager" hidden></div>
      <div id="chatFeed" class="chat-feed" aria-live="polite"></div>
      <div id="dmReactPick" class="dm-react-pick" hidden role="dialog" aria-label="Add reaction"></div>
      <p class="chat-send-note" id="chatSendNote" hidden></p>
      <p class="chat-send-note" id="chatReplyNote" hidden></p>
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
  const replyNote = root.querySelector("#chatReplyNote");
  const tabs = root.querySelector("#roomTabs");
  const pager = root.querySelector("#chatPager");
  const toolbar = root.querySelector("#dmToolbar");
  const headTitle = root.querySelector("#chatHeadTitle");
  const headSub = root.querySelector("#chatHeadSub");
  const reactPick = root.querySelector("#dmReactPick");
  let reactForId = null;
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
      .map(
        (m) =>
          `${m.id}:${m.body || ""}:${m.gif_url || ""}:${m.display_tag || ""}:${m.created_at || ""}:${JSON.stringify(m.reactions || [])}`
      )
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

  function syncChrome() {
    const inDm = room === "dms" && dmId;
    const listing = room === "dms" && !dmId;
    if (toolbar) toolbar.hidden = !inDm;
    if (form) form.hidden = listing;
    if (pager && listing) pager.hidden = true;
    if (headTitle) {
      headTitle.textContent = inDm
        ? dmOwnerName(dmRoom)
        : room === "dms"
          ? "DMs"
          : "Chat";
    }
    if (headSub) {
      headSub.textContent = inDm
        ? "Only the two of you"
        : room === "dms"
          ? "One private chat with each owner"
          : "Chat rooms";
    }
    if (replyNote) {
      replyNote.hidden = !replyTo;
      replyNote.textContent = replyTo ? `Replying to ${replyTo.label}` : "";
    }
  }

  function paintPager() {
    if (!pager) return;
    if (room === "dms" && !dmId) {
      pager.hidden = true;
      return;
    }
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

  function paintDmList(rooms) {
    syncChrome();
    if (!rooms.length) {
      feed.innerHTML = `<p class="empty">No private chats yet. Open one from Club Wire with the chat icon.</p>`;
      return;
    }
    feed.innerHTML =
      `<div class="dm-list">` +
      rooms
        .map((item) => {
          const last = item.last_message;
          const preview = last ? last.body || (last.gif_url ? "GIF" : "Message") : "No messages yet";
          const unread = Number(item.unread_count) || 0;
          return (
            `<div class="dm-row">` +
            `<button type="button" class="dm-open" data-dm-open="${escapeHtml(String(item.id))}">` +
            `<strong>${escapeHtml(dmOwnerName(item))}${
              unread ? ` · ${unread} new` : ""
            }</strong>` +
            `<span>${escapeHtml(String(preview).slice(0, 90))}</span>` +
            `</button>` +
            `<button type="button" class="dm-del" data-dm-del="${escapeHtml(String(item.id))}">Delete</button>` +
            `</div>`
          );
        })
        .join("") +
      `</div>`;
  }

  function paintMessages(msgs, me) {
    const ordered = [...msgs].sort((a, b) => {
      const idDiff = Number(a.id) - Number(b.id);
      if (idDiff) return idDiff;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
    feed.innerHTML = ordered
      .map((m) => {
        const mine = me?.id && String(m.user_id) === String(me.id);
        const body = m.body || "";
        const gif = m.gif_url
          ? `<img class="chat-gif" src="${escapeHtml(m.gif_url)}" alt="GIF" loading="lazy" />`
          : "";
        const reply = m.reply_to
          ? `<div class="chat-reply">${escapeHtml(
              m.reply_to.deleted ? "Original message deleted" : m.reply_to.body || "GIF"
            )}</div>`
          : "";
        const reactions = Array.isArray(m.reactions) ? m.reactions : [];
        const reactHtml =
          dmId && reactions.length
            ? `<div class="chat-reacts">${reactions
                .map(
                  (r) =>
                    `<button type="button" class="chat-react${r.mine ? " is-on" : ""}" data-dm-react="${escapeHtml(
                      String(m.id)
                    )}" data-emoji="${escapeHtml(r.emoji)}">${escapeHtml(r.emoji)} ${Number(r.count) || 1}</button>`
                )
                .join("")}</div>`
            : "";
        const tools = dmId
          ? `<div class="chat-dm-tools">` +
            `<button type="button" class="chat-react-plus" data-dm-react-open="${escapeHtml(String(m.id))}" aria-label="Add reaction" title="Add reaction">+</button>` +
            `<button type="button" data-dm-reply="${escapeHtml(String(m.id))}">Reply</button>` +
            (mine
              ? `<button type="button" data-dm-edit="${escapeHtml(String(m.id))}">Edit</button>` +
                `<button type="button" data-dm-msg-del="${escapeHtml(String(m.id))}">Delete</button>`
              : "") +
            `</div>`
          : "";
        return (
          `<article class="chat-bubble${mine ? " mine" : ""}" data-msg="${escapeHtml(String(m.id))}">` +
          `<div class="chat-meta">` +
          `<span>${mine ? "You" : `@${escapeHtml(m.display_tag || "user")}`}</span>` +
          `<span>${escapeHtml(formatWhen(m.created_at))}${m.edited_at ? " · edited" : ""}</span>` +
          `</div>` +
          reply +
          (body ? `<div class="chat-body">${escapeHtml(body)}</div>` : "") +
          gif +
          reactHtml +
          tools +
          `</article>`
        );
      })
      .join("");
  }

  async function refresh(nextPage = page, { quiet = false } = {}) {
    if (!quiet) setStatus(status, "Loading…");
    const stick = page === 1 && nearBottom();
    const keepTop = feed.scrollTop;
    syncChrome();

    if (room === "dms" && !dmId) {
      const rooms = await listDmRooms();
      page = 1;
      paintPager();
      if (!quiet) setStatus(status, "");
      const key = `dms:${rooms.map((r) => `${r.id}:${r.unread_count}:${r.last_message?.id || ""}`).join("|")}`;
      if (quiet && key === shownKey) return;
      shownKey = key;
      paintDmList(rooms);
      return;
    }

    const data = dmId
      ? await loadDmPage({ roomId: dmId, page: nextPage, pageSize: 40 })
      : await loadChatPage({ room, page: nextPage, pageSize: 40 });
    if (dmId && data.room) dmRoom = data.room;
    const me = await getSessionUser();
    const msgs = Array.isArray(data.messages) ? data.messages : [];
    page = Number(data.page) || nextPage || 1;
    totalPages = Math.max(1, Number(data.total_pages) || 1);
    totalCount = Number(data.total_count) || msgs.length;
    paintPager();
    syncChrome();
    if (!quiet) setStatus(status, "");
    const key = `${room}:${dmId || ""}:${page}:${messageKey(msgs)}:${data.transfers_open === false ? "closed" : "open"}`;
    if (quiet && key === shownKey) return;
    shownKey = key;

    if (data.transfers_open === false && room === "transfers") {
      feed.innerHTML = `<p class="empty">Transfers room opens in the transfer window (Jun–Aug / Jan).</p>`;
      return;
    }

    if (!msgs.length) {
      feed.innerHTML = `<p class="empty">${dmId ? "No messages yet — say hello." : `No messages in ${room} yet.`}</p>`;
      return;
    }

    paintMessages(msgs, me);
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
    dmId = null;
    dmRoom = null;
    replyTo = null;
    page = 1;
    tabs.querySelectorAll(".room-tab").forEach((t) => {
      t.classList.toggle("is-on", t.dataset.room === room);
    });
    void refresh().catch((err) => setStatus(status, err?.message || "Could not load chat", true));
  });

  root.querySelector("#dmBack")?.addEventListener("click", () => {
    dmId = null;
    dmRoom = null;
    replyTo = null;
    room = "dms";
    void refresh().catch((err) => setStatus(status, err?.message || "Could not load DMs", true));
  });

  root.querySelector("#dmDelete")?.addEventListener("click", async () => {
    if (!dmId) return;
    if (!confirm("Delete this private chat for both owners?")) return;
    try {
      await deleteDmRoom(dmId);
      dmId = null;
      dmRoom = null;
      await refresh();
    } catch (err) {
      noteSend(err?.message || "Could not delete", true);
    }
  });

  async function applyDmReaction(reactBtn) {
    try {
      await reactDm(Number(reactBtn.dataset.dmReact), reactBtn.dataset.emoji);
      if (reactPick) reactPick.hidden = true;
      reactForId = null;
      await refresh(page, { quiet: true });
    } catch (err) {
      noteSend(err?.message || "Could not react", true);
    }
  }

  reactPick?.addEventListener("click", (e) => {
    const reactBtn = e.target.closest("[data-dm-react]");
    if (reactBtn && dmId) void applyDmReaction(reactBtn);
  });

  feed.addEventListener("click", async (e) => {
    const openBtn = e.target.closest("[data-dm-open]");
    if (openBtn) {
      dmId = Number(openBtn.dataset.dmOpen);
      room = "dms";
      page = 1;
      replyTo = null;
      void refresh().catch((err) => setStatus(status, err?.message || "Could not open chat", true));
      return;
    }
    const delRoom = e.target.closest("[data-dm-del]");
    if (delRoom) {
      if (!confirm("Delete this private chat for both owners?")) return;
      try {
        await deleteDmRoom(Number(delRoom.dataset.dmDel));
        await refresh();
      } catch (err) {
        noteSend(err?.message || "Could not delete", true);
      }
      return;
    }
    const replyBtn = e.target.closest("[data-dm-reply]");
    if (replyBtn) {
      const article = replyBtn.closest("[data-msg]");
      const label = article?.querySelector(".chat-body")?.textContent || "message";
      replyTo = { id: Number(replyBtn.dataset.dmReply), label: String(label).slice(0, 40) };
      syncChrome();
      input?.focus();
      return;
    }
    const reactOpen = e.target.closest("[data-dm-react-open]");
    if (reactOpen && dmId) {
      const id = Number(reactOpen.dataset.dmReactOpen);
      if (reactForId === id && reactPick && !reactPick.hidden) {
        reactPick.hidden = true;
        reactForId = null;
        return;
      }
      reactForId = id;
      if (reactPick) {
        reactPick.hidden = false;
        reactPick.innerHTML = DM_REACTS.map(
          (emoji) =>
            `<button type="button" data-dm-react="${escapeHtml(String(id))}" data-emoji="${escapeHtml(emoji)}">${emoji}</button>`
        ).join("");
      }
      return;
    }
    const reactBtn = e.target.closest("[data-dm-react]");
    if (reactBtn && dmId) {
      await applyDmReaction(reactBtn);
      return;
    }
    const editBtn = e.target.closest("[data-dm-edit]");
    if (editBtn && dmId) {
      const article = editBtn.closest("[data-msg]");
      const current = article?.querySelector(".chat-body")?.textContent || "";
      const next = window.prompt("Edit message", current);
      if (next == null) return;
      try {
        await editDm(Number(editBtn.dataset.dmEdit), next);
        await refresh(page, { quiet: true });
      } catch (err) {
        noteSend(err?.message || "Could not edit", true);
      }
      return;
    }
    const msgDel = e.target.closest("[data-dm-msg-del]");
    if (msgDel && dmId) {
      if (!confirm("Delete this message?")) return;
      try {
        await deleteDmMessage(Number(msgDel.dataset.dmMsgDel));
        await refresh(page, { quiet: true });
      } catch (err) {
        noteSend(err?.message || "Could not delete", true);
      }
    }
  });

  let sending = false;
  async function sendCurrent() {
    if (sending) return;
    if (room === "dms" && !dmId) return;
    let text = input.value.trim();
    let gif = "";
    if (dmId && looksLikeGifUrl(text)) {
      gif = text;
      text = "";
    }
    if (!text && !gif) {
      noteSend("Write a message first.", true);
      return;
    }
    sending = true;
    if (sendBtn) sendBtn.disabled = true;
    noteSend("Sending…");
    try {
      if (dmId) await sendDm({ roomId: dmId, body: text, gifUrl: gif || null, replyToId: replyTo?.id || null });
      else await sendChat({ body: text, room });
      input.value = "";
      replyTo = null;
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
