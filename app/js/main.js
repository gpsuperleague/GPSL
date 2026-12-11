/**
 * App mode shell — hosts local HTML copies under app/pages/ (not live site links).
 * Full browser UI was copied in; we strip / replace screens over time.
 * Re-sync copies: powershell -File app/sync-pages.ps1
 *
 * Serve from repo root (pages load ../../js|css|images from the site):
 *   python -m http.server 5173 --directory .
 *   → http://127.0.0.1:5173/app/
 */
import { supabase, getSessionUser, waitForSession } from "./supabase.js";
import { PRIMARY_TABS, MORE_SECTIONS } from "./pages.js";
import { renderLogin } from "./screens/login.js";

const loginHost = document.getElementById("loginHost");
const frameWrap = document.getElementById("frameWrap");
const frame = document.getElementById("siteFrame");
const tabbar = document.getElementById("tabbar");
const moreSheet = document.getElementById("moreSheet");
const moreBody = document.getElementById("moreBody");
const appTop = document.getElementById("appTop");

let currentTab = "wire";
let currentHref = PRIMARY_TABS.find((t) => t.id === "wire").href;

function setAuthedUi(on) {
  loginHost.hidden = on;
  frameWrap.hidden = !on;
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

function renderMoreSheet() {
  moreBody.innerHTML = MORE_SECTIONS.map((sec) => {
    const links = sec.items
      .map(
        (it) =>
          `<button type="button" class="more-link" data-href="${it.href}" data-external="${
            it.external ? "1" : "0"
          }">${it.label}</button>`
      )
      .join("");
    return `<section class="more-sec"><h2>${sec.title}</h2><div class="more-grid">${links}</div></section>`;
  }).join("");
}

function openMore(open) {
  moreSheet.hidden = !open;
  document.body.classList.toggle("more-open", open);
}

function navigate(href, { tabId = null } = {}) {
  if (!href) {
    openMore(true);
    currentTab = "more";
    renderTabbar();
    return;
  }
  openMore(false);
  currentHref = href;
  if (tabId) currentTab = tabId;
  else {
    const match = PRIMARY_TABS.find((t) => t.href && href.startsWith(t.href.split("?")[0]));
    currentTab = match?.id || "more";
  }
  renderTabbar();
  // Bust cache lightly so room query changes always load
  const joiner = href.includes("?") ? "&" : "?";
  frame.src = `${href}${joiner}_app=1`;
}

function showLogin() {
  setAuthedUi(false);
  openMore(false);
  renderLogin(loginHost, {
    onSignedIn: async () => {
      await waitForSession();
      setAuthedUi(true);
      renderTabbar();
      navigate(PRIMARY_TABS[0].href, { tabId: "wire" });
    },
  });
}

tabbar.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-tab]");
  if (!btn) return;
  const tab = PRIMARY_TABS.find((t) => t.id === btn.dataset.tab);
  if (!tab) return;
  if (tab.id === "more") {
    openMore(true);
    currentTab = "more";
    renderTabbar();
    return;
  }
  navigate(tab.href, { tabId: tab.id });
});

moreBody.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-href]");
  if (!btn) return;
  const href = btn.dataset.href;
  if (btn.dataset.external === "1") {
    window.location.href = href;
    return;
  }
  navigate(href);
});

document.getElementById("moreClose")?.addEventListener("click", () => openMore(false));
document.getElementById("reloadBtn")?.addEventListener("click", () => {
  if (frame.src) frame.src = frame.src;
});
document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  await supabase.auth.signOut();
  showLogin();
});

async function boot() {
  renderMoreSheet();
  renderTabbar();

  // Copies live under app/pages; shared css/js/images still resolve from repo root.
  try {
    const probe = await fetch("./pages/chat.html", { method: "HEAD", cache: "no-store" });
    if (!probe.ok) throw new Error("missing");
  } catch {
    setAuthedUi(false);
    loginHost.hidden = false;
    loginHost.innerHTML = `
      <section class="screen screen-login">
        <div class="login-hero">
          <h1>GPSL App</h1>
          <p class="login-foot" style="text-align:left;max-width:28rem;margin:12px auto;">
            Missing <code>app/pages/</code> copies, or not serving the <b>repo root</b>.<br/><br/>
            Re-sync: <code>powershell -File app/sync-pages.ps1</code><br/><br/>
            Serve root, open <code>/app/</code>:<br/>
            <code>python -m http.server 5173 --directory .</code><br/>
            <code>http://127.0.0.1:5173/app/</code>
          </p>
        </div>
      </section>`;
    return;
  }

  const user = await getSessionUser();
  if (!user) {
    showLogin();
    return;
  }
  setAuthedUi(true);
  navigate(PRIMARY_TABS[0].href, { tabId: "wire" });
}

void boot();
