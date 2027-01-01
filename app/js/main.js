/**
 * GPSL App — native mobile UI (separate from the browser site).
 * Essentials: Home · My Calendar · Inbox · Chat
 * Home holds the next-match link and the Club Wire panel.
 * More: Squad · Fixtures · Finances · Transfers · Tables · Cups · …
 */
import { supabase, getSessionUser, waitForSession } from "./supabase.js";
import { installScrollGuard } from "./scroll_guard.js?v=20261231-sq-action";
import { loadCalendarStatus } from "./api.js?v=20261214-gpsl-month";
import { bindCountdown, escapeHtml } from "./util.js?v=20261229-timer-box";
import { PRIMARY_TABS, MORE_SECTIONS } from "./pages.js?v=20261223-privacy-delete";
import { renderLogin, scrubSavedPassword } from "./screens/login.js?v=20261223-privacy-delete";
import { applyReviewClubChrome } from "./review_club_chrome.js?v=20261223-review-owner";
import { renderHome } from "./screens/home.js?v=20261231-home-squad2";
import { renderWire } from "./screens/wire.js?v=20261229-timer-box";
import { renderCalendar } from "./screens/calendar.js?v=20261222-app-fixtures";
import { renderInbox } from "./screens/inbox.js?v=20261214-inbox-select";
import { renderChat } from "./screens/chat.js?v=20261222-dm-pair";
import { renderMatchday } from "./screens/matchday.js?v=20261231-player-link2";
import { renderSquad } from "./screens/squad.js?v=20261231-player-link2";
import { renderFixtures } from "./screens/fixtures.js?v=20261222-app-fixtures";
import { renderFinances } from "./screens/finances.js?v=20261222-app-accounts";
import { renderTransfers } from "./screens/transfers.js?v=20261231-player-link2";
import { renderTables } from "./screens/tables.js?v=20270101-later-months3";
import { renderClubs } from "./screens/clubs.js?v=20261223-review-owner";
import { renderClubDetails } from "./screens/club_details.js?v=20261229-expand";
import { renderOwner } from "./screens/owner.js?v=20261223-privacy-delete";
import { renderNation } from "./screens/nation.js?v=20261231-player-link2";
import { renderGpdb } from "./screens/gpdb.js?v=20261231-player-link2";
import { renderDraft } from "./screens/draft.js?v=20261231-player-link2";
import { renderMedical } from "./screens/medical.js?v=20261231-player-link2";
import { renderHandbook } from "./screens/handbook.js?v=20261230-kept-stats";
import { renderNatter } from "./screens/natter.js?v=20261218-natter-admin-1500";
import { renderSitePage } from "./screens/site_page.js?v=20261223-app-shell";
import { renderSchedule } from "./screens/schedule.js?v=20261222-app-schedule";
import { renderCups } from "./screens/cups.js?v=20261214-menu-groups";
document.body.classList.add("js-app");
scrubSavedPassword();

const loginHost = document.getElementById("loginHost");
const screenHost = document.getElementById("screenHost");
const tabbar = document.getElementById("tabbar");
const moreSheet = document.getElementById("moreSheet");
const moreBody = document.getElementById("moreBody");
const appTop = document.getElementById("appTop");

let currentTab = "home";
let navIndex = 0;
let navMax = 0;

function syncNavButtons() {
  const back = document.getElementById("navBack");
  const forward = document.getElementById("navForward");
  if (back) back.disabled = navIndex <= 0;
  if (forward) forward.disabled = navIndex >= navMax;
}

const RENDERERS = {
  home: renderHome,
  wire: renderWire,
  calendar: renderCalendar,
  inbox: renderInbox,
  chat: renderChat,
  matchday: renderMatchday,
  squad: renderSquad,
  fixtures: renderFixtures,
  finances: renderFinances,
  transfers: renderTransfers,
  tables: renderTables,
  cups: renderCups,
  club: renderClubDetails,
  owner: renderOwner,
  clubs: renderClubs,
  nation: renderNation,
  gpdb: renderGpdb,
  draft: renderDraft,
  medical: renderMedical,
  handbook: renderHandbook,
  natter: renderNatter,
  page: renderSitePage,
  schedule: renderSchedule,
};

function setAuthedUi(on) {
  loginHost.hidden = on;
  screenHost.hidden = !on;
  tabbar.hidden = !on;
  appTop.classList.toggle("is-login", !on);
  document.body.classList.toggle("has-tabs", on);
}

function renderTabbar() {
  tabbar.style.gridTemplateColumns = `repeat(${PRIMARY_TABS.length}, 1fr)`;
  tabbar.innerHTML = PRIMARY_TABS.map((t) => {
    return (
      `<button type="button" class="tab${t.id === currentTab ? " active" : ""}" data-tab="${t.id}">` +
      `<span class="tab-ico" aria-hidden="true">${t.icon}</span>` +
      `<span class="tab-label">${t.label}</span>` +
      `</button>`
    );
  }).join("");
}

function openMore(open) {
  moreSheet.hidden = !open;
  document.body.classList.toggle("more-open", open);
}

function renderMoreSheet() {
  moreBody.innerHTML = MORE_SECTIONS.map((section) => {
    const rows = (section.items || [])
      .map((it) => {
        if (it.heading) return `<p class="more-heading">${escape(it.label)}</p>`;
        const indent = it.indent ? " is-indent" : "";
        if (it.href) {
          return `<a class="more-item${indent}" href="${escape(it.href)}" target="_blank" rel="noopener">${escape(
            it.label
          )}</a>`;
        }
        const cup = it.cup ? ` data-cup="${escape(it.cup)}"` : "";
        return `<button type="button" class="more-item${indent}" data-more="${escape(
          it.id
        )}"${cup}>${escape(it.label)}</button>`;
      })
      .join("");
    return `<section class="more-group"><h2>${escape(section.label)}</h2><div class="more-list">${rows}</div></section>`;
  }).join("");
}

function escape(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function scheduleRoute(raw) {
  const text = String(raw || "").trim();
  if (text === "schedule" || text.toLowerCase().startsWith("schedule?")) return text;
  const page = text.toLowerCase().startsWith("page/")
    ? text.slice(5)
    : text.startsWith("page:")
      ? text.slice(5)
      : "";
  if (!/^fixture_schedule\.html/i.test(page) || /[?&]walk=/i.test(page)) return "";
  const q = page.includes("?") ? page.slice(page.indexOf("?") + 1) : "";
  const fixture = new URLSearchParams(q).get("fixture") || "";
  return fixture ? `schedule?fixture=${encodeURIComponent(fixture)}` : "schedule";
}

function fixturesRoute(raw) {
  const text = String(raw || "").trim();
  if (text === "fixtures" || text.toLowerCase().startsWith("fixtures?")) return text;
  return "";
}

function screenFromHash() {
  const raw = String(location.hash || "")
    .replace(/^#/, "")
    .trim();
  const sched = scheduleRoute(raw);
  if (sched) return sched;
  const fixtures = fixturesRoute(raw);
  if (fixtures) return fixtures;
  if (raw.toLowerCase().startsWith("page/")) return `page:${raw.slice(5)}`;
  const id = raw.toLowerCase();
  return RENDERERS[id] ? id : "home";
}

async function go(tabId, { updateHash = true } = {}) {
  openMore(false);
  const raw = String(tabId || "");
  const sched = scheduleRoute(raw);
  const fixtures = !sched ? fixturesRoute(raw) : "";
  const page = !sched && !fixtures && raw.startsWith("page:") ? raw.slice(5) : "";
  currentTab = sched ? sched : fixtures ? fixtures : page ? "page" : RENDERERS[raw] ? raw : "home";
  if (updateHash) {
    const next = sched ? `#${sched}` : fixtures ? `#${fixtures}` : page ? `#page/${page}` : `#${currentTab}`;
    if (location.hash !== next) {
      navIndex += 1;
      navMax = navIndex;
      history.pushState({ gpslNav: navIndex }, "", next);
    }
  } else if (history.state && Number.isFinite(Number(history.state.gpslNav))) {
    navIndex = Number(history.state.gpslNav);
  }
  syncNavButtons();
  renderTabbar();
  screenHost.innerHTML = "";
  const render = sched ? renderSchedule : fixtures ? renderFixtures : RENDERERS[currentTab] || renderHome;
  await render(screenHost, { go, page });
}

const SPLASH_MIN_MS = 2800;
const splashStarted = Date.now();
let monthStatus = null;
let monthTimer = 0;

function seasonTitle(label) {
  const raw = String(label || "").trim();
  if (!raw) return "";
  if (/^season\b/i.test(raw)) return raw.replace(/^season\s*/i, "Season ");
  if (/^\d+$/.test(raw)) return `Season ${raw}`;
  return raw;
}

function monthTitle(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function monthClock(status) {
  if (!status) return null;
  const season = seasonTitle(status.season_label);
  const phase = String(status.calendar_phase || "");
  const current = monthTitle(status.active_gpsl_month_label || status.nav_month_label);
  const next = monthTitle(status.next_gpsl_month);
  if (phase === "in_month" && status.next_unlock_at && next) {
    return { now: [season, current].filter(Boolean).join(" · "), iso: status.next_unlock_at, prefix: `${next} starts in`, done: `${next} has started` };
  }
  if (phase === "in_month" && status.active_lock_at) {
    return { now: [season, current].filter(Boolean).join(" · "), iso: status.active_lock_at, prefix: `${current || "Month"} locks in`, done: "Month locked" };
  }
  if (phase === "between_months" && status.next_unlock_at) {
    const opening = next || monthTitle(status.nav_month_label) || "Next month";
    return { now: [season, opening].filter(Boolean).join(" · "), iso: status.next_unlock_at, prefix: `${opening} starts in`, done: `${opening} has started` };
  }
  if (phase === "pre_season" && status.anchor_unlock_at) {
    return { now: [season, "Pre-season"].filter(Boolean).join(" · "), iso: status.anchor_unlock_at, prefix: "Season starts in", done: "Season has started" };
  }
  if (phase === "after_season") {
    return { now: [season, "Season complete"].filter(Boolean).join(" · "), iso: "", prefix: "", done: "" };
  }
  return { now: [season, current].filter(Boolean).join(" · "), iso: "", prefix: "", done: "" };
}

function paintMonthText() {
  const el = document.getElementById("appMonth");
  if (!el) return;
  const clock = monthClock(monthStatus);
  if (!clock?.now && !clock?.iso) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.innerHTML =
    `<span class="app-month-now">${escapeHtml(clock.now)}</span>` +
    (clock.iso ? `<span class="app-month-count" id="appMonthCount"></span>` : "");
  if (clock.iso) {
    bindCountdown(document.getElementById("appMonthCount"), clock.iso, {
      prefix: clock.prefix,
      done: clock.done,
    });
  }
}

async function paintMonthBar() {
  monthStatus = await loadCalendarStatus().catch(() => null);
  paintMonthText();
}

function startMonthClock() {
  if (monthTimer) return;
  monthTimer = window.setInterval(() => {
    if (document.getElementById("screenHost")?.hidden) return;
    paintMonthText();
  }, 30000);
}

async function hideSplash() {
  const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - splashStarted));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  document.getElementById("appSplash")?.classList.add("is-done");
  try {
    await window.Capacitor?.Plugins?.SplashScreen?.hide?.();
  } catch {
    /* native splash plugin is optional */
  }
}

async function bootAuthed() {
  setAuthedUi(true);
  renderTabbar();
  startMonthClock();
  void paintMonthBar();
  void applyReviewClubChrome();
  await go(screenFromHash());
}

function showLogin() {
  const monthEl = document.getElementById("appMonth");
  if (monthEl) {
    monthEl.hidden = true;
    monthEl.textContent = "";
  }
  setAuthedUi(false);
  openMore(false);
  screenHost.innerHTML = "";
  renderLogin(loginHost, {
    onSignedIn: async () => {
      await waitForSession();
      await bootAuthed();
    },
  });
}

window.addEventListener("message", (e) => {
  if (e.data?.type !== "gpsl-app-matchday") return;
  try {
    sessionStorage.setItem(
      "gpslAppMatchOpen",
      JSON.stringify({ tab: e.data.tab || "lineup", fixtureId: e.data.fixtureId || "" })
    );
  } catch {
    /* ignore */
  }
  void go("matchday");
});

tabbar.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (!btn) return;
  void go(btn.dataset.tab);
});

moreBody.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-more]");
  if (!btn || btn.disabled) return;
  if (btn.dataset.cup) {
    try {
      sessionStorage.setItem("gpslAppCup", btn.dataset.cup);
    } catch {
      /* ignore */
    }
  }
  void go(btn.dataset.more);
});

document.getElementById("navBack")?.addEventListener("click", () => {
  if (navIndex <= 0) return;
  history.back();
});
document.getElementById("navForward")?.addEventListener("click", () => {
  if (navIndex >= navMax) return;
  history.forward();
});

document.getElementById("moreBtn")?.addEventListener("click", () => {
  openMore(moreSheet.hidden);
});
document.getElementById("moreClose")?.addEventListener("click", () => openMore(false));

document.getElementById("reloadBtn")?.addEventListener("click", () => {
  if (!screenHost.hidden) {
    void paintMonthBar();
    void go(currentTab);
  }
});

document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  await supabase.auth.signOut();
  showLogin();
});

window.addEventListener("popstate", (e) => {
  if (e.state && Number.isFinite(Number(e.state.gpslNav))) {
    navIndex = Number(e.state.gpslNav);
  }
  syncNavButtons();
});

window.addEventListener("hashchange", () => {
  if (!history.state || !Number.isFinite(Number(history.state.gpslNav))) {
    navIndex += 1;
    navMax = navIndex;
    history.replaceState({ gpslNav: navIndex }, "", location.href);
  }
  syncNavButtons();
  if (screenHost.hidden) return;
  void go(screenFromHash(), { updateHash: false });
});

installScrollGuard();

async function boot() {
  const startHash = location.hash || "#home";
  history.replaceState({ gpslNav: 0 }, "", startHash);
  navIndex = 0;
  navMax = 0;
  syncNavButtons();
  renderMoreSheet();
  renderTabbar();
  try {
    const user = await getSessionUser();
    if (!user) {
      showLogin();
      return;
    }
    await bootAuthed();
  } finally {
    await hideSplash();
  }
}

void boot();
