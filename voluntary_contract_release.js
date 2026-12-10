/**
 * Voluntary contract release (squad action) — unlimited (buy-out still applies).
 */

export const MAX_VOLUNTARY_CONTRACT_RELEASES = null;
export const VOLUNTARY_RELEASES_UNLIMITED = true;
export const VOLUNTARY_RELEASE_ACTION = "release-contract";

export function normalizeVoluntaryReleasesRemaining(value) {
  if (value == null) return null; // unlimited
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  // 99+ is the legacy sentinel written by the unlimited SQL patch.
  if (n >= 99) return null;
  return Math.max(0, Math.trunc(n));
}

/** Buy-out = wage × seasons remaining on contract. */
export function calculateVoluntaryReleaseCost(contractWage, seasonsRemaining) {
  const wage = Number(contractWage) || 0;
  const seasons = Number(seasonsRemaining) || 0;
  if (wage <= 0 || seasons <= 0) return 0;
  return Math.round(wage * seasons);
}

export function voluntaryReleaseOptionLabel(remaining, cost) {
  const costStr =
    cost > 0
      ? ` — pay ₿ ${cost.toLocaleString("en-GB")}`
      : "";
  if (remaining == null) {
    return `Release from contract (unlimited${costStr})`;
  }
  if (remaining <= 0) {
    return "No voluntary contract releases left";
  }
  return `Release from contract (${remaining} left${costStr})`;
}
