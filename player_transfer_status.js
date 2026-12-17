/**
 * Shared transfer status labels for squad, club squad view, and GPDB.
 */

import {
  loadPendingDirectOfferState,
  playerHasPendingDirectOffer,
  playerHasActiveListing,
} from "./direct_offers.js";
import {
  loadCurrentGpslSeasonLabel,
  loadCurrentGpslSeasonId,
  playerBlockedSameSeasonTransfer,
} from "./player_season_transfer.js";
import {
  isContractFinalHalf,
  isExpiryBiddingOpen,
  isOnExpiryWageMarket,
  isPesdbLegacyCard,
  playerBlockedFromTransferMarket,
  playerSellLockReason,
} from "./player_contracts.js?v=20261217-jan-contract-label";
import { playerSignedCurrentSeason } from "./player_season_transfer.js";
import { loadCalendarStatus } from "./competition_calendar.js";
import {
  playerForeignContractLocked,
  playerForeignContractStatusLabel,
  playerForeignContractLockKind,
} from "./player_foreign_contract.js?v=20261127-jan-window";

export const TRANSFER_STATUS = {
  LISTED: "listed",
  AWAITING_WINDOW: "awaiting_window",
  SELLER_REVIEW: "seller_review",
  DIRECT_OFFER_SELLER: "direct_offer_seller",
  OFFER_PENDING: "offer_pending",
  NOT_LISTED: "not_listed",
  YOUR_PLAYER: "your_player",
  WINDOW_CLOSED: "window_closed",
  MAKE_OFFER: "make_offer",
  SIGNED_THIS_SEASON: "signed_this_season",
  CONTRACT_FINAL_YEAR: "contract_final_year",
  EXPIRY_WAGE_BID: "expiry_wage_bid",
  FOREIGN_CONTRACT: "foreign_contract",
  OVERFLOW_PAID_UP: "overflow_paid_up",
  PESDB_LEGACY: "pesdb_legacy",
};

/** Canonical user-facing copy (keep in sync across pages). */
export const TRANSFER_STATUS_LABELS = {
  [TRANSFER_STATUS.LISTED]: "Listed on market",
  [TRANSFER_STATUS.AWAITING_WINDOW]:
    "Transfer listed — awaiting window",
  [TRANSFER_STATUS.SELLER_REVIEW]: "Seller review",
  [TRANSFER_STATUS.DIRECT_OFFER_SELLER]:
    "Direct offer — review in Transfer Centre",
  [TRANSFER_STATUS.OFFER_PENDING]: "Offer pending",
  [TRANSFER_STATUS.NOT_LISTED]: "Not listed",
  [TRANSFER_STATUS.YOUR_PLAYER]: "Your Player",
  [TRANSFER_STATUS.WINDOW_CLOSED]: "Window Closed",
  [TRANSFER_STATUS.SIGNED_THIS_SEASON]:
    "Recently signed — half-season lock",
  [TRANSFER_STATUS.CONTRACT_FINAL_YEAR]:
    "Final half of contract — renew or wage bid in Squad",
  [TRANSFER_STATUS.EXPIRY_WAGE_BID]: "Contract offered — pending expiry",
  [TRANSFER_STATUS.FOREIGN_CONTRACT]:
    "Unavailable — sold abroad until the January window, or the following summer",
  [TRANSFER_STATUS.OVERFLOW_PAID_UP]:
    "Unavailable — contract paid up until the January window, or the following summer",
  [TRANSFER_STATUS.PESDB_LEGACY]:
    "Legacy card — off pesdb.net; cannot sell or sign until PESDB sync",
};

const PILL_CLASS = {
  [TRANSFER_STATUS.LISTED]: "status-listed",
  [TRANSFER_STATUS.AWAITING_WINDOW]: "status-listed",
  [TRANSFER_STATUS.SELLER_REVIEW]: "status-seller-review",
  [TRANSFER_STATUS.DIRECT_OFFER_SELLER]: "status-direct-offer",
  [TRANSFER_STATUS.OFFER_PENDING]: "status-offer-pending",
  [TRANSFER_STATUS.NOT_LISTED]: "status-not-listed",
  [TRANSFER_STATUS.SIGNED_THIS_SEASON]: "status-signed-season",
  [TRANSFER_STATUS.CONTRACT_FINAL_YEAR]: "status-contract-final",
  [TRANSFER_STATUS.EXPIRY_WAGE_BID]: "status-expiry-bid",
  [TRANSFER_STATUS.FOREIGN_CONTRACT]: "status-foreign-contract",
  [TRANSFER_STATUS.OVERFLOW_PAID_UP]: "status-foreign-contract",
  [TRANSFER_STATUS.PESDB_LEGACY]: "status-contract-final",
};

export function buildClubShortLookup(clubsRows) {
  const map = new Map();
  for (const c of clubsRows || []) {
    const short = String(c.ShortName || "").trim();
    const full = String(c.Club || "").trim();
    if (!short) continue;
    map.set(short, short);
    if (full) map.set(full, short);
  }
  return map;
}

export function normalizeClubShort(raw, state) {
  const t = String(raw || "").trim();
  if (!t) return "";
  return state?.clubShortByKey?.get(t) || t;
}

function rebuildPendingBySeller(bySeller, clubShortByKey) {
  const out = new Map();
  for (const [key, ids] of bySeller || []) {
    const norm = normalizeClubShort(key, { clubShortByKey });
    if (!norm) continue;
    if (!out.has(norm)) out.set(norm, new Set());
    for (const id of ids) out.get(norm).add(id);
  }
  return out;
}

function playerHasPendingOfferForSeller(state, konamiId, sellerRaw) {
  const pid = String(konamiId ?? "").trim();
  if (!pid || !state) return false;

  const sellerNorm = normalizeClubShort(sellerRaw, state);
  if (sellerNorm) {
    const pending = state.pendingDirectBySeller?.get(sellerNorm);
    if (pending?.has(pid)) return true;
  }

  for (const [key, ids] of state.pendingDirectBySeller || []) {
    if (normalizeClubShort(key, state) === sellerNorm && ids.has(pid)) {
      return true;
    }
  }

  return false;
}

export async function loadTransferStatusState(supabase) {
  const nowIso = new Date().toISOString();

  const [pendingState, clubsRes, activeRes, pendingWindowRes, reviewRes, expiryMarketRes] =
    await Promise.all([
      loadPendingDirectOfferState(supabase),
      supabase.from("Clubs").select("ShortName, Club"),
      supabase
        .from("Player_Transfer_Listings")
        .select("player_id, listing_type, status, end_time")
        .eq("status", "Active")
        .gt("end_time", nowIso),
      supabase
        .from("Player_Transfer_Listings")
        .select("player_id, listing_type, status")
        .eq("status", "Pending Window"),
      supabase
        .from("Player_Transfer_Listings")
        .select("player_id, listing_type, status")
        .in("status", ["Review", "Seller Review"]),
      supabase.rpc("list_expiring_contract_market"),
    ]);

  const activeListedPlayerIds = new Set();
  if (!activeRes.error) {
    for (const row of activeRes.data || []) {
      const lt = String(row.listing_type || "").toLowerCase();
      if (lt === "draft") continue;
      if (row.player_id == null) continue;
      activeListedPlayerIds.add(String(row.player_id).trim());
    }
  } else {
    console.error("loadTransferStatusState active listings:", activeRes.error);
  }

  const awaitingWindowPlayerIds = new Set();
  if (!pendingWindowRes.error) {
    for (const row of pendingWindowRes.data || []) {
      const lt = String(row.listing_type || "").toLowerCase();
      if (lt === "draft") continue;
      if (row.player_id == null) continue;
      awaitingWindowPlayerIds.add(String(row.player_id).trim());
    }
  } else {
    console.error(
      "loadTransferStatusState pending window listings:",
      pendingWindowRes.error
    );
  }

  const sellerReviewPlayerIds = new Set();
  if (!reviewRes.error) {
    for (const row of reviewRes.data || []) {
      const lt = String(row.listing_type || "").toLowerCase();
      if (lt === "draft") continue;
      if (row.player_id == null) continue;
      sellerReviewPlayerIds.add(String(row.player_id).trim());
    }
  } else {
    console.error("loadTransferStatusState seller review:", reviewRes.error);
  }

  /** Players the viewer has already bid on in the contested expiry wage market. */
  const myExpiryWageBidPlayerIds = new Set();
  if (!expiryMarketRes.error && Array.isArray(expiryMarketRes.data)) {
    for (const row of expiryMarketRes.data) {
      if (row?.my_wage_bid == null || row?.player_id == null) continue;
      myExpiryWageBidPlayerIds.add(String(row.player_id).trim());
    }
  } else if (expiryMarketRes.error) {
    // Market RPC may be missing on older DBs — leave set empty
    console.warn(
      "loadTransferStatusState expiry market:",
      expiryMarketRes.error.message || expiryMarketRes.error
    );
  }

  const clubShortByKey = buildClubShortLookup(clubsRes.data);
  const pendingDirectBySeller = rebuildPendingBySeller(
    pendingState.bySeller,
    clubShortByKey
  );

  const [currentSeasonLabel, currentSeasonId, calendar] = await Promise.all([
    loadCurrentGpslSeasonLabel(supabase),
    loadCurrentGpslSeasonId(supabase),
    loadCalendarStatus(supabase),
  ]);

  return {
    clubShortByKey,
    pendingDirectAll: pendingState.allPlayerIds,
    pendingDirectBySeller,
    activeListedPlayerIds,
    awaitingWindowPlayerIds,
    sellerReviewPlayerIds,
    myExpiryWageBidPlayerIds,
    currentSeasonLabel,
    currentSeasonId,
    activeGpslMonth: calendar?.active_gpsl_month
      ? String(calendar.active_gpsl_month).toLowerCase()
      : "",
  };
}

/** GPDB free-agent bid column when player is abroad-locked for the season. */
export function formatForeignContractGpdbHtml(player, state) {
  if (
    !playerForeignContractLocked(
      player,
      state?.currentSeasonId,
      state?.activeGpslMonth
    )
  ) {
    return null;
  }
  const lockKind = playerForeignContractLockKind(player);
  return formatTransferStatusMessageHtml({
    code:
      lockKind === "paid_up"
        ? TRANSFER_STATUS.OVERFLOW_PAID_UP
        : TRANSFER_STATUS.FOREIGN_CONTRACT,
    label: playerForeignContractStatusLabel(player),
  });
}

/**
 * Core status for a contracted player.
 * @param {object} opts
 * @param {string} opts.konamiId
 * @param {string|null} opts.contractedTeam — seller short code
 * @param {string|null} opts.viewerClubShort — logged-in user's club
 * @param {object} opts.state — from loadTransferStatusState
 * @param {string|null} [opts.pageClubShort] — club.html squad owner (defaults to contractedTeam)
 */
export function resolvePlayerTransferStatus({
  konamiId,
  contractedTeam,
  viewerClubShort,
  state,
  pageClubShort = null,
  seasonSigned = null,
  contractSeasonsRemaining = null,
  contractEndWindow = null,
  contractJoinSecondHalf = false,
}) {
  const pid = String(konamiId ?? "").trim();
  const contractPlayer = {
    Season_Signed: seasonSigned,
    contract_seasons_remaining: contractSeasonsRemaining,
    contract_end_window: contractEndWindow,
    contract_join_second_half: contractJoinSecondHalf === true,
  };
  const sellerNorm = normalizeClubShort(contractedTeam, state);
  const viewerNorm = normalizeClubShort(viewerClubShort, state);
  const pageClubNorm = normalizeClubShort(pageClubShort || contractedTeam, state);
  const isViewerSeller =
    !!viewerNorm && !!sellerNorm && viewerNorm === sellerNorm;

  if (isViewerSeller && isContractFinalHalf(contractPlayer)) {
    if (state?.myExpiryWageBidPlayerIds?.has(pid)) {
      return {
        code: TRANSFER_STATUS.EXPIRY_WAGE_BID,
        label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.EXPIRY_WAGE_BID],
        pillClass: PILL_CLASS[TRANSFER_STATUS.EXPIRY_WAGE_BID],
      };
    }
    return {
      code: TRANSFER_STATUS.CONTRACT_FINAL_YEAR,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.CONTRACT_FINAL_YEAR],
      pillClass: PILL_CLASS[TRANSFER_STATUS.CONTRACT_FINAL_YEAR],
    };
  }

  const signingLock = playerSellLockReason(
    contractPlayer,
    state?.currentSeasonLabel
  );
  const recentlySigned = signingLock === "signed_this_season";
  const sellableFrom = recentlySigned
    ? contractPlayer?.contract_join_second_half === true
      ? "Sellable from next summer"
      : "Sellable from GPSL January"
    : undefined;

  // Listing / window status wins over same-season lock (New Owner list can bypass it)
  if (playerHasActiveListing(state.activeListedPlayerIds, pid)) {
    return {
      code: TRANSFER_STATUS.LISTED,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.LISTED],
      subLabel: recentlySigned ? "Recently signed" : undefined,
      pillClass: PILL_CLASS[TRANSFER_STATUS.LISTED],
    };
  }

  if (state.awaitingWindowPlayerIds?.has(pid)) {
    return {
      code: TRANSFER_STATUS.AWAITING_WINDOW,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.AWAITING_WINDOW],
      subLabel: recentlySigned ? "Recently signed" : undefined,
      pillClass: PILL_CLASS[TRANSFER_STATUS.AWAITING_WINDOW],
    };
  }

  if (state.sellerReviewPlayerIds.has(pid)) {
    return {
      code: TRANSFER_STATUS.SELLER_REVIEW,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.SELLER_REVIEW],
      subLabel: recentlySigned ? "Recently signed" : undefined,
      pillClass: PILL_CLASS[TRANSFER_STATUS.SELLER_REVIEW],
    };
  }

  if (recentlySigned) {
    return {
      code: TRANSFER_STATUS.SIGNED_THIS_SEASON,
      label: "Recently signed",
      subLabel: sellableFrom,
      pillClass: PILL_CLASS[TRANSFER_STATUS.SIGNED_THIS_SEASON],
    };
  }

  const hasPendingForSeller = playerHasPendingOfferForSeller(
    state,
    pid,
    sellerNorm || contractedTeam
  );

  if (hasPendingForSeller) {
    const label = isViewerSeller
      ? TRANSFER_STATUS_LABELS[TRANSFER_STATUS.DIRECT_OFFER_SELLER]
      : TRANSFER_STATUS_LABELS[TRANSFER_STATUS.OFFER_PENDING];
    return {
      code: isViewerSeller
        ? TRANSFER_STATUS.DIRECT_OFFER_SELLER
        : TRANSFER_STATUS.OFFER_PENDING,
      label,
      pillClass: isViewerSeller
        ? PILL_CLASS[TRANSFER_STATUS.DIRECT_OFFER_SELLER]
        : PILL_CLASS[TRANSFER_STATUS.OFFER_PENDING],
    };
  }

  if (
    isViewerSeller &&
    playerHasPendingDirectOffer(state.pendingDirectAll, pid)
  ) {
    return {
      code: TRANSFER_STATUS.DIRECT_OFFER_SELLER,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.DIRECT_OFFER_SELLER],
      pillClass: PILL_CLASS[TRANSFER_STATUS.DIRECT_OFFER_SELLER],
    };
  }

  if (
    !isViewerSeller &&
    playerHasPendingDirectOffer(state.pendingDirectAll, pid)
  ) {
    return {
      code: TRANSFER_STATUS.OFFER_PENDING,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.OFFER_PENDING],
      pillClass: PILL_CLASS[TRANSFER_STATUS.OFFER_PENDING],
    };
  }

  return {
    code: TRANSFER_STATUS.NOT_LISTED,
    label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.NOT_LISTED],
    pillClass: PILL_CLASS[TRANSFER_STATUS.NOT_LISTED],
  };
}

const LISTING_REMOVE_AFTER_MS = 24 * 60 * 60 * 1000;

/** When a no-bid listing can be taken down: 24 hours after it opened. */
export function listingRemovalOpensAt(startIso, createdIso) {
  const opened = new Date(startIso || createdIso || "");
  if (Number.isNaN(opened.getTime())) return null;
  return new Date(opened.getTime() + LISTING_REMOVE_AFTER_MS);
}

/** Clock time in the viewer's zone and in UK, for the same instant. */
export function formatLocalAndUkTime(date) {
  if (!date || Number.isNaN(date.getTime())) return null;
  const opts = {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  };
  return {
    local: date.toLocaleString("en-GB", opts),
    uk: date.toLocaleString("en-GB", { ...opts, timeZone: "Europe/London" }),
  };
}

/**
 * Seller-facing line for an active listing.
 * Empty for underperformance listings, which cannot be removed.
 */
export function listingRemovalNoteText(row, now = new Date()) {
  if (!row || row.perpetual_renew === true) return "";
  const status = String(row.status || "");
  if (status === "Pending Window") return "";
  if (status && status !== "Active") return "";
  if (row.hasBid) return "A bid is in, so this listing cannot be removed.";
  const opens = listingRemovalOpensAt(row.start_time, row.created_at);
  const clocks = formatLocalAndUkTime(opens);
  if (!clocks) return "";
  if (now.getTime() >= opens.getTime()) {
    return `Can be removed now. That opened at ${clocks.local} your time · ${clocks.uk} UK.`;
  }
  return `Can be removed from ${clocks.local} your time · ${clocks.uk} UK, if there are still no bids.`;
}

/** Squad status column pill. */
export function formatSquadStatusHtml(status) {
  const pillClass = status.pillClass || PILL_CLASS[TRANSFER_STATUS.NOT_LISTED];
  const sub = status.subLabel
    ? `<span class="squad-status-sub">${status.subLabel}</span>`
    : "";
  if (sub) {
    return `<div class="squad-status-lines"><span class="status-pill ${pillClass}">${status.label}</span>${sub}</div>`;
  }
  return `<span class="status-pill ${pillClass}">${status.label}</span>`;
}

/** club.html / GPDB locked message span. */
export function formatTransferStatusMessageHtml(status, className = "locked-msg") {
  return `<span class="${className}">${status.label}</span>`;
}

/**
 * GPDB bid column for contracted players (draft/free agent handled separately).
 */
export function buildGpdbContractedBidCellHtml({
  player,
  viewerClubShort,
  state,
  transferWindowOpen,
  holdingClubNation = "",
}) {
  const konamiId = player.Konami_ID;
  const sellerClub = player.Contracted_Team;
  const isMyClub =
    !!normalizeClubShort(viewerClubShort, state) &&
    normalizeClubShort(viewerClubShort, state) ===
      normalizeClubShort(sellerClub, state);

  if (isPesdbLegacyCard(player)) {
    return formatTransferStatusMessageHtml({
      code: TRANSFER_STATUS.PESDB_LEGACY,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.PESDB_LEGACY],
    });
  }

  const lockReason = playerSellLockReason(player, state?.currentSeasonLabel);
  if (lockReason === "signed_this_season") {
    const sellable =
      player?.contract_join_second_half === true
        ? "Sellable from next summer"
        : "Sellable from GPSL January";
    return formatTransferStatusMessageHtml({
      code: TRANSFER_STATUS.SIGNED_THIS_SEASON,
      label: `Recently signed — ${sellable}`,
    });
  }

  if (
    isOnExpiryWageMarket(player, holdingClubNation) &&
    isExpiryBiddingOpen(player)
  ) {
    const pid = String(konamiId ?? "").trim();
    if (state?.myExpiryWageBidPlayerIds?.has(pid)) {
      return formatTransferStatusMessageHtml({
        code: TRANSFER_STATUS.EXPIRY_WAGE_BID,
        label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.EXPIRY_WAGE_BID],
      });
    }
    const href = `expiring_contracts.html?player=${encodeURIComponent(konamiId)}`;
    return `<a href="${href}" class="button" style="font-size:11px;padding:4px 8px;">Wage bid</a>`;
  }

  if (isContractFinalHalf(player)) {
    const pid = String(konamiId ?? "").trim();
    if (state?.myExpiryWageBidPlayerIds?.has(pid)) {
      return formatTransferStatusMessageHtml({
        code: TRANSFER_STATUS.EXPIRY_WAGE_BID,
        label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.EXPIRY_WAGE_BID],
      });
    }
    return formatTransferStatusMessageHtml({
      code: TRANSFER_STATUS.CONTRACT_FINAL_YEAR,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.CONTRACT_FINAL_YEAR],
    });
  }

  const status = resolvePlayerTransferStatus({
    konamiId,
    contractedTeam: sellerClub,
    viewerClubShort,
    state,
    seasonSigned: player?.Season_Signed,
    contractSeasonsRemaining: player?.contract_seasons_remaining,
    contractEndWindow: player?.contract_end_window,
    contractJoinSecondHalf: player?.contract_join_second_half === true,
  });

  if (status.code === TRANSFER_STATUS.LISTED) {
    return formatTransferStatusMessageHtml(status);
  }

  if (status.code === TRANSFER_STATUS.SELLER_REVIEW) {
    return formatTransferStatusMessageHtml(status);
  }

  if (status.code === TRANSFER_STATUS.DIRECT_OFFER_SELLER && isMyClub) {
    return formatTransferStatusMessageHtml(status);
  }

  if (status.code === TRANSFER_STATUS.OFFER_PENDING && !isMyClub) {
    return formatTransferStatusMessageHtml(status);
  }

  if (!viewerClubShort) {
    return `<span class="locked-msg" title="Waiting-list members cannot bid until they own a club">Club required</span>`;
  }

  if (
    !isMyClub &&
    transferWindowOpen &&
    status.code !== TRANSFER_STATUS.SIGNED_THIS_SEASON
  ) {
    return `<button class="button make-offer-btn" data-player-id="${konamiId}">Make Offer</button>`;
  }

  if (!transferWindowOpen) {
    return formatTransferStatusMessageHtml({
      code: TRANSFER_STATUS.WINDOW_CLOSED,
      label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.WINDOW_CLOSED],
    });
  }

  return formatTransferStatusMessageHtml({
    code: TRANSFER_STATUS.YOUR_PLAYER,
    label: TRANSFER_STATUS_LABELS[TRANSFER_STATUS.YOUR_PLAYER],
  });
}
