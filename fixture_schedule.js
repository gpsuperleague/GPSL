import { supabase, initGlobal } from "./global.js";
import {
  resolveAdminClubContext,
  mountAdminClubPicker,
} from "./staff_club_preview.js?v=20261113-admin-view";
import { GPSL_MONTH_LABELS, formatFixtureCompetition } from "./competition.js";
import {
  formatKitSeasonLabel,
  formatWeatherChipHtml,
  formatPitchChipHtml,
  formatWeatherLabel,
  formatPitchLabel,
} from "./competition_conditions.js?v=20261113-kit-season";
import { loadClubsMap, fullClubName } from "./clubs_lookup.js";
import {
  loadScheduleContext,
  proposeKickoff,
  acceptProposal,
  checkInToFixture,
  loadMatchdayCheckinReadiness,
  voluntaryRescheduleDrop,
  emergencyDrop,
  catchUpResetSchedule,
  requestMutualOverridePlayNow,
  pressPlayNowReady,
  resetPlayNowSession,
  pressAlreadyPlayed,
  cancelAlreadyPlayed,
  filePlayReport,
  requestMutualOverrideNewTime,
  confirmMutualOverride,
  cancelMutualOverride,
  formatKickoff,
  formatKickoffPair,
  formatKickoffSlotHtml,
  setSeasonCalendarMonths,
  UK_TZ,
  filterSelectableKickoffSlots,
  isSelectableKickoffSlot,
  formatOwnerNowLine,
  formatResponseDeadlineLine,
  dateFromZonedDateTimeLocal,
  zonedDateTimeLocalValue,
  snapToUkHalfHourSlot,
  snapToUkTenMinSlot,
  priorProposedKickoffSet,
  kickoffIsoKey,
  buildCompromiseMidpointSlots,
  fixtureExpiryWarnings,
  finalPlayCutoffNote,
} from "./match_scheduling.js?v=20261207-holiday-ko";
import { loadSeasonCalendarMonths } from "./competition_calendar.js";
import {
  loadFixtureUnavailable,
  formatFixtureUnavailableBannerHtml,
  unavailablePlayersForClub,
} from "./player_discipline.js?v=20261121-squad-in-unavailable";
import {
  cupFixtureKind,
  pitchBehaviourPanelHtml,
  wirePitchAck,
} from "./matchday_console_rules.js?v=20261204-ingame";
import {
  downloadIcs,
  fixtureKickoffEvent,
  fixtureKickoffFilename,
} from "./calendar_ics.js?v=20261020-ics-teams";
import { startScheduleWalkthrough, stopScheduleWalkthrough, scheduleWalkthroughActive } from "./fixture_schedule_walkthrough.js?v=20261214-sched-fine";
import { resumeMatchProcessWalkthrough } from "./matchday_process_walkthrough.js?v=20261229-checkin-waive";

function replayResetConfirmMessage(allowances) {
  if (allowances?.can_replay_reset) {
    return "Match was not played? Reset and pick a new kick-off in this fixture's play month. Does not use your reschedule allowance. No-show fines/strikes already applied stay in place.";
  }
  return "Reset this catch-up fixture and pick a new kick-off in the current GPSL month? Does not use your reschedule allowance.";
}

/** After check-in window: choose enter result (if allowed) or reschedule. */
function missChoicePanelHtml(f, ci, al) {
  const mode = String(ci?.miss_choice_mode || "");
  if (ci?.result_pending) {
    return `<div class="panel" style="border-color:#e8a87c;">
      <h2>Result pending</h2>
      <p class="meta">A result is waiting for confirmation. Confirm or reject it in Inbox / Match Day before picking a new time.</p>
      <div class="actions">
        <a href="matchday.html?fixture=${f.id}" class="button" style="text-decoration:none;display:inline-block;">Open Match Day</a>
      </div>
    </div>`;
  }
  if (!mode) return "";

  const canEnter = !!ci.can_enter_result;
  const canReset = !!(al.can_replay_reset || al.can_catch_up_reset);
  const resetLabel = al.can_replay_reset
    ? "Didn't play — pick new time"
    : "Didn't play — reset for catch-up";

  let blurb = "";
  if (mode === "onesided_checked") {
    blurb =
      "Opponent missed check-in. The fine and strike stand until a result for this kick-off is confirmed. Result entry opens when the 30-minute play window ends. Either club can enter it if you played. If not, pick a new time.";
  } else if (mode === "onesided_missed") {
    blurb =
      "You missed check-in. Your fine and strike stand until a result for this kick-off is confirmed. Result entry opens when the 30-minute play window ends. Either club can enter it if you played. If not, pick a new time.";
  } else if (mode === "both_miss") {
    blurb =
      "Neither club checked in. Both fines and strikes stand until a result for this kick-off is confirmed. Result entry opens when the 30-minute play window ends. Either club can enter it if you played. If not, pick a new time.";
  } else {
    return "";
  }

  return `<div class="panel" style="border-color:var(--gpsl-accent, #ff9900);">
    <h2>Check-in window closed</h2>
    <p class="meta">${blurb}</p>
    <div class="actions">
      ${
        canEnter
          ? `<a href="matchday.html?fixture=${f.id}" class="button" style="text-decoration:none;display:inline-block;">Match was played — enter result</a>`
          : ""
      }
      ${
        canReset
          ? `<button type="button" id="catchUpResetBtn" class="button secondary">${resetLabel}</button>`
          : ""
      }
    </div>
  </div>`;
}

let ctx = null;
/** match_schedule_fixture_deadlines(): propose-by / last play lock */
let deadlines = null;
let fixtureId = null;
let checkinWindowTimer = null;
let scheduleReloadBusy = false;
let checkinVisibilityWired = false;
/** Ranked kick-offs for the offer being built. At most three. */
let selectedKickoffs = [];
let choicePreviewTz = { homeTz: UK_TZ, awayTz: UK_TZ };

const CHOICE_RANKS = ["1st", "2nd", "3rd"];

function choicePreviewHtml() {
  if (!selectedKickoffs.length) return "";
  const lines = selectedKickoffs
    .map(
      (iso, i) =>
        `<b>${CHOICE_RANKS[i]}</b> <span class="kickoff-line">${formatKickoffPair(
          iso,
          choicePreviewTz.homeTz,
          choicePreviewTz.awayTz
        )}</span>`
    )
    .join("<br>");
  const lead = selectedKickoffs.length === 1 ? "Sending this time" : "Sending these choices";
  return `${lead}:<br>${lines}<br><span style="color:#888">Click a chosen time again to remove it. Up to 3.</span>`;
}

function paintKickoffChoices() {
  const keys = selectedKickoffs.map((iso) => kickoffIsoKey(iso));
  document.querySelectorAll(".slot-btn").forEach((btn) => {
    btn.classList.remove("selected");
    btn.querySelector(".slot-choice-tag")?.remove();
    const idx = keys.indexOf(kickoffIsoKey(btn.dataset.kickoff));
    if (idx < 0) return;
    btn.classList.add("selected");
    const tag = document.createElement("span");
    tag.className = "slot-choice-tag";
    tag.textContent = CHOICE_RANKS[idx];
    btn.appendChild(tag);
  });
  const proposeBtn = document.getElementById("proposeBtn");
  if (proposeBtn) {
    if (!proposeBtn.dataset.baseLabel) proposeBtn.dataset.baseLabel = proposeBtn.textContent;
    const base = proposeBtn.dataset.baseLabel;
    const n = selectedKickoffs.length;
    proposeBtn.disabled = n === 0;
    if (n >= 2 && /poke/i.test(base)) proposeBtn.textContent = `Send ${n} poke times`;
    else if (n >= 2 && /counter/i.test(base)) proposeBtn.textContent = `Counter with ${n} times`;
    else if (n >= 2) proposeBtn.textContent = `Propose ${n} times`;
    else proposeBtn.textContent = base;
  }
  const html = choicePreviewHtml();
  for (const id of ["pokePreview", "choicePreview"]) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.hidden = !html;
    el.innerHTML = html;
  }
}

function addKickoffChoice(iso) {
  const key = kickoffIsoKey(iso);
  if (selectedKickoffs.some((x) => kickoffIsoKey(x) === key)) {
    paintKickoffChoices();
    return true;
  }
  if (selectedKickoffs.length >= 3) {
    setStatus("Three choices already. Click a chosen time to remove it.", true);
    return false;
  }
  selectedKickoffs.push(iso);
  paintKickoffChoices();
  setStatus("");
  return true;
}

function toggleKickoffChoice(iso) {
  const key = kickoffIsoKey(iso);
  const idx = selectedKickoffs.findIndex((x) => kickoffIsoKey(x) === key);
  if (idx >= 0) selectedKickoffs.splice(idx, 1);
  else if (!addKickoffChoice(iso)) return;
  paintKickoffChoices();
}
let myClub = { short: null };
let adminPreview = false;
let previewShort = null;
/** @type {import("./player_discipline.js").FixtureUnavailablePayload|null} */
let fixtureUnavailable = null;
let scheduleWalkOn = false;
let scheduleWalkScene = "intro";
let scheduleWalkRestore = null;

function isSquadCheckinBlockMessage(msg) {
  const text = String(msg || "").toLowerCase();
  return (
    text.includes("matchday squad") ||
    text.includes("saved starting xi") ||
    text.includes("saved matchday xi") ||
    text.includes("injured or suspended players") ||
    text.includes("unavailable for this match") ||
    text.includes("check-in is refused")
  );
}

function matchdayFixHref(fid) {
  return `matchday.html?fixture=${encodeURIComponent(fid)}&fix_checkin_squad=1`;
}

function unavailablePanelHtml(f, { always = false, squadLink = false } = {}) {
  return formatFixtureUnavailableBannerHtml(fixtureUnavailable, {
    homeName: fullClubName(f.home_club_short_name) || f.home_club_short_name,
    awayName: fullClubName(f.away_club_short_name) || f.away_club_short_name,
    clubShort: myClub?.short || ctx?.my_club_short_name || null,
    always,
    footerHtml: squadLink ? squadSelectLinkHtml(f) : "",
  });
}

function squadSelectLinkHtml(f) {
  const mine = String(myClub?.short || ctx?.my_club_short_name || "").toUpperCase();
  const home = String(f?.home_club_short_name || "").toUpperCase();
  const away = String(f?.away_club_short_name || "").toUpperCase();
  if (!mine || (mine !== home && mine !== away) || !f?.id) return "";
  const href = `matchday.html?fixture=${encodeURIComponent(f.id)}&select_squad=1#squadPanel`;
  return `<a class="agreed-squad" href="${href}">Select matchday squad</a>`;
}

function setStatus(msg, isError = false) {
  const el = document.getElementById("scheduleStatus");
  if (el) {
    el.textContent = msg || "";
    el.style.color = isError ? "#f88" : "#8c8";
  }
}

function parseFixtureId() {
  const q = new URLSearchParams(window.location.search);
  const raw = q.get("fixture");
  const id = raw ? Number(raw) : NaN;
  return Number.isFinite(id) && id > 0 ? id : null;
}

function fixtureTitle(f) {
  const home = fullClubName(f.home_club_short_name);
  const away = fullClubName(f.away_club_short_name);
  const comp = formatFixtureCompetition(f);
  return comp ? `${comp} · ${home} vs ${away}` : `${home} vs ${away}`;
}

function tzDisplayName(tz) {
  return String(tz || UK_TZ).replace(/_/g, " ");
}

function localNowInTz(tz) {
  return new Date().toLocaleString("en-GB", {
    timeZone: tz || UK_TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** Home + away timezone strip so owners can verify local matching. */
function timezoneComparePanelHtml(f, homeTz, awayTz, ownerTz) {
  const homeName = fullClubName(f.home_club_short_name) || f.home_club_short_name;
  const awayName = fullClubName(f.away_club_short_name) || f.away_club_short_name;
  const hTz = homeTz || UK_TZ;
  const aTz = awayTz || UK_TZ;
  const same = hTz === aTz;
  return `
    <div class="tz-compare" role="region" aria-label="Club timezones">
      <div class="tz-compare-title">Timezones (for matching)</div>
      <div class="tz-compare-grid">
        <div class="tz-compare-card">
          <div class="tz-compare-club">Home · ${escapeHtmlLite(homeName)}</div>
          <div class="tz-compare-zone">${escapeHtmlLite(tzDisplayName(hTz))}</div>
          <div class="tz-compare-now">Now: ${escapeHtmlLite(localNowInTz(hTz))}</div>
        </div>
        <div class="tz-compare-card">
          <div class="tz-compare-club">Away · ${escapeHtmlLite(awayName)}</div>
          <div class="tz-compare-zone">${escapeHtmlLite(tzDisplayName(aTz))}</div>
          <div class="tz-compare-now">Now: ${escapeHtmlLite(localNowInTz(aTz))}</div>
        </div>
      </div>
      <p class="tz-compare-note">
        ${
          same
            ? "Both clubs use the same timezone — compatible slots use the same local clock."
            : "Slot buttons show each kick-off in your local time, with UK / home / away underneath so you can check the match."
        }
        Your zone: <b>${escapeHtmlLite(tzDisplayName(ownerTz || UK_TZ))}</b>
        (${escapeHtmlLite(localNowInTz(ownerTz || UK_TZ))}).
      </p>
    </div>`;
}

function scheduleMatchChecksHtml(f) {
  const kind = cupFixtureKind(f);
  const pre = ["10-minute match", "Injuries off", "5 substitutes", "3 sub intervals", "Form random"];
  if (kind === "single") {
    pre.push("Extra Time on", "Penalties on");
  } else if (kind === "two-second") {
    pre.push("Extra Time off", "Penalties off");
    pre.push("Level on aggregate: 5-minute match, Penalties on, Extra Time off");
  } else if (kind === "two-first" || kind === "two") {
    pre.push("Extra Time off", "Penalties off");
  }
  const groups = [
    ["Pre-match", pre],
    ["Personnel", ["Manager clearly shown", "Subtactic clearly shown", "Squad clearly shown"]],
    ["Tactics", ["Player instructions clearly shown (blank)", "Fluid formations clearly shown (default formations)", "No player dragging visible"]],
    ["Pause", ["PA3 or PA4 clearly shown", "Advanced skill clearly shown"]],
    [
      "On the pitch",
      [
        "Single Red/Blue from 80'",
        "Double Red/Blue from 90'",
        "No DOGSO",
        "No timewasting",
        "No match manipulation",
      ],
    ],
  ];
  const squadHref = f?.id
    ? `matchday.html?fixture=${encodeURIComponent(f.id)}&select_squad=1#squadPanel`
    : "matchday.html#squadPanel";
  const mine = String(myClub?.short || ctx?.my_club_short_name || "").toUpperCase();
  const outs = unavailablePlayersForClub(fixtureUnavailable, mine);
  const outLabel = outs.length === 1 ? "1 unavailable" : outs.length ? `${outs.length} unavailable` : "None unavailable";
  const outList = outs
    .map((p) => {
      const tag =
        p.reason === "injured" ? "Injured" : p.reason === "recovery" ? "Gaining match fitness" : "Suspended";
      return `<li>${escapeHtmlLite(p.player_name || "Player")} — ${escapeHtmlLite(tag)}</li>`;
    })
    .join("");
  const squadBox = `<div class="match-check">
    <div class="k"><a href="${squadHref}">Select squad</a></div>
    <div class="v">${escapeHtmlLite(outLabel)}</div>
    ${outList ? `<ul>${outList}</ul>` : ""}
  </div>`;
  return `<div class="match-checks">${squadBox}${groups
    .map(
      ([label, items]) => `<div class="match-check">
        <div class="k">${escapeHtmlLite(label)}</div>
        <ul>${items.map((item) => `<li>${escapeHtmlLite(item)}</li>`).join("")}</ul>
      </div>`
    )
    .join("")}</div>`;
}

function kitSeasonLineHtml(f) {
  const month = GPSL_MONTH_LABELS[f?.gpsl_month] || f?.gpsl_month;
  const kit = formatKitSeasonLabel(f?.kit_season);
  const weather = formatWeatherLabel(f?.weather);
  const pitch = formatPitchLabel(f?.pitch_condition);
  const parts = [];
  if (month) parts.push(`GPSL ${escapeHtmlLite(month)}`);
  if (f?.weather && weather && weather !== "—") parts.push(`Weather: ${formatWeatherChipHtml(f.weather)}`);
  if (f?.pitch_condition && pitch && pitch !== "—") parts.push(`Pitch: ${formatPitchChipHtml(f.pitch_condition)}`);
  if (f?.kit_season && kit && kit !== "—") parts.push(`Kit: ${escapeHtmlLite(kit)}`);
  return infoChipsHtml(parts, "fixture-facts");
}

function escapeHtmlLite(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * In-page confirm — privacy browsers (e.g. DuckDuckGo mobile) often block
 * window.confirm/alert as "popups", which makes Play now look broken.
 */
function confirmInPage(
  message,
  { confirmLabel = "Continue", cancelLabel = "Cancel", danger = false } = {}
) {
  return new Promise((resolve) => {
    document.getElementById("fsConfirmBackdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "fsConfirmBackdrop";
    backdrop.className = "fs-confirm-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    const bodyHtml = escapeHtmlLite(message).replace(/\n/g, "<br>");
    backdrop.innerHTML =
      `<div class="fs-confirm-dialog">` +
      `<div class="fs-confirm-body">${bodyHtml}</div>` +
      `<div class="fs-confirm-actions">` +
      `<button type="button" class="button secondary" data-fs-c="no">${escapeHtmlLite(
        cancelLabel
      )}</button>` +
      `<button type="button" class="button${danger ? " fs-confirm-danger" : ""}" data-fs-c="yes">${escapeHtmlLite(
        confirmLabel
      )}</button>` +
      `</div></div>`;
    const finish = (ok) => {
      backdrop.remove();
      document.removeEventListener("keydown", onKey);
      resolve(ok);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    };
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish(false);
    });
    backdrop.querySelector('[data-fs-c="no"]')?.addEventListener("click", () => finish(false));
    backdrop.querySelector('[data-fs-c="yes"]')?.addEventListener("click", () => finish(true));
    document.addEventListener("keydown", onKey);
    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-fs-c="yes"]')?.focus();
  });
}

function alertInPage(message, { okLabel = "OK" } = {}) {
  return new Promise((resolve) => {
    document.getElementById("fsConfirmBackdrop")?.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "fsConfirmBackdrop";
    backdrop.className = "fs-confirm-backdrop";
    backdrop.setAttribute("role", "alertdialog");
    backdrop.setAttribute("aria-modal", "true");
    const bodyHtml = escapeHtmlLite(message).replace(/\n/g, "<br>");
    backdrop.innerHTML =
      `<div class="fs-confirm-dialog">` +
      `<div class="fs-confirm-body">${bodyHtml}</div>` +
      `<div class="fs-confirm-actions">` +
      `<button type="button" class="button" data-fs-c="ok">${escapeHtmlLite(okLabel)}</button>` +
      `</div></div>`;
    const finish = () => {
      backdrop.remove();
      document.removeEventListener("keydown", onKey);
      resolve();
    };
    const onKey = (e) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        finish();
      }
    };
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) finish();
    });
    backdrop.querySelector('[data-fs-c="ok"]')?.addEventListener("click", finish);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(backdrop);
    backdrop.querySelector('[data-fs-c="ok"]')?.focus();
  });
}

const POKE_NEAR_MS = 2 * 60 * 60 * 1000;

/** Slots within 2h of any slot in the other list (absolute UTC gap). */
function pokeNearIsoSets(oppSlots, ownSlots, withinMs = POKE_NEAR_MS) {
  const oppNear = new Set();
  const ownNear = new Set();
  /** @type {Map<string, number>} iso → closest gap ms */
  const closestGap = new Map();
  const opp = (oppSlots || []).map((iso) => ({ iso, t: new Date(iso).getTime() }))
    .filter((x) => Number.isFinite(x.t));
  const own = (ownSlots || []).map((iso) => ({ iso, t: new Date(iso).getTime() }))
    .filter((x) => Number.isFinite(x.t));

  for (const a of opp) {
    for (const b of own) {
      const gap = Math.abs(a.t - b.t);
      if (gap >= withinMs || gap === 0) continue;
      oppNear.add(a.iso);
      ownNear.add(b.iso);
      const prevA = closestGap.get(a.iso);
      if (prevA == null || gap < prevA) closestGap.set(a.iso, gap);
      const prevB = closestGap.get(b.iso);
      if (prevB == null || gap < prevB) closestGap.set(b.iso, gap);
    }
  }
  return { oppNear, ownNear, closestGap };
}

function formatNearGapLabel(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} min apart`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m apart` : `${h}h apart`;
}

/**
 * Gap 0 → green, gap at 2h → red (HSL). Returns CSS vars for the slot button.
 * @param {number} gapMs
 */
function pokeNearGradeStyle(gapMs) {
  const t = Math.min(1, Math.max(0, Number(gapMs) / POKE_NEAR_MS));
  // 120 = green, 60 = yellow, 0 = red
  const hue = Math.round(120 * (1 - t));
  return {
    borderColor: `hsl(${hue} 58% 42%)`,
    background: `hsl(${hue} 28% 14%)`,
    tagColor: `hsl(${hue} 70% 72%)`,
    mainColor: `hsl(${hue} 55% 82%)`,
  };
}

function appendKickoffSlotButtons(
  container,
  slots,
  {
    homeTz,
    awayTz,
    ownerTz,
    onSelect,
    excludeIso,
    nearIsoSet,
    nearGapByIso,
    usedIsoSet,
    compromiseMetaByIso,
    exactMatchIsoSet,
  }
) {
  if (!container) return 0;

  const selectable = filterSelectableKickoffSlots(slots, ownerTz, deadlines?.final_play_lock);
  let count = 0;

  for (const iso of selectable) {
    if (excludeIso && iso === excludeIso) continue;
    const key = kickoffIsoKey(iso);
    const alreadyUsed = usedIsoSet?.has(key);
    const btn = document.createElement("button");
    btn.type = "button";
    const gapMs = nearGapByIso?.get(iso) ?? nearGapByIso?.get(key);
    // Exact mutual match always wins over compromise / near tagging
    const isExact = exactMatchIsoSet?.has(key) || exactMatchIsoSet?.has(iso);
    const compromise =
      !isExact && (compromiseMetaByIso?.get(key) || compromiseMetaByIso?.get(iso));
    const isCompromise = Boolean(compromise);
    const isNear =
      !isExact && !isCompromise && nearIsoSet?.has(iso) && Number.isFinite(gapMs);
    btn.className = [
      "slot-btn",
      isExact ? "slot-exact" : "",
      isCompromise ? "slot-compromise" : "",
      isNear ? "slot-near" : "",
      alreadyUsed ? "slot-used" : "",
    ]
      .filter(Boolean)
      .join(" ");
    btn.dataset.kickoff = iso;
    const gapLabel = isNear || isCompromise
      ? formatNearGapLabel(isCompromise ? compromise.gapMs : gapMs)
      : "";
    if (alreadyUsed) {
      btn.title = "Already suggested in this arrangement — pick a different time";
      btn.disabled = true;
    } else if (isExact) {
      btn.title = "Exact match — both clubs are free at this kick-off";
    } else if (isCompromise) {
      const kind = compromise?.kind === "endpoint" ? "nearby exclusive time" : "midpoint";
      btn.title = gapLabel
        ? `Compromise · ${kind} (${gapLabel} from the other club’s slot)`
        : `Compromise · ${kind}`;
    } else if (gapLabel) {
      btn.title = `Within 2 hours of a slot on the other list (${gapLabel}) — greener = closer`;
    } else {
      btn.title = "";
    }
    if (isNear && !alreadyUsed) {
      const grade = pokeNearGradeStyle(gapMs);
      btn.style.setProperty("--near-border", grade.borderColor);
      btn.style.setProperty("--near-bg", grade.background);
      btn.style.setProperty("--near-tag", grade.tagColor);
      btn.style.setProperty("--near-main", grade.mainColor);
    }
    const tagHtml = alreadyUsed
      ? `<span class="slot-used-tag">Already suggested</span>`
      : isExact
        ? `<span class="slot-exact-tag">Exact match</span>`
        : isCompromise
          ? `<span class="slot-compromise-tag">${
              compromise?.kind === "endpoint" ? "Compromise" : "Compromise · mid"
            }${gapLabel ? ` · ${escapeHtmlLite(gapLabel)}` : ""}</span>`
          : isNear
            ? `<span class="slot-near-tag">Near · ${escapeHtmlLite(gapLabel || "<2h")}</span>`
            : "";
    btn.innerHTML =
      formatKickoffSlotHtml(iso, {
        ownerTz,
        homeTz,
        awayTz,
      }) + tagHtml;
    if (alreadyUsed) {
      btn.style.cursor = "not-allowed";
    } else if (onSelect) {
      btn.onclick = () => onSelect(iso, btn, container);
    } else {
      btn.disabled = true;
      btn.style.cursor = "default";
      if (!isNear && !isCompromise && !isExact) btn.style.opacity = "0.65";
    }
    container.appendChild(btn);
    count += 1;
  }

  return count;
}

function setPokeSelection(iso, { homeTz, awayTz, ownerTz } = {}) {
  choicePreviewTz = { homeTz: homeTz || UK_TZ, awayTz: awayTz || UK_TZ };
  if (!iso || !addKickoffChoice(iso)) return;
  const dt = document.getElementById("pokeDateTime");
  if (dt) dt.value = zonedDateTimeLocalValue(iso, ownerTz);
}

function wirePokePanel({
  homeTz,
  awayTz,
  ownerTz,
  oppTz,
  selectableOppSlots,
  selectableOwnSlots,
  usedIsoSet,
}) {
  const oppList = document.getElementById("oppSlotList");
  const ownList = document.getElementById("ownSlotList");
  const compromiseList = document.getElementById("compromiseSlotList");
  const dt = document.getElementById("pokeDateTime");
  const useBtn = document.getElementById("pokeUseBtn");

  const { oppNear, ownNear, closestGap } = pokeNearIsoSets(
    selectableOppSlots,
    selectableOwnSlots
  );

  const compromises = buildCompromiseMidpointSlots(
    selectableOwnSlots,
    selectableOppSlots,
    { ownerTimezone: ownerTz, excludeIsoSet: usedIsoSet }
  );
  const compromiseIsos = compromises.map((c) => c.iso);
  const compromiseMetaByIso = new Map(
    compromises.map((c) => [kickoffIsoKey(c.iso), c])
  );

  const selectPokeSlot = (iso) => {
    if (usedIsoSet?.has(kickoffIsoKey(iso))) return;
    choicePreviewTz = { homeTz, awayTz };
    toggleKickoffChoice(iso);
  };

  if (oppList) {
    appendKickoffSlotButtons(oppList, selectableOppSlots, {
      homeTz,
      awayTz,
      // Primary = your clock so both lists compare; opp local is on the sub line
      ownerTz,
      nearIsoSet: oppNear,
      nearGapByIso: closestGap,
      usedIsoSet,
      onSelect: (iso, btn, list) => selectPokeSlot(iso, btn, list),
    });
  }

  if (ownList) {
    appendKickoffSlotButtons(ownList, selectableOwnSlots, {
      homeTz,
      awayTz,
      ownerTz,
      nearIsoSet: ownNear,
      nearGapByIso: closestGap,
      usedIsoSet,
      onSelect: null, // comparison only
    });
  }

  if (compromiseList) {
    if (compromiseIsos.length) {
      appendKickoffSlotButtons(compromiseList, compromiseIsos, {
        homeTz,
        awayTz,
        ownerTz,
        usedIsoSet,
        compromiseMetaByIso,
        onSelect: (iso, btn, list) => selectPokeSlot(iso, btn, list),
      });
    } else {
      compromiseList.innerHTML =
        '<p class="meta" style="color:#888;">No compromise between nearby exclusive slots (need two under 2 hours apart).</p>';
    }
  }

  const nearNote = document.getElementById("pokeNearNote");
  if (nearNote) {
    const n = oppNear.size;
    const c = compromises.length;
    nearNote.hidden = n === 0 && c === 0;
    if (n || c) {
      const nearBit =
        n > 0
          ? `${n} opponent time${n === 1 ? "" : "s"} within 2 hours of yours (green = closest, red = nearer 2h)`
          : "";
      const midBit =
        c > 0
          ? `${c} compromise${c === 1 ? "" : "s"} suggested (meet-them / meet-you / mid)`
          : "";
      nearNote.textContent = [nearBit, midBit].filter(Boolean).join(" · ") + ".";
    }
  }

  if (dt && !dt.value) {
    const first =
      selectableOppSlots[0] ||
      selectableOwnSlots[0] ||
      null;
    if (first) {
      dt.value = zonedDateTimeLocalValue(first, ownerTz);
    }
  }

  const applyFreeTime = () => {
    if (!dt?.value) {
      setStatus("Pick a date and time first.", true);
      return;
    }
    const raw = dateFromZonedDateTimeLocal(dt.value, ownerTz);
    if (!raw) {
      setStatus("Could not read that date/time.", true);
      return;
    }
    const snapped = snapToUkHalfHourSlot(raw);
    if (!snapped) {
      setStatus("Could not snap to a UK 30‑minute kick-off.", true);
      return;
    }
    const iso = snapped.toISOString();
    if (!isSelectableKickoffSlot(iso, ownerTz)) {
      setStatus("That kick-off is in the past — pick a future time.", true);
      return;
    }
    if (usedIsoSet?.has(kickoffIsoKey(iso))) {
      setStatus(
        "That kick-off was already suggested in this arrangement — pick a different time.",
        true
      );
      return;
    }
    setPokeSelection(iso, { homeTz, awayTz, ownerTz });
    setStatus("");
  };

  if (useBtn) useBtn.onclick = applyFreeTime;
}

/** Pending mutual / Discord-lock confirm panel (works before or after agreed). */
function mutualPendingPanelHtml(mo, homeTz, awayTz) {
  if (!mo) return "";
  const fromName = fullClubName(mo.requested_by_club_short_name);
  const kindLabel =
    mo.kind === "play_now"
      ? "bring kick-off forward"
      : "lock this kick-off";
  const cancelLabel = mo.can_confirm ? "Decline" : "Cancel request";
  const cancelTitle = mo.can_confirm
    ? "Decline this Discord lock — you did not agree this time"
    : "Cancel your Discord lock request";
  return `
    <div class="panel mutual-panel">
      <h2>Mutual confirm pending</h2>
      <p class="status-pending">
        <b>${fromName}</b> wants to ${kindLabel}:
        <span class="kickoff-line">${formatKickoffPair(mo.proposed_kickoff_at, homeTz, awayTz)}</span>
      </p>
      <p class="meta">Both clubs must agree. Deadlines keep running until locked. If you did not agree this time on Discord, use <b>Decline</b>.</p>
      <div class="actions">
        ${mo.can_confirm ? '<button type="button" id="confirmMutualBtn" class="button">Confirm</button>' : ""}
        ${mo.my_confirmed && !mo.can_confirm ? '<span class="meta">You confirmed — waiting for opponent.</span>' : ""}
        ${
          mo.can_cancel
            ? `<button type="button" id="cancelMutualBtn" class="button secondary" title="${cancelTitle}">${cancelLabel}</button>`
            : ""
        }
      </div>
    </div>
  `;
}

function wireMutualPendingButtons() {
  const confirmMutualBtn = document.getElementById("confirmMutualBtn");
  if (confirmMutualBtn) {
    confirmMutualBtn.onclick = async () => {
      confirmMutualBtn.disabled = true;
      setStatus("Confirming…");
      const res = await confirmMutualOverride(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, !res.soft);
        confirmMutualBtn.disabled = false;
        if (res.soft) await reload();
        return;
      }
      setStatus(res.applied ? "Kick-off locked." : res.msg || "Confirmed.");
      await reload();
    };
  }

  const cancelMutualBtn = document.getElementById("cancelMutualBtn");
  if (cancelMutualBtn) {
    cancelMutualBtn.onclick = async () => {
      const declining = /decline/i.test(cancelMutualBtn.textContent || "");
      if (
        !await confirmInPage(
          declining
            ? "Decline this Discord lock?\n\nUse this if you did not agree that kick-off on Discord. They can propose a different time on Schedule."
            : "Cancel this mutual request?"
        )
      ) {
        return;
      }
      cancelMutualBtn.disabled = true;
      const res = await cancelMutualOverride(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, !res.soft);
        cancelMutualBtn.disabled = false;
        return;
      }
      setStatus(res.msg || (declining ? "Declined." : "Request cancelled."));
      await reload();
    };
  }
}

/** Discord → site lock body (embedded in Agreed on Discord tab). */
function discordLockPanelBodyHtml() {
  return `
    <div id="discordLockPanel">
      <h2>Agreed on Discord scheduling</h2>
      ${infoChipsHtml([
        "Time already agreed on Discord?",
        "Any day in this fixture’s GPSL month",
        "30-minute kick-off",
        "Any kick-off, even outside weekly availability",
        "Opponent still confirms here",
        "Reply and arrangement clocks run until both lock",
      ])}
      <div class="discord-free-row">
        <label>Day <span id="discordTzTag"></span>
          <input type="date" id="discordDate" />
        </label>
        <label>Time <span id="discordTzTagTime"></span>
          <select id="discordTime">
            <option value="">Pick a day first</option>
          </select>
        </label>
      </div>
      <p class="meta" id="discordPreview" hidden></p>
      <div class="actions">
        <button type="button" id="discordLockBtn" class="button" disabled>Lock this kick-off (both confirm)</button>
      </div>
    </div>
  `;
}

function wireScheduleModeTabs(defaultTab = "gpsl") {
  const tabs = Array.from(document.querySelectorAll(".schedule-tab"));
  const panes = {
    gpsl: document.getElementById("tabGpsl"),
    discord: document.getElementById("tabDiscord"),
  };
  if (!tabs.length || !panes.gpsl || !panes.discord) return;

  const activate = (key) => {
    tabs.forEach((tab) => {
      const on = tab.dataset.tab === key;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    Object.entries(panes).forEach(([k, pane]) => {
      if (!pane) return;
      pane.hidden = k !== key;
    });
  };

  tabs.forEach((tab) => {
    tab.onclick = () => activate(tab.dataset.tab || "gpsl");
  });
  activate(defaultTab === "discord" ? "discord" : "gpsl");
}

/** UK 30-minute kick-offs inside the fixture’s proposal window (availability ignored). */
function enumerateDiscordKickoffs(unlockIso, lockIso) {
  const now = Date.now();
  const unlockMs = unlockIso ? new Date(unlockIso).getTime() : now;
  const lockMs = lockIso ? new Date(lockIso).getTime() : now + 45 * 86400000;
  if (!Number.isFinite(unlockMs) || !Number.isFinite(lockMs)) return [];
  let cursor = snapToUkHalfHourSlot(new Date(Math.max(now, unlockMs)));
  if (!cursor) return [];
  if (cursor.getTime() <= now || cursor.getTime() < unlockMs) {
    cursor = new Date(cursor.getTime() + 30 * 60 * 1000);
  }
  const end = lockMs - 30 * 60 * 1000;
  const out = [];
  for (let n = 0; n < 4000 && cursor.getTime() <= end; n += 1) {
    out.push(cursor.toISOString());
    cursor = new Date(cursor.getTime() + 30 * 60 * 1000);
  }
  return out;
}

function wireDiscordLockPanel(homeTz, awayTz, ownerTz, usedIsoSet = null) {
  const dateEl = document.getElementById("discordDate");
  const timeEl = document.getElementById("discordTime");
  const preview = document.getElementById("discordPreview");
  const btn = document.getElementById("discordLockBtn");
  if (!dateEl || !timeEl || !btn) return;

  const tzName = tzDisplayName(ownerTz);
  const tzTag = document.getElementById("discordTzTag");
  const tzTagTime = document.getElementById("discordTzTagTime");
  if (tzTag) tzTag.textContent = `(${tzName})`;
  if (tzTagTime) tzTagTime.textContent = `(${tzName})`;

  const prop = ctx?.proposal_window || {};
  const kickoffs = enumerateDiscordKickoffs(prop.unlock_at, prop.lock_at);
  const byDate = new Map();
  for (const iso of kickoffs) {
    const local = zonedDateTimeLocalValue(iso, ownerTz);
    const date = local.slice(0, 10);
    const hm = local.slice(11, 16);
    if (!date || !hm) continue;
    if (!byDate.has(date)) byDate.set(date, []);
    byDate.get(date).push({ iso, hm });
  }
  const dates = [...byDate.keys()];

  const selectedIso = () => timeEl.value || null;

  const paintPreview = () => {
    const iso = selectedIso();
    const used = iso && usedIsoSet?.has(kickoffIsoKey(iso));
    btn.disabled = !iso || used;
    if (!preview) return;
    if (!iso) {
      preview.hidden = true;
      preview.textContent = "";
      return;
    }
    preview.hidden = false;
    preview.innerHTML = used
      ? "That kick-off was already suggested in this arrangement — pick another 30-minute time."
      : `Lock will send: <span class="kickoff-line">${formatKickoffPair(iso, homeTz, awayTz)}</span>`;
  };

  const fillTimes = () => {
    const rows = byDate.get(dateEl.value) || [];
    timeEl.innerHTML = "";
    if (!rows.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No 30-minute times left that day";
      timeEl.appendChild(opt);
      paintPreview();
      return;
    }
    for (const row of rows) {
      const opt = document.createElement("option");
      opt.value = row.iso;
      const uk = zonedDateTimeLocalValue(row.iso, UK_TZ).slice(11, 16);
      const used = usedIsoSet?.has(kickoffIsoKey(row.iso));
      opt.textContent = uk && uk !== row.hm ? `${row.hm} · ${uk} UK` : row.hm;
      if (used) {
        opt.textContent += " · already suggested";
        opt.disabled = true;
      }
      timeEl.appendChild(opt);
    }
    const firstFree = [...timeEl.options].find((opt) => !opt.disabled && opt.value);
    timeEl.value = firstFree ? firstFree.value : "";
    paintPreview();
  };

  if (!dates.length) {
    dateEl.disabled = true;
    timeEl.disabled = true;
    if (preview) {
      preview.hidden = false;
      preview.textContent =
        "No future 30-minute kick-offs are left in this fixture’s GPSL month window.";
    }
    return;
  }

  dateEl.min = dates[0];
  dateEl.max = dates[dates.length - 1];
  dateEl.value = dates[0];
  dateEl.addEventListener("change", () => {
    if (!byDate.has(dateEl.value)) {
      const next = dates.find((d) => d >= dateEl.value) || dates[dates.length - 1];
      dateEl.value = next;
    }
    fillTimes();
  });
  timeEl.addEventListener("change", paintPreview);
  fillTimes();

  btn.onclick = async () => {
    const iso = selectedIso();
    if (!iso || usedIsoSet?.has(kickoffIsoKey(iso))) return;
    if (
      !await confirmInPage(
        "Lock this Discord-agreed kick-off? Your opponent must confirm. Reply deadlines keep running until both lock."
      )
    ) {
      return;
    }
    btn.disabled = true;
    setStatus("Sending Discord lock request…");
    const res = await requestMutualOverrideNewTime(fixtureId, iso);
    if (!res.ok) {
      setStatus(res.msg, true);
      btn.disabled = false;
      return;
    }
    setStatus("Request sent — waiting for opponent to confirm.");
    await reload();
  };
}

function formatUkWhen(iso) {
  if (!iso) return "";
  const label = formatKickoff(iso, UK_TZ);
  return label && label !== "—" ? `${label} UK` : "";
}

function relWhen(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diff = t - Date.now();
  const mins = Math.round(Math.abs(diff) / 60000);
  const txt =
    mins < 60 ? `${mins}m` : mins < 2880 ? `${Math.floor(mins / 60)}h` : `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
  return diff >= 0 ? `in ${txt}` : `${txt} ago`;
}

/** Propose-by deadline + last play date for an unagreed fixture. */
function deadlineBoxHtml(f) {
  const d = deadlines;
  if (!d?.ok || ctx?.is_catch_up) return finalPlayLineHtml();
  const now = Date.now();
  const proposeBy = d.propose_by ? new Date(d.propose_by).getTime() : NaN;
  const homeName = fullClubName(f.home_club_short_name) || f.home_club_short_name;
  let html = "";

  if (Number.isFinite(proposeBy) && proposeBy > now && !(d.anyone_has_proposed || d.home_has_proposed)) {
    html = `<div class="deadline-box">
      <b>Either club can propose a kick-off by ${formatUkWhen(d.propose_by)}</b> (${relWhen(d.propose_by)}).
      No fine for leaving it until then. If nobody has proposed when that lock arrives, both clubs take a ₿500k strike. Three strikes on this fixture forfeits it and adds ₿1m. A missed reply is still a strike.
    </div>`;
  }
  return html + finalPlayLineHtml();
}

async function fillAgreedOwners(f) {
  const homeEl = document.getElementById("agreedHomeOwner");
  const awayEl = document.getElementById("agreedAwayOwner");
  if (!homeEl && !awayEl) return;
  if (scheduleWalkOn) {
    if (homeEl) homeEl.textContent = "Owner Demo Home";
    if (awayEl) awayEl.textContent = "Owner Demo Away";
    return;
  }
  const shorts = [f.home_club_short_name, f.away_club_short_name].filter(Boolean);
  const { data } = await supabase.from("Clubs").select("ShortName, owner").in("ShortName", shorts);
  const byShort = new Map((data || []).map((row) => [row.ShortName, String(row.owner || "").trim()]));
  if (homeEl) {
    const tag = byShort.get(f.home_club_short_name);
    homeEl.textContent = tag ? `Owner ${tag}` : "Owner not set";
  }
  if (awayEl) {
    const tag = byShort.get(f.away_club_short_name);
    awayEl.textContent = tag ? `Owner ${tag}` : "Owner not set";
  }
}

async function fillAgreedConditions(f) {
  const root = document.getElementById("agreedConditions");
  if (!root || !f?.id) return;
  if (scheduleWalkOn) {
    const kitEl = root.querySelector("#agreedKit");
    const weatherEl = root.querySelector(".weather");
    const pitchEl = root.querySelector(".pitch");
    if (kitEl) {
      kitEl.hidden = false;
      kitEl.textContent = "Kit: Winter";
      const gap = root.querySelector("#agreedKitGap");
      if (gap) gap.hidden = false;
    }
    if (weatherEl) weatherEl.textContent = "Weather: Clear";
    if (pitchEl) pitchEl.textContent = "Pitch: Good";
    return;
  }
  const { data, error } = await supabase
    .from("competition_fixtures")
    .select("weather, pitch_condition, kit_season")
    .eq("id", f.id)
    .maybeSingle();
  if (!root.isConnected) return;
  const kitEl = root.querySelector("#agreedKit");
  const weatherEl = root.querySelector(".weather");
  const pitchEl = root.querySelector(".pitch");
  if (error || !data) {
    if (weatherEl) weatherEl.textContent = "Weather: —";
    if (pitchEl) pitchEl.textContent = "Pitch: —";
    return;
  }
  const kit = formatKitSeasonLabel(data.kit_season);
  if (kitEl && data.kit_season && kit && kit !== "—") {
    kitEl.hidden = false;
    kitEl.textContent = `Kit: ${kit}`;
    const gap = root.querySelector("#agreedKitGap");
    if (gap) gap.hidden = false;
  }
  if (weatherEl) weatherEl.innerHTML = `Weather: ${formatWeatherChipHtml(data.weather)}`;
  if (pitchEl) pitchEl.innerHTML = `Pitch: ${formatPitchChipHtml(data.pitch_condition)}`;
}

async function fillDiscordOpponentTag(f) {
  const el = document.getElementById("discordOpponentTag");
  if (!el || el.dataset.loaded === "1") return;
  if (scheduleWalkOn) {
    el.dataset.loaded = "1";
    el.innerHTML = " with <b>DemoAway</b>";
    return;
  }
  el.dataset.loaded = "1";
  const opp = ctx?.my_role === "home" ? f.away_club_short_name : f.home_club_short_name;
  const { data } = await supabase.from("Clubs").select("owner").eq("ShortName", opp).maybeSingle();
  const tag = String(data?.owner || "").trim();
  if (tag) el.innerHTML = ` with <b>${tag.replace(/[<>&"]/g, "")}</b>`;
}

function holidayExpiryBannerHtml(f) {
  const row = fixtureExpiryWarnings(f).find((r) => r.kind === "holiday");
  if (!row) return "";
  return `<div class="deadline-box deadline-late"><b>Holiday early play is about to close.</b> ${row.text}</div>`;
}

function finalPlayLineHtml() {
  const d = deadlines;
  if (!d?.ok || !d.final_play_lock) return "";
  const lock = new Date(d.final_play_lock).getTime();
  const soon =
    Number.isFinite(lock) && lock > Date.now() && lock - Date.now() <= 72 * 60 * 60 * 1000;
  const cutoff = finalPlayCutoffNote(d.final_play_lock);
  return infoChipsHtml(
    [
      `Last chance to play: before <b>${formatUkWhen(d.final_play_lock)}</b>`,
      "Still unplayed: more strikes on the fixture loses",
      "Agreed kick-off: the club that missed check-in loses",
      "Reply left after 48 hours: the club that left it loses",
      "Then logins, matches, forfeit losses, other reply fines, and check-ins",
      "Level on all of that: void. Neither club is given the win",
      cutoff || "",
    ],
    soon ? "final-play-soon" : ""
  );
}

function catchUpBannerHtml() {
  if (!ctx?.is_catch_up) return "";
  const playMonth = GPSL_MONTH_LABELS[ctx.fixture?.gpsl_month] || ctx.fixture?.gpsl_month || "original";
  const prop = ctx.proposal_window || {};
  const schedMonth =
    prop.gpsl_month && GPSL_MONTH_LABELS[prop.gpsl_month]
      ? GPSL_MONTH_LABELS[prop.gpsl_month]
      : prop.gpsl_month
        ? prop.gpsl_month
        : "the current GPSL month";
  return `<div class="catch-up-banner">
    <strong>Catch-up match</strong> — originally due in <b>${playMonth}</b>.
    Arrange and play through <b>${schedMonth}</b> until completed.
  </div>`;
}

function holidayCorridorEndLabel() {
  const prop = ctx?.proposal_window || {};
  const endKey = String(prop.gpsl_month || ctx?.fixture?.gpsl_month || "").toLowerCase();
  return GPSL_MONTH_LABELS[endKey] || prop.gpsl_month || null;
}

function holidayEarlyBannerHtml() {
  if (!ctx?.is_holiday_early) return "";
  const playMonthKey = String(ctx.fixture?.gpsl_month || "").toLowerCase();
  const playMonth =
    GPSL_MONTH_LABELS[playMonthKey] || ctx.fixture?.gpsl_month || "later";
  const endLabel = holidayCorridorEndLabel() || playMonth;
  const windowBit =
    endLabel && String(endLabel).toLowerCase() !== String(playMonth).toLowerCase()
      ? `from now through <b>${endLabel}</b> (holiday corridor — early arrange plus catch-up)`
      : `during <b>${playMonth}</b>`;
  return `<div class="catch-up-banner holiday-early-banner">
    <strong>Holiday early play</strong> — this <b>${playMonth}</b> fixture is unlocked now.
    Arrange and play ${windowBit}. Both clubs need a full squad (min 24).
    To play before a later agreed kick-off (e.g. before 19:00): open this Schedule page and use <b>Play now</b> (both must confirm) — Match Day alone has no Play now button.
  </div>`;
}

function noShowLadderBannerHtml(f) {
  const ladder = ctx?.no_show_ladder || {};
  const sch = ctx?.schedule || {};
  const attempt = Number(ladder.play_attempt_count ?? sch.play_attempt_count ?? 0);
  const attempt3 = !!(ladder.attempt3_active || ladder.open_play_active || sch.open_play_active || attempt >= 3);
  const deadlineKey = String(
    ladder.open_play_deadline_gpsl_month || sch.open_play_deadline_gpsl_month || ""
  ).toLowerCase();
  const deadlineLabel = deadlineKey
    ? GPSL_MONTH_LABELS[deadlineKey] || deadlineKey
    : null;
  const homeN = Number(ladder.home_no_show_count ?? 0);
  const awayN = Number(ladder.away_no_show_count ?? 0);
  const homeStrikes = Number(ladder.home_season_strikes ?? 0);
  const awayStrikes = Number(ladder.away_season_strikes ?? 0);
  const homeName = fullClubName(f.home_club_short_name);
  const awayName = fullClubName(f.away_club_short_name);

  if (attempt < 1 && !attempt3) return "";

  const homeLabel = homeName || f.home_club_short_name || "Home";
  const awayLabel = awayName || f.away_club_short_name || "Away";
  const mod = (label, value, sub = "") => `
    <div class="ladder-mod">
      <div class="k">${label}</div>
      <div class="v">${value}</div>
      ${sub ? `<div class="s">${sub}</div>` : ""}
    </div>`;
  const row = `<div class="ladder-row">
    ${mod("Attempt", escapeHtmlLite(`${attempt || 1} of 3`), attempt3 ? "Open play" : "This fixture")}
    ${mod(
      "Fixture no-shows",
      `${homeN}/3 · ${awayN}/3`,
      `${escapeHtmlLite(homeLabel)} ${homeN}/3<br>${escapeHtmlLite(awayLabel)} ${awayN}/3`
    )}
    ${mod(
      "Season strikes",
      `${homeStrikes} · ${awayStrikes}`,
      `${escapeHtmlLite(homeLabel)} ${homeStrikes}<br>${escapeHtmlLite(awayLabel)} ${awayStrikes}`
    )}
    ${mod("Each strike", "₿500k", "Charged when a no-show strike is given")}
    ${mod("3 on this fixture", "₿1m", "The match is forfeited")}
    ${mod("Every 5th strike", "+₿1m", "Season strikes 5, 10, 15…")}
  </div>`;

  if (attempt3) {
    return `${row}<div class="catch-up-banner">
      <strong>Attempt 3</strong> — rearrange freely through
      <b>${deadlineLabel || "original month + 2 GPSL months"}</b> (Play now OK).
      Still unplayed at that lock: more strikes loses, then a missed check-in, or a kick-off left sitting after the 48-hour reply, then logins, matches, forfeit losses, other reply fines, and check-ins. Level: void, neither club is given the win.
    </div>`;
  }

  return row;
}

function infoChipsHtml(items, extraClass = "") {
  const chips = (items || [])
    .filter(Boolean)
    .map((html) => `<span class="info-chip">${html}</span>`)
    .join("");
  if (!chips) return "";
  const cls = extraClass ? `info-chips ${extraClass}` : "info-chips";
  return `<div class="${cls}">${chips}</div>`;
}

function isHolidayTrustCup(f = ctx?.fixture) {
  const code = String(f?.cup_code || "").toLowerCase();
  return code === "champions_league" || code === "europa_league";
}

function playReportPanelHtml(f) {
  const pr = ctx?.play_report;
  if (!pr || pr.available === false) return "";
  const mine = pr.my_report;
  if (!pr.can_report && !mine) return "";
  const trustCup = isHolidayTrustCup(f);

  let body = "";
  if (mine?.status === "open") {
    body = `<p class="meta">Your no-show report is with admin. No extra strike until they uphold it. A missed check-in is already fined, and that is not charged again.</p>`;
  } else if (mine?.status === "upheld") {
    body = `<p class="meta">Admin upheld your no-show report.</p>`;
  } else if (pr.can_report) {
    body = `<p class="meta">Report the other club for not turning up. This works whether or not they checked in. Admin reviews it. If they missed check-in, that fine already stands and is not charged again. If they checked in, the ₿500k and season strike land only when admin upholds the report.</p>
      ${
        trustCup
          ? `<p class="meta">Winter Champions League / Europa only — match video is not required (trust). GPSL league and other cups still need a recording. You can enter the result without waiting for admin. If neither club played, skip this and pick a new time.</p>`
          : `<p class="meta">If the match was still played, add the video link. You can enter the result without waiting for admin. If neither club played, skip this and pick a new time.</p>
      <label class="already-played-video">Match video link, if you played
        <input type="url" id="playReportVideo" placeholder="https://youtube.com/…, https://mega.nz/…, or https://drive.google.com/…" />
      </label>`
      }
      <div class="actions">
        <button type="button" id="reportNoShowPlayedBtn" class="button">They did not turn up — we played</button>
        <button type="button" id="reportNoShowBtn" class="button secondary">They did not turn up</button>
      </div>`;
  }

  if (!body) return "";
  return `<div class="panel" style="border-color:#e8a87c;">
    <h2>Report a no-show</h2>
    ${body}
  </div>`;
}

function wirePlayReportButtons() {
  const playedBtn = document.getElementById("reportNoShowPlayedBtn");
  const plainBtn = document.getElementById("reportNoShowBtn");
  const send = async (matchPlayed) => {
    const videoUrl = document.getElementById("playReportVideo")?.value || "";
    const trustCup = isHolidayTrustCup();
    if (matchPlayed && !trustCup && !videoUrl.trim()) {
      setStatus("Add the match video link. Admin uses it as proof the match was played.", true);
      return;
    }
    const label = matchPlayed
      ? trustCup
        ? "Report them for not turning up?\n\nWinter cup only — no match video needed. Admin reviews it before any extra strike. You can still enter the result."
        : "Report them for not turning up, and send the video?\n\nAdmin reviews it before any extra strike. You can still enter the result."
      : "Report them for not turning up?\n\nAdmin reviews it before any extra strike. If the match was not played, pick a new time.";
    if (!await confirmInPage(label)) return;
    if (playedBtn) playedBtn.disabled = true;
    if (plainBtn) plainBtn.disabled = true;
    const res = await filePlayReport(fixtureId, matchPlayed, videoUrl.trim());
    if (!res.ok) {
      setStatus(res.msg, true);
      if (playedBtn) playedBtn.disabled = false;
      if (plainBtn) plainBtn.disabled = false;
      return;
    }
    setStatus("No-show report sent to admin.");
    await reload();
  };
  if (playedBtn) playedBtn.onclick = () => send(true);
  if (plainBtn) plainBtn.onclick = () => send(false);
}

function alreadyPlayedPanelHtml() {
  const ap = ctx?.already_played;
  if (!ap || ap.completed) return "";
  if (ap.available === false && !ap.can_press && !ap.my_pressed) return "";
  if (ctx?.my_has_manager === false) return "";

  const bothPending =
    ap.status === "open" && (ap.home_pressed || ap.away_pressed) && !(ap.home_pressed && ap.away_pressed);

  let actions = "";
  if (ap.can_press) {
    actions = `<button type="button" id="alreadyPlayedBtn" class="button already-played-go">File already played</button>`;
  } else if (ap.can_cancel) {
    actions = `<button type="button" id="alreadyPlayedCancelBtn" class="button secondary">Cancel my confirm</button>`;
  }

  const statusChip = bothPending
    ? ap.my_pressed
      ? `<span class="info-chip info-chip-wait"><b>Waiting for opponent</b></span>`
      : `<span class="info-chip info-chip-wait"><b>Opponent confirmed</b> — confirm if you played too</span>`
    : "";

  const trustCup = isHolidayTrustCup();
  return `
    <div class="panel already-played-bar">
      <h2>Already played?</h2>
      <div class="info-chips">
        <span class="info-chip">Played before arrangement finished</span>
        <span class="info-chip">One club files it</span>
        <span class="info-chip">${trustCup ? "Winter cup — no video (trust)" : "Match video required"}</span>
        <span class="info-chip">₿500k fine each</span>
        <span class="info-chip info-chip-lines"><span>1 season strike</span><span>5th adds ₿1m</span></span>
        <span class="info-chip">Match Day unlocks for result + stats</span>
        ${statusChip}
      </div>
      ${
        ap.can_press && !trustCup
          ? `<label class="already-played-video">Match video link
              <input type="url" id="alreadyPlayedVideo" placeholder="https://youtube.com/…, https://mega.nz/…, or https://drive.google.com/…" />
            </label>`
          : trustCup && ap.can_press
            ? `<p class="meta">Winter Champions League / Europa only — match video is not required (trust). Not GPSL league or other cups.</p>`
            : ""
      }
      ${actions ? `<div class="actions">${actions}</div>` : ""}
    </div>`;
}

function wireAlreadyPlayedButtons() {
  const pressBtn = document.getElementById("alreadyPlayedBtn");
  if (pressBtn) {
    pressBtn.onclick = async () => {
      const trustCup = isHolidayTrustCup();
      if (
        !await confirmInPage(
          trustCup
            ? "File Already played?\n\nThis charges both clubs now:\n• ₿500k fine each\n• 1 season strike each\n• Match Day unlocks for the result\n\nWinter cup only — no match video needed.\n\nContinue?"
            : "File Already played?\n\nThis charges both clubs now:\n• ₿500k fine each\n• 1 season strike each\n• Match Day unlocks for the result\n\nAdmin can see the video link.\n\nContinue?"
        )
      ) {
        return;
      }
      const videoUrl = document.getElementById("alreadyPlayedVideo")?.value || "";
      if (!trustCup && !videoUrl.trim()) {
        setStatus("Add the match video link first.", true);
        return;
      }
      pressBtn.disabled = true;
      const res = await pressAlreadyPlayed(fixtureId, videoUrl.trim());
      if (!res.ok) {
        setStatus(res.msg, true);
        pressBtn.disabled = false;
        return;
      }
      if (res.data?.completed) {
        setStatus(
          "Filed — ₿500k and a strike applied to both clubs. Enter the result on Match Day."
        );
      } else {
        setStatus("Already played is filed.");
      }
      await reload();
    };
  }
  const cancelBtn = document.getElementById("alreadyPlayedCancelBtn");
  if (cancelBtn) {
    cancelBtn.onclick = async () => {
      cancelBtn.disabled = true;
      const res = await cancelAlreadyPlayed(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, true);
        cancelBtn.disabled = false;
        return;
      }
      setStatus("Already played confirm cancelled.");
      await reload();
    };
  }
}

function scheduleStatusPhrase(f) {
  const sch = ctx?.schedule || {};
  if (f?.is_forfeit) return "Forfeit";
  if (f?.status === "played") return "Played";
  if (ctx?.manual_black_box === true) return "Manual arrange";
  if (ctx?.new_owner_arrange_grace && sch.status !== "agreed" && !sch.agreed_kickoff_at) {
    return "New-owner grace";
  }
  const sideOf = (short) => {
    const s = String(short || "").toUpperCase();
    if (s && s === String(f?.home_club_short_name || "").toUpperCase()) return "home";
    if (s && s === String(f?.away_club_short_name || "").toUpperCase()) return "away";
    return "";
  };
  const otherSide = (short) => {
    const side = sideOf(short);
    if (side === "home") return "away";
    if (side === "away") return "home";
    return "";
  };
  const mo = ctx?.mutual_override;
  if (mo) {
    const mine = myClub?.short || ctx?.my_club_short_name;
    const side = mo.can_confirm ? sideOf(mine) : otherSide(mo.requested_by_club_short_name);
    if (side) return `Waiting on ${side}`;
  }
  if (sch.status === "agreed" && sch.agreed_kickoff_at) return "Kick-off agreed";
  const pending = ctx?.pending_proposal;
  if (pending) {
    const side = otherSide(pending.proposed_by_club_short_name);
    if (side) return `Waiting on ${side}`;
  }
  if (ctx?.can_propose_first) {
    const side = sideOf(myClub?.short || ctx?.my_club_short_name);
    if (side) return `Waiting on ${side}`;
  }
  return "Waiting on home";
}

function scheduleStatusTitle(f) {
  return `Schedule status: ${scheduleStatusPhrase(f)}`;
}

function renderAgreedPanel(root, f, sch) {
  const homeTz = ctx.home_timezone || UK_TZ;
  const awayTz = ctx.away_timezone || UK_TZ;
  const ownerTz = ctx.my_timezone || UK_TZ;
  const ci = ctx.checkin || {};
  const al = ctx.allowances || {};
  const mo = ctx.mutual_override;
  const moOpts = ctx.mutual_override_options || {};
  const homeName = fullClubName(f.home_club_short_name) || f.home_club_short_name || "Home";
  const awayName = fullClubName(f.away_club_short_name) || f.away_club_short_name || "Away";

  let mutualHtml = "";
  let playNowReadyHtml = "";
  const agreedFuture =
    sch.status === "agreed" &&
    sch.agreed_kickoff_at &&
    new Date(sch.agreed_kickoff_at).getTime() > Date.now();
  const playNowBlockedReason = String(moOpts.play_now_block_reason || "").trim();
  const pn = ctx.play_now_session || {};
  const pnActive = pn.active === true;

  if (mo) {
    mutualHtml = mutualPendingPanelHtml(mo, homeTz, awayTz);
  } else if (agreedFuture && ctx.my_has_manager !== false) {
    const canBringForward = moOpts.can_request_play_now === true;
    const freeNewTimeNote = sch.mutual_override_used
      ? "The one free change of kick-off for this fixture is already used. A different time can still be requested from the calendar, and that does not need the free change."
      : "One free change of kick-off per fixture, to a time you are both marked free. A different time from the calendar does not use that free change.";
    const playNowDefaultRaw = moOpts.play_now_kickoff_at
      ? new Date(moOpts.play_now_kickoff_at)
      : new Date(Date.now() + 5 * 60 * 1000);
    let playNowDefaultDate = snapToUkTenMinSlot(playNowDefaultRaw) || playNowDefaultRaw;
    while (
      playNowDefaultDate &&
      !Number.isNaN(playNowDefaultDate.getTime()) &&
      playNowDefaultDate.getTime() <= Date.now()
    ) {
      playNowDefaultDate = new Date(playNowDefaultDate.getTime() + 10 * 60 * 1000);
    }
    const playNowDefault =
      playNowDefaultDate && !Number.isNaN(playNowDefaultDate.getTime())
        ? zonedDateTimeLocalValue(playNowDefaultDate, ownerTz)
        : "";
    const blockNote =
      !canBringForward && playNowBlockedReason
        ? `<p class="meta" style="color:#fc6;margin-top:8px;"><b>Different time unavailable:</b> ${escapeHtmlLite(playNowBlockedReason)}</p>`
        : !canBringForward
          ? `<p class="meta" style="color:#fc6;margin-top:8px;"><b>Different time unavailable</b> right now (holiday early squad, double-booked, or outside the play window).</p>`
          : "";

    const pnSecs = Number(pn.seconds_remaining ?? 0);
    const pnMins = Math.floor(pnSecs / 60);
    const pnRem = pnSecs % 60;
    const pnCountdown = pnActive
      ? `${pnMins}:${String(pnRem).padStart(2, "0")}`
      : "";
    const readyLine = pnActive
      ? `Home: ${pn.home_pressed ? "ready ✓" : "waiting…"} · Away: ${pn.away_pressed ? "ready ✓" : "waiting…"} · Check-ins: Home ${pn.home_checked_in ? "✓" : "—"} · Away ${pn.away_checked_in ? "✓" : "—"}`
      : "";

    playNowReadyHtml = "";
    if (pnActive && pn.status === "miss_open") {
      const canEnter = pn.can_enter_result === true;
      const canReset = pn.can_reset === true;
      let blurb = "Play now window closed. Fines/strikes already applied. Agreed kick-off stays suspended until you enter a result or reset.";
      if (pn.miss_choice_mode === "onesided_checked") {
        blurb =
          "Opponent missed Play now check-in. Their fine and strike stand until a result for this kick-off is confirmed. Either club can enter the result if you played, or reset Play now.";
      } else if (pn.miss_choice_mode === "onesided_missed") {
        blurb =
          "You missed Play now check-in. Your fine and strike stand until a result for this kick-off is confirmed. Either club can enter the result if you played, or reset Play now.";
      } else if (pn.miss_choice_mode === "both_miss") {
        blurb =
          "Neither checked in during Play now. Both fines and strikes stand until a result for this kick-off is confirmed. Either club can enter a result or reset.";
      }
      playNowReadyHtml = `
        <p class="meta"><b>Play now — window closed.</b> ${blurb}</p>
        <p class="meta">${readyLine}</p>
        <div class="actions">
            ${
              canEnter
                ? `<a href="matchday.html?fixture=${f.id}" class="button" style="text-decoration:none;display:inline-block;">Match was played — enter result</a>`
                : ""
            }
            ${
              canReset
                ? '<button type="button" id="playNowResetBtn" class="button secondary">Reset Play now (keep agreed KO)</button>'
                : ""
            }
          </div>`;
    } else if (pnActive) {
      playNowReadyHtml = `
        <p class="meta">
          Both owners press <b>Play now</b>, then check in. Shared window:
          <b><span id="playNowCountdown">${pnCountdown}</span></b> left
          (20 min from first press). The agreed kick-off stays until the match is confirmed played.
          ${pn.ko_forfeit_suspended ? " Original kick-off check-in fines are <b>suspended</b> while this session is active." : ""}
        </p>
        <p class="meta">${readyLine}</p>
        <p class="meta" id="playNowSquadGate" role="status" style="display:none;color:#f88;"></p>
        <div class="actions">
            ${
              pn.my_pressed && !pn.can_press
                ? '<span class="meta">You pressed Play now — waiting for the other club, or check in below.</span>'
                : ""
            }
            ${
              pn.can_check_in
                ? '<button type="button" id="playNowCheckInBtn" class="button">Check in now</button>'
                : ""
            }
            ${
              pn.home_checked_in && pn.away_checked_in
                ? `<a href="matchday.html?fixture=${f.id}" class="button" style="text-decoration:none;display:inline-block;">Enter result on Match Day</a>`
                : ""
            }
            ${
              pn.can_reset
                ? '<button type="button" id="playNowResetBtn" class="button secondary">Cancel Play now</button>'
                : ""
            }
          </div>`;
    } else if (pn.can_press === true) {
      playNowReadyHtml = `
        <p class="meta">
          Ready to play <b>now</b>? The Play now button starts a shared <b>20-minute</b> check-in.
          Both clubs press it, then check in. No allowance is used. The agreed kick-off stays unless the match is played.
        </p>`;
    }

    mutualHtml = `
        <p class="meta">
          Both clubs confirm in Inbox within 24 hours. No fine. This is one choice:
          move the kick-off to another time you are both free, or request a different 10-minute time.
        </p>
        <p class="meta">${freeNewTimeNote}</p>
        ${
          moOpts.can_request_new_time && !pnActive
            ? `<p class="meta" style="margin-top:12px;">Pick another time you are both marked free. This uses the one free change for this fixture.</p>
               <div class="slot-list" id="mutualSlotList"></div>
               <div class="actions">
                 <button type="button" id="newTimeMutualBtn" class="button secondary" disabled>Change kick-off (both agree)</button>
               </div>`
            : `<p class="meta" style="margin-top:12px;">The free change to a mutual time is not available on this fixture right now.</p>`
        }
        <p class="meta" style="margin-top:14px;">
          Or <b>request a different time</b> on the calendar, on a UK 10-minute mark. It has to be earlier than the agreed kick-off. The other club still confirms.
          This does not use the free change, and you can ask again later.
        </p>
        ${blockNote}
        <div class="poke-free-row" style="margin-top:10px;">
          <input type="datetime-local" id="playNowDateTime" step="600" value="${playNowDefault}" ${canBringForward && !pnActive ? "" : "disabled"} />
          <button type="button" id="playNowMutualBtn" class="button secondary" ${canBringForward && !pnActive ? "" : "disabled"} title="${
            pnActive
              ? "Finish or cancel Play now first"
              : canBringForward
                ? ""
                : escapeHtmlLite(playNowBlockedReason || "Unavailable")
          }">Request different time</button>
        </div>
        <p class="meta" id="playNowPreview" hidden></p>
    `;
  } else if (sch.mutual_override_used) {
    mutualHtml = `<p class="meta">The free change of kick-off for this fixture is already used. Change kick-off appears again while the agreed time is still in the future, including a different time from the calendar that does not use that free change.</p>`;
  }

  const agreedMeta = document.getElementById("scheduleMeta");
  if (agreedMeta) {
    agreedMeta.textContent = "";
    agreedMeta.hidden = true;
  }

  const ladderActive =
    !!(ctx?.no_show_ladder?.ladder_active || ctx?.no_show_ladder?.open_play_active) ||
    Number(sch.play_attempt_count || 0) >= 3;

  const playNowTabHtml = playNowReadyHtml || `
    <p class="meta">${
      agreedFuture
        ? "Play now is not available on this fixture right now. When it is, the first press opens a shared 20-minute check-in. Both clubs press it, then check in. No allowance is used. The agreed kick-off stays unless the match is played."
        : "Play now is here while the agreed kick-off is still in the future. The first press opens a shared 20-minute check-in. Both clubs press it, then check in. No allowance is used. The agreed time stays unless the match is played."
    }</p>`;

  const voluntaryLeft = al.reschedule_used_this_month ? "used this GPSL month" : "1 available this GPSL month";
  const emergencyLeft = `${al.emergency_drops_remaining ?? "—"} of 2 left this season`;
  const canPlayNowPress = pn.can_press === true;
  const playNowBusy = pnActive;
  const canChangeKo = !!mo || (agreedFuture && ctx.my_has_manager !== false);
  const canVoluntary = al.can_voluntary_drop === true;
  const canEmergency = !!(al.can_emergency_drop && Number(al.emergency_drops_remaining ?? 0) > 0);
  const off = (unavailable, title) =>
    unavailable ? ` disabled class="button secondary ko-off" title="${escapeHtmlLite(title)}"` : ` class="button secondary"`;
  const koDefault = mo && !pnActive ? "change" : "playnow";
  const koPane = (key) => (key === koDefault ? "" : " hidden");
  const koTab = (key) => (key === koDefault ? " active" : "");

  root.innerHTML = `
    ${catchUpBannerHtml()}
    ${holidayEarlyBannerHtml()}
    ${holidayExpiryBannerHtml(f)}
    <div class="panel match-details">
      <h2>Match details</h2>
      <div class="fixture-head-row">
        <div class="fixture-head">${escapeHtmlLite(
          [formatFixtureCompetition(f), f.gpsl_month ? `GPSL ${GPSL_MONTH_LABELS[f.gpsl_month] || f.gpsl_month}` : ""]
            .filter(Boolean)
            .join(" · ")
        )}</div>
        <div class="conditions-row" id="agreedConditions">
          <span class="kit" id="agreedKit" hidden></span>
          <span class="cond-gap" id="agreedKitGap" hidden>·</span>
          <span class="weather">Weather: …</span>
          <span class="cond-gap">·</span>
          <span class="pitch">Pitch: …</span>
        </div>
      </div>
      <div class="agreed-sides">
        <div class="side-card">
          <div class="agreed-role">Home${ownerTz === homeTz ? " · your time" : ""}</div>
          <div class="agreed-club">${escapeHtmlLite(homeName)}</div>
          <div class="agreed-owner" id="agreedHomeOwner">Owner …</div>
          <div class="agreed-zone">${escapeHtmlLite(tzDisplayName(homeTz))}</div>
          <div class="agreed-now">Now ${escapeHtmlLite(localNowInTz(homeTz))}</div>
          <div class="agreed-checkin">Check-in ${ci.home_checked_in ? "checked in ✓" : "waiting…"}</div>
        </div>
        <div class="side-card">
          <div class="agreed-role">Away${ownerTz === awayTz && ownerTz !== homeTz ? " · your time" : ""}</div>
          <div class="agreed-club">${escapeHtmlLite(awayName)}</div>
          <div class="agreed-owner" id="agreedAwayOwner">Owner …</div>
          <div class="agreed-zone">${escapeHtmlLite(tzDisplayName(awayTz))}</div>
          <div class="agreed-now">Now ${escapeHtmlLite(localNowInTz(awayTz))}</div>
          <div class="agreed-checkin">Check-in ${ci.away_checked_in ? "checked in ✓" : "waiting…"}</div>
        </div>
      </div>
      ${
        ownerTz !== homeTz && ownerTz !== awayTz
          ? `<p class="meta">${escapeHtmlLite(formatOwnerNowLine(ownerTz))}</p>`
          : ""
      }
      ${unavailablePanelHtml(f, { always: true, squadLink: true })}
    </div>
    <div class="panel mutual-panel agreed-card" style="border-color:var(--gpsl-accent, #ff9900);">
      <h2>${escapeHtmlLite(scheduleStatusTitle(f))}</h2>
      <p class="agreed-when kickoff-line">${formatKickoffPair(sch.agreed_kickoff_at, homeTz, awayTz)}</p>
      <p class="meta">Check-in opens <b>10 minutes before</b> kick-off and stays open until <b>10 minutes after</b>. Both must check in before Match Day unlocks for the 30-minute block.</p>
      ${noShowLadderBannerHtml(f)}
      <div class="actions ko-actions">
        ${
          (pnActive && pn.can_check_in) || ci.can_check_in
            ? '<button type="button" id="checkInBtn" class="button">Check in now</button>'
            : ""
        }
        <button type="button" id="addKickoffCalendarBtn" class="button secondary">Add to calendar</button>
        <button type="button" id="${canPlayNowPress ? "playNowReadyBtn" : "koPlayNowBtn"}" class="button${canPlayNowPress || playNowBusy ? "" : " ko-off"}"${canPlayNowPress || playNowBusy ? "" : ` disabled title="${escapeHtmlLite(playNowBlockedReason || "Play now is not available on this fixture right now")}"`}>Play now</button>
        <button type="button" id="koChangeBtn"${off(!canChangeKo, "Change kick-off is available while the agreed kick-off is still in the future")}>Change kick-off</button>
        <button type="button" id="voluntaryDropBtn"${off(!canVoluntary, "Voluntary drop is not available on this fixture right now")}>Voluntary drop</button>
        <button type="button" id="emergencyDropBtn"${off(!canEmergency, "Emergency drop is not available on this fixture right now")}>Emergency drop</button>
      </div>
      <div class="ko-tabs" role="tablist" aria-label="Kick-off options">
        <button type="button" class="ko-tab${koTab("playnow")}" data-ko-tab="playnow" role="tab">Play now</button>
        <button type="button" class="ko-tab${koTab("change")}" data-ko-tab="change" role="tab">Change kick-off</button>
        <button type="button" class="ko-tab${koTab("voluntary")}" data-ko-tab="voluntary" role="tab">Voluntary drop</button>
        <button type="button" class="ko-tab${koTab("emergency")}" data-ko-tab="emergency" role="tab">Emergency drop</button>
        <button type="button" class="ko-tab${koTab("calendar")}" data-ko-tab="calendar" role="tab">Calendar</button>
      </div>
      <div class="ko-pane" data-ko-pane="playnow"${koPane("playnow")}>${playNowTabHtml}</div>
      <div class="ko-pane" data-ko-pane="change"${koPane("change")}>
        ${mutualHtml || `<p class="meta">Change kick-off is available while this kick-off is still in the future. Both clubs confirm in Inbox within 24 hours. No fine. A mutual time uses the one free change for this fixture. A different time from the calendar does not.</p>`}
      </div>
      <div class="ko-pane" data-ko-pane="voluntary"${koPane("voluntary")}>
        <h3>Voluntary drop · ${voluntaryLeft}</h3>
        <p class="meta">Use this when the kick-off is still more than 24 hours away and you already know you cannot play it. One per GPSL month. Not on a catch-up. The other club does not have to agree. No fine. The match goes back to arranging.</p>
        <p class="meta">Example: the match is Sunday and on Thursday you cannot make it. If Change kick-off is still open, agree a new time that way. If you cannot reach them, for example no answer to a Discord DM, use Voluntary drop.</p>
        ${al.can_voluntary_drop ? "" : '<p class="meta">Not available on this fixture right now.</p>'}
      </div>
      <div class="ko-pane" data-ko-pane="emergency"${koPane("emergency")}>
        <h3>Emergency drop · ${emergencyLeft}</h3>
        <p class="meta">Use this inside the last 24 hours, and only before the kick-off time. Two per season. Not on a catch-up. It unschedules the match and moves it to the next play attempt. The other club does not have to agree.</p>
        <p class="meta">Example: two hours before kick-off your connection fails and they are not answering a Discord DM. If a reschedule is still available and they will confirm it, use Change kick-off instead. If none are left, the kick-off can only move when both clubs agree a new time.</p>
        ${
          al.can_emergency_drop && Number(al.emergency_drops_remaining ?? 1) > 0
            ? ""
            : '<p class="meta">Not available on this fixture right now.</p>'
        }
      </div>
      <div class="ko-pane" data-ko-pane="calendar"${koPane("calendar")}>
        <p class="meta">Add to calendar downloads a file for this agreed kick-off. It does not change the match, and it does not message the other club.</p>
      </div>
    </div>
    <div class="panel">
      <h2>Checks for this match</h2>
      <p class="meta">Check-in uses your saved squad: 11 starters, 12 subs, a goalkeeper, and nobody injured or suspended. <a href="${matchdayFixHref(f.id)}" style="color:var(--gpsl-accent, #ff9900);">Check your squad</a>.</p>
      <p class="meta">${
        ladderActive
          ? "A missed check-in is fined when the window closes. After the 30-minute play window, either club can enter a result if you played, or pick a new time. A month-lock 3–0 is not used on a GPSL-arranged fixture."
          : "One club missing check-in is a no-show: ₿500k and a season strike. Both missing is ₿500k and a strike each. After the 30-minute play window, either club can enter a result if you played, or pick a new time."
      }</p>
      ${
        ci.my_has_manager === false
          ? `<p class="meta" style="color:#f88;"><b>No active manager</b> — this match cannot be played. You cannot check in or enter a result until you hire one from the <a href="manager_listings.html" style="color:var(--gpsl-accent, #ff9900);">Manager Transfer Market</a>.</p>`
          : ci.home_has_manager === false || ci.away_has_manager === false
            ? `<p class="meta" style="color:#e8a87c;"><b>Manager required</b> — ${
                ci.home_has_manager === false && ci.away_has_manager === false
                  ? "both clubs"
                  : ci.home_has_manager === false
                    ? "the home club"
                    : "the away club"
              } must have a signed manager before Match Day unlocks.</p>`
            : ""
      }
      <p class="meta" id="checkInSquadGate" style="display:none;color:#f88;"></p>
      <div id="scheduleConsoleMount">
        ${scheduleMatchChecksHtml(f)}
        ${pitchBehaviourPanelHtml({ fixtureId: f.id, requireAck: true, hideItems: true })}
      </div>
      ${playReportPanelHtml(f)}
      ${missChoicePanelHtml(f, ci, al)}
      <div class="actions">
        ${ci.can_check_in ? '<button type="button" id="checkInBtnLower" class="button">Check in now</button>' : ""}
        ${
          !ci.miss_choice_mode && !ci.result_pending && (ci.can_play || ci.can_enter_result)
            ? `<a href="matchday.html?fixture=${f.id}" class="button" style="text-decoration:none;display:inline-block;">Enter result on Match Day</a>`
            : ""
        }
        ${
          !ci.miss_choice_mode && !ci.result_pending && al.can_replay_reset
            ? '<button type="button" id="catchUpResetBtn" class="button secondary">Pick new time to play this month</button>'
            : ""
        }
        ${
          !ci.miss_choice_mode &&
          !ci.result_pending &&
          al.can_catch_up_reset &&
          !al.can_replay_reset
            ? '<button type="button" id="catchUpResetBtn" class="button secondary">Reset for catch-up (pick new time)</button>'
            : ""
        }
      </div>
      ${finalPlayLineHtml()}
    </div>
  `;

  fillAgreedOwners(f);
  fillAgreedConditions(f);
  wirePlayReportButtons();
  const checkInBtn = document.getElementById("checkInBtn");
  const checkInBtnLower = document.getElementById("checkInBtnLower");
  const scheduleConsoleMount = document.getElementById("scheduleConsoleMount");
  if (scheduleConsoleMount) wirePitchAck(scheduleConsoleMount);
  const showKoTab = (key) => {
    document.querySelectorAll(".ko-tab").forEach((tab) => {
      const on = tab.dataset.koTab === key;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.querySelectorAll(".ko-pane").forEach((pane) => {
      pane.hidden = pane.dataset.koPane !== key;
    });
  };
  document.querySelectorAll(".ko-tab").forEach((tab) => {
    tab.onclick = () => showKoTab(tab.dataset.koTab || "playnow");
  });
  const koChangeBtn = document.getElementById("koChangeBtn");
  if (koChangeBtn) {
    koChangeBtn.onclick = async () => {
      if (
        !await confirmInPage(
          "Change kick-off?\n\nBoth clubs confirm in Inbox within 24 hours. No fine.\nA time you are both marked free uses the one free change for this fixture.\nA different time from the calendar does not use that free change, and you can ask again. It has to be earlier than the agreed kick-off.\n\nNothing is sent until you pick a time and confirm the request."
        )
      ) {
        return;
      }
      showKoTab("change");
    };
  }
  const koPlayNowBtn = document.getElementById("koPlayNowBtn");
  if (koPlayNowBtn && !koPlayNowBtn.disabled) {
    koPlayNowBtn.onclick = () => showKoTab("playnow");
  }
  const calBtn = document.getElementById("addKickoffCalendarBtn");
  if (calBtn && sch.agreed_kickoff_at) {
    calBtn.onclick = async () => {
      showKoTab("calendar");
      if (
        !await confirmInPage(
          "Add this kick-off to your calendar?\n\nThis downloads a calendar file for the agreed date and time. It does not change the match, and it does not message the other club."
        )
      ) {
        return;
      }
      const home = fullClubName(f.home_club_short_name) || f.home_club_short_name;
      const away = fullClubName(f.away_club_short_name) || f.away_club_short_name;
      const calMeta = {
        home,
        away,
        competitionLabel: formatFixtureCompetition(f),
        matchday: f.matchday,
        competition_type: f.competition_type,
      };
      const ev = fixtureKickoffEvent({
        id: f.id,
        kickoffAt: sch.agreed_kickoff_at,
        ...calMeta,
      });
      if (!downloadIcs(fixtureKickoffFilename(calMeta), [ev])) {
        setStatus("Could not build calendar file.", true);
      }
    };
  }
  const runRegularCheckIn = async (btn) => {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    if (checkInBtn) checkInBtn.disabled = true;
    if (checkInBtnLower) checkInBtnLower.disabled = true;
    setStatus("Checking in…");
    const res = await checkInToFixture(fixtureId);
    if (!res.ok) {
      const msg = res.msg || "Check-in did not register.";
      setStatus(msg, true);
      if (isSquadCheckinBlockMessage(msg)) {
        await alertInPage(
          `Check-in did not register.\n\n${msg}\n\nOpening Match Day so you can fix the squad, then check in again.`
        );
        window.location = matchdayFixHref(fixtureId);
        return;
      }
      await alertInPage(`Check-in did not register.\n\n${msg}`);
      if (checkInBtn) checkInBtn.disabled = false;
      if (checkInBtnLower) checkInBtnLower.disabled = false;
      return;
    }
    setStatus("Checked in.");
    await reload();
  };
  if (checkInBtn && !(pnActive && pn.can_check_in)) {
    checkInBtn.onclick = () => void runRegularCheckIn(checkInBtn);
  }
  if (checkInBtnLower) {
    checkInBtnLower.onclick = () => void runRegularCheckIn(checkInBtnLower);
  }

  applyCheckinSquadGate(f.id);

  const volBtn = document.getElementById("voluntaryDropBtn");
  if (volBtn) {
    volBtn.onclick = async () => {
      showKoTab("voluntary");
      if (!al.can_voluntary_drop) {
        await alertInPage(
          "Voluntary drop is not available on this fixture right now.\n\nIt is for when the kick-off is still more than 24 hours away, once per GPSL month, and not on a catch-up. It throws away the agreed time. No fine. Use Change kick-off if you can still reach the other club."
        );
        return;
      }
      if (
        !await confirmInPage(
          "Voluntary drop?\n\nThis throws away the agreed kick-off and both clubs arrange again. It uses your 1 reschedule for this GPSL month. No fine. The other club does not have to agree.\n\nUse it when you cannot reach them, for example no answer to a Discord DM. If Change kick-off is still open, use that instead."
        )
      ) {
        return;
      }
      volBtn.disabled = true;
      const res = await voluntaryRescheduleDrop(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, true);
        volBtn.disabled = false;
        return;
      }
      setStatus("Returned to scheduling — propose a new time.");
      await reload();
    };
  }

  const catchUpResetBtn = document.getElementById("catchUpResetBtn");
  if (catchUpResetBtn) {
    catchUpResetBtn.onclick = async () => {
      if (!await confirmInPage(replayResetConfirmMessage(al))) return;
      catchUpResetBtn.disabled = true;
      const res = await catchUpResetSchedule(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, true);
        catchUpResetBtn.disabled = false;
        return;
      }
      setStatus("Catch-up reset — propose a new time in the current GPSL month.");
      await reload();
    };
  }

  const emBtn = document.getElementById("emergencyDropBtn");
  if (emBtn) {
    emBtn.onclick = async () => {
      showKoTab("emergency");
      const left = al.emergency_drops_remaining ?? 0;
      if (!(al.can_emergency_drop && Number(left) > 0)) {
        await alertInPage(
          "Emergency drop is not available on this fixture right now.\n\nIt is only inside the last 24 hours, before kick-off, twice per season, and not on a catch-up. If none are left, the kick-off can only move when both clubs agree a new time."
        );
        return;
      }
      if (
        !await confirmInPage(
          `Emergency drop?\n\nThis is for inside the last 24 hours, before kick-off. It uses 1 of ${left} left this season, unschedules the match, and moves it to the next play attempt. The other club does not have to agree.\n\nExample: your connection fails and they are not answering a Discord DM. If they will confirm a new time, use Change kick-off instead.`
        )
      ) {
        return;
      }
      emBtn.disabled = true;
      const res = await emergencyDrop(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, true);
        emBtn.disabled = false;
        return;
      }
      setStatus("Emergency drop recorded — next attempt; reschedule on this page.");
      await reload();
    };
  }

  let mutualSelectedKickoff = null;
  const mutualSlotList = document.getElementById("mutualSlotList");
  if (mutualSlotList && moOpts.can_request_new_time) {
    const mutualCount = appendKickoffSlotButtons(
      mutualSlotList,
      ctx.intersection_slots || [],
      {
        homeTz,
        awayTz,
        ownerTz,
        excludeIso: sch.agreed_kickoff_at,
        onSelect: (iso, btn, list) => {
          mutualSelectedKickoff = iso;
          list.querySelectorAll(".slot-btn").forEach((b) => b.classList.remove("selected"));
          btn.classList.add("selected");
          const newTimeBtn = document.getElementById("newTimeMutualBtn");
          if (newTimeBtn) newTimeBtn.disabled = false;
        },
      }
    );
    if (!mutualCount) {
      mutualSlotList.innerHTML =
        '<p class="meta" style="color:#888;">No future mutual slots — past times are hidden.</p>';
    }
  }

  const playNowDt = document.getElementById("playNowDateTime");
  const playNowPreview = document.getElementById("playNowPreview");
  const playNowBtn = document.getElementById("playNowMutualBtn");

  const bumpPlayNowToFuture = (snapped) => {
    if (!snapped || Number.isNaN(snapped.getTime())) return null;
    let out = snapped;
    let bumped = false;
    // Local datetime → UK floor snap can land in the past.
    for (let i = 0; i < 144 && out.getTime() <= Date.now(); i++) {
      out = new Date(out.getTime() + 10 * 60 * 1000);
      bumped = true;
    }
    return { iso: out.toISOString(), bumped };
  };

  const readPlayNowIso = () => {
    if (!playNowDt?.value) return null;
    const raw = dateFromZonedDateTimeLocal(playNowDt.value, ownerTz);
    if (!raw) return null;
    const snapped = snapToUkTenMinSlot(raw);
    const bumped = bumpPlayNowToFuture(snapped);
    return bumped?.iso || null;
  };

  const refreshPlayNowPreview = () => {
    if (!playNowPreview) return;
    if (!playNowDt?.value) {
      playNowPreview.hidden = true;
      playNowPreview.textContent = "";
      return;
    }
    const raw = dateFromZonedDateTimeLocal(playNowDt.value, ownerTz);
    const snapped = raw ? snapToUkTenMinSlot(raw) : null;
    const bumped = bumpPlayNowToFuture(snapped);
    if (!bumped?.iso) {
      playNowPreview.hidden = true;
      playNowPreview.textContent = "";
      return;
    }
    playNowPreview.hidden = false;
    playNowPreview.textContent = bumped.bumped
      ? `Will request: ${formatKickoffPair(bumped.iso, homeTz, awayTz)} (bumped to next future UK 10‑min slot)`
      : `Will request: ${formatKickoffPair(bumped.iso, homeTz, awayTz)} (UK 10‑min snap)`;
  };

  if (playNowDt) {
    playNowDt.addEventListener("input", refreshPlayNowPreview);
    playNowDt.addEventListener("change", refreshPlayNowPreview);
    refreshPlayNowPreview();
  }

  const playNowReadyBtn = document.getElementById("playNowReadyBtn");
  if (playNowReadyBtn) {
    playNowReadyBtn.onclick = async () => {
      showKoTab("playnow");
      if (
        !(await confirmInPage(
          "Play now?\n\nThe first press opens a shared 20-minute check-in. Both clubs must press Play now, then check in. No allowance is used. The agreed kick-off stays unless the match is played. Miss the window and the Play now no-show rules apply.",
          { confirmLabel: "Play now" }
        ))
      ) {
        return;
      }
      playNowReadyBtn.disabled = true;
      setStatus("Starting Play now…");
      try {
        const res = await pressPlayNowReady(fixtureId);
        if (!res.ok) {
          const msg = res.msg || "Could not start Play now";
          setStatus(msg, true);
          await alertInPage(msg);
          playNowReadyBtn.disabled = false;
          return;
        }
        setStatus(
          res.data?.both_ready
            ? "Both ready — check in before the countdown ends."
            : "Play now pressed — waiting for opponent."
        );
        await reload();
      } catch (err) {
        const msg = err?.message || String(err) || "Play now failed";
        setStatus(msg, true);
        await alertInPage(msg);
        playNowReadyBtn.disabled = false;
      }
    };
  }

  const playNowCheckInBtn = document.getElementById("playNowCheckInBtn");
  const runPlayNowCheckIn = async (btn) => {
    if (!btn || btn.disabled) return;
    if (
      !(await confirmInPage(
        "Check in for Play now?\n\nThis says you are here inside the 20-minute window. If you do not check in before it ends, that is a missed Play now.",
        { confirmLabel: "Check in" }
      ))
    ) {
      return;
    }
    const ready = await loadMatchdayCheckinReadiness(fixtureId);
    const readyIssues = Array.isArray(ready.data?.issues) ? ready.data.issues.filter(Boolean) : [];
    if (ready.ok && ready.data && ready.data.ok !== true && readyIssues.length) {
      showPlayNowSquadBlock(fixtureId, readyIssues[0]);
      btn.disabled = true;
      if (playNowCheckInBtn) playNowCheckInBtn.disabled = true;
      if (checkInBtn) checkInBtn.disabled = true;
      setStatus(readyIssues[0], true);
      await alertInPage(
        `Play now check-in is blocked.\n\n${readyIssues[0]}\n\nFix the matchday squad, then check in again before the window ends.`
      );
      return;
    }
    btn.disabled = true;
    if (playNowCheckInBtn) playNowCheckInBtn.disabled = true;
    if (checkInBtn) checkInBtn.disabled = true;
    setStatus("Checking in…");
    const res = await checkInToFixture(fixtureId);
    if (!res.ok) {
      const msg = res.msg || "Play now check-in did not register.";
      setStatus(msg, true);
      showPlayNowSquadBlock(fixtureId, msg);
      btn.disabled = false;
      if (playNowCheckInBtn) playNowCheckInBtn.disabled = false;
      if (checkInBtn) checkInBtn.disabled = false;
      await alertInPage(
        `Play now check-in did not register.\n\n${msg}\n\nIf a player is unavailable, injured, or suspended, fix the matchday squad and check in again before the window ends.`
      );
      return;
    }
    setStatus("Checked in.");
    await reload();
  };
  if (playNowCheckInBtn) {
    playNowCheckInBtn.onclick = () => void runPlayNowCheckIn(playNowCheckInBtn);
  }
  if (checkInBtn && pnActive && pn.can_check_in) {
    checkInBtn.onclick = () => void runPlayNowCheckIn(checkInBtn);
  }

  const playNowResetBtn = document.getElementById("playNowResetBtn");
  if (playNowResetBtn) {
    playNowResetBtn.onclick = async () => {
      if (
        !await confirmInPage(
          "Reset Play now? Agreed kick-off stays. Any Play now fines/strikes already applied stay. Check-ins from this session are cleared."
        )
      ) {
        return;
      }
      playNowResetBtn.disabled = true;
      const res = await resetPlayNowSession(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, true);
        playNowResetBtn.disabled = false;
        return;
      }
      setStatus(res.data?.message || "Play now cleared.");
      await reload();
    };
  }

  const pnCountdownEl = document.getElementById("playNowCountdown");
  if (pnCountdownEl && pn?.window_ends_at) {
    const endsAt = new Date(pn.window_ends_at).getTime();
    const tick = () => {
      const left = Math.max(0, Math.floor((endsAt - Date.now()) / 1000));
      const m = Math.floor(left / 60);
      const s = left % 60;
      pnCountdownEl.textContent = `${m}:${String(s).padStart(2, "0")}`;
      if (left <= 0) {
        clearInterval(pnTimer);
        void reload();
      }
    };
    const pnTimer = setInterval(tick, 1000);
    tick();
  }

  if (playNowBtn && !playNowBtn.disabled) {
    playNowBtn.onclick = async () => {
      if (moOpts.can_request_play_now !== true) {
        setStatus(
          playNowBlockedReason ||
            "A different time is unavailable for this fixture right now.",
          true
        );
        return;
      }
      const iso = readPlayNowIso();
      if (!iso) {
        setStatus("Pick a different time on the calendar first.", true);
        return;
      }
      if (new Date(iso).getTime() <= Date.now()) {
        setStatus("That kick-off is already in the past — pick a later time.", true);
        return;
      }
      if (new Date(iso).getTime() >= new Date(sch.agreed_kickoff_at).getTime()) {
        setStatus("That time has to be earlier than the agreed kick-off.", true);
        return;
      }
      if (
        !await confirmInPage(
          `Request this different time?\n\n${formatKickoffPair(iso, homeTz, awayTz)}\n\nThe other club confirms in Inbox within 24 hours. No fine. This does not use the free change, and you can ask again later.`
        )
      ) {
        return;
      }
      playNowBtn.disabled = true;
      setStatus("Sending the different-time request…");
      const res = await requestMutualOverridePlayNow(fixtureId, iso);
      if (!res.ok) {
        setStatus(res.msg, true);
        playNowBtn.disabled = false;
        return;
      }
      setStatus("Request sent — waiting for opponent to confirm.");
      await reload();
    };
  }

  const newTimeBtn = document.getElementById("newTimeMutualBtn");
  if (newTimeBtn) {
    newTimeBtn.onclick = async () => {
      if (!mutualSelectedKickoff) return;
      if (
        !await confirmInPage(
          "Request this kick-off?\n\nBoth clubs confirm in Inbox within 24 hours. No fine. This uses the one free change for this fixture."
        )
      ) {
        return;
      }
      newTimeBtn.disabled = true;
      setStatus("Sending new-time request…");
      const res = await requestMutualOverrideNewTime(fixtureId, mutualSelectedKickoff);
      if (!res.ok) {
        setStatus(res.msg, true);
        newTimeBtn.disabled = false;
        return;
      }
      setStatus("Request sent — waiting for opponent to confirm.");
      await reload();
    };
  }

  wireMutualPendingButtons();
}

function showPlayNowSquadBlock(fixtureId, issue) {
  const text = String(issue || "Matchday squad is not ready for check-in.").trim();
  const html = `<b>Play now check-in is blocked.</b> ${escapeHtmlLite(text)} <a href="${matchdayFixHref(fixtureId)}" style="color:var(--gpsl-accent, #ff9900);">Open Match Day and fix squad</a>.`;
  const playGate = document.getElementById("playNowSquadGate");
  if (playGate) {
    playGate.style.display = "block";
    playGate.innerHTML = html;
    playGate.scrollIntoView({ block: "nearest" });
  }
  const playBtn = document.getElementById("playNowCheckInBtn");
  if (playBtn) playBtn.title = text;
}

async function applyCheckinSquadGate(fixtureId) {
  if (scheduleWalkOn) return;
  const gate = document.getElementById("checkInSquadGate");
  const playGate = document.getElementById("playNowSquadGate");
  const checkInBtn = document.getElementById("checkInBtn");
  const checkInBtnLower = document.getElementById("checkInBtnLower");
  const playNowCheckInBtn = document.getElementById("playNowCheckInBtn");
  if (!gate && !playGate) return;

  const res = await loadMatchdayCheckinReadiness(fixtureId);
  if (!res.ok || !res.data) return;

  const issues = Array.isArray(res.data.issues) ? res.data.issues.filter(Boolean) : [];
  if (res.data.ok || !issues.length) {
    if (gate) gate.style.display = "none";
    if (playGate) playGate.style.display = "none";
    return;
  }

  const issue = String(issues[0]);
  if (gate) {
    gate.style.display = "block";
    gate.innerHTML = `<b>Matchday squad not ready for check-in.</b> ${escapeHtmlLite(issue)} <a href="${matchdayFixHref(fixtureId)}" style="color:var(--gpsl-accent, #ff9900);">Open Match Day and fix squad</a>.`;
  }
  if (playGate) showPlayNowSquadBlock(fixtureId, issue);
  for (const btn of [checkInBtn, checkInBtnLower, playNowCheckInBtn]) {
    if (!btn) continue;
    btn.disabled = true;
    btn.title = issue;
  }
}

function clearCheckinWindowTimer() {
  if (!checkinWindowTimer) return;
  clearTimeout(checkinWindowTimer);
  checkinWindowTimer = null;
}

function armCheckinWindowRefresh() {
  clearCheckinWindowTimer();
  if (scheduleWalkOn || !fixtureId) return;
  const sch = ctx?.schedule;
  const ko = sch?.agreed_kickoff_at;
  if (!ko || sch?.status !== "agreed") return;
  const koMs = new Date(ko).getTime();
  if (!Number.isFinite(koMs)) return;
  const openAt = koMs - 10 * 60 * 1000;
  const closeAt = koMs + 10 * 60 * 1000;
  const now = Date.now();
  let nextAt = null;
  if (now < openAt) nextAt = openAt;
  else if (now <= closeAt) nextAt = closeAt;
  if (nextAt == null) return;
  const wait = Math.max(300, nextAt - now + 500);
  checkinWindowTimer = setTimeout(() => {
    checkinWindowTimer = null;
    void reload().catch(() => {});
  }, wait);
}

function wireCheckinVisibilityRefresh() {
  if (checkinVisibilityWired) return;
  checkinVisibilityWired = true;
  const refreshIfVisible = () => {
    if (document.visibilityState && document.visibilityState !== "visible") return;
    if (scheduleWalkOn || !fixtureId) return;
    void reload().catch(() => {});
  };
  document.addEventListener("visibilitychange", refreshIfVisible);
  window.addEventListener("focus", refreshIfVisible);
}

function render() {
  const root = document.getElementById("scheduleRoot");
  const meta = document.getElementById("scheduleMeta");
  const discord = document.getElementById("discordHint");

  if (!ctx || !root) return;

  const f = ctx.fixture;
  const sch = ctx.schedule;
  const pending = ctx.pending_proposal;
  const monthLabel = GPSL_MONTH_LABELS[f.gpsl_month] || f.gpsl_month;

  if (discord) {
    const showDiscord =
      sch.status !== "agreed" &&
      f.status === "scheduled" &&
      !f.is_forfeit;
    discord.hidden = !showDiscord;
    if (showDiscord) void fillDiscordOpponentTag(f);
  }

  if (f.status === "played" || f.is_forfeit) {
    root.innerHTML = `
      <div class="panel">
        <h2>${escapeHtmlLite(scheduleStatusTitle(f))}</h2>
        <div class="fixture-head">${fixtureTitle(f)}</div>
        ${kitSeasonLineHtml(f)}
        <p class="status-agreed">${f.is_forfeit ? "<b>Forfeit</b> — result recorded." : "<b>Played</b>."}</p>
        <div class="actions">
          <a href="fixtures.html" class="button secondary" style="text-decoration:none;display:inline-block;">Fixtures</a>
        </div>
      </div>
    `;
    return;
  }

  if (ctx.manual_black_box === true) {
    if (discord) discord.hidden = true;
    root.innerHTML = `
      <div class="panel">
        <h2>${escapeHtmlLite(scheduleStatusTitle(f))}</h2>
        <div class="fixture-head">${fixtureTitle(f)}</div>
        ${kitSeasonLineHtml(f)}
        <p class="status-agreed"><b>Manual arrange</b> — both clubs have GPSL match system OFF.</p>
        <p class="meta">Arrange off-site. No propose / reply deadlines on this fixture. Play and enter the result on Match Day during the GPSL month. Still unplayed at month lock → mutual forfeit (0 pts each) + ₿500k each, unless a booked holiday overlaps that month.</p>
        <div class="actions">
          <a href="${`matchday.html?fixture=${encodeURIComponent(String(f.id))}`}" class="button" style="text-decoration:none;display:inline-block;">Match Day</a>
          <a href="fixtures.html" class="button secondary" style="text-decoration:none;display:inline-block;">Fixtures</a>
          <a href="owner_details.html" class="button secondary" style="text-decoration:none;display:inline-block;">Owner Details</a>
        </div>
      </div>
    `;
    return;
  }

  const newOwnerGrace = ctx.new_owner_arrange_grace;
  if (
    newOwnerGrace &&
    sch.status !== "agreed" &&
    !sch.agreed_kickoff_at
  ) {
    if (discord) discord.hidden = true;
    const fromLabel =
      newOwnerGrace.arrange_from_label ||
      newOwnerGrace.arrangeFromLabel ||
      "the following GPSL month";
    const playLabel =
      newOwnerGrace.play_month_label ||
      newOwnerGrace.playMonthLabel ||
      monthLabel;
    const clubBit = newOwnerGrace.club_short || newOwnerGrace.clubShort || "";
    root.innerHTML = `
      <div class="panel" style="border-color:#3a5a7a;background:#0c1824;">
        <h2>${escapeHtmlLite(scheduleStatusTitle(f))}</h2>
        <div class="fixture-head">${fixtureTitle(f)}</div>
        ${kitSeasonLineHtml(f)}
        <p class="status-agreed"><b>New-owner grace</b> — match arrangement deferred.</p>
        <p class="meta">
          ${clubBit ? `<b>${escapeHtmlLite(clubBit)}</b> took` : "A club took"} charge during
          <b>${escapeHtmlLite(playLabel)}</b>. Propose / reply / Discord lock stay closed until
          <b>${escapeHtmlLite(fromLabel)}</b>.
        </p>
        <div class="actions">
          <a href="fixtures.html" class="button secondary" style="text-decoration:none;display:inline-block;">Fixtures</a>
          <a href="club_fixtures.html" class="button secondary" style="text-decoration:none;display:inline-block;">My fixtures</a>
        </div>
      </div>
    `;
    return;
  }

  if (sch.status === "agreed" && sch.agreed_kickoff_at) {
    renderAgreedPanel(root, f, sch);
    return;
  }

  const intersectionSlots = Array.isArray(ctx.intersection_slots)
    ? ctx.intersection_slots
    : [];
  const ownSlots = Array.isArray(ctx.my_window_slots) ? ctx.my_window_slots : [];
  const oppSlots = Array.isArray(ctx.opp_window_slots) ? ctx.opp_window_slots : [];
  const homeTz = ctx.home_timezone || UK_TZ;
  const awayTz = ctx.away_timezone || UK_TZ;
  const ownerTz = ctx.my_timezone || UK_TZ;
  const oppTz =
    ctx.my_role === "home" ? awayTz : ctx.my_role === "away" ? homeTz : awayTz;
  const oppClubShort =
    ctx.my_role === "home"
      ? f.away_club_short_name
      : ctx.my_role === "away"
        ? f.home_club_short_name
        : f.away_club_short_name;
  // Prefer times free for BOTH clubs (each in their own timezone). Away waiting
  // for home's first propose can still see own slots for reference.
  const isAwayWaitingPreview =
    ctx.my_role === "away" &&
    !(ctx.can_propose_first || ctx.can_respond) &&
    !ctx.pending_proposal;
  const futureIntersection = filterSelectableKickoffSlots(intersectionSlots, ownerTz, deadlines?.final_play_lock);
  // Only when server explicitly allows (schedule_poke_no_overlap patch live).
  // Do not infer poke from empty intersection — that looked allowed before the patch.
  const pokeAllowed = ctx.poke_allowed === true;
  const slots = isAwayWaitingPreview ? ownSlots : intersectionSlots;
  const usingCompatibleSlots = !isAwayWaitingPreview;
  const usingPoke =
    !isAwayWaitingPreview && pokeAllowed && futureIntersection.length === 0;
  const pokePatchPending =
    !isAwayWaitingPreview &&
    futureIntersection.length === 0 &&
    ctx.poke_allowed == null;
  const selectableSlots = filterSelectableKickoffSlots(slots, ownerTz, deadlines?.final_play_lock);
  const selectableOppSlots = filterSelectableKickoffSlots(oppSlots, ownerTz, deadlines?.final_play_lock);
  const selectableOwnSlots = filterSelectableKickoffSlots(ownSlots, ownerTz, deadlines?.final_play_lock);
  const usedIsoSet = priorProposedKickoffSet(ctx);
  // Exact mutual kick-offs (both free) — green; never retag as compromise
  const exactMatchIsoSet = new Set(
    (futureIntersection || []).map(kickoffIsoKey)
  );
  // Novel midpoints only (not already on either owner's list / not exact matches)
  const compromiseCandidates = buildCompromiseMidpointSlots(
    selectableOwnSlots,
    selectableOppSlots,
    { ownerTimezone: ownerTz, excludeIsoSet: usedIsoSet }
  );
  const compromiseMetaByIso = new Map(
    compromiseCandidates.map((c) => [kickoffIsoKey(c.iso), c])
  );
  const responseLine = formatResponseDeadlineLine(ctx.response_deadline, myClub.short, ctx.competition_type);
  const responseHtml = responseLine
    ? `<p class="meta" style="color:${ctx.response_deadline?.overdue && ctx.response_deadline?.my_turn ? "#f88" : "#fc6"};">${responseLine}</p>`
    : "";

  if (meta) {
    const comp = formatFixtureCompetition(f);
    const roleText = ctx.my_role === "home" ? "You are the home club" : ctx.my_role === "away" ? "You are the away club" : "";
    const tzLine = `Home ${tzDisplayName(homeTz)} · Away ${tzDisplayName(awayTz)}`;
    meta.textContent = [comp, monthLabel, roleText, tzLine, formatOwnerNowLine(ownerTz)]
      .filter(Boolean)
      .join(" · ");
  }

  choicePreviewTz = { homeTz, awayTz };

  let pendingHtml = "";
  if (pending) {
    const fromOpponent = pending.proposed_by_club_short_name !== myClub.short;
    const pendingChoices = [
      [1, pending.kickoff_at],
      [2, pending.kickoff_at_2],
      [3, pending.kickoff_at_3],
    ].filter(([, iso]) => iso);
    const multiChoice = pendingChoices.length > 1;
    const anyStillValid = pendingChoices.some(([, iso]) => isSelectableKickoffSlot(iso, ownerTz));
    const pendingInMySlots = pendingChoices.some(([ , iso]) =>
      selectableOwnSlots.some((slot) => kickoffIsoKey(slot) === kickoffIsoKey(iso))
    );
    const pokeIncomingNote =
      fromOpponent &&
      pokeAllowed &&
      !pendingInMySlots &&
      anyStillValid
        ? `<p class="meta" style="color:#fc6;">This looks like an <b>availability poke</b> (outside mutual weekly slots). Accept one if you can make it, counter with up to three times, or update your availability on Owner Details.</p>`
        : "";
    const choiceRows = pendingChoices
      .map(([choice, iso]) => {
        const ok = isSelectableKickoffSlot(iso, ownerTz);
        const rank = CHOICE_RANKS[choice - 1];
        const accept =
          ok && fromOpponent && ctx.can_respond
            ? `<div class="actions"><button type="button" class="button" data-accept-choice="${choice}">Accept ${
                multiChoice ? `${rank.toLowerCase()} choice` : "this time"
              }</button></div>`
            : ok || !anyStillValid
              ? ""
              : `<p class="meta" style="color:#f88;">This time has passed.</p>`;
        return `<p class="status-pending">${
          multiChoice ? `<b>${rank} choice</b> ` : ""
        }<span class="kickoff-line">${formatKickoffPair(iso, homeTz, awayTz)}</span></p>${accept}`;
      })
      .join("");
    pendingHtml = `
        <p class="status-pending">
          <b>${fullClubName(pending.proposed_by_club_short_name)}</b>
          ${
            multiChoice
              ? " proposed up to three times. Accept one, or counter with up to three of your own."
              : " proposed:"
          }
        </p>
        ${choiceRows}
        ${pokeIncomingNote}
        ${
          !anyStillValid
            ? `<p class="meta" style="color:#f88;">${
                multiChoice ? "These times have" : "This time has"
              } passed — ask your opponent to counter-propose a future slot.</p>`
            : ""
        }
    `;
  }

  const canPick =
    (ctx.can_propose_first || ctx.can_respond) && ctx.my_has_manager !== false;
  // Show midpoints under exact matches (poke panel has its own list)
  const showCompromiseRow =
    canPick &&
    !isAwayWaitingPreview &&
    compromiseCandidates.length > 0 &&
    !usingPoke;

  const noManagerBanner =
    ctx.my_has_manager === false
      ? `<div class="panel" style="border-color:#662222;background:#1a0a0a;">
          <p style="margin:0;color:#f88;">
            <b>No active manager</b> — matches cannot be played. You cannot arrange a kick-off, check in, or enter a result until you hire one from the
            <a href="manager_listings.html" style="color:var(--gpsl-accent, #ff9900);">Manager Transfer Market</a>.
            Bidding while vacant is fine. Play unlocks once a manager is signed.
          </p>
        </div>`
      : "";

  const proposeLabel = ctx.can_propose_first
    ? "Propose kick-off"
    : ctx.can_respond
      ? "Counter-propose"
      : "Suggest another time";

  const waitingForHomeHtml =
    !canPick &&
    !pending &&
    sch.status === "unscheduled" &&
    ctx.my_has_manager !== false
      ? `<p class="meta" style="margin-top:12px;">
          Either club can propose the kick-off. Open Arrange when you are ready, or wait for an <a href="inbox.html" style="color:var(--gpsl-accent, #ff9900);">Inbox</a> message if your opponent proposes first.
        </p>`
      : "";

  const choiceClicks = [
    "1st click = 1st choice",
    "2nd click = 2nd choice",
    "3rd click = 3rd choice",
  ];
  const isAwayWaiting = !canPick && !pending && sch.status === "unscheduled";
  const slotIntro = isAwayWaiting
    ? infoChipsHtml([
        "Either club can propose",
        "Slots below are ready to use",
        "Or wait for an Inbox invite",
        "Off-site time: Agreed on Discord tab",
      ])
    : usingPoke
      ? infoChipsHtml([
          "No mutual times",
          "Select up to 3 kick-offs",
          ...choiceClicks,
          "Grey = already suggested",
          "Opponent can accept 1 of your proposed date/times or counter with up to 3",
        ])
      : ctx.can_respond
        ? infoChipsHtml([
            "Accept one time above",
            "Or select up to 3 to counter",
            ...choiceClicks,
            "Grey = already suggested",
          ])
        : usingCompatibleSlots
          ? infoChipsHtml([
              "Select up to 3 kick-offs",
              ...choiceClicks,
              `<span style="color:#a8e06a;">Green</span> = exact match`,
              `<span style="color:#9ec0ff;">Blue</span> = compromise (within 2 hours)`,
              "Grey = already suggested",
              "Opponent can accept 1 of your proposed date/times or counter with up to 3",
            ])
          : infoChipsHtml([
              "Select up to 3 kick-offs",
              ...choiceClicks,
              "Click a chosen time again to remove it",
              "Grey = already suggested",
            ]);

  const emptySlotsMsg = usingPoke
    ? ""
    : pokePatchPending
      ? '<p class="meta" style="color:#fc6;">No overlapping weekly times. Availability poke is not enabled on the server yet — both clubs need shared weekly slots on <a href="owner_details.html" style="color:var(--gpsl-accent, #ff9900);">Owner Details</a>, or agree on Discord.</p>'
      : !selectableSlots.length
        ? slots.length
          ? '<p class="meta" style="color:#f88;">All listed slots are in the past for your timezone — update availability for later weeks or wait for the next GPSL month.</p>'
          : usingCompatibleSlots
            ? ctx.poke_allowed === false
              ? '<p class="meta" style="color:#f88;">No overlapping times this window — both clubs need weekly availability on <a href="owner_details.html" style="color:var(--gpsl-accent, #ff9900);">Owner Details</a> that share a common kick-off (or free a booked time). Poke is only available when the server reports no mutual slots.</p>'
              : '<p class="meta" style="color:#f88;">No overlapping times this window — both clubs need weekly availability on <a href="owner_details.html" style="color:var(--gpsl-accent, #ff9900);">Owner Details</a> in their own timezones that share a common world kick-off (or free a time already booked).</p>'
            : '<p class="meta" style="color:#f88;">No slots in this window — set weekly availability on <a href="owner_details.html" style="color:var(--gpsl-accent, #ff9900);">Owner Details</a>, or free a time already booked for another match.</p>'
        : "";

  const pokePanelHtml = usingPoke && canPick
    ? `
      <div class="poke-panel" id="pokePanel">
        <h3 class="poke-heading">Opponent availability · ${escapeHtmlLite(
          fullClubName(oppClubShort) || oppClubShort || "Opponent"
        )} (${escapeHtmlLite(tzDisplayName(oppTz))})</h3>
        <p class="meta">Shown in <b>your</b> timezone so you can compare with your own slots (their local clock is on the second line). Times within <b>2 hours</b> of one of yours are colour‑graded: <b style="color:#8f8;">green = closest</b>, through yellow, to <b style="color:#f88;">red = nearer 2h</b>. Click up to <b>3</b> (1st, then 2nd, then 3rd), pick a <b>compromise</b> below, or enter any free date/time. Times already suggested in this arrangement are greyed out.</p>
        <p class="meta poke-near-note" id="pokeNearNote" hidden></p>
        <div class="slot-list" id="oppSlotList"></div>
        ${
          selectableOppSlots.length
            ? ""
            : `<p class="meta" style="color:#fc6;">They have no free slots in this window — ask them to set weekly availability on Owner Details, or poke any valid GPSL time anyway.</p>`
        }
        <h3 class="poke-heading">Compromise suggestions (under 2h apart)</h3>
        <p class="meta">Blue chips: <b>their exclusive time</b>, <b>yours</b>, and a <b>midpoint</b> if neither already has it. Exact mutuals stay green above.</p>
        <div class="slot-list" id="compromiseSlotList"></div>
        <h3 class="poke-heading">Your availability (comparison)</h3>
        <div class="slot-list" id="ownSlotList"></div>
        ${
          selectableOwnSlots.length
            ? ""
            : `<p class="meta" style="color:#fc6;">You have no free slots listed — still free to poke a time, or <a href="owner_details.html" style="color:var(--gpsl-accent, #ff9900);">set availability</a>.</p>`
        }
        <h3 class="poke-heading">Poke date &amp; time (${escapeHtmlLite(
          tzDisplayName(ownerTz)
        )})</h3>
        <p class="meta">Any future time in the GPSL month window. Snapped to a UK 30‑minute kick-off boundary. Already-suggested times are blocked.</p>
        <div class="poke-free-row">
          <input type="datetime-local" id="pokeDateTime" step="1800" />
          <button type="button" id="pokeUseBtn" class="button secondary">Use this time</button>
        </div>
        <p class="meta" id="pokePreview" hidden></p>
        <div class="actions">
          <button type="button" id="proposeBtn" class="button" disabled>${
            ctx.can_respond ? "Send poke counter" : "Send poke"
          }</button>
        </div>
      </div>`
    : "";

  const mo = ctx.mutual_override;
  const showDiscordTab = ctx.my_has_manager !== false && !mo;
  const mutualPendingHtml =
    mo && ctx.my_has_manager !== false
      ? mutualPendingPanelHtml(mo, homeTz, awayTz)
      : "";

  const gpslSlotsHeading = isAwayWaiting
    ? "Your availability (for reference)"
    : usingPoke
      ? "No mutual slots — poke a time"
      : usingCompatibleSlots
        ? "Kick-off times both clubs can play"
        : "Available slots";

  const gpslSlotBody = `
      <h2>${showDiscordTab ? "GPSL Match Scheduling" : gpslSlotsHeading}</h2>
      ${slotIntro}
      ${emptySlotsMsg}
      ${
        usingPoke
          ? pokePanelHtml || waitingForHomeHtml
          : `<div class="slot-list" id="slotList"></div>
      ${
        showCompromiseRow
          ? `<h3 class="poke-heading" style="margin-top:14px;">Compromise suggestions (under 2h apart)</h3>
        <p class="meta">You each have a nearby time the other doesn’t. Blue chips offer <b>their time</b>, <b>your time</b>, and a <b>midpoint</b> (if nobody already has it). Green above stays exact mutual only — e.g. both free 18:30 stays green; 18:00 (them only) and 19:00 (you only) can appear blue.</p>
        <div class="slot-list" id="compromiseSlotList"></div>`
          : ""
      }
      ${
        canPick && (selectableSlots.length || showCompromiseRow)
          ? `<p class="meta" id="choicePreview" hidden></p>
            <div class="actions">
              <button type="button" id="proposeBtn" class="button" disabled>${proposeLabel}</button>
            </div>`
          : waitingForHomeHtml
      }`
      }
  `;

  const manualNoteHtml = infoChipsHtml(
    [
      "<b>Preferred</b> GPSL scheduling — propose, accept, or counter",
      showDiscordTab
        ? "<b>Alternative</b> Agreed on Discord tab if the time was picked off-site. Both still confirm here."
        : "",
      `<b>Manual</b> Fully off-site, no clocks, only when both match systems are OFF on <a href="owner_details.html">Owner Details</a>`,
    ],
    "schedule-manual-note"
  );

  const schedulingTabsHtml =
    ctx.my_has_manager === false
      ? ""
      : showDiscordTab
        ? `<div class="panel schedule-mode-panel">
      ${manualNoteHtml}
      <div class="schedule-tabs" role="tablist" aria-label="Scheduling mode">
        <button type="button" class="schedule-tab active" data-tab="gpsl" role="tab" aria-selected="true" aria-controls="tabGpsl" id="tabBtnGpsl">GPSL Match Scheduling</button>
        <button type="button" class="schedule-tab" data-tab="discord" role="tab" aria-selected="false" aria-controls="tabDiscord" id="tabBtnDiscord">Agreed on Discord scheduling</button>
      </div>
      <div class="schedule-tab-pane" id="tabGpsl" role="tabpanel" aria-labelledby="tabBtnGpsl">
        ${gpslSlotBody}
      </div>
      <div class="schedule-tab-pane discord-pane" id="tabDiscord" role="tabpanel" aria-labelledby="tabBtnDiscord" hidden>
        ${discordLockPanelBodyHtml()}
      </div>
    </div>`
        : `<div class="panel">
      ${manualNoteHtml}
      ${gpslSlotBody}
    </div>`;

  const alreadyPlayedHtml = alreadyPlayedPanelHtml();

  root.innerHTML = `
    ${alreadyPlayedHtml}
    ${catchUpBannerHtml()}
    ${holidayEarlyBannerHtml()}
    ${holidayExpiryBannerHtml(f)}
    ${noManagerBanner}
    <div class="panel">
      <h2>${escapeHtmlLite(scheduleStatusTitle(f))}</h2>
      <div class="fixture-head">${fixtureTitle(f)}</div>
      ${kitSeasonLineHtml(f)}
      ${timezoneComparePanelHtml(f, homeTz, awayTz, ownerTz)}
      ${unavailablePanelHtml(f)}
      ${responseHtml}
      ${ctx.my_has_manager === false ? "" : pendingHtml}
      ${deadlineBoxHtml(f)}
      ${
        ctx.my_has_manager !== false &&
        (ctx.allowances?.can_replay_reset || ctx.allowances?.can_catch_up_reset)
          ? `<div class="actions">
              <button type="button" id="catchUpResetBtn" class="button secondary">${
                ctx.allowances?.can_replay_reset
                  ? "Pick new time to play this month"
                  : "Reset catch-up scheduling"
              }</button>
            </div>`
          : ""
      }
    </div>
    ${mutualPendingHtml}
    ${schedulingTabsHtml}
  `;

  if (alreadyPlayedHtml) {
    wireAlreadyPlayedButtons();
  }
  if (showDiscordTab) {
    wireScheduleModeTabs("gpsl");
    wireDiscordLockPanel(homeTz, awayTz, ownerTz, usedIsoSet);
  }
  if (mutualPendingHtml) {
    wireMutualPendingButtons();
  }

  const slotList = document.getElementById("slotList");
  if (slotList) {
    appendKickoffSlotButtons(slotList, slots, {
      homeTz,
      awayTz,
      ownerTz,
      usedIsoSet,
      exactMatchIsoSet: usingCompatibleSlots ? exactMatchIsoSet : null,
      compromiseMetaByIso: null, // mutual list = exact matches only (green)
      onSelect: canPick
        ? (iso) => {
            if (usedIsoSet.has(kickoffIsoKey(iso))) return;
            toggleKickoffChoice(iso);
          }
        : null, // reference-only when waiting for home (unless you opened the drop)
    });
    if (!canPick && selectableSlots.length) {
      const note = document.createElement("p");
      note.className = "meta";
      note.style.color = "#fc6";
      note.style.marginTop = "8px";
      note.innerHTML = isAwayWaiting
        ? "Clicks on these times are ignored until home proposes (or use <b>Agreed on Discord</b>)."
        : "You can’t propose from this club right now.";
      slotList.insertAdjacentElement("afterend", note);
    }
  }

  if (usingPoke && canPick) {
    wirePokePanel({
      homeTz,
      awayTz,
      ownerTz,
      oppTz,
      selectableOppSlots,
      selectableOwnSlots,
      usedIsoSet,
    });
  } else if (showCompromiseRow) {
    const compromiseList = document.getElementById("compromiseSlotList");
    if (compromiseList) {
      appendKickoffSlotButtons(
        compromiseList,
        compromiseCandidates.map((c) => c.iso),
        {
          homeTz,
          awayTz,
          ownerTz,
          usedIsoSet,
          compromiseMetaByIso,
          onSelect: (iso) => {
            if (usedIsoSet.has(kickoffIsoKey(iso))) return;
            toggleKickoffChoice(iso);
          },
        }
      );
    }
  }

  const proposeBtn = document.getElementById("proposeBtn");
  if (proposeBtn) {
    proposeBtn.onclick = async () => {
      if (!selectedKickoffs.length) return;
      if (selectedKickoffs.some((iso) => usedIsoSet.has(kickoffIsoKey(iso)))) {
        setStatus(
          "That kick-off was already suggested in this arrangement — pick a different time.",
          true
        );
        return;
      }
      proposeBtn.disabled = true;
      setStatus(usingPoke ? "Sending poke…" : "Sending proposal…");
      const res = await proposeKickoff(fixtureId, selectedKickoffs);
      if (!res.ok) {
        setStatus(res.msg, true);
        proposeBtn.disabled = false;
        return;
      }
      const n = selectedKickoffs.length;
      setStatus(
        usingPoke
          ? n > 1
            ? "Poke sent with your choices — opponent can accept one or counter (reply clock running)."
            : "Poke sent — opponent can accept or counter (reply clock running)."
          : n > 1
            ? "Proposal sent — they can accept any of those times, or counter."
            : "Proposal sent — check your inbox."
      );
      await reload();
    };
  }

  const catchUpResetBtn = document.getElementById("catchUpResetBtn");
  if (catchUpResetBtn) {
    catchUpResetBtn.onclick = async () => {
      if (!await confirmInPage(replayResetConfirmMessage(ctx.allowances))) return;
      catchUpResetBtn.disabled = true;
      const res = await catchUpResetSchedule(fixtureId);
      if (!res.ok) {
        setStatus(res.msg, true);
        catchUpResetBtn.disabled = false;
        return;
      }
      setStatus("Catch-up reset — propose a new time in the current GPSL month.");
      await reload();
    };
  }

  document.querySelectorAll("[data-accept-choice]").forEach((acceptBtn) => {
    acceptBtn.onclick = async () => {
      const choice = Number(acceptBtn.dataset.acceptChoice) || 1;
      document.querySelectorAll("[data-accept-choice]").forEach((btn) => {
        btn.disabled = true;
      });
      setStatus("Accepting…");
      const res = await acceptProposal(pending.id, choice);
      if (!res.ok) {
        setStatus(res.msg, !res.soft);
        document.querySelectorAll("[data-accept-choice]").forEach((btn) => {
          btn.disabled = false;
        });
        if (res.soft) await reload();
        return;
      }
      setStatus("Kick-off agreed.");
      await reload();
    };
  });

  paintKickoffChoices();
}

async function reload() {
  if (scheduleWalkOn) {
    paintScheduleDemoScene(scheduleWalkScene);
    return;
  }
  if (scheduleReloadBusy) return;
  scheduleReloadBusy = true;
  try {
    await reloadScheduleContext();
  } finally {
    scheduleReloadBusy = false;
    armCheckinWindowRefresh();
  }
}

async function reloadScheduleContext() {
  const next = await loadScheduleContext(fixtureId, adminPreview ? previewShort : null);
  if (scheduleWalkOn) {
    paintScheduleDemoScene(scheduleWalkScene);
    return;
  }
  ctx = next;
  if (ctx?.fixture) {
    const { data: cond } = await supabase
      .from("competition_fixtures_public")
      .select("kit_season, weather, pitch_condition, gpsl_month")
      .eq("id", fixtureId)
      .maybeSingle();
    if (cond?.kit_season) ctx.fixture.kit_season = cond.kit_season;
    if (cond?.weather) ctx.fixture.weather = cond.weather;
    if (cond?.pitch_condition) ctx.fixture.pitch_condition = cond.pitch_condition;
    if (cond?.gpsl_month) ctx.fixture.gpsl_month = cond.gpsl_month;
  }
  try {
    const { data: bb } = await supabase.rpc("fixture_is_manual_black_box", {
      p_fixture_id: fixtureId,
    });
    if (ctx && typeof ctx === "object") ctx.manual_black_box = bb === true;
  } catch {
    if (ctx && typeof ctx === "object") ctx.manual_black_box = false;
  }
  fixtureUnavailable = await loadFixtureUnavailable(supabase, fixtureId);
  const { data: dl, error: dlErr } = await supabase.rpc("match_schedule_fixture_deadlines", {
    p_fixture_id: fixtureId,
  });
  if (scheduleWalkOn) {
    paintScheduleDemoScene(scheduleWalkScene);
    return;
  }
  deadlines = dlErr ? null : dl;
  selectedKickoffs = [];
  render();
  lockPreviewSchedule();
  armCheckinWindowRefresh();
}

function showSchedulePickFixture() {
  const root = document.getElementById("scheduleRoot");
  if (!root) return;
  root.innerHTML = `<div class="panel">
        <p>Pick a fixture to arrange its kick-off.</p>
        <div class="actions">
          <a href="club_fixtures.html" class="button" style="text-decoration:none;display:inline-block;">My club fixtures</a>
          <a href="dashboard.html#matchdayChecklist" class="button secondary" style="text-decoration:none;display:inline-block;">Matchday checklist</a>
        </div>
      </div>`;
}

function demoHalfHourSlots() {
  const slots = [];
  let cursor = snapToUkHalfHourSlot(new Date(Date.now() + 36 * 60 * 60 * 1000));
  if (!cursor) cursor = new Date(Date.now() + 40 * 60 * 60 * 1000);
  for (let i = 0; i < 4; i += 1) {
    slots.push(new Date(cursor.getTime() + i * 24 * 60 * 60 * 1000).toISOString());
  }
  return slots;
}

function demoBaseContext() {
  const slots = demoHalfHourSlots();
  const own = slots.slice(0, 3);
  const opp = [new Date(new Date(slots[0]).getTime() - 60 * 60 * 1000).toISOString(), slots[1], slots[2]];
  const mutual = [slots[1], slots[2], slots[3]];
  const unlock = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const lock = new Date(Date.now() + 18 * 24 * 60 * 60 * 1000).toISOString();
  return {
    fixture: {
      id: 900001,
      home_club_short_name: "Harborough Demo",
      away_club_short_name: "Riverside Demo",
      gpsl_month: "december",
      competition_type: "league",
      status: "scheduled",
      is_forfeit: false,
      kit_season: "winter",
      weather: "clear",
      pitch_condition: "good",
      matchday: 14,
    },
    schedule: {
      status: "unscheduled",
      agreed_kickoff_at: null,
      play_attempt_count: 0,
      mutual_override_used: false,
    },
    my_role: "home",
    my_club_short_name: "Harborough Demo",
    my_has_manager: true,
    can_propose_first: true,
    can_respond: false,
    pending_proposal: null,
    intersection_slots: mutual,
    my_window_slots: own.concat(mutual),
    opp_window_slots: opp,
    poke_allowed: false,
    home_timezone: UK_TZ,
    away_timezone: "Europe/Madrid",
    my_timezone: UK_TZ,
    allowances: {
      reschedule_used_this_month: false,
      emergency_drops_remaining: 2,
      can_voluntary_drop: false,
      can_emergency_drop: false,
      can_replay_reset: false,
      can_catch_up_reset: false,
    },
    checkin: {
      home_checked_in: false,
      away_checked_in: false,
      can_check_in: false,
      can_play: false,
      can_enter_result: false,
      my_has_manager: true,
      home_has_manager: true,
      away_has_manager: true,
    },
    mutual_override: null,
    mutual_override_options: {
      can_request_play_now: false,
      can_request_new_time: false,
      play_now_block_reason: "",
      play_now_kickoff_at: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
    },
    play_now_session: { active: false, can_press: false },
    proposal_window: { unlock_at: unlock, lock_at: lock, gpsl_month: "december" },
    manual_black_box: false,
    already_played: { available: false, can_press: false, completed: true },
    play_report: null,
    no_show_ladder: {},
    is_catch_up: false,
    response_deadline: null,
    prior_proposed_kickoffs: [],
  };
}

function agreedKickoff(hoursAhead) {
  const raw = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
  return (snapToUkHalfHourSlot(raw) || raw).toISOString();
}

function paintScheduleDemoScene(scene) {
  scheduleWalkScene = scene || "intro";
  const next = demoBaseContext();
  const slots = next.intersection_slots;
  const agreed = agreedKickoff(72);
  const soon = agreedKickoff(6);
  const imminent = new Date(Date.now() + 4 * 60 * 1000).toISOString();
  const past = new Date(Date.now() - 40 * 60 * 1000).toISOString();

  deadlines = {
    ok: true,
    propose_by: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
    anyone_has_proposed: false,
    home_has_proposed: false,
    final_play_lock: new Date(Date.now() + 40 * 24 * 60 * 60 * 1000).toISOString(),
  };
  fixtureUnavailable = { home: [], away: [] };

  if (scene === "poke") {
    next.intersection_slots = [];
    next.poke_allowed = true;
  } else if (scene === "sent") {
    next.can_propose_first = false;
    next.pending_proposal = {
      id: 1,
      proposed_by_club_short_name: "Harborough Demo",
      kickoff_at: slots[0],
      kickoff_at_2: slots[1],
      kickoff_at_3: null,
    };
    next.response_deadline = {
      due_at: new Date(Date.now() + 40 * 60 * 60 * 1000).toISOString(),
      my_turn: false,
      overdue: false,
    };
    deadlines.anyone_has_proposed = true;
  } else if (scene === "incoming") {
    next.can_propose_first = false;
    next.can_respond = true;
    next.pending_proposal = {
      id: 2,
      proposed_by_club_short_name: "Riverside Demo",
      kickoff_at: slots[0],
      kickoff_at_2: slots[1],
      kickoff_at_3: slots[2],
    };
    next.response_deadline = {
      due_at: new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString(),
      my_turn: true,
      overdue: false,
    };
    deadlines.anyone_has_proposed = true;
  } else if (scene === "discord" || scene === "already") {
    if (scene === "already") {
      next.already_played = {
        available: true,
        can_press: true,
        completed: false,
        status: "open",
        home_pressed: false,
        away_pressed: true,
        my_pressed: false,
      };
    }
  } else if (
    scene === "agreed" ||
    scene === "playnow" ||
    scene === "playnow-live" ||
    scene === "change" ||
    scene === "voluntary" ||
    scene === "emergency" ||
    scene === "checkin" ||
    scene === "noshow-one" ||
    scene === "noshow-both" ||
    scene === "catchup-agreed"
  ) {
    next.schedule = {
      status: "agreed",
      agreed_kickoff_at: scene === "emergency" ? soon : scene === "checkin" ? imminent : scene === "noshow-one" || scene === "noshow-both" ? past : agreed,
      play_attempt_count: scene === "noshow-one" || scene === "noshow-both" ? 1 : 0,
      mutual_override_used: false,
    };
    next.mutual_override_options = {
      can_request_play_now: scene === "agreed" || scene === "playnow" || scene === "change" || scene === "voluntary",
      can_request_new_time: scene === "agreed" || scene === "playnow" || scene === "change" || scene === "voluntary",
      play_now_block_reason: "",
      play_now_kickoff_at: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
    };
    next.play_now_session = {
      active: false,
      can_press: scene === "agreed" || scene === "playnow" || scene === "change" || scene === "voluntary",
    };
    next.allowances.can_voluntary_drop = scene === "agreed" || scene === "playnow" || scene === "change" || scene === "voluntary";
    next.allowances.can_emergency_drop = scene === "emergency";
    next.allowances.emergency_drops_remaining = scene === "emergency" ? 2 : 2;
    deadlines.anyone_has_proposed = true;
  }

  if (scene === "playnow-live") {
    next.play_now_session = {
      active: true,
      status: "open",
      can_press: false,
      my_pressed: true,
      home_pressed: true,
      away_pressed: false,
      home_checked_in: false,
      away_checked_in: false,
      can_check_in: true,
      can_reset: true,
      seconds_remaining: 1120,
      ko_forfeit_suspended: true,
    };
    next.mutual_override_options.can_request_play_now = false;
    next.mutual_override_options.can_request_new_time = false;
  }

  if (scene === "checkin") {
    next.checkin.can_check_in = true;
    next.mutual_override_options.can_request_play_now = false;
    next.play_now_session.can_press = false;
  }

  if (scene === "noshow-one" || scene === "noshow-both") {
    next.checkin = {
      ...next.checkin,
      home_checked_in: scene === "noshow-one",
      away_checked_in: false,
      can_check_in: false,
      miss_choice_mode: scene === "noshow-one" ? "onesided_checked" : "both_miss",
      can_enter_result: true,
    };
    next.allowances.can_replay_reset = true;
    next.play_report = scene === "noshow-one" ? { available: true, can_report: true } : null;
    next.no_show_ladder = {
      ladder_active: true,
      play_attempt_count: 1,
      home_no_show_count: scene === "noshow-one" ? 0 : 1,
      away_no_show_count: 1,
      home_season_strikes: scene === "noshow-both" ? 1 : 0,
      away_season_strikes: 1,
    };
    next.mutual_override_options.can_request_play_now = false;
    next.play_now_session.can_press = false;
  }

  if (scene === "catchup" || scene === "catchup-agreed") {
    next.is_catch_up = true;
    next.proposal_window.gpsl_month = "january";
    next.allowances.can_voluntary_drop = false;
    next.allowances.can_emergency_drop = false;
    if (scene === "catchup-agreed") {
      next.allowances.can_catch_up_reset = true;
      next.schedule.agreed_kickoff_at = past;
    }
  }

  if (scene === "manual") next.manual_black_box = true;
  if (scene === "nomanager") {
    next.my_has_manager = false;
    next.can_propose_first = false;
    next.checkin.my_has_manager = false;
  }

  myClub.short = "Harborough Demo";
  fixtureId = 900001;
  ctx = next;
  selectedKickoffs = [];
  render();
  const discord = document.getElementById("discordHint");
  if (discord && scene === "discord") discord.hidden = false;
}

function wireScheduleWalkthrough() {
  const select = document.getElementById("pageWalkthroughSelect");
  if (!select || select.dataset.wired === "1") return;
  select.dataset.wired = "1";
  select.addEventListener("change", () => {
    const choice = select.value;
    if (choice !== "schedule") return;
    if (scheduleWalkthroughActive()) stopScheduleWalkthrough();
    beginScheduleWalkthrough();
  });
}

function beginScheduleWalkthrough() {
  if (scheduleWalkOn) return;
  scheduleWalkRestore = {
    ctx,
    deadlines,
    fixtureId,
    myShort: myClub.short,
    unavailable: fixtureUnavailable,
    meta: document.getElementById("scheduleMeta")?.textContent || "",
    metaHidden: !!document.getElementById("scheduleMeta")?.hidden,
  };
  scheduleWalkOn = true;
  const select = document.getElementById("pageWalkthroughSelect");
  if (select) select.value = "schedule";
  paintScheduleDemoScene("intro");
  startScheduleWalkthrough({
    showScene: (scene) => paintScheduleDemoScene(scene),
    onExit: () => endScheduleWalkthrough(),
  });
}

function endScheduleWalkthrough() {
  if (!scheduleWalkOn) return;
  scheduleWalkOn = false;
  const restore = scheduleWalkRestore;
  scheduleWalkRestore = null;
  const select = document.getElementById("pageWalkthroughSelect");
  if (select) select.value = "";
  const meta = document.getElementById("scheduleMeta");
  if (meta && restore) {
    meta.hidden = restore.metaHidden;
    meta.textContent = restore.meta;
  }
  if (restore?.fixtureId) {
    ctx = restore.ctx;
    deadlines = restore.deadlines;
    fixtureId = restore.fixtureId;
    myClub.short = restore.myShort;
    fixtureUnavailable = restore.unavailable;
    void reload();
    return;
  }
  ctx = null;
  fixtureId = null;
  myClub.short = restore?.myShort || myClub.short;
  showSchedulePickFixture();
}

function lockPreviewSchedule() {
  if (!adminPreview) return;
  const root = document.getElementById("scheduleRoot");
  if (!root) return;
  root.querySelectorAll("button").forEach((btn) => {
    btn.disabled = true;
  });
  root.querySelectorAll("a[href]").forEach((link) => {
    const href = link.getAttribute("href") || "";
    if (!/matchday\.html|fixture_schedule\.html/i.test(href) || !previewShort) return;
    const url = new URL(href, window.location.href);
    url.searchParams.set("club", previewShort);
    link.setAttribute("href", `${url.pathname.split("/").pop()}${url.search}${url.hash}`);
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  fixtureId = parseFixtureId();
  wireCheckinVisibilityRefresh();

  await initGlobal();
  await loadClubsMap();
  setSeasonCalendarMonths(await loadSeasonCalendarMonths(supabase));

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  const preview = await resolveAdminClubContext(user, "gpsl_admin_schedule_club");
  await mountAdminClubPicker(preview, {
    sessionKey: "gpsl_admin_schedule_club",
    label: "Preview club schedule: ",
    hint: "Admin only. These are the propose, reply, and check-in options that club sees. Clicks are not saved.",
  });
  adminPreview = !!preview.adminPreview;
  previewShort = adminPreview ? preview.shortName : null;

  if (preview.shortName) {
    myClub.short = preview.shortName;
  } else {
    const { data: club } = await supabase
      .from("Clubs")
      .select("ShortName")
      .eq("owner_id", user.id)
      .maybeSingle();
    myClub.short = club?.ShortName || null;
  }

  wireScheduleWalkthrough();
  const walkParam = new URLSearchParams(window.location.search).get("walk");
  if (walkParam === "schedule") beginScheduleWalkthrough();
  resumeMatchProcessWalkthrough();

  if (!fixtureId) {
    showSchedulePickFixture();
    return;
  }

  if (!myClub.short) {
    setStatus("No club linked to this account.", true);
    return;
  }

  try {
    await reload();
  } catch (err) {
    const msg = err.message || String(err);
    setStatus(
      /match_schedule_fixture_context|admin_schedule_preview|fixture_check_in|fixture_mutual_override/.test(msg)
        ? "Match scheduling is unavailable right now — please tell the league admin."
        : msg,
      true
    );
  }
});
