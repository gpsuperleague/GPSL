/**
 * GPSL App — native mobile UI (separate from the browser site).
 * Essentials: Home · My Calendar · Inbox · Chat
 * Home holds the next-match link and the Club Wire panel.
 * More: Squad · Fixtures · Finances · Transfers · Tables · Cups · …
 */
import { supabase, getSessionUser, waitForSession } from "./supabase.js";
import { PRIMARY_TABS, MORE_ITEMS } from "./pages.js?v=20261214-natter-embed";
import { renderLogin } from "./screens/login.js";
import { renderHome } from "./screens/home.js?v=20261214-panel-facts";
import { renderWire } from "./screens/wire.js?v=20261214-panel-facts";
import { renderCalendar } from "./screens/calendar.js?v=20261214-app-tabs";
import { renderInbox } from "./screens/inbox.js?v=20261214-app-tabs";
import { renderChat } from "./screens/chat.js?v=20261214-panel-facts";
import { renderMatchday } from "./screens/matchday.js?v=20261214-app-tabs";
import { renderSquad } from "./screens/squad.js?v=20261214-app-tabs";
import { renderFixtures } from "./screens/fixtures.js";
import { renderFinances } from "./screens/finances.js?v=20261214-app-tabs";
import { renderTransfers } from "./screens/transfers.js?v=20261214-app-tabs";
import { renderTables } from "./screens/tables.js";
import { renderCups } from "./screens/cups.js";
import { renderClubs } from "./screens/clubs.js";
import { renderClubDetails } from "./screens/club_details.js?v=20261214-club-panel";
import { renderOwner } from "./screens/owner.js?v=20261214-app-tabs";
import { renderNation } from "./screens/nation.js";
import { renderGpdb } from "./screens/gpdb.js";
import { renderDraft } from "./screens/draft.js";
import { renderMedical } from "./screens/medical.js";
import { renderHandbook } from "./screens/handbook.js";
import { renderNatter } from "./screens/natter.js?v=20261214-natter-embed";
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
  club: renderClubDetails,
  owner: renderOwner,
  clubs: renderClubs,
  nation: renderNation,
  gpdb: renderGpdb,
  draft: renderDraft,
  medical: renderMedical,
  handbook: renderHandbook,
  natter: renderNatter,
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
  moreBody.innerHTML = `
    <p class="more-lead">App screens — browser site stays separate.</p>
    <div class="more-list">
      ${MORE_ITEMS.map((it) => {
        const label = `${escape(it.label)}${it.ready ? "" : "<span>Soon</span>"}`;
        if (it.href) {
          return `<a class="more-item" href="${escape(it.href)}">${label}</a>`;
        }
        return `<button type="button" class="more-item" data-more="${it.id}" ${
          it.ready ? "" : "disabled"
        }>${label}</button>`;
      }).join("")}
    </div>
  `;
}

function escape(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function screenFromHash() {
  const id = String(location.hash || "")
    .replace(/^#/, "")
    .trim()
    .toLowerCase();
  return RENDERERS[id] ? id : "home";
}

async function go(tabId, { updateHash = true } = {}) {
  openMore(false);
  currentTab = RENDERERS[tabId] ? tabId : "home";
  if (updateHash) {
    const next = `#${currentTab}`;
    if (location.hash !== next) history.replaceState(null, "", next);
  }
  renderTabbar();
  screenHost.innerHTML = "";
  const render = RENDERERS[currentTab] || renderHome;
  await render(screenHost, { go });
}

async function bootAuthed() {
  setAuthedUi(true);
  renderTabbar();
  await go(screenFromHash());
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

window.addEventListener("hashchange", () => {
  if (screenHost.hidden) return;
  void go(screenFromHash(), { updateHash: false });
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
