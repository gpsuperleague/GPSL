/**
 * Dashboard mid-header: live matchday synopsis for fixtures in the
 * kick-off −30m → +30m window. Check-in / Match Day actions.
 */

import { supabase } from "./global.js";
import { loadOwnerPreviewBundle, ownerPreviewClub, withPreviewClub } from "./admin_owner_preview.js?v=20261113-admin-view";
import { fullClubName } from "./clubs_lookup.js";
import { loadMatchdayCheckinReadiness } from "./match_scheduling.js";
import {
  loadFixtureUnavailable,
  formatOwnUnavailableLine,
} from "./player_discipline.js?v=20261116-review-fix";

const REFRESH_MS = 20_000;
const UK_TZ = "Europe/London";

let refreshTimer = null;
let clubShort = null;
let ownerTz = UK_TZ;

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

function matchdayFixHref(fixtureId) {
  return `matchday.html?fixture=${encodeURIComponent(fixtureId)}&fix_checkin_squad=1`;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function zoneShort(tz) {
  const city = String(tz || UK_TZ).split("/").pop() || UK_TZ;
  return city.replace(/_/g, " ");
}

function formatKickoffInZone(iso, timeZone) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const opts = { weekday: "short", hour: "2-digit", minute: "2-digit" };
  try {
    return d.toLocaleString("en-GB", { ...opts, timeZone: timeZone || UK_TZ });
  } catch {
    return d.toLocaleString("en-GB", { ...opts, timeZone: UK_TZ });
  }
}

async function loadOwnerTimezone() {
  if (!clubShort) return;
  try {
    const { data, error } = await supabase.rpc("match_schedule_club_timezone", {
      p_club: clubShort,
    });
    if (error) {
      console.warn("matchday timezone:", error.message);
      return;
    }
    const tz = String(data || "").trim();
    if (tz) ownerTz = tz;
  } catch (err) {
    console.warn("matchday timezone:", err);
  }
}

function formatKickoffUk(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function competitionLabel(fx) {
  const t = String(fx.competition_type || "").toLowerCase();
  if (t === "cup" || fx.cup_code) {
    return fx.cup_code ? String(fx.cup_code).toUpperCase() : "Cup";
  }
  if (fx.matchday != null) return `MD${fx.matchday}`;
  return "League";
}

function minutesUntil(iso) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.round((t - Date.now()) / 60000);
}

function statusLine(fx) {
  if (fx.can_enter_result) {
    return "Both checked in — enter the result";
  }
  if (fx.can_check_in) {
    return "Check-in open now (from 10 min before KO until 10 min after)";
  }
  if (fx.before_checkin || fx.before_kickoff) {
    const openAt = fx.checkin_opens_at || fx.agreed_kickoff_at;
    const m = minutesUntil(openAt);
    if (m != null && m > 0) {
      return `Check-in opens in ${m} min (10 min before kick-off)`;
    }
    return "Check-in opens 10 min before kick-off";
  }
  if (fx.my_checked_in && !(fx.home_checked_in && fx.away_checked_in)) {
    return "You are checked in — waiting for opponent";
  }
  if (!fx.my_checked_in) {
    return "Check-in window closed — see Schedule";
  }
  return "Match window open";
}

function renderFixtureCard(fx) {
  const home = fullClubName(fx.home_club_short_name) || fx.home_club_name;
  const away = fullClubName(fx.away_club_short_name) || fx.away_club_name;
  const vs = `${escapeHtml(home)} vs ${escapeHtml(away)}`;
  const kickOwner = formatKickoffInZone(fx.agreed_kickoff_at, ownerTz);
  const kickUk = formatKickoffUk(fx.agreed_kickoff_at);
  const kickLabel = ownerTz === UK_TZ ? kickOwner : `${kickOwner} ${zoneShort(ownerTz)}`;
  const kickTitle = ownerTz === UK_TZ
    ? `UK: ${kickUk}`
    : `${zoneShort(ownerTz)}: ${kickOwner}. UK: ${kickUk}`;
  const fid = Number(fx.fixture_id);
  const scheduleHref = withPreviewClub(`fixture_schedule.html?fixture=${fid}`);
  const matchdayHref = withPreviewClub(`matchday.html?fixture=${fid}`);

  const checks = `
    <span class="dash-md-check ${fx.home_checked_in ? "is-in" : ""}" title="Home check-in">H${fx.home_checked_in ? "✓" : "·"}</span>
    <span class="dash-md-check ${fx.away_checked_in ? "is-in" : ""}" title="Away check-in">A${fx.away_checked_in ? "✓" : "·"}</span>
  `;

  let actions = "";
  if (fx.can_check_in && !ownerPreviewClub()) {
    actions += `<button type="button" class="dash-md-btn dash-md-checkin" data-fixture-id="${fid}">Check in</button>`;
  }
  if (fx.can_enter_result) {
    actions += `<a class="dash-md-btn dash-md-result" href="${matchdayHref}">Enter result</a>`;
  }
  actions += `<a class="dash-md-btn dash-md-link" href="${withPreviewClub(`matchday_experience.html?fixture=${fid}`)}">Experience</a>`;
  actions += `<a class="dash-md-btn dash-md-link" href="${scheduleHref}">Schedule</a>`;
  if (fx.can_check_in || fx.before_kickoff) {
    actions += `<a class="dash-md-btn dash-md-link" href="${matchdayHref}">Match Day</a>`;
  }

  return `
    <div class="dash-md-card" data-fixture-id="${fid}">
      <div class="dash-md-meta">
        <span class="dash-md-comp">${escapeHtml(competitionLabel(fx))}</span>
        <span class="dash-md-checks">${checks}</span>
      </div>
      <div class="dash-md-vs">${vs}</div>
      <div class="dash-md-time" title="${escapeHtml(kickTitle)}">${escapeHtml(kickLabel)}</div>
      <div class="dash-md-status">${escapeHtml(statusLine(fx))}</div>
      <div class="dash-md-unavail" data-fixture-unavail="${fid}" hidden></div>
      <div class="dash-md-gate" data-fixture-gate="${fid}" hidden></div>
      <div class="dash-md-actions">${actions}</div>
    </div>
  `;
}

function setPanelVisible(visible) {
  const panel = document.getElementById("dashboardMatchdayPanel");
  if (!panel) return;
  panel.hidden = !visible;
  panel.setAttribute("aria-hidden", visible ? "false" : "true");
}

function renderSynopsis(data) {
  const body = document.getElementById("dashboardMatchdayBody");
  if (!body) return;

  const fixtures = Array.isArray(data?.fixtures) ? data.fixtures : [];
  if (!fixtures.length) {
    setPanelVisible(false);
    body.innerHTML = "";
    return;
  }

  setPanelVisible(true);
  body.innerHTML = fixtures.map(renderFixtureCard).join("");

  body.querySelectorAll(".dash-md-checkin").forEach((btn) => {
    btn.addEventListener("click", () => onCheckIn(Number(btn.dataset.fixtureId), btn));
  });
  applyUnavailableToCards(fixtures);
  applyCheckinReadinessToCards(fixtures);
}

async function applyUnavailableToCards(fixtures) {
  for (const fx of fixtures || []) {
    const fid = Number(fx.fixture_id);
    if (!fid) continue;
    // Show for check-in window and pre-kickoff planning
    if (!fx.can_check_in && !fx.before_kickoff) continue;
    try {
      const payload = await loadFixtureUnavailable(supabase, fid);
      const line = formatOwnUnavailableLine(payload, clubShort, { maxNames: 3 });
      if (!line) continue;
      const el = document.querySelector(`[data-fixture-unavail="${fid}"]`);
      if (!el) continue;
      el.hidden = false;
      el.textContent = line;
      el.title = line;
    } catch (err) {
      console.warn("dashboard unavailable:", err);
    }
  }
}

async function applyCheckinReadinessToCards(fixtures) {
  for (const fx of fixtures || []) {
    if (!fx?.can_check_in) continue;
    const fid = Number(fx.fixture_id);
    if (!fid) continue;
    const res = await loadMatchdayCheckinReadiness(fid);
    if (!res.ok || !res.data || res.data.ok) continue;
    const issues = Array.isArray(res.data.issues) ? res.data.issues.filter(Boolean) : [];
    if (!issues.length) continue;
    const btn = document.querySelector(`.dash-md-checkin[data-fixture-id="${fid}"]`);
    const gate = document.querySelector(`[data-fixture-gate="${fid}"]`);
    if (btn) {
      btn.disabled = true;
      btn.title = issues[0];
    }
    if (gate) {
      gate.hidden = false;
      gate.innerHTML = `${escapeHtml(issues[0])} <a href="${matchdayFixHref(fid)}" style="color:var(--gpsl-accent, #ff9900);">Fix on Match Day</a>`;
      gate.style.color = "#f88";
      gate.style.fontSize = "12px";
      gate.style.marginTop = "6px";
      gate.style.lineHeight = "1.35";
    }
  }
}

async function onCheckIn(fixtureId, btn) {
  if (ownerPreviewClub()) return;
  if (!fixtureId) return;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Checking in…";
  }
  const { error } = await supabase.rpc("fixture_check_in", {
    p_fixture_id: fixtureId,
  });
  if (error) {
    const msg = error.message || "Could not check in.";
    if (isSquadCheckinBlockMessage(msg)) {
      alert(`Check-in did not register.\n\n${msg}\n\nOpening Match Day so you can fix the squad.`);
      window.location = matchdayFixHref(fixtureId);
      return;
    }
    alert(msg);
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Check in";
    }
    return;
  }
  await refreshDashboardMatchday();
}

export async function refreshDashboardMatchday() {
  const body = document.getElementById("dashboardMatchdayBody");
  if (!body || !clubShort) {
    setPanelVisible(false);
    return;
  }

  await loadOwnerTimezone();
  if (ownerPreviewClub()) {
    const pack = await loadOwnerPreviewBundle();
    if (!pack) {
      setPanelVisible(false);
      return;
    }
    renderSynopsis(pack.matchday);
    return;
  }
  const { data, error } = await supabase.rpc("dashboard_my_matchday_synopsis");
  if (error) {
    console.warn("dashboard_my_matchday_synopsis:", error.message);
    setPanelVisible(false);
    return;
  }
  renderSynopsis(data);
}

export function startDashboardMatchday(clubShortName) {
  clubShort = clubShortName || null;
  const panel = document.getElementById("dashboardMatchdayPanel");
  if (!panel || !clubShort) {
    setPanelVisible(false);
    return;
  }

  refreshDashboardMatchday();
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(refreshDashboardMatchday, REFRESH_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshDashboardMatchday();
  });
}
