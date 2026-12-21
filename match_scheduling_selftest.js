import { supabase } from "./supabase_client.js";

const SELFTEST_CHECKS = [
  { group: "Stage 1 — Availability", label: "Same kick-off in three timezones" },
  { group: "Stage 1 — Availability", label: "Kick-offs stay on the 30-minute grid" },
  { group: "Stage 1 — Availability", label: "Two live clubs read the same kick-off locally" },
  { group: "Stage 1 — Availability", label: "Availability helper runs for a live club" },
  { group: "Stage 1 — Availability", label: "Shared free slots execute" },
  { group: "Stage 1 — Availability", label: "Holiday helpers execute" },
  { group: "Stage 2 — Agree a time", label: "Propose, accept, double-book, and Discord lock calls exist" },
  { group: "Stage 2 — Agree a time", label: "Double-book guard executes" },
  { group: "Stage 2 — Agree a time", label: "48-hour reply clock is installed" },
  { group: "Stage 3 — Check in & play", label: "Check-in window math" },
  { group: "Stage 3 — Check in & play", label: "Check-in opens and closes on the handbook edges" },
  { group: "Stage 3 — Check in & play", label: "Check-in still has its gates" },
  { group: "Stage 3 — Check in & play", label: "May-play, catch-up, and play window execute" },
  { group: "Stage 3 — Check in & play", label: "Break play rule executes" },
  { group: "Play now and drops", label: "Play now window is 20 minutes" },
  { group: "Play now and drops", label: "Play now, drops, and override expiry calls exist" },
  { group: "Play now and drops", label: "Voluntary drop still knows about catch-up" },
  { group: "Fines and strikes", label: "Strike tariff amounts" },
  { group: "Fines and strikes", label: "Fixture strike count executes" },
  { group: "Inbox and Discord", label: "Scheduling inbox still queues a DM" },
  { group: "Inbox and Discord", label: "Scheduled channel and check-in notice calls exist" },
  { group: "Inbox and Discord", label: "Check-in open notice still uses inbox and the channel" },
  { group: "Other gates", label: "Deadline helper executes" },
  { group: "Other gates", label: "Ready for August, squad, delay, and black box calls exist" },
];

const HEALTH_CHECKS = [
  { group: "Wiring", label: "Core scheduling tables and calls" },
  { group: "Wiring", label: "Availability, timezone, and holiday helpers" },
  { group: "Wiring", label: "Propose, reply, double-book, and Discord lock" },
  { group: "Wiring", label: "Check-in gates" },
  { group: "Wiring", label: "Play now, drops, and mutual override" },
  { group: "Wiring", label: "Inbox and Discord paths" },
  { group: "Stage 1 — Availability", label: "Owned clubs have a timezone" },
  { group: "Stage 1 — Availability", label: "Timezone names are valid" },
  { group: "Stage 1 — Availability", label: "Owned clubs have weekly slots" },
  { group: "Stage 1 — Availability", label: "Slots stay on the 30-minute grid" },
  { group: "Stage 1 — Availability", label: "Kick-off converts in both clubs’ timezones" },
  { group: "Stage 1 — Availability", label: "Shared free slots can be listed" },
  { group: "Stage 1 — Availability", label: "Holidays and the holiday corridor" },
  { group: "Stage 2 — Agree a time", label: "Agreed fixtures have a kick-off" },
  { group: "Stage 2 — Agree a time", label: "Pending proposals reached the inbox" },
  { group: "Stage 2 — Agree a time", label: "48-hour reply strike" },
  { group: "Stage 2 — Agree a time", label: "No double-booked agreed kick-off" },
  { group: "Stage 2 — Agree a time", label: "Discord lock needs both clubs" },
  { group: "Stage 2 — Agree a time", label: "Agreed time reached the inbox" },
  { group: "Stage 3 — Check in & play", label: "Check-in window is 10 minutes either side" },
  { group: "Stage 3 — Check in & play", label: "Check-in still asks the live gates" },
  { group: "Stage 3 — Check in & play", label: "Check-in follows may-play" },
  { group: "Stage 3 — Check in & play", label: "Recorded check-ins sit inside a window" },
  { group: "Stage 3 — Check in & play", label: "Play-window helpers do not overflow" },
  { group: "Stage 3 — Check in & play", label: "Break play: February to April open, May closed" },
  { group: "Stage 3 — Check in & play", label: "Break kick-off uses the April deadline" },
  { group: "Play now and drops", label: "Play now window is 20 minutes" },
  { group: "Play now and drops", label: "Play now sessions close on time" },
  { group: "Play now and drops", label: "Play now press is gated" },
  { group: "Play now and drops", label: "Emergency drop allowance is 2 a season" },
  { group: "Play now and drops", label: "Voluntary drop is not used on catch-up" },
  { group: "Play now and drops", label: "Mutual override expires in 24 hours" },
  { group: "Fines and strikes", label: "Missed check-in writes a strike fine" },
  { group: "Fines and strikes", label: "Third fixture strike forfeits the match" },
  { group: "Fines and strikes", label: "Every 5th season strike adds ₿1m" },
  { group: "Fines and strikes", label: "No-proposal strike at month lock" },
  { group: "Fines and strikes", label: "Month-lock reply and check-in fines" },
  { group: "Fines and strikes", label: "Manual black box at month lock" },
  { group: "Inbox", label: "Scheduling inbox types are being written" },
  { group: "Inbox", label: "Check-in open writes an inbox note" },
  { group: "Discord", label: "Owned clubs have a Discord id" },
  { group: "Discord", label: "Scheduling inbox also queues a DM" },
  { group: "Discord", label: "Scheduling DMs reach the feed queue" },
  { group: "Discord", label: "Agreed kick-off posts to the scheduled channel" },
  { group: "Discord", label: "Check-in open posts to the scheduled channel" },
  { group: "Discord", label: "Scheduling Discord queue has no errors" },
  { group: "Clocks", label: "Check-in notices clock" },
  { group: "Clocks", label: "Closed check-in processor" },
  { group: "Clocks", label: "Holiday kick-off guard" },
  { group: "Clocks", label: "Vacant club walkovers" },
  { group: "Other gates", label: "Ready for August lock" },
  { group: "Other gates", label: "Discipline delay" },
  { group: "Other gates", label: "Dashboard checklist and deadlines" },
  { group: "Other gates", label: "Deadline helper returns for a live fixture" },
];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setStatus(id, message, tone) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = message || "";
  el.className = "status-line" + (tone === true ? " ok" : tone === false ? " error" : tone === "warn" ? " warn" : "");
}

function cogSvg() {
  return `<svg class="health-cog" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.03 7.03 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.9 2h-3.8a.5.5 0 0 0-.49.42l-.36 2.54c-.59.24-1.13.55-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94L2.83 14.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.23.4.32.64.22l2.39-.96c.5.39 1.04.7 1.63.94l.36 2.54c.05.24.25.42.49.42h3.8c.24 0 .44-.18.49-.42l.36-2.54c.59-.24 1.13-.55 1.63-.94l2.39.96c.24.1.51 0 .64-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>`;
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tileHtml(row) {
  const tone = row?.tone === "green" || row?.tone === "amber" || row?.tone === "red" ? row.tone : "red";
  return `<article class="health-tile" data-label="${escapeHtml(row.label)}">
    <h4 class="health-tile-title tone-${tone}">${escapeHtml(row.label)}</h4>
    <div class="health-square tone-${tone}" role="status">${escapeHtml(tone)}</div>
    ${row.about ? `<p class="health-about">${escapeHtml(row.about)}</p>` : ""}
    ${row.detail ? `<p class="health-detail">${escapeHtml(row.detail)}</p>` : ""}
  </article>`;
}

const COG_MS = 1500;

function checkingTileHtml(row) {
  return `<article class="health-tile" data-label="${escapeHtml(row.label)}">
    <h4 class="health-tile-title">${escapeHtml(row.label)}</h4>
    <div class="health-square checking" role="status" aria-label="Checking ${escapeHtml(row.label)}">
      ${cogSvg()}
      <span>Checking</span>
    </div>
  </article>`;
}

function waitingTileHtml(row) {
  return `<article class="health-tile" data-label="${escapeHtml(row.label)}">
    <h4 class="health-tile-title">${escapeHtml(row.label)}</h4>
    <div class="health-square waiting" role="status" aria-label="Waiting ${escapeHtml(row.label)}">Waiting</div>
  </article>`;
}

function findTile(board, label) {
  return [...board.querySelectorAll(".health-tile")].find((el) => el.dataset.label === label);
}

function markTileChecking(tile, label) {
  if (!tile) return;
  const square = tile.querySelector(".health-square");
  const title = tile.querySelector(".health-tile-title");
  if (title) title.className = "health-tile-title";
  if (square) {
    square.className = "health-square checking";
    square.setAttribute("aria-label", `Checking ${label}`);
    square.innerHTML = `${cogSvg()}<span>Checking</span>`;
  }
  tile.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function groupedHtml(checks, tileFn) {
  const groups = [];
  const byName = new Map();
  for (const row of checks) {
    const name = row.group || "Other";
    if (!byName.has(name)) {
      byName.set(name, []);
      groups.push(name);
    }
    byName.get(name).push(tileFn(row));
  }
  return groups
    .map(
      (name) => `<section class="health-group">
        <h3 class="health-group-title">${escapeHtml(name)}</h3>
        <div class="health-row">${byName.get(name).join("")}</div>
      </section>`
    )
    .join("");
}

function renderWaiting(boardId, checks) {
  const board = document.getElementById(boardId);
  if (!board) return;
  board.setAttribute("aria-busy", "true");
  board.innerHTML = groupedHtml(checks, waitingTileHtml) || `<p class="note">Checking…</p>`;
}

function renderBoard(payload, ids) {
  const board = document.getElementById(ids.board);
  const summary = document.getElementById(ids.summary);
  const context = document.getElementById(ids.context);
  const checks = Array.isArray(payload?.checks) ? payload.checks : [];
  const counts = { green: 0, amber: 0, red: 0 };
  const bits = [];
  if (payload?.calendar_phase) bits.push(String(payload.calendar_phase).replace(/_/g, " "));
  if (payload?.season_label) bits.push(payload.season_label);
  if (payload?.due_month) bits.push(`last month due: ${payload.due_month}`);
  bits.push("no login");
  if (context) context.textContent = bits.join(" · ");

  for (const row of checks) {
    const tone = row?.tone === "green" || row?.tone === "amber" || row?.tone === "red" ? row.tone : "red";
    counts[tone] += 1;
  }
  if (board) {
    board.removeAttribute("aria-busy");
    board.innerHTML = groupedHtml(checks, tileHtml) || `<p class="note">The read returned no checks.</p>`;
  }
  if (summary) {
    summary.innerHTML = `
      <span class="tone-green">${counts.green} green</span>
      <span class="tone-amber">${counts.amber} amber</span>
      <span class="tone-red">${counts.red} red</span>`;
  }
}

async function revealBoard(payload, ids, firstAlreadySpinning) {
  const board = document.getElementById(ids.board);
  const checks = Array.isArray(payload?.checks) ? payload.checks : [];
  if (!board || prefersReducedMotion()) {
    renderBoard(payload, ids);
    return;
  }
  const firstLabel = checks[0]?.label;
  const firstTile = firstLabel ? findTile(board, firstLabel) : null;
  const keepFirst = firstAlreadySpinning && firstTile?.querySelector(".health-square.checking");
  if (!keepFirst) renderWaiting(ids.board, checks);
  else {
    for (const row of checks.slice(1)) {
      const tile = findTile(board, row.label);
      if (!tile) {
        renderWaiting(ids.board, checks);
        markTileChecking(findTile(board, firstLabel), firstLabel);
        break;
      }
    }
  }
  for (let i = 0; i < checks.length; i += 1) {
    const row = checks[i];
    setStatus(ids.status, `Checking ${i + 1} of ${checks.length}…`, "warn");
    if (!(keepFirst && i === 0)) {
      markTileChecking(findTile(board, row.label), row.label);
      await sleep(COG_MS);
    }
    const tile = findTile(board, row.label);
    if (tile) tile.outerHTML = tileHtml(row);
  }
  renderBoard(payload, ids);
}

let pageReady = false;
const running = new Set();
const lastChecks = {
  match_scheduling_selftest: SELFTEST_CHECKS,
  admin_match_scheduling_health: HEALTH_CHECKS,
};

function formatCheckedAt(value) {
  if (!value) return "just now";
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return "just now";
  return `${when.toLocaleString()} (${when.toISOString()})`;
}

function setRunEnabled(id, enabled) {
  const button = document.getElementById(id);
  if (button) button.disabled = !enabled;
}

async function runRpc(rpcName, ids, missingSql) {
  if (!pageReady || running.has(rpcName)) return;
  running.add(rpcName);
  setRunEnabled(ids.button, false);
  setStatus(ids.status, "Checking…", "warn");
  const summary = document.getElementById(ids.summary);
  const context = document.getElementById(ids.context);
  if (summary) summary.innerHTML = "";
  if (context) context.textContent = "";
  const preview = lastChecks[rpcName] || [];
  renderWaiting(ids.board, preview);
  if (preview[0] && !prefersReducedMotion()) {
    setStatus(ids.status, `Checking 1 of ${preview.length}…`, "warn");
    markTileChecking(findTile(document.getElementById(ids.board), preview[0].label), preview[0].label);
  }
  const started = Date.now();
  const { data, error } = await supabase.rpc(rpcName);
  if (!error && !prefersReducedMotion()) {
    const wait = Math.max(0, COG_MS - (Date.now() - started));
    if (wait) await sleep(wait);
  }
  if (error) {
    running.delete(rpcName);
    setRunEnabled(ids.button, pageReady);
    const board = document.getElementById(ids.board);
    if (board) {
      board.removeAttribute("aria-busy");
      board.innerHTML = "";
    }
    setStatus(ids.status, error.message || `The read failed. Run ${missingSql} once.`, false);
    return;
  }
  if (Array.isArray(data?.checks) && data.checks.length) {
    lastChecks[rpcName] = data.checks.map((row) => ({ group: row.group, label: row.label }));
  }
  await revealBoard(data || {}, ids, !prefersReducedMotion());
  running.delete(rpcName);
  setRunEnabled(ids.button, pageReady);
  setStatus(ids.status, `Finished ${formatCheckedAt(data?.checked_at)}. Nothing was proposed, checked in, fined, or sent.`, true);
}

function showTab(which) {
  const selftest = which === "selftest";
  document.getElementById("tabSelftest")?.setAttribute("aria-selected", selftest ? "true" : "false");
  document.getElementById("tabHealth")?.setAttribute("aria-selected", selftest ? "false" : "true");
  const panelSelftest = document.getElementById("panelSelftest");
  const panelHealth = document.getElementById("panelHealth");
  if (panelSelftest) panelSelftest.hidden = !selftest;
  if (panelHealth) panelHealth.hidden = selftest;
}

document.getElementById("tabSelftest")?.addEventListener("click", () => showTab("selftest"));
document.getElementById("tabHealth")?.addEventListener("click", () => showTab("health"));
document.getElementById("runSelftest")?.addEventListener("click", () => {
  runRpc("match_scheduling_selftest", {
    button: "runSelftest",
    status: "selftestStatus",
    board: "selftestBoard",
    summary: "selftestSummary",
    context: "selftestContext",
  }, "supabase/sql/patches/match_scheduling_selftest_20261221.sql");
});
document.getElementById("runHealth")?.addEventListener("click", () => {
  runRpc("admin_match_scheduling_health", {
    button: "runHealth",
    status: "healthStatus",
    board: "healthBoard",
    summary: "healthSummary",
    context: "healthContext",
  }, "supabase/sql/patches/admin_match_scheduling_health_20261221.sql");
});

pageReady = true;
setRunEnabled("runSelftest", true);
setRunEnabled("runHealth", true);
