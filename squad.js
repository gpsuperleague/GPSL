// squad.js — CLEAN, FIXED, MODERN VERSION WITH TRANSFER WINDOW LOGIC

import { fullClubName } from "./clubs_lookup.js";
import { resumeMatchProcessWalkthrough } from "./matchday_process_walkthrough.js?v=20261229-checkin-waive";
import {
  computeStandardListingEndTime,
  TRANSFER_LISTING_CUTOFF_MESSAGE,
  transferNewListingCutoffActive,
  initGlobal,
  refreshNavClubListingState,
  refreshNavListingIndicators,
  supabase,
} from "./global.js?v=20261202-listing-cutoff";
import {
  loadPlayerSeasonStatsForSquad,
  statsMapByPlayerId,
  leagueBadgeSrc,
  leagueTierForDivision,
  loadActiveSeasonRegistrations,
  divisionSlugForClub,
} from "./competition.js?v=20261127-squad-all-comps";
import {
  analyseSquadComposition,
  analyseSquadCompositionProjected,
  playerSquadQualificationBadges,
  squadComplianceRuleRows,
  shortComplianceRequirement,
  shortComplianceStatus,
  complianceRowTooltip,
  isExpiryAuctionExempt,
  isOooOWageUpliftRenew,
} from "./squad_rules.js?v=20261106-overflow-2-5m";
import {
  loadSquadGhostAcquisitions,
  formatGhostPlayerNameCell,
  formatGhostStatusHtml,
  ghostContractCellLabel,
  ghostContractTip,
  ghostActionLinkHtml,
  ghostActionTip,
} from "./squad_ghost_acquisitions.js?v=20261031-handpick-ghost2";
import {
  loadPlayerValueTables,
  formatRatingWithPotential,
} from "./player_economics.js";
import {
  loadTransferStatusState,
  resolvePlayerTransferStatus,
  formatSquadStatusHtml,
  listingRemovalOpensAt,
  listingRemovalNoteText,
} from "./player_transfer_status.js?v=20261128-listing-remove";
import {
  loadActiveSuspensions,
  suspensionsByPlayerId,
  formatSuspensionStatusHtml,
  loadClubSquadDiscipline,
  cardsByPlayerId,
  injuriesByPlayerId,
  formatInjuryStatusHtml,
  formatInjuryMatchFitnessHtml,
  formatCardsStatusHtml,
  yellowBanProgress,
  yellowBanTitle,
  YELLOW_BAN_EVERY,
} from "./player_discipline.js?v=20261116-review-fix";
import {
  loadCurrentGpslSeasonLabel,
  playerBlockedSameSeasonTransfer,
  playerBlockedFromTransferMarket,
  SAME_SEASON_TRANSFER_MESSAGE,
  FINAL_YEAR_TRANSFER_MESSAGE,
} from "./player_season_transfer.js?v=20261130-half-label";
import {
  formatSquadContractCell,
  squadContractActionOptionsHtml,
  isContractFinalYear,
  isPesdbLegacyCard,
  analyseSquadContractOutlook,
  playerSellLockReason,
  sellLockMessage,
  sellLockShortLabel,
  signingSellLockBadgeHtml,
  nextTransferWindowPhase,
  playerPreviewListable,
} from "./player_contracts.js?v=20261217-jan-contract-label";
import { loadCalendarStatus } from "./competition_calendar.js";
import { formatWage, oooRenewUpliftPct } from "./wages.js";
import {
  loadClubWageBillSummary,
  wageBillSummaryHtml,
} from "./club_wage_bill.js?v=20261106-owner-view";
import {
  escapeHtml,
  formatForeignTrackingMessage,
  foreignSaleOptionsHtml,
  parseForeignSaleAction,
} from "./foreign_interest.js";
import {
  MAX_VOLUNTARY_CONTRACT_RELEASES,
  VOLUNTARY_RELEASE_ACTION,
  calculateVoluntaryReleaseCost,
  normalizeVoluntaryReleasesRemaining,
  voluntaryReleaseOptionLabel,
} from "./voluntary_contract_release.js?v=20261210-unlimited";
import {
  MAX_NEW_OWNER_RELEASES,
  NEW_OWNER_RELEASE_ACTION,
  NEW_OWNER_LIST_ACTION,
  normalizeNewOwnerReleasesRemaining,
  newOwnerReleaseOptionLabel,
  newOwnerListOptionLabel,
  newOwnerSlotBadgeText,
} from "./new_owner_release.js?v=20260814-empty-labels";
import {
  loadSquadDesignationsState,
  setSquadDesignation,
  squadRoleActionOptionsHtml,
  designationForPlayer,
  designationRoleBadge,
  playerEligibleStar,
  starComplianceRow,
  projectedStarComplianceRow,
  oooComplianceRow,
  fanFavouriteComplianceRow,
  DESIGNATION_STAR,
  DESIGNATION_OOO,
  DESIGNATION_FF,
} from "./squad_designations.js?v=20261211-nat-oooo";
import {
  DEMO_LIST_ID,
  DEMO_LISTED_ID,
  SQUAD_WALK_KINDS,
  createWalkDemoState,
  demoDesignationState,
  demoSquadPlayers,
  demoTransferStatusState,
  clearSquadListWalkStore,
  listingRemovalNoteForWalk,
  readSquadListWalkStore,
  squadWalkthroughActive,
  startSquadWalkthrough,
  stopSquadWalkthrough,
  walkthroughActionOptionsHtml,
} from "./squad_walkthrough.js?v=20261215-walk-card";
import {
  loadClubSaleMarks,
  setClubSaleMark,
  loadMyPlayersScoutingInterest,
  saleMarkBadgeHtml,
  scoutingInterestBadgesHtml,
  notifySaleInterestedClubs,
} from "./player_sale_interest.js?v=20261104-sale-notify";
import { mountStarDemotionPanel } from "./squad_star_demotion.js?v=20261003-big-star";
import { mountLegacyCardsPanel } from "./squad_legacy_cards.js?v=20261106-owner-view";
import {
  loadClubPlayPositions,
  playPositionPitchHtml,
  savePlayerPlayPositions,
  extraPlayPositions,
} from "./play_positions.js?v=20261230-play-pitch";
import {
  loadActiveSeasonLoanPlayerIds,
  loadClubSquadMinimumStatus,
  seasonLoanBadgeHtml,
  seasonLoanTerminateOptionHtml,
  TERMINATE_SEASON_LOAN_ACTION,
  terminateSeasonLoan,
} from "./season_loan.js?v=20260811-ios-action";
import {
  emergencyLoanBadgeHtml,
  emergencyLoanBannerHtml,
  ensureEmergencyLoanStyles,
  loadActiveEmergencyLoanPlayerIds,
  loadEmergencyLoanCandidates,
  loadEmergencyLoanStatus,
  openEmergencyLoanPicker,
  takeEmergencyLoan,
} from "./emergency_loan.js?v=20261017-ffp-emg";
import {
  loadClubYouthBoard,
  placeClubYouthBid,
  renderClubYouthPanel,
  bindClubYouthPanel,
  CLUB_YOUTH_SQUAD_CSS,
} from "./club_youth_squad.js?v=20261208-squad-tab";
import {
  playerThumbLinkHtml,
  playerNameLinkHtml,
  pesdbPlayerUrl,
} from "./player_links.js";
import { initGpslInfoTips, withInfoTip, tipAttrs, tipDataAttrs } from "./gpsl_info_tips.js";
import {
  resolveStaffClubContext,
  mountStaffClubPicker,
} from "./staff_club_preview.js?v=20260811-ios-action";
import {
  SQUAD_TIPS,
  SQUAD_COLUMN_TIPS,
  squadContractTip,
} from "./squad_info_tips.js?v=20261210-unlimited-release";

window.supabase = supabase;

/** Columns needed for squad table + list modal (avoid select *). */
const SQUAD_PLAYER_COLUMNS =
  "Konami_ID, Name, Nation, Position, Rating, Potential, Calc_Potential, Age, market_value, Playstyle, Maximum_Reserve_Price, Contracted_Team, Season_Signed, contract_seasons_remaining, contract_wage";

const SQUAD_CONTRACT_WINDOW_COLUMNS =
  "contract_end_window, contract_join_second_half";

const SQUAD_PLAYER_COLUMNS_LEGACY =
  "Konami_ID, Name, Nation, Position, Rating, Age, market_value, Playstyle, Maximum_Reserve_Price, Contracted_Team, Season_Signed, contract_seasons_remaining, contract_wage";

const SQUAD_TABLE_COLS = 16;

const SQUAD_COLGROUP_HTML = `<colgroup>
  <col class="squad-col-thumb" />
  <col class="squad-col-player" />
  <col class="squad-col-nation" />
  <col class="squad-col-position" />
  <col class="squad-col-age" />
  <col class="squad-col-rating" />
  <col class="squad-col-stat" />
  <col class="squad-col-stat" />
  <col class="squad-col-stat" />
  <col class="squad-col-stat" />
  <col class="squad-col-fitness" />
  <col class="squad-col-playstyle" />
  <col class="squad-col-value" />
  <col class="squad-col-contract" />
  <col class="squad-col-status" />
  <col class="squad-col-action" />
</colgroup>`;

const SQUAD_COLUMN_HEADER_CELLS = [
  ["squad-col-thumb", ""],
  ["squad-col-player", "Player"],
  ["squad-col-nation", "Nation"],
  ["squad-col-position", "Pos"],
  ["squad-col-age", "Age"],
  ["squad-col-rating", "Rating (Pot.)"],
  ["squad-col-stat", "Apps"],
  ["squad-col-stat", "G"],
  ["squad-col-stat", "A"],
  ["squad-col-stat", "Avg"],
  ["squad-col-fitness", "Match Fitness"],
  ["squad-col-playstyle", "Playstyle"],
  ["squad-col-value", "Market Value"],
  ["squad-col-contract", "Contract"],
  ["squad-col-status", "Status"],
  ["squad-col-action", "Action"],
];

const MATCH_FITNESS_LABELS = {
  1: "Fully Fit",
  2: "Match Ready",
  3: "Managing Load",
  4: "Fitness Concern",
  5: "Injury Risk",
};

let squadColumnWidthResizeTimer = null;

function createSquadSectionColumnHeaderRow() {
  const tr = document.createElement("tr");
  tr.className = "squad-section-cols-row";
  tr.innerHTML = SQUAD_COLUMN_HEADER_CELLS.map(([cls, label]) => {
    const tip =
      SQUAD_COLUMN_TIPS[cls] ||
      (label === "Apps"
        ? SQUAD_TIPS.apps
        : label === "G"
          ? SQUAD_TIPS.goals
          : label === "A"
            ? SQUAD_TIPS.assists
            : label === "Avg"
              ? SQUAD_TIPS.avg
              : label === "Match Fitness"
                ? SQUAD_TIPS.matchFitness
                : "");
    return `<th scope="col"${tipAttrs(tip, cls)}>${label}</th>`;
  }).join("");
  return tr;
}

/** One scrollable table per position group so each section has its own scrollbar. */
function createSquadPosSection(groupName, { ghost = false } = {}) {
  const section = document.createElement("section");
  section.className = ghost
    ? "squad-pos-section squad-pos-section--ghost"
    : "squad-pos-section";
  section.dataset.squadGroup = groupName;

  const title = document.createElement("h3");
  title.className = ghost
    ? "squad-pos-section-title squad-pos-section-title--ghost gpsl-has-tip"
    : "squad-pos-section-title";
  title.textContent = groupName;
  if (ghost) {
    title.setAttribute("data-gpsl-tip", SQUAD_TIPS.ghosts);
    title.tabIndex = 0;
  }
  section.appendChild(title);

  const scroll = document.createElement("div");
  scroll.className = "squad-table-scroll";

  const table = document.createElement("table");
  table.className = "gpsl-table squad-table";
  table.innerHTML = SQUAD_COLGROUP_HTML;

  const thead = document.createElement("thead");
  thead.appendChild(createSquadSectionColumnHeaderRow());
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  table.appendChild(tbody);

  scroll.appendChild(table);
  section.appendChild(scroll);
  return { section, table, tbody, scroll };
}

function squadSectionsRoot() {
  return document.getElementById("squadSections");
}

function squadPlayerRows(root = squadSectionsRoot()) {
  if (!root) return [];
  return [...root.querySelectorAll("tr[data-konami-id]")];
}

function isMissingEconomicsColumnError(error) {
  const msg = String(error?.message || "").toLowerCase();
  return msg.includes("potential") || msg.includes("calc_potential");
}

// STATE
let userObj = null;
let userId = null;
let currentUserShort = null;
let squadPlayPositions = new Map();
let squadPlayPositionsReady = false;
let squadPlayPositionsBound = false;
/** True when Admin/Mod is viewing another club (or staff-only with ?club=). */
let staffPreview = false;
const STAFF_SQUAD_CLUB_KEY = "gpsl_admin_squad_club";
let clubNation = null;
let selectedPlayerForListing = null;
let listingAsPreview = false;

// ⭐ NEW: Transfer window state
let transferWindowOpen = false;
let transferStatusState = null;
/** Open listings for this club, keyed by Konami id. Used for the 24-hour remove rule. */
let squadOpenListingsByPlayer = new Map();
/** @type {Map<string, any[]>} */
let squadSuspensionsByPlayer = new Map();
/** @type {Map<string, any[]>} */
let squadInjuriesByPlayer = new Map();
/** @type {Map<string, { level: number, label: string, consecutive: number }>} */
let squadMatchFitnessByPlayer = new Map();
/** Consecutive units needed to climb one fitness level (start=1, sub=0.5). */
let squadMatchFitnessToMax = 4;
/** @type {Map<string, { yellows: number, reds: number }>} */
let squadCardsByPlayer = new Map();
/** Tokens / appeal cards available for squad Action menu */
let squadRewardCtx = {
  hasDoctor: false,
  specialistTokens: 0,
  specialistTier: 2,
  prizeMedical: [],
  appealCards: [],
  /** @type {Map<string, any>} */
  appealableByPlayer: new Map(),
};
let currentGpslSeasonLabel = "";
let activeGpslMonth = null;

const MAX_FOREIGN_INTEREST = 6;
let foreignInterestRemaining = MAX_FOREIGN_INTEREST;
/** Fictional clubs currently tracking (same length as interest slots). */
let foreignTrackingTeams = [];
let voluntaryReleasesRemaining = MAX_VOLUNTARY_CONTRACT_RELEASES;
let newOwnerReleaseState = {
  remaining: 0,
  firstSeason: false,
  windowOpen: false,
  availableNow: false,
  listAvailableNow: false,
  activeListings: 0,
};
let squadManagerState = {
  loaded: false,
  managerId: null,
  managerName: null,
  managerRating: null,
  marketValue: 0,
  sacksRemaining: 0,
  sackWindowOpen: false,
  sackTenureEligible: false,
  pendingOwnerRenewal: false,
  contractSeasonsRemaining: 0,
  managerArchived: false,
  /** Leading manager-draft bid (not contracted yet) */
  ghostDraft: false,
  ghostBidAmount: null,
  ghostHref: null,
};
let playerPurchaseFeeById = new Map();
let squadDesignationsState = null;
let squadWalkthroughOn = false;
let squadWalkDemo = null;
let squadWalkthroughPlayers = [];
/** @type {Map<string, object>} */
let squadSaleMarksByPlayer = new Map();
/** @type {Map<string, object[]>} */
let squadScoutingInterestByPlayer = new Map();
let squadMinimumStatus = null;
/** @type {Set<string>} */
let seasonLoanPlayerIds = new Set();
let emergencyLoanPlayerIds = new Set();
let emergencyLoanStatus = null;
/** @type {object[]} */
let squadGhostPlayers = [];

async function setSquadLeagueBadge(clubShort) {
  const el = document.getElementById("leagueBadgeHeader");
  if (!el || !clubShort) return;
  try {
    const regs = await loadActiveSeasonRegistrations(supabase);
    const div = divisionSlugForClub(regs, clubShort);
    const src = leagueBadgeSrc(div);
    if (!src) {
      el.hidden = true;
      el.removeAttribute("src");
      return;
    }
    const tier = leagueTierForDivision(div);
    el.src = src;
    el.alt = tier === "superleague" ? "Super League" : "Championship";
    el.title = el.alt;
    el.hidden = false;
  } catch (e) {
    console.warn("setSquadLeagueBadge", e);
    el.hidden = true;
  }
}

async function loadClubRowByShort(shortName) {
  let club = null;
  let clubErr = null;
  const clubRes = await supabase
    .from("Clubs")
    .select(
      "ShortName, Club, Nation, foreign_interest_remaining, voluntary_contract_releases_remaining, handpick_intake, foreign_tracking_teams"
    )
    .eq("ShortName", shortName)
    .maybeSingle();
  club = clubRes.data;
  clubErr = clubRes.error;
  if (clubErr?.code === "42703") {
    const fallback = await supabase
      .from("Clubs")
      .select(
        "ShortName, Club, Nation, foreign_interest_remaining, handpick_intake"
      )
      .eq("ShortName", shortName)
      .maybeSingle();
    club = fallback.data;
    clubErr = fallback.error;
  }
  return { club, clubErr };
}

function renderStaffPreviewBanner(clubLabel) {
  const el = document.getElementById("staffSquadPreviewBanner");
  if (!el) return;
  if (!staffPreview) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = `Owner view of ${clubLabel || currentUserShort}. Same squad page they see, including One of our own. Clicks are not saved.`;
}

// ENTRY POINT
document.addEventListener("DOMContentLoaded", async () => {
  initGpslInfoTips();
  await initGlobal();
  await loadPlayerValueTables();

  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    window.location = "login.html";
    return;
  }

  userObj = user;
  userId = user.id;

  document.getElementById("userEmail").textContent = user.email;

  const ctx = await resolveStaffClubContext(user, STAFF_SQUAD_CLUB_KEY);

  if (ctx.staffPicker) {
    await mountStaffClubPicker({
      sessionKey: STAFF_SQUAD_CLUB_KEY,
      hostId: "staffClubPickerHost",
      selectId: "staffSquadClubSelect",
      label: "Preview club squad: ",
      hint: "Pick a club. This page then matches the screen that owner sees. Clicks are not saved.",
      selectedShort: ctx.shortName,
      ownedShort: ctx.ownedShort,
      ownedLabel: ctx.ownedLabel,
    });
  }

  if (ctx.needsAdminPicker || !ctx.shortName) {
    if (ctx.noClub) {
      alert("No club assigned to this account.");
    }
    return;
  }

  staffPreview = !!ctx.adminPreview;

  const { club, clubErr } = await loadClubRowByShort(ctx.shortName);
  if (clubErr || !club) {
    alert(staffPreview ? "Club not found." : "No club assigned to this account.");
    return;
  }

  currentUserShort = club.ShortName;
  renderHandpickIntakeBanner(club);
  clubNation = club.Nation ?? null;
  window.GPSL_CLUB_SHORTNAME = currentUserShort;

  const titleBase = club.Club || ctx.clubLabel || currentUserShort;
  document.getElementById("dashboardTitle").textContent = `${titleBase} Squad`;
  document.getElementById("clubBadgeHeader").src =
    `images/club_badges/${currentUserShort}.png`;
  await setSquadLeagueBadge(currentUserShort);
  renderStaffPreviewBanner(titleBase);

  foreignInterestRemaining = normalizeForeignInterest(
    club.foreign_interest_remaining
  );
  // Seed from Clubs row so a failed sync RPC does not blank the badge (load blip).
  foreignTrackingTeams = Array.isArray(club.foreign_tracking_teams)
    ? club.foreign_tracking_teams.map((t) => String(t)).filter(Boolean)
    : [];
  voluntaryReleasesRemaining = normalizeVoluntaryReleasesRemaining(
    club.voluntary_contract_releases_remaining
  );

  // Paint badges from Clubs row immediately — don't block squad on foreign-interest RPC.
  renderForeignInterestBadge();
  renderVoluntaryReleaseBadge();

  if (staffPreview) {
    await Promise.all([loadStaffOwnerSnapshot(), loadSquadManagerState()]);
    renderNewOwnerReleaseBadge();
    renderSquadManagerBadge();
    applyForeignSaleOptionState();
    applyVoluntaryReleaseOptionState();
  } else {
    await Promise.all([
      loadVoluntaryReleaseState(),
      loadNewOwnerReleaseState(),
      loadSquadManagerState(),
    ]);
    renderNewOwnerReleaseBadge();
    renderSquadManagerBadge();
    applyForeignSaleOptionState();
    applyVoluntaryReleaseOptionState();
    // Refresh tracking names in the background (must not delay table paint).
    void loadForeignInterestState().then(() => {
      renderForeignInterestBadge();
      applyForeignSaleOptionState();
    });
  }

  wireButtons();
  wireSquadTable();
  wireSquadMainTabs();
  ensureClubYouthStyles();

  await loadTransferWindowStatus();
  if (!staffPreview) applyNewOwnerReleaseOptionState();
  await loadSquad();
  document.getElementById("pageWalkthroughSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    if (SQUAD_WALK_KINDS.includes(choice)) {
      beginSquadRoleWalkthrough(choice, { fresh: true });
    }
  });
  const walkParam = new URLSearchParams(window.location.search).get("walk");
  if (SQUAD_WALK_KINDS.includes(walkParam)) {
    const stored = readSquadListWalkStore();
    const resume =
      stored?.kind === walkParam && Number.isInteger(stored.step)
        ? { step: stored.step }
        : { fresh: true };
    beginSquadRoleWalkthrough(walkParam, resume);
  }
  resumeMatchProcessWalkthrough();
  await refreshClubYouthPanel();

  setInterval(async () => {
    await loadTransferWindowStatus();
    if (staffPreview) {
      await loadStaffOwnerSnapshot();
      renderNewOwnerReleaseBadge();
      applyForeignSaleOptionState();
      applyVoluntaryReleaseOptionState();
      applyNewOwnerReleaseOptionState();
    } else {
      await loadNewOwnerReleaseState();
      syncNewOwnerListAvailability();
      renderNewOwnerReleaseBadge();
      applyNewOwnerReleaseOptionState();
    }
    await loadSquad();
    await refreshClubYouthPanel();
  }, 30000);
});

function ensureClubYouthStyles() {
  if (document.getElementById("clubYouthSquadStyles")) return;
  const style = document.createElement("style");
  style.id = "clubYouthSquadStyles";
  style.textContent = CLUB_YOUTH_SQUAD_CSS;
  document.head.appendChild(style);
}

function wireSquadMainTabs() {
  const tabs = document.querySelectorAll("[data-squad-tab]");
  if (!tabs.length || tabs[0].dataset.wired) return;
  tabs.forEach((btn) => {
    btn.dataset.wired = "1";
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-squad-tab");
      tabs.forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      document.querySelectorAll("[data-squad-pane]").forEach((pane) => {
        pane.hidden = pane.getAttribute("data-squad-pane") !== id;
      });
      if (id === "youth") void refreshClubYouthPanel();
    });
  });
}

async function refreshClubYouthPanel() {
  const host = document.getElementById("clubYouthPanel");
  if (!host) return;
  const board = await loadClubYouthBoard(supabase);
  host.innerHTML = renderClubYouthPanel(board);
  bindClubYouthPanel(host, {
    onBid: async (lotId, wage, btn) => {
      if (staffPreview) {
        alert("Staff preview — bids are not saved.");
        return;
      }
      if (!Number.isFinite(wage) || wage < 0) {
        alert("Enter a valid wage bid.");
        return;
      }
      if (btn) btn.disabled = true;
      const { data, error } = await placeClubYouthBid(supabase, lotId, wage);
      if (btn) btn.disabled = false;
      if (error || !data?.ok) {
        alert(data?.message || error?.message || "Bid failed.");
        await refreshClubYouthPanel();
        return;
      }
      await refreshClubYouthPanel();
    },
  });
}

function renderHandpickIntakeBanner(club) {
  const el = document.getElementById("handpickIntakeBanner");
  if (!el) return;
  if (!club?.handpick_intake) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const short = encodeURIComponent(String(club.ShortName || "").toUpperCase());
  el.hidden = false;
  el.innerHTML =
    `<b>Mid-season handpick is open for this club.</b> ` +
    `Your squad is empty until you build a wishlist and admin approves it. ` +
    `<a href="handpick_squad.html?club=${short}" style="color:#ffe08a;font-weight:700;">Open Handpick Squad →</a>` +
    ` · <a href="GPDB.html" style="color:#ffe08a;">Tag players in GPDB</a>`;
}

// ⭐ NEW: Load transfer window status
async function loadTransferWindowStatus() {
  const { data, error } = await supabase
    .from("global_settings_public")
    .select("transfer_window_open")
    .eq("id", 1)
    .single();

  if (error) {
    console.error("Failed to load transfer window status:", error);
    transferWindowOpen = false;
    return;
  }

  transferWindowOpen = data?.transfer_window_open === true;
  syncNewOwnerListAvailability();
}

function syncNewOwnerListAvailability() {
  // List uses the same first-season window as release (not global TW)
  newOwnerReleaseState.listAvailableNow =
    newOwnerReleaseState.availableNow && newOwnerReleaseState.remaining > 0;
}

// ⭐ NEW: Apply UI rules when window is closed
function normalizeForeignInterest(value) {
  const n = Number(value);
  // Base season max 6 + up to 3 shop packs.
  const hardCap = MAX_FOREIGN_INTEREST + 3;
  if (!Number.isFinite(n)) return MAX_FOREIGN_INTEREST;
  return Math.max(0, Math.min(hardCap, Math.trunc(n)));
}

async function loadForeignInterestState() {
  const { data, error } = await supabase.rpc("club_foreign_interest_state");

  if (error) {
    // Keep Clubs-row seed already set at page load — avoid badge flash / empty state.
    console.warn("club_foreign_interest_state (using Clubs row fallback):", error.message || error);
    return;
  }

  if (data?.ok === false && data?.reason === "no_club") {
    return;
  }

  if (data?.foreign_interest_remaining != null) {
    foreignInterestRemaining = normalizeForeignInterest(
      data.foreign_interest_remaining
    );
  }
  if (Array.isArray(data?.tracking_teams)) {
    foreignTrackingTeams = data.tracking_teams.map((t) => String(t)).filter(Boolean);
  }
}

function renderForeignInterestBadge() {
  const el = document.getElementById("foreignInterestBadge");
  if (!el) return;

  el.classList.add("gpsl-has-tip");
  el.setAttribute("data-gpsl-tip", SQUAD_TIPS.foreignInterest);
  el.tabIndex = 0;

  const teams = foreignTrackingTeams.filter(Boolean);
  const slots = foreignInterestRemaining;
  el.classList.toggle("foreign-interest-badge--empty", slots <= 0);

  const slotMain =
    slots <= 0
      ? "No foreign sales left · base 6/season (+3 shop)"
      : `${slots} foreign ${slots === 1 ? "sale" : "sales"} left · base 6/season (+3 shop)`;

  if (slots <= 0 && teams.length === 0) {
    el.innerHTML = `<span class="foreign-interest-main">${escapeHtml(slotMain)}</span>`;
    return;
  }

  const trackHint =
    teams.length > 0
      ? `${formatForeignTrackingMessage(teams)} · Sell via Action at market value`
      : "Sell via Action at market value";

  el.innerHTML = `
    <span class="foreign-interest-main">${escapeHtml(slotMain)}</span><span class="foreign-interest-hint"> · ${escapeHtml(trackHint)}</span>`;
}

/** iOS Safari hides disabled <option>s and can show "No Options" if nothing else remains. */
function squadInfoOptionHtml(label) {
  const text = String(label || "").trim() || "Unavailable";
  return `<option value="noop:info">${text}</option>`;
}

function voluntaryReleaseOptionHtml(player) {
  const cost = calculateVoluntaryReleaseCost(
    player?.contract_wage,
    player?.contract_seasons_remaining
  );
  if (voluntaryReleasesRemaining != null && voluntaryReleasesRemaining <= 0) {
    return squadInfoOptionHtml(voluntaryReleaseOptionLabel(0, cost));
  }
  return `<option value="${VOLUNTARY_RELEASE_ACTION}">${voluntaryReleaseOptionLabel(
    voluntaryReleasesRemaining,
    cost
  )}</option>`;
}

function newOwnerReleaseOptionHtml(player) {
  if (!newOwnerReleaseState.firstSeason && !newOwnerReleaseState.availableNow) {
    return "";
  }

  const pid = String(player?.Konami_ID ?? "");
  const fee = playerPurchaseFeeById.has(pid)
    ? playerPurchaseFeeById.get(pid)
    : null;
  const remaining = newOwnerReleaseState.remaining;
  const availableNow = newOwnerReleaseState.availableNow;
  const eligibleFee = fee != null && fee > 0;

  if (!newOwnerReleaseState.firstSeason) {
    return "";
  }

  if (remaining <= 0) {
    return squadInfoOptionHtml(
      newOwnerReleaseOptionLabel(0, fee, {
        firstSeason: true,
        availableNow: false,
      })
    );
  }

  if (!availableNow) {
    return squadInfoOptionHtml(
      newOwnerReleaseOptionLabel(remaining, fee, {
        firstSeason: true,
        availableNow: false,
      })
    );
  }

  if (!eligibleFee) {
    return squadInfoOptionHtml(
      newOwnerReleaseOptionLabel(remaining, fee, {
        firstSeason: true,
        availableNow: true,
      })
    );
  }

  return `<option value="${NEW_OWNER_RELEASE_ACTION}">${newOwnerReleaseOptionLabel(
    remaining,
    fee,
    { firstSeason: true, availableNow: true }
  )}</option>`;
}

function newOwnerListOptionHtml(player) {
  if (!newOwnerReleaseState.firstSeason) {
    return "";
  }

  const remaining = newOwnerReleaseState.remaining;
  const availableNow = newOwnerReleaseState.availableNow;
  const listNow = newOwnerReleaseState.listAvailableNow;
  const blockedReason = newOwnerListBlockedReason(player);

  if (remaining <= 0) {
    return squadInfoOptionHtml(
      newOwnerListOptionLabel(remaining, {
        firstSeason: true,
        availableNow: false,
        transferWindowOpen: transferWindowOpen,
      })
    );
  }

  if (!availableNow) {
    return squadInfoOptionHtml(
      newOwnerListOptionLabel(remaining, {
        firstSeason: true,
        availableNow: false,
        transferWindowOpen: transferWindowOpen,
      })
    );
  }

  if (blockedReason) {
    return squadInfoOptionHtml(
      `${newOwnerListOptionLabel(remaining, {
        firstSeason: true,
        availableNow: true,
        transferWindowOpen: transferWindowOpen,
      })} — ${blockedReason}`
    );
  }

  if (!listNow) {
    return squadInfoOptionHtml(
      newOwnerListOptionLabel(remaining, {
        firstSeason: true,
        availableNow: true,
        transferWindowOpen: false,
      })
    );
  }

  return `<option value="${NEW_OWNER_LIST_ACTION}">${newOwnerListOptionLabel(remaining, {
    firstSeason: true,
    availableNow: true,
    transferWindowOpen: true,
  })}</option>`;
}

function squadBestMedicalConsult() {
  const rows = squadRewardCtx.prizeMedical || [];
  if (!rows.length) return null;
  return rows[0];
}

function squadRewardActionOptionsHtml(player) {
  const pid = String(player?.Konami_ID ?? "");
  const opts = [];

  const injRows = squadInjuriesByPlayer.get(pid) || [];
  const consult = squadBestMedicalConsult();
  const canMedical =
    squadRewardCtx.hasDoctor &&
    (!!consult || squadRewardCtx.specialistTokens > 0);
  if (canMedical) {
    for (const inj of injRows) {
      if (inj.token_used) continue;
      const iid = inj.injury_id ?? inj.id;
      if (!iid) continue;
      const out = Number(inj.matches_out_remaining) || 0;
      const rec = Number(inj.recovery_remaining) || 0;
      if (out <= 0 && rec <= 0) continue;
      const tier =
        Number(consult?.param_int ?? consult?.matches_removed) ||
        squadRewardCtx.specialistTier ||
        2;
      const who =
        consult?.label ||
        consult?.consultancy_label ||
        `Specialist consult −${tier}`;
      const injLabel = inj.label ? ` (${inj.label})` : "";
      opts.push(
        `<option value="medical:${iid}">${who} (−${tier})${injLabel}</option>`
      );
    }
  }

  const appeal = squadRewardCtx.appealableByPlayer.get(pid);
  if (appeal && squadRewardCtx.appealCards.length) {
    const left = appeal.pending_matches != null ? ` (${appeal.pending_matches} left)` : "";
    opts.push(
      `<option value="appeal:${appeal.suspension_id}">Appeal red card ban${left}</option>`
    );
  }

  return opts.join("\n");
}

function listingHasBid(row) {
  if (!row) return false;
  if (row.hasBid) return true;
  return row.current_highest_bid != null && row.current_highest_bid !== "";
}

function squadListingRow(playerId) {
  return squadOpenListingsByPlayer.get(String(playerId ?? "").trim()) || null;
}

function squadLowerReserveOptionHtml(playerId) {
  const row = squadListingRow(playerId);
  if (!row || row.perpetual_renew === true || row.reserve_lowered_at) return "";
  return `<option value="lower_reserve">Lower reserve (once)</option>`;
}

function squadListingCanRemoveNow(row, now = new Date()) {
  if (!row || row.perpetual_renew === true) return false;
  if (String(row.status || "") !== "Active") return false;
  if (listingHasBid(row)) return false;
  const opens = listingRemovalOpensAt(row.start_time, row.created_at);
  return !!opens && now.getTime() >= opens.getTime();
}

function squadListingRemovalNoteHtml(playerId) {
  if (squadWalkthroughOn && squadWalkDemo) {
    const walkNote = listingRemovalNoteForWalk(playerId, squadWalkDemo);
    if (!walkNote) return "";
    return `<span class="squad-status-sub squad-listing-remove">${walkNote}</span>`;
  }
  const text = listingRemovalNoteText(squadListingRow(playerId));
  if (!text) return "";
  return `<span class="squad-status-sub squad-listing-remove">${text}</span>`;
}

async function loadSquadOpenListings() {
  squadOpenListingsByPlayer = new Map();
  if (!currentUserShort) return;
  const { data, error } = await supabase
    .from("Player_Transfer_Listings")
    .select(
      "id, player_id, status, start_time, created_at, current_highest_bid, perpetual_renew, listing_type, reserve_price, reserve_lowered_at"
    )
    .eq("seller_club_id", currentUserShort)
    .in("status", ["Active", "Pending Window"]);
  if (error) {
    console.warn("squad listings:", error);
    return;
  }
  const rows = (data || []).filter(
    (row) => String(row.listing_type || "").toLowerCase() !== "draft"
  );
  const ids = rows.map((row) => row.id).filter((id) => id != null);
  const bidIds = new Set();
  if (ids.length) {
    const { data: bids, error: bidErr } = await supabase
      .from("Player_Transfer_Bids")
      .select("listing_id, status")
      .in("listing_id", ids);
    if (bidErr) console.warn("squad listing bids:", bidErr);
    for (const bid of bids || []) {
      const st = String(bid.status || "active").toLowerCase();
      if (st === "rejected" || st === "cancelled") continue;
      bidIds.add(bid.listing_id);
    }
  }
  for (const row of rows) {
    const pid = String(row.player_id ?? "").trim();
    if (!pid) continue;
    squadOpenListingsByPlayer.set(pid, {
      ...row,
      hasBid:
        bidIds.has(row.id) ||
        (row.current_highest_bid != null && row.current_highest_bid !== ""),
    });
  }
}

function playerOpenListingKind(playerId) {
  const pid = String(playerId ?? "").trim();
  if (!pid || !transferStatusState) return null;
  if (transferStatusState.awaitingWindowPlayerIds?.has(pid)) {
    return "pending_window";
  }
  if (transferStatusState.activeListedPlayerIds?.has(pid)) {
    return "active";
  }
  if (transferStatusState.sellerReviewPlayerIds?.has(pid)) {
    return "review";
  }
  return null;
}

function saleMarkActionOptionsHtml(playerId) {
  const pid = String(playerId ?? "").trim();
  if (!pid) return "";
  if (squadSaleMarksByPlayer.has(pid)) {
    const interestN = (squadScoutingInterestByPlayer.get(pid) || []).length;
    const notifyOpt =
      interestN > 0
        ? `<option value="notify_sale_interest">Notify ${interestN} interested club${
            interestN === 1 ? "" : "s"
          }</option>`
        : "";
    return `${notifyOpt}<option value="clear_sale_mark">Clear sale mark</option>`;
  }
  return `<option value="mark_sale">Mark for sale (private)</option>`;
}

function squadPlayerNameExtrasHtml(player) {
  const pid = String(player?.Konami_ID ?? "").trim();
  const mark = squadSaleMarksByPlayer.get(pid);
  const interest = squadScoutingInterestByPlayer.get(pid) || [];
  const loanBadge = seasonLoanPlayerIds.has(pid)
    ? seasonLoanBadgeHtml()
    : emergencyLoanPlayerIds.has(pid)
      ? emergencyLoanBadgeHtml()
      : "";
  const roleBadge = roleBadgeForPlayer(player, squadDesignationsState);
  const qualBadges = playerSquadQualificationBadges(player, clubNation);
  const sellLockBadge = signingSellLockBadgeHtml(
    player,
    currentGpslSeasonLabel
  );
  return `${sellLockBadge}${loanBadge}${roleBadge}${qualBadges}${saleMarkBadgeHtml(
    !!mark,
    mark?.note
  )}${scoutingInterestBadgesHtml(interest)}`;
}

function squadActionOptionsHtml(player) {
  if (squadWalkthroughOn) {
    return walkthroughActionOptionsHtml(player, squadWalkDemo);
  }
  const pid = String(player?.Konami_ID ?? "");
  if (seasonLoanPlayerIds.has(pid)) {
    return seasonLoanTerminateOptionHtml(
      !!squadMinimumStatus?.can_terminate_loans
    );
  }

  const rewardOpts = squadRewardActionOptionsHtml(player);
  const saleOpts = saleMarkActionOptionsHtml(pid);
  const listingKind = playerOpenListingKind(pid);

  // Already on the market (or waiting for the window): no re-list / foreign / new-owner list
  if (listingKind === "pending_window") {
    return `
            ${rewardOpts}
            ${saleOpts}
            <option value="unlist">Remove from transfer list</option>
            ${squadLowerReserveOptionHtml(pid)}
            ${squadInfoOptionHtml("Listed — awaiting transfer window")}`;
  }
  if (listingKind === "active") {
    const removeOpt = squadListingCanRemoveNow(squadListingRow(pid))
      ? `<option value="unlist">Remove from listing</option>`
      : "";
    return `
            ${rewardOpts}
            ${saleOpts}
            ${removeOpt}
            ${squadLowerReserveOptionHtml(pid)}
            ${squadInfoOptionHtml("Listed on transfer market")}`;
  }
  if (listingKind === "review") {
    return `
            ${rewardOpts}
            ${saleOpts}
            ${squadInfoOptionHtml("Seller review — Transfer Centre")}`;
  }

  const releaseOpt = voluntaryReleaseOptionHtml(player);
  const newOwnerOpt = newOwnerReleaseOptionHtml(player);
  const newOwnerListOpt = newOwnerListOptionHtml(player);
  const releaseGroup = `${releaseOpt}${newOwnerOpt}${newOwnerListOpt}`;
  const pidKey = String(player?.Konami_ID ?? "").trim();
  const hasWageBid =
    !!transferStatusState?.myExpiryWageBidPlayerIds?.has(pidKey);
  const lockReason = playerSellLockReason(player, currentGpslSeasonLabel);
  const foreignOpts =
    foreignTrackingTeams.length > 0
      ? foreignSaleOptionsHtml(foreignTrackingTeams)
      : `<option value="foreign">Sell to foreign club</option>`;
  const sellMenu = squadSellMenuHtml(player, lockReason, foreignOpts);
  const contractOpts = squadContractActionOptionsHtml(
    player,
    clubNation,
    {
      optionHtml: `${rewardOpts}${saleOpts}${releaseGroup}`,
      sellOptionsHtml: sellMenu,
      hasWageBid,
    },
    squadDesignationsState?.one_of_our_own_player_id ?? null
  );
  if (contractOpts) return contractOpts;

  if (lockReason && !sellMenu) {
    const short =
      sellLockShortLabel(lockReason, player, currentGpslSeasonLabel) ||
      "Signing lock — not listable yet";
    return `${rewardOpts}${saleOpts}${squadInfoOptionHtml(short)}${releaseGroup}`;
  }

  return `
            ${rewardOpts}
            ${saleOpts}
            ${sellMenu}
            ${releaseGroup}`;
}

function squadPlayerPreviewListable(player) {
  if (transferWindowOpen) return false;
  const pid = String(player?.Konami_ID ?? "").trim();
  if (pid && emergencyLoanPlayerIds.has(pid)) return false;
  return playerPreviewListable(player, currentGpslSeasonLabel, activeGpslMonth);
}

/** Transfer List during a window month. List for preview outside one, for the next window only. */
function squadSellMenuHtml(player, lockReason, foreignOpts) {
  const month = String(activeGpslMonth || "").trim().toLowerCase();
  const outsideWindowMonth =
    !transferWindowOpen &&
    !!month &&
    !["january", "june", "july", "august"].includes(month);
  const foreign = transferWindowOpen && !lockReason ? foreignOpts : "";
  if (outsideWindowMonth) {
    if (!squadPlayerPreviewListable(player)) return "";
    return `<option value="list_preview">List for preview</option>${foreign}`;
  }
  if (lockReason) return "";
  return `<option value="list">Transfer List</option>${foreign}`;
}

function playerCanListOrSellLocal(player) {
  return playerBlockedFromTransferMarket(player, currentGpslSeasonLabel) === false;
}

function sellLockMessageLocal(player) {
  return (
    sellLockMessage(
      playerSellLockReason(player, currentGpslSeasonLabel),
      SAME_SEASON_TRANSFER_MESSAGE,
      player
    ) || SAME_SEASON_TRANSFER_MESSAGE
  );
}

/** New Owner transfer list bypasses the same-season signing lock. */
function newOwnerListBlockedReason(player) {
  if (isContractFinalYear(player)) {
    return "final contract year";
  }
  return null;
}

async function loadVoluntaryReleaseState() {
  const { data, error } = await supabase.rpc(
    "club_voluntary_contract_release_state"
  );

  if (error) {
    const msg = String(error.message || "").toLowerCase();
    if (
      msg.includes("club_voluntary_contract_release_state") ||
      msg.includes("voluntary_contract_releases") ||
      error.code === "42883"
    ) {
      return;
    }
    console.warn("club_voluntary_contract_release_state:", error);
    return;
  }

  if (data?.unlimited === true || data?.voluntary_contract_releases_remaining == null) {
    voluntaryReleasesRemaining = null;
  } else if (data?.voluntary_contract_releases_remaining != null) {
    voluntaryReleasesRemaining = normalizeVoluntaryReleasesRemaining(
      data.voluntary_contract_releases_remaining
    );
  }
}

function renderVoluntaryReleaseBadge() {
  const el = document.getElementById("voluntaryReleaseBadge");
  if (!el) return;

  el.classList.add("gpsl-has-tip");
  el.setAttribute("data-gpsl-tip", SQUAD_TIPS.voluntaryRelease);
  el.tabIndex = 0;

  const n = voluntaryReleasesRemaining;
  const unlimited = n == null;
  el.classList.toggle("foreign-interest-badge--empty", !unlimited && n <= 0);
  if (!unlimited && n <= 0) {
    el.textContent = "No voluntary contract releases left";
    return;
  }

  const main = unlimited
    ? "Unlimited voluntary contract releases"
    : `${n} voluntary ${n === 1 ? "release" : "releases"} left`;

  el.innerHTML = `
    <span class="foreign-interest-main">${main}</span><span class="foreign-interest-hint"> · Wage × seasons buy-out · out until January, or the following summer</span>`;
}

async function loadNewOwnerReleaseState() {
  const { data, error } = await supabase.rpc("club_new_owner_release_state");

  if (error) {
    const msg = String(error.message || "").toLowerCase();
    if (
      msg.includes("club_new_owner_release_state") ||
      msg.includes("new_owner_releases") ||
      error.code === "42883"
    ) {
      newOwnerReleaseState = {
        remaining: 0,
        firstSeason: false,
        windowOpen: false,
        availableNow: false,
        listAvailableNow: false,
        activeListings: 0,
      };
      return;
    }
    console.warn("club_new_owner_release_state:", error);
    return;
  }

  applyNewOwnerReleasePayload(data);
}

function applyNewOwnerReleasePayload(data) {
  newOwnerReleaseState = {
    remaining: normalizeNewOwnerReleasesRemaining(
      data?.new_owner_slots_remaining ?? data?.new_owner_releases_remaining
    ),
    firstSeason: Boolean(data?.first_season_at_club),
    windowOpen: Boolean(data?.window_open),
    availableNow: Boolean(data?.available_now),
    listAvailableNow: Boolean(data?.list_available_now),
    activeListings: Number(data?.active_new_owner_listings) || 0,
  };
}

/** Sale marks, scouting badges, and new-owner slots for the club in the dropdown. */
async function loadStaffOwnerSnapshot(playerIds = null) {
  if (!currentUserShort) return;
  const { data, error } = await supabase.rpc("club_squad_staff_owner_snapshot", {
    p_club: currentUserShort,
    p_player_ids: playerIds && playerIds.length ? playerIds : null,
  });
  if (error) {
    console.warn("club_squad_staff_owner_snapshot:", error.message || error);
    return;
  }
  if (data?.new_owner) applyNewOwnerReleasePayload(data.new_owner);
  const marks = Array.isArray(data?.sale_marks) ? data.sale_marks : [];
  squadSaleMarksByPlayer = new Map();
  for (const m of marks) {
    const pid = String(m?.player_id ?? "").trim();
    if (pid) squadSaleMarksByPlayer.set(pid, m);
  }
  const raw =
    data?.scouting_by_player && typeof data.scouting_by_player === "object"
      ? data.scouting_by_player
      : {};
  squadScoutingInterestByPlayer = new Map();
  for (const [pid, clubs] of Object.entries(raw)) {
    squadScoutingInterestByPlayer.set(String(pid), Array.isArray(clubs) ? clubs : []);
  }
}

function renderNewOwnerReleaseBadge() {
  const el = document.getElementById("newOwnerReleaseBadge");
  if (!el) return;

  if (!newOwnerReleaseState.firstSeason) {
    el.hidden = true;
    el.textContent = "";
    return;
  }

  el.hidden = false;
  el.classList.add("gpsl-has-tip");
  el.setAttribute("data-gpsl-tip", SQUAD_TIPS.newOwnerRelease);
  el.tabIndex = 0;
  const n = newOwnerReleaseState.remaining;
  el.classList.toggle("foreign-interest-badge--empty", n <= 0);

  const { main, hint } = newOwnerSlotBadgeText(n, {
    windowOpen: newOwnerReleaseState.windowOpen,
  });
  el.innerHTML = `
    <span class="foreign-interest-main">${main}</span><span class="foreign-interest-hint">${hint}</span>`;
}

async function loadManagerDraftGhostLead() {
  if (!currentUserShort) return null;

  const { data: listing, error } = await supabase
    .from("Manager_Transfer_Listings")
    .select("manager_id, current_highest_bid, current_highest_bidder")
    .eq("listing_type", "draft")
    .eq("status", "Active")
    .eq("current_highest_bidder", currentUserShort)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.warn("manager draft ghost lead:", error);
    return null;
  }
  if (!listing?.manager_id) return null;

  const { data: mgr } = await supabase
    .from("Managers")
    .select("id, name, rating, market_value, contracted_club")
    .eq("id", listing.manager_id)
    .maybeSingle();

  if (!mgr || mgr.contracted_club) return null;

  return {
    managerId: mgr.id,
    managerName: mgr.name,
    managerRating: mgr.rating,
    marketValue: Number(mgr.market_value) || 0,
    ghostBidAmount: Number(listing.current_highest_bid) || null,
    ghostHref: `manager_draftauction_manager.html?manager=${mgr.id}`,
  };
}

async function loadSquadManagerState() {
  const badge = document.getElementById("managerBadge");
  if (!badge || !currentUserShort) return;

  const [{ data: mgr, error: mgrErr }, { data: sackOpen, error: winErr }] =
    await Promise.all([
      supabase
        .from("manager_club_status_public")
        .select(
          "manager_id, manager_name, manager_rating, market_value, manager_sacks_remaining, pending_owner_renewal, contract_seasons_remaining, manager_archived, sack_tenure_eligible"
        )
        .eq("club_short_name", currentUserShort)
        .maybeSingle(),
      supabase.rpc("manager_sack_window_open"),
    ]);

  if (mgrErr) {
    const msg = String(mgrErr.message || "");
    if (!msg.includes("manager_club_status")) {
      console.warn("manager_club_status_public:", mgrErr);
    }
    badge.hidden = true;
    return;
  }

  let previewState = null;
  let openListing = null;
  if (mgr?.manager_id) {
    const [{ data: preview }, { data: listing }] = await Promise.all([
      supabase.rpc("manager_preview_list_state", { p_manager_id: mgr.manager_id }),
      supabase
        .from("Manager_Transfer_Listings")
        .select("id, status")
        .eq("manager_id", mgr.manager_id)
        .in("status", ["Active", "Pending Window"])
        .limit(1)
        .maybeSingle(),
    ]);
    previewState = preview;
    openListing = listing;
  }

  const hasSigned =
    mgr?.manager_id != null &&
    String(mgr?.manager_name || "").trim() !== "";

  let ghost = null;
  if (!hasSigned) {
    ghost = await loadManagerDraftGhostLead();
  }

  squadManagerState = {
    loaded: true,
    managerId: hasSigned ? mgr.manager_id : ghost?.managerId ?? null,
    managerName: hasSigned ? mgr.manager_name : ghost?.managerName ?? null,
    managerRating: hasSigned ? mgr.manager_rating : ghost?.managerRating ?? null,
    marketValue: hasSigned
      ? Number(mgr.market_value) || 0
      : ghost?.marketValue || 0,
    sacksRemaining: Number(mgr?.manager_sacks_remaining) || 0,
    sackWindowOpen: winErr ? newOwnerReleaseState.windowOpen : Boolean(sackOpen),
    sackTenureEligible:
      mgr?.sack_tenure_eligible == null
        ? true
        : Boolean(mgr.sack_tenure_eligible),
    pendingOwnerRenewal: Boolean(mgr?.pending_owner_renewal),
    contractSeasonsRemaining: Number(mgr?.contract_seasons_remaining) || 0,
    managerArchived: Boolean(mgr?.manager_archived),
    ghostDraft: Boolean(ghost && !hasSigned),
    ghostBidAmount: ghost?.ghostBidAmount ?? null,
    ghostHref: ghost?.ghostHref ?? null,
    listMode: openListing?.status === "Pending Window"
      ? "cancel"
      : openListing?.status === "Active"
        ? "listed"
        : previewState?.available
          ? "preview"
          : "none",
    previewLabel: previewState?.label || "",
  };

  renderSquadManagerBadge();
}

function renderSquadManagerBadge() {
  const badge = document.getElementById("managerBadge");
  const mainEl = document.getElementById("managerBadgeMain");
  const listBtn = document.getElementById("listManagerBtn");
  const sackBtn = document.getElementById("sackManagerBtn");
  const renewBtn = document.getElementById("renewManagerBtn");
  if (!badge || !mainEl) return;

  const hasManager =
    squadManagerState.managerId != null &&
    String(squadManagerState.managerName || "").trim() !== "";

  if (!hasManager) {
    badge.hidden = true;
    badge.classList.remove("manager-badge--ghost", "manager-badge--archived");
    mainEl.textContent = "";
    if (listBtn) {
      listBtn.hidden = true;
      listBtn.disabled = true;
    }
    if (sackBtn) {
      sackBtn.hidden = true;
      sackBtn.disabled = true;
    }
    if (renewBtn) {
      renewBtn.hidden = true;
      renewBtn.disabled = true;
    }
    return;
  }

  badge.hidden = false;
  badge.classList.add("gpsl-has-tip");
  badge.tabIndex = 0;
  const rating = squadManagerState.managerRating ?? "—";
  const isGhost = !!squadManagerState.ghostDraft;

  if (isGhost) {
    badge.classList.add("manager-badge--ghost");
    badge.classList.remove("manager-badge--archived");
    badge.setAttribute("data-gpsl-tip", SQUAD_TIPS.managerDraftGhost);
    const bid =
      squadManagerState.ghostBidAmount != null
        ? formatMoney(squadManagerState.ghostBidAmount)
        : "—";
    const href = squadManagerState.ghostHref || "manager_draftauction.html";
    mainEl.innerHTML =
      `👻 Manager draft · leading: ` +
      `<a href="${href}" class="manager-ghost-link">${escapeHtml(
        squadManagerState.managerName
      )}</a>` +
      ` (rating ${escapeHtml(String(rating))}) · Bid ${escapeHtml(bid)}`;
    if (listBtn) {
      listBtn.hidden = true;
      listBtn.disabled = true;
    }
    if (sackBtn) {
      sackBtn.hidden = true;
      sackBtn.disabled = true;
    }
    if (renewBtn) {
      renewBtn.hidden = true;
      renewBtn.disabled = true;
    }
    return;
  }

  badge.classList.remove("manager-badge--ghost");
  const archived = !!squadManagerState.managerArchived;
  badge.classList.toggle("manager-badge--archived", archived);
  badge.setAttribute(
    "data-gpsl-tip",
    archived ? SQUAD_TIPS.managerArchived : SQUAD_TIPS.manager
  );
  const mv = formatMoney(squadManagerState.marketValue);
  const pending = squadManagerState.pendingOwnerRenewal;
  if (archived) {
    mainEl.textContent = pending
      ? `Manager: ${squadManagerState.managerName} (rating ${rating}) · no longer in game · leaves for full MV`
      : `Manager: ${squadManagerState.managerName} (rating ${rating}) · no longer in game · MV ${mv}`;
  } else {
    mainEl.textContent = pending
      ? `Manager: ${squadManagerState.managerName} (rating ${rating}) · renew before August`
      : `Manager: ${squadManagerState.managerName} (rating ${rating}) · MV ${mv}`;
  }

  if (renewBtn) {
    renewBtn.hidden = !pending || archived;
    renewBtn.disabled = !pending || archived;
    renewBtn.classList.add("gpsl-has-tip");
    renewBtn.setAttribute("data-gpsl-tip", SQUAD_TIPS.managerRenew);
    renewBtn.tabIndex = 0;
  }

  const windowOpen = !!squadManagerState.sackWindowOpen;
  const tenureOk =
    archived || squadManagerState.sackTenureEligible !== false;
  const canLive = !pending && windowOpen && tenureOk && squadManagerState.listMode !== "listed";
  const canPreview = !pending && !archived && squadManagerState.listMode === "preview";
  const canCancel = squadManagerState.listMode === "cancel";

  if (listBtn) {
    const show = !archived && (canLive || canPreview || canCancel);
    listBtn.hidden = !show;
    listBtn.disabled = !show;
    listBtn.textContent = canCancel
      ? "Take off preview"
      : canPreview
        ? "List for preview"
        : "List";
    listBtn.dataset.mode = canCancel ? "cancel" : canPreview ? "preview" : "live";
    listBtn.dataset.managerId = String(squadManagerState.managerId);
    listBtn.classList.add("gpsl-has-tip");
    listBtn.setAttribute(
      "data-gpsl-tip",
      archived ? SQUAD_TIPS.managerArchivedList : SQUAD_TIPS.managerList
    );
    listBtn.tabIndex = 0;
  }

  if (sackBtn) {
    const canSack =
      !pending &&
      windowOpen &&
      squadManagerState.sacksRemaining > 0 &&
      (archived || tenureOk);
    sackBtn.hidden = !canSack;
    sackBtn.disabled = !canSack;
    sackBtn.classList.add("gpsl-has-tip");
    sackBtn.setAttribute("data-gpsl-tip", SQUAD_TIPS.managerSack);
    sackBtn.tabIndex = 0;
  }
}

async function loadSquadPurchaseFees(playerIds) {
  playerPurchaseFeeById = new Map();
  const ids = [...new Set((playerIds || []).map((id) => String(id)).filter(Boolean))];
  if (!ids.length || !currentUserShort || !newOwnerReleaseState.firstSeason) {
    return;
  }

  const { data, error } = await supabase
    .from("Transfer_History")
    .select("player_id, fee, transfer_time")
    .eq("buyer_club_id", currentUserShort)
    .in("player_id", ids)
    .gt("fee", 0)
    .order("transfer_time", { ascending: false });

  if (error) {
    console.warn("Transfer_History purchase fees:", error.message);
    return;
  }

  for (const row of data || []) {
    const pid = String(row.player_id);
    if (playerPurchaseFeeById.has(pid)) continue;
    const fee = Number(row.fee);
    if (Number.isFinite(fee) && fee > 0) {
      playerPurchaseFeeById.set(pid, fee);
    }
  }
}

function applyVoluntaryReleaseOptionState() {
  const allow =
    voluntaryReleasesRemaining == null || voluntaryReleasesRemaining > 0;
  document.querySelectorAll("select.squad-action-select").forEach((sel) => {
    const releaseOpt = sel.querySelector(
      `option[value="${VOLUNTARY_RELEASE_ACTION}"], option[data-live-value="${VOLUNTARY_RELEASE_ACTION}"]`
    );
    if (releaseOpt) {
      setSquadOptionAvailable(
        releaseOpt,
        allow,
        null,
        releaseOpt.textContent || "Voluntary release unavailable"
      );
    }
  });
}

/** Prefer enabled "noop" options over disabled — iOS hides disabled options. */
function setSquadOptionAvailable(opt, available, availableLabel, unavailableLabel) {
  if (!opt) return;
  if (!opt.dataset.liveValue && opt.value && !opt.value.startsWith("noop:")) {
    opt.dataset.liveValue = opt.value;
  }
  if (available) {
    if (opt.dataset.liveValue) opt.value = opt.dataset.liveValue;
    opt.disabled = false;
    if (availableLabel != null) opt.textContent = availableLabel;
  } else {
    opt.value = "noop:ua";
    opt.disabled = false;
    if (unavailableLabel != null) opt.textContent = unavailableLabel;
  }
}

function applyForeignSaleOptionState() {
  const windowShut = !transferWindowOpen;
  const allowForeign =
    !windowShut &&
    foreignInterestRemaining > 0 &&
    foreignTrackingTeams.length > 0;
  document.querySelectorAll("select.squad-action-select").forEach((sel) => {
    const pid = sel.dataset.playerId;
    const row = sel.closest("tr[data-konami-id]");
    const rowPlayer = {
      Season_Signed: row?.dataset.seasonSigned,
      contract_seasons_remaining: row?.dataset.contractSeasons,
      contract_end_window: row?.dataset.contractEndWindow,
      contract_join_second_half: row?.dataset.contractJoinSecondHalf === "1",
    };
    const lockReason = pid
      ? playerSellLockReason(rowPlayer, currentGpslSeasonLabel)
      : null;

    const listOpt = sel.querySelector(
      'option[value="list"], option[data-live-value="list"]'
    );
    const foreignOpts = sel.querySelectorAll(
      'option[value="foreign"], option[value^="foreign:"], option[data-live-value="foreign"], option[data-live-value^="foreign:"]'
    );

    if (lockReason) {
      const lockLabel =
        sellLockShortLabel(lockReason, rowPlayer, currentGpslSeasonLabel) ||
        "Signing lock — not listable yet";
      setSquadOptionAvailable(listOpt, false, null, lockLabel);
      foreignOpts.forEach((opt) => {
        setSquadOptionAvailable(opt, false, null, lockLabel);
      });
      return;
    }

    // Listings allowed with TW shut; bidding stays window-gated server-side
    setSquadOptionAvailable(listOpt, true, "Transfer List", null);

    foreignOpts.forEach((opt) => {
      const ok = allowForeign;
      const label = windowShut
        ? "Foreign sale — window closed"
        : allowForeign
          ? opt.dataset.liveLabel || opt.textContent
          : "No foreign interest left";
      if (!opt.dataset.liveLabel && opt.value && !opt.value.startsWith("noop:")) {
        opt.dataset.liveLabel = opt.textContent;
      }
      setSquadOptionAvailable(opt, ok, opt.dataset.liveLabel || null, label);
    });

    const legacyForeign = sel.querySelector(
      'option[value="foreign"], option[data-live-value="foreign"]'
    );
    if (legacyForeign && foreignTrackingTeams.length === 0) {
      const ok = allowForeign;
      const label = windowShut
        ? "Foreign sale — window closed"
        : allowForeign
          ? "Sell to foreign club"
          : "No foreign interest left";
      setSquadOptionAvailable(
        legacyForeign,
        ok,
        "Sell to foreign club",
        label
      );
    }
  });
}

function applyNewOwnerReleaseOptionState() {
  document.querySelectorAll("select.squad-action-select").forEach((sel) => {
    const releaseOpt = sel.querySelector(
      `option[value="${NEW_OWNER_RELEASE_ACTION}"], option[data-live-value="${NEW_OWNER_RELEASE_ACTION}"]`
    );
    const listOpt = sel.querySelector(
      `option[value="${NEW_OWNER_LIST_ACTION}"], option[data-live-value="${NEW_OWNER_LIST_ACTION}"]`
    );
    const allowRelease =
      newOwnerReleaseState.availableNow && newOwnerReleaseState.remaining > 0;
    const allowList =
      newOwnerReleaseState.listAvailableNow &&
      newOwnerReleaseState.remaining > 0;
    setSquadOptionAvailable(releaseOpt, allowRelease, null, null);
    setSquadOptionAvailable(listOpt, allowList, null, null);
  });
}

function closedWindowListingMessage() {
  let listable = 0;
  let locked = 0;
  document.querySelectorAll("select.squad-action-select").forEach((sel) => {
    const listOpt = sel.querySelector(
      'option[value="list"], option[value="list_preview"], option[data-live-value="list"], option[data-live-value="list_preview"]'
    );
    if (!listOpt) return;
    if (listOpt.value === "list" || listOpt.value === "list_preview") listable += 1;
    else if (/signing lock/i.test(listOpt.textContent || "")) locked += 1;
  });

  const lockRule =
    "A player in the first half of their contract cannot be listed. A first-half signing becomes listable from the January window; a January signing from the next summer.";

  const previewPhase = nextTransferWindowPhase(activeGpslMonth);
  if (!transferWindowOpen && previewPhase) {
    if (listable === 0) {
      return `Transfer window is currently CLOSED. List for preview is on players who can be sold in ${previewPhase.label}. The listing is view only until that window opens.`;
    }
    const who =
      listable === 1
        ? "1 player can be listed for preview"
        : `${listable} players can be listed for preview`;
    return `Transfer window is currently CLOSED. ${who}. It stays view only until ${previewPhase.label}, then the auction starts.`;
  }

  if (listable === 0) {
    return `Transfer window is currently CLOSED. ${lockRule}`;
  }
  const who =
    listable === 1
      ? "1 player is already past that lock and can be listed now"
      : `${listable} players are already past that lock and can be listed now`;
  const waiting = locked
    ? ` ${locked} still in the first half cannot.`
    : "";
  return `Transfer window is currently CLOSED. ${lockRule} ${who}; the auction clock and bidding start when the window opens (June–August and January).${waiting}`;
}

function applyTransferWindowRules() {
  const msg = document.getElementById("windowClosedMessage");
  applyForeignSaleOptionState();
  applyVoluntaryReleaseOptionState();
  applyNewOwnerReleaseOptionState();
  if (!msg) return;
  if (transferWindowOpen) {
    msg.style.display = "none";
    return;
  }
  msg.textContent = closedWindowListingMessage();
  msg.style.display = "block";
}

async function loadFreshTransferStatusState() {
  return loadTransferStatusState(supabase);
}

// LOAD SQUAD — render actions ASAP; patch stats/listings without rebuilding dropdowns
function paintWalkthroughBadges() {
  const kind = squadWalkDemo?.kind || "";
  const foreign = document.getElementById("foreignInterestBadge");
  if (foreign && (kind === "foreign" || kind === "list" || kind === "release")) {
    foreign.hidden = false;
    foreign.innerHTML =
      `<span class="foreign-interest-main">${squadWalkDemo?.foreignSlots ?? 4} foreign sales left · base 6/season (+3 shop)</span>` +
      `<span class="foreign-interest-hint"> · Sell via Action at market value</span>`;
  }
  const voluntary = document.getElementById("voluntaryReleaseBadge");
  if (voluntary && (kind === "release" || kind === "newowner")) {
    voluntary.hidden = false;
    voluntary.innerHTML =
      `<span class="foreign-interest-main">Unlimited voluntary contract releases</span>` +
      `<span class="foreign-interest-hint"> · Wage × seasons buy-out · out until January, or the following summer</span>`;
  }
  const newOwner = document.getElementById("newOwnerReleaseBadge");
  if (newOwner && kind === "newowner") {
    newOwner.hidden = false;
    newOwner.innerHTML =
      `<span class="foreign-interest-main">${squadWalkDemo?.newOwnerSlots ?? 2} first-season slots left · max 3/season</span>` +
      `<span class="foreign-interest-hint"> · Pre-season / June–Aug / January open · Release (fee refund) or transfer list (slot returns if unsold)</span>`;
  }
  const closed = document.getElementById("windowClosedMessage");
  if (closed) {
    if (squadWalkDemo && squadWalkDemo.windowOpen === false) {
      closed.style.display = "block";
      closed.textContent =
        "Transfer window is currently CLOSED. List for preview is on players who can be sold in the next window. The listing is view only until that window opens.";
    } else if (squadWalkthroughOn) {
      closed.style.display = "none";
    }
  }
}

function paintSquadWalkthrough() {
  const state = squadDesignationsState || demoDesignationState();
  const transferState = demoTransferStatusState(squadWalkDemo);
  transferStatusState = transferState;
  if (squadWalkDemo?.saleMarks) {
    squadSaleMarksByPlayer = new Map(squadWalkDemo.saleMarks);
  } else {
    squadSaleMarksByPlayer = new Map();
  }
  if (squadWalkDemo?.kind === "sell" && squadWalkDemo.saleMarks.has(DEMO_LIST_ID)) {
    squadScoutingInterestByPlayer = new Map([
      [
        DEMO_LIST_ID,
        [
          { club_short_name: "LIV", club_name: "Liverpool", owner_tag: "DemoA" },
          { club_short_name: "ACM", club_name: "Milan", owner_tag: "DemoB" },
        ],
      ],
    ]);
  } else {
    squadScoutingInterestByPlayer = new Map();
  }
  const removed = squadWalkDemo?.removedIds || new Set();
  const visiblePlayers = (squadWalkthroughPlayers || []).filter(
    (p) => !removed.has(String(p.Konami_ID))
  );
  paintWalkthroughBadges();
  renderSquadCompliance(visiblePlayers, state, []);
  renderSquad(visiblePlayers, transferState, new Map(), state, []);
  refreshSquadDesignationSelects(visiblePlayers, state);
}

function applyWalkthroughDesignation(playerId, designation) {
  const next = {
    ...(squadDesignationsState || demoDesignationState()),
    designations: {},
    one_of_our_own_player_id: null,
    fan_favourite_player_id: null,
  };
  const id = String(playerId || "");
  if (designation === DESIGNATION_OOO) {
    next.designations[id] = DESIGNATION_OOO;
    next.one_of_our_own_player_id = id;
  } else if (designation === DESIGNATION_FF) {
    next.designations[id] = DESIGNATION_FF;
    next.fan_favourite_player_id = id;
  }
  squadDesignationsState = next;
  paintSquadWalkthrough();
}

function closeWalkthroughListModal() {
  listingAsPreview = false;
  selectedPlayerForListing = null;
  const backdrop = document.getElementById("list-player-modal-backdrop");
  if (backdrop) backdrop.style.display = "none";
}

function openWalkthroughListModal(preview) {
  const player =
    squadWalkthroughPlayers.find((p) => String(p.Konami_ID) === DEMO_LIST_ID) ||
    demoSquadPlayers(clubNation).find((p) => String(p.Konami_ID) === DEMO_LIST_ID);
  if (!player) return;
  listingAsPreview = !!preview;
  openListPlayerModal(player);
  const reserveInput = document.getElementById("reserveInput");
  if (reserveInput) {
    reserveInput.value = formatNumeric(player.market_value);
    validateReserveInput();
  }
  if (squadWalkDemo) squadWalkDemo.lastReserve = Number(player.market_value) || 0;
}

function confirmWalkthroughListing(asPreview) {
  if (!squadWalkDemo) return;
  const pid = DEMO_LIST_ID;
  const reserveInput = document.getElementById("reserveInput");
  const reserve = parseNumericInput(reserveInput?.value || "") || squadWalkDemo.lastReserve || 0;
  squadWalkDemo.lastReserve = reserve;
  if (asPreview) {
    squadWalkDemo.pendingWindowIds.add(pid);
    squadWalkDemo.listedIds.delete(pid);
  } else {
    squadWalkDemo.listedIds.add(pid);
    squadWalkDemo.pendingWindowIds.delete(pid);
    squadWalkDemo.listingCanRemove.set(pid, false);
    squadWalkDemo.listingHasBid.set(pid, false);
  }
  closeWalkthroughListModal();
  paintSquadWalkthrough();
}

function applyWalkthroughDemoAction(action, playerId) {
  if (!squadWalkDemo) return;
  const pid = String(playerId || "");
  if (action === "close_list_modal") {
    closeWalkthroughListModal();
    return;
  }
  if (action === "confirm_list") {
    confirmWalkthroughListing(false);
    return;
  }
  if (action === "confirm_list_preview") {
    confirmWalkthroughListing(true);
    return;
  }
  if (action === "list" || action === "list_preview") {
    openWalkthroughListModal(action === "list_preview");
    return;
  }
  if (action === "unlist" && pid === DEMO_LISTED_ID) {
    squadWalkDemo.listedIds.delete(pid);
    squadWalkDemo.listingCanRemove.delete(pid);
    squadWalkDemo.listingHasBid.delete(pid);
    paintSquadWalkthrough();
    return;
  }
  if (action === "mark_sale" && pid === DEMO_LIST_ID) {
    squadWalkDemo.saleMarks.set(pid, { note: "Demo note — private" });
    paintSquadWalkthrough();
    return;
  }
  if (action === "clear_sale_mark" && pid === DEMO_LIST_ID) {
    squadWalkDemo.saleMarks.delete(pid);
    paintSquadWalkthrough();
    return;
  }
  if (action === "foreign" && pid) {
    squadWalkDemo.foreignSlots = Math.max(0, (squadWalkDemo.foreignSlots || 1) - 1);
    squadWalkDemo.removedIds.add(pid);
    paintSquadWalkthrough();
    return;
  }
  if (action === "new-owner-release" && pid) {
    squadWalkDemo.newOwnerSlots = Math.max(0, (squadWalkDemo.newOwnerSlots || 1) - 1);
    squadWalkDemo.removedIds.add(pid);
    paintSquadWalkthrough();
    return;
  }
  if (action === "new-owner-list" && pid) {
    squadWalkDemo.newOwnerSlots = Math.max(0, (squadWalkDemo.newOwnerSlots || 1) - 1);
    squadWalkDemo.listedIds.add(pid);
    squadWalkDemo.listingCanRemove.set(pid, false);
    squadWalkDemo.listingHasBid.set(pid, false);
    paintSquadWalkthrough();
    return;
  }
  if (action === "release-contract" && pid) {
    squadWalkDemo.removedIds.add(pid);
    paintSquadWalkthrough();
  }
}

function beginSquadRoleWalkthrough(kind, opts = {}) {
  if (!SQUAD_WALK_KINDS.includes(kind)) return;
  if (squadWalkthroughActive()) stopSquadWalkthrough();
  closeWalkthroughListModal();
  if (opts.fresh) clearSquadListWalkStore();
  squadWalkthroughOn = true;
  squadWalkDemo = createWalkDemoState(kind);
  const resumeAt = Number.isInteger(opts.step) ? opts.step : 0;
  // Returning from Transfer Market mid-tour: keep the listed / preview end state.
  if (kind === "list" && resumeAt >= 4) {
    squadWalkDemo.listedIds.add(DEMO_LIST_ID);
  }
  if (kind === "preview" && resumeAt >= 4) {
    squadWalkDemo.pendingWindowIds.add(DEMO_LIST_ID);
  }
  squadWalkthroughPlayers = demoSquadPlayers(clubNation);
  squadDesignationsState = demoDesignationState();
  document.querySelector('[data-squad-tab="squad"]')?.click();
  const walkSelect = document.getElementById("pageWalkthroughSelect");
  if (walkSelect) walkSelect.value = kind;
  paintSquadWalkthrough();
  startSquadWalkthrough(kind, {
    step: resumeAt,
    fresh: !!opts.fresh,
    onExit: () => endSquadRoleWalkthrough(),
    onApply: (action, playerId) => applyWalkthroughDemoAction(action, playerId),
    getMeta: () => ({
      reserve: squadWalkDemo?.lastReserve || 72000000,
      seller: currentUserShort || "DEMO",
      preview: kind === "preview",
      mv: 72000000,
    }),
  });
}

function endSquadRoleWalkthrough() {
  if (!squadWalkthroughOn) return;
  closeWalkthroughListModal();
  squadWalkthroughOn = false;
  squadWalkDemo = null;
  squadWalkthroughPlayers = [];
  const walkSelect = document.getElementById("pageWalkthroughSelect");
  if (walkSelect) walkSelect.value = "";
  void loadSquad();
}

async function loadSquad() {
  if (squadWalkthroughOn) {
    paintSquadWalkthrough();
    return;
  }
  const root = squadSectionsRoot();
  const hadSquad = !!root?.querySelector("tr[data-konami-id]");

  if (root && !hadSquad) {
    root.innerHTML =
      '<p class="squad-loading-msg" style="color:#888;padding:16px;">Loading squad…</p>';
  }

  let { data: players, error } = await supabase
    .from("Players")
    .select(`${SQUAD_PLAYER_COLUMNS}, ${SQUAD_CONTRACT_WINDOW_COLUMNS}`)
    .eq("Contracted_Team", currentUserShort);

  if (error && String(error.message || "").includes("contract_")) {
    ({ data: players, error } = await supabase
      .from("Players")
      .select(SQUAD_PLAYER_COLUMNS)
      .eq("Contracted_Team", currentUserShort));
  }

  if (error && isMissingEconomicsColumnError(error)) {
    ({ data: players, error } = await supabase
      .from("Players")
      .select(SQUAD_PLAYER_COLUMNS_LEGACY)
      .eq("Contracted_Team", currentUserShort));
  }

  currentGpslSeasonLabel = await loadCurrentGpslSeasonLabel(supabase);
  try {
    const cal = await loadCalendarStatus(supabase);
    activeGpslMonth = cal?.active_gpsl_month
      ? String(cal.active_gpsl_month).toLowerCase()
      : null;
  } catch {
    activeGpslMonth = null;
  }

  if (error) {
    console.error("Squad load error", error);
    if (root) {
      root.innerHTML =
        '<p class="squad-loading-msg" style="color:#f88;padding:16px;">Failed to load squad.</p>';
    }
    return;
  }

  const list = players || [];
  const playerIds = list.map((p) => String(p.Konami_ID));

  squadGhostPlayers = await loadSquadGhostAcquisitions(supabase, currentUserShort);
  const ghostIds = squadGhostPlayers.map((g) => String(g.Konami_ID));
  const idsKey = [...playerIds, ...ghostIds].sort().join(",");

  squadDesignationsState = await loadSquadDesignationsState(
    supabase,
    currentUserShort
  );
  const playPack = await loadClubPlayPositions(supabase, currentUserShort);
  squadPlayPositions = playPack.byPlayer;
  squadPlayPositionsReady = playPack.ready;
  bindSquadPlayPositions();
  mountStarDemotionPanel(supabase, currentUserShort, loadSquad);
  mountLegacyCardsPanel(supabase, currentUserShort, loadSquad, {
    staffPreview,
    ownerLens: staffPreview,
  });
  [squadMinimumStatus, seasonLoanPlayerIds, emergencyLoanPlayerIds, emergencyLoanStatus] =
    await Promise.all([
      loadClubSquadMinimumStatus(supabase, currentUserShort),
      loadActiveSeasonLoanPlayerIds(supabase, currentUserShort),
      loadActiveEmergencyLoanPlayerIds(supabase, currentUserShort),
      loadEmergencyLoanStatus(supabase, currentUserShort),
    ]);
  await loadSquadPurchaseFees(playerIds);

  renderSquadCompliance(list, squadDesignationsState, squadGhostPlayers);

  const ownerSnapPromise = staffPreview ? loadStaffOwnerSnapshot(playerIds) : null;
  const [state, seasonStats, suspensionList, discipline, saleMarks, scoutInterest] =
    await Promise.all([
      loadFreshTransferStatusState(),
      loadPlayerSeasonStatsForSquad(supabase, playerIds, currentUserShort),
      loadActiveSuspensions(supabase, { club: currentUserShort }),
      loadClubSquadDiscipline(supabase, currentUserShort),
      ownerSnapPromise
        ? ownerSnapPromise.then(() => ({ byPlayer: squadSaleMarksByPlayer }))
        : loadClubSaleMarks(supabase).catch((err) => {
            console.warn("sale marks:", err);
            return { byPlayer: new Map() };
          }),
      ownerSnapPromise
        ? ownerSnapPromise.then(() => ({ byPlayer: squadScoutingInterestByPlayer }))
        : loadMyPlayersScoutingInterest(supabase, playerIds).catch((err) => {
            console.warn("scouting interest:", err);
            return { byPlayer: new Map() };
          }),
    ]);
  transferStatusState = state;
  await loadSquadOpenListings();
  squadSaleMarksByPlayer = saleMarks?.byPlayer || new Map();
  squadScoutingInterestByPlayer = scoutInterest?.byPlayer || new Map();
  if (staffPreview) renderNewOwnerReleaseBadge();
  squadSuspensionsByPlayer = suspensionsByPlayerId(suspensionList);
  squadInjuriesByPlayer = injuriesByPlayerId(discipline.injuries);
  squadCardsByPlayer = cardsByPlayerId(discipline.cards);
  await loadSquadMatchFitness(currentUserShort);
  await loadSquadRewardContext();
  if (!transferStatusState.currentSeasonLabel && currentGpslSeasonLabel) {
    transferStatusState.currentSeasonLabel = currentGpslSeasonLabel;
  } else if (transferStatusState.currentSeasonLabel) {
    currentGpslSeasonLabel = transferStatusState.currentSeasonLabel;
  }

  const statsMap = statsMapByPlayerId(seasonStats);
  if (!hadSquad || root?.dataset.squadIds !== idsKey) {
    renderSquad(
      list,
      transferStatusState,
      statsMap,
      squadDesignationsState,
      squadGhostPlayers
    );
    if (root) root.dataset.squadIds = idsKey;
  } else {
    patchSquadEnrichment(transferStatusState, statsMap);
    // Rebuild Action menus so season unlock / appeals / foreign sales stay current
    refreshSquadDesignationSelects(list, squadDesignationsState);
  }

  await refreshSquadWageBill();
}

async function refreshSquadWageBill() {
  const body = document.getElementById("squadWageBillBody");
  if (!body || !currentUserShort) return;

  try {
    const bill = await loadClubWageBillSummary(supabase, currentUserShort);
    const financesHref = staffPreview
      ? `finances.html?club=${encodeURIComponent(currentUserShort)}`
      : "finances.html";
    body.innerHTML = wageBillSummaryHtml(bill, { linkFinances: true, financesHref });
  } catch (err) {
    console.warn("refreshSquadWageBill:", err);
    body.innerHTML = `<p class="note" style="margin:0;color:#f88;">Could not load wage bill.</p>`;
  }
}

function refreshSquadDesignationSelects(players, state) {
  document.querySelectorAll("select.squad-action-select").forEach((sel) => {
    const pid = sel.dataset.playerId;
    const player = players.find((p) => String(p.Konami_ID) === String(pid));
    if (!player) return;
    sel.innerHTML = `
            <option value="">Action</option>
            <option value="play-positions">Playable Positions</option>
            ${squadRoleActionOptionsHtml(player, state, clubNation)}
            ${squadActionOptionsHtml(player)}`;
    sel.value = "";
  });
  applyTransferWindowRules();
  applyForeignSaleOptionState();
  applyVoluntaryReleaseOptionState();
  applyNewOwnerReleaseOptionState();
}

async function loadSquadRewardContext() {
  squadRewardCtx = {
    hasDoctor: false,
    specialistTokens: 0,
    specialistTier: 2,
    prizeMedical: [],
    appealCards: [],
    appealableByPlayer: new Map(),
  };

  const clubArg = staffPreview ? currentUserShort : null;
  const [medRes, prizeTokRes, invRes, appealRes] = await Promise.all([
    supabase.rpc("medical_room_state", { p_club: clubArg }),
    supabase.rpc("medical_room_prize_tokens", { p_club: clubArg }),
    supabase.rpc("club_prize_inventory_state", { p_club: clubArg }),
    supabase.rpc("club_appealable_red_suspensions", { p_club: clubArg }),
  ]);

  if (!medRes.error && medRes.data?.ok) {
    squadRewardCtx.hasDoctor = !!medRes.data.has_doctor;
    squadRewardCtx.specialistTokens = Number(medRes.data.specialist_tokens) || 0;
    squadRewardCtx.specialistTier =
      Number(medRes.data.specialist_matches_removed) || 2;
    // Prefer token_used from medical room when discipline SQL lacks it
    for (const inj of medRes.data.active_injuries || []) {
      if (!inj?.token_used || !inj.injury_id) continue;
      const pid = String(inj.player_id || "");
      const rows = squadInjuriesByPlayer.get(pid) || [];
      for (const row of rows) {
        if (Number(row.injury_id ?? row.id) === Number(inj.injury_id)) {
          row.token_used = true;
        }
      }
    }
  }

  if (!prizeTokRes.error && Array.isArray(prizeTokRes.data)) {
    // Unified named consults (vault + prize), strongest first
    squadRewardCtx.prizeMedical = prizeTokRes.data.slice().sort((a, b) => {
      const tb = Number(b.param_int ?? b.matches_removed) || 0;
      const ta = Number(a.param_int ?? a.matches_removed) || 0;
      return tb - ta || (Number(a.consult_id) || 0) - (Number(b.consult_id) || 0);
    });
    if (squadRewardCtx.prizeMedical.length) {
      squadRewardCtx.specialistTokens = squadRewardCtx.prizeMedical.length;
    }
  }

  const items = invRes.data?.items || [];
  squadRewardCtx.appealCards = items.filter(
    (i) => i.prize_type === "appeal_card" && i.status === "available"
  );

  const appeals = Array.isArray(appealRes.data) ? appealRes.data : [];
  for (const s of appeals) {
    if (s?.player_id != null && s?.suspension_id != null) {
      squadRewardCtx.appealableByPlayer.set(String(s.player_id), s);
    }
  }
}

async function applySquadMedicalToken(injuryId) {
  const consult = squadBestMedicalConsult();
  const tier =
    Number(consult?.param_int ?? consult?.matches_removed) ||
    squadRewardCtx.specialistTier ||
    2;
  const who =
    consult?.label ||
    consult?.consultancy_label ||
    `Specialist consult (−${tier})`;
  if (
    !confirm(
      `Doctor refers this injury to:\n${who}\n\n` +
        `Token −${tier} matches, but capped at half of the matches still left on this injury ` +
        `(e.g. 18 left + −10 token → remove 9, 9 remain).\n` +
        `One consult per injury.`
    )
  ) {
    return;
  }
  const payload = { p_injury_id: Number(injuryId) };
  if (consult?.consult_id != null) payload.p_consult_id = Number(consult.consult_id);
  else if (consult?.inventory_id != null)
    payload.p_inventory_id = Number(consult.inventory_id);
  else if (consult?.id != null) payload.p_inventory_id = Number(consult.id);
  else payload.p_prefer_specialist = true;
  const { data, error } = await supabase.rpc(
    "medical_apply_specialist_token",
    payload
  );
  if (error) {
    alert(error.message || "Could not apply specialist consult.");
    return;
  }
  alert(
    `${data?.label || who}: removed ${data?.matches_removed ?? 0} match(es)` +
      (data?.remaining_after != null ? ` · ${data.remaining_after} still left` : "") +
      `.`
  );
  await loadSquad();
}

async function applySquadAppeal(suspensionId) {
  const card = squadRewardCtx.appealCards[0];
  if (!card?.id) {
    alert("No appeal cards available. Check Rewards Centre.");
    return;
  }
  const note = window.prompt("Optional note for the appeal review:", "") || null;
  if (
    !confirm(
      "Submit a red-card appeal? This spends one appeal card and goes to admin review."
    )
  ) {
    return;
  }
  const { error } = await supabase.rpc("prize_submit_suspension_appeal", {
    p_suspension_id: Number(suspensionId),
    p_inventory_id: card.id,
    p_owner_note: note,
  });
  if (error) {
    alert(error.message || "Could not submit appeal.");
    return;
  }
  alert("Appeal submitted — pending admin review.");
  await loadSquad();
}

function renderContractOutlookHtml(players) {
  const outlook = analyseSquadContractOutlook(
    players,
    clubNation,
    activeGpslMonth,
    squadDesignationsState?.one_of_our_own_player_id ?? null
  );
  if (!outlook.midDealCount && !outlook.finalYearCount) return "";

  const parts = [];

  if (outlook.midDealSellWindow && outlook.midDealCount > 0) {
    const names = outlook.midDeal
      .slice(0, 8)
      .map((p) => escapeHtml(p.Name || `Player ${p.Konami_ID}`))
      .join(", ");
    const more =
      outlook.midDealCount > 8
        ? ` +${outlook.midDealCount - 8} more`
        : "";
    const lockAt = outlook.lastChanceLocksAtJanuary
      ? "GPSL January"
      : "the summer rollover";
    parts.push(`
      <div class="squad-contract-outlook-block squad-contract-outlook-block--warn">
        <strong>Last chance to sell</strong>
        <p>
          <strong>${outlook.midDealCount}</strong> player${outlook.midDealCount === 1 ? "" : "s"}
          can still be listed or sold, but enter the final half of their contract at
          <b>${lockAt}</b> (no sales after that — renew if eligible, or wage bids):
          ${names}${more}.
        </p>
      </div>`);
  }

  if (outlook.finalYearCount > 0) {
    parts.push(`
      <div class="squad-contract-outlook-block">
        <strong>Final-year contracts</strong>
        <p>
          <strong>${outlook.finalYearCount}</strong> potentially leaving when their contract
          ends (season end, or GPSL January for January signings) if not renewed / won.
          · Re-signable on Squad (HG ≤23 / non-HG ≤21 / OooO +2.5% / legacy):
          <strong>${outlook.reSignableCount}</strong>
          · Contested wage market:
          <strong>${outlook.contestedCount}</strong>${
            outlook.contestedCount
              ? ` — <a href="expiring_contracts.html">Expiring Contracts</a>`
              : ""
          }
        </p>
      </div>`);
  }

  return `
    <div class="squad-contract-outlook" aria-label="Contract outlook">
      <h3 class="squad-contract-outlook-title gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.contractOutlook)}>Contract outlook</h3>
      ${parts.join("")}
    </div>`;
}

function renderSquadCompliance(players, designationsState, ghostPlayers = []) {
  const el = document.getElementById("squadCompliancePanel");
  if (!el) return;

  const c = analyseSquadComposition(players, clubNation);
  const rows = squadComplianceRuleRows(c, clubNation, squadMinimumStatus);
  if (designationsState) {
    rows.push(starComplianceRow(designationsState));
    rows.push(oooComplianceRow(designationsState));
    rows.push(fanFavouriteComplianceRow(designationsState));
  }

  const ghosts = ghostPlayers || [];
  const hasGhosts = ghosts.length > 0;
  const projected = hasGhosts
    ? analyseSquadCompositionProjected(players, ghosts, clubNation)
    : null;
  const projectedRows = hasGhosts
    ? squadComplianceRuleRows(projected, clubNation, squadMinimumStatus)
    : [];
  const projectedByRule = new Map(projectedRows.map((r) => [r.rule, r]));
  if (hasGhosts && designationsState) {
    projectedByRule.set(
      "Star players",
      projectedStarComplianceRow(designationsState, ghosts)
    );
  }

  const designatedNameById = new Map(
    (players || []).map((p) => [String(p.Konami_ID), p.Name || `Player ${p.Konami_ID}`])
  );
  const designatedId = (rule) =>
    rule === "One of our own"
      ? designationsState?.one_of_our_own_player_id
      : rule === "Fan Favourite"
        ? designationsState?.fan_favourite_player_id
        : null;
  const ruleLabelHtml = (rule) => {
    const id = designatedId(rule);
    const name = id ? designatedNameById.get(String(id)) : null;
    return name
      ? `${escapeHtml(rule)} <span class="squad-rules-designated">(${escapeHtml(name)})</span>`
      : escapeHtml(rule);
  };

  const preAugust = !squadMinimumStatus?.punishments_active;
  const registrationOk = c.compliant && c.minSquadOk;
  const panelClass = registrationOk
    ? "squad-rules-panel squad-rules-panel--ok squad-rules-panel--compact"
    : "squad-rules-panel squad-rules-panel--warn squad-rules-panel--compact";

  const tableRows = rows
    .map((r) => {
      const rowOk = r.ok;
      const proj = projectedByRule.get(r.rule);
      const projCount =
        proj && typeof proj.count === "number" ? proj.count : null;
      const statusText =
        r.rule === "Minimum squad" && !r.ok
          ? preAugust
            ? `−${c.minSquadShort} pre-Aug`
            : shortComplianceStatus(r)
          : shortComplianceStatus(r);
      const projDisplay =
        projCount != null && r.rule === "Star players"
          ? `${projCount} / ${Number(designationsState?.star_cap ?? 2)}`
          : projCount;
      const projTip =
        hasGhosts && projCount != null
          ? `${SQUAD_TIPS.ifWon}\n\nIf ${ghosts.length} pending signing${ghosts.length === 1 ? "" : "s"} complete (bids / handpick wishlist).`
          : "";
      const projCell =
        hasGhosts && projCount != null
          ? `<td class="squad-rules-count squad-rules-count--ghost gpsl-has-tip"${tipDataAttrs(projTip)}><strong>${projDisplay}</strong></td>`
          : hasGhosts
            ? `<td class="squad-rules-count squad-rules-count--ghost muted">—</td>`
            : "";
      const projHint =
        proj && !proj.ok && rowOk
          ? ` → ${shortComplianceStatus(proj)} if pending`
          : "";
      const rowTip =
        r.rule === "Star players" || r.rule === "One of our own"
          ? [complianceRowTooltip(r), SQUAD_TIPS.starOoo].filter(Boolean).join("\n\n")
          : complianceRowTooltip(r);

      return `
    <tr class="${rowOk ? "squad-rules-row--ok" : "squad-rules-row--fail"}">
      <th scope="row" class="gpsl-has-tip"${tipDataAttrs(rowTip)}>${ruleLabelHtml(r.rule)}</th>
      <td class="squad-rules-req-compact gpsl-has-tip"${tipDataAttrs(rowTip)}>${shortComplianceRequirement(r)}</td>
      <td class="squad-rules-count"><strong>${r.count}</strong></td>
      ${projCell}
      <td class="squad-rules-status-compact">
        <span class="squad-rules-mark ${rowOk ? "squad-rules-mark--ok" : "squad-rules-mark--fail"}">${rowOk ? "✓" : "✗"}</span>
        <span class="squad-rules-status-text">${statusText}${projHint}</span>
      </td>
    </tr>`;
    })
    .join("");

  const failCount = rows.filter((r) => !r.ok).length;

  let footnote = "";
  if (hasGhosts) {
    footnote = `<p class="squad-rules-footnote">👻 <strong>If won</strong> includes ${ghosts.length} player${ghosts.length === 1 ? "" : "s"} from market/draft/expiry bids or handpick wishlist — not contracted yet (ghost rows below).</p>`;
  }
  if (failCount > 0) {
    const issues = c.issues
      .map((i) => i.replace(/^[^:]+:\s*/, "").replace(/\.$/, ""))
      .slice(0, 3)
      .join(" · ");
    footnote += `<p class="squad-rules-footnote squad-rules-footnote--warn">${failCount} rule${failCount === 1 ? "" : "s"} not met${issues ? `: ${issues}` : ""}.</p>`;
  } else if (!hasGhosts) {
    footnote = `<p class="squad-rules-footnote squad-rules-footnote--ok">All registration rules met.</p>`;
  } else if (projected?.compliant) {
    footnote += `<p class="squad-rules-footnote squad-rules-footnote--ok">All rules would be met if pending signings complete.</p>`;
  }

  const contractOutlook = renderContractOutlookHtml(players);

  ensureEmergencyLoanStyles();
  const emgBanner = emergencyLoanBannerHtml(emergencyLoanStatus);

  el.innerHTML = `
    ${emgBanner}
    <section class="${panelClass}" aria-label="Squad registration requirements">
      <header class="squad-rules-header squad-rules-header--compact">
        <h2 class="squad-rules-title gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.registration)}>Registration</h2>
        <p class="squad-rules-intro squad-rules-intro--compact gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.registration)}>
          Contracted squad · min 24 from Aug · max 28 permanent players
        </p>
      </header>
      <table class="squad-rules-table squad-rules-table--compact">
        <thead>
          <tr>
            <th scope="col">Rule</th>
            <th scope="col">Req</th>
            <th scope="col">Now</th>
            ${hasGhosts ? `<th scope="col" class="gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.ifWon)}>If won</th>` : ""}
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      ${footnote}
      ${contractOutlook}
    </section>
  `;

  document.getElementById("emergencyLoanOpenBtn")?.addEventListener("click", () => {
    void handleEmergencyLoanFlow();
  });
}

function ghostPlayerRowHtml(p, playerCell) {
  return `
        <td class="squad-col-thumb">${withInfoTip(
          playerThumbLinkHtml(p.Konami_ID, { alt: p.Name }),
          SQUAD_TIPS.card
        )}</td>
        <td class="squad-col-player">${withInfoTip(playerCell, SQUAD_TIPS.name)}</td>
        <td class="squad-col-nation gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.nation)}>${p.Nation || "-"}</td>
        <td class="squad-col-position gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.position)}>${p.Position}</td>
        <td class="num squad-col-age gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.age)}>${p.Age != null && p.Age !== "" ? p.Age : "—"}</td>
        <td class="num squad-col-rating gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.rating)}>${formatRatingWithPotential(p)}</td>
        <td class="num squad-col-apps squad-ghost-muted">—</td>
        <td class="num squad-col-goals squad-ghost-muted">—</td>
        <td class="num squad-col-assists squad-ghost-muted">—</td>
        <td class="num squad-col-avg squad-ghost-muted">—</td>
        <td class="squad-col-fitness squad-ghost-muted">—</td>
        <td class="squad-col-playstyle gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.playstyle)}>${p.Playstyle || "-"}</td>
        <td class="squad-col-value gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.marketValue)}><span class="money squad-ghost-muted">₿ ${Number(p.market_value || 0).toLocaleString("en-GB")}</span></td>
        <td class="squad-col-contract squad-ghost-muted gpsl-has-tip"${tipDataAttrs(ghostContractTip(p))}>${ghostContractCellLabel(p)}</td>
        <td class="squad-col-status gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.status)}>${formatGhostStatusHtml(p)}</td>
        <td class="squad-col-action">
          ${withInfoTip(ghostActionLinkHtml(p), ghostActionTip(p))}
        </td>
      `;
}

// RENDER SQUAD
function formatSeasonStat(row, key, fallback = "—") {
  if (!row) return fallback;
  const v = row[key];
  if (v == null || v === "") return fallback;
  return v;
}

function matchFitnessStatusLabel(level, injuryRows = []) {
  if (injuryRows?.length) {
    const out = injuryRows.some(
      (i) => (Number(i.matches_out_remaining) || 0) > 0 || i.phase === "out"
    );
    return out ? "Injured" : "Regaining fitness";
  }
  return MATCH_FITNESS_LABELS[level] || MATCH_FITNESS_LABELS[1];
}

function formatFitnessStreakNumber(n) {
  if (!Number.isFinite(n)) return "0";
  return String(Math.round(n * 10) / 10).replace(/\.0$/, "");
}

/** Units toward next level rise within the current band (start=1, sub=0.5). */
function formatFitnessStreakProgress(streak, level, toMax = 4) {
  const step = Math.max(1, Number(toMax) || 4);
  const lvl = Math.max(1, Math.min(5, Number(level) || 1));
  const total = Math.max(0, Number(streak) || 0);
  // Progress inside the current 4-unit band (from total streak, not assumed level base).
  // Exact multiples (4, 8, …) are % step === 0 — that is "band complete", not "zero played".
  let within = Math.round((total % step) * 10) / 10;
  if (within === 0 && total > 0) within = step;
  const withinLabel = formatFitnessStreakNumber(within);
  if (lvl >= 5 && total >= (5 - 1) * step) {
    return {
      text: "max",
      title: `Consecutive streak ${formatFitnessStreakNumber(total)} · already at highest risk band`,
    };
  }
  const bandNote =
    within === step && total > 0
      ? `Band complete — reached level ${lvl}; next ${step} units climb again.`
      : `Toward next level: ${withinLabel} of ${step} (start=1, sub=0.5).`;
  return {
    text: `${withinLabel}/${step}`,
    title: `${bandNote} Total streak ${formatFitnessStreakNumber(total)}.`,
  };
}

function formatMatchFitnessCell(playerId, injuryRows = []) {
  const row = squadMatchFitnessByPlayer.get(String(playerId));
  const level = Math.max(1, Math.min(5, Number(row?.level) || 1));
  const baseLabel =
    row?.label || MATCH_FITNESS_LABELS[level] || MATCH_FITNESS_LABELS[1];
  const label = matchFitnessStatusLabel(level, injuryRows);
  const streak = Number(row?.consecutive) || 0;
  const toMax = Number(squadMatchFitnessToMax) || 4;
  const progress = formatFitnessStreakProgress(streak, level, toMax);
  const title = injuryRows?.length
    ? `${label} · meter ${baseLabel} (level ${level}/5)`
    : `${label} (level ${level}/5) · ${progress.title}`;
  const pips = [1, 2, 3, 4, 5]
    .map(
      (n) =>
        `<span class="squad-fit-pip squad-fit-pip-${n}${
          n === level ? " is-on" : ""
        }" aria-hidden="true"></span>`
    )
    .join("");
  const injuryBlock = formatInjuryMatchFitnessHtml(injuryRows);
  const nameClass = injuryRows?.length
    ? `squad-fit-name squad-fit-name--${
        label === "Injured" ? "injured" : "recovery"
      }`
    : "squad-fit-name";
  const streakHtml = injuryRows?.length
    ? ""
    : `<div class="squad-fit-streak" title="${progress.title.replace(
        /"/g,
        "&quot;"
      )}">${progress.text}</div>`;
  return `<div class="squad-fit squad-fit-l${level}" title="${title.replace(
    /"/g,
    "&quot;"
  )}">
    ${injuryBlock}
    <div class="squad-fit-meter" role="img" aria-label="${title.replace(
      /"/g,
      "&quot;"
    )}">${pips}</div>
    ${streakHtml}
    <div class="${nameClass}">${label}</div>
  </div>`;
}

async function loadSquadMatchFitness(clubShort) {
  squadMatchFitnessByPlayer = new Map();
  if (!clubShort) return;
  try {
    const { data, error } = await supabase.rpc("club_match_fitness_map", {
      p_club: clubShort,
    });
    if (error) {
      if (!/club_match_fitness_map|schema cache|Could not find/i.test(error.message || "")) {
        console.warn("club_match_fitness_map:", error.message);
      }
      return;
    }
    const toMax = Number(data?.matches_to_max);
    squadMatchFitnessToMax = Number.isFinite(toMax) && toMax >= 1 ? toMax : 4;
    const by = data?.by_player && typeof data.by_player === "object" ? data.by_player : {};
    for (const [pid, v] of Object.entries(by)) {
      squadMatchFitnessByPlayer.set(String(pid), {
        level: Number(v?.level) || 1,
        label: v?.label || MATCH_FITNESS_LABELS[Number(v?.level) || 1],
        consecutive: Number(v?.consecutive) || 0,
      });
    }
  } catch (err) {
    console.warn("club_match_fitness_map:", err);
  }
}

function closePlayPositions() {
  document.querySelectorAll(".play-pitch-pop").forEach((el) => el.remove());
}

function squadPlayerById(pid) {
  const row = document.querySelector(`tr[data-konami-id="${CSS.escape(String(pid))}"]`);
  const name = row?.querySelector(".squad-col-player a, .squad-col-player")?.textContent?.trim() || "Player";
  const position = row?.querySelector(".squad-col-position")?.textContent?.trim() || "";
  return { Konami_ID: pid, Name: name, Position: position };
}

function openPlayPositions(pid) {
  closePlayPositions();
  const player = squadPlayerById(pid);
  const wrap = document.createElement("div");
  wrap.innerHTML = playPositionPitchHtml(player, squadPlayPositions.get(String(pid)) || [], {
    editable: squadPlayPositionsReady && !staffPreview && !squadWalkthroughOn,
    ready: squadPlayPositionsReady,
  });
  const pop = wrap.firstElementChild;
  document.body.appendChild(pop);
  pop.addEventListener("click", async (e) => {
    if (e.target === pop || e.target.closest("[data-play-close]")) {
      closePlayPositions();
      return;
    }
    const spot = e.target.closest("[data-play-pos]");
    if (!spot || staffPreview || squadWalkthroughOn || !squadPlayPositionsReady) return;
    const pos = String(spot.dataset.playPos || "");
    const current = extraPlayPositions(squadPlayPositions.get(String(pid)) || []);
    const next = current.includes(pos)
      ? current.filter((item) => item !== pos)
      : [...current, pos];
    spot.disabled = true;
    try {
      await savePlayerPlayPositions(supabase, pid, next);
      squadPlayPositions.set(String(pid), next);
      openPlayPositions(pid);
    } catch (err) {
      alert(err?.message || "Could not save positions");
      spot.disabled = false;
    }
  });
}

function bindSquadPlayPositions() {
  if (squadPlayPositionsBound) return;
  squadPlayPositionsBound = true;
}

function renderSquad(players, transferState, statsByPlayer = new Map(), designationsState = null, ghostPlayers = []) {
  const root = squadSectionsRoot();
  if (!root) return;

  root.innerHTML = "";
  if (!squadPlayPositionsReady && !staffPreview) {
    const note = document.createElement("p");
    note.className = "play-pos-wait";
    note.textContent =
      "Extra positions need the database update before they can be marked. The main position stays the one shown on the database.";
    root.appendChild(note);
  }

  const groups = {
    "Goalkeepers": ["GK"],
    "Defenders": ["LB", "CB", "RB"],
    "Midfielders": ["DMF", "LMF", "CMF", "RMF", "AMF"],
    "Attackers": ["LW", "LWF", "SS", "RW", "RWF", "CF"]
  };

  const ghosts = ghostPlayers || [];

  for (const [groupName, positions] of Object.entries(groups)) {
    const groupPlayers = players
      .filter(p => positions.includes(p.Position))
      .sort((a, b) => b.market_value - a.market_value);

    const groupGhosts = ghosts
      .filter((p) => positions.includes(p.Position))
      .sort((a, b) => (b.market_value || 0) - (a.market_value || 0));

    if (!groupPlayers.length && !groupGhosts.length) continue;

    const { section, tbody } = createSquadPosSection(groupName);
    root.appendChild(section);

    groupPlayers.forEach(p => {
      const pid = String(p.Konami_ID);
      const suspRows = squadSuspensionsByPlayer.get(pid) || [];
      const injuryRows = squadInjuriesByPlayer.get(pid) || [];
      const cardRow = squadCardsByPlayer.get(pid) || null;
      const suspHtml = formatSuspensionStatusHtml(suspRows);
      const injuryHtml = formatInjuryStatusHtml(injuryRows);
      const cardsHtml = formatCardsStatusHtml(cardRow);
      const statusRow = emergencyLoanPlayerIds.has(pid)
        ? {
            label: "Emergency loan",
            subLabel: `Leaves end of ${
              emergencyLoanStatus?.ends_gpsl_month
                ? String(emergencyLoanStatus.ends_gpsl_month).charAt(0).toUpperCase() +
                  String(emergencyLoanStatus.ends_gpsl_month).slice(1)
                : "the half-season"
            }`,
            pillClass: "status-signed-season",
          }
        : transferState
          ? resolvePlayerTransferStatus({
              konamiId: p.Konami_ID,
              contractedTeam: p.Contracted_Team || currentUserShort,
              viewerClubShort: currentUserShort,
              state: transferState,
              seasonSigned: p.Season_Signed,
              contractSeasonsRemaining: p.contract_seasons_remaining,
              contractEndWindow: p.contract_end_window,
              contractJoinSecondHalf: p.contract_join_second_half === true,
            })
          : {
              label: "—",
              pillClass: "status-not-listed",
            };
      const status = `${injuryHtml}${suspHtml}${cardsHtml}${formatSquadStatusHtml(statusRow)}${squadListingRemovalNoteHtml(pid)}`;

      const tr = document.createElement("tr");
      tr.dataset.konamiId = p.Konami_ID;
      tr.dataset.contractedTeam = p.Contracted_Team || currentUserShort;
      tr.dataset.seasonSigned = p.Season_Signed ?? "";
      tr.dataset.contractSeasons =
        p.contract_seasons_remaining != null
          ? String(p.contract_seasons_remaining)
          : "";
      tr.dataset.contractEndWindow = p.contract_end_window || "summer";
      tr.dataset.contractJoinSecondHalf = p.contract_join_second_half ? "1" : "0";
      if (suspRows.length) tr.classList.add("squad-row-suspended");
      if (injuryRows.some((i) => (Number(i.matches_out_remaining) || 0) > 0 || i.phase === "out")) {
        tr.classList.add("squad-row-injured");
      } else if (injuryRows.length) {
        tr.classList.add("squad-row-recovery");
      }
      tr.style.cursor = "pointer";
      const st = statsByPlayer.get(pid);
      const avg =
        st?.avg_rating != null ? Number(st.avg_rating).toFixed(2) : "—";
      const yCount = cardRow?.yellows || 0;

      const ycProg = yellowBanProgress(yCount);
      const ycBadge =
        yCount > 0
          ? `<span class="squad-yc-badge${ycProg.warn ? " warn" : ""}${ycProg.ban ? " ban" : ""}" title="${yellowBanTitle(yCount)}">YC ${ycProg.shown}/${YELLOW_BAN_EVERY}</span>`
          : "";
      const nameExtras = squadPlayerNameExtrasHtml(p);

      tr.innerHTML = `
        <td class="squad-col-thumb">${withInfoTip(
          playerThumbLinkHtml(p.Konami_ID, { alt: p.Name }),
          SQUAD_TIPS.card
        )}</td>
        <td class="squad-col-player">${withInfoTip(
          `${playerNameLinkHtml(p.Konami_ID, p.Name)}${nameExtras}${ycBadge}`,
          SQUAD_TIPS.name
        )}</td>
        <td class="squad-col-nation gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.nation)}>${p.Nation || "-"}</td>
        <td class="squad-col-position gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.position)}>${p.Position}</td>
        <td class="num squad-col-age gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.age)}>${p.Age != null && p.Age !== "" ? p.Age : "—"}</td>
        <td class="num squad-col-rating gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.rating)}>${formatRatingWithPotential(p)}</td>
        <td class="num squad-col-apps gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.apps)}>${formatSeasonStat(st, "appearances", "0")}</td>
        <td class="num squad-col-goals gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.goals)}>${formatSeasonStat(st, "goals", "0")}</td>
        <td class="num squad-col-assists gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.assists)}>${formatSeasonStat(st, "assists", "0")}</td>
        <td class="num squad-col-avg gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.avg)}>${avg}</td>
        <td class="squad-col-fitness gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.matchFitness)}>${formatMatchFitnessCell(pid, injuryRows)}</td>
        <td class="squad-col-playstyle gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.playstyle)}>${p.Playstyle || "-"}</td>
        <td class="squad-col-value gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.marketValue)}><span class="money">₿ ${Number(p.market_value).toLocaleString("en-GB")}</span></td>
        <td class="squad-col-contract gpsl-has-tip"${tipDataAttrs(
          squadContractTip(
            {
              ...p,
              hasExpiryWageBid: !!transferState?.myExpiryWageBidPlayerIds?.has(
                String(p.Konami_ID ?? "").trim()
              ),
            },
            clubNation,
            designationsState?.one_of_our_own_player_id ?? null
          )
        )}>${formatSquadContractCell(p, {
          fanFavourite: designationForPlayer(designationsState, p.Konami_ID) === DESIGNATION_FF,
        })}</td>
        <td class="squad-col-status gpsl-has-tip"${tipDataAttrs(SQUAD_TIPS.status)}>
          <div class="squad-status-stack">
            ${status}
          </div>
        </td>
        <td class="squad-col-action">
          <select class="squad-action-select" data-player-id="${pid}" aria-label="Player actions">
            <option value="">Action</option>
            <option value="play-positions">Playable Positions</option>
            ${squadRoleActionOptionsHtml(p, designationsState, clubNation)}
            ${squadActionOptionsHtml(p)}
          </select>
        </td>
      `;

      tbody.appendChild(tr);
    });

    groupGhosts.forEach((p) => {
      const tr = document.createElement("tr");
      tr.classList.add("squad-row-ghost");
      tr.dataset.konamiId = p.Konami_ID;
      tr.dataset.ghostPlayer = "1";

      const qualBadges = playerSquadQualificationBadges(p, clubNation);
      const playerCell = formatGhostPlayerNameCell(p, qualBadges);

      tr.innerHTML = ghostPlayerRowHtml(p, playerCell);

      tbody.appendChild(tr);
    });
  }

  if (ghosts.length) {
    const orphanGhosts = ghosts.filter((g) => {
      const pos = g.Position;
      return !Object.values(groups).some((arr) => arr.includes(pos));
    });
    if (orphanGhosts.length) {
      const { section, tbody } = createSquadPosSection("Pending acquisitions", {
        ghost: true,
      });
      root.appendChild(section);
      orphanGhosts.forEach((p) => {
        const tr = document.createElement("tr");
        tr.classList.add("squad-row-ghost");
        tr.dataset.konamiId = p.Konami_ID;
        tr.dataset.ghostPlayer = "1";

        const qualBadges = playerSquadQualificationBadges(p, clubNation);
        const playerCell = formatGhostPlayerNameCell(p, qualBadges);

        tr.innerHTML = ghostPlayerRowHtml(p, playerCell);
        tbody.appendChild(tr);
      });
    }
  }

  applyTransferWindowRules();
  applyForeignSaleOptionState();
  applyVoluntaryReleaseOptionState();
  ensureSquadTableColumnWidthSync();
  syncSquadTableColumnWidths();
}

/** Measure cell content width for tight column sizing. */
function measureSquadTableCellWidth(cell) {
  const prevWs = cell.style.whiteSpace;
  const prevOv = cell.style.overflow;
  cell.style.whiteSpace = "nowrap";
  cell.style.overflow = "visible";
  const w = Math.ceil(cell.getBoundingClientRect().width);
  cell.style.whiteSpace = prevWs;
  cell.style.overflow = prevOv;
  return w;
}

/** Minimum px widths — Action must never collapse to 0 under table-layout:fixed. */
const SQUAD_COL_MIN_WIDTHS = {
  "squad-col-action": 136,
  "squad-col-status": 176,
  "squad-col-fitness": 118,
  "squad-col-contract": 72,
  "squad-col-player": 120,
  "squad-col-thumb": 48,
};

/** Scrollport width shared with wage/registration panels (same page shell). */
function squadTableAvailableWidth() {
  const scroll = document.querySelector("#squadSections .squad-table-scroll");
  if (scroll && scroll.clientWidth > 0) return scroll.clientWidth;
  const main = document.querySelector(".squad-page-main");
  if (main && main.clientWidth > 0) return Math.max(0, main.clientWidth - 40);
  return 0;
}

function syncSquadTableColumnWidths() {
  const tables = [
    ...document.querySelectorAll("#squadSections table.gpsl-table.squad-table"),
  ];
  if (!tables.length) return;

  const thCount = SQUAD_COLUMN_HEADER_CELLS.length;
  const widths = Array.from({ length: thCount }, () => 0);

  const measureCell = (cell, i) => {
    if (!cell || i >= widths.length || cell.colSpan > 1) return;
    widths[i] = Math.max(widths[i], measureSquadTableCellWidth(cell));
  };

  // Measure on off-DOM clones so clearing col widths does not flash the live tables.
  tables.forEach((table) => {
    const host = table.parentElement;
    if (!host) return;
    const clone = table.cloneNode(true);
    clone.setAttribute("aria-hidden", "true");
    clone.style.cssText =
      "position:absolute;left:-99999px;top:0;visibility:hidden;pointer-events:none;table-layout:auto;width:max-content;";
    clone.querySelectorAll("colgroup col").forEach((col) => {
      col.style.width = "";
      col.style.minWidth = "";
      col.style.maxWidth = "";
    });
    host.appendChild(clone);
    try {
      clone.querySelectorAll("tr.squad-section-cols-row th").forEach((th, i) => {
        measureCell(th, i);
      });
      clone.querySelectorAll("tbody tr[data-konami-id] td").forEach((td, i) => {
        measureCell(td, i);
      });
    } finally {
      clone.remove();
    }
  });

  let contentTotal = 0;
  let finalWidths = widths.map((w, i) => {
    const colClass = SQUAD_COLUMN_HEADER_CELLS[i]?.[0] || "";
    const minFromClass = SQUAD_COL_MIN_WIDTHS[colClass] || 40;
    const fw = Math.max(w || 0, minFromClass);
    contentTotal += fw;
    return fw;
  });

  // Stretch to the same shell width as wage/registration when content fits —
  // keeps both blocks aligned under browser zoom / display scaling.
  const available = squadTableAvailableWidth();
  if (available > 0 && contentTotal > 0 && contentTotal < available) {
    const scale = available / contentTotal;
    finalWidths = finalWidths.map((w) => Math.max(1, Math.floor(w * scale)));
    let used = finalWidths.reduce((a, b) => a + b, 0);
    let rem = available - used;
    // Prefer giving leftover px to the player name column (index 1).
    const growIdx = finalWidths.length > 1 ? 1 : 0;
    if (rem !== 0 && growIdx < finalWidths.length) {
      finalWidths[growIdx] = Math.max(1, finalWidths[growIdx] + rem);
    }
    contentTotal = available;
  }

  const thumbW = finalWidths[0] || SQUAD_COL_MIN_WIDTHS["squad-col-thumb"] || 48;

  tables.forEach((table) => {
    const cols = table.querySelectorAll("colgroup col");
    cols.forEach((col, i) => {
      const w = finalWidths[i] || 40;
      col.style.width = `${w}px`;
      col.style.minWidth = `${w}px`;
      col.style.maxWidth = `${w}px`;
    });
    table.style.setProperty("--squad-sticky-thumb-w", `${thumbW}px`);
    table.style.tableLayout = "fixed";
    table.style.width = contentTotal > 0 ? `${contentTotal}px` : "max-content";
  });

  window.__squadLastTableShellWidth = available;
}

function ensureSquadTableColumnWidthSync() {
  if (window.__squadColumnWidthSyncBound) return;
  window.__squadColumnWidthSyncBound = true;

  const scheduleSync = () => {
    clearTimeout(squadColumnWidthResizeTimer);
    squadColumnWidthResizeTimer = setTimeout(() => {
      const next = squadTableAvailableWidth();
      const prev = Number(window.__squadLastTableShellWidth) || 0;
      // Ignore tiny sub-pixel jitter from zoom; remeasure when shell width moves.
      if (prev && Math.abs(next - prev) < 2) return;
      syncSquadTableColumnWidths();
    }, 120);
  };

  window.addEventListener("resize", scheduleSync);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", scheduleSync);
  }
}

/** Update stats + listing pills only — keeps action dropdowns mounted and clickable. */
function patchSquadEnrichment(transferState, statsByPlayer) {
  const root = squadSectionsRoot();
  if (!root) return;

  root.querySelectorAll("tr[data-konami-id]:not([data-ghost-player])").forEach((row) => {
    const id = String(row.dataset.konamiId);
    const st = statsByPlayer.get(id);
    const apps = row.querySelector(".squad-col-apps");
    const goals = row.querySelector(".squad-col-goals");
    const assists = row.querySelector(".squad-col-assists");
    const avg = row.querySelector(".squad-col-avg");
    const status = row.querySelector(".squad-col-status");
    const fitness = row.querySelector(".squad-col-fitness");

    if (apps) apps.textContent = formatSeasonStat(st, "appearances", "0");
    if (goals) goals.textContent = formatSeasonStat(st, "goals", "0");
    if (assists) assists.textContent = formatSeasonStat(st, "assists", "0");
    if (avg) {
      avg.textContent =
        st?.avg_rating != null ? Number(st.avg_rating).toFixed(2) : "—";
    }
    const injuryRows = squadInjuriesByPlayer.get(id) || [];
    if (fitness) {
      fitness.innerHTML = formatMatchFitnessCell(id, injuryRows);
    }
    if (status && transferState) {
      const seasonsRaw = row.dataset.contractSeasons;
      const suspRows = squadSuspensionsByPlayer.get(id) || [];
      const cardRow = squadCardsByPlayer.get(id) || null;
      const suspHtml = formatSuspensionStatusHtml(suspRows);
      const injuryHtml = formatInjuryStatusHtml(injuryRows);
      const cardsHtml = formatCardsStatusHtml(cardRow);
      const statusRow = emergencyLoanPlayerIds.has(id)
        ? {
            label: "Emergency loan",
            subLabel: `Leaves end of ${
              emergencyLoanStatus?.ends_gpsl_month
                ? String(emergencyLoanStatus.ends_gpsl_month).charAt(0).toUpperCase() +
                  String(emergencyLoanStatus.ends_gpsl_month).slice(1)
                : "the half-season"
            }`,
            pillClass: "status-signed-season",
          }
        : resolvePlayerTransferStatus({
            konamiId: id,
            contractedTeam:
              row.dataset.contractedTeam || currentUserShort,
            viewerClubShort: currentUserShort,
            state: transferState,
            seasonSigned: row.dataset.seasonSigned ?? null,
            contractSeasonsRemaining:
              seasonsRaw !== undefined && seasonsRaw !== ""
                ? Number(seasonsRaw)
                : null,
            contractEndWindow: row.dataset.contractEndWindow || null,
            contractJoinSecondHalf: row.dataset.contractJoinSecondHalf === "1",
          });
      status.innerHTML = `${injuryHtml}${suspHtml}${cardsHtml}${formatSquadStatusHtml(statusRow)}${squadListingRemovalNoteHtml(id)}`;
      row.classList.toggle("squad-row-suspended", suspRows.length > 0);
      const injuredOut = injuryRows.some(
        (i) => (Number(i.matches_out_remaining) || 0) > 0 || i.phase === "out"
      );
      row.classList.toggle("squad-row-injured", injuredOut);
      row.classList.toggle(
        "squad-row-recovery",
        !injuredOut && injuryRows.length > 0
      );
    }
  });
}

function resetActionSelect(selectEl) {
  if (selectEl) selectEl.value = "";
}

function formatMoney(amount) {
  return `₿ ${Number(amount || 0).toLocaleString("en-GB")}`;
}

/** Matches DB/GPDB: NULL or blank = free agent. */
function playerContractClubKey(contractedTeam) {
  if (contractedTeam == null) return null;
  const t = String(contractedTeam).trim();
  return t === "" ? null : t;
}

function wireSquadTable() {
  const root = squadSectionsRoot();
  if (!root || root.dataset.squadTableWired === "1") return;
  root.dataset.squadTableWired = "1";

  root.addEventListener("mousedown", (e) => {
    if (e.target.closest("select.squad-action-select")) {
      e.stopPropagation();
    }
  });

  root.addEventListener("click", (e) => {
    if (e.target.closest("a.squad-player-link")) {
      return;
    }

    const sel = e.target.closest("select.squad-action-select");
    if (sel) {
      e.stopPropagation();
      return;
    }

    if (
      e.target.closest("button") ||
      e.target.closest(".decision-buttons") ||
      e.target.closest("a")
    ) {
      return;
    }

    const row = e.target.closest("tr[data-konami-id]");
    if (!row?.dataset.konamiId) return;
    if (row.dataset.ghostPlayer) return;

    window.open(pesdbPlayerUrl(row.dataset.konamiId), "_blank", "noopener");
  });

  root.addEventListener("change", (e) => {
    const sel = e.target.closest("select.squad-action-select");
    if (!sel) return;
    e.stopPropagation();
    void handlePlayerAction(sel.dataset.playerId, sel.value, sel);
  });
}

/** Star badge for 79+ players (automatic); OOO badge for the nominee. */
function roleBadgeForPlayer(player, state) {
  const role = designationForPlayer(state, player?.Konami_ID);
  if (role === DESIGNATION_OOO) return designationRoleBadge(DESIGNATION_OOO);
  if (role === DESIGNATION_FF) return designationRoleBadge(DESIGNATION_FF);
  const min = Number(state?.star_min_rating ?? 79);
  if (state && playerEligibleStar(player, min)) {
    return designationRoleBadge(DESIGNATION_STAR);
  }
  return "";
}

/** Reload squad + re-render compliance, action menus and role badges. */
async function refreshAfterDesignationChange() {
  const { data: squadRows } = await supabase
    .from("Players")
    .select(`${SQUAD_PLAYER_COLUMNS}, ${SQUAD_CONTRACT_WINDOW_COLUMNS}`)
    .eq("Contracted_Team", currentUserShort);
  const rows = squadRows || [];
  renderSquadCompliance(rows, squadDesignationsState, squadGhostPlayers);
  refreshSquadDesignationSelects(rows, squadDesignationsState);
  const byId = new Map(rows.map((p) => [String(p.Konami_ID), p]));
  document.querySelectorAll("tr[data-konami-id]:not([data-ghost-player])").forEach((row) => {
    const player = byId.get(String(row.dataset.konamiId));
    const nameCell = row.querySelector("td.squad-col-player");
    if (!nameCell || !player) return;
    nameCell.innerHTML = `${playerNameLinkHtml(
      player.Konami_ID,
      player.Name
    )}${squadPlayerNameExtrasHtml(player)}`;
    const contractCell = row.querySelector("td.squad-col-contract");
    if (contractCell) {
      contractCell.innerHTML = formatSquadContractCell(player, {
        fanFavourite:
          designationForPlayer(squadDesignationsState, player.Konami_ID) === DESIGNATION_FF,
      });
    }
  });
  await refreshSquadWageBill();
}

// Blocks listing when transfer window is closed
async function handlePlayerAction(playerId, action, selectEl) {
  if (action === "play-positions") {
    resetActionSelect(selectEl);
    openPlayPositions(playerId);
    return;
  }
  if (squadWalkthroughOn) {
    resetActionSelect(selectEl);
    if (String(action || "").startsWith("role:")) {
      applyWalkthroughDesignation(playerId, action.slice("role:".length) || null);
      return;
    }
    if (String(action || "").startsWith("noop:")) return;
    applyWalkthroughDemoAction(action, playerId);
    return;
  }
  if (staffPreview) {
    alert("Owner view — this action is not sent. You are looking at the same screen the owner sees.");
    resetActionSelect(selectEl);
    return;
  }
  if (!action) {
    resetActionSelect(selectEl);
    return;
  }

  // Info-only rows (iOS-safe stand-ins for disabled options)
  if (action.startsWith("noop:")) {
    resetActionSelect(selectEl);
    return;
  }

  if (action.startsWith("role:")) {
    resetActionSelect(selectEl);
    const designation = action.slice("role:".length) || null;
    try {
      squadDesignationsState = await setSquadDesignation(
        supabase,
        playerId,
        designation
      );
      await refreshAfterDesignationChange();
    } catch (err) {
      console.error("Designation update failed:", err);
      alert(err.message || "Could not update squad role.");
    }
    return;
  }

  if (action === "mark_sale" || action === "clear_sale_mark") {
    resetActionSelect(selectEl);
    try {
      let note = null;
      if (action === "mark_sale") {
        const existing = squadSaleMarksByPlayer.get(String(playerId))?.note;
        const entered = window.prompt(
          "Mark for sale (private — only you see this).\nOptional note:",
          existing || ""
        );
        if (entered === null) return;
        note = String(entered).trim() || null;
      }
      await setClubSaleMark(
        supabase,
        playerId,
        action === "mark_sale",
        note
      );
      await loadSquad();
    } catch (err) {
      console.error("Sale mark update failed:", err);
      alert(err.message || "Could not update sale mark.");
    }
    return;
  }

  if (action === "notify_sale_interest") {
    resetActionSelect(selectEl);
    const interest = squadScoutingInterestByPlayer.get(String(playerId)) || [];
    if (!interest.length) {
      alert("No clubs currently have this player on their scouting shortlist.");
      return;
    }
    const names = interest
      .map((c) => c.club_name || c.club_short_name)
      .filter(Boolean)
      .slice(0, 8)
      .join(", ");
    const more = interest.length > 8 ? ` (+${interest.length - 8} more)` : "";
    if (
      !confirm(
        `Notify ${interest.length} interested club(s) that you are thinking of listing this player?\n\n${names}${more}\n\nThey get an Inbox message (once per club per day).`
      )
    ) {
      return;
    }
    try {
      const res = await notifySaleInterestedClubs(supabase, playerId);
      if (!res?.ok) {
        alert(res?.detail || res?.reason || "Could not send notifications.");
        return;
      }
      alert(
        res.detail ||
          `Notified ${res.sent ?? 0} club(s)` +
            (res.skipped ? ` (${res.skipped} already notified today).` : ".")
      );
    } catch (err) {
      console.error("Notify sale interest failed:", err);
      alert(err.message || "Could not notify interested clubs.");
    }
    return;
  }

  if (action.startsWith("medical:")) {
    resetActionSelect(selectEl);
    await applySquadMedicalToken(action.slice("medical:".length));
    return;
  }

  if (action.startsWith("appeal:")) {
    resetActionSelect(selectEl);
    await applySquadAppeal(action.slice("appeal:".length));
    return;
  }

  try {
    if (action === "list" || action === "list_preview") {
      resetActionSelect(selectEl);
      if (playerOpenListingKind(playerId)) {
        alert("This player is already on the transfer list.");
        await loadSquad();
        return;
      }
      const { data: pRow } = await supabase
        .from("Players")
        .select(
          "Konami_ID, Name, market_value, Maximum_Reserve_Price, Season_Signed, contract_seasons_remaining, contract_end_window, contract_join_second_half"
        )
        .eq("Konami_ID", playerId)
        .maybeSingle();
      const row = pRow || { Konami_ID: playerId };
      if (action === "list_preview") {
        if (!squadPlayerPreviewListable(row)) {
          alert("This player cannot be listed for the next transfer window.");
          return;
        }
        listingAsPreview = true;
      } else {
        if (!playerCanListOrSellLocal(row)) {
          alert(sellLockMessageLocal(row));
          return;
        }
        listingAsPreview = false;
      }
      await openListPlayerModalByID(row);
      return;
    }

    if (action === "unlist") {
      resetActionSelect(selectEl);
      await unlistPlayerFromTransferMarket(playerId);
      return;
    }

    if (action === "lower_reserve") {
      resetActionSelect(selectEl);
      await lowerPlayerListingReserve(playerId);
      return;
    }

    const foreignIdx = parseForeignSaleAction(action);
    if (action === "foreign" || foreignIdx != null) {
      resetActionSelect(selectEl);
      if (foreignInterestRemaining <= 0 || foreignTrackingTeams.length === 0) {
        alert("No foreign clubs are interested in your players (limit reached).");
        return;
      }
      const teamName =
        foreignIdx != null ? foreignTrackingTeams[foreignIdx] : null;
      if (foreignIdx != null && !teamName) {
        alert("That club is no longer tracking your players.");
        await loadForeignInterestState();
        renderForeignInterestBadge();
        applyForeignSaleOptionState();
        return;
      }
      await sellPlayerToForeignClub(playerId, teamName);
      return;
    }

    if (action === VOLUNTARY_RELEASE_ACTION) {
      resetActionSelect(selectEl);
      await releasePlayerFromContract(playerId);
      return;
    }

    if (action === NEW_OWNER_RELEASE_ACTION) {
      resetActionSelect(selectEl);
      await releasePlayerNewOwner(playerId);
      return;
    }

    if (action === NEW_OWNER_LIST_ACTION) {
      resetActionSelect(selectEl);
      if (playerOpenListingKind(playerId)) {
        alert("This player is already on the transfer list.");
        await loadSquad();
        return;
      }
      await listPlayerNewOwner(playerId);
      return;
    }

    if (action === TERMINATE_SEASON_LOAN_ACTION) {
      resetActionSelect(selectEl);
      await terminateSeasonLoanPlayer(playerId);
      return;
    }

    if (action === "renew") {
      resetActionSelect(selectEl);
      await renewPlayerContract(playerId);
      return;
    }

    if (action === "expiry_bid") {
      resetActionSelect(selectEl);
      window.location.href = `expiring_contracts.html?player=${encodeURIComponent(
        String(playerId)
      )}`;
      return;
    }

    if (action === "expire") {
      resetActionSelect(selectEl);
      alert(
        "Contracts cannot be expired mid-season. " +
          "Re-sign via renew / wage bid, or they become free agents at season rollover " +
          "(holding club receives market value then)."
      );
    }
  } catch (err) {
    console.error("Squad action failed:", err);
    alert("Action failed. Please try again.");
    resetActionSelect(selectEl);
  }
}

async function renewPlayerContract(playerId) {
  const { data: player, error: loadErr } = await supabase
    .from("Players")
    .select(
      "Konami_ID, Name, contract_wage, contract_seasons_remaining, Age, Nation"
    )
    .eq("Konami_ID", playerId)
    .single();

  if (loadErr || !player) {
    alert("Could not load player.");
    return;
  }

  if (!isContractFinalYear(player)) {
    alert("Renewal is only available in the final contract year.");
    return;
  }

  const oooId = squadDesignationsState?.one_of_our_own_player_id ?? null;
  const exempt = isExpiryAuctionExempt(player, clubNation, oooId);
  const oooUplift = isOooOWageUpliftRenew(player, clubNation, oooId);
  const currentWage = Number(player.contract_wage) || 0;
  const upliftPct = oooRenewUpliftPct();
  const newWage = oooUplift
    ? Math.round(currentWage * (1 + upliftPct / 100))
    : currentWage;

  if (!exempt && !isPesdbLegacyCard(player)) {
    alert(
      "This player is on the contested expiry market. " +
        "Use Action → Offer wage bid (competes at season end)."
    );
    return;
  }

  const confirmMsg = oooUplift
    ? `Renew ${player.Name} (One of our Own) for 3 seasons at +${upliftPct}% wage?\n\n` +
      `${formatWage(currentWage)} → ${formatWage(newWage)}`
    : `Renew ${player.Name} now for 3 seasons at the same wage (${formatWage(currentWage)})?`;

  if (!window.confirm(confirmMsg)) {
    return;
  }

  const { data, error } = await supabase.rpc("player_contract_renew", {
    p_player_id: String(playerId),
    p_wage: newWage,
  });

  if (error) {
    alert(error.message || "Renewal failed.");
    return;
  }

  alert(
    `${player.Name} renewed — 3 seasons at ${formatWage(data?.contract_wage ?? newWage)}.`
  );
  await loadSquad();
}

async function expirePlayerContract(playerId) {
  const { data: player, error: loadErr } = await supabase
    .from("Players")
    .select("Konami_ID, Name, market_value, contract_seasons_remaining")
    .eq("Konami_ID", playerId)
    .single();

  if (loadErr || !player) {
    alert("Could not load player.");
    return;
  }

  if (!isContractFinalYear(player)) {
    alert("Expiry is only available in the final contract year.");
    return;
  }

  const mv = Number(player.market_value) || 0;
  if (
    !window.confirm(
      `Allow ${player.Name}'s contract to expire?\n\n` +
        `They become a free agent. Your club receives ${formatMoney(mv)} (market value).`
    )
  ) {
    return;
  }

  const { data, error } = await supabase.rpc("player_contract_expire", {
    p_player_id: String(playerId),
  });

  if (error) {
    alert(error.message || "Could not expire contract.");
    return;
  }

  alert(
    `${data?.player_name || player.Name} released. ` +
      `Fee received: ${formatMoney(data?.fee ?? mv)}.`
  );
  await loadSquad();
}

async function releasePlayerFromContract(playerId) {
  const { data: player, error: loadErr } = await supabase
    .from("Players")
    .select(
      "Konami_ID, Name, contract_wage, contract_seasons_remaining, Contracted_Team"
    )
    .eq("Konami_ID", playerId)
    .single();

  if (loadErr || !player) {
    alert("Could not load player.");
    return;
  }

  const contracted = playerContractClubKey(player.Contracted_Team);
  if (contracted !== currentUserShort) {
    alert("This player is not at your club.");
    return;
  }

  if (voluntaryReleasesRemaining != null && voluntaryReleasesRemaining <= 0) {
    alert("Could not release this player from contract.");
    await loadVoluntaryReleaseState();
    renderVoluntaryReleaseBadge();
    applyVoluntaryReleaseOptionState();
    return;
  }

  const seasons = Number(player.contract_seasons_remaining) || 0;
  const wage = Number(player.contract_wage) || 0;
  const cost = calculateVoluntaryReleaseCost(wage, seasons);

  if (cost <= 0) {
    alert("Could not calculate contract buy-out for this player.");
    return;
  }

  const unlockNote =
    "They become a free agent. A summer-window release can be signed from January. A later release, including January, waits until the following summer.";
  const remainNote =
    voluntaryReleasesRemaining == null
      ? "Voluntary contract releases are unlimited."
      : `${Math.max(0, voluntaryReleasesRemaining - 1)} voluntary release(s) will remain this season.`;
  const confirmed = window.confirm(
    `Release ${player.Name} from their contract?\n\n` +
      `No market value received.\n` +
      `Buy-out cost: ${formatMoney(cost)} (${seasons} season${seasons === 1 ? "" : "s"} × ${formatWage(wage)}) — debited even if overdrawn.\n\n` +
      `${unlockNote}\n\n` +
      remainNote
  );

  if (!confirmed) return;

  const { data, error } = await supabase.rpc("player_voluntary_contract_release", {
    p_player_id: String(playerId),
  });

  if (error) {
    alert(error.message || "Could not release player from contract.");
    return;
  }

  voluntaryReleasesRemaining = normalizeVoluntaryReleasesRemaining(
    data?.voluntary_contract_releases_remaining
  );
  renderVoluntaryReleaseBadge();
  applyVoluntaryReleaseOptionState();

  alert(
    `${data?.player_name || player.Name} released.\n\n` +
      `Buy-out paid: ${formatMoney(data?.buyout_cost ?? cost)}.\n` +
      `Unavailable until ${data?.unavailable_until_season || "next season"}.`
  );
  await loadSquad();
}

async function releasePlayerNewOwner(playerId) {
  const { data: player, error: loadErr } = await supabase
    .from("Players")
    .select("Konami_ID, Name, Contracted_Team")
    .eq("Konami_ID", playerId)
    .single();

  if (loadErr || !player) {
    alert("Could not load player.");
    return;
  }

  const contracted = playerContractClubKey(player.Contracted_Team);
  if (contracted !== currentUserShort) {
    alert("This player is not at your club.");
    return;
  }

  await loadNewOwnerReleaseState();
  renderNewOwnerReleaseBadge();

  if (!newOwnerReleaseState.firstSeason) {
    alert("New Owner releases are only available in your first season in charge of this club.");
    return;
  }
  if (!newOwnerReleaseState.windowOpen) {
    alert("New Owner releases are only available in the pre-season window or the January transfer window.");
    return;
  }
  if (newOwnerReleaseState.remaining <= 0) {
    alert("No first-season slots remaining (maximum 3 release or transfer list actions).");
    return;
  }

  const { data: preview, error: previewError } = await supabase.rpc(
    "player_new_owner_release_preview",
    { p_player_id: String(playerId) }
  );

  if (previewError) {
    alert(previewError.message || "Could not preview New Owner release.");
    return;
  }

  const fee = Number(preview?.fee);
  if (!preview?.eligible_player || !Number.isFinite(fee) || fee <= 0) {
    alert(
      "No purchase fee found for this player at your club. New Owner release only applies to players the club paid a transfer fee for."
    );
    return;
  }

  const confirmed = window.confirm(
    `New Owner release for ${player.Name}?\n\n` +
      `Club is refunded the purchase fee: ${formatMoney(fee)} from the Central Bank.\n` +
      `The original transfer history fee is left unchanged.\n` +
      `Player becomes a free agent. A summer-window release can be signed from January. A later release waits until the following summer.\n\n` +
      `${newOwnerReleaseState.remaining - 1} first-season slot(s) will remain.`
  );

  if (!confirmed) return;

  const { data, error } = await supabase.rpc("player_new_owner_release", {
    p_player_id: String(playerId),
  });

  if (error) {
    alert(error.message || "Could not complete New Owner release.");
    return;
  }

  newOwnerReleaseState.remaining = normalizeNewOwnerReleasesRemaining(
    data?.new_owner_slots_remaining ?? data?.new_owner_releases_remaining
  );
  newOwnerReleaseState.availableNow =
    newOwnerReleaseState.firstSeason &&
    newOwnerReleaseState.windowOpen &&
    newOwnerReleaseState.remaining > 0;
  syncNewOwnerListAvailability();
  renderNewOwnerReleaseBadge();
  applyNewOwnerReleaseOptionState();

  alert(
    `${data?.player_name || player.Name} released (New Owner).\n\n` +
      `Central Bank refund: ${formatMoney(data?.refund ?? data?.fee ?? fee)}.\n` +
      `Unavailable until ${data?.unavailable_until_season || "next season"}.`
  );
  await loadSquad();
}

async function unlistPlayerFromTransferMarket(playerId) {
  const pid = String(playerId ?? "").trim();
  if (!pid || !currentUserShort) {
    alert("Could not determine club or player.");
    return;
  }

  const { data: listings, error: loadErr } = await supabase
    .from("Player_Transfer_Listings")
    .select(
      "id, status, perpetual_renew, new_owner_slot, player_id, start_time, created_at, current_highest_bid, listing_type"
    )
    .eq("player_id", pid)
    .eq("seller_club_id", currentUserShort)
    .in("status", ["Pending Window", "Active"])
    .order("created_at", { ascending: false });

  if (loadErr) {
    console.error("unlist load:", loadErr);
    alert("Could not load listing.");
    return;
  }
  const open = (listings || []).filter(
    (row) => String(row.listing_type || "").toLowerCase() !== "draft"
  );
  const listing =
    open.find((row) => row.status === "Pending Window") ||
    open.find((row) => row.status === "Active") ||
    null;
  if (!listing) {
    alert("No listing to remove for this player.");
    await loadSquad();
    return;
  }
  if (listing.perpetual_renew) {
    alert(
      "This listing was created after club underperformance and cannot be removed manually."
    );
    return;
  }

  const pendingWindow = listing.status === "Pending Window";
  if (!pendingWindow) {
    const { data: bids, error: bidErr } = await supabase
      .from("Player_Transfer_Bids")
      .select("status")
      .eq("listing_id", listing.id);
    if (bidErr) {
      alert(bidErr.message || "Could not check bids on this listing.");
      return;
    }
    const hasBid =
      (bids || []).some((bid) => {
        const st = String(bid.status || "active").toLowerCase();
        return st !== "rejected" && st !== "cancelled";
      }) ||
      (listing.current_highest_bid != null && listing.current_highest_bid !== "");
    if (hasBid) {
      alert("This listing has a bid, so it cannot be removed.");
      return;
    }
    const opens = listingRemovalOpensAt(listing.start_time, listing.created_at);
    if (!opens || Date.now() < opens.getTime()) {
      alert(
        listingRemovalNoteText({
          status: "Active",
          start_time: listing.start_time,
          created_at: listing.created_at,
          hasBid: false,
        }) || "This listing can be removed 24 hours after it opened, if nobody has bid."
      );
      return;
    }
  }

  const confirmed = window.confirm(
    pendingWindow
      ? "Remove this player from the transfer list?\n\n" +
          "The auction has not started yet, so this is free to retract." +
          (listing.new_owner_slot
            ? "\nYour New Owner first-season slot will be returned."
            : "")
      : "Remove this player from the transfer list?\n\nIt has been listed for 24 hours and nobody has bid."
  );
  if (!confirmed) return;

  const { data: closed, error } = await supabase
    .from("Player_Transfer_Listings")
    .update({ status: "Closed", transfer_completed: false })
    .eq("id", listing.id)
    .eq("status", listing.status)
    .select("id");

  if (error) {
    console.error("unlist update:", error);
    alert(error.message || "Could not remove listing.");
    return;
  }
  if (!closed?.length) {
    alert("The listing was not removed. Refresh the squad and try again.");
    await loadSquad();
    return;
  }

  await loadNewOwnerReleaseState();
  syncNewOwnerListAvailability();
  renderNewOwnerReleaseBadge();
  applyNewOwnerReleaseOptionState();
  await refreshNavClubListingState(currentUserShort);
  refreshNavListingIndicators();
  await loadSquad();
}

async function lowerPlayerListingReserve(playerId) {
  const pid = String(playerId ?? "").trim();
  const listing = squadListingRow(pid);
  if (!listing) {
    alert("No open listing for this player.");
    await loadSquad();
    return;
  }
  if (listing.perpetual_renew) {
    alert("This listing is a forced transfer. The reserve cannot be changed.");
    return;
  }
  if (listing.reserve_lowered_at) {
    alert("The reserve has already been lowered once.");
    return;
  }
  const current = Number(listing.reserve_price) || 0;
  const { data: player } = await supabase
    .from("Players")
    .select("Name")
    .eq("Konami_ID", pid)
    .maybeSingle();
  const name = player?.Name || "this player";
  const raw = window.prompt(
    `Lower the reserve for ${name}.\n` +
      `Current reserve: ${formatMoney(current)}\n\n` +
      "Enter a lower reserve. You can only do this once, and you cannot raise it later."
  );
  if (raw == null) return;
  const next = Number(String(raw).replace(/[^\d]/g, "")) || 0;
  if (next <= 0) {
    alert("Enter a whole reserve above zero.");
    return;
  }
  if (next >= current) {
    alert("The new reserve has to be below the current reserve.");
    return;
  }
  const confirmed = window.confirm(
    `Lower the reserve from ${formatMoney(current)} to ${formatMoney(next)}?\n\n` +
      "The auction still runs until it expires. If the leading bid meets the new reserve, the sale completes then."
  );
  if (!confirmed) return;

  const { data, error } = await supabase.rpc("club_lower_listing_reserve", {
    p_listing_id: listing.id,
    p_reserve: next,
  });
  if (error) {
    alert(error.message || "Could not lower the reserve.");
    return;
  }
  alert(
    data?.meets_reserve === true
      ? `Reserve is now ${formatMoney(next)}. The current bid meets it, so the sale completes when the listing expires.`
      : `Reserve is now ${formatMoney(next)}. A bid has to reach it by the time the listing expires.`
  );
  await loadSquad();
}

async function listPlayerNewOwner(playerId) {
  const { data: player, error: loadErr } = await supabase
    .from("Players")
    .select(
      "Konami_ID, Name, Contracted_Team, market_value, Season_Signed, contract_seasons_remaining"
    )
    .eq("Konami_ID", playerId)
    .single();

  if (loadErr || !player) {
    alert("Could not load player.");
    return;
  }

  const contracted = playerContractClubKey(player.Contracted_Team);
  if (contracted !== currentUserShort) {
    alert("This player is not at your club.");
    return;
  }

  await loadNewOwnerReleaseState();
  syncNewOwnerListAvailability();
  renderNewOwnerReleaseBadge();

  if (!newOwnerReleaseState.firstSeason) {
    alert("New Owner actions are only available in your first season in charge of this club.");
    return;
  }
  if (!newOwnerReleaseState.windowOpen) {
    alert("New Owner actions are only available in the pre-season window or the January transfer window.");
    return;
  }
  if (newOwnerReleaseState.remaining <= 0) {
    alert("No first-season slots remaining (maximum 3 release or transfer list actions).");
    return;
  }
  if (transferNewListingCutoffActive(new Date(), transferWindowOpen)) {
    alert(TRANSFER_LISTING_CUTOFF_MESSAGE);
    return;
  }
  const blockedReason = newOwnerListBlockedReason(player);
  if (blockedReason) {
    alert(
      blockedReason === "final contract year"
        ? FINAL_YEAR_TRANSFER_MESSAGE
        : "This player cannot be New Owner transfer listed."
    );
    return;
  }

  const { data: preview, error: previewError } = await supabase.rpc(
    "player_new_owner_list_preview",
    { p_player_id: String(playerId) }
  );

  if (previewError) {
    alert(previewError.message || "Could not preview New Owner transfer list.");
    return;
  }

  if (!preview?.ok) {
    alert(
      preview?.message ||
        "This player cannot be transfer listed under New Owner rules."
    );
    return;
  }

  const mv = Number(preview?.market_value ?? player.market_value) || 0;

  const confirmed = window.confirm(
    `New Owner transfer list for ${player.Name}?\n\n` +
      `Standard listing at market value: ${formatMoney(mv)} reserve.\n` +
      `Uses 1 of your ${newOwnerReleaseState.remaining} first-season slot(s).\n` +
      `Same-season signings can be listed here (normal transfer rules do not apply).\n` +
      `If the listing expires unsold, the slot is returned and you may release them instead (Central Bank refund of purchase fee).\n` +
      `If sold, the slot is used permanently.`
  );

  if (!confirmed) return;

  const { data, error } = await supabase.rpc("player_new_owner_transfer_list", {
    p_player_id: String(playerId),
  });

  if (error) {
    alert(error.message || "Could not create New Owner transfer listing.");
    return;
  }

  newOwnerReleaseState.remaining = normalizeNewOwnerReleasesRemaining(
    data?.new_owner_slots_remaining
  );
  newOwnerReleaseState.availableNow =
    newOwnerReleaseState.firstSeason &&
    newOwnerReleaseState.windowOpen &&
    newOwnerReleaseState.remaining > 0;
  syncNewOwnerListAvailability();
  renderNewOwnerReleaseBadge();
  applyNewOwnerReleaseOptionState();

  alert(
    `${data?.player_name || player.Name} listed (New Owner).\n\n` +
      `Reserve: ${formatMoney(data?.reserve_price ?? mv)}.\n` +
      `${newOwnerReleaseState.remaining} first-season slot(s) remaining.`
  );
  await refreshNavClubListingState(currentUserShort);
  refreshNavListingIndicators();
  await loadSquad();
}

async function terminateSeasonLoanPlayer(playerId) {
  const { data: player } = await supabase
    .from("Players")
    .select("Konami_ID, Name")
    .eq("Konami_ID", playerId)
    .maybeSingle();

  if (
    !confirm(
      `Terminate season loan for ${player?.Name || "this player"}?\n\n` +
        "50% of the loan fee is refunded. August minimum fines are not refunded."
    )
  ) {
    return;
  }

  const { data, error } = await terminateSeasonLoan(supabase, playerId);
  if (error) {
    alert(error.message || "Could not terminate season loan.");
    return;
  }

  alert(
    `${data?.player_name || player?.Name || "Player"} loan ended.\n\n` +
      `Refund: ₿${Number(data?.refund || 0).toLocaleString("en-GB")}`
  );
  await loadSquad();
}

async function handleEmergencyLoanFlow() {
  ensureEmergencyLoanStyles();
  const status =
    (await loadEmergencyLoanStatus(supabase, currentUserShort)) ||
    emergencyLoanStatus;
  if (!status?.eligible) {
    alert(
      status?.window_open === false
        ? "Emergency loans are only available from August to May."
        : "Emergency loan not available — you need fit players below the 24 minimum (injuries/suspensions)."
    );
    return;
  }
  if (status.can_afford === false) {
    alert(
      `Insufficient balance for the emergency loan fee (₿${Number(status.loan_fee || 2500000).toLocaleString("en-GB")}).`
    );
    return;
  }

  let candidates = [];
  try {
    candidates = await loadEmergencyLoanCandidates(supabase, 50);
  } catch (err) {
    alert(err?.message || "Could not load free-agent candidates.");
    return;
  }

  const pick = await openEmergencyLoanPicker(candidates, status);
  if (!pick) return;

  const chosen = candidates.find((c) => String(c.player_id) === String(pick));
  const ends = status.ends_gpsl_month
    ? String(status.ends_gpsl_month).charAt(0).toUpperCase() +
      String(status.ends_gpsl_month).slice(1)
    : "the half-season";
  if (
    !window.confirm(
      `Take ${chosen?.name || "this player"} on emergency loan?\n\n` +
        `Fee: ₿${Number(status.loan_fee || 2500000).toLocaleString("en-GB")} to Central Bank.\n` +
        `Returns to free agency at end of ${ends}.`
    )
  ) {
    return;
  }

  const { data, error } = await takeEmergencyLoan(supabase, pick);
  if (error) {
    alert(error.message || "Could not complete emergency loan.");
    return;
  }

  alert(
    `${data?.player_name || chosen?.name || "Player"} joined on emergency loan until end of ${ends}.`
  );
  await loadSquad();
}

async function sellPlayerToForeignClub(playerId, foreignTeamName) {
  const { data: player, error: loadErr } = await supabase
    .from("Players")
    .select(
      "Konami_ID, Name, market_value, Contracted_Team, Season_Signed, contract_seasons_remaining"
    )
    .eq("Konami_ID", playerId)
    .single();

  if (loadErr || !player) {
    alert("Could not load player.");
    return;
  }

  const contracted = playerContractClubKey(player.Contracted_Team);
  if (contracted !== currentUserShort) {
    alert("This player is not at your club.");
    return;
  }

  if (!transferWindowOpen) {
    alert(
      "Transfer window is closed. Foreign sales stay shut. Contract releases stay available."
    );
    return;
  }

  if (!playerCanListOrSellLocal(player)) {
    alert(sellLockMessageLocal(player));
    return;
  }

  const mv = Number(player.market_value) || 0;
  const buyerLabel = foreignTeamName
    ? String(foreignTeamName).trim()
    : "a foreign club";
  let rateLine = "100% market value (first 3 foreign releases in this window).";
  try {
    const { data: st } = await supabase.rpc("club_foreign_interest_state");
    const rate = Number(st?.next_compensation_rate);
    const used = Number(st?.window_used);
    if (Number.isFinite(rate) && rate < 1) {
      const pct = Math.round(rate * 100);
      rateLine = `${pct}% market value (this is foreign release #${used + 1} in the current window; first 3 are 100%).`;
    } else if (Number.isFinite(used)) {
      rateLine = `100% market value (window release ${used + 1} of 3 at full value).`;
    }
  } catch {
    /* ignore */
  }
  const confirmed = window.confirm(
    `Sell ${player.Name} to ${buyerLabel}?\n\n` +
      `They return to the player database as a free agent. A summer-window sale can be signed from January. A later sale waits until the following summer.\n` +
      `Payout: ${rateLine}\n` +
      `Full MV reference: ${formatMoney(mv)}.`
  );

  if (!confirmed) return;

  const rpcArgs = { p_player_id: String(playerId) };
  if (foreignTeamName) {
    rpcArgs.p_foreign_team_name = String(foreignTeamName).trim();
  }

  const { data, error } = await supabase.rpc(
    "sell_player_to_foreign_club",
    rpcArgs
  );

  if (error) {
    console.error("sell_player_to_foreign_club:", error);
    alert(error.message || "Sale to foreign club failed.");
    return;
  }

  const fee = data?.fee ?? mv;
  if (data?.foreign_interest_remaining != null) {
    foreignInterestRemaining = normalizeForeignInterest(
      data.foreign_interest_remaining
    );
  } else {
    foreignInterestRemaining = Math.max(0, foreignInterestRemaining - 1);
  }
  if (Array.isArray(data?.tracking_teams)) {
    foreignTrackingTeams = data.tracking_teams.map((t) => String(t));
  } else if (foreignTeamName) {
    foreignTrackingTeams = foreignTrackingTeams.filter(
      (t) => t !== foreignTeamName
    );
  }
  renderForeignInterestBadge();
  applyForeignSaleOptionState();

  const soldTo =
    data?.foreign_buyer_name || foreignTeamName || "a foreign club";
  const untilSeason = data?.unavailable_until_season
    ? `\nUnavailable in GPSL until ${data.unavailable_until_season}.`
    : "\nUnavailable in GPSL until the following summer.";
  alert(
    `${data?.player_name || player.Name} sold to ${soldTo}.\n` +
      `${formatMoney(fee)} credited to your club balance.${untilSeason}`
  );

  await loadSquad();
}

// LIST PLAYER MODAL
async function openListPlayerModalByID(playerRef) {
  const { data, error } = await supabase
    .from("Players")
    .select("*")
    .eq("Konami_ID", playerRef.Konami_ID)
    .single();

  if (error || !data) {
    console.error("Player lookup failed", error);
    return;
  }

  openListPlayerModal(data);
}

function openListPlayerModal(player) {
  selectedPlayerForListing = player;

  const title = document.querySelector("#list-player-modal h3");
  const warning = document.getElementById("modalWarning");
  if (title) title.textContent = listingAsPreview ? "List for preview" : "List Player";
  if (warning) {
    const phase = nextTransferWindowPhase(activeGpslMonth);
    warning.textContent = listingAsPreview
      ? `View only until ${phase?.label || "the next transfer window"}. Other clubs can see him. Bidding starts when that window opens. You can take him off before then.`
      : "Listing a player is irreversible once confirmed.";
  }

  document.getElementById("modalPlayerName").textContent = player.Name;
  document.getElementById("modalPlayerInfo").textContent =
    `${player.Position} • Rating ${player.Rating}`;

  document.getElementById("modalMarketValue").textContent =
    `₿ ${Number(player.market_value).toLocaleString("en-GB")}`;
  document.getElementById("modalMaxReserve").textContent =
    `₿ ${Number(player.Maximum_Reserve_Price).toLocaleString("en-GB")}`;

  const reserveInput = document.getElementById("reserveInput");
  const reserveError = document.getElementById("reserveError");

  reserveInput.value = "";
  reserveInput.style.border = "1px solid #444";
  reserveError.textContent = "";

  document.getElementById("list-player-modal-backdrop").style.display = "flex";
}

// RESERVE INPUT + VALIDATION
function parseNumericInput(value) {
  return Number(String(value).replace(/,/g, "")) || 0;
}

function formatNumeric(value) {
  return Number(value).toLocaleString("en-GB");
}

function validateReserveInput() {
  const input = document.getElementById("reserveInput");
  const errorBox = document.getElementById("reserveError");

  if (!selectedPlayerForListing) {
    errorBox.textContent = "No player selected.";
    input.style.border = "2px solid red";
    return false;
  }

  let raw = String(input.value).replace(/,/g, "").trim();
  if (raw === "") {
    errorBox.textContent = "";
    input.style.border = "1px solid #444";
    return false;
  }

  let value = Number(raw);
  if (Number.isNaN(value) || value <= 0) {
    errorBox.textContent = "Enter a valid positive number.";
    input.style.border = "2px solid red";
    return false;
  }

  input.value = formatNumeric(value);

  const mv = selectedPlayerForListing.market_value;
  const max = selectedPlayerForListing.Maximum_Reserve_Price;

  if (value < mv) {
    errorBox.textContent =
      `Reserve must be at least market value (₿ ${formatNumeric(mv)}).`;
    input.style.border = "2px solid red";
    return false;
  }

  if (value > max) {
    errorBox.textContent =
      `Reserve cannot exceed max allowed (₿ ${formatNumeric(max)}).`;
    input.style.border = "2px solid red";
    return false;
  }

  errorBox.textContent = "";
  input.style.border = "2px solid #4CAF50";
  return true;
}

function addReserveIncrement(amount) {
  const input = document.getElementById("reserveInput");
  let current = parseNumericInput(input.value);

  current += amount;

  if (current < 0) current = 0;

  const mv = selectedPlayerForListing.market_value;
  if (current < mv) current = mv;

  const max = selectedPlayerForListing.Maximum_Reserve_Price;
  if (current > max) current = max;

  input.value = formatNumeric(current);
  validateReserveInput();
}

// CREATE LISTING (now refreshes live listing state)
async function validateAndCreateListing() {
  const input = document.getElementById("reserveInput");
  const reserve = parseNumericInput(input.value);
  const mv = selectedPlayerForListing.market_value;
  const max = selectedPlayerForListing.Maximum_Reserve_Price;

  if (!validateReserveInput()) return;

  const asPreview = listingAsPreview;
  await loadTransferWindowStatus();
  if (asPreview) {
    if (
      transferWindowOpen ||
      !playerPreviewListable(
        selectedPlayerForListing,
        currentGpslSeasonLabel,
        activeGpslMonth
      )
    ) {
      document.getElementById("reserveError").textContent =
        "This player cannot be listed for preview.";
      return;
    }
  } else if (!playerCanListOrSellLocal(selectedPlayerForListing)) {
    document.getElementById("reserveError").textContent =
      sellLockMessageLocal(selectedPlayerForListing);
    return;
  }

  if (
    !asPreview &&
    transferNewListingCutoffActive(new Date(), transferWindowOpen)
  ) {
    document.getElementById("reserveError").textContent =
      TRANSFER_LISTING_CUTOFF_MESSAGE;
    return;
  }

  const playerId = String(selectedPlayerForListing.Konami_ID);
  const deferUntilWindow = asPreview || !transferWindowOpen;
  const now = new Date().toISOString();
  const endTime = deferUntilWindow
    ? null
    : computeStandardListingEndTime().toISOString();

  // Close any stale listings for this player (expired engine not run yet, re-list, etc.)
  await supabase
    .from("Player_Transfer_Listings")
    .update({
      status: "Closed",
      transfer_completed: false,
    })
    .eq("player_id", playerId)
    .eq("seller_club_id", currentUserShort)
    .in("status", ["Active", "Pending Window", "expired"]);

  const { error } = await supabase
    .from("Player_Transfer_Listings")
    .insert({
      player_id: playerId,
      seller_club_id: currentUserShort,
      reserve_price: reserve,
      market_value: mv,
      start_time: deferUntilWindow ? null : now,
      end_time: endTime,
      status: deferUntilWindow ? "Pending Window" : "Active",
      listing_type: "standard",
      hidden_bids: false,
      random_end_time: null,
      special_rules: {},
      current_highest_bid: null,
      current_highest_bidder: null,
      seller_review_deadline: endTime,
      review_deadline: endTime,
      winning_bid: null,
      winning_club: null,
      transfer_completed: false,
      archived: false,
      hour_extended: false,
      was_extended: false,
      extension_type: "none",
      extension_count: 0,
      initial_end_time: endTime,
      extension_state: "none",
      last_extension_time: null
    });

  if (error) {
    console.error("LISTING INSERT ERROR:", error);
    const msg = String(error.message || "");
    document.getElementById("reserveError").textContent =
      msg.includes("final year") || msg.includes("final half")
        ? FINAL_YEAR_TRANSFER_MESSAGE
        : msg.includes("current season") ||
            msg.includes("signed this season") ||
            msg.includes("one-season lock") ||
            msg.includes("half-season signing lock")
          ? msg
          : msg.includes("7pm Wednesday")
            ? msg
            : "Failed to create listing. Please try again.";
    return;
  }

  document.getElementById("list-player-modal-backdrop").style.display = "none";
  listingAsPreview = false;

  if (deferUntilWindow) {
    alert(
      "Player listed. The auction clock starts when the transfer window opens (June–August / January)."
    );
  }

  await refreshNavClubListingState(currentUserShort);
  refreshNavListingIndicators();

  // ⭐ Reload fresh listing state from DB
  await loadSquad();
}

function ownerViewBlocked() {
  if (!staffPreview) return false;
  alert("Owner view — this action is not sent. You are looking at the same screen the owner sees.");
  return true;
}

function wireButtons() {
  wireManagerListButton();
  wireManagerSackButton();
  wireManagerRenewButtons();
  if (staffPreview) return;
  const dec500 = document.getElementById("dec-500k-list");
  const dec1m = document.getElementById("dec-1m-list");
  const dec5m = document.getElementById("dec-5m-list");

  const inc500 = document.getElementById("inc-500k-list");
  const inc1m = document.getElementById("inc-1m-list");
  const inc5m = document.getElementById("inc-5m-list");

  const useMV = document.getElementById("useMarketValueBtn");
  const useMax = document.getElementById("useMaxReserveBtn");

  const reserveInput = document.getElementById("reserveInput");
  const cancelBtn = document.getElementById("cancelListBtn");
  const confirmBtn = document.getElementById("confirmListBtn");

  if (dec500) dec500.onclick = () => addReserveIncrement(-500000);
  if (dec1m) dec1m.onclick = () => addReserveIncrement(-1000000);
  if (dec5m) dec5m.onclick = () => addReserveIncrement(-5000000);

  if (inc500) inc500.onclick = () => addReserveIncrement(500000);
  if (inc1m) inc1m.onclick = () => addReserveIncrement(1000000);
  if (inc5m) inc5m.onclick = () => addReserveIncrement(5000000);

  if (useMV) useMV.onclick = () => {
    if (!selectedPlayerForListing) return;
    reserveInput.value = formatNumeric(selectedPlayerForListing.market_value);
    validateReserveInput();
  };

  if (useMax) useMax.onclick = () => {
    if (!selectedPlayerForListing) return;
    reserveInput.value = formatNumeric(selectedPlayerForListing.Maximum_Reserve_Price);
    validateReserveInput();
  };

  if (reserveInput) reserveInput.oninput = () => validateReserveInput();

  if (cancelBtn) cancelBtn.onclick = () => {
    listingAsPreview = false;
    document.getElementById("list-player-modal-backdrop").style.display = "none";
  };

  if (confirmBtn) {
    confirmBtn.onclick = () => {
      if (squadWalkthroughOn) {
        confirmWalkthroughListing(!!listingAsPreview);
        return;
      }
      validateAndCreateListing();
    };
  }
}

function wireManagerListButton() {
  const listBtn = document.getElementById("listManagerBtn");
  if (!listBtn || listBtn.dataset.wired) return;
  listBtn.dataset.wired = "1";

  listBtn.addEventListener("click", async () => {
    if (ownerViewBlocked()) return;
    const managerId = Number(
      listBtn.dataset.managerId || squadManagerState.managerId
    );
    if (!managerId) return;

    const mode = listBtn.dataset.mode || "live";
    const previewNote = squadManagerState.previewLabel
      ? `the ${squadManagerState.previewLabel} window opens`
      : "the next manager window opens";
    const confirmText =
      mode === "cancel"
        ? `Take ${squadManagerState.managerName} off the preview list?\n\nThey stay at your club. Nothing has gone to auction.`
        : mode === "preview"
          ? `List ${squadManagerState.managerName} for preview?\n\nOther clubs can see them. Bidding does not start until ${previewNote}. You can take them off before then.`
          : `List ${squadManagerState.managerName} on the Manager Transfer Market?\n\nOther clubs can bid. Your club will have no manager once the sale completes.\nAuction runs at least 24 hours and ends at 7pm UK.`;
    if (!window.confirm(confirmText)) return;

    listBtn.disabled = true;
    const { data, error } = await supabase.rpc(
      mode === "cancel" ? "manager_cancel_preview_listing" : "manager_list_for_transfer",
      { p_manager_id: managerId }
    );
    listBtn.disabled = false;

    if (error) {
      alert(error.message || "Could not list manager.");
      return;
    }

    const endIso = data?.end_time;
    const endLabel = endIso
      ? new Date(endIso).toLocaleString("en-GB", { timeZone: "Europe/London" })
      : null;
    alert(
      mode === "cancel"
        ? `${squadManagerState.managerName} taken off the preview list.`
        : data?.preview
          ? `${squadManagerState.managerName} listed for preview. Bidding starts when ${previewNote}.`
          : `${squadManagerState.managerName} listed on the Manager Transfer Market.` +
            (endLabel ? `\n\nEnds: ${endLabel} UK` : "")
    );
    if (currentUserShort) await refreshNavClubListingState(currentUserShort);
    refreshNavListingIndicators();
    await loadSquadManagerState();
  });
}

function wireManagerRenewButtons() {
  const renewBtn = document.getElementById("renewManagerBtn");
  if (!renewBtn || renewBtn.dataset.wired) return;
  renewBtn.dataset.wired = "1";

  renewBtn.addEventListener("click", async () => {
    if (ownerViewBlocked()) return;
    if (!squadManagerState.managerId || !squadManagerState.pendingOwnerRenewal) {
      return;
    }
    if (
      !window.confirm(
        `Renew ${squadManagerState.managerName} for another 2-season deal?\n\nMust be renewed before August starts or they are released for market value.`
      )
    ) {
      return;
    }
    renewBtn.disabled = true;
    const { error } = await supabase.rpc("manager_owner_renew");
    renewBtn.disabled = false;
    if (error) {
      alert(error.message || "Could not renew manager.");
      return;
    }
    alert(`${squadManagerState.managerName} renewed for 2 seasons.`);
    await loadSquadManagerState();
  });
}

function wireManagerSackButton() {
  const sackBtn = document.getElementById("sackManagerBtn");
  if (!sackBtn || sackBtn.dataset.wired) return;
  sackBtn.dataset.wired = "1";

  sackBtn.addEventListener("click", async () => {
    if (ownerViewBlocked()) return;
    if (!squadManagerState.managerId) return;

    const payout = formatMoney(
      Math.round(Math.max(squadManagerState.marketValue, 0) / 2)
    );

    if (
      !window.confirm(
        `Sack ${squadManagerState.managerName}?\n\n` +
          `You receive half market value (${payout}) as compensation.\n` +
          `You cannot sack another manager this season.\n` +
          `You cannot re-sign this manager until next season.\n` +
          `Your club will have no manager until you sign a replacement.`
      )
    ) {
      return;
    }

    sackBtn.disabled = true;
    const { error } = await supabase.rpc("manager_sack");
    sackBtn.disabled = false;

    if (error) {
      alert(error.message || "Could not sack manager.");
      return;
    }

    alert(
      `${squadManagerState.managerName} sacked.\n\n` +
        `Compensation: ${payout}.\n` +
        `You cannot re-sign them until next season.`
    );

    await Promise.all([loadSquadManagerState(), loadSquad()]);
  });
}

console.log("Squad JS loaded successfully (with transfer window logic).");
