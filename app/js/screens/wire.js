/**
 * Club Wire (app) — cutoffs + market/result alerts.
 * Uses club_wire_list / club_wire_cutoffs (not owner_calendar_deadlines).
 */
import { loadClubWire, dismissClubWire, loadMe } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

const KIND_BADGE = {
  outbid: "OUTBID",
  offer_accepted: "ACCEPTED",
  offer_rejected: "REJECTED",
  review_needed: "REVIEW",
  under_review: "PENDING",
  review_accepted: "ACCEPTED",
  review_declined: "DECLINED",
  won: "WON",
  lost: "LOST",
  offer_received: "OFFER",
};

const CUTOFF_BADGE = {
  month_lock: "LOCK",
  propose: "PROPOSE",
  late_fee: "LATE FEE",
  reply: "REPLY",
  checkin: "CHECK-IN",
  noshow: "NO-SHOW",
  play_window: "PLAY BY",
  video: "VIDEO",
  video_suspend: "VIDEO PT",
  result_enter: "RESULT",
  result_close: "RESULT",
  result_month: "RESULT",
  result_void: "VOID",
};

const MARKET_LABEL = {
  player_draft: "Draft auction",
  transfer_list: "Transfer list",
  direct_offer: "Direct offer",
  club_auction: "Club auction",
  manager_draft: "Manager draft",
  manager_market: "Manager market",
  special_auction: "Special auction",
  wage_bid: "Wage bid",
};

function itemBlurb(it) {
  return (
    it.title ||
    it.summary ||
    it.body ||
    it.message ||
    it.detail ||
    [MARKET_LABEL[it.market], it.player_name || it.subject].filter(Boolean).join(" · ") ||
    "Alert"
  );
}

function siteHref(href) {
  const h = String(href || "").trim();
  if (!h || h.startsWith("#") || h.startsWith("http") || h.startsWith("../")) return h;
  if (h.includes(".html")) return `../${h.replace(/^\.\//, "")}`;
  return h;
}

function cutoffAction(kind) {
  if (kind === "video" || kind === "video_suspend") return "Upload";
  if (kind === "result_enter") return "Enter";
  if (kind === "result_close") return "Confirm";
  if (kind === "checkin") return "Check in";
  return "Open";
}

function itemAction(kind) {
  if (kind === "outbid") return "Rebid";
  if (kind === "review_needed" || kind === "offer_received") return "Review";
  return "Open";
}

function whenMs(iso) {
  const t = new Date(iso || "").getTime();
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
}

function dueLabel(iso) {
  const when = formatWhen(iso);
  if (!when) return "";
  const mins = Math.round((whenMs(iso) - Date.now()) / 60000);
  if (!Number.isFinite(mins)) return `Due ${when}`;
  if (mins < 0) return `Overdue · ${when}`;
  if (mins < 60) return `Due ${when} · ${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `Due ${when} · ${hrs}h`;
  return `Due ${when}`;
}

function updatedLabel(iso) {
  const when = formatWhen(iso);
  return when ? `Updated ${when}` : "";
}

async function mountWire(root, { panel = false, go } = {}) {
  root.innerHTML = panel
    ? `
      <section class="home-wire-panel">
        <header class="home-wire-head">
          <h2>Club Wire</h2>
          <button type="button" class="btn-ghost" id="wireClear" hidden>Clear</button>
        </header>
        <p class="status" id="wireStatus"></p>
        <div id="wireBody"></div>
      </section>
    `
    : `
    <section class="screen screen-wire">
      <header class="screen-head wire-head">
        <div>
          <h1>Club Wire</h1>
          <p class="screen-sub" id="wireSub">Cutoffs · videos · outbids &amp; results</p>
        </div>
        <button type="button" class="btn-ghost" id="wireClear" hidden>Clear all</button>
      </header>
      <p class="status" id="wireStatus">Loading…</p>
      <div id="wireBody"></div>
    </section>
  `;

  const status = root.querySelector("#wireStatus");
  const body = root.querySelector("#wireBody");
  const sub = root.querySelector("#wireSub");
  const clearBtn = root.querySelector("#wireClear");

  async function refresh() {
    setStatus(status, "Loading…");
    try {
      const [me, wire] = await Promise.all([loadMe(), loadClubWire()]);
      const club = me?.club_short_name || wire.club || "";
      if (sub) {
        sub.textContent = club
          ? `${club} · cutoffs · videos · outbids`
          : "Cutoffs · videos · outbids & results";
      }

      const cutoffs = wire.cutoffs || [];
      const items = wire.items || [];
      clearBtn.hidden = panel ? true : !items.length;
      setStatus(status, "");

      if (!cutoffs.length && !items.length) {
        body.innerHTML = `<p class="empty">${
          panel ? "All quiet." : "All quiet — no outbids, results, or cutoffs right now."
        }</p>`;
        return;
      }

      if (panel) {
        const rows = [
          ...cutoffs.map((c) => ({
            rank: c.severity === "urgent" ? 0 : c.severity === "warn" ? 1 : 2,
            sort: whenMs(c.at),
            title: c.title || c.kind || "Cutoff",
            href: siteHref(c.href),
            action: cutoffAction(c.kind),
            urgent: c.severity === "urgent",
            when: dueLabel(c.at || c.deadline_at || c.due_at),
          })),
          ...items.map((it) => ({
            rank: it.kind === "outbid" || it.kind === "review_needed" ? 0 : 2,
            sort: whenMs(it.updated_at || it.created_at),
            title: itemBlurb(it),
            href: siteHref(it.href),
            action: itemAction(it.kind),
            urgent: it.kind === "outbid" || it.kind === "review_needed",
            when: updatedLabel(it.updated_at || it.created_at),
          })),
        ].sort((a, b) => a.sort - b.sort);
        const shown = rows.slice(0, 3);
        const more = rows.length > shown.length;
        body.innerHTML =
          `<ul class="home-wire-rows">${shown
            .map((row) => {
              const text =
                `<span>${escapeHtml(row.title)}</span>` +
                (row.when ? `<em>${escapeHtml(row.when)}</em>` : "");
              const main = row.href
                ? `<a class="home-wire-main" href="${escapeHtml(row.href)}">${text}</a>`
                : `<div class="home-wire-main">${text}</div>`;
              return (
                `<li class="home-wire-row${row.urgent ? " is-urgent" : ""}">` +
                main +
                (row.href
                  ? `<a class="home-wire-go" href="${escapeHtml(row.href)}">${escapeHtml(row.action)}</a>`
                  : "") +
                `</li>`
              );
            })
            .join("")}</ul>` +
          (more
            ? `<button type="button" class="home-wire-all" id="wireSeeAll">See all ${rows.length} items</button>`
            : "");
        body.querySelector("#wireSeeAll")?.addEventListener("click", () => {
          if (typeof go === "function") go("wire");
        });
        return;
      }

      body.innerHTML = `
        ${
          cutoffs.length
            ? `<h2 class="section-title">Cutoffs</h2>
               <ul class="cw-list">${[...cutoffs]
                 .sort((a, b) => whenMs(a.at) - whenMs(b.at))
                 .map((c) => {
                   const badge = CUTOFF_BADGE[c.kind] || "CUTOFF";
                   const sev =
                     c.severity === "urgent" || c.severity === "warn"
                       ? ` is-${c.severity}`
                       : "";
                   const href = siteHref(c.href);
                   const title = escapeHtml(c.title || c.kind || "Cutoff");
                   return (
                     `<li class="cw-row${sev}">` +
                     `<span class="cw-badge">${escapeHtml(badge)}</span>` +
                     `<div class="cw-main">` +
                     (href
                       ? `<a class="cw-title" href="${escapeHtml(href)}">${title}</a>`
                       : `<div class="cw-title">${title}</div>`) +
                     (c.detail
                       ? `<div class="cw-detail">${escapeHtml(c.detail)}</div>`
                       : "") +
                     `<div class="cw-due">${escapeHtml(dueLabel(c.at || c.deadline_at || c.due_at) || "No deadline")}</div>` +
                     `</div>` +
                     (href
                       ? `<a class="cw-go" href="${escapeHtml(href)}">${escapeHtml(cutoffAction(c.kind))}</a>`
                       : "") +
                     `</li>`
                   );
                 })
                 .join("")}</ul>`
            : ""
        }
        ${
          items.length
            ? `<h2 class="section-title">Alerts</h2>
               <ul class="cw-list">${[...items]
                 .sort(
                   (a, b) =>
                     whenMs(a.updated_at || a.created_at) - whenMs(b.updated_at || b.created_at)
                 )
                 .map((it) => {
                   const badge = KIND_BADGE[it.kind] || "ALERT";
                   const market = MARKET_LABEL[it.market] || "";
                   const href = siteHref(it.href);
                   const title = escapeHtml(itemBlurb(it));
                   return (
                     `<li class="cw-row" data-id="${escapeHtml(String(it.id))}">` +
                     `<span class="cw-badge cw-badge-alert">${escapeHtml(badge)}</span>` +
                     `<div class="cw-main">` +
                     (market
                       ? `<div class="cw-market">${escapeHtml(market)}</div>`
                       : "") +
                     (href
                       ? `<a class="cw-title" href="${escapeHtml(href)}">${title}</a>`
                       : `<div class="cw-title">${title}</div>`) +
                     `<div class="cw-due">${escapeHtml(
                       updatedLabel(it.updated_at || it.created_at) || "No date"
                     )}</div>` +
                     `</div>` +
                     `<div class="cw-row-actions">` +
                     (href
                       ? `<a class="cw-go" href="${escapeHtml(href)}">${escapeHtml(itemAction(it.kind))}</a>`
                       : "") +
                     `<button type="button" class="cw-x" data-dismiss="${escapeHtml(
                       String(it.id)
                     )}" aria-label="Dismiss">✕</button>` +
                     `</div>` +
                     `</li>`
                   );
                 })
                 .join("")}</ul>`
            : ""
        }
      `;

      body.querySelectorAll("[data-dismiss]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await dismissClubWire(Number(btn.dataset.dismiss));
            await refresh();
          } catch (err) {
            setStatus(status, err?.message || "Dismiss failed", true);
          }
        });
      });
    } catch (err) {
      setStatus(status, err?.message || "Could not load Club Wire", true);
    }
  }

  clearBtn.addEventListener("click", async () => {
    try {
      await dismissClubWire(null);
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Clear failed", true);
    }
  });

  await refresh();
}

/** Full Club Wire screen. */
export function renderWire(root) {
  return mountWire(root, { panel: false });
}

/** Home-page wire. Alerts and cutoffs live here, not as a tab. */
export function renderWirePanel(root, { go } = {}) {
  return mountWire(root, { panel: true, go });
}
