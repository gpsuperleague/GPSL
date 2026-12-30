/**
 * My Calendar — real-world month view for owners (V1).
 * Agreed KOs · pending schedule proposals (ghost) · Club Wire cutoffs ·
 * GPSL unlock/lock · availability wash · special/planned auctions ·
 * transfer window guide + live status · match video upload deadlines
 * (+24h extension only after miss) · result deadlines for the club that
 * still has to enter · owner holidays.
 */
import { supabase, initGlobal, getAuthUserFast } from "./global.js";
import { GPSL_MONTH_LABELS, CUP_LABELS, DIVISION_LABELS } from "./competition.js";
import {
  loadSeasonCalendarMonths,
  formatUkDateTime,
} from "./competition_calendar.js?v=20261220-break-april";
import {
  loadAvailabilityContext,
  UK_TZ,
  enrichDisciplineDelayedFlags,
} from "./match_scheduling.js?v=20261210-delay-skip";
import {
  loadClubsMap,
  fullClubName,
  displayClubName,
  ownerTagForClub,
} from "./clubs_lookup.js";
import { loadUpcomingSpecialAuctions } from "./special_auction_upcoming.js";
import {
  loadOwnerHolidays,
  formatUkDateRange,
} from "./owner_holidays.js";
import {
  downloadIcs,
  buildVEvent,
  fixtureKickoffEvent,
  fixtureKickoffFilename,
} from "./calendar_ics.js";

const CAL_MARKER_MS = 15 * 60 * 1000;
const CAL_AUCTION_OPEN_MS = 60 * 60 * 1000;

/** Attach .ics fields for day-panel “Add to calendar”. */
function withCal(ev, startAt, opts = {}) {
  if (!startAt || !ev) return ev;
  const t = new Date(startAt).getTime();
  if (!Number.isFinite(t)) return ev;
  return {
    ...ev,
    startAt,
    canAddToCalendar: true,
    calEndAt: opts.endAt || null,
    calDurationMs: opts.durationMs ?? null,
    calUid: opts.uid || `gpsl-oc-${String(ev.key || "event").replace(/[^a-zA-Z0-9:_-]+/g, "-")}@gpsl`,
  };
}

function absoluteHref(href) {
  if (!href) return "";
  try {
    return new URL(href, window.location.href).href;
  } catch {
    return href;
  }
}

function safeIcsFilename(label) {
  const safe = String(label || "gpsl-event")
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${safe || "gpsl-event"}.ics`;
}

const UK = UK_TZ || "Europe/London";
const DOW_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const AUCTION_TYPE_LABELS = {
  snap: "Snap auction",
  blind_gauntlet: "Blind Gauntlet",
  lowest_unique: "Lowest unique bid",
};

const PLANNED_AUCTION_KINDS = new Set([
  "player_draft",
  "limited_draft",
  "manager_draft",
  "club_auction",
]);

const PLANNED_DEFAULT_LINK = {
  player_draft: { href: "draftauction.html", label: "Draft auction →" },
  limited_draft: { href: "draftauction.html", label: "Limited draft →" },
  manager_draft: { href: "manager_draftauction.html", label: "Manager draft →" },
  club_auction: { href: "club_auction.html", label: "Club auction →" },
};

const PLANNED_CHIP = {
  player_draft: "Draft",
  limited_draft: "Ltd draft",
  manager_draft: "Mgr draft",
  club_auction: "Club auc.",
};

let viewYear;
let viewMonth; // 1–12
let ownerTz = UK;
let weeklySlots = [];
let fixtures = [];
/** Pending schedule proposals involving my club (inbound + outbound). */
let pendingProposals = [];
let cutoffs = [];
let seasonMonths = [];
let specialAuctions = [];
let plannedEvents = [];
/** @type {object|null} */
let marketSettings = null;
/** First video-due deadlines computed for played fixtures still missing a video. */
let videoDeadlines = [];
let videoGraceHours = 72;
/** Result deadlines for this club only, when its side is still not in. */
let resultDeadlines = [];
const RESULT_RECOVER_HOURS = 24;
/** @type {object[]} */
let ownerHolidays = [];
/** @type {object[]} */
let seasonBreaks = [];
/** @type {Set<string>} owner-local ymd values covered by a seasonal break */
let breakYmds = new Set();
/** @type {Set<string>} owner-local ymd values covered by a holiday */
let holidayYmds = new Set();
let selectedYmd = null;
/** @type {string|null} event key to highlight/scroll in the day panel */
let focusEventKey = null;
let myClub = { short: null, name: null };

function pad2(n) {
  return String(n).padStart(2, "0");
}

function ymd(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showError(msg) {
  const el = document.getElementById("ocError");
  if (!el) return;
  if (!msg) {
    el.style.display = "none";
    el.textContent = "";
    return;
  }
  el.style.display = "block";
  el.textContent = msg;
}

/** Civil YYYY-MM-DD for an Instant in a timezone. */
function ymdInTz(isoOrDate, timeZone) {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** ISO weekday 1=Mon … 7=Sun for a civil ymd (noon UTC probe). */
function isoDowForYmd(ymdStr, timeZone) {
  const probe = new Date(`${ymdStr}T12:00:00Z`);
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
  }).format(probe);
  const map = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return map[wd] || 1;
}

function todayYmd(timeZone) {
  return ymdInTz(new Date(), timeZone);
}

function monthLabel(year, month) {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function timeInTz(iso, timeZone) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** HH:MM in owner TZ for compact chips. */
function hhmmInTz(iso, timeZone) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function truncateChip(text, max = 14) {
  const s = String(text || "").trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

function nameFromLoadedFixtures(short) {
  const upper = String(short || "")
    .trim()
    .toUpperCase();
  if (!upper) return null;
  const pools = [
    ...(fixtures || []),
    ...((pendingProposals || []).map((p) => p.fixture).filter(Boolean)),
  ];
  for (const f of pools) {
    const h = (f.home_club_short_name || "").trim().toUpperCase();
    const a = (f.away_club_short_name || "").trim().toUpperCase();
    if (h === upper && f.home_club_name) return String(f.home_club_name).trim();
    if (a === upper && f.away_club_name) return String(f.away_club_name).trim();
  }
  return null;
}

function clubFull(short, fallbackName) {
  const s = String(short || "").trim();
  const fb = String(fallbackName || "").trim();
  if (!s) return fb || "?";
  const fromMap = fullClubName(s);
  if (fromMap && fromMap !== s && fromMap !== s.toUpperCase()) return fromMap;
  const fromFix = nameFromLoadedFixtures(s);
  if (fromFix) return fromFix;
  const displayed = displayClubName(s);
  if (displayed && displayed !== s && displayed !== s.toUpperCase()) return displayed;
  if (fb && fb.length > 3 && fb.toUpperCase() !== s.toUpperCase()) return fb;
  return fromMap || displayed || fb || s;
}

/** Expand Club Wire short codes in titles/details to full club names. */
function expandShortsInLabel(text) {
  return String(text || "")
    .replace(/\bvs\s+([A-Za-z0-9]{2,6})\b/gi, (_, code) => `vs ${clubFull(code, null)}`)
    .replace(
      /\b(@|against)\s+([A-Za-z0-9]{2,6})\b/gi,
      (_, prep, code) => `${appCalendarCopy() ? "vs" : prep} ${clubFull(code, null)}`
    );
}

function oppShortForMe(f) {
  const me = (myClub.short || "").toUpperCase();
  const home = (f.home_club_short_name || "").trim().toUpperCase();
  const away = (f.away_club_short_name || "").trim().toUpperCase();
  if (me && home === me) return f.away_club_short_name;
  if (me && away === me) return f.home_club_short_name;
  return null;
}

function appCalendarCopy() {
  return document.body?.dataset?.gpslAppCopy === "1";
}

function clubCode(value) {
  const code = String(value || "").trim().toUpperCase();
  return code || "?";
}

function fixtureChipText(f) {
  if (appCalendarCopy()) {
    const home = clubFull(f.home_club_short_name, f.home_club_name);
    const away = clubFull(f.away_club_short_name, f.away_club_name);
    const opp = oppShortForMe(f);
    if (opp) {
      const me = (myClub.short || "").toUpperCase();
      const homeKey = (f.home_club_short_name || "").trim().toUpperCase();
      return me && homeKey === me ? `vs ${away}` : `vs ${home}`;
    }
    return `${home} vs ${away}`;
  }
  const home = clubFull(f.home_club_short_name, f.home_club_name);
  const away = clubFull(f.away_club_short_name, f.away_club_name);
  const me = (myClub.short || "").toUpperCase();
  const homeKey = (f.home_club_short_name || "").trim().toUpperCase();
  const awayKey = (f.away_club_short_name || "").trim().toUpperCase();
  if (me && homeKey === me) return `vs ${away}`;
  if (me && awayKey === me) return `@ ${home}`;
  return `${home} vs ${away}`;
}

function fixtureOppOwnerLine(f) {
  if (appCalendarCopy()) return "";
  const opp = oppShortForMe(f);
  if (!opp) return "";
  const owner = ownerTagForClub(opp);
  return owner ? `Owner: ${owner}` : "Owner: Vacant";
}

function fixtureChipHover(f) {
  const ownerBit = fixtureOppOwnerLine(f);
  const base = fixtureTitle(f);
  return ownerBit ? `${base} · ${ownerBit}` : base;
}

function deadlineChipText(c) {
  const kind = String(c.kind || "");
  if (kind === "video_suspend") return "Video +24h";
  if (kind === "video") return "Video due";
  if (kind === "result_guide") return "Results due";
  if (kind === "result_void") return "Void";
  if (kind === "result_enter" || kind === "result_close" || kind === "result_month") return "Result";
  if (kind === "play_window") return "Last play";
  const t = String(c.title || c.kind || "Deadline");
  if (/reply/i.test(t)) return "Reply";
  if (/propose/i.test(t)) return "Propose";
  if (/check.?in/i.test(t)) return "Check-in";
  if (/video/i.test(t)) return "Video due";
  if (/month.?lock/i.test(t)) return "Month lock";
  if (/late/i.test(t)) return "Late fee";
  return truncateChip(t, 12);
}

function formatSlotRange(slotsForDow) {
  if (!slotsForDow.length) return "";
  const sorted = [...slotsForDow].sort(
    (a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute)
  );
  const ranges = [];
  let start = sorted[0];
  let prev = sorted[0];
  const toLabel = (s) => `${pad2(s.hour)}:${pad2(s.minute)}`;
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const prevEnd = prev.hour * 60 + prev.minute + 30;
    const curStart = cur.hour * 60 + cur.minute;
    if (curStart === prevEnd) {
      prev = cur;
      continue;
    }
    ranges.push(`${toLabel(start)}–${toLabel({ hour: Math.floor(prevEnd / 60), minute: prevEnd % 60 })}`);
    start = cur;
    prev = cur;
  }
  const endMins = prev.hour * 60 + prev.minute + 30;
  ranges.push(
    `${toLabel(start)}–${toLabel({ hour: Math.floor(endMins / 60), minute: endMins % 60 })}`
  );
  return ranges.join(", ");
}

function fixtureTitle(f) {
  if (appCalendarCopy()) {
    const home = clubFull(f.home_club_short_name, f.home_club_name);
    const away = clubFull(f.away_club_short_name, f.away_club_name);
    const opp = oppShortForMe(f);
    if (opp) {
      const me = (myClub.short || "").toUpperCase();
      const homeKey = (f.home_club_short_name || "").trim().toUpperCase();
      return me && homeKey === me ? `vs ${away}` : `vs ${home}`;
    }
    return `${home} vs ${away}`;
  }
  const home = clubFull(f.home_club_short_name, f.home_club_name);
  const away = clubFull(f.away_club_short_name, f.away_club_name);
  if (f.competition_type === "cup") {
    const cup = CUP_LABELS[f.cup_code] || f.cup_code || "Cup";
    return `${home} vs ${away} · ${cup}`;
  }
  const div = DIVISION_LABELS[f.division] || f.division || "League";
  const md = f.matchday != null ? ` MD${f.matchday}` : "";
  return `${home} vs ${away} · ${div}${md}`;
}

function fixtureHref(f) {
  if (f.status === "played") {
    return `matchday.html?fixture=${encodeURIComponent(String(f.id))}`;
  }
  if (f.schedule_status === "agreed" && f.agreed_kickoff_at) {
    return `matchday.html?fixture=${encodeURIComponent(String(f.id))}`;
  }
  return `fixture_schedule.html?fixture=${encodeURIComponent(String(f.id))}`;
}

function specialAuctionHref(a) {
  return a?.auction_type === "blind_gauntlet"
    ? `special_auction_gauntlet.html?id=${a.id}`
    : `special_auction.html?id=${encodeURIComponent(String(a.id))}`;
}

function eventKindLabel(kind) {
  if (kind === "match") return "MATCH";
  if (kind === "match_pending") return "PENDING";
  if (kind === "deadline") return "DEADLINE";
  if (kind === "gpsl") return "GPSL";
  if (kind === "auction") return "AUCTION";
  if (kind === "transfer") return "TRANSFER";
  if (kind === "video") return "VIDEO";
  if (kind === "video_ext") return "VIDEO +24h";
  if (kind === "holiday") return "HOLIDAY";
  if (kind === "break") return "BREAK";
  return String(kind || "EVENT").toUpperCase();
}

/** Inclusive owner-TZ calendar days for a holiday (ends_at exclusive). */
function holidayYmdList(h, timeZone) {
  const start = ymdInTz(h.starts_at, timeZone);
  if (!start) return [];
  const endEx = new Date(h.ends_at);
  if (Number.isNaN(endEx.getTime())) return [start];
  const lastInclusive = new Date(endEx.getTime() - 1);
  const end = ymdInTz(lastInclusive, timeZone) || start;
  const out = [];
  let [y, m, d] = start.split("-").map(Number);
  const [ey, em, ed] = end.split("-").map(Number);
  for (let guard = 0; guard < 60; guard++) {
    const cur = ymd(y, m, d);
    out.push(cur);
    if (y === ey && m === em && d === ed) break;
    const dt = new Date(Date.UTC(y, m - 1, d + 1));
    y = dt.getUTCFullYear();
    m = dt.getUTCMonth() + 1;
    d = dt.getUTCDate();
  }
  return out;
}

function holidayEventFromRow(h) {
  const range = formatUkDateRange(h.starts_at, h.ends_at);
  const days = Number(h.day_count) || holidayYmdList(h, ownerTz).length || 1;
  let status = "Booked";
  if (h.needs_supporter) status = "Paused — needs Supporter for extra days";
  else if (h.is_active) status = "On holiday now";
  else if (h.is_upcoming) status = "Upcoming";
  else if (h.is_ended) status = "Ended";
  else if (h.is_effective === false) status = "Not counting toward fines (inactive)";
  return withCal(
    {
      key: `holiday:${h.id}`,
      kind: "holiday",
      sort: new Date(h.starts_at).getTime(),
      title: `Owner holiday · ${days} day${days === 1 ? "" : "s"}`,
      detail: `${range} · ${status}`,
      href: "owner_details.html",
      hrefLabel: "Manage holidays →",
      chip: h.is_active ? "On holiday" : "Holiday",
      chipTitle: `Owner holiday ${range}`,
    },
    h.starts_at,
    {
      endAt: h.ends_at || null,
      uid: `gpsl-owner-holiday-${h.id}@gpsl`,
    }
  );
}

function rebuildHolidayYmds() {
  const set = new Set();
  for (const h of ownerHolidays || []) {
    if (h.is_ended && !h.is_active) {
      // Still show past holidays lightly on the calendar for this season
    }
    for (const day of holidayYmdList(h, ownerTz || UK)) set.add(day);
  }
  holidayYmds = set;
}

function rebuildBreakYmds() {
  const set = new Set();
  for (const br of seasonBreaks || []) {
    for (const day of holidayYmdList(br, ownerTz || UK)) set.add(day);
  }
  breakYmds = set;
}

function pushVideoCutoffEvent(push, c, kind) {
  if (!c?.at) return;
  const day = ymdInTz(c.at, ownerTz);
  const hhmm = hhmmInTz(c.at, ownerTz);
  const sort = new Date(c.at).getTime();
  const isExt = kind === "video_ext";
  const title = expandShortsInLabel(
    c.title || (isExt ? "Video upload — 24h extension" : "Upload match video")
  );
  const oppMatch = /\bvs\s+(.+)$/i.exec(title);
  const oppLabel = oppMatch ? oppMatch[1].trim() : "";
  const chipCore = c.chip
    ? null
    : isExt
      ? oppLabel
        ? `+24h ${oppLabel}`
        : "Video +24h"
      : oppLabel
        ? `Video ${oppLabel}`
        : /\bvideos due\b/i.test(title)
          ? "Videos due"
          : "Video due";
  const chipText = c.chip || `${hhmm} ${chipCore}`;
  push(
    day,
    withCal(
      {
        key: `${kind}:${c.fixture_id || c.id || sort}`,
        kind,
        sort,
        title,
        detail: `${timeInTz(c.at, ownerTz)}${
          c.detail ? ` — ${expandShortsInLabel(c.detail)}` : ""
        }`,
        href:
          c.href ||
          (c.fixture_id ? `matchday.html?fixture=${c.fixture_id}` : "dashboard.html"),
        hrefLabel: c.fixture_id ? "Match Day →" : "Club Wire →",
        chip: chipText,
        chipTitle: isExt
          ? "24h point-suspend window — upload to clear the suspended point"
          : "Match video upload deadline (month lock + grace)",
      },
      c.at,
      {
        durationMs: CAL_MARKER_MS,
        uid: `gpsl-video-${kind}-${c.fixture_id || sort}@gpsl`,
      }
    )
  );
}

/** Build event list keyed by owner-local ymd. */
function buildEventsByDay() {
  /** @type {Map<string, object[]>} */
  const map = new Map();
  const push = (day, ev) => {
    if (!day) return;
    if (!map.has(day)) map.set(day, []);
    map.get(day).push(ev);
  };
  /** Dedupe auction-like starts that land on the same minute. */
  const seenAuctionStarts = new Set();
  const claimAuctionStart = (iso) => {
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return true;
    const bucket = Math.round(t / 60_000);
    if (seenAuctionStarts.has(bucket)) return false;
    seenAuctionStarts.add(bucket);
    return true;
  };

  for (const f of fixtures) {
    if (!f.agreed_kickoff_at) continue;
    const day = ymdInTz(f.agreed_kickoff_at, ownerTz);
    const hhmm = hhmmInTz(f.agreed_kickoff_at, ownerTz);
    push(
      day,
      withCal(
        {
          key: `match:${f.id}`,
          kind: "match",
          sort: new Date(f.agreed_kickoff_at).getTime(),
          title: fixtureTitle(f),
          detail: `${timeInTz(f.agreed_kickoff_at, ownerTz)} · ${
            f.status === "played" ? "Played" : "Agreed kick-off"
          }`,
          href: fixtureHref(f),
          hrefLabel: f.status === "played" ? "Match Day →" : "Match Day / schedule →",
          chip: `${hhmm} ${fixtureChipText(f)}`,
          chipTitle: fixtureChipHover(f),
          ownerLine: fixtureOppOwnerLine(f),
          fixtureId: f.id,
        },
        f.agreed_kickoff_at,
        { uid: `gpsl-fixture-${f.id}@gpsl` }
      )
    );
  }

  const agreedFixtureIds = new Set(
    (fixtures || [])
      .filter((f) => f.agreed_kickoff_at)
      .map((f) => String(f.id))
  );
  for (const p of pendingProposals || []) {
    const f = p?.fixture;
    const ko = p?.kickoff_at;
    if (!f || !ko) continue;
    // Agreed KO already shown solid — don't double-paint a ghost for that fixture.
    if (agreedFixtureIds.has(String(f.id))) continue;
    const day = ymdInTz(ko, ownerTz);
    const hhmm = hhmmInTz(ko, ownerTz);
    const outbound = p.direction === "outbound";
    const dirLabel = outbound ? "You proposed" : "Opponent proposed";
    const chipArrow = outbound ? "→" : "←";
    push(
      day,
      withCal(
        {
          key: `match_pending:${p.id}`,
          kind: "match_pending",
          sort: new Date(ko).getTime(),
          title: fixtureTitle(f),
          detail: `${timeInTz(ko, ownerTz)} · Pending · ${dirLabel} (blocks overlapping slots)`,
          href: `fixture_schedule.html?fixture=${encodeURIComponent(String(f.id))}`,
          hrefLabel: "Open schedule →",
          chip: `${hhmm} ${chipArrow} ${fixtureChipText(f)}`,
          chipTitle: `${fixtureChipHover(f)} · Pending proposal (${dirLabel.toLowerCase()})`,
          ownerLine: fixtureOppOwnerLine(f),
          fixtureId: f.id,
          proposalId: p.id,
        },
        ko,
        {
          durationMs: CAL_MARKER_MS,
          uid: `gpsl-proposal-pending-${p.id}@gpsl`,
        }
      )
    );
  }

  /** Fixtures already in the 24h suspend window — extension only, not a second "due". */
  const videoExtFixtureIds = new Set();
  for (const c of cutoffs) {
    if (c?.kind === "video_suspend" && c.fixture_id != null) {
      videoExtFixtureIds.add(String(c.fixture_id));
    }
  }

  for (const c of cutoffs) {
    if (!c?.at) continue;
    if (c.kind === "video_suspend") {
      // Only visible after missing the first deadline (Club Wire sets pts_status=suspended).
      pushVideoCutoffEvent(push, c, "video_ext");
      continue;
    }
    if (c.kind === "video") {
      if (c.fixture_id != null && videoExtFixtureIds.has(String(c.fixture_id))) continue;
      pushVideoCutoffEvent(push, c, "video");
      continue;
    }
    const day = ymdInTz(c.at, ownerTz);
    const hhmm = hhmmInTz(c.at, ownerTz);
    const sort = new Date(c.at).getTime();
    const title = expandShortsInLabel(c.title || "Deadline");
    push(
      day,
      withCal(
        {
          key: `deadline:${sort}:${c.kind || c.title || ""}`,
          kind: "deadline",
          sort,
          title,
          detail: `${timeInTz(c.at, ownerTz)}${
            c.detail ? ` — ${expandShortsInLabel(c.detail)}` : ""
          }`,
          href: c.href || "dashboard.html",
          hrefLabel: "Open →",
          chip: `${hhmm} ${deadlineChipText({ ...c, title })}`,
        },
        c.at,
        {
          durationMs: CAL_MARKER_MS,
          uid: `gpsl-deadline-${c.kind || "x"}-${c.fixture_id || sort}@gpsl`,
        }
      )
    );
  }

  const videoDueSeen = new Set(
    cutoffs
      .filter((c) => c?.kind === "video" && c.fixture_id != null)
      .map((c) => String(c.fixture_id))
  );
  const videoMonthSeen = new Set(
    cutoffs
      .filter((c) => c?.kind === "video" && c.fixture_id == null)
      .map((c) => String(c.id || c.title || ""))
  );
  const resultSeen = new Set(
    cutoffs
      .filter((c) => String(c?.kind || "").startsWith("result_") && c.id)
      .map((c) => String(c.id))
  );
  for (const c of resultDeadlines) {
    if (!c?.at || resultSeen.has(String(c.id))) continue;
    resultSeen.add(String(c.id));
    const day = ymdInTz(c.at, ownerTz);
    const hhmm = hhmmInTz(c.at, ownerTz);
    const sort = new Date(c.at).getTime();
    const title = expandShortsInLabel(c.title || "Result deadline");
    push(
      day,
      withCal(
        {
          key: `deadline:${sort}:${c.kind || c.id}`,
          kind: "deadline",
          sort,
          title,
          detail: `${timeInTz(c.at, ownerTz)}${
            c.detail ? ` — ${expandShortsInLabel(c.detail)}` : ""
          }`,
          href: c.href || "matchday.html",
          hrefLabel: "Open →",
          chip: `${hhmm} ${deadlineChipText({ ...c, title })}`,
        },
        c.at,
        {
          durationMs: CAL_MARKER_MS,
          uid: `gpsl-deadline-${c.kind || "result"}-${c.fixture_id || sort}@gpsl`,
        }
      )
    );
  }

  for (const v of videoDeadlines) {
    if (!v?.at) continue;
    // Month-level markers use fixture_id null — still show them.
    if (v.fixture_id == null) {
      const mid = String(v.id || v.title || "");
      if (mid && videoMonthSeen.has(mid)) continue;
      if (mid) videoMonthSeen.add(mid);
      pushVideoCutoffEvent(push, v, "video");
      continue;
    }
    const fid = String(v.fixture_id);
    if (videoExtFixtureIds.has(fid) || videoDueSeen.has(fid)) continue;
    videoDueSeen.add(fid);
    pushVideoCutoffEvent(push, v, "video");
  }

  for (const h of ownerHolidays) {
    if (!h?.starts_at) continue;
    const days = holidayYmdList(h, ownerTz);
    if (!days.length) continue;
    const base = holidayEventFromRow(h);
    // Chip on the first day only; every day still gets a panel event.
    days.forEach((day, i) => {
      push(day, {
        ...base,
        sort: base.sort + i,
        hideChip: i > 0,
      });
    });
  }

  for (const m of seasonMonths) {
    const label =
      GPSL_MONTH_LABELS[m.gpsl_month] || m.gpsl_month_label || m.gpsl_month || "Month";
    const monthKey = String(m.gpsl_month || label || "").toLowerCase();
    if (m.unlock_at) {
      const day = ymdInTz(m.unlock_at, ownerTz);
      const hhmm = hhmmInTz(m.unlock_at, ownerTz);
      push(
        day,
        withCal(
          {
            key: `gpsl:unlock:${monthKey}`,
            kind: "gpsl",
            sort: new Date(m.unlock_at).getTime(),
            title: `GPSL ${label} unlocks`,
            detail: `${timeInTz(m.unlock_at, ownerTz)} · play month opens (UK lock cycle: ${formatUkDateTime(m.unlock_at)} UK)`,
            href: "season_calendar.html",
            hrefLabel: "Season Calendar →",
            chip: `${hhmm} Unlock`,
          },
          m.unlock_at,
          {
            durationMs: CAL_MARKER_MS,
            uid: `gpsl-month-${monthKey}-unlock@gpsl`,
          }
        )
      );

      if (monthKey === "pre_season" || monthKey === "june") {
        push(
          day,
          withCal(
            {
              key: `transfer:guide:open:${monthKey}`,
              kind: "transfer",
              sort: new Date(m.unlock_at).getTime() + 1,
              title:
                monthKey === "pre_season"
                  ? "Pre-season transfer window (guide)"
                  : "Summer transfer window opens (guide)",
              detail:
                "Season guide: transfers are normally open pre-season through August (and again in January). Live open/closed is admin-controlled — confirm on Transfer Centre.",
              href: "transfer_center.html",
              hrefLabel: "Transfer Centre →",
              chip: `${hhmm} Transfers`,
              chipTitle: "Transfer window (season guide)",
            },
            m.unlock_at,
            {
              durationMs: CAL_MARKER_MS,
              uid: `gpsl-transfer-guide-open-${monthKey}@gpsl`,
            }
          )
        );
      } else if (monthKey === "january") {
        push(
          day,
          withCal(
            {
              key: "transfer:guide:open:january",
              kind: "transfer",
              sort: new Date(m.unlock_at).getTime() + 1,
              title: "January transfer window opens (guide)",
              detail:
                "Season guide: January transfer window. Live open/closed is admin-controlled — confirm on Transfer Centre.",
              href: "transfer_center.html",
              hrefLabel: "Transfer Centre →",
              chip: `${hhmm} Transfers`,
              chipTitle: "January transfer window (season guide)",
            },
            m.unlock_at,
            {
              durationMs: CAL_MARKER_MS,
              uid: "gpsl-transfer-guide-open-january@gpsl",
            }
          )
        );
      } else if (monthKey === "september") {
        push(
          day,
          withCal(
            {
              key: "transfer:guide:close:summer",
              kind: "transfer",
              sort: new Date(m.unlock_at).getTime() + 1,
              title: "Summer transfer window ends (guide)",
              detail:
                "Season guide: summer window (Jun–Aug) is closed from September. Confirm live status on Transfer Centre.",
              href: "transfer_center.html",
              hrefLabel: "Transfer Centre →",
              chip: `${hhmm} TW ends`,
              chipTitle: "Summer transfer window ends (guide)",
            },
            m.unlock_at,
            {
              durationMs: CAL_MARKER_MS,
              uid: "gpsl-transfer-guide-close-summer@gpsl",
            }
          )
        );
      } else if (monthKey === "february") {
        push(
          day,
          withCal(
            {
              key: "transfer:guide:close:january",
              kind: "transfer",
              sort: new Date(m.unlock_at).getTime() + 1,
              title: "January transfer window ends (guide)",
              detail:
                "Season guide: January window is closed from February. Confirm live status on Transfer Centre.",
              href: "transfer_center.html",
              hrefLabel: "Transfer Centre →",
              chip: `${hhmm} TW ends`,
              chipTitle: "January transfer window ends (guide)",
            },
            m.unlock_at,
            {
              durationMs: CAL_MARKER_MS,
              uid: "gpsl-transfer-guide-close-january@gpsl",
            }
          )
        );
      }
    }
    if (m.lock_at) {
      const day = ymdInTz(m.lock_at, ownerTz);
      const hhmm = hhmmInTz(m.lock_at, ownerTz);
      push(
        day,
        withCal(
          {
            key: `gpsl:lock:${monthKey}`,
            kind: "gpsl",
            sort: new Date(m.lock_at).getTime(),
            title: `GPSL ${label} locks`,
            detail: `${timeInTz(m.lock_at, ownerTz)} · month end / fines window (${formatUkDateTime(m.lock_at)} UK)`,
            href: "fixtures.html",
            hrefLabel: "Fixtures →",
            chip: `${hhmm} Lock`,
          },
          m.lock_at,
          {
            durationMs: CAL_MARKER_MS,
            uid: `gpsl-month-${monthKey}-lock@gpsl`,
          }
        )
      );
    }
  }

  for (const br of seasonBreaks) {
    if (!br?.starts_at || !br?.ends_at) continue;
    const days = holidayYmdList(br, ownerTz);
    if (!days.length) continue;
    const playKey = String(br.play_gpsl_month || "").toLowerCase();
    const play = GPSL_MONTH_LABELS[playKey] || "the next month";
    const weeks = Number(br.weeks) === 1 ? "One week" : "Two weeks";
    const range = `${formatUkDateTime(br.starts_at)} UK until ${formatUkDateTime(br.ends_at)} UK`;
    const span = withCal(
      {
        key: `break:${br.id}`,
        kind: "break",
        sort: new Date(br.starts_at).getTime() - 1,
        title: "Seasonal break",
        detail: `${weeks} off the GPSL clock, ${range}. Matches can still be arranged and played. ${play} opens when the break ends.`,
        href: "season_calendar.html",
        hrefLabel: "Season Calendar →",
        chip: "Seasonal break",
        chipTitle: `Seasonal break ${range}`,
      },
      br.starts_at,
      {
        endAt: br.ends_at,
        uid: `gpsl-season-break-${br.id}@gpsl`,
      }
    );
    for (const day of days) push(day, span);
  }

  if (marketSettings?.transfer_window_open) {
    const today = todayYmd(ownerTz);
    push(today, {
      key: "transfer:live",
      kind: "transfer",
      sort: Date.now(),
      title: "Transfer window open (live)",
      detail: "The transfer window is open right now — list, bid, and manage offers.",
      href: "transfer_center.html",
      hrefLabel: "Transfer Centre →",
      chip: "Window open",
      chipTitle: "Transfer window is open live",
    });
  }

  for (const a of specialAuctions) {
    if (!a?.start_time) continue;
    const typeLabel = AUCTION_TYPE_LABELS[a.auction_type] || "Special auction";
    const title = a.title || typeLabel;
    const href = specialAuctionHref(a);
    if (claimAuctionStart(a.start_time)) {
      const day = ymdInTz(a.start_time, ownerTz);
      const hhmm = hhmmInTz(a.start_time, ownerTz);
      const live =
        a.status === "active" ||
        (new Date(a.start_time).getTime() <= Date.now() &&
          (!a.end_time || new Date(a.end_time).getTime() > Date.now()));
      push(
        day,
        withCal(
          {
            key: `auction:special:${a.id}`,
            kind: "auction",
            sort: new Date(a.start_time).getTime(),
            title: live ? `${title} — live` : title,
            detail: `${typeLabel} · ${timeInTz(a.start_time, ownerTz)}${
              a.auction_type === "snap"
                ? " · snap finish is secret"
                : a.end_time
                  ? ` → ${timeInTz(a.end_time, ownerTz)}`
                  : ""
            }`,
            href,
            hrefLabel: "Open auction →",
            chip: `${hhmm} ${a.auction_type === "blind_gauntlet" ? "Gauntlet" : "Special"}`,
            chipTitle: `${typeLabel}: ${title}`,
          },
          a.start_time,
          {
            durationMs: CAL_AUCTION_OPEN_MS,
            uid: `gpsl-auction-${a.id}-open@gpsl`,
          }
        )
      );
    }
    if (a.auction_type !== "snap" && a.end_time) {
      const day = ymdInTz(a.end_time, ownerTz);
      const hhmm = hhmmInTz(a.end_time, ownerTz);
      push(
        day,
        withCal(
          {
            key: `auction:special:end:${a.id}`,
            kind: "auction",
            sort: new Date(a.end_time).getTime(),
            title: `${title} ends`,
            detail: `${typeLabel} scheduled end · ${timeInTz(a.end_time, ownerTz)}`,
            href,
            hrefLabel: "Open auction →",
            chip: `${hhmm} Auc. end`,
            chipTitle: `${title} ends`,
          },
          a.end_time,
          {
            durationMs: CAL_MARKER_MS,
            uid: `gpsl-auction-${a.id}-end@gpsl`,
          }
        )
      );
    }
  }

  for (const ev of plannedEvents) {
    if (!ev?.starts_at || !PLANNED_AUCTION_KINDS.has(ev.kind)) continue;
    if (!claimAuctionStart(ev.starts_at)) continue;
    const day = ymdInTz(ev.starts_at, ownerTz);
    const hhmm = hhmmInTz(ev.starts_at, ownerTz);
    const link = ev.link_href
      ? { href: ev.link_href, label: "Open →" }
      : PLANNED_DEFAULT_LINK[ev.kind];
    const chipWord = PLANNED_CHIP[ev.kind] || "Auction";
    push(
      day,
      withCal(
        {
          key: `auction:planned:${ev.id}`,
          kind: "auction",
          sort: new Date(ev.starts_at).getTime(),
          title: ev.title || chipWord,
          detail: `${timeInTz(ev.starts_at, ownerTz)}${
            ev.ends_at ? ` → ${timeInTz(ev.ends_at, ownerTz)}` : ""
          }${ev.detail ? ` — ${ev.detail}` : ""}`,
          href: link?.href || "season_calendar.html",
          hrefLabel: link?.label || "Season Calendar →",
          chip: `${hhmm} ${chipWord}`,
          chipTitle: ev.title || chipWord,
        },
        ev.starts_at,
        {
          endAt: ev.ends_at || null,
          durationMs: ev.ends_at ? null : CAL_AUCTION_OPEN_MS,
          uid: `gpsl-planned-${ev.id}@gpsl`,
        }
      )
    );
  }

  const pushArmed = (enabled, startIso, key, title, href, chipWord) => {
    if (!enabled || !startIso) return;
    if (!claimAuctionStart(startIso)) return;
    const day = ymdInTz(startIso, ownerTz);
    const hhmm = hhmmInTz(startIso, ownerTz);
    push(
      day,
      withCal(
        {
          key,
          kind: "auction",
          sort: new Date(startIso).getTime(),
          title,
          detail: `${timeInTz(startIso, ownerTz)} · armed start time`,
          href,
          hrefLabel: "Open →",
          chip: `${hhmm} ${chipWord}`,
          chipTitle: title,
        },
        startIso,
        {
          durationMs: CAL_AUCTION_OPEN_MS,
          uid: `gpsl-${key}@gpsl`,
        }
      )
    );
  };
  const gs = marketSettings || {};
  pushArmed(
    gs.draft_auction_enabled,
    gs.draft_auction_start_time,
    "auction:armed:player",
    "Player draft auction",
    "draftauction.html",
    "Draft"
  );
  pushArmed(
    gs.manager_draft_auction_enabled,
    gs.manager_draft_auction_start_time,
    "auction:armed:manager",
    "Manager draft auction",
    "manager_draftauction.html",
    "Mgr draft"
  );
  pushArmed(
    gs.club_auction_enabled,
    gs.club_auction_start_time,
    "auction:armed:club",
    "Club auction",
    "club_auction.html",
    "Club auc."
  );

  for (const [, list] of map) {
    list.sort((a, b) => {
      const pri = (k) =>
        k === "break"
          ? -1
          : k === "video_ext"
            ? 0
            : k === "video"
              ? 1
              : k === "deadline"
                ? 2
                : 3;
      const d = pri(a.kind) - pri(b.kind);
      if (d) return d;
      return a.sort - b.sort;
    });
  }
  return map;
}

function availIsoDows() {
  const set = new Set();
  for (const s of weeklySlots) {
    const dow = Number(s.iso_dow);
    if (dow >= 1 && dow <= 7) set.add(dow);
  }
  return set;
}

function slotsForIsoDow(isoDow) {
  return weeklySlots.filter((s) => Number(s.iso_dow) === isoDow);
}

function gridCells(year, month) {
  const firstDow = isoDowForYmd(ymd(year, month, 1), ownerTz); // 1=Mon
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevDays = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;

  const cells = [];
  for (let i = firstDow - 1; i > 0; i--) {
    const day = prevDays - i + 1;
    cells.push({ ymd: ymd(prevYear, prevMonth, day), day, outside: true });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ ymd: ymd(year, month, d), day: d, outside: false });
  }
  let nextDay = 1;
  while (cells.length % 7 !== 0) {
    cells.push({
      ymd: ymd(nextYear, nextMonth, nextDay),
      day: nextDay,
      outside: true,
    });
    nextDay += 1;
  }
  return cells;
}

function ymKey(y, m) {
  return `${y}-${String(m).padStart(2, "0")}`;
}

/** Months offered in the dropdown (season span if known, else ±18 around view). */
function monthSelectBounds() {
  let minY = viewYear;
  let minM = viewMonth;
  let maxY = viewYear;
  let maxM = viewMonth;

  const bump = (y, m, delta) => {
    let mm = m + delta;
    let yy = y;
    while (mm < 1) {
      mm += 12;
      yy -= 1;
    }
    while (mm > 12) {
      mm -= 12;
      yy += 1;
    }
    return [yy, mm];
  };

  const considerIso = (iso) => {
    if (!iso) return;
    const day = ymdInTz(iso, ownerTz || UK);
    if (!day) return;
    const [y, m] = day.split("-").map(Number);
    if (!y || !m) return;
    if (y < minY || (y === minY && m < minM)) {
      minY = y;
      minM = m;
    }
    if (y > maxY || (y === maxY && m > maxM)) {
      maxY = y;
      maxM = m;
    }
  };

  for (const m of seasonMonths || []) {
    considerIso(m.unlock_at);
    considerIso(m.lock_at);
  }
  for (const f of fixtures || []) considerIso(f.agreed_kickoff_at);
  for (const c of cutoffs || []) considerIso(c?.at);
  for (const v of videoDeadlines || []) considerIso(v?.at);
  for (const c of resultDeadlines || []) considerIso(c?.at);
  for (const h of ownerHolidays || []) {
    considerIso(h.starts_at);
    considerIso(h.ends_at);
  }
  for (const a of specialAuctions || []) {
    considerIso(a.start_time);
    considerIso(a.end_time);
  }
  for (const ev of plannedEvents || []) {
    considerIso(ev.starts_at);
    considerIso(ev.ends_at);
  }
  const gs = marketSettings || {};
  considerIso(gs.draft_auction_start_time);
  considerIso(gs.manager_draft_auction_start_time);
  considerIso(gs.club_auction_start_time);

  // Always include a usable window around the current view / today.
  const today = todayYmd(ownerTz || UK);
  const [ty, tm] = (today || "").split("-").map(Number);
  if (ty && tm) {
    const [aY, aM] = bump(ty, tm, -6);
    const [bY, bM] = bump(ty, tm, 18);
    if (aY < minY || (aY === minY && aM < minM)) {
      minY = aY;
      minM = aM;
    }
    if (bY > maxY || (bY === maxY && bM > maxM)) {
      maxY = bY;
      maxM = bM;
    }
  }

  // Ensure current view is inside the list.
  if (viewYear < minY || (viewYear === minY && viewMonth < minM)) {
    minY = viewYear;
    minM = viewMonth;
  }
  if (viewYear > maxY || (viewYear === maxY && viewMonth > maxM)) {
    maxY = viewYear;
    maxM = viewMonth;
  }

  return { minY, minM, maxY, maxM };
}

function syncMonthSelect() {
  const sel = document.getElementById("ocMonthSelect");
  if (!sel) return;
  const { minY, minM, maxY, maxM } = monthSelectBounds();
  const current = ymKey(viewYear, viewMonth);
  const opts = [];
  let y = minY;
  let m = minM;
  while (y < maxY || (y === maxY && m <= maxM)) {
    opts.push(`<option value="${ymKey(y, m)}">${monthLabel(y, m)}</option>`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  sel.innerHTML = opts.join("");
  if (![...sel.options].some((o) => o.value === current)) {
    const extra = document.createElement("option");
    extra.value = current;
    extra.textContent = monthLabel(viewYear, viewMonth);
    sel.appendChild(extra);
  }
  sel.value = current;
}

function goToMonth(y, m) {
  if (!y || !m || m < 1 || m > 12) return;
  if (y === viewYear && m === viewMonth) return;
  viewYear = y;
  viewMonth = m;
  selectedYmd = null;
  focusEventKey = null;
  renderGrid();
  renderPanel();
}

function renderGrid() {
  const grid = document.getElementById("ocGrid");
  syncMonthSelect();
  if (!grid) return;

  const eventsByDay = buildEventsByDay();
  const availDows = availIsoDows();
  const today = todayYmd(ownerTz);
  const cells = gridCells(viewYear, viewMonth);

  grid.innerHTML = cells
    .map((c) => {
      const events = eventsByDay.get(c.ymd) || [];
      const dow = isoDowForYmd(c.ymd, ownerTz);
      const hasAvail = availDows.has(dow);
      const hasHoliday = holidayYmds.has(c.ymd);
      const hasBreak = breakYmds.has(c.ymd);
      const expanded = c.ymd === selectedYmd;
      const chipEvents = events.filter((ev) => !ev.hideChip || expanded);
      const shown = expanded ? chipEvents : chipEvents.slice(0, 2);
      const more = expanded ? 0 : Math.max(0, chipEvents.length - shown.length);
      const chipHtml = shown
        .map(
          (ev) =>
            `<span class="oc-chip oc-chip--${escapeHtml(ev.kind)}" data-ev-key="${escapeHtml(
              ev.key
            )}" title="${escapeHtml(ev.chipTitle || ev.title)}">${escapeHtml(
              ev.chip || ev.title
            )}</span>`
        )
        .join("");
      const overflowKey = more > 0 && chipEvents[2] ? chipEvents[2].key : "";
      const extra =
        more > 0
          ? `<span class="oc-more" data-ev-key="${escapeHtml(
              overflowKey
            )}">+${more} more</span>`
          : "";
      const cls = [
        "oc-day",
        c.outside ? "is-outside" : "",
        c.ymd === today ? "is-today" : "",
        expanded ? "is-selected" : "",
        expanded && chipEvents.length > 2 ? "is-expanded" : "",
        hasAvail ? "has-avail" : "",
        hasHoliday ? "has-holiday" : "",
        hasBreak ? "has-break" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `
        <div class="${cls}" data-ymd="${c.ymd}" role="button" tabindex="0" aria-label="${c.ymd}">
          <div class="oc-day-num">${c.day}</div>
          <div class="oc-chips">${chipHtml}${extra}</div>
        </div>`;
    })
    .join("");

  grid.querySelectorAll(".oc-day").forEach((cell) => {
    const activate = (e) => {
      const hit = e.target?.closest?.("[data-ev-key]");
      selectedYmd = cell.getAttribute("data-ymd");
      focusEventKey = hit?.getAttribute?.("data-ev-key") || null;
      renderGrid();
      renderPanel();
      zoomToFocusedEvent();
    };
    cell.addEventListener("click", activate);
    cell.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate(e);
      }
    });
  });
}

function zoomToFocusedEvent() {
  if (!focusEventKey) return;
  const panel = document.getElementById("ocPanel");
  const body = document.getElementById("ocPanelBody");
  if (!body) return;
  const esc =
    typeof CSS !== "undefined" && CSS.escape
      ? CSS.escape(focusEventKey)
      : focusEventKey.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const el = body.querySelector(`[data-ev-key="${esc}"]`);
  if (!el) return;
  panel?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  el.scrollIntoView({ behavior: "smooth", block: "nearest" });
  el.classList.remove("is-focus");
  // re-trigger animation
  void el.offsetWidth;
  el.classList.add("is-focus");
  window.setTimeout(() => el.classList.remove("is-focus"), 1600);
}

function renderPanel() {
  const title = document.getElementById("ocPanelTitle");
  const sub = document.getElementById("ocPanelSub");
  const body = document.getElementById("ocPanelBody");
  if (!body) return;

  if (!selectedYmd) {
    if (title) title.textContent = "Select a day";
    if (sub)
      sub.textContent = "Click a day for matches, deadlines, and availability.";
    body.innerHTML = `<p class="oc-empty">No day selected.</p>`;
    return;
  }

  const [y, m, d] = selectedYmd.split("-").map(Number);
  const dow = isoDowForYmd(selectedYmd, ownerTz);
  const dowName = DOW_SHORT[dow - 1] || "";
  if (title) title.textContent = `${dowName} ${d} ${monthLabel(y, m).split(" ")[0]}`;
  if (sub) sub.textContent = selectedYmd === todayYmd(ownerTz) ? "Today" : selectedYmd;

  const eventsByDay = buildEventsByDay();
  const events = eventsByDay.get(selectedYmd) || [];
  const daySlots = slotsForIsoDow(dow);
  const availLine = daySlots.length
    ? formatSlotRange(daySlots)
    : null;

  const parts = [];
  if (availLine) {
    parts.push(`
      <div class="oc-event" data-ev-key="avail">
        <span class="oc-event-kind oc-event-kind--avail">AVAILABILITY</span>
        <b>Usually free</b>
        <div class="detail">${escapeHtml(availLine)} (${escapeHtml(ownerTz)})</div>
        <a href="owner_details.html">Edit on Owner Details →</a>
      </div>`);
  } else {
    parts.push(`
      <div class="oc-event" data-ev-key="avail">
        <span class="oc-event-kind oc-event-kind--avail">AVAILABILITY</span>
        <b>No weekly slots this weekday</b>
        <div class="detail">Set availability so opponents can propose overlapping times.</div>
        <a href="owner_details.html">Set availability →</a>
      </div>`);
  }

  const calEvents = events.filter((ev) => ev?.canAddToCalendar && ev.startAt);

  if (!events.length) {
    parts.push(`<p class="oc-empty">No matches, deadlines, or GPSL locks on this day.</p>`);
  } else {
    for (const ev of events) {
      const focused = focusEventKey && ev.key === focusEventKey ? " is-focus" : "";
      const ghost = ev.kind === "match_pending" ? " is-pending-ghost" : "";
      parts.push(`
        <div class="oc-event${focused}${ghost}" data-ev-key="${escapeHtml(ev.key)}">
          <span class="oc-event-kind oc-event-kind--${escapeHtml(ev.kind)}">${escapeHtml(
            eventKindLabel(ev.kind)
          )}</span>
          <b>${escapeHtml(ev.title)}</b>
          <div class="detail">${escapeHtml(ev.detail)}</div>
          ${
            ev.ownerLine
              ? `<div class="detail">${escapeHtml(ev.ownerLine)}</div>`
              : ""
          }
          <div class="oc-event-actions">
          ${
            ev.href
              ? `<a href="${escapeHtml(ev.href)}">${escapeHtml(ev.hrefLabel || "Open →")}</a>`
              : ""
          }
          ${
            ev.canAddToCalendar && ev.startAt
              ? `<button type="button" class="oc-cal-btn" data-oc-cal-key="${escapeHtml(
                  String(ev.key)
                )}" title="Download .ics for your personal calendar">Add to calendar</button>`
              : ""
          }
          </div>
        </div>`);
    }
  }

  if (calEvents.length > 1) {
    parts.push(`
      <div class="oc-event oc-event--bulk-cal">
        <div class="oc-event-actions">
          <button type="button" class="oc-cal-btn" data-oc-cal-day="1" title="Download one .ics with every timed item on this day">
            Add all ${calEvents.length} to calendar
          </button>
        </div>
      </div>`);
  }

  body.innerHTML = parts.join("");
  body.querySelectorAll("[data-oc-cal-key]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const key = btn.getAttribute("data-oc-cal-key");
      const ev = events.find((row) => String(row.key) === String(key));
      if (ev) downloadPanelEventToCalendar(ev);
    });
  });
  body.querySelector("[data-oc-cal-day]")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    downloadDayEventsToCalendar(calEvents);
  });
}

function matchCalMeta(f) {
  const home = clubFull(f.home_club_short_name, f.home_club_name);
  const away = clubFull(f.away_club_short_name, f.away_club_name);
  const competitionLabel =
    f.competition_type === "cup"
      ? CUP_LABELS[f.cup_code] || f.cup_code || "Cup"
      : DIVISION_LABELS[f.division] || f.division || "League";
  return {
    home,
    away,
    competitionLabel,
    matchday: f.matchday,
    competition_type: f.competition_type,
  };
}

function veventFromPanelEvent(ev) {
  if (!ev?.startAt) return null;
  if (ev.kind === "match" && ev.fixtureId != null) {
    const f = fixtures.find((row) => String(row.id) === String(ev.fixtureId));
    if (!f?.agreed_kickoff_at) return null;
    const meta = matchCalMeta(f);
    return fixtureKickoffEvent({
      id: f.id,
      kickoffAt: f.agreed_kickoff_at,
      url: absoluteHref(fixtureHref(f)),
      ...meta,
    });
  }
  const url = absoluteHref(ev.href);
  const descParts = [ev.detail, ev.ownerLine, url ? `Open: ${url}` : ""]
    .filter(Boolean)
    .join("\n");
  return buildVEvent({
    uid: ev.calUid || `gpsl-oc-${ev.key}@gpsl`,
    title:
      ev.kind === "match_pending"
        ? `[Pending] ${ev.title || "GPSL"}`
        : ev.title || "GPSL",
    description: descParts,
    startAt: ev.startAt,
    endAt: ev.calEndAt || null,
    durationMs: ev.calDurationMs ?? CAL_MARKER_MS,
    url: url || undefined,
    location: "GPSL",
    status: ev.kind === "match_pending" ? "TENTATIVE" : undefined,
  });
}

function downloadPanelEventToCalendar(ev) {
  if (ev?.kind === "match" && ev.fixtureId != null) {
    const f = fixtures.find((row) => String(row.id) === String(ev.fixtureId));
    if (f?.agreed_kickoff_at) {
      const meta = matchCalMeta(f);
      const ve = fixtureKickoffEvent({
        id: f.id,
        kickoffAt: f.agreed_kickoff_at,
        url: absoluteHref(fixtureHref(f)),
        ...meta,
      });
      if (ve) {
        downloadIcs(fixtureKickoffFilename(meta), [ve]);
        return;
      }
    }
  }
  const ve = veventFromPanelEvent(ev);
  if (!ve) return;
  downloadIcs(safeIcsFilename(ev.title), [ve]);
}

function downloadDayEventsToCalendar(list) {
  const vevents = (list || []).map(veventFromPanelEvent).filter(Boolean);
  if (!vevents.length) return;
  const stamp = selectedYmd || "day";
  downloadIcs(`gpsl-my-calendar-${stamp}.ics`, vevents);
}

/** Every timed appointment currently loaded on My Calendar (deduped). */
function collectAllCalendarEvents() {
  const byDay = buildEventsByDay();
  const seen = new Set();
  const list = [];
  for (const events of byDay.values()) {
    for (const ev of events || []) {
      if (!ev?.canAddToCalendar || !ev.startAt) continue;
      const key = String(ev.key || "");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(ev);
    }
  }
  list.sort(
    (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()
  );
  return list;
}

function refreshAddAllCalButton() {
  const btn = document.getElementById("ocAddAllCal");
  if (!btn) return;
  const n = collectAllCalendarEvents().length;
  btn.disabled = n === 0;
  btn.textContent =
    n === 0 ? "Add all to calendar" : `Add all to calendar (${n})`;
  btn.title =
    n === 0
      ? "No timed appointments to export yet"
      : `Download one .ics with all ${n} timed appointments (agreed matches, pending proposals, deadlines, GPSL locks, auctions, video dues, holidays)`;
}

function downloadAllEventsToCalendar() {
  const list = collectAllCalendarEvents();
  const vevents = list.map(veventFromPanelEvent).filter(Boolean);
  if (!vevents.length) return;
  downloadIcs("gpsl-my-calendar-all.ics", vevents);
}

async function loadMyClub(user) {
  const { data: club } = await supabase
    .from("Clubs")
    .select("ShortName, Club")
    .eq("owner_id", user.id)
    .maybeSingle();
  myClub = { short: club?.ShortName || null, name: club?.Club || null };
}

async function loadMyFixtures() {
  if (!myClub.short) return [];
  const key = myClub.short.trim().toUpperCase();
  const { data, error } = await supabase
    .from("competition_fixtures_public")
    .select(
      "id, home_club_short_name, away_club_short_name, home_club_name, away_club_name, competition_type, cup_code, division, matchday, status, schedule_status, agreed_kickoff_at, gpsl_month"
    );
  if (error) {
    console.warn("owner_calendar fixtures:", error);
    return [];
  }
  return (data || []).filter(
    (f) =>
      f.agreed_kickoff_at &&
      ((f.home_club_short_name || "").trim().toUpperCase() === key ||
        (f.away_club_short_name || "").trim().toUpperCase() === key)
  );
}

/** Pending inbound/outbound proposals for my club (RLS scopes to my fixtures). */
async function loadMyPendingProposals() {
  const me = String(myClub.short || "")
    .trim()
    .toUpperCase();
  if (!me) return [];

  const { data: props, error } = await supabase
    .from("competition_fixture_schedule_proposal")
    .select(
      "id, fixture_id, proposed_by_club_short_name, kickoff_at, status, created_at"
    )
    .eq("status", "pending");
  if (error) {
    console.warn("owner_calendar pending proposals:", error);
    return [];
  }
  const list = (props || []).filter((p) => p?.kickoff_at && p?.fixture_id);
  if (!list.length) return [];

  const ids = [...new Set(list.map((p) => p.fixture_id))];
  const { data: fixRows, error: fixErr } = await supabase
    .from("competition_fixtures_public")
    .select(
      "id, home_club_short_name, away_club_short_name, home_club_name, away_club_name, competition_type, cup_code, division, matchday, status, schedule_status, agreed_kickoff_at, gpsl_month"
    )
    .in("id", ids);
  if (fixErr) {
    console.warn("owner_calendar proposal fixtures:", fixErr);
    return [];
  }
  const byId = new Map((fixRows || []).map((f) => [f.id, f]));

  return list
    .map((p) => {
      const f = byId.get(p.fixture_id);
      if (!f) return null;
      const h = (f.home_club_short_name || "").trim().toUpperCase();
      const a = (f.away_club_short_name || "").trim().toUpperCase();
      if (h !== me && a !== me) return null;
      const by = String(p.proposed_by_club_short_name || "")
        .trim()
        .toUpperCase();
      return {
        id: p.id,
        fixture_id: p.fixture_id,
        kickoff_at: p.kickoff_at,
        proposed_by_club_short_name: p.proposed_by_club_short_name,
        created_at: p.created_at,
        direction: by === me ? "outbound" : "inbound",
        fixture: f,
      };
    })
    .filter(Boolean);
}

async function filterDelayedDeadlineRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return list;
  const probe = list.map((r) => ({
    id: Number(r?.fixture_id ?? r?.id),
  }));
  const enriched = await enrichDisciplineDelayedFlags(supabase, probe);
  const delayed = new Set(
    enriched
      .filter((r) => r.discipline_delayed === true)
      .map((r) => Number(r.id))
  );
  if (!delayed.size) return list;
  return list.filter((r) => !delayed.has(Number(r?.fixture_id ?? r?.id)));
}

async function loadCutoffs() {
  const { data: personal, error: personalErr } = await supabase.rpc("owner_calendar_deadlines");
  if (!personalErr && personal?.ok && Array.isArray(personal.deadlines)) {
    return filterDelayedDeadlineRows(personal.deadlines);
  }
  if (personalErr) console.warn("owner_calendar_deadlines:", personalErr.message || personalErr);

  const { data, error } = await supabase.rpc("club_wire_cutoffs");
  if (error) {
    console.warn("club_wire_cutoffs:", error);
    return [];
  }
  return filterDelayedDeadlineRows(
    Array.isArray(data?.cutoffs) ? data.cutoffs : []
  );
}

async function resolveVideoGraceHours() {
  try {
    const { data, error } = await supabase.rpc("match_video_missing_fine_grace_hours");
    if (!error && Number.isFinite(Number(data)) && Number(data) > 0) {
      return Number(data);
    }
  } catch {
    /* default */
  }
  return 72;
}

/**
 * Video grace month: later of fixture GPSL month and month of play (kick-off).
 * Catch-up / holiday-delayed → month played in; early holiday keeps fixture month.
 * A match played in a 1 or 2 week break uses the month that opens when the break ends,
 * unless the fixture month is already later.
 */
function gpslMonthSort(monthKey) {
  const key = String(monthKey || "")
    .trim()
    .toLowerCase();
  if (!key || !Array.isArray(seasonMonths)) return null;
  for (const m of seasonMonths) {
    if (String(m.gpsl_month || "").trim().toLowerCase() !== key) continue;
    const sort = Number(m.sort_order);
    return Number.isFinite(sort) ? sort : null;
  }
  return null;
}

function breakPlayMonthAt(playMs) {
  if (!Number.isFinite(playMs)) return null;
  for (const br of seasonBreaks || []) {
    const weeks = Number(br.weeks);
    if (weeks !== 1 && weeks !== 2) continue;
    const start = new Date(br.starts_at).getTime();
    const end = new Date(br.ends_at).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (playMs < start || playMs >= end) continue;
    const month = String(br.play_gpsl_month || "")
      .trim()
      .toLowerCase();
    if (month) return month;
  }
  return null;
}

function videoDueMonthKey(fixture) {
  const fixMonth = String(fixture?.gpsl_month || "")
    .trim()
    .toLowerCase();
  const playAt = fixture?.agreed_kickoff_at || fixture?.kickoff_at || null;
  if (!playAt || !Array.isArray(seasonMonths) || !seasonMonths.length) {
    return fixMonth;
  }
  const t = new Date(playAt).getTime();
  if (!Number.isFinite(t)) return fixMonth;

  let playMonth = null;
  let playSort = -Infinity;
  let fixSort = -Infinity;
  for (const m of seasonMonths) {
    const key = String(m.gpsl_month || "")
      .trim()
      .toLowerCase();
    if (!key) continue;
    const sort = Number(m.sort_order);
    const order = Number.isFinite(sort) ? sort : 0;
    if (key === fixMonth) fixSort = order;
    const unlockMs = m.unlock_at ? new Date(m.unlock_at).getTime() : NaN;
    if (!Number.isFinite(unlockMs) || unlockMs > t) continue;
    if (order >= playSort) {
      playSort = order;
      playMonth = key;
    }
  }
  let dueMonth = fixMonth || playMonth;
  if (playMonth && Number.isFinite(playSort) && Number.isFinite(fixSort) && playSort > fixSort) {
    dueMonth = playMonth;
  }
  const breakMonth = breakPlayMonthAt(t);
  const breakSort = gpslMonthSort(breakMonth);
  const dueSort = gpslMonthSort(dueMonth);
  if (breakMonth && breakSort != null && (dueSort == null || breakSort > dueSort)) {
    return breakMonth;
  }
  return dueMonth;
}

/**
 * First video-upload deadlines for played fixtures still missing our side's video.
 * Due = play-month (or fixture month) lock + grace hours. Does NOT invent the
 * +24h extension — that only appears from Club Wire once a point is suspended.
 */
async function loadVideoDeadlines() {
  const me = String(myClub.short || "")
    .trim()
    .toUpperCase();
  if (!me) return [];

  videoGraceHours = await resolveVideoGraceHours();

  // Prefer club_fixtures_my_club (same source as Season Calendar / My Fixtures).
  let allMine = [];
  const { data: rpcRows, error: rpcErr } = await supabase.rpc(
    "club_fixtures_my_club"
  );
  if (rpcErr) {
    console.warn("owner_calendar video via club_fixtures_my_club:", rpcErr);
  } else {
    allMine = Array.isArray(rpcRows) ? rpcRows : [];
  }

  // Fallback if RPC missing / empty
  if (!allMine.length) {
    const { data: rows, error } = await supabase
      .from("competition_fixtures_public")
      .select(
        "id, home_club_short_name, away_club_short_name, home_club_name, away_club_name, status, gpsl_month, competition_type, agreed_kickoff_at, is_forfeit"
      )
      .limit(500);
    if (error) {
      console.warn("owner_calendar video fixtures:", error);
    } else {
      allMine = (rows || []).filter((f) => {
        const h = (f.home_club_short_name || "").trim().toUpperCase();
        const a = (f.away_club_short_name || "").trim().toUpperCase();
        return h === me || a === me;
      });
    }
  }

  const mine = allMine.filter(
    (f) => String(f.status || "").toLowerCase() === "played"
  );
  if (!allMine.length) return [];

  const ids = mine.map((f) => f.id).filter(Boolean);
  let vids = [];
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const { data: vidRows, error: vidErr } = await supabase
      .from("fixture_match_videos")
      .select("fixture_id, side")
      .in("fixture_id", chunk);
    if (vidErr) {
      console.warn("owner_calendar fixture_match_videos:", vidErr);
      // Don't abort — treat as no uploads yet so dues still appear.
      break;
    }
    vids = vids.concat(vidRows || []);
  }

  const hasVideo = new Set();
  for (const v of vids) {
    const side = String(v.side || "")
      .trim()
      .toLowerCase();
    if (side) hasVideo.add(`${v.fixture_id}:${side}`);
  }

  const lockByMonth = new Map();
  for (const m of seasonMonths || []) {
    const key = String(m.gpsl_month || "")
      .trim()
      .toLowerCase();
    if (key && m.lock_at) lockByMonth.set(key, m.lock_at);
  }

  const now = Date.now();
  const out = [];
  const monthMarkerDone = new Set();
  let missingCount = 0;
  const videoExemptClubs = await loadVideoExemptClubs();

  const pushMonthMarker = (monthKey, lockAt, dueIso) => {
    if (!monthKey || monthMarkerDone.has(monthKey)) return;
    monthMarkerDone.add(monthKey);
    const monthLabel =
      GPSL_MONTH_LABELS[monthKey] ||
      monthKey.charAt(0).toUpperCase() + monthKey.slice(1);
    const dueHhmm = hhmmInTz(dueIso, ownerTz || UK);
    out.push({
      fixture_id: null,
      id: `video-month:${monthKey}`,
      kind: "video",
      at: dueIso,
      title: `Match videos due · GPSL ${monthLabel}`,
      detail: `${videoGraceHours}h after GPSL ${monthLabel} lock (${formatUkDateTime(lockAt)} UK + ${videoGraceHours}h). Catch-up / delayed games use the month you played in. A match played in a season break uses the month that opens when the break ends. Upload via Discord with the Match Day filename (+₿200k).`,
      href: "dashboard.html",
      chip: `${dueHhmm} Videos due`,
    });
  };

  // Month-level guide markers for fixture months still on the calendar.
  for (const f of allMine) {
    const monthKey = videoDueMonthKey(f) || String(f.gpsl_month || "").trim().toLowerCase();
    if (!monthKey || monthMarkerDone.has(monthKey)) continue;
    const lockAt = lockByMonth.get(monthKey);
    if (!lockAt) continue;
    const dueMs = new Date(lockAt).getTime() + videoGraceHours * 3600_000;
    if (!Number.isFinite(dueMs)) continue;
    if (dueMs < now - 42 * 86400_000) continue;
    if (dueMs > now + 180 * 86400_000) continue;
    pushMonthMarker(monthKey, lockAt, new Date(dueMs).toISOString());
  }

  for (const f of mine) {
    const home = (
      f.home_club_short_name ||
      f.home_short ||
      ""
    )
      .trim()
      .toUpperCase();
    const side = home === me ? "home" : "away";
    if (hasVideo.has(`${f.id}:${side}`)) continue;

    const monthKey = videoDueMonthKey(f);
    if (!monthKey) continue;
    const lockAt = lockByMonth.get(monthKey);
    if (!lockAt) continue;

    const dueMs = new Date(lockAt).getTime() + videoGraceHours * 3600_000;
    if (!Number.isFinite(dueMs)) continue;
    // Visible from ~6 months before due through ~6 weeks overdue.
    if (dueMs < now - 42 * 86400_000) continue;
    if (dueMs > now + 180 * 86400_000) continue;

    const oppShort = String(
      side === "home"
        ? f.away_club_short_name || f.away_short
        : f.home_club_short_name || f.home_short || ""
    )
      .trim()
      .toUpperCase();
    if (f.is_forfeit === true || videoExemptClubs.has(oppShort)) continue;

    missingCount += 1;
    const dueIso = new Date(dueMs).toISOString();
    const monthLabel =
      GPSL_MONTH_LABELS[monthKey] ||
      monthKey.charAt(0).toUpperCase() + monthKey.slice(1);
    pushMonthMarker(monthKey, lockAt, dueIso);

    const oppName =
      side === "home" ? f.away_club_name : f.home_club_name;
    const opp = clubFull(oppShort, oppName);
    out.push({
      fixture_id: f.id,
      kind: "video",
      at: dueIso,
      title: `Upload match video vs ${opp}`,
      detail: `Due ${videoGraceHours}h after GPSL ${monthLabel} lock (${formatUkDateTime(lockAt)} UK + ${videoGraceHours}h). Discord upload with Match Day filename (+₿200k). Miss this and a point is suspended for 24h.`,
      href: `matchday.html?fixture=${encodeURIComponent(String(f.id))}`,
    });
  }

  if (!missingCount) {
    console.info(
      "owner_calendar: no outstanding match-video dues (played fixtures all have your upload, or none played yet)."
    );
  }
  return out;
}

async function loadVideoExemptClubs() {
  const { data, error } = await supabase
    .from("Clubs")
    .select("ShortName, owner_id, is_archived");
  if (error) {
    console.warn("owner_calendar video exempt clubs:", error);
    return new Set();
  }
  const exempt = new Set();
  for (const club of data || []) {
    const short = String(club.ShortName || "")
      .trim()
      .toUpperCase();
    if (!short) continue;
    if (!club.owner_id || club.is_archived) exempt.add(short);
  }
  return exempt;
}

/**
 * Result deadlines for this club, from the fixtures and season months already
 * on the calendar. A club that has already submitted its side is left off.
 */
async function loadResultDeadlines() {
  const me = String(myClub.short || "")
    .trim()
    .toUpperCase();
  if (!me) return [];

  videoGraceHours = await resolveVideoGraceHours();

  const { data, error } = await supabase
    .from("competition_fixtures_public")
    .select(
      "id, home_club_short_name, away_club_short_name, home_club_name, away_club_name, status, home_goals, away_goals, is_forfeit, submission_status, submitted_by_club, agreed_kickoff_at, gpsl_month, schedule_status"
    );
  if (error) {
    console.warn("owner_calendar result deadlines:", error);
    return [];
  }

  const now = Date.now();
  const pastMs = 21 * 86400_000;
  const futureMs = 150 * 86400_000;
  const inWindow = (ms) => ms >= now - pastMs && ms <= now + futureMs;
  const out = [];
  const months = Array.isArray(seasonMonths) ? seasonMonths : [];
  const monthMarkerDone = new Set();

  // Standing reminder for every GPSL month you have a fixture in, same as videos.
  for (const f of data || []) {
    const home = String(f.home_club_short_name || "").trim().toUpperCase();
    const away = String(f.away_club_short_name || "").trim().toUpperCase();
    if (home !== me && away !== me) continue;
    const monthKey = videoDueMonthKey(f) || String(f.gpsl_month || "").trim().toLowerCase();
    if (!monthKey || monthMarkerDone.has(monthKey)) continue;
    const month = months.find(
      (m) => String(m.gpsl_month || "").trim().toLowerCase() === monthKey
    );
    const lockAt = month?.lock_at;
    const lockMs = lockAt ? new Date(lockAt).getTime() : NaN;
    if (!Number.isFinite(lockMs)) continue;
    const dueMs = lockMs + videoGraceHours * 3600_000;
    if (dueMs < now - 42 * 86400_000 || dueMs > now + 180 * 86400_000) continue;
    monthMarkerDone.add(monthKey);
    const monthLabel =
      GPSL_MONTH_LABELS[monthKey] ||
      monthKey.charAt(0).toUpperCase() + monthKey.slice(1);
    const dueHhmm = hhmmInTz(new Date(dueMs).toISOString(), ownerTz || UK);
    out.push({
      fixture_id: null,
      id: `result-month:${monthKey}`,
      kind: "result_guide",
      at: new Date(dueMs).toISOString(),
      title: `Match results due · GPSL ${monthLabel}`,
      detail: `${videoGraceHours}h after the GPSL ${monthLabel} lock (${formatUkDateTime(lockAt)} UK + ${videoGraceHours}h), then ${RESULT_RECOVER_HOURS}h. A club that has not entered is charged ₿500,000. One submitted score is confirmed after that extra time. If nobody submitted, it stays open. Catch-up games use the month you played in. A match played in a season break uses the month that opens when the break ends.`,
      href: "dashboard.html",
      chip: `${dueHhmm} Results due`,
    });
  }

  for (const f of data || []) {
    const home = String(f.home_club_short_name || "")
      .trim()
      .toUpperCase();
    const away = String(f.away_club_short_name || "")
      .trim()
      .toUpperCase();
    if (home !== me && away !== me) continue;
    if (f.is_forfeit === true) continue;
    const ko = f.agreed_kickoff_at ? new Date(f.agreed_kickoff_at).getTime() : NaN;
    if (!Number.isFinite(ko) || ko > now) continue;

    const pending = String(f.submission_status || "").toLowerCase() === "pending";
    const enteredBy = String(f.submitted_by_club || "")
      .trim()
      .toUpperCase();
    if (pending && enteredBy === me) continue;
    const played = String(f.status || "").toLowerCase() === "played";
    const confirmed =
      !pending && played && f.home_goals != null && f.away_goals != null;
    if (confirmed) continue;

    const monthKey = videoDueMonthKey(f);
    const month = months.find(
      (m) => String(m.gpsl_month || "").trim().toLowerCase() === monthKey
    );
    const lockMs = month?.lock_at ? new Date(month.lock_at).getTime() : NaN;
    if (!Number.isFinite(lockMs)) continue;

    const remindMs = lockMs + videoGraceHours * 3600_000;
    const closeMs = remindMs + RESULT_RECOVER_HOURS * 3600_000;
    const arranged = String(f.schedule_status || "").toLowerCase() === "agreed";
    const oppShort = home === me ? f.away_club_short_name : f.home_club_short_name;
    const oppName = home === me ? f.away_club_name : f.home_club_name;
    const opp = clubFull(oppShort, oppName);
    const href = `matchday.html?fixture=${encodeURIComponent(String(f.id))}`;
    const monthLabel =
      GPSL_MONTH_LABELS[monthKey] ||
      (monthKey ? monthKey.charAt(0).toUpperCase() + monthKey.slice(1) : "that month");

    if (inWindow(remindMs) && closeMs > now - 3600_000) {
      out.push({
        id: `result_enter:${f.id}`,
        fixture_id: f.id,
        kind: "result_enter",
        at: new Date(remindMs).toISOString(),
        title: pending ? `Confirm result vs ${opp}` : `Enter result vs ${opp}`,
        detail: pending
          ? "Your opponent has entered a score. ₿500,000 if you have not confirmed by this time."
          : `₿500,000 if your result is still not in, ${videoGraceHours}h after the ${monthLabel} lock. You then have ${RESULT_RECOVER_HOURS} hours to finish it.`,
        href,
      });
    }

    if (inWindow(closeMs) && (pending || arranged)) {
      out.push({
        id: `result_close:${f.id}`,
        fixture_id: f.id,
        kind: "result_close",
        at: new Date(closeMs).toISOString(),
        title: pending ? `Score confirmed vs ${opp}` : `Result extension vs ${opp}`,
        detail: pending
          ? "If you still have not confirmed, another ₿500,000 and their score is confirmed. Stats already entered stay. A club that entered no stats has its starters rated 3. It cannot be edited."
          : "No score in. Another ₿500,000 to each club. The result stays open.",
        href,
      });
    }

    if (pending) continue;

    const dueSort = Number(month?.sort_order);
    if (!Number.isFinite(dueSort)) continue;
    const later = months
      .filter((m) => Number(m.sort_order) > dueSort && m.lock_at)
      .sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
    for (const m of later) {
      const lockAt = new Date(m.lock_at).getTime();
      if (!Number.isFinite(lockAt) || !inWindow(lockAt) && lockAt < now) continue;
      if (lockAt > now + 180 * 86400_000) break;
      const step = Number(m.sort_order) - dueSort;
      const label =
        GPSL_MONTH_LABELS[String(m.gpsl_month || "").toLowerCase()] ||
        m.gpsl_month ||
        "that month";
      if (step >= 2) {
        if (lockAt >= now - pastMs) {
          out.push({
            id: `result_void:${f.id}`,
            fixture_id: f.id,
            kind: "result_void",
            at: new Date(lockAt).toISOString(),
            title: `Result void vs ${opp}`,
            detail:
              "Two months after the played month. If there is still no score, the match is void. Neither club gets the result. It counts as played.",
            href,
          });
        }
        break;
      }
      if (arranged && lockAt >= now - pastMs) {
        out.push({
          id: `result_month:${f.id}:${String(m.gpsl_month || "").toLowerCase()}`,
          fixture_id: f.id,
          kind: "result_month",
          at: new Date(lockAt).toISOString(),
          title: `Result still open vs ${opp}`,
          detail: `Another ₿500,000 at the ${label} lock while the match is still arranged and no score is in.`,
          href,
        });
      }
    }
  }

  return out;
}

async function loadSeasonBreaks() {
  const { data, error } = await supabase
    .from("competition_calendar_breaks")
    .select("id, starts_at, ends_at, weeks, play_gpsl_month")
    .order("starts_at", { ascending: true });
  if (error) {
    console.warn("competition_calendar_breaks:", error);
    return [];
  }
  return data || [];
}

async function loadPlannedAuctionEvents() {
  const { data, error } = await supabase
    .from("gpsl_planned_events")
    .select("id, title, detail, kind, starts_at, ends_at, link_href")
    .eq("visible", true)
    .order("starts_at", { ascending: true })
    .limit(200);
  if (error) {
    console.warn("gpsl_planned_events:", error);
    return [];
  }
  return (data || []).filter((ev) => PLANNED_AUCTION_KINDS.has(ev.kind));
}

async function loadMarketSettings() {
  const { data, error } = await supabase
    .from("global_settings_public")
    .select(
      "transfer_window_open, draft_auction_enabled, draft_auction_start_time, manager_draft_auction_enabled, manager_draft_auction_start_time, club_auction_enabled, club_auction_start_time"
    )
    .maybeSingle();
  if (error) {
    console.warn("global_settings_public:", error);
    return null;
  }
  return data || null;
}

function shiftMonth(delta) {
  let m = viewMonth + delta;
  let y = viewYear;
  if (m < 1) {
    m = 12;
    y -= 1;
  } else if (m > 12) {
    m = 1;
    y += 1;
  }
  viewYear = y;
  viewMonth = m;
  selectedYmd = null;
  focusEventKey = null;
  renderGrid();
  renderPanel();
}

function goToday() {
  const t = todayYmd(ownerTz);
  const [y, m] = t.split("-").map(Number);
  viewYear = y;
  viewMonth = m;
  selectedYmd = t;
  focusEventKey = null;
  renderGrid();
  renderPanel();
}

async function boot() {
  await initGlobal();
  const user = await getAuthUserFast();
  if (!user) {
    showError("Sign in to view your calendar.");
    return;
  }

  await loadMyClub(user);
  if (!myClub.short) {
    showError("No club linked to this account — My Calendar needs a club.");
    return;
  }

  const now = new Date();
  const today = todayYmd(UK);
  const [ty, tm] = (today || ymdInTz(now, UK) || "").split("-").map(Number);
  viewYear = ty || now.getFullYear();
  viewMonth = tm || now.getMonth() + 1;
  selectedYmd = todayYmd(UK);

  document.getElementById("ocPrev")?.addEventListener("click", () => shiftMonth(-1));
  document.getElementById("ocNext")?.addEventListener("click", () => shiftMonth(1));
  document.getElementById("ocToday")?.addEventListener("click", goToday);
  document.getElementById("ocAddAllCal")?.addEventListener("click", () => {
    downloadAllEventsToCalendar();
  });
  document.getElementById("ocMonthSelect")?.addEventListener("change", (e) => {
    const v = e.target?.value || "";
    const [y, m] = v.split("-").map(Number);
    goToMonth(y, m);
  });
  refreshAddAllCalButton();

  try {
    await loadClubsMap();
    const [avail, months, fix, pending, cuts, auctions, planned, settings, breaks] =
      await Promise.all([
        loadAvailabilityContext().catch((e) => {
          console.warn(e);
          return null;
        }),
        loadSeasonCalendarMonths(supabase),
        loadMyFixtures(),
        loadMyPendingProposals(),
        loadCutoffs(),
        loadUpcomingSpecialAuctions(supabase).catch((e) => {
          console.warn(e);
          return [];
        }),
        loadPlannedAuctionEvents().catch((e) => {
          console.warn(e);
          return [];
        }),
        loadMarketSettings().catch((e) => {
          console.warn(e);
          return null;
        }),
        loadSeasonBreaks().catch((e) => {
          console.warn(e);
          return [];
        }),
      ]);

    ownerTz = avail?.timezone || UK;
    weeklySlots = Array.isArray(avail?.weekly_slots) ? avail.weekly_slots : [];
    seasonMonths = months || [];
    fixtures = fix || [];
    pendingProposals = pending || [];
    cutoffs = cuts || [];
    specialAuctions = auctions || [];
    plannedEvents = planned || [];
    marketSettings = settings;
    seasonBreaks = breaks || [];
    videoDeadlines = await loadVideoDeadlines().catch((e) => {
      console.warn(e);
      return [];
    });
    resultDeadlines = await loadResultDeadlines().catch((e) => {
      console.warn(e);
      return [];
    });

    try {
      const hol = await loadOwnerHolidays();
      ownerHolidays = hol?.holidays || [];
    } catch (e) {
      console.warn(e);
      ownerHolidays = [];
    }
    rebuildHolidayYmds();
    rebuildBreakYmds();

    selectedYmd = todayYmd(ownerTz);
    const [y, m] = selectedYmd.split("-").map(Number);
    viewYear = y;
    viewMonth = m;

    const tzEl = document.getElementById("ocTzLabel");
    if (tzEl) {
      tzEl.textContent = `Times in ${ownerTz}${
        myClub.name || myClub.short
          ? ` · ${myClub.name || myClub.short}`
          : ""
      }`;
    }

    renderGrid();
    renderPanel();
    refreshAddAllCalButton();
  } catch (e) {
    console.error(e);
    showError(e.message || "Could not load calendar.");
  }
}

boot();
