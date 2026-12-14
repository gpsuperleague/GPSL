/**
 * Floating Matchday chat on fixture / cup / matchday pages.
 * Translucent overlay dock for room_key = matchday. Always on when signed in.
 */
import { supabase, getAuthUserFast } from "./global.js";
import { mountChatDock } from "./chat_dock.js?v=20261211-mention-discard";

const CSS_HREF = "matchday_chat_float.css?v=20261210-sheet";
const DOCK_CSS_HREF = "chat_dock.css?v=20261211-mention-discard";
const CARDS_CSS_HREF = "chat_system_cards.css?v=20261211-card-fold";
const DOCK_OPTS = {
  sheet: true,
  room: "matchday",
  title: "Matchday",
  leagueLink: true,
  fullChatHref: "chat.html?room=matchday",
  fullChatLabel: "Full chat",
  onClose: () => closeMatchdayChatFloat(),
};

let panelMounted = null;

function assetHref(href) {
  const rel = String(href || "");
  if (!rel || rel.startsWith("../") || /^https?:/i.test(rel)) return rel;
  if (document.body?.dataset?.gpslAppCopy === "1") return `../../${rel}`;
  return rel;
}

function ensureCss() {
  for (const raw of [DOCK_CSS_HREF, CARDS_CSS_HREF, CSS_HREF]) {
    const href = assetHref(raw);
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
  let fab = document.getElementById("gpslMdChatFab");
  if (!fab) {
    fab = document.createElement("button");
    fab.type = "button";
    fab.id = "gpslMdChatFab";
    fab.className = "gpsl-md-chat-fab";
    fab.hidden = true;
    fab.setAttribute("aria-haspopup", "dialog");
    fab.setAttribute("aria-controls", "gpslMdChatPanel");
    fab.title = "Open Matchday chat";
    fab.innerHTML =
      `<span class="gpsl-md-chat-fab-dot" aria-hidden="true"></span>` +
      `<span>Matchday chat</span>`;
    document.body.appendChild(fab);
  }

  let backdrop = document.getElementById("gpslMdChatBackdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "gpslMdChatBackdrop";
    backdrop.className = "gpsl-md-chat-backdrop";
    backdrop.hidden = true;
    document.body.appendChild(backdrop);
  }

  let panel = document.getElementById("gpslMdChatPanel");
  if (!panel) {
    panel = document.createElement("aside");
    panel.id = "gpslMdChatPanel";
    panel.className = "gpsl-md-chat-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Matchday chat");
    document.body.appendChild(panel);
  }

  return { fab, backdrop, panel };
}

function pinFabCorner(fab) {
  if (!fab) return;
  fab.style.setProperty("position", "fixed", "important");
  fab.style.setProperty("top", "auto", "important");
  fab.style.setProperty("left", "auto", "important");
  // Let CSS media/safe-area rules win for right/bottom on phones
  fab.style.removeProperty("right");
  fab.style.removeProperty("bottom");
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
    // Bottom sheet: feed + compact composer — CSS owns top/height/safe-area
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

function closeSiblingLeagueFloat() {
  try {
    const lgPanel = document.getElementById("gpslLgChatPanel");
    if (lgPanel && !lgPanel.hidden) {
      document.getElementById("gpslLgChatBackdrop")?.click();
    }
  } catch {
    /* optional */
  }
}

export function openMatchdayChatFloat() {
  closeSiblingLeagueFloat();
  const { fab, backdrop, panel } = ensureDom();
  backdrop.hidden = false;
  panel.hidden = false;
  pinPanelCorner(panel);
  if (fab) fab.hidden = true;
  document.body.classList.add("gpsl-md-chat-open");
  if (!panelMounted) {
    panelMounted = mountChatDock(panel, DOCK_OPTS);
  } else {
    panelMounted.reload?.();
  }
  supabase
    .rpc("gpsl_chat_matchday_post_due_prompts", { p_within_hours: 36 })
    .catch(() => {});
}

export function closeMatchdayChatFloat() {
  const { fab, backdrop, panel } = ensureDom();
  backdrop.hidden = true;
  panel.hidden = true;
  document.body.classList.remove("gpsl-md-chat-open");
  if (fab) {
    fab.hidden = false;
    pinFabCorner(fab);
  }
}

export async function initMatchdayChatFloat() {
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
    const panel = document.getElementById("gpslMdChatPanel");
    if (panel && !panel.hidden) closeMatchdayChatFloat();
    else openMatchdayChatFloat();
  });
  backdrop.addEventListener("click", () => closeMatchdayChatFloat());

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const panel = document.getElementById("gpslMdChatPanel");
    if (panel && !panel.hidden) closeMatchdayChatFloat();
  });
}

initMatchdayChatFloat().catch((err) => {
  console.warn("initMatchdayChatFloat", err);
});
