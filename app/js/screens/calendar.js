/**
 * My Calendar (app essential tab). Fixtures + club_wire_cutoffs.
 * Avoids owner_calendar_deadlines (live 400).
 */
import { loadMyFixtures, loadMe, loadWireCutoffs, loadClubsNameMap } from "../api.js?v=20261214-cal-names";
import { appPageHref, escapeHtml, setStatus } from "../util.js?v=20261214-app-pages";
import {
  SCHEDULE_WALK_OPTIONS,
  openPageWalkthrough,
  walkthroughBarHtml,
} from "../walkthroughs.js?v=20261215-app-walk";

const TZ = "Europe/London";
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function pad2(n) {
  return String(n).padStart(2, "0");
}

function ymd(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function ymdInTz(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function todayYmd() {
  return ymdInTz(new Date());
}

function hhmm(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function monthLabel(y, m) {
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function gridCells(year, month) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  let startDow = first.getUTCDay();
  startDow = startDow === 0 ? 6 : startDow - 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < startDow; i += 1) {
    const prev = new Date(Date.UTC(year, month - 1, -startDow + i + 1));
    cells.push({
      ymd: ymd(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate()),
      day: prev.getUTCDate(),
      outside: true,
    });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ ymd: ymd(year, month, d), day: d, outside: false });
  }
  while (cells.length % 7 !== 0) {
    const n = cells.length - startDow - daysInMonth + 1;
    const next = new Date(Date.UTC(year, month, n));
    cells.push({
      ymd: ymd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()),
      day: next.getUTCDate(),
      outside: true,
    });
  }
  return cells;
}

function clubCode(value) {
  return String(value || "").trim().toUpperCase();
}

function clubName(short, fallback, nameMap) {
  const key = String(short || "").trim();
  const named = String(fallback || "").trim();
  if (named && named.toUpperCase() !== key.toUpperCase() && named.length > 3) return named;
  if (!key) return named || "?";
  return nameMap?.get(key) || nameMap?.get(key.toUpperCase()) || named || key;
}

function expandClubNames(text, nameMap) {
  return String(text || "").replace(
    /\b(vs|@|against)\s+([A-Za-z0-9]{2,6})\b/gi,
    (_, prep, code) => `${prep === "@" ? "vs" : prep} ${clubName(code, null, nameMap)}`
  );
}

function fixtureTitle(f, club, nameMap) {
  const homeShort = f.home_club_short_name || f.home || "";
  const awayShort = f.away_club_short_name || f.away || "";
  const home = clubName(homeShort, f.home_club_name, nameMap);
  const away = clubName(awayShort, f.away_club_name, nameMap);
  const mine = clubCode(club);
  if (club && clubCode(homeShort) === mine) return `vs ${away}`;
  if (club && clubCode(awayShort) === mine) return `vs ${home}`;
  return `${home} vs ${away}`;
}

function siteHref(href, kind) {
  const raw = String(href || "").trim();
  if (kind === "month_lock" || /^fixtures\.html(?:[?#]|$)/i.test(raw)) return "#fixtures?lock=1";
  return appPageHref(href);
}

function cutoffHref(c) {
  if (c?.href) return siteHref(c.href, c.kind);
  if (c?.fixture_id) return appPageHref(`matchday.html?fixture=${encodeURIComponent(c.fixture_id)}`);
  const kind = String(c?.kind || "");
  if (kind.includes("video") || kind.includes("result") || kind === "checkin") return appPageHref("matchday.html");
  if (kind.includes("transfer") || kind.includes("auction")) return "#transfers";
  return "#home";
}

function buildEvents(fixtures, cutoffs, club, nameMap) {
  const map = new Map();
  const push = (day, ev) => {
    if (!day) return;
    if (!map.has(day)) map.set(day, []);
    map.get(day).push(ev);
  };

  for (const f of fixtures || []) {
    const at = f.agreed_kickoff_at || f.kickoff_at;
    if (!at) continue;
    push(ymdInTz(at), {
      key: `match:${f.id}`,
      kind: "match",
      sort: new Date(at).getTime(),
      title: fixtureTitle(f, club, nameMap),
      detail: f.competition_label || f.competition_type || "Match",
      href: f.id
        ? appPageHref(`matchday.html?fixture=${encodeURIComponent(f.id)}`)
        : appPageHref("matchday.html"),
      at,
    });
  }

  for (const c of cutoffs || []) {
    const at = c.at || c.deadline_at || c.due_at;
    if (!at) continue;
    push(ymdInTz(at), {
      key: `deadline:${at}:${c.kind || c.title || ""}`,
      kind: "deadline",
      sort: new Date(at).getTime(),
      title: expandClubNames(c.title || c.label || c.kind || "Deadline", nameMap),
      detail: expandClubNames(c.detail || c.blurb || "Open", nameMap),
      href: cutoffHref(c),
      at,
    });
  }

  for (const [, list] of map) list.sort((a, b) => a.sort - b.sort);
  return map;
}

export async function renderCalendar(root, { go } = {}) {
  const now = new Date();
  let viewYear = now.getFullYear();
  let viewMonth = now.getMonth() + 1;
  let selectedYmd = todayYmd();
  let eventsByDay = new Map();

  root.innerHTML = `
    <section class="screen screen-cal">
      <header class="cal-head">
        <h1>My Calendar</h1>
        <p class="screen-sub" id="calClub"></p>
      </header>
      <div class="app-walk-bar">
        ${walkthroughBarHtml(SCHEDULE_WALK_OPTIONS, "appScheduleWalkSelect")}
      </div>
      <div class="cal-nav">
        <button type="button" class="btn-ghost" id="calPrev">‹</button>
        <div class="cal-month" id="calMonth"></div>
        <button type="button" class="btn-ghost" id="calNext">›</button>
      </div>
      <p class="status" id="calStatus">Loading…</p>
      <div class="cal-dow">${DOW.map((d) => `<span>${d}</span>`).join("")}</div>
      <div class="cal-grid" id="calGrid"></div>
      <div class="cal-day" id="calDay"></div>
    </section>
  `;

  const status = root.querySelector("#calStatus");
  const grid = root.querySelector("#calGrid");
  const dayEl = root.querySelector("#calDay");
  const monthEl = root.querySelector("#calMonth");
  const clubEl = root.querySelector("#calClub");
  root.querySelector("#appScheduleWalkSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    openPageWalkthrough(go, "fixture_schedule.html", choice);
    e.target.value = "";
  });

  function renderDay() {
    const events = eventsByDay.get(selectedYmd) || [];
    const isToday = selectedYmd === todayYmd();
    dayEl.innerHTML = `
      <div class="cal-day-head">
        <strong>${escapeHtml(selectedYmd)}</strong>
        ${isToday ? `<span class="cal-today-pill">Today</span>` : ""}
      </div>
      ${
        events.length
          ? `<ul class="cal-events">${events
              .map((ev) => {
                const href = ev.href || "";
                const inner =
                  `<div class="cal-ev-time">${escapeHtml(hhmm(ev.at))}</div>` +
                  `<div class="cal-ev-main">` +
                  `<div class="cal-ev-title">${escapeHtml(ev.title)}</div>` +
                  (ev.detail
                    ? `<div class="cal-ev-detail">${escapeHtml(ev.detail)}</div>`
                    : "") +
                  `</div>`;
                return href
                  ? `<li><a class="cal-ev cal-ev--${escapeHtml(ev.kind)}" href="${escapeHtml(href)}">${inner}</a></li>`
                  : `<li class="cal-ev cal-ev--${escapeHtml(ev.kind)}">${inner}</li>`;
              })
              .join("")}</ul>`
          : `<p class="empty">No matches or deadlines this day.</p>`
      }
    `;
  }

  function renderGrid() {
    monthEl.textContent = monthLabel(viewYear, viewMonth);
    const today = todayYmd();
    grid.innerHTML = gridCells(viewYear, viewMonth)
      .map((c) => {
        const events = eventsByDay.get(c.ymd) || [];
        const dots = events
          .slice(0, 3)
          .map((ev) => `<i class="cal-dot cal-dot--${ev.kind}"></i>`)
          .join("");
        const cls = [
          "cal-cell",
          c.outside ? "is-outside" : "",
          c.ymd === today ? "is-today" : "",
          c.ymd === selectedYmd ? "is-selected" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          `<button type="button" class="${cls}" data-ymd="${c.ymd}">` +
          `<span class="cal-num">${c.day}</span>` +
          `<span class="cal-dots">${dots}</span>` +
          `</button>`
        );
      })
      .join("");
    renderDay();
  }

  grid.addEventListener("click", (e) => {
    const cell = e.target.closest("[data-ymd]");
    if (!cell) return;
    selectedYmd = cell.dataset.ymd;
    renderGrid();
  });

  root.querySelector("#calPrev")?.addEventListener("click", () => {
    viewMonth -= 1;
    if (viewMonth < 1) {
      viewMonth = 12;
      viewYear -= 1;
    }
    renderGrid();
  });
  root.querySelector("#calNext")?.addEventListener("click", () => {
    viewMonth += 1;
    if (viewMonth > 12) {
      viewMonth = 1;
      viewYear += 1;
    }
    renderGrid();
  });

  try {
    const [me, fixtures, cutoffs, nameMap] = await Promise.all([
      loadMe(),
      loadMyFixtures({ limit: 120 }),
      loadWireCutoffs(),
      loadClubsNameMap().catch(() => new Map()),
    ]);
    const club = me?.club_short_name || "";
    const clubLabel = clubName(club, null, nameMap);
    clubEl.textContent = clubLabel && clubLabel !== "?" ? `${clubLabel} · Europe/London` : "Europe/London";
    eventsByDay = buildEvents(fixtures, cutoffs, club, nameMap);
    setStatus(status, "");
    renderGrid();
  } catch (err) {
    setStatus(status, err?.message || "Could not load calendar", true);
  }
}
