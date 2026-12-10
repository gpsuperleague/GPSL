import { supabase, initGlobal, isGpslAdminUser } from "./global.js";
import {
  resolveAdminClubContext,
  mountAdminClubPicker,
} from "./staff_club_preview.js?v=20261111-admin-preview";
import { initGpslInfoTips } from "./gpsl_info_tips.js";
import { loadClubsMap, clubWithOwnerHtml, fixtureOwnerOccupancy, stadiumName, ingameStadiumNoteHtml } from "./clubs_lookup.js?v=20261204-ingame";
import {
  loadCurrentSeason,
  formatFixtureScore,
  GPSL_MONTH_LABELS,
  GPSL_MONTH_ORDER,
  CUP_LABELS,
  DIVISION_LABELS,
  canSubmitResult,
  canSimulateMatchResult,
  needsInboxConfirm,
  fixtureInvolvesClub,
  leagueBadgeHtml,
  isFixtureMonthPlayable,
} from "./competition.js?v=20261130-break-play";
import {
  formatWeatherChipHtml,
  formatPitchChipHtml,
  formatKitSeasonLabel,
  formatFixtureContinentStackedHtml,
  fixtureStadiumLabelStackedHtml,
} from "./competition_conditions.js?v=20261204-ingame2";
import { matchdaySeasonDecorHtml } from "./matchday_season_decor.js?v=20261030-intl";
import { attachFixtureChallengeHints } from "./fixture_challenge_hints.js?v=20261207-challenge-host";
import {
  loadCalendarStatus,
  loadSeasonCalendarMonths,
} from "./competition_calendar.js";
import { loadHolidayPlayContext } from "./owner_holidays.js";
import {
  scheduleActionLabel,
  fixtureOpponentIsInactive,
  vacantOpponentKickoffNoteHtml,
  isCatchUpFixture,
  isDisciplineDelayedFixture,
  enrichDisciplineDelayedFlags,
  catchUpBadgeHtml,
  delayedBadgeHtml,
  fixtureListMonthBucket,
  fixtureNewOwnerArrangeGrace,
  newOwnerGraceKickoffNoteHtml,
  fixtureHolidayArrangeNote,
  holidayKickoffNoteHtml,
  fixtureExpiryWarningHtml,
  finalPlayCutoffDateHtml,
  formatKickoff,
  setSeasonCalendarMonths,
} from "./match_scheduling.js?v=20261209-delay-expose";
import { loadTvFixtureIds, tvFixtureBadgeHtml } from "./tv_fixtures.js";
import {
  downloadIcs,
  fixtureKickoffEvent,
  fixtureKickoffFilename,
} from "./calendar_ics.js?v=20261020-ics-teams";
import {
  loadMatchSimStatus,
  matchSimBannerHtml,
  matchSimButtonHtml,
  matchSimActionsHtml,
  wireMatchSimBannerToggle,
  wireMatchSimButtons,
  runMatchSimulation,
  showMatchSimFailure,
} from "./match_sim_ui.js?v=20260924-sim-notice";
import { loadMyNation, loadInternationalFixtures } from "./international.js";
import { matchCentreButtonHtml } from "./match_centre_link.js";
import {
  loadFixtureMatchVideos,
  loadMatchVideoReportedSides,
  loadMatchVideoAdminClearedSides,
  matchVideoTicksHtml,
  MATCH_VIDEO_TICK_CSS,
  wireMatchVideoReportButtons,
} from "./match_videos_ui.js?v=20261129-report-week";
import { resolveKitImageSrc } from "./club_kits_common.js";

let myClub = { short: null, name: null };
/** Clubs in the same division, excluding this club. */
let leagueMates = [];
/** "" = every fixture. Otherwise a league club short name: only meetings with them. */
let opponentFilter = "";
let playFilter = "";
/** @type {Map<string, { home_url?: string|null, away_url?: string|null }>} */
let matchVideoMap = new Map();
/** @type {Set<string>} */
let matchVideoReportedSides = new Set();
/** @type {Set<string>} */
let matchVideoAdminCleared = new Set();
let videoAdmin = false;

function ensureMatchVideoStyles() {
  let el = document.getElementById("matchVideoTickStyles");
  if (!el) {
    el = document.createElement("style");
    el.id = "matchVideoTickStyles";
    document.head.appendChild(el);
  }
  el.textContent = MATCH_VIDEO_TICK_CSS;
}
let myNationCode = null;
/** @type {Map<string, string>} nation code → owner club ShortName */
let nationOwnerClubMap = new Map();
let currentSeasonId = null;
let calendarStatus = null;
let holidayContext = null;
/** @type {any[]} */
let lastFixtures = [];
/** @type {{ enabled: boolean, isAdmin: boolean, isStaff?: boolean, error: string|null }} */
let matchSimStatus = { enabled: false, isAdmin: false, isStaff: false, error: null };
let adminPreview = false;

function showError(msg) {
  const el = document.getElementById("clubFixturesError");
  if (!el) return;
  if (!msg) {
    showMatchSimFailure(el, null);
    el.textContent = "";
    el.classList.remove("is-plain");
    return;
  }
  // Plain text fallback (non-sim errors)
  el.classList.add("is-plain");
  el.innerHTML = "";
  el.textContent = msg;
  el.hidden = false;
  el.style.display = "block";
}

function showSimFailure(err) {
  const el = document.getElementById("clubFixturesError");
  if (!el) return;
  el.classList.remove("is-plain");
  showMatchSimFailure(el, err?.simFailure || err);
}

function ordinal(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "—";
  const mod100 = x % 100;
  const mod10 = x % 10;
  if (mod100 >= 11 && mod100 <= 13) return `${x}th`;
  if (mod10 === 1) return `${x}st`;
  if (mod10 === 2) return `${x}nd`;
  if (mod10 === 3) return `${x}rd`;
  return `${x}th`;
}

function formatAttendance(n) {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  return Number(n).toLocaleString("en-GB");
}

function competitionLabel(f) {
  if (f._intl) {
    if (f.phase === "qualifying") return "WC Qualifying";
    if (f.phase === "finals_group") return "WC Finals";
    if (f.phase === "knockout") {
      const stage = String(f.knockout_stage || "").toUpperCase() || "KO";
      return `WC ${stage}`;
    }
    return "World Cup";
  }
  if (f.competition_type === "cup") {
    const cup = CUP_LABELS[f.cup_code] || f.cup_code || "Cup";
    const round = f.cup_round ? ` · R${f.cup_round}` : "";
    const match = f.cup_match ? ` M${f.cup_match}` : "";
    return `${cup}${round}${match}`;
  }
  return DIVISION_LABELS[f.division] || f.division || "League";
}

function formatContributions(contributions) {
  const rows = Array.isArray(contributions) ? contributions : [];
  const scorers = rows.filter((r) => (r.goals || 0) > 0);
  const assisters = rows.filter((r) => (r.assists || 0) > 0);
  const potm = rows.find((r) => r.is_player_of_match);
  const yellows = rows.filter((r) => r.yellow_card);
  const reds = rows.filter((r) => r.red_card);

  const fmtList = (list, field) =>
    list
      .map((r) => {
        const n = r[field] || 0;
        const name = r.player_name || r.player_id || "—";
        return n > 1 ? `${name} (${n})` : name;
      })
      .join(", ") || "—";

  const fmtNames = (list) =>
    list.map((r) => r.player_name || r.player_id || "—").join(", ") || "—";

  return {
    scorers: fmtList(scorers, "goals"),
    assists: fmtList(assisters, "assists"),
    potm: potm ? potm.player_name || potm.player_id : "—",
    yellows: fmtNames(yellows),
    reds: fmtNames(reds),
  };
}

function formatInjuries(injuries) {
  const rows = Array.isArray(injuries) ? injuries : [];
  if (!rows.length) return "—";
  return rows
    .map((r) => {
      const name = r.player_name || r.player_id || "—";
      const label = r.label || "Injury";
      const sev = r.severity ? ` (${r.severity})` : "";
      return `${name} — ${label}${sev}`;
    })
    .join("; ");
}

function escapeAttr(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

/** Small kit thumb left of a club name. Away falls back to third if away PNG missing. */
function fixtureKitHtml(clubShort, kind) {
  const short = String(clubShort || "").trim();
  if (!short) return "";
  const src = resolveKitImageSrc(null, short, kind);
  const label =
    kind === "home" ? "Home kit" : kind === "away" ? "Away kit" : "Third kit";
  const thirdSrc =
    kind === "away" ? resolveKitImageSrc(null, short, "third") : null;
  const onError = thirdSrc
    ? `if(!this.dataset.fb){this.dataset.fb='1';this.src='${escapeAttr(thirdSrc)}';this.alt='Third kit';}else{this.classList.add('fixture-kit--missing');}`
    : `this.classList.add('fixture-kit--missing');`;
  return `<img class="fixture-kit" src="${escapeAttr(src)}" alt="${escapeAttr(label)}" title="${escapeAttr(label)}" loading="lazy" width="28" height="28" onerror="${onError}">`;
}

function matchLineHtml(f) {
  const homeCls =
    (f.home_club_short_name || "").toUpperCase() === (myClub.short || "").toUpperCase()
      ? "mine"
      : "";
  const awayCls =
    (f.away_club_short_name || "").toUpperCase() === (myClub.short || "").toUpperCase()
      ? "mine"
      : "";
  return `
    <span class="fixture-side ${homeCls}">${fixtureKitHtml(f.home_club_short_name, "home")}${clubWithOwnerHtml(f.home_club_name, f.home_club_short_name, "block")}</span>
    <span style="color:#666;margin:0 4px;">vs</span>
    <span class="fixture-side ${awayCls}">${fixtureKitHtml(f.away_club_short_name, "away")}${clubWithOwnerHtml(f.away_club_name, f.away_club_short_name, "block")}</span>
    ${matchCentreButtonHtml(f)}
  `;
}

function canShowSimButtons(f) {
  const occ = fixtureOwnerOccupancy(
    f.home_club_short_name,
    f.away_club_short_name
  );
  if (occ.isVacantVsVacant) {
    return matchSimStatus.isStaff === true || matchSimStatus.isAdmin === true;
  }
  return true;
}

async function enrichManualBlackBoxFlags(fixtures) {
  const list = fixtures || [];
  if (list.some((f) => typeof f.manual_black_box === "boolean")) {
    return list.map((f) => ({
      ...f,
      manual_black_box: f.manual_black_box === true,
    }));
  }
  const ids = list
    .map((f) => Number(f.id))
    .filter((id) => Number.isFinite(id));
  if (!ids.length) return list;
  try {
    const { data, error } = await supabase.rpc("fixtures_manual_black_box_map", {
      p_fixture_ids: ids,
    });
    if (error || !data || typeof data !== "object") {
      if (error) console.warn("fixtures_manual_black_box_map:", error.message);
      return list;
    }
    return list.map((f) => ({
      ...f,
      manual_black_box: data[String(f.id)] === true,
    }));
  } catch (err) {
    console.warn("enrichManualBlackBoxFlags:", err);
    return list;
  }
}

function actionHtml(f) {
  if (adminPreview) {
    if (f.status === "played") {
      return `<a href="match_report.html?fixture=${f.id}" class="btn-link secondary">Match details</a>`;
    }
    return "";
  }
  if (!myClub.short || !fixtureInvolvesClub(f, myClub)) return "";

  const url = `matchday.html?fixture=${encodeURIComponent(String(f.id))}`;
  const parts = [];

  if (canSubmitResult(f, myClub, calendarStatus, holidayContext)) {
    parts.push(`<a href="${url}" class="btn-link">Enter result</a>`);
  } else if (needsInboxConfirm(f, myClub)) {
    parts.push(`<a href="${url}" class="btn-link secondary">Confirm result</a>`);
  } else if (f.manual_black_box === true && f.status !== "played") {
    parts.push(`<a href="${url}" class="btn-link secondary">Manual arrange · Match Day</a>`);
  } else if (
    f.status !== "played" &&
    fixtureOpponentIsInactive(f, myClub.short)
  ) {
    // Walkover note on the card — no propose/reply
  } else {
    const sched = scheduleActionLabel(f, myClub.short);
    if (
      sched &&
      f.status !== "played" &&
      !sched.vacantWalkover &&
      !sched.newOwnerGrace
    ) {
      const cls = sched.muted ? "btn-link secondary" : "btn-link";
      parts.push(`<a href="${sched.href}" class="${cls}">${sched.label}</a>`);
    } else if (f.status === "played") {
      parts.push(`<a href="${url}" class="btn-link secondary">Match details</a>`);
    }
  }

  if (
    f.status === "scheduled" &&
    !parts.some((html) => html.includes("fixture_schedule.html"))
  ) {
    parts.push(
      `<a href="fixture_schedule.html?fixture=${encodeURIComponent(String(f.id))}" class="btn-link secondary">Schedule</a>`
    );
  }

  if (
    matchSimStatus.enabled &&
    f.status === "scheduled" &&
    !f.submission_id &&
    !needsInboxConfirm(f, myClub) &&
    canShowSimButtons(f)
  ) {
    const canSim = canSimulateMatchResult(
      f,
      myClub,
      calendarStatus,
      holidayContext
    );
    parts.push(
      matchSimButtonHtml(f.id, {
        disabled: !canSim,
        title: canSim
          ? ""
          : "Available when this fixture’s GPSL month is active",
      })
    );
  }

  if (f.schedule_status === "agreed" && f.agreed_kickoff_at && f.status !== "played") {
    parts.push(
      `<button type="button" class="btn-link secondary cal-ics-btn" data-cal-fixture="${f.id}">Add to calendar</button>`
    );
    const checked = f.calendar_added ? " checked" : "";
    const onCls = f.calendar_added ? " is-on" : "";
    parts.push(
      `<label class="cal-added-label${onCls}" title="Manual reminder — only you see this tick">` +
        `<input type="checkbox" class="cal-added-cb" data-cal-mark="${f.id}"${checked}>` +
        `Added to calendar` +
      `</label>`
    );
  }

  return parts.join(" ");
}

function agreedKickoffHtml(f) {
  if (!f?.agreed_kickoff_at) return "";
  const when = formatKickoff(f.agreed_kickoff_at);
  if (!when || when === "—") return "";
  return `<div class="fixture-kickoff"><span class="ko-status ko-status--agreed">Kick-off agreed · ${escapeHtml(when)} UK</span></div>`;
}

function fixtureCardHtml(f) {
  if (f._intl) return intlFixtureCardHtml(f);

  const isLeague = f.competition_type === "league";
  const badgeCls = isLeague ? "league" : "cup";
  const ha = f.is_home ? "Home" : "Away";
  const score = formatFixtureScore(f, myClub);
  const weather = formatWeatherChipHtml(f.weather);
  const pitch = formatPitchChipHtml(f.pitch_condition);
  const kitLabel = f.kit_season ? formatKitSeasonLabel(f.kit_season) : "";
  const continent = formatFixtureContinentStackedHtml(f);
  const stadium =
    fixtureStadiumLabelStackedHtml(
      f,
      myClub.short,
      stadiumName(f.home_club_short_name)
    ) + ingameStadiumNoteHtml(f.home_club_short_name);
  const occ = fixtureOwnerOccupancy(
    f.home_club_short_name,
    f.away_club_short_name
  );
  const simClass = [
    occ.involvesSeasonAbsent ? " fixture-card--absent" : "",
    occ.isPartialVacant
      ? " fixture-card--sim"
      : occ.isVacantVsVacant
        ? " fixture-card--vacant-pair"
        : "",
  ].join("");
  const activeMonth =
    calendarStatus?.calendar_configured && calendarStatus.active_gpsl_month
      ? String(calendarStatus.active_gpsl_month).toLowerCase()
      : null;
  const monthBucket = fixtureListMonthBucket(f, activeMonth);
  const rollBadge = [
    isDisciplineDelayedFixture(f) ? delayedBadgeHtml() : "",
    !isDisciplineDelayedFixture(f) && isCatchUpFixture(f) ? catchUpBadgeHtml() : "",
    monthBucket.rolled && !isDisciplineDelayedFixture(f) && !isCatchUpFixture(f)
      ? `<span class="catch-up-badge" title="Still registered to ${
          GPSL_MONTH_LABELS[monthBucket.originalMonth] || monthBucket.originalMonth
        } for deadlines">From ${
          GPSL_MONTH_LABELS[monthBucket.originalMonth] || monthBucket.originalMonth
        }</span>`
      : monthBucket.rolled && monthBucket.originalMonth !== monthBucket.displayMonth
        ? `<span class="roll-origin-note" title="Stored play month for rules">Originally ${
            GPSL_MONTH_LABELS[monthBucket.originalMonth] || monthBucket.originalMonth
          }</span>`
        : "",
  ].join("");
  const simBadge = [
    occ.involvesSeasonAbsent
      ? `<span class="fixture-badge absent" title="Owner on season absence — fixtures awarded to the active club (like vacant)">Away</span>`
      : "",
    occ.isPartialVacant
      ? `<span class="fixture-badge sim" title="One club has no active owner — owned club awarded 3–0 at month end">Walkover</span>`
      : occ.isVacantVsVacant
        ? `<span class="fixture-badge sim-vacant" title="Neither club has an owner">Vacant vs vacant</span>`
        : "",
    rollBadge,
  ].join("");

  const forOwnedWalkover =
    Boolean(myClub.short) && fixtureOpponentIsInactive(f, myClub.short, occ);
  const walkoverSeasonAbsent = forOwnedWalkover
    ? String(f.home_club_short_name || "").toUpperCase() ===
      String(myClub.short || "").toUpperCase()
      ? occ.awayAbsent
      : occ.homeAbsent
    : occ.involvesSeasonAbsent && !occ.isPartialVacant;
  const statusLower = String(f.schedule_status || "").toLowerCase();
  const newOwnerGrace =
    f.status !== "played" &&
    !(occ.isPartialVacant || occ.involvesSeasonAbsent) &&
    statusLower !== "agreed"
      ? fixtureNewOwnerArrangeGrace(f)
      : null;
  const holidayNote =
    !newOwnerGrace &&
    f.status !== "played" &&
    !(occ.isPartialVacant || occ.involvesSeasonAbsent) &&
    statusLower !== "agreed" &&
    statusLower !== "negotiating"
      ? fixtureHolidayArrangeNote(f)
      : null;
  const walkoverNote =
    f.status !== "played" &&
    (occ.isPartialVacant || occ.involvesSeasonAbsent) &&
    !occ.isVacantVsVacant
      ? `<div class="fixture-walkover-note">${vacantOpponentKickoffNoteHtml({
          forOwnedClub: forOwnedWalkover,
          catchUp: isCatchUpFixture(f),
          seasonAbsent: Boolean(walkoverSeasonAbsent),
        })}</div>`
      : newOwnerGrace
        ? `<div class="fixture-walkover-note">${newOwnerGraceKickoffNoteHtml(
            newOwnerGrace,
            { catchUp: isCatchUpFixture(f) }
          )}</div>`
        : holidayNote
          ? `<div class="fixture-walkover-note">${holidayKickoffNoteHtml(
              holidayNote,
              { catchUp: isCatchUpFixture(f) }
            )}</div>`
          : "";
  const expiryWarn =
    f.status !== "played" ? finalPlayCutoffDateHtml(f) + fixtureExpiryWarningHtml(f) : "";

  let playedBlock = "";
  if (f.status === "played") {
    const { scorers, assists, potm, yellows, reds } = formatContributions(
      f.match_contributions
    );
    const injuries = formatInjuries(f.match_injuries);
    const leaguePos =
      isLeague && f.league_position != null
        ? `${ordinal(f.league_position)} in ${DIVISION_LABELS[f.division] || f.division}`
        : null;

    playedBlock = `
      <div class="played-details">
        <div>
          <div class="label">Attendance</div>
          <div class="value">${formatAttendance(f.attendance)}</div>
        </div>
        ${
          leaguePos
            ? `<div>
          <div class="label">League position</div>
          <div class="value">${leaguePos}</div>
        </div>`
            : ""
        }
        <div>
          <div class="label">Scorers</div>
          <div class="value">${scorers}</div>
        </div>
        <div>
          <div class="label">Assists</div>
          <div class="value">${assists}</div>
        </div>
        <div>
          <div class="label">Player of the match</div>
          <div class="value potm">${potm === "—" ? potm : `⭐ ${potm}`}</div>
        </div>
        <div>
          <div class="label">Yellow cards</div>
          <div class="value card-yellow">${yellows}</div>
        </div>
        <div>
          <div class="label">Red cards</div>
          <div class="value card-red">${reds}</div>
        </div>
        <div>
          <div class="label">Injuries</div>
          <div class="value injury">${injuries}</div>
        </div>
      </div>
    `;
  }

  const mdLabel =
    f.competition_type === "league"
      ? `MD ${f.matchday}`
      : competitionLabel(f);

  return `
    <div class="fixture-card${simClass}">
      <div class="fixture-top">
        <span class="fixture-badge ${badgeCls}">${leagueBadgeHtml(f.division || f.cup_code, { size: "xs" })}${competitionLabel(f)}</span>
        ${tvFixtureBadgeHtml(f.id)}
        ${simBadge}
        <span class="fixture-match">${matchLineHtml(f)}</span>
        <span class="fixture-score">${score}${matchVideoTicksHtml(matchVideoMap.get(String(f.id)), {
          fixtureId: f.id,
          fixture: f,
          myClubShort: myClub.short,
          allowReport: Boolean(myClub.short) || videoAdmin,
          reportedSides: matchVideoReportedSides,
          adminView: videoAdmin,
          clearedSides: matchVideoAdminCleared,
        })}<span class="fixture-challenge-host" data-fixture-id="${f.id}"${f.status === "played" || f.played ? " data-fixture-played" : ""}></span></span>
      </div>
      <div class="fixture-meta">
        <span><b>${mdLabel}</b></span>
        <span><b>${ha}</b></span>
        <span>${stadium}</span>
        <span class="fixture-continent">${continent}</span>
      </div>
      ${agreedKickoffHtml(f)}
      <div class="conditions-row">
        ${kitLabel ? `<span class="kit">Kit: ${escapeHtml(kitLabel)}</span><span style="color:#555;margin:0 6px;">·</span>` : ""}
        <span class="weather">Weather: ${weather}</span>
        <span style="color:#555;margin:0 6px;">·</span>
        <span class="pitch">Pitch: ${pitch}</span>
      </div>
      ${playedBlock}
      ${walkoverNote}
      ${expiryWarn ? `<div class="fixture-walkover-note">${expiryWarn}</div>` : ""}
      <div class="fixture-actions">${actionHtml(f)}</div>
    </div>
  `;
}

function nationWithOwnerHtml(nationName, nationCode) {
  const code = String(nationCode || "").toUpperCase();
  const clubShort = nationOwnerClubMap.get(code) || null;
  if (clubShort) {
    return clubWithOwnerHtml(nationName || code || "—", clubShort, "block");
  }
  const name = escapeHtml(nationName || code || "—");
  return `<span class="fixture-club"><span class="fixture-club-name">${name}</span><span class="club-owner-tag club-owner-tag--vacant">Vacant</span></span>`;
}

function intlFixtureCardHtml(f) {
  const mine = String(myNationCode || "").toUpperCase();
  const homeCode = String(f.home_nation || "").toUpperCase();
  const awayCode = String(f.away_nation || "").toUpperCase();
  const homeMine = mine && homeCode === mine;
  const awayMine = mine && awayCode === mine;
  const ha = homeMine ? "Home" : awayMine ? "Away" : "Intl";
  const homeName = f.home_nation_name || f.home_nation || "?";
  const awayName = f.away_nation_name || f.away_nation || "?";
  const score =
    f.played || f.status === "played"
      ? `${f.home_goals ?? 0}–${f.away_goals ?? 0}`
      : "–";
  const groupBit = f.group_code ? `Group ${f.group_code}` : null;
  const weekBit = f.week_in_month != null ? `Week ${f.week_in_month}` : null;
  const kickoff = f.agreed_kickoff_at
    ? `Kick-off agreed · ${formatKickoff(f.agreed_kickoff_at)} UK`
    : f.schedule_status === "agreed"
      ? "Kick-off agreed"
      : "Arrange on matchday";
  const canSimMonth = isFixtureMonthPlayable(
    f,
    myClub,
    calendarStatus,
    null
  );
  const href = `international_matchday.html?fixture=${encodeURIComponent(f.id)}`;

  return `
    <div class="fixture-card fixture-card--intl">
      <div class="fixture-top">
        <span class="fixture-badge intl">${competitionLabel(f)}</span>
        <span class="fixture-match">
          <span class="${homeMine ? "mine" : ""}">${nationWithOwnerHtml(homeName, homeCode)}</span>
          &nbsp;vs&nbsp;
          <span class="${awayMine ? "mine" : ""}">${nationWithOwnerHtml(awayName, awayCode)}</span>
        </span>
        <span class="fixture-score">${escapeHtml(score)}</span>
      </div>
      <div class="fixture-meta">
        <span><b>${ha}</b></span>
        ${groupBit ? `<span><b>${escapeHtml(groupBit)}</b></span>` : ""}
        ${weekBit ? `<span>${escapeHtml(weekBit)}</span>` : ""}
        <span>${escapeHtml(kickoff)}</span>
      </div>
      <div class="fixture-actions">
        <a class="btn-link" href="${href}">Open matchday</a>
        <a class="btn-link secondary" href="world_cup.html">World Cup</a>
        ${
          !f.played && matchSimStatus.enabled
            ? matchSimActionsHtml(f.id, {
                disabled: !canSimMonth,
                title: canSimMonth
                  ? "International match simulation (same engine as league/cup)"
                  : "Available when this fixture’s GPSL month is active",
              })
            : ""
        }
      </div>
    </div>
  `;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadNationOwnerClubs() {
  nationOwnerClubMap = new Map();
  const { data, error } = await supabase
    .from("international_nations_public")
    .select("code, owner_club");
  if (error) {
    console.warn("international_nations_public:", error);
    return;
  }
  for (const row of data || []) {
    const code = String(row?.code || "").toUpperCase();
    const club = String(row?.owner_club || "").trim();
    if (code && club) nationOwnerClubMap.set(code, club);
  }
}

async function loadMyInternationalFixtures(seasonId) {
  if (!myNationCode) return [];
  const rows = await loadInternationalFixtures(null, null, supabase);
  const nation = String(myNationCode).toUpperCase();
  const seasonNum = seasonId != null ? Number(seasonId) : null;
  return (rows || [])
    .filter((f) => {
      const home = String(f.home_nation || "").toUpperCase();
      const away = String(f.away_nation || "").toUpperCase();
      if (home !== nation && away !== nation) return false;
      if (seasonNum != null && f.season_id != null && Number(f.season_id) !== seasonNum) {
        return false;
      }
      return true;
    })
    .map((f) => ({
      ...f,
      _intl: true,
      competition_type: "international",
      gpsl_month: String(f.gpsl_month || "").toLowerCase() || "may",
      matchday: Number(f.match_no) || 0,
      status: f.played ? "played" : f.status || "scheduled",
    }));
}

function mergeFixtureActions(rpcRows, publicRows) {
  const byId = new Map((publicRows || []).map((f) => [f.id, f]));
  const actionFields = [
    "submission_id",
    "submission_status",
    "submitted_by_club",
    "proposed_home_goals",
    "proposed_away_goals",
    "proposed_et_home_goals",
    "proposed_et_away_goals",
    "proposed_pen_winner_club",
    "schedule_status",
    "agreed_kickoff_at",
    "schedule_pending_proposal_id",
    "schedule_response_due_at",
    "schedule_response_required_club",
    "schedule_home_proposal_count",
    "schedule_away_proposal_count",
    "schedule_discord_hint",
    "home_checked_in",
    "away_checked_in",
    "manual_black_box",
    "is_catch_up",
    "is_admin_replay",
    "discipline_delayed",
  ];

  return (rpcRows || []).map((f) => {
    const pub = byId.get(f.id);
    if (!pub) return f;
    const merged = { ...f };
    for (const key of actionFields) {
      if (pub[key] !== undefined) merged[key] = pub[key];
    }
    return merged;
  });
}

async function loadPublicFixturesForClub() {
  const { data, error } = await supabase.from("competition_fixtures_public").select("*");
  if (error) {
    console.warn("competition_fixtures_public:", error);
    return [];
  }
  const key = (myClub.short || "").trim().toUpperCase();
  return (data || []).filter(
    (f) =>
      (f.home_club_short_name || "").trim().toUpperCase() === key ||
      (f.away_club_short_name || "").trim().toUpperCase() === key
  );
}

function groupByMonth(fixtures) {
  const monthSort = Object.fromEntries(GPSL_MONTH_ORDER.map((m, i) => [m, i]));
  const groups = new Map();
  const active =
    calendarStatus?.calendar_configured && calendarStatus.active_gpsl_month
      ? String(calendarStatus.active_gpsl_month).toLowerCase()
      : null;

  for (const f of fixtures) {
    const bucket = fixtureListMonthBucket(f, active);
    const key = bucket.displayMonth || "unknown";
    if (!groups.has(key)) {
      groups.set(key, {
        gpsl_month: key,
        sort: monthSort[key] ?? f.gpsl_month_sort ?? 99,
        fixtures: [],
      });
    }
    groups.get(key).fixtures.push({
      ...f,
      _listMonth: bucket.displayMonth,
      _originalMonth: bucket.originalMonth,
      _rolledMonth: bucket.rolled,
    });
  }

  return [...groups.values()]
    .sort((a, b) => a.sort - b.sort)
    .map((g) => {
      g.fixtures.sort((a, b) => {
        const aIntl = a._intl ? 1 : 0;
        const bIntl = b._intl ? 1 : 0;
        if (aIntl !== bIntl) return bIntl - aIntl; // internationals first in month
        return (a.matchday || 0) - (b.matchday || 0) || a.id - b.id;
      });
      return g;
    });
}

function requestedClubFixturesMonth() {
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get("month") || "").trim().toLowerCase();
  return raw || null;
}

function activeClubFixturesMonth() {
  const requested = requestedClubFixturesMonth();
  if (requested) return requested;
  if (calendarStatus?.calendar_configured && calendarStatus.active_gpsl_month) {
    return String(calendarStatus.active_gpsl_month).toLowerCase();
  }
  return null;
}

function clubKey(value) {
  return String(value || "").trim().toUpperCase();
}

function opponentName() {
  const club = leagueMates.find((c) => clubKey(c.short) === clubKey(opponentFilter));
  return club?.name || opponentFilter;
}

function fixtureIsPlayed(f) {
  return f?.played === true || String(f?.status || "").toLowerCase() === "played";
}

function fixturesAgainstOpponent(fixtures) {
  let rows = fixtures || [];
  if (opponentFilter) {
    rows = rows.filter((f) => fixtureInvolvesClub(f, { short: opponentFilter }));
  }
  if (playFilter === "played") rows = rows.filter((f) => fixtureIsPlayed(f));
  else if (playFilter === "unplayed") rows = rows.filter((f) => !fixtureIsPlayed(f));
  return rows;
}

function renderOpponentFilter() {
  const bar = document.getElementById("clubFixtureFilters");
  if (!bar) return;
  bar.replaceChildren();
  const label = document.createElement("label");
  label.className = "fixture-filter";
  label.htmlFor = "clubOpponentFilter";
  label.textContent = "When you play";
  const sel = document.createElement("select");
  sel.id = "clubOpponentFilter";
  sel.title = "Pick a club from your league to see your matches against them.";
  const all = document.createElement("option");
  all.value = "";
  all.textContent = "All opponents";
  sel.appendChild(all);
  for (const club of leagueMates) {
    const opt = document.createElement("option");
    opt.value = club.short;
    opt.textContent = club.name;
    sel.appendChild(opt);
  }
  if (
    opponentFilter &&
    !leagueMates.some((c) => clubKey(c.short) === clubKey(opponentFilter))
  ) {
    opponentFilter = "";
  }
  sel.value = opponentFilter;
  sel.onchange = () => {
    opponentFilter = sel.value;
    renderFixtures(lastFixtures);
  };
  label.appendChild(sel);
  bar.appendChild(label);

  const playLabel = document.createElement("label");
  playLabel.className = "fixture-filter";
  playLabel.htmlFor = "clubPlayFilter";
  playLabel.textContent = "Matches";
  const playSel = document.createElement("select");
  playSel.id = "clubPlayFilter";
  playSel.title = "Show every match, only results already in, or matches still to play.";
  for (const [value, text] of [
    ["", "Played and unplayed"],
    ["played", "Played"],
    ["unplayed", "Unplayed"],
  ]) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = text;
    playSel.appendChild(opt);
  }
  playSel.value = playFilter;
  playSel.onchange = () => {
    playFilter = playSel.value;
    renderFixtures(lastFixtures);
  };
  playLabel.appendChild(playSel);
  bar.appendChild(playLabel);
}

async function loadLeagueMates() {
  leagueMates = [];
  const { data, error } = await supabase
    .from("competition_club_season_public")
    .select("club_short_name, club_name, division");
  if (error) {
    console.warn("club_fixtures league mates:", error);
    renderOpponentFilter();
    return;
  }
  const mine = clubKey(myClub.short);
  const me = (data || []).find((r) => clubKey(r.club_short_name) === mine);
  const division = me?.division || "";
  leagueMates = (data || [])
    .filter(
      (r) =>
        r.club_short_name &&
        division &&
        r.division === division &&
        clubKey(r.club_short_name) !== mine
    )
    .map((r) => ({
      short: r.club_short_name,
      name: r.club_name || r.club_short_name,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  renderOpponentFilter();
}

function fixtureCalMeta(f) {
  const home = f?.home_club_name || f?.home_club_short_name;
  const away = f?.away_club_name || f?.away_club_short_name;
  return {
    home,
    away,
    competitionLabel: competitionLabel(f),
    matchday: f?.matchday,
    competition_type: f?.competition_type,
  };
}

function downloadAgreedKickoffs(fixtures) {
  const agreed = (fixtures || []).filter(
    (f) => f.schedule_status === "agreed" && f.agreed_kickoff_at && f.status !== "played"
  );
  const events = agreed
    .map((f) =>
      fixtureKickoffEvent({
        id: f.id,
        kickoffAt: f.agreed_kickoff_at,
        ...fixtureCalMeta(f),
      })
    )
    .filter(Boolean);
  if (!events.length) {
    showError("No agreed kick-offs to add yet.");
    return;
  }
  showError("");
  downloadIcs("gpsl-my-fixtures.ics", events);
}

function wireCalendarButtons(root) {
  root?.querySelectorAll("[data-cal-fixture]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-cal-fixture");
      const f = lastFixtures.find((row) => String(row.id) === String(id));
      if (!f?.agreed_kickoff_at) return;
      const meta = fixtureCalMeta(f);
      const ev = fixtureKickoffEvent({
        id: f.id,
        kickoffAt: f.agreed_kickoff_at,
        ...meta,
      });
      downloadIcs(fixtureKickoffFilename(meta), [ev]);
    });
  });
  root?.querySelectorAll(".cal-added-cb").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const id = Number(cb.getAttribute("data-cal-mark"));
      const added = !!cb.checked;
      const label = cb.closest(".cal-added-label");
      cb.disabled = true;
      const { data, error } = await supabase.rpc("club_fixture_calendar_mark_set", {
        p_fixture_id: id,
        p_added: added,
      });
      cb.disabled = false;
      if (error) {
        cb.checked = !added;
        showError(error.message || "Could not save calendar mark");
        return;
      }
      showError("");
      const f = lastFixtures.find((row) => Number(row.id) === id);
      if (f) f.calendar_added = data?.calendar_added ?? added;
      if (label) label.classList.toggle("is-on", !!cb.checked);
    });
  });
  const bulk = document.getElementById("clubFixturesCalBulk");
  if (bulk) {
    bulk.onclick = () => downloadAgreedKickoffs(lastFixtures);
  }
}

async function simulateFixture(fixtureId, btn, mode = "instant") {
  const f = lastFixtures.find((row) => String(row.id) === String(fixtureId));
  const label = f
    ? `${f.home_club_name || f.home_club_short_name} vs ${f.away_club_name || f.away_club_short_name}`
    : `fixture ${fixtureId}`;
  const play = mode === "play";
  if (
    !confirm(
      play
        ? `Simulate match for ${label}?\n\nPlays a ~45s graphic (20s each half + 5s HT), then finalises (opponent cannot overwrite).`
        : `Instant result for ${label}?\n\nFinalises immediately (opponent cannot overwrite).`
    )
  ) {
    return;
  }

  showError("");
  try {
    await runMatchSimulation(fixtureId, btn, mode, {
      homeName: f?.home_club_name || f?.home_club_short_name,
      awayName: f?.away_club_name || f?.away_club_short_name,
    });
    await refreshFixtures(currentSeasonId);
  } catch (err) {
    console.error("simulateFixture:", err, err?.cause);
    showSimFailure(err);
  }
}

function wireSimButtons(root) {
  wireMatchSimButtons(root, (id, btn, mode) => {
    const f = lastFixtures.find((row) => String(row.id) === String(id));
    if (f?._intl) {
      void simulateIntlFixture(id, btn, mode);
      return;
    }
    simulateFixture(id, btn, mode);
  });
}

async function simulateIntlFixture(fixtureId, btn, mode = "instant") {
  const f = lastFixtures.find((row) => String(row.id) === String(fixtureId));
  if (!isFixtureMonthPlayable(f, myClub, calendarStatus, null)) {
    showError("Simulation unlocks when this fixture’s GPSL month is active.");
    return;
  }
  const label = f
    ? `${f.home_nation_name || f.home_nation} vs ${f.away_nation_name || f.away_nation}`
    : `fixture ${fixtureId}`;
  const play = mode === "play";
  if (
    !confirm(
      play
        ? `Simulate international for ${label}?\n\nPlays a ~45s graphic (20s each half + 5s HT), then finalises.`
        : `Instant result for ${label}?\n\nFinalises immediately.`
    )
  ) {
    return;
  }

  showError("");
  try {
    await runMatchSimulation(fixtureId, btn, mode, {
      rpc: "international_simulate_fixture_result",
      homeName: f?.home_nation_name || f?.home_nation,
      awayName: f?.away_nation_name || f?.away_nation,
    });
    await refreshFixtures(currentSeasonId);
  } catch (err) {
    console.error("simulateIntlFixture:", err, err?.cause);
    showSimFailure(err);
  }
}

function renderSimBanner() {
  const host = document.getElementById("matchSimBannerHost");
  if (!host) return;
  host.innerHTML = matchSimBannerHtml(matchSimStatus);
  wireMatchSimBannerToggle(async () => {
    matchSimStatus = await loadMatchSimStatus();
    renderSimBanner();
    await refreshFixtures(currentSeasonId);
  });
}

function renderFixtures(fixtures) {
  const root = document.getElementById("clubFixturesRoot");
  lastFixtures = fixtures || [];
  const shown = fixturesAgainstOpponent(lastFixtures);
  const agreedCount = shown.filter(
    (f) => f.schedule_status === "agreed" && f.agreed_kickoff_at && f.status !== "played"
  ).length;

  if (!shown.length) {
    const p = document.createElement("p");
    p.className = "empty";
    if (!lastFixtures.length) {
      p.textContent = "No fixtures for your club this season yet.";
    } else if (opponentFilter && playFilter === "played") {
      p.textContent = `No played match against ${opponentName()} this season.`;
    } else if (opponentFilter && playFilter === "unplayed") {
      p.textContent = `No unplayed match against ${opponentName()} this season.`;
    } else if (opponentFilter) {
      p.textContent = `No fixture against ${opponentName()} this season.`;
    } else if (playFilter === "played") {
      p.textContent = "No played matches this season yet.";
    } else {
      p.textContent = "No unplayed matches left this season.";
    }
    root.replaceChildren(p);
    return;
  }

  const groups = groupByMonth(shown);
  const focusMonth = activeClubFixturesMonth();
  const bulkBar =
    agreedCount > 0
      ? `<p class="cal-toolbar"><button type="button" id="clubFixturesCalBulk" class="btn-link secondary">Download all agreed kick-offs (${agreedCount})</button></p>`
      : "";
  root.innerHTML =
    bulkBar +
    groups
      .map((g) => {
        const label = GPSL_MONTH_LABELS[g.gpsl_month] || g.gpsl_month || "—";
        const cards = g.fixtures.map(fixtureCardHtml).join("");
        const monthKey = String(g.gpsl_month || "").toLowerCase();
        return `
        <div class="month-block" id="month-${monthKey}" data-gpsl-month="${monthKey}">
          <div class="month-head" data-season="${monthKey}">
            ${matchdaySeasonDecorHtml(monthKey)}
            <span class="month-head-label">${label}</span>
          </div>
          ${cards}
        </div>
      `;
      })
      .join("");

  wireCalendarButtons(root);
  wireSimButtons(root);
  attachFixtureChallengeHints(root);

  if (focusMonth) {
    const target = root.querySelector(
      `.month-block[data-gpsl-month="${CSS.escape(focusMonth)}"]`
    );
    const el = target || (opponentFilter ? root.querySelector(".month-block") : null);
    if (el) {
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }
}

async function loadMyClub(shortName, clubLabel) {
  myClub = { short: shortName || null, name: clubLabel || null };

  if (myClub.short) {
    const { data: reg } = await supabase
      .from("competition_club_season_public")
      .select("club_short_name, club_name")
      .eq("club_short_name", myClub.short)
      .maybeSingle();
    if (reg) {
      myClub.short = reg.club_short_name;
      myClub.name = reg.club_name || myClub.name;
    }
  }
}

let clubVideoReportsWired = false;

function wireClubVideoReports() {
  if (clubVideoReportsWired) return;
  clubVideoReportsWired = true;
  wireMatchVideoReportButtons(supabase, document.getElementById("clubFixturesRoot") || document, {
    resolveFixture: (id) => lastFixtures.find((f) => Number(f.id) === Number(id)),
    isAdmin: videoAdmin,
    onAdminClear: ({ fixtureId, side, cleared }) => {
      const key = `${fixtureId}:${side}`;
      if (cleared) matchVideoAdminCleared.add(key);
      else matchVideoAdminCleared.delete(key);
    },
    onSubmitted: ({ fixtureId, side }) => {
      matchVideoReportedSides.add(`${fixtureId}:${side}`);
      renderFixtures(lastFixtures);
    },
  });
}

async function refreshFixtures(seasonId = null) {
  const root = document.getElementById("clubFixturesRoot");
  if (adminPreview) {
    let clubFixtures = await loadPublicFixturesForClub();
    const key = (myClub.short || "").trim().toUpperCase();
    clubFixtures = clubFixtures.map((f) => ({
      ...f,
      is_home: (f.home_club_short_name || "").trim().toUpperCase() === key,
    }));
    clubFixtures = await enrichManualBlackBoxFlags(clubFixtures);
    clubFixtures = await enrichDisciplineDelayedFlags(supabase, clubFixtures);
    const fixtures = clubFixtures;
    ensureMatchVideoStyles();
    const previewIds = clubFixtures.map((f) => f.id);
    const [videos, reportedSides, clearedSides] = await Promise.all([
      loadFixtureMatchVideos(supabase, previewIds),
      loadMatchVideoReportedSides(supabase, previewIds),
      videoAdmin
        ? loadMatchVideoAdminClearedSides(supabase, previewIds)
        : Promise.resolve(new Set()),
    ]);
    matchVideoMap = videos;
    matchVideoReportedSides = reportedSides;
    matchVideoAdminCleared = clearedSides;
    lastFixtures = fixtures;
    wireClubVideoReports();
    renderFixtures(fixtures);
    if (root && !fixtures.length) {
      root.innerHTML =
        '<p class="empty">No fixtures for this club this season yet.</p>';
    }
    return;
  }
  const { data, error } = await supabase.rpc("club_fixtures_my_club");
  if (error) {
    showError(error.message || "Could not refresh fixtures");
    return;
  }
  const publicFixtures = await loadPublicFixturesForClub();
  let clubFixtures = mergeFixtureActions(
    Array.isArray(data) ? data : [],
    publicFixtures
  );
  clubFixtures = await enrichManualBlackBoxFlags(clubFixtures);
  clubFixtures = await enrichDisciplineDelayedFlags(supabase, clubFixtures);
  const intlFixtures = await loadMyInternationalFixtures(seasonId);
  const fixtures = [...clubFixtures, ...intlFixtures];
  ensureMatchVideoStyles();
  const clubFixtureIds = clubFixtures.map((f) => f.id);
  const [videos, reportedSides, clearedSides] = await Promise.all([
    loadFixtureMatchVideos(supabase, clubFixtureIds),
    loadMatchVideoReportedSides(supabase, clubFixtureIds),
    videoAdmin
      ? loadMatchVideoAdminClearedSides(supabase, clubFixtureIds)
      : Promise.resolve(new Set()),
  ]);
  matchVideoMap = videos;
  matchVideoReportedSides = reportedSides;
  matchVideoAdminCleared = clearedSides;
  wireClubVideoReports();
  renderFixtures(fixtures);
  if (root && !fixtures.length) {
    root.innerHTML =
      '<p class="empty">No fixtures for your club this season yet.</p>';
  }
}

async function loadMatchSimEnabled() {
  matchSimStatus = await loadMatchSimStatus();
  renderSimBanner();
}

document.addEventListener("DOMContentLoaded", async () => {
  initGpslInfoTips();
  const root = document.getElementById("clubFixturesRoot");
  try {
    await initGlobal();
    await loadClubsMap();

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      window.location = "login.html";
      return;
    }

    const preview = await resolveAdminClubContext(user, "gpsl_admin_club_fixtures");
    await mountAdminClubPicker(preview, {
      sessionKey: "gpsl_admin_club_fixtures",
      label: "Preview club fixtures: ",
    });
    adminPreview = !!preview.adminPreview;
    videoAdmin = isGpslAdminUser(user);
    await loadMyClub(preview.shortName, preview.clubLabel);
    if (!myClub.short) {
      root.innerHTML =
        '<p class="empty">Assign a club to your account to see your fixtures here.</p>';
      return;
    }

    const title = document.getElementById("clubFixturesTitle");
    const meta = document.getElementById("clubFixturesMeta");
    if (title) title.textContent = `${myClub.name || myClub.short} — Fixtures`;
    if (meta) {
      meta.textContent =
        "Your club’s matches this season, grouped by month — including your national team World Cup fixtures when scheduled. Played club games show attendance, score, contributors, league position, weather and pitch.";
    }

    const season = await loadCurrentSeason(supabase);
    if (!season) {
      root.innerHTML =
        '<p class="empty">Fixtures appear once the league admin activates a season.</p>';
      return;
    }
    currentSeasonId = season.id;

    const nationRow = await loadMyNation(supabase);
    myNationCode = nationRow?.code || null;
    await loadNationOwnerClubs();

    await loadTvFixtureIds(supabase, season.id);
    await loadLeagueMates();
    await loadMatchSimEnabled();

    calendarStatus = await loadCalendarStatus(supabase);
    try {
      setSeasonCalendarMonths(await loadSeasonCalendarMonths(supabase));
    } catch (err) {
      console.warn("club_fixtures: season calendar months", err);
    }
    holidayContext = await loadHolidayPlayContext(supabase, myClub.short);

    await refreshFixtures(season.id);
  } catch (err) {
    console.error(err);
    showError(err.message || "Failed to load fixtures.");
    if (root) root.innerHTML = '<p class="empty">Something went wrong.</p>';
  }
});
