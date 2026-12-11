import { loadMe, loadMyFixtures, loadClubsNameMap } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

const TZ = "Europe/London";

function monthKeyFromIso(iso) {
  if (!iso) return "tbc";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "tbc";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return `${y}-${m}`;
}

function monthLabelFromKey(key) {
  if (!key || key === "tbc") return "Kick-off TBC";
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function gpslMonthLabel(f) {
  const g = String(f.gpsl_month || f.play_month || "").trim();
  if (!g) return null;
  return g.charAt(0).toUpperCase() + g.slice(1);
}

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
  let nameMap = new Map();

  function clubName(short, fallbackName) {
    const s = String(short || "").trim();
    if (fallbackName && String(fallbackName).trim() && String(fallbackName) !== s) {
      return String(fallbackName).trim();
    }
    return nameMap.get(s) || nameMap.get(s.toUpperCase()) || s || "?";
  }

  function title(f) {
    const homeShort = f.home_club_short_name || f.home || "?";
    const awayShort = f.away_club_short_name || f.away || "?";
    const home = clubName(homeShort, f.home_club_name);
    const away = clubName(awayShort, f.away_club_name);
    if (club && String(homeShort) === String(club)) return `vs ${away}`;
    if (club && String(awayShort) === String(club)) return `@ ${home}`;
    return `${home} vs ${away}`;
  }

  function sortKey(f) {
    const t = new Date(f.agreed_kickoff_at || f.kickoff_at || 0).getTime();
    return Number.isFinite(t) ? t : 1e15;
  }

  function groupKey(f) {
    // Prefer calendar month of agreed/kickoff; fall back to GPSL month label
    const iso = f.agreed_kickoff_at || f.kickoff_at;
    if (iso) return monthKeyFromIso(iso);
    const g = String(f.gpsl_month || "").trim().toLowerCase();
    return g ? `gpsl:${g}` : "tbc";
  }

  function groupLabel(key) {
    if (key.startsWith("gpsl:")) {
      const g = key.slice(5);
      return g.charAt(0).toUpperCase() + g.slice(1);
    }
    return monthLabelFromKey(key);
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
    const rows = visible().slice().sort((a, b) => sortKey(a) - sortKey(b));
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No fixtures in this filter.</p>`;
      return;
    }

    /** @type {Map<string, object[]>} */
    const groups = new Map();
    for (const f of rows) {
      const key = groupKey(f);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }

    const parts = [];
    for (const [key, list] of groups) {
      parts.push(`<h2 class="section-title fx-month">${escapeHtml(groupLabel(key))}</h2>`);
      parts.push(
        `<ul class="list">${list
          .map((f) => {
            const ko = formatWhen(f.agreed_kickoff_at || f.kickoff_at) || "Kick-off TBC";
            const comp = f.competition_label || f.competition_type || "Match";
            const gpsl = gpslMonthLabel(f);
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
              `<div class="list-snip">${escapeHtml(comp)}${
                gpsl ? ` · ${escapeHtml(gpsl)}` : ""
              } · ${escapeHtml(String(f.status || "open"))}</div>` +
              `</div>` +
              `<div class="list-meta">${escapeHtml(ko)}</div>` +
              `</li>`
            );
          })
          .join("")}</ul>`
      );
    }
    body.innerHTML = parts.join("");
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
    const [fx, clubs] = await Promise.all([
      loadMyFixtures({ limit: 120 }),
      loadClubsNameMap(),
    ]);
    fixtures = fx;
    nameMap = clubs;
    const clubFull = clubName(club, null);
    sub.textContent = club
      ? `${clubFull} · ${fixtures.length} fixtures`
      : `${fixtures.length} fixtures`;
    setStatus(status, "");
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load fixtures", true);
  }
}
