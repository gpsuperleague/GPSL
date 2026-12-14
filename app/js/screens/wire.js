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

function relWhen(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h`;
  return formatWhen(iso);
}

async function mountWire(root, { panel = false } = {}) {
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
      clearBtn.hidden = !items.length;
      setStatus(status, "");

      if (!cutoffs.length && !items.length) {
        body.innerHTML = `<p class="empty">All quiet — no outbids, results, or cutoffs right now.</p>`;
        return;
      }

      body.innerHTML = `
        ${
          cutoffs.length
            ? `<h2 class="section-title">Cutoffs</h2>
               <ul class="cw-list">${cutoffs
                 .map((c) => {
                   const badge = CUTOFF_BADGE[c.kind] || "CUTOFF";
                   const sev =
                     c.severity === "urgent" || c.severity === "warn"
                       ? ` is-${c.severity}`
                       : "";
                   return (
                     `<li class="cw-row${sev}">` +
                     `<span class="cw-badge">${escapeHtml(badge)}</span>` +
                     `<div class="cw-main">` +
                     `<div class="cw-title">${escapeHtml(c.title || c.kind || "Cutoff")}</div>` +
                     (c.detail
                       ? `<div class="cw-detail">${escapeHtml(c.detail)}</div>`
                       : "") +
                     `</div>` +
                     `<div class="cw-when">${escapeHtml(formatWhen(c.at))}</div>` +
                     `</li>`
                   );
                 })
                 .join("")}</ul>`
            : ""
        }
        ${
          items.length
            ? `<h2 class="section-title">Alerts</h2>
               <ul class="cw-list">${items
                 .map((it) => {
                   const badge = KIND_BADGE[it.kind] || "ALERT";
                   const market = MARKET_LABEL[it.market] || "";
                   return (
                     `<li class="cw-row" data-id="${escapeHtml(String(it.id))}">` +
                     `<span class="cw-badge cw-badge-alert">${escapeHtml(badge)}</span>` +
                     `<div class="cw-main">` +
                     (market
                       ? `<div class="cw-market">${escapeHtml(market)}</div>`
                       : "") +
                     `<div class="cw-title">${escapeHtml(itemBlurb(it))}</div>` +
                     `</div>` +
                     `<div class="cw-when">${escapeHtml(relWhen(it.updated_at || it.created_at))}</div>` +
                     `<button type="button" class="cw-x" data-dismiss="${escapeHtml(
                       String(it.id)
                     )}" aria-label="Dismiss">✕</button>` +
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
export function renderWirePanel(root) {
  return mountWire(root, { panel: true });
}
