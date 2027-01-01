import {
  loadMe,
  loadStandingsLive,
  loadClubsNameMap,
  loadTablePlayoffQualifiers,
  loadLeagueTableFixtures,
  loadTableCalendarStatus,
} from "../api.js?v=20270101-later-months2";
import { escapeHtml, formatMoney, setStatus } from "../util.js";

const GPSL_MONTH_ORDER = [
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

function gpslMonthSortIndex(month) {
  const i = GPSL_MONTH_ORDER.indexOf(String(month || "").toLowerCase());
  return i >= 0 ? i : null;
}

function fixtureMonthIsOpen(fixture, calendarStatus) {
  const active = calendarStatus?.active_gpsl_month;
  if (!active) {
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
  const fSort = gpslMonthSortIndex(fixture?.gpsl_month);
  const aSort = gpslMonthSortIndex(active);
  if (fSort == null || aSort == null) return true;
  return fSort <= aSort;
}

function isVoidFixture(fixture) {
  if (!fixture || fixture.status !== "played") return false;
  if (fixture.is_void) return true;
  return fixture.home_goals == null && fixture.away_goals == null;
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
  return { homeGoals, awayGoals, isVoid };
}

function compareTableRows(a, b) {
  const aVacant = a?.is_vacant === true;
  const bVacant = b?.is_vacant === true;
  if (aVacant !== bVacant) return aVacant ? 1 : -1;
  const nameCmp = String(a?.club_name || "").localeCompare(String(b?.club_name || ""));
  if (aVacant && bVacant) return nameCmp;
  return (
    (Number(b.pts) || 0) - (Number(a.pts) || 0) ||
    (Number(b.gd) || 0) - (Number(a.gd) || 0) ||
    (Number(b.gf) || 0) - (Number(a.gf) || 0) ||
    nameCmp
  );
}

function tallyAppStandings(baseRows, fixtures, calendarStatus, includeLaterMonths) {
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
    if (fixture.competition_type && fixture.competition_type !== "league") continue;
    const score = leagueFixtureScore(fixture);
    if (!score) continue;
    if (!includeLaterMonths && !fixtureMonthIsOpen(fixture, calendarStatus)) continue;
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
  return [...byKey.values()].map((entry) => {
    entry.gd = entry.gf - entry.ga;
    entry.form_last10 = entry.formEntries
      .sort((a, b) => a.matchday - b.matchday)
      .slice(-10)
      .map((item) => item.r)
      .join("");
    delete entry.formEntries;
    return entry;
  });
}

function buildLaterMonthStandings(baseRows, fixtures, calendarStatus) {
  const official = tallyAppStandings(baseRows, fixtures, calendarStatus, false);
  const preview = tallyAppStandings(baseRows, fixtures, calendarStatus, true);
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
      official_table_position: base.table_position,
    };
  });
  const byDiv = new Map();
  for (const row of adjusted) {
    const div = row.division || "other";
    if (!byDiv.has(div)) byDiv.set(div, []);
    byDiv.get(div).push(row);
  }
  const ranked = [];
  for (const group of byDiv.values()) {
    group.sort(compareTableRows);
    group.forEach((row, idx) => ranked.push({ ...row, table_position: idx + 1 }));
  }
  return ranked;
}

function countLaterMonthResults(fixtures, calendarStatus) {
  let count = 0;
  for (const fixture of fixtures || []) {
    const score = leagueFixtureScore(fixture);
    if (!score) continue;
    if (!fixtureMonthIsOpen(fixture, calendarStatus)) count += 1;
  }
  return count;
}

const DIVISION_ORDER = ["superleague", "championship_a", "championship_b"];

function divLabel(d) {
  const s = String(d || "").toLowerCase();
  if (s === "superleague") return "Super League";
  if (s === "championship_a" || s === "championships_a") return "Championship A";
  if (s === "championship_b" || s === "championships_b") return "Championship B";
  if (s.includes("championship")) return "Championship";
  return d || "Division";
}

function divisionRank(d) {
  const i = DIVISION_ORDER.indexOf(String(d || ""));
  return i === -1 ? 99 : i;
}

function prestigeCup(division, position, clubShort, qualifiers) {
  if (division === "superleague") {
    if (position <= 8) return "Super8";
    if (position <= 16) return "Plate";
    if (position <= 20) return "Shield";
    return "";
  }
  if (position <= 4) return "Plate";
  if (position >= 5 && position <= 15) return "Shield";
  if (position >= 18) return "Bowl";
  if (position === 16 || position === 17) {
    const divQ = qualifiers?.[division];
    const me = String(clubShort || "").trim().toUpperCase();
    if (divQ?.shield && String(divQ.shield).trim().toUpperCase() === me) return "Shield";
    if (divQ?.bowl && String(divQ.bowl).trim().toUpperCase() === me) return "Bowl";
  }
  return "";
}

function leagueTint(division, position) {
  if (position === 1) return "champion";
  if (position === 2) return "runner_up";
  if (division === "superleague") {
    if (position >= 18) return "relegation";
    if (position >= 16) return "playoff";
    return "safe";
  }
  if (position >= 18) return "bowl";
  if (position >= 16) return "playoff";
  if (position >= 3 && position <= 6) return "playoffs";
  if (position <= 2) return "promotion";
  return "safe";
}

function leagueBoundary(division, position) {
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

function statusTags(division, position, cup, playoffCup) {
  const tags = [];
  if (position === 1) tags.push("Champion");
  if (position === 2) tags.push("Runner-up");
  if (cup) tags.push(cup);
  if (division === "superleague") {
    if (position >= 16 && position <= 17) tags.push("SL playoff");
    if (position >= 18) tags.push("Relegation");
    return tags;
  }
  if (position >= 16 && position <= 17 && !playoffCup) tags.push("Shield/Bowl PO");
  if (position <= 2) tags.push("Promotion");
  if (position >= 3 && position <= 6) tags.push("Playoffs");
  return tags;
}

function zoneCaption(division, position) {
  if (division === "superleague") {
    if (position <= 8) return "Super8";
    if (position <= 15) return "Plate";
    if (position <= 17) return "Plate · SL playoff";
    return "Shield · Relegation";
  }
  if (position <= 2) return "Plate · Promotion";
  if (position <= 4) return "Plate · Playoffs";
  if (position <= 6) return "Shield · Playoffs";
  if (position <= 15) return "Shield";
  if (position <= 17) return "Shield/Bowl playoff";
  return "Bowl · Spoon";
}

function formHtml(form) {
  const raw = String(form || "").trim();
  if (!raw) return "—";
  return [...raw]
    .map((ch) => {
      const key = ch === "-" ? "v" : ch.toLowerCase();
      const label = ch === "-" ? "–" : ch.toUpperCase();
      return `<i class="tb-form tb-form-${escapeHtml(key)}">${escapeHtml(label)}</i>`;
    })
    .join("");
}

export async function renderTables(root) {
  root.innerHTML = `
    <section class="screen screen-list screen-tables">
      <header class="screen-head">
        <h1>Tables</h1>
        <p class="screen-sub" id="tbSub">League standings</p>
      </header>
      <div class="filter-row" id="tbFilters"></div>
      <label class="tb-later-toggle">
        <input type="checkbox" id="tbIncludeLaterMonths">
        Include results from later GPSL months
      </label>
      <p class="tb-later-note" id="tbLaterNote" hidden></p>
      <p class="status" id="tbStatus">Loading…</p>
      <div id="tbBody"></div>
    </section>
  `;

  const status = root.querySelector("#tbStatus");
  const body = root.querySelector("#tbBody");
  const sub = root.querySelector("#tbSub");
  const filters = root.querySelector("#tbFilters");

  let rows = [];
  let officialRows = [];
  let laterRows = [];
  let laterCount = 0;
  let myClub = "";
  let nameMap = new Map();
  let division = "superleague";
  let qualifiers = {};
  const laterToggle = root.querySelector("#tbIncludeLaterMonths");
  const laterNote = root.querySelector("#tbLaterNote");

  function clubLabel(row) {
    const short = String(row.club_short_name || row.club || "").trim();
    return row.club_name || nameMap.get(short) || nameMap.get(short.toUpperCase()) || short;
  }

  function divisions() {
    return [...new Set(rows.map((r) => r.division).filter(Boolean))].sort(
      (a, b) => divisionRank(a) - divisionRank(b) || String(a).localeCompare(String(b))
    );
  }

  function visible() {
    if (division === "all") return rows;
    return rows.filter((r) => String(r.division) === division);
  }

  function renderFilters() {
    const divs = divisions();
    const chips = [...divs, "all"];
    filters.innerHTML = chips
      .map((d) => {
        const label = d === "all" ? "All" : divLabel(d);
        const on = division === d ? " is-on" : "";
        return `<button type="button" class="mail-chip${on}" data-div="${escapeHtml(d)}">${escapeHtml(
          label
        )}</button>`;
      })
      .join("");
  }

  function renderGroup(d, group) {
    group.sort(
      (a, b) =>
        Number(a.table_position || a.position || 99) -
        Number(b.table_position || b.position || 99)
    );

    let prevPrestige = null;
    let prevLeague = null;
    let prevCaption = "";
    const bodyRows = [];

    for (const r of group) {
      const short = r.club_short_name || r.club || "";
      const pos = Number(r.table_position ?? r.position ?? 0);
      const zonePos = Number(r.official_table_position ?? pos);
      const cup = prestigeCup(d, zonePos, short, qualifiers);
      const prestigeKey = cup ? cup.toLowerCase() : "none";
      const tintKey = leagueTint(d, zonePos);
      const leagueKey = leagueBoundary(d, zonePos);
      const playoffCup =
        (zonePos === 16 || zonePos === 17) && (cup === "Shield" || cup === "Bowl") ? cup : "";
      const caption = zoneCaption(d, zonePos);
      const prestigeBoundary = prevPrestige !== null && prevPrestige !== prestigeKey;
      const playoffBoundary =
        prevLeague !== null &&
        (((leagueKey === "playoff" || leagueKey === "playoffs") &&
          prevLeague !== "playoff" &&
          prevLeague !== "playoffs") ||
          (d !== "superleague" && leagueKey === "mid" && prevLeague === "playoffs"));
      const relegationBoundary =
        leagueKey === "relegation" && prevLeague !== null && prevLeague !== "relegation";
      const bowlBoundary = leagueKey === "bowl" && prevLeague !== null && prevLeague !== "bowl";

      if (caption && caption !== prevCaption) {
        bodyRows.push(
          `<tr class="tb-zone-row"><td colspan="11">${escapeHtml(caption)}</td></tr>`
        );
        prevCaption = caption;
      }

      prevPrestige = prestigeKey;
      prevLeague = leagueKey;

      const mine = myClub && String(short) === String(myClub);
      const mp = Number(r.mp ?? r.played ?? 0);
      const w = Number(r.w ?? 0);
      const drawn = Number(r.d ?? 0);
      const l = Number(r.l ?? 0);
      const gf = Number(r.gf ?? 0);
      const ga = Number(r.ga ?? 0);
      const gd = Number(r.gd ?? 0);
      const pts = Number(r.pts ?? 0);
      const prize = Number(r.league_prize_amount || 0);
      const statusPos = Number(r.official_table_position ?? pos);
      const statusCup = prestigeCup(d, statusPos, short, qualifiers);
      const statusPlayoffCup =
        (statusPos === 16 || statusPos === 17) && (statusCup === "Shield" || statusCup === "Bowl")
          ? statusCup
          : "";
      const tags = statusTags(d, statusPos, statusCup, statusPlayoffCup);
      const classes = [
        `prestige-${prestigeKey}`,
        `league-${tintKey}`,
        prestigeBoundary ? "zone-boundary" : "",
        playoffBoundary ? "zone-boundary-playoff" : "",
        relegationBoundary || bowlBoundary ? "zone-boundary zone-boundary-relegation" : "",
        mine ? "is-mine" : "",
        pos === 1 ? "is-leader" : "",
      ]
        .filter(Boolean)
        .join(" ");

      bodyRows.push(`<tr class="${classes}">
        <td class="tb-pos">${escapeHtml(String(pos || ""))}</td>
        <td class="tb-club">
          <span>${escapeHtml(clubLabel(r))}</span>
          <small>${escapeHtml(tags.join(" · ") || "Mid-table")}${
            prize > 0 ? ` · ${escapeHtml(formatMoney(prize))}` : ""
          }</small>
        </td>
        <td>${escapeHtml(String(mp))}</td>
        <td>${escapeHtml(String(w))}</td>
        <td>${escapeHtml(String(drawn))}</td>
        <td>${escapeHtml(String(l))}</td>
        <td>${escapeHtml(String(gf))}</td>
        <td>${escapeHtml(String(ga))}</td>
        <td>${gd > 0 ? "+" : ""}${escapeHtml(String(gd))}</td>
        <td><b>${escapeHtml(String(pts))}</b></td>
        <td class="tb-form-cell">${formHtml(r.form_last10)}</td>
      </tr>`);
    }

    return `<h2 class="section-title">${escapeHtml(divLabel(d))}</h2>
      <p class="tb-legend">Left bar is the cup place. Lines mark Super8, Plate, Shield, playoffs and relegation.</p>
      <div class="tb-wrap"><table class="tb-table">
        <thead><tr>
          <th>#</th><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th><th>Form</th>
        </tr></thead>
        <tbody>${bodyRows.join("")}</tbody>
      </table></div>`;
  }

  function render() {
    const list = visible();
    if (!list.length) {
      body.innerHTML = `<p class="empty">No standings yet.</p>`;
      return;
    }

    const byDiv = new Map();
    for (const r of list) {
      const d = r.division || "other";
      if (!byDiv.has(d)) byDiv.set(d, []);
      byDiv.get(d).push(r);
    }

    const ordered = [...byDiv.keys()].sort(
      (a, b) => divisionRank(a) - divisionRank(b) || String(a).localeCompare(String(b))
    );
    body.innerHTML = ordered.map((d) => renderGroup(d, byDiv.get(d))).join("");
  }

  function applyLaterMonthView() {
    const on = laterToggle?.checked === true;
    rows = on ? laterRows : officialRows;
    if (laterNote) {
      laterNote.hidden = !on;
      laterNote.textContent = on
        ? laterCount
          ? `Preview only. Includes ${laterCount} result${
              laterCount === 1 ? "" : "s"
            } from later GPSL months. Promotion, cups, playoffs and prizes still use the official table.`
          : "Preview only. No later-month results are waiting yet. Promotion, cups, playoffs and prizes still use the official table."
        : "";
    }
    sub.textContent = `${rows.length} clubs`;
  }

  filters.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-div]");
    if (!btn) return;
    division = btn.dataset.div;
    renderFilters();
    render();
  });

  laterToggle?.addEventListener("change", () => {
    applyLaterMonthView();
    render();
  });

  try {
    const me = await loadMe();
    myClub = me?.club_short_name || "";
    const [standings, clubs, playoffs, fixtures, calendarStatus] = await Promise.all([
      loadStandingsLive(),
      loadClubsNameMap(),
      loadTablePlayoffQualifiers(),
      loadLeagueTableFixtures(),
      loadTableCalendarStatus(),
    ]);
    officialRows = standings;
    laterRows = buildLaterMonthStandings(standings, fixtures, calendarStatus);
    laterCount = countLaterMonthResults(fixtures, calendarStatus);
    nameMap = clubs;
    qualifiers = playoffs || {};
    applyLaterMonthView();
    if (!divisions().includes(division)) division = divisions()[0] || "all";
    setStatus(status, "");
    renderFilters();
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load tables", true);
  }
}
