/**
 * Player contract helpers (3-year deals, final-year renew/expire).
 */

import {
  isExpiryAuctionExempt,
  isExpiryAgeExempt,
  isOooOWageUpliftRenew,
} from "./squad_rules.js";
import { formatWage, oooRenewUpliftPct } from "./wages.js";

export const CONTRACT_YEARS_DEFAULT = 3;

export const FINAL_YEAR_TRANSFER_MESSAGE =
  "This player is in the final half-season of their contract and cannot be sold or listed. Renew (if eligible) or use the expiry wage market from your squad.";

export const SIGNING_LOCK_HALF_MESSAGE =
  "This player is under a half-season signing lock and cannot be sold or listed yet.";

export const SIGNING_LOCK_UNTIL_JAN_MESSAGE =
  "Signed in the first half of this season — sellable from GPSL January.";

export const SIGNING_LOCK_UNTIL_SUMMER_MESSAGE =
  "Signed in the second half of this season — sellable from next summer.";

/**
 * Contract half-season phase, shared across module copies (pages import this file
 * with different ?v= tags).
 */
const PHASE_KEY = "__gpslContractPhase";

function phaseState() {
  if (!globalThis[PHASE_KEY]) {
    globalThis[PHASE_KEY] = {
      loaded: false,
      secondHalf: false,
      currentLabel: "",
      previousLabel: "",
      promise: null,
    };
  }
  return globalThis[PHASE_KEY];
}

export function getContractPhase() {
  const s = phaseState();
  return {
    loaded: s.loaded,
    secondHalf: s.secondHalf,
    currentLabel: s.currentLabel,
    previousLabel: s.previousLabel,
  };
}

/** Loads gpsl_contract_phase() once per page (second half = from GPSL January unlock). */
export async function loadContractPhase(supabase, { force = false } = {}) {
  const s = phaseState();
  if (s.promise && !force) return s.promise;
  s.promise = (async () => {
    try {
      const { data, error } = await supabase.rpc("gpsl_contract_phase");
      if (!error && data && typeof data === "object") {
        s.loaded = true;
        s.secondHalf = data.second_half === true;
        s.currentLabel = String(data.current_label ?? "").trim();
        s.previousLabel = String(data.previous_label ?? "").trim();
      } else if (error) {
        console.warn("gpsl_contract_phase:", error.message);
      }
    } catch (e) {
      console.warn("gpsl_contract_phase:", e);
    }
    return getContractPhase();
  })();
  return s.promise;
}

export function contractEndWindow(player) {
  return String(player?.contract_end_window ?? "").trim().toLowerCase() === "january"
    ? "january"
    : "summer";
}

export function contractYearsLabel(seasonsRemaining, endWindow = "summer") {
  const n = Number(seasonsRemaining);
  if (!Number.isFinite(n) || seasonsRemaining == null) return "—";
  if (n <= 0) return "Expired";
  // Stored 4 only exists for January contracts (3 seasons ending at GPSL
  // January). Summer deals never store above 3. Always show 3 — never 3½ —
  // even when contract_end_window was omitted from the fetch.
  if (n >= 4) return "3 Seasons";
  if (String(endWindow).toLowerCase() === "january") {
    if (n === 1) return "Final half (ends Jan)";
    return `${n - 1}½ Seasons`;
  }
  // Summer deals tick the stored count once, at the summer rollover.
  // From GPSL January the card shows the half already used.
  const phase = phaseState();
  if (phase.loaded && phase.secondHalf) {
    if (n === 1) return "Final half";
    return `${n - 1}½ Seasons`;
  }
  if (n === 1) return "1 Season";
  return `${n} Seasons`;
}

export function isContractFinalYear(player) {
  const n = Number(player?.contract_seasons_remaining);
  return Number.isFinite(n) && n === 1;
}

/**
 * Final half-season of the deal: locked from sale, expiry wage bids open.
 * Summer contracts: final year from GPSL January. January contracts: whole last segment.
 */
export function isContractFinalHalf(player) {
  if (!isContractFinalYear(player)) return false;
  if (contractEndWindow(player) === "january") return true;
  const s = phaseState();
  return s.loaded ? s.secondHalf : true;
}

/** Expiry wage bids open in the final half-season only. */
export function isExpiryBiddingOpen(player) {
  return isContractFinalHalf(player);
}

/** Card removed from pesdb.net — legacy GPSL card (not sellable). */
export function isPesdbLegacyCard(player) {
  return !!player?.pesdb_unavailable;
}

/**
 * Mirrors SQL player_contract_sell_lock_reason (club players; free agents → null).
 * Half-season signing lock:
 *   1st-half signing → locked until GPSL January (same season)
 *   2nd-half signing → locked until next summer
 * @returns {null|"legacy"|"signed_this_season"|"contract_ended"|"final_half"}
 */
export function playerSellLockReason(player, currentSeasonLabel) {
  if (isPesdbLegacyCard(player)) return "legacy";
  const s = phaseState();
  const signed = String(player?.Season_Signed ?? "").trim();
  const cur = String(currentSeasonLabel || s.currentLabel || "").trim();
  const joinedSecondHalf = player?.contract_join_second_half === true;
  if (cur && signed && signed === cur) {
    if (joinedSecondHalf) return "signed_this_season";
    if (!s.loaded || !s.secondHalf) return "signed_this_season";
    // First-half signing, calendar now in second half → sellable
  }
  const seasons = player?.contract_seasons_remaining;
  if (seasons == null || seasons === "") return null;
  const n = Number(seasons);
  if (!Number.isFinite(n)) return null;
  if (n <= 0) return "contract_ended";
  if (n === 1 && isContractFinalHalf(player)) return "final_half";
  return null;
}

const TRANSFER_WINDOW_MONTHS = new Set(["january", "june", "july", "august"]);

/**
 * Where a preview listing would go live.
 * September–December → January (still this season, second half).
 * February–May → the summer window (first half of next season).
 * Null during a window month, or when the month is unknown.
 */
export function nextTransferWindowPhase(activeGpslMonth) {
  const month = String(activeGpslMonth || "").trim().toLowerCase();
  if (!month || TRANSFER_WINDOW_MONTHS.has(month)) return null;
  if (["september", "october", "november", "december"].includes(month)) {
    return { secondHalf: true, nextSeason: false, label: "January" };
  }
  if (["february", "march", "april", "may"].includes(month)) {
    return { secondHalf: false, nextSeason: true, label: "the summer window" };
  }
  return null;
}

/**
 * Sell lock as it will stand at a future window.
 * phase.nextSeason drops this season's signing lock.
 * A summer contract with one season left ends at the summer rollover.
 */
export function playerSellLockAtPhase(player, currentSeasonLabel, phase) {
  if (!phase) return "legacy";
  if (isPesdbLegacyCard(player)) return "legacy";
  const s = phaseState();
  const signed = String(player?.Season_Signed ?? "").trim();
  const cur = String(currentSeasonLabel || s.currentLabel || "").trim();
  const joinedSecondHalf = player?.contract_join_second_half === true;
  if (!phase.nextSeason && cur && signed && signed === cur) {
    if (joinedSecondHalf) return "signed_this_season";
    if (!phase.secondHalf) return "signed_this_season";
  }
  const seasons = player?.contract_seasons_remaining;
  if (seasons == null || seasons === "") return null;
  const n = Number(seasons);
  if (!Number.isFinite(n)) return null;
  if (n <= 0) return "contract_ended";
  if (n === 1 && phase.nextSeason && contractEndWindow(player) === "summer") {
    return "contract_ended";
  }
  if (n === 1 && (contractEndWindow(player) === "january" || phase.secondHalf)) {
    return "final_half";
  }
  return null;
}

/** True when a view-only listing can wait for the next window and be sold then. */
export function playerPreviewListable(player, currentSeasonLabel, activeGpslMonth) {
  const phase = nextTransferWindowPhase(activeGpslMonth);
  if (!phase) return false;
  return playerSellLockAtPhase(player, currentSeasonLabel, phase) == null;
}

/** @returns {null|"Jan"|"summer"} unlock window while signing-locked */
export function signingSellUnlockWindow(player, currentSeasonLabel) {
  if (playerSellLockReason(player, currentSeasonLabel) !== "signed_this_season") {
    return null;
  }
  return player?.contract_join_second_half === true ? "summer" : "Jan";
}

export function signingSellUnlockLabel(player, currentSeasonLabel) {
  const w = signingSellUnlockWindow(player, currentSeasonLabel);
  if (w === "Jan") return "GPSL January";
  if (w === "summer") return "next summer";
  return "";
}

/** Tiny squad-row badge: 🔒 → Jan / 🔒 → summer */
export function signingSellLockBadgeHtml(player, currentSeasonLabel) {
  const w = signingSellUnlockWindow(player, currentSeasonLabel);
  if (!w) return "";
  const tip =
    w === "Jan"
      ? SIGNING_LOCK_UNTIL_JAN_MESSAGE
      : SIGNING_LOCK_UNTIL_SUMMER_MESSAGE;
  const safe = String(tip)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
  return `<span class="squad-sell-lock-badge" title="${safe}">🔒 → ${w}</span>`;
}

export function sellLockMessage(reason, sameSeasonMessage, player) {
  switch (reason) {
    case "legacy":
      return "Legacy cards cannot be sold or listed.";
    case "signed_this_season": {
      const unlock = signingSellUnlockWindow(player);
      if (unlock === "Jan") return SIGNING_LOCK_UNTIL_JAN_MESSAGE;
      if (unlock === "summer") return SIGNING_LOCK_UNTIL_SUMMER_MESSAGE;
      return (
        sameSeasonMessage ||
        "This player is under a half-season signing lock and cannot be sold or listed yet."
      );
    }
    case "signed_last_season_half":
      return SIGNING_LOCK_HALF_MESSAGE;
    case "contract_ended":
      return "This player's contract has ended.";
    case "final_half":
      return FINAL_YEAR_TRANSFER_MESSAGE;
    default:
      return "";
  }
}

/** Short squad-menu label for a sell lock. */
export function sellLockShortLabel(reason, player, currentSeasonLabel) {
  switch (reason) {
    case "final_half":
      return "Final half of contract — not sellable";
    case "signed_this_season": {
      const unlock = signingSellUnlockLabel(player, currentSeasonLabel);
      return unlock
        ? `Signing lock — sellable from ${unlock}`
        : "Signing lock — not listable yet";
    }
    case "signed_last_season_half":
      return "Signing lock — sellable from next summer";
    case "contract_ended":
      return "Contract ended";
    default:
      return "";
  }
}

export function playerCanListOrSell(player, currentSeasonLabel) {
  return playerSellLockReason(player, currentSeasonLabel) == null;
}

export function playerBlockedFromTransferMarket(player, currentSeasonLabel) {
  return !playerCanListOrSell(player, currentSeasonLabel);
}

/** ☀️ summer contract (ends at the summer rollover) / ❄️ January contract (ends at GPSL January). */
export function contractWindowIconHtml(player) {
  const jan = contractEndWindow(player) === "january";
  const title = jan
    ? "January signing — contract ends at GPSL January"
    : "Summer signing — contract ends at the summer rollover";
  return `<span class="squad-contract-window squad-contract-window--${
    jan ? "january" : "summer"
  }" title="${title}" aria-label="${title}">${jan ? "❄️" : "☀️"}</span>`;
}

export function formatSquadContractCell(player, { fanFavourite = false } = {}) {
  const years = contractYearsLabel(
    player?.contract_seasons_remaining,
    contractEndWindow(player)
  );
  const fullWage = Number(player?.contract_wage);
  const ffApplies = fanFavourite && Number.isFinite(fullWage) && fullWage > 0;
  const wage = formatWage(ffApplies ? Math.round(fullWage / 2) : player?.contract_wage);
  if (years === "—" && wage === "—") return "—";
  const icon = years === "—" ? "" : contractWindowIconHtml(player);
  const wageHtml = ffApplies
    ? `<span class="squad-contract-wage squad-contract-wage--ff" title="Fan Favourite — contract wage ${formatWage(
        fullWage
      )}; Central Bank pays 50%">${wage} <small>FF</small></span>`
    : `<span class="squad-contract-wage">${wage}</span>`;
  return `<div class="squad-contract-stack">
    <span class="squad-contract-years">${icon}${years}</span>
    ${wageHtml}
  </div>`;
}

/** Final-year players on hidden wage bid market (not age-exempt / OooO). */
export function isOnExpiryWageMarket(player, clubNation, oooPlayerId = null) {
  if (isPesdbLegacyCard(player)) return false;
  return (
    isContractFinalYear(player) &&
    !isExpiryAuctionExempt(player, clubNation, oooPlayerId)
  );
}

export function squadContractActionOptionsHtml(
  player,
  clubNation,
  voluntaryRelease = null,
  oooPlayerId = null
) {
  if (!isContractFinalYear(player)) return null;

  const exempt = isExpiryAuctionExempt(player, clubNation, oooPlayerId);
  const legacy = isPesdbLegacyCard(player);
  const oooUplift = isOooOWageUpliftRenew(player, clubNation, oooPlayerId);
  const uplift = oooRenewUpliftPct();
  const releaseOpt = voluntaryRelease?.optionHtml ?? "";
  const hasWageBid = !!voluntaryRelease?.hasWageBid;
  const finalHalf = isContractFinalHalf(player);
  const sellOpts =
    !finalHalf && !legacy ? voluntaryRelease?.sellOptionsHtml ?? "" : "";
  const endsAt =
    contractEndWindow(player) === "january" ? "GPSL January" : "season end";

  // Contested: wage auction only (no mid-season unilateral renew).
  if (!exempt && !legacy) {
    if (hasWageBid) {
      return `
            <option value="noop:wage_bid_locked">Wage bid locked — resolves at ${endsAt}</option>
            ${releaseOpt}`;
    }
    if (!finalHalf) {
      return `
            ${sellOpts}
            <option value="noop:expiry_bids_jan" disabled>Wage bids open at GPSL January</option>
            ${releaseOpt}`;
    }
    return `
            <option value="expiry_bid">Offer wage bid (competes at ${endsAt})</option>
            ${releaseOpt}`;
  }

  let renewLabel;
  if (legacy) {
    renewLabel = "Renew legacy card now (1 season, same wage)";
  } else if (oooUplift) {
    renewLabel = `Renew One of our Own now (+${uplift}% wage, 3 seasons)`;
  } else {
    renewLabel = "Renew now at same wage (3 seasons)";
  }

  return `
            <option value="renew">${renewLabel}</option>
            ${sellOpts}
            ${releaseOpt}`;
}

/**
 * Contract outlook for Squad registration panel.
 * - Last chance (midDeal kept as alias): sellable now, but the next half-season is the locked final half.
 * - Final year (remaining=1): potential leavers + re-signable (age brackets / OooO / legacy).
 *
 * @param {object[]} players
 * @param {string|null|undefined} clubNation
 * @param {string|null|undefined} activeGpslMonth
 * @param {string|null|undefined} oooPlayerId
 */
export function analyseSquadContractOutlook(
  players,
  clubNation,
  activeGpslMonth,
  oooPlayerId = null
) {
  const list = Array.isArray(players) ? players : [];
  const month = String(activeGpslMonth || "")
    .trim()
    .toLowerCase();
  const phase = getContractPhase();
  const secondHalf = phase.loaded
    ? phase.secondHalf
    : ["january", "february", "march", "april", "may"].includes(month);

  // Last sale window before the final half locks: summer deals in the first half of
  // their final year (lock at GPSL January); January deals in the second half with
  // two segments left (lock at the summer rollover).
  const lastChance = list.filter((p) => {
    if (isPesdbLegacyCard(p)) return false;
    const n = Number(p?.contract_seasons_remaining);
    if (contractEndWindow(p) === "january") return n === 2 && secondHalf;
    return n === 1 && !secondHalf;
  });
  const lastChanceLocksAtJanuary = lastChance.some(
    (p) => contractEndWindow(p) === "summer"
  );

  const midDealSellWindow = lastChance.length > 0;
  const midDeal = lastChance;
  const finalYear = list.filter((p) => Number(p?.contract_seasons_remaining) === 1);

  const reSignable = [];
  const contested = [];
  for (const p of finalYear) {
    if (
      isPesdbLegacyCard(p) ||
      isExpiryAuctionExempt(p, clubNation, oooPlayerId)
    ) {
      reSignable.push(p);
    } else {
      contested.push(p);
    }
  }

  const reSignableAgeExempt = reSignable.filter(
    (p) => !isPesdbLegacyCard(p) && isExpiryAgeExempt(p, clubNation)
  );
  const reSignableOoo = reSignable.filter(
    (p) =>
      !isPesdbLegacyCard(p) && isOooOWageUpliftRenew(p, clubNation, oooPlayerId)
  );

  return {
    activeGpslMonth: month || null,
    midDealSellWindow,
    midDeal,
    midDealCount: midDeal.length,
    lastChance,
    lastChanceCount: lastChance.length,
    lastChanceLocksAtJanuary,
    secondHalf,
    finalYear,
    finalYearCount: finalYear.length,
    reSignable,
    reSignableCount: reSignable.length,
    reSignableExemptCount: reSignableAgeExempt.length,
    reSignableOooCount: reSignableOoo.length,
    contested,
    contestedCount: contested.length,
  };
}
