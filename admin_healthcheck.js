import { initAdminPage, primeAdminPageChrome, setStatus, supabase } from "./admin_common.js?v=20261108-admin-pins";

primeAdminPageChrome();

const FIRE_LABEL = {
  ok: "Last call",
  not_due: "Not due",
  no_log: "No log",
  miss: "Missed",
};

const LAYER_LABEL = {
  wired: "Wired",
  rule: "Rule",
  outcome: "Outcome",
};

/** What each light is looking at. Keyed by the label the health read returns. */
const CHECK_ABOUT = {
  "End of month watcher":
    "The clock that notices a GPSL month has locked and starts the end-of-month jobs. Wired means that job is installed and switched on. Last call means it has run in the last 20 minutes.",
  "End of month jobs":
    "The bundle that runs when a month locks. It looks for a successful stamp for the last GPSL month whose lock time has already passed.",
  "Team of the month":
    "Team of the month for that locked month. It wants a successful stamp for Super League and one for the Championship.",
  "League tables":
    "The league table snapshot saved when that month locked.",
  "GPSL Sport":
    "The GPSL Sport edition generated for that locked month.",
  "TV pick for next month":
    "The TV selections chosen for the following month when this month locked.",
  "International tables":
    "International tables for that month. This is only due while a World Cup cycle is running.",
  "End of season":
    "The admin step that closes a season. It is not on a clock, so it counts as not due while the season is still setup, preseason, or active.",
  "Contract rollover":
    "Contracts moving on when the next season is created. It does not run on a timer, so it stays not due until that season exists.",
  "Half-season contracts":
    "The clock that switches half-season contracts. Wired means the job is installed and on. Last call means it has run in the last 45 minutes.",
  "Transfer engine":
    "The clock that processes bids and listings. In the evening window it uses the one-minute schedule; otherwise the five-minute schedule. Last call means a recent run, or one still in progress.",
  "Bid step hook":
    "The trigger that keeps a new bid on the minimum step. Wired means it is switched on. There is no log of each bid, so last call stays unconfirmed.",
  "Transfer window hook":
    "The trigger that notices the transfer window open or close. Wired means it is switched on. Each firing is not written down.",
  "Transfer inbox hook":
    "The trigger that writes an inbox note when a transfer completes. Wired means it is switched on. Each firing is not written down.",
  "Arrangement fines":
    "No-proposal and late-arrangement fines for the last locked month. It looks for that month’s stamp.",
  "Reply deadline fines":
    "Fines for missing a reply to a proposed kick-off, stamped for the last locked month.",
  "Check-in fines":
    "Fines for missing check-in at an agreed kick-off, stamped for the last locked month.",
  "Black box forfeits":
    "Forfeits for matches left as a manual black box when that month locked.",
  "Early arrangement awards":
    "Rewards for arranging a match early, applied when that month locked.",
  "Check-in notices":
    "The clock that sends check-in notices as kick-off approaches. Last call means it has run in the last 5 minutes.",
  "Vacant club walkovers":
    "The clock that awards a walkover when a club in the fixture is vacant. Last call means it has run in the last 20 minutes.",
  "Commercial income":
    "The clock that posts club commercial income. Last call means it has run in the last 30 minutes.",
  "Injury rolls":
    "Confirming a result is what rolls for a new injury. Wired means that call is still in place. Last call means a roll was recorded in the last 3 days. A quiet spell with no new injury can still be green.",
};

const SCHED_CHECKS = [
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

let pageReady = false;
let healthRunning = false;
let schedRunning = false;
let lastSchedChecks = SCHED_CHECKS;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function firePassed(state) {
  return state === "ok" || state === "not_due";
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

function tileHtml({ label, about, detail, tone, facts }) {
  const toneClass = tone ? ` tone-${tone}` : "";
  const titleTone = tone ? ` tone-${tone}` : "";
  const factHtml = facts
    ? `<div class="health-facts">${facts}</div>`
    : "";
  return `<article class="health-tile" data-label="${escapeHtml(label)}">
    <h4 class="health-tile-title${titleTone}">${escapeHtml(label)}</h4>
    <div class="health-square${toneClass}" role="status" aria-label="${escapeHtml(label)}${tone ? ` ${tone}` : ""}">
      ${factHtml}
    </div>
    ${about ? `<p class="health-about">${escapeHtml(about)}</p>` : ""}
    ${detail ? `<p class="health-detail">${escapeHtml(detail)}</p>` : ""}
  </article>`;
}

const COG_MS = 1500;

function checkingTileHtml({ label, about }) {
  return `<article class="health-tile" data-label="${escapeHtml(label)}">
    <h4 class="health-tile-title">${escapeHtml(label)}</h4>
    <div class="health-square checking" role="status" aria-label="Checking ${escapeHtml(label)}">
      ${cogSvg()}
      <span>Checking</span>
    </div>
    ${about ? `<p class="health-about">${escapeHtml(about)}</p>` : ""}
  </article>`;
}

function waitingTileHtml({ label, about }) {
  return `<article class="health-tile" data-label="${escapeHtml(label)}">
    <h4 class="health-tile-title">${escapeHtml(label)}</h4>
    <div class="health-square waiting" role="status" aria-label="Waiting ${escapeHtml(label)}">Waiting</div>
    ${about ? `<p class="health-about">${escapeHtml(about)}</p>` : ""}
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
  board.innerHTML = groupedHtml(checks, waitingTileHtml);
}

function renderReasons() {
  const board = document.getElementById("healthBoard");
  if (!board) return;
  const tiles = Object.entries(CHECK_ABOUT)
    .map(([label, about]) => tileHtml({ label, about }))
    .join("");
  board.innerHTML = `<div class="health-row">${tiles}</div>`;
}

function markMechanismsWaiting() {
  const board = document.getElementById("healthBoard");
  if (!board) return;
  board.setAttribute("aria-busy", "true");
  const tiles = Object.entries(CHECK_ABOUT)
    .map(([label, about]) => waitingTileHtml({ label, about }))
    .join("");
  board.innerHTML = `<div class="health-row">${tiles}</div>`;
}

function renderBoard(payload) {
  const board = document.getElementById("healthBoard");
  const summary = document.getElementById("healthSummary");
  const context = document.getElementById("healthContext");
  const checks = Array.isArray(payload?.checks) ? payload.checks : [];
  const counts = { green: 0, amber: 0, red: 0 };

  const seasonBits = [];
  if (payload?.season_label) seasonBits.push(payload.season_label);
  if (payload?.season_status) seasonBits.push(payload.season_status);
  if (payload?.due_month) seasonBits.push(`last month due: ${payload.due_month}`);
  else seasonBits.push("no month has locked yet");
  if (context) context.textContent = seasonBits.join(" · ");

  const groups = [];
  const byName = new Map();
  for (const row of checks) {
    const tone = row?.tone === "green" || row?.tone === "amber" || row?.tone === "red" ? row.tone : "red";
    counts[tone] += 1;
    const name = row.group || "Other";
    if (!byName.has(name)) {
      byName.set(name, []);
      groups.push(name);
    }
    const wiredOn = row.wired === true;
    const firedOn = firePassed(row.fire_state);
    const fireLabel = FIRE_LABEL[row.fire_state] || "Missed";
    const about = CHECK_ABOUT[String(row.label || "").trim()] || "";
    const facts = `<span class="${wiredOn ? "" : "fact-off"}">${wiredOn ? "Wired" : "Not wired"}</span><span class="${firedOn ? "" : "fact-off"}">${escapeHtml(fireLabel)}</span>`;
    byName.get(name).push(
      tileHtml({
        label: row.label,
        about,
        detail: row.detail,
        tone,
        facts,
      })
    );
  }
  const html = groups
    .map(
      (name) => `<section class="health-group">
      <h3 class="health-group-title">${escapeHtml(name)}</h3>
      <div class="health-row">${byName.get(name).join("")}</div>
    </section>`
    )
    .join("");

  if (board) {
    board.removeAttribute("aria-busy");
    board.innerHTML = html || `<p class="note">The read returned no mechanisms.</p>`;
  }
  if (summary) {
    summary.innerHTML = `
      <span class="tone-green">${counts.green} green</span>
      <span class="tone-amber">${counts.amber} amber</span>
      <span class="tone-red">${counts.red} red</span>`;
  }
}

function mechanismTileFromRow(row) {
  const tone = row?.tone === "green" || row?.tone === "amber" || row?.tone === "red" ? row.tone : "red";
  const wiredOn = row.wired === true;
  const firedOn = firePassed(row.fire_state);
  const fireLabel = FIRE_LABEL[row.fire_state] || "Missed";
  const about = CHECK_ABOUT[String(row.label || "").trim()] || "";
  const facts = `<span class="${wiredOn ? "" : "fact-off"}">${wiredOn ? "Wired" : "Not wired"}</span><span class="${firedOn ? "" : "fact-off"}">${escapeHtml(fireLabel)}</span>`;
  return tileHtml({
    label: row.label,
    about,
    detail: row.detail,
    tone,
    facts,
  });
}

async function revealMechanisms(payload, firstAlreadySpinning) {
  const board = document.getElementById("healthBoard");
  const checks = Array.isArray(payload?.checks) ? payload.checks : [];
  if (!board || prefersReducedMotion()) {
    renderBoard(payload);
    return;
  }
  const firstLabel = checks[0]?.label;
  const keepFirst = firstAlreadySpinning && findTile(board, firstLabel)?.querySelector(".health-square.checking");
  if (!keepFirst) markMechanismsWaiting();
  for (let i = 0; i < checks.length; i += 1) {
    const row = checks[i];
    setStatus("healthStatus", `Checking ${i + 1} of ${checks.length}…`, "warn");
    if (!(keepFirst && i === 0)) {
      markTileChecking(findTile(board, row.label), row.label);
      await sleep(COG_MS);
    }
    const tile = findTile(board, row.label);
    if (tile) tile.outerHTML = mechanismTileFromRow(row);
  }
  renderBoard(payload);
}

function renderSchedulingBoard(payload) {
  const board = document.getElementById("schedBoard");
  const summary = document.getElementById("schedSummary");
  const context = document.getElementById("schedContext");
  const checks = Array.isArray(payload?.checks) ? payload.checks : [];
  const counts = { green: 0, amber: 0, red: 0 };

  const bits = [];
  if (payload?.season_label) bits.push(payload.season_label);
  if (payload?.season_status) bits.push(payload.season_status);
  if (payload?.calendar_phase) bits.push(payload.calendar_phase.replace(/_/g, " "));
  if (payload?.active_gpsl_month) bits.push(`month: ${payload.active_gpsl_month}`);
  else if (payload?.next_gpsl_month) bits.push(`next month: ${payload.next_gpsl_month}`);
  if (payload?.due_month) bits.push(`last month due: ${payload.due_month}`);
  if (context) context.textContent = bits.join(" · ");

  const groups = [];
  const byName = new Map();
  for (const row of checks) {
    const tone = row?.tone === "green" || row?.tone === "amber" || row?.tone === "red" ? row.tone : "red";
    counts[tone] += 1;
    const name = row.group || "Other";
    if (!byName.has(name)) {
      byName.set(name, []);
      groups.push(name);
    }
    const layer = LAYER_LABEL[row.layer] || "Rule";
    const seenOn = row.seen === true;
    const facts = `<span>${escapeHtml(layer)}</span><span class="${seenOn ? "" : "fact-off"}">${seenOn ? "Seen" : "Not seen"}</span>`;
    byName.get(name).push(
      tileHtml({
        label: row.label,
        about: row.about,
        detail: row.detail,
        tone,
        facts,
      })
    );
  }
  const html = groups
    .map(
      (name) => `<section class="health-group">
      <h3 class="health-group-title">${escapeHtml(name)}</h3>
      <div class="health-row">${byName.get(name).join("")}</div>
    </section>`
    )
    .join("");

  if (board) {
    board.removeAttribute("aria-busy");
    board.innerHTML = html || `<p class="note">The read returned no scheduling checks.</p>`;
  }
  if (summary) {
    summary.innerHTML = `
      <span class="tone-green">${counts.green} green</span>
      <span class="tone-amber">${counts.amber} amber</span>
      <span class="tone-red">${counts.red} red</span>`;
  }
}

function schedulingTileFromRow(row) {
  const tone = row?.tone === "green" || row?.tone === "amber" || row?.tone === "red" ? row.tone : "red";
  const layer = LAYER_LABEL[row.layer] || "Rule";
  const seenOn = row.seen === true;
  const facts = `<span>${escapeHtml(layer)}</span><span class="${seenOn ? "" : "fact-off"}">${seenOn ? "Seen" : "Not seen"}</span>`;
  return tileHtml({
    label: row.label,
    about: row.about,
    detail: row.detail,
    tone,
    facts,
  });
}

async function revealScheduling(payload, firstAlreadySpinning) {
  const board = document.getElementById("schedBoard");
  const checks = Array.isArray(payload?.checks) ? payload.checks : [];
  if (!board || prefersReducedMotion()) {
    renderSchedulingBoard(payload);
    return;
  }
  const firstLabel = checks[0]?.label;
  const keepFirst = firstAlreadySpinning && findTile(board, firstLabel)?.querySelector(".health-square.checking");
  if (!keepFirst) renderWaiting("schedBoard", checks);
  for (let i = 0; i < checks.length; i += 1) {
    const row = checks[i];
    setStatus("schedStatus", `Checking ${i + 1} of ${checks.length}…`, "warn");
    if (!(keepFirst && i === 0)) {
      markTileChecking(findTile(board, row.label), row.label);
      await sleep(COG_MS);
    }
    const tile = findTile(board, row.label);
    if (tile) tile.outerHTML = schedulingTileFromRow(row);
  }
  renderSchedulingBoard(payload);
}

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

async function runTest() {
  if (!pageReady || healthRunning) return;
  healthRunning = true;
  setRunEnabled("runHealth", false);
  setStatus("healthStatus", "Checking…", "warn");
  const summary = document.getElementById("healthSummary");
  const context = document.getElementById("healthContext");
  if (summary) summary.innerHTML = "";
  if (context) context.textContent = "";
  markMechanismsWaiting();
  const firstMechanism = Object.keys(CHECK_ABOUT)[0];
  if (firstMechanism && !prefersReducedMotion()) {
    setStatus("healthStatus", `Checking 1 of ${Object.keys(CHECK_ABOUT).length}…`, "warn");
    markTileChecking(findTile(document.getElementById("healthBoard"), firstMechanism), firstMechanism);
  }
  const started = Date.now();
  const { data, error } = await supabase.rpc("admin_mechanism_health");
  if (!error && !prefersReducedMotion()) {
    const wait = Math.max(0, COG_MS - (Date.now() - started));
    if (wait) await sleep(wait);
  }
  if (error) {
    healthRunning = false;
    setRunEnabled("runHealth", pageReady);
    const board = document.getElementById("healthBoard");
    if (board) board.removeAttribute("aria-busy");
    renderReasons();
    setStatus(
      "healthStatus",
      error.message || "The health read failed. Run supabase/sql/patches/admin_mechanism_health_20261108.sql once.",
      false
    );
    return;
  }
  await revealMechanisms(data || {}, !prefersReducedMotion());
  healthRunning = false;
  setRunEnabled("runHealth", pageReady);
  setStatus("healthStatus", `Read completed ${formatCheckedAt(data?.checked_at)}. Nothing was started.`, true);
}

async function runSchedulingTest() {
  if (!pageReady || schedRunning) return;
  schedRunning = true;
  setRunEnabled("runSchedHealth", false);
  setStatus("schedStatus", "Checking…", "warn");
  const summary = document.getElementById("schedSummary");
  const context = document.getElementById("schedContext");
  if (summary) summary.innerHTML = "";
  if (context) context.textContent = "";
  renderWaiting("schedBoard", lastSchedChecks);
  if (lastSchedChecks[0] && !prefersReducedMotion()) {
    setStatus("schedStatus", `Checking 1 of ${lastSchedChecks.length}…`, "warn");
    markTileChecking(findTile(document.getElementById("schedBoard"), lastSchedChecks[0].label), lastSchedChecks[0].label);
  }
  const started = Date.now();
  const { data, error } = await supabase.rpc("admin_match_scheduling_health");
  if (!error && !prefersReducedMotion()) {
    const wait = Math.max(0, COG_MS - (Date.now() - started));
    if (wait) await sleep(wait);
  }
  if (error) {
    schedRunning = false;
    setRunEnabled("runSchedHealth", pageReady);
    const board = document.getElementById("schedBoard");
    if (board) {
      board.removeAttribute("aria-busy");
      board.innerHTML = "";
    }
    setStatus(
      "schedStatus",
      error.message || "The scheduling health read failed. Run supabase/sql/patches/admin_match_scheduling_health_20261221.sql once.",
      false
    );
    return;
  }
  if (Array.isArray(data?.checks) && data.checks.length) {
    lastSchedChecks = data.checks.map((row) => ({ group: row.group, label: row.label, about: row.about }));
  }
  await revealScheduling(data || {}, !prefersReducedMotion());
  schedRunning = false;
  setRunEnabled("runSchedHealth", pageReady);
  setStatus(
    "schedStatus",
    `Read completed ${formatCheckedAt(data?.checked_at)}. Nothing was proposed, checked in, fined, or sent.`,
    true
  );
}

function showTab(which) {
  const mechanisms = which === "mechanisms";
  const tabMechanisms = document.getElementById("tabMechanisms");
  const tabScheduling = document.getElementById("tabScheduling");
  const panelMechanisms = document.getElementById("panelMechanisms");
  const panelScheduling = document.getElementById("panelScheduling");
  if (tabMechanisms) tabMechanisms.setAttribute("aria-selected", mechanisms ? "true" : "false");
  if (tabScheduling) tabScheduling.setAttribute("aria-selected", mechanisms ? "false" : "true");
  if (panelMechanisms) panelMechanisms.hidden = !mechanisms;
  if (panelScheduling) panelScheduling.hidden = mechanisms;
}

document.getElementById("tabMechanisms")?.addEventListener("click", () => showTab("mechanisms"));
document.getElementById("tabScheduling")?.addEventListener("click", () => showTab("scheduling"));
document.getElementById("runHealth")?.addEventListener("click", () => {
  runTest();
});
document.getElementById("runSchedHealth")?.addEventListener("click", () => {
  runSchedulingTest();
});

renderReasons();
setStatus("healthStatus", "Press Run health check after this page has loaded.", "");
setStatus("schedStatus", "Press Run health check after this page has loaded.", "");

initAdminPage()
  .then((user) => {
    if (!user) return;
    pageReady = true;
    setRunEnabled("runHealth", true);
    setRunEnabled("runSchedHealth", true);
  })
  .catch((err) => {
    setStatus("healthStatus", err?.message || "Admin sign-in failed.", false);
    setStatus("schedStatus", err?.message || "Admin sign-in failed.", false);
  });
