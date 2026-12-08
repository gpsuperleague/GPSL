/**
 * Season 2 training grounds — visible always; purchases only when
 * gpsl_training_ground_settings.enabled (admin Season 2 switch).
 */

/** FE kill switch — keep true so UI renders; league SQL enabled still gates buys. */
export const TRAINING_GROUND_UI_ACTIVE = true;

export const TRAINING_GROUND_LEVELS = Object.freeze([
  {
    id: "none",
    label: "None",
    buy: 0,
    maintain: 0,
    riskPct: 20,
    sort: 0,
  },
  {
    id: "local_field",
    label: "Local Field",
    buy: 1_000_000,
    maintain: 500_000,
    riskPct: 17.5,
    sort: 1,
  },
  {
    id: "pitch_3g",
    label: "3G Training Pitch",
    buy: 2_500_000,
    maintain: 1_250_000,
    riskPct: 15,
    sort: 2,
  },
  {
    id: "managed",
    label: "Managed Training Ground",
    buy: 7_500_000,
    maintain: 2_500_000,
    riskPct: 12.5,
    sort: 3,
  },
  {
    id: "club_facility",
    label: "Club developed Training facility",
    buy: 15_000_000,
    maintain: 3_500_000,
    riskPct: 10,
    sort: 4,
  },
]);

/** Max physio absolute reduction under Season 2 injury model. */
export const TRAINING_GROUND_PHYSIO_MAX_PCT = 5;

/** Cooldown / match-load gap when Season 2 injury model is on. */
export const TRAINING_GROUND_COOLDOWN_MATCHES = 3;

const BY_ID = Object.freeze(
  Object.fromEntries(TRAINING_GROUND_LEVELS.map((l) => [l.id, l]))
);

export function trainingGroundLevel(id) {
  return BY_ID[id] || BY_ID.none;
}

/** Max buyable level id for competition_club_tier. */
export function trainingGroundMaxForTier(tier) {
  const t = String(tier || "").toLowerCase();
  if (t === "big") return "club_facility";
  if (t === "medium") return "managed";
  return "pitch_3g"; // low / small
}

export function trainingGroundTierAtOrBelow(maxId) {
  const maxSort = trainingGroundLevel(maxId).sort;
  return TRAINING_GROUND_LEVELS.filter((l) => l.sort > 0 && l.sort <= maxSort);
}

export function trainingGroundPurchasesEnabled(settings) {
  return Boolean(TRAINING_GROUND_UI_ACTIVE && settings?.enabled);
}

export function trainingGroundDisabledReason(settings) {
  if (!TRAINING_GROUND_UI_ACTIVE) return "Front-end flag off.";
  if (!settings?.enabled) {
    return "Purchases locked until Season 2 (admin switch off).";
  }
  return "";
}

export function formatTrainingGroundMoney(n) {
  const v = Number(n) || 0;
  if (v <= 0) return "Free";
  if (v >= 1_000_000) {
    const m = v / 1_000_000;
    return `₿${Number.isInteger(m) ? m : m.toFixed(2)}m`;
  }
  if (v >= 1_000) {
    const k = v / 1_000;
    return `₿${Number.isInteger(k) ? k : k.toFixed(0)}k`;
  }
  return `₿${v.toLocaleString("en-GB")}`;
}

/** Combined risk after ground + physio cut (capped). */
export function trainingGroundCombinedRiskPct(levelId, physioReductionPct) {
  const base = trainingGroundLevel(levelId).riskPct;
  const cut = Math.min(
    TRAINING_GROUND_PHYSIO_MAX_PCT,
    Math.max(0, Number(physioReductionPct) || 0)
  );
  return Math.max(0, +(base - cut).toFixed(2));
}
