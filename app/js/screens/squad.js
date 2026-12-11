import { loadMe, loadClubSquadPlayers } from "../api.js";
import { escapeHtml, setStatus } from "../util.js";

export async function renderSquad(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Squad</h1>
        <p class="screen-sub" id="sqSub">Your players</p>
      </header>
      <div class="filter-row" id="sqFilters">
        <button type="button" class="mail-chip is-on" data-pos="all">All</button>
        <button type="button" class="mail-chip" data-pos="GK">GK</button>
        <button type="button" class="mail-chip" data-pos="DEF">DEF</button>
        <button type="button" class="mail-chip" data-pos="MID">MID</button>
        <button type="button" class="mail-chip" data-pos="ATT">ATT</button>
      </div>
      <p class="status" id="sqStatus">Loading…</p>
      <div id="sqBody"></div>
    </section>
  `;

  const status = root.querySelector("#sqStatus");
  const body = root.querySelector("#sqBody");
  const sub = root.querySelector("#sqSub");
  let players = [];
  let filter = "all";

  const DEF = new Set(["CB", "LB", "RB"]);
  const MID = new Set(["DMF", "CMF", "AMF", "LMF", "RMF"]);
  const ATT = new Set(["LWF", "RWF", "SS", "CF"]);

  function visible() {
    if (filter === "all") return players;
    if (filter === "GK") return players.filter((p) => String(p.Position || "").toUpperCase() === "GK");
    if (filter === "DEF") return players.filter((p) => DEF.has(String(p.Position || "").toUpperCase()));
    if (filter === "MID") return players.filter((p) => MID.has(String(p.Position || "").toUpperCase()));
    if (filter === "ATT") return players.filter((p) => ATT.has(String(p.Position || "").toUpperCase()));
    return players;
  }

  function render() {
    const rows = visible();
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No players in this filter.</p>`;
      return;
    }
    body.innerHTML = `<ul class="md-avail-list">${rows
      .map(
        (p) =>
          `<li class="md-player">` +
          `<span class="md-pos">${escapeHtml(p.Position || "—")}</span>` +
          `<span class="md-name">${escapeHtml(p.Name || "Player")}` +
          `<em class="row-meta">${escapeHtml(p.Nation || "")}${
            p.Age != null ? ` · ${escapeHtml(String(p.Age))}` : ""
          }</em></span>` +
          `<span class="md-rating">${escapeHtml(String(p.Rating ?? ""))}</span>` +
          `</li>`
      )
      .join("")}</ul>`;
  }

  root.querySelector("#sqFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pos]");
    if (!btn) return;
    filter = btn.dataset.pos;
    root.querySelectorAll("#sqFilters .mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.pos === filter);
    });
    render();
  });

  try {
    const me = await loadMe();
    const club = me?.club_short_name;
    if (!club) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No club linked.</p>`;
      return;
    }
    players = await loadClubSquadPlayers(club);
    sub.textContent = `${club} · ${players.length} players`;
    setStatus(status, "");
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load squad", true);
  }
}
