import { loadMe, loadMyFixtures } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

export async function renderFixtures(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Fixtures</h1>
        <p class="screen-sub" id="fxSub">Your matches</p>
      </header>
      <div class="filter-row" id="fxFilters">
        <button type="button" class="mail-chip is-on" data-filter="upcoming">Upcoming</button>
        <button type="button" class="mail-chip" data-filter="needs">Needs KO</button>
        <button type="button" class="mail-chip" data-filter="played">Played</button>
        <button type="button" class="mail-chip" data-filter="all">All</button>
      </div>
      <p class="status" id="fxStatus">Loading…</p>
      <div id="fxBody"></div>
    </section>
  `;

  const status = root.querySelector("#fxStatus");
  const body = root.querySelector("#fxBody");
  const sub = root.querySelector("#fxSub");
  let fixtures = [];
  let filter = "upcoming";
  let club = "";

  function title(f) {
    const home = f.home_club_short_name || f.home || "?";
    const away = f.away_club_short_name || f.away || "?";
    if (club && home === club) return `vs ${away}`;
    if (club && away === club) return `@ ${home}`;
    return `${home} vs ${away}`;
  }

  function visible() {
    const st = (f) => String(f.status || "").toLowerCase();
    if (filter === "all") return fixtures;
    if (filter === "played") return fixtures.filter((f) => st(f) === "played");
    if (filter === "needs") {
      return fixtures.filter(
        (f) =>
          st(f) !== "played" &&
          st(f) !== "void" &&
          st(f) !== "cancelled" &&
          !f.agreed_kickoff_at
      );
    }
    return fixtures.filter((f) => st(f) !== "played" && st(f) !== "void" && st(f) !== "cancelled");
  }

  function render() {
    const rows = visible();
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No fixtures in this filter.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${rows
      .map((f) => {
        const ko = formatWhen(f.agreed_kickoff_at || f.kickoff_at) || "Kick-off TBC";
        const comp = f.competition_label || f.competition_type || "Match";
        const score =
          f.status === "played" && (f.home_goals != null || f.home_score != null)
            ? `${f.home_goals ?? f.home_score ?? "?"}–${f.away_goals ?? f.away_score ?? "?"}`
            : "";
        return (
          `<li class="list-row card">` +
          `<div class="list-main">` +
          `<div class="list-title">${escapeHtml(title(f))}${
            score ? ` · ${escapeHtml(score)}` : ""
          }</div>` +
          `<div class="list-snip">${escapeHtml(comp)} · ${escapeHtml(
            String(f.status || "open")
          )}</div>` +
          `</div>` +
          `<div class="list-meta">${escapeHtml(ko)}</div>` +
          `</li>`
        );
      })
      .join("")}</ul>`;
  }

  root.querySelector("#fxFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    filter = btn.dataset.filter;
    root.querySelectorAll("#fxFilters .mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.filter === filter);
    });
    render();
  });

  try {
    const me = await loadMe();
    club = me?.club_short_name || "";
    fixtures = await loadMyFixtures({ limit: 120 });
    sub.textContent = club ? `${club} · ${fixtures.length} fixtures` : `${fixtures.length} fixtures`;
    setStatus(status, "");
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load fixtures", true);
  }
}
