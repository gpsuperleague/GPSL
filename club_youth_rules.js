/**
 * Club Youth Setup — rules module (INACTIVE until gpsl_club_youth_settings.enabled).
 *
 * Design:
 * - Seasonal wage-contract auction (separate from player draft / manager draft / special)
 * - Eligible free agents: U21 and OVR ≤ 65
 * - Club-tier youth caps (maps to competition_club_tier):
 *     1★ / low (small)  → 3
 *     2★ / medium       → 4
 *     3★ / big          → 5
 * - Alternative pathway to emergency season loans (promote youth instead) — not wired yet
 * - Contract length: 1 GPSL season
 * - May / playoff month: club may convert to a permanent deal at MV + signing-on fee
 * - If not converted: returned to GPDB free-agent pool for pre-season / June
 *
 * Owner auction / squad / emergency-loan hooks stay off until CLUB_YOUTH_ACTIVE
 * and the LIVE settings row has enabled = true.
 */

/** Master front-end kill switch — true now that Squad → Club Youth tab exists; still needs settings.enabled. */
export const CLUB_YOUTH_ACTIVE = true;

/** Absolute ceiling (3★ / big clubs). */
export const CLUB_YOUTH_MAX_PER_CLUB = 5;
/** 1★ small / low clubs */
export const CLUB_YOUTH_CAP_STAR1 = 3;
/** 2★ medium clubs */
export const CLUB_YOUTH_CAP_STAR2 = 4;
/** 3★ big clubs */
export const CLUB_YOUTH_CAP_STAR3 = 5;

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
 * Map competition_club_tier / star label → youth slot cap.
 * @param {string|null|undefined} tierOrStars "low"|"medium"|"big" or "1"|"2"|"3" or "1star"…
 * @param {object|null|undefined} settings optional DB overrides
 */
export function clubYouthCapForTier(tierOrStars, settings = null) {
  const star1 = Number(settings?.max_star1) || CLUB_YOUTH_CAP_STAR1;
  const star2 = Number(settings?.max_star2) || CLUB_YOUTH_CAP_STAR2;
  const star3 = Number(settings?.max_star3) || CLUB_YOUTH_CAP_STAR3;
  const raw = String(tierOrStars || "")
    .trim()
    .toLowerCase();
  if (raw === "big" || raw === "3" || raw === "3star" || raw === "3★" || raw.includes("3")) {
    return star3;
  }
  if (raw === "medium" || raw === "2" || raw === "2star" || raw === "2★" || raw.includes("2")) {
    return star2;
  }
  if (raw === "low" || raw === "small" || raw === "1" || raw === "1star" || raw === "1★") {
    return star1;
  }
  return star1;
}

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
    return "Club Youth Setup is scaffolded but owner UI is not activated yet.";
  }
  if (!settings?.enabled) {
    return "Club Youth Setup is off in league settings (Admin → Club Youth Setup).";
  }
  return null;
}
