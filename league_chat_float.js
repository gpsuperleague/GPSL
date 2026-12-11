/**
 * Floating general (league) Chat dock.
 * Translucent overlay for room_key = league. Always on when signed in.
 */
import { getAuthUserFast } from "./global.js";
import { mountChatDock } from "./chat_dock.js?v=20261211-mention-discard";

const CSS_HREF = "league_chat_float.css?v=20261210-sheet";
const DOCK_CSS_HREF = "chat_dock.css?v=20261211-mention-discard";
const DOCK_OPTS = {
  sheet: true,
  room: "league",
  title: "Chat",
  leagueLink: false,
  fullChatHref: "chat.html",
  fullChatLabel: "Full chat",
  onClose: () => closeLeagueChatFloat(),
};

let panelMounted = null;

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
  let fab = document.getElementById("gpslLgChatFab");
  if (!fab) {
    fab = document.createElement("button");
    fab.type = "button";
    fab.id = "gpslLgChatFab";
    fab.className = "gpsl-lg-chat-fab";
    fab.hidden = true;
    fab.setAttribute("aria-haspopup", "dialog");
    fab.setAttribute("aria-controls", "gpslLgChatPanel");
    fab.title = "Open league chat";
    fab.innerHTML =
      `<span class="gpsl-lg-chat-fab-mark" aria-hidden="true">` +
      `<svg viewBox="0 0 24 24" width="12" height="12" focusable="false"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9.2L5 20.5V17H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v9h3v2.1L9.9 15H20V6H4z"/></svg>` +
      `</span>` +
      `<span>Chat</span>`;
    document.body.appendChild(fab);
  }

  let backdrop = document.getElementById("gpslLgChatBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "gpslLgChatBackdrop";
    backdrop.className = "gpsl-lg-chat-backdrop";
    backdrop.hidden = true;
    document.body.appendChild(backdrop);
  }

  let panel = document.getElementById("gpslLgChatPanel");
  if (!panel) {
    panel = document.createElement("aside");
    panel.id = "gpslLgChatPanel";
    panel.className = "gpsl-lg-chat-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "League chat");
    document.body.appendChild(panel);
  }

  return { fab, backdrop, panel };
}

function pinFabCorner(fab) {
  if (!fab) return;
  const stackAboveMatchday = Boolean(
    document.querySelector("#gpslMdChatFab:not([hidden])")
  );
  fab.style.setProperty("position", "fixed", "important");
  fab.style.setProperty("top", "auto", "important");
  fab.style.setProperty("left", "auto", "important");
  fab.style.setProperty("right", "16px", "important");
  fab.style.setProperty(
    "bottom",
    stackAboveMatchday ? "72px" : "16px",
    "important"
  );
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

function closeOtherFloats() {
  try {
    const mdPanel = document.getElementById("gpslMdChatPanel");
    if (mdPanel && !mdPanel.hidden) {
      document.getElementById("gpslMdChatBackdrop")?.click();
    }
  } catch {
    /* optional */
  }
}

export function openLeagueChatFloat() {
  closeOtherFloats();
  const { fab, backdrop, panel } = ensureDom();
  backdrop.hidden = false;
  panel.hidden = false;
  pinPanelCorner(panel);
  if (fab) fab.hidden = true;
  document.body.classList.add("gpsl-lg-chat-open");
  if (!panelMounted) {
    panelMounted = mountChatDock(panel, DOCK_OPTS);
  } else {
    panelMounted.reload?.();
  }
}

export function closeLeagueChatFloat() {
  const { fab, backdrop, panel } = ensureDom();
  backdrop.hidden = true;
  panel.hidden = true;
  document.body.classList.remove("gpsl-lg-chat-open");
  if (fab) {
    fab.hidden = false;
    pinFabCorner(fab);
  }
}

export async function initLeagueChatFloat() {
  ensureCss();
  const { fab, backdrop } = ensureDom();

  const user = await getAuthUserFast();
  if (!user) {
    fab.hidden = true;
    return;
  }

  fab.hidden = false;
  pinFabCorner(fab);

  fab.addEventListener("click", () => {
    const panel = document.getElementById("gpslLgChatPanel");
    if (panel && !panel.hidden) closeLeagueChatFloat();
    else openLeagueChatFloat();
  });
  backdrop.addEventListener("click", () => closeLeagueChatFloat());

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const panel = document.getElementById("gpslLgChatPanel");
    if (panel && !panel.hidden) closeLeagueChatFloat();
  });

  window.addEventListener("resize", () => {
    if (!fab.hidden) pinFabCorner(fab);
    const panel = document.getElementById("gpslLgChatPanel");
    if (panel && !panel.hidden) pinPanelCorner(panel);
  });
}

initLeagueChatFloat().catch((err) => {
  console.warn("initLeagueChatFloat", err);
});
