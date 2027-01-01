// Shared competition helpers (Phase 0+)

import { clubIsVacant } from "./clubs_lookup.js";

export const DIVISION_LABELS = {
  unassigned: "Unassigned",
  standby: "Standby (no league)",
  superleague: "SuperLeague",
  championship_pool: "Championship (pool)",
  championship_a: "Championship A",
  championship_b: "Championship B",
};

/**
 * Branding tier for league badges. Championship A/B/pool → one Championship badge.
 * @returns {'superleague'|'championship'|null}
 */
export function leagueTierForDivision(divisionOrLabel) {
  if (divisionOrLabel == null || divisionOrLabel === "") return null;
  const d = String(divisionOrLabel)
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (d === "superleague" || d === "super_league") return "superleague";
  if (
    d === "championship" ||
    d === "championship_a" ||
    d === "championship_b" ||
    d === "championship_pool" ||
    d.startsWith("championship")
  ) {
    return "championship";
  }
  if (d.includes("super") && d.includes("league")) return "superleague";
  if (d.includes("champ")) return "championship";
  return null;
}

/** @returns {string|null} */
export function leagueBadgeSrc(divisionOrTier) {
  const tier =
    divisionOrTier === "superleague" || divisionOrTier === "championship"
      ? divisionOrTier
      : leagueTierForDivision(divisionOrTier);
  if (!tier) return null;
  return `images/league_badges/${tier}.png`;
}

/**
 * Inline <img> for Super League / Championship branding.
 * @param {string|null|undefined} divisionOrTier
 * @param {{ size?: 'xs'|'sm'|'md'|'lg', className?: string }} [opts]
 */
export function leagueBadgeHtml(divisionOrTier, opts = {}) {
  const tier =
    divisionOrTier === "superleague" || divisionOrTier === "championship"
      ? divisionOrTier
      : leagueTierForDivision(divisionOrTier);
  if (!tier) return "";
  const size = opts.size || "sm";
  const extra = opts.className ? ` ${opts.className}` : "";
  const src = `${opts.base || ""}images/league_badges/${tier}.png`;
  const alt = tier === "superleague" ? "Super League" : "Championship";
  return `<img class="league-badge league-badge--${size}${extra}" src="${src}" alt="${alt}" title="${alt}" loading="lazy" decoding="async" />`;
}

/** Badge + division label (A/B text kept; badge is shared for Championship). */
export function divisionLabelWithBadgeHtml(division, opts = {}) {
  const size = opts.size || "sm";
  const label =
    opts.label != null
      ? opts.label
      : DIVISION_LABELS[division] || division || "";
  const badge = leagueBadgeHtml(division, { size, className: opts.className });
  if (!badge) return label ? `<span class="league-badge-label">${label}</span>` : "";
  if (!label) return badge;
  return `<span class="league-badge-inline">${badge}<span class="league-badge-label">${label}</span></span>`;
}

export const SETUP_DIVISION_OPTIONS = [
  { value: "unassigned", label: "Unassigned" },
  { value: "standby", label: "Standby (no league)" },
  { value: "superleague", label: "SuperLeague" },
  { value: "championship_a", label: "Championship A" },
  { value: "championship_pool", label: "Championship pool" },
];

export const ACTIVE_DIVISIONS = [
  "superleague",
  "championship_a",
  "championship_b",
];

export const LEAGUE_DIVISIONS = ACTIVE_DIVISIONS;

export const CUP_CODES = [
  "premier_challenge",
  "super8",
  "plate",
  "shield",
  "bowl",
  "league_cup",
  "po_sl_1617",
  "po_ch_a",
  "po_ch_b",
  "po_ch_sb_a",
  "po_ch_sb_b",
  "po_ch_final",
  "po_sl_final",
];

export const CUP_LABELS = {
  premier_challenge: "Challenge Cup",
  super8: "Super8",
  plate: "Plate",
  shield: "Shield",
  bowl: "Bowl",
  league_cup: "League Cup",
  champions_league: "Champions League",
  europa_league: "Europa League",
  po_sl_1617: "SL playoff 16v17",
  po_ch_a: "CH A promotion playoff",
  po_ch_b: "CH B promotion playoff",
  po_ch_sb_a: "CH A Shield/Bowl playoff",
  po_ch_sb_b: "CH B Shield/Bowl playoff",
  po_ch_final: "Championships playoff final",
  po_sl_final: "SuperLeague playoff final",
};

/** Pastel bar colours — matched to GPSL cup nav (Bowl gold · Shield green · Plate orange · Super8 navy). */
export const PRESTIGE_CUP_BAR_COLORS = {
  premier_challenge: "#c9a227",
  super8: "#5a7db5",
  plate: "#c98652",
  shield: "#6d9f7a",
  bowl: "#c9a84c",
};

/** Pastel legend chips for league outcome row tints. */
export const LEAGUE_TINT_LEGEND_COLORS = {
  champion: "#c9a84c",
  runner_up: "#9ca3b8",
  promotion: "#6d9f7a",
  playoffs: "#9b87b8",
  playoff: "#c98652",
  relegation: "#b86a6a",
};

export const GPSL_MONTH_LABELS = {
  june: "June",
  july: "July",
  august: "August",
  september: "September",
  october: "October",
  november: "November",
  december: "December",
  january: "January",
  february: "February",
  march: "March",
  april: "April",
  may: "May",
  playoffs: "Playoffs",
};

export const GPSL_MONTH_ORDER = [
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "january",
  "february",
  "march",
  "april",
  "may",
  "playoffs",
];

/** Sort index for GPSL month labels (lower = earlier). Unknown → null. */
export function gpslMonthSortIndex(month) {
  if (!month) return null;
  const i = GPSL_MONTH_ORDER.indexOf(String(month).toLowerCase());
  return i >= 0 ? i : null;
}

/**
 * Human list of GPSL months from `fromMonth` inclusive up to (not including) `beforeMonth`.
 * e.g. june → august ⇒ "June and July"
 */
export function formatGpslMonthRangeList(fromMonth, beforeMonth) {
  const from = gpslMonthSortIndex(fromMonth);
  const before = gpslMonthSortIndex(beforeMonth);
  const fallback =
    GPSL_MONTH_LABELS[String(fromMonth || "").toLowerCase()] ||
    fromMonth ||
    "the current GPSL month";

  if (from == null) return fallback;
  const end = before == null ? from + 1 : before;
  if (end <= from) return fallback;

  const labels = GPSL_MONTH_ORDER.slice(from, end).map(
    (m) => GPSL_MONTH_LABELS[m] || m
  );
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

/**
 * True when a played fixture should already affect league tables / season stats.
 * Early holiday results wait until their gpsl_month is active (or earlier).
 */
function fixtureMonthIsOpen(fixture, calendarStatus = null) {
  const active = calendarStatus?.active_gpsl_month;
  if (!active) return false;
  const fSort = gpslMonthSortIndex(fixture?.gpsl_month);
  const aSort = gpslMonthSortIndex(active);
  if (fSort == null || aSort == null) return true;
  return fSort <= aSort;
}

export function fixtureCountsInTables(fixture, calendarStatus = null) {
  if (!fixture || fixture.status !== "played") return false;
  if (fixture.home_goals == null || fixture.away_goals == null) return false;

  const active = calendarStatus?.active_gpsl_month;
  if (!active) {
    return fixtureOpenDuringBreak(fixture, calendarStatus);
  }

  const fSort = gpslMonthSortIndex(fixture.gpsl_month);
  const aSort = gpslMonthSortIndex(active);
  if (fSort == null || aSort == null) return true;
  return fSort <= aSort;
}

/** Short note when result is confirmed but tables/stats wait for the GPSL month. */
export function deferredResultNote(fixture, calendarStatus = null) {
  if (!fixture || fixture.status !== "played") return null;
  if (fixtureCountsInTables(fixture, calendarStatus)) return null;
  const label =
    GPSL_MONTH_LABELS[String(fixture.gpsl_month || "").toLowerCase()] ||
    fixture.gpsl_month ||
    "its GPSL month";
  return `Result saved — counts on the table and in player stats from ${label}.`;
}

/** Human-readable competition name for a fixture (league division or cup). */
export function formatFixtureCompetition(f) {
  if (!f) return "";
  if (f.competition_type === "cup" || f.cup_code) {
    return CUP_LABELS[f.cup_code] || f.cup_code || "Cup";
  }
  if (f.division) {
    return DIVISION_LABELS[f.division] || f.division;
  }
  return "League";
}

/** e.g. "Championship A · Arsenal vs Chelsea" */
export function formatFixtureCompetitionLine(f) {
  const comp = formatFixtureCompetition(f);
  const home = f.home_club_name || f.home_club_short_name || "Home";
  const away = f.away_club_name || f.away_club_short_name || "Away";
  return `${comp} · ${home} vs ${away}`;
}

export async function loadCurrentSeason(supabase) {
  const { data, error } = await supabase
    .from("competition_season_public")
    .select("*")
    .eq("is_current", true)
    .maybeSingle();

  if (error) {
    console.error("loadCurrentSeason:", error);
    return null;
  }
  return data;
}

export async function loadActiveSeasonRegistrations(supabase) {
  const { data, error } = await supabase
    .from("competition_club_season_public")
    .select("*")
    .order("club_name", { ascending: true });

  if (error) {
    console.error("loadActiveSeasonRegistrations:", error);
    return [];
  }
  return data || [];
}

export async function loadSeasonRegistrations(supabase, seasonId) {
  const { data, error } = await supabase
    .from("competition_club_seasons")
    .select("club_short_name, division, league_position, Clubs(Club)")
    .eq("season_id", seasonId)
    .order("club_short_name", { ascending: true });

  if (error) {
    console.error("loadSeasonRegistrations:", error);
    return [];
  }

  return (data || []).map((row) => ({
    club_short_name: row.club_short_name,
    club_name: row.Clubs?.Club || row.club_short_name,
    division: row.division,
    league_position: row.league_position,
  }));
}

export async function loadSetupSeasons(supabase) {
  const { data, error } = await supabase
    .from("competition_seasons")
    .select("*")
    .in("status", ["setup", "preseason"])
    .order("created_at", { ascending: false });

  if (error) {
    console.error("loadSetupSeasons:", error);
    return [];
  }
  return data || [];
}

export function groupByDivision(registrations) {
  const groups = {
    superleague: [],
    championship_a: [],
    championship_b: [],
    championship_pool: [],
    standby: [],
    unassigned: [],
  };

  for (const row of registrations) {
    const bucket = groups[row.division];
    if (bucket) bucket.push(row);
  }

  for (const key of Object.keys(groups)) {
    groups[key].sort((a, b) =>
      (a.club_name || a.club_short_name).localeCompare(
        b.club_name || b.club_short_name
      )
    );
  }

  return groups;
}

export function countSetupDivisions(registrations) {
  const counts = {
    unassigned: 0,
    standby: 0,
    superleague: 0,
    championship_pool: 0,
    championship_a: 0,
    championship_b: 0,
  };

  for (const row of registrations) {
    if (counts[row.division] !== undefined) counts[row.division] += 1;
  }

  return counts;
}

/** Season ruleset: s1 (current) | s2_ch10 (next Championship format). */
export function seasonRuleset(seasonOrRuleset) {
  if (seasonOrRuleset == null) return "s1";
  if (typeof seasonOrRuleset === "string") {
    return seasonOrRuleset === "s2_ch10" ? "s2_ch10" : "s1";
  }
  return seasonOrRuleset.ruleset === "s2_ch10" ? "s2_ch10" : "s1";
}

export function isSeason2Championship(seasonOrRuleset) {
  return seasonRuleset(seasonOrRuleset) === "s2_ch10";
}

/** Clubs per league division for slot UI / activate checks. */
export function divisionTeamCount(division, seasonOrRuleset) {
  if (division === "superleague") return 20;
  if (
    (division === "championship_a" || division === "championship_b") &&
    isSeason2Championship(seasonOrRuleset)
  ) {
    return 10;
  }
  return 20;
}

export function canDrawChampionshipAb(counts, seasonOrRuleset = "s1") {
  if (isSeason2Championship(seasonOrRuleset)) {
    // S2: pool can be smaller; A/B filled to 10 each from pool + standby — keep draw helper for 40 when used.
    return counts.superleague === 20 && counts.championship_pool >= 10;
  }
  return counts.superleague === 20 && counts.championship_pool === 40;
}

/** Championship divisions: s1 = 0 or 10–20 (B only if A=20); s2 = 0 or exactly 10 (B only if A=10). */
export function championshipSizeOk(count, seasonOrRuleset = "s1") {
  if (isSeason2Championship(seasonOrRuleset)) {
    return count === 0 || count === 10;
  }
  return count === 0 || (count >= 10 && count <= 20);
}

export function canActivateSeason(counts, seasonOrRuleset = "s1") {
  const s2 = isSeason2Championship(seasonOrRuleset);
  const aFull = s2 ? 10 : 20;
  return (
    counts.superleague === 20 &&
    championshipSizeOk(counts.championship_a, seasonOrRuleset) &&
    championshipSizeOk(counts.championship_b, seasonOrRuleset) &&
    (counts.championship_b === 0 || counts.championship_a === aFull) &&
    counts.championship_pool === 0
  );
}

export function divisionSlugForClub(registrations, clubShortName) {
  const key = normalizeClubKey(clubShortName);
  const row = registrations.find(
    (r) => normalizeClubKey(r.club_short_name) === key
  );
  return row?.division || null;
}

export function divisionForClub(registrations, clubShortName) {
  const slug = divisionSlugForClub(registrations, clubShortName);
  return slug ? DIVISION_LABELS[slug] || slug : null;
}

/** Trim + uppercase for reliable ShortName comparisons. */
export function normalizeClubKey(value) {
  if (value == null || value === "") return "";
  return String(value).trim().toUpperCase();
}

/**
 * Load all league fixtures (paginated — Supabase default cap is 1000 rows).
 * Pass division to load one league only (380 rows).
 */
export async function loadLeagueFixtures(supabase, division = null) {
  const pageSize = 1000;
  const all = [];
  let from = 0;

  while (true) {
    let query = supabase
      .from("competition_fixtures_public")
      .select("*")
      .eq("competition_type", "league")
      .order("matchday", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);

    if (division) query = query.eq("division", division);

    const { data, error } = await query;
    if (error) {
      console.error("loadLeagueFixtures:", error);
      break;
    }

    const batch = data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  all.sort((a, b) => {
    if (a.matchday !== b.matchday) return a.matchday - b.matchday;
    return (a.home_club_name || "").localeCompare(b.home_club_name || "");
  });
  return all;
}

/** All cup fixtures for current season (optional cup_code filter). */
export async function loadCupFixtures(supabase, cupCode = null) {
  let query = supabase
    .from("competition_fixtures_public")
    .select("*")
    .eq("competition_type", "cup")
    .order("cup_code", { ascending: true })
    .order("cup_round", { ascending: true })
    .order("cup_match", { ascending: true });

  if (cupCode) query = query.eq("cup_code", cupCode);

  const { data, error } = await query;
  if (error) {
    console.error("loadCupFixtures:", error);
    return [];
  }
  return data || [];
}

export async function loadCupBracket(supabase, cupCode) {
  const { data, error } = await supabase
    .from("competition_cup_bracket_public")
    .select("*")
    .eq("cup_code", cupCode)
    .order("round_no", { ascending: true })
    .order("match_no", { ascending: true })
    .order("cup_leg", { ascending: true });

  if (error) {
    console.error("loadCupBracket:", error);
    return [];
  }
  return data || [];
}

export async function loadCupQualified(supabase, cupCode) {
  if (cupCode === "premier_challenge") {
    const seasonId = (
      await supabase
        .from("competition_seasons")
        .select("id")
        .eq("status", "active")
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle()
    ).data?.id;
    if (!seasonId) return [];
    const { data, error } = await supabase.rpc("competition_qualify_premier_challenge", {
      p_season_id: seasonId,
    });
    if (error) {
      console.error("loadCupQualified premier_challenge:", error);
      return [];
    }
    return Array.isArray(data) ? data : [];
  }

  const { data, error } = await supabase
    .from("competition_cup_qualified_public")
    .select("club_short_name")
    .eq("cup_code", cupCode);

  if (error) {
    console.error("loadCupQualified:", error);
    return [];
  }
  return (data || []).map((r) => r.club_short_name);
}

export function groupCupBracketByRound(nodes) {
  const map = new Map();
  for (const n of nodes || []) {
    if (!map.has(n.round_no)) map.set(n.round_no, []);
    map.get(n.round_no).push(n);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round_no, matches]) => ({
      round_no,
      matches: matches.sort((a, b) => {
        const ma = a.match_no || 0;
        const mb = b.match_no || 0;
        if (ma !== mb) return ma - mb;
        return (a.cup_leg || 1) - (b.cup_leg || 1);
      }),
    }));
}

/** Ties in a bracket round (leg 1 + leg 2 share the same match_no). */
export function cupRoundTieCount(matches) {
  return new Set((matches || []).map((m) => m.match_no)).size;
}

/** Super8 & Bowl QF: one round, two legs (Sep + Oct). */
export function isTwoLegCupQuarterFinal(cupCode, roundNo) {
  return (cupCode === "super8" || cupCode === "bowl") && roundNo === 1;
}

/** Placeholder leg-2 node when bracket data predates the two-leg schedule. */
export function syntheticCupLeg2Node(leg1) {
  if (!leg1) return null;
  return {
    ...leg1,
    id: null,
    cup_leg: 2,
    leg1_node_id: leg1.id,
    fixture_id: null,
    fixture_status: null,
    home_goals: null,
    away_goals: null,
    winner_club_short_name: null,
    winner_club_name: null,
    home_club_short_name: leg1.away_club_short_name,
    home_club_name: leg1.away_club_name,
    away_club_short_name: leg1.home_club_short_name,
    away_club_name: leg1.home_club_name,
    round_gpsl_month: "october",
    fixture_gpsl_month: "october",
  };
}

/** Pull mis-placed leg-2 QF nodes (old schedule used round_no 2) into round 1. */
export function preprocessCupBracketRounds(nodes, cupCode) {
  let rounds = groupCupBracketByRound(nodes);

  if (cupCode === "league_cup") {
    const firstRoundNo = rounds[0]?.round_no ?? 1;
    rounds = rounds
      .map((round) => ({
        ...round,
        matches:
          round.round_no === firstRoundNo
            ? round.matches.filter(
                (m) =>
                  m.home_club_short_name ||
                  m.away_club_short_name ||
                  m.winner_club_short_name ||
                  m.fixture_id
              )
            : round.matches,
      }))
      .filter((round) => round.matches.length > 0);
  }

  if (cupCode !== "super8" && cupCode !== "bowl") return rounds;

  const orphanLeg2 = [];
  const out = [];

  for (const round of rounds) {
    const orphans = round.matches.filter(
      (m) => round.round_no !== 1 && m.leg1_node_id
    );
    const keep = round.matches.filter((m) => !orphans.includes(m));
    orphanLeg2.push(...orphans);
    if (keep.length) out.push({ ...round, matches: keep });
  }

  if (!orphanLeg2.length) return out.length ? out : rounds;

  let qf = out.find((r) => r.round_no === 1);
  if (!qf) {
    qf = { round_no: 1, matches: [] };
    out.unshift(qf);
  }
  qf.matches = [...qf.matches, ...orphanLeg2];
  return out.sort((a, b) => a.round_no - b.round_no);
}

/** Group bracket nodes into ties (leg1 + leg2) for two-legged QF. */
export function groupCupBracketTies(matches, cupCode, roundNo) {
  const rows = matches || [];
  if (!isTwoLegCupQuarterFinal(cupCode, roundNo)) {
    return rows.map((m) => ({
      match_no: m.match_no,
      leg1: m,
      leg2: null,
      twoLeg: false,
    }));
  }

  const leg1Nodes = rows.filter(
    (m) => !m.leg1_node_id && (m.cup_leg || 1) === 1
  );
  const leg2Nodes = rows.filter((m) => m.leg1_node_id || (m.cup_leg || 1) === 2);
  const leg2ByLeg1Id = new Map(
    leg2Nodes.filter((m) => m.leg1_node_id).map((m) => [m.leg1_node_id, m])
  );
  const leg2ByMatchNo = new Map(leg2Nodes.map((m) => [m.match_no, m]));

  const matchNos = [...new Set(rows.map((m) => m.match_no))].sort(
    (a, b) => a - b
  );

  return matchNos.map((matchNo) => {
    const leg1 =
      leg1Nodes.find((m) => m.match_no === matchNo) ||
      rows.find((m) => m.match_no === matchNo && !m.leg1_node_id);
    let leg2 = leg1
      ? leg2ByLeg1Id.get(leg1.id) || leg2ByMatchNo.get(matchNo)
      : null;
    if (!leg2 && leg1) leg2 = syntheticCupLeg2Node(leg1);
    return { match_no: matchNo, leg1, leg2, twoLeg: true };
  });
}

function pendingCupFix(node, extras) {
  if (!node || node.fixture_status === "played") return null;
  const fix = extras?.fixturesById?.get(Number(node.fixture_id));
  if (!fix || String(fix.submission_status || "").toLowerCase() !== "pending") return null;
  if (fix.proposed_home_goals == null || fix.proposed_away_goals == null) return null;
  return fix;
}

/** One club has entered a cup score. It shows on the bracket until the opponent rejects it. */
export function cupResultPending(node, extras) {
  return Boolean(pendingCupFix(node, extras));
}

/** Winner of one entered cup score, before the opponent confirms. Null when the tie is still level and no shootout winner was named. */
export function cupPendingWinner(node, extras) {
  const fix = pendingCupFix(node, extras);
  if (!fix || node?.winner_club_short_name) return null;
  const home = Number(fix.proposed_et_home_goals ?? fix.proposed_home_goals);
  const away = Number(fix.proposed_et_away_goals ?? fix.proposed_away_goals);
  if (!Number.isFinite(home) || !Number.isFinite(away)) return null;
  let key = null;
  if (home > away) key = node.home_club_short_name;
  else if (away > home) key = node.away_club_short_name;
  else key = fix.proposed_pen_winner_club || null;
  if (!key) return null;
  const name =
    normalizeClubKey(key) === normalizeClubKey(node.home_club_short_name)
      ? node.home_club_name
      : node.away_club_name;
  return { key, name: name || key };
}

function cupLegGoals(node, extras) {
  if (!node) return null;
  const fid = Number(node.fixture_id);
  if (!fid) return null;
  const pending = pendingCupFix(node, extras);
  if (node.fixture_status !== "played" && !pending) return null;
  const sub = extras?.submissionsByFixture?.get(fid);
  const fix = extras?.fixturesById?.get(fid);
  const home = pending
    ? Number(pending.proposed_et_home_goals ?? pending.proposed_home_goals)
    : Number(sub?.home_goals ?? node.home_goals ?? fix?.home_goals);
  const away = pending
    ? Number(pending.proposed_et_away_goals ?? pending.proposed_away_goals)
    : Number(sub?.away_goals ?? node.away_goals ?? fix?.away_goals);
  if (!Number.isFinite(home) || !Number.isFinite(away)) return null;
  return { home, away };
}

/** Aggregate score for a two-legged tie (leg1 home club = tie "home"). */
export function cupTwoLegAggregate(leg1, leg2, extras) {
  if (!leg1) return null;
  const g1 = cupLegGoals(leg1, extras);
  const g2 = leg2 ? cupLegGoals(leg2, extras) : null;
  if (!g1 && !g2) return null;

  const homeAgg = (g1?.home ?? 0) + (g2?.away ?? 0);
  const awayAgg = (g1?.away ?? 0) + (g2?.home ?? 0);
  const tieHome = leg1.home_club_short_name;
  const tieAway = leg1.away_club_short_name;

  let winnerKey = null;
  let winnerName = null;
  if (g1 && g2) {
    if (homeAgg > awayAgg) {
      winnerKey = tieHome;
      winnerName = leg1.home_club_name || tieHome;
    } else if (awayAgg > homeAgg) {
      winnerKey = tieAway;
      winnerName = leg1.away_club_name || tieAway;
    } else {
      const pen = pendingCupFix(leg2, extras)?.proposed_pen_winner_club;
      if (pen) {
        winnerKey = pen;
        winnerName =
          normalizeClubKey(pen) === normalizeClubKey(tieHome)
            ? leg1.home_club_name || tieHome
            : leg1.away_club_name || tieAway;
      }
    }
  } else if (leg2?.winner_club_name) {
    winnerName = leg2.winner_club_name;
    winnerKey = leg2.winner_club_short_name;
  }

  return {
    homeClub: leg1.home_club_name || tieHome || "TBD",
    awayClub: leg1.away_club_name || tieAway || "TBD",
    homeAgg,
    awayAgg,
    leg1Played: !!g1,
    leg2Played: !!g2,
    complete: !!g1 && !!g2,
    winnerKey,
    winnerName,
  };
}

/** Knockout round name from teams still in the competition (2 × ties in that round). */
export function cupRoundLabel(matchCount) {
  const teams = (Number(matchCount) || 0) * 2;
  if (teams === 2) return "Final";
  if (teams === 4) return "Semi-final";
  if (teams === 8) return "Quarter-final";
  if (teams === 16) return "Last 16";
  if (teams === 32) return "Round of 32";
  if (teams === 64) return "Round of 64";
  if (teams > 0) return `Round of ${teams}`;
  return "Round";
}

/** Confirmed scores + gate/prize lines for cup bracket cards. */
export async function loadCupMatchExtras(supabase, fixtureIds) {
  const ids = [...new Set((fixtureIds || []).map((id) => Number(id)).filter(Boolean))];
  const empty = {
    submissionsByFixture: new Map(),
    financeByFixture: new Map(),
    fixturesById: new Map(),
  };
  if (!ids.length) return empty;

  const pubCols =
    "id, home_goals, away_goals, home_club_short_name, away_club_short_name, status, " +
    "competition_type, cup_code, cup_round, cup_match, cup_leg, " +
    "schedule_status, agreed_kickoff_at, schedule_pending_proposal_id, " +
    "schedule_home_proposal_count, schedule_away_proposal_count, " +
    "schedule_discord_hint, schedule_response_due_at, schedule_response_required_club, " +
    "home_checked_in, away_checked_in, manual_black_box, is_catch_up, is_admin_replay, " +
    "submission_id, submission_status, submitted_by_club, " +
    "proposed_home_goals, proposed_away_goals, proposed_et_home_goals, " +
    "proposed_et_away_goals, proposed_pen_winner_club";

  const [subsRes, ledgerRes, fixRes, pubRes] = await Promise.all([
    supabase
      .from("competition_result_submissions")
      .select(
        "fixture_id, home_goals, away_goals, et_home_goals, et_away_goals, pen_winner_club_short_name"
      )
      .in("fixture_id", ids)
      .eq("status", "confirmed"),
    supabase
      .from("competition_finance_ledger_public")
      .select("fixture_id, club_short_name, club_name, entry_type, amount, description")
      .in("fixture_id", ids)
      .in("entry_type", ["gate_cup_share", "prize", "prize_cup", "tv_revenue"]),
    supabase
      .from("competition_fixtures")
      .select(
        "id, cup_pen_winner_club_short_name, home_goals, away_goals, home_club_short_name, away_club_short_name, status"
      )
      .in("id", ids),
    supabase.from("competition_fixtures_public").select(pubCols).in("id", ids),
  ]);

  if (subsRes.error) console.error("loadCupMatchExtras submissions:", subsRes.error);
  if (ledgerRes.error) console.error("loadCupMatchExtras ledger:", ledgerRes.error);
  if (fixRes.error) console.error("loadCupMatchExtras fixtures:", fixRes.error);
  if (pubRes.error) console.error("loadCupMatchExtras fixtures_public:", pubRes.error);

  const submissionsByFixture = new Map();
  for (const row of subsRes.data || []) {
    submissionsByFixture.set(Number(row.fixture_id), row);
  }

  const financeByFixture = new Map();
  for (const row of ledgerRes.data || []) {
    const fid = Number(row.fixture_id);
    if (!financeByFixture.has(fid)) financeByFixture.set(fid, []);
    financeByFixture.get(fid).push(row);
  }

  const fixturesById = new Map();
  for (const row of fixRes.data || []) {
    fixturesById.set(Number(row.id), { ...row });
  }
  for (const row of pubRes.data || []) {
    const id = Number(row.id);
    fixturesById.set(id, { ...(fixturesById.get(id) || {}), ...row });
  }

  return { submissionsByFixture, financeByFixture, fixturesById };
}

export function formatCupScoreLines(match, extras) {
  const fid = Number(match.fixture_id);
  const pending = pendingCupFix(match, extras);
  if (!fid || (match.fixture_status !== "played" && !pending)) return null;

  const sub = extras?.submissionsByFixture?.get(fid);
  const fix = extras?.fixturesById?.get(fid);
  const penClub = pending
    ? pending.proposed_pen_winner_club
    : sub?.pen_winner_club_short_name || fix?.cup_pen_winner_club_short_name || null;

  const home90 = pending ? pending.proposed_home_goals : sub?.home_goals ?? match.home_goals;
  const away90 = pending ? pending.proposed_away_goals : sub?.away_goals ?? match.away_goals;
  const etHome = pending ? pending.proposed_et_home_goals : sub?.et_home_goals;
  const etAway = pending ? pending.proposed_et_away_goals : sub?.et_away_goals;
  const hasEt = etHome != null && etAway != null;

  const lines = [];
  if (home90 != null && away90 != null) {
    lines.push({ label: "90 min", text: `${home90}–${away90}` });
  }
  if (hasEt) {
    lines.push({
      label: "After ET",
      text: `${etHome}–${etAway}`,
    });
  }
  if (penClub) {
    let penName = penClub;
    if (normalizeClubKey(penClub) === normalizeClubKey(match.home_club_short_name)) {
      penName = match.home_club_name || penClub;
    } else if (normalizeClubKey(penClub) === normalizeClubKey(match.away_club_short_name)) {
      penName = match.away_club_name || penClub;
    }
    lines.push({ label: "Pens", text: `${penName} won` });
  } else if (match.winner_club_name && !hasEt) {
    lines.push({ label: "Winner", text: match.winner_club_name });
  } else if (match.winner_club_name && hasEt) {
    const etH = Number(etHome);
    const etA = Number(etAway);
    if (etH !== etA) {
      lines.push({ label: "Winner", text: match.winner_club_name });
    }
  } else if (pending) {
    const entered = cupPendingWinner(match, extras);
    if (entered?.name) {
      lines.push({ label: "Winner", text: `${entered.name} (can still be rejected)` });
    }
  }

  return lines.length ? lines : null;
}

export function formatCupMatchFinance(match, extras) {
  const fid = Number(match.fixture_id);
  const rows = extras?.financeByFixture?.get(fid) || [];
  if (!rows.length) return [];

  const byClub = new Map();
  for (const row of rows) {
    const key = row.club_short_name;
    if (!byClub.has(key)) {
      byClub.set(key, { club: row.club_name || key, gate: 0, prize: 0, tv: 0 });
    }
    const bucket = byClub.get(key);
    const amt = Number(row.amount) || 0;
    if (row.entry_type === "gate_cup_share") bucket.gate += amt;
    else if (row.entry_type === "prize" || row.entry_type === "prize_cup") bucket.prize += amt;
    else if (row.entry_type === "tv_revenue") bucket.tv += amt;
  }

  return [...byClub.values()].filter((c) => c.gate > 0 || c.prize > 0 || c.tv > 0);
}

export async function loadFixtureCountsForSeason(supabase, seasonId) {
  const { data, error } = await supabase
    .from("competition_fixtures")
    .select("division")
    .eq("season_id", seasonId)
    .eq("competition_type", "league");

  if (error) {
    console.error("loadFixtureCountsForSeason:", error);
    return {};
  }

  const counts = {};
  for (const div of LEAGUE_DIVISIONS) counts[div] = 0;
  for (const row of data || []) {
    counts[row.division] = (counts[row.division] || 0) + 1;
  }
  return counts;
}

export function clubsInDivision(registrations, division) {
  return registrations
    .filter((r) => r.division === division)
    .sort((a, b) =>
      (a.club_name || a.club_short_name).localeCompare(
        b.club_name || b.club_short_name
      )
    );
}

export function slotsFromRegistrations(registrations, division, seasonOrRuleset = "s1") {
  const clubs = clubsInDivision(registrations, division);
  const byPos = new Map();
  for (const row of clubs) {
    if (row.league_position) byPos.set(row.league_position, row);
  }

  const n = divisionTeamCount(division, seasonOrRuleset);
  const slots = [];
  for (let pos = 1; pos <= n; pos += 1) {
    const row = byPos.get(pos);
    slots.push({
      position: pos,
      club_short_name: row?.club_short_name || "",
      club_name: row?.club_name || "",
    });
  }
  return slots;
}

export function groupFixturesByMatchday(fixtures) {
  const map = new Map();
  for (const f of fixtures) {
    if (!map.has(f.matchday)) map.set(f.matchday, []);
    map.get(f.matchday).push(f);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([matchday, rows]) => ({ matchday, fixtures: rows }));
}

/** Vacant v vacant league match: played, no score (fixture views may not expose is_void). */
export function isVoidFixture(f) {
  if (!f || f.status !== "played") return false;
  if (f.is_void) return true;
  return (
    (f.competition_type || "league") === "league" &&
    !f.cup_code &&
    f.home_goals == null &&
    f.away_goals == null
  );
}

export function formatFixtureScore(f, clubIdentity = null) {
  if (isVoidFixture(f)) return "Void";
  if (f.status === "played" && f.home_goals != null && f.away_goals != null) {
    return `${f.home_goals} – ${f.away_goals}`;
  }
  if (
    f.submission_status === "pending" &&
    f.proposed_home_goals != null &&
    f.proposed_away_goals != null
  ) {
    return `${f.proposed_home_goals} – ${f.proposed_away_goals}?`;
  }
  return "–";
}

/**
 * @param {object|string} clubIdentity — ShortName string or { short, name }
 */
export function fixtureInvolvesClub(f, clubIdentity) {
  if (!clubIdentity || !f) return false;

  const short =
    typeof clubIdentity === "string"
      ? normalizeClubKey(clubIdentity)
      : normalizeClubKey(clubIdentity.short);
  const fullName =
    typeof clubIdentity === "string"
      ? ""
      : (clubIdentity.name || "").trim();

  const homeS = normalizeClubKey(f.home_club_short_name);
  const awayS = normalizeClubKey(f.away_club_short_name);
  if (short && (homeS === short || awayS === short)) return true;

  if (fullName) {
    const homeN = (f.home_club_name || "").trim();
    const awayN = (f.away_club_name || "").trim();
    if (homeN === fullName || awayN === fullName) return true;
    const key = fullName.toLowerCase();
    if (
      homeN.toLowerCase() === key ||
      awayN.toLowerCase() === key
    ) {
      return true;
    }
  }

  return false;
}

export async function submitFixtureResult(
  supabase,
  fixtureId,
  homeGoals,
  awayGoals,
  playerStats = [],
  cupExtra = null
) {
  // Always pass cup ET/pen args (null for league / score-only) so PostgREST picks the
  // single 7-arg RPC, not the legacy 4-arg overload.
  return supabase.rpc("competition_submit_result", {
    p_fixture_id: fixtureId,
    p_home_goals: homeGoals,
    p_away_goals: awayGoals,
    p_player_stats: playerStats ?? [],
    p_et_home_goals: cupExtra?.etHome ?? null,
    p_et_away_goals: cupExtra?.etAway ?? null,
    p_pen_winner_club: cupExtra?.penWinner ?? null,
  });
}

export async function loadPlayerSeasonStats(supabase, division = null) {
  let query = supabase
    .from("competition_player_season_stats_public")
    .select("*")
    .order("goals", { ascending: false })
    .order("assists", { ascending: false });

  if (division) query = query.eq("division", division);

  const { data, error } = await query;
  if (error) {
    console.error("loadPlayerSeasonStats:", error);
    return [];
  }
  return data || [];
}

export async function loadPlayerCupStats(supabase, cupCode = null) {
  let query = supabase.from("competition_player_cup_stats_public").select("*");

  if (cupCode) query = query.eq("cup_code", cupCode);

  const { data, error } = await query;
  if (error) {
    console.error("loadPlayerCupStats:", error);
    return [];
  }
  return data || [];
}

export async function loadInternationalPlayerStats(supabase) {
  const { data, error } = await supabase
    .from("international_player_career_public")
    .select("*")
    .order("goals", { ascending: false });

  if (error) {
    console.error("loadInternationalPlayerStats:", error);
    return [];
  }
  return data || [];
}

function squadStatNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** World Cup is international. Club cups stay in the squad totals. */
function isWorldCupCode(cupCode) {
  const code = String(cupCode || "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return code === "world_cup" || code === "worldcup" || code.includes("world_cup");
}

/**
 * League row plus every domestic cup row for the same player at this club.
 * Appearances, goals and assists add up. Average rating is weighted by apps.
 */
export function mergeSquadCompetitionStats(leagueRows, cupRows) {
  const map = new Map();

  const add = (row, cup) => {
    if (!row?.player_id) return;
    if (cup && isWorldCupCode(row.cup_code)) return;
    const id = String(row.player_id);
    let acc = map.get(id);
    if (!acc) {
      acc = {
        ...row,
        appearances: 0,
        starts: 0,
        subs: 0,
        goals: 0,
        assists: 0,
        potm_awards: 0,
        clean_sheets: 0,
        avg_rating: null,
        _ratingWeight: 0,
        _ratedApps: 0,
      };
      map.set(id, acc);
    }
    const apps = squadStatNum(row.appearances);
    acc.appearances += apps;
    acc.starts += squadStatNum(row.starts);
    acc.subs += squadStatNum(row.subs);
    acc.goals += squadStatNum(row.goals);
    acc.assists += squadStatNum(row.assists);
    acc.potm_awards += squadStatNum(row.potm_awards);
    acc.clean_sheets += squadStatNum(row.clean_sheets);
    if (row.avg_rating != null && row.avg_rating !== "" && apps > 0) {
      acc._ratingWeight += Number(row.avg_rating) * apps;
      acc._ratedApps += apps;
    }
  };

  for (const row of leagueRows || []) add(row, false);
  for (const row of cupRows || []) add(row, true);

  const out = [];
  for (const acc of map.values()) {
    acc.avg_rating = acc._ratedApps
      ? Math.round((acc._ratingWeight / acc._ratedApps) * 100) / 100
      : null;
    delete acc._ratingWeight;
    delete acc._ratedApps;
    delete acc.cup_code;
    out.push(acc);
  }
  return out;
}

/** Squad page: league + cup stats for these Konami IDs at one club. World Cup excluded. */
export async function loadPlayerSeasonStatsForSquad(
  supabase,
  playerIds,
  clubShortName
) {
  const ids = (playerIds || []).map((id) => String(id)).filter(Boolean);
  if (!ids.length || !clubShortName) return [];

  const [leagueRes, cupRes] = await Promise.all([
    supabase
      .from("competition_player_season_stats_public")
      .select("*")
      .eq("club_short_name", clubShortName)
      .in("player_id", ids),
    supabase
      .from("competition_player_cup_stats_public")
      .select("*")
      .eq("club_short_name", clubShortName)
      .in("player_id", ids),
  ]);

  if (leagueRes.error) {
    console.error("loadPlayerSeasonStatsForSquad:", leagueRes.error);
    return [];
  }
  if (cupRes.error) {
    console.error("loadPlayerSeasonStatsForSquad cups:", cupRes.error);
  }

  return mergeSquadCompetitionStats(
    leagueRes.data || [],
    cupRes.error ? [] : cupRes.data || []
  );
}

export function statsMapByPlayerId(rows) {
  const map = new Map();
  for (const row of rows || []) {
    map.set(String(row.player_id), row);
  }
  return map;
}

/** Pending result row for opponent confirm UI (full ET / pen fields). */
export async function loadPendingSubmission(supabase, submissionId) {
  if (!submissionId) return null;

  const { data, error } = await supabase
    .from("competition_result_submissions")
    .select(
      "id, fixture_id, home_goals, away_goals, et_home_goals, et_away_goals, pen_winner_club_short_name, submitted_by_club, status"
    )
    .eq("id", submissionId)
    .eq("status", "pending")
    .maybeSingle();

  if (error) {
    console.error("loadPendingSubmission:", error);
    return null;
  }
  return data;
}

export async function confirmFixtureResult(
  supabase,
  submissionId,
  playerStats = []
) {
  return supabase.rpc("competition_confirm_result", {
    p_submission_id: submissionId,
    p_confirmer_player_stats: playerStats,
  });
}

export async function rejectFixtureResult(supabase, submissionId, reason = null) {
  return supabase.rpc("competition_reject_result", {
    p_submission_id: submissionId,
    p_reason: reason,
  });
}

/**
 * Month unlock / holiday-early gate shared by result submit and match simulation.
 * Does not require agreed kick-off or check-in.
 * @param {object} fixture
 * @param {string|{ short?: string }} clubIdentity
 * @param {{ calendar_configured?: boolean, active_gpsl_month?: string|null }|null} [calendarStatus]
 * @param {{ holidays?: object[], calendarMonths?: object[] }|null} [holidayContext]
 */
function fixtureOpenDuringBreak(fixture, calendarStatus) {
  const play = calendarStatus?.break_play_month;
  if (!play || !calendarStatus?.break_starts_at || !calendarStatus?.break_ends_at) return false;
  const now = Date.now();
  const start = new Date(calendarStatus.break_starts_at).getTime();
  const end = new Date(calendarStatus.break_ends_at).getTime();
  if (!(start <= now && now < end)) return false;
  const fSort = gpslMonthSortIndex(fixture?.gpsl_month);
  const pSort = gpslMonthSortIndex(play);
  return fSort != null && pSort != null && fSort <= pSort;
}

export function isFixtureMonthPlayable(
  fixture,
  clubIdentity,
  calendarStatus = null,
  holidayContext = null
) {
  if (!fixture) return false;
  if (!calendarStatus?.calendar_configured) return true;
  if (fixtureOpenDuringBreak(fixture, calendarStatus)) return true;

  const active = calendarStatus.active_gpsl_month;
  const inActiveMonth =
    active &&
    String(fixture.gpsl_month || "").toLowerCase() ===
      String(active).toLowerCase();
  const catchUp =
    fixture.is_catch_up === true || fixture.is_admin_replay === true;

  if (
    !inActiveMonth &&
    !catchUp &&
    !isFixtureHolidayPlayable(fixture, clubIdentity, holidayContext)
  ) {
    return false;
  }

  if (catchUp && !active) {
    return false;
  }

  return true;
}

/**
 * Instant result / Simulate match — same month unlock as submit, without kick-off window.
 * @param {object} fixture
 * @param {string|{ short?: string }} clubIdentity
 * @param {{ calendar_configured?: boolean, active_gpsl_month?: string|null }|null} [calendarStatus]
 * @param {{ holidays?: object[], calendarMonths?: object[] }|null} [holidayContext]
 * @param {{ allowWithoutInvolve?: boolean }|null} [opts]
 */
export function canSimulateMatchResult(
  fixture,
  clubIdentity,
  calendarStatus = null,
  holidayContext = null,
  opts = null
) {
  if (!fixture || !clubIdentity) return false;
  if (!opts?.allowWithoutInvolve && !fixtureInvolvesClub(fixture, clubIdentity)) {
    return false;
  }
  if (fixture.status !== "scheduled" || fixture.submission_id) return false;
  return isFixtureMonthPlayable(
    fixture,
    clubIdentity,
    calendarStatus,
    holidayContext
  );
}

/**
 * @param {object} fixture
 * @param {string|{ short?: string }} clubIdentity
 * @param {{ calendar_configured?: boolean, active_gpsl_month?: string|null }|null} [calendarStatus]
 * @param {{ holidays?: object[], calendarMonths?: object[] }|null} [holidayContext]
 */
/** True when results may be filed for this fixture’s GPSL month / later catch-up months. */
export function isFixtureResultMonthOpen(
  fixture,
  calendarStatus = null,
  holidayContext = null
) {
  if (!fixture) return false;
  if (!calendarStatus?.calendar_configured) return true;

  const active = calendarStatus.active_gpsl_month;
  if (!active) return fixtureOpenDuringBreak(fixture, calendarStatus);

  const fixMonth = String(fixture.gpsl_month || "").toLowerCase();
  const activeMonth = String(active).toLowerCase();
  if (fixMonth && fixMonth === activeMonth) return true;

  // Later active months while still unplayed (catch-up through subsequent locks)
  const playSort = gpslMonthSortIndex(fixture.gpsl_month);
  const activeSort = gpslMonthSortIndex(active);
  if (playSort != null && activeSort != null && activeSort > playSort) return true;

  // Catch-up / holiday early (column and/or RPC id list)
  if (fixture.is_catch_up === true || fixture.is_holiday_early === true) {
    return true;
  }
  if (holidayContext?.earlyFixtureIds instanceof Set) {
    const id = Number(fixture.id);
    if (Number.isFinite(id) && holidayContext.earlyFixtureIds.has(id)) {
      return true;
    }
  }

  return false;
}

/** Default matches public.match_schedule_checkin_minutes() (10). */
export const MATCH_CHECKIN_MINUTES = 10;

/** Default matches public.match_schedule_block_minutes() (30). */
export const MATCH_BLOCK_MINUTES = 30;

/** True when the 30-minute play window after kick-off has ended. */
export function isFixturePlayBlockEnded(fixture, blockMinutes = MATCH_BLOCK_MINUTES) {
  if (!fixture?.agreed_kickoff_at) return false;
  const mins = Number(blockMinutes);
  const block = Number.isFinite(mins) && mins > 0 ? mins : MATCH_BLOCK_MINUTES;
  const end = new Date(fixture.agreed_kickoff_at).getTime() + block * 60 * 1000;
  return Date.now() >= end;
}

/** True when agreed KO + check-in grace has passed. */
export function isFixtureCheckinWindowClosed(fixture, checkinMinutes = MATCH_CHECKIN_MINUTES) {
  if (!fixture?.agreed_kickoff_at) return false;
  const mins = Number(checkinMinutes);
  const grace = Number.isFinite(mins) && mins > 0 ? mins : MATCH_CHECKIN_MINUTES;
  const end =
    new Date(fixture.agreed_kickoff_at).getTime() + grace * 60 * 1000;
  return Date.now() >= end;
}

/**
 * After the 30-minute play window: exactly one side checked in, and I am in the fixture.
 * Either club may submit. The missed check-in is already fined.
 */
export function isOnesidedCheckinSubmitUnlock(fixture, clubIdentity) {
  if (!fixture || !clubIdentity) return false;
  if (fixture.manual_black_box === true) return false;
  if (fixture.status !== "scheduled") return false;
  if (fixture.schedule_status != null && fixture.schedule_status !== "agreed") {
    return false;
  }
  if (!fixture.agreed_kickoff_at) return false;
  if (!isFixturePlayBlockEnded(fixture)) return false;

  const homeIn = !!fixture.home_checked_in;
  const awayIn = !!fixture.away_checked_in;
  if (homeIn === awayIn) return false;
  return fixtureInvolvesClub(fixture, clubIdentity);
}

/**
 * After the 30-minute play window: neither side checked in, and I am in the fixture.
 * Both no-show penalties still apply; either club may submit if they played.
 */
export function isNeitherCheckinSubmitUnlock(fixture, clubIdentity) {
  if (!fixture || !clubIdentity) return false;
  if (fixture.manual_black_box === true) return false;
  if (fixture.status !== "scheduled") return false;
  if (fixture.schedule_status != null && fixture.schedule_status !== "agreed") {
    return false;
  }
  if (!fixture.agreed_kickoff_at) return false;
  if (!isFixturePlayBlockEnded(fixture)) return false;
  if (fixture.home_checked_in || fixture.away_checked_in) return false;
  return fixtureInvolvesClub(fixture, clubIdentity);
}

/** Onesided (checked-in) or both-miss unlock after the check-in window. */
export function isCheckinMissSubmitUnlock(fixture, clubIdentity) {
  return (
    isOnesidedCheckinSubmitUnlock(fixture, clubIdentity) ||
    isNeitherCheckinSubmitUnlock(fixture, clubIdentity)
  );
}

/**
 * Human reason a result cannot be submitted (or null if it can).
 * Keep in sync with canSubmitResult + match_schedule_assert_ready_to_play.
 * Both checked in inside the play window → submit as usual.
 * After the 30-minute play window, either club may submit a missed check-in.
 * The missed check-in fine still stands.
 */
export function whyCantSubmitResult(
  fixture,
  clubIdentity,
  calendarStatus = null,
  holidayContext = null
) {
  if (!fixture) return "Select a fixture first.";
  if (!clubIdentity) return "No club linked to this account.";
  if (!fixtureInvolvesClub(fixture, clubIdentity)) {
    return "That fixture is not one of yours.";
  }
  if (fixture.status !== "scheduled") {
    return "This fixture is not open for a new result.";
  }
  if (fixture.submission_id) {
    return "A result is already pending for this fixture — confirm or wait for your opponent.";
  }

  if (fixture.manual_black_box === true) {
    return null;
  }

  const sched = fixture.schedule_status;
  if (sched != null && sched !== "agreed") {
    if (sched === "unscheduled" || !sched) {
      return "Agree a kick-off time before submitting the result.";
    }
    return "Kick-off is not agreed yet — finish arranging the match first.";
  }

  if (sched === "agreed" && !fixture.agreed_kickoff_at) {
    return "Agreed kick-off time is missing — re-arrange the match.";
  }

  if (!fixture.home_checked_in || !fixture.away_checked_in) {
    if (isCheckinMissSubmitUnlock(fixture, clubIdentity)) {
      // Allowed — miss penalties still apply server-side
    } else {
      const homeLabel = fixture.home_club_name || fixture.home_club_short_name || "Home";
      const awayLabel = fixture.away_club_name || fixture.away_club_short_name || "Away";
      const myShort = String(clubIdentity.short || clubIdentity.ShortName || "")
        .trim()
        .toUpperCase();
      const home = String(fixture.home_club_short_name || "").trim().toUpperCase();
      const away = String(fixture.away_club_short_name || "").trim().toUpperCase();
      const homeIn = !!fixture.home_checked_in;
      const awayIn = !!fixture.away_checked_in;
      const iCheckedIn =
        (homeIn && myShort === home) || (awayIn && myShort === away);
      const oppCheckedIn =
        (homeIn && myShort === away) || (awayIn && myShort === home);

      if (
        iCheckedIn &&
        homeIn !== awayIn &&
        !isFixtureCheckinWindowClosed(fixture)
      ) {
        return "You checked in — waiting for opponent check-in (or for the check-in window to close).";
      }
      if (isFixtureCheckinWindowClosed(fixture) && !isFixturePlayBlockEnded(fixture)) {
        return "The 30-minute play window is still open. Result entry opens when it ends. Pick a new time on Schedule if the match was not played.";
      }
      if (oppCheckedIn && isFixturePlayBlockEnded(fixture)) {
        return "You missed check-in. Your fine and strike stand until a result for this kick-off is confirmed. Either club can enter the result if the match was played, or pick a new time on Schedule if it was not.";
      }
      if (
        !homeIn &&
        !awayIn &&
        !isFixtureCheckinWindowClosed(fixture)
      ) {
        return "Both clubs must check in before submitting (still needed: home and away).";
      }
      const missing = [
        !fixture.home_checked_in ? homeLabel : null,
        !fixture.away_checked_in ? awayLabel : null,
      ]
        .filter(Boolean)
        .join(" and ");
      return `Both clubs must check in before submitting (still needed: ${missing}).`;
    }
  }

  // Month open / later catch-up / holiday-early (before fixture GPSL month)
  if (
    !isFixtureResultMonthOpen(fixture, calendarStatus, holidayContext) &&
    !isFixtureMonthPlayable(
      fixture,
      clubIdentity,
      calendarStatus,
      holidayContext
    )
  ) {
    const month = fixture.gpsl_month || "its";
    const active = calendarStatus?.active_gpsl_month;
    return active
      ? `Result entry opens again when a GPSL month is active (fixture month: ${month}; current: ${active}).`
      : `Result entry is closed until a GPSL month is open (fixture month: ${month}).`;
  }

  return null;
}

export function canSubmitResult(
  fixture,
  clubIdentity,
  calendarStatus = null,
  holidayContext = null
) {
  return (
    whyCantSubmitResult(
      fixture,
      clubIdentity,
      calendarStatus,
      holidayContext
    ) == null
  );
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export function isFixtureHolidayPlayable(fixture, clubIdentity, ctx) {
  if (!fixture) return false;

  if (fixture.is_holiday_early === true) return true;

  if (ctx?.earlyFixtureIds instanceof Set) {
    const id = Number(fixture.id);
    if (Number.isFinite(id) && ctx.earlyFixtureIds.has(id)) return true;
  }

  if (!ctx?.holidays?.length || !ctx?.calendarMonths?.length) return false;

  const monthRow = ctx.calendarMonths.find(
    (m) =>
      String(m.gpsl_month || "").toLowerCase() ===
      String(fixture.gpsl_month || "").toLowerCase()
  );
  if (!monthRow?.unlock_at || !monthRow?.lock_at) return false;

  const now = Date.now();
  const unlock = new Date(monthRow.unlock_at).getTime();
  const lock = new Date(monthRow.lock_at).getTime();

  if (now >= lock) return false;
  if (now >= unlock && now < lock) return false;

  const me =
    typeof clubIdentity === "string"
      ? normalizeClubKey(clubIdentity)
      : normalizeClubKey(clubIdentity.short);

  for (const h of ctx.holidays) {
    if (normalizeClubKey(h.club_short_name) !== me) continue;

    const hStart = new Date(h.starts_at).getTime();
    const hEnd = new Date(h.ends_at).getTime();
    const bookStart = new Date(h.created_at).getTime();

    if (now < bookStart || now >= hEnd) continue;
    if (!rangesOverlap(hStart, hEnd, unlock, lock)) continue;

    return true;
  }

  return false;
}

export function needsInboxConfirm(fixture, clubIdentity) {
  if (!fixture || !clubIdentity) return false;
  if (!fixtureInvolvesClub(fixture, clubIdentity)) return false;
  const me =
    typeof clubIdentity === "string"
      ? normalizeClubKey(clubIdentity)
      : normalizeClubKey(clubIdentity.short);
  return (
    fixture.submission_status === "pending" &&
    fixture.submitted_by_club &&
    normalizeClubKey(fixture.submitted_by_club) !== me
  );
}

/** Clubs whose league-point adjustments still net below zero this season. */
export async function loadPointsDeductedByClub(supabase) {
  const { data, error } = await supabase
    .from("competition_points_deducted_public")
    .select("season_id, club_short_name, pts_deducted");
  if (error) {
    console.error("loadPointsDeductedByClub:", error);
    return new Map();
  }
  const map = new Map();
  for (const row of data || []) {
    map.set(
      `${row.season_id}:${row.club_short_name}`,
      Number(row.pts_deducted) || 0
    );
  }
  return map;
}

export async function loadStandings(supabase, division = null) {
  let query = supabase
    .from("competition_standings_public")
    .select("*")
    .order("table_position", { ascending: true });

  if (division) query = query.eq("division", division);

  const { data, error } = await query;
  if (error) {
    console.error("loadStandings:", error);
    return [];
  }
  return data || [];
}

/** Standings with league_prize_amount + league_prize_paid (requires competition_league_prizes.sql). */
export async function loadStandingsWithPrizes(supabase, division = null) {
  let query = supabase
    .from("competition_standings_prizes_public")
    .select("*")
    .order("table_position", { ascending: true });

  if (division) query = query.eq("division", division);

  const { data, error } = await query;
  if (error) {
    console.error("loadStandingsWithPrizes:", error);
    return loadStandings(supabase, division);
  }
  return data || [];
}

/** League table including a score that one club has entered and the other has not confirmed yet. */
export async function loadLiveStandingsWithPrizes(supabase, division = null) {
  let query = supabase
    .from("competition_standings_prizes_live")
    .select("*")
    .order("table_position", { ascending: true });

  if (division) query = query.eq("division", division);

  const { data, error } = await query;
  if (error) {
    console.error("loadLiveStandingsWithPrizes:", error);
    return loadStandingsWithPrizes(supabase, division);
  }
  return data || [];
}

/** Prestige cup qualification from final league position. */
export function prestigeCupForPosition(division, position, seasonOrRuleset = "s1") {
  if (division === "superleague") {
    if (position <= 8) return "Super8";
    if (position <= 16) return "Plate";
    if (position <= 20) return "Shield";
    return null;
  }
  if (isSeason2Championship(seasonOrRuleset)) {
    if (position <= 2) return "Plate";
    if (position >= 3 && position <= 7) return "Shield";
    if (position >= 8 && position <= 10) return "Bowl";
    return null;
  }
  if (position <= 4) return "Plate";
  if (position >= 5 && position <= 15) return "Shield";
  if (position >= 18) return "Bowl";
  return null;
}

const CH_PLAYOFF_DIVISIONS = ["championship_a", "championship_b"];

/** CH 16v17 Shield/Bowl playoff results saved in admin (per division). */
export function parseShieldSpoonPlayoffQualifiers(rows) {
  const map = {
    championship_a: {},
    championship_b: {},
  };
  for (const row of rows || []) {
    if (!map[row.division]) continue;
    if (row.cup_code === "shield") map[row.division].shield = row.club_short_name;
    if (row.cup_code === "bowl") map[row.division].bowl = row.club_short_name;
  }
  return map;
}

export async function loadShieldSpoonPlayoffQualifiers(supabase, seasonId) {
  const empty = parseShieldSpoonPlayoffQualifiers([]);
  if (!seasonId) return empty;

  const { data, error } = await supabase
    .from("competition_cup_manual_qualifiers")
    .select("division, cup_code, club_short_name")
    .eq("season_id", seasonId)
    .in("division", CH_PLAYOFF_DIVISIONS)
    .in("cup_code", ["shield", "bowl"]);

  if (error) {
    console.error("loadShieldSpoonPlayoffQualifiers:", error);
    return empty;
  }
  return parseShieldSpoonPlayoffQualifiers(data);
}

/** Prestige cup for one club — uses CH 16v17 playoff result when table position alone is ambiguous (s1 only). */
export function prestigeCupForStanding(
  division,
  position,
  clubShortName,
  playoffQualifiers = null,
  seasonOrRuleset = "s1"
) {
  const fromTable = prestigeCupForPosition(division, position, seasonOrRuleset);
  if (fromTable) return fromTable;

  if (isSeason2Championship(seasonOrRuleset)) return null;

  if (
    !CH_PLAYOFF_DIVISIONS.includes(division) ||
    (position !== 16 && position !== 17)
  ) {
    return null;
  }

  const divQ = playoffQualifiers?.[division];
  if (!divQ) return null;

  const me = normalizeClubKey(clubShortName);
  if (divQ.shield && normalizeClubKey(divQ.shield) === me) return "Shield";
  if (divQ.bowl && normalizeClubKey(divQ.bowl) === me) return "Bowl";
  return null;
}

/**
 * Status column: Champion (1st) · prestige cup · league movement.
 * SuperLeague places 17–20 qualify for Shield.
 */
export function statusForPosition(division, position) {
  return statusForStanding(division, position, null, null);
}

export function statusForStanding(
  division,
  position,
  clubShortName,
  playoffQualifiers = null,
  seasonOrRuleset = "s1"
) {
  const tags = [];
  if (position === 1) tags.push("Champion");
  if (position === 2) tags.push("Runner-up");

  const playoffCup =
    clubShortName && playoffQualifiers
      ? prestigeCupForStanding(
          division,
          position,
          clubShortName,
          playoffQualifiers,
          seasonOrRuleset
        )
      : null;
  const cup =
    playoffCup || prestigeCupForPosition(division, position, seasonOrRuleset);
  if (cup) tags.push(cup);

  if (division === "superleague") {
    if (position >= 16 && position <= 17) tags.push("SL playoff");
    if (position >= 18) tags.push("Relegation");
    return tags;
  }

  if (isSeason2Championship(seasonOrRuleset)) {
    if (position === 1) tags.push("Promotion");
    if (position >= 2 && position <= 5) tags.push("Playoffs");
    return tags;
  }

  if (position >= 16 && position <= 17 && !playoffCup) tags.push("Shield/Bowl PO");
  if (position <= 2) tags.push("Promotion");
  if (position >= 3 && position <= 6) tags.push("Playoffs");
  return tags;
}

/** @deprecated Use statusForPosition — kept for callers expecting the old name. */
export function zonesForPosition(division, position) {
  return statusForPosition(division, position);
}

/** Left bar colour: prestige cup (Super8 / Plate / Shield / Bowl). */
export function prestigeBarKey(division, position) {
  return prestigeBarKeyForStanding(division, position, null, null);
}

export function prestigeBarKeyForStanding(
  division,
  position,
  clubShortName,
  playoffQualifiers = null
) {
  const cup = prestigeCupForStanding(
    division,
    position,
    clubShortName,
    playoffQualifiers
  );
  return cup ? cup.toLowerCase() : "none";
}

/** Row background tint: league outcome (champion, promotion, relegation, etc.). */
export function leagueTintKey(division, position, seasonOrRuleset = "s1") {
  if (position === 1) return "champion";
  if (position === 2) return "runner_up";
  if (division === "superleague") {
    if (position >= 18) return "relegation";
    if (position >= 16) return "playoff";
    return "safe";
  }
  if (isSeason2Championship(seasonOrRuleset)) {
    if (position === 1) return "promotion";
    if (position >= 2 && position <= 5) return "playoffs";
    if (position >= 8) return "bowl";
    return "safe";
  }
  if (position >= 18) return "bowl";
  if (position >= 16) return "playoff";
  if (position >= 3 && position <= 6) return "playoffs";
  if (position <= 2) return "promotion";
  return "safe";
}

/** @deprecated Use prestigeBarKey — kept for any legacy callers. */
export function primaryZoneKey(division, position) {
  const key = prestigeBarKey(division, position);
  return key === "none" ? "plate" : key;
}

/** League movement boundary (relegation / playoff lines). */
export function leagueBoundaryKey(division, position) {
  if (division === "superleague") {
    if (position >= 18) return "relegation";
    if (position >= 16) return "playoff";
    return "safe";
  }
  if (position >= 18) return "bowl";
  if (position >= 16) return "playoff";
  if (position >= 3 && position <= 6) return "playoffs";
  if (position <= 2) return "promotion";
  return "mid";
}

export function formatFormHtml(formStr) {
  if (!formStr) return "—";
  return [...formStr]
    .map((ch) =>
      ch === "-"
        ? `<span class="form-v" title="Void (no owner either side)">–</span>`
        : `<span class="form-${ch.toLowerCase()}">${ch}</span>`
    )
    .join("");
}

/**
 * Sort standings rows for display / venue tables.
 * Vacant clubs (no owner_id) sink below every occupied club, A–Z among themselves
 * (points ignored). Occupied clubs: pts → GD → GF → name.
 * When a club is claimed again, they return to merit order.
 */
export function compareStandingsRows(a, b) {
  const aVacant =
    a?.is_vacant === true ||
    (a?.is_vacant !== false && clubIsVacant(a?.club_short_name));
  const bVacant =
    b?.is_vacant === true ||
    (b?.is_vacant !== false && clubIsVacant(b?.club_short_name));

  if (aVacant !== bVacant) return aVacant ? 1 : -1;

  const nameCmp = String(a?.club_name || "").localeCompare(
    String(b?.club_name || "")
  );
  if (aVacant && bVacant) return nameCmp;

  return (
    (b.pts ?? 0) - (a.pts ?? 0) ||
    (b.gd ?? 0) - (a.gd ?? 0) ||
    (b.gf ?? 0) - (a.gf ?? 0) ||
    nameCmp
  );
}

/**
 * Build home or away-only records from played league fixtures.
 * Keeps overall table_position for Status column; stats/form are venue-only.
 * When calendarStatus is provided, skips fixtures that do not yet count in
 * overall tables (early holiday results deferred until their GPSL month).
 */
export function buildVenueStandings(
  baseRows,
  fixtures,
  venue,
  calendarStatus = null
) {
  const byKey = new Map();
  for (const row of baseRows || []) {
    byKey.set(`${row.division}:${row.club_short_name}`, {
      season_id: row.season_id,
      division: row.division,
      club_short_name: row.club_short_name,
      club_name: row.club_name,
      table_position: row.table_position,
      official_table_position: row.official_table_position ?? row.table_position,
      pts_deducted: row.pts_deducted,
      league_prize_amount: row.league_prize_amount,
      league_prize_paid: row.league_prize_paid,
      mp: 0,
      w: 0,
      d: 0,
      l: 0,
      gf: 0,
      ga: 0,
      gd: 0,
      pts: 0,
      formEntries: [],
    });
  }

  const homeVenue = venue === "home";
  for (const f of fixtures || []) {
    if (f.competition_type !== "league") continue;
    const provisional =
      f.status !== "played" &&
      f.submission_status === "pending" &&
      f.proposed_home_goals != null &&
      f.proposed_away_goals != null;
    if (f.status !== "played" && !provisional) continue;
    const homeGoals = provisional ? Number(f.proposed_home_goals) : f.home_goals;
    const awayGoals = provisional ? Number(f.proposed_away_goals) : f.away_goals;
    const isVoid = !provisional && isVoidFixture(f);
    if (!isVoid && (homeGoals == null || awayGoals == null)) continue;

    // Same month-defer rule as the overall league table / season stats.
    if (calendarStatus) {
      if (isVoid) {
        const active = calendarStatus.active_gpsl_month;
        if (!active) continue;
        const fSort = gpslMonthSortIndex(f.gpsl_month);
        const aSort = gpslMonthSortIndex(active);
        if (fSort != null && aSort != null && fSort > aSort) continue;
      } else if (provisional) {
        if (!fixtureMonthIsOpen(f, calendarStatus)) continue;
      } else if (!fixtureCountsInTables(f, calendarStatus)) {
        continue;
      }
    }

    const club = homeVenue ? f.home_club_short_name : f.away_club_short_name;
    const key = `${f.division}:${club}`;
    const entry = byKey.get(key);
    if (!entry) continue;

    if (isVoid) {
      entry.mp += 1;
      entry.formEntries.push({ matchday: f.matchday, r: "-" });
      continue;
    }

    const gf = Number(homeVenue ? homeGoals : awayGoals);
    const ga = Number(homeVenue ? awayGoals : homeGoals);
    let r = "L";
    if (gf > ga) r = "W";
    else if (gf === ga) r = "D";

    entry.mp += 1;
    if (r === "W") {
      entry.w += 1;
      entry.pts += 3;
    } else if (r === "D") {
      entry.d += 1;
      entry.pts += 1;
    } else {
      entry.l += 1;
    }
    entry.gf += gf;
    entry.ga += ga;
    entry.formEntries.push({ matchday: f.matchday, r });
  }

  const rows = [];
  for (const entry of byKey.values()) {
    entry.gd = entry.gf - entry.ga;
    entry.form_last10 = entry.formEntries
      .sort((a, b) => a.matchday - b.matchday)
      .slice(-10)
      .map((x) => x.r)
      .join("");
    delete entry.formEntries;
    rows.push(entry);
  }
  return rows;
}

function leagueFixtureScore(fixture) {
  const provisional =
    fixture.status !== "played" &&
    fixture.submission_status === "pending" &&
    fixture.proposed_home_goals != null &&
    fixture.proposed_away_goals != null;
  if (fixture.status !== "played" && !provisional) return null;
  const homeGoals = provisional ? Number(fixture.proposed_home_goals) : fixture.home_goals;
  const awayGoals = provisional ? Number(fixture.proposed_away_goals) : fixture.away_goals;
  const isVoid = !provisional && isVoidFixture(fixture);
  if (!isVoid && (homeGoals == null || awayGoals == null)) return null;
  return { provisional, homeGoals, awayGoals, isVoid };
}

function leagueFixtureCountsNow(fixture, score, calendarStatus, includeLaterMonths) {
  if (includeLaterMonths || !calendarStatus) return true;
  if (score.isVoid) {
    const active = calendarStatus.active_gpsl_month;
    if (!active) return fixtureOpenDuringBreak(fixture, calendarStatus);
    const fSort = gpslMonthSortIndex(fixture.gpsl_month);
    const aSort = gpslMonthSortIndex(active);
    if (fSort == null || aSort == null) return true;
    return fSort <= aSort;
  }
  if (score.provisional) return fixtureMonthIsOpen(fixture, calendarStatus);
  return fixtureCountsInTables(fixture, calendarStatus);
}

function tallyOverallStandings(baseRows, fixtures, calendarStatus, includeLaterMonths) {
  const byKey = new Map();
  for (const row of baseRows || []) {
    byKey.set(`${row.division}:${row.club_short_name}`, {
      ...row,
      mp: 0,
      w: 0,
      d: 0,
      l: 0,
      gf: 0,
      ga: 0,
      gd: 0,
      pts: 0,
      formEntries: [],
    });
  }

  for (const fixture of fixtures || []) {
    if (fixture.competition_type !== "league") continue;
    const score = leagueFixtureScore(fixture);
    if (!score) continue;
    if (!leagueFixtureCountsNow(fixture, score, calendarStatus, includeLaterMonths)) continue;

    const sides = [
      [fixture.home_club_short_name, score.homeGoals, score.awayGoals],
      [fixture.away_club_short_name, score.awayGoals, score.homeGoals],
    ];
    for (const [club, gfRaw, gaRaw] of sides) {
      const entry = byKey.get(`${fixture.division}:${club}`);
      if (!entry) continue;
      entry.mp += 1;
      if (score.isVoid) {
        entry.formEntries.push({ matchday: fixture.matchday, r: "-" });
        continue;
      }
      const gf = Number(gfRaw);
      const ga = Number(gaRaw);
      let result = "L";
      if (gf > ga) {
        result = "W";
        entry.w += 1;
        entry.pts += 3;
      } else if (gf === ga) {
        result = "D";
        entry.d += 1;
        entry.pts += 1;
      } else {
        entry.l += 1;
      }
      entry.gf += gf;
      entry.ga += ga;
      entry.formEntries.push({ matchday: fixture.matchday, r: result });
    }
  }

  const rows = [];
  for (const entry of byKey.values()) {
    entry.gd = entry.gf - entry.ga;
    entry.form_last10 = entry.formEntries
      .sort((a, b) => a.matchday - b.matchday)
      .slice(-10)
      .map((item) => item.r)
      .join("");
    delete entry.formEntries;
    rows.push(entry);
  }
  return rows;
}

/**
 * Preview table that can include played results from later GPSL months.
 * Point adjustments stay the same as the official table. Prizes stay on the
 * official row so season-end money is not recalculated from the preview.
 */
export function buildOverallStandings(
  baseRows,
  fixtures,
  calendarStatus = null,
  { includeLaterMonths = false } = {}
) {
  const official = tallyOverallStandings(baseRows, fixtures, calendarStatus, false);
  const preview = includeLaterMonths
    ? tallyOverallStandings(baseRows, fixtures, calendarStatus, true)
    : official;
  const officialByKey = new Map(
    official.map((row) => [`${row.division}:${row.club_short_name}`, row])
  );
  const baseByKey = new Map(
    (baseRows || []).map((row) => [`${row.division}:${row.club_short_name}`, row])
  );

  const adjusted = preview.map((row) => {
    const key = `${row.division}:${row.club_short_name}`;
    const base = baseByKey.get(key) || row;
    const officialRow = officialByKey.get(key);
    const adj = (Number(base.pts) || 0) - (Number(officialRow?.pts) || 0);
    return {
      ...row,
      pts: (Number(row.pts) || 0) + adj,
      league_prize_amount: base.league_prize_amount,
      league_prize_paid: base.league_prize_paid,
      pts_deducted: base.pts_deducted,
      is_vacant: base.is_vacant,
      official_table_position: base.table_position,
    };
  });

  const groups = groupStandingsByDivision(adjusted);
  const ranked = [];
  for (const div of LEAGUE_DIVISIONS) {
    const sorted = [...(groups[div] || [])].sort(compareStandingsRows);
    sorted.forEach((row, idx) => {
      ranked.push({ ...row, table_position: idx + 1 });
    });
  }
  return ranked;
}

export function countLaterMonthTableResults(fixtures, calendarStatus = null) {
  let count = 0;
  for (const fixture of fixtures || []) {
    if (fixture.competition_type !== "league") continue;
    const score = leagueFixtureScore(fixture);
    if (!score) continue;
    if (!leagueFixtureCountsNow(fixture, score, calendarStatus, false)) count += 1;
  }
  return count;
}

/** Rank venue rows 1–20 per division (best home/away record first). */
export function rankVenueStandings(rows) {
  const groups = groupStandingsByDivision(rows);
  const ranked = [];
  for (const div of LEAGUE_DIVISIONS) {
    const sorted = [...(groups[div] || [])].sort(compareStandingsRows);
    sorted.forEach((row, idx) => {
      ranked.push({ ...row, venue_rank: idx + 1 });
    });
  }
  return ranked;
}

/**
 * Mini-table from each club's last 10 counting league results only
 * (pts / W / D / L / GF / GA / GD rebuilt from those games).
 */
export function buildFormStandings(baseRows, fixtures, calendarStatus = null) {
  const byKey = new Map();
  for (const row of baseRows || []) {
    byKey.set(`${row.division}:${row.club_short_name}`, {
      season_id: row.season_id,
      division: row.division,
      club_short_name: row.club_short_name,
      club_name: row.club_name,
      table_position: row.table_position,
      official_table_position: row.official_table_position ?? row.table_position,
      pts_deducted: 0,
      league_prize_amount: 0,
      league_prize_paid: false,
      formEntries: [],
    });
  }

  for (const f of fixtures || []) {
    if (f.competition_type !== "league") continue;
    const provisional =
      f.status !== "played" &&
      f.submission_status === "pending" &&
      f.proposed_home_goals != null &&
      f.proposed_away_goals != null;
    if (f.status !== "played" && !provisional) continue;
    const homeGoals = provisional ? Number(f.proposed_home_goals) : f.home_goals;
    const awayGoals = provisional ? Number(f.proposed_away_goals) : f.away_goals;
    const isVoid = !provisional && isVoidFixture(f);
    if (!isVoid && (homeGoals == null || awayGoals == null)) continue;

    if (calendarStatus) {
      if (isVoid) {
        const active = calendarStatus.active_gpsl_month;
        if (!active) continue;
        const fSort = gpslMonthSortIndex(f.gpsl_month);
        const aSort = gpslMonthSortIndex(active);
        if (fSort != null && aSort != null && fSort > aSort) continue;
      } else if (provisional) {
        if (!fixtureMonthIsOpen(f, calendarStatus)) continue;
      } else if (!fixtureCountsInTables(f, calendarStatus)) {
        continue;
      }
    }

    const md = Number(f.matchday) || 0;
    const sides = [
      {
        club: f.home_club_short_name,
        gf: isVoid ? null : Number(homeGoals),
        ga: isVoid ? null : Number(awayGoals),
      },
      {
        club: f.away_club_short_name,
        gf: isVoid ? null : Number(awayGoals),
        ga: isVoid ? null : Number(homeGoals),
      },
    ];
    for (const side of sides) {
      const key = `${f.division}:${side.club}`;
      const entry = byKey.get(key);
      if (!entry) continue;
      if (isVoid) {
        entry.formEntries.push({ matchday: md, r: "-", gf: 0, ga: 0, voided: true });
        continue;
      }
      let r = "L";
      if (side.gf > side.ga) r = "W";
      else if (side.gf === side.ga) r = "D";
      entry.formEntries.push({
        matchday: md,
        r,
        gf: side.gf,
        ga: side.ga,
        voided: false,
      });
    }
  }

  const rows = [];
  for (const entry of byKey.values()) {
    const last10 = entry.formEntries
      .sort((a, b) => a.matchday - b.matchday || String(a.r).localeCompare(String(b.r)))
      .slice(-10);
    let mp = 0;
    let w = 0;
    let d = 0;
    let l = 0;
    let gf = 0;
    let ga = 0;
    let pts = 0;
    for (const g of last10) {
      mp += 1;
      if (g.voided) continue;
      gf += g.gf;
      ga += g.ga;
      if (g.r === "W") {
        w += 1;
        pts += 3;
      } else if (g.r === "D") {
        d += 1;
        pts += 1;
      } else {
        l += 1;
      }
    }
    rows.push({
      ...entry,
      mp,
      w,
      d,
      l,
      gf,
      ga,
      gd: gf - ga,
      pts,
      form_last10: last10.map((x) => x.r).join(""),
      formEntries: last10,
    });
  }
  return rows;
}

/** Rank form (last 10) rows 1–n per division. */
export function rankFormStandings(rows) {
  const groups = groupStandingsByDivision(rows);
  const ranked = [];
  for (const div of LEAGUE_DIVISIONS) {
    const sorted = [...(groups[div] || [])].sort(compareStandingsRows);
    sorted.forEach((row, idx) => {
      ranked.push({ ...row, form_rank: idx + 1 });
    });
  }
  return ranked;
}

export function groupStandingsByDivision(rows) {
  const groups = {};
  for (const div of LEAGUE_DIVISIONS) groups[div] = [];
  for (const row of rows) {
    if (groups[row.division]) groups[row.division].push(row);
  }
  return groups;
}

export function formatMoney(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "₿ —";
  return `₿ ${n.toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
}

export const GATE_ENTRY_LABELS = {
  gate_league_home: "Gate receipts (league home)",
  gate_cup_share: "Gate receipts (cup 50%)",
  gate_friendlies: "Gate receipts (friendlies)",
  gate_match_video: "Matchday revenue (video)",
  prize: "Prize money",
  prize_league: "League prize money",
  prize_cup: "Cup prize money",
  prize_challenge: "Challenge prize money",
  tv_revenue: "TV revenue",
  commercial_sponsorship: "Main sponsor",
  commercial_advertising: "Pitchside advertising",
  commercial_merchandise: "Merchandising",
  adjustment: "Adjustment",
  admin_one_off_injection: "End of season / bank injection",
  admin_purchase_payment: "Admin purchase payment",
  transfer_sale: "Player sale",
  transfer_purchase: "Player purchase",
  transfer_agent_fee: "Agent fee",
  transfer_foreign_sale: "Foreign sale",
  transfer_overflow_release: "Squad release (MV)",
  contract_expiry_compensation: "Contract end (Central Bank)",
  special_auction_fee: "Special auction fee",
  special_auction_prize: "Special auction prize",
  legacy_card_refund: "Legacy card refund",
  prize_fee_discount_subsidy: "Fee discount top-up (prize token)",
  contract_expiry_champ_signing_fee: "Championship signing-on fee",
  season_loan_fee: "Season loan fee",
  season_loan_refund: "Season loan refund",
  emergency_loan_fee: "Emergency loan fee",
  bookies_income: "Bookies Income",
  bookies_expenditure: "Bookies Expenditure",
  infra_maintenance: "Stadium maintenance",
  training_ground_purchase: "Training ground purchase",
  training_ground_maintenance: "Training ground maintenance",
  infra_purchase: "Stadium purchase",
  club_takeover_fee: "Club takeover Fee",
  infra_expansion: "Stadium expansion",
  infra_expansion_refund: "Stadium expansion refund",
  infra_expansion_penalty: "Rapid Build cancellation fee",
  gov_fine_compensation: "Fines & compensation",
  gov_hg_subsidy: "Homegrown subsidy",
  gov_youth_subsidy: "Youth subsidy",
  gov_bnb_subsidy: "Weak squad bonus",
  gov_emergency_tax: "Emergency tax",
  gov_income_tax: "Income tax",
  wage_squad: "Wages",
  wage_renewal_34plus: "34+ age fee",
  wage_star_tax: "Star tax",
  wage_fan_favourite_subsidy: "Fan Favourite wage subsidy",
  staff_manager_salary: "Manager salary",
  medical_doctor_hire: "Doctor hire",
  medical_physio_hire: "Physio hire",
  contract_signing_offer: "Manager signing / contract offers",
  contract_release_comp: "Contract release (paid)",
  contract_release_comp_received: "Contract release (received)",
  new_owner_release: "New Owner release",
  contract_termination: "Contract termination",
  eos_debt_interest: "Overdraft interest",
  eos_ffp_charge: "FFP charge",
  eos_balance_interest: "Balance interest",
  eos_injection: "End of season injection",
  loan_drawdown: "Loan drawdown",
  loan_repayment_principal: "Loan repayment",
  loan_interest_payment: "Loan interest",
};

/** @deprecated use FINANCE_ENTRY_LABELS */
export const FINANCE_ENTRY_LABELS = GATE_ENTRY_LABELS;

const INCOME_TYPES = new Set([
  "gate_league_home",
  "gate_cup_share",
  "gate_friendlies",
  "gate_match_video",
  "prize",
  "prize_league",
  "prize_cup",
  "prize_challenge",
  "tv_revenue",
  "commercial_sponsorship",
  "commercial_advertising",
  "commercial_merchandise",
  "gov_hg_subsidy",
  "gov_youth_subsidy",
  "gov_bnb_subsidy",
  "adjustment",
  "admin_one_off_injection",
  "transfer_sale",
  "transfer_foreign_sale",
  "transfer_overflow_release",
  "contract_expiry_compensation",
  "loan_drawdown",
  "eos_balance_interest",
  "eos_injection",
  "contract_release_comp_received",
  "special_auction_prize",
  "bookies_income",
  "legacy_card_refund",
  "prize_fee_discount_subsidy",
  "season_loan_refund",
]);

let stadiumMaintenanceRatePromise = null;

/** Season stadium maintenance as a fraction of stadium value (admin setting, default 12.5%). */
export function loadStadiumMaintenanceRate(supabase) {
  if (!stadiumMaintenanceRatePromise) {
    stadiumMaintenanceRatePromise = supabase
      .rpc("stadium_maintenance_rate_pct")
      .then(({ data, error }) => {
        const pct = Number(data);
        return !error && Number.isFinite(pct) && pct >= 0 ? pct / 100 : 0.125;
      })
      .catch(() => 0.125);
  }
  return stadiumMaintenanceRatePromise;
}

export function formatMaintenancePct(rate) {
  return `${Number((rate * 100).toFixed(3))}%`;
}

export function financeEntryLabel(type) {
  return FINANCE_ENTRY_LABELS[type] || type;
}

export function isFinanceIncomeEntry(type, amount) {
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt === 0) return false;
  // Income types with a negative amount are clawbacks/reversals → show as costs
  if (INCOME_TYPES.has(type)) return amt > 0;
  return amt > 0;
}

export async function loadGpslBankPublic(supabase) {
  const { data, error } = await supabase
    .from("gpsl_bank_public")
    .select("*")
    .maybeSingle();

  if (error) {
    console.error("loadGpslBankPublic:", error);
    return null;
  }
  return data;
}

export async function loadClubBalance(supabase, clubShortName) {
  const { data, error } = await supabase
    .from("Club_Finances")
    .select("balance, club_name")
    .eq("club_name", clubShortName)
    .maybeSingle();

  if (error) {
    console.error("loadClubBalance:", error);
    return null;
  }
  return data;
}

export async function loadFinanceLedger(supabase, clubShortName, limit = 50) {
  let query = supabase
    .from("competition_finance_ledger_public")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (clubShortName) query = query.eq("club_short_name", clubShortName);

  const { data, error } = await query;
  if (error) {
    console.error("loadFinanceLedger:", error);
    return [];
  }
  return data || [];
}

/**
 * Full current-season ledger for a club (paginated past PostgREST 1000-row cap).
 * Season accounts must not drop early posts (e.g. assignment stadium buy).
 */
export async function loadFinanceLedgerAll(supabase, clubShortName) {
  if (!supabase || !clubShortName) return [];
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; from < 20000; from += pageSize) {
    const { data, error } = await supabase
      .from("competition_finance_ledger_public")
      .select("*")
      .eq("club_short_name", clubShortName)
      .order("created_at", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) {
      console.error("loadFinanceLedgerAll:", error);
      break;
    }
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}

export async function loadClubSeasonArchive(supabase, clubShortName) {
  const { data, error } = await supabase
    .from("competition_club_season_archive_public")
    .select("*")
    .eq("club_short_name", clubShortName)
    .order("created_at", { ascending: false })
    .limit(5);

  if (error) {
    console.error("loadClubSeasonArchive:", error);
    return [];
  }
  return data || [];
}

/** Map archived club season row → standings table row shape. */
export function mapArchiveRowToStanding(row) {
  return {
    club_short_name: row.club_short_name,
    club_name: row.club_name,
    division: row.division,
    table_position: row.final_position,
    mp: row.mp,
    w: row.won,
    d: row.drawn,
    l: row.lost,
    gf: row.gf,
    ga: row.ga,
    gd: row.gd,
    pts: row.pts,
    form_last10: "",
    league_prize_amount: 0,
    league_prize_paid: true,
  };
}

export async function loadArchivedSeasonStandings(supabase, seasonLabel) {
  const label = String(seasonLabel || "").trim();
  if (!label) return [];

  const { data, error } = await supabase
    .from("competition_club_season_archive_public")
    .select("*")
    .eq("season_label", label)
    .order("division", { ascending: true })
    .order("final_position", { ascending: true });

  if (error) {
    console.error("loadArchivedSeasonStandings:", error);
    return [];
  }
  return (data || []).map(mapArchiveRowToStanding);
}

/** Cup bracket for a completed season (by season label). */
export async function loadCupBracketForSeason(
  supabase,
  cupCode,
  seasonLabel,
  clubNameFn = (short) => short
) {
  const label = String(seasonLabel || "").trim();
  if (!label || !cupCode) return [];

  const { data: season, error: seasonErr } = await supabase
    .from("competition_seasons")
    .select("id, label, status")
    .eq("label", label)
    .maybeSingle();

  if (seasonErr || !season?.id) {
    console.error("loadCupBracketForSeason season:", seasonErr);
    return [];
  }

  const { data: nodes, error: nodeErr } = await supabase
    .from("competition_cup_bracket_nodes")
    .select(
      "id, season_id, cup_code, round_no, match_no, cup_leg, leg1_node_id, home_club_short_name, away_club_short_name, winner_club_short_name, fixture_id, child_node_id, child_slot"
    )
    .eq("season_id", season.id)
    .eq("cup_code", cupCode)
    .order("round_no", { ascending: true })
    .order("match_no", { ascending: true })
    .order("cup_leg", { ascending: true });

  if (nodeErr) {
    console.error("loadCupBracketForSeason nodes:", nodeErr);
    return [];
  }
  if (!nodes?.length) return [];

  const fixtureIds = [...new Set(nodes.map((n) => n.fixture_id).filter(Boolean))];
  let fixMap = new Map();
  if (fixtureIds.length) {
    const { data: fixtures, error: fixErr } = await supabase
      .from("competition_fixtures")
      .select(
        "id, status, home_goals, away_goals, gpsl_month, weather, pitch_condition, kit_season"
      )
      .in("id", fixtureIds);
    if (fixErr) {
      console.error("loadCupBracketForSeason fixtures:", fixErr);
    } else {
      fixMap = new Map((fixtures || []).map((f) => [f.id, f]));
    }
  }

  return nodes.map((n) => {
    const f = fixMap.get(n.fixture_id) || {};
    return {
      ...n,
      season_label: season.label,
      home_club_name: clubNameFn(n.home_club_short_name),
      away_club_name: clubNameFn(n.away_club_short_name),
      winner_club_name: clubNameFn(n.winner_club_short_name),
      fixture_status: f.status ?? null,
      home_goals: f.home_goals ?? null,
      away_goals: f.away_goals ?? null,
      fixture_gpsl_month: f.gpsl_month ?? null,
      weather: f.weather ?? null,
      pitch_condition: f.pitch_condition ?? null,
      kit_season: f.kit_season ?? null,
      round_gpsl_month: f.gpsl_month ?? null,
    };
  });
}

export async function loadClubLoans(supabase) {
  const { data, error } = await supabase
    .from("club_loans_public")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("loadClubLoans:", error);
    return [];
  }
  return data || [];
}

export async function loadClubLoanInstallments(supabase, loanId = null) {
  let query = supabase
    .from("club_loan_installments_public")
    .select("*")
    .order("installment_no", { ascending: true });

  if (loanId != null) query = query.eq("loan_id", loanId);

  const { data, error } = await query;
  if (error) {
    console.error("loadClubLoanInstallments:", error);
    return [];
  }
  return data || [];
}

/** Post due scheduled installments (current + overdue GPSL months). */
export async function processMyDueLoanInstallments(supabase) {
  const { data, error } = await supabase.rpc(
    "club_loan_process_my_due_installments"
  );
  if (error) {
    console.warn("processMyDueLoanInstallments:", error);
    return null;
  }
  return data;
}

export async function loadLeagueLoans(supabase) {
  const { data, error } = await supabase
    .from("club_loans_league_public")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("loadLeagueLoans:", error);
    return [];
  }
  return data || [];
}

export async function loadBankLedger(supabase, limit = 100) {
  const { data, error } = await supabase
    .from("bank_ledger_public")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("loadBankLedger:", error);
    return [];
  }
  return data || [];
}

/** @returns {{ loanId: number } | { error: string }} */
export async function takeClubLoan(supabase, amount) {
  const { data, error } = await supabase.rpc("club_take_loan", {
    p_amount: amount,
  });

  if (error) return { error: error.message || "Loan failed" };
  return { loanId: data };
}

/**
 * Credit check / rating for the signed-in owner's club (or admin preview of p_club).
 * Own-club only unless admin. Used by Service Counter + Finances summary.
 *
 * @returns {Promise<object>}
 */
export async function checkClubLoanCredit(supabase, clubShort = null) {
  const params = { p_club: clubShort || null };
  const { data, error } = await supabase.rpc("club_loan_credit_check", params);
  if (error) {
    console.warn("checkClubLoanCredit:", error);
    return {
      available: false,
      ok: null,
      financial_risk: false,
      ffp_forecast_distress: false,
      message: error.message || "Credit rating unavailable",
    };
  }
  const atRisk = data?.ok === false || data?.financial_risk === true;
  const forecastDistress = data?.ffp_forecast_distress === true;
  const postRisk = data?.post_risk_premium === true;
  let ratingLabel = "Creditworthy";
  if (atRisk) ratingLabel = "Financial risk";
  else if (forecastDistress && postRisk)
    ratingLabel = "Watch — FFP forecast (post-risk rate)";
  else if (forecastDistress) ratingLabel = "Watch — FFP forecast";
  else if (postRisk) ratingLabel = "Creditworthy (post-risk rate)";

  return {
    available: true,
    ok: !atRisk,
    financial_risk: atRisk,
    negative_seasons: Number(data?.negative_seasons || 0),
    overdrawn_month_ends: Number(data?.overdrawn_month_ends || 0),
    ffp_seasons: Array.isArray(data?.ffp_seasons) ? data.ffp_seasons : [],
    reasons: Array.isArray(data?.reasons) ? data.reasons : [],
    interest_rate_pct:
      data?.interest_rate_pct != null ? Number(data.interest_rate_pct) : null,
    policy_interest_rate_pct:
      data?.policy_interest_rate_pct != null
        ? Number(data.policy_interest_rate_pct)
        : null,
    post_risk_premium: postRisk,
    post_risk_premium_pct: Number(data?.post_risk_premium_pct || 0),
    ffp_forecast_distress: forecastDistress,
    ffp_forecast_premium_pct: Number(data?.ffp_forecast_premium_pct || 0),
    ffp_forecast_balance:
      data?.ffp_forecast_balance != null
        ? Number(data.ffp_forecast_balance)
        : null,
    ffp_forecast_threshold:
      data?.ffp_forecast_threshold != null
        ? Number(data.ffp_forecast_threshold)
        : null,
    ffp_forecast_source: data?.ffp_forecast_source || null,
    probation_until_season_id: data?.probation_until_season_id ?? null,
    message: data?.message || null,
    rating_label: ratingLabel,
  };
}

/** Publish predicted EOS balance for soft FFP credit distress (own club / admin). */
export async function publishClubEosForecast(
  supabase,
  projectedBalance,
  clubShort = null
) {
  if (projectedBalance == null || !Number.isFinite(Number(projectedBalance))) {
    return { ok: false, error: "invalid_projected_balance" };
  }
  const params = {
    p_projected_balance: Number(projectedBalance),
    p_source: "finances",
  };
  if (clubShort) params.p_club = clubShort;
  const { data, error } = await supabase.rpc("club_publish_eos_forecast", params);
  if (error) {
    console.warn("publishClubEosForecast:", error);
    return { ok: false, error: error.message };
  }
  return data || { ok: true };
}

/** Short owner-facing lines for a credit check result. */
export function clubCreditRatingSummaryLines(credit) {
  if (!credit?.available) {
    return {
      label: "Unavailable",
      detail: credit?.message || "Could not load credit rating.",
      tone: "muted",
    };
  }
  if (credit.financial_risk || credit.ok === false) {
    const bits = [];
    if (credit.overdrawn_month_ends > 0) {
      bits.push(
        `${credit.overdrawn_month_ends} consecutive overdrawn month-end${
          credit.overdrawn_month_ends === 1 ? "" : "s"
        }`
      );
    }
    if (credit.negative_seasons >= 2) {
      bits.push(`${credit.negative_seasons} seasons ended overdrawn`);
    }
    if (Array.isArray(credit.ffp_seasons) && credit.ffp_seasons.length) {
      bits.push(`FFP in lookback (${credit.ffp_seasons.length})`);
    }
    return {
      label: credit.rating_label || "Financial risk",
      detail:
        bits.join(" · ") ||
        (credit.message ? String(credit.message).slice(0, 180) : "New loans refused"),
      tone: "bad",
    };
  }
  const bits = [];
  if (credit.interest_rate_pct != null) {
    bits.push(`Loan rate ${Number(credit.interest_rate_pct).toFixed(2)}% p.a.`);
  }
  if (credit.post_risk_premium) {
    bits.push("post-risk premium applying");
  }
  if (credit.ffp_forecast_distress) {
    const thr =
      credit.ffp_forecast_threshold != null
        ? Number(credit.ffp_forecast_threshold)
        : 100000000;
    bits.push(
      `EOS forecast in FFP territory (≤ −₿${Math.round(thr / 1e6)}m)`
    );
  }
  if (credit.overdrawn_month_ends > 0) {
    bits.push(
      `${credit.overdrawn_month_ends} recent overdrawn month-end${
        credit.overdrawn_month_ends === 1 ? "" : "s"
      } (below refuse threshold)`
    );
  }
  const warn = credit.post_risk_premium || credit.ffp_forecast_distress;
  return {
    label: credit.rating_label || "Creditworthy",
    detail: bits.join(" · ") || "Eligible for bank loans (subject to limits)",
    tone: warn ? "warn" : "good",
  };
}

/** True if this club is at the active-loan limit (2 unpaid loans). */
export async function clubTookLoanThisSeason(supabase) {
  const { data, error } = await supabase.rpc("club_loan_taken_this_season", {
    p_club: null,
    p_season_id: null,
  });
  if (error) {
    console.warn("clubTookLoanThisSeason:", error);
    return false;
  }
  return data === true;
}

/** @returns {{ repaid: number } | { error: string }} */
export async function repayClubLoan(supabase, amount, loanId = null) {
  const params = { p_amount: amount };
  if (loanId != null) params.p_loan_id = loanId;

  const { data, error } = await supabase.rpc("club_repay_loan", params);

  if (error) return { error: error.message || "Repayment failed" };
  return { repaid: Number(data) };
}

export function clubLoanHeadroom(bank, outstanding) {
  if (!bank?.loans_enabled) return 0;
  const max = Number(bank.loan_max_outstanding_per_club || 0);
  const out = Number(outstanding || 0);
  return Math.max(0, max - out);
}

export async function estimateGateForClub(supabase, clubShortName) {
  const { data, error } = await supabase.rpc("competition_estimate_gate_for_club", {
    p_club_short_name: clubShortName,
  });

  if (error) {
    console.error("estimateGateForClub:", error);
    return null;
  }
  if (data?.error) return null;
  return data;
}
