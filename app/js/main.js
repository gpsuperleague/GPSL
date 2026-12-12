/**
 * GPSL App — native mobile UI (separate from the browser site).
 * Essentials: Home · Club Wire · My Calendar · Inbox · Chat · Matchday
 * More: Squad · Fixtures · Finances · Transfers · Tables · Cups · …
 */
import { supabase, getSessionUser, waitForSession } from "./supabase.js";
import { PRIMARY_TABS, MORE_ITEMS } from "./pages.js";
import { renderLogin } from "./screens/login.js";
import { renderHome } from "./screens/home.js";
import { renderWire } from "./screens/wire.js";
import { renderCalendar } from "./screens/calendar.js";
import { renderInbox } from "./screens/inbox.js";
import { renderChat } from "./screens/chat.js";
import { renderMatchday } from "./screens/matchday.js";
import { renderSquad } from "./screens/squad.js";
import { renderFixtures } from "./screens/fixtures.js";
import { renderFinances } from "./screens/finances.js";
import { renderTransfers } from "./screens/transfers.js";
import { renderTables } from "./screens/tables.js";
import { renderCups } from "./screens/cups.js";
import { renderClubs } from "./screens/clubs.js";
import { renderClubDetails } from "./screens/club_details.js";
import { renderOwner } from "./screens/owner.js";
import { renderNation } from "./screens/nation.js";
import { renderGpdb } from "./screens/gpdb.js";
import { renderDraft } from "./screens/draft.js";
import { renderMedical } from "./screens/medical.js";
import { renderHandbook } from "./screens/handbook.js";
import { loadMatchdaySynopsis } from "./api.js";
import { needsMatchAction, shouldBootToMatch } from "./matchMode.js";

const loginHost = document.getElementById("loginHost");
const screenHost = document.getElementById("screenHost");
const tabbar = document.getElementById("tabbar");
const moreSheet = document.getElementById("moreSheet");
const moreBody = document.getElementById("moreBody");
const appTop = document.getElementById("appTop");

let currentTab = "home";
/** @type {{ live: boolean, urgent: boolean } | null} */
let matchTabHint = null;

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
};

function setAuthedUi(on) {
  loginHost.hidden = on;
  screenHost.hidden = !on;
  tabbar.hidden = !on;
  appTop.classList.toggle("is-login", !on);
  document.body.classList.toggle("has-tabs", on);
}

function renderTabbar() {
  tabbar.innerHTML = PRIMARY_TABS.map((t) => {
    const matchHot =
      t.id === "matchday" && matchTabHint
        ? ` is-match-hot${matchTabHint.urgent ? " is-match-urgent" : ""}`
        : "";
    const badge =
      t.id === "matchday" && matchTabHint?.urgent
        ? `<span class="tab-badge" aria-hidden="true"></span>`
        : "";
    return (
      `<button type="button" class="tab${t.id === currentTab ? " active" : ""}${matchHot}" data-tab="${t.id}">` +
      `<span class="tab-ico" aria-hidden="true">${t.icon}${badge}</span>` +
      `<span class="tab-label">${t.label}</span>` +
      `</button>`
    );
  }).join("");
}

async function refreshMatchTabHint() {
  try {
    const syn = await loadMatchdaySynopsis();
    const list = syn.fixtures || [];
    if (!list.length) {
      matchTabHint = null;
      return syn;
    }
    matchTabHint = {
      live: true,
      urgent: list.some((f) => needsMatchAction(f)),
    };
    return syn;
  } catch {
    matchTabHint = null;
    return null;
  }
}

function openMore(open) {
  moreSheet.hidden = !open;
  document.body.classList.toggle("more-open", open);
}

function renderMoreSheet() {
  moreBody.innerHTML = `
    <p class="more-lead">App screens — browser site stays separate.</p>
    <div class="more-list">
      ${MORE_ITEMS.map(
        (it) =>
          `<button type="button" class="more-item" data-more="${it.id}" ${
            it.ready ? "" : "disabled"
          }>${escape(it.label)}${it.ready ? "" : "<span>Soon</span>"}</button>`
      ).join("")}
    </div>
  `;
}

function escape(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function go(tabId) {
  openMore(false);
  currentTab = tabId;
  void refreshMatchTabHint().then(() => renderTabbar());
  renderTabbar();
  screenHost.innerHTML = "";
  const render = RENDERERS[tabId] || renderHome;
  await render(screenHost, { go });
}

async function bootAuthed() {
  setAuthedUi(true);
  const syn = await refreshMatchTabHint();
  renderTabbar();
  const start = shouldBootToMatch(syn) ? "matchday" : "home";
  await go(start);
}

function showLogin() {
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

tabbar.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (!btn) return;
  void go(btn.dataset.tab);
});

moreBody.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-more]");
  if (!btn || btn.disabled) return;
  void go(btn.dataset.more);
});

document.getElementById("moreBtn")?.addEventListener("click", () => {
  openMore(moreSheet.hidden);
});
document.getElementById("moreClose")?.addEventListener("click", () => openMore(false));

document.getElementById("reloadBtn")?.addEventListener("click", () => {
  if (!screenHost.hidden) void go(currentTab);
});

document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  await supabase.auth.signOut();
  showLogin();
});

async function boot() {
  renderMoreSheet();
  renderTabbar();
  const user = await getSessionUser();
  if (!user) {
    showLogin();
    return;
  }
  await bootAuthed();
}

void boot();
