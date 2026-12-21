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

let pageReady = false;
let healthRunning = false;
let schedRunning = false;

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

function tileHtml({ label, about, detail, tone, facts }) {
  const toneClass = tone ? ` tone-${tone}` : "";
  const titleTone = tone ? ` tone-${tone}` : "";
  const factHtml = facts
    ? `<div class="health-facts">${facts}</div>`
    : "";
  return `<article class="health-tile">
    <h4 class="health-tile-title${titleTone}">${escapeHtml(label)}</h4>
    <div class="health-square${toneClass}" role="status" aria-label="${escapeHtml(label)}${tone ? ` ${tone}` : ""}">
      ${factHtml}
    </div>
    ${about ? `<p class="health-about">${escapeHtml(about)}</p>` : ""}
    ${detail ? `<p class="health-detail">${escapeHtml(detail)}</p>` : ""}
  </article>`;
}

function renderReasons() {
  const board = document.getElementById("healthBoard");
  if (!board) return;
  const tiles = Object.entries(CHECK_ABOUT)
    .map(([label, about]) => tileHtml({ label, about }))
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

  if (board) board.innerHTML = html || `<p class="note">The read returned no mechanisms.</p>`;
  if (summary) {
    summary.innerHTML = `
      <span class="tone-green">${counts.green} green</span>
      <span class="tone-amber">${counts.amber} amber</span>
      <span class="tone-red">${counts.red} red</span>`;
  }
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

  if (board) board.innerHTML = html || `<p class="note">The read returned no scheduling checks.</p>`;
  if (summary) {
    summary.innerHTML = `
      <span class="tone-green">${counts.green} green</span>
      <span class="tone-amber">${counts.amber} amber</span>
      <span class="tone-red">${counts.red} red</span>`;
  }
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
  setStatus("healthStatus", "Reading schedules and the last stamps…", "warn");
  const { data, error } = await supabase.rpc("admin_mechanism_health");
  healthRunning = false;
  setRunEnabled("runHealth", pageReady);
  if (error) {
    setStatus(
      "healthStatus",
      error.message || "The health read failed. Run supabase/sql/patches/admin_mechanism_health_20261108.sql once.",
      false
    );
    return;
  }
  renderBoard(data || {});
  setStatus("healthStatus", `Read completed ${formatCheckedAt(data?.checked_at)}. Nothing was started.`, true);
}

async function runSchedulingTest() {
  if (!pageReady || schedRunning) return;
  schedRunning = true;
  setRunEnabled("runSchedHealth", false);
  setStatus("schedStatus", "Reading the matchday scheduling journey…", "warn");
  const { data, error } = await supabase.rpc("admin_match_scheduling_health");
  schedRunning = false;
  setRunEnabled("runSchedHealth", pageReady);
  if (error) {
    setStatus(
      "schedStatus",
      error.message || "The scheduling health read failed. Run supabase/sql/patches/admin_match_scheduling_health_20261221.sql once.",
      false
    );
    return;
  }
  renderSchedulingBoard(data || {});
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
