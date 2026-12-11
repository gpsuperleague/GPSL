/**
 * Floating Transfers chat on transfer-market pages.
 * Opens a translucent overlay dock for room_key = transfers.
 * Visible when the public window is open, or for GPSL admins.
 */
import { supabase, getAuthUserFast, isGpslAdminUser } from "./global.js";
import { mountChatDock } from "./chat_dock.js?v=20261211-mention-discard";

const CSS_HREF = "transfers_chat_float.css?v=20261210-sheet";
const DOCK_CSS_HREF = "chat_dock.css?v=20261211-mention-discard";
const DOCK_OPTS = {
  sheet: true,
  room: "transfers",
  title: "Transfers",
  leagueLink: true,
  fullChatHref: "chat.html?room=transfers",
  fullChatLabel: "Full desk",
  onClose: () => closeTransfersChatFloat(),
};

let panelMounted = null;
let status = { open: false, open_public: false, admin_bypass: false };
let isStaff = false;
let statusTimer = null;

function ensureCss() {
  for (const href of [DOCK_CSS_HREF, CSS_HREF]) {
    if (document.querySelector(`link[href="${href}"]`)) continue;
    const base = href.split("?")[0];
    const stale = document.querySelector(`link[href^="${base}"]`);
    if (stale) {
      stale.href = href;
      continue;
    }
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }
}

function ensureDom() {
  let fab = document.getElementById("gpslTxChatFab");
  if (!fab) {
    fab = document.createElement("button");
    fab.type = "button";
    fab.id = "gpslTxChatFab";
    fab.className = "gpsl-tx-chat-fab";
    fab.hidden = true;
    fab.setAttribute("aria-haspopup", "dialog");
    fab.setAttribute("aria-controls", "gpslTxChatPanel");
    fab.innerHTML =
      `<span>Transfers chat</span>` +
      `<span class="gpsl-tx-chat-fab-badge" data-tx-badge hidden>LIVE</span>`;
    document.body.appendChild(fab);
  }

  let backdrop = document.getElementById("gpslTxChatBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "gpslTxChatBackdrop";
    backdrop.className = "gpsl-tx-chat-backdrop";
    backdrop.hidden = true;
    document.body.appendChild(backdrop);
  }

  let panel = document.getElementById("gpslTxChatPanel");
  if (!panel) {
    panel = document.createElement("aside");
    panel.id = "gpslTxChatPanel";
    panel.className = "gpsl-tx-chat-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Transfers chat");
    document.body.appendChild(panel);
  }

  return { fab, backdrop, panel };
}

function accessible() {
  return Boolean(status.open) || Boolean(isStaff);
}

function pinFabCorner(fab) {
  if (!fab) return;
  // Inline pin so page themes can't leave fixed at static (bottom-left) position.
  fab.style.setProperty("position", "fixed", "important");
  fab.style.setProperty("top", "auto", "important");
  fab.style.setProperty("left", "auto", "important");
  fab.style.setProperty("right", "16px", "important");
  fab.style.setProperty("bottom", "16px", "important");
  fab.style.setProperty("z-index", "1250", "important");
  fab.style.setProperty("margin", "0", "important");
  fab.style.setProperty("transform", "none", "important");
}

function pinPanelCorner(panel) {
  if (!panel) return;
  const narrow = window.matchMedia("(max-width: 720px)").matches;
  panel.style.setProperty("position", "fixed", "important");
  panel.style.setProperty("z-index", "1260", "important");
  panel.style.setProperty("margin", "0", "important");
  panel.style.setProperty("transform", "none", "important");
  if (narrow) {
    panel.style.removeProperty("top");
    panel.style.removeProperty("bottom");
    panel.style.removeProperty("height");
    panel.style.removeProperty("max-height");
    panel.style.setProperty("left", "0", "important");
    panel.style.setProperty("right", "0", "important");
    panel.style.setProperty("width", "auto", "important");
    panel.style.setProperty("max-width", "none", "important");
    panel.classList.add("gpsl-chat-float--mobile-sheet");
  } else {
    panel.classList.remove("gpsl-chat-float--mobile-sheet");
    panel.style.setProperty("top", "12px", "important");
    panel.style.setProperty("bottom", "16px", "important");
    panel.style.setProperty("left", "auto", "important");
    panel.style.setProperty("right", "16px", "important");
    panel.style.setProperty("width", "400px", "important");
    panel.style.setProperty("max-width", "calc(100vw - 32px)", "important");
  }
}

function syncFab() {
  const { fab } = ensureDom();
  const openPublic = Boolean(status.open_public);
  const ok = accessible();
  fab.hidden = !ok;
  pinFabCorner(fab);
  fab.classList.toggle("is-admin", Boolean(isStaff) && !openPublic);
  fab.title = openPublic
    ? "Open Transfers chat"
    : "Admin preview — Transfers chat (closed for everyone else)";
  const badge = fab.querySelector("[data-tx-badge]");
  if (badge) {
    if (openPublic) {
      badge.hidden = false;
      badge.textContent = "LIVE";
    } else if (ok && isStaff) {
      badge.hidden = false;
      badge.textContent = "ADMIN";
    } else {
      badge.hidden = true;
    }
  }
}

async function refreshStatus() {
  try {
    const { data, error } = await supabase.rpc("gpsl_chat_transfers_room_status");
    if (!error && data?.ok) {
      const openPublic =
        data.open_public != null
          ? Boolean(data.open_public)
          : Boolean(data.open) && data.reason !== "admin_bypass";
      status = {
        open: Boolean(data.open) || Boolean(isStaff),
        open_public: openPublic,
        admin_bypass: Boolean(data.admin_bypass) || (Boolean(isStaff) && !openPublic),
        blurb: data.blurb || "",
      };
      if (isStaff && !openPublic) status.open = true;
    } else {
      const month = Number(
        new Intl.DateTimeFormat("en-GB", {
          timeZone: "Europe/London",
          month: "numeric",
        }).format(new Date())
      );
      const inMonths = [1, 6, 7, 8].includes(month);
      let flag = false;
      try {
        const { data: gs } = await supabase
          .from("global_settings")
          .select("transfer_window_open")
          .eq("id", 1)
          .maybeSingle();
        flag = gs?.transfer_window_open === true;
      } catch {
        /* ignore */
      }
      const openPublic = inMonths && flag;
      status = {
        open: openPublic || Boolean(isStaff),
        open_public: openPublic,
        admin_bypass: Boolean(isStaff) && !openPublic,
      };
    }
  } catch (err) {
    console.warn("transfers float status", err);
    status = {
      open: Boolean(isStaff),
      open_public: false,
      admin_bypass: Boolean(isStaff),
    };
  }
  syncFab();
  if (!accessible()) closeTransfersChatFloat();
}

export function openTransfersChatFloat() {
  if (!accessible()) return;
  const { fab, backdrop, panel } = ensureDom();
  backdrop.hidden = false;
  panel.hidden = false;
  pinPanelCorner(panel);
  if (fab) fab.hidden = true;
  document.body.classList.add("gpsl-tx-chat-open");
  if (!panelMounted) {
    panelMounted = mountChatDock(panel, DOCK_OPTS);
  } else {
    panelMounted.reload?.();
  }
}

export function closeTransfersChatFloat() {
  const { fab, backdrop, panel } = ensureDom();
  backdrop.hidden = true;
  panel.hidden = true;
  document.body.classList.remove("gpsl-tx-chat-open");
  // Restore FAB if the room is still accessible.
  if (fab && accessible()) {
    fab.hidden = false;
    pinFabCorner(fab);
  }
}

export async function initTransfersChatFloat() {
  ensureCss();
  const { fab, backdrop } = ensureDom();

  const user = await getAuthUserFast();
  if (!user) {
    fab.hidden = true;
    return;
  }
  isStaff = Boolean(isGpslAdminUser(user));

  await refreshStatus();
  window.clearInterval(statusTimer);
  statusTimer = window.setInterval(() => {
    if (document.hidden) return;
    refreshStatus().catch(() => {});
  }, 60000);

  fab.addEventListener("click", () => {
    const panel = document.getElementById("gpslTxChatPanel");
    if (panel && !panel.hidden) closeTransfersChatFloat();
    else openTransfersChatFloat();
  });
  backdrop.addEventListener("click", () => closeTransfersChatFloat());

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const panel = document.getElementById("gpslTxChatPanel");
    if (panel && !panel.hidden) closeTransfersChatFloat();
  });
}

// Auto-init when imported as a module script on a page
initTransfersChatFloat().catch((err) => {
  console.warn("initTransfersChatFloat", err);
});
