/**
 * GPSL App — native mobile UI (separate from the browser site).
 * Rebuild screens one-by-one under js/screens/*. Do not load website HTML.
 *
 * Serve app folder (or repo /app/):
 *   cd app && npx serve -l 5173
 *   → http://127.0.0.1:5173/
 */
import { supabase, getSessionUser, waitForSession } from "./supabase.js";
import { PRIMARY_TABS, MORE_ITEMS } from "./pages.js";
import { renderLogin } from "./screens/login.js";
import { renderWire } from "./screens/wire.js";
import { renderInbox } from "./screens/inbox.js";
import { renderChat } from "./screens/chat.js";
import { renderMatchday } from "./screens/matchday.js";

const loginHost = document.getElementById("loginHost");
const screenHost = document.getElementById("screenHost");
const tabbar = document.getElementById("tabbar");
const moreSheet = document.getElementById("moreSheet");
const moreBody = document.getElementById("moreBody");
const appTop = document.getElementById("appTop");

let currentTab = "wire";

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
    <p class="more-lead">Screens rebuild one-by-one for the app. Browser site stays as-is.</p>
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
  if (tabId === "more") {
    currentTab = "more";
    openMore(true);
    renderTabbar();
    return;
  }

  openMore(false);
  currentTab = tabId;
  renderTabbar();
  screenHost.innerHTML = "";
  const ctx = { go };

  if (tabId === "wire") await renderWire(screenHost, ctx);
  else if (tabId === "inbox") await renderInbox(screenHost);
  else if (tabId === "chat") await renderChat(screenHost);
  else if (tabId === "matchday") await renderMatchday(screenHost);
  else await renderWire(screenHost, ctx);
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
      await go("wire");
    },
  });
}

tabbar.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (!btn) return;
  void go(btn.dataset.tab);
});

document.getElementById("moreClose")?.addEventListener("click", () => {
  openMore(false);
  if (currentTab === "more") {
    currentTab = "wire";
    renderTabbar();
  }
});

document.getElementById("reloadBtn")?.addEventListener("click", () => {
  if (!screenHost.hidden) void go(currentTab === "more" ? "wire" : currentTab);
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
  await go("wire");
}

void boot();
