import { loadMe, loadStandingsLive, loadClubsNameMap, loadTablePlayoffQualifiers } from "../api.js";
import { escapeHtml, formatMoney, setStatus } from "../util.js";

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
      <p class="status" id="tbStatus">Loading…</p>
      <div id="tbBody"></div>
    </section>
  `;

  const status = root.querySelector("#tbStatus");
  const body = root.querySelector("#tbBody");
  const sub = root.querySelector("#tbSub");
  const filters = root.querySelector("#tbFilters");

  let rows = [];
  let myClub = "";
  let nameMap = new Map();
  let division = "superleague";
  let qualifiers = {};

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
      const cup = prestigeCup(d, pos, short, qualifiers);
      const prestigeKey = cup ? cup.toLowerCase() : "none";
      const tintKey = leagueTint(d, pos);
      const leagueKey = leagueBoundary(d, pos);
      const playoffCup =
        (pos === 16 || pos === 17) && (cup === "Shield" || cup === "Bowl") ? cup : "";
      const caption = zoneCaption(d, pos);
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
      const tags = statusTags(d, pos, cup, playoffCup);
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

  filters.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-div]");
    if (!btn) return;
    division = btn.dataset.div;
    renderFilters();
    render();
  });

  try {
    const me = await loadMe();
    myClub = me?.club_short_name || "";
    const [standings, clubs, playoffs] = await Promise.all([
      loadStandingsLive(),
      loadClubsNameMap(),
      loadTablePlayoffQualifiers(),
    ]);
    rows = standings;
    nameMap = clubs;
    qualifiers = playoffs || {};
    if (!divisions().includes(division)) division = divisions()[0] || "all";
    sub.textContent = `${rows.length} clubs`;
    setStatus(status, "");
    renderFilters();
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load tables", true);
  }
}
