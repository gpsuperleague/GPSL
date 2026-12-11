/** Slim squad composition rules for the app (mirrors site squad_rules.js). */

export const SQUAD_SIZE = 28;
export const MIN_SQUAD_SIZE = 24;
export const MIN_HOME_GROWN = 8;
export const MIN_UNDER_21 = 5;
export const MIN_GOALKEEPERS = 1;

export function normalizeNation(value) {
  if (value == null) return "";
  return String(value)
    .replace(/&apos;/gi, "'")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['\u2018\u2019`´]/g, "")
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

export function isHomeGrownPlayer(player, clubNation) {
  const pn = normalizeNation(player?.Nation);
  const cn = normalizeNation(clubNation);
  return !!pn && !!cn && pn === cn;
}

export function isUnder21(player) {
  const age = Number(player?.Age);
  return Number.isFinite(age) && age <= 21;
}

export function isGoalkeeper(player) {
  const pos = String(player?.Position || "").trim().toUpperCase();
  return pos === "GK" || pos === "GOALKEEPER";
}

export function analyseSquadComposition(players, clubNation) {
  const list = players || [];
  let homeGrown = 0;
  let under21 = 0;
  let goalkeepers = 0;
  for (const p of list) {
    if (isHomeGrownPlayer(p, clubNation)) homeGrown += 1;
    if (isUnder21(p)) under21 += 1;
    if (isGoalkeeper(p)) goalkeepers += 1;
  }
  const total = list.length;
  const rows = [
    {
      id: "min",
      label: "Min squad",
      need: `≥${MIN_SQUAD_SIZE}`,
      count: total,
      ok: total >= MIN_SQUAD_SIZE,
    },
    {
      id: "max",
      label: "Max squad",
      need: `≤${SQUAD_SIZE}`,
      count: total,
      ok: total <= SQUAD_SIZE,
    },
    {
      id: "gk",
      label: "GK",
      need: `≥${MIN_GOALKEEPERS}`,
      count: goalkeepers,
      ok: goalkeepers >= MIN_GOALKEEPERS,
    },
    {
      id: "hg",
      label: "Home-grown",
      need: `≥${MIN_HOME_GROWN}`,
      count: homeGrown,
      ok: homeGrown >= MIN_HOME_GROWN,
    },
    {
      id: "u21",
      label: "Under-21",
      need: `≥${MIN_UNDER_21}`,
      count: under21,
      ok: under21 >= MIN_UNDER_21,
    },
  ];
  return {
    total,
    homeGrown,
    under21,
    goalkeepers,
    rows,
    compliant: rows.every((r) => r.ok),
    failCount: rows.filter((r) => !r.ok).length,
  };
}
