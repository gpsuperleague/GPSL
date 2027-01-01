import { supabase, initGlobal } from "./global.js";
import {
  loadClubsMap,
  clubWithOwnerHtml,
  clubIsSeasonAbsentCached,
  clubIsVacant,
} from "./clubs_lookup.js?v=20261119-pts-star-inline";
import {
  loadCurrentSeason,
  loadLiveStandingsWithPrizes,
  loadPointsDeductedByClub,
  loadArchivedSeasonStandings,
  loadLeagueFixtures,
  loadShieldSpoonPlayoffQualifiers,
  groupStandingsByDivision,
  buildVenueStandings,
  rankVenueStandings,
  buildFormStandings,
  rankFormStandings,
  buildOverallStandings,
  countLaterMonthTableResults,
  compareStandingsRows,
  LEAGUE_DIVISIONS,
  statusForStanding,
  prestigeBarKeyForStanding,
  leagueTintKey,
  leagueBoundaryKey,
  PRESTIGE_CUP_BAR_COLORS,
  LEAGUE_TINT_LEGEND_COLORS,
  formatFormHtml,
  formatMoney,
  divisionLabelWithBadgeHtml,
  normalizeClubKey,
} from "./competition.js?v=20270101-later-months2";
import { loadCalendarStatus } from "./competition_calendar.js";

function seasonFromUrl() {
  return new URLSearchParams(window.location.search).get("season")?.trim() || "";
}

const PROGRESS_FILTER_STORAGE_PREFIX = "gpsl_progress_filters:";

let progressFilterUserId = null;

function progressFilterStorageKey(userId) {
  return `${PROGRESS_FILTER_STORAGE_PREFIX}${userId || "anonymous"}`;
}

function readPersistedProgressFilters(userId) {
  try {
    const raw = localStorage.getItem(progressFilterStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function savePersistedProgressFilters() {
  if (!progressFilterUserId) return;
  if (divisionFromUrl()) return;
  try {
    localStorage.setItem(
      progressFilterStorageKey(progressFilterUserId),
      JSON.stringify({
        divisions: divisionFilterState(),
        venue: venueFilterValue(),
        includeLaterMonths: includeLaterMonthsChecked(),
      })
    );
  } catch {
    /* private mode / quota */
  }
}

function applyPersistedProgressFilters(stored) {
  if (!stored) return;

  if (stored.divisions && typeof stored.divisions === "object") {
    for (const div of LEAGUE_DIVISIONS) {
      const el = document.querySelector(`.filter-div[data-division="${div}"]`);
      if (el && typeof stored.divisions[div] === "boolean") {
        el.checked = stored.divisions[div];
      }
    }
    syncFilterAllCheckbox();
  }

  const venue = stored.venue;
  if (venue === "" || venue === "home" || venue === "away" || venue === "form") {
    const radio = document.querySelector(`input[name="venueView"][value="${CSS.escape(venue)}"]`);
    if (radio) radio.checked = true;
  }

  const laterEl = document.getElementById("includeLaterMonths");
  if (laterEl && typeof stored.includeLaterMonths === "boolean") {
    laterEl.checked = stored.includeLaterMonths;
  }
}

function restoreProgressFilters(userId) {
  if (divisionFromUrl()) {
    applyDivisionFilterFromUrl();
    return;
  }
  applyPersistedProgressFilters(readPersistedProgressFilters(userId));
}

function divisionFromUrl() {
  const div = new URLSearchParams(window.location.search).get("division")?.trim() || "";
  return LEAGUE_DIVISIONS.includes(div) ? div : "";
}

function activeDivisionFilter() {
  const urlDiv = divisionFromUrl();
  if (urlDiv) {
    return Object.fromEntries(
      LEAGUE_DIVISIONS.map((d) => [d, d === urlDiv])
    );
  }
  return divisionFilterState();
}

function applyDivisionFilterFromUrl() {
  const div = divisionFromUrl();
  if (!div) return false;
  document.querySelectorAll(".filter-div").forEach((el) => {
    el.checked = el.dataset.division === div;
  });
  syncFilterAllCheckbox();
  return true;
}

function clearDivisionUrlParam() {
  if (!divisionFromUrl()) return;
  const url = new URL(window.location.href);
  url.searchParams.delete("division");
  const next = `${url.pathname}${url.search}${url.hash}`;
  history.replaceState(null, "", next);
}

function scrollToDivisionFromUrl() {
  const div = divisionFromUrl();
  if (!div) return;
  const scroll = () => {
    document
      .querySelector(`.division-panel[data-division="${div}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  requestAnimationFrame(() => requestAnimationFrame(scroll));
}

function setArchiveModeUi(seasonLabel) {
  const meta = document.getElementById("seasonMeta");
  if (meta) {
    meta.innerHTML = `Final tables — <b>${seasonLabel}</b> (archived) · <a class="gpsl-link" href="progress.html">Current season</a>`;
  }
  document.getElementById("homeAwaySection")?.setAttribute("hidden", "");
  const venueFilter = document.getElementById("venueFilter");
  if (venueFilter) venueFilter.hidden = true;
  const laterFilter = document.getElementById("laterMonthFilter");
  if (laterFilter) laterFilter.hidden = true;
  document.querySelector(".home-away-note")?.remove();
}

const DIVISION_TITLES = {
  superleague: "SuperLeague",
  championship_a: "Championship A",
  championship_b: "Championship B",
};

/** Shared column widths so all three division tables line up. */
const STANDINGS_COLGROUP = `
  <colgroup>
    <col class="col-pos" />
    <col class="col-club" />
    <col class="col-status" />
    <col class="col-stat col-mp" />
    <col class="col-stat col-w" />
    <col class="col-stat col-d" />
    <col class="col-stat col-l" />
    <col class="col-stat col-gf" />
    <col class="col-stat col-ga" />
    <col class="col-stat col-gd" />
    <col class="col-stat col-pts" />
    <col class="col-prize" />
    <col class="col-form" />
  </colgroup>`;

function renderLegend() {
  const el = document.getElementById("zoneLegend");
  const prestige = [
    { color: PRESTIGE_CUP_BAR_COLORS.super8, label: "Bar · Super8" },
    { color: PRESTIGE_CUP_BAR_COLORS.plate, label: "Bar · Plate" },
    { color: PRESTIGE_CUP_BAR_COLORS.shield, label: "Bar · Shield" },
    { color: PRESTIGE_CUP_BAR_COLORS.bowl, label: "Bar · Bowl" },
  ];
  const league = [
    { color: LEAGUE_TINT_LEGEND_COLORS.champion, label: "Tint · Champion" },
    { color: LEAGUE_TINT_LEGEND_COLORS.runner_up, label: "Tint · Runner-up" },
    { color: LEAGUE_TINT_LEGEND_COLORS.promotion, label: "Tint · Promotion" },
    { color: LEAGUE_TINT_LEGEND_COLORS.playoffs, label: "Tint · Playoffs" },
    { color: LEAGUE_TINT_LEGEND_COLORS.playoff, label: "Tint · 16v17 playoff" },
    { color: LEAGUE_TINT_LEGEND_COLORS.relegation, label: "Tint · Relegation / Spoon" },
  ];
  const lines = [
    { color: LEAGUE_TINT_LEGEND_COLORS.playoff, label: "Line · Playoff zone", dashed: true },
    { color: LEAGUE_TINT_LEGEND_COLORS.relegation, label: "Line · Relegation / Spoon", dashed: false },
  ];
  const chip = (i) =>
    `<span><i style="display:inline-block;width:12px;height:12px;border-radius:2px;background:${i.color};"></i> ${i.label}</span>`;
  const lineChip = (i) =>
    `<span><i class="legend-line${i.dashed ? " legend-line-dashed" : ""}" style="--line-color:${i.color};"></i> ${i.label}</span>`;
  el.innerHTML = `
    <span class="legend-group"><b>Left bar</b> (prestige cup) ${prestige.map(chip).join(" ")}</span>
    <span class="legend-group"><b>Row tint</b> (league) ${league.map(chip).join(" ")}</span>
    <span class="legend-group"><b>Zone lines</b> ${lines.map(lineChip).join(" ")}</span>
  `;
}

function gdDisplay(gd) {
  if (gd > 0) return `+${gd}`;
  return String(gd);
}

function renderStandingsTable(division, rows, myClub, opts = {}) {
  const {
    rankField = "table_position",
    showPrize = true,
    zoneBoundaries = true,
    panelTitle = DIVISION_TITLES[division],
    rankHeader = "#",
    tableClass = "standings-table",
    playoffQualifiers = shieldSpoonPlayoffQualifiers,
  } = opts;

  const panel = document.createElement("div");
  panel.className = "division-panel";
  panel.dataset.division = division;

  if (!rows.length) {
    panel.innerHTML = `
      <h2>${divisionLabelWithBadgeHtml(division, { size: "md", label: panelTitle })}</h2>
      <p class="empty-msg">No standings for this division.</p>
    `;
    return panel;
  }

  // Live tables: vacant clubs sink to the bottom (A–Z). Archived seasons keep
  // historical final_position order (don't re-rank by today's owner_id).
  const sinkVacant = opts.sinkVacant === true;
  const sortedRows = [...rows].sort((a, b) => {
    if (sinkVacant) {
      if (rankField === "venue_rank") return compareStandingsRows(a, b);
      const aVacant = clubIsVacant(a.club_short_name);
      const bVacant = clubIsVacant(b.club_short_name);
      if (aVacant !== bVacant) return aVacant ? 1 : -1;
      if (aVacant && bVacant) {
        return String(a.club_name || "").localeCompare(String(b.club_name || ""));
      }
    }
    const ra = a[rankField] ?? 999;
    const rb = b[rankField] ?? 999;
    return ra - rb;
  });

  let prevPrestigeKey = null;
  let prevLeagueKey = null;
  const tbody = sortedRows
    .map((row) => {
      const displayRank = row[rankField];
      const leaguePos = row.official_table_position ?? row.table_position;
      const prestigeKey = prestigeBarKeyForStanding(
        division,
        leaguePos,
        row.club_short_name,
        playoffQualifiers
      );
      const tintKey = leagueTintKey(division, leaguePos);
      const leagueKey = leagueBoundaryKey(division, leaguePos);
      const prestigeBoundary =
        zoneBoundaries &&
        prevPrestigeKey !== null &&
        prevPrestigeKey !== prestigeKey;
      const playoffBoundary =
        zoneBoundaries &&
        prevLeagueKey !== null &&
        (((leagueKey === "playoff" || leagueKey === "playoffs") &&
          prevLeagueKey !== "playoff" &&
          prevLeagueKey !== "playoffs") ||
          (division !== "superleague" &&
            leagueKey === "mid" &&
            prevLeagueKey === "playoffs"));
      const relegationBoundary =
        zoneBoundaries &&
        leagueKey === "relegation" &&
        prevLeagueKey !== null &&
        prevLeagueKey !== "relegation";
      const bowlBoundary =
        zoneBoundaries &&
        leagueKey === "bowl" &&
        prevLeagueKey !== null &&
        prevLeagueKey !== "bowl";
      if (zoneBoundaries) {
        prevPrestigeKey = prestigeKey;
        prevLeagueKey = leagueKey;
      }
      const statusText = statusForStanding(
        division,
        leaguePos,
        row.club_short_name,
        playoffQualifiers
      ).join(" · ");
      const mine =
        myClub?.short &&
        normalizeClubKey(row.club_short_name) === normalizeClubKey(myClub.short)
          ? " my-club"
          : "";
      const deducted = Number(row.pts_deducted) || 0;
      const deductionMark =
        deducted > 0
          ? `<sup class="pts-deduction-mark" title="${deducted === 1 ? "1 point deducted" : `${deducted} points deducted`}">*</sup>`
          : "";
      const absent = clubIsSeasonAbsentCached(row.club_short_name)
        ? " season-absent"
        : "";

      const prizeCell = showPrize
        ? (() => {
            const prizeAmt = Number(row.league_prize_amount || 0);
            const prizeTitle = row.league_prize_paid
              ? "Paid at end of league season"
              : "Projected if season ended now";
            return prizeAmt > 0
              ? `<td class="num prize-col" title="${prizeTitle}">${formatMoney(prizeAmt)}</td>`
              : `<td class="num prize-col">—</td>`;
          })()
        : `<td class="num prize-col muted-col" title="Overall league only">—</td>`;

      const leader = displayRank === 1 ? " row-leader" : "";

      return `
        <tr class="prestige-${prestigeKey} league-${tintKey}${prestigeBoundary ? " zone-boundary" : ""}${playoffBoundary ? " zone-boundary-playoff" : ""}${relegationBoundary || bowlBoundary ? " zone-boundary zone-boundary-relegation" : ""}${leader}${mine}${absent}">
          <td class="num pos-col">${displayRank}</td>
          <td class="club-col">${clubWithOwnerHtml(row.club_name, row.club_short_name, "inline", deductionMark)}</td>
          <td class="status-col">${statusText}</td>
          <td class="num stat-mp">${row.mp}</td>
          <td class="num stat-w">${row.w}</td>
          <td class="num stat-d">${row.d}</td>
          <td class="num stat-l">${row.l}</td>
          <td class="num stat-gf">${row.gf}</td>
          <td class="num stat-ga">${row.ga}</td>
          <td class="num stat-gd">${gdDisplay(row.gd)}</td>
          <td class="num stat-pts"><b>${row.pts}</b></td>
          ${prizeCell}
          <td class="form-cell">${formatFormHtml(row.form_last10)}</td>
        </tr>
      `;
    })
    .join("");

  const deductionNote = sortedRows.some((row) => Number(row.pts_deducted) > 0)
    ? `<p class="pts-deduction-note">* = point deduction</p>`
    : "";

  panel.innerHTML = `
    <h2>${divisionLabelWithBadgeHtml(division, { size: "md", label: panelTitle })}</h2>
    <div class="standings-table-scroll">
    <table class="${tableClass}">
      ${STANDINGS_COLGROUP}
      <thead>
        <tr>
          <th class="pos-col">${rankHeader}</th>
          <th class="club-col">Club</th>
          <th class="status-col">Status</th>
          <th class="stat-mp">MP</th>
          <th class="stat-w">W</th>
          <th class="stat-d">D</th>
          <th class="stat-l">L</th>
          <th class="stat-gf">GF</th>
          <th class="stat-ga">GA</th>
          <th class="stat-gd">GD</th>
          <th class="stat-pts">Pts</th>
          <th class="prize-col">Prize</th>
          <th class="form-col">Form</th>
        </tr>
      </thead>
      <tbody>${tbody}</tbody>
    </table>
    </div>
    ${deductionNote}
  `;

  panel.dataset.division = division;
  return panel;
}

let standingsGroups = {};
let venueStandingsGroups = { home: {}, away: {} };
let formStandingsGroups = {};
let myClubRef = { short: null, name: null };
let shieldSpoonPlayoffQualifiers = {
  championship_a: {},
  championship_b: {},
};

function divisionFilterState() {
  const state = {};
  for (const div of LEAGUE_DIVISIONS) {
    const el = document.querySelector(`.filter-div[data-division="${div}"]`);
    state[div] = el ? el.checked : true;
  }
  return state;
}

function venueFilterValue() {
  const checked = document.querySelector('input[name="venueView"]:checked');
  const v = checked?.value || "";
  return v === "home" || v === "away" || v === "form" ? v : "";
}

function includeLaterMonthsChecked() {
  return document.getElementById("includeLaterMonths")?.checked === true;
}

function formSlotsFromRow(row) {
  const raw = String(row?.form_last10 || "");
  const chars = [...raw].slice(-10);
  while (chars.length < 10) chars.unshift("");
  return chars;
}

function formSlotHtml(ch) {
  if (!ch) return `<span class="form-empty">·</span>`;
  if (ch === "-") return `<span class="form-v" title="Void (no owner either side)">–</span>`;
  return `<span class="form-${ch.toLowerCase()}">${ch}</span>`;
}

function renderFormTable(division, rows, myClub, opts = {}) {
  const {
    panelTitle = `${DIVISION_TITLES[division]} · Form (last 10)`,
  } = opts;
  const panel = document.createElement("div");
  panel.className = "division-panel";

  const sortedRows = [...(rows || [])].sort((a, b) => {
    const ra = a.form_rank ?? 999;
    const rb = b.form_rank ?? 999;
    return ra - rb || compareStandingsRows(a, b);
  });

  const tbody = sortedRows
    .map((row) => {
      const displayRank = row.form_rank ?? 0;
      const mine =
        myClub?.short &&
        normalizeClubKey(row.club_short_name) === normalizeClubKey(myClub.short)
          ? " my-club"
          : "";
      const absent = clubIsSeasonAbsentCached(row.club_short_name)
        ? " season-absent"
        : "";
      const slots = formSlotsFromRow(row)
        .map((ch) => `<td class="form-slot">${formSlotHtml(ch)}</td>`)
        .join("");
      const leader = displayRank === 1 ? " row-leader" : "";
      const leaguePos = row.official_table_position ?? row.table_position ?? displayRank;
      const prestigeKey = prestigeBarKeyForStanding(
        division,
        leaguePos,
        row.club_short_name,
        shieldSpoonPlayoffQualifiers
      );
      const tintKey = leagueTintKey(division, leaguePos);
      const gd = Number(row.gd) || 0;
      const gdTxt = gd > 0 ? `+${gd}` : String(gd);

      return `
        <tr class="prestige-${prestigeKey} league-${tintKey}${leader}${mine}${absent}">
          <td class="num pos-col">${displayRank}</td>
          <td class="club-col">${clubWithOwnerHtml(row.club_name, row.club_short_name, "inline")}</td>
          ${slots}
          <td class="num stat-mp">${row.mp}</td>
          <td class="num stat-w">${row.w}</td>
          <td class="num stat-d">${row.d}</td>
          <td class="num stat-l">${row.l}</td>
          <td class="num stat-gd">${gdTxt}</td>
          <td class="num stat-pts"><b>${row.pts}</b></td>
        </tr>`;
    })
    .join("");

  const slotHeads = Array.from({ length: 10 }, (_, i) => {
    const n = i + 1;
    const tip =
      n === 1
        ? "Oldest of the last 10"
        : n === 10
          ? "Most recent"
          : `Result ${n} of last 10 (oldest → newest)`;
    return `<th class="form-slot" title="${tip}">${n}</th>`;
  }).join("");

  panel.innerHTML = `
    <h2>${divisionLabelWithBadgeHtml(division, { size: "md", label: panelTitle })}</h2>
    <div class="standings-table-scroll">
    <table class="standings-table form-standings-table">
      <colgroup>
        <col class="col-pos" />
        <col class="col-club" />
        ${Array.from({ length: 10 }, () => `<col class="col-form-slot" />`).join("")}
        <col class="col-stat col-mp" />
        <col class="col-stat col-w" />
        <col class="col-stat col-d" />
        <col class="col-stat col-l" />
        <col class="col-stat col-gd" />
        <col class="col-stat col-pts" />
      </colgroup>
      <thead>
        <tr>
          <th class="pos-col">#</th>
          <th class="club-col">Club</th>
          ${slotHeads}
          <th class="stat-mp">MP</th>
          <th class="stat-w">W</th>
          <th class="stat-d">D</th>
          <th class="stat-l">L</th>
          <th class="stat-gd">GD</th>
          <th class="stat-pts">Pts</th>
        </tr>
      </thead>
      <tbody>${tbody || `<tr><td colspan="18" class="empty-msg">No standings yet.</td></tr>`}</tbody>
    </table>
    </div>
  `;
  panel.dataset.division = division;
  return panel;
}

function syncFilterAllCheckbox() {
  const allEl = document.getElementById("filterAll");
  if (!allEl) return;
  const boxes = [...document.querySelectorAll(".filter-div")];
  const checkedCount = boxes.filter((b) => b.checked).length;
  allEl.checked = checkedCount === boxes.length;
  allEl.indeterminate = checkedCount > 0 && checkedCount < boxes.length;
}

function renderTables() {
  const venue = venueFilterValue();
  const overallSection = document.getElementById("overallSection");
  const root = document.getElementById("tablesRoot");

  if (venue) {
    if (overallSection) overallSection.hidden = true;
    renderVenueTables();
    return;
  }

  if (overallSection) overallSection.hidden = false;

  const filter = activeDivisionFilter();
  const visible = LEAGUE_DIVISIONS.filter((div) => filter[div]);

  root.innerHTML = "";
  if (!visible.length) {
    root.innerHTML =
      '<p class="empty-msg">No divisions selected — tick at least one table above.</p>';
  } else {
    for (const div of visible) {
      root.appendChild(
        renderStandingsTable(div, standingsGroups[div] || [], myClubRef, {
          sinkVacant: !seasonFromUrl(),
        })
      );
    }
  }

  renderVenueTables();
}

function renderVenueTables() {
  const section = document.getElementById("homeAwaySection");
  const root = document.getElementById("homeAwayRoot");
  const title = document.getElementById("homeAwayTitle");
  const note = document.getElementById("homeAwayNote");
  const venue = venueFilterValue();

  if (!section || !root) return;

  if (!venue) {
    section.hidden = true;
    root.innerHTML = "";
    return;
  }

  const filter = activeDivisionFilter();
  const visible = LEAGUE_DIVISIONS.filter((div) => filter[div]);

  section.hidden = false;
  root.innerHTML = "";

  if (venue === "form") {
    title.textContent = "Form (last 10)";
    if (note) {
      note.innerHTML =
        "Table rebuilt from each club’s <b>last 10 counting league games</b> only (pts / W / D / L / GD). Ranked like a mini-league. Columns <b>1 → 10</b> are oldest → newest. Empty · means fewer than 10 played yet. Row colours still mirror overall league zones.";
    }
    if (!visible.length) {
      root.innerHTML =
        '<p class="empty-msg">No divisions selected — tick at least one table above.</p>';
      return;
    }
    for (const div of visible) {
      root.appendChild(
        renderFormTable(div, formStandingsGroups[div] || [], myClubRef)
      );
    }
    return;
  }

  const venueLabel = venue === "home" ? "Home" : "Away";
  const groups = venueStandingsGroups[venue] || {};

  title.textContent = `${venueLabel} records`;
  if (note) {
    note.innerHTML = includeLaterMonthsChecked()
      ? `Ranked by ${venueLabel.toLowerCase()} points only (best → worst). Form shows last 10
        <b>${venueLabel.toLowerCase()}</b> results, including later GPSL months. Preview only — promotion, cups, playoffs and prizes still use the official table.`
      : `Ranked by home or away points only (best → worst). Form shows last 10
        <b>home</b> or <b>away</b> results (same fixtures as the main table —
        early results wait for their GPSL month). Status column still reflects the overall league table.`;
  }

  if (!visible.length) {
    root.innerHTML =
      '<p class="empty-msg">No divisions selected — tick at least one table above.</p>';
    return;
  }

  for (const div of visible) {
    root.appendChild(
      renderStandingsTable(div, groups[div] || [], myClubRef, {
        rankField: "venue_rank",
        showPrize: false,
        zoneBoundaries: false,
        sinkVacant: true,
        panelTitle: `${DIVISION_TITLES[div]} · ${venueLabel}`,
        rankHeader: venue === "home" ? "H#" : "A#",
        tableClass: "standings-table venue-standings-table",
      })
    );
  }
}

function wireDivisionFilter() {
  const allEl = document.getElementById("filterAll");
  const divBoxes = [...document.querySelectorAll(".filter-div")];

  allEl?.addEventListener("change", () => {
    clearDivisionUrlParam();
    const on = allEl.checked;
    for (const box of divBoxes) box.checked = on;
    allEl.indeterminate = false;
    savePersistedProgressFilters();
    renderTables();
  });

  for (const box of divBoxes) {
    box.addEventListener("change", () => {
      clearDivisionUrlParam();
      syncFilterAllCheckbox();
      savePersistedProgressFilters();
      renderTables();
    });
  }

  for (const radio of document.querySelectorAll('input[name="venueView"]')) {
    radio.addEventListener("change", () => {
      savePersistedProgressFilters();
      renderTables();
    });
  }

  document.getElementById("includeLaterMonths")?.addEventListener("change", () => {
    applyLaterMonthView();
    savePersistedProgressFilters();
    renderTables();
  });
}

let officialStandings = [];
let leagueFixtures = [];
let tableCalendarStatus = null;
let laterMonthResultCount = 0;

function applyLaterMonthView() {
  const includeLater = includeLaterMonthsChecked();
  const standings = includeLater
    ? buildOverallStandings(officialStandings, leagueFixtures, tableCalendarStatus, {
        includeLaterMonths: true,
      })
    : officialStandings;
  standingsGroups = groupStandingsByDivision(standings);
  buildVenueGroups(
    standings,
    leagueFixtures,
    includeLater ? null : tableCalendarStatus
  );
  const note = document.getElementById("laterMonthNote");
  if (note) {
    note.hidden = !includeLater;
    note.textContent = includeLater
      ? laterMonthResultCount
        ? `Preview only. Includes ${laterMonthResultCount} result${
            laterMonthResultCount === 1 ? "" : "s"
          } from later GPSL months. Promotion, cups, playoffs and prizes still use the official table.`
        : "Preview only. No later-month results are waiting yet. Promotion, cups, playoffs and prizes still use the official table."
      : "";
  }
}

function buildVenueGroups(allStandings, fixtures, calendarStatus = null) {
  for (const venue of ["home", "away"]) {
    const ranked = rankVenueStandings(
      buildVenueStandings(allStandings, fixtures, venue, calendarStatus)
    );
    venueStandingsGroups[venue] = groupStandingsByDivision(ranked);
  }
  const formRanked = rankFormStandings(
    buildFormStandings(allStandings, fixtures, calendarStatus)
  );
  formStandingsGroups = groupStandingsByDivision(formRanked);
}

document.addEventListener("DOMContentLoaded", async () => {
  applyDivisionFilterFromUrl();

  await initGlobal();
  await loadClubsMap();
  renderLegend();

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
  myClubRef = { short: club?.ShortName || null, name: club?.Club || null };
  progressFilterUserId = user.id;
  restoreProgressFilters(user.id);

  const archiveSeason = seasonFromUrl();
  const meta = document.getElementById("seasonMeta");
  const root = document.getElementById("tablesRoot");

  if (archiveSeason) {
    setArchiveModeUi(archiveSeason);
    const archived = await loadArchivedSeasonStandings(supabase, archiveSeason);
    if (!archived.length) {
      root.innerHTML = `<p class="empty-msg">No archived tables for season “${archiveSeason}”. Check the season label matches the trophy (e.g. 2024/25).</p>`;
      return;
    }
    shieldSpoonPlayoffQualifiers = { championship_a: {}, championship_b: {} };
    standingsGroups = groupStandingsByDivision(archived);
    applyDivisionFilterFromUrl();
    wireDivisionFilter();
    renderTables();
    scrollToDivisionFromUrl();
    return;
  }

  const season = await loadCurrentSeason(supabase);

  if (!season) {
    meta.textContent = "No active competition season yet.";
    document.getElementById("divisionFilter")?.remove();
    document.getElementById("venueFilter")?.remove();
    document.getElementById("homeAwaySection")?.remove();
    root.innerHTML =
      '<p class="empty-msg">The league admin will set up the season from GPSL Admin.</p>';
    return;
  }

  meta.textContent = `${season.label} · ${season.status}${
    season.started_at
      ? ` · started ${new Date(season.started_at).toLocaleDateString()}`
      : ""
  } · 3 pts win · 1 pt draw`;

  const [standings, pointsDeducted, fixtures, playoffQualifiers, calendarStatus] =
    await Promise.all([
      loadLiveStandingsWithPrizes(supabase),
      loadPointsDeductedByClub(supabase),
      loadLeagueFixtures(supabase),
      loadShieldSpoonPlayoffQualifiers(supabase, season.id),
      loadCalendarStatus(supabase),
    ]);
  shieldSpoonPlayoffQualifiers = playoffQualifiers;
  for (const row of standings) {
    row.pts_deducted =
      pointsDeducted.get(`${row.season_id}:${row.club_short_name}`) || 0;
  }
  officialStandings = standings;
  leagueFixtures = fixtures;
  tableCalendarStatus = calendarStatus;
  laterMonthResultCount = countLaterMonthTableResults(fixtures, calendarStatus);
  applyLaterMonthView();

  applyDivisionFilterFromUrl();
  wireDivisionFilter();
  renderTables();
  scrollToDivisionFromUrl();
});
