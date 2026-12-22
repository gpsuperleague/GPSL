import {
  loadMe,
  loadMyFixtures,
  loadClubsNameMap,
  loadCalendarStatus,
  loadWireCutoffs,
} from "../api.js?v=20261222-app-fixtures";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

function gpslMonthLabel(value) {
  const g = String(value || "").trim();
  if (!g) return "Month TBC";
  return g.charAt(0).toUpperCase() + g.slice(1);
}

function fromLock() {
  const raw = String(location.hash || "");
  return /(?:\?|&)lock=1(?:&|$)/.test(raw);
}

export async function renderFixtures(root) {
  const lockView = fromLock();
  root.innerHTML = `
    <section class="screen screen-list screen-fixtures">
      <header class="screen-head">
        <h1>Fixtures</h1>
        <p class="screen-sub" id="fxSub">Your matches</p>
      </header>
      <div class="fx-lock" id="fxLock" hidden></div>
      <div class="filter-row" id="fxFilters">
        <button type="button" class="mail-chip${lockView ? " is-on" : ""}" data-filter="needs">Needs action</button>
        <button type="button" class="mail-chip${lockView ? "" : " is-on"}" data-filter="upcoming">Upcoming</button>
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
  const lockEl = root.querySelector("#fxLock");
  let fixtures = [];
  let filter = lockView ? "needs" : "upcoming";
  let club = "";
  let nameMap = new Map();
  let actionByFixture = new Map();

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
    if (club && String(homeShort).toUpperCase() === String(club).toUpperCase()) return `vs ${away}`;
    if (club && String(awayShort).toUpperCase() === String(club).toUpperCase()) return `vs ${home}`;
    return `${home} vs ${away}`;
  }

  function statusLabel(f) {
    const st = String(f.status || "").toLowerCase();
    if (f.is_forfeit) return "Forfeit";
    if (st === "played") {
      const score = scoreText(f);
      return score ? `Played ${score}` : "Played";
    }
    const action = actionByFixture.get(Number(f.id));
    if (action === "reply") return "Reply needed";
    if (action === "propose") return "Propose kick-off";
    const sched = String(f.schedule_status || "").toLowerCase();
    if (sched === "agreed" || f.agreed_kickoff_at) {
      const ko = new Date(f.agreed_kickoff_at || 0).getTime();
      if (Number.isFinite(ko) && ko > 0 && ko < Date.now()) return "Play or enter result";
      return f.agreed_kickoff_at ? `Kick-off ${formatWhen(f.agreed_kickoff_at)}` : "Kick-off agreed";
    }
    if (sched === "negotiating") return "Waiting for reply";
    return "Not scheduled";
  }

  function scoreText(f) {
    if (f.home_goals == null && f.away_goals == null) return "";
    if (f.is_home) return `${f.home_goals ?? "?"}–${f.away_goals ?? "?"}`;
    return `${f.away_goals ?? "?"}–${f.home_goals ?? "?"}`;
  }

  function competitionText(f) {
    const t = String(f.competition_type || "").toLowerCase();
    if (t === "cup" || f.cup_code) {
      const cup = String(f.cup_code || "Cup").replace(/_/g, " ");
      return f.cup_round ? `${cup} · ${f.cup_round}` : cup;
    }
    if (f.division) return `${f.division}`;
    return "League";
  }

  function needsAction(f) {
    const st = String(f.status || "").toLowerCase();
    if (st === "played" || st === "void" || st === "cancelled" || f.is_forfeit) return false;
    const action = actionByFixture.get(Number(f.id));
    if (action === "reply" || action === "propose") return true;
    const sched = String(f.schedule_status || "").toLowerCase();
    if (sched === "agreed" || f.agreed_kickoff_at) {
      const ko = new Date(f.agreed_kickoff_at || 0).getTime();
      return Number.isFinite(ko) && ko > 0 && ko < Date.now();
    }
    return true;
  }

  function sortKey(f) {
    const month = Number(f.gpsl_month_sort);
    if (Number.isFinite(month)) return month * 100 + (Number(f.matchday) || 0);
    const t = new Date(f.agreed_kickoff_at || 0).getTime();
    return Number.isFinite(t) && t > 0 ? t : 1e15;
  }

  function visible() {
    const st = (f) => String(f.status || "").toLowerCase();
    if (filter === "all") return fixtures;
    if (filter === "played") return fixtures.filter((f) => st(f) === "played" || f.is_forfeit);
    if (filter === "needs") return fixtures.filter(needsAction);
    return fixtures.filter((f) => st(f) !== "played" && st(f) !== "void" && st(f) !== "cancelled" && !f.is_forfeit);
  }

  function render() {
    const rows = visible().slice().sort((a, b) => sortKey(a) - sortKey(b));
    if (!rows.length) {
      body.innerHTML = `<p class="empty">${
        filter === "needs" ? "Nothing waiting before the lock." : "No fixtures in this filter."
      }</p>`;
      return;
    }

    const groups = new Map();
    for (const f of rows) {
      const key = String(f.gpsl_month || "tbc").toLowerCase();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }

    const parts = [];
    for (const [key, list] of groups) {
      parts.push(`<h2 class="section-title fx-month">${escapeHtml(gpslMonthLabel(key))}</h2>`);
      parts.push(
        `<ul class="list">${list
          .map((f) => {
            const comp = competitionText(f);
            const homeAway = f.is_home ? "Home" : "Away";
            const label = statusLabel(f);
            const urgent =
              label === "Reply needed" ||
              label === "Propose kick-off" ||
              label === "Not scheduled" ||
              label === "Play or enter result";
            return (
              `<li class="list-row card${urgent ? " is-urgent-fx" : ""}">` +
              `<a class="fx-open" href="#schedule?fixture=${encodeURIComponent(String(f.id))}">` +
              `<div class="list-main">` +
              `<div class="list-title">${escapeHtml(title(f))}</div>` +
              `<div class="list-snip">${escapeHtml(homeAway)} · ${escapeHtml(String(comp))}` +
              `${f.matchday ? ` · MD ${escapeHtml(String(f.matchday))}` : ""}</div>` +
              `<div class="fx-state">${escapeHtml(label)}</div>` +
              `</div>` +
              `<span class="fx-go">Open</span>` +
              `</a>` +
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
    const [fx, clubs, calendar, cutoffs] = await Promise.all([
      loadMyFixtures({ limit: 200 }),
      loadClubsNameMap(),
      loadCalendarStatus(),
      loadWireCutoffs(),
    ]);
    fixtures = fx;
    nameMap = clubs;
    actionByFixture = new Map();
    for (const c of cutoffs || []) {
      const id = Number(c?.fixture_id);
      if (!id) continue;
      if (c.kind === "reply") actionByFixture.set(id, "reply");
      else if ((c.kind === "propose" || c.kind === "late_fee") && actionByFixture.get(id) !== "reply") {
        actionByFixture.set(id, "propose");
      }
    }
    const clubFull = clubName(club, null);
    sub.textContent = club ? `${clubFull} · ${fixtures.length} fixtures` : `${fixtures.length} fixtures`;

    const lock = (cutoffs || []).find((c) => c.kind === "month_lock");
    const lockAt = lock?.at || calendar?.active_lock_at;
    const monthLabel = calendar?.active_gpsl_month_label || gpslMonthLabel(calendar?.active_gpsl_month);
    if (lockEl && (lockView || lockAt)) {
      const needs = fixtures.filter(needsAction).length;
      lockEl.hidden = false;
      lockEl.innerHTML =
        `<strong>${escapeHtml(monthLabel)} lock</strong>` +
        `<span>${lockAt ? escapeHtml(formatWhen(lockAt)) + " UK" : "Lock time TBC"}</span>` +
        `<span>${needs} match${needs === 1 ? "" : "es"} still need a kick-off, reply, or result.</span>` +
        (lock?.detail ? `<span>${escapeHtml(lock.detail)}</span>` : "");
    }

    setStatus(status, "");
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load fixtures", true);
  }
}
