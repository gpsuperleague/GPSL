/**
 * Live Squad market actions for the app.
 * Same listing, sale-mark, foreign-sale, and release rules as website Squad.
 */

import {
  playerSellLockReason,
  sellLockMessage,
  sellLockShortLabel,
  playerPreviewListable,
  nextTransferWindowPhase,
  playerBlockedFromTransferMarket,
  squadContractActionOptionsHtml,
  isContractFinalYear,
  isPesdbLegacyCard,
  FINAL_YEAR_TRANSFER_MESSAGE,
} from "../../player_contracts.js?v=20261217-jan-contract-label";
import {
  SAME_SEASON_TRANSFER_MESSAGE,
} from "../../player_season_transfer.js?v=20261130-half-label";
import {
  listingRemovalOpensAt,
  listingRemovalNoteText,
} from "../../player_transfer_status.js?v=20261128-listing-remove";
import {
  foreignSaleActionValue,
  parseForeignSaleAction,
} from "../../foreign_interest.js";
import {
  VOLUNTARY_RELEASE_ACTION,
  calculateVoluntaryReleaseCost,
  normalizeVoluntaryReleasesRemaining,
  voluntaryReleaseOptionLabel,
} from "../../voluntary_contract_release.js?v=20261210-unlimited";
import {
  NEW_OWNER_RELEASE_ACTION,
  NEW_OWNER_LIST_ACTION,
  normalizeNewOwnerReleasesRemaining,
  newOwnerReleaseOptionLabel,
  newOwnerListOptionLabel,
} from "../../new_owner_release.js?v=20260814-empty-labels";
import {
  loadClubSaleMarks,
  setClubSaleMark,
  loadMyPlayersScoutingInterest,
  notifySaleInterestedClubs,
} from "../../player_sale_interest.js?v=20261104-sale-notify";
import {
  isExpiryAuctionExempt,
  isOooOWageUpliftRenew,
} from "../../squad_rules.js";
import { formatWage, oooRenewUpliftPct } from "../../wages.js";
import { loadCalendarStatus, loadTransferWindowOpen } from "./api.js?v=20261214-gpsl-month";
import { formatMoney } from "./util.js";

const MAX_FOREIGN_INTEREST = 6;
const LISTING_CUTOFF_MESSAGE =
  "New transfer listings and direct bids closed at 7pm Wednesday. Auctions already on the market still finish at 7pm Thursday.";

function clubKey(contractedTeam) {
  if (contractedTeam == null) return null;
  const t = String(contractedTeam).trim();
  return t === "" ? null : t;
}

function normalizeForeignInterest(value) {
  const n = Number(value);
  const hardCap = MAX_FOREIGN_INTEREST + 3;
  if (!Number.isFinite(n)) return MAX_FOREIGN_INTEREST;
  return Math.max(0, Math.min(hardCap, Math.trunc(n)));
}

function ukParts(at = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: false,
  });
  const map = {};
  fmt.formatToParts(at).forEach((p) => {
    if (p.type && p.value) map[p.type] = p.value;
  });
  return {
    year: Number(map.year),
    month: Number(map.month) - 1,
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function ukLocalToInstant(year, monthIndex, day, hour = 0, minute = 0, second = 0) {
  const guess = new Date(Date.UTC(year, monthIndex, day, hour, minute, second));
  const p = ukParts(guess);
  const delta =
    Date.UTC(year, monthIndex, day, hour, minute, second) -
    Date.UTC(p.year, p.month, p.day, p.hour, p.minute, p.second);
  return new Date(guess.getTime() + delta);
}

function computeStandardListingEndTime(fromInstant = new Date()) {
  const minEndInstant = new Date(fromInstant.getTime() + 24 * 60 * 60 * 1000);
  const map = ukParts(minEndInstant);
  let endDay = map.day;
  if (map.hour > 19 || (map.hour === 19 && (map.minute > 0 || map.second > 0))) {
    endDay += 1;
  }
  const next19Uk = ukLocalToInstant(map.year, map.month, endDay, 19, 0, 0);
  return minEndInstant.getTime() > next19Uk.getTime() ? minEndInstant : next19Uk;
}

function listingCutoffActive(now = new Date(), windowOpen = true) {
  if (windowOpen === false) return false;
  const from = ukLocalToInstant(2026, 11, 2, 19, 0, 0).getTime();
  const until = ukLocalToInstant(2026, 11, 10, 19, 0, 0).getTime();
  const t = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return t >= from && t < until;
}

function itemsFromOptionHtml(html) {
  const items = [];
  const re = /<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g;
  let match;
  while ((match = re.exec(String(html || "")))) {
    const value = match[1];
    const disabled = /\bdisabled\b/.test(match[2]) || value.startsWith("noop:");
    const label = match[3]
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"');
    items.push({ value, label, disabled });
  }
  return items;
}

function listingHasBid(row) {
  if (!row) return false;
  if (row.hasBid) return true;
  return row.current_highest_bid != null && row.current_highest_bid !== "";
}

function listingCanRemoveNow(row, now = new Date()) {
  if (!row || row.perpetual_renew === true) return false;
  if (String(row.status || "") !== "Active") return false;
  if (listingHasBid(row)) return false;
  const opens = listingRemovalOpensAt(row.start_time, row.created_at);
  return !!opens && now.getTime() >= opens.getTime();
}

function openListingKind(state, playerId) {
  const pid = String(playerId ?? "").trim();
  if (!pid || !state?.transferState) return null;
  if (state.transferState.awaitingWindowPlayerIds?.has(pid)) return "pending_window";
  if (state.transferState.activeListedPlayerIds?.has(pid)) return "active";
  if (state.transferState.sellerReviewPlayerIds?.has(pid)) return "review";
  return null;
}

function previewListable(player, state) {
  if (state.transferWindowOpen) return false;
  return playerPreviewListable(player, state.seasonLabel, state.activeGpslMonth);
}

function sellLockText(player, state) {
  return (
    sellLockMessage(
      playerSellLockReason(player, state.seasonLabel),
      SAME_SEASON_TRANSFER_MESSAGE,
      player
    ) || SAME_SEASON_TRANSFER_MESSAGE
  );
}

function canListOrSell(player, state) {
  return playerBlockedFromTransferMarket(player, state.seasonLabel) === false;
}

export function listingRemovalNote(state, playerId) {
  return listingRemovalNoteText(state?.listingsByPlayer?.get(String(playerId ?? "").trim()));
}

export async function loadSquadMarketState(supabase, club, players, designationsState) {
  const ids = (players || []).map((p) => String(p.Konami_ID || "")).filter(Boolean);
  const emptyOwner = {
    remaining: 0,
    firstSeason: false,
    windowOpen: false,
    availableNow: false,
    listAvailableNow: false,
  };
  const state = {
    club,
    seasonLabel: "",
    activeGpslMonth: "",
    transferWindowOpen: false,
    listingsByPlayer: new Map(),
    saleMarks: new Map(),
    scoutInterest: new Map(),
    foreignRemaining: MAX_FOREIGN_INTEREST,
    foreignTeams: [],
    voluntaryRemaining: null,
    newOwner: emptyOwner,
    purchaseFees: new Map(),
    designationsState: designationsState || null,
  };

  const [
    windowOpen,
    calendar,
    listingsRes,
    saleMarks,
    scout,
    foreignRes,
    voluntaryRes,
    newOwnerRes,
  ] = await Promise.all([
    loadTransferWindowOpen().catch(() => false),
    loadCalendarStatus().catch(() => null),
    supabase
      .from("Player_Transfer_Listings")
      .select(
        "id, player_id, status, start_time, created_at, current_highest_bid, perpetual_renew, listing_type, reserve_price, reserve_lowered_at"
      )
      .eq("seller_club_id", club)
      .in("status", ["Active", "Pending Window"]),
    loadClubSaleMarks(supabase).catch((err) => {
      console.warn("sale marks", err);
      return { byPlayer: new Map() };
    }),
    loadMyPlayersScoutingInterest(supabase, ids).catch((err) => {
      console.warn("scout interest", err);
      return { byPlayer: new Map() };
    }),
    supabase.rpc("club_foreign_interest_state"),
    supabase.rpc("club_voluntary_contract_release_state"),
    supabase.rpc("club_new_owner_release_state"),
  ]);

  state.transferWindowOpen = windowOpen === true;
  state.activeGpslMonth = String(
    calendar?.active_gpsl_month || calendar?.next_gpsl_month || ""
  ).trim();
  state.seasonLabel = String(calendar?.season_label || "").trim();
  state.saleMarks = saleMarks?.byPlayer || new Map();
  state.scoutInterest = scout?.byPlayer || new Map();

  const listingRows = (listingsRes?.data || []).filter(
    (row) => String(row.listing_type || "").toLowerCase() !== "draft"
  );
  const listingIds = listingRows.map((row) => row.id).filter((id) => id != null);
  const bidIds = new Set();
  if (listingIds.length) {
    const { data: bids } = await supabase
      .from("Player_Transfer_Bids")
      .select("listing_id, status")
      .in("listing_id", listingIds);
    for (const bid of bids || []) {
      const st = String(bid.status || "active").toLowerCase();
      if (st === "rejected" || st === "cancelled") continue;
      bidIds.add(bid.listing_id);
    }
  }
  for (const row of listingRows) {
    const pid = String(row.player_id ?? "").trim();
    if (!pid) continue;
    state.listingsByPlayer.set(pid, {
      ...row,
      hasBid:
        bidIds.has(row.id) ||
        (row.current_highest_bid != null && row.current_highest_bid !== ""),
    });
  }

  if (!foreignRes?.error && foreignRes?.data) {
    if (foreignRes.data.foreign_interest_remaining != null) {
      state.foreignRemaining = normalizeForeignInterest(
        foreignRes.data.foreign_interest_remaining
      );
    }
    if (Array.isArray(foreignRes.data.tracking_teams)) {
      state.foreignTeams = foreignRes.data.tracking_teams
        .map((t) => String(t))
        .filter(Boolean);
    }
  }

  if (!voluntaryRes?.error && voluntaryRes?.data) {
    if (
      voluntaryRes.data.unlimited === true ||
      voluntaryRes.data.voluntary_contract_releases_remaining == null
    ) {
      state.voluntaryRemaining = null;
    } else {
      state.voluntaryRemaining = normalizeVoluntaryReleasesRemaining(
        voluntaryRes.data.voluntary_contract_releases_remaining
      );
    }
  }

  if (!newOwnerRes?.error && newOwnerRes?.data) {
    const data = newOwnerRes.data;
    state.newOwner = {
      remaining: normalizeNewOwnerReleasesRemaining(
        data?.new_owner_slots_remaining ?? data?.new_owner_releases_remaining
      ),
      firstSeason: Boolean(data?.first_season_at_club),
      windowOpen: Boolean(data?.window_open),
      availableNow: Boolean(data?.available_now),
      listAvailableNow: Boolean(data?.list_available_now),
    };
    state.newOwner.listAvailableNow =
      state.newOwner.availableNow && state.newOwner.remaining > 0;
  }

  if (state.newOwner.firstSeason && ids.length) {
    const { data: fees, error } = await supabase
      .from("Transfer_History")
      .select("player_id, fee, transfer_time")
      .eq("buyer_club_id", club)
      .in("player_id", ids)
      .gt("fee", 0)
      .order("transfer_time", { ascending: false });
    if (error) console.warn("purchase fees", error.message);
    for (const row of fees || []) {
      const pid = String(row.player_id);
      if (state.purchaseFees.has(pid)) continue;
      const fee = Number(row.fee);
      if (Number.isFinite(fee) && fee > 0) state.purchaseFees.set(pid, fee);
    }
  }

  return state;
}

function saleMarkItems(state, playerId) {
  const pid = String(playerId ?? "").trim();
  if (state.saleMarks.has(pid)) {
    const interestN = (state.scoutInterest.get(pid) || []).length;
    const items = [];
    if (interestN > 0) {
      items.push({
        value: "notify_sale_interest",
        label: `Notify ${interestN} interested club${interestN === 1 ? "" : "s"}`,
        disabled: false,
      });
    }
    items.push({ value: "clear_sale_mark", label: "Clear sale mark", disabled: false });
    return items;
  }
  return [{ value: "mark_sale", label: "Mark for sale (private)", disabled: false }];
}

function sellMenuItems(player, state) {
  const lockReason = playerSellLockReason(player, state.seasonLabel);
  const month = String(state.activeGpslMonth || "").trim().toLowerCase();
  const outsideWindowMonth =
    !state.transferWindowOpen &&
    !!month &&
    !["january", "june", "july", "august"].includes(month);
  const foreignItems =
    state.transferWindowOpen && !lockReason
      ? state.foreignTeams.length
        ? state.foreignTeams.map((name, i) => ({
            value: foreignSaleActionValue(i),
            label: `Sell to ${name}`,
            disabled: false,
          }))
        : [{ value: "foreign", label: "Sell to foreign club", disabled: false }]
      : [];
  if (outsideWindowMonth) {
    if (!previewListable(player, state)) return [];
    return [
      { value: "list_preview", label: "List for preview", disabled: false },
      ...foreignItems,
    ];
  }
  if (lockReason) return [];
  return [{ value: "list", label: "Transfer List", disabled: false }, ...foreignItems];
}

function releaseItems(player, state) {
  const items = [];
  const cost = calculateVoluntaryReleaseCost(
    player?.contract_wage,
    player?.contract_seasons_remaining
  );
  if (state.voluntaryRemaining != null && state.voluntaryRemaining <= 0) {
    items.push({
      value: "noop:release",
      label: voluntaryReleaseOptionLabel(0, cost),
      disabled: true,
    });
  } else {
    items.push({
      value: VOLUNTARY_RELEASE_ACTION,
      label: voluntaryReleaseOptionLabel(state.voluntaryRemaining, cost),
      disabled: false,
    });
  }

  if (!state.newOwner.firstSeason) return items;
  const pid = String(player?.Konami_ID ?? "");
  const fee = state.purchaseFees.has(pid) ? state.purchaseFees.get(pid) : null;
  const remaining = state.newOwner.remaining;
  const availableNow = state.newOwner.availableNow;
  if (remaining <= 0 || !availableNow || !(fee != null && fee > 0)) {
    items.push({
      value: "noop:new-owner-release",
      label: newOwnerReleaseOptionLabel(remaining, fee, {
        firstSeason: true,
        availableNow,
      }),
      disabled: true,
    });
  } else {
    items.push({
      value: NEW_OWNER_RELEASE_ACTION,
      label: newOwnerReleaseOptionLabel(remaining, fee, {
        firstSeason: true,
        availableNow: true,
      }),
      disabled: false,
    });
  }

  const blocked =
    Number(player?.contract_seasons_remaining) === 1 ? "final contract year" : null;
  if (remaining <= 0 || !availableNow || blocked || !state.newOwner.listAvailableNow) {
    const label = blocked
      ? `${newOwnerListOptionLabel(remaining, {
          firstSeason: true,
          availableNow: true,
          transferWindowOpen: state.transferWindowOpen,
        })} — ${blocked}`
      : newOwnerListOptionLabel(remaining, {
          firstSeason: true,
          availableNow,
          transferWindowOpen: state.transferWindowOpen,
        });
    items.push({ value: "noop:new-owner-list", label, disabled: true });
  } else {
    items.push({
      value: NEW_OWNER_LIST_ACTION,
      label: newOwnerListOptionLabel(remaining, {
        firstSeason: true,
        availableNow: true,
        transferWindowOpen: true,
      }),
      disabled: false,
    });
  }
  return items;
}

export function squadMarketActionItems(player, state) {
  if (!state) return [];
  const pid = String(player?.Konami_ID ?? "");
  const saleOpts = saleMarkItems(state, pid);
  const listingKind = openListingKind(state, pid);
  const listing = state.listingsByPlayer.get(pid) || null;

  if (listingKind === "pending_window") {
    const items = [...saleOpts, { value: "unlist", label: "Remove from transfer list", disabled: false }];
    if (listing && listing.perpetual_renew !== true && !listing.reserve_lowered_at) {
      items.push({ value: "lower_reserve", label: "Lower reserve (once)", disabled: false });
    }
    items.push({
      value: "noop:info",
      label: "Listed — awaiting transfer window",
      disabled: true,
    });
    return items;
  }
  if (listingKind === "active") {
    const items = [...saleOpts];
    if (listingCanRemoveNow(listing)) {
      items.push({ value: "unlist", label: "Remove from listing", disabled: false });
    }
    if (listing && listing.perpetual_renew !== true && !listing.reserve_lowered_at) {
      items.push({ value: "lower_reserve", label: "Lower reserve (once)", disabled: false });
    }
    items.push({
      value: "noop:info",
      label: "Listed on transfer market",
      disabled: true,
    });
    return items;
  }
  if (listingKind === "review") {
    return [
      ...saleOpts,
      { value: "noop:info", label: "Seller review — Transfer Centre", disabled: true },
    ];
  }

  const sellMenu = sellMenuItems(player, state);
  const releaseGroup = releaseItems(player, state);
  const hasWageBid = !!state.transferState?.myExpiryWageBidPlayerIds?.has(pid);
  const contractHtml = squadContractActionOptionsHtml(
    player,
    state.clubNation,
    {
      optionHtml: "",
      sellOptionsHtml: sellMenu
        .map(
          (row) =>
            `<option value="${String(row.value).replace(/"/g, "&quot;")}">${String(row.label)
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/>/g, "&gt;")}</option>`
        )
        .join(""),
      hasWageBid,
    },
    state.designationsState?.one_of_our_own_player_id ?? null
  );
  if (contractHtml) {
    return [
      ...saleOpts,
      ...itemsFromOptionHtml(contractHtml),
      ...releaseGroup,
    ];
  }

  const lockReason = playerSellLockReason(player, state.seasonLabel);
  if (lockReason && !sellMenu.length) {
    const short =
      sellLockShortLabel(lockReason, player, state.seasonLabel) ||
      "Signing lock — not listable yet";
    return [
      ...saleOpts,
      { value: "noop:locked", label: short, disabled: true },
      ...releaseGroup,
    ];
  }

  return [...saleOpts, ...sellMenu, ...releaseGroup];
}

function closeListSheet() {
  document.querySelectorAll(".sq-list-pop").forEach((el) => el.remove());
}

function parseNumericInput(value) {
  return Number(String(value).replace(/,/g, "")) || 0;
}

function formatNumeric(value) {
  return Number(value).toLocaleString("en-GB");
}

async function openListSheet({ player, preview, state, supabase, onDone }) {
  closeListSheet();
  const pop = document.createElement("div");
  pop.className = "sq-list-pop";
  const phase = nextTransferWindowPhase(state.activeGpslMonth);
  pop.innerHTML = `
    <div class="sq-list-card" role="dialog" aria-modal="true">
      <div class="sq-list-head">
        <strong>${preview ? "List for preview" : "List Player"}</strong>
        <button type="button" class="sq-list-close">Close</button>
      </div>
      <p class="sq-list-name">${player.Name || "Player"}</p>
      <p class="sq-list-meta">${player.Position || ""} · Rating ${player.Rating ?? "—"}</p>
      <p>Market value ${formatMoney(player.market_value)}</p>
      <p>Max reserve ${formatMoney(player.Maximum_Reserve_Price)}</p>
      <label class="sq-list-label">Reserve price
        <input class="sq-list-reserve" inputmode="numeric" />
      </label>
      <p class="sq-list-error" hidden></p>
      <div class="sq-list-steps">
        <button type="button" data-step="-500000">-500k</button>
        <button type="button" data-step="-1000000">-1m</button>
        <button type="button" data-step="-5000000">-5m</button>
        <button type="button" data-step="500000">+500k</button>
        <button type="button" data-step="1000000">+1m</button>
        <button type="button" data-step="5000000">+5m</button>
      </div>
      <div class="sq-list-presets">
        <button type="button" data-preset="mv">Use market value</button>
        <button type="button" data-preset="max">Use max reserve</button>
      </div>
      <p class="sq-list-warn">${
        preview
          ? `View only until ${phase?.label || "the next transfer window"}. Other clubs can see him. Bidding starts when that window opens. You can take him off before then.`
          : "Listing a player is irreversible once confirmed."
      }</p>
      <div class="sq-list-actions">
        <button type="button" class="sq-list-cancel">Cancel</button>
        <button type="button" class="sq-list-confirm">Confirm Listing</button>
      </div>
    </div>`;
  document.body.appendChild(pop);

  const input = pop.querySelector(".sq-list-reserve");
  const errorBox = pop.querySelector(".sq-list-error");
  const mv = Number(player.market_value) || 0;
  const max = Number(player.Maximum_Reserve_Price) || 0;

  const setError = (text) => {
    errorBox.hidden = !text;
    errorBox.textContent = text || "";
  };

  const validate = () => {
    const raw = String(input.value).replace(/,/g, "").trim();
    if (!raw) {
      setError("");
      return false;
    }
    const value = Number(raw);
    if (Number.isNaN(value) || value <= 0) {
      setError("Enter a valid positive number.");
      return false;
    }
    input.value = formatNumeric(value);
    if (value < mv) {
      setError(`Reserve must be at least market value (${formatMoney(mv)}).`);
      return false;
    }
    if (max && value > max) {
      setError(`Reserve cannot exceed max allowed (${formatMoney(max)}).`);
      return false;
    }
    setError("");
    return true;
  };

  pop.querySelector(".sq-list-close")?.addEventListener("click", closeListSheet);
  pop.querySelector(".sq-list-cancel")?.addEventListener("click", closeListSheet);
  pop.addEventListener("click", (e) => {
    if (e.target === pop) closeListSheet();
  });
  pop.querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      let current = parseNumericInput(input.value) + Number(btn.dataset.step);
      if (current < mv) current = mv;
      if (max && current > max) current = max;
      input.value = formatNumeric(current);
      validate();
    });
  });
  pop.querySelector("[data-preset='mv']")?.addEventListener("click", () => {
    input.value = formatNumeric(mv);
    validate();
  });
  pop.querySelector("[data-preset='max']")?.addEventListener("click", () => {
    input.value = formatNumeric(max || mv);
    validate();
  });
  input?.addEventListener("input", validate);

  pop.querySelector(".sq-list-confirm")?.addEventListener("click", async () => {
    if (!validate()) {
      if (!String(input.value || "").trim()) setError("Enter a reserve price.");
      return;
    }
    const reserve = parseNumericInput(input.value);
    const confirmBtn = pop.querySelector(".sq-list-confirm");
    if (confirmBtn) confirmBtn.disabled = true;
    try {
      const windowOpen = (await loadTransferWindowOpen().catch(() => false)) === true;
      if (preview) {
        if (windowOpen || !playerPreviewListable(player, state.seasonLabel, state.activeGpslMonth)) {
          setError("This player cannot be listed for preview.");
          return;
        }
      } else if (!canListOrSell(player, state)) {
        setError(sellLockText(player, state));
        return;
      }
      if (!preview && listingCutoffActive(new Date(), windowOpen)) {
        setError(LISTING_CUTOFF_MESSAGE);
        return;
      }
      const playerId = String(player.Konami_ID);
      const deferUntilWindow = preview || !windowOpen;
      const now = new Date().toISOString();
      const endTime = deferUntilWindow ? null : computeStandardListingEndTime().toISOString();
      await supabase
        .from("Player_Transfer_Listings")
        .update({ status: "Closed", transfer_completed: false })
        .eq("player_id", playerId)
        .eq("seller_club_id", state.club)
        .in("status", ["Active", "Pending Window", "expired"]);
      const { error } = await supabase.from("Player_Transfer_Listings").insert({
        player_id: playerId,
        seller_club_id: state.club,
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
        last_extension_time: null,
      });
      if (error) {
        const msg = String(error.message || "");
        setError(
          msg.includes("final year") || msg.includes("final half")
            ? FINAL_YEAR_TRANSFER_MESSAGE
            : msg || "Failed to create listing. Please try again."
        );
        return;
      }
      closeListSheet();
      if (deferUntilWindow) {
        window.alert(
          "Player listed. The auction clock starts when the transfer window opens (June–August / January)."
        );
      }
      await onDone?.();
    } finally {
      if (confirmBtn) confirmBtn.disabled = false;
    }
  });
}

async function loadPlayerRow(supabase, playerId, columns) {
  const { data, error } = await supabase
    .from("Players")
    .select(columns)
    .eq("Konami_ID", playerId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

export async function runSquadMarketAction({
  supabase,
  player,
  action,
  state,
  go,
  onDone,
}) {
  const pid = String(player?.Konami_ID || "");
  if (!pid || !action || action.startsWith("noop:")) return false;

  if (action === "mark_sale" || action === "clear_sale_mark") {
    let note = null;
    if (action === "mark_sale") {
      const existing = state.saleMarks.get(pid)?.note;
      const entered = window.prompt(
        "Mark for sale (private — only you see this).\nOptional note:",
        existing || ""
      );
      if (entered === null) return false;
      note = String(entered).trim() || null;
    }
    await setClubSaleMark(supabase, pid, action === "mark_sale", note);
    await onDone?.();
    return true;
  }

  if (action === "notify_sale_interest") {
    const interest = state.scoutInterest.get(pid) || [];
    if (!interest.length) {
      window.alert("No clubs currently have this player on their scouting shortlist.");
      return false;
    }
    const names = interest
      .map((c) => c.club_name || c.club_short_name)
      .filter(Boolean)
      .slice(0, 8)
      .join(", ");
    const more = interest.length > 8 ? ` (+${interest.length - 8} more)` : "";
    if (
      !window.confirm(
        `Notify ${interest.length} interested club(s) that you are thinking of listing this player?\n\n${names}${more}\n\nThey get an Inbox message (once per club per day).`
      )
    ) {
      return false;
    }
    const res = await notifySaleInterestedClubs(supabase, pid);
    if (!res?.ok) {
      window.alert(res?.detail || res?.reason || "Could not send notifications.");
      return false;
    }
    window.alert(
      res.detail ||
        `Notified ${res.sent ?? 0} club(s)` +
          (res.skipped ? ` (${res.skipped} already notified today).` : ".")
    );
    return true;
  }

  if (action === "list" || action === "list_preview") {
    if (openListingKind(state, pid)) {
      window.alert("This player is already on the transfer list.");
      await onDone?.();
      return false;
    }
    const row =
      (await loadPlayerRow(
        supabase,
        pid,
        "Konami_ID, Name, Position, Rating, market_value, Maximum_Reserve_Price, Season_Signed, contract_seasons_remaining, contract_end_window, contract_join_second_half, pesdb_unavailable"
      )) || player;
    if (action === "list_preview") {
      if (!previewListable(row, state)) {
        window.alert("This player cannot be listed for the next transfer window.");
        return false;
      }
    } else if (!canListOrSell(row, state)) {
      window.alert(sellLockText(row, state));
      return false;
    }
    await openListSheet({
      player: row,
      preview: action === "list_preview",
      state,
      supabase,
      onDone,
    });
    return true;
  }

  if (action === "unlist") {
    const { data: listings, error: loadErr } = await supabase
      .from("Player_Transfer_Listings")
      .select(
        "id, status, perpetual_renew, new_owner_slot, player_id, start_time, created_at, current_highest_bid, listing_type"
      )
      .eq("player_id", pid)
      .eq("seller_club_id", state.club)
      .in("status", ["Pending Window", "Active"])
      .order("created_at", { ascending: false });
    if (loadErr) {
      window.alert("Could not load listing.");
      return false;
    }
    const open = (listings || []).filter(
      (row) => String(row.listing_type || "").toLowerCase() !== "draft"
    );
    const listing =
      open.find((row) => row.status === "Pending Window") ||
      open.find((row) => row.status === "Active") ||
      null;
    if (!listing) {
      window.alert("No listing to remove for this player.");
      await onDone?.();
      return false;
    }
    if (listing.perpetual_renew) {
      window.alert(
        "This listing was created after club underperformance and cannot be removed manually."
      );
      return false;
    }
    const pendingWindow = listing.status === "Pending Window";
    if (!pendingWindow) {
      const { data: bids, error: bidErr } = await supabase
        .from("Player_Transfer_Bids")
        .select("status")
        .eq("listing_id", listing.id);
      if (bidErr) {
        window.alert(bidErr.message || "Could not check bids on this listing.");
        return false;
      }
      const hasBid =
        (bids || []).some((bid) => {
          const st = String(bid.status || "active").toLowerCase();
          return st !== "rejected" && st !== "cancelled";
        }) ||
        (listing.current_highest_bid != null && listing.current_highest_bid !== "");
      if (hasBid) {
        window.alert("This listing has a bid, so it cannot be removed.");
        return false;
      }
      const opens = listingRemovalOpensAt(listing.start_time, listing.created_at);
      if (!opens || Date.now() < opens.getTime()) {
        window.alert(
          listingRemovalNoteText({
            status: "Active",
            start_time: listing.start_time,
            created_at: listing.created_at,
            hasBid: false,
          }) || "This listing can be removed 24 hours after it opened, if nobody has bid."
        );
        return false;
      }
    }
    if (
      !window.confirm(
        pendingWindow
          ? "Remove this player from the transfer list?\n\nThe auction has not started yet, so this is free to retract." +
              (listing.new_owner_slot
                ? "\nYour New Owner first-season slot will be returned."
                : "")
          : "Remove this player from the transfer list?\n\nIt has been listed for 24 hours and nobody has bid."
      )
    ) {
      return false;
    }
    const { data: closed, error } = await supabase
      .from("Player_Transfer_Listings")
      .update({ status: "Closed", transfer_completed: false })
      .eq("id", listing.id)
      .eq("status", listing.status)
      .select("id");
    if (error) {
      window.alert(error.message || "Could not remove listing.");
      return false;
    }
    if (!closed?.length) {
      window.alert("The listing was not removed. Refresh the squad and try again.");
      await onDone?.();
      return false;
    }
    await onDone?.();
    return true;
  }

  if (action === "lower_reserve") {
    const listing = state.listingsByPlayer.get(pid);
    if (!listing) {
      window.alert("No open listing for this player.");
      await onDone?.();
      return false;
    }
    if (listing.perpetual_renew) {
      window.alert("This listing is a forced transfer. The reserve cannot be changed.");
      return false;
    }
    if (listing.reserve_lowered_at) {
      window.alert("The reserve has already been lowered once.");
      return false;
    }
    const current = Number(listing.reserve_price) || 0;
    const raw = window.prompt(
      `Lower the reserve for ${player.Name || "this player"}.\n` +
        `Current reserve: ${formatMoney(current)}\n\n` +
        "Enter a lower reserve. You can only do this once, and you cannot raise it later."
    );
    if (raw == null) return false;
    const next = Number(String(raw).replace(/[^\d]/g, "")) || 0;
    if (next <= 0) {
      window.alert("Enter a whole reserve above zero.");
      return false;
    }
    if (next >= current) {
      window.alert("The new reserve has to be below the current reserve.");
      return false;
    }
    if (
      !window.confirm(
        `Lower the reserve from ${formatMoney(current)} to ${formatMoney(next)}?\n\n` +
          "The auction still runs until it expires. If the leading bid meets the new reserve, the sale completes then."
      )
    ) {
      return false;
    }
    const { data, error } = await supabase.rpc("club_lower_listing_reserve", {
      p_listing_id: listing.id,
      p_reserve: next,
    });
    if (error) {
      window.alert(error.message || "Could not lower the reserve.");
      return false;
    }
    window.alert(
      data?.meets_reserve === true
        ? `Reserve is now ${formatMoney(next)}. The current bid meets it, so the sale completes when the listing expires.`
        : `Reserve is now ${formatMoney(next)}. A bid has to reach it by the time the listing expires.`
    );
    await onDone?.();
    return true;
  }

  const foreignIdx = parseForeignSaleAction(action);
  if (action === "foreign" || foreignIdx != null) {
    if (state.foreignRemaining <= 0 || state.foreignTeams.length === 0) {
      window.alert("No foreign clubs are interested in your players (limit reached).");
      return false;
    }
    const teamName = foreignIdx != null ? state.foreignTeams[foreignIdx] : null;
    if (foreignIdx != null && !teamName) {
      window.alert("That club is no longer tracking your players.");
      await onDone?.();
      return false;
    }
    const row = await loadPlayerRow(
      supabase,
      pid,
      "Konami_ID, Name, market_value, Contracted_Team, Season_Signed, contract_seasons_remaining, contract_end_window, contract_join_second_half, pesdb_unavailable"
    );
    if (!row) {
      window.alert("Could not load player.");
      return false;
    }
    if (clubKey(row.Contracted_Team) !== state.club) {
      window.alert("This player is not at your club.");
      return false;
    }
    if (!state.transferWindowOpen) {
      window.alert(
        "Transfer window is closed. Foreign sales stay shut. Contract releases stay available."
      );
      return false;
    }
    if (!canListOrSell(row, state)) {
      window.alert(sellLockText(row, state));
      return false;
    }
    const mv = Number(row.market_value) || 0;
    const buyerLabel = teamName ? String(teamName).trim() : "a foreign club";
    let rateLine = "100% market value (first 3 foreign releases in this window).";
    try {
      const { data: st } = await supabase.rpc("club_foreign_interest_state");
      const rate = Number(st?.next_compensation_rate);
      const used = Number(st?.window_used);
      if (Number.isFinite(rate) && rate < 1) {
        rateLine = `${Math.round(rate * 100)}% market value (this is foreign release #${used + 1} in the current window; first 3 are 100%).`;
      } else if (Number.isFinite(used)) {
        rateLine = `100% market value (window release ${used + 1} of 3 at full value).`;
      }
    } catch {
      /* ignore */
    }
    if (
      !window.confirm(
        `Sell ${row.Name} to ${buyerLabel}?\n\n` +
          `They return to the player database as a free agent. A summer-window sale can be signed from January. A later sale waits until the following summer.\n` +
          `Payout: ${rateLine}\n` +
          `Full MV reference: ${formatMoney(mv)}.`
      )
    ) {
      return false;
    }
    const rpcArgs = { p_player_id: pid };
    if (teamName) rpcArgs.p_foreign_team_name = String(teamName).trim();
    const { data, error } = await supabase.rpc("sell_player_to_foreign_club", rpcArgs);
    if (error) {
      window.alert(error.message || "Sale to foreign club failed.");
      return false;
    }
    const soldTo = data?.foreign_buyer_name || teamName || "a foreign club";
    const untilSeason = data?.unavailable_until_season
      ? `\nUnavailable in GPSL until ${data.unavailable_until_season}.`
      : "\nUnavailable in GPSL until the following summer.";
    window.alert(
      `${data?.player_name || row.Name} sold to ${soldTo}.\n` +
        `${formatMoney(data?.fee ?? mv)} credited to your club balance.${untilSeason}`
    );
    await onDone?.();
    return true;
  }

  if (action === VOLUNTARY_RELEASE_ACTION || action === "release") {
    const row = await loadPlayerRow(
      supabase,
      pid,
      "Konami_ID, Name, contract_wage, contract_seasons_remaining, Contracted_Team"
    );
    if (!row) {
      window.alert("Could not load player.");
      return false;
    }
    if (clubKey(row.Contracted_Team) !== state.club) {
      window.alert("This player is not at your club.");
      return false;
    }
    if (state.voluntaryRemaining != null && state.voluntaryRemaining <= 0) {
      window.alert("Could not release this player from contract.");
      await onDone?.();
      return false;
    }
    const seasons = Number(row.contract_seasons_remaining) || 0;
    const wage = Number(row.contract_wage) || 0;
    const cost = calculateVoluntaryReleaseCost(wage, seasons);
    if (cost <= 0) {
      window.alert("Could not calculate contract buy-out for this player.");
      return false;
    }
    const remainNote =
      state.voluntaryRemaining == null
        ? "Voluntary contract releases are unlimited."
        : `${Math.max(0, state.voluntaryRemaining - 1)} voluntary release(s) will remain this season.`;
    if (
      !window.confirm(
        `Release ${row.Name} from their contract?\n\n` +
          `No market value received.\n` +
          `Buy-out cost: ${formatMoney(cost)} (${seasons} season${seasons === 1 ? "" : "s"} × ${formatWage(wage)}) — debited even if overdrawn.\n\n` +
          `They become a free agent. A summer-window release can be signed from January. A later release, including January, waits until the following summer.\n\n` +
          remainNote
      )
    ) {
      return false;
    }
    const { data, error } = await supabase.rpc("player_voluntary_contract_release", {
      p_player_id: pid,
    });
    if (error) {
      window.alert(error.message || "Could not release player from contract.");
      return false;
    }
    window.alert(
      `${data?.player_name || row.Name} released.\n\n` +
        `Buy-out paid: ${formatMoney(data?.buyout_cost ?? cost)}.\n` +
        `Unavailable until ${data?.unavailable_until_season || "next season"}.`
    );
    await onDone?.();
    return true;
  }

  if (action === NEW_OWNER_RELEASE_ACTION) {
    const row = await loadPlayerRow(supabase, pid, "Konami_ID, Name, Contracted_Team");
    if (!row) {
      window.alert("Could not load player.");
      return false;
    }
    if (clubKey(row.Contracted_Team) !== state.club) {
      window.alert("This player is not at your club.");
      return false;
    }
    if (!state.newOwner.firstSeason) {
      window.alert("New Owner releases are only available in your first season in charge of this club.");
      return false;
    }
    if (!state.newOwner.windowOpen) {
      window.alert(
        "New Owner releases are only available in the pre-season window or the January transfer window."
      );
      return false;
    }
    if (state.newOwner.remaining <= 0) {
      window.alert("No first-season slots remaining (maximum 3 release or transfer list actions).");
      return false;
    }
    const { data: preview, error: previewError } = await supabase.rpc(
      "player_new_owner_release_preview",
      { p_player_id: pid }
    );
    if (previewError) {
      window.alert(previewError.message || "Could not preview New Owner release.");
      return false;
    }
    const fee = Number(preview?.fee);
    if (!preview?.eligible_player || !Number.isFinite(fee) || fee <= 0) {
      window.alert(
        "No purchase fee found for this player at your club. New Owner release only applies to players the club paid a transfer fee for."
      );
      return false;
    }
    if (
      !window.confirm(
        `New Owner release for ${row.Name}?\n\n` +
          `Club is refunded the purchase fee: ${formatMoney(fee)} from the Central Bank.\n` +
          `The original transfer history fee is left unchanged.\n` +
          `Player becomes a free agent. A summer-window release can be signed from January. A later release waits until the following summer.\n\n` +
          `${state.newOwner.remaining - 1} first-season slot(s) will remain.`
      )
    ) {
      return false;
    }
    const { data, error } = await supabase.rpc("player_new_owner_release", {
      p_player_id: pid,
    });
    if (error) {
      window.alert(error.message || "Could not complete New Owner release.");
      return false;
    }
    window.alert(
      `${data?.player_name || row.Name} released (New Owner).\n\n` +
        `Central Bank refund: ${formatMoney(data?.refund ?? data?.fee ?? fee)}.\n` +
        `Unavailable until ${data?.unavailable_until_season || "next season"}.`
    );
    await onDone?.();
    return true;
  }

  if (action === NEW_OWNER_LIST_ACTION) {
    if (openListingKind(state, pid)) {
      window.alert("This player is already on the transfer list.");
      await onDone?.();
      return false;
    }
    const row = await loadPlayerRow(
      supabase,
      pid,
      "Konami_ID, Name, Contracted_Team, market_value, Season_Signed, contract_seasons_remaining"
    );
    if (!row) {
      window.alert("Could not load player.");
      return false;
    }
    if (clubKey(row.Contracted_Team) !== state.club) {
      window.alert("This player is not at your club.");
      return false;
    }
    if (!state.newOwner.firstSeason) {
      window.alert("New Owner actions are only available in your first season in charge of this club.");
      return false;
    }
    if (!state.newOwner.windowOpen) {
      window.alert(
        "New Owner actions are only available in the pre-season window or the January transfer window."
      );
      return false;
    }
    if (state.newOwner.remaining <= 0) {
      window.alert("No first-season slots remaining (maximum 3 release or transfer list actions).");
      return false;
    }
    if (listingCutoffActive(new Date(), state.transferWindowOpen)) {
      window.alert(LISTING_CUTOFF_MESSAGE);
      return false;
    }
    if (Number(row.contract_seasons_remaining) === 1) {
      window.alert(FINAL_YEAR_TRANSFER_MESSAGE);
      return false;
    }
    const { data: preview, error: previewError } = await supabase.rpc(
      "player_new_owner_list_preview",
      { p_player_id: pid }
    );
    if (previewError) {
      window.alert(previewError.message || "Could not preview New Owner transfer list.");
      return false;
    }
    if (!preview?.ok) {
      window.alert(preview?.message || "This player cannot be transfer listed under New Owner rules.");
      return false;
    }
    const mv = Number(preview?.market_value ?? row.market_value) || 0;
    if (
      !window.confirm(
        `New Owner transfer list for ${row.Name}?\n\n` +
          `Standard listing at market value: ${formatMoney(mv)} reserve.\n` +
          `Uses 1 of your ${state.newOwner.remaining} first-season slot(s).\n` +
          `Same-season signings can be listed here (normal transfer rules do not apply).\n` +
          `If the listing expires unsold, the slot is returned and you may release them instead (Central Bank refund of purchase fee).\n` +
          `If sold, the slot is used permanently.`
      )
    ) {
      return false;
    }
    const { error } = await supabase.rpc("player_new_owner_transfer_list", {
      p_player_id: pid,
    });
    if (error) {
      window.alert(error.message || "Could not create New Owner transfer listing.");
      return false;
    }
    await onDone?.();
    return true;
  }

  if (action === "renew") {
    const row = await loadPlayerRow(
      supabase,
      pid,
      "Konami_ID, Name, contract_wage, contract_seasons_remaining, Age, Nation, pesdb_unavailable"
    );
    if (!row) {
      window.alert("Could not load player.");
      return false;
    }
    if (!isContractFinalYear(row)) {
      window.alert("Renewal is only available in the final contract year.");
      return false;
    }
    const oooId = state.designationsState?.one_of_our_own_player_id ?? null;
    const exempt = isExpiryAuctionExempt(row, state.clubNation, oooId);
    const oooUplift = isOooOWageUpliftRenew(row, state.clubNation, oooId);
    const currentWage = Number(row.contract_wage) || 0;
    const upliftPct = oooRenewUpliftPct();
    const newWage = oooUplift
      ? Math.round(currentWage * (1 + upliftPct / 100))
      : currentWage;
    if (!exempt && !isPesdbLegacyCard(row)) {
      window.alert(
        "This player is on the contested expiry market. Use Action → Offer wage bid."
      );
      return false;
    }
    const confirmMsg = oooUplift
      ? `Renew ${row.Name} (One of our Own) for 3 seasons at +${upliftPct}% wage?\n\n${formatWage(currentWage)} → ${formatWage(newWage)}`
      : `Renew ${row.Name} now for 3 seasons at the same wage (${formatWage(currentWage)})?`;
    if (!window.confirm(confirmMsg)) return false;
    const { data, error } = await supabase.rpc("player_contract_renew", {
      p_player_id: pid,
      p_wage: newWage,
    });
    if (error) {
      window.alert(error.message || "Renewal failed.");
      return false;
    }
    window.alert(
      `${row.Name} renewed — 3 seasons at ${formatWage(data?.contract_wage ?? newWage)}.`
    );
    await onDone?.();
    return true;
  }

  if (action === "expiry_bid") {
    go?.(`page:expiring_contracts.html?player=${encodeURIComponent(pid)}`);
    return true;
  }

  return false;
}

export function squadMarketSummary(state) {
  if (!state) return "";
  const windowBit = state.transferWindowOpen ? "Transfer window open" : "Transfer window closed";
  const foreignBit =
    state.foreignRemaining <= 0
      ? "No foreign sales left"
      : `${state.foreignRemaining} foreign ${state.foreignRemaining === 1 ? "sale" : "sales"} left`;
  return `${windowBit} · ${foreignBit}`;
}
