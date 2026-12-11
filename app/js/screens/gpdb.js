import { searchGpdbPlayers } from "../api.js";
import { escapeHtml, formatMoney, setStatus } from "../util.js";

const POSITIONS = ["", "GK", "CB", "LB", "RB", "DMF", "CMF", "AMF", "LMF", "RMF", "LWF", "RWF", "SS", "CF"];

export async function renderGpdb(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Players</h1>
        <p class="screen-sub">Search the database</p>
      </header>
      <div class="search-row">
        <input id="gpSearch" type="search" placeholder="Player name…" autocomplete="off" />
      </div>
      <div class="filter-row" id="gpPos">
        ${POSITIONS.map(
          (p) =>
            `<button type="button" class="mail-chip${p === "" ? " is-on" : ""}" data-pos="${escapeHtml(
              p
            )}">${p || "All"}</button>`
        ).join("")}
      </div>
      <p class="status" id="gpStatus">Type a name to search.</p>
      <div id="gpBody"></div>
    </section>
  `;

  const status = root.querySelector("#gpStatus");
  const body = root.querySelector("#gpBody");
  const search = root.querySelector("#gpSearch");
  const posRow = root.querySelector("#gpPos");
  let position = "";
  let timer = null;
  let seq = 0;

  function renderRows(rows) {
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No players match.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${rows
      .map((p) => {
        const club = p.Contracted_Team || "Free agent";
        const style = p.Playstyle || "";
        return (
          `<li class="list-row card">` +
          `<div class="list-main">` +
          `<div class="list-title">${escapeHtml(p.Name || "Player")}</div>` +
          `<div class="list-snip">${escapeHtml(p.Position || "—")} · ${escapeHtml(
            String(p.Rating ?? "—")
          )}${style ? ` · ${escapeHtml(style)}` : ""}</div>` +
          `</div>` +
          `<div class="list-meta">` +
          `<div>${escapeHtml(club)}</div>` +
          `<div class="muted">${escapeHtml(formatMoney(p.market_value))}</div>` +
          `</div>` +
          `</li>`
        );
      })
      .join("")}</ul>`;
  }

  async function runSearch() {
    const q = search.value || "";
    const my = ++seq;
    if (!String(q).trim() && !position) {
      setStatus(status, "Type a name to search.");
      body.innerHTML = "";
      return;
    }
    setStatus(status, "Searching…");
    try {
      const rows = await searchGpdbPlayers({ query: q, position, limit: 40 });
      if (my !== seq) return;
      setStatus(status, rows.length ? `${rows.length} shown` : "");
      renderRows(rows);
    } catch (err) {
      if (my !== seq) return;
      setStatus(status, err.message || "Search failed", true);
      body.innerHTML = "";
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => void runSearch(), 280);
  }

  search.addEventListener("input", schedule);
  posRow.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pos]");
    if (!btn) return;
    position = btn.dataset.pos || "";
    posRow.querySelectorAll(".mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c === btn);
    });
    void runSearch();
  });
}
