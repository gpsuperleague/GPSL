/**
 * Match scheduling — Phase 1 client helpers.
 */

import { supabase } from "./global.js";
import {
  fixtureOwnerOccupancy,
  ownerAssignedAtForClub,
} from "./clubs_lookup.js";
import { ownerHolidayStatusForClub } from "./owner_badge.js";
import { formatUkDateRange } from "./owner_holidays.js";
import { GPSL_MONTH_LABELS, GPSL_MONTH_ORDER } from "./competition.js";

export const UK_TZ = "Europe/London";
export const SLOT_MINUTES = 30;

/** @type {Map<string, { unlock_at?: string|null, lock_at?: string|null, sort_order?: number|null }>} */
let seasonCalendarByMonth = new Map();

/** Cache GPSL month unlock/lock rows for new-owner arrange grace checks. */
export function setSeasonCalendarMonths(rows) {
  seasonCalendarByMonth = new Map();
  for (const row of rows || []) {
    const key = String(row.gpsl_month || "").trim().toLowerCase();
    if (!key) continue;
    seasonCalendarByMonth.set(key, {
      unlock_at: row.unlock_at || null,
      lock_at: row.lock_at || null,
      sort_order: row.sort_order ?? null,
    });
  }
}

function monthLabel(monthKey) {
  const key = String(monthKey || "").toLowerCase();
  return GPSL_MONTH_LABELS[key] || monthKey || "—";
}

function nextGpslMonthKey(monthKey) {
  const key = String(monthKey || "").toLowerCase();
  const i = GPSL_MONTH_ORDER.indexOf(key);
  if (i < 0 || i >= GPSL_MONTH_ORDER.length - 1) return null;
  return GPSL_MONTH_ORDER[i + 1];
}

/**
 * Mid–play-month new owner on either side → arrangement deferred to next GPSL month.
 * @returns {null | {
 *   clubShort: string,
 *   playMonth: string,
 *   playMonthLabel: string,
 *   arrangeFromMonth: string|null,
 *   arrangeFromLabel: string,
 *   graceUntilIso: string|null,
 * }}
 */
export function fixtureNewOwnerArrangeGrace(fixture, nowMs = Date.now()) {
  if (!fixture || fixture.status === "played") return null;
  const playMonth = String(fixture.gpsl_month || "").trim().toLowerCase();
  if (!playMonth) return null;

  const cal = seasonCalendarByMonth.get(playMonth) || null;
  const unlockMs = cal?.unlock_at ? new Date(cal.unlock_at).getTime() : NaN;
  const lockMs = cal?.lock_at ? new Date(cal.lock_at).getTime() : NaN;

  // Grace only while the fixture's play month is still open (or calendar unknown).
  if (Number.isFinite(lockMs) && nowMs > lockMs) return null;

  const sides = [
    fixture.home_club_short_name,
    fixture.away_club_short_name,
  ];
  for (const short of sides) {
    const assignedIso = ownerAssignedAtForClub(short);
    if (!assignedIso) continue;
    const assignedMs = new Date(assignedIso).getTime();
    if (!Number.isFinite(assignedMs)) continue;

    let inPlayMonth = false;
    if (Number.isFinite(unlockMs)) {
      inPlayMonth =
        assignedMs >= unlockMs &&
        (!Number.isFinite(lockMs) || assignedMs <= lockMs);
    } else {
      // No calendar row — treat recent appointment during this fixture month label
      // as grace only when the fixture month matches (caller should load calendar).
      inPlayMonth = false;
    }
    if (!inPlayMonth) continue;

    const arrangeFrom = nextGpslMonthKey(playMonth);
    return {
      clubShort: String(short || "").toUpperCase(),
      playMonth,
      playMonthLabel: monthLabel(playMonth),
      arrangeFromMonth: arrangeFrom,
      arrangeFromLabel: arrangeFrom
        ? monthLabel(arrangeFrom)
        : "the following GPSL month",
      graceUntilIso: cal?.lock_at || null,
    };
  }
  return null;
}

/**
 * Kick-off column: to be scheduled while new-owner mid-month grace applies.
 */
export function newOwnerGraceKickoffNoteHtml(grace, { catchUp = false } = {}) {
  if (!grace) return "";
  const prefix = catchUp ? catchUpKickoffPrefix() : "";
  const untilBit = grace.graceUntilIso
    ? ` through ${formatKickoff(grace.graceUntilIso, UK_TZ)} UK (end of ${grace.playMonthLabel})`
    : ` through end of ${grace.playMonthLabel}`;
  const title = escapeKoAttr(
    `A new owner took charge during ${grace.playMonthLabel}. Match arrangement does not apply until ${grace.arrangeFromLabel}. Grace${untilBit}.`
  );
  return (
    `<span class="ko-status ko-status--grace" title="${title}">` +
    `${prefix}To be scheduled · grace period in play` +
    `</span>` +
    `<span class="ko-status-detail">Grace${untilBit} — arrange from ${grace.arrangeFromLabel}</span>`
  );
}

const HOLIDAY_EARLY_MIN_DAYS = 4;

function ukYmd(ms) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: UK_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const pick = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

/** Inclusive UK dates shared by the holiday and that GPSL week's unlock→lock. */
function holidayOverlapDays(hol, playMonth) {
  if (!hol?.starts_at || !hol?.ends_at || !playMonth) return 0;
  const cal = seasonCalendarByMonth.get(String(playMonth).toLowerCase());
  if (!cal?.unlock_at || !cal?.lock_at) return 0;
  const startMs = new Date(hol.starts_at).getTime();
  const endMs = new Date(hol.ends_at).getTime();
  const unlockMs = new Date(cal.unlock_at).getTime();
  const lockMs = new Date(cal.lock_at).getTime();
  if (![startMs, endMs, unlockMs, lockMs].every((n) => Number.isFinite(n))) {
    return 0;
  }
  if (!(startMs < lockMs && endMs > unlockMs)) return 0;
  const from = Math.max(startMs, unlockMs);
  const to = Math.min(endMs, lockMs);
  if (to <= from) return 0;
  const [ys, ms, ds] = ukYmd(from).split("-").map(Number);
  const [ye, me, de] = ukYmd(to - 1).split("-").map(Number);
  if (![ys, ms, ds, ye, me, de].every((n) => Number.isFinite(n))) return 0;
  return Math.round((Date.UTC(ye, me - 1, de) - Date.UTC(ys, ms - 1, ds)) / 86400000) + 1;
}

/**
 * UH/OH on either side that overlaps this fixture's GPSL month.
 * @returns {null | {
 *   clubShort: string,
 *   code: 'OH'|'UH',
 *   status: string,
 *   starts_at: string,
 *   ends_at: string,
 *   rangeLabel: string,
 *   playMonthLabel: string,
 * }}
 */
export function fixtureHolidayArrangeNote(fixture) {
  if (!fixture || fixture.status === "played") return null;
  const playMonth = String(fixture.gpsl_month || "").trim().toLowerCase();
  if (!playMonth) return null;

  const sides = [
    fixture.home_club_short_name,
    fixture.away_club_short_name,
  ];
  /** Prefer active (OH) over upcoming when both overlap. */
  let best = null;
  for (const short of sides) {
    const hol = ownerHolidayStatusForClub(short);
    if (!hol || (hol.code !== "OH" && hol.code !== "UH")) continue;
    const overlapDays = holidayOverlapDays(hol, playMonth);
    if (overlapDays < HOLIDAY_EARLY_MIN_DAYS) continue;
    const entry = {
      clubShort: String(short || "").toUpperCase(),
      code: hol.code,
      status: hol.status || (hol.code === "OH" ? "active" : "upcoming"),
      starts_at: hol.starts_at,
      ends_at: hol.ends_at,
      rangeLabel: formatUkDateRange(hol.starts_at, hol.ends_at),
      playMonthLabel: monthLabel(playMonth),
      overlapDays,
      earlyPlay: overlapDays >= HOLIDAY_EARLY_MIN_DAYS,
    };
    if (!best || (best.code === "UH" && entry.code === "OH")) {
      best = entry;
    }
  }
  return best;
}

function escapeKoText(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Kick-off column when a booked holiday covers this fixture's play month.
 */
export function holidayKickoffNoteHtml(note, { catchUp = false } = {}) {
  if (!note) return "";
  const prefix = catchUp ? catchUpKickoffPrefix() : "";
  const onHoliday = note.code === "OH";
  const main = onHoliday
    ? "To be scheduled · holiday in play"
    : "To be scheduled · holiday booked";
  const days = Number(note.overlapDays) || 0;
  const dayWord = days === 1 ? "day" : "days";
  const detail = onHoliday
    ? `${note.clubShort} on holiday ${note.rangeLabel} — scheduling fines paused`
    : note.earlyPlay
      ? `${note.clubShort} holiday ${note.rangeLabel} covers ${days} ${dayWord} of ${note.playMonthLabel} — arrange/play early`
      : `${note.clubShort} holiday ${note.rangeLabel} covers ${days} ${dayWord} of ${note.playMonthLabel}`;
  const title = escapeKoAttr(
    onHoliday
      ? `${note.clubShort} is on holiday (${note.rangeLabel}). Scheduling fines are paused while away; arrange when both sides can.`
      : note.earlyPlay
        ? `${note.clubShort} holiday (${note.rangeLabel}) covers ${days} ${dayWord} of the ${note.playMonthLabel} week. Early play is open (4 days of that week).`
        : `${note.clubShort} holiday (${note.rangeLabel}) covers ${days} ${dayWord} of the ${note.playMonthLabel} week. Early play needs 4 days of that week.`
  );
  return (
    `<span class="ko-status ko-status--holiday" title="${title}">` +
    `${prefix}${main}` +
    `</span>` +
    `<span class="ko-status-detail">${escapeKoText(detail)}</span>`
  );
}

const WARN_48H = 48 * 60 * 60 * 1000;
const WARN_72H = 72 * 60 * 60 * 1000;
const WARN_12H = 12 * 60 * 60 * 1000;
const CHECKIN_EDGE_MS = 10 * 60 * 1000;

function ukWhen(iso) {
  const label = formatKickoff(iso, UK_TZ);
  return label && label !== "—" ? `${label} UK` : "";
}

function ukCalendarDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: UK_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type) => parts.find((p) => p.type === type)?.value || "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

function ukDayBeforeLabel(lockIso) {
  const key = ukCalendarDateKey(lockIso);
  if (!key) return "";
  const [year, month, day] = key.split("-").map(Number);
  const prior = new Date(Date.UTC(year, month - 1, day) - 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(prior);
}

/** Shown on a match inside the last 72 hours of its own play window. */
export function finalPlayCutoffNote(lockIso) {
  const lockMs = new Date(lockIso).getTime();
  if (!Number.isFinite(lockMs) || lockMs <= Date.now()) return "";
  if (lockMs - Date.now() > WARN_72H) return "";
  const when = ukWhen(lockIso);
  const prior = ukDayBeforeLabel(lockIso);
  if (!when || !prior) return "";
  return `Latest kick-off is ${prior}. A kick-off on the cutoff day is refused. At least one of the two clubs must enter the result before ${when}.`;
}

/** Final play-window lock for an unplayed match, shown on the fixture lists. */
export function finalPlayCutoffDateHtml(fixture) {
  if (!fixture || fixture.status === "played") return "";
  const lockMs = finalPlayLockMs(fixture);
  if (!Number.isFinite(lockMs)) return "";
  const when = ukWhen(new Date(lockMs).toISOString());
  if (!when) return "";
  const text = lockMs <= Date.now() ? `Final cutoff was ${when}` : `Final cutoff ${when}`;
  return `<span class="ko-status ko-status--pending" title="Latest kick-off is the day before this cutoff. At least one club must enter the result before then.">${text}</span>`;
}

function playGraceMonths(fixture) {
  const type = String(fixture?.competition_type || "league").toLowerCase();
  const month = String(fixture?.gpsl_month || "").toLowerCase();
  if (type === "cup" && month === "may") return 0;
  if (type === "cup") return 1;
  return 2;
}

function rangesOverlap(startMs, endMs, unlockMs, lockMs) {
  if (![startMs, endMs, unlockMs, lockMs].every((n) => Number.isFinite(n))) return false;
  return startMs < lockMs && endMs > unlockMs;
}

/** Lock of the GPSL month a club returns into, when a holiday runs past the ordinary deadline. */
function holidayReturnLockMs(fixture, ordinaryLockMs, playSort, grace) {
  if (!Number.isFinite(ordinaryLockMs) || !Number.isFinite(playSort)) return null;
  const endSort = playSort + grace;
  let returnMs = null;
  for (const short of [fixture?.home_club_short_name, fixture?.away_club_short_name]) {
    const hol = ownerHolidayStatusForClub(short);
    const startMs = hol?.starts_at ? new Date(hol.starts_at).getTime() : NaN;
    const endMs = hol?.ends_at ? new Date(hol.ends_at).getTime() : NaN;
    if (!(endMs > ordinaryLockMs)) continue;
    let overlapsWindow = false;
    for (const row of seasonCalendarByMonth.values()) {
      const sort = Number(row.sort_order);
      if (!Number.isFinite(sort) || sort < playSort || sort > endSort) continue;
      const unlockMs = row.unlock_at ? new Date(row.unlock_at).getTime() : NaN;
      const lockMs = row.lock_at ? new Date(row.lock_at).getTime() : NaN;
      if (rangesOverlap(startMs, endMs, unlockMs, lockMs)) overlapsWindow = true;
    }
    if (overlapsWindow && (returnMs == null || endMs > returnMs)) returnMs = endMs;
  }
  if (returnMs == null) return null;
  let hit = null;
  for (const row of seasonCalendarByMonth.values()) {
    const unlockMs = row.unlock_at ? new Date(row.unlock_at).getTime() : NaN;
    const lockMs = row.lock_at ? new Date(row.lock_at).getTime() : NaN;
    if (unlockMs <= returnMs && returnMs < lockMs && lockMs > ordinaryLockMs) hit = lockMs;
  }
  return hit;
}

function finalPlayLockMs(fixture) {
  const playMonth = String(fixture?.gpsl_month || "").trim().toLowerCase();
  const play = seasonCalendarByMonth.get(playMonth) || null;
  const playSort = Number(play?.sort_order);
  const grace = playGraceMonths(fixture);
  let best = null;
  if (Number.isFinite(playSort)) {
    for (const row of seasonCalendarByMonth.values()) {
      const sort = Number(row.sort_order);
      const lock = row.lock_at ? new Date(row.lock_at).getTime() : NaN;
      if (!Number.isFinite(sort) || !Number.isFinite(lock)) continue;
      if (sort > playSort + grace) continue;
      if (!best || sort > best.sort) best = { sort, lock };
    }
  }
  const ordinary = best
    ? best.lock
    : grace === 0 && play?.lock_at
      ? new Date(play.lock_at).getTime()
      : NaN;
  if (!Number.isFinite(ordinary)) return null;
  return holidayReturnLockMs(fixture, ordinary, playSort, grace) || ordinary;
}

/**
 * Fixture-row warnings when a holiday early-play window or a match deadline
 * is close, including what happens if it passes.
 * @returns {{ kind: string, text: string, title: string }[]}
 */
export function fixtureExpiryWarnings(fixture, nowMs = Date.now()) {
  if (!fixture || fixture.status === "played" || fixture.manual_black_box === true) {
    return [];
  }
  const occ = fixtureOwnerOccupancy(
    fixture.home_club_short_name,
    fixture.away_club_short_name
  );
  if (occ.isPartialVacant || occ.isVacantVsVacant || occ.involvesSeasonAbsent) {
    return [];
  }

  const out = [];
  const playMonth = String(fixture.gpsl_month || "").trim().toLowerCase();
  const cal = seasonCalendarByMonth.get(playMonth) || null;
  const unlockMs = cal?.unlock_at ? new Date(cal.unlock_at).getTime() : NaN;
  const monthClosed = !Number.isFinite(unlockMs) || nowMs < unlockMs;
  const holiday = fixtureHolidayArrangeNote(fixture);
  if (holiday?.ends_at && holiday.earlyPlay && monthClosed) {
    const endMs = new Date(holiday.ends_at).getTime();
    const closesBeforeUnlock = !Number.isFinite(unlockMs) || endMs < unlockMs;
    if (
      closesBeforeUnlock &&
      Number.isFinite(endMs) &&
      endMs > nowMs &&
      endMs - nowMs <= WARN_48H
    ) {
      const when = ukWhen(holiday.ends_at);
      out.push({
        kind: "holiday",
        text: `Holiday early play closes ${when}. After that this match waits until ${holiday.playMonthLabel} unlocks.`,
        title: `${holiday.clubShort} holiday (${holiday.rangeLabel}) is the reason this match can be arranged or played now. That closes at ${when}.`,
      });
    }
  }

  const grace = fixtureNewOwnerArrangeGrace(fixture, nowMs);
  const status = String(fixture.schedule_status || "unscheduled").toLowerCase();
  const cup = String(fixture.competition_type || "league").toLowerCase() === "cup";
  let operational = null;

  if (status === "agreed" && fixture.agreed_kickoff_at && !(fixture.home_checked_in && fixture.away_checked_in)) {
    const ko = new Date(fixture.agreed_kickoff_at).getTime();
    if (Number.isFinite(ko)) {
      const opens = ko - CHECKIN_EDGE_MS;
      const closes = ko + CHECKIN_EDGE_MS;
      if (closes > nowMs && opens - nowMs <= WARN_12H) {
        const when = ukWhen(new Date(closes).toISOString());
        operational = {
          kind: "checkin",
          text: `Check-in closes ${when}. A miss is a no-show.`,
          title: "Check-in opens 10 minutes before kick-off and closes 10 minutes after. Missing it is a no-show: a fine and a season strike.",
        };
      }
    }
  }

  if (!operational && !grace && status === "negotiating" && fixture.schedule_response_due_at) {
    const dueMs = new Date(fixture.schedule_response_due_at).getTime();
    if (Number.isFinite(dueMs) && dueMs - nowMs <= WARN_48H && nowMs - dueMs < 14 * 24 * 60 * 60 * 1000) {
      const when = ukWhen(fixture.schedule_response_due_at);
      const overdue = dueMs <= nowMs;
      const who = scheduleReplyOwedBy(fixture);
      const owed = who ? `${who} owes the reply. ` : "";
      const strikeOn = who ? ` on ${who}` : "";
      operational = {
        kind: "reply",
        text: overdue
          ? `${owed}Reply is overdue (was ${when}). That is a strike${strikeOn}: ₿500k. Still silent at the next month lock is another strike.`
          : `${owed}Reply due ${when}. 48 hours, and that can run into the next GPSL month. Missing it is a strike${strikeOn}: ₿500k.`,
        title: who
          ? `${who} has to accept or counter. A reply is 48 hours and can cross a month lock. Missing it is a ₿500k strike on ${who}. Still silent at the next lock is another strike. Three on this fixture forfeits it and adds ₿1m.`
          : "A reply is 48 hours and can cross a month lock. Missing it is a ₿500k strike. Still silent at the next lock is another strike. Three on this fixture forfeits it and adds ₿1m.",
      };
    }
  }

  const homeProposals = Number(fixture.schedule_home_proposal_count);
  if (
    !operational &&
    !grace &&
    !cup &&
    !isCatchUpFixture(fixture) &&
    status === "unscheduled" &&
    homeProposals === 0 &&
    Number.isFinite(unlockMs) &&
    unlockMs > nowMs
  ) {
    const whenUnlock = ukWhen(new Date(unlockMs).toISOString());
    if (unlockMs - nowMs <= WARN_48H) {
      operational = {
        kind: "propose",
        text: `No kick-off proposed. Either club can propose. None by the play-month lock is a ₿500k strike on both clubs.`,
        title: "Either club can propose. No proposal by the end of the play month is a ₿500k strike on both clubs. Each later lock with still no proposal is another.",
      };
    }
  }

  const lockMs = finalPlayLockMs(fixture);
  const lockSoon = Number.isFinite(lockMs) && lockMs > nowMs && lockMs - nowMs <= WARN_72H;
  if (!operational && !grace && cup && !isCatchUpFixture(fixture) && status !== "agreed" && lockSoon) {
    const when = ukWhen(new Date(lockMs).toISOString());
    operational = {
      kind: "arrange",
      text: `Still not arranged. Either club can propose this cup from when the round month opens. No proposal at a month lock is a strike on the home club. An overdue cup is played before other fixtures. Still unplayed at ${when}: more strikes loses, then a missed check-in, or a kick-off left sitting after the 48-hour reply, then scheduling activity. Level on all of that and the match is void.`,
      title: "A cup is drawn when the round month opens. Either club can propose the kick-off from then. No proposal when that month locks is a strike on the home club, and each later lock is another. A missed reply is a strike. Still unplayed at the end of the window: more strikes loses, then a missed check-in, or a kick-off left sitting after the 48-hour reply, then logins, matches played, forfeit losses, reply fines on other fixtures, and check-ins. Level on all of that and the match is void. Neither club is given the win.",
    };
  }

  const cutoffNote = lockSoon ? finalPlayCutoffNote(new Date(lockMs).toISOString()) : "";
  if (!operational && cutoffNote) {
    operational = {
      kind: "last_play",
      text: cutoffNote,
      title: "The latest kick-off is the UK day before this match's own cutoff. At least one club has to enter the result before that cutoff. Still unplayed then: more strikes loses, then a missed check-in, or a kick-off left sitting after the 48-hour reply, then logins, matches played, forfeit losses, reply fines on other fixtures, and check-ins. Level on all of that and the match is void. Neither club is given the win.",
    };
  }

  if (operational) out.push(operational);
  if (cutoffNote && operational?.kind !== "last_play") {
    out.push({
      kind: "final_day",
      text: cutoffNote,
      title: "The latest kick-off is the UK day before this match's own cutoff. At least one club has to enter the result before that cutoff.",
    });
  }
  return out;
}

export function fixtureExpiryWarningHtml(fixture) {
  return fixtureExpiryWarnings(fixture)
    .map(
      (row) =>
        `<span class="ko-status ko-status--warn" title="${escapeKoAttr(row.title)}">${escapeKoText(row.text)}</span>`
    )
    .join("");
}

/** ISO weekday 1=Mon … 7=Sun */
export const ISO_DOW_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Wall-clock pieces in a timezone for tidy kick-off labels. */
function kickoffParts(iso, timezone = UK_TZ) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone || UK_TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const pick = (type) => parts.find((p) => p.type === type)?.value || "";
  const weekday = pick("weekday");
  const day = pick("day");
  const month = pick("month");
  const hour = pick("hour");
  const minute = pick("minute");
  return {
    weekday,
    dayMonth: `${day} ${month}`,
    time: `${hour}:${minute}`,
    dateKey: `${weekday}|${day}|${month}`,
  };
}

/** e.g. Sat 17 Oct · 19:00 */
export function formatKickoff(iso, timezone = UK_TZ) {
  const p = kickoffParts(iso, timezone);
  if (!p) return "—";
  return `${p.weekday} ${p.dayMonth} · ${p.time}`;
}

/** Time only, or weekday+time when the calendar day differs from UK. */
function formatLocalVsUk(iso, timezone) {
  const local = kickoffParts(iso, timezone);
  const uk = kickoffParts(iso, UK_TZ);
  if (!local) return "—";
  if (uk && local.dateKey === uk.dateKey) return local.time;
  return `${local.weekday} ${local.time}`;
}

/**
 * Compact kick-off for propose / accept / agreed lines.
 * Always leads with UK; adds Home/Away times only when those zones differ.
 */
export function formatKickoffPair(iso, homeTz, awayTz) {
  const uk = formatKickoff(iso, UK_TZ);
  if (!uk || uk === "—") return "—";

  const h = homeTz && homeTz !== UK_TZ ? homeTz : null;
  const a = awayTz && awayTz !== UK_TZ ? awayTz : null;

  if (!h && !a) return `${uk} UK`;

  if (h && a && h === a) {
    return `${uk} UK · Local ${formatLocalVsUk(iso, h)}`;
  }

  const bits = [`${uk} UK`];
  if (h) bits.push(`Home ${formatLocalVsUk(iso, h)}`);
  if (a && a !== h) bits.push(`Away ${formatLocalVsUk(iso, a)}`);
  return bits.join(" · ");
}

/**
 * Slot button HTML: owner-local on top; UK / Home / Away extras muted underneath.
 */
export function formatKickoffSlotHtml(iso, { ownerTz, homeTz, awayTz } = {}) {
  const primaryTz = ownerTz || UK_TZ;
  const main = formatKickoff(iso, primaryTz);
  const extras = [];

  if (primaryTz !== UK_TZ) {
    const uk = kickoffParts(iso, UK_TZ);
    if (uk) extras.push(`${uk.time} UK`);
  }

  const h = homeTz && homeTz !== primaryTz && homeTz !== UK_TZ ? homeTz : null;
  const a = awayTz && awayTz !== primaryTz && awayTz !== UK_TZ ? awayTz : null;

  if (h && a && h === a) {
    extras.push(`Opp ${formatLocalVsUk(iso, h)}`);
  } else {
    if (h) extras.push(`H ${formatLocalVsUk(iso, h)}`);
    if (a && a !== h) extras.push(`A ${formatLocalVsUk(iso, a)}`);
  }

  if (!extras.length) {
    return `<span class="slot-main">${main}</span>`;
  }
  return (
    `<span class="slot-main">${main}</span>` +
    `<span class="slot-sub">${extras.join(" · ")}</span>`
  );
}

/** Wall-clock parts in a timezone (for comparing local date/time). */
function localDateTimeKey(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type) => parts.find((p) => p.type === type)?.value || "00";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${pick("hour")}:${pick("minute")}:${pick("second")}`;
}

/**
 * True if kick-off block start is still in the future in the owner's timezone.
 */
export function isSelectableKickoffSlot(iso, ownerTimezone = UK_TZ) {
  if (!iso) return false;
  const kickoff = new Date(iso);
  if (Number.isNaN(kickoff.getTime())) return false;
  const tz = ownerTimezone || UK_TZ;
  return localDateTimeKey(kickoff, tz) > localDateTimeKey(new Date(), tz);
}

export function filterSelectableKickoffSlots(slots, ownerTimezone = UK_TZ, finalPlayLockIso = null) {
  const lockDay = finalPlayLockIso ? ukCalendarDateKey(finalPlayLockIso) : "";
  return (slots || []).filter((iso) => {
    if (!isSelectableKickoffSlot(iso, ownerTimezone)) return false;
    if (lockDay && ukCalendarDateKey(iso) === lockDay) return false;
    return true;
  });
}

/** Normalize kick-off ISO strings for Set membership (ms precision). */
export function kickoffIsoKey(iso) {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? new Date(t).toISOString() : String(iso || "");
}

/**
 * Prior kick-offs already offered in this arrangement (from schedule context).
 * @returns {Set<string>} ISO keys
 */
export function priorProposedKickoffSet(ctx) {
  const raw = ctx?.prior_proposed_kickoffs;
  const list = Array.isArray(raw) ? raw : [];
  return new Set(list.map(kickoffIsoKey).filter(Boolean));
}

const COMPROMISE_NEAR_MS = 2 * 60 * 60 * 1000;

/**
 * Compromise suggestions when owners have close-but-not-exact times (&lt; 2h).
 *
 * Only pairs **A-only × B-only** (each free when the other is not).
 *
 * For each such pair, offer:
 *   1) **Both exclusive endpoints** — e.g. you 19:00 / them 18:00 → suggest
 *      18:00 (meet them) and 19:00 (they meet you)
 *   2) **Novel midpoint** — e.g. 18:30, only if neither already has it
 *      (if 18:30 is already mutual, it stays a green exact match)
 *
 * @returns {Array<{ iso: string, gapMs: number, fromIso: string, toIso: string, kind?: string }>}
 */
export function buildCompromiseMidpointSlots(
  slotsA,
  slotsB,
  { withinMs = COMPROMISE_NEAR_MS, ownerTimezone = UK_TZ, excludeIsoSet = null } = {}
) {
  const a = (slotsA || [])
    .map((iso) => ({ iso: String(iso), t: new Date(iso).getTime() }))
    .filter((x) => Number.isFinite(x.t));
  const b = (slotsB || [])
    .map((iso) => ({ iso: String(iso), t: new Date(iso).getTime() }))
    .filter((x) => Number.isFinite(x.t));

  const keysA = new Set(a.map((x) => kickoffIsoKey(x.iso)));
  const keysB = new Set(b.map((x) => kickoffIsoKey(x.iso)));
  const onlyA = a.filter((x) => !keysB.has(kickoffIsoKey(x.iso)));
  const onlyB = b.filter((x) => !keysA.has(kickoffIsoKey(x.iso)));
  // Mutual times — never re-list as blue
  const mutualKeys = new Set([...keysA].filter((k) => keysB.has(k)));

  /** @type {Map<string, { iso: string, gapMs: number, fromIso: string, toIso: string, kind: string }>} */
  const byIso = new Map();

  const consider = (iso, gap, fromIso, toIso, kind) => {
    const key = kickoffIsoKey(iso);
    if (!key || mutualKeys.has(key)) return;
    if (excludeIsoSet?.has(key)) return;
    if (!isSelectableKickoffSlot(iso, ownerTimezone)) return;
    const prev = byIso.get(key);
    if (!prev || gap < prev.gapMs) {
      byIso.set(key, { iso, gapMs: gap, fromIso, toIso, kind });
    }
  };

  for (const left of onlyA) {
    for (const right of onlyB) {
      const gap = Math.abs(left.t - right.t);
      if (gap <= 0 || gap >= withinMs) continue;
      const earlier = left.t <= right.t ? left : right;
      const later = left.t <= right.t ? right : left;

      // 1) Offer each exclusive endpoint (meet-them / meet-you)
      consider(left.iso, gap, earlier.iso, later.iso, "endpoint");
      consider(right.iso, gap, earlier.iso, later.iso, "endpoint");

      // 2) Novel midpoint only if neither calendar already has it
      const midMs = Math.round((left.t + right.t) / 2);
      const snapped = snapToUkHalfHourSlot(new Date(midMs));
      if (!snapped || Number.isNaN(snapped.getTime())) continue;
      const midIso = snapped.toISOString();
      const midKey = kickoffIsoKey(midIso);
      if (keysA.has(midKey) || keysB.has(midKey)) continue;
      if (midKey === kickoffIsoKey(left.iso) || midKey === kickoffIsoKey(right.iso)) {
        continue;
      }
      consider(midIso, gap, earlier.iso, later.iso, "midpoint");
    }
  }

  return [...byIso.values()].sort((x, y) => x.gapMs - y.gapMs || x.iso.localeCompare(y.iso));
}

/** Wall-clock Y/M/D/H/M in a timezone. */
function zonedYmdHm(date, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timeZone || UK_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const pick = (type) => parts.find((p) => p.type === type)?.value || "00";
  let hour = pick("hour");
  if (hour === "24") hour = "00";
  return {
    y: Number(pick("year")),
    mo: Number(pick("month")),
    d: Number(pick("day")),
    h: Number(hour),
    mi: Number(pick("minute")),
  };
}

/**
 * datetime-local value (wall clock in `timeZone`) → Date (UTC instant).
 * Used for Schedule “poke” free date/time entry.
 */
export function dateFromZonedDateTimeLocal(localValue, timeZone = UK_TZ) {
  const m = String(localValue || "").match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/
  );
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const tz = timeZone || UK_TZ;
  let utc = Date.UTC(y, mo - 1, d, h, mi, 0);
  for (let i = 0; i < 4; i++) {
    const got = zonedYmdHm(new Date(utc), tz);
    const wantMs = Date.UTC(y, mo - 1, d, h, mi, 0);
    const gotMs = Date.UTC(got.y, got.mo - 1, got.d, got.h, got.mi, 0);
    const diff = wantMs - gotMs;
    if (diff === 0) break;
    utc += diff;
  }
  const out = new Date(utc);
  return Number.isNaN(out.getTime()) ? null : out;
}

/** ISO instant → datetime-local string in `timeZone`. */
export function zonedDateTimeLocalValue(isoOrDate, timeZone = UK_TZ) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return "";
  const p = zonedYmdHm(d, timeZone || UK_TZ);
  const pad = (n) => String(n).padStart(2, "0");
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

/**
 * Snap to a UK 30-minute GPSL kick-off boundary (floor).
 * @returns {Date|null}
 */
export function snapToUkHalfHourSlot(isoOrDate) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return null;
  const uk = zonedYmdHm(d, UK_TZ);
  const snappedMi = uk.mi < 30 ? 0 : 30;
  const local = `${uk.y}-${String(uk.mo).padStart(2, "0")}-${String(uk.d).padStart(2, "0")}T${String(uk.h).padStart(2, "0")}:${String(snappedMi).padStart(2, "0")}`;
  return dateFromZonedDateTimeLocal(local, UK_TZ);
}

/**
 * Snap to a UK 10-minute boundary (floor) — Play now only.
 * @returns {Date|null}
 */
export function snapToUkTenMinSlot(isoOrDate) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return null;
  const uk = zonedYmdHm(d, UK_TZ);
  const snappedMi = Math.floor(uk.mi / 10) * 10;
  const local = `${uk.y}-${String(uk.mo).padStart(2, "0")}-${String(uk.d).padStart(2, "0")}T${String(uk.h).padStart(2, "0")}:${String(snappedMi).padStart(2, "0")}`;
  return dateFromZonedDateTimeLocal(local, UK_TZ);
}

export function formatOwnerNowLine(ownerTimezone = UK_TZ) {
  const tz = ownerTimezone || UK_TZ;
  const now = new Date();
  const label = now.toLocaleString("en-GB", {
    timeZone: tz,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const tzLabel = tz.replace(/_/g, " ");
  return `Your local time: ${label} (${tzLabel})`;
}

export function scheduleUrl(fixtureId) {
  return `fixture_schedule.html?fixture=${encodeURIComponent(String(fixtureId))}`;
}

export function isCatchUpFixture(fixture) {
  // Calendar catch-up (play month locked) or admin wipe stamped for replay.
  return fixture?.is_catch_up === true || fixture?.is_admin_replay === true;
}

export function isDisciplineDelayedFixture(fixture) {
  return fixture?.discipline_delayed === true || fixture?.is_discipline_delayed === true;
}

/**
 * Merge discipline_delayed onto fixture rows via RPC (works even when the
 * public view / club_fixtures_my_club payload omits the column).
 */
export async function enrichDisciplineDelayedFlags(client, fixtures) {
  const rows = Array.isArray(fixtures) ? fixtures : [];
  if (!client || !rows.length) return rows;
  const ids = [
    ...new Set(
      rows
        .map((f) => Number(f?.id))
        .filter((id) => Number.isFinite(id) && id > 0)
    ),
  ];
  if (!ids.length) return rows;
  try {
    const { data, error } = await client.rpc("fixture_discipline_delayed_map", {
      p_ids: ids,
    });
    if (error) {
      console.warn("fixture_discipline_delayed_map:", error);
      return rows;
    }
    const map =
      data && typeof data === "object" && !Array.isArray(data) ? data : {};
    return rows.map((f) => {
      const key = String(f.id);
      if (map[key] === true || map[f.id] === true) {
        return { ...f, discipline_delayed: true };
      }
      return f;
    });
  } catch (err) {
    console.warn("enrichDisciplineDelayedFlags:", err);
    return rows;
  }
}

export function catchUpBadgeHtml() {
  return '<span class="catch-up-badge" title="Re-arrange and play as catch-up / replay (month locked or admin reset)">Catch-up / replay</span>';
}

export function delayedBadgeHtml() {
  return '<span class="delay-badge" title="Admin delay — fines/strikes paused until cleared">Delayed</span>';
}

/**
 * True when an unplayed fixture should appear under the active GPSL month
 * (visual only — stored gpsl_month stays original unless admin undelay reanchors).
 */
export function shouldVisualRollForward(fixture, activeGpslMonth) {
  if (!fixture || fixtureIsPlayedStatus(fixture)) return false;
  if (isDisciplineDelayedFixture(fixture)) return true;
  if (isCatchUpFixture(fixture)) return true;
  const active = String(activeGpslMonth || "")
    .trim()
    .toLowerCase();
  const original = String(fixture.gpsl_month || "")
    .trim()
    .toLowerCase();
  if (!active || !original || active === original) return false;
  const activeIdx = GPSL_MONTH_ORDER.indexOf(active);
  const origIdx = GPSL_MONTH_ORDER.indexOf(original);
  if (activeIdx < 0 || origIdx < 0) return false;
  // Original play month is behind the live calendar month.
  return origIdx < activeIdx;
}

function fixtureIsPlayedStatus(fixture) {
  return (
    fixture?.played === true ||
    String(fixture?.status || "")
      .trim()
      .toLowerCase() === "played"
  );
}

/**
 * Month bucket for My Club / fixtures lists. Does not change stored gpsl_month.
 * @returns {{ displayMonth: string, originalMonth: string, rolled: boolean }}
 */
export function fixtureListMonthBucket(fixture, activeGpslMonth) {
  const original = String(fixture?.gpsl_month || "unknown")
    .trim()
    .toLowerCase() || "unknown";
  const active = String(activeGpslMonth || "")
    .trim()
    .toLowerCase();
  if (active && shouldVisualRollForward(fixture, active)) {
    return { displayMonth: active, originalMonth: original, rolled: true };
  }
  return { displayMonth: original, originalMonth: original, rolled: false };
}

/** Kick-off column prefix for catch-up (month locked) or admin replay reset. */
export function catchUpKickoffPrefix() {
  return "Catch-up / replay · ";
}

/** Human-readable response deadline line for schedule UI. */
export function formatResponseDeadlineLine(deadline, myClubShort, competitionType) {
  if (!deadline?.due_at) return "";
  const cup = String(competitionType || "league").toLowerCase() === "cup";
  const mine = deadline.my_turn === true;
  const overdue = deadline.overdue === true;
  const uk = deadline.due_at_uk || formatKickoff(deadline.due_at, UK_TZ) + " UK";
  const misses = "";
  const dueMs = new Date(deadline.due_at).getTime();
  const soon = Number.isFinite(dueMs) && dueMs - Date.now() <= WARN_48H;
  const consequence = cup
    ? " The next month lock warns the first time this is overdue. Each later lock while still overdue is ₿1,000,000."
    : " Missing the 48 hours is a strike: ₿500k. Still silent at the next month lock is another strike.";
  if (mine && overdue) {
    return cup
      ? `Response overdue since ${uk} — reply now. First overdue month lock is a warning only; later locks while still overdue charge ₿1,000,000.`
      : `Response overdue since ${uk} — reply now. That miss is a strike: ₿500k. Still silent at the next month lock is another strike.`;
  }
  if (mine) {
    return `Your response due by ${uk}${misses}.${soon ? consequence : ""}`;
  }
  if (deadline.required_club_short_name && myClubShort) {
    const waiting =
      (deadline.required_club_short_name || "").toUpperCase() ===
      (myClubShort || "").toUpperCase()
        ? "You"
        : "Opponent";
    if (waiting === "You") return `Your response due by ${uk}${misses}.${soon ? consequence : ""}`;
    return `Waiting for opponent — response due ${uk}${misses}.${
      soon
        ? cup
          ? " A miss is a warning at the next month lock, then ₿1,000,000 at each later lock while still overdue."
          : " A miss is a strike: ₿500k. Still silent at the next month lock is another strike."
        : ""
    }`;
  }
  return `Response due ${uk}${misses}.${soon ? consequence : ""}`;
}

export async function loadScheduleContext(fixtureId, asClub = null) {
  const club = String(asClub || "").trim().toUpperCase();
  const { data, error } = club
    ? await supabase.rpc("admin_schedule_preview", {
        p_fixture_id: fixtureId,
        p_club: club,
      })
    : await supabase.rpc("match_schedule_fixture_context", {
        p_fixture_id: fixtureId,
      });
  if (error) throw error;

  const ctx = data || {};
  // Fallback when DB context has not yet been patched with manager flags
  if (ctx.my_has_manager == null) {
    try {
      const short =
        ctx.my_role === "home"
          ? ctx.fixture?.home_club_short_name
          : ctx.my_role === "away"
            ? ctx.fixture?.away_club_short_name
            : null;
      if (short) {
        const { data: hasMgr } = await supabase.rpc("club_has_signed_manager", {
          p_club_short: short,
        });
        ctx.my_has_manager = hasMgr === true;
        if (!ctx.my_has_manager) {
          ctx.can_propose_first = false;
          ctx.can_respond = false;
        }
      }
    } catch (_) {
      /* RPC may be missing until patch is run */
    }
  } else if (ctx.my_has_manager === false) {
    ctx.can_propose_first = false;
    ctx.can_respond = false;
  }

  // Mid-month new-owner arrange grace: list copy + Schedule must both block propose.
  // Prefer server flag; fall back to client calendar helper when patch not live.
  const sch = ctx.schedule || {};
  const agreed =
    sch.status === "agreed" || !!sch.agreed_kickoff_at || !!ctx.fixture?.agreed_kickoff_at;
  let grace = ctx.new_owner_arrange_grace || null;
  if (!grace && !agreed && ctx.fixture) {
    grace = fixtureNewOwnerArrangeGrace(ctx.fixture);
    if (grace) {
      ctx.new_owner_arrange_grace = {
        club_short: grace.clubShort,
        play_month: grace.playMonth,
        play_month_label: grace.playMonthLabel,
        arrange_from_month: grace.arrangeFromMonth,
        arrange_from_label: grace.arrangeFromLabel,
        grace_until: grace.graceUntilIso,
      };
    }
  }
  if (grace && !agreed) {
    ctx.can_propose_first = false;
    ctx.can_respond = false;
  }

  // Play now session is a separate RPC so a context rebuild cannot hide a closed window.
  if (ctx.play_now_session == null && agreed) {
    try {
      const { data: pn } = await supabase.rpc("match_schedule_play_now_session_json", {
        p_fixture_id: fixtureId,
      });
      if (pn && typeof pn === "object") ctx.play_now_session = pn;
    } catch (_) {
      /* RPC missing until the Play now session patch is applied */
    }
  }

  if (ctx.play_report == null && agreed) {
    try {
      const { data: report } = await supabase.rpc("fixture_play_report_state", {
        p_fixture_id: fixtureId,
      });
      if (report && typeof report === "object") ctx.play_report = report;
    } catch (_) {
      /* patch may be missing */
    }
  }

  // Already played mutual bypass (separate RPC so context patch is optional)
  if (ctx.already_played == null && !agreed) {
    try {
      const { data: ap } = await supabase.rpc("match_schedule_already_played_json", {
        p_fixture_id: fixtureId,
      });
      if (ap && typeof ap === "object") ctx.already_played = ap;
    } catch (_) {
      /* patch may be missing */
    }
  }

  return ctx;
}

export async function loadAvailabilityContext() {
  const { data, error } = await supabase.rpc("club_availability_context");
  if (error) throw error;
  return data;
}

export async function saveWeeklyAvailability(slots) {
  const { error } = await supabase.rpc("club_availability_save_weekly", {
    p_slots: slots,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function setOwnerTimezone(timezone) {
  const { error } = await supabase.rpc("club_owner_timezone_set", {
    p_timezone: timezone,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function loadAvailabilityContextForClub(clubShortName) {
  const { data, error } = await supabase.rpc("admin_club_availability_context", {
    p_club_short_name: clubShortName,
  });
  if (error) throw error;
  return data;
}

export async function saveWeeklyAvailabilityForClub(clubShortName, slots) {
  const { error } = await supabase.rpc("admin_club_availability_save_weekly", {
    p_club_short_name: clubShortName,
    p_slots: slots,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function setClubTimezoneForClub(clubShortName, timezone) {
  const { error } = await supabase.rpc("admin_club_owner_timezone_set", {
    p_club_short_name: clubShortName,
    p_timezone: timezone,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function loadOnboardingAvailabilityContext() {
  const { data, error } = await supabase.rpc("owner_onboarding_availability_context");
  if (error) throw error;
  return data;
}

export async function saveOnboardingWeeklyAvailability(slots) {
  const { error } = await supabase.rpc("owner_onboarding_availability_save_weekly", {
    p_slots: slots,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function setOnboardingTimezone(timezone) {
  const { error } = await supabase.rpc("owner_onboarding_timezone_set", {
    p_timezone: timezone,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function proposeKickoff(fixtureId, kickoffAt, kickoffAt2 = null, kickoffAt3 = null) {
  let first = kickoffAt;
  let second = kickoffAt2;
  let third = kickoffAt3;
  if (Array.isArray(kickoffAt)) {
    first = kickoffAt[0] || null;
    second = kickoffAt[1] || null;
    third = kickoffAt[2] || null;
  }
  const args = {
    p_fixture_id: fixtureId,
    p_kickoff_at: first,
  };
  if (second) args.p_kickoff_at_2 = second;
  if (third) args.p_kickoff_at_3 = third;
  const { data, error } = await supabase.rpc("fixture_schedule_propose", args);
  if (error) return { ok: false, msg: error.message };
  return { ok: true, proposalId: data };
}

export async function acceptProposal(proposalId, choice = 1) {
  const picked = Number(choice) || 1;
  const { data, error } = await supabase.rpc(
    picked === 1 ? "fixture_schedule_accept" : "fixture_schedule_accept_choice",
    picked === 1
      ? { p_proposal_id: proposalId }
      : { p_proposal_id: proposalId, p_choice: picked }
  );
  if (error) {
    const raw = error.message || "Could not accept proposal";
    if (/already passed/i.test(raw)) {
      return {
        ok: false,
        msg: "That kick-off has already passed, so it cannot be accepted. Press Counter / schedule and send a new time.",
      };
    }
    return { ok: false, msg: raw };
  }
  if (data && data.ok === false) {
    const softCodes = new Set([
      "already_accepted",
      "already_agreed",
      "superseded",
      "withdrawn",
      "not_pending",
      "holiday_blocks_ko",
    ]);
    const passed = data.code === "kickoff_passed";
    const holiday = data.code === "holiday_blocks_ko";
    return {
      ok: false,
      msg: passed
        ? "That kick-off has already passed, so it cannot be accepted. Press Counter / schedule and send a new time."
        : holiday
          ? data.message ||
            "That kick-off falls on a club holiday. Pick another time — this match must rearrange."
          : data.message || "Could not accept proposal",
      soft: softCodes.has(data.code),
    };
  }
  return { ok: true };
}

export async function checkInToFixture(fixtureId) {
  const { data, error } = await supabase.rpc("fixture_check_in", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true, data };
}

export async function loadMatchdayCheckinReadiness(fixtureId) {
  const { data, error } = await supabase.rpc("club_matchday_checkin_ready", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message, data: null };
  return { ok: true, data };
}

export async function voluntaryRescheduleDrop(fixtureId) {
  const { error } = await supabase.rpc("fixture_voluntary_reschedule_drop", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function catchUpResetSchedule(fixtureId) {
  const { error } = await supabase.rpc("fixture_catch_up_reset_schedule", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

export async function emergencyDrop(fixtureId) {
  const { error } = await supabase.rpc("fixture_emergency_drop", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true };
}

/** Old Play Now → Bring KO forward (mutual override earlier kick-off). */
export async function requestMutualOverridePlayNow(fixtureId, kickoffAt = null) {
  const args = {
    p_fixture_id: fixtureId,
    p_kind: "play_now",
  };
  if (kickoffAt) args.p_kickoff_at = kickoffAt;
  const { data, error } = await supabase.rpc("fixture_mutual_override_request", args);
  if (error) return { ok: false, msg: error.message };
  return { ok: true, data };
}

/** New Play Now: bilateral ready session (20-min shared check-in window). */
export async function pressPlayNowReady(fixtureId) {
  const { data, error } = await supabase.rpc("fixture_play_now_press", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  if (data && data.ok === false) {
    return { ok: false, msg: data.message || "Could not press Play now" };
  }
  return { ok: true, data };
}

export async function resetPlayNowSession(fixtureId) {
  const { data, error } = await supabase.rpc("fixture_play_now_reset", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  if (data && data.ok === false) {
    return { ok: false, msg: data.message || "Could not reset Play now" };
  }
  return { ok: true, data };
}

/** One club files Already played with a video. Both are charged and Match Day unlocks. */
export async function pressAlreadyPlayed(fixtureId, videoUrl) {
  const { data, error } = await supabase.rpc("fixture_already_played_press", {
    p_fixture_id: fixtureId,
    p_video_url: videoUrl || null,
  });
  if (error) return { ok: false, msg: error.message };
  if (data && data.ok === false) {
    return { ok: false, msg: data.message || "Could not confirm Already played" };
  }
  return { ok: true, data };
}

/** Report the other club for not turning up. Video is required when the match was played. */
export async function filePlayReport(fixtureId, matchPlayed, videoUrl) {
  const { data, error } = await supabase.rpc("fixture_play_report_file", {
    p_fixture_id: fixtureId,
    p_match_played: !!matchPlayed,
    p_video_url: videoUrl || null,
  });
  if (error) return { ok: false, msg: error.message };
  if (data && data.ok === false) {
    return { ok: false, msg: data.message || "Could not file the report" };
  }
  return { ok: true, data };
}

export async function cancelAlreadyPlayed(fixtureId) {
  const { data, error } = await supabase.rpc("fixture_already_played_cancel", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  if (data && data.ok === false) {
    return { ok: false, msg: data.message || "Could not cancel" };
  }
  return { ok: true, data };
}

export async function requestMutualOverrideNewTime(fixtureId, kickoffAt) {
  const { data, error } = await supabase.rpc("fixture_mutual_override_request", {
    p_fixture_id: fixtureId,
    p_kind: "new_time",
    p_kickoff_at: kickoffAt,
  });
  if (error) return { ok: false, msg: error.message };
  return { ok: true, data };
}

export async function confirmMutualOverride(fixtureId) {
  const { data, error } = await supabase.rpc("fixture_mutual_override_confirm", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  if (data && data.ok === false) {
    const softCodes = new Set(["no_pending", "already_confirmed"]);
    return {
      ok: false,
      msg: data.message || "Could not confirm override",
      soft: softCodes.has(data.code),
    };
  }
  return { ok: true, msg: data?.message, applied: data?.applied };
}

export async function cancelMutualOverride(fixtureId) {
  const { data, error } = await supabase.rpc("fixture_mutual_override_cancel", {
    p_fixture_id: fixtureId,
  });
  if (error) return { ok: false, msg: error.message };
  if (data && data.ok === false) {
    return { ok: false, msg: data.message, soft: true };
  }
  return { ok: true, msg: data?.message };
}

/** Client mirror of server play window (after Phase 2). */
export function canPlayAgreedFixture(fixture) {
  if (!fixture || fixture.status !== "scheduled") return false;
  if (fixture.schedule_status !== "agreed" || !fixture.agreed_kickoff_at) return false;

  const kickoff = new Date(fixture.agreed_kickoff_at).getTime();
  const now = Date.now();
  const blockMs = SLOT_MINUTES * 60 * 1000;

  if (now < kickoff || now >= kickoff + blockMs) return false;
  if (!fixture.home_checked_in || !fixture.away_checked_in) return false;
  return true;
}

export function checkinStatusLabel(fixture) {
  if (fixture?.schedule_status !== "agreed" || !fixture?.agreed_kickoff_at) return null;
  const h = fixture.home_checked_in ? "✓" : "—";
  const a = fixture.away_checked_in ? "✓" : "—";
  return `Check-in: home ${h} · away ${a}`;
}

export function slotKey(isoDow, hour, minute) {
  return `${isoDow}:${hour}:${minute}`;
}

export function parseSlotKey(key) {
  const [isoDow, hour, minute] = key.split(":").map(Number);
  return { iso_dow: isoDow, hour, minute };
}

export function slotsFromKeys(keys) {
  return keys.map((k) => parseSlotKey(k));
}

/** Hours shown on the weekly grid (UK wall clock). */
export const GRID_HOURS = Array.from({ length: 18 }, (_, i) => 6 + i);

/**
 * True when my club faces a vacant or season-absent opponent (walkover path).
 * @param {object} fixture
 * @param {string} myClubShort
 * @param {ReturnType<typeof fixtureOwnerOccupancy>} [occ]
 */
export function fixtureOpponentIsInactive(fixture, myClubShort, occ = null) {
  if (!fixture || !myClubShort) return false;
  const occupancy =
    occ ||
    fixtureOwnerOccupancy(
      fixture.home_club_short_name,
      fixture.away_club_short_name
    );
  const me = String(myClubShort).toUpperCase();
  const home = String(fixture.home_club_short_name || "").toUpperCase();
  const away = String(fixture.away_club_short_name || "").toUpperCase();
  if (home === me) {
    return !occupancy.awayOwned || occupancy.awayAbsent;
  }
  if (away === me) {
    return !occupancy.homeOwned || occupancy.homeAbsent;
  }
  return false;
}

function escapeKoAttr(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

/**
 * Kick-off column note when one side is vacant / season-absent.
 * Owned club is awarded 3–0 at month end — not necessarily the home side.
 */
export function vacantOpponentKickoffNoteHtml({
  forOwnedClub = false,
  catchUp = false,
  seasonAbsent = false,
} = {}) {
  const prefix = catchUp ? catchUpKickoffPrefix() : "";
  const why = seasonAbsent ? "season absence" : "no owner (vacant)";
  if (forOwnedClub) {
    const title = escapeKoAttr(
      `Opponent has ${why}. You are awarded 3–0 at GPSL month end — no need to arrange kick-off. If they pick up a new owner before the month ends, match arrangement still does not apply until the following month.`
    );
    return (
      `<span class="ko-status ko-status--vacant" title="${title}">` +
      `${prefix}Vacant / inactive opponent · 3–0 walkover at month end` +
      `</span>` +
      `<span class="ko-status-detail">No arrange needed. New owner mid-month → arrangement from next month only.</span>`
    );
  }
  const title = escapeKoAttr(
    `One club has ${why}. The owned club is awarded 3–0 at GPSL month end. No match arrangement is required.`
  );
  return (
    `<span class="ko-status ko-status--vacant" title="${title}">` +
    `${prefix}Vacant / inactive opponent · walkover at month end (3–0 to owned club)` +
    `</span>`
  );
}

export function scheduleActionLabel(fixture, myClubShort) {
  if (!fixture || !myClubShort) return null;
  if (fixture.status !== "scheduled") return null;

  // Vacant / season-absent opponent — no propose / reply loop
  if (fixtureOpponentIsInactive(fixture, myClubShort)) {
    const catchUpEarly = isCatchUpFixture(fixture);
    return {
      label: catchUpEarly
        ? "Catch-up / replay · walkover (no arrange)"
        : "Walkover — no arrange needed",
      href: scheduleUrl(fixture.id),
      muted: true,
      vacantWalkover: true,
    };
  }

  const catchUp = isCatchUpFixture(fixture);
  const newOwnerGrace = fixtureNewOwnerArrangeGrace(fixture);
  // Mid-month takeover: arrangement deferred until the following GPSL month
  if (
    newOwnerGrace &&
    fixture.schedule_status !== "agreed" &&
    !fixture.agreed_kickoff_at
  ) {
    return {
      label: catchUp
        ? `Catch-up / replay · grace — arrange from ${newOwnerGrace.arrangeFromLabel}`
        : `Grace period — arrange from ${newOwnerGrace.arrangeFromLabel}`,
      href: scheduleUrl(fixture.id),
      muted: true,
      newOwnerGrace: true,
    };
  }

  if (fixture.schedule_status === "agreed" && fixture.agreed_kickoff_at) {
    const kickoff = new Date(fixture.agreed_kickoff_at).getTime();
    const stale = Number.isFinite(kickoff) && kickoff < Date.now();
    if (catchUp && stale) {
      return {
        label: "Catch-up / replay · re-schedule",
        href: scheduleUrl(fixture.id),
      };
    }
    return {
      label: "Schedule",
      href: scheduleUrl(fixture.id),
      muted: true,
    };
  }
  const me = (myClubShort || "").toUpperCase();
  const isHome = (fixture.home_club_short_name || "").toUpperCase() === me;
  const isAway = (fixture.away_club_short_name || "").toUpperCase() === me;

  if (fixture.schedule_status === "unscheduled" && isHome) {
    return {
      label: catchUp
        ? "Catch-up / replay · propose kick-off"
        : "Propose kick-off",
      href: scheduleUrl(fixture.id),
    };
  }
  if (fixture.schedule_status === "unscheduled" && isAway) {
    return {
      label: catchUp
        ? "Catch-up / replay · waiting for home"
        : "Waiting for home",
      href: scheduleUrl(fixture.id),
      muted: true,
    };
  }

  if (
    fixture.schedule_status === "negotiating" &&
    fixture.schedule_pending_proposal_id
  ) {
    const myTurn = isMyScheduleResponseTurn(fixture, myClubShort);
    if (myTurn) {
      return {
        label: catchUp
          ? "Catch-up / replay · reply to proposal"
          : "Reply to proposal",
        href: scheduleUrl(fixture.id),
      };
    }
    return {
      label: catchUp
        ? "Catch-up / replay · waiting on opponent"
        : "Waiting on opponent",
      href: scheduleUrl(fixture.id),
      muted: true,
    };
  }

  if (fixture.schedule_status === "negotiating" && isHome) {
    return {
      label: catchUp ? "Catch-up / replay · schedule" : "Schedule",
      href: scheduleUrl(fixture.id),
    };
  }

  return {
    label: catchUp ? "Catch-up / replay · schedule" : "Schedule",
    href: scheduleUrl(fixture.id),
  };
}

/**
 * Club that has to accept or counter the open proposal.
 * Prefers schedule_response_required_club; falls back to proposal counts.
 * Returns the club's display name when the fixture has it.
 */
export function scheduleReplyOwedBy(fixture) {
  if (!fixture) return "";
  let short = String(fixture.schedule_response_required_club || "").trim();
  if (!short) {
    const homeCount = Number(fixture.schedule_home_proposal_count) || 0;
    const awayCount = Number(fixture.schedule_away_proposal_count) || 0;
    if (homeCount === 0 && awayCount === 0) return "";
    short = homeCount > awayCount
      ? fixture.away_club_short_name
      : fixture.home_club_short_name;
  }
  const key = String(short || "").trim().toUpperCase();
  if (!key) return "";
  if (key === String(fixture.home_club_short_name || "").trim().toUpperCase()) {
    return fixture.home_club_name || fixture.home_club_short_name || short;
  }
  if (key === String(fixture.away_club_short_name || "").trim().toUpperCase()) {
    return fixture.away_club_name || fixture.away_club_short_name || short;
  }
  return short;
}

/**
 * Whose turn is it to accept / counter-propose?
 * Prefers schedule_response_required_club; falls back to proposal counts.
 */
export function isMyScheduleResponseTurn(fixture, myClubShort) {
  if (!fixture || !myClubShort) return false;
  const me = (myClubShort || "").toUpperCase();
  const required = (fixture.schedule_response_required_club || "").toUpperCase();
  if (required) return required === me;

  const isHome = (fixture.home_club_short_name || "").toUpperCase() === me;
  const isAway = (fixture.away_club_short_name || "").toUpperCase() === me;
  if (!isHome && !isAway) return false;

  const homeCount = Number(fixture.schedule_home_proposal_count) || 0;
  const awayCount = Number(fixture.schedule_away_proposal_count) || 0;
  // Home proposes first: if home has more proposals than away, away must respond.
  if (isHome) return homeCount <= awayCount;
  return homeCount > awayCount;
}
