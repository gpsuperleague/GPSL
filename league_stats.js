import { supabase, initGlobal } from "./global.js?v=20261111-discipline";
import {
  loadCurrentSeason,
  loadPlayerSeasonStats,
  loadPlayerCupStats,
  loadInternationalPlayerStats,
  CUP_LABELS,
  GPSL_MONTH_LABELS,
  gpslMonthSortIndex,
} from "./competition.js";
import { loadClubsMap } from "./clubs_lookup.js";
import {
  playerNameWrappedLinkHtml,
  playerThumbLinkHtml,
  clubNameWrappedLinkHtml,
  wrapWordsHtml,
} from "./player_links.js";
import { renderFormationPitchHtml } from "./pitch_display.js?v=20261127-totm-rows";
import { formatSeasonStripLabel } from "./season_transfer_schedule.js";
import {
  loadOwnerSupporterMap,
  ownerTagHtml,
} from "./owner_badge.js";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const DIVISION_TITLES = {
  superleague: "Super League",
  championship_a: "Championship A",
  championship_b: "Championship B",
};

const LEADERBOARD_TOP_COUNT = 10;

/** @type {'ballon'|'championship'} */
let ballonRaceScope = "ballon";
let ballonRaceSeasonId = null;

const LEADERBOARD_COLGROUP = `
  <colgroup>
    <col class="lb-col-rank">
    <col class="lb-col-thumb">
    <col class="lb-col-player">
    <col class="lb-col-club">
    <col class="lb-col-extra">
    <col class="lb-col-val">
    <col class="lb-col-apps">
  </colgroup>`;

const LEADERBOARD_ROW_MIN_PX = 52;

const LEADERBOARD_SYNC_GROUPS = {
  league: [
    ["scorersTable", "assistsTable", "ratingsTable"],
    ["potmTable", "cleanSheetsTable", "disciplineTable"],
  ],
  cups: [
    ["cupScorersTable", "cupAssistsTable", "cupRatingsTable"],
    ["cupPotmTable", "cupCleanSheetsTable"],
  ],
  worldcup: [
    ["wcScorersTable", "wcAssistsTable", "wcRatingsTable"],
    ["wcPotmTable", "wcCapsTable"],
  ],
};

let leaderboardSyncTimer = null;

function leaderboardTables(containerIds) {
  return containerIds
    .map((id) => document.getElementById(id)?.querySelector("[data-lb-table]"))
    .filter(Boolean);
}

function syncTableRowHeights(containerIds) {
  const tables = leaderboardTables(containerIds);
  if (tables.length < 2) return;

  const rowCount = Math.max(
    ...tables.map((t) => t.querySelectorAll("tbody tr").length)
  );

  for (let i = 0; i < rowCount; i += 1) {
    const rows = tables
      .map((t) => t.querySelectorAll("tbody tr")[i])
      .filter(Boolean);
    rows.forEach((row) => {
      row.style.height = "";
    });
    let maxH = LEADERBOARD_ROW_MIN_PX;
    rows.forEach((row) => {
      maxH = Math.max(maxH, Math.ceil(row.getBoundingClientRect().height));
    });
    rows.forEach((row) => {
      row.style.height = `${maxH}px`;
    });
  }
}

function fitPanelTitleHeadings() {
  document.querySelectorAll(".panel-title-head > h2").forEach((h2) => {
    const box = h2.parentElement;
    if (!box) return;
    const maxPx = 14;
    const minPx = 7.5;
    let size = maxPx;
    h2.style.fontSize = `${size}px`;
    const limit = box.clientWidth;
    if (!limit) return;
    while (size > minPx && h2.scrollWidth > limit) {
      size -= 0.25;
      h2.style.fontSize = `${size}px`;
    }
  });
}

function scheduleLeaderboardSync() {
  if (leaderboardSyncTimer) cancelAnimationFrame(leaderboardSyncTimer);
  leaderboardSyncTimer = requestAnimationFrame(() => {
    leaderboardSyncTimer = null;
    fitPanelTitleHeadings();
    const groups = LEADERBOARD_SYNC_GROUPS[activeTab] || [];
    for (const group of groups) {
      syncTableRowHeights(group);
    }
  });
}

let myClubShort = null;
let myNation = null;
let leagueRows = [];
let cupRows = [];
let internationalRows = [];
let activeTab = "league";

function aggregateCupRows(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = row.player_id;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        ...row,
        cup_code: null,
        appearances: row.appearances || 0,
        starts: row.starts || 0,
        subs: row.subs || 0,
        goals: row.goals || 0,
        own_goals: row.own_goals || 0,
        assists: row.assists || 0,
        potm_awards: row.potm_awards || 0,
        clean_sheets: row.clean_sheets || 0,
        _ratingWeight: (row.avg_rating != null ? Number(row.avg_rating) : 0) * (row.appearances || 0),
        _ratedApps: row.avg_rating != null ? row.appearances || 0 : 0,
      });
      continue;
    }
    existing.appearances += row.appearances || 0;
    existing.starts += row.starts || 0;
    existing.subs += row.subs || 0;
    existing.goals += row.goals || 0;
    existing.own_goals = (existing.own_goals || 0) + (row.own_goals || 0);
    existing.assists += row.assists || 0;
    existing.potm_awards += row.potm_awards || 0;
    existing.clean_sheets += row.clean_sheets || 0;
    if (row.avg_rating != null) {
      existing._ratingWeight += Number(row.avg_rating) * (row.appearances || 0);
      existing._ratedApps += row.appearances || 0;
    }
  }
  return [...map.values()].map((row) => ({
    ...row,
    avg_rating:
      row._ratedApps > 0
        ? Math.round((row._ratingWeight / row._ratedApps) * 100) / 100
        : null,
  }));
}

function renderLeaderboard(containerId, rows, options) {
  const {
    valueKey,
    formatValue,
    extraColumnKey = "Div",
    extraColumnValue = (r) =>
      r.division ? DIVISION_TITLES[r.division] || r.division : "—",
    appsKey = "Apps",
    appsValue = (r) => r.appearances ?? 0,
    highlightRow = (r) =>
      myClubShort &&
      (r.club_short_name || "").toUpperCase() === myClubShort.toUpperCase(),
  } = options;

  const el = document.getElementById(containerId);
  if (!el) return;

  if (!rows.length) {
    el.innerHTML = '<p class="empty">No stats yet for this filter.</p>';
    return;
  }

  const body = rows
    .map((r, i) => {
      const mine = highlightRow(r);
      return `
        <tr class="${mine ? "highlight" : ""}">
          <td class="num lb-rank">${i + 1}</td>
          <td class="lb-thumb">${playerThumbLinkHtml(r.player_id, {
            className: "lb-player-thumb",
            linkClass: "lb-thumb-link",
            alt: r.player_name || "",
          })}</td>
          <td class="lb-player-name">${playerNameWrappedLinkHtml(r.player_id, r.player_name)}</td>
          <td class="lb-club-name">${clubNameWrappedLinkHtml(r.club_short_name, r.club_name || r.club_short_name)}</td>
          <td class="lb-extra-col">${wrapWordsHtml(extraColumnValue(r))}</td>
          <td class="num lb-val-col">${formatValue(r)}</td>
          <td class="num lb-apps-col">${appsValue(r)}</td>
        </tr>
      `;
    })
    .join("");

  const hasMore = rows.length > LEADERBOARD_TOP_COUNT;
  const collapsedClass = hasMore ? " lb-collapsed" : "";

  el.innerHTML = `
    <table class="lb${collapsedClass}" data-lb-table>
      ${LEADERBOARD_COLGROUP}
      <thead>
        <tr>
          <th class="lb-rank">#</th>
          <th class="lb-thumb" aria-label="Card"></th>
          <th>Player</th>
          <th>Club</th>
          <th class="lb-extra-col">${extraColumnKey}</th>
          <th class="num lb-val-col">${valueKey}</th>
          <th class="num lb-apps-col">${appsKey}</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>
    ${
      hasMore
        ? `<button type="button" class="lb-show-all" data-lb-toggle>Show all (${rows.length})</button>`
        : ""
    }
  `;

  const table = el.querySelector("[data-lb-table]");
  const toggle = el.querySelector("[data-lb-toggle]");
  el.querySelectorAll("img").forEach((img) => {
    if (!img.complete) {
      img.addEventListener("load", scheduleLeaderboardSync, { once: true });
    }
  });
  if (!table) return;

  if (toggle) {
    toggle.addEventListener("click", () => {
      const collapsed = table.classList.toggle("lb-collapsed");
      toggle.textContent = collapsed
        ? `Show all (${rows.length})`
        : "Show top 10";
      scheduleLeaderboardSync();
    });
  }
}

function statTableId(prefix, stem) {
  const suffix = stem.charAt(0).toUpperCase() + stem.slice(1) + "Table";
  return prefix ? `${prefix}${suffix}` : `${stem}Table`;
}

function renderClubLeaderboards(prefix, rows, extraColumnKey, extraColumnValue) {
  const common = {
    extraColumnKey,
    extraColumnValue,
    appsKey: "Apps",
    appsValue: (r) => r.appearances ?? 0,
  };

  const byGoals = [...rows]
    .filter((r) => (r.goals || 0) > 0)
    .sort((a, b) => b.goals - a.goals || b.assists - a.assists);
  const byAssists = [...rows]
    .filter((r) => (r.assists || 0) > 0)
    .sort((a, b) => b.assists - a.assists || b.goals - a.goals);
  const byRating = [...rows]
    .filter((r) => r.avg_rating != null && (r.appearances || 0) >= 3)
    .sort((a, b) => Number(b.avg_rating) - Number(a.avg_rating));
  const byPotm = [...rows]
    .filter((r) => (r.potm_awards || 0) > 0)
    .sort((a, b) => b.potm_awards - a.potm_awards);
  const byCleanSheets = [...rows]
    .filter(
      (r) => r.stat_role === "goalkeeper" && (r.clean_sheets || 0) > 0
    )
    .sort(
      (a, b) =>
        b.clean_sheets - a.clean_sheets ||
        (b.starts || 0) - (a.starts || 0) ||
        Number(b.avg_rating || 0) - Number(a.avg_rating || 0)
    );

  renderLeaderboard(statTableId(prefix, "scorers"), byGoals, {
    ...common,
    valueKey: "Goals",
    formatValue: (r) =>
      r.own_goals > 0 ? `${r.goals} (${r.own_goals} OG)` : r.goals,
  });
  renderLeaderboard(statTableId(prefix, "assists"), byAssists, {
    ...common,
    valueKey: "Assists",
    formatValue: (r) => r.assists,
  });
  renderLeaderboard(statTableId(prefix, "ratings"), byRating, {
    ...common,
    valueKey: "Avg",
    formatValue: (r) => Number(r.avg_rating).toFixed(2),
  });
  renderLeaderboard(statTableId(prefix, "potm"), byPotm, {
    ...common,
    valueKey: "POTM",
    formatValue: (r) => r.potm_awards,
  });
  renderLeaderboard(statTableId(prefix, "cleanSheets"), byCleanSheets, {
    ...common,
    valueKey: "CS",
    formatValue: (r) => r.clean_sheets,
  });
  scheduleLeaderboardSync();
}

function renderDisciplineTable(rows) {
  const el = document.getElementById("disciplineTable");
  if (!el) return;

  if (!rows?.length) {
    el.innerHTML = '<p class="empty">No cards recorded yet.</p>';
    return;
  }

  const body = rows
    .map((r, i) => {
      const mine =
        myClubShort &&
        (r.club_short_name || "").toUpperCase() === myClubShort.toUpperCase();
      const size = Number(r.yellow_period_size) || 5;
      const yCards = Number(r.yellow_cards) || 0;
      const yRem = yCards % size;
      const yShown = yCards > 0 && yRem === 0 ? size : yRem;
      const period = `${yShown}/${size}`;
      return `
        <tr class="${mine ? "highlight" : ""}">
          <td class="num lb-rank">${i + 1}</td>
          <td class="lb-thumb">${playerThumbLinkHtml(r.player_id, {
            className: "lb-player-thumb",
            linkClass: "lb-thumb-link",
            alt: r.player_name || "",
          })}</td>
          <td class="lb-player-name">${playerNameWrappedLinkHtml(r.player_id, r.player_name)}</td>
          <td class="lb-club-name">${clubNameWrappedLinkHtml(r.club_short_name, r.club_name || r.club_short_name)}</td>
          <td class="lb-extra-col">${wrapWordsHtml(
            r.division ? DIVISION_TITLES[r.division] || r.division : "—"
          )}</td>
          <td class="num lb-val-col">${r.yellow_cards ?? 0}</td>
          <td class="num lb-apps-col">${period}</td>
          <td class="num lb-apps-col">${r.red_cards ?? 0}</td>
          <td class="num lb-apps-col">${r.suspensions ?? 0}</td>
        </tr>`;
    })
    .join("");

  el.innerHTML = `
    <table class="lb lb-discipline" data-lb-table>
      <colgroup>
        <col class="lb-col-rank">
        <col class="lb-col-thumb">
        <col class="lb-col-player">
        <col class="lb-col-club">
        <col class="lb-col-extra">
        <col class="lb-col-val">
        <col class="lb-col-apps lb-col-period">
        <col class="lb-col-apps">
        <col class="lb-col-apps">
      </colgroup>
      <thead>
        <tr>
          <th class="lb-rank">#</th>
          <th class="lb-thumb" aria-label="Card"></th>
          <th>Player</th>
          <th>Club</th>
          <th class="lb-extra-col">Div</th>
          <th class="num lb-val-col">YC</th>
          <th class="num lb-apps-col">Period</th>
          <th class="num lb-apps-col">RC</th>
          <th class="num lb-apps-col">Susp</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>`;

  el.querySelectorAll("img").forEach((img) => {
    if (!img.complete) {
      img.addEventListener("load", scheduleLeaderboardSync, { once: true });
    }
  });
}

async function loadDisciplineLeaders() {
  const division = document.getElementById("divisionFilter")?.value || null;
  const { data, error } = await supabase.rpc("competition_league_discipline_leaders", {
    p_season_id: null,
    p_division: division || null,
    p_limit: 10,
  });

  if (error) {
    const el = document.getElementById("disciplineTable");
    if (el) {
      el.innerHTML = `<p class="empty">${
        /competition_league_discipline_leaders|schema cache|Could not find/i.test(
          error.message || ""
        )
          ? "Run competition_league_discipline_leaders.sql in Supabase."
          : error.message
      }</p>`;
    }
    return;
  }

  renderDisciplineTable(Array.isArray(data) ? data : []);
  scheduleLeaderboardSync();
}

function renderLeague() {
  const division = document.getElementById("divisionFilter")?.value || "";
  const rows = division
    ? leagueRows.filter((r) => r.division === division)
    : [...leagueRows];

  renderClubLeaderboards("", rows, "Div", (r) =>
    r.division ? DIVISION_TITLES[r.division] || r.division : "—"
  );
  loadDisciplineLeaders();
}

function renderCups() {
  const cupCode = document.getElementById("cupFilter")?.value || "";
  let rows = cupCode
    ? cupRows.filter((r) => r.cup_code === cupCode)
    : aggregateCupRows(cupRows);

  renderClubLeaderboards(
    "cup",
    rows,
    "Cup",
    (r) =>
      r.cup_code ? CUP_LABELS[r.cup_code] || r.cup_code : "All cups"
  );
}

function renderWorldCup() {
  const rows = [...internationalRows];
  const nationMatch = (r) =>
    myNation &&
    (r.nation || "").toUpperCase() === String(myNation).toUpperCase();

  const common = {
    extraColumnKey: "Nation",
    extraColumnValue: (r) => r.nation || "—",
    appsKey: "Caps",
    appsValue: (r) => r.caps ?? 0,
    highlightRow: nationMatch,
  };

  const byGoals = [...rows]
    .filter((r) => (r.goals || 0) > 0)
    .sort((a, b) => b.goals - a.goals || b.assists - a.assists);
  const byAssists = [...rows]
    .filter((r) => (r.assists || 0) > 0)
    .sort((a, b) => b.assists - a.assists || b.goals - a.goals);
  const byRating = [...rows]
    .filter((r) => r.avg_rating != null && (r.caps || 0) >= 3)
    .sort((a, b) => Number(b.avg_rating) - Number(a.avg_rating));
  const byPotm = [...rows]
    .filter((r) => (r.potm || 0) > 0)
    .sort((a, b) => b.potm - a.potm);
  const byCaps = [...rows]
    .filter((r) => (r.caps || 0) > 0)
    .sort((a, b) => b.caps - a.caps || b.goals - a.goals);
  const byCleanSheets = [...rows]
    .filter((r) => (r.clean_sheets || 0) > 0)
    .sort(
      (a, b) =>
        b.clean_sheets - a.clean_sheets ||
        Number(b.avg_rating || 0) - Number(a.avg_rating || 0)
    );

  renderLeaderboard("wcScorersTable", byGoals, {
    ...common,
    valueKey: "Goals",
    formatValue: (r) => r.goals,
  });
  renderLeaderboard("wcAssistsTable", byAssists, {
    ...common,
    valueKey: "Assists",
    formatValue: (r) => r.assists,
  });
  renderLeaderboard("wcRatingsTable", byRating, {
    ...common,
    valueKey: "Avg",
    formatValue: (r) => Number(r.avg_rating).toFixed(2),
  });
  renderLeaderboard("wcPotmTable", byPotm, {
    ...common,
    valueKey: "POTM",
    formatValue: (r) => r.potm,
  });
  renderLeaderboard("wcCapsTable", byCaps, {
    ...common,
    valueKey: "Caps",
    formatValue: (r) => r.caps,
  });
  renderLeaderboard("wcCleanSheetsTable", byCleanSheets, {
    ...common,
    valueKey: "CS",
    formatValue: (r) => r.clean_sheets,
  });
  scheduleLeaderboardSync();
}

const ROLLING_SEASON_LIMIT = 5;

const PERIOD_TEAM_SLOT_ORDER = [
  "GK",
  "LB",
  "CB1",
  "CB2",
  "RB",
  "LMF",
  "CMF",
  "RMF",
  "LWF",
  "CF",
  "RWF",
];

function formatGpslMonthLabel(month) {
  if (!month) return "—";
  const key = String(month).toLowerCase();
  if (GPSL_MONTH_LABELS[key]) return GPSL_MONTH_LABELS[key];
  return String(month)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function sortGpslMonths(months) {
  return [...months].sort((a, b) => {
    const ai = gpslMonthSortIndex(a);
    const bi = gpslMonthSortIndex(b);
    if (ai == null && bi == null) return String(a).localeCompare(String(b));
    if (ai == null) return 1;
    if (bi == null) return -1;
    return ai - bi;
  });
}

function buildPeriodTeamStatsTable(rows) {
  return `
    <table class="lb lb-totm">
      <thead>
        <tr>
          <th>Pos</th>
          <th class="lb-thumb" aria-label="Card"></th>
          <th>Player</th>
          <th>Club</th>
          <th class="num lb-stat-col">Apps</th>
          <th class="num lb-stat-col">G</th>
          <th class="num lb-stat-col">A</th>
          <th class="num lb-stat-col">Avg</th>
          <th class="num lb-stat-col">CS</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map(
            (r) => `
          <tr${myClubShort && r.club_short_name === myClubShort ? ' class="highlight"' : ""}>
            <td class="lb-stat-col">${r.slot_label || r.pitch_slot}</td>
            <td class="lb-thumb">${playerThumbLinkHtml(r.player_id, {
              className: "lb-player-thumb",
              linkClass: "lb-thumb-link",
              alt: r.player_name || "",
            })}</td>
            <td class="lb-player-name">${playerNameWrappedLinkHtml(r.player_id, r.player_name)}</td>
            <td class="lb-club-name">${clubNameWrappedLinkHtml(r.club_short_name, r.club_name || r.club_short_name)}</td>
            <td class="num lb-stat-col">${r.appearances ?? 0}</td>
            <td class="num lb-stat-col">${r.goals ?? 0}</td>
            <td class="num lb-stat-col">${r.assists ?? 0}</td>
            <td class="num lb-stat-col">${r.avg_rating != null ? Number(r.avg_rating).toFixed(2) : "—"}</td>
            <td class="num lb-stat-col">${r.clean_sheets ?? 0}</td>
          </tr>`
          )
          .join("")}
      </tbody>
    </table>`;
}

/** @type {{ id: number, label: string, gameNumber: number|null }[]} */
let rollingSeasons = [];
/** @type {number|null} */
let totmSelectedSeasonId = null;
/** @type {string|null} */
let totmSelectedMonth = null;
/** @type {string[]} */
let totmMonths = [];
/** @type {number|null} */
let totySelectedSeasonId = null;

/** Game season number from label ("2" / "Season 2" → 2). Ignores bare DB ordinals. */
function gameSeasonNumberFromLabel(label) {
  const raw = String(label ?? "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Number(raw);
  const match = raw.match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

function seasonTabLabel(label, gameNumber, seasonId) {
  if (gameNumber != null) return `Season ${gameNumber}`;
  return formatSeasonStripLabel(label || seasonId);
}

/**
 * Rolling history by *game* season number (1, 2, …), not DB id.
 * Test rows labelled Season 3/4/5 are dropped when the live game season is 2.
 */
async function loadRollingSeasonOptions(currentSeason) {
  const currentId =
    currentSeason?.id != null ? Number(currentSeason.id) : null;
  const currentGame =
    gameSeasonNumberFromLabel(currentSeason?.label) ??
    (Number.isFinite(currentId) ? null : null);

  const { data, error } = await supabase
    .from("competition_seasons")
    .select("id, label, is_current, status")
    .order("id", { ascending: true });

  if (error) {
    console.warn("competition_seasons (award history):", error);
  }

  const awardSeasonIds = new Set();
  const { data: awardRows, error: awardErr } = await supabase
    .from("competition_period_team")
    .select("season_id");
  if (awardErr) {
    console.warn("competition_period_team seasons:", awardErr);
  } else {
    for (const row of awardRows || []) {
      const id = Number(row.season_id);
      if (Number.isFinite(id)) awardSeasonIds.add(id);
    }
  }

  const candidates = [];
  for (const row of data || []) {
    const id = Number(row.id);
    if (!Number.isFinite(id)) continue;
    const label = row.label || "";
    const gameNumber = gameSeasonNumberFromLabel(label);
    const isCurrent = Boolean(row.is_current) || id === currentId;
    const status = String(row.status || "").toLowerCase();
    const isSetupOnly =
      (status === "setup" || status === "preseason") && !isCurrent;
    if (isSetupOnly && !awardSeasonIds.has(id)) continue;

    candidates.push({
      id,
      label,
      gameNumber,
      isCurrent,
      hasAwards: awardSeasonIds.has(id),
      plainNumericLabel: /^\d+$/.test(String(label).trim()),
    });
  }

  if (
    currentId != null &&
    !candidates.some((c) => c.id === currentId) &&
    currentSeason
  ) {
    candidates.push({
      id: currentId,
      label: currentSeason.label || String(currentId),
      gameNumber: gameSeasonNumberFromLabel(currentSeason.label),
      isCurrent: true,
      hasAwards: awardSeasonIds.has(currentId),
      plainNumericLabel: /^\d+$/.test(String(currentSeason.label || "").trim()),
    });
  }

  const windowEnd =
    currentGame != null
      ? currentGame
      : Math.max(
          0,
          ...candidates.map((c) => c.gameNumber).filter((n) => n != null)
        );
  const windowStart =
    windowEnd > 0
      ? Math.max(1, windowEnd - ROLLING_SEASON_LIMIT + 1)
      : null;

  /** @type {Map<number, (typeof candidates)[number]>} */
  const byGame = new Map();
  /** @type {(typeof candidates)[number][]} */
  const undated = [];

  const prefer = (a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? a : b;
    if (a.hasAwards !== b.hasAwards) return a.hasAwards ? a : b;
    if (a.plainNumericLabel !== b.plainNumericLabel) {
      return a.plainNumericLabel ? a : b;
    }
    return a.id <= b.id ? a : b;
  };

  for (const c of candidates) {
    if (c.gameNumber == null) {
      if (c.isCurrent || c.hasAwards) undated.push(c);
      continue;
    }
    if (windowStart != null && windowEnd != null) {
      if (c.gameNumber < windowStart || c.gameNumber > windowEnd) continue;
    }
    const prev = byGame.get(c.gameNumber);
    byGame.set(c.gameNumber, prev ? prefer(prev, c) : c);
  }

  let selected = [...byGame.values()].sort(
    (a, b) => (b.gameNumber || 0) - (a.gameNumber || 0)
  );

  if (!selected.length) {
    selected = candidates
      .filter((c) => c.isCurrent || c.hasAwards)
      .sort((a, b) => b.id - a.id)
      .slice(0, ROLLING_SEASON_LIMIT);
  }

  // Keep current even if parse failed; append undated award seasons sparingly.
  for (const c of undated) {
    if (selected.some((s) => s.id === c.id)) continue;
    if (c.isCurrent) selected.unshift(c);
    else if (selected.length < ROLLING_SEASON_LIMIT) selected.push(c);
  }

  rollingSeasons = selected.slice(0, ROLLING_SEASON_LIMIT).map((s) => ({
    id: s.id,
    gameNumber: s.gameNumber,
    label: seasonTabLabel(s.label, s.gameNumber, s.id),
  }));

  const ensureSelected = (selectedId) => {
    if (
      selectedId != null &&
      rollingSeasons.some((s) => s.id === selectedId)
    ) {
      return selectedId;
    }
    if (
      currentId != null &&
      rollingSeasons.some((s) => s.id === currentId)
    ) {
      return currentId;
    }
    return rollingSeasons[0]?.id ?? null;
  };

  totmSelectedSeasonId = ensureSelected(totmSelectedSeasonId);
  totySelectedSeasonId = ensureSelected(totySelectedSeasonId);
}

function renderAwardSeasonTabs({
  rootId,
  selectedSeasonId,
  onSelect,
  ariaLabel,
}) {
  const root = document.getElementById(rootId);
  if (!root) return;

  if (!rollingSeasons.length) {
    root.innerHTML = "";
    return;
  }

  root.innerHTML = rollingSeasons
    .map(
      (s) => `
      <button type="button"
        class="award-season-tab${s.id === selectedSeasonId ? " active" : ""}"
        data-season-id="${s.id}"
        role="tab"
        aria-label="${ariaLabel || "Season"}"
        aria-selected="${s.id === selectedSeasonId ? "true" : "false"}">
        ${s.label}
      </button>`
    )
    .join("");

  root.querySelectorAll(".award-season-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.seasonId);
      if (!Number.isFinite(id) || id === selectedSeasonId) return;
      onSelect(id);
    });
  });
}

async function loadBallonRace() {
  syncBallonTrophyNote();
  const el = document.getElementById("ballonRaceTable");
  if (!el) return;
  el.innerHTML = `<span class="empty">Loading…</span>`;
  const { data, error } = await supabase.rpc("competition_ballon_race_public", {
    p_season_id: ballonRaceSeasonId,
    p_limit: 20,
    p_scope: ballonRaceScope,
  });
  if (error) {
    el.innerHTML = `<span class="empty">${
      error.message.includes("competition_ballon_race_public")
        ? "Run ballon_dor_settings_race_20260817.sql to enable the live race."
        : error.message
    }</span>`;
    return;
  }
  if (!data?.ok) {
    el.innerHTML = `<span class="empty">${data?.error || "No race data."}</span>`;
    return;
  }
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const minApps = data.min_appearances ?? 20;
  if (!rows.length) {
    el.innerHTML = `<span class="empty">No eligible players yet (min ${minApps} appearances).</span>`;
    return;
  }
  const isChamp = ballonRaceScope === "championship";
  const headVal = isChamp ? "Score" : "Points";
  el.innerHTML = `
    <p class="meta" style="margin:0 0 8px;font-size:12px;">
      ${data.season_label || "Season"} · min ${minApps} apps · top ${rows.length}
    </p>
    <table class="lb">
      ${LEADERBOARD_COLGROUP}
      <thead>
        <tr>
          <th class="lb-rank">#</th>
          <th></th>
          <th>Player</th>
          <th>Club</th>
          <th class="lb-extra-col">Form</th>
          <th class="num lb-val-col">${headVal}</th>
          <th class="num lb-apps-col">Apps</th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((r, i) => {
            const sheets = r.ballon_clean_sheets != null && !isChamp
              ? r.ballon_clean_sheets
              : r.clean_sheets;
            const form = [
              r.playstyle && r.playstyle !== "None" && !isChamp ? r.playstyle : null,
              r.goals != null ? `${r.goals} G` : null,
              r.assists != null ? `${r.assists} A` : null,
              r.avg_rating != null ? `★${r.avg_rating}` : null,
              sheets ? `${sheets} CS` : null,
              r.trophy_bonus ? `+${r.trophy_bonus} trophies` : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return `<tr>
              <td class="lb-rank">${i + 1}</td>
              <td class="lb-thumb">${playerThumbLinkHtml(r.player_id)}</td>
              <td class="lb-player-name">${playerNameWrappedLinkHtml(r.player_id, r.player_name)}</td>
              <td class="lb-club-name">${clubNameWrappedLinkHtml(r.club_short_name, r.club_name)}</td>
              <td class="lb-extra-col">${wrapWordsHtml(form || "—")}</td>
              <td class="num lb-val-col">${Number(r.score || 0).toFixed(1)}</td>
              <td class="num lb-apps-col">${r.appearances ?? 0}</td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>`;
}

function syncBallonTrophyNote() {
  const note = document.getElementById("ballonTrophyNote");
  if (note) note.hidden = ballonRaceScope !== "ballon";
}

function wireBallonRaceTabs() {
  document.querySelectorAll("#ballonRaceTabs .award-month-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      ballonRaceScope = btn.dataset.race === "championship" ? "championship" : "ballon";
      document.querySelectorAll("#ballonRaceTabs .award-month-tab").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      syncBallonTrophyNote();
      void loadBallonRace();
    });
  });
}

async function loadTotmMonthsForSeason(seasonId) {
  if (seasonId == null) {
    totmMonths = [];
    totmSelectedMonth = null;
    return;
  }

  const [totmRes, ootmRes] = await Promise.all([
    supabase
      .from("competition_period_team")
      .select("gpsl_month")
      .eq("period_kind", "month")
      .eq("season_id", seasonId),
    supabase
      .from("competition_owner_month_awards_public")
      .select("gpsl_month")
      .eq("season_id", seasonId),
  ]);

  if (totmRes.error) {
    console.warn("TOTM months:", totmRes.error);
  }
  if (ootmRes.error && !/competition_owner_month|schema cache|does not exist/i.test(ootmRes.error.message || "")) {
    console.warn("OotM months:", ootmRes.error);
  }

  const unique = [
    ...new Set(
      [...(totmRes.data || []), ...(ootmRes.data || [])]
        .map((r) => String(r.gpsl_month || "").toLowerCase())
        .filter(Boolean)
    ),
  ];
  totmMonths = sortGpslMonths(unique);

  if (!totmMonths.length) {
    totmSelectedMonth = null;
    return;
  }

  if (!totmMonths.includes(String(totmSelectedMonth || "").toLowerCase())) {
    totmSelectedMonth = totmMonths[totmMonths.length - 1];
  } else {
    totmSelectedMonth = String(totmSelectedMonth).toLowerCase();
  }
}

function renderTotmMonthTabs() {
  const root = document.getElementById("totmMonthTabs");
  if (!root) return;

  if (!totmMonths.length) {
    root.innerHTML =
      '<span class="meta" style="font-size:12px;">No monthly awards for this season yet (Owner / Team of the Month appear after a GPSL month locks).</span>';
    return;
  }

  root.innerHTML = totmMonths
    .map(
      (month) => `
      <button type="button"
        class="award-month-tab${month === totmSelectedMonth ? " active" : ""}"
        data-month="${month}"
        role="tab"
        aria-selected="${month === totmSelectedMonth ? "true" : "false"}">
        ${formatGpslMonthLabel(month)}
      </button>`
    )
    .join("");

  root.querySelectorAll(".award-month-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const month = String(btn.dataset.month || "").toLowerCase();
      if (!month || month === totmSelectedMonth) return;
      totmSelectedMonth = month;
      renderTotmMonthTabs();
      void Promise.all([renderOwnerOfMonth(), renderTeamOfMonth()]);
    });
  });
}

async function renderPeriodTeamPanel({
  panelId,
  periodKind,
  divisionScope,
  seasonId,
  gpslMonth = null,
  emptyLabel,
  metaTitle = null,
}) {
  const el = document.getElementById(panelId);
  if (!el) return;

  if (seasonId == null) {
    el.innerHTML = `<p class="empty">${emptyLabel}</p>`;
    return;
  }

  let q = supabase
    .from("competition_period_team")
    .select("id, season_id, season_label, gpsl_month, formation_id, computed_at")
    .eq("period_kind", periodKind)
    .eq("division_scope", divisionScope)
    .eq("season_id", seasonId)
    .order("id", { ascending: false })
    .limit(1);

  if (periodKind === "month") {
    if (!gpslMonth) {
      el.innerHTML = `<p class="empty">${emptyLabel}</p>`;
      return;
    }
    q = q.eq("gpsl_month", gpslMonth);
  }

  const { data: team, error: teamErr } = await q.maybeSingle();

  if (teamErr) {
    el.innerHTML = `<p class="empty">${teamErr.message}</p>`;
    return;
  }

  if (!team) {
    el.innerHTML = `<p class="empty">${emptyLabel}</p>`;
    return;
  }

  const { data: rows, error } = await supabase
    .from("competition_period_team_public")
    .select("*")
    .eq("team_id", team.id)
    .order("pitch_slot");

  if (error) {
    el.innerHTML = `<p class="empty">${error.message}</p>`;
    return;
  }

  if (!rows?.length) {
    el.innerHTML = '<p class="empty">Team lineup unavailable.</p>';
    return;
  }

  const sorted = [...rows].sort(
    (a, b) =>
      PERIOD_TEAM_SLOT_ORDER.indexOf(a.pitch_slot) -
      PERIOD_TEAM_SLOT_ORDER.indexOf(b.pitch_slot)
  );

  const title =
    metaTitle ||
    (team.gpsl_month
      ? formatGpslMonthLabel(team.gpsl_month)
      : "Team of the Year");
  const seasonMeta = seasonTabLabel(
    team.season_label,
    gameSeasonNumberFromLabel(team.season_label),
    team.season_id
  );

  const metaHtml = `
    <p class="meta" style="margin:0 0 4px;text-align:center;">
      <b>${title}</b> · ${seasonMeta}
    </p>`;

  el.innerHTML = renderFormationPitchHtml({
    formationId: team.formation_id,
    members: sorted,
    metaHtml,
    highlightClub: myClubShort,
    tableHtml: buildPeriodTeamStatsTable(sorted),
  });
}

async function onTotmSeasonSelect(id) {
  if (!Number.isFinite(id) || id === totmSelectedSeasonId) return;
  totmSelectedSeasonId = id;
  totmSelectedMonth = null;
  await refreshTotmSelectorsAndPanels();
}

function ootmRecordLine(a) {
  const gd = (a.gf ?? 0) - (a.ga ?? 0);
  const gdLabel = gd > 0 ? `+${gd}` : String(gd);
  return `${a.won ?? 0}–${a.drawn ?? 0}–${a.lost ?? 0} · ${a.pts ?? 0} pts · GD ${gdLabel} (${a.gf ?? 0}–${a.ga ?? 0})`;
}

function renderOotmCard(panelId, heading, award, emptyLabel) {
  const el = document.getElementById(panelId);
  if (!el) return;
  if (!award) {
    el.innerHTML = `<div style="font-size:12px;font-weight:700;color:#9cf;text-transform:uppercase;margin-bottom:6px;">${heading}</div><p class="empty">${emptyLabel}</p>`;
    return;
  }
  const tag = ownerTagHtml({
    ownerId: award.owner_id,
    ownerTag: award.owner_tag || "—",
    link: !!award.owner_id,
    compact: true,
    showBadgeImage: true,
  });
  el.innerHTML = `
    <div style="font-size:12px;font-weight:700;color:#9cf;text-transform:uppercase;margin-bottom:6px;">${heading}</div>
    <div style="font-size:17px;font-weight:700;margin-bottom:4px;">${tag}</div>
    <div style="color:var(--gpsl-accent-hover, #ffcc66);font-size:13px;margin-bottom:6px;">${escapeHtml(award.club_name || award.club_short_name || "—")}</div>
    <div style="color:#aaa;font-size:12px;">${escapeHtml(ootmRecordLine(award))} · ₿2,500</div>
  `;
}

async function renderOwnerOfMonth() {
  const seasonLabel =
    rollingSeasons.find((s) => s.id === totmSelectedSeasonId)?.label ||
    "this season";
  const monthLabel = totmSelectedMonth
    ? formatGpslMonthLabel(totmSelectedMonth)
    : null;
  const emptyBase = monthLabel
    ? `${monthLabel} · ${seasonLabel}`
    : seasonLabel;

  const emptySl = `No Super League Owner of the Month for ${emptyBase} yet — awarded when a GPSL month locks.`;
  const emptyCh = `No Championship Owner of the Month for ${emptyBase} yet — awarded when a GPSL month locks.`;

  if (!totmSelectedSeasonId || !totmSelectedMonth) {
    renderOotmCard("ootmSuperPanel", "Super League", null, emptySl);
    renderOotmCard("ootmChampPanel", "Championship", null, emptyCh);
    return;
  }

  const { data, error } = await supabase
    .from("competition_owner_month_awards_public")
    .select("*")
    .eq("season_id", totmSelectedSeasonId)
    .eq("gpsl_month", totmSelectedMonth);

  if (error) {
    const miss =
      /competition_owner_month|schema cache|does not exist/i.test(
        error.message || ""
      )
        ? "Run supabase/sql/patches/owner_of_the_month_20261022.sql in Supabase."
        : error.message || "Could not load Owner of the Month.";
    renderOotmCard("ootmSuperPanel", "Super League", null, miss);
    renderOotmCard("ootmChampPanel", "Championship", null, miss);
    return;
  }

  const rows = data || [];
  const sl = rows.find((r) => r.division_scope === "superleague") || null;
  const ch = rows.find((r) => r.division_scope === "championship") || null;
  renderOotmCard("ootmSuperPanel", "Super League", sl, emptySl);
  renderOotmCard("ootmChampPanel", "Championship", ch, emptyCh);
}

async function refreshTotmSelectorsAndPanels() {
  renderAwardSeasonTabs({
    rootId: "totmSeasonTabs",
    selectedSeasonId: totmSelectedSeasonId,
    ariaLabel: "Award season",
    onSelect: (id) => {
      void onTotmSeasonSelect(id);
    },
  });

  await loadTotmMonthsForSeason(totmSelectedSeasonId);
  renderTotmMonthTabs();
  await Promise.all([renderOwnerOfMonth(), renderTeamOfMonth()]);
}

async function renderTeamOfMonth() {
  const seasonLabel =
    rollingSeasons.find((s) => s.id === totmSelectedSeasonId)?.label ||
    "this season";
  const monthLabel = totmSelectedMonth
    ? formatGpslMonthLabel(totmSelectedMonth)
    : null;

  const emptyBase = monthLabel
    ? `${monthLabel} · ${seasonLabel}`
    : seasonLabel;

  await Promise.all([
    renderPeriodTeamPanel({
      panelId: "totmSuperPanel",
      periodKind: "month",
      divisionScope: "superleague",
      seasonId: totmSelectedSeasonId,
      gpslMonth: totmSelectedMonth,
      emptyLabel: `No Super League Team of the Month for ${emptyBase} yet — awarded when a GPSL month locks after confirmed league games.`,
    }),
    renderPeriodTeamPanel({
      panelId: "totmChampionshipPanel",
      periodKind: "month",
      divisionScope: "championship",
      seasonId: totmSelectedSeasonId,
      gpslMonth: totmSelectedMonth,
      emptyLabel: `No Championship Team of the Month for ${emptyBase} yet — awarded when a GPSL month locks after confirmed league games.`,
    }),
  ]);
}

async function renderTeamOfYear() {
  const seasonLabel =
    rollingSeasons.find((s) => s.id === totySelectedSeasonId)?.label ||
    "this season";

  renderAwardSeasonTabs({
    rootId: "totySeasonTabs",
    selectedSeasonId: totySelectedSeasonId,
    ariaLabel: "Team of the Year season",
    onSelect: (id) => {
      totySelectedSeasonId = id;
      void renderTeamOfYear();
    },
  });

  await renderPeriodTeamPanel({
    panelId: "totySuperPanel",
    periodKind: "season",
    divisionScope: "superleague",
    seasonId: totySelectedSeasonId,
    metaTitle: "Team of the Year",
    emptyLabel: `No Super League Team of the Year for ${seasonLabel} yet — awarded when the season closes.`,
  });
}

const STATS_TAB_IDS = {
  league: "leaguePanel",
  ballon: "ballonPanel",
  monthly: "monthlyPanel",
  toty: "totyPanel",
  cups: "cupsPanel",
  worldcup: "worldcupPanel",
};

function setActiveTab(tab, { syncHash = true } = {}) {
  const next = STATS_TAB_IDS[tab] ? tab : "league";
  activeTab = next;
  document.querySelectorAll(".stats-tab").forEach((btn) => {
    const on = btn.dataset.tab === next;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });
  Object.entries(STATS_TAB_IDS).forEach(([key, id]) => {
    const el = document.getElementById(id);
    if (el) el.hidden = key !== next;
  });

  if (next === "league") {
    renderLeague();
  } else if (next === "ballon") {
    void loadBallonRace();
  } else if (next === "monthly") {
    void refreshTotmSelectorsAndPanels();
  } else if (next === "toty") {
    void renderTeamOfYear();
  } else if (next === "cups") {
    renderCups();
  } else if (next === "worldcup") {
    renderWorldCup();
  }

  if (syncHash) {
    const url = new URL(window.location.href);
    if (next === "league") url.hash = "";
    else url.hash = next;
    window.history.replaceState({}, "", url);
  }
}

function statsHash() {
  return String(window.location.hash || "")
    .replace(/^#/, "")
    .toLowerCase();
}

function tabFromHash() {
  const raw = statsHash();
  if (raw === "scorers" || raw === "assists" || raw === "clean-sheets" || raw === "cleansheets") {
    return "league";
  }
  if (raw === "cup-scorers") return "cups";
  if (raw === "ballon" || raw === "ballondor" || raw === "ballon_dor") return "ballon";
  if (raw === "monthly" || raw === "awards" || raw === "ootm" || raw === "totm") {
    return "monthly";
  }
  if (raw === "toty" || raw === "team_of_the_year" || raw === "teamofyear") return "toty";
  if (raw === "cups" || raw === "cup") return "cups";
  if (raw === "worldcup" || raw === "wc" || raw === "international") return "worldcup";
  return "league";
}

function applyStatsDeepLink() {
  const params = new URLSearchParams(window.location.search);
  const cup = params.get("cup")?.trim() || "";
  const division = params.get("division")?.trim() || "";
  const cupSel = document.getElementById("cupFilter");
  if (cup && cupSel && [...cupSel.options].some((o) => o.value === cup)) cupSel.value = cup;
  const divSel = document.getElementById("divisionFilter");
  if (division && divSel && [...divSel.options].some((o) => o.value === division)) {
    divSel.value = division;
  }
}

function scrollStatsBoard() {
  const raw = statsHash();
  const id =
    raw === "scorers"
      ? "scorersTable"
      : raw === "assists"
        ? "assistsTable"
        : raw === "clean-sheets" || raw === "cleansheets"
          ? "cleanSheetsTable"
          : raw === "cup-scorers"
            ? "cupScorersTable"
            : raw === "worldcup" || raw === "wc" || raw === "international"
              ? "wcScorersTable"
              : "";
  if (!id) return;
  requestAnimationFrame(() => {
    document.getElementById(id)?.closest(".panel")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  await initGlobal();
  await loadClubsMap();
  await loadOwnerSupporterMap().catch(() => {});

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  const { data: club } = await supabase
    .from("Clubs")
    .select("ShortName, Club")
    .eq("owner_id", user.id)
    .maybeSingle();

  if (club?.ShortName) {
    myClubShort = club.ShortName;
    const { data: ownerNation } = await supabase
      .from("international_owner_nations")
      .select("nation_code")
      .eq("club_short_name", club.ShortName)
      .eq("is_active", true)
      .maybeSingle();
    if (ownerNation?.nation_code) myNation = ownerNation.nation_code;
  }

  const season = await loadCurrentSeason(supabase);
  const meta = document.getElementById("pageMeta");
  if (!season) {
    meta.textContent = "No active competition season.";
    return;
  }
  meta.textContent = `${season.label || "Season"} — league, cup, and international leaderboards`;
  ballonRaceSeasonId = season.id ?? null;

  await loadRollingSeasonOptions(season);

  [leagueRows, cupRows, internationalRows] = await Promise.all([
    loadPlayerSeasonStats(supabase),
    loadPlayerCupStats(supabase),
    loadInternationalPlayerStats(supabase),
  ]);

  document.getElementById("divisionFilter")?.addEventListener("change", renderLeague);
  document.getElementById("cupFilter")?.addEventListener("change", renderCups);
  wireBallonRaceTabs();
  document.querySelectorAll(".stats-tab").forEach((btn) => {
    btn.addEventListener("click", () => setActiveTab(btn.dataset.tab));
  });
  window.addEventListener("hashchange", () => {
    setActiveTab(tabFromHash(), { syncHash: false });
    scrollStatsBoard();
  });

  applyStatsDeepLink();
  setActiveTab(tabFromHash(), { syncHash: false });
  scrollStatsBoard();

  window.addEventListener("resize", () => {
    scheduleLeaderboardSync();
  });
});
