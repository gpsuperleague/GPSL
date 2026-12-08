/**
 * Club Youth Setup — rules module (INACTIVE until gpsl_club_youth_settings.enabled).
 *
 * Design (confirmed direction):
 * - Max 5 youth players per club
 * - Seasonal wage-contract auction (separate from player draft / manager draft / special)
 * - Eligible free agents: U21 and OVR ≤ 65
 * - Alternative pathway to emergency season loans (promote youth instead)
 * - Contract length: 1 GPSL season
 * - May / playoff month: club may convert to a permanent deal at MV + signing-on fee
 * - If not converted: returned to GPDB free-agent pool for pre-season / June
 *
 * Do not wire nav, squad actions, or auctions until CLUB_YOUTH_ACTIVE is true
 * and the LIVE settings row has enabled = true.
 */

/** Master front-end kill switch — keep false until the feature is ready to trial. */
export const CLUB_YOUTH_ACTIVE = false;

export const CLUB_YOUTH_MAX_PER_CLUB = 5;
export const CLUB_YOUTH_MAX_AGE = 21;
export const CLUB_YOUTH_MAX_OVR = 65;
export const CLUB_YOUTH_CONTRACT_SEASONS = 1;
/** GPSL month when permanent-sign option is offered. */
export const CLUB_YOUTH_SIGN_MONTH = "may";

export const CLUB_YOUTH_STATUS = Object.freeze({
  ACTIVE: "active",
  SIGNED: "signed",
  RETURNED: "returned",
  CANCELLED: "cancelled",
});

/**
 * @param {{ Age?: number|string|null, Overall?: number|string|null, age?: number|string|null, overall?: number|string|null }} player
 */
export function clubYouthPlayerEligible(player) {
  if (!player) return false;
  const age = Number(player.Age ?? player.age);
  const ovr = Number(player.Overall ?? player.overall ?? player.ovr);
  if (!Number.isFinite(age) || !Number.isFinite(ovr)) return false;
  return age <= CLUB_YOUTH_MAX_AGE && ovr <= CLUB_YOUTH_MAX_OVR;
}

/**
 * @param {object|null|undefined} settings from gpsl_club_youth_settings / status RPC
 */
export function clubYouthFeatureLive(settings) {
  return Boolean(CLUB_YOUTH_ACTIVE && settings?.enabled);
}

export function clubYouthDisabledReason(settings) {
  if (!CLUB_YOUTH_ACTIVE) {
    return "Club Youth Setup is scaffolded but not activated in the front end yet.";
  }
  if (!settings?.enabled) {
    return "Club Youth Setup is off in league settings.";
  }
  return null;
}
