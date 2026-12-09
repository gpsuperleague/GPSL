// ============================================================
// GLOBAL.JS — SINGLE SOURCE OF TRUTH FOR THE ENTIRE DRAFT SYSTEM
// ============================================================

import { supabase, getAuthUser } from "./supabase_client.js";
import {
  getDraftTimelineFromStart,
  getDraftPhaseFromStart,
  getDraftCountdownTick,
  getManagerDraftCountdownTick,
  getClubAuctionCountdownTick,
  isDraftAuctionEnded as isDraftAuctionEndedWithOptions,
} from "./draft_timeline.js";
import {
  formatDurationMs,
  formatLiveCountdownLines,
  formatDraftConclusionLines,
  prefixDraftCountdownDuration,
  formatTargetTimesSubline,
  isValidInstant,
} from "./countdown_display.js";
import { countUnreadInbox } from "./competition_inbox.js";
import { initDashboardPinUi } from "./dashboard_pin.js?v=20261111-discipline";
import { nationFlagSrc } from "./international_flags.js";
import { formatNavLabel, renderNavGroupSummaryLabel } from "./nav_label.js";
import {
  applyStoredSiteTheme,
  renderNavThemeToggle,
  wireNavThemeToggle,
} from "./gpsl_light_mode.js?v=20261002-light-mode2";
export { supabase, getAuthUser, waitForAuthSession } from "./supabase_client.js";

applyStoredSiteTheme();

/** Bump when nav/admin chrome changes (cache bust for dynamic imports). */
import { APP_VERSION } from "./app_version.js?v=20261209-chat-mentions-all";

export const GLOBAL_JS_VERSION = APP_VERSION;

const HIDE_EMAIL_KEY = "gpsl_hide_email";

export function isEmailHidden() {
  try {
    return localStorage.getItem(HIDE_EMAIL_KEY) === "1";
  } catch {
    return false;
  }
}

export function setEmailHidden(hidden) {
  try {
    if (hidden) localStorage.setItem(HIDE_EMAIL_KEY, "1");
    else localStorage.removeItem(HIDE_EMAIL_KEY);
  } catch {
    /* ignore */
  }
  document.documentElement.classList.toggle("gpsl-hide-email", Boolean(hidden));
}

/** Recording / privacy mode: blanks the signed-in email on every page (?hide_email=1 / 0 also toggles). */
function applyEmailPrivacyMode() {
  try {
    const param = new URLSearchParams(window.location.search).get("hide_email");
    if (param === "1" || param === "0") setEmailHidden(param === "1");
  } catch {
    /* ignore */
  }
  if (!document.getElementById("gpslHideEmailStyle")) {
    const style = document.createElement("style");
    style.id = "gpslHideEmailStyle";
    style.textContent =
      "html.gpsl-hide-email #userEmail, html.gpsl-hide-email #accountEmail, html.gpsl-hide-email [data-gpsl-email] { visibility:hidden !important; }";
    document.head.appendChild(style);
  }
  document.documentElement.classList.toggle("gpsl-hide-email", isEmailHidden());
}

applyEmailPrivacyMode();

let gpslSportModulePromise = null;

function getGpslSportModule() {
  if (!gpslSportModulePromise) {
    gpslSportModulePromise = import(`./gpsl_sport.js?v=${GLOBAL_JS_VERSION}-championship4`);
  }
  return gpslSportModulePromise;
}

function renderNavSeasonCalendarLink(calendarActive = false) {
  // Top shortcut = My Calendar (wall month). Season roadmap stays under Owners
  // and via the Season button on My Calendar.
  return (
    `<a href="owner_calendar.html" class="nav-shortcut nav-season-calendar nav-owner-calendar${
      calendarActive ? " active" : ""
    }" title="My Calendar — matches, deadlines &amp; availability (Season roadmap inside)" aria-label="My Calendar">` +
    `<span class="nav-season-calendar-mark nav-owner-calendar-mark" aria-hidden="true">` +
    `<img src="images/nav/owner_calendar.svg?v=${GLOBAL_JS_VERSION}" alt="" width="18" height="18" loading="lazy" />` +
    `</span>` +
    `<span class="nav-season-calendar-label">Calendar</span>` +
    `</a>`
  );
}

function renderNavHandbookLink(handbookActive = false) {
  return (
    `<a href="learning_gpsl.html" class="nav-shortcut nav-season-calendar nav-handbook${
      handbookActive ? " active" : ""
    }" title="GPSL Handbook — rules &amp; guides" aria-label="GPSL Handbook">` +
    `<span class="nav-season-calendar-mark" aria-hidden="true">📖</span>` +
    `<span class="nav-season-calendar-label">Handbook</span>` +
    `</a>`
  );
}

function renderNavNatterLink(natterActive = false, unread = 0) {
  const n = Number(unread) || 0;
  return (
    `<a href="natter.html" class="nav-shortcut nav-natter${
      natterActive ? " active" : ""
    }${n > 0 ? " has-unread" : ""}" title="Natter" aria-label="Natter${
      n > 0 ? `, ${n} new` : ""
    }">` +
    `<span class="nav-natter-mark" aria-hidden="true">N</span>` +
    `<span class="nav-natter-label">Natter</span>` +
    (n > 0
      ? `<span class="nav-natter-badge">${n > 99 ? "99+" : n}</span>`
      : "") +
    `</a>`
  );
}

function renderNavChatLink(chatActive = false, unreadCount = 0, { mentions = false } = {}) {
  const n = Number(unreadCount) || 0;
  const tip =
    n > 0
      ? mentions
        ? ` — ${n} mention${n === 1 ? "" : "s"}`
        : ` — ${n} new`
      : "";
  const aria =
    n > 0
      ? mentions
        ? `, ${n} mentions`
        : `, ${n} unread`
      : "";
  return (
    `<a href="chat.html${mentions && n > 0 ? "#mentions" : ""}" class="nav-shortcut nav-chat${
      chatActive ? " active" : ""
    }${n > 0 ? " has-unread" : ""}" title="League chat${tip}" aria-label="Chat${aria}">` +
    `<span class="nav-chat-mark" aria-hidden="true">💬</span>` +
    `<span class="nav-chat-label">Chat</span>` +
    (n > 0
      ? `<span class="nav-chat-badge">${n > 99 ? "99+" : n}</span>`
      : "") +
    `</a>`
  );
}

async function countChatMentionUnread(room = "league") {
  try {
    const { data, error } = await supabase.rpc("gpsl_chat_mention_unread_count", {
      p_room: room,
    });
    if (error || !data?.ok) {
      // Pre-rooms overload with no args
      if (error) {
        const legacy = await supabase.rpc("gpsl_chat_mention_unread_count");
        if (legacy.error || !legacy.data?.ok) return 0;
        return Number(legacy.data.count) || 0;
      }
      return 0;
    }
    return Number(data.count) || 0;
  } catch {
    return 0;
  }
}

/** Skip activity-badge RPC after 404 until SQL is applied (this browser tab). */
const CHAT_ACTIVITY_RPC_MISS_KEY = "gpsl_chat_activity_badge_rpc_missing";

function chatActivityRpcMissing() {
  try {
    return sessionStorage.getItem(CHAT_ACTIVITY_RPC_MISS_KEY) === "1";
  } catch {
    return false;
  }
}

function markChatActivityRpcMissing() {
  try {
    sessionStorage.setItem(CHAT_ACTIVITY_RPC_MISS_KEY, "1");
  } catch {
    /* ignore */
  }
}

/**
 * All-room chat activity for nav + room tabs.
 * Returns null when the SQL patch is not applied yet.
 */
export async function fetchChatActivityBadge() {
  if (chatActivityRpcMissing()) return null;
  try {
    const { data, error } = await supabase.rpc("gpsl_chat_activity_badge");
    if (error) {
      const msg = String(error.message || error.code || error.status || "");
      const status = Number(error.status) || 0;
      if (
        status === 404 ||
        /could not find|PGRST202|404|does not exist|Not Found/i.test(msg)
      ) {
        markChatActivityRpcMissing();
      }
      return null;
    }
    if (!data?.ok) return null;
    return data;
  } catch {
    return null;
  }
}

/** Skip unread RPC after 404 until SQL is applied (persists for this browser tab). */
const CHAT_UNREAD_RPC_MISS_KEY = "gpsl_chat_unread_rpc_missing";

function chatUnreadRpcMissing() {
  try {
    return sessionStorage.getItem(CHAT_UNREAD_RPC_MISS_KEY) === "1";
  } catch {
    return false;
  }
}

function markChatUnreadRpcMissing() {
  try {
    sessionStorage.setItem(CHAT_UNREAD_RPC_MISS_KEY, "1");
  } catch {
    /* ignore */
  }
}

async function countChatUnread(room = "league") {
  if (chatUnreadRpcMissing()) return 0;
  try {
    const { data, error } = await supabase.rpc("gpsl_chat_unread_count", {
      p_room: room,
    });
    if (error) {
      const msg = String(error.message || error.code || error.status || "");
      const status = Number(error.status) || 0;
      if (
        status === 404 ||
        /could not find|PGRST202|404|does not exist|Not Found/i.test(msg)
      ) {
        markChatUnreadRpcMissing();
      }
      return 0;
    }
    if (!data?.ok) return 0;
    return Number(data.count) || 0;
  } catch {
    return 0;
  }
}

/**
 * Badge for nav Chat: unread across Chat/Matchday/Friendlies/Transfers,
 * else open @mentions across those rooms. Falls back to league-only if
 * gpsl_chat_activity_badge is not applied yet.
 */
async function resolveChatNavBadge() {
  const activity = await fetchChatActivityBadge();
  if (activity) {
    const kind = String(activity.nav_kind || "none");
    const count = Number(activity.nav_count) || 0;
    return {
      count,
      mentions: kind === "mentions",
      activity,
    };
  }
  const unread = await countChatUnread("league");
  if (unread > 0) return { count: unread, mentions: false, activity: null };
  const mentions = await countChatMentionUnread("league");
  return { count: mentions, mentions: mentions > 0, activity: null };
}

/** Update nav Chat badge after visiting chat / mark-read / dismissing mentions. */
export async function refreshChatNavBadge() {
  const link = document.querySelector("a.nav-chat");
  if (!link) return null;

  try {
    const { count: unread, mentions, activity } = await resolveChatNavBadge();
    link.classList.toggle("has-unread", unread > 0);
    link.setAttribute(
      "aria-label",
      unread > 0
        ? mentions
          ? `Chat, ${unread} mentions`
          : `Chat, ${unread} unread`
        : "Chat"
    );
    link.title =
      unread > 0
        ? mentions
          ? `Chat — ${unread} mention${unread === 1 ? "" : "s"} across rooms`
          : `Chat — ${unread} new across rooms`
        : "League chat";
    let href = "chat.html";
    if (mentions && unread > 0) {
      let bestRoom = "league";
      let bestN = 0;
      const rooms = activity?.rooms;
      if (rooms && typeof rooms === "object") {
        for (const [key, row] of Object.entries(rooms)) {
          const n = Number(row?.mentions) || 0;
          if (n > bestN) {
            bestN = n;
            bestRoom = key;
          }
        }
      }
      href =
        bestRoom === "league"
          ? "chat.html#mentions"
          : `chat.html?room=${encodeURIComponent(bestRoom)}#mentions`;
    }
    link.href = href;

    let badge = link.querySelector(".nav-chat-badge");
    if (unread > 0) {
      const label = unread > 99 ? "99+" : String(unread);
      if (badge) {
        badge.textContent = label;
      } else {
        badge = document.createElement("span");
        badge.className = "nav-chat-badge";
        badge.textContent = label;
        link.appendChild(badge);
      }
    } else if (badge) {
      badge.remove();
    }
    return { count: unread, mentions, activity };
  } catch (err) {
    console.warn("refreshChatNavBadge:", err);
    return null;
  }
}

function renderNavFantasyLink(fantasyActive = false) {
  return (
    `<a href="fantasy.html" class="nav-shortcut nav-fantasy${
      fantasyActive ? " active" : ""
    }" title="GP Fantasy League (GPFL)" aria-label="GP Fantasy League">` +
    `<span class="nav-fantasy-mark" aria-hidden="true">` +
    `<img src="images/nav/gpfl_icon.svg?v=20260821" alt="" width="18" height="18" loading="lazy" />` +
    `</span>` +
    `<span class="nav-fantasy-label">GPFL</span>` +
    `</a>`
  );
}

async function countNatterUnread() {
  try {
    const { data, error } = await supabase.rpc("natter_unread_count");
    if (error || !data?.ok) return 0;
    return Number(data.count) || 0;
  } catch {
    return 0;
  }
}

/** Update nav Natter badge after visiting Natter (no full nav rebuild). */
export async function refreshNatterNavBadge() {
  const link = document.querySelector("a.nav-natter");
  if (!link) return;

  try {
    const unread = await countNatterUnread();
    link.classList.toggle("has-unread", unread > 0);
    link.setAttribute(
      "aria-label",
      unread > 0 ? `Natter, ${unread} new` : "Natter"
    );

    let badge = link.querySelector(".nav-natter-badge");
    if (unread > 0) {
      const label = unread > 99 ? "99+" : String(unread);
      if (badge) {
        badge.textContent = label;
      } else {
        badge = document.createElement("span");
        badge.className = "nav-natter-badge";
        badge.textContent = label;
        link.appendChild(badge);
      }
    } else if (badge) {
      badge.remove();
    }
  } catch (err) {
    console.warn("refreshNatterNavBadge:", err);
  }
}

function renderNavGpslSportButton() {
  const v = GLOBAL_JS_VERSION;
  return (
    `<button type="button" id="gpslSportNavBtn" class="nav-shortcut nav-gpsl-sport" hidden ` +
    `onclick="(async(e)=>{e.preventDefault();e.stopPropagation();try{if(window.__openGpslSport){await window.__openGpslSport(e);return}const m=await import('./gpsl_sport.js?v=${v}-championship4');await m.openGpslSport(window.supabase)}catch(err){console.error(err);alert('GPSL Sport failed to open. Hard-refresh (Ctrl+F5).')}})(event)" ` +
    `title="GPSL Sport" aria-label="GPSL Sport newspaper">` +
    `<span class="nav-gpsl-sport-icon" aria-hidden="true">📰</span>` +
    `<span class="nav-gpsl-sport-label">GPSL Sport</span>` +
    `</button>`
  );
}

async function handleGpslSportNavClick(e) {
  e?.preventDefault?.();
  e?.stopPropagation?.();
  try {
    const mod = await getGpslSportModule();
    await mod.openGpslSport(supabase);
  } catch (err) {
    console.error("GPSL Sport open:", err);
    alert("GPSL Sport could not open. Hard-refresh the page (Ctrl+F5).");
  }
}

async function refreshGpslSportNavUi() {
  try {
    const mod = await getGpslSportModule();
    await mod.initGpslSportUi(supabase);
  } catch (err) {
    console.warn("GPSL Sport nav refresh skipped:", err);
  }
}

window.__openGpslSport = handleGpslSportNavClick;

/** Fail fast when Supabase REST/auth is unreachable (522 / network). */
function withRequestTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out`)), ms)
    ),
  ]);
}

async function getAuthUserFast(timeoutMs = 10000) {
  const { data: sessionData } = await supabase.auth.getSession();
  const cachedUser = sessionData?.session?.user ?? null;

  try {
    const user = await withRequestTimeout(getAuthUser(), timeoutMs, "auth session");
    return user ?? cachedUser;
  } catch (err) {
    console.warn("getAuthUserFast:", err);
    return cachedUser;
  }
}

export { getAuthUserFast };

/** League admin logins (nav Admin link + must match Supabase is_gpsl_admin()). */
export const GPSL_ADMIN_EMAILS = ["rotavator66@outlook.com"];

export function isGpslAdminUser(user) {
  const email = (user?.email || "").trim().toLowerCase();
  return GPSL_ADMIN_EMAILS.some((a) => a.toLowerCase() === email);
}

/** Cached from gpsl_am_mod() for the current session (buildNav / initAdminPage). */
let isGpslModNav = false;

export function isGpslModUserCached() {
  return isGpslModNav === true;
}

/** Refresh mod flag from Supabase (admins are never shown the Mod menu). */
export async function fetchIsGpslModUser(force = false) {
  if (!force && isGpslModNav === true) return true;
  try {
    const { data, error } = await supabase.rpc("gpsl_am_mod");
    if (error) {
      console.warn("gpsl_am_mod:", error.message);
      isGpslModNav = false;
      return false;
    }
    isGpslModNav = data === true;
    return isGpslModNav;
  } catch (err) {
    console.warn("gpsl_am_mod failed:", err);
    isGpslModNav = false;
    return false;
  }
}

export function isAdminPagePath(pathNorm) {
  const p = (pathNorm || "").toLowerCase();
  return p === "admin.html" || /^admin[_-]/.test(p);
}

// ------------------------------------------------------------
// GLOBAL STATE
// ------------------------------------------------------------
let draftEnabled = false;
let managerDraftEnabled = false;
let clubAuctionEnabled = false;
let playerDraftStart = null;
let managerDraftStart = null;
let clubDraftStart = null;
/** Active countdown clock (synced from page kind). */
let draftStart = null;
let draftCutoff = null;
let draftRandomStart = null;
let draftPublicEnd = null;
let draftBiddingOpen = null; // combined / legacy
let playerDraftBiddingOpen = null;
let managerDraftBiddingOpen = null;
let clubAuctionBiddingOpen = null;
let specialAuctionNavLive = false;
let specialAuctionNavVisible = false;
/** Contested final-year wage market has at least one player. */
let expiringContractMarketLive = false;
/** Active GPSL month key for conditional nav (e.g. playoffs). */
let activeGpslMonthNav = "";
let isGpslAdminNav = false;
let isGpslModOnlyNav = false;
let navClubPlayerListed = false;
let navClubManagerListed = false;
let draftRandomLockedMs = null;
let playerDraftRandomFinishRevealed = null;
let managerDraftRandomFinishRevealed = null;
let clubDraftRandomFinishRevealed = null;
/** Active countdown revealed finish (synced from page kind). */
let draftRandomFinishRevealed = null;

// Countdown interval
let __draftCountdownInterval = null;

/** @param {'player'|'manager'|'club'|null|undefined} kind */
export function getDraftBiddingOpen(kind = null) {
  if (kind === "player") return playerDraftBiddingOpen;
  if (kind === "manager") return managerDraftBiddingOpen;
  if (kind === "club") return clubAuctionBiddingOpen;
  return draftBiddingOpen;
}

/** Engine/bid-lock phase options (real server bidding state). */
export function getDraftPhaseOptions() {
  return draftEnginePhaseOptions();
}

/** Countdown UI tick options (may defer random lock until finish is revealed). */
export function getDraftCountdownOptions() {
  return draftCountdownUiOptions();
}

export function getManagerDraftEnabled() {
  return managerDraftEnabled;
}

/** True when live bidding is open for a nav auction link (player / manager / club). */
export function isNavAuctionActive(kind) {
  if (kind === "player") {
    return draftEnabled && playerDraftBiddingOpen === true;
  }
  if (kind === "manager") {
    return managerDraftEnabled && managerDraftBiddingOpen === true;
  }
  if (kind === "club") {
    return clubAuctionEnabled && clubAuctionBiddingOpen === true;
  }
  if (kind === "special") {
    return specialAuctionNavLive;
  }
  if (kind === "expiring") {
    return expiringContractMarketLive;
  }
  return false;
}

/** True when any transfer auction has live bidding open. */
export function hasAnyNavAuctionActive() {
  return (
    isNavAuctionActive("player") ||
    isNavAuctionActive("manager") ||
    isNavAuctionActive("club") ||
    isNavAuctionActive("special") ||
    isNavAuctionActive("expiring")
  );
}

/** @param {'player'|'manager'|'club'|null|undefined} kind */
export function getDraftAuctionStartTime(kind = null) {
  const k = kind || pageDraftKindHint() || "player";
  if (k === "manager") return managerDraftStart;
  if (k === "club") return clubDraftStart;
  return playerDraftStart;
}

/** ISO timestamp of secret random finish — only exposed after that instant has passed. */
/** @param {'player'|'manager'|'club'|null|undefined} kind */
export function getDraftRandomFinishRevealed(kind = null) {
  const k = kind || pageDraftKindHint() || "player";
  if (k === "manager") return managerDraftRandomFinishRevealed;
  if (k === "club") return clubDraftRandomFinishRevealed;
  return playerDraftRandomFinishRevealed;
}

function isDraftKindEnabled(kind) {
  if (kind === "club") return clubAuctionEnabled;
  if (kind === "manager") return managerDraftEnabled;
  if (kind === "player") return draftEnabled;
  return false;
}

/** Point countdown helpers at this page's auction clock. */
function syncActiveDraftClockFromKind(kind = null) {
  const k = kind || getPageDraftCountdownKind() || "player";
  draftStart = getDraftAuctionStartTime(k);
  draftRandomFinishRevealed = getDraftRandomFinishRevealed(k);
  const timeline = getDraftTimelineFromStart(draftStart);
  draftCutoff = timeline?.cutoff ?? null;
  draftRandomStart = timeline?.randomStart ?? null;
  draftPublicEnd = timeline?.publicEnd ?? null;
  ensureDraftRandomWindowFrozen();
  return k;
}

function isDraftCountdownActive() {
  const kind = syncActiveDraftClockFromKind();
  if (!isValidDate(draftStart)) return false;
  // Club pages must not borrow the player-draft clock when club auction is off
  // (waiting_list.html was showing "Club auction" for the player random window).
  if (kind === "club") {
    return clubAuctionEnabled;
  }
  return isDraftKindEnabled(kind);
}

/** Page-aware: only true when this page's auction type is enabled and scheduled. */
export function isPageDraftCountdownActive() {
  return isDraftCountdownActive();
}

/** True when draft_auction_start_time is missing or the Day-2 window has fully passed. */
export function isDraftScheduleExpired(draftAuctionStartTime = draftStart) {
  if (!isValidDate(draftAuctionStartTime)) return true;
  return getDraftPhaseFromStart(getUKNow(), draftAuctionStartTime) === "ended";
}

function syncDraftRandomLockFromRevealedFinish() {
  if (!draftRandomFinishRevealed || !isValidDate(draftStart)) {
    return;
  }
  const finish = new Date(draftRandomFinishRevealed);
  if (!isValidDate(finish)) return;
  const timeline = getDraftTimelineFromStart(draftStart);
  if (!timeline) return;
  draftRandomLockedMs = Math.max(0, finish.getTime() - timeline.randomStart.getTime());
}

/** Freeze count-up only once draft_random_finish_revealed is available from the server. */
function ensureDraftRandomWindowFrozen() {
  if (!draftRandomFinishRevealed || !isValidDate(draftStart)) {
    draftRandomLockedMs = null;
    return;
  }
  syncDraftRandomLockFromRevealedFinish();
}

function applyDraftRandomFinishRevealed(data) {
  if (!data) return;

  if ("draft_random_finish_revealed" in data) {
    playerDraftRandomFinishRevealed = data.draft_random_finish_revealed || null;
    if (data.draft_bidding_open === true) playerDraftRandomFinishRevealed = null;
  }
  if ("manager_draft_random_finish_revealed" in data) {
    managerDraftRandomFinishRevealed =
      data.manager_draft_random_finish_revealed || null;
    if (data.manager_draft_bidding_open === true) {
      managerDraftRandomFinishRevealed = null;
    }
  }
  if ("club_auction_random_finish_revealed" in data) {
    clubDraftRandomFinishRevealed = data.club_auction_random_finish_revealed || null;
    if (data.club_auction_bidding_open === true) clubDraftRandomFinishRevealed = null;
  }

  // Legacy fallback: only player revealed column present
  if (
    !("manager_draft_random_finish_revealed" in data) &&
    !("club_auction_random_finish_revealed" in data) &&
    "draft_random_finish_revealed" in data
  ) {
  const raw = data.draft_random_finish_revealed;
  if (raw) {
      playerDraftRandomFinishRevealed = raw;
      if (managerDraftEnabled) managerDraftRandomFinishRevealed = raw;
      if (clubAuctionEnabled) clubDraftRandomFinishRevealed = raw;
    }
  }

  syncActiveDraftClockFromKind();
}

function resolveRevealedFinishInstant(tickFinish) {
  const fromTick =
    tickFinish instanceof Date ? tickFinish : tickFinish ? new Date(tickFinish) : null;
  if (isValidInstant(fromTick)) return fromTick;
  if (!draftRandomFinishRevealed) return null;
  const fromGlobal = new Date(draftRandomFinishRevealed);
  return isValidDate(fromGlobal) ? fromGlobal : null;
}

function recomputeCombinedDraftBiddingOpen() {
  // Legacy combined flag — prefer page kind when possible; engines should pass kind.
  const kind = pageDraftKindHint();
  if (kind === "player") {
    draftBiddingOpen = playerDraftBiddingOpen;
  } else if (kind === "manager") {
    draftBiddingOpen = managerDraftBiddingOpen;
  } else if (kind === "club") {
    draftBiddingOpen = clubAuctionBiddingOpen;
  } else if (draftEnabled && !managerDraftEnabled) {
    draftBiddingOpen = playerDraftBiddingOpen;
  } else if (managerDraftEnabled && !draftEnabled) {
    draftBiddingOpen = managerDraftBiddingOpen;
  } else if (clubAuctionEnabled && !draftEnabled && !managerDraftEnabled) {
    draftBiddingOpen = clubAuctionBiddingOpen;
  } else {
    draftBiddingOpen =
      playerDraftBiddingOpen === true ||
      managerDraftBiddingOpen === true ||
      clubAuctionBiddingOpen === true;
  }
}

function buildRevealedFinishOptions(opts) {
  if (!draftRandomFinishRevealed) return opts;
  opts.finishRevealed = true;
  opts.biddingOpen = false;
  const finish = new Date(draftRandomFinishRevealed);
  if (isValidDate(finish)) {
    opts.finishInstant = finish;
  }
  if (draftRandomLockedMs != null) {
    opts.frozenMs = draftRandomLockedMs;
  }
  return opts;
}

function draftEnginePhaseOptions() {
  ensureDraftRandomWindowFrozen();
  const opts = {};
  if (draftBiddingOpen !== null) {
    opts.biddingOpen = draftBiddingOpen;
  }
  return buildRevealedFinishOptions(opts);
}

function draftCountdownUiBiddingOpen() {
  const kind = syncActiveDraftClockFromKind();
  if (draftRandomFinishRevealed) return false;

  const timeline = getDraftTimelineFromStart(draftStart);
  const now = getUKNow();
  const inRandomWindow =
    timeline && now >= timeline.randomStart && now < timeline.publicEnd;

  if (kind === "club") {
    if (clubAuctionBiddingOpen === false && inRandomWindow) return true;
    return clubAuctionBiddingOpen;
  }
  if (kind === "manager") {
    if (managerDraftBiddingOpen === false && inRandomWindow) return true;
    return managerDraftBiddingOpen;
  }
  if (playerDraftBiddingOpen === false && inRandomWindow) return true;
  return playerDraftBiddingOpen;
}

function draftCountdownUiOptions() {
  ensureDraftRandomWindowFrozen();

  const opts = {};
  const uiBiddingOpen = draftCountdownUiBiddingOpen();

  if (uiBiddingOpen !== null && uiBiddingOpen !== undefined) {
    opts.biddingOpen = uiBiddingOpen;
  }

  return buildRevealedFinishOptions(opts);
}

function pageDraftKindHint() {
  if (typeof window === "undefined") return null;
  const page = String(window.CURRENT_PAGE || "").toLowerCase();
  const path = String(window.location?.pathname || "").toLowerCase();

  if (
    page === "manager_draftauction" ||
    page === "manager_draftauction_manager" ||
    page === "mgdb" ||
    /manager_draftauction|mgdb\.html/.test(path)
  ) {
    return "manager";
  }
  if (
    page === "draftauction" ||
    page === "draftauction_player" ||
    page === "gpdb" ||
    /draftauction|gpdb\.html/.test(path)
  ) {
    return "player";
  }
  if (
    page === "awaiting_club" ||
    page === "waiting_list" ||
    page === "club_auction" ||
    page === "club_database" ||
    /awaiting_club|waiting_list|club_auction|club_database/.test(path)
  ) {
    return "club";
  }
  return null;
}

/** Which draft timer labels to show — page-specific so MGDB/GPDB never share the wrong auction. */
export function getDraftCountdownKind() {
  const hint = pageDraftKindHint();
  if (hint) return hint;

  if (clubAuctionEnabled && !draftEnabled && !managerDraftEnabled) return "club";
  if (managerDraftEnabled && !draftEnabled && !clubAuctionEnabled) return "manager";
  if (draftEnabled && !managerDraftEnabled && !clubAuctionEnabled) return "player";

    if (managerDraftBiddingOpen === true && playerDraftBiddingOpen !== true) {
      return "manager";
    }
    if (playerDraftBiddingOpen === true && managerDraftBiddingOpen !== true) {
      return "player";
    }
  if (clubAuctionBiddingOpen === true) return "club";

  if (managerDraftEnabled) return "manager";
  if (draftEnabled) return "player";
  if (clubAuctionEnabled) return "club";
  return "player";
}

function getPageDraftCountdownKind() {
  return getDraftCountdownKind();
}

function draftCountdownEndedSubline(kind) {
  if (kind === "club") {
    const finish = getDraftRandomFinishRevealed("club");
    if (finish) {
      const { subline } = formatDraftConclusionLines(new Date(finish), "club");
      return `${subline}\nWinners assign when the transfer engine runs (scheduled in Supabase, about every 5 minutes).`;
    }
    return "Club auction finished. Exact random finish time appears once the secret window closes. Winners assign via transfer engine or Admin → Settle club auctions.";
  }
  if (kind === "manager") {
    return "Manager draft finished. Other auction types use their own clocks.";
  }
  return "Previous player draft window finished. Admin → Transfer management to schedule the next player draft.";
}

function getPageDraftCountdownTick(nowUK, start, options) {
  const kind = syncActiveDraftClockFromKind();
  const clockStart = start || draftStart;
  if (kind === "club") {
    return getClubAuctionCountdownTick(nowUK, clockStart, options);
  }
  if (kind === "manager") {
    return getManagerDraftCountdownTick(nowUK, clockStart, options);
  }
  return getDraftCountdownTick(nowUK, clockStart, options);
}

export function isDraftAuctionEnded(nowUK, draftAuctionStartTime) {
  return isDraftAuctionEndedWithOptions(
    nowUK,
    draftAuctionStartTime,
    draftEnginePhaseOptions()
  );
}

// ------------------------------------------------------------
// UK TIME HELPERS (THE ONLY VERSION USED ANYWHERE)
// ------------------------------------------------------------
/** True current instant — use for countdowns and comparisons with ISO timestamps from Supabase. */
export function getUKNow() {
  return new Date();
}

/** UK wall-clock parts for calendar rules (credits window, etc.). */
export function getUKWallClockParts(at = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: false,
  });

  const parts = fmt.formatToParts(at);
  const map = {};
  parts.forEach((p) => {
    if (p.type && p.value) map[p.type] = p.value;
  });

  return {
    year: Number(map.year),
    month: Number(map.month) - 1,
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/** Build a real instant for a UK local date/time (DST-safe). */
export function ukLocalToInstant(year, monthIndex, day, hour = 0, minute = 0, second = 0) {
  const guess = new Date(Date.UTC(year, monthIndex, day, hour, minute, second));
  const p = getUKWallClockParts(guess);
  const delta =
    Date.UTC(year, monthIndex, day, hour, minute, second) -
    Date.UTC(p.year, p.month, p.day, p.hour, p.minute, p.second);
  return new Date(guess.getTime() + delta);
}

export function makeUKDate(y, m, d, hh = 0, mm = 0, ss = 0) {
  return new Date(Date.UTC(y, m, d, hh, mm, ss));
}

export function isValidDate(d) {
  return d instanceof Date && !isNaN(d.getTime());
}

function pickSecretFinishFromTimeline(timeline) {
  if (!timeline) return null;
  const maxOffsetSec = 9 * 60 + 58;
  const offsetSec = Math.floor(Math.random() * (maxOffsetSec + 1));
  return new Date(timeline.randomStart.getTime() + offsetSec * 1000);
}

/** True at/after 19:00:01 UK — next nominal Day-1 open is tomorrow 19:00. */
export function isPastNominalDraftStartUk(at = getUKNow()) {
  const uk = getUKWallClockParts(at);
  return uk.hour > 19 || (uk.hour === 19 && (uk.minute > 0 || uk.second > 0));
}

/**
 * Next nominal Day-1 19:00 UK + secret Day-2 finish (18:50–18:59:58 UK window).
 * After 19:00 UK this rolls to tomorrow — use computeLateDraftStartNow() instead
 * when you need bidding to open tonight.
 */
export function computeNextDraftTimesFromNow() {
  const uk = getUKWallClockParts(getUKNow());
  const startDay = isPastNominalDraftStartUk() ? uk.day + 1 : uk.day;
  const start = ukLocalToInstant(uk.year, uk.month, startDay, 19, 0, 0);
  const timeline = getDraftTimelineFromStart(start);
  const finish = pickSecretFinishFromTimeline(timeline);
  if (!timeline || !finish) {
    return { draftStartISO: null, randomFinishISO: null };
  }

  return {
    draftStartISO: start.toISOString(),
    randomFinishISO: finish.toISOString(),
  };
}

/**
 * Late / salvage start — same rules as a normal manager/club draft window:
 *   Day-1 anchor = today's 19:00 UK (if that time has already passed)
 *   Day-2 secret finish = Day-1 + 23h50m + random 0–9m58s  (18:50–18:59:58 UK window)
 * Bidding is already open because start is in the past (tonight's 19:00).
 *
 * If it is still before today's 19:00 UK: start = now (immediate), finish still
 * from tonight's 19:00 Day-1 so Day-2 lands at the usual tomorrow evening window.
 */
export function computeLateDraftStartNow() {
  const now = getUKNow();
  const uk = getUKWallClockParts(now);
  const day1Tonight = ukLocalToInstant(uk.year, uk.month, uk.day, 19, 0, 0);
  const timeline = getDraftTimelineFromStart(day1Tonight);
  const finish = pickSecretFinishFromTimeline(timeline);
  if (!timeline || !finish) {
    return { draftStartISO: null, randomFinishISO: null };
  }

  // After (or at) tonight's 19:00 → exact normal Day-1 = 19:00 UK (live now)
  if (now.getTime() >= day1Tonight.getTime()) {
    return {
      draftStartISO: day1Tonight.toISOString(),
      randomFinishISO: finish.toISOString(),
    };
  }

  // Before 19:00 → open immediately, keep the usual Day-2 finish from tonight's 19:00
  return {
    draftStartISO: new Date(now.getTime() - 5000).toISOString(),
    randomFinishISO: finish.toISOString(),
  };
}

/**
 * Standard transfer list end: at least 24h from start, or next 19:00 UK — whichever is later.
 * Used for squad listings, Transfer Centre list/extend, and accepted direct offers.
 */
export function computeStandardListingEndTime(fromInstant = new Date()) {
  const minEndInstant = new Date(fromInstant.getTime() + 24 * 60 * 60 * 1000);

  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: false,
  });

  const parts = fmt.formatToParts(minEndInstant);
  const map = {};
  parts.forEach((p) => {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  });

  let endDay = map.day;
  if (
    map.hour > 19 ||
    (map.hour === 19 && (map.minute > 0 || map.second > 0))
  ) {
    endDay += 1;
  }

  const next19Uk = ukLocalToInstant(map.year, map.month - 1, endDay, 19, 0, 0);

  return minEndInstant.getTime() > next19Uk.getTime() ? minEndInstant : next19Uk;
}

/**
 * This January window only. From 19:00 UK on Wed 2 Dec 2026 until the
 * window is closed (safety end 19:00 UK Wed 10 Dec). New transfer-market
 * listings and direct bids are refused. Rooms already running stay up.
 */
const TRANSFER_LISTING_CUTOFF_FROM = ukLocalToInstant(2026, 11, 2, 19, 0, 0);
const TRANSFER_LISTING_CUTOFF_UNTIL = ukLocalToInstant(2026, 11, 10, 19, 0, 0);

export const TRANSFER_LISTING_CUTOFF_MESSAGE =
  "New transfer listings and direct bids closed at 7pm Wednesday. Auctions already on the market still finish at 7pm Thursday.";

export function transferNewListingCutoffActive(now = new Date(), windowOpen = true) {
  if (windowOpen === false) return false;
  const t = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return (
    t >= TRANSFER_LISTING_CUTOFF_FROM.getTime() &&
    t < TRANSFER_LISTING_CUTOFF_UNTIL.getTime()
  );
}

// ------------------------------------------------------------
// PHASE ENGINE — THE HEART OF THE SYSTEM
// ------------------------------------------------------------
export function getDraftPhase() {
  if (!draftEnabled || !isValidDate(draftStart)) {
    return "disabled";
  }

  return getDraftPhaseFromStart(new Date(), draftStart);
}

// ------------------------------------------------------------
// CENTRAL BIDDING ELIGIBILITY
// ------------------------------------------------------------
export async function canClubBid(clubShort, playerId) {
  const phase = getDraftPhase();
  if (phase === "disabled" || phase === "before_start" || phase === "ended") {
    return { ok: false, reason: "Draft not active" };
  }

  const now = getUKNow();

  const winStart = draftStart ? draftStart.toISOString() : null;
  const winEnd = (draftPublicEnd || draftCutoff)?.toISOString?.() ?? null;

  let query = supabase
    .from("Player_Transfer_Bids")
    .select("bidder_club_id, is_first_draft_bid, is_draft_join, draft_join_consumed, bid_time")
    .eq("is_direct", true)
    .is("seller_club_id", null)
    .order("bid_time", { ascending: true });

  if (winStart) query = query.gte("bid_time", winStart);
  if (winEnd) query = query.lt("bid_time", winEnd);

  const key = String(playerId ?? "").trim();
  const num = Number(key);
  if (Number.isFinite(num)) {
    query = query.or(`direct_bid_id.eq.${key},direct_bid_id.eq.${num}`);
  } else {
    query = query.eq("direct_bid_id", key);
  }

  const { data: bids } = await query;

  const hasBids = bids && bids.length > 0;
  const firstBidder = hasBids ? bids[0].bidder_club_id : null;

  // NEW AUCTIONS LOCK AT CUTOFF
  if (!hasBids && now >= draftCutoff) {
    return { ok: false, reason: "New auctions locked after cutoff" };
  }

  if (phase === "ended") {
    return { ok: false, reason: "Draft ended" };
  }

  // FIRST BIDDER ALWAYS ALLOWED during active phases
  if (clubShort === firstBidder) {
    return { ok: true, reason: "First bidder" };
  }

  // JOINERS
  if (hasBids) {
    const priorJoin = bids.some(
      b => b.bidder_club_id === clubShort && b.is_draft_join
    );
    if (priorJoin) {
      return { ok: true, reason: "Already joined" };
    }

    const credits = await getCredits(clubShort);
    if (credits <= 0) {
      return { ok: false, reason: "No credits" };
    }

    return { ok: true, reason: "Has credits" };
  }

  return { ok: false, reason: "Unknown state" };
}

// ------------------------------------------------------------
// CENTRAL CREDITS ENGINE
// ------------------------------------------------------------
export async function getCredits(clubShort) {
  const uk = getUKWallClockParts();
  const noon = ukLocalToInstant(uk.year, uk.month, uk.day, 12, 0, 0);
  const yest = getUKWallClockParts(new Date(noon.getTime() - 24 * 60 * 60 * 1000));
  const winStart = ukLocalToInstant(yest.year, yest.month, yest.day, 19, 0, 0);

  const winEnd = draftCutoff; // 18:00 UK day 2 from draft timeline

  // First bids
  const { data: firsts } = await supabase
    .from("Player_Transfer_Bids")
    .select("direct_bid_id")
    .eq("bidder_club_id", clubShort)
    .eq("is_first_draft_bid", true)
    .gte("bid_time", winStart.toISOString())
    .lt("bid_time", winEnd.toISOString());

  const firstCount = firsts ? firsts.length : 0;

  // Join fees consumed
  const { data: joins } = await supabase
    .from("Player_Transfer_Bids")
    .select("direct_bid_id")
    .eq("bidder_club_id", clubShort)
    .eq("is_draft_join", true)
    .eq("draft_join_consumed", true)
    .gte("bid_time", winStart.toISOString())
    .lt("bid_time", (draftPublicEnd || draftCutoff || winEnd).toISOString());

  const joinCount = joins ? new Set(joins.map(j => j.direct_bid_id)).size : 0;

  return (firstCount * 2) - joinCount;
}

// ------------------------------------------------------------
// COUNTDOWN ENGINE (USED BY ALL PAGES)
// ------------------------------------------------------------
function formatMs(ms) {
  return formatDurationMs(ms);
}

function msUntil(target) {
  if (!isValidDate(target)) return 0;
  return target.getTime() - Date.now();
}

export async function refreshDraftBiddingOpen() {
  if (!draftEnabled && !managerDraftEnabled && !clubAuctionEnabled) {
    draftBiddingOpen = false;
    playerDraftBiddingOpen = false;
    managerDraftBiddingOpen = false;
    clubAuctionBiddingOpen = false;
    draftRandomLockedMs = null;
    draftRandomFinishRevealed = null;
    refreshNavAuctionIndicators();
    return;
  }
  const wasOpen = draftBiddingOpen === true;
  let data = null;
  const selectAttempts = [
    "draft_bidding_open, manager_draft_bidding_open, club_auction_bidding_open, draft_random_finish_revealed",
    "draft_bidding_open, manager_draft_bidding_open, draft_random_finish_revealed",
    "draft_bidding_open, manager_draft_bidding_open",
    "draft_bidding_open, draft_random_finish_revealed",
    "draft_bidding_open",
  ];
  for (const select of selectAttempts) {
    const { data: row, error } = await queryGlobalSettingsPublic(select);
    if (!error) {
      data = row;
      break;
    }
    if (select === selectAttempts[selectAttempts.length - 1]) {
      console.warn(
        "refreshDraftBiddingOpen failed — run repair_global_settings_public.sql",
        error
      );
      return;
    }
  }

  applyDraftBiddingOpenFromSettings(data);
  applyDraftRandomFinishRevealed(data);
  const nowOpen = draftBiddingOpen;

  if (wasOpen && nowOpen === false) {
    ensureDraftRandomWindowFrozen();
  }
  if (nowOpen === true) {
    draftRandomLockedMs = null;
    draftRandomFinishRevealed = null;
  } else if (!draftRandomFinishRevealed) {
    draftRandomLockedMs = null;
  }
  refreshNavAuctionIndicators();
}

const DRAFT_BIDDING_OPEN_POLL_MS = 30000;
let __lastCountdownBiddingRefreshMs = 0;

export function startDraftCountdown(onTick) {
  stopDraftCountdown();
  __lastCountdownBiddingRefreshMs = 0;

  const tick = async () => {
    const nowMs = Date.now();
    syncActiveDraftClockFromKind();
    if (
      isDraftCountdownActive() &&
      nowMs - __lastCountdownBiddingRefreshMs >= DRAFT_BIDDING_OPEN_POLL_MS
    ) {
      __lastCountdownBiddingRefreshMs = nowMs;
      await refreshDraftBiddingOpen();
      syncActiveDraftClockFromKind();
    }
    const tickData = getPageDraftCountdownTick(
      getUKNow(),
      draftStart,
      draftCountdownUiOptions()
    );
    if (onTick) onTick(tickData);
  };

  void tick();
  __draftCountdownInterval = setInterval(() => {
    void tick();
  }, 1000);
}

function ensureDraftLocalStartEl(countdownEl) {
  let localEl = document.getElementById("draftLocalStart");
  if (localEl || !countdownEl?.parentElement) return localEl;

  localEl = document.createElement("div");
  localEl.id = "draftLocalStart";
  localEl.style.fontSize = "12px";
  localEl.style.color = "#ccc";
  localEl.style.marginTop = "4px";
  localEl.style.whiteSpace = "pre-line";
  localEl.style.lineHeight = "1.4";
  countdownEl.parentElement.appendChild(localEl);
  return localEl;
}

/** Updates #draftCountdown / #draftLocalStart when present (dashboard, GPDB, draft auction). */
export function wireDraftCountdownUI() {
  const el = document.getElementById("draftCountdown");
  const container = document.getElementById("draftCountdownContainer");
  if (!el) return;

  const localEl = ensureDraftLocalStartEl(el);
  const compactCountdown = () =>
    document.body.classList.contains("page-dashboard") &&
    window.matchMedia("(max-width: 900px)").matches;

  if (!isDraftCountdownActive()) {
    if (container) container.style.display = "none";
    stopDraftCountdown();
    return;
  }

  if (container) container.style.display = "";

  startDraftCountdown((tick) => {
    const { phase, ms, label, target, countUp, frozen, finishInstant } = tick;
    const kind = getPageDraftCountdownKind();
    const compact = compactCountdown();
    const revealedFinish = resolveRevealedFinishInstant(finishInstant);
    if (phase === "ended") {
      if (isValidInstant(revealedFinish)) {
        const { duration, subline } = formatDraftConclusionLines(
          revealedFinish,
          kind,
          { compact }
        );
        el.textContent = duration;
        if (localEl) {
          localEl.textContent = compact ? "" : subline;
          localEl.hidden = compact;
        }
      } else {
        el.textContent = prefixDraftCountdownDuration(label, kind, { compact });
        if (localEl) {
          localEl.textContent = compact ? "" : draftCountdownEndedSubline(kind);
          localEl.hidden = compact;
        }
      }
      return;
    }

    const { duration, subline } = formatLiveCountdownLines(label, ms, target, {
      countUp,
      frozen,
      finishInstant: revealedFinish,
    });
    el.textContent = prefixDraftCountdownDuration(duration, kind, { compact });
    if (localEl) {
      const line =
        subline || (!frozen && target ? formatTargetTimesSubline(target) : "");
      localEl.textContent = compact ? "" : line;
      localEl.hidden = compact;
    }
  });
}

export function stopDraftCountdown() {
  if (__draftCountdownInterval) {
    clearInterval(__draftCountdownInterval);
    __draftCountdownInterval = null;
  }
}

// ------------------------------------------------------------
// LOAD GLOBAL SETTINGS (THE ONLY PLACE THAT DOES THIS)
// ------------------------------------------------------------
function globalSettingsErrorMessage(error) {
  if (!error) return "";
  return String(error.message || error.details || error || "");
}

function isGlobalSettingsConnectivityError(error) {
  const msg = globalSettingsErrorMessage(error).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("timed out") ||
    msg.includes("522")
  );
}

function isGlobalSettingsSchemaColumnError(error) {
  const msg = globalSettingsErrorMessage(error).toLowerCase();
  return (
    msg.includes("column") &&
    (msg.includes("does not exist") || msg.includes("schema cache"))
  );
}

async function queryGlobalSettingsPublic(select, timeoutMs = 12000) {
  const run = () =>
    supabase.from("global_settings_public").select(select).eq("id", 1).single();

  let result;
  try {
    result = await Promise.race([
      run(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("global_settings_public request timed out")), timeoutMs)
      ),
    ]);
  } catch (err) {
    return { data: null, error: err };
  }

  const { data, error } = result;
  if (error) return { data: null, error };
  return { data, error: null };
}

function applyDraftBiddingOpenFromSettings(data) {
  if (!data) return;

  if ("draft_auction_enabled" in data) {
    draftEnabled = data.draft_auction_enabled === true;
  }
  if ("manager_draft_auction_enabled" in data) {
    managerDraftEnabled = data.manager_draft_auction_enabled === true;
  }
  if ("club_auction_enabled" in data) {
    clubAuctionEnabled = data.club_auction_enabled === true;
  }
  if ("draft_bidding_open" in data) {
    playerDraftBiddingOpen = data.draft_bidding_open === true;
  }
  if ("manager_draft_bidding_open" in data) {
    managerDraftBiddingOpen = data.manager_draft_bidding_open === true;
  }
  if ("club_auction_bidding_open" in data) {
    clubAuctionBiddingOpen = data.club_auction_bidding_open === true;
  }

  recomputeCombinedDraftBiddingOpen();
}

export async function loadGlobalSettings() {
  let data = null;
  const selects = [
    "transfer_window_open, draft_auction_enabled, manager_draft_auction_enabled, club_auction_enabled, draft_auction_start_time, manager_draft_auction_start_time, club_auction_start_time, draft_bidding_open, manager_draft_bidding_open, club_auction_bidding_open, draft_random_finish_revealed, manager_draft_random_finish_revealed, club_auction_random_finish_revealed",
    "transfer_window_open, draft_auction_enabled, manager_draft_auction_enabled, club_auction_enabled, draft_auction_start_time, draft_bidding_open, manager_draft_bidding_open, club_auction_bidding_open, draft_random_finish_revealed",
    "transfer_window_open, draft_auction_enabled, manager_draft_auction_enabled, draft_auction_start_time, draft_bidding_open, manager_draft_bidding_open, draft_random_finish_revealed",
    "transfer_window_open, draft_auction_enabled, manager_draft_auction_enabled, draft_auction_start_time, draft_bidding_open, manager_draft_bidding_open",
    "transfer_window_open, draft_auction_enabled, draft_auction_start_time, draft_bidding_open",
    "transfer_window_open, draft_auction_enabled, draft_auction_start_time",
  ];

  for (let i = 0; i < selects.length; i++) {
    const { data: row, error } = await queryGlobalSettingsPublic(selects[i]);
    if (!error) {
      data = row;
      break;
    }
    if (isGlobalSettingsConnectivityError(error)) {
      console.error("loadGlobalSettings: backend unreachable", error);
      break;
    }
    if (i === selects.length - 1) {
      console.error("loadGlobalSettings:", error);
    } else if (i === 0 && isGlobalSettingsSchemaColumnError(error)) {
      console.warn(
        "loadGlobalSettings: per-type schedule columns missing — run patches/draft_schedules_per_type.sql",
        error
      );
    }
  }

  applyDraftBiddingOpenFromSettings(data);

  const parseStart = (raw) => {
    const d = new Date(raw);
    return isValidDate(d) ? new Date(d) : null;
  };

  playerDraftStart = parseStart(data?.draft_auction_start_time);
  managerDraftStart = parseStart(
    data?.manager_draft_auction_start_time ?? data?.draft_auction_start_time
  );
  // Only inherit the player draft start when club auction is actually enabled.
  clubDraftStart = parseStart(
    data?.club_auction_start_time ??
      (clubAuctionEnabled ? data?.draft_auction_start_time : null)
  );

  applyDraftRandomFinishRevealed(data);
  syncActiveDraftClockFromKind();

  return {
    draftEnabled,
    managerDraftEnabled,
    clubAuctionEnabled,
    draftStart,
    playerDraftStart,
    managerDraftStart,
    clubDraftStart,
    draftCutoff,
    draftRandomStart,
    draftPublicEnd,
    draftBiddingOpen,
    transferWindowOpen: data?.transfer_window_open === true,
  };
}

// ------------------------------------------------------------
// NAV — owner club (inbox badge)
// ------------------------------------------------------------
function clubBadgeSrc(shortName) {
  const code = String(shortName ?? "").trim();
  if (!code) return null;
  return `images/club_badges/${code}.png`;
}

function renderNavOwnerClubBadge(ownerClub) {
  if (!ownerClub?.short) return "";
  const src = clubBadgeSrc(ownerClub.short);
  if (!src) return "";
  const title = escapeNavAttr(ownerClub.name || ownerClub.short);
  return (
    `<a href="club_details.html" class="nav-owner-club" title="${title}" aria-label="${title}">` +
    `<img class="nav-owner-club-badge" src="${escapeNavAttr(src)}" alt="" loading="lazy" ` +
    `onerror="this.parentElement.style.display='none'">` +
    `</a>`
  );
}

function renderNavDashboardHomeLink(ownerClub, homeHref, dashActive) {
  const active = dashActive ? " active" : "";
  const isMemberHome =
    String(homeHref || "").toLowerCase().includes("waiting_list") ||
    String(homeHref || "").toLowerCase().includes("member_home");
  const label = isMemberHome ? "Home" : "Dashboard";
  const title = escapeNavAttr(
    isMemberHome
      ? "Waiting list home"
      : ownerClub?.name
        ? `${ownerClub.name} — Dashboard`
        : "Dashboard"
  );
  let badgeHtml = "";
  if (ownerClub?.short) {
    const src = clubBadgeSrc(ownerClub.short);
    if (src) {
      badgeHtml =
        `<img class="nav-dashboard-home-badge" src="${escapeNavAttr(src)}" alt="" loading="lazy" ` +
        `onerror="this.style.display='none'">`;
    }
  }
  return (
    `<a href="${homeHref}" class="nav-shortcut nav-dashboard-home${active}" title="${title}" aria-label="${title}">` +
    badgeHtml +
    `<span class="nav-dashboard-home-label">${label}</span>` +
    `</a>`
  );
}

function renderNavInboxLink(inboxActive, unread) {
  return (
    `<a href="inbox.html" class="nav-shortcut nav-inbox${
      inboxActive ? " active" : ""
    }${unread > 0 ? " has-unread" : ""}" title="Inbox" aria-label="Inbox${
      unread > 0 ? `, ${unread} unread` : ""
    }">` +
    `<span class="nav-inbox-icon" aria-hidden="true">📥</span>` +
    (unread > 0
      ? `<span class="nav-inbox-badge">${unread > 99 ? "99+" : unread}</span>`
      : "") +
    `</a>`
  );
}

function renderNavStaffAlertsLink(active, unread) {
  const n = Number(unread) || 0;
  return (
    `<a href="admin_staff_hub.html#alerts" class="nav-shortcut nav-staff-alerts${
      active ? " active" : ""
    }${n > 0 ? " has-unread" : ""}" title="Staff alerts" aria-label="Staff alerts${
      n > 0 ? `, ${n} unread` : ""
    }">` +
    `<span class="nav-staff-alerts-mark" aria-hidden="true">⚠</span>` +
    (n > 0
      ? `<span class="nav-inbox-badge">${n > 99 ? "99+" : n}</span>`
      : "") +
    `</a>`
  );
}

async function countStaffAlertsUnread() {
  try {
    const { data, error } = await supabase.rpc("gpsl_staff_alerts_unread_count");
    if (error) {
      console.warn("gpsl_staff_alerts_unread_count:", error.message);
      return 0;
    }
    return Number(data) || 0;
  } catch (err) {
    console.warn("staff alerts unread:", err);
    return 0;
  }
}

function renderNavMonthBlock(navMonthLabel, navMonthTitle, calendarStatus, calMod) {
  if (!navMonthLabel) return "";
  const isPre = calMod?.isPreSeasonPhase?.(calendarStatus) ?? false;
  const isSummer = navMonthLabel === "Summer Break";
  return (
    `<div class="gpsl-nav-month${isPre ? " gpsl-nav-month-pre" : ""}${
      isSummer ? " gpsl-nav-month-summer" : ""
    }" title="${escapeNavAttr(navMonthTitle)}">` +
    `<span class="gpsl-nav-month-kicker">GPSL</span>` +
    `<span class="gpsl-nav-month-value">${escapeNavHtml(navMonthLabel)}</span>` +
    `</div>`
  );
}

async function getOwnerClub(userFromCaller = null) {
  const user = userFromCaller || (await getAuthUserFast());
  if (!user) return null;

  let club;
  try {
    const { data } = await withRequestTimeout(
      supabase
        .from("Clubs")
        .select("ShortName, Club")
        .eq("owner_id", user.id)
        .maybeSingle(),
      8000,
      "Clubs lookup"
    );
    club = data;
  } catch (err) {
    console.warn("getOwnerClub:", err);
    return null;
  }

  if (!club?.ShortName) return null;
  const short = club.ShortName.trim();
  return {
    short,
    name: (club.Club || short).trim(),
  };
}

async function getOwnerClubShort(userFromCaller = null) {
  const club = await getOwnerClub(userFromCaller);
  return club?.short || null;
}

/** Single shared Club Wire module instance (nav badge + dashboard card share one poll). */
export function loadClubWire() {
  return import("./club_wire.js?v=20261202-direct-offer");
}

/** Update nav inbox badge after mark-read (no full nav rebuild). */
export async function refreshInboxNavBadge() {
  const link = document.querySelector("a.nav-inbox");
  if (!link) return;

  try {
    const clubShort = await getOwnerClubShort();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const unread =
      clubShort || user?.id
        ? await countUnreadInbox(supabase, clubShort, user?.id ?? null)
        : 0;

    link.classList.toggle("has-unread", unread > 0);
    link.setAttribute(
      "aria-label",
      unread > 0 ? `Inbox, ${unread} unread` : "Inbox"
    );

    let badge = link.querySelector(".nav-inbox-badge");
    if (unread > 0) {
      const label = unread > 99 ? "99+" : String(unread);
      if (badge) {
        badge.textContent = label;
      } else {
        badge = document.createElement("span");
        badge.className = "nav-inbox-badge";
        badge.textContent = label;
        link.appendChild(badge);
      }
    } else if (badge) {
      badge.remove();
    }
  } catch (err) {
    console.warn("refreshInboxNavBadge:", err);
  }
}

/** Matchday checklist "your move" count on the Match Day nav link + its group. */
export async function refreshMatchdayNavBadge() {
  const nav = document.getElementById("nav");
  if (!nav) return;
  let count = 0;
  try {
    const { data, error } = await supabase.rpc("matchday_checklist_count");
    if (!error) count = Number(data) || 0;
  } catch {
    count = 0;
  }
  const label = count > 99 ? "99+" : String(count);
  const title = `${count} matchday item${count === 1 ? "" : "s"} need you`;
  nav.querySelectorAll(".nav-mc-badge").forEach((el) => el.remove());
  if (count <= 0) return;
  nav.querySelectorAll('a[href^="matchday.html"]').forEach((link) => {
    const badge = document.createElement("span");
    badge.className = "nav-group-staff-badge nav-mc-badge";
    badge.title = title;
    badge.textContent = label;
    link.appendChild(badge);
    const summary = link.closest("[data-nav-group]")?.querySelector(".nav-group-summary");
    if (summary && !summary.querySelector(".nav-mc-badge")) {
      const groupBadge = badge.cloneNode(true);
      summary.appendChild(groupBadge);
    }
  });
}

async function refreshSpecialAuctionNavLive() {
  try {
    const { fetchSpecialAuctionNavState, isSpecialAuctionLive } = await import(
      `./special_auction.js?v=${GLOBAL_JS_VERSION}`
    );
    const state = await fetchSpecialAuctionNavState(supabase);
    specialAuctionNavVisible = state.visible;
    specialAuctionNavLive = state.live || isSpecialAuctionLive(state.auction);
  } catch (err) {
    console.warn("refreshSpecialAuctionNavLive:", err);
    specialAuctionNavVisible = false;
    specialAuctionNavLive = false;
  }
}

const EXPIRING_NAV_CACHE_KEY = "gpsl_expiring_market_live_v1";
const EXPIRING_NAV_CACHE_MS = 5 * 60_000;

/** Contested final-year market — Active badge when any players are listed. */
async function refreshExpiringContractNavLive() {
  try {
    // The full market RPC is heavy; the badge only needs yes/no — share across pages for 5 min
    try {
      const cached = JSON.parse(sessionStorage.getItem(EXPIRING_NAV_CACHE_KEY) || "null");
      if (cached && Date.now() - cached.at < EXPIRING_NAV_CACHE_MS) {
        expiringContractMarketLive = cached.live === true;
        return;
      }
    } catch {
      /* ignore bad cache */
    }
    const { data, error } = await supabase.rpc("list_expiring_contract_market");
    if (error) {
      // Schema not applied yet — fail quiet
      expiringContractMarketLive = false;
      return;
    }
    expiringContractMarketLive = Array.isArray(data) && data.length > 0;
    try {
      sessionStorage.setItem(
        EXPIRING_NAV_CACHE_KEY,
        JSON.stringify({ at: Date.now(), live: expiringContractMarketLive })
      );
    } catch {
      /* storage full / private mode */
    }
  } catch (err) {
    console.warn("refreshExpiringContractNavLive:", err);
    expiringContractMarketLive = false;
  }
}

/** Legacy inline navs (draftauction.html, etc.) */
export async function specialAuctionNavLinkHtml() {
  const path = window.location.pathname.toLowerCase();
  if (path.includes("special_auction")) return "";

  await refreshSpecialAuctionNavLive();
  if (!specialAuctionNavVisible) return "";
  return `<a id="nav-special-auction" href="special_auction.html" class="button">Special Auction</a>`;
}

/** Load nav layout CSS on every page (many HTML files never linked dashboard.css). */
function ensureNavStyles() {
  /* Inline wins over stale cached dashboard.css?v=… (phones were stuck on vertical menus). */
  if (!document.getElementById("gpsl-nav-horizontal-fix")) {
    const style = document.createElement("style");
    style.id = "gpsl-nav-horizontal-fix";
    style.textContent = `
#nav .gpsl-nav-row-menus{
  display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;
  align-items:stretch!important;overflow:visible!important;
}
#nav .gpsl-nav-groups{
  display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;
  align-items:stretch!important;width:auto!important;min-width:0!important;flex:1 1 auto!important;
  overflow:visible!important;
}
#nav .nav-group{position:relative;flex:0 0 auto!important;width:auto!important;max-width:none!important;}
#nav .nav-group-summary{width:auto!important;white-space:nowrap;}
#nav .gpsl-nav-row-status{
  display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;
  align-items:stretch!important;width:100%!important;
}
#nav .gpsl-nav-status-left{flex:1 1 auto!important;min-width:0!important;}
#nav .gpsl-nav-actions-primary{
  display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;
  flex:0 0 auto!important;width:auto!important;margin-left:auto!important;
  position:relative;z-index:2;background:#1a1a1a;
}
#nav .nav-dropdown{position:absolute!important;top:100%!important;left:0!important;z-index:1200!important;}
#nav .nav-group.open .nav-dropdown{display:flex!important;flex-direction:column!important;}
@media (max-width:1400px){
  #nav .nav-natter-label,#nav .nav-chat-label,#nav .nav-season-calendar-label,
  #nav .nav-dashboard-home-label,#nav .nav-gpsl-sport-label,
  #nav .nav-fantasy-label{display:none!important;}
}
@media (max-width:1280px){
  #nav .gpsl-nav-groups{overflow-x:auto!important;overflow-y:visible!important;}
  #nav .gpsl-nav-groups:has(.nav-group.open){overflow:visible!important;}
  #nav .gpsl-nav-row-status{flex-wrap:wrap!important;}
  #nav .gpsl-nav-status-left{flex:1 1 100%!important;width:100%!important;}
  #nav .gpsl-nav-actions-primary{
    flex:1 1 100%!important;width:100%!important;max-width:100%!important;margin-left:0!important;
    justify-content:center!important;border-left:none!important;border-top:1px solid #333!important;
  }
}
@media (max-width:720px) and (orientation:portrait){
  #nav .gpsl-nav-row-menus{display:none!important;}
  #nav .gpsl-nav-status-left{display:none!important;}
  #nav .gpsl-portrait-menu-link{display:inline-flex!important;}
  #nav .gpsl-nav-actions-primary{
    flex:1 1 auto!important;width:100%!important;max-width:100%!important;margin-left:0!important;
    justify-content:flex-start!important;border:none!important;border-top:none!important;
  }
}
`.replace(/\s+/g, " ").trim();
    document.head.appendChild(style);
  }
  if (!document.getElementById("gpsl-nav-styles")) {
    const link = document.createElement("link");
    link.id = "gpsl-nav-styles";
    link.rel = "stylesheet";
    try {
      link.href = new URL(`dashboard.css?v=${GLOBAL_JS_VERSION}`, import.meta.url).href;
    } catch {
      link.href = `dashboard.css?v=${GLOBAL_JS_VERSION}`;
    }
    document.head.appendChild(link);
  }
  if (!document.getElementById("gpsl-nav-force-horizontal")) {
    const force = document.createElement("link");
    force.id = "gpsl-nav-force-horizontal";
    force.rel = "stylesheet";
    try {
      force.href = new URL(
        `nav_force_horizontal.css?v=${GLOBAL_JS_VERSION}`,
        import.meta.url
      ).href;
    } catch {
      force.href = `nav_force_horizontal.css?v=${GLOBAL_JS_VERSION}`;
    }
    document.head.appendChild(force);
  }
  if (!document.getElementById("gpsl-nav-mobile-portrait")) {
    const portrait = document.createElement("link");
    portrait.id = "gpsl-nav-mobile-portrait";
    portrait.rel = "stylesheet";
    try {
      portrait.href = new URL(
        `nav_mobile_portrait.css?v=${GLOBAL_JS_VERSION}`,
        import.meta.url
      ).href;
    } catch {
      portrait.href = `nav_mobile_portrait.css?v=${GLOBAL_JS_VERSION}`;
    }
    document.head.appendChild(portrait);
  }
  if (!document.getElementById("gpsl-sport-styles")) {
    const sport = document.createElement("link");
    sport.id = "gpsl-sport-styles";
    sport.rel = "stylesheet";
    try {
      sport.href = new URL(`gpsl_sport.css?v=20261128-headline-case`, import.meta.url).href;
    } catch {
      sport.href = `gpsl_sport.css?v=20261128-headline-case`;
    }
    document.head.appendChild(sport);
  }
}

function escapeNavHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeNavAttr(s) {
  return escapeNavHtml(s).replace(/"/g, "&quot;");
}

/** Flat links, or collapsible sub-groups when items use `{ heading: true }`. */
function navAuctionActiveBadgeHtml(kind, visible = isNavAuctionActive(kind)) {
  if (!kind) return "";
  const hidden = visible ? "" : " is-hidden";
  const title =
    kind === "expiring"
      ? "Contested expiring-contract market has players"
      : "Bidding is open";
  return `<span class="nav-auction-active${hidden}" title="${title}" aria-hidden="${visible ? "false" : "true"}">Active</span>`;
}

const NAV_MENU_ICON_FILES = {
  boardroom: { src: "images/nav/boardroom.svg", title: "Boardroom" },
  club_details: { src: "images/nav/club_details.svg", title: "Club Details" },
  owner_details: { src: "images/nav/owner_details.svg", title: "Owner Details" },
  finances: { src: "images/nav/finances.svg", title: "Club Finances" },
  building_society: {
    src: "images/nav/building_society.svg",
    title: "GPSL Building Society",
  },
  club_history: { src: "images/nav/club_history.svg", title: "Club History" },
  stadium: { src: "images/nav/stadium.svg", title: "Stadium" },
  challenges: { src: "images/nav/challenges.svg", title: "Challenges" },
  matchday: { src: "images/nav/matchday.svg", title: "Match Day" },
  fixtures: { src: "images/nav/fixtures.svg", title: "Fixtures" },
  friendlies: { src: "images/nav/friendlies.svg", title: "Friendlies" },
  nation_select: {
    src: "images/nav/nation_select.svg",
    title: "Nation selection",
  },
  nation_player_pool: {
    src: "images/nav/nation_player_pool.svg",
    title: "Nation player pool",
  },
  transfer_center: {
    src: "images/nav/transfer_center.svg",
    title: "Transfer Centre",
  },
  scouting_targets: {
    src: "images/nav/scouting_targets.svg",
    title: "Scouting Targets",
  },
  scouting_board: {
    src: "images/nav/scouting_board.svg",
    title: "Scouting board",
  },
  clubs: { src: "images/nav/clubs.svg", title: "Clubs" },
  tables: { src: "images/nav/tables.svg", title: "Tables" },
  playoffs: { src: "images/nav/playoffs.svg", title: "Playoffs" },
  stats: { src: "images/nav/stats.svg", title: "Stats" },
  injuries: { src: "images/nav/injuries.svg", title: "Injuries" },
  // Real GPSL trophy art (same assets as cup pages)
  league_cup: {
    src: "images/trophies/league_cup.png?v=20261129-league-cup",
    title: "League Cup",
    trophy: true,
  },
  world_cup: {
    src: "images/trophies/world_cup.png",
    title: "World Cup",
    trophy: true,
  },
  premier_challenge: {
    src: "images/trophies/premier_challenge.png?v=20261206-challenge",
    title: "Challenge Cup",
    trophy: true,
  },
  super8: {
    src: "images/trophies/super8.png?v=20261129-super8-base",
    title: "Super8",
    trophy: true,
  },
  plate: { src: "images/trophies/plate.png?v=20261129-plate", title: "Plate", trophy: true },
  shield: { src: "images/trophies/shield.png?v=20261129-shield", title: "Shield", trophy: true },
  bowl: { src: "images/trophies/bowl.png?v=20261129-bowl", title: "Bowl", trophy: true },
};

function navInlineIconHtml(title, svgInner) {
  return (
    `<span class="nav-menu-icon" title="${escapeNavAttr(title)}" aria-hidden="true">` +
    `<svg viewBox="0 0 20 20" width="18" height="18" focusable="false">${svgInner}</svg>` +
    `</span>`
  );
}

/** Inline SVG icons (always available; no separate asset deploy needed). */
const NAV_INLINE_ICONS = {
  clubs: {
    title: "Clubs",
    svg:
      `<path d="M10 1.8 L16.2 4 V9.4 C16.2 13.8 13.4 17.2 10 18.6 C6.6 17.2 3.8 13.8 3.8 9.4 V4 Z" fill="#1e3a5f"/>` +
      `<path d="M10 3.2 L14.8 5 V9.3 C14.8 12.8 12.6 15.6 10 16.8 C7.4 15.6 5.2 12.8 5.2 9.3 V5 Z" fill="#2e5a8f"/>` +
      `<circle cx="10" cy="8.6" r="2.4" fill="#f0c14b"/>` +
      `<circle cx="10" cy="8.6" r="1.55" fill="#1e3a5f"/>` +
      `<path d="M10 7.2c.35.3.6.75.7 1.25h-1.4c.1-.5.35-.95.7-1.25zm-1.45 1.55c.1.55.4 1 .8 1.3-.45-.1-.85-.4-1.1-.8.1-.15.2-.3.3-.5zm2.1 0c.1.2.2.35.3.5-.25.4-.65.7-1.1.8.4-.3.7-.75.8-1.3zm-1.85-1.05c-.35.25-.6.65-.75 1.1h.8c0-.4.15-.75.4-1.05-.15 0-.3 0-.45-.05zm1.2 0c-.15.05-.3.05-.45.05.25.3.4.65.4 1.05h.8c-.15-.45-.4-.85-.75-1.1z" fill="#f5f5f5"/>` +
      `<rect x="6.8" y="12.2" width="6.4" height="1.15" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="7.6" y="14" width="4.8" height="1.05" rx="0.4" fill="#8aa4c4"/>`,
  },
  injuries: {
    title: "Injuries",
    svg:
      `<rect x="1.5" y="1.5" width="17" height="17" rx="3.2" fill="#8b1a1a"/>` +
      `<rect x="2.7" y="2.7" width="14.6" height="14.6" rx="2.4" fill="#a82828"/>` +
      `<rect x="8.5" y="4.6" width="3" height="10.8" rx="0.7" fill="#f5f5f5"/>` +
      `<rect x="4.6" y="8.5" width="10.8" height="3" rx="0.7" fill="#f5f5f5"/>`,
  },
  discipline: {
    title: "Discipline",
    svg:
      `<rect x="1.2" y="3.2" width="8.4" height="13.2" rx="1.15" fill="#f5c518"/>` +
      `<rect x="10.2" y="3.2" width="8.4" height="13.2" rx="1.15" fill="#d32f2f"/>`,
  },
  friendlies: {
    title: "Friendlies",
    svg:
      `<rect x="1.6" y="4" width="16.8" height="12" rx="2" fill="#2a6b45"/>` +
      `<rect x="2.5" y="4.9" width="15" height="10.2" rx="1.2" fill="none" stroke="#a8d4b5" stroke-width="0.75"/>` +
      `<line x1="10" y1="4.9" x2="10" y2="15.1" stroke="#a8d4b5" stroke-width="0.65" stroke-dasharray="1.4 1.1"/>` +
      `<circle cx="10" cy="10" r="2.2" fill="none" stroke="#a8d4b5" stroke-width="0.65" stroke-dasharray="1.2 1"/>` +
      `<circle cx="14.4" cy="13.6" r="3.5" fill="#1a1a1a"/>` +
      `<circle cx="14.4" cy="13.6" r="3.1" fill="#f5f5f5"/>` +
      `<path d="M14.4 10.7c.65.55 1.1 1.35 1.3 2.3h-2.6c.2-.95.65-1.75 1.3-2.3zm-2.7 2.9c.15 1 .7 1.85 1.5 2.4-.85-.2-1.55-.75-2-1.5.2-.3.35-.6.5-.9zm3.9 0c.15.3.3.6.5.9-.45.75-1.15 1.3-2 1.5.8-.55 1.35-1.4 1.5-2.4zm-3.3-2.25c-.55.4-1 1.05-1.2 1.8h1.45c0-.65.25-1.2.65-1.7-.3 0-.6-.05-.9-.1zm2.7 0c-.3.05-.6.1-.9.1.4.5.65 1.05.65 1.7h1.45c-.2-.75-.65-1.4-1.2-1.8z" fill="#2c3e50"/>` +
      `<path d="M4.2 8.2 C5.1 7.1 6.6 7.1 7.5 8.2" stroke="#f0c14b" stroke-width="1.15" stroke-linecap="round" fill="none"/>` +
      `<path d="M4.2 8.2 C4.5 9.6 5.2 10.4 5.85 10.4 C6.5 10.4 7.2 9.6 7.5 8.2" stroke="#f0c14b" stroke-width="1.15" stroke-linecap="round" fill="none"/>`,
  },
  nation_select: {
    title: "Nation selection",
    svg:
      `<circle cx="9.2" cy="10" r="7.2" fill="#1e3a5f"/>` +
      `<circle cx="9.2" cy="10" r="7.2" fill="none" stroke="#4a7fb0" stroke-width="0.7"/>` +
      `<ellipse cx="9.2" cy="10" rx="3.2" ry="7.2" fill="none" stroke="#6a9ad0" stroke-width="0.65"/>` +
      `<path d="M2.2 10 H16.2" stroke="#6a9ad0" stroke-width="0.65"/>` +
      `<path d="M3.4 6.4 H15" stroke="#4a7fb0" stroke-width="0.55"/>` +
      `<path d="M3.4 13.6 H15" stroke="#4a7fb0" stroke-width="0.55"/>` +
      `<path d="M13.2 3.2 L13.2 11.2" stroke="#2c3e50" stroke-width="1.15" stroke-linecap="round"/>` +
      `<path d="M13.2 3.2 H18 L16.9 5.1 L18 7 H13.2 Z" fill="#c0392b"/>`,
  },
  nation_player_pool: {
    title: "Nation player pool",
    svg:
      `<circle cx="5.2" cy="6.2" r="2.1" fill="#d0d7e2"/>` +
      `<path d="M1.8 12.2 C1.8 9.9 3.3 8.4 5.2 8.4 C7.1 8.4 8.6 9.9 8.6 12.2 Z" fill="#2e5a8f"/>` +
      `<circle cx="10.4" cy="5.6" r="2.35" fill="#e8eef4"/>` +
      `<path d="M6.6 12.6 C6.6 10 8.3 8.2 10.4 8.2 C12.5 8.2 14.2 10 14.2 12.6 Z" fill="#1e3a5f"/>` +
      `<circle cx="15.4" cy="6.2" r="2.1" fill="#d0d7e2"/>` +
      `<path d="M12 12.2 C12 9.9 13.5 8.4 15.4 8.4 C17.3 8.4 18.8 9.9 18.8 12.2 Z" fill="#2e5a8f"/>` +
      `<rect x="8.6" y="13.6" width="1.15" height="4.2" rx="0.35" fill="#2c3e50"/>` +
      `<path d="M9.75 13.7 H14.4 L13.5 15.15 L14.4 16.6 H9.75 Z" fill="#c0392b"/>`,
  },
  player_database: {
    title: "Player Database",
    svg:
      `<rect x="3" y="2.4" width="11.2" height="15.2" rx="1.4" fill="#1e3a5f"/>` +
      `<rect x="4.2" y="3.6" width="8.8" height="12.8" rx="0.8" fill="#2e5a8f"/>` +
      `<circle cx="8.6" cy="7.2" r="2" fill="#d0d7e2"/>` +
      `<path d="M5.4 13.4 C5.4 11.2 6.8 10 8.6 10 C10.4 10 11.8 11.2 11.8 13.4 Z" fill="#d0d7e2"/>` +
      `<rect x="14.2" y="5.2" width="3.2" height="9.6" rx="0.7" fill="#f0c14b"/>` +
      `<rect x="14.7" y="6.2" width="2.2" height="1" rx="0.3" fill="#1e3a5f"/>` +
      `<rect x="14.7" y="8.2" width="2.2" height="1" rx="0.3" fill="#1e3a5f"/>` +
      `<rect x="14.7" y="10.2" width="2.2" height="1" rx="0.3" fill="#1e3a5f"/>`,
  },
  transfer_market: {
    title: "Transfer Market",
    svg:
      `<rect x="1.8" y="3.2" width="16.4" height="13.6" rx="2" fill="#1e3a2f"/>` +
      `<path d="M4 8.2 H12.2" stroke="#7dcea0" stroke-width="1.5" stroke-linecap="round"/>` +
      `<path d="M10.4 6.2 L13.2 8.2 L10.4 10.2" stroke="#7dcea0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<path d="M16 11.8 H7.8" stroke="#f0c14b" stroke-width="1.5" stroke-linecap="round"/>` +
      `<path d="M9.6 9.8 L6.8 11.8 L9.6 13.8" stroke="#f0c14b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<circle cx="4.2" cy="8.2" r="1.3" fill="#d5dde6"/>` +
      `<circle cx="15.8" cy="11.8" r="1.3" fill="#d5dde6"/>`,
  },
  player_draft: {
    title: "Player Draft Auctions",
    svg:
      `<rect x="8.6" y="9.2" width="2.8" height="7.2" rx="0.7" fill="#8a6a3a"/>` +
      `<path d="M4.2 4.4 L10 8.8 L8.2 10.6 L2.4 6.2 Z" fill="#c0a060"/>` +
      `<path d="M10 8.8 L15.8 4.4 L17.6 6.2 L11.8 10.6 Z" fill="#d4b87a"/>` +
      `<circle cx="10" cy="9.8" r="1.5" fill="#f0c14b"/>` +
      `<circle cx="15.6" cy="14.8" r="2.6" fill="#f5f5f5"/>` +
      `<path d="M15.6 12.4c.5.4.85 1 .95 1.7h-1.9c.1-.7.45-1.3.95-1.7z" fill="#2c3e50"/>`,
  },
  legacy_players: {
    title: "Legacy Players",
    svg:
      `<path d="M10 2.2 L11.4 6.2 H15.6 L12.2 8.8 L13.4 12.8 L10 10.4 L6.6 12.8 L7.8 8.8 L4.4 6.2 H8.6 Z" fill="#f0c14b"/>` +
      `<circle cx="10" cy="15.2" r="2.4" fill="#2e5a8f"/>` +
      `<path d="M6.8 18.2 C6.8 16.4 8.2 15.4 10 15.4 C11.8 15.4 13.2 16.4 13.2 18.2" fill="#1e3a5f"/>`,
  },
  expiring_contracts: {
    title: "Expiring Contracts",
    svg:
      `<rect x="2.4" y="2.8" width="11.6" height="14.4" rx="1.2" fill="#2e5a8f"/>` +
      `<rect x="3.6" y="4" width="9.2" height="12" rx="0.7" fill="#e8eef4"/>` +
      `<rect x="4.8" y="5.6" width="6.8" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="4.8" y="8" width="5.2" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="4.8" y="10.4" width="6" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<circle cx="14.4" cy="14.2" r="4.2" fill="#1a1a1a"/>` +
      `<circle cx="14.4" cy="14.2" r="3.6" fill="#c0392b"/>` +
      `<circle cx="14.4" cy="14.2" r="2.6" fill="#2a1212"/>` +
      `<path d="M14.4 12.2 V14.2 L15.8 15.2" stroke="#f5f5f5" stroke-width="1.1" stroke-linecap="round" fill="none"/>`,
  },
  season_player_transfers: {
    title: "Seasons Player Transfers",
    svg:
      `<rect x="2" y="3.4" width="11.2" height="13.2" rx="1.4" fill="#1e3a5f"/>` +
      `<rect x="2" y="3.4" width="11.2" height="3" rx="1.4" fill="#2e5a8f"/>` +
      `<rect x="4.2" y="2.2" width="1.3" height="2.8" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="9.6" y="2.2" width="1.3" height="2.8" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="3.6" y="8.2" width="2.2" height="2" rx="0.35" fill="#4a7fb0"/>` +
      `<rect x="6.6" y="8.2" width="2.2" height="2" rx="0.35" fill="#7eb0e0"/>` +
      `<rect x="3.6" y="11.4" width="2.2" height="2" rx="0.35" fill="#4a7fb0"/>` +
      `<path d="M13.2 10.2 H18" stroke="#7dcea0" stroke-width="1.35" stroke-linecap="round"/>` +
      `<path d="M16.4 8.4 L18.2 10.2 L16.4 12" stroke="#7dcea0" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<path d="M18 14.2 H13.2" stroke="#f0c14b" stroke-width="1.35" stroke-linecap="round"/>` +
      `<path d="M14.8 12.4 L13 14.2 L14.8 16" stroke="#f0c14b" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  },
  special_auction: {
    title: "Special Auction",
    svg:
      `<path d="M10 1.8 L11.2 5.2 H14.8 L11.9 7.4 L13 10.8 L10 8.8 L7 10.8 L8.1 7.4 L5.2 5.2 H8.8 Z" fill="#f0c14b"/>` +
      `<rect x="8.8" y="10.4" width="2.4" height="6.4" rx="0.6" fill="#8a6a3a"/>` +
      `<path d="M5.2 8.6 L9.4 11.6 L8.2 13 L4 10 Z" fill="#d4b87a"/>` +
      `<path d="M14.8 8.6 L16 10 L11.8 13 L10.6 11.6 Z" fill="#c0a060"/>` +
      `<circle cx="10" cy="12" r="1.2" fill="#e74c3c"/>`,
  },
  nextgen_youth: {
    title: "Next Gen Youth",
    svg:
      `<circle cx="10" cy="5.6" r="2.3" fill="#d0d7e2"/>` +
      `<path d="M6.4 12.4 C6.4 9.8 8 8.4 10 8.4 C12 8.4 13.6 9.8 13.6 12.4 Z" fill="#2e5a8f"/>` +
      `<path d="M3.2 14.8 C4.6 12.2 6.8 11.4 8.2 12.6 C6.6 13.4 5.4 14.8 4.8 16.8 Z" fill="#27ae60"/>` +
      `<path d="M16.8 14.8 C15.4 12.2 13.2 11.4 11.8 12.6 C13.4 13.4 14.6 14.8 15.2 16.8 Z" fill="#27ae60"/>` +
      `<rect x="9.4" y="12.2" width="1.2" height="5.2" rx="0.4" fill="#1f6b3a"/>` +
      `<circle cx="15.6" cy="6.8" r="2.4" fill="#f5f5f5"/>` +
      `<path d="M15.6 4.6c.45.35.75.9.9 1.5h-1.8c.15-.6.45-1.15.9-1.5z" fill="#2c3e50"/>`,
  },
  owner_of_the_month: {
    title: "Owner of the Month",
    svg:
      `<path d="M10 1.8 L11.4 6.2 H15.6 L12.2 8.8 L13.4 12.8 L10 10.4 L6.6 12.8 L7.8 8.8 L4.4 6.2 H8.6 Z" fill="#f0c14b"/>` +
      `<circle cx="10" cy="15.4" r="2.5" fill="#2e5a8f"/>` +
      `<path d="M6.6 18.4 C6.6 16.6 8.1 15.6 10 15.6 C11.9 15.6 13.4 16.6 13.4 18.4" fill="#1e3a5f"/>` +
      `<rect x="3.2" y="17.2" width="13.6" height="1.4" rx="0.4" fill="#c0a060"/>`,
  },
  manager_database: {
    title: "Manager Database",
    svg:
      `<rect x="3" y="2.4" width="11.2" height="15.2" rx="1.4" fill="#3d2a1e"/>` +
      `<rect x="4.2" y="3.6" width="8.8" height="12.8" rx="0.8" fill="#5a4030"/>` +
      `<circle cx="8.6" cy="7" r="2" fill="#f0c14b"/>` +
      `<path d="M5.4 13.2 C5.4 11 6.8 9.8 8.6 9.8 C10.4 9.8 11.8 11 11.8 13.2 Z" fill="#d0d7e2"/>` +
      `<rect x="6.4" y="5.2" width="4.4" height="1.3" rx="0.4" fill="#1e3a5f"/>` +
      `<rect x="14.2" y="5.2" width="3.2" height="9.6" rx="0.7" fill="#f0c14b"/>` +
      `<rect x="14.7" y="6.2" width="2.2" height="1" rx="0.3" fill="#3d2a1e"/>` +
      `<rect x="14.7" y="8.2" width="2.2" height="1" rx="0.3" fill="#3d2a1e"/>` +
      `<rect x="14.7" y="10.2" width="2.2" height="1" rx="0.3" fill="#3d2a1e"/>`,
  },
  manager_market: {
    title: "Manager Market",
    svg:
      `<rect x="1.8" y="3.2" width="16.4" height="13.6" rx="2" fill="#3d2a1e"/>` +
      `<path d="M4 8.2 H12.2" stroke="#e8c070" stroke-width="1.5" stroke-linecap="round"/>` +
      `<path d="M10.4 6.2 L13.2 8.2 L10.4 10.2" stroke="#e8c070" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<path d="M16 11.8 H7.8" stroke="#f0c14b" stroke-width="1.5" stroke-linecap="round"/>` +
      `<path d="M9.6 9.8 L6.8 11.8 L9.6 13.8" stroke="#f0c14b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<circle cx="4.2" cy="8.2" r="1.3" fill="#f0c14b"/>` +
      `<rect x="14.6" y="10.6" width="2.4" height="2.4" rx="0.4" fill="#1e3a5f"/>`,
  },
  manager_draft: {
    title: "Manager Draft Auction",
    svg:
      `<rect x="8.6" y="9.2" width="2.8" height="7.2" rx="0.7" fill="#8a6a3a"/>` +
      `<path d="M4.2 4.4 L10 8.8 L8.2 10.6 L2.4 6.2 Z" fill="#c0a060"/>` +
      `<path d="M10 8.8 L15.8 4.4 L17.6 6.2 L11.8 10.6 Z" fill="#d4b87a"/>` +
      `<circle cx="10" cy="9.8" r="1.5" fill="#f0c14b"/>` +
      `<circle cx="15.4" cy="14.6" r="2.5" fill="#f0c14b"/>` +
      `<rect x="14.2" y="13.4" width="2.4" height="2.4" rx="0.35" fill="#1e3a5f"/>`,
  },
  season_manager_transfers: {
    title: "Seasons Manager Transfers",
    svg:
      `<rect x="2" y="3.4" width="11.2" height="13.2" rx="1.4" fill="#3d2a1e"/>` +
      `<rect x="2" y="3.4" width="11.2" height="3" rx="1.4" fill="#5a4030"/>` +
      `<rect x="4.2" y="2.2" width="1.3" height="2.8" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="9.6" y="2.2" width="1.3" height="2.8" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="3.6" y="8.2" width="2.2" height="2" rx="0.35" fill="#f0c14b"/>` +
      `<rect x="6.6" y="8.2" width="2.2" height="2" rx="0.35" fill="#e8c070"/>` +
      `<rect x="3.6" y="11.4" width="2.2" height="2" rx="0.35" fill="#c0a060"/>` +
      `<path d="M13.2 10.2 H18" stroke="#e8c070" stroke-width="1.35" stroke-linecap="round"/>` +
      `<path d="M16.4 8.4 L18.2 10.2 L16.4 12" stroke="#e8c070" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<path d="M18 14.2 H13.2" stroke="#f0c14b" stroke-width="1.35" stroke-linecap="round"/>` +
      `<path d="M14.8 12.4 L13 14.2 L14.8 16" stroke="#f0c14b" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  },
  club_database: {
    title: "Club Database",
    svg:
      `<rect x="3" y="2.4" width="11.2" height="15.2" rx="1.4" fill="#1e3a5f"/>` +
      `<rect x="4.2" y="3.6" width="8.8" height="12.8" rx="0.8" fill="#2e5a8f"/>` +
      `<path d="M8.6 5.2 L11.6 6.4 V9.4 C11.6 11.6 10.2 13.2 8.6 14 C7 13.2 5.6 11.6 5.6 9.4 V6.4 Z" fill="#f0c14b"/>` +
      `<circle cx="8.6" cy="9" r="1.3" fill="#1e3a5f"/>` +
      `<rect x="14.2" y="5.2" width="3.2" height="9.6" rx="0.7" fill="#f0c14b"/>` +
      `<rect x="14.7" y="6.2" width="2.2" height="1" rx="0.3" fill="#1e3a5f"/>` +
      `<rect x="14.7" y="8.2" width="2.2" height="1" rx="0.3" fill="#1e3a5f"/>` +
      `<rect x="14.7" y="10.2" width="2.2" height="1" rx="0.3" fill="#1e3a5f"/>`,
  },
  club_auction: {
    title: "Club Auction",
    svg:
      `<rect x="8.6" y="9.2" width="2.8" height="7.2" rx="0.7" fill="#8a6a3a"/>` +
      `<path d="M4.2 4.4 L10 8.8 L8.2 10.6 L2.4 6.2 Z" fill="#c0a060"/>` +
      `<path d="M10 8.8 L15.8 4.4 L17.6 6.2 L11.8 10.6 Z" fill="#d4b87a"/>` +
      `<circle cx="10" cy="9.8" r="1.5" fill="#f0c14b"/>` +
      `<path d="M14.2 12.4 L16.8 13.4 V15.8 C16.8 17.2 15.8 18.2 14.2 18.8 C12.6 18.2 11.6 17.2 11.6 15.8 V13.4 Z" fill="#2e5a8f"/>` +
      `<circle cx="14.2" cy="15.2" r="1.15" fill="#f0c14b"/>`,
  },
  season_club_purchases: {
    title: "Season Club Purchases",
    svg:
      `<rect x="2" y="3.4" width="11.2" height="13.2" rx="1.4" fill="#1e3a5f"/>` +
      `<rect x="2" y="3.4" width="11.2" height="3" rx="1.4" fill="#2e5a8f"/>` +
      `<rect x="4.2" y="2.2" width="1.3" height="2.8" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="9.6" y="2.2" width="1.3" height="2.8" rx="0.4" fill="#d0d7e2"/>` +
      `<path d="M7.6 8 L10.2 9 V11.4 C10.2 13.2 9.1 14.5 7.6 15.2 C6.1 14.5 5 13.2 5 11.4 V9 Z" fill="#f0c14b"/>` +
      `<circle cx="7.6" cy="11" r="1.05" fill="#1e3a5f"/>` +
      `<path d="M13.4 11.6 H18.2" stroke="#7dcea0" stroke-width="1.35" stroke-linecap="round"/>` +
      `<path d="M16.4 9.8 L18.2 11.6 L16.4 13.4" stroke="#7dcea0" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<circle cx="15.6" cy="16" r="2" fill="#f0c14b"/>` +
      `<circle cx="15.6" cy="16" r="1.15" fill="#1e3a5f"/>` +
      `<circle cx="15.6" cy="16" r="0.55" fill="#f0c14b"/>`,
  },
  bank_balance: {
    title: "Bank balance",
    svg:
      `<path d="M2.4 7.8 L10 2.8 L17.6 7.8 Z" fill="#2c3e50"/>` +
      `<rect x="3.2" y="7.8" width="13.6" height="8.8" rx="0.6" fill="#3d566e"/>` +
      `<rect x="4.4" y="9.4" width="2.2" height="5.4" rx="0.3" fill="#dfe6ee"/>` +
      `<rect x="8.9" y="9.4" width="2.2" height="5.4" rx="0.3" fill="#dfe6ee"/>` +
      `<rect x="13.4" y="9.4" width="2.2" height="5.4" rx="0.3" fill="#dfe6ee"/>` +
      `<rect x="2.8" y="16.2" width="14.4" height="1.4" rx="0.3" fill="#1a252f"/>` +
      `<ellipse cx="14.6" cy="5.8" rx="3.6" ry="1.35" fill="#b8860b"/>` +
      `<ellipse cx="14.6" cy="4.6" rx="3.6" ry="1.35" fill="#daa520"/>` +
      `<ellipse cx="14.6" cy="3.4" rx="3.6" ry="1.35" fill="#ffd700"/>`,
  },
  league_loans: {
    title: "League loans",
    svg:
      `<rect x="2.2" y="3.2" width="10.4" height="13.6" rx="1.2" fill="#2c3e50"/>` +
      `<rect x="3.4" y="4.4" width="8" height="11.2" rx="0.7" fill="#e8eef4"/>` +
      `<rect x="4.4" y="6" width="6" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="4.4" y="8.2" width="4.8" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="4.4" y="10.4" width="5.4" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<path d="M12.4 11.2 H18" stroke="#7dcea0" stroke-width="1.4" stroke-linecap="round"/>` +
      `<path d="M16.2 9.4 L18 11.2 L16.2 13" stroke="#7dcea0" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<circle cx="15.2" cy="15.6" r="2.6" fill="#f0c14b"/>` +
      `<circle cx="15.2" cy="15.6" r="1.45" fill="#1e3a5f"/>` +
      `<circle cx="15.2" cy="15.6" r="0.65" fill="#f0c14b"/>`,
  },
  service_counter: {
    title: "Service counter",
    svg:
      `<rect x="1.8" y="11.6" width="16.4" height="5.2" rx="1" fill="#3d566e"/>` +
      `<rect x="2.6" y="12.4" width="14.8" height="1.4" rx="0.35" fill="#f0c14b"/>` +
      `<rect x="4.2" y="3.2" width="11.6" height="8.4" rx="1.2" fill="#2c3e50"/>` +
      `<rect x="5.4" y="4.4" width="9.2" height="5.2" rx="0.7" fill="#7eb0e0"/>` +
      `<rect x="5.4" y="4.4" width="9.2" height="1.6" rx="0.7" fill="#a8c8e8"/>` +
      `<circle cx="10" cy="7.4" r="1.5" fill="#d0d7e2"/>` +
      `<path d="M7.6 11 C7.6 9.4 8.6 8.6 10 8.6 C11.4 8.6 12.4 9.4 12.4 11" fill="#d0d7e2"/>` +
      `<rect x="8.2" y="14.2" width="3.6" height="1.6" rx="0.35" fill="#1a252f"/>`,
  },
  natter: {
    title: "Natter",
    svg:
      `<path d="M2.4 3.6 H12.4 C13.6 3.6 14.6 4.6 14.6 5.8 V10.4 C14.6 11.6 13.6 12.6 12.4 12.6 H8.2 L5.2 15.2 V12.6 H3.6 C2.4 12.6 1.4 11.6 1.4 10.4 V5.8 C1.4 4.6 2.4 3.6 3.6 3.6 Z" fill="#2e5a8f"/>` +
      `<path d="M7.2 7.2 H15.2 C16.2 7.2 17 8 17 9 V12.6 C17 13.6 16.2 14.4 15.2 14.4 H14.2 V16.6 L11.6 14.4 H8.4 C7.4 14.4 6.6 13.6 6.6 12.6 V9 C6.6 8 7.4 7.2 8.4 7.2 Z" fill="#f0c14b"/>` +
      `<circle cx="9.6" cy="10.6" r="0.7" fill="#1e3a5f"/>` +
      `<circle cx="12" cy="10.6" r="0.7" fill="#1e3a5f"/>` +
      `<circle cx="14.4" cy="10.6" r="0.7" fill="#1e3a5f"/>`,
  },
  chat: {
    title: "Chat",
    svg:
      `<path d="M3 3.8 H12.2 C13.4 3.8 14.4 4.8 14.4 6 V10.2 C14.4 11.4 13.4 12.4 12.2 12.4 H7.6 L4.6 15 V12.4 H3 C1.8 12.4 0.8 11.4 0.8 10.2 V6 C0.8 4.8 1.8 3.8 3 3.8 Z" fill="#2aa86f"/>` +
      `<circle cx="5.2" cy="8" r="0.85" fill="#e8fff4"/>` +
      `<circle cx="7.6" cy="8" r="0.85" fill="#e8fff4"/>` +
      `<circle cx="10" cy="8" r="0.85" fill="#e8fff4"/>` +
      `<path d="M8.4 7.6 H16 C16.9 7.6 17.6 8.3 17.6 9.2 V12.6 C17.6 13.5 16.9 14.2 16 14.2 H14.8 V16.2 L12.6 14.2 H9.6 C8.7 14.2 8 13.5 8 12.6 V9.2 C8 8.3 8.7 7.6 9.6 7.6 Z" fill="#3ecf8e"/>`,
  },
  feedback_survey: {
    title: "Feedback survey",
    svg:
      `<rect x="3.2" y="2.2" width="13.6" height="15.6" rx="1.4" fill="#2e5a8f"/>` +
      `<rect x="4.4" y="3.4" width="11.2" height="13.2" rx="0.8" fill="#e8eef4"/>` +
      `<path d="M6.2 7.2 L7.6 8.6 L10.8 5.2" stroke="#27ae60" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<rect x="6" y="10.2" width="8" height="1.15" rx="0.35" fill="#8aa4c4"/>` +
      `<rect x="6" y="12.8" width="5.6" height="1.15" rx="0.35" fill="#8aa4c4"/>` +
      `<path d="M14.6 14.2 L15.1 15.4 H16.4 L15.35 16.15 L15.75 17.4 L14.6 16.7 L13.45 17.4 L13.85 16.15 L12.8 15.4 H14.1 Z" fill="#f0c14b"/>`,
  },
  bookies: {
    title: "Bookies",
    svg:
      `<rect x="2.2" y="4.2" width="7.2" height="7.2" rx="1.2" fill="#1e3a5f"/>` +
      `<circle cx="4.2" cy="6.2" r="0.85" fill="#f5f5f5"/>` +
      `<circle cx="7.4" cy="6.2" r="0.85" fill="#f5f5f5"/>` +
      `<circle cx="5.8" cy="7.8" r="0.85" fill="#f5f5f5"/>` +
      `<circle cx="4.2" cy="9.4" r="0.85" fill="#f5f5f5"/>` +
      `<circle cx="7.4" cy="9.4" r="0.85" fill="#f5f5f5"/>` +
      `<rect x="10.6" y="6.4" width="7.2" height="7.2" rx="1.2" fill="#8b1a1a"/>` +
      `<circle cx="14.2" cy="10" r="1.7" fill="#f5f5f5"/>` +
      `<ellipse cx="10" cy="16.2" rx="6.4" ry="1.5" fill="#f0c14b"/>` +
      `<ellipse cx="10" cy="15.4" rx="6.4" ry="1.5" fill="#daa520"/>`,
  },
  owners_shop: {
    title: "Owners Shop",
    svg:
      `<path d="M5.2 7.2 H14.8 L13.6 16.4 H6.4 Z" fill="#2e5a8f"/>` +
      `<path d="M5.2 7.2 H14.8 L14.2 9.2 H5.8 Z" fill="#1e3a5f"/>` +
      `<path d="M7.2 7.2 V5.6 C7.2 4.1 8.4 3 10 3 C11.6 3 12.8 4.1 12.8 5.6 V7.2" stroke="#f0c14b" stroke-width="1.35" stroke-linecap="round" fill="none"/>` +
      `<circle cx="8.2" cy="12.4" r="1.1" fill="#f0c14b"/>` +
      `<circle cx="11.8" cy="12.4" r="1.1" fill="#f0c14b"/>`,
  },
  challenges: {
    title: "Season Challenges",
    svg:
      `<path d="M2.5 16.8 L10 4.2 L17.5 16.8 Z" fill="#3d566e"/>` +
      `<path d="M6.2 16.8 L10 8.6 L13.8 16.8 Z" fill="#5a738c"/>` +
      `<path d="M8.6 11.2 L10 8.6 L11.4 11.2 Z" fill="#e8eef4"/>` +
      `<rect x="9.5" y="3.2" width="1" height="5.2" fill="#2c3e50"/>` +
      `<path d="M10.5 3.4 H15.2 L14.2 5.2 L15.2 7 H10.5 Z" fill="#c0392b"/>`,
  },
  fantasy: {
    title: "GP Fantasy League",
    svg:
      `<rect x="1.8" y="3.6" width="16.4" height="12.8" rx="2" fill="#1e3a5f"/>` +
      `<rect x="2.8" y="4.6" width="14.4" height="10.8" rx="1.2" fill="#2a6b45"/>` +
      `<line x1="10" y1="4.6" x2="10" y2="15.4" stroke="#a8d4b5" stroke-width="0.7"/>` +
      `<circle cx="10" cy="10" r="2.4" fill="none" stroke="#a8d4b5" stroke-width="0.7"/>` +
      `<circle cx="6.4" cy="8.2" r="1.15" fill="#f0c14b"/>` +
      `<circle cx="13.6" cy="8.2" r="1.15" fill="#f5f5f5"/>` +
      `<circle cx="7.6" cy="12.4" r="1.15" fill="#f5f5f5"/>` +
      `<circle cx="12.4" cy="12.4" r="1.15" fill="#f0c14b"/>` +
      `<path d="M4.2 16.8 H15.8" stroke="#f0c14b" stroke-width="1.2" stroke-linecap="round"/>`,
  },
  game_380: {
    title: "38-0-0",
    svg:
      `<rect x="1.6" y="3.2" width="16.8" height="13.6" rx="1.6" fill="#1a1a1a"/>` +
      `<rect x="2.6" y="4.2" width="14.8" height="11.6" rx="1" fill="#0d2818"/>` +
      `<text x="10" y="12.2" text-anchor="middle" fill="#7dcea0" font-size="6.2" font-family="Arial,sans-serif" font-weight="700">38-0</text>`,
  },
  season_calendar: {
    title: "Season Calendar",
    svg:
      // Roadmap / month list (Aug–May style), not a wall grid
      `<rect x="2.2" y="2.4" width="15.6" height="15.2" rx="1.6" fill="#1e3a5f"/>` +
      `<rect x="3.4" y="3.6" width="13.2" height="12.8" rx="0.9" fill="#e8eef4"/>` +
      `<circle cx="5.4" cy="6.2" r="1.05" fill="#f0c14b"/>` +
      `<rect x="7.2" y="5.5" width="8" height="1.4" rx="0.4" fill="#8aa4c4"/>` +
      `<circle cx="5.4" cy="9.6" r="1.05" fill="#2e5a8f"/>` +
      `<rect x="7.2" y="8.9" width="6.4" height="1.4" rx="0.4" fill="#8aa4c4"/>` +
      `<circle cx="5.4" cy="13" r="1.05" fill="#27ae60"/>` +
      `<rect x="7.2" y="12.3" width="7.2" height="1.4" rx="0.4" fill="#8aa4c4"/>` +
      `<path d="M5.4 7.3 V8.5 M5.4 10.7 V11.9" stroke="#c5d0dc" stroke-width="0.9" stroke-linecap="round"/>`,
  },
  owner_calendar: {
    title: "My Calendar",
    svg:
      // Classic wall-month grid (former Season Calendar mark)
      `<rect x="2.4" y="3.8" width="15.2" height="13.4" rx="1.4" fill="#2e5a8f"/>` +
      `<rect x="2.4" y="3.8" width="15.2" height="3.4" rx="1.4" fill="#1e3a5f"/>` +
      `<rect x="5" y="2.4" width="1.4" height="3.2" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="13.6" y="2.4" width="1.4" height="3.2" rx="0.4" fill="#d0d7e2"/>` +
      `<rect x="4.4" y="9" width="2.2" height="2" rx="0.35" fill="#f0c14b"/>` +
      `<rect x="7.6" y="9" width="2.2" height="2" rx="0.35" fill="#7eb0e0"/>` +
      `<rect x="10.8" y="9" width="2.2" height="2" rx="0.35" fill="#7eb0e0"/>` +
      `<rect x="14" y="9" width="2.2" height="2" rx="0.35" fill="#7eb0e0"/>` +
      `<rect x="4.4" y="12.2" width="2.2" height="2" rx="0.35" fill="#7eb0e0"/>` +
      `<rect x="7.6" y="12.2" width="2.2" height="2" rx="0.35" fill="#c0392b"/>` +
      `<rect x="10.8" y="12.2" width="2.2" height="2" rx="0.35" fill="#7eb0e0"/>`,
  },
  season_review: {
    title: "Season Review",
    svg:
      `<rect x="2.2" y="3" width="10.4" height="14" rx="1.2" fill="#2e5a8f"/>` +
      `<rect x="3.4" y="4.2" width="8" height="11.6" rx="0.7" fill="#e8eef4"/>` +
      `<rect x="4.4" y="5.8" width="6" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="4.4" y="8" width="4.8" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="4.4" y="10.2" width="5.4" height="1.1" rx="0.3" fill="#8aa4c4"/>` +
      `<path d="M13.2 8.2 L15.6 11.8 L18.2 5.6" stroke="#27ae60" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<circle cx="15.2" cy="15.6" r="2.4" fill="#f0c14b"/>` +
      `<path d="M15.2 14.2 V15.6 L16.3 16.4" stroke="#1e3a5f" stroke-width="1" stroke-linecap="round" fill="none"/>`,
  },
  owner_rankings: {
    title: "Rankings",
    svg:
      `<rect x="2.4" y="10.4" width="4" height="7" rx="0.6" fill="#8aa4c4"/>` +
      `<rect x="8" y="5.6" width="4" height="11.8" rx="0.6" fill="#f0c14b"/>` +
      `<rect x="13.6" y="8.2" width="4" height="9.2" rx="0.6" fill="#c0a060"/>` +
      `<path d="M10 2.2 L10.7 4 H12.6 L11.1 5.2 L11.7 7 L10 6 L8.3 7 L8.9 5.2 L7.4 4 H9.3 Z" fill="#f5f5f5"/>`,
  },
  owner_last_login: {
    title: "Last Login",
    svg:
      `<circle cx="10" cy="10" r="7.4" fill="#1e3a5f"/>` +
      `<circle cx="10" cy="10" r="6.4" fill="#2e5a8f"/>` +
      `<circle cx="10" cy="10" r="5.2" fill="#1a252f"/>` +
      `<path d="M10 5.4 V10.2 L13.4 12.2" stroke="#f0c14b" stroke-width="1.35" stroke-linecap="round" fill="none"/>` +
      `<circle cx="10" cy="10" r="1" fill="#f5f5f5"/>`,
  },
  waiting_list: {
    title: "Waiting List",
    svg:
      `<circle cx="6.2" cy="5.6" r="2" fill="#d0d7e2"/>` +
      `<path d="M2.8 11.4 C2.8 9.2 4.2 7.8 6.2 7.8 C8.2 7.8 9.6 9.2 9.6 11.4 Z" fill="#2e5a8f"/>` +
      `<circle cx="13.8" cy="5.6" r="2" fill="#d0d7e2"/>` +
      `<path d="M10.4 11.4 C10.4 9.2 11.8 7.8 13.8 7.8 C15.8 7.8 17.2 9.2 17.2 11.4 Z" fill="#2e5a8f"/>` +
      `<rect x="3.2" y="13.2" width="13.6" height="1.3" rx="0.4" fill="#f0c14b"/>` +
      `<rect x="4.4" y="15.4" width="11.2" height="1.3" rx="0.4" fill="#8aa4c4"/>`,
  },
  owner_holidays: {
    title: "Owner Holidays",
    svg:
      `<circle cx="10" cy="10" r="7.6" fill="#f0c14b"/>` +
      `<circle cx="10" cy="10" r="6.4" fill="#f5d76e"/>` +
      `<path d="M10 4.2 C12.8 6.4 14.2 8.8 14.2 11.2 C14.2 13.6 12.4 15.4 10 15.4 C7.6 15.4 5.8 13.6 5.8 11.2 C5.8 8.8 7.2 6.4 10 4.2 Z" fill="#27ae60"/>` +
      `<path d="M10 6.8 C11.4 8.2 12.2 9.6 12.2 11 C12.2 12.4 11.2 13.4 10 13.4 C8.8 13.4 7.8 12.4 7.8 11 C7.8 9.6 8.6 8.2 10 6.8 Z" fill="#1f6b3a"/>` +
      `<rect x="9.4" y="13.2" width="1.2" height="3.4" rx="0.35" fill="#8a6a3a"/>`,
  },
  match_system: {
    title: "Match System",
    svg:
      `<rect x="2" y="4" width="16" height="12" rx="2" fill="#2c3e50"/>` +
      `<rect x="3.2" y="5.2" width="13.6" height="9.6" rx="1.2" fill="#1a252f"/>` +
      `<circle cx="7.2" cy="10" r="2.6" fill="#27ae60"/>` +
      `<path d="M6.1 10 L6.9 10.8 L8.5 9" stroke="#f5f5f5" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<rect x="11.2" y="7.6" width="4.2" height="1.3" rx="0.35" fill="#8aa4c4"/>` +
      `<rect x="11.2" y="10" width="3.2" height="1.3" rx="0.35" fill="#8aa4c4"/>` +
      `<rect x="11.2" y="12.4" width="3.8" height="1.3" rx="0.35" fill="#8aa4c4"/>`,
  },
  owner_profile: {
    title: "My Profile",
    svg:
      `<circle cx="10" cy="6.4" r="3.2" fill="#d0d7e2"/>` +
      `<path d="M3.6 17.2 C3.6 12.8 6.4 10.4 10 10.4 C13.6 10.4 16.4 12.8 16.4 17.2 Z" fill="#2e5a8f"/>` +
      `<path d="M13.6 4.4 H17.2 L16.2 5.8 L17.2 7.2 H13.6 Z" fill="#f0c14b"/>` +
      `<rect x="13.1" y="4.2" width="1" height="4.6" rx="0.3" fill="#2c3e50"/>`,
  },
  learning_gpsl: {
    title: "Learning GPSL",
    svg:
      `<path d="M2.4 4.2 C4.6 3.4 7.2 3.4 10 4.2 C12.8 3.4 15.4 3.4 17.6 4.2 V15.6 C15.4 14.8 12.8 14.8 10 15.6 C7.2 14.8 4.6 14.8 2.4 15.6 Z" fill="#2e5a8f"/>` +
      `<path d="M10 4.2 V15.6" stroke="#1e3a5f" stroke-width="1.1"/>` +
      `<path d="M4.2 6.2 H8.2" stroke="#f0c14b" stroke-width="1.1" stroke-linecap="round"/>` +
      `<path d="M4.2 8.6 H7.4" stroke="#d0d7e2" stroke-width="1" stroke-linecap="round"/>` +
      `<path d="M4.2 11 H7.8" stroke="#d0d7e2" stroke-width="1" stroke-linecap="round"/>` +
      `<path d="M11.8 6.2 H15.8" stroke="#f0c14b" stroke-width="1.1" stroke-linecap="round"/>` +
      `<path d="M12.6 8.6 H15.8" stroke="#d0d7e2" stroke-width="1" stroke-linecap="round"/>`,
  },
  video_tutorials: {
    title: "Video tutorials",
    svg:
      `<rect x="2" y="3.6" width="16" height="12.8" rx="2" fill="#1e3a5f"/>` +
      `<rect x="3.2" y="4.8" width="13.6" height="10.4" rx="1.2" fill="#2e5a8f"/>` +
      `<path d="M8.2 7.2 L13.4 10 L8.2 12.8 Z" fill="#f0c14b"/>`,
  },
  video_transfers_short: {
    title: "Transfers short",
    svg:
      `<rect x="1.8" y="4" width="16.4" height="12" rx="1.6" fill="#1e3a5f"/>` +
      `<path d="M4.2 8.2 H10.4" stroke="#7dcea0" stroke-width="1.4" stroke-linecap="round"/>` +
      `<path d="M8.6 6.4 L11.2 8.2 L8.6 10" stroke="#7dcea0" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<path d="M15.8 11.8 H9.6" stroke="#f0c14b" stroke-width="1.4" stroke-linecap="round"/>` +
      `<path d="M11.4 10 L8.8 11.8 L11.4 13.6" stroke="#f0c14b" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<rect x="13.2" y="4.8" width="4" height="2.4" rx="0.5" fill="#c0392b"/>` +
      `<text x="15.2" y="6.55" text-anchor="middle" fill="#f5f5f5" font-size="2.4" font-family="Arial,sans-serif" font-weight="700">S</text>`,
  },
  video_transfers_detailed: {
    title: "Transfers detailed",
    svg:
      `<rect x="1.8" y="3.2" width="10.4" height="13.6" rx="1.2" fill="#2e5a8f"/>` +
      `<rect x="2.8" y="4.4" width="8.4" height="11.2" rx="0.7" fill="#e8eef4"/>` +
      `<rect x="3.8" y="5.8" width="6.4" height="1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="3.8" y="8" width="5" height="1" rx="0.3" fill="#8aa4c4"/>` +
      `<rect x="3.8" y="10.2" width="5.8" height="1" rx="0.3" fill="#8aa4c4"/>` +
      `<path d="M13 7.6 H18" stroke="#7dcea0" stroke-width="1.3" stroke-linecap="round"/>` +
      `<path d="M16.2 5.8 L18 7.6 L16.2 9.4" stroke="#7dcea0" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>` +
      `<path d="M18 12.4 H13" stroke="#f0c14b" stroke-width="1.3" stroke-linecap="round"/>` +
      `<path d="M14.8 10.6 L13 12.4 L14.8 14.2" stroke="#f0c14b" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`,
  },
  video_matchday_short: {
    title: "Matchday short",
    svg:
      `<rect x="1.8" y="3.6" width="16.4" height="12.8" rx="1.6" fill="#2a6b45"/>` +
      `<circle cx="8.2" cy="10" r="3.6" fill="#f5f5f5"/>` +
      `<path d="M8.2 6.7c.7.55 1.15 1.4 1.35 2.4H6.85c.2-1 .65-1.85 1.35-2.4zm-2.55 2.9c.15 1 .7 1.85 1.5 2.45-.85-.2-1.55-.75-2-1.55.2-.3.35-.6.5-.9zm3.75 0c.15.3.3.6.5.9-.45.8-1.15 1.35-2 1.55.8-.6 1.35-1.45 1.5-2.45z" fill="#2c3e50"/>` +
      `<rect x="12.4" y="5.2" width="4.4" height="2.6" rx="0.5" fill="#c0392b"/>` +
      `<text x="14.6" y="7.1" text-anchor="middle" fill="#f5f5f5" font-size="2.5" font-family="Arial,sans-serif" font-weight="700">S</text>` +
      `<path d="M12.8 10.2 H17.2" stroke="#f0c14b" stroke-width="1.2" stroke-linecap="round"/>` +
      `<path d="M12.8 12.6 H16.2" stroke="#a8d4b5" stroke-width="1.1" stroke-linecap="round"/>`,
  },
};

/** Pick a nav icon for a Video tutorials folder (slug/title from admin). */
export function videoTutorialFolderNavIcon(slug, title) {
  const key = `${slug || ""} ${title || ""}`.toLowerCase().replace(/[_-]+/g, " ");
  const isTransfer = key.includes("transfer");
  if (isTransfer && (key.includes("detail") || key.includes("full") || key.includes("long"))) {
    return "video_transfers_detailed";
  }
  if (isTransfer) return "video_transfers_short";
  if (key.includes("matchday") || key.includes("match day")) {
    return "video_matchday_short";
  }
  return "video_tutorials";
}

function navLinkLeadingHtml(item) {
  if (item?.navIcon === "first_aid") {
    return (
      `<span class="nav-first-aid" title="Medical Room" aria-hidden="true">` +
      `<svg viewBox="0 0 20 20" width="16" height="16" focusable="false">` +
      `<rect x="1" y="1" width="18" height="18" rx="3" fill="#8b1a1a"/>` +
      `<rect x="8" y="4" width="4" height="12" fill="#f5f5f5"/>` +
      `<rect x="4" y="8" width="12" height="4" fill="#f5f5f5"/>` +
      `</svg></span>`
    );
  }
  if (item?.navIcon === "rewards") {
    return (
      `<span class="nav-rewards-icon" title="Rewards Centre" aria-hidden="true">` +
      `<img src="images/nav/rewards_medal.png?v=20260717-alpha" alt="" width="18" height="18" loading="lazy" />` +
      `</span>`
    );
  }
  const inlineIcon = item?.navIcon ? NAV_INLINE_ICONS[item.navIcon] : null;
  if (inlineIcon) {
    return navInlineIconHtml(inlineIcon.title, inlineIcon.svg);
  }
  const menuIcon = item?.navIcon ? NAV_MENU_ICON_FILES[item.navIcon] : null;
  if (menuIcon) {
    const trophyCls = menuIcon.trophy ? " nav-menu-icon--trophy" : "";
    return (
      `<span class="nav-menu-icon${trophyCls}" title="${escapeNavAttr(menuIcon.title)}" aria-hidden="true">` +
      `<img src="${escapeNavAttr(menuIcon.src)}?v=20261022-player-xfer-nav" alt="" width="18" height="18" loading="lazy" />` +
      `</span>`
    );
  }
  const nationSrc = item.nationCode ? nationFlagSrc(item.nationCode) : null;
  if (nationSrc) {
    return (
      `<img class="nav-nat-flag" src="${escapeNavAttr(nationSrc)}" alt="" loading="lazy" />`
    );
  }
  const clubSrc = item.clubShort ? clubBadgeSrc(item.clubShort) : null;
  if (clubSrc) {
    return (
      `<img class="nav-club-badge" src="${escapeNavAttr(clubSrc)}" alt="" loading="lazy" ` +
      `onerror="this.outerHTML='<span class=&quot;nav-link-marker&quot; aria-hidden=&quot;true&quot;></span>'">`
    );
  }
  return `<span class="nav-link-marker" aria-hidden="true"></span>`;
}

function navLinkInnerHtml(item) {
  const auction = item.auctionNav
    ? navAuctionActiveBadgeHtml(item.auctionNav)
    : "";
  return (
    `<span class="nav-link-leading">${navLinkLeadingHtml(item)}</span>` +
    `<span class="nav-link-body">` +
    auction +
    `<span class="nav-link-label">${escapeNavHtml(formatNavLabel(item.label))}</span>` +
    `</span>`
  );
}

/** @deprecated use navLinkInnerHtml */
function navLinkIconHtml(item) {
  return navLinkLeadingHtml(item);
}

function navLinkLabelHtml(item) {
  const badge = item.auctionNav
    ? navAuctionActiveBadgeHtml(item.auctionNav)
    : "";
  return `${badge}<span class="nav-link-label">${escapeNavHtml(
    formatNavLabel(item.label)
  )}</span>`;
}

function navGroupAuctionBadgeHtml(visible = hasAnyNavAuctionActive()) {
  const hidden = visible ? "" : " is-hidden";
  return `<span class="nav-group-auction-active${hidden}" title="Auction bidding is open" aria-hidden="${visible ? "false" : "true"}">Active</span>`;
}

function navListingPathClass(item, currentFile = currentNavPageFile()) {
  if (!item?.listingNav) return "";
  if (!isNavListingActive(item.listingNav)) return "";
  if (isOnNavListingTargetPage(item.listingNav, currentFile)) return "";
  return " nav-listing-path";
}

/** Green left path on live auction links (same stripe as Transfer Market). */
function navAuctionPathClass(item, currentFile = currentNavPageFile()) {
  if (!item?.auctionNav) return "";
  if (!isNavAuctionActive(item.auctionNav)) return "";
  if (isOnNavAuctionRelatedPage(item.auctionNav, currentFile)) return "";
  return " nav-auction-path";
}

/** Live auction pages + related databases (path highlight stops on these). */
const NAV_AUCTION_RELATED_PAGES = {
  player: ["draftauction.html", "gpdb.html"],
  manager: ["manager_draftauction.html", "mgdb.html"],
  club: ["club_auction.html", "club_database.html"],
  special: ["special_auction.html", "special_auction_gauntlet.html"],
  expiring: ["expiring_contracts.html"],
};

function isOnNavAuctionRelatedPage(kind, currentFile) {
  const file = String(currentFile || "").toLowerCase();
  const related = NAV_AUCTION_RELATED_PAGES[kind];
  return related?.some((p) => p.toLowerCase() === file) ?? false;
}

/** Target pages for live auction path indicators (Transfers → subgroup → page). */
const NAV_AUCTION_TARGETS = {
  player: "draftauction.html",
  manager: "manager_draftauction.html",
  club: "club_auction.html",
  special: "special_auction.html",
  expiring: "expiring_contracts.html",
};

const NAV_LISTING_TARGETS = {
  player: "all_listings.html",
  manager: "manager_listings.html",
};

function isNavListingActive(kind) {
  if (kind === "player") return navClubPlayerListed;
  if (kind === "manager") return navClubManagerListed;
  return false;
}

function isOnNavListingTargetPage(kind, currentFile) {
  const file = String(currentFile || "").toLowerCase();
  const target = NAV_LISTING_TARGETS[kind];
  return target?.toLowerCase() === file;
}

/** Any live Transfer / Manager Market listing (all owners see the same nav cue). */
async function loadNavClubListingFlags(_clubShort) {
  const nowIso = new Date().toISOString();
  const [playerRes, managerRes] = await Promise.all([
    supabase
      .from("Player_Transfer_Listings")
      .select("id", { count: "exact", head: true })
      .neq("listing_type", "draft")
      .in("status", ["Active", "Pending Window", "Review", "Seller Review"]),
    supabase
      .from("Manager_Transfer_Listings")
      .select("id", { count: "exact", head: true })
      .eq("status", "Active")
      .neq("listing_type", "draft")
      .gt("end_time", nowIso),
  ]);

  if (playerRes.error) {
    console.warn("nav player listing count:", playerRes.error.message);
  }
  if (managerRes.error) {
    console.warn("nav manager listing count:", managerRes.error.message);
  }

  return {
    player: !playerRes.error && (playerRes.count ?? 0) > 0,
    manager: !managerRes.error && (managerRes.count ?? 0) > 0,
  };
}

/** Reload whether Transfer / Manager Market has live listings (nav path for all owners). */
export async function refreshNavClubListingState(clubShort) {
  try {
    const flags = await loadNavClubListingFlags(clubShort);
    navClubPlayerListed = flags.player;
    navClubManagerListed = flags.manager;
    return flags;
  } catch (err) {
    console.warn("refreshNavClubListingState:", err);
    navClubPlayerListed = false;
    navClubManagerListed = false;
    return { player: false, manager: false };
  }
}

function currentNavPageFile() {
  return (window.location.pathname || "").toLowerCase().replace(/\\/g, "/").split("/").pop() || "";
}

/** Vertical path bars on Transfers + subgroup + live auction links until the page is open. */
function refreshNavAuctionPathIndicators() {
  const nav = document.getElementById("nav");
  if (!nav) return;

  nav.querySelectorAll(".nav-auction-path").forEach((el) => {
    el.classList.remove("nav-auction-path");
  });

  const currentFile = currentNavPageFile();
  const transfersGroup = nav.querySelector('[data-nav-auction-section="transfers"]');
  let showTransfersPath = false;

  for (const [kind, targetFile] of Object.entries(NAV_AUCTION_TARGETS)) {
    if (!isNavAuctionActive(kind)) continue;
    if (isOnNavAuctionRelatedPage(kind, currentFile)) continue;

    showTransfersPath = true;
    nav.querySelectorAll("[data-nav-subgroup]").forEach((subgroup) => {
      const kinds = (subgroup.dataset.auctionKinds || "")
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      if (kinds.includes(kind)) {
        subgroup.classList.add("nav-auction-path");
      }
    });
  }

  nav.querySelectorAll("[data-auction-nav]").forEach((link) => {
    const kind = link.dataset.auctionNav;
    if (!kind) return;
    const show =
      isNavAuctionActive(kind) && !isOnNavAuctionRelatedPage(kind, currentFile);
    link.classList.toggle("nav-auction-path", show);
  });

  if (showTransfersPath && transfersGroup) {
    transfersGroup.classList.add("nav-auction-path");
  }
}

/** Green bar on Transfer / Manager Market when any live listing is on that market. */
export function refreshNavListingIndicators() {
  const nav = document.getElementById("nav");
  if (!nav) return;

  const currentFile = currentNavPageFile();
  nav.querySelectorAll(".nav-listing-path").forEach((el) => {
    if (el.matches(".nav-group, .nav-subgroup")) {
      el.classList.remove("nav-listing-path");
    }
  });

  let showPlayer = false;
  let showManager = false;

  nav.querySelectorAll("[data-listing-nav]").forEach((link) => {
    const kind = link.dataset.listingNav;
    if (!kind) return;
    const show =
      isNavListingActive(kind) && !isOnNavListingTargetPage(kind, currentFile);
    link.classList.toggle("nav-listing-path", show);
    if (kind === "player" && show) showPlayer = true;
    if (kind === "manager" && show) showManager = true;
  });

  // Highlight parent Transfers group + Players/Managers subgroups (same green path as auctions)
  const transfersGroup = nav.querySelector('[data-nav-auction-section="transfers"]');
  if (transfersGroup && (showPlayer || showManager)) {
    transfersGroup.classList.add("nav-listing-path");
  }
  nav.querySelectorAll(".nav-subgroup").forEach((subgroup) => {
    const kinds = (subgroup.getAttribute("data-listing-section") || "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    if (
      (kinds.includes("player") && showPlayer) ||
      (kinds.includes("manager") && showManager)
    ) {
      subgroup.classList.add("nav-listing-path");
    }
  });
}

/** Update Active badges without rebuilding the whole nav. */
export function refreshNavAuctionIndicators() {
  const nav = document.getElementById("nav");
  if (!nav) return;
  nav.querySelectorAll("[data-auction-nav]").forEach((link) => {
    const kind = link.dataset.auctionNav;
    const badge = link.querySelector(".nav-auction-active");
    if (!badge || !kind) return;
    const active = isNavAuctionActive(kind);
    badge.classList.toggle("is-hidden", !active);
    badge.setAttribute("aria-hidden", active ? "false" : "true");
  });

  const transfersGroup = nav.querySelector('[data-nav-auction-section="transfers"]');
  if (transfersGroup) {
    const anyActive = hasAnyNavAuctionActive();
    transfersGroup.classList.toggle("nav-group-has-auction", anyActive);
    const groupBadge = transfersGroup.querySelector(".nav-group-auction-active");
    if (groupBadge) {
      groupBadge.classList.toggle("is-hidden", !anyActive);
      groupBadge.setAttribute("aria-hidden", anyActive ? "false" : "true");
    }
  }

  refreshNavAuctionPathIndicators();
  import(`./season_transfer_schedule.js?v=${GLOBAL_JS_VERSION}`)
    .then((m) => m.refreshSeasonScheduleStrip())
    .catch(() => {});
}

let __navAuctionRefreshInterval = null;

function startNavAuctionBadgeRefresh() {
  if (__navAuctionRefreshInterval) return;
  __navAuctionRefreshInterval = setInterval(() => {
    // Background tabs left open were polling all day
    if (document.visibilityState === "hidden") return;
    Promise.all([
      draftEnabled || managerDraftEnabled || clubAuctionEnabled
        ? refreshDraftBiddingOpen().catch((err) => {
            console.warn("nav auction badge refresh:", err);
          })
        : Promise.resolve(),
      refreshSpecialAuctionNavLive().then(() => refreshNavAuctionIndicators()),
      refreshExpiringContractNavLive().then(() => refreshNavAuctionIndicators()),
      refreshNavClubListingState().then(() => refreshNavListingIndicators()),
    ]).catch((err) => {
      console.warn("nav badge refresh:", err);
    });
  }, 30000);
}

function navItemHref(item) {
  if (!item?.href) return "#";
  if (item.hash && !String(item.href).includes("#")) return `${item.href}#${item.hash}`;
  return item.href;
}

function renderNavDropdownItems(items, pathname, search, isNavItemActive, renderMegaNavHtml) {
  const hasHeadings = items.some(
    (item) =>
      item.heading ||
      item.adminMainMega ||
      item.testingMega ||
      item.modPreviewMega
  );
  if (!hasHeadings) {
    let flat = "";
    const currentFile = currentNavPageFile();
    for (const item of items) {
      if (!item.href) continue;
      const active = isNavItemActive(item, pathname, search);
      const indent = item.indent
        ? ` nav-link-sub${item.indent === 2 ? " nav-link-sub2" : ""}`
        : "";
      const auctionAttr = item.auctionNav
        ? ` data-auction-nav="${item.auctionNav}"`
        : "";
      const listingAttr = item.listingNav
        ? ` data-listing-nav="${item.listingNav}"`
        : "";
      const externalAttr = item.external
        ? ` target="_blank" rel="noopener noreferrer"`
        : "";
      flat += `<a href="${navItemHref(item)}" class="nav-link${indent}${
        active ? " active" : ""
      }${navListingPathClass(item, currentFile)}${navAuctionPathClass(
        item,
        currentFile
      )}"${auctionAttr}${listingAttr}${externalAttr}>${navLinkInnerHtml(item)}</a>`;
    }
    return flat;
  }

  let topHtml = "";
  let groupHtml = "";
  let panelHtml = "";
  let panelLabel = "";
  let panelHasActive = false;
  let panelAuctionKinds = [];
  let panelListingKinds = [];
  const currentFile = currentNavPageFile();

  const renderLink = (item, active) => {
    const indent = item.indent
      ? ` nav-link-sub${item.indent === 2 ? " nav-link-sub2" : ""}`
      : "";
    const danger = item.navDanger ? " nav-link-danger" : "";
    const checklist = item.navChecklist ? " nav-link-checklist" : "";
    const auctionAttr = item.auctionNav
      ? ` data-auction-nav="${item.auctionNav}"`
      : "";
    const listingAttr = item.listingNav
      ? ` data-listing-nav="${item.listingNav}"`
      : "";
    const externalAttr = item.external
      ? ` target="_blank" rel="noopener noreferrer"`
      : "";
    return `<a href="${navItemHref(item)}" class="nav-link${indent}${danger}${checklist}${
      active ? " active" : ""
    }${navListingPathClass(item, currentFile)}${navAuctionPathClass(
      item,
      currentFile
    )}"${auctionAttr}${listingAttr}${externalAttr}>${navLinkInnerHtml(item)}</a>`;
  };

  const flushPanel = () => {
    if (!panelLabel) return;
    const kindsAttr = panelAuctionKinds.length
      ? ` data-auction-kinds="${panelAuctionKinds.join(",")}"`
      : "";
    const listingKindsAttr = panelListingKinds.length
      ? ` data-listing-section="${[...new Set(panelListingKinds)].join(",")}"`
      : "";
    groupHtml += `<div class="nav-subgroup${panelHasActive ? " open" : ""}" data-nav-subgroup${kindsAttr}${listingKindsAttr}>`;
    groupHtml += `<button type="button" class="nav-subgroup-summary" aria-expanded="${
      panelHasActive ? "true" : "false"
    }">${escapeNavHtml(formatNavLabel(panelLabel))}</button>`;
    groupHtml += `<div class="nav-subgroup-panel" role="group">${panelHtml}</div>`;
    groupHtml += `</div>`;
    panelHtml = "";
    panelLabel = "";
    panelHasActive = false;
    panelAuctionKinds = [];
    panelListingKinds = [];
  };

  for (const item of items) {
    if (
      item.adminMainMega ||
      item.testingMega ||
      item.modPreviewMega
    ) {
      if (renderMegaNavHtml) {
        flushPanel();
        groupHtml += renderMegaNavHtml(item, pathname, search);
      }
      continue;
    }
    if (item.heading) {
      flushPanel();
      panelLabel = item.label;
      continue;
    }
    if (!item.href) continue;

    const active = isNavItemActive(item, pathname, search);
    if (!panelLabel) {
      topHtml += renderLink(item, active);
      continue;
    }

    if (active) panelHasActive = true;
    if (item.auctionNav) panelAuctionKinds.push(item.auctionNav);
    if (item.listingNav) panelListingKinds.push(item.listingNav);
    panelHtml += renderLink(item, active);
  }
  flushPanel();
  return topHtml + groupHtml;
}

function wireNavLogout() {
  const btn = document.getElementById("logoutBtn");
  if (!btn || btn.dataset.wired === "1") return;
  btn.dataset.wired = "1";
  btn.onclick = async () => {
    try {
      localStorage.removeItem(SITE_LOGIN_LS_KEY);
    } catch {
      /* ignore */
    }
    await supabase.auth.signOut();
    window.location = "login.html";
  };
}

function adminNavText(el) {
  return (el?.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function adminNavShowAllUnder(el) {
  if (!el) return;
  el.classList.remove("nav-search-hidden");
  el.querySelectorAll(".nav-search-hidden").forEach((node) => {
    node.classList.remove("nav-search-hidden");
  });
  if (el.matches?.("[data-nav-subgroup]")) adminNavForceOpen(el);
  el.querySelectorAll?.("[data-nav-subgroup]").forEach((subgroup) => {
    adminNavForceOpen(subgroup);
  });
}

function adminNavRememberOpen(subgroup) {
  if (subgroup.dataset.searchOpened === "1") return;
  subgroup.dataset.searchWasOpen = subgroup.classList.contains("open") ? "1" : "0";
  subgroup.dataset.searchOpened = "1";
}

function adminNavForceOpen(subgroup) {
  adminNavRememberOpen(subgroup);
  subgroup.classList.add("open");
  subgroup
    .querySelector(":scope > .nav-subgroup-summary")
    ?.setAttribute("aria-expanded", "true");
}

function adminNavRestoreOpen(dropdown) {
  dropdown.querySelectorAll("[data-search-opened]").forEach((subgroup) => {
    const wasOpen = subgroup.dataset.searchWasOpen === "1";
    subgroup.classList.toggle("open", wasOpen);
    subgroup
      .querySelector(":scope > .nav-subgroup-summary")
      ?.setAttribute("aria-expanded", wasOpen ? "true" : "false");
    delete subgroup.dataset.searchOpened;
    delete subgroup.dataset.searchWasOpen;
  });
}

function adminNavApplyFilterToNode(el, query, filtering) {
  if (!(el instanceof Element)) return false;
  if (
    el.classList.contains("nav-admin-search") ||
    el.classList.contains("nav-admin-search-empty")
  ) {
    return false;
  }

  if (el.matches(".nav-admin-pin-row")) {
    const link = el.querySelector("a.nav-link");
    const match = link ? adminNavApplyFilterToNode(link, query, filtering) : false;
    el.classList.toggle("nav-search-hidden", filtering && !match);
    return match;
  }

  if (el.matches("a.nav-link")) {
    const match = !filtering || adminNavText(el).includes(query);
    el.classList.toggle("nav-search-hidden", !match);
    return match;
  }

  if (el.matches("[data-nav-subgroup]")) {
    const summary = el.querySelector(":scope > .nav-subgroup-summary");
    const panel = el.querySelector(":scope > .nav-subgroup-panel");
    const labelMatch =
      !filtering || adminNavText(summary).includes(query);

    let childMatch = false;
    for (const child of panel?.children || []) {
      if (filtering && labelMatch) {
        adminNavShowAllUnder(child);
        childMatch = true;
        continue;
      }
      if (adminNavApplyFilterToNode(child, query, filtering)) childMatch = true;
    }

    const show = !filtering || labelMatch || childMatch;
    el.classList.toggle("nav-search-hidden", !show);
    if (filtering && show) adminNavForceOpen(el);
    return show;
  }

  return false;
}

function applyAdminNavSearch(dropdown, rawQuery) {
  if (!dropdown) return;
  const query = String(rawQuery || "")
    .trim()
    .toLowerCase();
  const filtering = query.length > 0;
  const emptyEl = dropdown.querySelector(".nav-admin-search-empty");

  if (!filtering) {
    dropdown.querySelectorAll(".nav-search-hidden").forEach((node) => {
      node.classList.remove("nav-search-hidden");
    });
    adminNavRestoreOpen(dropdown);
    if (emptyEl) emptyEl.hidden = true;
    dropdown.classList.remove("nav-admin-filtering");
    return;
  }

  dropdown.classList.add("nav-admin-filtering");
  let any = false;
  for (const child of dropdown.children) {
    if (adminNavApplyFilterToNode(child, query, true)) any = true;
  }
  if (emptyEl) emptyEl.hidden = any;
}

function clearAdminNavSearch(group) {
  const dropdown = group?.querySelector(".nav-dropdown-admin");
  if (!dropdown) return;
  const input = dropdown.querySelector(".nav-admin-search-input");
  if (input) input.value = "";
  applyAdminNavSearch(dropdown, "");
}

function wireAdminNavSearch(nav) {
  nav.querySelectorAll("[data-nav-admin-search]").forEach((wrap) => {
    const input = wrap.querySelector(".nav-admin-search-input");
    const dropdown = wrap.closest(".nav-dropdown");
    if (!input || !dropdown || input.dataset.wired === "1") return;
    input.dataset.wired = "1";

    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        input.value = "";
        applyAdminNavSearch(dropdown, "");
        e.preventDefault();
      }
    });
    input.addEventListener("input", () => {
      applyAdminNavSearch(dropdown, input.value);
    });
  });
}

function wireNavGroups(nav) {
  const groups = nav.querySelectorAll("[data-nav-group]");

  const closeAll = () => {
    groups.forEach((group) => {
      clearAdminNavSearch(group);
      group.classList.remove("open");
      const btn = group.querySelector(".nav-group-summary");
      btn?.setAttribute("aria-expanded", "false");
    });
  };

  groups.forEach((group) => {
    const btn = group.querySelector(".nav-group-summary");
    if (!btn) return;

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const willOpen = !group.classList.contains("open");
      closeAll();
      if (willOpen) {
        group.classList.add("open");
        btn.setAttribute("aria-expanded", "true");
        const searchInput = group.querySelector(".nav-admin-search-input");
        if (searchInput) {
          requestAnimationFrame(() => searchInput.focus());
        }
      }
    });
  });

  nav.querySelectorAll(".nav-dropdown .nav-link").forEach((link) => {
    link.addEventListener("click", () => closeAll());
  });

  nav.querySelectorAll("[data-nav-subgroup]").forEach((subgroup) => {
    const btn = subgroup.querySelector(".nav-subgroup-summary");
    if (!btn || btn.dataset.wired === "1") return;
    btn.dataset.wired = "1";
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const willOpen = !subgroup.classList.contains("open");
      subgroup.classList.toggle("open", willOpen);
      btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });
  });

  wireAdminNavSearch(nav);

  if (!nav.dataset.outsideClose) {
    nav.dataset.outsideClose = "1";
    document.addEventListener("click", (e) => {
      if (e.target.closest("[data-nav-group]")) return;
      closeAll();
    });
  }
}

function activeLabelForNavItems(items, pathname, search, isNavItemActive) {
  for (const item of items || []) {
    if (item.heading || !item.href) continue;
    if (isNavItemActive(item, pathname, search)) return item.label;
  }
  return null;
}

/** Minimal nav if grouped menu fails (keeps site usable). */
export async function renderFallbackNav() {
  const nav = document.getElementById("nav");
  if (!nav) return;

  const user = await getAuthUser();

  let ownerClub = null;
  try {
    ownerClub = await getOwnerClub();
  } catch (_) {
    /* optional */
  }

  nav.innerHTML = `
    <div class="gpsl-nav-bar gpsl-nav-fallback">
      <div class="gpsl-nav-row gpsl-nav-row-menus">
        <div class="gpsl-nav-groups">
          <a href="GPDB.html" class="nav-link">Player Database</a>
          <a href="all_listings.html" class="nav-link">Transfer Market</a>
          <a href="fixtures.html" class="nav-link">Fixtures</a>
          <a href="squad.html" class="nav-link">Squad</a>
        </div>
      </div>
      <div class="gpsl-nav-row gpsl-nav-row-status">
        <div id="gpslNavStatusLeft" class="gpsl-nav-status-left"></div>
        <div class="gpsl-nav-actions gpsl-nav-actions-primary">
          ${renderNavSeasonCalendarLink(false)}
          ${renderNavHandbookLink(false)}
          ${renderNavNatterLink(false, 0)}
          ${renderNavChatLink(false)}
          ${renderNavFantasyLink(false)}
          ${renderNavGpslSportButton()}
          ${renderNavDashboardHomeLink(ownerClub, "dashboard.html", false)}
          ${renderNavInboxLink(false, 0)}
          ${renderNavThemeToggle()}
          <button type="button" id="logoutBtn" class="nav-logout">Logout</button>
        </div>
      </div>
    </div>
  `;
  wireNavLogout();
  wireNavThemeToggle(nav);
  refreshGpslSportNavUi();
  refreshNatterNavBadge().catch((err) => {
    console.warn("Natter nav badge skipped:", err);
  });
  try {
    const tn = await import(`./transfer_news_ticker.js?v=${GLOBAL_JS_VERSION}`);
    tn.initTransferNewsStrip();
  } catch (tnErr) {
    console.warn("Transfer news strip skipped:", tnErr);
  }
}

// ------------------------------------------------------------
// NAV BUILDER — grouped, collapsible categories
// ------------------------------------------------------------
export async function buildNav() {
  const nav = document.getElementById("nav");
  if (!nav) return;

  try {
  let NAV_SECTIONS;
  let ADMIN_NAV_SECTION;
  let MOD_NAV_SECTION;
  let isNavItemActive;
  let sectionHasActiveItem;
  let firstActiveNavSectionId;
  let normalizeNavPath;
  let renderAdminMegaNavHtml;
  let modViewHref;
  try {
    const navMod = await import(`./nav_config.js?v=${GLOBAL_JS_VERSION}`);
    NAV_SECTIONS = navMod.NAV_SECTIONS;
    ADMIN_NAV_SECTION = navMod.ADMIN_NAV_SECTION;
    MOD_NAV_SECTION = navMod.MOD_NAV_SECTION;
    modViewHref = navMod.modViewHref;
    isNavItemActive = navMod.isNavItemActive;
    sectionHasActiveItem = navMod.sectionHasActiveItem;
    firstActiveNavSectionId = navMod.firstActiveNavSectionId;
    normalizeNavPath = navMod.normalizeNavPath;
    renderAdminMegaNavHtml = navMod.renderAdminMegaNavHtml;
  } catch (importErr) {
    console.error("nav_config.js failed to load:", importErr);
    await renderFallbackNav();
    return;
  }

  const user = await getAuthUserFast();

  if (!user) {
    window.location = "login.html";
    return;
  }

  const pathname = window.location.pathname;
  const search = window.location.search || "";
  const pathNorm = normalizeNavPath(pathname);
  const clubShort = await getOwnerClubShort(user);

  let unread = 0;
  let natterUnread = 0;
  let chatNavBadge = { count: 0, mentions: false };
  let staffAlertsUnread = 0;
  try {
    unread =
      clubShort || user?.id
        ? await Promise.race([
            countUnreadInbox(supabase, clubShort, user?.id ?? null),
            new Promise((resolve) => setTimeout(() => resolve(0), 4000)),
          ])
        : 0;
  } catch (err) {
    console.warn("Inbox count skipped:", err);
  }

  try {
    natterUnread = await Promise.race([
      countNatterUnread(),
      new Promise((resolve) => setTimeout(() => resolve(0), 4000)),
    ]);
  } catch (err) {
    console.warn("Natter unread count skipped:", err);
  }

  try {
    chatNavBadge = await Promise.race([
      resolveChatNavBadge(),
      new Promise((resolve) =>
        setTimeout(() => resolve({ count: 0, mentions: false }), 4000)
      ),
    ]);
  } catch (err) {
    console.warn("Chat unread count skipped:", err);
  }

  if (clubShort) {
    try {
      const listingFlags = await Promise.race([
        loadNavClubListingFlags(clubShort),
        new Promise((resolve) =>
          setTimeout(() => resolve({ player: false, manager: false }), 4000)
        ),
      ]);
      navClubPlayerListed = listingFlags.player;
      navClubManagerListed = listingFlags.manager;
    } catch (err) {
      console.warn("Nav listing flags skipped:", err);
    }
  }

  await refreshSpecialAuctionNavLive();
  await refreshExpiringContractNavLive();

  activeGpslMonthNav = "";
  try {
    const calMod = await import("./competition_calendar.js");
    const calStatus = await calMod.loadCalendarStatus(supabase);
    activeGpslMonthNav = String(calStatus?.active_gpsl_month || "").toLowerCase();
  } catch (calErr) {
    console.warn("Nav calendar month skipped:", calErr);
  }
  isGpslAdminNav = isGpslAdminUser(user);
  isGpslModOnlyNav = false;
  if (!isGpslAdminNav) {
    isGpslModOnlyNav = await fetchIsGpslModUser(true);
  } else {
    isGpslModNav = false;
  }

  if (isGpslAdminNav || isGpslModOnlyNav) {
    try {
      staffAlertsUnread = await Promise.race([
        countStaffAlertsUnread(),
        new Promise((resolve) => setTimeout(() => resolve(0), 4000)),
      ]);
    } catch (err) {
      console.warn("Staff alerts unread skipped:", err);
    }
  }

  let myNation = null;
  try {
    const intl = await import("./international.js");
    myNation = await intl.loadMyNation(supabase);
  } catch (intlErr) {
    console.warn("Nav my nation skipped:", intlErr);
  }

  let ownerClub = null;
  try {
    ownerClub = await getOwnerClub(user);
  } catch (clubErr) {
    console.warn("Nav owner club skipped:", clubErr);
  }

  let handpickIntakeClub = null;
  /** True when any club is mid handpick (intake on and/or pending wishlist). Admin menu gate. */
  let handpickProcessActive = false;
  const ownerShort = ownerClub?.ShortName || ownerClub?.short || null;
  if (ownerShort) {
    try {
      const { data: hpClub } = await supabase
        .from("Clubs")
        .select("ShortName, handpick_intake")
        .eq("ShortName", ownerShort)
        .maybeSingle();
      if (hpClub?.handpick_intake) {
        handpickIntakeClub = String(hpClub.ShortName).toUpperCase();
        handpickProcessActive = true;
      }
    } catch (hpErr) {
      console.warn("Nav handpick intake skipped:", hpErr);
    }
  }
  if (isGpslAdminNav && !handpickProcessActive) {
    try {
      const { data: intakeRows } = await supabase
        .from("Clubs")
        .select("ShortName")
        .eq("handpick_intake", true)
        .limit(1);
      if (Array.isArray(intakeRows) && intakeRows.length) {
        handpickProcessActive = true;
      } else {
        const { data: pendingRows } = await supabase
          .from("club_handpick_submissions")
          .select("id")
          .eq("status", "pending")
          .limit(1);
        if (Array.isArray(pendingRows) && pendingRows.length) {
          handpickProcessActive = true;
        }
      }
    } catch (hpAdminErr) {
      console.warn("Nav handpick process check skipped:", hpAdminErr);
    }
  }
  // Keep Handpick visible while already on the page (approve/clear mid-session)
  if (pathNorm === "handpick_squad.html") {
    handpickProcessActive = true;
  }

  /** True when any account is still in qualifying (no club yet). Admin/mod nav gate. */
  let qualifyingProcessActive = false;
  if (isGpslAdminNav || isGpslModOnlyNav) {
    try {
      const { data: qActive } = await supabase.rpc("admin_qualifying_anyone_active");
      qualifyingProcessActive = qActive === true;
    } catch (qNavErr) {
      console.warn("Nav qualifying process check skipped:", qNavErr);
    }
  }
  if (pathNorm === "admin_qualifying.html" || pathNorm === "qualifying.html") {
    if (isGpslAdminNav || isGpslModOnlyNav) qualifyingProcessActive = true;
  }

  let registrySelf = null;
  try {
    const { data: reg } = await supabase.rpc("owner_registry_get_self");
    registrySelf = reg;
  } catch (regErr) {
    console.warn("Nav registry self skipped:", regErr);
  }

  const isVisitorNav = !isGpslAdminNav && user?.app_metadata?.gpsl_visitor === true;
  const handpickNavVisible =
    !isVisitorNav &&
    (handpickIntakeClub ||
      (isGpslAdminNav && handpickProcessActive));

  // Admins always get full menus (even without a club). Pre-club lock is for owners only.
  let qualifyingState = null;
  if (user && !isGpslAdminNav && registrySelf?.has_club !== true) {
    try {
      const { data: qState } = await supabase.rpc("owner_qualifying_state");
      qualifyingState = qState;
    } catch (qErr) {
      console.warn("Qualifying state skipped:", qErr);
    }
  }
  const accountArchived =
    registrySelf?.is_archived === true || registrySelf?.status === "archived";
  const qualifyingSubject =
    !accountArchived &&
    qualifyingState?.subject === true &&
    registrySelf?.has_club !== true;
  const qualifyingOpen =
    qualifyingSubject && qualifyingState?.video_approved !== true;
  if (qualifyingOpen) {
    const qualifyingAllowed = new Set([
      "qualifying.html",
      "learning_gpsl.html",
      "getting_started.html",
      "video_tutorials.html",
    ]);
    if (!qualifyingAllowed.has(pathNorm)) {
      window.location.replace("qualifying.html");
      return;
    }
  }

  const isPreClubOwner =
    !isGpslAdminNav &&
    !isVisitorNav &&
    registrySelf?.has_club !== true &&
    (qualifyingSubject ||
      registrySelf?.is_member === true ||
      registrySelf?.needs_club_auction === true ||
      registrySelf?.status === "awaiting_club_auction");
  const homeHref = isVisitorNav
    ? "progress.html"
    : qualifyingSubject
      ? "qualifying.html"
      : isPreClubOwner
        ? registrySelf?.needs_club_auction
          ? "awaiting_club.html"
          : "waiting_list.html"
        : "dashboard.html";

  const dashActive = pathNorm === normalizeNavPath(homeHref);
  const inboxActive = pathNorm === "inbox.html";
  const natterActive = pathNorm === "natter.html";
  const chatActive = pathNorm === "chat.html";
  const calendarActive =
    pathNorm === "owner_calendar.html" || pathNorm === "season_calendar.html";
  const fantasyActive = pathNorm === "fantasy.html";
  const handbookActive = pathNorm === "learning_gpsl.html";

  let navSections = Array.isArray(NAV_SECTIONS) ? [...NAV_SECTIONS] : [];
  if (!navSections.length) {
    console.error("buildNav: NAV_SECTIONS missing from nav_config.js");
    await renderFallbackNav();
    return;
  }

  if (isVisitorNav) {
    window.GPSL_VISITOR = true;
    let visitorItems = [];
    try {
      const accessMod = await import(`./member_access.js?v=${GLOBAL_JS_VERSION}`);
      visitorItems = [...(accessMod.VISITOR_NAV_ITEMS || [])];
    } catch (visErr) {
      console.warn("Visitor nav items skipped:", visErr);
      visitorItems = [
        { href: "progress.html", label: "Tables", page: "progress" },
        { href: "cups.html", label: "Cups", page: "cups" },
        { href: "all_listings.html", label: "Transfer market", page: "all_listings" },
      ];
    }
    navSections = [{ id: "visitor", label: "Visitor — read only", items: visitorItems }];
  } else if (isPreClubOwner) {
    window.GPSL_PRE_CLUB = true;
    window.GPSL_MEMBER_HOME = homeHref;
    try {
      const accessMod = await import(`./member_access.js?v=${GLOBAL_JS_VERSION}`);
      navSections = [
        {
          id: "preclub",
          label: "The Waiting Room",
          items: [
            ...(qualifyingSubject
              ? [{ href: "qualifying.html", label: "Qualifying", page: "qualifying" }]
              : []),
            ...(accessMod.PRE_CLUB_NAV_ITEMS || []),
          ],
        },
      ];
    } catch (preErr) {
      console.warn("Pre-club nav items skipped:", preErr);
      navSections = [
        {
          id: "preclub",
          label: "The Waiting Room",
          items: [
            { href: "waiting_list.html", label: "Waiting list", page: "waiting_list" },
            { href: "awaiting_club.html", label: "Owner details", page: "awaiting_club" },
            { href: "club_database.html", label: "Club Database", page: "club_database" },
            { href: "GPDB.html", label: "Player Database", page: "gpdb" },
            { href: "MGDB.html", label: "Manager Database", page: "mgdb" },
            { href: "scouting.html", label: "Scouting", page: "scouting" },
            {
              href: "club_auction.html",
              label: "Club draft auction",
              page: "club_auction",
            },
            {
              href: "learning_gpsl.html",
              label: "Learning GPSL",
              page: "learning_gpsl",
              navIcon: "learning_gpsl",
            },
            {
              href: "video_tutorials.html",
              label: "Video tutorials",
              page: "video_tutorials",
              navIcon: "video_tutorials",
            },
          ],
        },
      ];
    }
  }

  if (handpickIntakeClub && !isGpslAdminNav && !isVisitorNav) {
    navSections = [
      {
        id: "handpick",
        label: "Handpick",
        items: [
          {
            href: `handpick_squad.html?club=${encodeURIComponent(handpickIntakeClub)}`,
            label: "Handpick check",
            page: "handpick_squad",
          },
          { href: "GPDB.html", label: "Players", page: "gpdb" },
          { href: "MGDB.html", label: "Managers", page: "mgdb" },
          { href: "finances.html", label: "Club cash", page: "finances" },
        ],
      },
    ];
  }

  try {
    const vtMod = await import(`./video_tutorials_data.js?v=${GLOBAL_JS_VERSION}`);
    const vtFolders = await Promise.race([
      vtMod.loadVideoTutorialMenuFolders(supabase),
      new Promise((resolve) => setTimeout(() => resolve([]), 3000)),
    ]);
    if (vtFolders.length) {
      navSections = navSections.map((section) => {
        const items = section.items || [];
        const at = items.findIndex((it) => it.page === "video_tutorials" && !it.hash);
        if (at < 0) return section;
        const parent = items[at];
        const subs = vtFolders.map((f) => ({
          href: `video_tutorials.html#${f.slug}`,
          label: f.title,
          page: "video_tutorials",
          hash: f.slug,
          indent: parent.indent ? 2 : true,
          navIcon: videoTutorialFolderNavIcon(f.slug, f.title),
        }));
        return { ...section, items: [...items.slice(0, at + 1), ...subs, ...items.slice(at + 1)] };
      });
    }
  } catch (vtErr) {
    console.warn("Nav video tutorial folders skipped:", vtErr);
  }

  if (isGpslAdminNav && ADMIN_NAV_SECTION?.items?.length) {
    navSections.push(ADMIN_NAV_SECTION);
    if (MOD_NAV_SECTION?.items?.length && typeof modViewHref === "function") {
      navSections.push({
        ...MOD_NAV_SECTION,
        items: MOD_NAV_SECTION.items.map((item) =>
          item?.href && !item.heading
            ? { ...item, href: modViewHref(item.href), modView: true }
            : item
        ),
      });
    }
  } else if (isGpslModOnlyNav && MOD_NAV_SECTION?.items?.length) {
    navSections.push(MOD_NAV_SECTION);
  }

  let html = `<div class="gpsl-nav-bar">`;
  html += `<div class="gpsl-nav-row gpsl-nav-row-menus">`;
  html += `<div class="gpsl-nav-groups">`;

  const navItemsForSection = (section) => {
    if (section.id === "mynation") {
      const items = [];
      if (myNation?.code) {
        items.unshift({
          href: `national_team.html?nation=${encodeURIComponent(myNation.code)}`,
          label: myNation.name,
          page: "national_team",
          nationCode: myNation.code,
        });
        items.push({
          href: "nation_select.html",
          label: "Nation selection",
          page: "nation_select",
          navIcon: "nation_select",
        });
      } else {
        items.unshift({
          href: "nation_select.html",
          label: "Choose your nation",
          page: "nation_select",
          navIcon: "nation_select",
        });
      }
      items.push({
        href: "nation_player_pool.html",
        label: "Nation player pool",
        page: "nation_player_pool",
        navIcon: "nation_player_pool",
      });
      return items;
    }

    if (section.id === "myclub") {
      const items = (section.items || [])
        .filter((item) => {
          if (item.requiresDraft && !draftEnabled) return false;
          return true;
        })
        .map((item) => ({ ...item }))
        .filter((item) => item.page !== "squad");

      if (ownerClub?.short) {
        items.unshift({
          href: "squad.html",
          label: ownerClub.name,
          page: "squad",
          clubShort: ownerClub.short,
        });
      } else {
        items.unshift({
          href: "squad.html",
          label: "Squad",
          page: "squad",
        });
      }
      return items;
    }

    const items = (section.items || [])
      .filter((item) => {
        if (item.adminOnly && !isGpslAdminNav) return false;
        if (item.requiresDraft && !draftEnabled) return false;
        if (item.requiresSpecialAuction && !specialAuctionNavVisible) return false;
        if (item.requiresHandpickIntake && !handpickNavVisible) return false;
        if (item.showWhenGpslMonth) {
          const want = String(item.showWhenGpslMonth).toLowerCase();
          const onPage = item.page && pathNorm === `${item.page}.html`;
          const monthOk = activeGpslMonthNav === want;
          const adminOk = item.showForAdmin && isGpslAdminNav;
          if (!monthOk && !adminOk && !onPage) return false;
        }
        return true;
      })
      .map((item) => {
        const next = { ...item };
        if (item.page === "handpick_squad") {
          if (handpickIntakeClub && !isGpslAdminNav) {
            next.href = `handpick_squad.html?club=${encodeURIComponent(handpickIntakeClub)}`;
            next.label = "Handpick Squad";
          } else if (isGpslAdminNav) {
            next.href = "handpick_squad.html?admin=1";
            next.label = "Handpick approvals";
          }
        }
        return next;
      });
    return items;
  };

  const openSectionId = firstActiveNavSectionId(
    navSections,
    pathname,
    search,
    navItemsForSection
  );

  for (const section of navSections) {
    if (!section?.items?.length) continue;

    const items = navItemsForSection(section);

    if (!items.length) continue;

    const sectionMatchesPage = sectionHasActiveItem({ items }, pathname, search);
    const isPrimarySection = section.id === openSectionId;
    const hasActive = sectionMatchesPage && isPrimarySection;
    const isTransfersSection = section.id === "transfers";
    const anyAuctionActive = isTransfersSection && hasAnyNavAuctionActive();
    const activePageLabel = hasActive
      ? activeLabelForNavItems(items, pathname, search, isNavItemActive)
      : null;

    html += `<div class="nav-group${hasActive ? " nav-group-active" : ""}${
      anyAuctionActive ? " nav-group-has-auction" : ""
    }"${isTransfersSection ? ' data-nav-auction-section="transfers"' : ""} data-nav-group>`;
    html += `<button type="button" class="nav-group-summary" aria-expanded="false">${renderNavGroupSummaryLabel(
      section.label,
      escapeNavHtml,
      activePageLabel,
      [
        isTransfersSection ? navGroupAuctionBadgeHtml(anyAuctionActive) : "",
        (section.id === "admin" || section.id === "mod") && staffAlertsUnread > 0
          ? `<span class="nav-group-staff-badge" title="Unread staff alerts">${
              staffAlertsUnread > 99 ? "99+" : staffAlertsUnread
            }</span>`
          : "",
      ]
        .filter(Boolean)
        .join("")
    )}</button>`;
    const dropdownClass =
      section.id === "admin" || section.id === "mod" || section.id === "transfers"
        ? "nav-dropdown nav-dropdown-scrollable"
        : "nav-dropdown";
    const adminSearchClass = section.id === "admin" ? " nav-dropdown-admin" : "";
    html += `<div class="${dropdownClass}${adminSearchClass}" role="menu">`;
    if (section.id === "admin") {
      html += `<div class="nav-admin-search" data-nav-admin-search>`;
      html += `<input type="search" class="nav-admin-search-input" placeholder="Search admin menu…" aria-label="Search admin menu" autocomplete="off" spellcheck="false" />`;
      html += `<p class="nav-admin-search-empty" hidden>No matching pages</p>`;
      html += `</div>`;
    }
    html += renderNavDropdownItems(
      items,
      pathname,
      search,
      isNavItemActive,
      renderAdminMegaNavHtml
    );
    html += `</div></div>`;
  }

  html += `</div>`; // .gpsl-nav-groups
  html += `</div>`; // .gpsl-nav-row-menus

  html += `<div class="gpsl-nav-row gpsl-nav-row-status">`;
  html += `<div id="gpslNavStatusLeft" class="gpsl-nav-status-left"></div>`;
  html += `<div class="gpsl-nav-actions gpsl-nav-actions-primary">`;
  // Phone portrait only (CSS): opens dedicated menu.html — desktop keeps dropdowns.
  const menuActive = pathNorm === "menu.html";
  html +=
    `<a href="menu.html" class="gpsl-portrait-menu-link${menuActive ? " active" : ""}" ` +
    `title="Open the phone menu">` +
    `<span class="gpsl-portrait-menu-mark" aria-hidden="true">☰</span>` +
    `<span>Menu</span></a>`;
  if (isVisitorNav) {
    html += renderNavHandbookLink(handbookActive);
    html += renderNavChatLink(chatActive, chatNavBadge.count, {
      mentions: chatNavBadge.mentions,
    });
    html +=
      `<span class="nav-shortcut" title="You are browsing as a Discord visitor — read only" ` +
      `style="color:#9cf;font-weight:bold;white-space:nowrap;">👁 Visitor</span>`;
  } else if (!isPreClubOwner) {
    html += renderNavHandbookLink(handbookActive);
    if (!handpickIntakeClub) {
      html += renderNavSeasonCalendarLink(calendarActive);
      html += renderNavNatterLink(natterActive, natterUnread);
      html += renderNavChatLink(chatActive, chatNavBadge.count, {
        mentions: chatNavBadge.mentions,
      });
      html += renderNavFantasyLink(fantasyActive);
      html += renderNavGpslSportButton();
    }
  } else {
    html += renderNavHandbookLink(handbookActive);
    html += renderNavChatLink(chatActive, chatNavBadge.count, {
      mentions: chatNavBadge.mentions,
    });
    const bal = Number(registrySelf?.pending_starting_balance);
    if (Number.isFinite(bal) && bal > 0) {
      html +=
        `<a href="awaiting_club.html" class="nav-shortcut" title="Starting bank balance" ` +
        `style="color:#9f9;font-weight:bold;white-space:nowrap;">` +
        `₿${Math.round(bal).toLocaleString("en-GB")}</a>`;
    }
  }
  if (!isVisitorNav) {
  html += renderNavDashboardHomeLink(ownerClub, homeHref, dashActive);
  }
  if (handpickNavVisible) {
    const hpActive = pathNorm === "handpick_squad.html";
    // Owners in intake: same yellow chip as admin, between Dashboard and Club Wire / Inbox.
    const hpHref = handpickIntakeClub
      ? `handpick_squad.html?club=${encodeURIComponent(handpickIntakeClub)}`
      : "handpick_squad.html?admin=1";
    const hpTitle = handpickIntakeClub
      ? "Handpick check. Click to come back and see what is still to do."
      : "Handpick in progress — open admin approvals / owner preview";
    const hpLabel =
      isGpslAdminNav && !handpickIntakeClub
        ? "Handpick ●"
        : handpickIntakeClub
          ? "Handpick check"
          : "Handpick";
    html +=
      `<a href="${hpHref}" ` +
      `class="nav-shortcut nav-shortcut-handpick${hpActive ? " active" : ""}" ` +
      `title="${hpTitle}" ` +
      `style="color:#111;background:#e8c84a;font-weight:800;white-space:nowrap;` +
      `padding:4px 10px;border-radius:4px;border:1px solid #c9a227;">` +
      `${hpLabel}</a>`;
  }
  const qualifyingNavVisible =
    (isGpslAdminNav || isGpslModOnlyNav) && qualifyingProcessActive;
  if (qualifyingNavVisible) {
    const qActive =
      pathNorm === "admin_qualifying.html" || pathNorm === "qualifying.html";
    html +=
      `<a href="admin_qualifying.html" ` +
      `class="nav-shortcut nav-shortcut-qualifying${qActive ? " active" : ""}" ` +
      `title="Qualifying in progress — see each member's stage and review films" ` +
      `style="color:#111;background:#e8c84a;font-weight:800;white-space:nowrap;` +
      `padding:4px 10px;border-radius:4px;border:1px solid #c9a227;">` +
      `Qualifying ●</a>`;
  }
  if (!isPreClubOwner && !isVisitorNav) {
  html += renderNavInboxLink(inboxActive, unread);
  }
  if (isGpslAdminNav || isGpslModOnlyNav) {
    const staffActive =
      pathNorm === "admin_staff_alerts.html" ||
      (pathNorm === "admin_staff_hub.html" && (location.hash || "") === "#alerts");
    html += renderNavStaffAlertsLink(staffActive, staffAlertsUnread);
  }
  html += renderNavThemeToggle();
  html += `<button type="button" id="logoutBtn" class="nav-logout">Logout</button>`;
  html += `</div></div></div>`; // actions, status row, nav-bar

  nav.innerHTML = html;

  // Snapshot for menu.html (phone portrait full-page menu).
  try {
    window.GPSL_MOBILE_MENU = {
      homeHref,
      sections: navSections
        .map((section) => {
          const items = navItemsForSection(section)
            .filter((it) => it?.href && !it.heading && !it.adminMainMega && !it.testingMega && !it.modPreviewMega)
            .map((it) => ({
              href: it.href,
              label: it.label,
              page: it.page,
              active: isNavItemActive(it, pathname, search),
            }));
          return {
            id: section.id,
            label: section.label,
            hasActive: items.some((it) => it.active),
            open: section.id === openSectionId,
            items,
          };
        })
        .filter((s) => s.items.length),
    };
  } catch (menuModelErr) {
    console.warn("GPSL_MOBILE_MENU snapshot skipped:", menuModelErr);
  }

  // Admin mega-menu is static — hide Handpick approvals unless a process is active
  if (!handpickNavVisible) {
    nav.querySelectorAll('a[href*="handpick_squad"]').forEach((a) => {
      const row = a.closest(".nav-mega-link, li, .nav-link-row") || a;
      if (row && row !== a) row.remove();
      else a.remove();
    });
  }
  wireNavLogout();
  wireNavThemeToggle(nav);
  wireNavGroups(nav);
  refreshNavAuctionIndicators();
  refreshNavListingIndicators();
  startNavAuctionBadgeRefresh();
  refreshGpslSportNavUi();
  if (!isPreClubOwner && ownerClub) {
    void refreshMatchdayNavBadge();
    import(`./owner_ready_lock_banner.js?v=${GLOBAL_JS_VERSION}`)
      .then((m) => m.refreshOwnerReadyLockBanner())
      .catch((lockErr) => console.warn("Ready lock banner skipped:", lockErr));
  }
  if (!isVisitorNav) {
    try {
      const cw = await loadClubWire();
      cw.mountClubWireNavBadge(nav, {
        href: isPreClubOwner ? "club_auction.html" : "dashboard.html#clubWire",
      });
    } catch (cwErr) {
      console.warn("Club Wire nav badge skipped:", cwErr);
    }
  }
  if (!isPreClubOwner) {
    try {
      const sched = await import(
        `./season_transfer_schedule.js?v=${GLOBAL_JS_VERSION}`
      );
    sched.ensureSeasonScheduleStripMount();
    sched.refreshSeasonScheduleStrip();
  } catch (schedErr) {
    console.warn("Season schedule strip skipped:", schedErr);
    }
    try {
      const tn = await import(`./transfer_news_ticker.js?v=${GLOBAL_JS_VERSION}`);
      tn.ensureTransferNewsStripMount();
      tn.refreshTransferNewsStrip();
    } catch (tnErr) {
      console.warn("Transfer news strip skipped:", tnErr);
    }
  }
  } catch (err) {
    console.error("buildNav failed:", err);
    await renderFallbackNav();
  }
}

// ------------------------------------------------------------
// SITE ACTIVITY → login events (remembered sessions count too)
// ------------------------------------------------------------
const SITE_LOGIN_LS_KEY = "gpsl_site_login_at";
/** Match server debounce in record_owner_site_login (1 hour). */
const SITE_LOGIN_COOLDOWN_MS = 60 * 60 * 1000;
let siteLoginInFlight = false;

/**
 * Treat an authenticated site open / return-to-tab as a login when the session
 * was restored from storage (Windows/browser "remember me"), not only password
 * submit on login.html. Cooldown avoids counting every in-site page click.
 */
export async function recordOwnerSiteActivity() {
  if (siteLoginInFlight) return;
  try {
    const last = Number(localStorage.getItem(SITE_LOGIN_LS_KEY) || 0);
    if (Number.isFinite(last) && Date.now() - last < SITE_LOGIN_COOLDOWN_MS) {
      return;
    }

    const user = await getAuthUser();
    if (!user || user.app_metadata?.gpsl_visitor === true) return;

    siteLoginInFlight = true;
    const { error } = await supabase.rpc("record_owner_site_login");
    if (error) {
      console.warn("record_owner_site_login:", error.message);
      return;
    }
    try {
      localStorage.setItem(SITE_LOGIN_LS_KEY, String(Date.now()));
    } catch {
      /* private mode */
    }
  } catch (err) {
    console.warn("record_owner_site_login:", err);
  } finally {
    siteLoginInFlight = false;
  }
}

function wireOwnerSiteActivityTracking() {
  if (typeof window === "undefined" || window.__gpslSiteLoginWired) return;
  window.__gpslSiteLoginWired = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void recordOwnerSiteActivity();
    }
  });
}

// ------------------------------------------------------------
// INITIALISATION
// ------------------------------------------------------------
async function pingGpslPresence() {
  try {
    const page = String(window.CURRENT_PAGE || "").slice(0, 64) || "site";
    await supabase.rpc("gpsl_presence_ping", { p_page: page });
  } catch {
    /* optional until presence SQL is applied */
  }
}

function wireGpslPresenceHeartbeat() {
  if (typeof window === "undefined" || window.__gpslPresenceWired) return;
  window.__gpslPresenceWired = true;
  void pingGpslPresence();
  window.setInterval(() => {
    if (document.hidden) return;
    void pingGpslPresence();
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void pingGpslPresence();
  });
}

export async function initGlobal() {
  window.supabase = supabase;
  ensureNavStyles();
  wireOwnerSiteActivityTracking();
  void recordOwnerSiteActivity();
  wireGpslPresenceHeartbeat();
  await loadGlobalSettings();
  try {
    const { enforceOwnerClubGate } = await import(
      `./owner_gate.js?v=${GLOBAL_JS_VERSION}`
    );
    await enforceOwnerClubGate();
  } catch (err) {
    console.warn("owner club gate:", err);
  }
  wireDraftCountdownUI();
  try {
    await buildNav();
  } catch (err) {
    console.error("initGlobal buildNav:", err);
    await renderFallbackNav();
  }
  try {
    const { applyMemberViewOnlyChrome } = await import(
      `./member_view_only.js?v=${GLOBAL_JS_VERSION}`
    );
    applyMemberViewOnlyChrome({
      homeHref: window.GPSL_MEMBER_HOME || "waiting_list.html",
    });
  } catch (err) {
    console.warn("member view-only chrome:", err);
  }

  if (document.getElementById("nav") && (window.GPSL_VISITOR || window.GPSL_PRE_CLUB)) {
    import(`./transfer_news_ticker.js?v=${GLOBAL_JS_VERSION}`)
      .then((m) => m.initTransferNewsStrip())
      .catch((err) => console.warn("Transfer news strip skipped:", err));
  } else if (document.getElementById("nav")) {
    initDashboardPinUi(supabase, { isAdmin: isGpslAdminNav }).catch((err) => {
      console.warn("Dashboard pin UI skipped:", err);
    });
    if (!window.GPSL_PRE_CLUB) {
    refreshGpslSportNavUi();
    refreshNatterNavBadge().catch((err) => {
      console.warn("Natter nav badge skipped:", err);
    });
    import(`./season_transfer_schedule.js?v=${GLOBAL_JS_VERSION}`)
      .then((m) => m.initSeasonScheduleStrip())
      .catch((err) => console.warn("Season schedule strip skipped:", err));
      import(`./transfer_news_ticker.js?v=${GLOBAL_JS_VERSION}`)
        .then((m) => m.initTransferNewsStrip())
        .catch((err) => console.warn("Transfer news strip skipped:", err));
      // Supporter club colours on owner pages when theme_scope = club_pages
      import(`./club_theme_common.js?v=${GLOBAL_JS_VERSION}`)
        .then((m) => m.initOwnerClubThemeAuto(supabase))
        .catch((err) => console.warn("Club theme auto-apply skipped:", err));
    }
  }
}
