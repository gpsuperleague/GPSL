/**
 * Signing lock: half a GPSL season after joining.
 * 1st-half signing → sellable from GPSL January; 2nd-half signing → next summer.
 */

export const SAME_SEASON_TRANSFER_MESSAGE =
  "This player is under a half-season signing lock (1st-half signing → sellable from GPSL January; 2nd-half signing → next summer).";

export function normalizeSeasonLabel(value) {
  if (value == null) return "";
  return String(value).trim();
}

/** True when Season_Signed matches the active competition season label. */
export function playerSignedCurrentSeason(player, currentSeasonLabel) {
  const signed = normalizeSeasonLabel(player?.Season_Signed);
  const cur = normalizeSeasonLabel(currentSeasonLabel);
  if (!cur || !signed) return false;
  return signed === cur;
}

import {
  loadContractPhase,
  playerSellLockReason,
  playerBlockedFromTransferMarket,
  sellLockMessage,
  FINAL_YEAR_TRANSFER_MESSAGE,
} from "./player_contracts.js?v=20261217-jan-contract-label";

/** True while the half-season signing lock (or other sell lock) is active. */
export function playerBlockedSameSeasonTransfer(player, currentSeasonLabel) {
  return playerSellLockReason(player, currentSeasonLabel) === "signed_this_season";
}

/** @param {object} player — may include contract_seasons_remaining */
export {
  playerBlockedFromTransferMarket,
  playerSellLockReason,
  sellLockMessage,
  FINAL_YEAR_TRANSFER_MESSAGE,
};

/** Season label plus the contract half-season phase used by sell-lock checks. */
export async function loadCurrentGpslSeasonLabel(supabase) {
  const [label] = await Promise.all([
    loadCurrentGpslSeasonLabelOnly(supabase),
    loadContractPhase(supabase),
  ]);
  return label;
}

async function loadCurrentGpslSeasonLabelOnly(supabase) {
  const { data: rpcLabel, error: rpcErr } = await supabase.rpc(
    "current_gpsl_season_label"
  );
  if (!rpcErr && rpcLabel != null && String(rpcLabel).trim() !== "") {
    return normalizeSeasonLabel(rpcLabel);
  }

  const { data: row, error } = await supabase
    .from("competition_season_public")
    .select("label")
    .eq("is_current", true)
    .maybeSingle();

  if (!error && row?.label) {
    return normalizeSeasonLabel(row.label);
  }

  // Preseason / summer break: newest setup shell (matches SQL fallback)
  const { data: pre, error: preErr } = await supabase
    .from("competition_seasons")
    .select("label")
    .in("status", ["preseason", "setup"])
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (preErr) {
    console.error("loadCurrentGpslSeasonLabel:", error || preErr);
    return "";
  }
  return normalizeSeasonLabel(pre?.label);
}

export async function loadCurrentGpslSeasonId(supabase) {
  const { data: rpcId, error: rpcErr } = await supabase.rpc(
    "current_gpsl_season_id"
  );
  if (!rpcErr && rpcId != null && Number.isFinite(Number(rpcId))) {
    return Number(rpcId);
  }

  const { data: row, error } = await supabase
    .from("competition_season_public")
    .select("id")
    .eq("is_current", true)
    .maybeSingle();

  if (!error && row?.id != null) {
    return Number(row.id);
  }

  const { data: pre, error: preErr } = await supabase
    .from("competition_seasons")
    .select("id")
    .in("status", ["preseason", "setup"])
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (preErr) {
    console.error("loadCurrentGpslSeasonId:", error || preErr);
    return null;
  }
  return pre?.id != null ? Number(pre.id) : null;
}
