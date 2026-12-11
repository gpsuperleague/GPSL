import { loadMe, loadStandingsLive, loadClubsNameMap } from "../api.js";
import { escapeHtml, setStatus } from "../util.js";

function divLabel(d) {
  const s = String(d || "").toLowerCase();
  if (s === "superleague") return "SuperLeague";
  if (s === "championship_a" || s === "championships_a") return "Championship A";
  if (s === "championship_b" || s === "championships_b") return "Championship B";
  if (s.includes("championship")) return "Championship";
  return d || "Division";
}

export async function renderTables(root) {
  root.innerHTML = `
    <section class="screen screen-list">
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
  let division = "all";

  function clubLabel(short) {
    const s = String(short || "").trim();
    return nameMap.get(s) || nameMap.get(s.toUpperCase()) || s;
  }

  function divisions() {
    return [...new Set(rows.map((r) => r.division).filter(Boolean))];
  }

  function visible() {
    if (division === "all") return rows;
    return rows.filter((r) => String(r.division) === division);
  }

  function renderFilters() {
    const divs = divisions();
    filters.innerHTML =
      `<button type="button" class="mail-chip${division === "all" ? " is-on" : ""}" data-div="all">All</button>` +
      divs
        .map(
          (d) =>
            `<button type="button" class="mail-chip${
              division === d ? " is-on" : ""
            }" data-div="${escapeHtml(d)}">${escapeHtml(divLabel(d))}</button>`
        )
        .join("");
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

    const parts = [];
    for (const [d, group] of byDiv) {
      group.sort(
        (a, b) =>
          Number(a.table_position || a.position || 99) -
          Number(b.table_position || b.position || 99)
      );
      parts.push(`<h2 class="section-title">${escapeHtml(divLabel(d))}</h2>`);
      parts.push(`<div class="tb-wrap"><table class="tb-table">
        <thead><tr>
          <th>#</th><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th>
        </tr></thead>
        <tbody>
        ${group
          .map((r) => {
            const short = r.club_short_name || r.club || "";
            const mine = myClub && String(short) === String(myClub);
            const pos = r.table_position ?? r.position ?? "";
            // Standings views use mp/w/d/l/gd/pts (not played/won/…)
            const mp = Number(r.mp ?? r.played ?? r.p ?? 0);
            const w = Number(r.w ?? r.won ?? 0);
            const d = Number(r.d ?? r.drawn ?? 0);
            const l = Number(r.l ?? r.lost ?? 0);
            const gd = Number(r.gd ?? r.goal_difference ?? 0);
            const pts = Number(r.pts ?? r.points ?? 0);
            return `<tr class="${mine ? "is-mine" : ""}">
              <td>${escapeHtml(String(pos))}</td>
              <td class="tb-club">${escapeHtml(clubLabel(short))}</td>
              <td>${escapeHtml(String(mp))}</td>
              <td>${escapeHtml(String(w))}</td>
              <td>${escapeHtml(String(d))}</td>
              <td>${escapeHtml(String(l))}</td>
              <td>${gd > 0 ? "+" : ""}${escapeHtml(String(gd))}</td>
              <td><b>${escapeHtml(String(pts))}</b></td>
            </tr>`;
          })
          .join("")}
        </tbody></table></div>`);
    }
    body.innerHTML = parts.join("");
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
    const [standings, clubs] = await Promise.all([
      loadStandingsLive(),
      loadClubsNameMap(),
    ]);
    rows = standings;
    nameMap = clubs;
    sub.textContent = `${rows.length} clubs`;
    setStatus(status, "");
    renderFilters();
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load tables", true);
  }
}
