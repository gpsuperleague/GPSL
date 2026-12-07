import { supabase, initGlobal } from "./global.js?v=20261111-strike-pop";
import { fetchMatchdayChecklist } from "./matchday_checklist.js?v=20261207-holiday-ko";
import { ownerPreviewClub, withPreviewClub, loadOwnerPreviewBundle } from "./admin_owner_preview.js?v=20261113-admin-view";

import { fullClubName } from "./clubs_lookup.js";

const UK_TZ = "Europe/London";

let lastData = null;
let refreshTimer = null;
let tickTimer = null;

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
  if (step.state === "done") return stepDueDone(step);
  const rel = relTime(step.due_at);
  const past = new Date(step.due_at).getTime() < Date.now();
  if (step.key === "checkin" && step.state === "upcoming") return `opens ${rel}`;
  if (past) return `deadline passed ${rel}`;
  return `due ${rel}`;
}

function stepDueDone(step) {
  try {
    const d = new Date(step.due_at);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString("en-GB", { timeZone: UK_TZ });
  } catch {
    return "";
  }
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
    result: "Result",
    stats: "Stats",
    confirm: "Confirmed",
    video: "Video",
  }[key] || key;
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
      const inner = text;
      if (f.href) {
        return `<a class="flag ${cls}" href="${escapeHtml(f.href)}">${inner}</a>`;
      }
      return `<span class="flag ${cls}">${inner}</span>`;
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

function competitionLabel(fx) {
  const t = String(fx.competition_type || "").toLowerCase();
  if (t === "cup" || fx.cup_code) {
    return fx.cup_code ? String(fx.cup_code).toUpperCase() : "Cup";
  }
  if (fx.matchday != null) return `MD${fx.matchday}`;
  return "League";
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

function fixtureMatchup(fx) {
  const home = fullClubName(fx.home_club_short_name) || fx.home_club_short_name || "?";
  const away = fullClubName(fx.away_club_short_name) || fx.away_club_short_name || "?";
  return { home, away, label: `${home} vs ${away}` };
}

function discordUrlFromLine(line) {
  const m = String(line || "").match(/\((https?:\/\/[^)\s]+)\)/i);
  if (!m || /PASTE_YOUR_LINK/i.test(m[1])) return "";
  return m[1];
}

function scheduleHrefFor(fid) {
  return withPreviewClub(`fixture_schedule.html?fixture=${encodeURIComponent(fid)}`);
}

function matchdayHrefFor(fid) {
  return withPreviewClub(`matchday.html?fixture=${encodeURIComponent(fid)}`);
}

function squadHrefFor(fid) {
  return withPreviewClub(`matchday.html?fixture=${encodeURIComponent(fid)}&fix_checkin_squad=1`);
}

function renderStep(step, fixtureId, activeKey) {
  const state = step.state || "upcoming";
  const isDone = state === "done";
  const isOpen = step.key === activeKey && !isDone && state !== "na";

  const tick = STEP_ICON[state] || "○";
  const title = step.label || shortStepName(step.key);
  const detail = step.detail ? escapeHtml(step.detail) : "";

  let facts = "";
  const due = stepDue(step);
  if (due) facts = `<p>${escapeHtml(due)}</p>`;

  let actions = "";
  if (isOpen) {
    const next = step;
    if (next.key === "checkin" && state === "todo") {
      actions = `
        <div class="step-actions">
          <button type="button" class="primary" data-xp-checkin="${fixtureId}">Check in now</button>
          <div class="row">
            <a class="as-btn ghost" href="${squadHrefFor(fixtureId)}">Fix squad</a>
            <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
          </div>
        </div>`;
    } else if (next.key === "squad") {
      actions = `
        <div class="step-actions">
          <a class="primary as-btn" href="${squadHrefFor(fixtureId)}">Open squad</a>
          <div class="row">
            <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
            ${next.href ? `<a class="as-btn ghost" href="${escapeHtml(next.href)}">Open</a>` : ""}
          </div>
        </div>`;
    } else if (next.href) {
      const action = next.action || "Open";
      actions = `
        <div class="step-actions">
          <a class="primary as-btn" href="${escapeHtml(next.href)}">${escapeHtml(action)}</a>
          <div class="row">
            <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
            ${next.key === "result" || next.key === "stats" || next.key === "confirm" ? `<a class="as-btn ghost" href="${matchdayHrefFor(fixtureId)}">Match Day</a>` : ""}
          </div>
        </div>`;
    } else if (next.key === "result" || next.key === "stats" || next.key === "confirm") {
      actions = `
        <div class="step-actions">
          <a class="primary as-btn" href="${matchdayHrefFor(fixtureId)}">Enter result</a>
          <div class="row">
            <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
          </div>
        </div>`;
    } else if (next.key === "video") {
      actions = `
        <div class="step-actions">
          <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
        </div>`;
    }
  }

  return `
    <li class="step${isOpen ? " is-open" : isDone ? " is-done" : ""}" data-xp-step="${escapeHtml(step.key)}">
      <div class="step-head">
        <div class="tick" aria-hidden="true">${escapeHtml(tick)}</div>
        <div>
          <h2>${escapeHtml(title)}</h2>
          ${detail ? `<p>${detail}</p>` : ""}
          ${facts}
        </div>
      </div>
      ${actions}
    </li>
  `;
}

function renderVideoPanel(fx, activeKey) {
  const steps = Array.isArray(fx.steps) ? fx.steps : [];
  const video = steps.find((s) => s.key === "video");
  if (!video) return "";
  const show = ["todo", "warn", "overdue"].includes(String(video.state || ""));
  if (!show) return "";

  // RPC returns a filename line that may contain an embedded URL in parentheses.
  const line = video.filename || "";
  const prefill = discordUrlFromLine(line);

  return `
    <div class="video-note" data-xp-video-panel="${fx.fixture_id}" style="margin-top:10px;">
      <div><b>Match video link</b></div>
      <div style="margin-top:6px;color:#ccc;">
        Paste the YouTube or MEGA link. Saving it records this match video (same as posting in Discord).
      </div>
      ${line ? `<div style="margin-top:8px;color:#aaa;">${escapeHtml(line)}</div>` : ""}
      <div class="field">
        <label for="xpVideoUrl-${escapeHtml(fx.fixture_id)}">Video URL</label>
        <input
          id="xpVideoUrl-${escapeHtml(fx.fixture_id)}"
          type="url"
          placeholder="https://youtu.be/… or https://mega.nz/…"
          autocomplete="off"
          value="${escapeHtml(prefill)}"
        />
      </div>
      <div class="step-actions">
        <button type="button" class="primary as-btn" data-xp-save-video="${escapeHtml(fx.fixture_id)}">Save video link</button>
        <div class="row">
          <button type="button" class="as-btn ghost" data-xp-refresh="1">Refresh</button>
          ${video.href ? `<a class="as-btn ghost" href="${escapeHtml(video.href)}">Open tool</a>` : ""}
        </div>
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

  if (preferFixtureId) {
    const hit = list.find((f) => String(f.fixture_id) === String(preferFixtureId));
    if (hit) return hit;
  }

  // Prefer “your move” (needs_you) first, then open fixtures.
  const yourMove = list.filter((f) => !f.all_done && Number(f.needs_you || 0) > 0);
  if (yourMove.length) return yourMove.sort((a, b) => (a.agreed_kickoff_at || "").localeCompare(b.agreed_kickoff_at || ""))[0];

  const open = list.filter((f) => !f.all_done);
  return open[0] || list[0];
}

function render() {
  const mount = document.getElementById("xpMount");
  if (!mount) return;
  const data = lastData;

  const fixtures = Array.isArray(data?.fixtures) ? data.fixtures : [];
  const clubFlags = Array.isArray(data?.flags) ? data.flags : [];

  if (!data?.ok || !fixtures.length) {
    mount.innerHTML = `<div class="fixture"><h1>No live matchday</h1><p class="meta">Nothing needs you right now.</p></div>`;
    return;
  }

  const preferFixtureId = new URLSearchParams(window.location.search).get("fixture");
  const fx = pickFixture(fixtures, preferFixtureId);
  if (!fx) {
    mount.innerHTML = `<div class="fixture"><h1>No live fixture</h1><p class="meta">Could not select a fixture.</p></div>`;
    return;
  }

  const fid = Number(fx.fixture_id);
  const steps = Array.isArray(fx.steps) ? fx.steps : [];
  const activeKey = fx.next_action?.key || steps.find((s) => ["todo", "overdue", "warn"].includes(String(s.state || "")))?.key || steps[0]?.key;
  const matchup = fixtureMatchup(fx);

  mount.innerHTML = `
    <div class="fixture">
      <p class="kick">${escapeHtml(competitionLabel(fx))}${fx.matchday ? "" : ""}</p>
      <h1>${escapeHtml(matchup.home)} vs ${escapeHtml(matchup.away)}</h1>
      <p class="meta">
        ${fx.agreed_kickoff_at ? `When: ${escapeHtml(kickoffInUK(fx.agreed_kickoff_at))}` : ""}
        ${fx.gpsl_month ? ` · GPSL month: ${escapeHtml(fx.gpsl_month)}` : ""}
      </p>
      ${fx.flags?.length ? `<div class="flags">${renderFlags(fx.flags)}</div>` : ""}
      ${clubFlags?.length && !fx.flags?.length ? `<div class="flags">${renderFlags(clubFlags)}</div>` : ""}
    </div>

    <div class="pills">
      ${renderPills(steps, activeKey)}
    </div>

    <ol class="steps">
      ${steps.map((s) => renderStep(s, fid, activeKey)).join("")}
    </ol>

    ${renderVideoPanel(fx, activeKey)}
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
}

async function refresh() {
  const prev = lastData;
  lastData = null;

  if (ownerPreviewClub()) {
    // Preview bundle includes checklist state already.
    const pack = await loadOwnerPreviewBundle();
    lastData = pack?.checklist ?? null;
  } else {
    lastData = await fetchMatchdayChecklist();
  }

  if (!lastData?.ok && prev) {
    lastData = prev;
  }
  render();
}

document.addEventListener("DOMContentLoaded", async () => {
  const xpHint = document.getElementById("xpHint");
  try {
    await initGlobal();
  } catch (err) {
    console.warn("initGlobal failed:", err);
    if (xpHint) xpHint.textContent = "GPSL error: could not initialize.";
  }

  if (ownerPreviewClub()) {
    if (xpHint) xpHint.textContent = "Owner preview — this page mirrors the flow; interactions may be disabled.";
  }

  await refresh();
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = setInterval(() => refresh(), 20_000);
  tickTimer = setInterval(render, 30_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });

  // If user returns from a tool, URL still points here, so refresh drives correct state.
});

