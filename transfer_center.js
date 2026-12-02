// ============================================================
// TRANSFER CENTRE — Updated JS
// - Normal listings: 24h + next 19:00 UK. Remove after 24h if no bids. Extend after the 19:00 close if no bids.
// - Direct bids: Accept -> listing + opening bid, Reject -> mark rejected
// - Seller Review: below-reserve auctions + direct bids
// - Active Bids: live auctions only; Awaiting seller: review + direct offers
// ============================================================

import { supabase } from "./supabase_client.js";
import { formatMoney } from "./competition.js";
import { listingRemovalNoteText } from "./player_transfer_status.js?v=20261128-listing-remove";
import {
  initGlobal,
  computeStandardListingEndTime,
  loadGlobalSettings,
  TRANSFER_LISTING_CUTOFF_MESSAGE,
  transferNewListingCutoffActive,
} from "./global.js?v=20261202-listing-cutoff";
import { initGpslInfoTips } from "./gpsl_info_tips.js";
import { getUKNow, isDraftAuctionEnded } from "./draft_engine.js";
import {
  loadClubsMap,
  fullClubName,
  displayClubName,
  clubWithOwnerHtml,
  formatSeasonSaleDestination,
  formatSeasonSaleType,
  seasonSaleDisplayFee,
} from "./clubs_lookup.js?v=20261128-nor-price";
import {
  getBidPlayerId,
  isPendingContractedDirectOffer,
  isBuyerBidOnLiveAuction,
  isBuyerBidAwaitingSellerReview,
} from "./direct_offers.js";
import {
  loadCurrentGpslSeasonLabel,
  playerBlockedSameSeasonTransfer,
  SAME_SEASON_TRANSFER_MESSAGE,
} from "./player_season_transfer.js";
import {
  loadDraftFavouriteIds,
  toggleDraftFavourite,
  favouriteStarChar,
  favouriteButtonLabel,
  isDraftFavouritesAvailable,
  draftFavouritesSetupHint,
} from "./draft_favourites.js";
import {
  loadScoutingTargets,
  SCOUTING_TIER_LABELS,
  isScoutingAvailable,
  scoutingSetupHint,
} from "./scouting_targets.js?v=20260805-owner-scout";
import { playerNameLinkHtml } from "./player_links.js";
import { loadCurrentSeasonStart } from "./finance_transfers.js";
import { formatTimeRemainingHtml, getCountdownParts } from "./countdown_display.js";
import { mountClubBankBalance } from "./club_bank_balance_ui.js";
import {
  loadActiveInjuriesForPlayers,
  formatListingInjuryMarkerHtml,
  loadMatchFitnessForPlayers,
  formatListingMatchFitnessHtml,
} from "./player_discipline.js";
import {
  loadClubSaleMarks,
  notifySaleInterestedClubs,
  loadMyPlayersScoutingInterest,
  scoutingInterestBadgesHtml,
  setClubSaleMark,
} from "./player_sale_interest.js?v=20261104-sale-notify";

/** Current competition season start — scopes Season Signings / Sales / Closed Listings. */
let currentSeasonStartedAt = null;
let sellerDeadlineTicker = null;
/** @type {Map<string, object[]>} */
let tcScoutingInterestByPlayer = new Map();

function playerLinkCell(playerId, player, fallbackName) {
  const pid = String(playerId ?? player?.Konami_ID ?? "").trim();
  const name =
    player?.Name || fallbackName || (pid ? `Player ${pid}` : "Unknown");
  if (!pid) return name;
  return playerNameLinkHtml(pid, name);
}

function escapeTc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const DIRECT_OFFER_REVIEW_MS = 24 * 60 * 60 * 1000;

/** Direct offer: seller has 24 hours from the bid to accept or reject. */
function directOfferReviewDeadlineIso(row) {
  const t = row?.bid_time ? new Date(row.bid_time) : null;
  if (!t || Number.isNaN(t.getTime())) return null;
  return new Date(t.getTime() + DIRECT_OFFER_REVIEW_MS).toISOString();
}

function isDirectOfferReviewExpired(row) {
  const iso = directOfferReviewDeadlineIso(row);
  if (!iso) return false;
  return new Date(iso).getTime() <= Date.now();
}

/** Live countdown + cutoff wall times for seller review windows. */
function sellerDeadlineInnerHtml(iso, emptyLabel = "No timed cutoff") {
  if (!iso) {
    return `<span class="tc-deadline-empty">${emptyLabel}</span>`;
  }
  const end = new Date(iso);
  if (Number.isNaN(end.getTime())) {
    return `<span class="tc-deadline-empty">${emptyLabel}</span>`;
  }
  const parts = getCountdownParts(end);
  const msLeft = end.getTime() - Date.now();
  const urgent = !parts.expired && msLeft > 0 && msLeft < 60 * 60 * 1000;
  const cls = [
    "tc-deadline-live",
    parts.expired ? "tc-deadline-expired" : "",
    urgent ? "tc-deadline-urgent" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `<span class="${cls}" data-deadline="${end.toISOString()}">${formatTimeRemainingHtml(
    end.toISOString()
  )}</span>`;
}

function tickSellerDeadlineCells() {
  document.querySelectorAll(".tc-deadline-live[data-deadline]").forEach((el) => {
    const iso = el.getAttribute("data-deadline");
    if (!iso) return;
    const end = new Date(iso);
    if (Number.isNaN(end.getTime())) return;
    const parts = getCountdownParts(end);
    const msLeft = end.getTime() - Date.now();
    el.classList.toggle("tc-deadline-expired", parts.expired);
    el.classList.toggle(
      "tc-deadline-urgent",
      !parts.expired && msLeft > 0 && msLeft < 60 * 60 * 1000
    );
    el.innerHTML = formatTimeRemainingHtml(iso);
  });
}

function startSellerDeadlineTicker() {
  if (sellerDeadlineTicker) return;
  tickSellerDeadlineCells();
  sellerDeadlineTicker = setInterval(tickSellerDeadlineCells, 1000);
}

document.addEventListener("DOMContentLoaded", async () => {
  initGpslInfoTips();
  await initGlobal();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  document.getElementById("userEmail").textContent = user.email;

  const { data: club } = await supabase
    .from("Clubs")
    .select("*")
    .eq("owner_id", user.id)
    .single();

  await loadClubsMap();

  const shortName = club.ShortName;
  const fullName = fullClubName(shortName) || club.Club || shortName;

  document.getElementById("pageTitle").textContent = `${fullName} — Transfer Centre`;
  document.getElementById("clubBadgeHeader").src =
    `images/club_badges/${shortName}.png`;

  mountClubBankBalance("clubBankBalance", {
    clubShortName: shortName,
    advisory: true,
  }).catch((err) => console.warn("advisory transfer budget:", err));

  currentSeasonStartedAt = await loadCurrentSeasonStart(supabase);

  loadGpdbScoutingSummary(shortName);
  loadDraftFavouritesSection(shortName);
  loadMarkedForSale(shortName);
  loadActiveListings(shortName);
  loadActiveBids(shortName);
  loadAwaitingSellerBids(shortName);
  loadSellerReview(shortName);
  loadClosedListings(shortName);
  loadSeasonSignings(shortName);
  loadSeasonSales(shortName);

  setupListPlayerModal(shortName);
  startSellerDeadlineTicker();

  window.__gpslCurrentSeasonLabel = await loadCurrentGpslSeasonLabel(supabase);

  if (window.location.hash === "#scouting-targets") {
    document.getElementById("scouting-targets")?.scrollIntoView({ behavior: "smooth" });
  }
});

// ============================================================
// HELPERS
// ============================================================

async function fetchPlayersMap(playerIds) {
  if (!playerIds || playerIds.length === 0) return new Map();

  const numericIds = [
    ...new Set(
      playerIds
        .filter((id) => id != null && String(id).trim() !== "")
        .map((id) => Number(id))
        .filter((n) => Number.isFinite(n))
    ),
  ];

  if (numericIds.length === 0) return new Map();

  const { data, error } = await supabase
    .from("Players")
    .select("*")
    .in("Konami_ID", numericIds);

  if (error) {
    console.error("fetchPlayersMap error:", error);
    return new Map();
  }

  const map = new Map();
  for (const p of data || []) {
    map.set(String(p.Konami_ID), p);
  }
  return map;
}

function playerFromMap(map, id) {
  if (id == null || String(id).trim() === "") return null;
  return map.get(String(id)) ?? null;
}

// ============================================================
// GPDB SCOUTING SUMMARY
// ============================================================

async function loadGpdbScoutingSummary(shortName) {
  const el = document.getElementById("gpdbScoutingSummary");
  if (!el) return;

  if (!isScoutingAvailable()) {
    el.innerHTML = `<span class="tc-empty" style="color:#c96;">${scoutingSetupHint()}</span>`;
    return;
  }

  try {
    const rows = await loadScoutingTargets(supabase, shortName);
    if (!rows.length) {
      el.innerHTML =
        '<span class="tc-empty">No GPDB targets yet — star players in GPDB.</span>';
      return;
    }

    const counts = [1, 2, 3, 4].map((tier) => ({
      tier,
      n: rows.filter((r) => Number(r.tier) === tier).length,
    }));

    el.innerHTML = `
      <ul style="margin:0;padding-left:18px;color:#ccc;font-size:14px;line-height:1.6;">
        ${counts
          .map(
            (c) =>
              `<li><b>${SCOUTING_TIER_LABELS[c.tier]}</b>: ${c.n} player${c.n === 1 ? "" : "s"}</li>`
          )
          .join("")}
      </ul>`;
  } catch (err) {
    el.innerHTML = `<span class="tc-empty" style="color:#c96;">${err?.message || "Could not load scouting targets."}</span>`;
  }
}

// ============================================================
// SAVED DRAFT AUCTIONS (favourites)
// ============================================================

async function loadDraftFavouritesSection(shortName) {
  const container = document.getElementById("draftFavouritesContainer");
  if (!container) return;

  container.innerHTML = "Loading…";

  const favouriteIds = await loadDraftFavouriteIds(supabase, shortName);

  if (!isDraftFavouritesAvailable()) {
    container.innerHTML = `<span class="tc-empty" style="color:#c96;">${draftFavouritesSetupHint()}</span>`;
    return;
  }

  if (favouriteIds.size === 0) {
    container.innerHTML =
      '<span class="tc-empty">No saved drafts — star threads on <a href="draftauction.html" class="gpsl-link">Draft Auction</a>.</span>';
    return;
  }

  const playerIdList = [...favouriteIds];
  const players = await fetchPlayersMap(playerIdList);
  const numericIds = playerIdList
    .map((id) => Number(id))
    .filter((n) => Number.isFinite(n));

  const settings = await loadGlobalSettings();
  const draftStart = settings.draftStart;
  const draftEnabled = settings.draftEnabled;
  const nowUK = getUKNow();
  const auctionEnded =
    !draftEnabled || !draftStart || isDraftAuctionEnded(nowUK, draftStart);

  const listingByPlayer = new Map();
  if (numericIds.length > 0) {
    const { data: listings } = await supabase
      .from("Player_Transfer_Listings")
      .select("id, player_id, status")
      .eq("listing_type", "draft")
      .eq("status", "Active")
      .in("player_id", numericIds);

    for (const row of listings || []) {
      listingByPlayer.set(String(row.player_id), row);
    }
  }

  const bidsByPlayer = new Map();
  if (numericIds.length > 0) {
    const { data: bids } = await supabase
      .from("Player_Transfer_Bids")
      .select("direct_bid_id, bidder_club_id, bid_amount")
      .in("direct_bid_id", numericIds)
      .eq("is_direct", true);

    for (const b of bids || []) {
      const key = String(b.direct_bid_id);
      if (!bidsByPlayer.has(key)) bidsByPlayer.set(key, []);
      bidsByPlayer.get(key).push(b);
    }
  }

  const leadingClubShorts = new Set();
  for (const bids of bidsByPlayer.values()) {
    for (const b of bids) leadingClubShorts.add(b.bidder_club_id);
  }

  let clubNameMap = new Map();
  if (leadingClubShorts.size > 0) {
    const { data: clubs } = await supabase
      .from("Clubs")
      .select("ShortName, Club")
      .in("ShortName", [...leadingClubShorts]);
    clubNameMap = new Map((clubs || []).map((c) => [c.ShortName, c.Club]));
  }

  const rowsHtml = playerIdList
    .map((pid) => {
      const player = playerFromMap(players, pid);
      const name = player?.Name || `Player ${pid}`;
      const listing = listingByPlayer.get(pid);
      const playerBids = bidsByPlayer.get(pid) || [];

      let highestText = "None";
      if (playerBids.length) {
        const highest = playerBids.reduce(
          (max, b) => (b.bid_amount > max.bid_amount ? b : max),
          playerBids[0]
        );
        const clubLabel =
          clubNameMap.get(highest.bidder_club_id) || highest.bidder_club_id;
        highestText = `₿ ${Number(highest.bid_amount).toLocaleString("en-GB")} (${clubLabel})`;
      }

      let statusText = "Not in active draft auction";
      let actionHtml = `<a href="draftauction_player.html?player=${encodeURIComponent(pid)}" class="gpsl-link tc-action-link">View</a>`;
      if (listing) {
        statusText = auctionEnded ? "Auction ended" : "Active";
        if (!auctionEnded) {
          actionHtml = `<a href="draftauction_player.html?player=${encodeURIComponent(pid)}" class="gpsl-link tc-action-link">Bid</a>`;
        }
      } else if (!draftEnabled) {
        statusText = "Draft window closed";
      }

      return `
        <tr data-player-id="${pid}">
          <td>
            <button type="button" class="draft-fav-remove fav-on" data-player-id="${pid}" title="${favouriteButtonLabel(true)}" aria-label="${favouriteButtonLabel(true)}">${favouriteStarChar(true)}</button>
          </td>
          <td>${playerLinkCell(pid, player, name)}</td>
          <td>${highestText}</td>
          <td>${statusText}</td>
          <td>${actionHtml}</td>
        </tr>
      `;
    })
    .join("");

  container.innerHTML = `
    <table class="gpsl-table">
      <tr>
        <th>★</th>
        <th>Player</th>
        <th>Highest bid</th>
        <th>Status</th>
        <th></th>
      </tr>
      ${rowsHtml}
    </table>
  `;

  container.querySelectorAll(".draft-fav-remove").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await toggleDraftFavourite(supabase, shortName, btn.dataset.playerId);
        await loadDraftFavouritesSection(shortName);
      } catch (err) {
        console.error(err);
        alert(err.message || "Could not remove saved draft auction.");
      }
    });
  });
}

// ============================================================
// ACTIVE LISTINGS
// ============================================================

async function ensureTcScoutingInterest(playerIds) {
  try {
    const interest = await loadMyPlayersScoutingInterest(supabase, playerIds);
    for (const [pid, clubs] of interest.byPlayer.entries()) {
      tcScoutingInterestByPlayer.set(pid, clubs);
    }
  } catch (err) {
    console.warn("scouting interest:", err);
  }
}

async function loadMarkedForSale(shortName) {
  const container = document.getElementById("markedForSaleContainer");
  const summary = document.getElementById("markedForSaleSummary");
  if (!container) return;
  container.innerHTML = "Loading…";
  if (summary) summary.textContent = "";

  let marksPayload;
  try {
    marksPayload = await loadClubSaleMarks(supabase);
  } catch (err) {
    console.warn("marked for sale:", err);
    container.innerHTML = `<span class="tc-empty" style="color:#c96;">${
      err?.message || "Could not load sale marks — run club_player_sale_marks_scouting_interest_20261103.sql"
    }</span>`;
    return;
  }

  const marks = marksPayload.marks || [];
  const total = Number(marksPayload.totalMarketValue || 0);
  if (summary) {
    summary.innerHTML =
      marks.length === 0
        ? ""
        : `<span class="tc-marked-total">${marks.length} player${
            marks.length === 1 ? "" : "s"
          }</span> · combined market value <span class="tc-marked-total">${formatMoney(
            total
          )}</span>`;
  }

  if (!marks.length) {
    container.innerHTML =
      '<span class="tc-empty">No sale marks yet — Squad → Action → Mark for sale.</span>';
    return;
  }

  const playerIds = marks.map((m) => m.player_id);
  await ensureTcScoutingInterest(playerIds);

  container.innerHTML = `
    <table class="gpsl-table">
      <tr>
        <th>Player</th>
        <th>Pos</th>
        <th>OVR</th>
        <th>MV</th>
        <th>Note</th>
        <th></th>
      </tr>
      ${marks
        .map((m) => {
          const pid = String(m.player_id);
          const name = m.player_name || "Unknown";
          const interest = scoutingInterestBadgesHtml(
            tcScoutingInterestByPlayer.get(pid) || []
          );
          const listed = m.is_listed
            ? `<span class="tc-sale-listed-pill">Listed</span>`
            : "";
          const note = m.note
            ? escapeTc(m.note)
            : "<span style='color:#666;'>—</span>";
          const interestClubs = tcScoutingInterestByPlayer.get(pid) || [];
          const notifyBtn =
            !m.is_listed && interestClubs.length
              ? `<button type="button" class="tc-notify-sale-interest" data-player-id="${escapeTc(
                  pid
                )}" data-count="${interestClubs.length}">Notify ${interestClubs.length}</button>`
              : "";
          return `
            <tr>
              <td>${playerLinkCell(pid, { Konami_ID: pid, Name: name }, name)}${listed}${interest}</td>
              <td>${escapeTc(m.position || "—")}</td>
              <td>${m.overall_rating != null ? escapeTc(m.overall_rating) : "—"}</td>
              <td>${formatMoney(Number(m.market_value || 0))}</td>
              <td style="font-size:12px;color:#aaa;">${note}</td>
              <td style="white-space:nowrap;">
                ${notifyBtn}
                <button type="button" class="tc-clear-sale-mark" data-player-id="${escapeTc(pid)}">Clear</button>
              </td>
            </tr>`;
        })
        .join("")}
    </table>
  `;

  container.querySelectorAll(".tc-notify-sale-interest").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const n = Number(btn.dataset.count) || 0;
      if (
        !confirm(
          `Notify ${n} interested club(s) that you are thinking of listing this player?\n\nOnce per club per day.`
        )
      ) {
        return;
      }
      btn.disabled = true;
      try {
        const res = await notifySaleInterestedClubs(
          supabase,
          btn.dataset.playerId
        );
        if (!res?.ok) {
          alert(res?.detail || res?.reason || "Could not send notifications.");
          return;
        }
        alert(res.detail || `Notified ${res.sent ?? 0} club(s).`);
      } catch (err) {
        alert(err.message || "Could not notify interested clubs.");
      } finally {
        btn.disabled = false;
      }
    });
  });

  container.querySelectorAll(".tc-clear-sale-mark").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await setClubSaleMark(supabase, btn.dataset.playerId, false);
        await loadMarkedForSale(shortName);
      } catch (err) {
        alert(err.message || "Could not clear mark.");
      }
    });
  });
}

async function loadActiveListings(shortName) {
  const container = document.getElementById("activeListingsContainer");
  container.innerHTML = "Loading…";

  const { data: listings } = await supabase
    .from("Player_Transfer_Listings")
    .select("*")
    .eq("seller_club_id", shortName)
    .in("status", ["Active", "Pending Window"])
    .order("created_at", { ascending: false });

  if (!listings || listings.length === 0) {
    container.innerHTML = '<span class="tc-empty">No active listings.</span>';
    return;
  }

  const playerIds = listings.map((l) => l.player_id);
  const listingIds = listings.map((l) => l.id);
  const [players, injuryMap, fitnessResult] = await Promise.all([
    fetchPlayersMap(playerIds),
    loadActiveInjuriesForPlayers(supabase, playerIds),
    loadMatchFitnessForPlayers(supabase, playerIds),
  ]);
  await ensureTcScoutingInterest(playerIds);
  const fitnessMap = fitnessResult.byPlayer;
  let bidsCountMap = new Map();

  if (listingIds.length > 0) {
    const { data: bids } = await supabase
      .from("Player_Transfer_Bids")
      .select("listing_id, status")
      .in("listing_id", listingIds);

    bids?.forEach((b) => {
      if (!b.listing_id) return;
      const status = String(b.status || "active").toLowerCase();
      if (status === "rejected" || status === "cancelled") return;
      const current = bidsCountMap.get(b.listing_id) || 0;
      bidsCountMap.set(b.listing_id, current + 1);
    });
  }

  const now = new Date();

  container.innerHTML = `
    <table class="gpsl-table">
      <tr>
        <th>Player</th>
        <th>Reserve</th>
        <th>Ends</th>
        <th>Actions</th>
      </tr>
      ${listings
        .map((row) => {
          const player = playerFromMap(players, row.player_id);
          const name = player?.Name || "Unknown";
          const reserve = Number(row.reserve_price).toLocaleString("en-GB");
          const pendingWindow = row.status === "Pending Window";
          const endTime = row.end_time ? new Date(row.end_time) : null;
          const started = new Date(row.start_time || row.created_at);
          const dayOpen =
            !Number.isNaN(started.getTime()) &&
            now.getTime() >= started.getTime() + 24 * 60 * 60 * 1000;
          const bidsCount = bidsCountMap.get(row.id) || 0;
          const noBids = bidsCount === 0 && (row.current_highest_bid == null || row.current_highest_bid === "");
          const forced = row.perpetual_renew === true;
          const removalNote = listingRemovalNoteText({
            status: row.status,
            start_time: row.start_time,
            created_at: row.created_at,
            perpetual_renew: forced,
            hasBid: !noBids,
          });
          const injury = injuryMap.get(String(row.player_id));
          const injuryMarker = formatListingInjuryMarkerHtml(injury);
          const fitnessMarker = formatListingMatchFitnessHtml(
            fitnessMap.get(String(row.player_id)),
            injury
          );
          const injuredOut =
            injury &&
            ((Number(injury.matches_out_remaining) || 0) > 0 ||
              injury.phase === "out");
          const rowClass = injury
            ? injuredOut
              ? ' class="listing-row-injured"'
              : ' class="listing-row-recovery"'
            : "";

          let actionsHtml = "";
          const reserveCutUsed = row.reserve_lowered_at != null;
          const forcedNote = forced
            ? `<div style="font-size:11px;color:#e8a87c;margin-top:2px;">Underperformance — auto-relists at MV</div>`
            : "";
          const reserveCutNote = reserveCutUsed
            ? `<div style="font-size:11px;color:#c8b878;margin-top:2px;">Reserve lowered once</div>`
            : "";
          const pendingNote = pendingWindow
            ? `<div style="font-size:11px;color:#e8a87c;margin-top:2px;">Awaiting transfer window — clock starts when it opens</div>`
            : "";

          // Pending window: allow remove before the auction starts
          if (pendingWindow && !forced) {
            actionsHtml = `
              <button class="expire-listing-btn" data-id="${row.id}" data-player-id="${row.player_id}">Remove</button>
            `;
          }

          // After 24 hours with no bids the seller can remove. Extend waits for the 19:00 close.
          if (!pendingWindow && !forced && noBids && (dayOpen || (endTime && now > endTime))) {
            const extend =
              endTime && now > endTime
                ? `<button class="extend-listing-btn" data-id="${row.id}">Extend</button>`
                : "";
            actionsHtml = `
              ${extend}
              <button class="expire-listing-btn" data-id="${row.id}" data-player-id="${row.player_id}">Remove</button>
            `;
          }

          if (!forced && !reserveCutUsed) {
            const safeName = String(name)
              .replace(/&/g, "&amp;")
              .replace(/"/g, "&quot;")
              .replace(/</g, "&lt;");
            actionsHtml += `
              <button class="lower-reserve-btn" data-id="${row.id}" data-name="${safeName}" data-reserve="${Number(row.reserve_price) || 0}">Lower reserve</button>
            `;
          }

          return `
            <tr${rowClass}>
              <td>${playerLinkCell(row.player_id, player, name)}${scoutingInterestBadgesHtml(
                tcScoutingInterestByPlayer.get(String(row.player_id)) || []
              )}${injuryMarker}${fitnessMarker}${forcedNote}${reserveCutNote}${pendingNote}</td>
              <td>₿ ${reserve}</td>
              <td>${
                pendingWindow
                  ? "When window opens"
                  : endTime
                    ? endTime.toLocaleString()
                    : "-"
              }${
                removalNote
                  ? `<div style="font-size:11px;color:#c8b878;margin-top:4px;line-height:1.35;">${removalNote}</div>`
                  : ""
              }</td>
              <td>${actionsHtml}</td>
            </tr>
          `;
        })
        .join("")}
    </table>
  `;

  container.querySelectorAll(".extend-listing-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      extendListing(btn.dataset.id, shortName);
    });
  });

  container.querySelectorAll(".expire-listing-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      expireListing(btn.dataset.id, btn.dataset.playerId, shortName);
    });
  });

  container.querySelectorAll(".lower-reserve-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      lowerListingReserve(
        btn.dataset.id,
        btn.dataset.name,
        btn.dataset.reserve,
        shortName
      );
    });
  });
}

function parseReserveInput(raw) {
  const digits = String(raw || "").replace(/[^\d]/g, "");
  if (!digits) return 0;
  return Number(digits);
}

async function lowerListingReserve(listingId, playerName, currentReserve, shortName) {
  const current = Number(currentReserve) || 0;
  const raw = window.prompt(
    `Lower the reserve for ${playerName || "this player"}.\n` +
      `Current reserve: ₿ ${current.toLocaleString("en-GB")}\n\n` +
      "Enter a lower reserve. You can only do this once, and you cannot raise it later."
  );
  if (raw == null) return;
  const next = parseReserveInput(raw);
  if (!next || next <= 0) {
    alert("Enter a whole reserve above zero.");
    return;
  }
  if (next >= current) {
    alert("The new reserve has to be below the current reserve.");
    return;
  }
  const confirmed = window.confirm(
    `Lower the reserve from ₿ ${current.toLocaleString("en-GB")} to ₿ ${next.toLocaleString("en-GB")}?\n\n` +
      "The auction still runs until it expires. If the leading bid meets the new reserve, the sale completes then."
  );
  if (!confirmed) return;

  const { data, error } = await supabase.rpc("club_lower_listing_reserve", {
    p_listing_id: Number(listingId),
    p_reserve: next,
  });
  if (error) {
    alert(error.message || "Could not lower the reserve.");
    return;
  }
  const meets = data?.meets_reserve === true;
  alert(
    meets
      ? `Reserve is now ₿ ${next.toLocaleString("en-GB")}. The current bid meets it, so the sale completes when the listing expires.`
      : `Reserve is now ₿ ${next.toLocaleString("en-GB")}. A bid has to reach it by the time the listing expires.`
  );
  loadActiveListings(shortName);
}

async function extendListing(listingId, shortName) {
  const settings = await loadGlobalSettings();
  if (transferNewListingCutoffActive(new Date(), settings?.transferWindowOpen === true)) {
    alert(TRANSFER_LISTING_CUTOFF_MESSAGE);
    return;
  }

  const newEnd = computeStandardListingEndTime();

  const newEndIso = newEnd.toISOString();
  await supabase
    .from("Player_Transfer_Listings")
    .update({
      start_time: new Date().toISOString(),
      end_time: newEndIso,
      initial_end_time: newEndIso,
    })
    .eq("id", listingId);

  loadActiveListings(shortName);
}

async function expireListing(listingId, playerId, shortName) {
  const { data: row, error: loadErr } = await supabase
    .from("Player_Transfer_Listings")
    .select("perpetual_renew, status, start_time, created_at, current_highest_bid")
    .eq("id", listingId)
    .maybeSingle();

  if (loadErr || !row) {
    alert(loadErr?.message || "Could not load the listing.");
    return;
  }

  if (row.perpetual_renew) {
    alert(
      "This listing was created after club underperformance. It relists automatically at market value and cannot be removed manually."
    );
    return;
  }

  if (row.status !== "Pending Window") {
    const started = new Date(row.start_time || row.created_at);
    const dayOpen =
      !Number.isNaN(started.getTime()) &&
      Date.now() >= started.getTime() + 24 * 60 * 60 * 1000;
    if (!dayOpen) {
      alert("This listing can be removed 24 hours after it opened, if nobody has bid.");
      return;
    }
    if (row.current_highest_bid != null && row.current_highest_bid !== "") {
      alert("This listing has a bid, so it cannot be removed.");
      return;
    }
  }

  const { data: closed, error } = await supabase
    .from("Player_Transfer_Listings")
    .update({ status: "Closed", transfer_completed: false })
    .eq("id", listingId)
    .select("id");

  if (error) {
    alert(error.message || "Could not remove the listing.");
    return;
  }
  if (!closed?.length) {
    alert("The listing was not removed. Refresh and try again.");
    return;
  }

  loadActiveListings(shortName);
}

// ============================================================
// ACTIVE BIDS (your bids as buyer) — READ ONLY
// ============================================================

async function loadBuyerBidSections(shortName) {
  const { data: bidsRaw } = await supabase
    .from("Player_Transfer_Bids")
    .select("*")
    .eq("bidder_club_id", shortName)
    .eq("status", "active")
    .order("bid_time", { ascending: false });

  const now = getUKNow();
  const settings = await loadGlobalSettings();
  const draftEnded = isDraftAuctionEnded(now, settings.draftStart);
  const filterOpts = { now, draftAuctionEnded: draftEnded };

  const listingIds = [
    ...new Set(
      (bidsRaw || [])
        .map((b) => b.listing_id)
        .filter((id) => id != null)
    ),
  ];

  const listingMap = new Map();
  if (listingIds.length > 0) {
    const { data: listings } = await supabase
      .from("Player_Transfer_Listings")
      .select("*")
      .in("id", listingIds);

    listings?.forEach((l) => listingMap.set(l.id, l));
  }

  const liveBids = [];
  const awaitingBids = [];

  for (const row of bidsRaw || []) {
    const listing = listingMap.get(row.listing_id);
    if (isBuyerBidOnLiveAuction(row, listing, shortName, filterOpts)) {
      liveBids.push(row);
    } else if (
      isBuyerBidAwaitingSellerReview(row, listing, shortName, filterOpts) ||
      isPendingContractedDirectOffer(row)
    ) {
      awaitingBids.push(row);
    }
  }

  return { liveBids, awaitingBids, listingMap };
}

async function renderBuyerBidTable(bids, listingMap, emptyText, options = {}) {
  const showSeller = options.showSeller === true;

  if (!bids.length) {
    return `<span class="tc-empty">${emptyText}</span>`;
  }

  const listingBids = bids.filter((b) => b.listing_id != null);
  const directBids = bids.filter(
    (b) => b.listing_id == null && isPendingContractedDirectOffer(b)
  );

  const playerIds = listingBids
    .map((b) => listingMap.get(b.listing_id)?.player_id)
    .filter((id) => id != null);
  const directIds = directBids.map((b) => getBidPlayerId(b)).filter(Boolean);

  const playersFromListings = await fetchPlayersMap(playerIds);
  const directPlayers = await fetchPlayersMap(directIds);

  return `
    <table class="gpsl-table">
      <tr>
        <th>Player</th>
        <th>Bid</th>
        ${showSeller ? "<th>Seller</th>" : ""}
        <th>Type</th>
        ${showSeller ? '<th class="countdown-col">Seller cutoff</th>' : ""}
        <th>Bid time</th>
      </tr>
      ${bids
        .map((row) => {
          let playerId = "";
          let player = null;
          let typeLabel = "Listing bid";
          let sellerShort = "";
          let deadlineIso = null;

          if (row.listing_id != null) {
            const listing = listingMap.get(row.listing_id);
            playerId = listing?.player_id;
            player = playerFromMap(playersFromListings, playerId);
            sellerShort = String(listing?.seller_club_id || "").trim();
            deadlineIso = listing?.seller_review_deadline || null;
            const st = String(listing?.status || "");
            if (st === "Review" || st === "Seller Review") {
              typeLabel = "Leading — seller review";
            } else if (
              String(listing?.listing_type || "").toLowerCase() === "draft"
            ) {
              typeLabel = "Draft auction";
            } else {
              typeLabel = "Leading — auction live";
            }
          } else if (isPendingContractedDirectOffer(row)) {
            playerId = getBidPlayerId(row);
            player = playerFromMap(directPlayers, playerId);
            sellerShort = String(row.seller_club_id || "").trim();
            typeLabel = "Direct offer — awaiting seller";
            deadlineIso = directOfferReviewDeadlineIso(row);
          }

          const sellerCell = showSeller
            ? `<td>${
                sellerShort
                  ? clubWithOwnerHtml(
                      displayClubName(sellerShort) || sellerShort,
                      sellerShort,
                      "inline"
                    )
                  : "—"
              }</td>`
            : "";

          const cutoffCell = showSeller
            ? `<td class="countdown-cell">${sellerDeadlineInnerHtml(
                deadlineIso,
                "24h from the offer"
              )}</td>`
            : "";

          return `
          <tr>
            <td>${playerLinkCell(playerId, player)}</td>
            <td>₿ ${Number(row.bid_amount).toLocaleString("en-GB")}</td>
            ${sellerCell}
            <td>${typeLabel}</td>
            ${cutoffCell}
            <td>${new Date(row.bid_time).toLocaleString()}</td>
          </tr>
        `;
        })
        .join("")}
    </table>
  `;
}

async function loadActiveBids(shortName) {
  const container = document.getElementById("activeBidsContainer");
  container.innerHTML = "Loading…";

  const { liveBids, listingMap } = await loadBuyerBidSections(shortName);
  container.innerHTML = await renderBuyerBidTable(
    liveBids,
    listingMap,
    "No live high bids right now."
  );
}

async function loadAwaitingSellerBids(shortName) {
  const container = document.getElementById("awaitingSellerBidsContainer");
  if (!container) return;

  container.innerHTML = "Loading…";

  const { awaitingBids, listingMap } = await loadBuyerBidSections(shortName);
  container.innerHTML = await renderBuyerBidTable(
    awaitingBids,
    listingMap,
    "Nothing awaiting the seller.",
    { showSeller: true }
  );
  tickSellerDeadlineCells();
}

// ============================================================
// DIRECT BID ACCEPT / REJECT
// ============================================================

async function acceptDirectBid(bid, shortName) {
  const playerId = getBidPlayerId(bid);
  if (!playerId) {
    console.error("Cannot accept direct bid without player_id", bid);
    alert("This offer is missing a player id. Reject it and ask the buyer to submit again.");
    return;
  }

  if (isDirectOfferReviewExpired(bid)) {
    alert("This offer's 24 hour review window has ended. Reject it to clear it.");
    return;
  }

  const endTime = computeStandardListingEndTime();

  const { data: rpcData, error: rpcError } = await supabase.rpc(
    "accept_direct_offer",
    {
      p_bid_id: bid.bid_id,
      p_end_time: endTime.toISOString(),
    }
  );

  if (rpcError) {
    const msg = String(rpcError.message || "");
    console.error("accept_direct_offer RPC failed:", rpcError);

    if (
      msg.includes("accept_direct_offer") &&
      (msg.includes("Could not find") || msg.includes("schema cache"))
    ) {
      alert(
        "Server function missing. In Supabase SQL Editor, run in order:\n" +
          "1) supabase/sql/sync_listing_high_from_bid.sql\n" +
          "2) supabase/sql/accept_direct_offer.sql\n" +
          "Then try Accept again."
      );
      return;
    }

    alert(msg || "Could not accept direct offer.");
    return;
  }

  console.log("accept_direct_offer OK", rpcData);

  loadSellerReview(shortName);
  loadActiveListings(shortName);
  loadActiveBids(shortName);
}

async function rejectDirectBid(bidId, shortName) {
  await supabase
    .from("Player_Transfer_Bids")
    .update({ status: "rejected" })
    .eq("bid_id", bidId);

  loadSellerReview(shortName);
  loadActiveBids(shortName);
}

async function hydrateListingHighBids(listings) {
  const rows = (listings || []).map((l) => ({ ...l }));
  const needs = rows.filter(
    (l) => l.current_highest_bid == null || !l.current_highest_bidder
  );
  if (!needs.length) return rows;

  const ids = needs.map((l) => l.id).filter((id) => id != null);
  const { data: bids } = await supabase
    .from("Player_Transfer_Bids")
    .select("listing_id, bid_amount, bidder_club_id, status")
    .in("listing_id", ids);

  const bestByListing = new Map();
  for (const b of bids || []) {
    if (String(b.status || "").toLowerCase() !== "active") continue;
    const lid = String(b.listing_id);
    const prev = bestByListing.get(lid);
    if (!prev || Number(b.bid_amount) > Number(prev.bid_amount)) {
      bestByListing.set(lid, b);
    }
  }

  return rows.map((l) => {
    if (l.current_highest_bid != null && l.current_highest_bidder) return l;
    const best = bestByListing.get(String(l.id));
    if (!best) return l;
    return {
      ...l,
      current_highest_bid: best.bid_amount,
      current_highest_bidder: best.bidder_club_id,
    };
  });
}

function sellerReviewDeadlineLabel(listing) {
  return sellerDeadlineInnerHtml(
    listing?.seller_review_deadline,
    "24h from auction end"
  );
}

function isSellerReviewExpired(listing) {
  if (!listing?.seller_review_deadline) return false;
  return new Date(listing.seller_review_deadline) <= new Date();
}

async function acceptBelowReserve(listingId, shortName) {
  const { data, error } = await supabase.rpc("club_accept_below_reserve_sale", {
    p_listing_id: Number(listingId),
  });

  if (error) {
    const msg = String(error.message || "");
    console.error("club_accept_below_reserve_sale:", error);
    if (
      msg.includes("club_accept_below_reserve_sale") &&
      (msg.includes("Could not find") || msg.includes("schema cache"))
    ) {
      alert(
        "Server function missing. Run supabase/sql/transfer_ledger_polish.sql in Supabase, then try again."
      );
      return;
    }
    alert(msg || "Could not accept sale.");
    return;
  }

  console.log("Below-reserve sale accepted", data);
  loadSellerReview(shortName);
  loadClosedListings(shortName);
  loadSeasonSales(shortName);
  loadActiveListings(shortName);
}

async function rejectBelowReserve(listingId, shortName) {
  const { error } = await supabase.rpc("club_reject_below_reserve_sale", {
    p_listing_id: Number(listingId),
  });

  if (error) {
    const msg = String(error.message || "");
    console.error("club_reject_below_reserve_sale:", error);
    if (
      msg.includes("club_reject_below_reserve_sale") &&
      (msg.includes("Could not find") || msg.includes("schema cache"))
    ) {
      alert(
        "Server function missing. Run supabase/sql/transfer_ledger_polish.sql in Supabase, then try again."
      );
      return;
    }
    alert(msg || "Could not reject sale.");
    return;
  }

  loadSellerReview(shortName);
  loadClosedListings(shortName);
  loadActiveListings(shortName);
}

// ============================================================
// SELLER REVIEW (BELOW-RESERVE + DIRECT BIDS)
// ============================================================

async function loadSellerReview(shortName) {
  const container = document.getElementById("sellerReviewContainer");
  container.innerHTML = "Loading…";

  const [listingsRes, bidsRes] = await Promise.all([
    supabase
      .from("Player_Transfer_Listings")
      .select("*")
      .eq("seller_club_id", shortName)
      .in("status", ["Review", "Seller Review"])
      .order("end_time", { ascending: false }),
    supabase
      .from("Player_Transfer_Bids")
      .select("*")
      .eq("seller_club_id", shortName)
      .eq("is_direct", true)
      .is("listing_id", null)
      .order("bid_time", { ascending: false }),
  ]);

  if (listingsRes.error) {
    console.error("Below-reserve listings error:", listingsRes.error);
  }
  if (bidsRes.error) {
    console.error("Seller review load error:", bidsRes.error);
    container.innerHTML = '<span class="tc-empty">Could not load seller review items.</span>';
    return;
  }

  const reviewListings = await hydrateListingHighBids(listingsRes.data || []);
  const bids = (bidsRes.data || []).filter(isPendingContractedDirectOffer);

  if (!reviewListings.length && !bids.length) {
    container.innerHTML =
      '<span class="tc-empty">Nothing to review.</span>';
    return;
  }

  const playerIds = [
    ...reviewListings.map((l) => l.player_id),
    ...bids.map((b) => getBidPlayerId(b)),
  ].filter(Boolean);
  const players = await fetchPlayersMap(playerIds);

  let html = "";

  if (reviewListings.length) {
    html += `<h3 class="tc-review-kicker">Below reserve (${reviewListings.length})</h3>
      <div class="tc-review-list">
        ${reviewListings
          .map((row) => {
            const player = playerFromMap(players, row.player_id);
            const name = player?.Name || "Unknown";
            const reserve = Number(row.reserve_price) || 0;
            const bid = Number(row.current_highest_bid) || 0;
            const shortfall = Math.max(reserve - bid, 0);
            const expired = isSellerReviewExpired(row);
            const locked = playerBlockedSameSeasonTransfer(
              player,
              window.__gpslCurrentSeasonLabel
            );

            const forced = row.perpetual_renew === true;
            const forcedNote = forced
              ? `<div class="tc-review-note">Underperformance listing — relists if rejected</div>`
              : "";

            let actions;
            if (forced) {
              if (!row.current_highest_bidder || bid <= 0) {
                actions = `<span class="tc-review-muted">Awaiting bids</span>`;
              } else {
                actions = `<button class="accept-below-btn" data-id="${row.id}">Accept ₿${bid.toLocaleString("en-GB")}</button>`;
              }
            } else if (!row.current_highest_bidder || bid <= 0) {
              actions = `<button class="reject-below-btn" data-id="${row.id}">Close listing</button>`;
            } else if (locked) {
              actions = `<span class="locked-msg" title="${SAME_SEASON_TRANSFER_MESSAGE}">Signing lock</span>
                 <button class="reject-below-btn" data-id="${row.id}">Reject</button>`;
            } else if (expired) {
              actions = `<span class="tc-review-muted">Review window ended</span>
                 <button class="reject-below-btn" data-id="${row.id}">Reject</button>`;
            } else {
              actions = `<button class="accept-below-btn" data-id="${row.id}">Accept ₿${bid.toLocaleString("en-GB")}</button>
                 <button class="reject-below-btn" data-id="${row.id}">Reject</button>`;
            }

            return `
            <article class="tc-review-card">
              <div class="tc-review-top">
                <div class="tc-review-name">${playerLinkCell(row.player_id, player, name)}</div>
                <div class="tc-review-bidder">${displayClubName(row.current_highest_bidder) || "—"}</div>
              </div>
              ${forcedNote}
              <dl class="tc-review-facts">
                <div><dt>Reserve</dt><dd>${formatMoney(reserve)}</dd></div>
                <div><dt>Best bid</dt><dd>${bid > 0 ? formatMoney(bid) : "—"}</dd></div>
                <div><dt>Short</dt><dd>${shortfall > 0 ? formatMoney(shortfall) : "—"}</dd></div>
              </dl>
              <div class="tc-review-when">${sellerReviewDeadlineLabel(row)}</div>
              <div class="tc-review-actions">${actions}</div>
            </article>`;
          })
          .join("")}
      </div>`;
  }

  if (bids.length) {
    html += `<h3 class="tc-review-kicker">Direct offers (${bids.length})</h3>
      <div class="tc-review-list">
        ${bids
          .map((row) => {
            const pid = getBidPlayerId(row);
            const player = playerFromMap(players, pid);
            const name =
              player?.Name ||
              (pid ? "Unknown" : "Unknown (missing player id on bid)");

            const locked = playerBlockedSameSeasonTransfer(
              player,
              window.__gpslCurrentSeasonLabel
            );
            const offerExpired = isDirectOfferReviewExpired(row);
            const actions = locked
              ? `<span class="locked-msg" title="${SAME_SEASON_TRANSFER_MESSAGE}">Signing lock</span>
                 <button class="reject-direct-btn" data-id="${row.bid_id}">Reject</button>`
              : offerExpired
                ? `<span class="tc-review-muted">Review window ended</span>
                 <button class="reject-direct-btn" data-id="${row.bid_id}">Reject</button>`
                : `<button class="accept-direct-btn" data-id="${row.bid_id}">Accept</button>
                 <button class="reject-direct-btn" data-id="${row.bid_id}">Reject</button>`;

            return `
            <article class="tc-review-card">
              <div class="tc-review-top">
                <div class="tc-review-name">${playerLinkCell(pid, player, name)}</div>
                <div class="tc-review-bidder">${displayClubName(row.bidder_club_id)}</div>
              </div>
              <dl class="tc-review-facts">
                <div><dt>Offer</dt><dd>${formatMoney(row.bid_amount)}</dd></div>
                <div><dt>Received</dt><dd>${new Date(row.bid_time).toLocaleString()}</dd></div>
              </dl>
              <div class="tc-review-when">${sellerDeadlineInnerHtml(
                directOfferReviewDeadlineIso(row),
                "24h from the offer"
              )}</div>
              <div class="tc-review-actions">${actions}</div>
            </article>`;
          })
          .join("")}
      </div>`;
  }

  container.innerHTML = html;

  container.querySelectorAll(".accept-below-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const listingId = btn.dataset.id;
      if (
        !confirm(
          "Accept this below-reserve bid? The player will transfer and funds will settle immediately."
        )
      ) {
        return;
      }
      acceptBelowReserve(listingId, shortName);
    });
  });

  container.querySelectorAll(".reject-below-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      rejectBelowReserve(btn.dataset.id, shortName);
    });
  });

  container.querySelectorAll(".accept-direct-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const bidId = btn.dataset.id;
      const bid = bids.find((b) => String(b.bid_id) === String(bidId));
      if (bid) acceptDirectBid(bid, shortName);
    });
  });

  container.querySelectorAll(".reject-direct-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      rejectDirectBid(btn.dataset.id, shortName);
    });
  });

  tickSellerDeadlineCells();
}

// ============================================================
// CLOSED LISTINGS
// ============================================================

function closedListingsDismissKey(shortName) {
  return `gpsl_tc_closed_dismissed_${String(shortName || "").toUpperCase()}`;
}

function loadClosedDismissedIds(shortName) {
  try {
    const raw = localStorage.getItem(closedListingsDismissKey(shortName));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

function saveClosedDismissedIds(shortName, idSet) {
  try {
    localStorage.setItem(
      closedListingsDismissKey(shortName),
      JSON.stringify([...idSet])
    );
  } catch {
    /* ignore quota */
  }
}

function dismissClosedListing(shortName, listingId) {
  const ids = loadClosedDismissedIds(shortName);
  ids.add(String(listingId));
  saveClosedDismissedIds(shortName, ids);
}

function clearAllClosedListingsView(shortName, listingIds) {
  const ids = loadClosedDismissedIds(shortName);
  for (const id of listingIds) ids.add(String(id));
  saveClosedDismissedIds(shortName, ids);
}

async function loadClosedListings(shortName) {
  const container = document.getElementById("closedListingsContainer");
  const clearBtn = document.getElementById("clearClosedListingsBtn");
  container.innerHTML = "Loading…";
  if (clearBtn) clearBtn.hidden = true;

  let q = supabase
    .from("Player_Transfer_Listings")
    .select("*")
    .eq("seller_club_id", shortName)
    .eq("status", "Closed")
    .order("end_time", { ascending: false });

  if (currentSeasonStartedAt) {
    q = q.gte("end_time", currentSeasonStartedAt);
  }

  const { data: listings } = await q;

  if (!listings || listings.length === 0) {
    container.innerHTML = '<span class="tc-empty">No closed listings this season.</span>';
    return;
  }

  const dismissed = loadClosedDismissedIds(shortName);
  const visible = listings.filter((row) => !dismissed.has(String(row.id)));

  if (!visible.length) {
    container.innerHTML =
      "<i>No closed listings to show (cleared from this view).</i>";
    return;
  }

  if (clearBtn) {
    clearBtn.hidden = false;
    clearBtn.onclick = () => {
      clearAllClosedListingsView(
        shortName,
        visible.map((r) => r.id)
      );
      loadClosedListings(shortName);
    };
  }

  const playerIds = visible.map((l) => l.player_id);
  const players = await fetchPlayersMap(playerIds);

  container.innerHTML = `
    <table class="gpsl-table">
      <tr>
        <th></th>
        <th>Player</th>
        <th>Final price</th>
        <th>Buyer</th>
        <th>Ended</th>
      </tr>
      ${visible
        .map((row) => {
          const player = playerFromMap(players, row.player_id);
          const sold = row.transfer_completed === true;
          const price = Number(
            row.winning_bid ?? row.final_price ?? row.current_highest_bid ?? 0
          );
          const buyer =
            row.winning_club || row.current_highest_bidder || null;
          const priceCell = sold
            ? `₿ ${price.toLocaleString("en-GB")}`
            : price > 0
              ? `Unsold (best ₿ ${price.toLocaleString("en-GB")})`
              : "Unsold";
          return `
        <tr data-closed-id="${row.id}">
          <td>
            <button type="button" class="tc-dismiss-closed" data-dismiss-closed="${row.id}" title="Hide from this list" aria-label="Hide">×</button>
          </td>
          <td>${playerLinkCell(row.player_id, player)}</td>
          <td>${priceCell}</td>
          <td>${sold ? displayClubName(buyer) || buyer || "—" : "—"}</td>
          <td>${new Date(row.end_time).toLocaleString()}</td>
        </tr>
      `;
        })
        .join("")}
    </table>
  `;

  container.querySelectorAll("[data-dismiss-closed]").forEach((btn) => {
    btn.addEventListener("click", () => {
      dismissClosedListing(shortName, btn.getAttribute("data-dismiss-closed"));
      loadClosedListings(shortName);
    });
  });
}

// ============================================================
// SEASON SIGNINGS
// ============================================================

async function loadSeasonSignings(shortName) {
  const container = document.getElementById("seasonSigningsContainer");
  container.innerHTML = "Loading…";

  let q = supabase
    .from("Transfer_History")
    .select("*")
    .eq("buyer_club_id", shortName)
    .order("transfer_time", { ascending: false });

  if (currentSeasonStartedAt) {
    q = q.gte("transfer_time", currentSeasonStartedAt);
  }

  const { data: transfers } = await q;

  if (!transfers || transfers.length === 0) {
    container.innerHTML = '<span class="tc-empty">No signings this season.</span>';
    return;
  }

  const playerIds = transfers.map((t) => t.player_id);
  const players = await fetchPlayersMap(playerIds);

  container.innerHTML = `
    <table class="gpsl-table">
      <tr>
        <th>Player</th>
        <th>Type</th>
        <th>From</th>
        <th>Price</th>
        <th>Date</th>
      </tr>
      ${transfers
        .map((row) => {
          const player = playerFromMap(players, row.player_id);
          const note = String(row.transfer_sale_note || "").trim();
          const fromLabel =
            note === "emergency_loan"
              ? "Free agent"
              : displayClubName(row.seller_club_id);
          return `
        <tr>
          <td>${playerLinkCell(row.player_id, player)}</td>
          <td>${note === "emergency_loan" ? "Emergency loan" : "Signing"}</td>
          <td>${fromLabel}</td>
          <td>₿ ${Number(row.fee).toLocaleString("en-GB")}</td>
          <td>${new Date(row.transfer_time).toLocaleString()}</td>
        </tr>
      `;
        })
        .join("")}
    </table>
  `;
}

// ============================================================
// SEASON SALES
// ============================================================

async function loadSeasonSales(shortName) {
  const container = document.getElementById("seasonSalesContainer");
  container.innerHTML = "Loading…";

  let q = supabase
    .from("Transfer_History")
    .select("*")
    .eq("seller_club_id", shortName)
    .order("transfer_time", { ascending: false });

  if (currentSeasonStartedAt) {
    q = q.gte("transfer_time", currentSeasonStartedAt);
  }

  const { data: transfers } = await q;

  if (!transfers || transfers.length === 0) {
    container.innerHTML = '<span class="tc-empty">No sales this season.</span>';
    return;
  }

  const playerIds = transfers.map((t) => t.player_id);
  const players = await fetchPlayersMap(playerIds);

  container.innerHTML = `
    <table class="gpsl-table">
      <tr>
        <th>Player</th>
        <th>Type</th>
        <th>To / reason</th>
        <th>Price</th>
        <th>Date</th>
      </tr>
      ${transfers
        .map((row) => {
          const player = playerFromMap(players, row.player_id);
          return `
        <tr>
          <td>${playerLinkCell(row.player_id, player)}</td>
          <td>${formatSeasonSaleType(row)}</td>
          <td>${formatSeasonSaleDestination(row)}</td>
          <td>₿ ${seasonSaleDisplayFee(row).toLocaleString("en-GB")}</td>
          <td>${new Date(row.transfer_time).toLocaleString()}</td>
        </tr>
      `;
        })
        .join("")}
    </table>
  `;
}

// ============================================================
// LIST PLAYER MODAL
// ============================================================

function setupListPlayerModal(shortName) {
  const backdrop = document.getElementById("list-player-modal-backdrop");
  const confirmBtn = document.getElementById("confirmListBtn");
  const cancelBtn = document.getElementById("cancelListBtn");

  cancelBtn.onclick = () => {
    backdrop.style.display = "none";
  };

  confirmBtn.onclick = async () => {
    const reserveInput = document.getElementById("reserveInput");
    const reserve = Number(reserveInput.value.replace(/[^\d]/g, ""));

    if (!reserve || reserve <= 0) {
      document.getElementById("reserveError").textContent =
        "Enter a valid reserve price.";
      return;
    }

    const playerId = backdrop.dataset.playerId;
    const { data: playerRow } = await supabase
      .from("Players")
      .select("Season_Signed")
      .eq("Konami_ID", playerId)
      .maybeSingle();

    if (
      playerBlockedSameSeasonTransfer(
        playerRow,
        window.__gpslCurrentSeasonLabel
      )
    ) {
      document.getElementById("reserveError").textContent =
        SAME_SEASON_TRANSFER_MESSAGE;
      return;
    }

    const settings = await loadGlobalSettings();
    if (transferNewListingCutoffActive(new Date(), settings?.transferWindowOpen === true)) {
      document.getElementById("reserveError").textContent =
        TRANSFER_LISTING_CUTOFF_MESSAGE;
      return;
    }

    const deferUntilWindow = settings?.transferWindowOpen !== true;
    const now = new Date();
    const endTime = deferUntilWindow ? null : computeStandardListingEndTime();

    const { error: listErr } = await supabase.from("Player_Transfer_Listings").insert({
      player_id: playerId,
      seller_club_id: shortName,
      reserve_price: reserve,
      status: deferUntilWindow ? "Pending Window" : "Active",
      listing_type: "standard",
      created_at: now.toISOString(),
      start_time: deferUntilWindow ? null : now.toISOString(),
      end_time: endTime ? endTime.toISOString() : null,
      initial_end_time: endTime ? endTime.toISOString() : null,
    });

    if (listErr) {
      const msg = String(listErr.message || "");
      document.getElementById("reserveError").textContent = msg.includes(
        "current season"
      )
        ? SAME_SEASON_TRANSFER_MESSAGE
        : msg || "Could not create listing.";
      return;
    }

    backdrop.style.display = "none";

    loadActiveListings(shortName);
  };
}

// ============================================================
// OPEN LIST PLAYER MODAL
// ============================================================

export function openListPlayerModal(playerId, name, info) {
  const backdrop = document.getElementById("list-player-modal-backdrop");

  backdrop.dataset.playerId = playerId;
  document.getElementById("modalPlayerName").textContent = name;
  document.getElementById("modalPlayerInfo").textContent = info;

  document.getElementById("reserveInput").value = "";
  document.getElementById("reserveError").textContent = "";

  backdrop.style.display = "flex";
}
