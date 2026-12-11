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
import { renderNation } from "./screens/nation.js";
import { renderGpdb } from "./screens/gpdb.js";
import { renderHandbook } from "./screens/handbook.js";

const loginHost = document.getElementById("loginHost");
const screenHost = document.getElementById("screenHost");
const tabbar = document.getElementById("tabbar");
const moreSheet = document.getElementById("moreSheet");
const moreBody = document.getElementById("moreBody");
const appTop = document.getElementById("appTop");

let currentTab = "home";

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
  clubs: renderClubs,
  nation: renderNation,
  gpdb: renderGpdb,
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
  tabbar.innerHTML = PRIMARY_TABS.map(
    (t) =>
      `<button type="button" class="tab${t.id === currentTab ? " active" : ""}" data-tab="${t.id}">` +
      `<span class="tab-ico" aria-hidden="true">${t.icon}</span>` +
      `<span class="tab-label">${t.label}</span>` +
      `</button>`
  ).join("");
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
  renderTabbar();
  screenHost.innerHTML = "";
  const render = RENDERERS[tabId] || renderHome;
  await render(screenHost, { go });
}

function showLogin() {
  setAuthedUi(false);
  openMore(false);
  screenHost.innerHTML = "";
  renderLogin(loginHost, {
    onSignedIn: async () => {
      await waitForSession();
      setAuthedUi(true);
      renderTabbar();
      await go("home");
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
  setAuthedUi(true);
  await go("home");
}

void boot();
