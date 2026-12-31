import {
  loadMe,
  loadTransferListings,
  loadTransferWindowOpen,
  loadRecentTransferDeals,
  loadClubBalance,
  loadCalendarStatus,
  nextTransferWindowLabel,
} from "../api.js?v=20261214-gpsl-month";
import { SUPABASE_URL } from "../supabase.js";
import { escapeHtml, formatWhen, formatMoney, setStatus, appPlayerNameLinkHtml } from "../util.js?v=20261231-player-link";
import {
  readAppSquadWalk,
  resumeAppSquadWalkthrough,
} from "../squad_walkthrough.js?v=20261222-app-squad-walk";

function nextWindowLabel(calendar, windowOpen) {
  const month = calendar?.active_gpsl_month || calendar?.next_gpsl_month || "";
  return nextTransferWindowLabel(month, { windowOpen: windowOpen === true });
}

function timeLeft(iso) {
  if (!iso) return "—";
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms)) return formatWhen(iso);
  if (ms <= 0) return "Ended";
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ${mins % 60}m left`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h left`;
}

function cardUrl(id) {
  const key = String(id || "").trim();
  if (!key) return "";
  return `${SUPABASE_URL}/storage/v1/object/public/player-cards/${encodeURIComponent(key)}.png`;
}

function typeLabel(row) {
  const t = String(row.listing_type || "").toLowerCase();
  if (t === "direct") return "Direct";
  if (t === "preview") return "Preview";
  return "Auction";
}

export async function renderTransfers(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-list screen-tm">
      <header class="tm-head">
        <div class="tm-brand">
          <span>TRANSFER</span><i>&gt;&gt;</i><span>MARKET</span>
        </div>
        <p class="screen-sub" id="trSub">GPSL transfer desk</p>
        <button type="button" class="tm-db-link" id="trPlayerDb">Player database</button>
      </header>
      <div class="tm-banner" id="trBanner">
        <div>
          <strong id="trWin">Window</strong>
          <span id="trWinNote">Loading…</span>
        </div>
        <div class="tm-bank" id="trBank" hidden></div>
      </div>
      <div class="tm-stats" id="trStats"></div>
      <div class="search-row">
        <input id="trSearch" type="search" placeholder="Search player or club…" autocomplete="off" />
      </div>
      <div class="app-tabs" id="trFilters" role="tablist">
        <button type="button" class="app-tab is-on" data-filter="open">Live auctions</button>
        <button type="button" class="app-tab" data-filter="pending">Pending window</button>
        <button type="button" class="app-tab" data-filter="review">Seller review</button>
        <button type="button" class="app-tab" data-filter="mine">My club</button>
        <button type="button" class="app-tab" data-filter="deals">Recent deals</button>
      </div>
      <p class="status" id="trStatus">Loading…</p>
      <div id="trBody"></div>
      <div id="trDeals" hidden></div>
      <p class="hint">Read-only for now — place bids on the website Transfer Market.</p>
    </section>
  `;

  const status = root.querySelector("#trStatus");
  const body = root.querySelector("#trBody");
  const dealsEl = root.querySelector("#trDeals");
  const sub = root.querySelector("#trSub");
  const winEl = root.querySelector("#trWin");
  const noteEl = root.querySelector("#trWinNote");
  const statsEl = root.querySelector("#trStats");
  const banner = root.querySelector("#trBanner");
  const bankEl = root.querySelector("#trBank");
  const search = root.querySelector("#trSearch");
  root.querySelector("#trPlayerDb")?.addEventListener("click", () => go?.("gpdb"));

  let open = [];
  let pending = [];
  let review = [];
  let deals = [];
  let myClub = "";
  let windowOpen = null;
  let calendar = null;
  let filter = "open";
  let q = "";

  function playerName(row) {
    return row.player_name || row.Name || row.player_id || "Player";
  }

  function mine(row) {
    if (!myClub) return false;
    const seller = String(row.seller_club_id || "");
    const bidder = String(row.highest_bidder_club_id || "");
    return seller === myClub || bidder === myClub;
  }

  function pool() {
    if (filter === "pending") return pending;
    if (filter === "review") return review;
    if (filter === "mine") {
      return [...open, ...pending, ...review].filter(mine);
    }
    return open;
  }

  function visible() {
    const needle = q.trim().toLowerCase();
    const rows = pool();
    if (!needle) return rows;
    return rows.filter((row) => {
      const hay = `${playerName(row)} ${row.selling_club || ""} ${row.position || ""} ${row.nation || ""}`.toLowerCase();
      return hay.includes(needle);
    });
  }

  function emptyCopy() {
    if (q.trim()) return "No listings match that search.";
    if (filter === "pending") {
      return windowOpen
        ? "Nothing waiting for the next window."
        : `Preview listings will wait here until the ${nextWindowLabel(calendar, windowOpen)} opens.`;
    }
    if (filter === "review") return "No auctions waiting on a seller decision.";
    if (filter === "mine") return "Your club has no listings or high bids right now.";
    if (windowOpen === false) {
      return `The transfer window is closed. Live auctions return in the ${nextWindowLabel(calendar, windowOpen)}. Preview listings can still be queued.`;
    }
    return "No live auctions right now.";
  }

  function renderStats() {
    const bits = [
      ["Live", open.length],
      ["Pending", pending.length],
      ["Review", review.length],
      ["Mine", [...open, ...pending, ...review].filter(mine).length],
    ];
    statsEl.innerHTML = bits
      .map(
        ([label, n]) =>
          `<div class="tm-stat"><span>${escapeHtml(label)}</span><b>${escapeHtml(String(n))}</b></div>`
      )
      .join("");
  }

  function listingCard(row) {
    const live = String(row.status) === "Active";
    const pendingWin = String(row.status) === "Pending Window";
    const reviewRow = /review/i.test(String(row.status || ""));
    const high = row.current_bid != null ? formatMoney(row.current_bid) : "No bids";
    const reserve = row.reserve_price != null ? formatMoney(row.reserve_price) : "—";
    const mv = formatMoney(row.market_value ?? row.player_market_value);
    const min = formatMoney(row.min_bid);
    const when = pendingWin
      ? "Starts with window"
      : reviewRow
        ? "Awaiting seller"
        : timeLeft(row.end_time);
    const mineCls = mine(row) ? " is-mine" : "";
    const img = cardUrl(row.player_id);
    const wage = row.contract_wage != null ? formatMoney(row.contract_wage) : "";
    return (
      `<article class="tm-card${mineCls}">` +
      (img
        ? `<img class="tm-card-img" src="${escapeHtml(img)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />`
        : `<div class="tm-card-img is-empty"></div>`) +
      `<div class="tm-card-main">` +
      `<div class="tm-card-top">` +
      `<strong>${appPlayerNameLinkHtml(row.player_id, playerName(row))}</strong>` +
      `<span class="tm-type">${escapeHtml(typeLabel(row))}</span>` +
      `</div>` +
      `<div class="tm-card-who">${escapeHtml(row.position || "—")} · ${escapeHtml(
        String(row.rating ?? "—")
      )}` +
      (row.nation ? ` · ${escapeHtml(row.nation)}` : "") +
      (row.age != null && row.age !== "" ? ` · ${escapeHtml(String(row.age))}` : "") +
      (row.playstyle ? ` · ${escapeHtml(row.playstyle)}` : "") +
      `</div>` +
      `<div class="tm-card-club">${escapeHtml(row.selling_club || "?")}</div>` +
      `<dl class="tm-facts">` +
      `<div><dt>Value</dt><dd>${escapeHtml(mv)}</dd></div>` +
      `<div><dt>Reserve</dt><dd>${escapeHtml(reserve)}</dd></div>` +
      `<div><dt>High bid</dt><dd>${escapeHtml(high)}</dd></div>` +
      `<div><dt>Min bid</dt><dd>${escapeHtml(min)}</dd></div>` +
      `</dl>` +
      `<div class="tm-card-foot">` +
      `<span>${escapeHtml(when)}</span>` +
      (row.highest_club
        ? `<span>Leader · ${escapeHtml(row.highest_club)}</span>`
        : `<span>${escapeHtml(String(row.bid_count || 0))} bid${Number(row.bid_count) === 1 ? "" : "s"}</span>`) +
      (wage ? `<span>Wage ${escapeHtml(wage)}</span>` : "") +
      `</div>` +
      `</div>` +
      `</article>`
    );
  }

  function render() {
    const dealsView = filter === "deals";
    body.hidden = dealsView;
    dealsEl.hidden = !dealsView;
    if (dealsView) {
      renderDeals();
      return;
    }
    const rows = visible();
    if (!rows.length) {
      body.innerHTML = `<div class="tm-empty"><p>${escapeHtml(emptyCopy())}</p></div>`;
      pinWalkListing();
      return;
    }
    body.innerHTML = `<div class="tm-list">${rows.map(listingCard).join("")}</div>`;
    pinWalkListing();
  }

  function pinWalkListing() {
    const walk = readAppSquadWalk();
    if (walk?.kind !== "list" && walk?.kind !== "preview") return;
    if (body.querySelector("#walkDemoListingRow")) return;
    const preview = walk.kind === "preview";
    const card = document.createElement("article");
    card.id = "walkDemoListingRow";
    card.className = "tm-card is-mine";
    card.innerHTML =
      `<div class="tm-card-img is-empty"></div>` +
      `<div class="tm-card-main">` +
      `<div class="tm-card-top"><strong>E. Squad</strong><span class="tm-type">${preview ? "Preview" : "Auction"}</span></div>` +
      `<div class="tm-card-who">LB · 72</div>` +
      `<div class="tm-card-club">${escapeHtml(myClub || "Your club")}</div>` +
      `<dl class="tm-facts">` +
      `<div><dt>Value</dt><dd>₿ 72,000,000</dd></div>` +
      `<div><dt>Reserve</dt><dd>₿ 72,000,000</dd></div>` +
      `<div><dt>High bid</dt><dd>${preview ? "Interest only" : "No bids"}</dd></div>` +
      `<div><dt>Status</dt><dd>${preview ? "Awaiting window" : "Active"}</dd></div>` +
      `</dl>` +
      `<div class="tm-card-foot"><span>${preview ? "Starts with window" : "≈ 26h"}</span><span>Demo — nothing saved</span></div>` +
      `</div>`;
    let list = body.querySelector(".tm-list");
    if (!list) {
      body.innerHTML = `<div class="tm-list"></div>`;
      list = body.querySelector(".tm-list");
    }
    list?.prepend(card);
  }

  function renderDeals() {
    if (!deals.length) {
      dealsEl.innerHTML = `<p class="empty">No recent completed deals.</p>`;
      return;
    }
    dealsEl.innerHTML = `<ul class="tm-deals">${deals
      .map((d) => {
        const fee = d.fee != null ? formatMoney(d.fee) : "—";
        return (
          `<li>` +
          `<div><b>${appPlayerNameLinkHtml(d.player_id, d.player_name)}</b>` +
          `<span>${escapeHtml(d.from_club)} → ${escapeHtml(d.to_club)}</span></div>` +
          `<em>${escapeHtml(fee)}</em>` +
          `</li>`
        );
      })
      .join("")}</ul>`;
  }

  root.querySelector("#trFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    filter = btn.dataset.filter;
    root.querySelectorAll("#trFilters .app-tab").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.filter === filter);
    });
    render();
  });

  search?.addEventListener("input", () => {
    q = search.value || "";
    render();
  });

  try {
    const me = await loadMe();
    myClub = me?.club_short_name || "";
    const [pack, win, recent, bal, calendarStatus] = await Promise.all([
      loadTransferListings({ limit: 80 }),
      loadTransferWindowOpen(),
      loadRecentTransferDeals({ limit: 8 }),
      myClub ? loadClubBalance(myClub).catch(() => null) : Promise.resolve(null),
      loadCalendarStatus().catch(() => null),
    ]);
    open = pack.open || [];
    pending = pack.pending || [];
    review = pack.review || [];
    deals = recent || [];
    windowOpen = win;
    calendar = calendarStatus;

    banner.classList.toggle("is-open", win === true);
    banner.classList.toggle("is-closed", win === false);
    winEl.textContent = win === true ? "Window open" : win === false ? "Window closed" : "Market";
    noteEl.textContent =
      win === true
        ? "Bidding is live · auctions end on their own clocks"
        : `Next Transfer Window : Opens ${String(nextWindowLabel(calendar, win) || "June").replace(/\s+window$/i, "")}. Preview listings can still be queued.`;
    sub.textContent = `${open.length} live · ${pending.length} pending · ${review.length} review`;
    if (bal?.balance != null) {
      bankEl.hidden = false;
      bankEl.innerHTML = `<span>Bank</span><b>${escapeHtml(formatMoney(bal.balance))}</b>`;
    }
    renderStats();
    setStatus(status, "");
    render();
    const walk = readAppSquadWalk();
    if (walk?.kind === "list" || walk?.kind === "preview") {
      if (walk.kind === "preview") filter = "pending";
      root.querySelectorAll("#trFilters .app-tab").forEach((c) => {
        c.classList.toggle("is-on", c.dataset.filter === filter);
      });
      render();
      pinWalkListing();
      resumeAppSquadWalkthrough({
        goPage: (page) => go?.(page === "market" ? "transfers" : "squad"),
        onExit: () => go?.("squad"),
        paint: () => pinWalkListing(),
      });
    }
  } catch (err) {
    setStatus(status, err?.message || "Could not load transfers", true);
  }
}
