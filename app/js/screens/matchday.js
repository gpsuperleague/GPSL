import { loadMyFixtures } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

export async function renderMatchday(root) {
  root.innerHTML = `
    <section class="screen">
      <header class="screen-head">
        <h1>Matchday</h1>
        <p class="screen-sub">Your fixtures — schedule &amp; play next</p>
      </header>
      <p class="status" id="mdStatus">Loading…</p>
      <div id="mdBody"></div>
    </section>
  `;
  const status = root.querySelector("#mdStatus");
  const body = root.querySelector("#mdBody");

  try {
    const fixtures = await loadMyFixtures({ limit: 40 });
    setStatus(status, "");
    if (!fixtures.length) {
      body.innerHTML = `<p class="empty">No fixtures returned for your club yet.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${fixtures
      .map((f) => {
        const home = f.home_club_short_name || f.home || "?";
        const away = f.away_club_short_name || f.away || "?";
        const comp = f.competition_label || f.competition_type || "Match";
        const ko = formatWhen(f.agreed_kickoff_at || f.kickoff_at || f.scheduled_at);
        const id = f.id || f.fixture_id || "";
        return (
          `<li class="list-row card">` +
          `<div class="list-main">` +
          `<div class="list-title">${escapeHtml(home)} vs ${escapeHtml(away)}</div>` +
          `<div class="list-snip">${escapeHtml(comp)}${id ? ` · #${escapeHtml(String(id))}` : ""}</div>` +
          `</div>` +
          `<div class="list-meta">${escapeHtml(ko || "TBC")}</div>` +
          `</li>`
        );
      })
      .join("")}</ul>
      <p class="hint">Next: open Schedule / Matchday experience / squad from a fixture row.</p>`;
  } catch (err) {
    setStatus(status, err?.message || "Could not load fixtures", true);
  }
}
