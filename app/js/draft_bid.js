import { supabase } from "./supabase.js";
import { loadCalendarStatus } from "./api.js";
import {
  getDraftPhaseFromStart,
  getDraftTimelineFromStart,
  getEffectiveDraftPhase,
  gpdbFreeAgentLockMessage,
  isGpdbFreeAgentOfferAllowed,
  draftPhaseLabel,
} from "../../draft_timeline.js";
import {
  playerExpiryFaBlockedForClub,
  playerForeignContractLocked,
  playerForeignContractStatusLabel,
} from "../../player_foreign_contract.js";
import { confirmSquadRulesBeforeBid } from "../../squad_rules.js";

export const DRAFT_BID_INCREMENT = 500_000;

export function isFreeAgent(player) {
  const team = String(player?.Contracted_Team || "").trim();
  return !team || /^(free agent|fa|none|-)$/i.test(team);
}

export function draftMinimumBidAmount(marketValue, windowBids) {
  const mv = Number(marketValue) || 0;
  const bids = windowBids || [];
  if (!bids.length) return mv;
  const high = bids.reduce((max, b) => Math.max(max, Number(b.bid_amount) || 0), 0);
  return high + DRAFT_BID_INCREMENT;
}

export async function loadDraftSettings() {
  const { data } = await supabase
    .from("global_settings_public")
    .select("draft_auction_enabled, draft_auction_start_time, draft_bidding_open")
    .eq("id", 1)
    .maybeSingle();
  const start = data?.draft_auction_start_time ? new Date(data.draft_auction_start_time) : null;
  return {
    enabled: data?.draft_auction_enabled === true,
    start,
    biddingOpen: data?.draft_bidding_open === true,
  };
}

export function draftPhase(settings, now = new Date()) {
  return getEffectiveDraftPhase(now, settings?.start, {
    biddingOpen: settings?.biddingOpen === true ? true : settings?.biddingOpen === false ? false : undefined,
  });
}

export function draftStatusLabel(settings) {
  if (!settings?.enabled || !settings?.start) return "Draft auction is closed.";
  return draftPhaseLabel(draftPhase(settings));
}

function nationExcluded(player, locks) {
  const nation = String(player?.Nation || "").trim();
  if (!nation || !locks) return false;
  if (locks.nationLabels.has(nation) || locks.nationLabels.has(nation.toLowerCase())) return true;
  return locks.nationCodes.has(nation.toUpperCase());
}

export async function loadGpdbBidLocks() {
  const locks = {
    seasonIds: new Set(),
    nationLabels: new Set(),
    nationCodes: new Set(),
    auctionIds: new Set(),
    inDraft: new Set(),
    seasonId: null,
    month: "",
  };
  const [bundle, auction, listings, season, calendar] = await Promise.all([
    supabase.rpc("gpdb_season_exclusions_bundle", { p_season_id: null }),
    supabase.from("auction_exclusion_players").select("player_id"),
    supabase.from("Player_Transfer_Listings").select("player_id").eq("listing_type", "draft").eq("status", "Active"),
    supabase.rpc("current_gpsl_season_id"),
    loadCalendarStatus().catch(() => null),
  ]);
  const exclusion = bundle.error ? await supabase.rpc("gpdb_season_exclusions_bundle") : bundle;
  for (const id of exclusion.data?.player_ids || []) {
    const value = String(id || "").trim();
    if (value) locks.seasonIds.add(value);
  }
  for (const label of exclusion.data?.nation_labels || []) {
    const value = String(label || "").trim();
    if (value) {
      locks.nationLabels.add(value);
      locks.nationLabels.add(value.toLowerCase());
    }
  }
  for (const code of exclusion.data?.nation_codes || []) {
    const value = String(code || "").trim().toUpperCase();
    if (value) locks.nationCodes.add(value);
  }
  for (const row of auction.data || []) {
    const value = String(row?.player_id || "").trim();
    if (value) locks.auctionIds.add(value);
  }
  for (const row of listings.data || []) {
    const value = String(row?.player_id || "").trim();
    if (value) locks.inDraft.add(value);
  }
  const seasonId = Number(season.data);
  locks.seasonId = Number.isFinite(seasonId) ? seasonId : null;
  locks.month = String(calendar?.active_gpsl_month || "").trim();
  return locks;
}

/** Same free-agent locks desktop GPDB shows instead of Draft Offer. */
export function gpdbFreeAgentLockReason(player, club, settings, locks, now = new Date()) {
  if (!isFreeAgent(player)) return "Draft bids are for free agents.";
  const id = String(player?.Konami_ID || "").trim();
  if (id && locks?.seasonIds?.has(id)) return "Unavailable";
  if (nationExcluded(player, locks)) return "Unavailable";
  if (player?.pesdb_unavailable === true) return "Legacy card";
  if (id && locks?.auctionIds?.has(id)) return "Reserved for special auctions";
  if (playerForeignContractLocked(player, locks?.seasonId, locks?.month)) {
    return playerForeignContractStatusLabel(player);
  }
  if (playerExpiryFaBlockedForClub(player, club)) return "Former club — cannot re-sign";
  if (!club) return "Club required";
  if (id && locks?.inDraft?.has(id)) return "In Draft Auction";
  if (!settings?.enabled || !settings?.start) return "Draft Closed";
  if (!isGpdbFreeAgentOfferAllowed(now, settings.start)) {
    return gpdbFreeAgentLockMessage(getDraftPhaseFromStart(now, settings.start)) || "Draft Closed";
  }
  return "";
}

export function draftAuctionBidOpen(settings, now = new Date()) {
  if (!settings?.enabled || !settings?.start) return false;
  const phase = draftPhase(settings, now);
  return phase !== "before_start" && phase !== "ended" && phase !== "random_locked";
}

async function fetchWindowBids(playerId, start) {
  const timeline = getDraftTimelineFromStart(start);
  if (!timeline || !playerId) return [];
  const { data, error } = await supabase
    .from("Player_Transfer_Bids")
    .select("bidder_club_id, is_first_draft_bid, is_draft_join, draft_join_consumed, bid_time, bid_amount, bid_id, player_id")
    .eq("is_direct", true)
    .is("seller_club_id", null)
    .eq("player_id", String(playerId))
    .gte("bid_time", timeline.start.toISOString())
    .lt("bid_time", timeline.publicEnd.toISOString())
    .order("bid_time", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function draftMode(club) {
  const { data, error } = await supabase.rpc("player_draft_mode_state", { p_club: club || null });
  if (error) return { limited: false };
  return data || { limited: false };
}

function limited(mode) {
  return Boolean(mode?.limited && Number(mode.max_signings) > 0);
}

async function draftCredits(club, start) {
  const mode = await draftMode(club);
  if (limited(mode)) return { credits: 999, limited: true, mode };
  const timeline = getDraftTimelineFromStart(start);
  if (!timeline) return { credits: 0, limited: false, mode };
  const earnStart = timeline.start.toISOString();
  const earnEnd = timeline.cutoff.toISOString();
  const joinEnd = timeline.publicEnd.toISOString();
  const [{ data: firsts }, { data: joins }] = await Promise.all([
    supabase
      .from("Player_Transfer_Bids")
      .select("direct_bid_id")
      .eq("bidder_club_id", club)
      .eq("is_first_draft_bid", true)
      .gte("bid_time", earnStart)
      .lt("bid_time", earnEnd),
    supabase
      .from("Player_Transfer_Bids")
      .select("direct_bid_id")
      .eq("bidder_club_id", club)
      .eq("is_draft_join", true)
      .eq("draft_join_consumed", true)
      .gte("bid_time", earnStart)
      .lt("bid_time", joinEnd),
  ]);
  const earned = (firsts || []).length * 2;
  const used = new Set((joins || []).map((j) => j.direct_bid_id)).size;
  return { credits: earned - used, limited: false, mode, earned, used };
}

export async function draftCreditSummary(club, settings) {
  if (!club) return "Link a club to bid.";
  const pack = await draftCredits(club, settings?.start);
  if (pack.limited) {
    const max = Number(pack.mode.max_signings) || 3;
    const left = Math.max(Number(pack.mode.slots_left) || 0, 0);
    return `Limited Draft — max ${max} · slots left ${left}`;
  }
  return `Draft credits: ${pack.credits}`;
}

async function ensureListing(player) {
  const konamiId = String(player.Konami_ID ?? "").trim();
  const rpc = await supabase.rpc("player_draft_ensure_listing", { p_player_id: konamiId });
  if (!rpc.error && rpc.data != null) return { ok: true, listingId: rpc.data };
  const msg = String(rpc.error?.message || "");
  if (rpc.error && !msg.includes("player_draft_ensure_listing") && rpc.error.code !== "PGRST202") {
    return { ok: false, msg: msg || "Could not open the draft listing." };
  }
  const { data: existing } = await supabase
    .from("Player_Transfer_Listings")
    .select("id")
    .eq("player_id", konamiId)
    .eq("listing_type", "draft")
    .eq("status", "Active")
    .maybeSingle();
  if (existing?.id) return { ok: true, listingId: existing.id };
  return { ok: false, msg: "Draft listing is not open for this player yet." };
}

async function syncHigh(listingId, playerId, start) {
  if (!listingId) return;
  const bids = await fetchWindowBids(playerId, start);
  if (!bids.length) return;
  const top = bids.reduce((max, b) => (Number(b.bid_amount) > Number(max.bid_amount) ? b : max));
  await supabase
    .from("Player_Transfer_Listings")
    .update({
      current_highest_bid: top.bid_amount,
      current_highest_bidder: top.bidder_club_id,
    })
    .eq("id", listingId);
}

/**
 * GPDB opening bids only while the Day-1 window is live.
 * Draft auction joins follow the browser draft page, including after the 6pm cutoff.
 */
export async function submitDraftBid({ player, amount, club, source }) {
  if (!club) return { ok: false, msg: "Link a club before bidding." };
  if (!isFreeAgent(player)) return { ok: false, msg: "Draft bids are for free agents." };
  const settings = await loadDraftSettings();
  if (!settings.enabled || !settings.start) {
    return { ok: false, msg: "Draft auction is locked." };
  }
  const now = new Date();
  const phase = draftPhase(settings, now);
  if (source === "gpdb" && !isGpdbFreeAgentOfferAllowed(now, settings.start)) {
    return {
      ok: false,
      msg:
        phase === "before_start"
          ? "Draft auction has not started yet."
          : "GPDB draft offers closed at 6pm UK. Use Draft Auction to bid on open threads.",
    };
  }
  if (phase === "before_start") return { ok: false, msg: "Draft auction has not started yet." };
  if (phase === "ended" || phase === "random_locked") {
    return { ok: false, msg: "This draft auction has ended." };
  }
  if (source === "gpdb") {
    const locks = await loadGpdbBidLocks();
    const locked = gpdbFreeAgentLockReason(player, club, settings, locks, now);
    if (locked) return { ok: false, msg: locked };
  }

  const bids = await fetchWindowBids(player.Konami_ID, settings.start);
  const minimum = draftMinimumBidAmount(player.market_value, bids);
  const offer = Number(amount);
  if (!offer || offer < minimum) {
    return {
      ok: false,
      msg: bids.length
        ? `Bid must be at least the current high plus ₿500,000.`
        : `Opening bid must be at least market value.`,
      minimum,
    };
  }

  const mine = bids.filter((b) => b.bidder_club_id === club);
  const mode = await draftMode(club);
  let isFirst = false;
  let isJoin = false;
  let consumed = false;

  if (!bids.length) {
    if (source !== "gpdb") {
      return { ok: false, msg: "Open a new free agent from the player database first." };
    }
    if (limited(mode) && Number(mode.slots_left) <= 0) {
      return { ok: false, msg: `Limited Draft: max ${mode.max_signings} this draft.` };
    }
    isFirst = true;
  } else if (mine.length) {
    isJoin = mine.some((b) => b.is_draft_join === true);
  } else if (limited(mode)) {
    if (Number(mode.slots_left) <= 0) {
      return { ok: false, msg: `Limited Draft: max ${mode.max_signings} this draft.` };
    }
  } else {
    const pack = await draftCredits(club, settings.start);
    const alreadyJoined = bids.some((b) => b.bidder_club_id === club && b.is_draft_join === true);
    if (!alreadyJoined && pack.credits <= 0) {
      return {
        ok: false,
        msg: "You do not have enough draft credits to join this auction. Open a new free agent in the player database first.",
      };
    }
    isJoin = true;
    consumed = !alreadyJoined;
  }

  const { data: clubRow } = await supabase.from("Clubs").select("Nation").eq("ShortName", club).maybeSingle();
  const squadOk = await confirmSquadRulesBeforeBid(supabase, club, clubRow?.Nation || "", player, {
    source: source === "gpdb" ? "gpdb_draft" : "draft",
  });
  if (!squadOk) return { ok: false, msg: "Bid cancelled." };

  const listing = await ensureListing(player);
  if (!listing.ok) return listing;
  const konamiKey = String(player.Konami_ID).trim();
  const { error } = await supabase.from("Player_Transfer_Bids").insert({
    listing_id: listing.listingId,
    player_id: konamiKey,
    direct_bid_id: konamiKey,
    bidder_club_id: club,
    seller_club_id: null,
    bid_amount: offer,
    is_direct: true,
    is_first_draft_bid: isFirst,
    is_draft_join: isJoin,
    draft_join_consumed: consumed,
    bid_time: new Date().toISOString(),
  });
  if (error) return { ok: false, msg: error.message || "Could not submit the bid." };
  await syncHigh(listing.listingId, konamiKey, settings.start);
  return { ok: true, first: isFirst };
}

export async function draftBidContext(player, club, settings) {
  const bids = settings?.start ? await fetchWindowBids(player.Konami_ID, settings.start) : [];
  const high = bids.reduce((max, b) => Math.max(max, Number(b.bid_amount) || 0), 0);
  const leader = bids.length
    ? bids.reduce((max, b) => (Number(b.bid_amount) > Number(max.bid_amount) ? b : max)).bidder_club_id
    : "";
  let maxBid = null;
  if (club) {
    const res = await supabase.rpc("player_draft_get_my_max_bid", { p_player_id: String(player.Konami_ID) });
    if (!res.error && res.data?.max_amount != null) maxBid = Number(res.data.max_amount);
  }
  return {
    bids,
    high,
    leader,
    minimum: draftMinimumBidAmount(player.market_value, bids),
    maxBid,
    myBid: bids.some((b) => b.bidder_club_id === club),
  };
}

export async function setDraftMaxBid(playerId, amount) {
  const { error } = await supabase.rpc("player_draft_set_max_bid", {
    p_player_id: String(playerId),
    p_max_amount: amount,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function clearDraftMaxBid(playerId) {
  const { error } = await supabase.rpc("player_draft_clear_max_bid", {
    p_player_id: String(playerId),
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}
