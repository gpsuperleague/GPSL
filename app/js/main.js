import { supabase, getSessionUser } from "./supabase.js";
import { renderLogin } from "./screens/login.js";
import { renderHome } from "./screens/home.js";
import { renderInbox } from "./screens/inbox.js";
import { renderChat } from "./screens/chat.js";
import { renderCalendar } from "./screens/calendar.js";
import { renderMatchday } from "./screens/matchday.js";

const TABS = [
  { id: "home", label: "Wire", icon: "⚡" },
  { id: "inbox", label: "Inbox", icon: "📥" },
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "calendar", label: "Cal", icon: "📅" },
  { id: "matchday", label: "MD", icon: "⚽" },
];

const appEl = document.getElementById("app");
const tabbarEl = document.getElementById("tabbar");
let currentUser = null;
let currentTab = "home";

function setTabbarVisible(show) {
  tabbarEl.hidden = !show;
  document.body.classList.toggle("has-tabs", show);
}

function renderTabbar() {
  tabbarEl.innerHTML = TABS.map(
    (t) =>
      `<button type="button" class="tab${t.id === currentTab ? " active" : ""}" data-tab="${t.id}">` +
      `<span class="tab-ico" aria-hidden="true">${t.icon}</span>` +
      `<span class="tab-label">${t.label}</span>` +
      `</button>`
  ).join("");
}

async function go(tabId) {
  if (!TABS.some((t) => t.id === tabId)) tabId = "home";
  currentTab = tabId;
  renderTabbar();
  appEl.innerHTML = "";
  if (tabId === "home") await renderHome(appEl, { go });
  else if (tabId === "inbox") await renderInbox(appEl);
  else if (tabId === "chat") await renderChat(appEl);
  else if (tabId === "calendar") await renderCalendar(appEl);
  else if (tabId === "matchday") await renderMatchday(appEl);
}

function showLogin() {
  setTabbarVisible(false);
  renderLogin(appEl, {
    onSignedIn: async (user) => {
      currentUser = user;
      setTabbarVisible(true);
      await go("home");
    },
  });
}

tabbarEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (!btn) return;
  void go(btn.dataset.tab);
});

document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  await supabase.auth.signOut();
  currentUser = null;
  showLogin();
});

async function boot() {
  const user = await getSessionUser();
  if (!user) {
    showLogin();
    return;
  }
  currentUser = user;
  setTabbarVisible(true);
  renderTabbar();
  await go("home");
}

void boot();
