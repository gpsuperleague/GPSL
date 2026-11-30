import { supabase, initGlobal } from "./global.js";
import { loadClubsMap, fullClubName } from "./clubs_lookup.js";
import { formatMoney } from "./competition.js";
import { managerWeeklyWage } from "./manager_economics.js";

function managerWageText(mgr) {
  const weekly = managerWeeklyWage(mgr);
  return weekly > 0 ? `${formatMoney(weekly)}/wk` : "—";
}
import {
  parseMoneyInput,
  setMoneyInputValue,
  wireMoneyBidInput,
} from "./money_input.js";
import { mountClubBankBalance } from "./club_bank_balance_ui.js";
import { openManagerCard } from "./manager_card.js?v=20261009-mgr-card";

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function refreshAdvisoryBudget() {
  if (!currentClub) return;
  mountClubBankBalance("clubBankBalance", {
    clubShortName: currentClub,
    advisory: true,
  }).catch((err) => console.warn("advisory transfer budget:", err));
}

let currentClub = null;
/** True when this club already has a signed manager (cannot bid on market). */
let clubHasManager = false;
let selectedListing = null;
/** Manager ids with a live draft-auction listing. Market rows for these stay grey. */
let inDraftIds = new Set();
let currentMinBid = 0;
let bidAmountControl = null;

function getBidInput() {
  return document.getElementById("bidAmount");
}

function formatEndTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London" });
}

function sameBidAmount(a, b) {
  const left = Number(a);
  const right = Number(b);
  return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) < 0.5;
}

function bidsForListing(bidsByListing, listingId) {
  return bidsByListing.get(Number(listingId)) || [];
}

function highBidPlacedAt(listing, bids) {
  const amount = listing?.current_highest_bid;
  const bidder = listing?.current_highest_bidder;
  if (amount == null || amount === "" || !bidder) return null;
  const matches = (bids || []).filter(
    (b) => b.bidder_club_id === bidder && sameBidAmount(b.bid_amount, amount)
  );
  matches.sort((a, b) => new Date(b.bid_time) - new Date(a.bid_time));
  return matches[0]?.bid_time || null;
}

function highestBidderLabel(listing, userBidListingIds) {
  const bidder = listing?.current_highest_bidder;
  if (!bidder) return "—";
  const name = fullClubName(bidder) || bidder;
  if (currentClub && bidder === currentClub) return `${escapeHtml(name)} (you're leading)`;
  if (userBidListingIds.has(Number(listing.id))) return `${escapeHtml(name)} (outbid)`;
  return escapeHtml(name);
}

async function loadBidsByListing(listingIds) {
  const map = new Map();
  const ids = [...new Set(listingIds.map((id) => Number(id)).filter((id) => id > 0))];
  if (!ids.length) return map;

  const { data, error } = await supabase
    .from("Manager_Transfer_Bids")
    .select("id, listing_id, bidder_club_id, bid_amount, bid_time")
    .in("listing_id", ids)
    .order("bid_time", { ascending: false });

  if (error) {
    console.warn("Manager bid history:", error.message);
    return map;
  }

  for (const bid of data || []) {
    const key = Number(bid.listing_id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(bid);
  }
  return map;
}

function renderBidHistory(bids) {
  const body = document.getElementById("bidHistoryBody");
  if (!body) return;
  const rows = [...(bids || [])].sort((a, b) => {
    const t = new Date(b.bid_time).getTime() - new Date(a.bid_time).getTime();
    if (t) return t;
    return Number(b.bid_amount || 0) - Number(a.bid_amount || 0);
  });
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="3">No bids yet.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((b) => {
      const club = fullClubName(b.bidder_club_id) || b.bidder_club_id || "—";
      const you = currentClub && b.bidder_club_id === currentClub ? " (you)" : "";
      return `<tr>
        <td>${escapeHtml(club)}${you}</td>
        <td>${formatMoney(b.bid_amount)}</td>
        <td>${escapeHtml(formatEndTime(b.bid_time))}</td>
      </tr>`;
    })
    .join("");
}

function updateHasManagerBanner() {
  const el = document.getElementById("hasManagerBanner");
  if (!el) return;
  if (!currentClub) {
    el.hidden = true;
    return;
  }
  if (clubHasManager) {
    el.hidden = false;
    el.textContent =
      "Your club already has a manager — bidding is locked. Sack or transfer them before hiring another.";
  } else {
    el.hidden = true;
    el.textContent = "";
  }
}

async function refreshClubManagerState() {
  if (!currentClub) {
    clubHasManager = false;
    updateHasManagerBanner();
    return;
  }

  const [{ data: club }, { data: contracted }] = await Promise.all([
    supabase
      .from("Clubs")
      .select("manager_id")
      .eq("ShortName", currentClub)
      .maybeSingle(),
    supabase
      .from("Managers")
      .select("id")
      .eq("contracted_club", currentClub)
      .limit(1)
      .maybeSingle(),
  ]);

  clubHasManager = club?.manager_id != null || contracted?.id != null;
  updateHasManagerBanner();
}

/** Keep FA board topped up to 10 during June/July/August/January. */
async function keepaliveFaBoard() {
  try {
    const { error } = await supabase.rpc("manager_window_fa_keepalive");
    if (error) {
      console.warn("Manager FA keepalive skipped:", error.message);
    }
  } catch (err) {
    console.warn("Manager FA keepalive skipped:", err);
  }
}

async function loadListings() {
  const nowIso = new Date().toISOString();
  const [activeRes, previewRes, draftRes] = await Promise.all([
    supabase
      .from("Manager_Transfer_Listings")
      .select("*, Managers(name, rating, market_value, weekly_wage)")
      .eq("status", "Active")
      .neq("listing_type", "draft")
      .gt("end_time", nowIso)
      .order("end_time", { ascending: true }),
    supabase
      .from("Manager_Transfer_Listings")
      .select("*, Managers(name, rating, market_value, weekly_wage)")
      .eq("status", "Pending Window")
      .eq("listing_type", "standard")
      .order("created_at", { ascending: true }),
    supabase
      .from("Manager_Transfer_Listings")
      .select("manager_id")
      .eq("listing_type", "draft")
      .eq("status", "Active"),
  ]);
  const error = activeRes.error || previewRes.error;
  const listings = [...(previewRes.data || []), ...(activeRes.data || [])];
  inDraftIds = new Set(
    (draftRes.data || []).map((row) => Number(row.manager_id)).filter((id) => id > 0)
  );

  const body = document.getElementById("listingsBody");
  if (!body) return;

  if (error) {
    body.innerHTML = `<tr><td colspan="10">Error: ${error.message}</td></tr>`;
    return;
  }

  if (!listings?.length) {
    body.innerHTML =
      `<tr><td colspan="10">No active manager listings. ` +
      `During June / July / August / January the league FA board should show 10 free agents — ` +
      `refresh in a moment, or ask admin to restock the Manager FA board.</td></tr>`;
    return;
  }

  const bidsByListing = await loadBidsByListing(listings.map((l) => l.id));
  const userBidListingIds = new Set();
  if (currentClub) {
    for (const [listingId, bids] of bidsByListing) {
      if (bids.some((b) => b.bidder_club_id === currentClub)) userBidListingIds.add(listingId);
    }
  }

  body.innerHTML = listings
    .map((l) => {
      const mgr = l.Managers || {};
      const seller = l.seller_club_id
        ? fullClubName(l.seller_club_id)
        : l.listing_type === "window_fa"
          ? "League FA"
          : "Free agent";
      const ownListing = currentClub && l.seller_club_id === currentClub;
      const awaiting = l.status === "Pending Window";
      const drafting = inDraftIds.has(Number(l.manager_id));
      const canBid = !drafting && !awaiting && currentClub && !ownListing && !clubHasManager;
      const listingBids = bidsForListing(bidsByListing, l.id);
      const hasHighBid = l.current_highest_bid != null && l.current_highest_bid !== "";
      const highBidHtml = hasHighBid
        ? `<button type="button" class="high-bid-link" data-id="${l.id}" title="View bids">${formatMoney(l.current_highest_bid)}</button>`
        : "—";
      const placedAt = highBidPlacedAt(l, listingBids);
      let actionHtml = "";
      if (drafting) {
        actionHtml = `<a class="muted mgr-draft-link" href="manager_draftauction_manager.html?manager=${encodeURIComponent(l.manager_id)}&view=1" title="In the manager draft auction. Bidding stays there until that auction ends.">In draft</a>`;
      } else if (awaiting && ownListing) {
        actionHtml = `<button class="button secondary takeoff-btn" data-manager="${l.manager_id}">Take off</button>`;
      } else if (awaiting) {
        actionHtml = `<span class="muted" title="Bidding starts when the window opens">Awaiting window</span>`;
      } else if (canBid) {
        actionHtml = `<button class="button bid-btn" data-id="${l.id}">Bid</button>`;
      } else if (clubHasManager && currentClub && !ownListing) {
        actionHtml = `<span class="muted" title="Sack or transfer your current manager first">Has manager</span>`;
      }
      const nameCell = l.manager_id
        ? `<a href="manager_career.html?manager=${encodeURIComponent(l.manager_id)}" class="mgr-card-link" data-listing="${l.id}" title="View manager card">${escapeHtml(mgr.name || "Manager")}</a>`
        : escapeHtml(mgr.name || "—");
      return `<tr class="${drafting ? "mgr-in-draft" : ""}">
        <td>${nameCell}</td>
        <td>${mgr.rating ?? "—"}</td>
        <td>${seller}</td>
        <td>${formatMoney(l.market_value ?? mgr.market_value)}</td>
        <td title="Weekly wage. Season salary at Close Finances is this × 52.">${managerWageText(mgr)}</td>
        <td>${highBidHtml}</td>
        <td>${highestBidderLabel(l, userBidListingIds)}</td>
        <td>${placedAt ? formatEndTime(placedAt) : "—"}</td>
        <td>${awaiting ? `Awaiting ${escapeHtml(l.metadata?.label || "window")}` : formatEndTime(l.end_time)}</td>
        <td>${actionHtml}<button type="button" class="bids-link" data-id="${l.id}">Bids</button></td>
      </tr>`;
    })
    .join("");

  body.querySelectorAll(".takeoff-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const managerId = Number(btn.dataset.manager);
      if (!managerId) return;
      if (!confirm("Take this manager off the preview list?")) return;
      btn.disabled = true;
      const { error: cancelErr } = await supabase.rpc("manager_cancel_preview_listing", {
        p_manager_id: managerId,
      });
      if (cancelErr) {
        alert(cancelErr.message || "Could not take the listing off.");
        btn.disabled = false;
        return;
      }
      await loadListings();
    });
  });

  body.querySelectorAll(".bid-btn").forEach((btn) => {
    btn.addEventListener("click", () =>
      openBidModal(listings.find((x) => x.id === Number(btn.dataset.id)), {
        bids: bidsForListing(bidsByListing, btn.dataset.id),
      })
    );
  });

  body.querySelectorAll(".high-bid-link, .bids-link").forEach((btn) => {
    btn.addEventListener("click", () =>
      openBidModal(listings.find((x) => x.id === Number(btn.dataset.id)), {
        viewOnly: true,
        bids: bidsForListing(bidsByListing, btn.dataset.id),
      })
    );
  });

  body.querySelectorAll(".mgr-card-link").forEach((a) => {
    a.addEventListener("click", (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      const listing = listings.find((x) => x.id === Number(a.dataset.listing));
      if (!listing) return;
      const ownListing = currentClub && listing.seller_club_id === currentClub;
      const awaiting = listing.status === "Pending Window";
      const drafting = inDraftIds.has(Number(listing.manager_id));
      const canBid = !drafting && !awaiting && currentClub && !ownListing && !clubHasManager;
      openManagerCard(listing.manager_id, {
        onBid: canBid
          ? () =>
              openBidModal(listing, {
                bids: bidsForListing(bidsByListing, listing.id),
              })
          : null,
      });
    });
  });
}

function listingMinBid(listing) {
  const mgr = listing?.Managers || {};
  const high = Number(listing?.current_highest_bid) || 0;
  const mv = Number(listing?.market_value) || Number(mgr.market_value) || 0;
  return high ? Math.max(mv, high + 500000) : mv;
}

function canPlaceBid(listing) {
  if (!listing || !currentClub) return false;
  if (inDraftIds.has(Number(listing.manager_id))) return false;
  if (listing.status === "Pending Window") return false;
  if (listing.seller_club_id === currentClub) return false;
  if (clubHasManager) return false;
  return true;
}

function openBidModal(listing, opts = {}) {
  if (!listing) return;
  const viewOnly = opts.viewOnly === true || !canPlaceBid(listing);
  if (!viewOnly && inDraftIds.has(Number(listing.manager_id))) {
    alert("This manager is in the manager draft auction. Bid there until that auction ends.");
    return;
  }
  if (!viewOnly && listing.status === "Pending Window") {
    alert("This listing is a preview. Bidding starts when the window opens.");
    return;
  }
  if (!viewOnly && clubHasManager) {
    alert(
      "Your club already has a manager — sack or transfer them before bidding on another."
    );
    return;
  }
  selectedListing = viewOnly ? null : listing;
  const mgr = listing.Managers || {};
  currentMinBid = listingMinBid(listing);
  const highBidder = listing.current_highest_bidder
    ? fullClubName(listing.current_highest_bidder) || listing.current_highest_bidder
    : null;
  const placed = highBidPlacedAt(listing, opts.bids || []);

  document.getElementById("bidManagerName").textContent = mgr.name || "Manager";
  document.getElementById("bidHint").textContent = highBidder
    ? `Leading: ${highBidder} at ${formatMoney(listing.current_highest_bid)}, placed ${formatEndTime(placed)}.`
    : `No bids yet. Wage: ${managerWageText(mgr)}.`;
  renderBidHistory(opts.bids || []);

  const form = document.getElementById("bidFormSection");
  const submit = document.getElementById("bidSubmit");
  if (form) form.hidden = viewOnly;
  if (submit) submit.hidden = viewOnly;
  if (!viewOnly) {
    document.getElementById("bidHint").textContent =
      `Wage: ${managerWageText(mgr)} · Minimum bid: ${formatMoney(currentMinBid)}` +
      (highBidder ? ` · Leading: ${highBidder}` : "");
    setMoneyInputValue(getBidInput(), currentMinBid);
    document.getElementById("bidError").textContent = "";
  }
  document.getElementById("bidModal").classList.add("open");
}

async function submitBid() {
  if (!selectedListing) return;
  if (clubHasManager) {
    document.getElementById("bidError").textContent =
      "Your club already has a manager — sack or transfer them before bidding.";
    return;
  }
  const amount = parseMoneyInput(getBidInput()?.value);
  const errEl = document.getElementById("bidError");
  const mgr = selectedListing.Managers || {};

  if (amount < currentMinBid) {
    errEl.textContent = `Minimum bid is ${formatMoney(currentMinBid)}.`;
    return;
  }

  const { error } = await supabase.rpc("manager_place_bid", {
    p_listing_id: selectedListing.id,
    p_amount: amount,
  });
  if (error) {
    errEl.textContent = error.message;
    return;
  }

  document.getElementById("bidModal").classList.remove("open");
  selectedListing = null;
  alert(
    `Bid placed: ${formatMoney(amount)} for ${mgr.name || "manager"}.\n\nThe listing will update with your new highest bid.`
  );
  await refreshClubManagerState();
  await loadListings();
  refreshAdvisoryBudget();
}

function wireBidModalControls() {
  const input = getBidInput();
  bidAmountControl = wireMoneyBidInput(input, {
    min: () => currentMinBid,
  });

  document.querySelectorAll("#bidModal .inc-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      bidAmountControl?.adjust(Number(btn.dataset.delta) || 0);
    });
  });

  document.querySelectorAll("#bidModal .dec-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      bidAmountControl?.adjust(Number(btn.dataset.delta) || 0);
    });
  });

  document.getElementById("bidQuickMin")?.addEventListener("click", () => {
    if (!selectedListing) return;
    currentMinBid = listingMinBid(selectedListing);
    bidAmountControl?.set(currentMinBid);
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  await initGlobal();
  await loadClubsMap();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  const { data: club } = await supabase
    .from("Clubs")
    .select("ShortName, manager_id")
    .eq("owner_id", user.id)
    .maybeSingle();
  currentClub = club?.ShortName || null;
  clubHasManager = club?.manager_id != null;

  await refreshClubManagerState();
  refreshAdvisoryBudget();

  wireBidModalControls();

  document.getElementById("bidCancel")?.addEventListener("click", () => {
    document.getElementById("bidModal").classList.remove("open");
    selectedListing = null;
  });
  document.getElementById("bidSubmit")?.addEventListener("click", submitBid);

  await keepaliveFaBoard();
  await loadListings();
  setInterval(loadListings, 30000);
});
