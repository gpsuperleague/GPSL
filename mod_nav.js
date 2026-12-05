/**
 * Top-nav Mod menu — curated tools for gpsl_site_mods (not full Admin).
 * Keep in sync with agreed Mod scope; bump APP_VERSION after edits.
 *
 * Admin also shows this list ghosted under Admin → Mod menu (preview)
 * so you can see/tweak Mod scope without logging in as a mod.
 */

import { formatNavLabel } from "./nav_label.js";

function L(label, href, hash = null) {
  const item = {
    label,
    href,
    page: href.replace(/\.html.*$/i, "").replace(/-/g, "_"),
  };
  if (hash) item.hash = hash;
  return item;
}

function H(label) {
  return { heading: true, label };
}

export const MOD_NAV_SECTION = {
  id: "mod",
  label: "Mod",
  items: [
    H("Owners"),
    L("Staff alerts", "admin_staff_hub.html", "alerts"),
    L("Discord join order", "admin_owners_discord.html"),
    L("Set Owner Tag", "admin_owners_tag.html"),
    L("Owner holidays", "admin_owner_holidays.html"),
    L("Bring in an owner", "admin_owner_referrals.html"),
    L("Remove Natter", "admin_natter.html"),

    H("Discord & media"),
    L("Discord News Feed", "admin_discord_news.html"),
    L("Discord Friendlies", "admin_discord_friendlies.html"),
    L("Match videos", "admin_match_videos.html"),
    L("Match video reports", "admin_match_video_reports.html"),
    L("Qualifying", "admin_qualifying.html"),
    L("Network incidents", "admin_network_incidents.html"),
    L("Connection ratings", "admin_connection_ratings.html"),
    L("Transfer Gossip", "admin_discord_transfer_gossip.html"),

    H("Season ops"),
    L("Preview club finances", "finances.html"),
    L("Preview club squad", "squad.html"),
    L("Club Season Checklist", "admin_staff_hub.html", "checklist"),
    L("Red card appeal review", "admin_prize_appeals.html"),
  ],
};

/** Flat link items only (no headings). */
export function flattenModNavItems(items = MOD_NAV_SECTION.items) {
  return (items || []).filter((item) => item?.href && !item.heading);
}

function escapeNavText(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Admin preview of the Mod menu. Display only — does not change admin rights. */
export function modViewHref(href) {
  const raw = String(href || "");
  const hashAt = raw.indexOf("#");
  const hash = hashAt >= 0 ? raw.slice(hashAt) : "";
  const base = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  if (/[?&]as=mod(?:&|$)/.test(base)) return raw;
  return `${base}${base.includes("?") ? "&" : "?"}as=mod${hash}`;
}

export function isModViewRequest(search = "") {
  try {
    const q = new URLSearchParams(
      search || (typeof window !== "undefined" ? window.location.search : "")
    );
    return q.get("as") === "mod";
  } catch {
    return false;
  }
}

function modItemHref(item) {
  if (!item?.href) return "#";
  if (item.hash) return `${item.href}#${item.hash}`;
  return item.href;
}

function isModPreviewItemActive(item, pathname) {
  if (!item?.href) return false;
  const file = (pathname || "").toLowerCase().replace(/\\/g, "/").split("/").pop() || "";
  const itemFile = item.href.split("?")[0].split("#")[0].toLowerCase();
  if (file !== itemFile) return false;
  if (!item.hash) return true;
  const hash =
    typeof window !== "undefined" ? (window.location.hash || "").replace("#", "") : "";
  return hash === item.hash;
}

export function modMenuPreviewHasActive(pathname) {
  return flattenModNavItems().some((item) =>
    isModPreviewItemActive(item, pathname)
  );
}

/**
 * Ghosted Mod menu inside Admin dropdown — links still work for admin tweaking.
 * Nested subgroups match the Mod top-nav categories.
 */
export function renderModMenuPreviewHtml(pathname) {
  const items = MOD_NAV_SECTION.items || [];
  if (!items.length) return "";

  const megaOpen = modMenuPreviewHasActive(pathname);
  let html = `<div class="nav-subgroup nav-subgroup-mega nav-subgroup-ghost${
    megaOpen ? " open" : ""
  }" data-nav-subgroup data-mod-preview>`;
  html += `<button type="button" class="nav-subgroup-summary" aria-expanded="${
    megaOpen ? "true" : "false"
  }" title="What Mods see in their Mod menu — open any link to edit that tool">${escapeNavText(
    formatNavLabel("Mod menu (preview)")
  )}</button>`;
  html += `<div class="nav-subgroup-panel nav-subgroup-panel-mega" role="group">`;
  html += `<div class="nav-mod-preview-note">Ghosted view of the Mod top-nav. Links still open for admins.</div>`;

  let panelLabel = "";
  let panelHtml = "";
  let panelOpen = false;

  const flushPanel = () => {
    if (!panelLabel) return;
    html += `<div class="nav-subgroup nav-subgroup-nested${
      panelOpen ? " open" : ""
    }" data-nav-subgroup>`;
    html += `<button type="button" class="nav-subgroup-summary" aria-expanded="${
      panelOpen ? "true" : "false"
    }">${escapeNavText(formatNavLabel(panelLabel))}</button>`;
    html += `<div class="nav-subgroup-panel" role="group">${panelHtml}</div>`;
    html += `</div>`;
    panelLabel = "";
    panelHtml = "";
    panelOpen = false;
  };

  for (const item of items) {
    if (item.heading) {
      flushPanel();
      panelLabel = item.label;
      continue;
    }
    if (!item.href) continue;
    const active = isModPreviewItemActive(item, pathname);
    if (active) panelOpen = true;
    panelHtml += `<a href="${escapeNavText(modItemHref(item))}" class="nav-link nav-link-sub nav-link-ghost${
      active ? " active" : ""
    }">${escapeNavText(formatNavLabel(item.label))}</a>`;
  }
  flushPanel();

  html += `</div></div>`;
  return html;
}

/** Pages mods may open (admin always can). */
export const MOD_ALLOWED_PAGES = new Set(
  flattenModNavItems().map((i) =>
    String(i.href || "")
      .split("?")[0]
      .split("#")[0]
      .toLowerCase()
  )
);

export function isModAllowedPage(pathNorm) {
  const p = String(pathNorm || "")
    .toLowerCase()
    .split("/")
    .pop();
  return MOD_ALLOWED_PAGES.has(p);
}
