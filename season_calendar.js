/**
 * Season calendar — month-by-month guide (pre-season + Aug–May + Playoffs).
 */
import { supabase, initGlobal, getAuthUserFast } from "./global.js";
import {
  loadCalendarStatus,
  loadSeasonCalendarMonths,
  formatUkDateTime,
  navGpslMonthDisplay,
  isPreSeasonPhase,
} from "./competition_calendar.js?v=20261220-break-april";
import { GPSL_MONTH_LABELS, CUP_LABELS } from "./competition.js";
import { formatSeasonStripLabel } from "./season_transfer_schedule.js";
import { formatKickoff, UK_TZ } from "./match_scheduling.js";
import { downloadIcs, gpslMonthEvents } from "./calendar_ics.js";

const CUP_NAME = {
  ...CUP_LABELS,
  spoon: "Spoon",
  bowl: "Bowl",
};

/** League matchday ranges by GPSL month (competition_matchday_calendar). */
const LEAGUE_BY_MONTH = {
  august: { from: 1, to: 3 },
  september: { from: 4, to: 7 },
  october: { from: 8, to: 11 },
  november: { from: 12, to: 15 },
  december: { from: 16, to: 19 },
  january: { from: 20, to: 23 },
  february: { from: 24, to: 27 },
  march: { from: 28, to: 31 },
  april: { from: 32, to: 35 },
  may: { from: 36, to: 38 },
};

/** Cup rounds by GPSL month (competition_cup_round_schedule). */
const CUP_BY_MONTH = {
  august: [
    { cup: "premier_challenge", label: "Challenge Cup — Final" },
    { cup: "shield", label: "Shield — Last 32" },
  ],
  september: [
    { cup: "super8", label: "Super8 — Quarter-final (1st leg)" },
    { cup: "spoon", label: "Spoon — Quarter-final (1st leg)" },
    { cup: "plate", label: "Plate — Last 16" },
    { cup: "shield", label: "Shield — Last 16" },
  ],
  october: [
    { cup: "super8", label: "Super8 — Quarter-final (2nd leg)" },
    { cup: "spoon", label: "Spoon — Quarter-final (2nd leg)" },
    { cup: "plate", label: "Plate — Quarter-final" },
    { cup: "shield", label: "Shield — Quarter-final" },
  ],
  november: [
    { cup: "super8", label: "Super8 — Semi-final" },
    { cup: "spoon", label: "Spoon — Semi-final" },
    { cup: "plate", label: "Plate — Semi-final" },
    { cup: "shield", label: "Shield — Semi-final" },
  ],
  december: [
    { cup: "super8", label: "Super8 — Final" },
    { cup: "spoon", label: "Spoon — Final" },
    { cup: "plate", label: "Plate — Final" },
    { cup: "shield", label: "Shield — Final" },
    { cup: "league_cup", label: "League Cup — Last 64" },
  ],
  january: [{ cup: "league_cup", label: "League Cup — Last 32" }],
  february: [{ cup: "league_cup", label: "League Cup — Last 16" }],
  march: [{ cup: "league_cup", label: "League Cup — Quarter-final" }],
  april: [{ cup: "league_cup", label: "League Cup — Semi-final" }],
  may: [{ cup: "league_cup", label: "League Cup — Final" }],
  playoffs: [
    {
      cup: "playoffs",
      label:
        "Playoffs — SL 16v17 · CH promotion (3–6) · CH Shield/Bowl 16v17 (A+B) · finals",
    },
  ],
};

/** Transfer window by calendar month key (owner-facing season guide). */
const TRANSFER_BY_MONTH = {
  pre_season: "open",
  june: "open",
  july: "open",
  august: "open",
  september: "closed",
  october: "closed",
  november: "closed",
  december: "closed",
  january: "open",
  february: "closed",
  march: "closed",
  april: "closed",
  may: "closed",
  playoffs: "closed",
};

const SEASON_MONTH_ORDER = [
  "pre_season",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "january",
  "february",
  "march",
  "april",
  "may",
  "playoffs",
];

const MONTH_LABELS = {
  pre_season: "Pre-Season",
  june: "June",
  july: "July",
  ...GPSL_MONTH_LABELS,
};

/** True pre-season: calendar phase before any GPSL month (June+) is unlocked. */
function isTruePreSeason(status) {
  if (!isPreSeasonPhase(status)) return false;
  const active = String(status?.active_gpsl_month || "").toLowerCase();
  return !active || active === "pre_season";
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function leagueLabel(monthKey) {
  const range = LEAGUE_BY_MONTH[monthKey];
  if (!range) return null;
  if (range.from === range.to) return `League Matches ${range.from}`;
  return `League Matches ${range.from}–${range.to}`;
}

function nextPlayMonth(monthKey) {
  const i = SEASON_MONTH_ORDER.indexOf(monthKey);
  if (i < 0 || i >= SEASON_MONTH_ORDER.length - 1) return null;
  const next = SEASON_MONTH_ORDER[i + 1];
  if (next === "pre_season" || next === "june" || next === "july") return null;
  return next;
}

function messagingDeadlineText(monthKey) {
  if (monthKey === "pre_season") {
    return "Pre-season: build your squad, list players (auctions start when the transfer window opens), and prepare for June–July.";
  }
  if (monthKey === "june" || monthKey === "july") {
    return "Message opponents & arrange kick-offs from when fixtures are published (including pre-season).";
  }
  const next = nextPlayMonth(monthKey);
  if (!next) {
    if (monthKey === "playoffs") {
      return "Finish playoff ties before Playoffs locks — then end-of-season archive can run.";
    }
    return "Finish arranging any remaining fixtures before the season calendar locks.";
  }
  const nextLabel = MONTH_LABELS[next] || next;
  const thisLabel = MONTH_LABELS[monthKey] || monthKey;
  return `Arrange ${nextLabel} fixtures before ${thisLabel} locks (primary messaging / arrangement deadline).`;
}

function leagueFixturesHref(monthKey) {
  return `fixtures.html?view=league&month=${encodeURIComponent(monthKey)}`;
}

function clubFixturesHref(monthKey) {
  return `club_fixtures.html?month=${encodeURIComponent(monthKey)}`;
}

function staticEventsForMonth(monthKey, ctx = null) {
  const events = [];
  const monthLabel = MONTH_LABELS[monthKey] || monthKey;
  const cupsActive = ctx?.activeCups;
  const cupsKnown = ctx?.activeCupsLoaded === true;
  const cupIsActive = (code) => {
    if (!cupsKnown) return true; // fail open if catalog failed to load
    const key = String(code || "")
      .trim()
      .toLowerCase();
    if (!key) return false;
    return cupsActive?.has(key) === true;
  };

  if (monthKey === "pre_season") {
    events.push({
      kind: "phase",
      short: "Pre-season phase",
      detail:
        "Before GPSL June unlocks. Squad building, New Owner actions, drafts/auctions when scheduled, and transfer listings (bidding starts when the admin opens the window). World Cup finals and other pre-season internationals will sit in this slot.",
      links: [
        { href: "squad.html", label: "Squad" },
        { href: "learning_gpsl.html", label: "Learning GPSL", secondary: true },
      ],
    });
    events.push({
      kind: "world-cup",
      short: "World Cup (pre-season)",
      detail:
        "World Cup finals (standard cycle) and other pre-season international windows use this Pre-Season calendar slot. Qualifying still appears in its GPSL months. Popup single-season finals stay in March–May.",
      links: [{ href: "world_cup.html", label: "World Cup" }],
    });
  }

  if (monthKey === "june" || monthKey === "july") {
    events.push({
      kind: "phase",
      short: "Early season months",
      detail:
        "June & July are GPSL months before August league kick-off. Use them for squad building, manager auctions, and arranging early fixtures after Pre-Season.",
      links: [{ href: "learning_gpsl.html", label: "Learning GPSL" }],
    });
  }

  const league = leagueLabel(monthKey);
  if (league) {
    const range = LEAGUE_BY_MONTH[monthKey];
    events.push({
      kind: "league",
      short: league,
      detail: `${monthLabel} league programme: matchdays ${range.from}–${range.to}. Open the league fixtures list scrolled to this GPSL month.`,
      links: [
        { href: leagueFixturesHref(monthKey), label: "League fixtures" },
        { href: clubFixturesHref(monthKey), label: "My club fixtures" },
      ],
    });
  }

  if (monthKey === "playoffs" && (!cupsKnown || ctx?.hasPlayoffs)) {
    events.push({
      kind: "phase",
      short: "League playoffs",
      detail:
        "Week 11 after May. Includes: (1) SuperLeague 16th vs 17th relegation playoff; (2) Championship A & B promotion playoffs (3rd–6th) through to the Championships final and SuperLeague playoff final; (3) Championship A & B Shield/Bowl playoffs (16th vs 17th) — winner → next season Shield, loser → Bowl. Direct promotions (CH 1–2) and auto-relegations (SL 18–20) are already settled at May lock. End-of-season archive runs after Playoffs locks.",
      links: [
        { href: "progress.html", label: "League tables" },
        { href: "admin_fixtures-playoffs.html", label: "Playoffs admin" },
      ],
    });
  }

  for (const cup of CUP_BY_MONTH[monthKey] || []) {
    if (cup.cup === "playoffs") continue;
    if (!cupIsActive(cup.cup)) continue;
    events.push({
      kind: "cup",
      short: cup.label,
      detail: `${cup.label} is scheduled in ${monthLabel}. Jump to the cup bracket or your club fixtures for this month.`,
      links: [
        {
          href: `cups.html?cup=${encodeURIComponent(cup.cup)}`,
          label: CUP_NAME[cup.cup] || cup.cup,
        },
        { href: clubFixturesHref(monthKey), label: "My club fixtures", secondary: true },
      ],
      cup: cup.cup,
    });
  }

  const tw = TRANSFER_BY_MONTH[monthKey];
  if (tw === "open") {
    events.push({
      kind: "transfer-open",
      short: "Transfer window open",
      detail: `Transfer window is open during ${monthLabel} (guide). List players, bid on the market, and manage offers in Transfer Centre.`,
      links: [
        { href: "transfer_center.html", label: "Transfer Centre" },
        { href: "all_listings.html", label: "Transfer Market", secondary: true },
      ],
    });
  } else if (tw === "closed") {
    events.push({
      kind: "transfer-closed",
      short: "Transfer window closed",
      detail: `Transfer window is closed for ${monthLabel} in the season guide (Sep–Dec and Feb–May). Check live status on Transfer Centre.`,
      links: [{ href: "transfer_center.html", label: "Transfer Centre" }],
    });
  }

  if (
    monthKey === "pre_season" ||
    monthKey === "june" ||
    monthKey === "july" ||
    monthKey === "january"
  ) {
    events.push({
      kind: "manager-auction",
      short: "Manager auctions",
      detail: `Manager draft auctions typically run in pre-season and January. Open the manager draft page when one is scheduled or live.`,
      links: [
        { href: "manager_draftauction.html", label: "Manager draft" },
        { href: "MGDB.html", label: "Managers database", secondary: true },
      ],
    });
  }

  if (monthKey === "pre_season") {
    events.push({
      kind: "draft",
      short: "Player draft / club auction",
      detail:
        "Player draft and club auctions are often scheduled in Pre-Season. When one is live, it also appears here as a highlighted bullet.",
      links: [
        { href: "draftauction.html", label: "Player draft" },
        { href: "club_auction.html", label: "Club auction", secondary: true },
      ],
    });
  }

  events.push({
    kind: "deadline",
    short: "Arrange fixtures",
    detail: messagingDeadlineText(monthKey),
    links: [
      { href: clubFixturesHref(monthKey), label: "My fixtures" },
      {
        href: "learning_gpsl.html#match-scheduling",
        label: "Scheduling rules",
        secondary: true,
      },
    ],
  });

  return events;
}

function parseDraftScheduleDedupe(dedupeKey) {
  const m = String(dedupeKey || "").match(
    /^draft_scheduled:(player|manager):(.+):(\d+):([A-Za-z0-9_]+)$/
  );
  if (!m) return null;
  return { kind: m[1], createdAtHint: m[2] };
}

function monthKeyFromIso(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    month: "long",
  }).formatToParts(d);
  const month = parts.find((p) => p.type === "month")?.value?.toLowerCase();
  return month || null;
}

/** GPSL week windows for the newest season that has a calendar (works pre-season too). */
let gpslWindows = [];
let gpslWindowsSeasonId = null;

async function loadGpslWindows() {
  const { data, error } = await supabase
    .from("competition_season_calendar")
    .select("season_id, gpsl_month, sort_order, unlock_at, lock_at")
    .order("season_id", { ascending: false })
    .order("sort_order", { ascending: true })
    .limit(40);
  if (error || !data?.length) {
    gpslWindows = [];
    gpslWindowsSeasonId = null;
    return;
  }
  gpslWindowsSeasonId = data[0].season_id;
  gpslWindows = data.filter((r) => r.season_id === gpslWindowsSeasonId);
}

/** GPSL month card for an instant, from the real week windows (null if unknown). */
function gpslMonthKeyForInstant(iso) {
  if (!iso || !gpslWindows.length) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const row = gpslWindows.find(
    (r) => t >= new Date(r.unlock_at).getTime() && t < new Date(r.lock_at).getTime()
  );
  if (row) return String(row.gpsl_month).toLowerCase();
  if (t < new Date(gpslWindows[0].unlock_at).getTime()) return "pre_season";
  return null;
}

function gpslLockAt(monthKey) {
  const row = gpslWindows.find((r) => String(r.gpsl_month).toLowerCase() === monthKey);
  return row?.lock_at || null;
}

function gpslUnlockAt(monthKey) {
  const row = gpslWindows.find((r) => String(r.gpsl_month).toLowerCase() === monthKey);
  return row?.unlock_at || null;
}

/** Place overlays by GPSL week; Pre-Season before June; fallback to real month name. */
function overlayMonthKey(iso, status) {
  const gpsl = gpslMonthKeyForInstant(iso);
  if (gpsl) return gpsl;
  if (isTruePreSeason(status)) return "pre_season";
  return monthKeyFromIso(iso);
}

const PLANNED_KIND_CLASS = {
  player_draft: "draft",
  limited_draft: "draft",
  manager_draft: "manager-auction",
  club_auction: "club-auction",
  challenge: "challenge",
  announcement: "planned",
  deadline: "planned-deadline",
  other: "planned",
};

const PLANNED_DEFAULT_LINK = {
  player_draft: { href: "draftauction.html", label: "Draft auction" },
  limited_draft: { href: "draftauction.html", label: "Limited draft" },
  manager_draft: { href: "manager_draftauction.html", label: "Manager draft" },
  club_auction: { href: "club_auction.html", label: "Club auction" },
  challenge: { href: "challenges.html", label: "Season Challenges" },
};

async function loadPlannedEvents() {
  const { data, error } = await supabase
    .from("gpsl_planned_events")
    .select("id, title, detail, kind, starts_at, ends_at, link_href, auto_start, auto_status")
    .eq("visible", true)
    .order("starts_at", { ascending: true })
    .limit(200);
  if (error) return [];
  return data || [];
}

function plannedEventOverlay(ev, nowMs) {
  const start = new Date(ev.starts_at).getTime();
  const isAuction = ["player_draft", "limited_draft", "manager_draft", "club_auction"].includes(ev.kind);
  const end = ev.ends_at
    ? new Date(ev.ends_at).getTime()
    : isAuction
      ? start + 24 * 3600_000
      : start;
  const live = nowMs >= start && nowMs < end;
  const bits = [`${formatUkDateTime(ev.starts_at)} UK`];
  if (ev.ends_at) bits[0] += ` → ${formatUkDateTime(ev.ends_at)} UK`;
  else if (isAuction) bits[0] += " — closes at a secret time the next evening";
  if (ev.detail) bits.push(ev.detail);
  if (isAuction && ev.auto_start) bits.push("Opens automatically — no need to wait for an announcement.");
  const link = ev.link_href
    ? { href: ev.link_href, label: "Open" }
    : PLANNED_DEFAULT_LINK[ev.kind] || null;
  return {
    kind: PLANNED_KIND_CLASS[ev.kind] || "planned",
    short: live ? `${ev.title} — live` : ev.title,
    detail: bits.join(" · "),
    links: link ? [link] : [],
    live,
    at: ev.starts_at,
    ends_at: ev.ends_at || (isAuction ? new Date(end).toISOString() : null),
    planned: true,
  };
}

async function loadChallengeOverlays() {
  let seasonId = gpslWindowsSeasonId;
  if (!seasonId) {
    const { data: s } = await supabase
      .from("competition_seasons")
      .select("id")
      .eq("is_current", true)
      .maybeSingle();
    seasonId = s?.id ?? null;
  }
  if (!seasonId) return [];
  const { data, error } = await supabase
    .from("competition_challenge_config")
    .select("window_phase, gpsl_month_from, gpsl_month_to, is_active")
    .eq("season_id", seasonId);
  if (error || !data?.length) return [];

  const order = SEASON_MONTH_ORDER;
  const byPhase = {};
  for (const c of data) {
    if (c.is_active === false) continue;
    const p = c.window_phase || "start";
    if (!byPhase[p]) byPhase[p] = { count: 0, from: null, to: null };
    const g = byPhase[p];
    g.count += 1;
    const f = String(c.gpsl_month_from || "").toLowerCase();
    const t = String(c.gpsl_month_to || "").toLowerCase();
    if (!g.from || order.indexOf(f) < order.indexOf(g.from)) g.from = f;
    if (!g.to || order.indexOf(t) > order.indexOf(g.to)) g.to = t;
  }

  const out = [];
  for (const [phase, g] of Object.entries(byPhase)) {
    if (!g.from || !g.to) continue;
    let required = null;
    try {
      const { data: req } = await supabase.rpc("competition_challenge_required_to_win", {
        p_season_id: seasonId,
        p_window_phase: phase,
      });
      if (Number.isFinite(Number(req))) required = Number(req);
    } catch {
      required = null;
    }
    const phaseLabel = phase === "mid" ? "Mid-season" : "Start of season";
    const fromLabel = MONTH_LABELS[g.from] || g.from;
    const toLabel = MONTH_LABELS[g.to] || g.to;
    const lockAt = gpslLockAt(g.to);
    const unlockAt = gpslUnlockAt(g.from);
    const bigPrize = required
      ? `The big prize pack goes to the first club to complete ${required} of them.`
      : "The big prize pack goes to the first club to complete the required number.";
    const links = [
      { href: "club_challenges.html", label: "My challenges" },
      { href: "challenges.html", label: "Season Challenges", secondary: true },
    ];
    out.push({
      month: g.from,
      ev: {
        kind: "challenge",
        short: `Challenges open — ${phaseLabel}`,
        detail:
          `${g.count} challenge${g.count === 1 ? "" : "s"} run ${fromLabel}–${toLabel}` +
          (unlockAt ? ` (from ${formatUkDateTime(unlockAt)} UK)` : "") +
          `. Each prize is paid the moment your club hits the target. ${bigPrize}`,
        links,
        at: unlockAt,
      },
    });
    out.push({
      month: g.to,
      ev: {
        kind: "challenge",
        short: `Challenge deadline — ${phaseLabel}`,
        detail:
          `Last chance for ${phaseLabel.toLowerCase()} challenge prizes: the window closes when GPSL ${toLabel} locks` +
          (lockAt ? ` (${formatUkDateTime(lockAt)} UK)` : "") +
          `. Targets hit after that don't pay.`,
        links,
        at: lockAt,
      },
    });
  }
  return out;
}

async function loadLiveOverlays(status) {
  const nowIso = new Date().toISOString();
  await loadGpslWindows();
  const [plannedRows, challengeRows] = await Promise.all([
    loadPlannedEvents().catch(() => []),
    loadChallengeOverlays().catch(() => []),
  ]);
  const [
    settingsRes,
    inboxRes,
    specialRes,
    wcRes,
    myNationRes,
    currentSeasonRes,
    intlFixRes,
  ] = await Promise.all([
    supabase
      .from("global_settings_public")
      .select(
        "transfer_window_open, draft_auction_enabled, draft_auction_start_time, draft_bidding_open, manager_draft_auction_enabled, manager_draft_auction_start_time, manager_draft_bidding_open, club_auction_enabled, club_auction_start_time, club_auction_bidding_open, league_phase"
      )
      .maybeSingle(),
    supabase
      .from("competition_inbox")
      .select("dedupe_key, created_at, title, body")
      .eq("message_type", "draft_scheduled")
      .like("dedupe_key", "draft_scheduled:%")
      .order("created_at", { ascending: false })
      .limit(40),
    supabase
      .from("special_auctions")
      .select("id, status, start_time, end_time, title")
      .in("status", ["scheduled", "active"])
      .order("start_time", { ascending: true })
      .limit(10),
    supabase
      .from("international_wc_cycle_public")
      .select("*")
      .order("cycle_no", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("international_my_nation_public").select("*").maybeSingle(),
    supabase
      .from("competition_seasons")
      .select("id, label, is_current")
      .eq("is_current", true)
      .maybeSingle(),
    supabase
      .from("international_fixtures_public")
      .select(
        "id, home_nation, away_nation, home_nation_name, away_nation_name, phase, played, cycle_id, cycle_no, season_id, season_label, season_ordinal, gpsl_month, week_in_month, match_no, group_code"
      )
      .eq("played", false)
      .order("match_no", { ascending: true })
      .order("id", { ascending: true })
      .limit(200),
  ]);

  // If season_label columns not migrated yet, retry without them
  let intlFixRows = intlFixRes.data || [];
  if (intlFixRes.error) {
    console.warn("season calendar intl fixtures:", intlFixRes.error);
    const retry = await supabase
      .from("international_fixtures_public")
      .select(
        "id, home_nation, away_nation, home_nation_name, away_nation_name, phase, played, cycle_id, cycle_no, season_id, gpsl_month, week_in_month, match_no, group_code"
      )
      .eq("played", false)
      .order("match_no", { ascending: true })
      .order("id", { ascending: true })
      .limit(200);
    if (retry.error) {
      console.warn("season calendar intl fixtures retry:", retry.error);
      intlFixRows = [];
    } else {
      intlFixRows = retry.data || [];
    }
  }

  const byMonth = Object.fromEntries(
    SEASON_MONTH_ORDER.map((k) => [k, []])
  );

  const settings = settingsRes.data || {};
  const draftStart = settings.draft_auction_start_time;
  if (draftStart && settings.draft_auction_enabled) {
    const mk = overlayMonthKey(draftStart, status);
    if (mk && byMonth[mk]) {
      const live = settings.draft_bidding_open === true;
      byMonth[mk].push({
        kind: "draft",
        short: live ? "Player draft — live" : "Player draft auction",
        detail: live
          ? `Player draft auction is live (started ${formatUkDateTime(draftStart)} UK).`
          : `Player draft auction scheduled for ${formatUkDateTime(draftStart)} UK.`,
        links: [{ href: "draftauction.html", label: "Open draft auction" }],
        live,
        at: draftStart,
      });
    }
  }
  const managerStart =
    settings.manager_draft_auction_start_time || draftStart;
  if (managerStart && settings.manager_draft_auction_enabled) {
    const mk = overlayMonthKey(managerStart, status);
    if (mk && byMonth[mk]) {
      const live = settings.manager_draft_bidding_open === true;
      byMonth[mk].push({
        kind: "manager-auction",
        short: live ? "Manager draft — live" : "Manager draft auction",
        detail: live
          ? `Manager draft auction is live (started ${formatUkDateTime(managerStart)} UK).`
          : `Manager draft auction scheduled for ${formatUkDateTime(managerStart)} UK.`,
        links: [
          { href: "manager_draftauction.html", label: "Open manager draft" },
        ],
        live,
        at: managerStart,
      });
    }
  }

  const clubStart = settings.club_auction_start_time;
  if (clubStart && settings.club_auction_enabled) {
    const mk = overlayMonthKey(clubStart, status);
    if (mk && byMonth[mk]) {
      const live = settings.club_auction_bidding_open === true;
      byMonth[mk].push({
        kind: "club-auction",
        short: live ? "Club auction — live" : "Club auction",
        detail: live
          ? `Club auction is live (started ${formatUkDateTime(clubStart)} UK).`
          : `Club auction scheduled for ${formatUkDateTime(clubStart)} UK.`,
        links: [{ href: "club_auction.html", label: "Open club auction" }],
        live,
        at: clubStart,
      });
    }
  }

  const seenDraftKeys = new Set();
  for (const row of inboxRes.data || []) {
    const parsed = parseDraftScheduleDedupe(row.dedupe_key);
    if (!parsed) continue;
    const when = parsed.createdAtHint || row.created_at;
    const mk = overlayMonthKey(when, status);
    if (!mk || !byMonth[mk]) continue;
    const dedupe = `${parsed.kind}:${when}`;
    if (seenDraftKeys.has(dedupe)) continue;
    seenDraftKeys.add(dedupe);
    const isMgr = parsed.kind === "manager";
    byMonth[mk].push({
      kind: isMgr ? "manager-auction" : "draft",
      short: isMgr ? "Manager draft scheduled" : "Player draft scheduled",
      detail: `${isMgr ? "Manager" : "Player"} draft scheduled — ${formatUkDateTime(when)} UK.`,
      links: [
        {
          href: isMgr ? "manager_draftauction.html" : "draftauction.html",
          label: isMgr ? "Manager draft" : "Draft auction",
        },
      ],
    });
  }

  for (const row of specialRes.data || []) {
    const mk = overlayMonthKey(row.start_time, status);
    if (!mk || !byMonth[mk]) continue;
    const live =
      row.status === "active" ||
      (row.start_time <= nowIso &&
        row.end_time &&
        row.end_time > nowIso);
    byMonth[mk].push({
      kind: "special",
      short: live ? "Special auction — live" : "Special auction",
      detail: live
        ? `Special auction is live${row.title ? ` — ${row.title}` : ""}.`
        : `Special auction scheduled ${formatUkDateTime(row.start_time)} UK${
            row.title ? ` — ${row.title}` : ""
          }.`,
      links: [{ href: "special_auction.html", label: "Special auction" }],
      live,
      at: row.start_time,
    });
  }

  // Admin events planner (skip auctions already shown from live settings)
  const liveStarts = {
    player_draft: settings.draft_auction_enabled ? draftStart : null,
    manager_draft: settings.manager_draft_auction_enabled ? managerStart : null,
    club_auction: settings.club_auction_enabled ? clubStart : null,
  };
  const nowMs = Date.now();
  const seasonBreaks = await loadSeasonBreaks();
  byMonth.__break = [];
  for (const ev of plannedRows || []) {
    const shown = liveStarts[ev.kind];
    if (shown && new Date(shown).getTime() === new Date(ev.starts_at).getTime()) continue;
    const overlay = plannedEventOverlay(ev, nowMs);
    if (breakCovering(ev.starts_at, seasonBreaks)) {
      byMonth.__break.push(overlay);
      continue;
    }
    const mk = overlayMonthKey(ev.starts_at, status);
    if (!mk || !byMonth[mk]) continue;
    byMonth[mk].push(overlay);
  }

  for (const { month, ev } of challengeRows || []) {
    if (byMonth[month]) byMonth[month].push(ev);
  }

  const wc = wcRes.data;
  const myNation = myNationRes.data || null;
  const myNationCode = myNation?.code || null;
  const currentSeason = currentSeasonRes.data || null;
  const currentSeasonId =
    currentSeason?.id != null ? Number(currentSeason.id) : null;
  const internationalMine = [];

  if (wc && String(wc.status || "").toLowerCase() !== "complete") {
    const noteParts = [];
    if (wc.cycle_no != null) noteParts.push(`Cycle ${wc.cycle_no}`);
    if (wc.label) noteParts.push(String(wc.label));
    if (wc.status) noteParts.push(String(wc.status).replace(/_/g, " "));
    const isPopup =
      String(wc.cycle_mode || "").toLowerCase() === "popup_single_season";
    if (isPopup) {
      noteParts.push("popup single-season (June–May)");
    } else if (wc.finals_after_season_label) {
      noteParts.push(`finals in pre-season of ${wc.finals_after_season_label}`);
    }
    const wcText =
      noteParts.length > 0
        ? `World Cup — ${noteParts.join(" · ")}`
        : "World Cup cycle active";
    // Cycle reminder: standard finals live on Pre-Season; popup sits in-season months
    byMonth.pre_season.push({
      kind: "world-cup",
      short: "World Cup",
      detail: wcText,
      links: [{ href: "world_cup.html", label: "World Cup" }],
      live: String(wc.status || "").toLowerCase() !== "idle",
    });
  }

  // Owner's unplayed internationals → correct GPSL month (and only for current season)
  for (const fix of intlFixRows) {
    const home = fix.home_nation || "?";
    const away = fix.away_nation || "?";
    const homeName = fix.home_nation_name || home;
    const awayName = fix.away_nation_name || away;
    const mine =
      myNationCode &&
      (String(home).toUpperCase() === String(myNationCode).toUpperCase() ||
        String(away).toUpperCase() === String(myNationCode).toUpperCase());
    if (!mine) continue;

    // Qualifying spans two seasons — only show fixtures for the calendar's current season.
    // Finals/knockout use finals season id (pre-season months for standard; in-season for popup).
    if (
      fix.phase === "qualifying" &&
      currentSeasonId != null &&
      fix.season_id != null &&
      Number(fix.season_id) !== currentSeasonId
    ) {
      continue;
    }

    let mk = String(fix.gpsl_month || "").toLowerCase();
    const isFinalsPhase =
      fix.phase === "finals_group" || fix.phase === "knockout";
    const isPopupFix =
      String(fix.cycle_mode || wc?.cycle_mode || "").toLowerCase() ===
      "popup_single_season";
    if (isFinalsPhase && !isPopupFix) {
      mk = "pre_season";
    } else if (!mk || !byMonth[mk]) {
      // Fallback if month missing: pin to active GPSL month / Pre-Season
      if (isTruePreSeason(status)) mk = "pre_season";
      else if (status?.active_gpsl_month) {
        mk = String(status.active_gpsl_month).toLowerCase();
      } else if (status?.next_gpsl_month) {
        mk = String(status.next_gpsl_month).toLowerCase();
      } else {
        mk = "august";
      }
    }
    if (!byMonth[mk]) continue;

    const phase =
      fix.phase === "qualifying"
        ? "WC qualifying"
        : fix.phase === "finals_group"
          ? "WC finals group"
          : fix.phase === "knockout"
            ? "WC knockout"
            : String(fix.phase || "international").replace(/_/g, " ");
    const groupBit = fix.group_code ? ` · Group ${fix.group_code}` : "";
    const weekBit =
      fix.week_in_month != null ? ` · week ${fix.week_in_month}` : "";
    const seasonBit = fix.season_label ? ` · ${fix.season_label}` : "";
    const ev = {
      kind: "international",
      short: `WC: ${home} vs ${away}`,
      detail: `${phase}${groupBit}${weekBit}${seasonBit}: ${homeName} vs ${awayName}.`,
      links: [
        {
          href: `international_matchday.html?fixture=${encodeURIComponent(fix.id)}`,
          label: "Matchday",
        },
        { href: "world_cup.html", label: "World Cup", secondary: true },
      ],
      mine: true,
    };
    internationalMine.push(ev);
    byMonth[mk].push(ev);
  }

  return {
    byMonth,
    seasonBreaks,
    transferLiveOpen: settings.transfer_window_open === true,
    leaguePhase: settings.league_phase || null,
    myNation,
    internationalMine,
  };
}

/**
 * Cups that exist for the current season (bracket drawn and/or fixtures created).
 * Used to hide guide bullets for competitions that aren't running (e.g. no Super8).
 */
async function loadActiveSeasonCompetitions() {
  const cups = new Set();
  let hasPlayoffs = false;

  const addCup = (raw) => {
    const c = String(raw || "")
      .trim()
      .toLowerCase();
    if (!c || c === "playoffs") return;
    cups.add(c);
  };

  try {
    const { data: bracket, error: bErr } = await supabase
      .from("competition_cup_bracket_public")
      .select("cup_code")
      .limit(4000);
    if (bErr) console.warn("season calendar cup brackets:", bErr);
    for (const row of bracket || []) addCup(row.cup_code);
  } catch (err) {
    console.warn("season calendar cup brackets:", err);
  }

  try {
    const { data: fixtures, error: fErr } = await supabase
      .from("competition_fixtures_public")
      .select("cup_code, competition_type, gpsl_month")
      .limit(4000);
    if (fErr) console.warn("season calendar cup fixtures:", fErr);
    for (const row of fixtures || []) {
      const month = String(row.gpsl_month || "")
        .trim()
        .toLowerCase();
      const ctype = String(row.competition_type || "")
        .trim()
        .toLowerCase();
      if (month === "playoffs" || ctype === "playoff" || ctype === "playoffs") {
        hasPlayoffs = true;
      }
      if (ctype === "cup" || row.cup_code) addCup(row.cup_code);
    }
  } catch (err) {
    console.warn("season calendar cup fixtures:", err);
  }

  // Bracket/fixture queries failed entirely → treat as unknown (show guide cups).
  const activeCupsLoaded = true;
  return { activeCups: cups, activeCupsLoaded, hasPlayoffs };
}

async function loadClubFixturesByMonth(user) {
  const empty = { clubShort: null, clubName: null, byMonth: {}, rows: [] };
  if (!user) return empty;
  try {
    const { data: club } = await supabase
      .from("Clubs")
      .select("ShortName, Club")
      .eq("owner_id", user.id)
      .maybeSingle();
    const clubShort = club?.ShortName || null;
    if (!clubShort) return empty;

    const { data, error } = await supabase.rpc("club_fixtures_my_club");
    if (error) {
      console.warn("season calendar club fixtures:", error);
      return { ...empty, clubShort, clubName: club?.Club || clubShort };
    }
    const rows = Array.isArray(data) ? data : [];
    const byMonth = {};
    for (const f of rows) {
      const mk = String(f.gpsl_month || "").toLowerCase();
      if (!mk) continue;
      if (!byMonth[mk]) byMonth[mk] = [];
      byMonth[mk].push(f);
    }
    return {
      clubShort,
      clubName: club?.Club || clubShort,
      byMonth,
      rows,
    };
  } catch (err) {
    console.warn("season calendar club fixtures:", err);
    return empty;
  }
}

function formatClubFixtureLine(f) {
  const home =
    f.home_club_name || f.home_club_short_name || f.home_short || "?";
  const away =
    f.away_club_name || f.away_club_short_name || f.away_short || "?";
  let comp = "League";
  if (f.competition_type === "cup" || f.cup_code) {
    comp = CUP_NAME[f.cup_code] || f.cup_code || "Cup";
    if (f.cup_round != null) comp += ` · R${f.cup_round}`;
  } else if (f.matchday != null) {
    comp = `MD ${f.matchday}`;
  }
  const score =
    f.home_goals != null && f.away_goals != null
      ? ` ${f.home_goals}–${f.away_goals}`
      : "";
  let when = "";
  if (
    f.schedule_status === "agreed" &&
    f.agreed_kickoff_at
  ) {
    when = `${formatKickoff(f.agreed_kickoff_at, UK_TZ)} UK`;
  } else if (f.status === "played") {
    when = "";
  } else if (f.schedule_status === "negotiating") {
    when = "Time TBC";
  } else if (f.status === "scheduled") {
    when = "Not arranged";
  }
  return { home, away, comp, score, when, id: f.id || f.fixture_id };
}

function isCurrentMonth(monthKey, status) {
  if (!status) return false;
  // Prefer the unlocked active month (June must not also light up July).
  const active = String(status.active_gpsl_month || "").toLowerCase();
  if (active && active !== "pre_season") {
    return active === monthKey;
  }
  if (status.calendar_phase === "between_months") {
    return String(status.next_gpsl_month || "").toLowerCase() === monthKey;
  }
  // True pre-season (nothing unlocked yet): Pre-Season card is "now"
  if (isTruePreSeason(status)) {
    return monthKey === "pre_season";
  }
  return false;
}

function currentSeasonMonthIndex(status) {
  for (let i = 0; i < SEASON_MONTH_ORDER.length; i++) {
    if (isCurrentMonth(SEASON_MONTH_ORDER[i], status)) return i;
  }
  return -1;
}

/** GPSL months before the active / next month in the season guide. */
function isMonthPassed(monthKey, status) {
  const cur = currentSeasonMonthIndex(status);
  if (cur < 0) return false;
  const i = SEASON_MONTH_ORDER.indexOf(monthKey);
  return i >= 0 && i < cur;
}

/**
 * Green-tick when the month is past, or the item is clearly finished
 * (played fixtures, ended auctions, completed overlays).
 */
function eventIsDone(ev, monthKey, ctx) {
  if (!ev) return false;
  if (ev.done === true) return true;
  if (ev.live) return false;
  if (isMonthPassed(monthKey, ctx?.status)) return true;
  if (!isCurrentMonth(monthKey, ctx?.status)) return false;

  if (ev.kind === "club-fixture") {
    const fixtures = ctx?.club?.byMonth?.[monthKey] || [];
    return (
      fixtures.length > 0 &&
      fixtures.every((f) => String(f.status || "").toLowerCase() === "played")
    );
  }

  const endRaw = ev.ends_at || ev.end_time || null;
  if (endRaw) {
    const endMs = new Date(endRaw).getTime();
    if (!Number.isNaN(endMs) && endMs < Date.now()) return true;
  }

  return false;
}

function eventShortLabel(ev) {
  return ev.short || ev.text || "Event";
}

function eventDetailText(ev, monthKey, ctx) {
  if (ev.detail) return ev.detail;
  if (ev.text) return ev.text;
  const label = MONTH_LABELS[monthKey] || monthKey;
  return `${eventShortLabel(ev)} in ${label}.`;
}

function eventLinks(ev, monthKey) {
  if (Array.isArray(ev.links) && ev.links.length) return ev.links;
  if (ev.href) return [{ href: ev.href, label: "Open" }];
  return [];
}

function clubFixtureEvents(fixtures, monthKey) {
  if (!fixtures?.length) return [];
  const monthLabel = MONTH_LABELS[monthKey] || monthKey;
  const rows = fixtures.map((f) => {
    const line = formatClubFixtureLine(f);
    const href = line.id
      ? `fixture_schedule.html?fixture=${encodeURIComponent(line.id)}`
      : clubFixturesHref(monthKey);
    return { ...line, href };
  });
  const listHtml =
    `<ul class="sc-fix-list">` +
    rows
      .map(
        (r) =>
          `<li>` +
          `<a href="${escapeHtml(r.href)}">` +
          `<span class="sc-fix-comp">${escapeHtml(r.comp)}</span>` +
          `<span class="sc-fix-match">` +
          `<span class="sc-fix-club">${escapeHtml(r.home)}</span>` +
          `<span class="sc-fix-vs">vs</span>` +
          `<span class="sc-fix-club">${escapeHtml(r.away)}</span>` +
          (r.score
            ? `<span class="sc-fix-score">${escapeHtml(r.score.trim())}</span>`
            : r.when
            ? `<span class="sc-fix-when">· ${escapeHtml(r.when)}</span>`
            : "") +
          `</span>` +
          `</a>` +
          `</li>`
      )
      .join("") +
    `</ul>`;

  return [
    {
      kind: "club-fixture",
      short: `Your fixtures (${fixtures.length})`,
      detail: `${fixtures.length} fixture${fixtures.length === 1 ? "" : "s"} in ${monthLabel}`,
      detailHtml: listHtml,
      links: [
        {
          href: clubFixturesHref(monthKey),
          label: "All my fixtures",
        },
        {
          href: leagueFixturesHref(monthKey),
          label: "League fixtures",
          secondary: true,
        },
      ],
      mine: true,
    },
  ];
}

function renderBullet(ev, monthKey, ctx, idx) {
  const short = escapeHtml(eventShortLabel(ev));
  const detail = escapeHtml(eventDetailText(ev, monthKey, ctx));
  const bodyHtml = ev.detailHtml
    ? `<p class="sc-detail-lead">${detail}</p>${ev.detailHtml}`
    : `<p>${detail}</p>`;
  const links = eventLinks(ev, monthKey)
    .map((l) => {
      const cls = l.secondary ? " secondary" : "";
      return `<a class="${cls.trim()}" href="${escapeHtml(l.href)}">${escapeHtml(
        l.label
      )}</a>`;
    })
    .join("");
  const done = eventIsDone(ev, monthKey, ctx);
  const cls = [
    "sc-bullet",
    `sc-bullet--${ev.kind}`,
    ev.live ? "sc-bullet--live" : "",
    ev.mine ? "sc-bullet--mine" : "",
    done ? "sc-bullet--done" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const id = `sc-b-${monthKey}-${idx}`;
  const tick = done
    ? `<span class="sc-tick" title="Completed" aria-label="Completed">✓</span>`
    : `<span class="sc-tick sc-tick--pending" aria-hidden="true"></span>`;
  return (
    `<li class="${cls}" data-bullet-id="${id}">` +
    tick +
    `<div class="sc-bullet-main">` +
    `<button type="button" class="sc-bullet-btn" aria-expanded="false" aria-controls="${id}-detail">${short}</button>` +
    `<div class="sc-bullet-detail" id="${id}-detail" hidden>` +
    bodyHtml +
    (links ? `<div class="sc-bullet-links">${links}</div>` : "") +
    `</div>` +
    `</div>` +
    `</li>`
  );
}

async function loadSeasonBreaks() {
  const { data, error } = await supabase
    .from("competition_calendar_breaks")
    .select("id, starts_at, ends_at, weeks, play_gpsl_month")
    .order("starts_at", { ascending: true });
  if (error) return [];
  return data || [];
}

function breakCovering(iso, breaks) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return (
    (breaks || []).find((b) => {
      const start = new Date(b.starts_at).getTime();
      const end = new Date(b.ends_at).getTime();
      return t >= start && t < end;
    }) || null
  );
}

function renderBreakCard(br, ctx) {
  const playKey = String(br.play_gpsl_month || "").toLowerCase();
  const playLabel = MONTH_LABELS[playKey] || "the next month";
  const weeks = Number(br.weeks) === 1 ? "One week" : "Two weeks";
  const now = Date.now();
  const startMs = new Date(br.starts_at).getTime();
  const endMs = new Date(br.ends_at).getTime();
  const live = now >= startMs && now < endMs;
  const passed = now >= endMs;
  const during = (ctx.live?.byMonth?.__break || []).filter((ev) => {
    const t = new Date(ev.at || 0).getTime();
    return t >= startMs && t < endMs;
  });
  const events = [
    {
      kind: "phase",
      short: "Seasonal break",
      detail:
        `${weeks} off the GPSL clock, ${formatUkDateTime(br.starts_at)} UK until ${formatUkDateTime(br.ends_at)} UK. ` +
        `Matches can still be arranged and played. ${playLabel} opens when the break ends. ` +
        `A match played in the break uses the ${playLabel} lock, plus 72 hours, for the video and the result. ` +
        `A match played before the break keeps its existing deadline. ` +
        `Holidays booked across these days are cancelled and the days go back.`,
      links: [
        { href: "fixtures.html", label: "Fixtures" },
        { href: "club_fixtures.html", label: "My club fixtures", secondary: true },
      ],
    },
    ...during,
  ];
  const bullets = `<ul class="sc-bullets">${events
    .map((ev, i) => renderBullet(ev, "seasonal-break", ctx, i))
    .join("")}</ul>`;
  const badge = live ? "Now" : passed ? "Done" : "Pause";
  return (
    `<article class="sc-month sc-month--break${live ? " sc-month--current" : ""}${
      passed ? " sc-month--passed" : ""
    }" id="month-seasonal-break-${escapeHtml(String(br.id || playKey))}" data-month="seasonal-break">` +
    `<header class="sc-month-banner">` +
    `<h2>Seasonal break</h2>` +
    `<span class="sc-now-badge">${badge}</span>` +
    `</header>` +
    `<div class="sc-month-body">${bullets}</div>` +
    `</article>`
  );
}

function renderMonthCard(monthKey, ctx) {
  const label = MONTH_LABELS[monthKey] || monthKey;
  const isPreSeasonCard = monthKey === "pre_season";
  const isEarlyMonth = monthKey === "june" || monthKey === "july";
  const current = isCurrentMonth(monthKey, ctx.status);
  const passed = isMonthPassed(monthKey, ctx.status);
  const calRow = ctx.calendarMonths.find(
    (r) => String(r.gpsl_month || "").toLowerCase() === monthKey
  );

  const staticEvents = staticEventsForMonth(monthKey, ctx);
  const liveEvents = ctx.live.byMonth[monthKey] || [];
  const clubEvents = clubFixtureEvents(ctx.club.byMonth[monthKey] || [], monthKey);
  const events = [...staticEvents, ...liveEvents, ...clubEvents];

  let windowNote = "";
  if (calRow?.unlock_at || calRow?.lock_at) {
    windowNote =
      (calRow.unlock_at
        ? `Unlocks ${formatUkDateTime(calRow.unlock_at)} UK`
        : "") +
      (calRow.unlock_at && calRow.lock_at ? " · " : "") +
      (calRow.lock_at ? `Locks ${formatUkDateTime(calRow.lock_at)} UK` : "");
  } else if (isPreSeasonCard && ctx.status?.anchor_unlock_at) {
    windowNote = `GPSL June unlocks ${formatUkDateTime(ctx.status.anchor_unlock_at)} UK`;
  } else if (isEarlyMonth && ctx.status?.anchor_unlock_at && !calRow) {
    windowNote = `Season calendar anchored from ${formatUkDateTime(ctx.status.anchor_unlock_at)} UK`;
  }

  if (windowNote) {
    events.unshift({
      kind: "phase",
      short: isPreSeasonCard ? "Until June unlocks" : "Month window",
      detail: windowNote,
      links: [],
    });
  }

  const bullets =
    events.length > 0
      ? `<ul class="sc-bullets">${events
          .map((ev, i) => renderBullet(ev, monthKey, ctx, i))
          .join("")}</ul>`
      : `<p class="sc-empty-bullets">No listed activities</p>`;

  return (
    `<article class="sc-month${
      isPreSeasonCard || isEarlyMonth ? " sc-month--pre" : ""
    }${current ? " sc-month--current" : ""}${
      passed ? " sc-month--passed" : ""
    }" id="month-${escapeHtml(monthKey)}" data-month="${escapeHtml(
      monthKey
    )}">` +
    `<header class="sc-month-banner">` +
    (passed
      ? `<span class="sc-month-tick" title="Month completed" aria-label="Month completed">✓</span>`
      : "") +
    `<h2>${escapeHtml(label)}</h2>` +
    (current ? `<span class="sc-now-badge">Now</span>` : "") +
    (passed && !current
      ? `<span class="sc-done-badge">Done</span>`
      : "") +
    (isPreSeasonCard && !current && !passed
      ? `<span class="sc-pre-badge">Pre</span>`
      : "") +
    `</header>` +
    `<div class="sc-month-body">${bullets}</div>` +
    `</article>`
  );
}

function wireBulletToggles(root) {
  root.addEventListener("click", (e) => {
    const btn = e.target.closest(".sc-bullet-btn");
    if (!btn || !root.contains(btn)) return;
    const li = btn.closest(".sc-bullet");
    if (!li) return;
    const detail = li.querySelector(".sc-bullet-detail");
    const open = !li.classList.contains("is-open");

    // Accordion within the same month card
    const card = li.closest(".sc-month");
    if (card) {
      card.querySelectorAll(".sc-bullet.is-open").forEach((other) => {
        if (other === li) return;
        other.classList.remove("is-open");
        const ob = other.querySelector(".sc-bullet-btn");
        const od = other.querySelector(".sc-bullet-detail");
        if (ob) ob.setAttribute("aria-expanded", "false");
        if (od) od.hidden = true;
      });
    }

    li.classList.toggle("is-open", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (detail) detail.hidden = !open;
  });
}

/** Next few dated events (auctions, planner, challenge deadlines) above the grid. */
function renderUpcomingStrip(live) {
  const nowMs = Date.now();
  const seen = new Set();
  const items = [];
  for (const evs of Object.values(live?.byMonth || {})) {
    for (const ev of evs) {
      if (!ev.at) continue;
      const t = new Date(ev.at).getTime();
      if (Number.isNaN(t)) continue;
      if (t < nowMs && !ev.live) continue;
      const key = `${ev.short}|${t}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ ev, t });
    }
  }
  if (!items.length) return "";
  items.sort((a, b) => a.t - b.t);
  const rows = items.slice(0, 6).map(({ ev }) => {
    const href = ev.links?.[0]?.href;
    const label = escapeHtml(ev.short);
    const when = ev.live ? "Live now" : `${formatUkDateTime(ev.at)} UK`;
    const inner = `<span class="sc-up-when">${escapeHtml(when)}</span><span class="sc-up-title">${label}</span>`;
    return `<li class="sc-up-item sc-up--${escapeHtml(ev.kind)}${ev.live ? " is-live" : ""}">${
      href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner
    }</li>`;
  });
  return `<section class="sc-upcoming" aria-label="Coming up"><h2>Coming up</h2><ul>${rows.join("")}</ul></section>`;
}

function showError(msg) {
  const el = document.getElementById("seasonCalendarError");
  if (!el) return;
  el.textContent = msg;
  el.style.display = "block";
}

async function loadSeasonLabel() {
  const { data } = await supabase
    .from("competition_seasons")
    .select("label")
    .eq("is_current", true)
    .maybeSingle();
  return formatSeasonStripLabel(data?.label);
}

async function renderPage(user) {
  const root = document.getElementById("seasonCalendarRoot");
  if (!root) return;

  root.innerHTML = `<p class="sc-loading">Loading season calendar…</p>`;

  const status = await loadCalendarStatus(supabase);
  const [calendarMonths, live, club, seasonLabel, comps] = await Promise.all([
    loadSeasonCalendarMonths(supabase),
    loadLiveOverlays(status),
    loadClubFixturesByMonth(user),
    loadSeasonLabel(),
    loadActiveSeasonCompetitions(),
  ]);

  const ctx = {
    status,
    calendarMonths,
    live,
    club,
    activeCups: comps.activeCups,
    activeCupsLoaded: comps.activeCupsLoaded,
    hasPlayoffs: comps.hasPlayoffs,
  };
  const monthLabel = navGpslMonthDisplay(status);
  const meta = document.getElementById("seasonCalendarMeta");
  if (meta) {
    const bits = [seasonLabel];
    if (monthLabel) bits.push(`Current: ${monthLabel}`);
    if (club.clubShort) bits.push(`Your club: ${club.clubShort}`);
    if (live.myNation?.name || live.myNation?.code) {
      bits.push(`Nation: ${live.myNation.name || live.myNation.code}`);
    }
    bits.push(
      live.transferLiveOpen
        ? "Transfer window is open now"
        : "Transfer window is closed now"
    );
    meta.textContent = bits.filter(Boolean).join(" · ");
  }

  const calSyncBtn = document.getElementById("seasonCalendarIcsBtn");
  if (calSyncBtn) {
    const events = (calendarMonths || []).flatMap((row) =>
      gpslMonthEvents({
        month: row.gpsl_month,
        seasonLabel,
        unlockAt: row.unlock_at,
        lockAt: row.lock_at,
      })
    );
    calSyncBtn.hidden = events.length === 0;
    calSyncBtn.onclick = () => {
      if (!downloadIcs("gpsl-season-months.ics", events)) {
        const err = document.getElementById("seasonCalendarError");
        if (err) err.textContent = "No month unlock/lock times to export yet.";
      }
    };
  }

  root.innerHTML =
    renderUpcomingStrip(live) +
    `<div class="sc-grid">` +
    SEASON_MONTH_ORDER.map((mk) => {
      const ahead = (live.seasonBreaks || []).filter(
        (b) => String(b.play_gpsl_month || "").toLowerCase() === mk
      );
      return ahead.map((b) => renderBreakCard(b, ctx)).join("") + renderMonthCard(mk, ctx);
    }).join("") +
    `</div>` +
    `<p class="sc-footnote">` +
    `Click a bullet for details and links. League matchdays: Aug 1–3, then four per month Sep–Apr, May 36–38. ` +
    `Playoffs is Week 11 after May (promotion/relegation ties). Cup rounds follow the published schedule. ` +
    `World Cup qualifying appears in its GPSL months; standard finals use the Pre-Season card; popup single-season finals/KO stay in March–May.` +
    ` <span class="sc-build">Calendar build 20260813-preseason</span>` +
    `</p>`;

  wireBulletToggles(root);

  const current = SEASON_MONTH_ORDER.find((mk) => isCurrentMonth(mk, status));
  if (current) {
    const el = document.getElementById(`month-${current}`);
    if (el) {
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }
}

async function main() {
  await initGlobal();
  const user = await getAuthUserFast();
  if (!user) {
    showError("Sign in to view the season calendar.");
    const root = document.getElementById("seasonCalendarRoot");
    if (root) root.innerHTML = "";
    return;
  }
  try {
    await renderPage(user);
  } catch (err) {
    console.error(err);
    showError(err?.message || "Could not load season calendar.");
  }
}

main();
