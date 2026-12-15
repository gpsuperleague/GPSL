// ======================================================
// MODULE A: GLOBAL STATE
// ======================================================
import { loadClubsMap, fullClubName, clubPageHref } from "./clubs_lookup.js";
import { formatTimeRemainingHtml } from "./countdown_display.js";
import {
  loadListingFavouriteIds,
  toggleListingFavourite,
  sortListingsFavouritesFirst,
  favouriteStarChar,
  favouriteButtonLabel,
} from "./listing_favourites.js";
import {
  confirmSquadRulesBeforeBid,
  squadRulesBidWarningLines,
} from "./squad_rules.js?v=20261210-release-nominate";
import {
  playerThumbLinkHtml,
  playerNameLinkHtml,
  pesdbPlayerUrl,
  pesdbPlayerCardUrl,
  gpslPlayerCareerUrl,
  PESDB_FALLBACK_CARD_IMG,
} from "./player_links.js";
import { textMatchesSearch } from "./search_normalize.js";
import { installRangeSteppers, RANGE_STEP_MONEY } from "./range_filter_steppers.js?v=20260811-step-pairs";
import {
  loadScoutingTargetMap,
  isScoutingAvailable,
  scoutingSetupHint,
} from "./scouting_targets.js?v=20260805-owner-scout";
import { mountClubBankBalance } from "./club_bank_balance_ui.js";
import {
  loadMyNation,
  resolveNationFromLabel,
  gpdbNationFilterValues,
  clubNationFilterValues,
  renderNationFlag,
} from "./international.js";
import { renderTransferMarketRules } from "./all_listings_rules.js";
import { downloadIcs, transferListingEndEvent } from "./calendar_ics.js";
import {
  loadActiveInjuriesForPlayers,
  formatListingInjuryMarkerHtml,
  loadMatchFitnessForPlayers,
  formatListingMatchFitnessHtml,
} from "./player_discipline.js";
import {
  loadWagePercentages,
  wageFromMarketValue,
  formatWage,
} from "./wages.js";
import {
  ensureWalkDemoListingRow,
  readSquadListWalkStore,
  resumeSquadListWalkthroughOnMarket,
  squadWalkthroughActive,
} from "./squad_walkthrough.js?v=20261215-list-market";

// Use global Supabase client (created in all_listings.html)
const supabase = window.supabase;

/** Prefer physical attrs; fall back if PostgREST schema cache is stale. */
const LISTINGS_PLAYER_COLUMNS =
  "Konami_ID, Name, Position, Rating, market_value, Nation, Age, Playstyle, contract_wage, Height, Stronger_Foot, Weak_Foot_Usage, Weak_Foot_Accuracy";
const LISTINGS_PLAYER_COLUMNS_LEGACY =
  "Konami_ID, Name, Position, Rating, market_value, Nation, Age, Playstyle, contract_wage";

function isMissingPhysicalColumnError(error) {
  const msg = String(
    error?.message || error?.details || error?.hint || error?.code || ""
  ).toLowerCase();
  if (!msg) return false;
  return /height|stronger_foot|weak_foot|schema cache|pgrst204|42703|could not find|does not exist/.test(
    msg
  );
}

let currentUserShort = null;
let wagePctSettings = { superleague: 5, championship: 4 };
/** club short name → competition division (superleague | championship) */
let divisionByClub = new Map();
let currentUserNation = null;
let myNationalTeam = null;
let myClubNation = null;
let selectedBidPlayer = null;
let openListings = [];
let transferWindowOpen = false;
let reviewListings = [];
let selectedListing = null;
let renderGeneration = 0;
let favouriteListingIds = new Set();
/** listing id → club short names that declared interest on a preview listing */
let previewInterestByListing = new Map();
let listingsRefreshTimer = null;
let listingsRefreshMs = null;
let listingsLoading = false;
/** @type {Map<string, any>} */
let listingsInjuryByPlayer = new Map();
/** @type {Map<string, any>} */
let listingsFitnessByPlayer = new Map();
/** @type {Map<string, number>} */
let scoutingTargetMap = new Map();
let scoutingTargetsOnly = false;
let myClubListingsOnly = false;
let advancedFiltersWired = false;

const POSITION_ORDER = [
  "GK", "LB", "CB", "RB",
  "DMF", "LMF", "CMF", "RMF",
  "AMF", "LWF", "SS", "RWF", "CF",
];

const MULTI_FILTER_COLS = [
  "Nation",
  "Position",
  "Playstyle",
  "Stronger_Foot",
  "Weak_Foot_Usage",
  "Weak_Foot_Accuracy",
];
const RANGE_FILTER_COLS = ["Age", "Rating", "Height", "listed_price", "contract_wage"];

/** @type {Record<string, string[]>} */
const MULTI_SELECTED = {
  Nation: [],
  Position: [],
  Playstyle: [],
  Stronger_Foot: [],
  Weak_Foot_Usage: [],
  Weak_Foot_Accuracy: [],
};

/** @type {Record<string, { value: string, label: string }[]>} */
const MULTI_OPTIONS = {
  Nation: [],
  Position: [],
  Playstyle: [],
  Stronger_Foot: [],
  Weak_Foot_Usage: [],
  Weak_Foot_Accuracy: [],
};

/** @type {Record<string, { min: number, max: number } | null>} */
const RANGE_BOUNDS = {
  Age: null,
  Rating: null,
  Height: null,
  listed_price: null,
  contract_wage: null,
};

/** @type {Record<string, { min: number, max: number }>} */
const RANGE_ACTIVE = {
  Age: { min: 0, max: 0 },
  Rating: { min: 0, max: 0 },
  Height: { min: 0, max: 0 },
  listed_price: { min: 0, max: 0 },
  contract_wage: { min: 0, max: 0 },
};

const LISTINGS_REFRESH_DEFAULT_SEC = 30;
const LISTINGS_REFRESH_MIN_SEC = 1;
const LISTINGS_REFRESH_MAX_SEC = 300;
const LISTINGS_FILTER_STORAGE_PREFIX = "gpsl_all_listings_filters:";

// Load club map immediately
await loadClubsMap();

// ₿ and amount on one line (non-breaking space after symbol)
function formatMoney(amount) {
  if (amount == null || isNaN(amount)) return "-";
  return `₿\u00a0${Number(amount).toLocaleString("en-GB")}`;
}

const BID_INCREMENT = 500000;

function listingMinimumBid(listing) {
  const mv = Number(listing.market_value) || 0;
  const high = Number(listing.current_highest_bid) || 0;
  if (!high) return mv;
  return Math.max(mv, high + BID_INCREMENT);
}

function listingBidWarningText(listing) {
  const mv = Number(listing.market_value) || 0;
  const high = Number(listing.current_highest_bid) || 0;
  const min = listingMinimumBid(listing);
  if (!high) {
    return `Minimum bid is market value (${formatMoney(mv)}).`;
  }
  return `Minimum bid is ${formatMoney(min)} (at least market value and ₿500,000 above the current highest).`;
}

async function loadListingWageContext() {
  const [settings, seasonRes] = await Promise.all([
    loadWagePercentages(supabase),
    supabase
      .from("competition_seasons")
      .select("id")
      .eq("is_current", true)
      .maybeSingle(),
  ]);
  wagePctSettings = settings;

  const seasonId = seasonRes.data?.id;
  if (seasonRes.error || !seasonId) {
    if (seasonRes.error) console.warn("listing divisions:", seasonRes.error);
    return;
  }

  const { data, error } = await supabase
    .from("competition_club_seasons")
    .select("club_short_name, division")
    .eq("season_id", seasonId);
  if (error) {
    console.warn("listing divisions:", error);
    return;
  }

  const next = new Map();
  for (const row of data || []) {
    next.set(String(row.club_short_name), row.division);
  }
  divisionByClub = next;
}

function clubDivisionTier(shortName) {
  return divisionByClub.get(String(shortName || "")) === "superleague"
    ? "superleague"
    : "championship";
}

function listingWageFacts(player, sellerShort, listingMv) {
  const mv = Number(player?.market_value ?? listingMv) || 0;
  const sl = wageFromMarketValue(mv, "superleague", wagePctSettings);
  const ch = wageFromMarketValue(mv, "championship", wagePctSettings);
  const sellerTier = clubDivisionTier(sellerShort);
  const sellerDefault = sellerTier === "superleague" ? sl : ch;
  const storedRaw = Number(player?.contract_wage);
  const stored = Number.isFinite(storedRaw) && storedRaw > 0 ? storedRaw : null;
  const negotiated = stored != null && stored > sellerDefault;
  const myTier = currentUserShort ? clubDivisionTier(currentUserShort) : null;
  const myDefault = myTier === "superleague" ? sl : ch;
  return {
    sl,
    ch,
    stored,
    negotiated,
    youPay: negotiated ? stored : myDefault,
    myTier,
  };
}

function listingCurrentWageText(wages) {
  if (wages.stored == null) return "Standard (reset)";
  if (wages.negotiated) return `${formatWage(wages.stored)} — you pay this`;
  return `${formatWage(wages.stored)} — standard`;
}

function listingDefaultWageText(wages) {
  const both = `SL ${formatWage(wages.sl)} · CH ${formatWage(wages.ch)}`;
  if (wages.negotiated || !wages.myTier) return both;
  const mine = wages.myTier === "superleague" ? "Super League" : "Championship";
  return `${both} — you pay ${mine} ${formatWage(wages.youPay)}`;
}

function listingWageCellsHtml(player, sellerShort, listingMv) {
  const wages = listingWageFacts(player, sellerShort, listingMv);
  const current =
    wages.stored == null
      ? "—"
      : formatWage(wages.stored);
  const currentNote = wages.negotiated
    ? "You pay this"
    : wages.stored == null
      ? "Reset"
      : "Standard";
  const payNote =
    !wages.negotiated && wages.myTier
      ? `<span class="wage-note">You pay ${formatWage(wages.youPay)}</span>`
      : "";
  return `
      <td class="money-cell wage-cell">${current}<span class="wage-note">${currentNote}</span></td>
      <td class="money-cell wage-cell">SL ${formatWage(wages.sl)}<span class="wage-default-line">CH ${formatWage(wages.ch)}</span>${payNote}</td>`;
}

// ⭐ Convert "1,234,567" → 1234567
function parseMoneyInput(value) {
  if (!value) return 0;
  return Number(String(value).replace(/,/g, ""));
}

// ======================================================
// MODULE A: AUTH + INITIAL LOAD (SUPABASE)
// ======================================================
(async function init() {
  renderTransferMarketRules();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError) {
    console.error("Supabase auth error:", userError);
    window.location = "login.html";
    return;
  }

  if (!user) {
    window.location = "login.html";
    return;
  }

  await loadShortNameFromSupabase(user.id);
  mountClubBankBalance("clubBankBalance", {
    clubShortName: currentUserShort,
    advisory: true,
  }).catch((err) => console.warn("advisory transfer budget:", err));
  await loadTransferWindowStatus();
  await loadScoutingTargetsForClub();
  await refreshNationFilterButtons();
  restorePersistedListingFilters();
  wireFilterCheckboxes();
  wireListingFilters();
  wireAdvancedListingFilters();
  wireListingRefreshButton();
  wireModalControls();
  wirePlaceBidButton();
  wireIncrementButtons();
  wireQuickBidButton();

  await loadListingWageContext();
  await loadListings();
  applyListingsRefreshInterval();
  resumeSquadListWalkthroughOnMarket({
    seller: currentUserShort || "DEMO",
  });

  console.log("all_listings.js initialized successfully");
})();

function reinjectWalkDemoListingIfNeeded() {
  if (!squadWalkthroughActive()) {
    const flagged = new URLSearchParams(location.search).get("walk");
    const stored = readSquadListWalkStore();
    if (flagged !== "list" && flagged !== "preview" && !stored) return;
  }
  const meta = readSquadListWalkStore() || {};
  ensureWalkDemoListingRow({
    seller: currentUserShort || meta.seller || "DEMO",
    reserve: meta.reserve,
    preview: meta.preview || meta.kind === "preview",
    mv: meta.mv,
  });
}

async function loadTransferWindowStatus() {
  // Owners cannot reliably SELECT global_settings (admin RLS); use the public view.
  const { data, error } = await supabase
    .from("global_settings_public")
    .select("transfer_window_open")
    .maybeSingle();

  if (error) {
    console.warn("loadTransferWindowStatus:", error);
    transferWindowOpen = false;
  } else {
    transferWindowOpen = data?.transfer_window_open === true;
  }

  const banner = document.getElementById("windowClosedMessage");
  if (banner) {
    banner.style.display = transferWindowOpen ? "none" : "block";
  }
}

// ======================================================
// MODULE A: SUPABASE → SHORTNAME
// ======================================================
async function loadShortNameFromSupabase(userId) {
  const { data, error } = await supabase
    .from("Clubs")
    .select("ShortName, Nation")
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) {
    console.error("Error loading club ShortName from Supabase:", error);
    return;
  }

  if (!data) {
    console.warn("No club found for this user; currentUserShort will be null");
    return;
  }

  currentUserShort = data.ShortName;
  currentUserNation = data.Nation ?? null;
  favouriteListingIds = loadListingFavouriteIds(currentUserShort);
}

async function refreshNationFilterButtons() {
  myNationalTeam = await loadMyNation(supabase);
  myClubNation = currentUserNation
    ? await resolveNationFromLabel(supabase, currentUserNation)
    : null;

  const natBtn = document.getElementById("listingsMyNationBtn");
  const clubBtn = document.getElementById("listingsMyClubNationBtn");

  if (natBtn) {
    if (myNationalTeam?.code) {
      natBtn.hidden = false;
      natBtn.innerHTML = `${renderNationFlag(myNationalTeam, "sm")} My National Team (${myNationalTeam.name})`;
    } else {
      natBtn.hidden = true;
    }
  }

  if (clubBtn) {
    if (myClubNation?.name) {
      clubBtn.hidden = false;
      clubBtn.innerHTML = `${renderNationFlag(myClubNation, "sm")} My Club Nation (${myClubNation.name})`;
    } else {
      clubBtn.hidden = true;
    }
  }
}

function applyListingsNationFilter(values, emptyAlert) {
  if (!values?.length) {
    if (emptyAlert) alert(emptyAlert);
    return;
  }
  MULTI_SELECTED.Nation = [...values];
  refreshMultiFilterDisplays();
  savePersistedListingFilters();
  void renderListings();
}

// ======================================================
// MODULE B: LOAD LISTINGS
// ======================================================
async function loadListings() {
  if (listingsLoading) return;
  listingsLoading = true;
  try {
    await loadTransferWindowStatus();
    const nowIso = new Date().toISOString();

    const [openRes, pendingRes, reviewRes] = await Promise.all([
      supabase
        .from("Player_Transfer_Listings")
        .select("*")
        .neq("listing_type", "draft")
        .eq("status", "Active")
        .gt("end_time", nowIso)
        .order("end_time", { ascending: true }),
      supabase
        .from("Player_Transfer_Listings")
        .select("*")
        .neq("listing_type", "draft")
        .eq("status", "Pending Window")
        .order("created_at", { ascending: true }),
      supabase
        .from("Player_Transfer_Listings")
        .select("*")
        .neq("listing_type", "draft")
        .in("status", ["Review", "Seller Review"])
        .order("end_time", { ascending: true }),
    ]);

    if (openRes.error) {
      console.error("Open listings error", openRes.error);
      return;
    }
    if (pendingRes.error) {
      console.error("Pending window listings error", pendingRes.error);
      return;
    }
    if (reviewRes.error) {
      console.error("Review listings error", reviewRes.error);
      return;
    }

    openListings = dedupeOpenListingsByPlayer([
      ...(openRes.data || []),
      ...(pendingRes.data || []),
    ]);
    reviewListings = reviewRes.data || [];
    await loadPreviewInterest(pendingRes.data || []);
    await renderListings();
    updateListingsRefreshNote(`Updated ${new Date().toLocaleTimeString("en-GB")}`);
  } finally {
    listingsLoading = false;
  }
}

async function loadPreviewInterest(pendingRows) {
  previewInterestByListing = new Map();
  const ids = (pendingRows || [])
    .map((row) => row?.id)
    .filter((id) => id != null);
  if (!ids.length) return;

  const { data, error } = await supabase
    .from("listing_preview_interest")
    .select("listing_id, club_short_name, created_at")
    .in("listing_id", ids);
  if (error) {
    console.warn("listing_preview_interest:", error.message || error);
    return;
  }

  const grouped = new Map();
  for (const row of data || []) {
    const id = String(row.listing_id);
    const club = String(row.club_short_name || "").trim().toUpperCase();
    if (!club) continue;
    const list = grouped.get(id) || [];
    list.push({
      club,
      at: row.created_at ? new Date(row.created_at).getTime() : 0,
    });
    grouped.set(id, list);
  }
  for (const [id, list] of grouped) {
    list.sort((a, b) => a.at - b.at || a.club.localeCompare(b.club));
    previewInterestByListing.set(
      id,
      list.map((item) => item.club)
    );
  }
}

function previewInterestHtml(listing) {
  const clubs = previewInterestByListing.get(String(listing.id)) || [];
  const badges = clubs
    .map((short) => {
      const name = fullClubName(short) || short;
      const tip = `${name} declared interest`;
      return `<img class="preview-interest-badge gpsl-has-tip" src="images/club_badges/${encodeURIComponent(
        short
      )}.png" alt="${escapeHtml(short)}" width="18" height="18" loading="lazy" data-gpsl-tip="${escapeAttr(
        tip
      )}" title="${escapeAttr(tip)}" tabindex="0" onerror="this.style.display='none'">`;
    })
    .join("");
  if (!badges) return "";
  return `<span class="preview-interest">${badges}</span>`;
}

function previewInterestButtonHtml(listing) {
  const id = String(listing.id);
  const clubs = previewInterestByListing.get(id) || [];
  const mine = String(currentUserShort || "").trim().toUpperCase();
  const seller = String(listing.seller_club_id || "").trim().toUpperCase();
  if (!mine || mine === seller) {
    return `<span class="locked-msg" title="Auction clock starts when the transfer window opens">Awaiting window</span>`;
  }
  const on = clubs.includes(mine);
  const label = on ? "Interest shown" : "Show interest";
  return `<button type="button" class="preview-interest-btn${
    on ? " is-on" : ""
  }" data-listing-id="${escapeAttr(id)}" aria-pressed="${
    on ? "true" : "false"
  }">${label}</button>`;
}

async function setPreviewInterest(listingId, interested) {
  const { error } = await supabase.rpc("listing_preview_interest_set", {
    p_listing_id: Number(listingId),
    p_interested: !!interested,
  });
  if (error) {
    const msg = String(error.message || "");
    alert(
      /listing_preview_interest_set|schema cache|does not exist/i.test(msg)
        ? "Preview interest is not ready yet. Run listing_preview_interest_20261109.sql in Supabase."
        : msg || "Could not update interest."
    );
    return false;
  }
  const id = String(listingId);
  const mine = String(currentUserShort || "").trim().toUpperCase();
  const current = previewInterestByListing.get(id) || [];
  const next = interested
    ? current.includes(mine)
      ? current
      : [...current, mine]
    : current.filter((club) => club !== mine);
  previewInterestByListing.set(id, next);
  return true;
}

function listingHighBidScore(listing) {
  let score = 0;
  if (listing.current_highest_bid != null && listing.current_highest_bid !== "") {
    score += 100;
  }
  if (listing.current_highest_bidder) score += 50;
  return score;
}

function dedupeOpenListingsByPlayer(listings) {
  const byPlayer = new Map();
  for (const row of listings) {
    const key = String(row.player_id);
    const existing = byPlayer.get(key);
    if (!existing) {
      byPlayer.set(key, row);
      continue;
    }
    const rowScore = listingHighBidScore(row);
    const existingScore = listingHighBidScore(existing);
    if (
      rowScore > existingScore ||
      (rowScore === existingScore &&
        new Date(row.end_time) > new Date(existing.end_time))
    ) {
      byPlayer.set(key, row);
    }
  }
  return [...byPlayer.values()].sort((a, b) => {
    const aPending = a.status === "Pending Window";
    const bPending = b.status === "Pending Window";
    if (aPending !== bPending) return aPending ? 1 : -1;
    const aEnd = a.end_time ? new Date(a.end_time).getTime() : Infinity;
    const bEnd = b.end_time ? new Date(b.end_time).getTime() : Infinity;
    return aEnd - bEnd;
  });
}

function applyHighBidToListing(listing, bid) {
  if (!bid) return listing;
  return {
    ...listing,
    current_highest_bid: bid.bid_amount,
    current_highest_bidder: bid.bidder_club_id,
  };
}

/** When listing columns are null (RLS / legacy accept), derive high bid from bid rows. */
async function hydrateListingHighBids(listings) {
  let result = listings.map((l) => ({ ...l }));

  const needsHydration = result.filter(
    (l) => l.current_highest_bid == null || !l.current_highest_bidder
  );
  if (!needsHydration.length) return result;

  const listingIds = [
    ...new Set(
      needsHydration
        .filter((l) => l.id != null)
        .map((l) => String(l.id))
    ),
  ];

  if (listingIds.length) {
    const { data: bids, error } = await supabase
      .from("Player_Transfer_Bids")
      .select(
        "listing_id, player_id, bid_amount, bidder_club_id, status, is_direct"
      )
      .in("listing_id", listingIds);

    if (!error && bids?.length) {
      const bestByListing = new Map();
      for (const b of bids) {
        const lid = String(b.listing_id);
        const prev = bestByListing.get(lid);
        if (!prev || Number(b.bid_amount) > Number(prev.bid_amount)) {
          bestByListing.set(lid, b);
        }
      }

      result = result.map((l) => {
        if (l.current_highest_bid != null && l.current_highest_bidder) return l;
        return applyHighBidToListing(l, bestByListing.get(String(l.id)));
      });
    }
  }

  const stillMissing = result.filter(
    (l) =>
      (l.current_highest_bid == null || !l.current_highest_bidder) &&
      l.player_id != null &&
      String(l.listing_type || "").toLowerCase() === "direct"
  );

  if (!stillMissing.length) return result;

  const playerIds = [
    ...new Set(stillMissing.map((l) => String(l.player_id))),
  ];

  const { data: playerBids, error: playerBidsErr } = await supabase
    .from("Player_Transfer_Bids")
    .select(
      "listing_id, player_id, bid_amount, bidder_club_id, status, is_direct"
    )
    .in("player_id", playerIds);

  if (playerBidsErr || !playerBids?.length) return result;

  const byPlayer = new Map();
  for (const b of playerBids) {
    const pid = String(b.player_id);
    if (!byPlayer.has(pid)) byPlayer.set(pid, []);
    byPlayer.get(pid).push(b);
  }

  return result.map((l) => {
    if (l.current_highest_bid != null && l.current_highest_bidder) return l;
    if (String(l.listing_type || "").toLowerCase() !== "direct") return l;

    const pid = String(l.player_id);
    const lid = String(l.id);
    const reserve = Number(l.reserve_price) || 0;
    const candidates = (byPlayer.get(pid) || []).filter((b) => {
      if (String(b.listing_id) === lid) return true;
      if (b.listing_id != null) return false;
      if (!b.is_direct) return false;
      const st = String(b.status || "").toLowerCase();
      if (st !== "accepted" && st !== "active") return false;
      return reserve <= 0 || Number(b.bid_amount) === reserve;
    });

    const best = candidates.reduce((max, b) => {
      if (!max || Number(b.bid_amount) > Number(max.bid_amount)) return b;
      return max;
    }, null);

    return applyHighBidToListing(l, best);
  });
}

function allLoadedListings() {
  return [...openListings, ...reviewListings];
}

/** Listing IDs where the current club has placed at least one bid. */
async function loadListingIdsWhereUserBid(listingIds, clubShort) {
  const ids = [...new Set(listingIds.map((id) => String(id)).filter(Boolean))];
  if (!clubShort || !ids.length) return new Set();

  const { data, error } = await supabase
    .from("Player_Transfer_Bids")
    .select("listing_id")
    .eq("bidder_club_id", clubShort)
    .in("listing_id", ids);

  if (error) {
    console.error("loadListingIdsWhereUserBid:", error);
    return new Set();
  }

  const out = new Set();
  for (const row of data || []) {
    if (row.listing_id != null) out.add(String(row.listing_id));
  }
  return out;
}

function highestClubLabel(listing, userBidListingIds) {
  if (!listing.current_highest_bidder) {
    return "- (No bids)";
  }

  const clubName = fullClubName(listing.current_highest_bidder);
  if (!currentUserShort) return clubName;

  if (listing.current_highest_bidder === currentUserShort) {
    return `${clubName} (You're leading)`;
  }

  if (userBidListingIds.has(String(listing.id))) {
    return `${clubName} (Outbid)`;
  }

  return clubName;
}

// ======================================================
// MODULE C: FILTERS + AUTO-REFRESH
// ======================================================
function listingFilterStorageKey() {
  return `${LISTINGS_FILTER_STORAGE_PREFIX}${currentUserShort || "anonymous"}`;
}

function getListingFilterState() {
  return {
    nameQuery: document.getElementById("listingsPlayerSearch")?.value.trim() || "",
    myBidsOnly: document.getElementById("listingsMyBidsOnly")?.checked === true,
    showActive: document.getElementById("filter-active")?.checked !== false,
    showClosed: document.getElementById("filter-closed")?.checked === true,
    refreshIntervalSec: getListingsRefreshIntervalSec(),
    scoutingTargetsOnly,
    myClubListingsOnly,
    multi: {
      Nation: [...MULTI_SELECTED.Nation],
      Position: [...MULTI_SELECTED.Position],
      Playstyle: [...MULTI_SELECTED.Playstyle],
      Stronger_Foot: [...MULTI_SELECTED.Stronger_Foot],
      Weak_Foot_Usage: [...MULTI_SELECTED.Weak_Foot_Usage],
      Weak_Foot_Accuracy: [...MULTI_SELECTED.Weak_Foot_Accuracy],
    },
    ranges: {
      Age: { ...RANGE_ACTIVE.Age },
      Rating: { ...RANGE_ACTIVE.Rating },
      Height: { ...RANGE_ACTIVE.Height },
      listed_price: { ...RANGE_ACTIVE.listed_price },
      contract_wage: { ...RANGE_ACTIVE.contract_wage },
    },
  };
}

function savePersistedListingFilters() {
  try {
    localStorage.setItem(
      listingFilterStorageKey(),
      JSON.stringify(getListingFilterState())
    );
  } catch {
    /* private mode / quota */
  }
}

function restorePersistedListingFilters() {
  let saved = null;
  try {
    const raw = localStorage.getItem(listingFilterStorageKey());
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = null;
  }
  if (!saved || typeof saved !== "object") return;

  const search = document.getElementById("listingsPlayerSearch");
  const myBids = document.getElementById("listingsMyBidsOnly");
  const active = document.getElementById("filter-active");
  const closed = document.getElementById("filter-closed");
  const refreshInterval = document.getElementById("listingsRefreshInterval");

  if (search && typeof saved.nameQuery === "string") search.value = saved.nameQuery;
  if (myBids && currentUserShort && typeof saved.myBidsOnly === "boolean") {
    myBids.checked = saved.myBidsOnly;
  }
  if (active && typeof saved.showActive === "boolean") active.checked = saved.showActive;
  if (closed && typeof saved.showClosed === "boolean") closed.checked = saved.showClosed;
  if (refreshInterval && typeof saved.refreshIntervalSec === "number") {
    refreshInterval.value = String(
      Math.min(
        LISTINGS_REFRESH_MAX_SEC,
        Math.max(LISTINGS_REFRESH_MIN_SEC, Math.round(saved.refreshIntervalSec))
      )
    );
  }
  if (typeof saved.scoutingTargetsOnly === "boolean") {
    scoutingTargetsOnly = saved.scoutingTargetsOnly;
  }
  if (typeof saved.myClubListingsOnly === "boolean") {
    myClubListingsOnly = saved.myClubListingsOnly && Boolean(currentUserShort);
  }
  if (saved.multi && typeof saved.multi === "object") {
    for (const col of MULTI_FILTER_COLS) {
      if (Array.isArray(saved.multi[col])) {
        MULTI_SELECTED[col] = saved.multi[col].map(String);
      }
    }
  }
  if (saved.ranges && typeof saved.ranges === "object") {
    for (const col of RANGE_FILTER_COLS) {
      const r = saved.ranges[col];
      if (r && Number.isFinite(Number(r.min)) && Number.isFinite(Number(r.max))) {
        RANGE_ACTIVE[col] = { min: Number(r.min), max: Number(r.max) };
      }
    }
  }
  syncScoutingTargetsButton();
  syncMyClubListingsButton();
}

function getListingsRefreshIntervalSec() {
  const el = document.getElementById("listingsRefreshInterval");
  const n = Number(el?.value);
  if (!Number.isFinite(n)) return LISTINGS_REFRESH_DEFAULT_SEC;
  return Math.min(
    LISTINGS_REFRESH_MAX_SEC,
    Math.max(LISTINGS_REFRESH_MIN_SEC, Math.round(n))
  );
}

function clampListingsRefreshIntervalInput() {
  const el = document.getElementById("listingsRefreshInterval");
  if (!el) return;
  el.value = String(getListingsRefreshIntervalSec());
}

function formatAutoRefreshLabel(sec) {
  if (sec < 60) return `Auto-refresh every ${sec}s`;
  if (sec === 60) return "Auto-refresh every minute";
  if (sec % 60 === 0) return `Auto-refresh every ${sec / 60} min`;
  return `Auto-refresh every ${sec}s`;
}

function updateListingsRefreshNote(lastUpdatedText) {
  const note = document.getElementById("listingsRefreshNote");
  if (!note) return;
  const base = formatAutoRefreshLabel(getListingsRefreshIntervalSec());
  note.textContent = lastUpdatedText ? `${lastUpdatedText} · ${base}` : base;
}

function stopListingsRefresh() {
  if (listingsRefreshTimer) clearInterval(listingsRefreshTimer);
  listingsRefreshTimer = null;
  listingsRefreshMs = null;
}

function applyListingsRefreshInterval() {
  clampListingsRefreshIntervalInput();
  const ms = getListingsRefreshIntervalSec() * 1000;
  if (listingsRefreshMs === ms && listingsRefreshTimer) {
    updateListingsRefreshNote();
    return;
  }
  stopListingsRefresh();
  listingsRefreshMs = ms;
  listingsRefreshTimer = setInterval(() => {
    void loadListings();
  }, ms);
  updateListingsRefreshNote();
}

function wireListingRefreshButton() {
  document.getElementById("listingsRefreshBtn")?.addEventListener("click", () => {
    void refreshListingsManual();
  });
}

async function refreshListingsManual() {
  if (listingsLoading) return;
  const btn = document.getElementById("listingsRefreshBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Refreshing…";
  }
  try {
    await loadListings();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Refresh now";
    }
  }
}

function wireFilterCheckboxes() {
  document.getElementById("filter-active")?.addEventListener("change", () => {
    savePersistedListingFilters();
    void renderListings();
  });
  document.getElementById("filter-closed")?.addEventListener("change", () => {
    savePersistedListingFilters();
    void renderListings();
  });
}

function wireListingFilters() {
  const search = document.getElementById("listingsPlayerSearch");
  const myBids = document.getElementById("listingsMyBidsOnly");
  const refreshInterval = document.getElementById("listingsRefreshInterval");
  const clearBtn = document.getElementById("listingsClearFilters");
  const scoutBtn = document.getElementById("listingsScoutingTargetsBtn");
  const myClubBtn = document.getElementById("listingsMyClubBtn");
  const myNationBtn = document.getElementById("listingsMyNationBtn");
  const myClubNationBtn = document.getElementById("listingsMyClubNationBtn");

  let searchTimer = null;
  search?.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      savePersistedListingFilters();
      void renderListings();
    }, 200);
  });
  myBids?.addEventListener("change", () => {
    savePersistedListingFilters();
    void renderListings();
  });
  refreshInterval?.addEventListener("change", () => {
    applyListingsRefreshInterval();
    savePersistedListingFilters();
  });
  refreshInterval?.addEventListener("blur", () => {
    applyListingsRefreshInterval();
    savePersistedListingFilters();
  });
  clearBtn?.addEventListener("click", () => {
    if (search) search.value = "";
    if (myBids) myBids.checked = false;
    scoutingTargetsOnly = false;
    myClubListingsOnly = false;
    for (const col of MULTI_FILTER_COLS) MULTI_SELECTED[col] = [];
    resetRangeFiltersToBounds();
    syncScoutingTargetsButton();
    syncMyClubListingsButton();
    refreshMultiFilterDisplays();
    savePersistedListingFilters();
    void renderListings();
  });

  scoutBtn?.addEventListener("click", () => {
    if (!currentUserShort) {
      alert("Link a club to your account to use scouting targets.");
      return;
    }
    if (!isScoutingAvailable() && scoutingTargetMap.size === 0) {
      alert(scoutingSetupHint());
      return;
    }
    scoutingTargetsOnly = !scoutingTargetsOnly;
    syncScoutingTargetsButton();
    savePersistedListingFilters();
    void renderListings();
  });

  myClubBtn?.addEventListener("click", () => {
    if (!currentUserShort) {
      alert("Link a club to your account to use My Club.");
      return;
    }
    myClubListingsOnly = !myClubListingsOnly;
    syncMyClubListingsButton();
    savePersistedListingFilters();
    void renderListings();
  });

  myNationBtn?.addEventListener("click", () => {
    if (!myNationalTeam?.code) return;
    const values = gpdbNationFilterValues(
      myNationalTeam,
      MULTI_OPTIONS.Nation || []
    );
    applyListingsNationFilter(
      values,
      `No listing nations match ${myNationalTeam.name}.`
    );
  });

  myClubNationBtn?.addEventListener("click", () => {
    const label = myClubNation?.name || currentUserNation;
    if (!label) return;
    const values = clubNationFilterValues(label, MULTI_OPTIONS.Nation || []);
    applyListingsNationFilter(
      values,
      `No listing nations match club nation ${label}.`
    );
  });

  if (myBids && !currentUserShort) {
    myBids.disabled = true;
    myBids.title = "Link a club to your account to use this filter";
  }
  if (scoutBtn && !currentUserShort) {
    scoutBtn.disabled = true;
    scoutBtn.title = "Link a club to your account to use this filter";
  }
  syncScoutingTargetsButton();
}

async function loadScoutingTargetsForClub() {
  if (!currentUserShort) {
    scoutingTargetMap = new Map();
    return;
  }
  try {
    scoutingTargetMap = await loadScoutingTargetMap(supabase, currentUserShort);
  } catch (err) {
    console.warn("scouting targets:", err);
    scoutingTargetMap = new Map();
  }
}

function syncScoutingTargetsButton() {
  const btn = document.getElementById("listingsScoutingTargetsBtn");
  if (!btn) return;
  btn.classList.toggle("button-filter-on", scoutingTargetsOnly);
  const n = scoutingTargetMap.size;
  btn.textContent = scoutingTargetsOnly
    ? `★ Scouting targets (${n})`
    : `★ My scouting targets`;
}

function syncMyClubListingsButton() {
  const btn = document.getElementById("listingsMyClubBtn");
  if (!btn) return;
  btn.hidden = !currentUserShort;
  btn.classList.toggle("button-filter-on", myClubListingsOnly);
}

function closeAllMultiFilters() {
  document
    .querySelectorAll("#listingsAdvancedFilters .multi-filter.open")
    .forEach((el) => el.classList.remove("open"));
}

function wireAdvancedListingFilters() {
  if (advancedFiltersWired) return;
  advancedFiltersWired = true;

  document.addEventListener("click", () => closeAllMultiFilters());

  document.querySelectorAll("#listingsAdvancedFilters .multi-filter").forEach((wrapper) => {
    const control = wrapper.querySelector(".multi-filter-control");
    const search = wrapper.querySelector(".multi-filter-search");
    const optionsEl = wrapper.querySelector(".multi-filter-options");

    control?.addEventListener("click", (e) => {
      e.stopPropagation();
      const wasOpen = wrapper.classList.contains("open");
      closeAllMultiFilters();
      if (!wasOpen) {
        wrapper.classList.add("open");
        search?.focus();
        search?.select();
      }
    });

    wrapper.querySelector(".multi-filter-panel")?.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    search?.addEventListener("input", () => {
      const col = wrapper.dataset.col;
      renderMultiFilterOptions(col, search.value);
    });

    optionsEl?.addEventListener("change", (e) => {
      const input = e.target;
      if (!(input instanceof HTMLInputElement) || input.type !== "checkbox") return;
      const col = wrapper.dataset.col;
      const val = input.value;
      const set = new Set(MULTI_SELECTED[col] || []);
      if (input.checked) set.add(val);
      else set.delete(val);
      MULTI_SELECTED[col] = [...set];
      updateMultiFilterDisplay(col);
      savePersistedListingFilters();
      void renderListings();
    });
  });

  for (const col of RANGE_FILTER_COLS) {
    const minEl = document.getElementById(`listingsRange-${col}-min`);
    const maxEl = document.getElementById(`listingsRange-${col}-max`);
    if (!minEl || !maxEl) continue;

    const onInput = () => {
      let lo = Number(minEl.value);
      let hi = Number(maxEl.value);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return;
      if (document.activeElement === minEl && lo > hi) {
        hi = lo;
        maxEl.value = String(hi);
      } else if (document.activeElement === maxEl && hi < lo) {
        lo = hi;
        minEl.value = String(lo);
      }
      RANGE_ACTIVE[col] = { min: lo, max: hi };
      updateRangeReadout(col);
      updateRangeTrack(col);
      savePersistedListingFilters();
      void renderListings();
    };

    minEl.addEventListener("input", onInput);
    maxEl.addEventListener("input", onInput);
  }

  installRangeSteppers({
    root: document.getElementById("listingsAdvancedFilters") || document,
    cols: ["Age", "Rating", "Height", "listed_price"],
  });
}

function sortMultiOptions(col, values) {
  const uniq = [...new Set(values.filter(Boolean).map(String))];
  if (col === "Position") {
    return uniq.sort((a, b) => {
      const ai = POSITION_ORDER.indexOf(a);
      const bi = POSITION_ORDER.indexOf(b);
      if (ai === -1 && bi === -1) return a.localeCompare(b);
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });
  }
  return uniq.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

function renderMultiFilterOptions(col, searchText = "") {
  const wrapper = document.querySelector(
    `#listingsAdvancedFilters .multi-filter[data-col="${col}"]`
  );
  const optionsEl = wrapper?.querySelector(".multi-filter-options");
  if (!optionsEl) return;

  const q = String(searchText || "").trim().toLowerCase();
  const opts = MULTI_OPTIONS[col] || [];
  const filtered = q
    ? opts.filter((o) => o.label.toLowerCase().includes(q))
    : opts;
  const selected = new Set(MULTI_SELECTED[col] || []);

  if (!filtered.length) {
    optionsEl.innerHTML = `<div class="multi-filter-empty">No options</div>`;
    return;
  }

  optionsEl.innerHTML = filtered
    .map(
      (o) => `
      <label class="multi-filter-option">
        <input type="checkbox" value="${escapeAttr(o.value)}" ${
          selected.has(o.value) ? "checked" : ""
        }>
        <span>${escapeHtml(o.label)}</span>
      </label>`
    )
    .join("");
}

function updateMultiFilterDisplay(col) {
  const wrapper = document.querySelector(
    `#listingsAdvancedFilters .multi-filter[data-col="${col}"]`
  );
  const control = wrapper?.querySelector(".multi-filter-control");
  if (!control) return;
  const selected = MULTI_SELECTED[col] || [];
  if (!selected.length) {
    control.textContent = "All";
    return;
  }
  if (selected.length <= 2) {
    control.textContent = selected.join(", ");
    return;
  }
  control.textContent = `${selected.length} selected`;
}

function refreshMultiFilterDisplays() {
  for (const col of MULTI_FILTER_COLS) {
    renderMultiFilterOptions(
      col,
      document.querySelector(
        `#listingsAdvancedFilters .multi-filter[data-col="${col}"] .multi-filter-search`
      )?.value || ""
    );
    updateMultiFilterDisplay(col);
  }
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

function formatMoneyCompact(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) {
    const m = v / 1_000_000;
    return `₿${m % 1 === 0 ? m.toFixed(0) : m.toFixed(1)}m`;
  }
  if (v >= 1_000) return `₿${Math.round(v / 1000)}k`;
  return formatMoney(v);
}

function updateRangeReadout(col) {
  const el = document.getElementById(`listingsRange-${col}`);
  const bounds = RANGE_BOUNDS[col];
  const active = RANGE_ACTIVE[col];
  if (!el || !bounds || !active) {
    if (el) el.textContent = "(—)";
    return;
  }
  const fmt =
    col === "listed_price" || col === "contract_wage"
      ? formatMoneyCompact
      : (n) => String(n);
  el.textContent = `(${fmt(active.min)} – ${fmt(active.max)})`;
}

function updateRangeTrack(col) {
  const sliders = document.getElementById(`listingsSliders-${col}`);
  const bounds = RANGE_BOUNDS[col];
  const active = RANGE_ACTIVE[col];
  if (!sliders || !bounds || !active) return;
  const span = bounds.max - bounds.min;
  const pct = (v) => (span <= 0 ? 0 : ((v - bounds.min) / span) * 100);
  sliders.style.setProperty("--range-min", `${pct(active.min)}%`);
  sliders.style.setProperty("--range-max", `${pct(active.max)}%`);
}

function syncRangeInputs(col) {
  const bounds = RANGE_BOUNDS[col];
  const active = RANGE_ACTIVE[col];
  const minEl = document.getElementById(`listingsRange-${col}-min`);
  const maxEl = document.getElementById(`listingsRange-${col}-max`);
  if (!bounds || !minEl || !maxEl) return;

  const step =
    col === "listed_price"
      ? RANGE_STEP_MONEY
      : col === "contract_wage"
        ? Math.max(1, Math.round((bounds.max - bounds.min) / 100) || 1)
        : 1;

  minEl.min = String(bounds.min);
  minEl.max = String(bounds.max);
  maxEl.min = String(bounds.min);
  maxEl.max = String(bounds.max);
  minEl.step = String(step);
  maxEl.step = String(step);

  let lo = Math.max(bounds.min, Math.min(bounds.max, active.min));
  let hi = Math.max(bounds.min, Math.min(bounds.max, active.max));
  if (lo > hi) [lo, hi] = [hi, lo];
  RANGE_ACTIVE[col] = { min: lo, max: hi };

  minEl.value = String(lo);
  maxEl.value = String(hi);
  minEl.disabled = bounds.max <= bounds.min;
  maxEl.disabled = bounds.max <= bounds.min;
  updateRangeReadout(col);
  updateRangeTrack(col);
}

function resetRangeFiltersToBounds() {
  for (const col of RANGE_FILTER_COLS) {
    const bounds = RANGE_BOUNDS[col];
    if (!bounds) {
      RANGE_ACTIVE[col] = { min: 0, max: 0 };
      continue;
    }
    RANGE_ACTIVE[col] = { min: bounds.min, max: bounds.max };
    syncRangeInputs(col);
  }
}

function isRangeNarrowed(col) {
  const bounds = RANGE_BOUNDS[col];
  const active = RANGE_ACTIVE[col];
  if (!bounds || !active) return false;
  return active.min > bounds.min || active.max < bounds.max;
}

function rebuildAdvancedFiltersFromData(listings, playerMap) {
  const nations = [];
  const positions = [];
  const playstyles = [];
  const strongerFeet = [];
  const weakUsage = [];
  const weakAcc = [];
  const ages = [];
  const ratings = [];
  const heights = [];
  const prices = [];
  const wages = [];

  for (const listing of listings) {
    const player = playerMap.get(String(listing.player_id));
    if (player?.Nation) nations.push(String(player.Nation));
    if (player?.Position) positions.push(String(player.Position));
    if (player?.Playstyle) playstyles.push(String(player.Playstyle));
    if (player?.Stronger_Foot) strongerFeet.push(String(player.Stronger_Foot));
    if (player?.Weak_Foot_Usage) weakUsage.push(String(player.Weak_Foot_Usage));
    if (player?.Weak_Foot_Accuracy) {
      weakAcc.push(String(player.Weak_Foot_Accuracy));
    }
    const age = Number(player?.Age);
    if (Number.isFinite(age)) ages.push(age);
    const rating = Number(player?.Rating);
    if (Number.isFinite(rating)) ratings.push(rating);
    const height = Number(player?.Height);
    if (Number.isFinite(height)) heights.push(height);
    const price = Number(listing.market_value);
    if (Number.isFinite(price) && price >= 0) prices.push(price);
    const wage = Number(player?.contract_wage);
    if (Number.isFinite(wage) && wage >= 0) wages.push(wage);
  }

  MULTI_OPTIONS.Nation = sortMultiOptions("Nation", nations).map((v) => ({
    value: v,
    label: v,
  }));
  MULTI_OPTIONS.Position = sortMultiOptions("Position", positions).map((v) => ({
    value: v,
    label: v,
  }));
  MULTI_OPTIONS.Playstyle = sortMultiOptions("Playstyle", playstyles).map((v) => ({
    value: v,
    label: v,
  }));
  MULTI_OPTIONS.Stronger_Foot = sortMultiOptions(
    "Stronger_Foot",
    strongerFeet
  ).map((v) => ({ value: v, label: v }));
  MULTI_OPTIONS.Weak_Foot_Usage = sortMultiOptions(
    "Weak_Foot_Usage",
    weakUsage
  ).map((v) => ({ value: v, label: v }));
  MULTI_OPTIONS.Weak_Foot_Accuracy = sortMultiOptions(
    "Weak_Foot_Accuracy",
    weakAcc
  ).map((v) => ({ value: v, label: v }));

  for (const col of MULTI_FILTER_COLS) {
    const allowed = new Set(MULTI_OPTIONS[col].map((o) => o.value));
    MULTI_SELECTED[col] = (MULTI_SELECTED[col] || []).filter((v) => allowed.has(v));
  }

  const setBound = (col, values, fallbackMin, fallbackMax) => {
    const b = values.length
      ? { min: Math.min(...values), max: Math.max(...values) }
      : { min: fallbackMin, max: fallbackMax };
    if (b.max < b.min) b.max = b.min;

    const prevBounds = RANGE_BOUNDS[col];
    const prev = RANGE_ACTIVE[col];
    const prevWasFull =
      !prevBounds ||
      !prev ||
      (prev.min === prevBounds.min && prev.max === prevBounds.max) ||
      (prev.min === 0 && prev.max === 0 && !prevBounds);

    RANGE_BOUNDS[col] = b;

    if (prevWasFull) {
      RANGE_ACTIVE[col] = { min: b.min, max: b.max };
    } else {
      let lo = Math.max(b.min, Math.min(b.max, prev.min));
      let hi = Math.max(b.min, Math.min(b.max, prev.max));
      if (lo > hi) [lo, hi] = [b.min, b.max];
      RANGE_ACTIVE[col] = { min: lo, max: hi };
    }
    syncRangeInputs(col);
  };

  setBound("Age", ages, 15, 45);
  setBound("Rating", ratings, 40, 99);
  setBound("Height", heights, 150, 210);
  setBound("listed_price", prices, 0, 1_000_000);
  setBound("contract_wage", wages, 0, 1_000_000);

  refreshMultiFilterDisplays();
}

function listingPassesAdvancedFilters(listing, player) {
  if (scoutingTargetsOnly) {
    if (!scoutingTargetMap.has(String(listing.player_id))) return false;
  }

  for (const col of MULTI_FILTER_COLS) {
    const selected = MULTI_SELECTED[col] || [];
    if (!selected.length) continue;
    const val = String(player?.[col] ?? "");
    if (!selected.includes(val)) return false;
  }

  if (isRangeNarrowed("Age")) {
    const age = Number(player?.Age);
    if (!Number.isFinite(age)) return false;
    if (age < RANGE_ACTIVE.Age.min || age > RANGE_ACTIVE.Age.max) return false;
  }

  if (isRangeNarrowed("Rating")) {
    const rating = Number(player?.Rating);
    if (!Number.isFinite(rating)) return false;
    if (rating < RANGE_ACTIVE.Rating.min || rating > RANGE_ACTIVE.Rating.max) {
      return false;
    }
  }

  if (isRangeNarrowed("Height")) {
    const height = Number(player?.Height);
    if (!Number.isFinite(height)) return false;
    if (height < RANGE_ACTIVE.Height.min || height > RANGE_ACTIVE.Height.max) {
      return false;
    }
  }

  if (isRangeNarrowed("listed_price")) {
    const price = Number(listing.market_value);
    if (!Number.isFinite(price)) return false;
    if (
      price < RANGE_ACTIVE.listed_price.min ||
      price > RANGE_ACTIVE.listed_price.max
    ) {
      return false;
    }
  }

  if (isRangeNarrowed("contract_wage")) {
    const wage = Number(player?.contract_wage);
    if (!Number.isFinite(wage)) return false;
    if (
      wage < RANGE_ACTIVE.contract_wage.min ||
      wage > RANGE_ACTIVE.contract_wage.max
    ) {
      return false;
    }
  }

  return true;
}

function advancedFiltersActive() {
  if (scoutingTargetsOnly) return true;
  if (myClubListingsOnly) return true;
  for (const col of MULTI_FILTER_COLS) {
    if ((MULTI_SELECTED[col] || []).length) return true;
  }
  for (const col of RANGE_FILTER_COLS) {
    if (isRangeNarrowed(col)) return true;
  }
  return false;
}

function updateListingsFilterSummary(shown, total) {
  const el = document.getElementById("listingsFilterSummary");
  if (!el) return;
  const { nameQuery, myBidsOnly, myClubListingsOnly: myClubOnly } =
    getListingFilterState();
  const active = nameQuery || myBidsOnly || myClubOnly || advancedFiltersActive();
  if (!active || total === 0) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent =
    shown === total
      ? `Showing all ${total} listing${total === 1 ? "" : "s"} (filtered)`
      : `Showing ${shown} of ${total} listing${total === 1 ? "" : "s"}`;
}

// ======================================================
// MODULE D: RENDER LISTINGS TABLE
// ======================================================
let listingLinkScrolled = false;

function focusLinkedListing() {
  if (listingLinkScrolled) return;
  const id = new URLSearchParams(window.location.search).get("listing");
  if (!id) return;
  const row = document.querySelector(
    `#listings-body tr[data-listing-id="${CSS.escape(id)}"]`
  );
  if (!row) return;
  listingLinkScrolled = true;
  row.classList.add("listing-row-linked");
  row.scrollIntoView({ block: "center" });
}

async function renderListings() {
  const gen = ++renderGeneration;
  const tbody = document.getElementById("listings-body");
  tbody.innerHTML = "";

  const showActive = document.getElementById("filter-active").checked;
  const showClosed = document.getElementById("filter-closed").checked;

  const rows = [];
  if (showActive) rows.push(...openListings);
  if (showClosed) rows.push(...reviewListings);

  if (rows.length === 0) {
    updateListingsFilterSummary(0, 0);
    const tr = document.createElement("tr");
    tr.innerHTML =
      `<td colspan="16" style="text-align:center;color:#888;">No listings to show.</td>`;
    tbody.appendChild(tr);
    reinjectWalkDemoListingIfNeeded();
    return;
  }

  const hydratedRows = await hydrateListingHighBids(rows);
  if (gen !== renderGeneration) return;

  const sortedRows = sortListingsFavouritesFirst(
    hydratedRows,
    favouriteListingIds
  );

  const playerIds = [...new Set(sortedRows.map((l) => String(l.player_id)))];
  const listingIds = sortedRows.map((l) => l.id).filter((id) => id != null);

  const [playerMap, userBidListingIds, injuryMap, fitnessResult] =
    await Promise.all([
      fetchPlayersMap(playerIds),
      loadListingIdsWhereUserBid(listingIds, currentUserShort),
      loadActiveInjuriesForPlayers(supabase, playerIds),
      loadMatchFitnessForPlayers(supabase, playerIds),
    ]);
  if (gen !== renderGeneration) return;
  listingsInjuryByPlayer = injuryMap;
  listingsFitnessByPlayer = fitnessResult.byPlayer;

  const { nameQuery, myBidsOnly } = getListingFilterState();
  rebuildAdvancedFiltersFromData(sortedRows, playerMap);

  let filteredRows = sortedRows;
  if (nameQuery) {
    filteredRows = filteredRows.filter((listing) => {
      const name = playerMap.get(String(listing.player_id))?.Name || "";
      return textMatchesSearch(name, nameQuery);
    });
  }
  if (myBidsOnly && currentUserShort) {
    filteredRows = filteredRows.filter((listing) =>
      userBidListingIds.has(String(listing.id))
    );
  }
  if (myClubListingsOnly && currentUserShort) {
    filteredRows = filteredRows.filter(
      (listing) => listing.seller_club_id === currentUserShort
    );
  }
  filteredRows = filteredRows.filter((listing) =>
    listingPassesAdvancedFilters(
      listing,
      playerMap.get(String(listing.player_id))
    )
  );

  updateListingsFilterSummary(filteredRows.length, sortedRows.length);

  if (filteredRows.length === 0) {
    const tr = document.createElement("tr");
    tr.innerHTML =
      `<td colspan="16" style="text-align:center;color:#888;">No listings match these filters.</td>`;
    tbody.appendChild(tr);
    reinjectWalkDemoListingIfNeeded();
    return;
  }

  const now = new Date();

  for (const listing of filteredRows) {
    const player = playerMap.get(String(listing.player_id));

    const extendedLabel = listing.was_extended
      ? ` <span style="color:#d9534f;font-weight:bold;">(Extended)</span>`
      : "";

    const tr = document.createElement("tr");
    tr.dataset.listingId = String(listing.id);

    if (listing.current_highest_bidder === currentUserShort) {
      tr.classList.add("leading-row");
    }

    const injury = injuryMap.get(String(listing.player_id));
    if (injury) {
      const injuredOut =
        (Number(injury.matches_out_remaining) || 0) > 0 ||
        injury.phase === "out";
      tr.classList.add(
        injuredOut ? "listing-row-injured" : "listing-row-recovery"
      );
    }

    const highestClubText = highestClubLabel(listing, userBidListingIds);

    const clubUrl = clubPageHref(listing.seller_club_id);
    const clubLabel = fullClubName(listing.seller_club_id);
    const playerName = player?.Name || "Unknown";
    const injuryMarker = formatListingInjuryMarkerHtml(injury);
    const fitnessMarker = formatListingMatchFitnessHtml(
      listingsFitnessByPlayer.get(String(listing.player_id)),
      injury
    );

    const isPendingWindow = listing.status === "Pending Window";
    const end = listing.end_time ? new Date(listing.end_time) : null;
    const isOpen =
      !isPendingWindow &&
      listing.status === "Active" &&
      end &&
      end > now;
    const canBid =
      isOpen &&
      transferWindowOpen &&
      listing.seller_club_id !== currentUserShort &&
      !!currentUserShort;
    const bidCellHtml = canBid
      ? `<button type="button" class="make-offer-btn" data-id="${listing.id}">Make Offer</button>`
      : isPendingWindow
        ? previewInterestButtonHtml(listing)
        : isOpen &&
            listing.seller_club_id !== currentUserShort &&
            !!currentUserShort &&
            !transferWindowOpen
          ? `<span class="locked-msg" title="Bidding opens with the transfer window (June–August and January)">Window closed</span>`
          : currentUserShort && listing.seller_club_id === currentUserShort
            ? `<button type="button" class="history-btn" data-id="${listing.id}">History</button>`
            : "-";

    const isFav = favouriteListingIds.has(String(listing.id));

    tr.innerHTML = `
      <td class="fav-cell">
        <button type="button"
                class="listing-fav-btn${isFav ? " fav-on" : ""}"
                data-listing-id="${listing.id}"
                title="${favouriteButtonLabel(isFav)}"
                aria-label="${favouriteButtonLabel(isFav)}">${favouriteStarChar(isFav)}</button>
      </td>
      <td>
        <a href="${clubUrl}" class="gpsl-link club-link">${clubLabel}</a>
      </td>

      <td>
        ${playerThumbLinkHtml(listing.player_id, {
          className: "listing-thumb",
          alt: playerName,
          linkClass: "gpsl-link listing-thumb-link pesdb-link",
        })}
      </td>

      <td>
        ${playerNameLinkHtml(listing.player_id, playerName)}${
          isPendingWindow ? previewInterestHtml(listing) : ""
        }${injuryMarker}${fitnessMarker}
      </td>
      <td>${player?.Position || "-"}</td>
      <td>${player?.Playstyle || "-"}</td>
      <td>${player?.Rating || "-"}</td>
      <td class="money-cell">${formatMoney(listing.market_value)}</td>
      ${listingWageCellsHtml(player, listing.seller_club_id, listing.market_value)}
      <td class="money-cell">${formatMoney(listing.reserve_price)}</td>
      <td>${
        (listing.status === "Review" || listing.status === "Seller Review") &&
        listing.seller_club_id === currentUserShort
          ? `<a href="transfer_center.html#seller-review" class="gpsl-link">Below reserve — decide in Transfer Centre</a>${extendedLabel}`
          : isPendingWindow
            ? `Awaiting window`
            : `${listing.status} ${extendedLabel}`
      }</td>
      <td class="countdown-cell">${
        isPendingWindow
          ? `<span class="locked-msg" title="Starts when the transfer window opens">—</span>`
          : formatTimeRemainingHtml(listing.end_time)
      }${
        isOpen && listing.end_time
          ? `<button type="button" class="listing-cal-btn" data-cal-listing="${listing.id}" title="Add listing end to your calendar (local time)">Calendar</button>`
          : ""
      }</td>
      <td class="money-cell">${
        listing.current_highest_bid != null && listing.current_highest_bid !== ""
          ? `<button type="button" class="high-bid-link" data-id="${listing.id}" title="View bid history">${formatMoney(listing.current_highest_bid)}</button>`
          : formatMoney(listing.current_highest_bid)
      }</td>
      <td>${highestClubText}</td>
      <td>
        ${bidCellHtml}
      </td>
    `;

    tr.querySelectorAll(".pesdb-link, .club-link").forEach((link) => {
      link.addEventListener("click", (e) => e.stopPropagation());
    });

    tr.querySelectorAll(".preview-interest-btn").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const on = btn.getAttribute("aria-pressed") === "true";
        const ok = await setPreviewInterest(btn.dataset.listingId, !on);
        if (ok) void renderListings();
      });
    });

    const favBtn = tr.querySelector(".listing-fav-btn");
    if (favBtn) {
      favBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!currentUserShort) return;
        toggleListingFavourite(currentUserShort, favBtn.dataset.listingId);
        favouriteListingIds = loadListingFavouriteIds(currentUserShort);
        void renderListings();
      });
    }

    tbody.appendChild(tr);
  }

  focusLinkedListing();
  reinjectWalkDemoListingIfNeeded();

  if (gen !== renderGeneration) return;

  tbody.querySelectorAll(".listing-cal-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.calListing;
      const listing = allLoadedListings().find(
        (l) => String(l.id) === String(id)
      );
      if (!listing?.end_time) return;
      const player = playerMap.get(String(listing.player_id));
      const playerName = player?.Name || "Player";
      const ev = transferListingEndEvent({
        id: listing.id,
        playerName,
        endAt: listing.end_time,
      });
      if (!ev) return;
      const safeName = String(playerName)
        .replace(/[\\/:*?"<>|]+/g, "")
        .replace(/\s+/g, " ")
        .trim();
      downloadIcs(
        `Transfer - ${safeName || "Player"}.ics`,
        [ev]
      );
    });
  });

  tbody.querySelectorAll(".high-bid-link, .history-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const listing = allLoadedListings().find(
        (l) => String(l.id) === String(btn.dataset.id)
      );
      if (!listing) return;
      const player = await fetchPlayerByID(listing.player_id);
      openBidModal(listing, player);
    });
  });

  tbody.querySelectorAll(".make-offer-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const listing = allLoadedListings().find(
        (l) => String(l.id) === String(id)
      );
      if (!listing) return;

      const nowClick = new Date();
      const endClick = new Date(listing.end_time);

      if (listing.seller_club_id === currentUserShort) {
        alert("You already own this player. You cannot bid on your own listing.");
        return;
      }

      if (listing.status === "Pending Window") {
        alert(
          "This listing is waiting for the transfer window — the auction clock starts when it opens."
        );
        return;
      }

      if (
        listing.status !== "Active" ||
        !listing.end_time ||
        endClick <= nowClick
      ) {
        alert("This listing is no longer open for bidding.");
        return;
      }

      const player = await fetchPlayerByID(listing.player_id);
      openBidModal(listing, player);
    });
  });
}

// ======================================================
// MODULE B: FETCH PLAYER
// ======================================================
async function fetchPlayersMap(playerIds) {
  const map = new Map();
  if (!playerIds.length) return map;

  const numericIds = playerIds
    .map((id) => Number(id))
    .filter((n) => Number.isFinite(n));

  let { data, error } = await supabase
    .from("Players")
    .select(LISTINGS_PLAYER_COLUMNS)
    .in("Konami_ID", numericIds);

  if (error && isMissingPhysicalColumnError(error)) {
    console.warn(
      "Player market: Height/foot columns not selectable yet — listings still load; physical filters stay empty until schema is ready.",
      error
    );
    ({ data, error } = await supabase
      .from("Players")
      .select(LISTINGS_PLAYER_COLUMNS_LEGACY)
      .in("Konami_ID", numericIds));
  }

  if (error) {
    console.error("Player batch lookup failed", error);
    return map;
  }

  for (const p of data || []) {
    map.set(String(p.Konami_ID), p);
  }
  return map;
}

async function fetchPlayerByID(kid) {
  let { data, error } = await supabase
    .from("Players")
    .select(LISTINGS_PLAYER_COLUMNS)
    .eq("Konami_ID", kid)
    .single();

  if (error && isMissingPhysicalColumnError(error)) {
    ({ data, error } = await supabase
      .from("Players")
      .select(LISTINGS_PLAYER_COLUMNS_LEGACY)
      .eq("Konami_ID", kid)
      .single());
  }

  if (error) {
    console.error("Player lookup failed", error);
    return null;
  }

  return data;
}

// ======================================================
// MODULE E: OPEN BID MODAL
// ======================================================
function viewerCanBid(listing) {
  if (!currentUserShort || !listing) return false;
  if (listing.seller_club_id === currentUserShort) return false;
  if (!transferWindowOpen || listing.status !== "Active" || !listing.end_time) return false;
  return new Date(listing.end_time) > new Date();
}

async function loadPlayerBidHistory(listingId) {
  const body = document.getElementById("bid-history-body");
  if (!body) return;
  body.innerHTML = `<tr><td colspan="3">Loading…</td></tr>`;

  const { data, error } = await supabase
    .from("Player_Transfer_Bids")
    .select("bid_id, bidder_club_id, bid_amount, bid_time, status")
    .eq("listing_id", listingId)
    .order("bid_time", { ascending: false });

  if (error) {
    console.error("Bid history", error);
    body.innerHTML = `<tr><td colspan="3">Could not load bid history.</td></tr>`;
    return;
  }

  const rows = [...(data || [])].sort((a, b) => {
    const t = new Date(b.bid_time).getTime() - new Date(a.bid_time).getTime();
    if (t) return t;
    const amt = Number(b.bid_amount || 0) - Number(a.bid_amount || 0);
    if (amt) return amt;
    return Number(b.bid_id || 0) - Number(a.bid_id || 0);
  });

  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="3">No bids yet.</td></tr>`;
    return;
  }

  body.innerHTML = rows
    .map((b) => {
      const club = fullClubName(b.bidder_club_id) || b.bidder_club_id || "—";
      const you =
        currentUserShort && b.bidder_club_id === currentUserShort ? " (you)" : "";
      const when = b.bid_time
        ? new Date(b.bid_time).toLocaleString("en-GB", { timeZone: "Europe/London" })
        : "—";
      const status = String(b.status || "active").toLowerCase();
      const note =
        status && status !== "active"
          ? ` <span class="muted">(${escapeHtml(status)})</span>`
          : "";
      return `<tr>
        <td>${escapeHtml(club)}${you}${note}</td>
        <td>${formatMoney(b.bid_amount)}</td>
        <td>${escapeHtml(when)}</td>
      </tr>`;
    })
    .join("");
}

async function openBidModal(listing, player, opts = {}) {
  if (opts.placeBid === true && !viewerCanBid(listing)) {
    if (listing.seller_club_id === currentUserShort) {
      alert("You already own this player. You cannot bid on your own listing.");
      return;
    }

    if (listing.status === "Pending Window") {
      alert(
        "This listing is waiting for the transfer window — the auction clock starts when it opens."
      );
      return;
    }

    if (!transferWindowOpen) {
      alert(
        "Transfer window is closed — bidding opens in June–August and January."
      );
      return;
    }

    alert("This listing has expired or is no longer open for bidding.");
    return;
  }

  const showForm = viewerCanBid(listing);

  selectedListing = listing;
  selectedBidPlayer = player ?? null;

  const konamiId = String(listing.player_id);
  const pesdbUrl = pesdbPlayerUrl(konamiId);
  const imgEl = document.getElementById("bid-modal-player-img");
  const pesdbLink = document.getElementById("bid-player-pesdb-link");
  const nameEl = document.getElementById("bid-player-name");

  imgEl.src = pesdbPlayerCardUrl(konamiId);
  imgEl.onerror = () => {
    imgEl.src = PESDB_FALLBACK_CARD_IMG;
  };
  pesdbLink.href = pesdbUrl;

  const playerName = player?.Name || "Unknown";
  if (nameEl) {
    const injury = listingsInjuryByPlayer.get(konamiId);
    const injuryMarker = formatListingInjuryMarkerHtml(injury);
    const fitnessMarker = formatListingMatchFitnessHtml(
      listingsFitnessByPlayer.get(konamiId),
      injury
    );
    nameEl.innerHTML = `${playerNameLinkHtml(konamiId, playerName)}${injuryMarker}${fitnessMarker}`;
  }
  document.getElementById("bid-player-position").textContent =
    player?.Position || "-";
  document.getElementById("bid-player-playstyle").textContent =
    player?.Playstyle || "-";
  document.getElementById("bid-player-rating").textContent =
    player?.Rating || "-";

  const clubUrl = clubPageHref(listing.seller_club_id);
  const clubLink = document.getElementById("bid-selling-club-link");
  clubLink.href = clubUrl;
  document.getElementById("bid-selling-club").textContent = fullClubName(
    listing.seller_club_id
  );
  document.getElementById("bid-market-value").textContent = formatMoney(
    listing.market_value
  );
  const wages = listingWageFacts(player, listing.seller_club_id, listing.market_value);
  const currentWageEl = document.getElementById("bid-current-wage");
  const defaultWageEl = document.getElementById("bid-default-wage");
  if (currentWageEl) currentWageEl.textContent = listingCurrentWageText(wages);
  if (defaultWageEl) defaultWageEl.textContent = listingDefaultWageText(wages);
  document.getElementById("bid-reserve-price").textContent = formatMoney(
    listing.reserve_price
  );
  document.getElementById("bid-status").textContent = listing.status;
  document.getElementById("bid-time-remaining").innerHTML =
    formatTimeRemainingHtml(listing.end_time);

  document.getElementById("bid-highest-bid").textContent = formatMoney(
    listing.current_highest_bid
  );
  document.getElementById("bid-highest-club").textContent =
    fullClubName(listing.current_highest_bidder) || "-";

  const inputSection = document.getElementById("bid-input-section");
  if (inputSection) inputSection.hidden = !showForm;

  const input = document.getElementById("bid-amount");
  if (showForm && input) {
    input.value = "";
    document.getElementById("bid-error").textContent = "";

    const minBid = listingMinimumBid(listing);
    let warningText = `⚠️ ${listingBidWarningText(listing)}`;
    const squadLines = await squadRulesBidWarningLines(
      supabase,
      currentUserShort,
      currentUserNation,
      player
    );
    if (squadLines.length) {
      warningText += `\n\n⚠️ ${squadLines.join("\n\n⚠️ ")}`;
    }
    document.getElementById("bid-warning").textContent = warningText;

    input.placeholder = `Minimum bid: ${formatMoney(minBid)}`;
    document.getElementById("place-bid-btn").disabled = true;
    input.oninput = validateBidInput;
    input.focus();
    input.select();
  }

  document.getElementById("bid-modal").style.display = "block";
  await loadPlayerBidHistory(listing.id);
}

// ======================================================
// MODULE E: LIVE VALIDATION
// ======================================================
function validateBidInput() {
  const input = document.getElementById("bid-amount");
  const errorBox = document.getElementById("bid-error");
  const button = document.getElementById("place-bid-btn");

  const bidAmount = parseMoneyInput(input.value);

  if (input.value !== "") {
    input.value = bidAmount.toLocaleString("en-GB");
  }

  const minBid = listingMinimumBid(selectedListing);

  if (!bidAmount || bidAmount < minBid) {
    input.style.border = "2px solid red";
    errorBox.textContent = `Minimum allowed bid is ${formatMoney(minBid)}`;
    button.disabled = true;
    return;
  }

  input.style.border = "2px solid #4CAF50";
  errorBox.textContent = "";
  button.disabled = false;
}

// ======================================================
// MODULE E: MODAL CONTROLS
// ======================================================
function wireModalControls() {
  const modal = document.getElementById("bid-modal");
  const closeBtn = document.getElementById("bid-modal-close");

  closeBtn.onclick = () => {
    modal.style.display = "none";
    selectedListing = null;
  };

  window.onclick = function (event) {
    if (event.target === modal) {
      modal.style.display = "none";
      selectedListing = null;
    }
  };

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      modal.style.display = "none";
      selectedListing = null;
    }
  });
}

// ======================================================
// ⭐ UNIVERSAL BID ADJUSTMENT FUNCTION
// ======================================================
function adjustBid(amount) {
  const input = document.getElementById("bid-amount");
  let current = parseMoneyInput(input.value);

  current += amount;

  if (current < 0) current = 0;

  const minBid = listingMinimumBid(selectedListing);

  if (current < minBid) current = minBid;

  input.value = current.toLocaleString("en-GB");
  validateBidInput();
}

// ======================================================
// ⭐ INCREMENT & DECREMENT BUTTONS (FIXED IDS)
// ======================================================
function wireIncrementButtons() {
  const btns = [
    ["inc-500k-bid", 500000],
    ["inc-1m-bid", 1000000],
    ["inc-5m-bid", 5000000],
    ["dec-500k-bid", -500000],
    ["dec-1m-bid", -1000000],
    ["dec-5m-bid", -5000000],
  ];

  btns.forEach(([id, amount]) => {
    const el = document.getElementById(id);
    if (el) {
      el.onclick = () => adjustBid(amount);
    }
  });
}

// ======================================================
// ⭐ QUICK BID BUTTON
// ======================================================
function wireQuickBidButton() {
  document.getElementById("quick-bid-btn").onclick = () => {
    if (!selectedListing) return;

    const input = document.getElementById("bid-amount");
    input.value = listingMinimumBid(selectedListing).toLocaleString("en-GB");
    validateBidInput();
  };
}

// ======================================================
// MODULE F: PLACE BID BUTTON
// ======================================================
function wirePlaceBidButton() {
  document.getElementById("place-bid-btn").onclick = placeBid;
}

// ======================================================
// MODULE F: PLACE BID
// ======================================================
async function placeBid() {
  const errorBox = document.getElementById("bid-error");
  errorBox.textContent = "";

  if (!selectedListing) {
    errorBox.textContent = "No listing selected.";
    return;
  }

  if (!currentUserShort) {
    errorBox.textContent = "Your club identity could not be determined.";
    return;
  }

  await loadTransferWindowStatus();
  if (!transferWindowOpen) {
    errorBox.textContent =
      "Transfer window is closed — bidding opens in June–August and January.";
    return;
  }

  const rawInput = document.getElementById("bid-amount").value;
  const bidAmount = parseMoneyInput(rawInput);
  const minBid = listingMinimumBid(selectedListing);

  if (bidAmount < minBid) {
    errorBox.textContent = `Your bid must be at least ${formatMoney(minBid)}.`;
    return;
  }

  if (
    !(await confirmSquadRulesBeforeBid(
      supabase,
      currentUserShort,
      currentUserNation,
      selectedBidPlayer,
      { source: "transfer_list" }
    ))
  ) {
    return;
  }

  const { error: bidError } = await supabase
    .from("Player_Transfer_Bids")
    .insert({
      listing_id: selectedListing.id,
      player_id: String(selectedListing.player_id).trim(),
      bidder_club_id: currentUserShort,
      seller_club_id: selectedListing.seller_club_id,
      bid_amount: bidAmount,
      bid_time: new Date().toISOString(),
      is_direct: false,
    });

  if (bidError) {
    console.error("Bid insert error", bidError);
    const msg = String(bidError.message || "");
    if (/transfer window is closed/i.test(msg)) {
      errorBox.textContent =
        "Transfer window is closed — bidding opens in June–August and January.";
      transferWindowOpen = false;
      const banner = document.getElementById("windowClosedMessage");
      if (banner) banner.style.display = "block";
    } else if (msg.includes("current season")) {
      errorBox.textContent =
        "This player is under a half-season signing lock (1st-half signing → sellable from GPSL January; 2nd-half signing → next summer).";
    } else if (/bid must be at least/i.test(msg)) {
      errorBox.textContent = msg;
      await loadListings();
    } else {
      errorBox.textContent = "Bid failed. Please try again.";
    }
    return;
  }

  const { error: updateError } = await supabase
    .from("Player_Transfer_Listings")
    .update({
      current_highest_bid: bidAmount,
      current_highest_bidder: currentUserShort,
    })
    .eq("id", selectedListing.id);

  if (updateError) {
    console.error("Listing update error", updateError);
    errorBox.textContent = "Bid saved, but listing update failed.";
    return;
  }

  document.getElementById("bid-modal").style.display = "none";
  await loadListings();
  mountClubBankBalance("clubBankBalance", {
    clubShortName: currentUserShort,
    advisory: true,
  }).catch((err) => console.warn("advisory transfer budget:", err));
}
