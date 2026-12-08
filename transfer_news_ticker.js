/**
 * Transfer / league news ticker — gold/black brand + RTL marquee under nav actions.
 * Transfer window months: June, July, August, January.
 * League join/leave stories show year-round via gpsl_league_ticker_feed.
 *
 * Test: dashboard.html?transfer_news_test=august
 */

import { supabase } from "./supabase_client.js";

const REFRESH_MS = 120_000;
const WINDOW_MONTHS = new Set(["june", "july", "august", "january"]);

let __refreshTimer = null;
let __stories = [];

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function testForceMonth() {
  try {
    const q = new URLSearchParams(window.location.search || "");
    const raw = (q.get("transfer_news_test") || "").toLowerCase().trim();
    if (WINDOW_MONTHS.has(raw)) return raw;
    if (raw === "1" || raw === "true") return "june";
  } catch {
    /* ignore */
  }
  return null;
}

function demoStories(month) {
  const label = month ? String(month).toUpperCase() : "WINDOW";
  return [
    {
      id: "demo-window",
      kind: "window",
      headline: `Transfer window live — ${label}`,
      body: "",
      href: "transfer_center.html",
    },
    {
      id: "demo-1",
      kind: "transfer",
      headline: "DONE DEAL — Demo Striker",
      body: "Arsenal → Chelsea · ₿ 45,000,000",
      href: "transfer_center.html",
    },
    {
      id: "demo-join",
      kind: "join",
      headline: "DONE DEAL — Demo Owner joins GPSL",
      body: "Waiting list",
      href: "waiting_list.html",
    },
    {
      id: "demo-2",
      kind: "draft",
      headline: "DRAFT DEAL — Demo Keeper joins Liverpool",
      body: "Draft auction",
      href: "transfer_center.html",
    },
    {
      id: "demo-3",
      kind: "transfer",
      headline: "DONE DEAL — Demo Midfielder",
      body: "Free agent → Spurs · ₿ 12,500,000",
      href: "transfer_center.html",
    },
    {
      id: "demo-4",
      kind: "rumour",
      headline: "RUMOUR: Demo United are tracking Demo Striker",
      body: "",
      href: "transfer_center.html",
    },
    {
      id: "demo-5",
      kind: "idle",
      headline: "RUMOUR: Demo City owner bans ketchup in the canteen; manager quietly puts it back",
      body: "",
      href: "transfer_center.html",
    },
  ];
}

function storyLabel(story) {
  const h = String(story?.headline || "").trim();
  const b = String(story?.body || "").trim();
  if (h && b) return `${h}  ·  ${b}`;
  return h || b || "League news";
}

function isTransferWindowMonth(d = new Date()) {
  const name = d
    .toLocaleString("en-GB", { month: "long", timeZone: "Europe/London" })
    .toLowerCase();
  return WINDOW_MONTHS.has(name);
}

function mergeStories(primary, secondary, limit = 8) {
  const out = [];
  const seen = new Set();
  for (const list of [primary || [], secondary || []]) {
    for (const s of list) {
      if (!s) continue;
      const key = String(s.id || `${s.kind}:${s.headline}`);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

async function fetchLeagueTickerStories() {
  try {
    const { data, error } = await supabase.rpc("gpsl_league_ticker_feed");
    if (error) {
      console.warn("league ticker feed:", error.message);
      return [];
    }
    if (!data?.visible || !Array.isArray(data.stories)) return [];
    return data.stories;
  } catch (err) {
    console.warn("league ticker feed:", err);
    return [];
  }
}

async function fetchTransferTickerStories(forceMonth) {
  try {
    const args = forceMonth ? { p_force_month: forceMonth } : undefined;
    const { data, error } = await supabase.rpc("gpsl_transfer_news_feed", args);
    if (error) {
      console.warn("transfer news feed:", error.message);
      return [];
    }
    if (!data?.visible || !Array.isArray(data.stories)) return [];
    return data.stories;
  } catch (err) {
    console.warn("transfer news feed:", err);
    return [];
  }
}

/** Sit on the row directly under Calendar / Natter / … / Logout. */
export function ensureTransferNewsStripMount() {
  const nav = document.getElementById("nav");
  if (!nav) return null;

  let el = document.getElementById("transferNewsStrip");
  if (!el) {
    el = document.createElement("div");
    el.id = "transferNewsStrip";
    el.className = "transfer-news-strip";
    el.setAttribute("aria-live", "off");
    el.hidden = true;
  }

  const bar = nav.querySelector(".gpsl-nav-bar");
  const menusRow = nav.querySelector(".gpsl-nav-row-menus");
  const schedule = document.getElementById("seasonScheduleStrip");

  if (bar && menusRow) {
    // Immediately under the menus/actions row, above season schedule
    if (schedule && schedule.parentNode === bar) {
      bar.insertBefore(el, schedule);
    } else if (menusRow.nextSibling) {
      bar.insertBefore(el, menusRow.nextSibling);
    } else {
      bar.appendChild(el);
    }
  } else if (el.parentNode !== nav) {
    if (schedule && schedule.parentNode === nav) {
      nav.insertBefore(el, schedule);
    } else {
      nav.appendChild(el);
    }
  }

  return el;
}

function renderMarqueeTrack(stories) {
  const items = stories
    .map((s) => {
      const href = escapeHtml(s.href || "waiting_list.html");
      const kind = escapeHtml(s.kind || "transfer");
      const label = escapeHtml(storyLabel(s));
      return (
        `<a class="tn-item tn-kind-${kind}" href="${href}">` +
        `<span class="tn-bullet" aria-hidden="true">◆</span>` +
        `<span class="tn-text">${label}</span>` +
        `</a>`
      );
    })
    .join('<span class="tn-sep" aria-hidden="true">|</span>');

  // Duplicate for seamless loop
  return (
    `<div class="tn-track">` +
    `<div class="tn-seq">${items}</div>` +
    `<div class="tn-seq" aria-hidden="true">${items}</div>` +
    `</div>`
  );
}

function brandHtml(mode) {
  if (mode === "league") {
    return (
      `<div class="tn-brand" aria-hidden="true">` +
      `<span class="tn-brand-transfer">LEAGUE</span>` +
      `<span class="tn-brand-chevron">&gt;&gt;</span>` +
      `<span class="tn-brand-news">NEWS</span>` +
      `</div>`
    );
  }
  return (
    `<div class="tn-brand" aria-hidden="true">` +
    `<span class="tn-brand-transfer">TRANSFER</span>` +
    `<span class="tn-brand-chevron">&gt;&gt;</span>` +
    `<span class="tn-brand-news">NEWS</span>` +
    `</div>`
  );
}

function paintMarquee(stories, brandMode) {
  const el = document.getElementById("transferNewsStrip");
  if (!el) return;

  if (!stories.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }

  // Slower marquee — ~12s per story, floor 32s for short lists
  const duration = Math.max(32, stories.length * 12);

  el.innerHTML =
    `<div class="tn-shell">` +
    brandHtml(brandMode) +
    `<div class="tn-viewport">` +
    renderMarqueeTrack(stories) +
    `</div>` +
    `</div>`;

  const track = el.querySelector(".tn-track");
  if (track) {
    track.style.setProperty("--tn-duration", `${duration}s`);
  }

  el.hidden = false;
}

function showStories(stories, brandMode = "transfer") {
  __stories = (stories || []).slice(0, 8);
  paintMarquee(__stories, brandMode);
}

export async function refreshTransferNewsStrip() {
  const el = ensureTransferNewsStripMount();
  if (!el) return;

  const force = testForceMonth();
  const leagueStories = await fetchLeagueTickerStories();

  if (force) {
    let transferStories = await fetchTransferTickerStories(force);
    if (!transferStories.length) transferStories = demoStories(force);
    showStories(mergeStories(transferStories, leagueStories), "transfer");
    return;
  }

  const inWindow = isTransferWindowMonth();
  if (inWindow) {
    const transferStories = await fetchTransferTickerStories();
    const merged = mergeStories(transferStories, leagueStories);
    showStories(merged, "transfer");
    return;
  }

  // Outside transfer months: league join/leave news only
  showStories(leagueStories, "league");
}

export function initTransferNewsStrip() {
  ensureTransferNewsStripMount();
  refreshTransferNewsStrip();

  if (__refreshTimer) return;
  __refreshTimer = setInterval(() => {
    if (document.visibilityState === "hidden") return;
    refreshTransferNewsStrip();
  }, REFRESH_MS);
}
