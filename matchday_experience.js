import { supabase, initGlobal } from "./global.js?v=20261111-strike-pop";
import { resumeMatchProcessWalkthrough } from "./matchday_process_walkthrough.js?v=20261229-checkin-waive";
import {
  fetchMatchdayChecklist,
  loadMatchdayRecordingTicks,
  renderMatchdayRecordingBlock,
  bindMatchdayRecordingTicks,
  matchdayRecordingWindowOpen,
  matchdayRecordingProgress,
} from "./matchday_checklist.js?v=20261220-break-april";
import { ownerPreviewClub, withPreviewClub, loadOwnerPreviewBundle } from "./admin_owner_preview.js?v=20261113-admin-view";
import { loadClubsMap, fullClubName, stadiumName, ingameStadiumName } from "./clubs_lookup.js?v=20261204-ingame";
import {
  loadStandings,
  loadCurrentSeason,
  formatFixtureCompetition,
  DIVISION_LABELS,
  formatFormHtml,
} from "./competition.js?v=20261229-checkin-waive";
import { loadCalendarStatus } from "./competition_calendar.js";
import {
  fetchFixturesHomeWeatherMeta,
  formatKitChipHtml,
  formatWeatherChipHtml,
  formatPitchChipHtml,
} from "./competition_conditions.js?v=20261230-kit-chip";

const UK_TZ = "Europe/London";

/** App copies live in app/pages, so site images need to climb back to the site root. */
function siteAsset(path) {
  const rel = String(path || "").replace(/^\.\//, "");
  if (!rel) return "";
  if (/^https?:/i.test(rel) || rel.startsWith("/")) return rel;
  if (typeof document !== "undefined" && document.body?.dataset?.gpslAppCopy === "1") {
    return `../../${rel}`;
  }
  return rel;
}

const STEP_ICON_SRC = {
  schedule: siteAsset("images/matchday_experience/step-kickoff.svg"),
  squad: siteAsset("images/matchday_experience/step-squad.svg"),
  checkin: siteAsset("images/matchday_experience/step-checkin.svg"),
  checklist: siteAsset("images/matchday_experience/step-checkin.svg"),
  result: siteAsset("images/matchday_experience/step-result.svg"),
  stats: siteAsset("images/matchday_experience/step-stats.svg"),
  confirm: siteAsset("images/matchday_experience/step-confirm.svg"),
  video: siteAsset("images/matchday_experience/step-video.svg"),
};

const XP_FIXTURE_KEY = "gpsl_matchday_experience_fixture";

let lastData = null;
let weatherById = new Map();
let challengeById = new Map();
let standingsRows = [];
let seasonRuleset = "s1";
let activeGpslMonth = "";
let seasonJeopardyMonth = "";
let refreshTimer = null;
let tickTimer = null;

function rememberXpFixture(fid) {
  const id = Number(fid);
  if (!Number.isFinite(id) || id <= 0) return;
  try {
    sessionStorage.setItem(XP_FIXTURE_KEY, String(id));
  } catch {
    /* ignore */
  }
}

function recalledXpFixture() {
  try {
    return sessionStorage.getItem(XP_FIXTURE_KEY) || "";
  } catch {
    return "";
  }
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function relTime(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diff = t - Date.now();
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60000);
  let txt;
  if (mins < 60) txt = `${mins}m`;
  else if (mins < 48 * 60) txt = `${Math.floor(mins / 60)}h ${mins % 60}m`;
  else txt = `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
  return diff >= 0 ? `in ${txt}` : `${txt} ago`;
}

function stepDue(step) {
  if (!step?.due_at) return "";
  if (step.state === "done") {
    try {
      const d = new Date(step.due_at);
      if (Number.isNaN(d.getTime())) return "";
      return d.toLocaleString("en-GB", { timeZone: UK_TZ });
    } catch {
      return "";
    }
  }
  const rel = relTime(step.due_at);
  const past = new Date(step.due_at).getTime() < Date.now();
  if (step.key === "checkin" && step.state === "upcoming") return `opens ${rel}`;
  if (past) return `deadline passed ${rel}`;
  return `due ${rel}`;
}

const STEP_ICON = {
  done: "✓",
  todo: "●",
  overdue: "!",
  warn: "⚠",
  waiting: "⏳",
  upcoming: "○",
  na: "–",
  missed: "✕",
};

function shortStepName(key) {
  return {
    schedule: "Kick-off",
    squad: "Squad",
    checkin: "Check-in",
    checklist: "Checklist",
    result: "Result",
    stats: "Stats",
    confirm: "Confirmed",
    video: "Video",
  }[key] || key;
}

function checklistStepFor(fx) {
  const checkin = (fx.steps || []).find((s) => s.key === "checkin");
  const checkinDone = checkin?.state === "done";
  const open = matchdayRecordingWindowOpen(fx);
  const prog = matchdayRecordingProgress(fx);
  let state = "upcoming";
  let detail = "Tick recording, room, squad and tactics after both clubs check in.";
  if (prog.complete) {
    state = "done";
    detail = `All ${prog.total} pre-match ticks done.`;
  } else if (open) {
    state = "todo";
    detail = `${prog.done} / ${prog.total} ticked — finish this before the result.`;
  } else if (checkinDone) {
    state = "na";
    detail = "Checklist window closed for this kick-off.";
  }
  return {
    key: "checklist",
    label: "Matchday checklist",
    detail,
    state,
    progress: prog,
  };
}

/** Insert checklist between check-in and result for pills + step cards. */
function stepsWithChecklist(fx) {
  const raw = Array.isArray(fx.steps) ? fx.steps : [];
  const checklist = checklistStepFor(fx);
  const out = [];
  let inserted = false;
  for (const step of raw) {
    out.push(step);
    if (step.key === "checkin") {
      out.push(checklist);
      inserted = true;
    }
  }
  if (!inserted) out.splice(Math.min(3, out.length), 0, checklist);
  return out;
}

function resolveActiveKey(fx, steps) {
  const checklist = steps.find((s) => s.key === "checklist");
  if (checklist && checklist.state === "todo") return "checklist";
  const next = fx.next_action?.key;
  if (next === "result" && checklist && checklist.state === "todo") return "checklist";
  if (next && steps.some((s) => s.key === next)) return next;
  return (
    steps.find((s) => ["todo", "overdue", "warn"].includes(String(s.state || "")))?.key ||
    steps[0]?.key
  );
}

function stepTitle(step) {
  const bits = [step.label || shortStepName(step.key)];
  if (step.detail) bits.push(step.detail);
  const due = stepDue(step);
  if (due) bits.push(due);
  return bits.join(" — ");
}

function renderFlags(flags) {
  if (!Array.isArray(flags) || !flags.length) return "";
  return flags
    .map((f) => {
      const level = String(f.level || "info");
      const cls = level === "warn" ? "flag--warn" : "flag--info";
      const text = escapeHtml(f.text);
      if (f.href) {
        return `<a class="flag ${cls}" href="${escapeHtml(f.href)}">${text}</a>`;
      }
      return `<span class="flag ${cls}">${text}</span>`;
    })
    .join("");
}

function renderPills(steps, activeKey) {
  return steps
    .map((s) => {
      const state = s.state || "upcoming";
      const isDone = state === "done";
      const isNow = s.key === activeKey && !isDone;
      const cls = isDone ? "pill done" : isNow ? "pill now" : "pill";
      return `<span class="${cls}" title="${escapeHtml(stepTitle(s))}"><span class="dot"></span>${escapeHtml(shortStepName(s.key))}</span>`;
    })
    .join("");
}

function monthLabel(month) {
  const raw = String(month || "").trim();
  if (!raw) return "";
  return raw[0].toUpperCase() + raw.slice(1);
}

function competitionKind(fx) {
  const t = String(fx.competition_type || "").toLowerCase();
  return t === "cup" || fx.cup_code ? "Cup" : "League";
}

function competitionTypeLabel(fx) {
  if (fx.division) return DIVISION_LABELS[fx.division] || fx.division;
  const home = String(fx.home_club_short_name || "").trim().toUpperCase();
  const row = standingsRows.find(
    (r) => String(r.club_short_name || "").trim().toUpperCase() === home
  );
  if (row?.division) return DIVISION_LABELS[row.division] || row.division;
  return formatFixtureCompetition(fx);
}

function competitionLabel(fx) {
  const bits = [];
  const kind = competitionKind(fx);
  if (kind === "League" && fx.matchday != null) bits.push(`MD${fx.matchday}`);
  const month = monthLabel(fx.gpsl_month);
  if (month) bits.push(month);
  bits.push(kind);
  const type = competitionTypeLabel(fx);
  if (type && type !== kind) bits.push(type);
  if (kind === "Cup" && fx.cup_round != null) bits.push(`R${fx.cup_round}`);
  return bits.join(" · ") || kind;
}

function kickoffInUK(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    timeZone: UK_TZ,
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function badgeSrc(short) {
  const s = String(short || "").trim().toUpperCase();
  return s ? siteAsset(`images/club_badges/${s}.png`) : "";
}

function stadiumSrc(short) {
  const s = String(short || "").trim().toUpperCase();
  return s ? siteAsset(`images/stadiums/${s}.jpg`) : "";
}

function realStadiumName(short) {
  const key = String(short || "").trim();
  if (!key) return "";
  return stadiumName(key) || stadiumName(key.toUpperCase()) || "";
}

function stadiumLine(homeShort) {
  const real = realStadiumName(homeShort);
  const ingame = ingameStadiumName(homeShort);
  if (real && ingame) return `${real} · Use ${ingame} in game`;
  if (ingame) return `Use ${ingame} in game`;
  if (real) return real;
  return "Home stadium";
}

function kitSrc(short) {
  const s = String(short || "").trim().toUpperCase();
  return s ? siteAsset(`images/clubs_kits/${s}_home.png`) : "";
}

function monthArt(month) {
  const m = String(month || "").toLowerCase().trim();
  if (!m) return siteAsset("images/matchday_seasons/february.jpg");
  return siteAsset(`images/matchday_seasons/${m}.jpg`);
}

function discordUrlFromLine(line) {
  const m = String(line || "").match(/\((https?:\/\/[^)\s]+)\)/i);
  if (!m || /PASTE_YOUR_LINK/i.test(m[1])) return "";
  return m[1];
}

function experienceHrefFor(fid) {
  return withPreviewClub(`matchday_experience.html?fixture=${encodeURIComponent(fid)}`);
}

function scheduleHrefFor(fid) {
  const ret = encodeURIComponent(experienceHrefFor(fid));
  return withPreviewClub(
    `fixture_schedule.html?fixture=${encodeURIComponent(fid)}&return=${ret}`
  );
}

function matchdayHrefFor(fid) {
  const ret = encodeURIComponent(experienceHrefFor(fid));
  return withPreviewClub(
    `matchday.html?fixture=${encodeURIComponent(fid)}&return=${ret}`
  );
}

function squadHrefFor(fid) {
  const ret = encodeURIComponent(experienceHrefFor(fid));
  return withPreviewClub(
    `matchday.html?fixture=${encodeURIComponent(fid)}&fix_checkin_squad=1&return=${ret}`
  );
}

function ownerClubShort(fx) {
  const preview = String(ownerPreviewClub() || "").trim();
  if (preview) return preview;
  const fromBoard = String(lastData?.club_short_name || "").trim();
  if (fromBoard) return fromBoard;
  const home = String(fx?.home_club_short_name || "").trim();
  const away = String(fx?.away_club_short_name || "").trim();
  const opponent = String(fx?.opponent_short_name || "").trim();
  if (opponent && opponent === home) return away;
  if (opponent && opponent === away) return home;
  if (fx?.side === "away") return away;
  if (fx?.side === "home") return home;
  return "";
}

function challengeLineForClub(line, clubName) {
  const text = String(line || "");
  const name = String(clubName || "").trim();
  if (!text || !name) return false;
  const shock = /^Cup shock possible: (.+) can shock /.exec(text);
  if (shock) return shock[1] === name;
  return text.includes(` for ${name}`);
}

function challengesHtml(fid, fx) {
  const lines = challengeById.get(String(fid));
  const clubShort = ownerClubShort(fx);
  const clubName = fullClubName(clubShort) || clubShort;
  const own = Array.isArray(lines)
    ? lines.filter((line) => challengeLineForClub(line, clubName))
    : [];
  const jeopardy = jeopardyLine(fx);
  if (!own.length && !jeopardy) return "";
  return `
    <div class="xp-challenges">
      ${own.length ? `<b>Potential challenges</b>
      <ul>${own.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>` : ""}
      ${jeopardy ? `<p class="xp-jeopardy">${escapeHtml(jeopardy)}</p>` : ""}
    </div>`;
}

function standingForClub(short) {
  const key = String(short || "").trim().toUpperCase();
  if (!key) return null;
  return (
    standingsRows.find((r) => String(r.club_short_name || "").trim().toUpperCase() === key) || null
  );
}

function standingPoints(row) {
  return Number(row?.pts ?? row?.points ?? 0);
}

function standingAt(rows, position) {
  return rows.find((r) => Number(r.table_position) === position) || null;
}

function pointsGap(rows, clubPts, position) {
  const other = standingAt(rows, position);
  if (!other) return null;
  return standingPoints(other) - clubPts;
}

function lateSeasonMonth(value) {
  const month = String(value || "").trim().toLowerCase();
  return month === "april" || month === "may" ? month : "";
}

function seasonMonthForJeopardy(calendar) {
  const active = lateSeasonMonth(calendar?.active_gpsl_month);
  if (active) return active;
  const phase = String(calendar?.calendar_phase || "").trim().toLowerCase();
  if (phase === "between_months") {
    return (
      lateSeasonMonth(calendar?.next_gpsl_month) ||
      lateSeasonMonth(calendar?.nav_month_label) ||
      lateSeasonMonth(calendar?.break_play_month)
    );
  }
  return lateSeasonMonth(calendar?.break_play_month);
}

function jeopardyMonth(fx) {
  return lateSeasonMonth(fx?.gpsl_month) || seasonJeopardyMonth;
}

function formLast5Html(short) {
  const row = standingForClub(short);
  const chars = [...String(row?.form_last10 || "")].slice(-5);
  if (!chars.length) return `<span class="xp-form" title="No league form yet"></span>`;
  return `<span class="xp-form" title="Last 5 league matches">${formatFormHtml(chars.join(""))}</span>`;
}

function jeopardyLine(fx) {
  const month = jeopardyMonth(fx);
  if (!month) return "";
  const club = ownerClubShort(fx);
  const mine = standingForClub(club);
  if (!mine) return "";
  const division = String(mine.division || "");
  const rows = standingsRows
    .filter((r) => String(r.division || "") === division)
    .sort((a, b) => Number(a.table_position) - Number(b.table_position));
  if (!rows.length) return "";
  const pos = Number(mine.table_position) || 0;
  const pts = standingPoints(mine);
  const last = rows.length;
  const late = month === "may" ? "May" : "April";
  const leaderGap = pointsGap(rows, pts, 1);

  if (division === "superleague") {
    if (pos === 1) {
      const chase = pointsGap(rows, standingPoints(standingAt(rows, 2)), 1);
      return chase != null && chase <= 3
        ? `${late}: top of SuperLeague, but the chase is only ${Math.abs(chase)} point${Math.abs(chase) === 1 ? "" : "s"} back.`
        : `${late}: top of SuperLeague, and the title is theirs to lose.`;
    }
    if (leaderGap != null && leaderGap <= 6 && pos <= 4) {
      return `${late}: ${leaderGap} point${leaderGap === 1 ? "" : "s"} off the SuperLeague title, and this result still matters.`;
    }
    if (pos >= 18) {
      return pos === last
        ? `${late}: bottom of SuperLeague, and the drop is no longer a rumour.`
        : `${late}: in the SuperLeague drop zone, fighting to stay up.`;
    }
    const dropRow = standingAt(rows, 18);
    const dropClear = dropRow ? pts - standingPoints(dropRow) : null;
    if (dropClear != null && dropClear >= 0 && dropClear <= 3 && pos < 18) {
      return `${late}: only ${dropClear} point${dropClear === 1 ? "" : "s"} clear of the drop.`;
    }
    if (pos === 16 || pos === 17) {
      return `${late}: in a SuperLeague playoff place, with relegation close enough to feel.`;
    }
    if (pos <= 8) {
      const ninth = standingAt(rows, 9);
      const hold = ninth ? pts - standingPoints(ninth) : null;
      if (hold != null && hold >= 0 && hold <= 3) {
        return `${late}: holding a Super8 place by ${hold} point${hold === 1 ? "" : "s"}.`;
      }
      return `${late}: sitting in a Super8 place, with the title picture still open above.`;
    }
    if (pos === 9) {
      const climb = pointsGap(rows, pts, 8);
      if (climb != null && climb >= 0 && climb <= 3) {
        return `${late}: ${climb} point${climb === 1 ? "" : "s"} off a Super8 place.`;
      }
    }
    if (pos <= 16) return `${late}: in a Plate place, trying not to slide toward the Shield cut.`;
    return `${late}: ${pos}${pos === 1 ? "st" : pos === 2 ? "nd" : pos === 3 ? "rd" : "th"} in SuperLeague, and the table is getting tight.`;
  }

  const s2 = seasonRuleset === "s2_ch10";
  if (pos === 1) {
    return `${late}: top of the Championship, chasing promotion and the title.`;
  }
  if (!s2 && pos === 2) {
    return `${late}: second in the Championship, with automatic promotion in hand if it holds.`;
  }
  const promoCut = s2 ? 1 : 2;
  const playoffCut = s2 ? 5 : 6;
  if (pos <= playoffCut) {
    return `${late}: in a Championship playoff place, pushing for a way up.`;
  }
  const playoffGap = pointsGap(rows, pts, playoffCut);
  if (playoffGap != null && playoffGap >= 0 && playoffGap <= 3 && pos === playoffCut + 1) {
    return `${late}: ${playoffGap} point${playoffGap === 1 ? "" : "s"} off the Championship playoffs.`;
  }
  if (pos === last) {
    return `${late}: bottom of the Championship, and a prestige place is slipping away.`;
  }
  if (!s2 && (pos === 16 || pos === 17)) {
    return `${late}: in the Shield and Bowl playoff places, with a prestige cup still to settle.`;
  }
  if (pos <= promoCut) return `${late}: in a promotion place.`;
  return `${late}: ${pos}th in the Championship, still chasing a better prestige place.`;
}

function conditionsHtml(fx) {
  const bits = [];
  if (fx.kit_season) bits.push(formatKitChipHtml(fx.kit_season));
  if (fx.weather) bits.push(formatWeatherChipHtml(fx.weather));
  if (fx.pitch_condition) bits.push(formatPitchChipHtml(fx.pitch_condition));
  if (!bits.length) return "";
  return `<div class="xp-conds">${bits.join("")}</div>`;
}

function renderStep(step, fixtureId, activeKey, fx) {
  const state = step.state || "upcoming";
  const isDone = state === "done";
  const isOpen = step.key === activeKey && !isDone && state !== "na";
  const tick = isDone ? "✓" : STEP_ICON[state] || "○";
  const title = step.label || shortStepName(step.key);
  const detail = step.detail ? escapeHtml(step.detail) : "";
  const due = stepDue(step);
  const glyphSrc = STEP_ICON_SRC[step.key] || STEP_ICON_SRC.schedule;
  const home = fx.home_club_short_name;
  const kit = kitSrc(home);

  let actions = "";
  let bodyExtra = "";
  if (step.key === "checklist") {
    if (isDone) {
      bodyExtra = `<div class="xp-checklist-done">Checklist complete</div>`;
    } else if (isOpen || state === "todo") {
      bodyExtra = renderMatchdayRecordingBlock(fx, { omitResultLink: true });
    }
  } else if (isOpen) {
    if (step.key === "checkin" && state === "todo") {
      actions = `
        <div class="step-actions">
          <button type="button" class="primary" data-xp-checkin="${fixtureId}">Check in now</button>
          <div class="row">
            <a class="as-btn ghost" href="${squadHrefFor(fixtureId)}">Fix squad</a>
            <a class="as-btn ghost" href="${scheduleHrefFor(fixtureId)}">Schedule</a>
          </div>
        </div>`;
    } else if (step.key === "schedule") {
      actions = `
        <div class="step-actions">
          <a class="primary as-btn" href="${scheduleHrefFor(fixtureId)}">Open schedule / rearrange</a>
          <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
        </div>`;
    } else if (step.key === "squad") {
      actions = `
        <div class="step-actions">
          <a class="primary as-btn" href="${squadHrefFor(fixtureId)}">Open Match Day squad</a>
          <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
        </div>`;
    } else if (step.href) {
      const raw = String(step.href || "");
      const href = /fixture_schedule\.html/i.test(raw)
        ? scheduleHrefFor(fixtureId)
        : /matchday\.html/i.test(raw)
          ? matchdayHrefFor(fixtureId)
          : raw;
      actions = `
        <div class="step-actions">
          <a class="primary as-btn" href="${escapeHtml(href)}">${escapeHtml(step.action || "Open")}</a>
          <div class="row">
            <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
            <a class="as-btn ghost" href="${matchdayHrefFor(fixtureId)}">Match Day</a>
          </div>
        </div>`;
    } else if (step.key === "result" || step.key === "stats" || step.key === "confirm") {
      actions = `
        <div class="step-actions">
          <a class="primary as-btn" href="${matchdayHrefFor(fixtureId)}">${
            step.key === "confirm" ? "Confirm / reject" : step.key === "stats" ? "Enter stats" : "Enter result"
          }</a>
          <p class="xp-return-hint">Opens Match Day — use <b>Back to Experience</b> there to return here.</p>
          <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
        </div>`;
    } else if (step.key === "video") {
      actions = `
        <div class="step-actions">
          <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
        </div>`;
    }
  } else if (isDone && (step.key === "schedule" || step.key === "squad")) {
    actions = `
      <div class="step-actions">
        <a class="as-btn ghost" href="${
          step.key === "schedule" ? scheduleHrefFor(fixtureId) : squadHrefFor(fixtureId)
        }">${step.key === "schedule" ? "Change kick-off / rearrange" : "Edit squad for this match"}</a>
      </div>`;
  }

  const artStyle =
    step.key === "squad" && kit
      ? `style="--xp-kit-bg: url('${kit}')"`
      : step.key === "schedule"
        ? `style="background-image:linear-gradient(135deg, rgba(40,90,40,.55), rgba(20,30,50,.7)), url('${monthArt(fx.gpsl_month)}')"`
        : "";

  const doneCls = isDone ? " is-done" : "";
  const openCls = isOpen || (step.key === "checklist" && state === "todo") ? " is-open" : "";

  return `
    <li class="step${openCls}${doneCls}${step.key === "checklist" && isDone ? " is-checklist-done" : ""}" data-xp-step="${escapeHtml(step.key)}" ${artStyle}>
      <div class="step-art" ${
        step.key === "schedule"
          ? `style="background-image:linear-gradient(135deg, rgba(40,90,40,.55), rgba(20,30,50,.7)), url('${monthArt(fx.gpsl_month)}')"`
          : ""
      }></div>
      <div class="step-scrim"></div>
      <img class="step-glyph" src="${glyphSrc}" alt="" width="58" height="58">
      <div class="step-inner">
        <div class="step-head">
          <div class="tick${isDone ? " tick-done" : ""}" aria-hidden="true">${escapeHtml(tick)}</div>
          <div>
            <h2>${escapeHtml(title)}</h2>
            ${detail ? `<p>${detail}</p>` : ""}
            ${due ? `<p>${escapeHtml(due)}</p>` : ""}
          </div>
        </div>
        ${bodyExtra}
        ${actions}
      </div>
    </li>
  `;
}

function renderVideoPanel(fx) {
  const steps = Array.isArray(fx.steps) ? fx.steps : [];
  const video = steps.find((s) => s.key === "video");
  if (!video) return "";
  const show = ["todo", "warn", "overdue"].includes(String(video.state || ""));
  if (!show) return "";
  const line = video.filename || "";
  const prefill = discordUrlFromLine(line);
  return `
    <div class="video-note" data-xp-video-panel="${fx.fixture_id}">
      <div><b>Match video link</b></div>
      <div style="margin-top:6px;color:#ccc;">
        Paste the YouTube, MEGA, or Google Drive link. Saving it records this match video (same as posting in Discord).
      </div>
      ${line ? `<div style="margin-top:8px;color:#aaa;">${escapeHtml(line)}</div>` : ""}
      <div class="field">
        <label for="xpVideoUrl-${escapeHtml(fx.fixture_id)}">Video URL</label>
        <input
          id="xpVideoUrl-${escapeHtml(fx.fixture_id)}"
          type="url"
          placeholder="https://youtu.be/…, https://mega.nz/…, or https://drive.google.com/…"
          autocomplete="off"
          value="${escapeHtml(prefill)}"
        />
      </div>
      <div class="step-actions">
        <button type="button" class="primary as-btn" data-xp-save-video="${escapeHtml(fx.fixture_id)}">Save video link</button>
        <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
      </div>
    </div>
  `;
}

async function onCheckIn(fixtureId, btn) {
  if (ownerPreviewClub()) return;
  if (!fixtureId) return;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Checking in…";
  }
  const { error } = await supabase.rpc("fixture_check_in", { p_fixture_id: fixtureId });
  if (error) {
    const msg = String(error.message || "");
    if (/matchday squad|saved starting xi|saved matchday xi|injured or suspended players/i.test(msg)) {
      window.location = squadHrefFor(fixtureId);
      return;
    }
    alert(msg || "Could not check in.");
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Check in now";
    }
    return;
  }
  await refresh();
}

async function onSaveVideoUrl(fixtureId, btn) {
  if (ownerPreviewClub()) return;
  if (!fixtureId) return;
  const input = document.getElementById(`xpVideoUrl-${fixtureId}`);
  const url = String(input?.value || "").trim();
  if (!url) {
    alert("Paste a video URL first.");
    return;
  }
  if (btn) btn.disabled = true;
  const { error } = await supabase.rpc("match_video_save_discord_link", {
    p_fixture_id: fixtureId,
    p_url: url,
  });
  if (btn) btn.disabled = false;
  if (error) {
    alert(error.message || "Could not save that url.");
    return;
  }
  await refresh();
}

function pickFixture(fixtures, preferFixtureId) {
  const list = Array.isArray(fixtures) ? fixtures : [];
  if (!list.length) return null;
  const preferred = preferFixtureId || recalledXpFixture();
  if (preferred) {
    const hit = list.find((f) => String(f.fixture_id) === String(preferred));
    if (hit) return hit;
  }
  const yourMove = list.filter((f) => !f.all_done && Number(f.needs_you || 0) > 0);
  if (yourMove.length) {
    return yourMove.sort((a, b) => String(a.agreed_kickoff_at || "").localeCompare(String(b.agreed_kickoff_at || "")))[0];
  }
  const open = list.filter((f) => !f.all_done);
  return open[0] || list[0];
}

function enrichFixture(fx) {
  const meta = weatherById.get(Number(fx.fixture_id));
  if (!meta) return fx;
  return {
    ...fx,
    home_club_short_name: meta.home_club_short_name || fx.home_club_short_name,
    away_club_short_name: meta.away_club_short_name || fx.away_club_short_name,
    weather: meta.weather ?? fx.weather ?? null,
    pitch_condition: meta.pitch_condition ?? fx.pitch_condition ?? null,
    kit_season: meta.kit_season ?? fx.kit_season ?? null,
  };
}

function render() {
  const mount = document.getElementById("xpMount");
  if (!mount) return;
  try {
    renderBoard(mount);
  } catch (err) {
    console.warn("xp render:", err);
    mount.innerHTML = `<div class="xp-hero"><div class="xp-hero-body"><h1>Matchday Experience could not draw</h1><p class="xp-meta">${escapeHtml(err?.message || "Render failed")}</p></div></div>`;
  }
}

function renderBoard(mount) {
  const data = lastData;
  const fixtures = Array.isArray(data?.fixtures) ? data.fixtures : [];
  const clubFlags = Array.isArray(data?.flags) ? data.flags : [];

  if (!data?.ok || !fixtures.length) {
    mount.innerHTML = `<div class="xp-hero"><div class="xp-hero-body"><h1>No live matchday</h1><p class="xp-meta">Nothing needs you right now.</p></div></div>`;
    return;
  }

  const preferFixtureId =
    new URLSearchParams(window.location.search).get("fixture") || recalledXpFixture();
  let fx = pickFixture(fixtures, preferFixtureId);
  if (!fx) {
    mount.innerHTML = `<div class="xp-hero"><div class="xp-hero-body"><h1>No live fixture</h1></div></div>`;
    return;
  }
  fx = enrichFixture(fx);

  const fid = Number(fx.fixture_id);
  rememberXpFixture(fid);
  // Keep ?fixture= in the URL so Back / reopen always lands on this match
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get("fixture") !== String(fid)) {
      url.searchParams.set("fixture", String(fid));
      window.history.replaceState({}, "", url.toString());
    }
  } catch {
    /* ignore */
  }

  const steps = stepsWithChecklist(fx);
  const activeKey = resolveActiveKey(fx, steps);
  const home = fx.home_club_short_name;
  const away = fx.away_club_short_name;
  const homeName = fullClubName(home) || home || "?";
  const awayName = fullClubName(away) || away || "?";
  const stadium = stadiumSrc(home);
  const sub = document.getElementById("xpSub");
  if (sub) sub.textContent = `${homeName} vs ${awayName}`;

  mount.innerHTML = `
    <section class="xp-hero">
      <div class="xp-hero-bg" style="background-image:url('${stadium}')"></div>
      <div class="xp-hero-scrim"></div>
      <div class="xp-hero-body">
        <p class="xp-kick">${escapeHtml(competitionLabel(fx))}</p>
        <div class="xp-badges">
          ${formLast5Html(home)}
          <img class="xp-badge" src="${badgeSrc(home)}" alt="${escapeHtml(homeName)}" onerror="this.style.display='none'">
          <span class="xp-vs">vs</span>
          <img class="xp-badge" src="${badgeSrc(away)}" alt="${escapeHtml(awayName)}" onerror="this.style.display='none'">
          ${formLast5Html(away)}
        </div>
        <h1>${escapeHtml(homeName)} vs ${escapeHtml(awayName)}</h1>
        <p class="xp-meta">
          ${fx.agreed_kickoff_at ? `When: ${escapeHtml(kickoffInUK(fx.agreed_kickoff_at))} UK` : "Kick-off not agreed yet"}
          · ${escapeHtml(stadiumLine(home))}
        </p>
        ${conditionsHtml(fx)}
        ${fx.flags?.length ? `<div class="flags">${renderFlags(fx.flags)}</div>` : ""}
        ${!fx.flags?.length && clubFlags.length ? `<div class="flags">${renderFlags(clubFlags)}</div>` : ""}
        ${challengesHtml(fid, fx)}
      </div>
    </section>

    <div class="pills">${renderPills(steps, activeKey)}</div>
    <ol class="steps">${steps.map((s) => renderStep(s, fid, activeKey, fx)).join("")}</ol>
    ${renderVideoPanel(fx)}
  `;

  mount.querySelectorAll("[data-xp-checkin]").forEach((btn) => {
    btn.addEventListener("click", () => onCheckIn(Number(btn.dataset.xpCheckin), btn));
  });
  mount.querySelectorAll("[data-xp-save-video]").forEach((btn) => {
    btn.addEventListener("click", () => onSaveVideoUrl(Number(btn.dataset.xpSaveVideo), btn));
  });
  mount.querySelectorAll("[data-xp-refresh]").forEach((btn) => {
    btn.addEventListener("click", () => refresh());
  });
  bindMatchdayRecordingTicks(mount, () => render());
}

async function loadExtras(fixtures) {
  const ids = (fixtures || []).map((f) => Number(f.fixture_id)).filter((n) => n > 0);
  weatherById = new Map();
  challengeById = new Map();
  try {
    const season = await loadCurrentSeason(supabase);
    seasonRuleset = season?.ruleset === "s2_ch10" ? "s2_ch10" : "s1";
    standingsRows = await loadStandings(supabase);
    const calendar = await loadCalendarStatus(supabase);
    activeGpslMonth = String(calendar?.active_gpsl_month || "").trim().toLowerCase();
    seasonJeopardyMonth = seasonMonthForJeopardy(calendar);
  } catch (err) {
    console.warn("xp standings:", err);
    standingsRows = [];
  }
  if (!ids.length) return;
  try {
    weatherById = await fetchFixturesHomeWeatherMeta(supabase, ids);
  } catch (err) {
    console.warn("xp weather:", err);
  }
  try {
    const { data, error } = await supabase.rpc("competition_fixture_challenge_hints", {
      p_fixture_ids: ids,
    });
    if (!error) {
      for (const row of Array.isArray(data) ? data : []) {
        const lines = Array.isArray(row.lines) ? row.lines.filter(Boolean) : [];
        if (lines.length) challengeById.set(String(row.fixture_id), lines);
      }
    }
  } catch (err) {
    console.warn("xp challenges:", err);
  }
}

async function refresh() {
  const mount = document.getElementById("xpMount");
  if (mount && !lastData) {
    mount.innerHTML = `<div class="xp-hero"><div class="xp-hero-body"><h1>Loading matchday</h1><p class="xp-meta">Fetching check-in and checklist…</p></div></div>`;
  }
  const prev = lastData;
  try {
  if (ownerPreviewClub()) {
    const pack = await loadOwnerPreviewBundle();
    lastData = pack?.checklist ?? null;
  } else {
    lastData = await fetchMatchdayChecklist();
  }
  if (!lastData?.ok && prev) lastData = prev;
  await loadExtras(lastData?.fixtures);
  // Draw the board, including the checklist shell, before tick rows load.
  // After check-in those ticks are the only extra request, and a slow phone
  // must not leave the page blank while they arrive.
  render();
  try {
    await loadMatchdayRecordingTicks(lastData?.fixtures);
  } catch (err) {
    console.warn("xp recording ticks:", err);
  }
  render();
  } catch (err) {
    console.warn("xp refresh:", err);
    if (mount && !lastData?.ok) {
      mount.innerHTML = `<div class="xp-hero"><div class="xp-hero-body"><h1>Matchday Experience could not load</h1><p class="xp-meta">${escapeHtml(err?.message || "Load failed")}</p></div></div>`;
    }
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const xpHint = document.getElementById("xpHint");
  try {
    await initGlobal();
  } catch (err) {
    console.warn("initGlobal failed:", err);
    if (xpHint) xpHint.textContent = "GPSL error: could not initialize.";
  }
  if (ownerPreviewClub() && xpHint) {
    xpHint.textContent = "Owner preview — this page mirrors the flow; some actions may be disabled.";
  }
  try {
    await loadClubsMap();
  } catch (err) {
    console.warn("xp clubs:", err);
  }
  document.getElementById("backToDashboard")?.addEventListener("click", (e) => {
    /* keep default href */
  });
  await refresh();
  resumeMatchProcessWalkthrough();
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => refresh(), 20_000);
  tickTimer = setInterval(render, 30_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
});
