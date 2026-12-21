import { supabase } from "./supabase_client.js";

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

function tileHtml(row) {
  const tone = row?.tone === "green" || row?.tone === "amber" || row?.tone === "red" ? row.tone : "red";
  return `<article class="health-tile">
    <h4 class="health-tile-title tone-${tone}">${escapeHtml(row.label)}</h4>
    <div class="health-square tone-${tone}" role="status">${escapeHtml(tone)}</div>
    ${row.about ? `<p class="health-about">${escapeHtml(row.about)}</p>` : ""}
    ${row.detail ? `<p class="health-detail">${escapeHtml(row.detail)}</p>` : ""}
  </article>`;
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
    byName.get(name).push(tileHtml(row));
  }
  if (board) {
    board.innerHTML = groups
      .map(
        (name) => `<section class="health-group">
        <h3 class="health-group-title">${escapeHtml(name)}</h3>
        <div class="health-row">${byName.get(name).join("")}</div>
      </section>`
      )
      .join("") || `<p class="note">The read returned no checks.</p>`;
  }
  if (summary) {
    summary.innerHTML = `
      <span class="tone-green">${counts.green} green</span>
      <span class="tone-amber">${counts.amber} amber</span>
      <span class="tone-red">${counts.red} red</span>`;
  }
}

let pageReady = false;
const running = new Set();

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
  setStatus(ids.status, "Running…", "warn");
  const { data, error } = await supabase.rpc(rpcName);
  running.delete(rpcName);
  setRunEnabled(ids.button, pageReady);
  if (error) {
    setStatus(ids.status, error.message || `The read failed. Run ${missingSql} once.`, false);
    return;
  }
  renderBoard(data || {}, ids);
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
