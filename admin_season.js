import { initAdminPage, primeAdminPageChrome, setStatus, supabase } from "./admin_common.js?v=20261108-admin-pins";
import {
  renderAdminSidebarHtml,
  wireAdminSidebarNav,
} from "./admin_main_nav.js?v=20261108-admin-pins";
import { wireDashboardPinRoots } from "./dashboard_pin.js?v=20261108-admin-pins";
import { renderAdminSeasonCreateRules } from "./admin_season_create_rules.js?v=20260928-owner-divs";

primeAdminPageChrome();
import {
  SETUP_DIVISION_OPTIONS,
  loadSetupSeasons,
  loadSeasonRegistrations,
  countSetupDivisions,
  canDrawChampionshipAb,
  canActivateSeason,
  championshipSizeOk,
  loadCurrentSeason,
  DIVISION_LABELS,
  seasonRuleset,
  isSeason2Championship,
} from "./competition.js";
import {
  loadSeasonCalendarMonths,
  loadCalendarStatus,
  formatUkDateTime,
} from "./competition_calendar.js";

let compRegistrations = [];
let compSelectedSeasonId = null;
/** Ruleset for the season currently shown in Divisions / Start gates (s1 | s2_ch10). */
let compSelectedRuleset = "s1";
/** Live season shown read-only in the Divisions table when no pre-season exists. */
let compLiveViewSeasonId = null;

/** Sidebar mirrors live Admin mega sections for season workflow. */
const SEASON_SIDEBAR_SECTIONS = [
  "create_season",
  "pre_season",
  "season_management",
  "season_checklist",
  "close_season",
  "end_of_season",
];

const SEASON_PANEL_IDS = new Set([
  "wf-overview",
  "wf-calendar",
  "wf-divisions",
  "wf-kickoff",
  "wf-close-season",
]);

function renderSeasonSidebar() {
  const root = document.getElementById("adminSeasonNav");
  if (!root) return;
  const pathname = window.location.pathname;
  const search = window.location.search || "";
  root.innerHTML = renderAdminSidebarHtml(SEASON_SIDEBAR_SECTIONS, pathname, search);
  wireDashboardPinRoots(root);
}

function showSeasonPanel(panelId) {
  const id = SEASON_PANEL_IDS.has(panelId) ? panelId : "wf-overview";
  document.querySelectorAll(".admin-season-panel").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== id;
  });

  document.querySelectorAll("#adminSeasonNav a.nav-link-sub").forEach((link) => {
    link.classList.remove("active");
    const href = link.getAttribute("href") || "";
    const hash = href.includes("#") ? href.split("#")[1] : "";
    if (href.includes("admin_season.html") && hash && hash === id) {
      link.classList.add("active");
    }
  });
}

function wireSeasonSidebar() {
  const root = document.getElementById("adminSeasonNav");
  if (!root) return;

  wireAdminSidebarNav(root);

  root.querySelectorAll('a.nav-link-sub[href*="admin_season.html#"]').forEach((link) => {
    link.addEventListener("click", (e) => {
      const hash = (link.getAttribute("href") || "").split("#")[1] || "";
      if (!SEASON_PANEL_IDS.has(hash)) return;
      e.preventDefault();
      const url = `${window.location.pathname}${window.location.search}#${hash}`;
      history.pushState(null, "", url);
      showSeasonPanel(hash);
    });
  });

  const onHash = () => {
    const hash = (window.location.hash || "").replace("#", "");
    showSeasonPanel(hash || "wf-overview");
  };
  window.addEventListener("hashchange", onHash);
  onHash();
}

document.addEventListener("DOMContentLoaded", async () => {
  if (!(await initAdminPage())) return;

  renderSeasonSidebar();
  wireSeasonSidebar();
  renderAdminSeasonCreateRules();

  document.getElementById("compCreateNextBtn").onclick = createNextSeason;
  document.getElementById("compTickContractsBtn").onclick = tickContractsOnly;
  document.getElementById("compEndSeasonBtn").onclick = endCurrentSeason;
  document.getElementById("compArchiveSeasonBtn").onclick = archiveSeasonStats;
  document.getElementById("compManagerSeasonEndBtn").onclick = processManagerSeasonEnd;
  const renewDeadlineBtn = document.getElementById("compManagerRenewalDeadlineBtn");
  if (renewDeadlineBtn) {
    renewDeadlineBtn.onclick = processManagerRenewalDeadline;
  }
  document.getElementById("compSetupSeasonSelect").onchange = onCompSeasonSelected;
  document.getElementById("compAssignOwnersBtn").onclick = assignDivisionsFromOwners;
  document.getElementById("compAssignPrestigeBtn").onclick = assignDivisionsFromPrestige;
  document.getElementById("compSeedMovementsBtn").onclick = seedDivisionsFromMovements;
  document.getElementById("compSaveAssignBtn").onclick = saveCompetitionAssignments;
  document.getElementById("compAssignBody").addEventListener("change", (e) => {
    if (e.target.classList.contains("comp-div-select")) {
      updateCompSetupCounts();
    }
  });
  document.getElementById("compDrawBtn").onclick = drawCompetitionAb;
  document.getElementById("compResetDrawBtn").onclick = resetCompetitionDraw;
  document.getElementById("compStartSeasonBtn").onclick = startCompetitionSeason;
  document.getElementById("compCalendarSetBtn").onclick = setCompCalendar;
  document.getElementById("compCalendarBreakBtn").onclick = insertCompCalendarBreak;
  document.getElementById("compCalendarClearBtn").onclick = clearCompCalendar;
  document.getElementById("compInboxMonthBtn").onclick = sendMonthPreviewInbox;
  document.getElementById("compCalendarAnchor").addEventListener("input", updateCalendarPreview);
  document.getElementById("compCalendarSuggestTonightBtn").onclick = () =>
    fillCalendarAnchor(tonight1900Uk());
  document.getElementById("compCalendarSuggestFriBtn").onclick = () =>
    fillCalendarAnchor(nextThursday1900Uk(0));
  document.getElementById("compCalendarSuggest2wBtn").onclick = () =>
    fillCalendarAnchor(nextThursday1900Uk(14));
  updateCalendarPreview();
  // Sport rebuild lives on admin_gpsl_sport.html
  const sportRebuildBtn = document.getElementById("compSportRebuildBtn");
  if (sportRebuildBtn) sportRebuildBtn.onclick = rebuildGpslSportEdition;

  document.getElementById("champSwapSeasonSelect").onchange = loadChampSwap;
  document.getElementById("champSwapRefreshBtn").onclick = refreshChampSwapSeasons;
  document.getElementById("champSwapBtn").onclick = runChampSwap;

  await refreshCompetitionAdmin();
  await refreshCompCalendarAdmin();
  await refreshChampSwapSeasons();
});

function setCompStatus(msg, ok = true) {
  setStatus("compSeasonStatus", msg, ok);
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function refreshChampSwapSeasons() {
  const select = document.getElementById("champSwapSeasonSelect");
  const [active, setup] = await Promise.all([
    loadCurrentSeason(supabase),
    loadSetupSeasons(supabase),
  ]);
  const seasons = [...(active ? [active] : []), ...(setup || [])];
  const prev = select.value;
  select.innerHTML = seasons.length
    ? seasons
        .map((s) => `<option value="${s.id}">${escapeHtml(s.label)} (${escapeHtml(s.status)})</option>`)
        .join("")
    : `<option value="">No season</option>`;
  if (prev && seasons.some((s) => String(s.id) === prev)) select.value = prev;
  await loadChampSwap();
}

async function loadChampSwap() {
  const seasonId = Number(document.getElementById("champSwapSeasonSelect").value) || null;
  const outSel = document.getElementById("champSwapOut");
  const inSel = document.getElementById("champSwapIn");
  const summary = document.getElementById("champSwapSummary");
  const membersEl = document.getElementById("champSwapMembers");
  const btn = document.getElementById("champSwapBtn");
  outSel.innerHTML = "";
  inSel.innerHTML = "";
  membersEl.innerHTML = "";
  summary.textContent = "";
  btn.disabled = true;
  if (!seasonId) return;

  const { data, error } = await supabase.rpc("competition_admin_championship_status", {
    p_season_id: seasonId,
    p_division: "championship_a",
  });
  if (error) {
    setStatus(
      "champSwapStatus",
      `❌ ${error.message}${
        /championship_status/i.test(error.message)
          ? " — run patches/championship_a_late_fill_20261005.sql"
          : ""
      }`,
      false
    );
    return;
  }

  const members = data?.members || [];
  const unowned = members.filter((m) => !m.owned);
  const candidates = data?.candidates || [];
  const locked = Boolean(data?.fixtures_drawn);

  summary.innerHTML =
    `Championship A: <b>${data.club_count}</b> clubs · <b>${data.owned_count}</b> owned · ` +
    `<b>${unowned.length}</b> unowned · ` +
    (locked
      ? `<span style="color:#f88;">fixtures drawn — swaps locked</span>`
      : `<span style="color:#9f9;">fixtures not drawn — swaps open</span>`);

  outSel.innerHTML = unowned.length
    ? unowned
        .map((m) => `<option value="${escapeHtml(m.club)}">${escapeHtml(m.club_name)}</option>`)
        .join("")
    : `<option value="">No unowned clubs in Championship A</option>`;
  const candOption = (c) =>
    `<option value="${escapeHtml(c.club)}">${escapeHtml(c.club_name)}${
      c.owner_tag ? ` — ${escapeHtml(c.owner_tag)}` : ""
    } (${escapeHtml(c.division)})</option>`;
  const ownedCands = candidates.filter((c) => c.owned !== false);
  const vacantCands = candidates.filter((c) => c.owned === false);
  inSel.innerHTML = candidates.length
    ? (ownedCands.length
        ? `<optgroup label="Owned">${ownedCands.map(candOption).join("")}</optgroup>`
        : "") +
      (vacantCands.length
        ? `<optgroup label="Vacant (no owner)">${vacantCands.map(candOption).join("")}</optgroup>`
        : "")
    : `<option value="">No clubs on Standby / Unassigned</option>`;

  btn.disabled = locked || !unowned.length || !candidates.length;

  membersEl.innerHTML = members.length
    ? `<table class="gpsl-table" style="width:100%;border-collapse:collapse;margin-top:8px;">
        <thead><tr>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">Club</th>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">Owner</th>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">Slot</th>
        </tr></thead>
        <tbody>${members
          .map(
            (m) => `<tr>
              <td style="padding:6px;border:1px solid #333;">${escapeHtml(m.club_name)}</td>
              <td style="padding:6px;border:1px solid #333;">${
                m.owned ? escapeHtml(m.owner_tag || "owned") : `<span style="color:#888;">unowned</span>`
              }</td>
              <td style="padding:6px;border:1px solid #333;">${m.slot ?? "—"}</td>
            </tr>`
          )
          .join("")}</tbody>
      </table>`
    : `<p class="note">No clubs in Championship A for this season.</p>`;
}

async function runChampSwap() {
  const seasonId = Number(document.getElementById("champSwapSeasonSelect").value) || null;
  const outClub = document.getElementById("champSwapOut").value;
  const inClub = document.getElementById("champSwapIn").value;
  if (!seasonId || !outClub || !inClub) return;
  const outLabel = document.getElementById("champSwapOut").selectedOptions[0]?.textContent || outClub;
  const inLabel = document.getElementById("champSwapIn").selectedOptions[0]?.textContent || inClub;
  if (!confirm(`Swap into Championship A?\n\nOut: ${outLabel}\nIn: ${inLabel}`)) return;

  setStatus("champSwapStatus", "Swapping…");
  const { data, error } = await supabase.rpc("competition_admin_swap_championship_club", {
    p_season_id: seasonId,
    p_out_club: outClub,
    p_in_club: inClub,
  });
  if (error) {
    setStatus("champSwapStatus", "❌ " + error.message, false);
    return;
  }
  setStatus("champSwapStatus", `✅ ${data.in} is in Championship A (slot ${data.slot ?? "—"}); ${data.out} removed.`);
  await loadChampSwap();
  if (compSelectedSeasonId === seasonId) await loadCompSeasonData(seasonId);
  else if (compLiveViewSeasonId === seasonId) await loadCompLiveView(seasonId);
}

/** Staged tick: FA → contested → decrement (separate RPCs / timeouts). */
async function runStagedPlayerContractTick(statusElId = "compCreateStatus") {
  // Order: FA → decrement mid-deal → contested assign (new deals keep 3 seasons)
  const steps = [
    {
      rpc: "contract_tick_rollover_step_fa",
      label: "1/3 FA unrenewed (MV)…",
    },
    {
      rpc: "contract_tick_rollover_step_decrement",
      label: "2/3 Multi-year decrement…",
    },
    {
      rpc: "contract_tick_rollover_step_contested",
      label: "3/3 Contested expiry bids…",
    },
  ];

  const results = {};
  for (const step of steps) {
    setStatus(statusElId, `Ticking player contracts — ${step.label}`);
    const { data, error } = await supabase.rpc(step.rpc);
    if (error) {
      if (error.message?.includes(step.rpc)) {
        return {
          ok: false,
          missingStaged: true,
          error,
          results,
          failedStep: step.rpc,
        };
      }
      return { ok: false, error, results, failedStep: step.rpc };
    }
    results[step.rpc] = data;
  }

  return { ok: true, results };
}

async function tickContractsOnly() {
  if (
    !confirm(
      "Tick all PLAYER contracts now?\n\nRuns in 3 steps (avoids timeout):\n1) FA unrenewed for MV\n2) Multi-year decrement (3→2, 2→1)\n3) Contested expiry bid winners (fresh 3-season deals)\n\nManagers are separate: Close season → Process manager contracts."
    )
  ) {
    return;
  }

  const staged = await runStagedPlayerContractTick("compCreateStatus");

  if (staged.missingStaged) {
    // Older DB: one-shot catch-up
    setStatus("compCreateStatus", "Staged tick RPCs missing — trying one-shot catch-up…");
    let { data, error } = await supabase.rpc("admin_catchup_player_contract_tick", {
      p_force: false,
    });
    if (error?.message?.includes("admin_catchup_player_contract_tick")) {
      ({ data, error } = await supabase.rpc("contract_tick_season_rollover"));
    }
    if (error) {
      setStatus(
        "compCreateStatus",
        `❌ ${error.message} — run patches/contract_tick_staged_steps.sql, then retry Tick contracts only.`,
        false
      );
      return;
    }
    if (data?.ok === false && data?.reason === "already_ticked") {
      setStatus(
        "compCreateStatus",
        `⚠ Player tick already logged for ${data.for_season_label || "this season"}.`,
        "warn"
      );
      return;
    }
    const tick = data?.tick || data;
    setStatus(
      "compCreateStatus",
      `✅ Player contracts ticked — ${tick?.players_released_zero_years ?? "—"} FA, ${
        tick?.expiry_resolved?.players_resolved ?? "—"
      } contested, ${tick?.players_decremented ?? "—"} decremented.`,
      true
    );
    return;
  }

  if (!staged.ok) {
    setStatus(
      "compCreateStatus",
      `❌ ${staged.failedStep}: ${staged.error?.message || "failed"}${createSeasonTickErrorHint(
        staged.error?.message
      )}`,
      false
    );
    return;
  }

  const fa = staged.results.contract_tick_rollover_step_fa || {};
  const dec = staged.results.contract_tick_rollover_step_decrement || {};
  const contested = staged.results.contract_tick_rollover_step_contested || {};
  setStatus(
    "compCreateStatus",
    `✅ Player contracts ticked — ${fa.players_released_zero_years ?? "—"} FA-released, ${
      dec.players_decremented ?? "—"
    } multi-year decremented, ${
      contested.expiry_resolved?.players_resolved ??
      contested.players_contested_resolved ??
      "—"
    } contested signed (3 seasons), ${dec.players_final_year ?? "—"} now final-year.`,
    true
  );
}

function createSeasonTickErrorHint(message) {
  const msg = message || "";
  if (/timeout|canceling statement/i.test(msg)) {
    return " — run patches/contract_tick_order_and_repair.sql, then in SQL: SELECT public.contract_tick_rollover_step_fa(); SELECT public.contract_tick_rollover_step_decrement(); SELECT public.contract_tick_rollover_step_contested();";
  }
  if (msg.includes("player_assign_to_club")) {
    return " — run patches/player_assign_to_club_overload_fix.sql, then continue staged tick";
  }
  if (/foreign contract lock|paid-up overflow lock/i.test(msg)) {
    return " — run patches/foreign_lock_preseason_fallback.sql, then continue staged tick";
  }
  if (/DELETE requires a WHERE clause/i.test(msg)) {
    return " — run patches/contract_release_delete_where_fix.sql, then continue staged tick";
  }
  return " — run patches/contract_tick_staged_steps.sql, then Tick contracts only";
}

async function createNextSeason() {
  const label = document.getElementById("compSeasonLabel").value.trim();
  if (!label) {
    setStatus("compCreateStatus", "Enter a season label.", false);
    return;
  }

  if (
    !confirm(
      `Create competition season “${label}” in pre-season?\n\nSteps (separate RPCs so a slow tick cannot undo create):\n• create the pre-season row\n• tick PLAYER contracts (expiry market / FA)\n• catch up MANAGER season-end if End Season skipped them`
    )
  ) {
    return;
  }

  const active = await loadCurrentSeason(supabase);
  if (active) {
    setStatus("compCreateStatus", "Rolling over legacy open year…");
    const { error: rollErr } = await supabase.rpc("rollover_season");
    if (rollErr) {
      setStatus("compCreateStatus", "❌ Rollover failed: " + rollErr.message, false);
      return;
    }
  }

  // Split create vs tick (same pattern as archive / month-lock) — one TX was timing out.
  setStatus("compCreateStatus", "Creating pre-season…");
  const created = await supabase.rpc("competition_create_season", {
    p_label: label,
  });
  if (created.error) {
    const already =
      /already exists/i.test(created.error.message || "") ||
      /duplicate/i.test(created.error.message || "");
    setStatus(
      "compCreateStatus",
      already
        ? `⚠ Season “${label}” may already exist — use Tick contracts only, or SQL: SELECT public.admin_catchup_player_contract_tick(false);`
        : `❌ ${created.error.message}`,
      false
    );
    if (already) await refreshCompetitionAdmin();
    return;
  }

  const seasonId = created.data;
  setStatus(
    "compCreateStatus",
    `Pre-season created (id ${seasonId}) — ticking player contracts (staged)…`
  );

  const staged = await runStagedPlayerContractTick("compCreateStatus");
  if (!staged.ok) {
    setStatus(
      "compCreateStatus",
      `✅ Season created (id ${seasonId}) but PLAYER tick failed at ${
        staged.failedStep || "tick"
      }: ${staged.error?.message || "unknown"}${createSeasonTickErrorHint(
        staged.error?.message
      )}`,
      "warn"
    );
    await refreshCompetitionAdmin();
    if (seasonId) {
      document.getElementById("compSetupSeasonSelect").value = String(seasonId);
      compSelectedSeasonId = seasonId;
      await loadCompSeasonData(seasonId);
      await refreshCompCalendarForSeason(seasonId);
    }
    return;
  }

  const fa = staged.results.contract_tick_rollover_step_fa || {};
  const dec = staged.results.contract_tick_rollover_step_decrement || {};
  const contested = staged.results.contract_tick_rollover_step_contested || {};

  setStatus("compCreateStatus", "Checking manager season-end catch-up…");
  let mgrNote = "";
  const mgrRpc = await supabase.rpc("admin_catchup_manager_season_end", {
    p_season_id: null,
    p_force: false,
  });
  if (mgrRpc.error?.message?.includes("admin_catchup_manager_season_end")) {
    mgrNote = " Manager catch-up RPC not deployed (optional).";
  } else if (mgrRpc.error) {
    mgrNote = ` ⚠ Manager catch-up: ${mgrRpc.error.message}`;
  } else if (mgrRpc.data?.skipped || mgrRpc.data?.reason === "already_processed") {
    mgrNote = " Managers already processed for prior season.";
  } else if (mgrRpc.data?.ok === false) {
    mgrNote = ` ⚠ Manager catch-up: ${mgrRpc.data.reason || "failed"}.`;
  } else if (mgrRpc.data) {
    mgrNote = " Managers caught up for prior season.";
  }

  document.getElementById("compSeasonLabel").value = "";
  setStatus(
    "compCreateStatus",
    `✅ Pre-season created (id ${seasonId}). Players: ${
      fa.players_released_zero_years ?? "—"
    } FA-released, ${dec.players_decremented ?? "—"} multi-year decremented, ${
      contested.expiry_resolved?.players_resolved ??
      contested.players_contested_resolved ??
      "—"
    } contested signed (3 seasons), ${dec.players_final_year ?? "—"} now final-year.${mgrNote}`,
    mgrNote.includes("⚠") ? "warn" : true
  );

  await refreshCompetitionAdmin();
  if (seasonId) {
    document.getElementById("compSetupSeasonSelect").value = String(seasonId);
    compSelectedSeasonId = seasonId;
    await loadCompSeasonData(seasonId);
    await refreshCompCalendarForSeason(seasonId);
  }
}

async function archiveSeasonStats() {
  if (
    !confirm(
      "Archive current season stats?\n\nWrites league positions, cup winners, player season stats, Ballon d'Or & club records. Safe to re-run."
    )
  ) {
    return;
  }

  // Archive stats/awards first (own timeout). Inbox + underperformance run as a
  // second RPC so a slow follow-up cannot roll back a successful archive.
  setStatus("compArchiveStatus", "Archiving season stats & awards…");
  let { data, error } = await supabase.rpc("competition_admin_archive_season", {
    p_season_id: null,
  });

  if (error) {
    setStatus(
      "compArchiveStatus",
      error.message.includes("statement timeout")
        ? "❌ Timed out. Run supabase/sql/patches/archive_season_statement_timeout_fix.sql in Supabase SQL Editor, then retry."
        : error.message.includes("competition_admin_archive_season")
          ? "❌ Run supabase/sql/patches/archive_season_statement_timeout_fix.sql (or competition_history.sql) in Supabase, then retry."
          : "❌ " + error.message,
      false
    );
    return;
  }

  const seasonId = data?.season_id;
  let followNote = "";
  let followWarn = false;
  if (seasonId != null) {
    setStatus("compArchiveStatus", "Archive saved — running inbox & underperformance…");
    const { data: followData, error: followErr } = await supabase.rpc(
      "competition_admin_archive_season_followup",
      { p_season_id: seasonId }
    );
    if (followErr?.message?.includes("competition_admin_archive_season_followup")) {
      followWarn = true;
      followNote =
        " ⚠ Inbox/underperformance skipped — re-run archive_season_statement_timeout_fix.sql.";
    } else if (followErr) {
      followWarn = true;
      followNote = followErr.message.includes("message_type_check")
        ? " ⚠ Inbox blocked (message_type check) — re-run archive_season_statement_timeout_fix.sql (or archive_season_inbox_message_types_fix.sql), then Archive again (safe)."
        : ` ⚠ Inbox/underperformance: ${followErr.message}`;
    } else if (followData?.inbox_error || followData?.underperformance_error) {
      followWarn = true;
      const bits = [];
      if (followData.inbox_error) {
        bits.push(
          followData.inbox_error.includes("message_type_check")
            ? "inbox types — re-run archive_season_statement_timeout_fix.sql then Archive again"
            : `inbox: ${followData.inbox_error}`
        );
      }
      if (followData.underperformance_error) {
        bits.push(`underperformance: ${followData.underperformance_error}`);
      }
      followNote = ` ⚠ ${bits.join("; ")}.`;
    } else {
      const triggered = followData?.underperformance?.triggered_count;
      followNote =
        triggered != null
          ? ` Inbox notified. Underperformance triggers: ${triggered}.`
          : " Inbox/underperformance done.";
    }
  }

  let rankNote = "";
  let rankWarn = false;
  if (seasonId != null) {
    const { error: rankErr } = await supabase.rpc(
      "competition_owner_ranking_recompute_season",
      { p_season_id: seasonId }
    );
    if (rankErr) {
      rankWarn = true;
      rankNote = ` ⚠ Owner ranking not updated (${rankErr.message}).`;
    } else {
      rankNote = " Owner ranking updated.";
    }

    const { error: clubRankErr } = await supabase.rpc(
      "competition_club_ranking_recompute_season",
      { p_season_id: seasonId }
    );
    if (clubRankErr) {
      rankWarn = true;
      rankNote += ` ⚠ Club ranking not updated (${clubRankErr.message}).`;
    } else {
      rankNote += " Club ranking updated.";
    }
  }

  // Archive itself succeeded — never paint full red for a follow-up-only issue
  setStatus(
    "compArchiveStatus",
    `✅ Archived ${data?.season_label || "season"} — ${data?.clubs_archived ?? 0} clubs, ${data?.players_archived ?? 0} players, ${data?.cups_archived ?? 0} cups.${followNote}${rankNote}`,
    followWarn || rankWarn ? "warn" : true
  );
}

async function processManagerRenewalDeadline() {
  if (
    !confirm(
      "Process manager renewal deadline?\n\nReleases managers still awaiting owner renewal once July has ended / August has started (club receives market value). Safe to re-run."
    )
  ) {
    return;
  }

  setStatus("compManagerRenewalDeadlineStatus", "Processing renewal deadline…");
  const { data, error } = await supabase.rpc(
    "manager_process_pending_renewal_deadline"
  );

  if (error) {
    setStatus(
      "compManagerRenewalDeadlineStatus",
      error.message.includes("manager_process_pending_renewal_deadline")
        ? "❌ Run manager_renewal_august_deadline.sql in Supabase, then retry."
        : "❌ " + error.message,
      false
    );
    return;
  }

  if (data?.skipped) {
    setStatus(
      "compManagerRenewalDeadlineStatus",
      `⏭ Skipped — renewal window still open (${data.active_gpsl_month || data.locked_gpsl_month || "month unknown"}). Deadline fires at end of July / start of August.`,
      true
    );
    return;
  }

  const released = Number(data?.released || 0);
  setStatus(
    "compManagerRenewalDeadlineStatus",
    `✅ Renewal deadline done — ${released} manager(s) released for MV.`,
    true
  );
}

async function processManagerSeasonEnd() {
  if (
    !confirm(
      "Process manager contracts for season end?\n\nTicks mid-deal seasons; at deal end offers owner renewal if they hit ≥1 target, or releases for MV with a 2-season rehire ban if they missed both. Unrenewed pending renewals from the start of August are also released for MV."
    )
  ) {
    return;
  }

  setStatus("compManagerSeasonEndStatus", "Processing managers…");
  let { data, error } = await supabase.rpc("manager_process_season_end_with_inbox");
  if (error?.message?.includes("manager_process_season_end_with_inbox")) {
    ({ data, error } = await supabase.rpc("manager_process_season_end"));
  }

  if (error) {
    setStatus(
      "compManagerSeasonEndStatus",
      error.message.includes("manager_process_season_end")
        ? "❌ Run manager_two_season_deal_eval.sql (and owner_inbox_notifications.sql) in Supabase, then retry."
        : "❌ " + error.message,
      false
    );
    return;
  }

  const results = Array.isArray(data?.results) ? data.results : [];
  const counts = results.reduce((acc, row) => {
    const action = row?.action || "other";
    acc[action] = (acc[action] || 0) + 1;
    return acc;
  }, {});
  const summary = Object.keys(counts).length
    ? Object.entries(counts)
        .map(([k, n]) => `${n}× ${k}`)
        .join(", ")
    : "no contracted managers processed";

  setStatus(
    "compManagerSeasonEndStatus",
    `✅ Manager season-end done — ${summary}.`,
    true
  );
}

async function endCurrentSeason() {
  if (
    !confirm(
      "End the current active GPSL season?\n\nOwners will see Summer Break in the nav until a new season is started."
    )
  ) {
    return;
  }

  setStatus("compEndStatus", "Ending season…");
  const { data, error } = await supabase.rpc("competition_end_season");

  if (error) {
    setStatus(
      "compEndStatus",
      error.message.includes("No active current season")
        ? "❌ No active competition season found. Check competition_seasons has status = active. If you ended a month early without opening the next, use Open next GPSL month on the Calendar page first — the season is still live."
        : error.message.includes("competition_end_season")
          ? "❌ Run supabase/sql/admin_season_lifecycle.sql in Supabase, then retry."
          : "❌ " + error.message,
      false
    );
    return;
  }

  setStatus(
    "compEndStatus",
    `✅ ${data?.label || "Season"} ended — league phase: Summer Break.${
      data?.next_season_id
        ? " Admin checklist now follows the next preseason/setup season (blank ticks)."
        : " Create Pre-Season next — checklist will start blank for that season."
    }`
  );
  await refreshCompetitionAdmin();
  await refreshCompCalendarAdmin();
}

async function loadSeedFromSeasonOptions(targetSeasonId) {
  const select = document.getElementById("compSeedFromSeasonSelect");
  if (!select) return;

  const prevValue = select.value;
  select.innerHTML = `<option value="">Auto — newest season with promotions applied</option>`;

  const { data: seasons, error } = await supabase
    .from("competition_seasons")
    .select("id, label, status")
    .order("id", { ascending: false });

  if (error || !seasons?.length) return;

  const { data: moveRows } = await supabase
    .from("competition_season_movements")
    .select("season_id");
  const withMoves = new Set((moveRows || []).map((r) => Number(r.season_id)));

  // Only seasons that can actually supply division structure.
  // Hide leftover empty setup/preseason shells from failed Create Pre-Season runs.
  const candidates = seasons.filter((s) => {
    if (targetSeasonId && Number(s.id) === Number(targetSeasonId)) return false;
    const status = String(s.status || "").toLowerCase();
    if (withMoves.has(Number(s.id))) return true;
    if (status === "complete" || status === "archived") return true;
    // Keep "ended"/active only if somehow still useful — usually not for seeding into new preseason
    return false;
  });

  let preferred = "";
  for (const s of candidates) {
    const opt = document.createElement("option");
    opt.value = String(s.id);
    const label = String(s.label || `Season ${s.id}`).trim();
    const moves = withMoves.has(Number(s.id));
    opt.textContent = moves
      ? `${label} — promotions applied`
      : `${label} — finished (no movements row yet)`;
    select.appendChild(opt);
    if (!preferred && moves) preferred = String(s.id);
  }

  if (!candidates.length) {
    const empty = document.createElement("option");
    empty.value = "";
    empty.disabled = true;
    empty.textContent = "No finished seasons available yet";
    select.appendChild(empty);
  }

  if (prevValue && [...select.options].some((o) => o.value === prevValue)) {
    select.value = prevValue;
  } else if (preferred) {
    select.value = preferred;
  } else {
    select.value = "";
  }
}

async function refreshCompetitionAdmin() {
  const active = await loadCurrentSeason(supabase);
  const summary = document.getElementById("compActiveSummary");
  summary.textContent = active
    ? `Live season: ${active.label} (${active.status})`
    : "No live competition season (pre-season setup or Summer Break).";

  const setupSeasons = await loadSetupSeasons(supabase);
  const select = document.getElementById("compSetupSeasonSelect");
  select.innerHTML = "";

  const startBtn = document.getElementById("compStartSeasonBtn");

  compLiveViewSeasonId = null;
  if (!setupSeasons.length) {
    select.innerHTML = active
      ? `<option value="">None — ${active.label} is live (current divisions shown, view only)</option>`
      : `<option value="">No pre-season years</option>`;
    compSelectedSeasonId = null;
    if (active) {
      await loadCompLiveView(active.id);
    } else {
      compRegistrations = [];
      renderCompAssignTable();
      updateCompSetupCounts();
    }
    startBtn.style.display = "none";
    const startStatus = document.getElementById("compStartStatus");
    if (active && startStatus && !startStatus.textContent?.trim()) {
      setStatus(
        "compStartStatus",
        `✅ ${active.label} is the live season. Pre-season dropdowns clear after Start — that is expected.`
      );
    }
    await loadSeedFromSeasonOptions(null);
    return;
  }

  for (const s of setupSeasons) {
    const opt = document.createElement("option");
    opt.value = s.id;
    opt.textContent = `${s.label} (${s.status})`;
    select.appendChild(opt);
  }

  compSelectedSeasonId = setupSeasons[0].id;
  select.value = String(compSelectedSeasonId);
  await loadSeedFromSeasonOptions(compSelectedSeasonId);
  await loadCompSeasonData(compSelectedSeasonId);
  await refreshCompCalendarForSeason(compSelectedSeasonId);
}

async function onCompSeasonSelected() {
  const val = document.getElementById("compSetupSeasonSelect").value;
  compSelectedSeasonId = val ? Number(val) : null;
  if (compSelectedSeasonId) {
    await loadSeedFromSeasonOptions(compSelectedSeasonId);
    await loadCompSeasonData(compSelectedSeasonId);
    await refreshCompCalendarForSeason(compSelectedSeasonId);
  }
}

async function loadSeasonRuleset(seasonId) {
  if (!seasonId) {
    compSelectedRuleset = "s1";
    return "s1";
  }
  const { data } = await supabase
    .from("competition_seasons")
    .select("ruleset")
    .eq("id", seasonId)
    .maybeSingle();
  compSelectedRuleset = seasonRuleset(data?.ruleset || "s1");
  return compSelectedRuleset;
}

async function loadCompSeasonData(seasonId) {
  compLiveViewSeasonId = null;
  for (const id of ["compAssignOwnersBtn", "compAssignPrestigeBtn", "compSeedMovementsBtn", "compSaveAssignBtn"]) {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = false;
  }
  await loadSeasonRuleset(seasonId);
  compRegistrations = await loadSeasonRegistrations(supabase, seasonId);
  renderCompAssignTable();
  updateCompSetupCounts();
}

const LIVE_VIEW_DIVISION_ORDER = [
  "championship_a",
  "championship_b",
  "superleague",
  "standby",
  "championship_pool",
  "unassigned",
];

async function loadCompLiveView(seasonId) {
  compLiveViewSeasonId = seasonId;
  await loadSeasonRuleset(seasonId);
  compRegistrations = await loadSeasonRegistrations(supabase, seasonId);
  renderCompAssignTable();
  updateCompSetupCounts();
  for (const id of [
    "compAssignOwnersBtn",
    "compAssignPrestigeBtn",
    "compSeedMovementsBtn",
    "compSaveAssignBtn",
    "compDrawBtn",
    "compResetDrawBtn",
  ]) {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = true;
  }
}

function renderCompLiveViewTable(tbody) {
  const rank = (d) => {
    const i = LIVE_VIEW_DIVISION_ORDER.indexOf(d);
    return i < 0 ? 99 : i;
  };
  const rows = [...compRegistrations].sort(
    (a, b) =>
      rank(a.division) - rank(b.division) ||
      (a.league_position ?? 99) - (b.league_position ?? 99) ||
      String(a.club_name).localeCompare(String(b.club_name))
  );
  for (const row of rows) {
    const tr = document.createElement("tr");
    const slot = row.league_position ? ` · slot ${row.league_position}` : "";
    tr.innerHTML = `
          <td style="padding:8px;border:1px solid #333;">${escapeHtml(row.club_name)}</td>
          <td style="padding:8px;border:1px solid #333;">${escapeHtml(
            DIVISION_LABELS[row.division] || row.division
          )}${slot}</td>
        `;
    tbody.appendChild(tr);
  }
}

function renderCompAssignTable() {
  const tbody = document.getElementById("compAssignBody");
  tbody.innerHTML = "";

  if (compLiveViewSeasonId) {
    renderCompLiveViewTable(tbody);
    return;
  }

  for (const row of compRegistrations) {
    const tr = document.createElement("tr");
    const drawn = row.division === "championship_b";

    let divisionCell;
    if (drawn) {
      divisionCell = `<td style="padding:8px;border:1px solid #333;">${
        DIVISION_LABELS[row.division] || row.division
      }</td>`;
    } else {
      const options = SETUP_DIVISION_OPTIONS.map(
        (o) =>
          `<option value="${o.value}"${
            o.value === row.division ? " selected" : ""
          }>${o.label}</option>`
      ).join("");
      divisionCell = `<td style="padding:8px;border:1px solid #333;">
            <select data-club="${row.club_short_name}" class="comp-div-select" style="width:100%;padding:6px;background:#222;border:1px solid #444;color:#ddd;">
              ${options}
            </select>
          </td>`;
    }

    tr.innerHTML = `
          <td style="padding:8px;border:1px solid #333;">${row.club_name}</td>
          ${divisionCell}
        `;
    tbody.appendChild(tr);
  }
}

function getCompSetupCountsFromUi() {
  const byClub = new Map(
    [...document.querySelectorAll(".comp-div-select")].map((sel) => [
      sel.dataset.club,
      sel.value,
    ])
  );
  const merged = compRegistrations.map((row) =>
    byClub.has(row.club_short_name)
      ? { ...row, division: byClub.get(row.club_short_name) }
      : row
  );
  return countSetupDivisions(merged);
}

function formatDivisionCount(label, current, target) {
  let color = "#ffcc00";
  if (current === target) color = "#66cc66";
  else if (current > target) color = "#ff6666";
  return `<span style="color:${color};">${label} ${current}/${target}</span>`;
}

function formatChampionshipCount(label, current) {
  const target = isSeason2Championship(compSelectedRuleset) ? 10 : 20;
  const color =
    current === target
      ? "#66cc66"
      : championshipSizeOk(current, compSelectedRuleset)
        ? "#aaaaaa"
        : "#ff6666";
  const note = current === 0 ? " (off)" : target === 10 ? ` /${target}` : "";
  return `<span style="color:${color};">${label} ${current}${note}</span>`;
}

function formatPlainCount(label, count) {
  return `<span style="color:#aaaaaa;">${label} ${count}</span>`;
}

function updateCompSetupCounts() {
  const counts = getCompSetupCountsFromUi();
  const el = document.getElementById("compSetupCounts");
  const hasPending = document.querySelectorAll(".comp-div-select").length > 0;
  el.innerHTML =
    `${formatDivisionCount("SL", counts.superleague, 20)} · ` +
    `${formatChampionshipCount("CH A", counts.championship_a)} · ` +
    `${formatChampionshipCount("CH B", counts.championship_b)} · ` +
    (counts.championship_pool
      ? `<span style="color:#ff6666;">Pool ${counts.championship_pool}</span> · `
      : "") +
    `${formatPlainCount("Standby", counts.standby)} · ` +
    formatPlainCount("Unassigned (not playing)", counts.unassigned);
  el.title = hasPending
    ? "Live counts — includes unsaved dropdown picks (save to apply)"
    : "";
  document.getElementById("compDrawBtn").disabled = !canDrawChampionshipAb(
    counts,
    compSelectedRuleset
  );
  const ready = canActivateSeason(counts, compSelectedRuleset);
  const startBtn = document.getElementById("compStartSeasonBtn");
  const startStatus = document.getElementById("compStartStatus");
  const chNeed = isSeason2Championship(compSelectedRuleset)
    ? "each Championship 0 or exactly 10"
    : "each Championship 0 or 10–20";
  if (!compSelectedSeasonId) {
    startBtn.style.display = "none";
    startBtn.disabled = true;
  } else {
    startBtn.style.display = "inline-block";
    startBtn.disabled = !ready;
    if (!ready && startStatus && !/Starting season|✅|❌/.test(startStatus.textContent || "")) {
      setStatus(
        "compStartStatus",
        `Not ready yet — need SL 20 and ${chNeed}, nothing left in the pool (ruleset ${compSelectedRuleset}; now SL ${counts.superleague}, A ${counts.championship_a}, B ${counts.championship_b}, pool ${counts.championship_pool}). Assign from owners after the club auction, set the calendar, then Start.`,
        false
      );
    } else if (ready && startStatus && /Not ready yet/.test(startStatus.textContent || "")) {
      setStatus(
        "compStartStatus",
        `Divisions look ready (ruleset ${compSelectedRuleset}; SL ${counts.superleague}, CH A ${counts.championship_a}, CH B ${counts.championship_b}, standby ${counts.standby}). Set the GPSL calendar if needed, then Start season (go live).`,
        true
      );
    }
  }
  document.getElementById("compResetDrawBtn").disabled =
    counts.championship_a === 0 && counts.championship_b === 0;
}

function escapeHtmlSeason(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderOwnerAssignPreview(data) {
  const el = document.getElementById("compOwnerAssignPreview");
  if (!el) return;
  const rows = Array.isArray(data?.owned_clubs) ? data.owned_clubs : [];
  const warnings = Array.isArray(data?.warnings) ? data.warnings : [];
  if (!rows.length && !warnings.length) {
    el.innerHTML = "";
    return;
  }
  const warnHtml = warnings.length
    ? `<ul style="color:#ffcc00;margin:8px 0;">${warnings
        .map((w) => `<li>${escapeHtmlSeason(w)}</li>`)
        .join("")}</ul>`
    : "";
  const body = rows
    .map(
      (r) => `<tr>
        <td style="padding:6px;border:1px solid #333;">${r.seq ?? ""}</td>
        <td style="padding:6px;border:1px solid #333;">${escapeHtmlSeason(r.owner_tag)}</td>
        <td style="padding:6px;border:1px solid #333;">${escapeHtmlSeason(r.club_name || r.club)}</td>
        <td style="padding:6px;border:1px solid #333;">${escapeHtmlSeason(
          DIVISION_LABELS[r.division] || r.division
        )}</td>
        <td style="padding:6px;border:1px solid #333;color:#888;">${
          r.owner_source === "season1_confirmed" ? "S1 confirmed" : "Waiting list"
        }</td>
      </tr>`
    )
    .join("");
  el.innerHTML = `${warnHtml}
    <div style="max-height:360px;overflow:auto;border:1px solid #333;border-radius:6px;margin-top:8px;">
      <table class="gpsl-table" style="width:100%;border-collapse:collapse;">
        <thead><tr>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">#</th>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">Owner</th>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">Club</th>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">Division</th>
          <th style="padding:6px;background:#222;color:#ff9900;text-align:left;">Order from</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

async function assignDivisionsFromOwners() {
  if (!compSelectedSeasonId) {
    setCompStatus("Select a pre-season year.", false);
    return;
  }

  setCompStatus("Previewing owner-led divisions…");
  const { data: preview, error: previewError } = await supabase.rpc(
    "competition_admin_assign_divisions_from_owners",
    { p_season_id: compSelectedSeasonId, p_dry_run: true }
  );

  if (previewError) {
    const detail = [previewError.message, previewError.details, previewError.hint]
      .filter(Boolean)
      .join(" — ");
    setCompStatus(
      `❌ ${detail}${
        /assign_divisions_from_owners|standby/i.test(detail)
          ? " — run patches/owner_led_divisions_phase1_20260928.sql then retry."
          : ""
      }`,
      false
    );
    return;
  }

  renderOwnerAssignPreview(preview);
  const c = preview?.counts || {};
  const summary =
    `SL ${c.superleague ?? 0} · CH A ${c.championship_a ?? 0} · CH B ${c.championship_b ?? 0} · ` +
    `standby ${c.standby ?? 0} · unassigned (not playing) ${c.unassigned ?? 0}`;

  if (!preview?.ok) {
    setCompStatus(`Preview only — ${summary}. ${(preview?.warnings || []).join(" ")}`, false);
    return;
  }

  if (
    !confirm(
      `Apply owner-led divisions?\n\n${summary}\n\n` +
        "Positions 1–20 → Super League, 21–40 → Championship A, other owners → Standby, unowned → Unassigned.\n" +
        "Overwrites current divisions on this pre-season (including unowned clubs you added to Championship A). The preview table below shows who goes where."
    )
  ) {
    setCompStatus(`Preview — ${summary}. Not applied.`);
    return;
  }

  setCompStatus("Assigning from owners…");
  const { data, error } = await supabase.rpc("competition_admin_assign_divisions_from_owners", {
    p_season_id: compSelectedSeasonId,
    p_dry_run: false,
  });

  if (error) {
    setCompStatus("❌ " + [error.message, error.details].filter(Boolean).join(" — "), false);
    return;
  }

  renderOwnerAssignPreview(data);
  const d = data?.counts || {};
  setCompStatus(
    `✅ Owner-led divisions applied — SL ${d.superleague ?? 0}, CH A ${d.championship_a ?? 0}, CH B ${d.championship_b ?? 0}, standby ${d.standby ?? 0}.`
  );
  await loadCompSeasonData(compSelectedSeasonId);
}

async function assignDivisionsFromPrestige() {
  if (!compSelectedSeasonId) {
    setCompStatus("Select a pre-season year.", false);
    return;
  }

  if (
    !confirm(
      "Assign divisions from the current prestige order (Admin → Club attendance / prestige)?\n\n" +
        "• Ranks 1–20 → Super League\n" +
        "• Ranks 21+ → Championship A / B alternating (21=A, 22=B, …)\n\n" +
        "Overwrites current SL / pool / A–B on this pre-season. Usually used for Season 1."
    )
  ) {
    return;
  }

  setCompStatus("Assigning from prestige…");
  const { data, error } = await supabase.rpc("competition_assign_divisions_from_prestige", {
    p_season_id: compSelectedSeasonId,
  });

  if (error) {
    const detail = [error.message, error.details, error.hint].filter(Boolean).join(" — ");
    setCompStatus(
      `❌ ${detail}${
        /prestige|Prestige/i.test(detail)
          ? " — run patches/assign_divisions_from_prestige.sql (and prestige setup) then retry."
          : ""
      }`,
      false
    );
    return;
  }

  setCompStatus(
    `✅ Prestige assign — SL ${data?.superleague ?? 20}, CH A ${data?.championship_a ?? 20}, CH B ${data?.championship_b ?? 20}.`
  );
  await loadCompSeasonData(compSelectedSeasonId);
}

async function seedDivisionsFromMovements() {
  if (!compSelectedSeasonId) {
    setCompStatus("Select a pre-season year.", false);
    return;
  }

  const fromSelect = document.getElementById("compSeedFromSeasonSelect");
  const fromVal = fromSelect?.value ? Number(fromSelect.value) : null;
  const fromLabel = fromVal
    ? fromSelect.options[fromSelect.selectedIndex]?.textContent || `id ${fromVal}`
    : "auto-detected prior season";

  if (
    !confirm(
      `Seed SuperLeague (20) and Championship pool (40) from ${fromLabel}?\n\nUses that season’s promotions, relegations and playoff results (applies movements if needed). Overwrites current SL / pool / A–B on this pre-season.`
    )
  ) {
    return;
  }

  setCompStatus("Seeding from source season movements…");
  const args = { p_season_id: compSelectedSeasonId };
  if (fromVal) args.p_from_season_id = fromVal;

  const { data, error } = await supabase.rpc(
    "admin_competition_seed_divisions_from_movements",
    args
  );

  if (error) {
    const detail = [error.message, error.details, error.hint].filter(Boolean).join(" — ");
    setCompStatus(
      `❌ ${detail}${
        /auto_rel|auto_pro|incomplete_table|invalid counts|standings/i.test(detail)
          ? " — re-run patches/seed_divisions_standings_any_season_fix.sql then retry."
          : ""
      }`,
      false
    );
    return;
  }

  const prev = data?.previous_season_label || data?.previous_season_id || "?";
  const appliedNote = data?.movements_applied_now
    ? " (movements applied from playoffs)"
    : "";
  setCompStatus(
    `✅ Seeded from ${prev}${appliedNote} — SL ${data?.superleague ?? 20}, pool ${data?.championship_pool ?? 40}. Draw A/B next.`
  );
  await loadSeedFromSeasonOptions(compSelectedSeasonId);
  await loadCompSeasonData(compSelectedSeasonId);
}

async function saveCompetitionAssignments() {
  if (!compSelectedSeasonId) {
    setCompStatus("Select a pre-season year.", false);
    return;
  }

  const selects = document.querySelectorAll(".comp-div-select");
  const assignments = [...selects].map((sel) => ({
    club: sel.dataset.club,
    division: sel.value,
  }));

  setCompStatus("Saving…");
  const { error } = await supabase.rpc("competition_bulk_set_divisions", {
    p_season_id: compSelectedSeasonId,
    p_assignments: assignments,
  });

  if (error) {
    setCompStatus("❌ " + error.message, false);
    return;
  }

  setCompStatus("✅ Assignments saved.");
  await loadCompSeasonData(compSelectedSeasonId);
}

async function drawCompetitionAb() {
  if (!compSelectedSeasonId) return;
  if (!confirm("Randomly split 40 pool clubs into Championship A and B?")) return;

  setCompStatus("Drawing…");
  const { data, error } = await supabase.rpc("competition_draw_championship_ab", {
    p_season_id: compSelectedSeasonId,
  });

  if (error) {
    setCompStatus("❌ " + error.message, false);
    return;
  }

  setCompStatus(`✅ Draw complete — A: ${data.championship_a}, B: ${data.championship_b}.`);
  await loadCompSeasonData(compSelectedSeasonId);
}

async function resetCompetitionDraw() {
  if (!compSelectedSeasonId) return;
  if (!confirm("Move A/B clubs back to the championship pool?")) return;

  setCompStatus("Resetting draw…");
  const { error } = await supabase.rpc("competition_reset_championship_draw", {
    p_season_id: compSelectedSeasonId,
  });

  if (error) {
    setCompStatus("❌ " + error.message, false);
    return;
  }

  setCompStatus("✅ Draw reset — clubs returned to pool.");
  await loadCompSeasonData(compSelectedSeasonId);
}

async function startCompetitionSeason() {
  if (!compSelectedSeasonId) {
    setStatus("compStartStatus", "No pre-season year selected — open Assign Divisions first.", false);
    return;
  }
  if (
    !confirm(
      "Start this season?\n\nRequires Super League 20 (Championships 0 or 10–20) and the GPSL season calendar. It becomes the current live season for all owners."
    )
  ) {
    return;
  }

  setStatus("compStartStatus", "Starting season…");
  const { error } = await supabase.rpc("competition_activate_season", {
    p_season_id: compSelectedSeasonId,
  });

  if (error) {
    setStatus("compStartStatus", "❌ " + error.message, false);
    return;
  }

  setStatus("compStartStatus", "✅ Season is live.");
  setStatus("compCreateStatus", "");
  await refreshCompetitionAdmin();
  await refreshCompCalendarAdmin();
}

function anchorLocalForRpc(datetimeLocalValue) {
  if (!datetimeLocalValue) return null;
  const v =
    datetimeLocalValue.length === 16 ? `${datetimeLocalValue}:00` : datetimeLocalValue;
  return v.replace("T", " ");
}

/** Parse datetime-local as a London wall-clock instant (no TZ in string). */
function parseLocalDateTime(value) {
  if (!value) return null;
  const v = value.length === 16 ? `${value}:00` : value;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  return {
    y: Number(m[1]),
    mo: Number(m[2]),
    d: Number(m[3]),
    h: Number(m[4]),
    mi: Number(m[5]),
    s: Number(m[6] || 0),
  };
}

function addDaysYmd(parts, days) {
  const dt = new Date(Date.UTC(parts.y, parts.mo - 1, parts.d + days, parts.h, parts.mi, parts.s));
  return {
    y: dt.getUTCFullYear(),
    mo: dt.getUTCMonth() + 1,
    d: dt.getUTCDate(),
    h: parts.h,
    mi: parts.mi,
    s: parts.s,
  };
}

function formatPartsLocal(parts) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${parts.y}-${pad(parts.mo)}-${pad(parts.d)}T${pad(parts.h)}:${pad(parts.mi)}`;
}

function formatPartsReadable(parts) {
  const pad = (n) => String(n).padStart(2, "0");
  const dt = new Date(Date.UTC(parts.y, parts.mo - 1, parts.d, 12, 0, 0));
  const weekday = dt.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  return `${weekday} ${pad(parts.d)}/${pad(parts.mo)}/${parts.y} ${pad(parts.h)}:${pad(parts.mi)} UK`;
}

/** Tonight 19:00 UK wall clock (for testing mid-week starts). */
function tonight1900Uk() {
  const now = new Date();
  const uk = new Date(now.toLocaleString("en-US", { timeZone: "Europe/London" }));
  const pad = (n) => String(n).padStart(2, "0");
  return `${uk.getFullYear()}-${pad(uk.getMonth() + 1)}-${pad(uk.getDate())}T19:00`;
}

/** Next Thursday 19:00 UK wall clock, at least `minDaysFromNow` days ahead. */
function nextThursday1900Uk(minDaysFromNow = 0) {
  const now = new Date();
  // Approximate "today" in UK for suggesting Thursdays
  const uk = new Date(now.toLocaleString("en-US", { timeZone: "Europe/London" }));
  const day = uk.getDay(); // 0 Sun … 4 Thu
  let add = (4 - day + 7) % 7;
  if (add === 0 && (uk.getHours() > 19 || (uk.getHours() === 19 && uk.getMinutes() > 0))) {
    add = 7;
  }
  const target = new Date(uk);
  target.setDate(uk.getDate() + add);
  while (
    Math.floor((target - uk) / (24 * 60 * 60 * 1000)) < minDaysFromNow
  ) {
    target.setDate(target.getDate() + 7);
  }
  const pad = (n) => String(n).padStart(2, "0");
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T19:00`;
}

function fillCalendarAnchor(value) {
  const el = document.getElementById("compCalendarAnchor");
  if (el) el.value = value;
  updateCalendarPreview();
}

function resolveSeasonStartParts() {
  return parseLocalDateTime(document.getElementById("compCalendarAnchor")?.value);
}

function updateCalendarPreview() {
  const el = document.getElementById("compCalendarPreview");
  if (!el) return;
  const june = resolveSeasonStartParts();
  if (!june) {
    el.textContent =
      "Pick season start Thursday 19:00 UK = June week 1. July = +1 week. August (league) = +2 weeks. Each GPSL month is one real week.";
    return;
  }
  const july = addDaysYmd(june, 7);
  const august = addDaysYmd(june, 14);
  const ends = addDaysYmd(june, 91);
  el.innerHTML =
    `<b>Preview</b> — ` +
    `June <b>${formatPartsReadable(june)}</b> → ` +
    `July <b>${formatPartsReadable(july)}</b> → ` +
    `August <b>${formatPartsReadable(august)}</b> → … → ` +
    `ends ~${formatPartsReadable(ends)}.`;
}

async function refreshCompCalendarForSeason(seasonId) {
  const sel = document.getElementById("compCalendarSeason");
  if (!seasonId) return;
  sel.innerHTML = "";
  const { data: row } = await supabase
    .from("competition_seasons")
    .select("id, label, status")
    .eq("id", seasonId)
    .maybeSingle();
  if (row) {
    const opt = document.createElement("option");
    opt.value = String(row.id);
    opt.textContent = `${row.label} (${row.status})`;
    sel.appendChild(opt);
  }
  await loadCalendarTableForSeason(seasonId);
}

async function refreshCompCalendarAdmin() {
  const active = await loadCurrentSeason(supabase);
  const note = document.getElementById("compCalendarActiveNote");
  const calStatus = await loadCalendarStatus(supabase);

  if (active) {
    await refreshCompCalendarForSeason(active.id);
    const months = await loadSeasonCalendarMonths(supabase);
    const activeRow = months.find((m) => m.is_active);
    if (activeRow) {
      note.textContent = `Live: GPSL ${activeRow.gpsl_month_label} until ${formatUkDateTime(activeRow.lock_at)} UK.`;
    } else if (calStatus?.calendar_phase === "pre_season") {
      note.textContent =
        `Before season start — calendar begins (June) at ${formatUkDateTime(calStatus.anchor_unlock_at)} UK.`;
    } else if (calStatus?.calendar_phase === "between_months") {
      const nextLabel =
        calStatus.next_gpsl_month_label || calStatus.next_gpsl_month || "next month";
      note.textContent = `Between months — no live GPSL month. ${nextLabel} was scheduled for ${formatUkDateTime(calStatus.next_unlock_at)} UK. Use Admin → Testing → End Month Early to open the next month.`;
    } else {
      note.textContent = "Active season — configure or extend calendar below.";
    }
    updateCalendarPreview();
    return;
  }

  if (compSelectedSeasonId) {
    note.textContent =
      "Pre-season setup — set season start (June Thursday 19:00 UK) before Start season.";
    await refreshCompCalendarForSeason(compSelectedSeasonId);
    updateCalendarPreview();
    return;
  }

  note.textContent = "Create a pre-season year or activate a season to manage the calendar.";
  document.getElementById("compCalendarBody").innerHTML =
    `<tr><td colspan="4" style="padding:8px;color:#888;">—</td></tr>`;
  updateCalendarPreview();
}

async function loadCalendarTableForSeason(seasonId) {
  const tbody = document.getElementById("compCalendarBody");
  const [{ data: months }, { data: breaks }] = await Promise.all([
    supabase
      .from("competition_season_calendar_public")
      .select("*")
      .eq("season_id", seasonId)
      .order("sort_order", { ascending: true }),
    supabase
      .from("competition_calendar_breaks")
      .select("starts_at, ends_at, weeks, play_gpsl_month")
      .eq("season_id", seasonId)
      .order("starts_at", { ascending: true }),
  ]);

  if (!months?.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="padding:8px;color:#888;">Not configured</td></tr>`;
    fillBreakStartOptions([]);
    return;
  }

  const breaksByPlay = new Map();
  for (const br of breaks || []) {
    const key = String(br.play_gpsl_month || "").toLowerCase();
    if (!breaksByPlay.has(key)) breaksByPlay.set(key, []);
    breaksByPlay.get(key).push(br);
  }

  tbody.innerHTML = months
    .map((m) => {
      const key = String(m.gpsl_month || "").toLowerCase();
      const pre = key === "june" || key === "july" ? " (pre-season)" : "";
      let st = "upcoming";
      if (m.is_active) st = "LIVE";
      else if (m.is_locked) st = "locked";
      const pause = (breaksByPlay.get(key) || [])
        .map(
          (br) => `<tr>
            <td style="padding:8px;border:1px solid #333;">Seasonal break</td>
            <td style="padding:8px;border:1px solid #333;">${formatUkDateTime(br.starts_at)}</td>
            <td style="padding:8px;border:1px solid #333;">${formatUkDateTime(br.ends_at)}</td>
            <td style="padding:8px;border:1px solid #333;">pause</td>
          </tr>`
        )
        .join("");
      return `${pause}<tr>
            <td style="padding:8px;border:1px solid #333;">${m.gpsl_month_label}${pre}</td>
            <td style="padding:8px;border:1px solid #333;">${formatUkDateTime(m.unlock_at)}</td>
            <td style="padding:8px;border:1px solid #333;">${formatUkDateTime(m.lock_at)}</td>
            <td style="padding:8px;border:1px solid #333;">${st}</td>
          </tr>`;
    })
    .join("");
  fillBreakStartOptions(months);
}

function fillBreakStartOptions(months) {
  const sel = document.getElementById("compCalendarBreakStart");
  if (!sel) return;
  const prev = sel.value;
  const now = Date.now();
  const future = (months || []).filter((m) => new Date(m.unlock_at).getTime() > now);
  sel.innerHTML = "";
  if (!future.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No Thursday left";
    sel.appendChild(opt);
    return;
  }
  for (const month of future) {
    const opt = document.createElement("option");
    opt.value = month.unlock_at;
    const label = month.gpsl_month_label || month.gpsl_month;
    opt.textContent = `${formatUkDateTime(month.unlock_at)} — before ${label}`;
    sel.appendChild(opt);
  }
  if ([...sel.options].some((opt) => opt.value === prev)) sel.value = prev;
}

async function setCompCalendar() {
  const seasonId = Number(document.getElementById("compCalendarSeason").value);
  const june = resolveSeasonStartParts();
  const allowAny = !!document.getElementById("compCalendarAllowAnyWeekday")?.checked;
  if (!seasonId || !june) {
    setStatus(
      "compCalendarStatus",
      "Pick season and season start 19:00 UK (that moment = June week 1).",
      false
    );
    return;
  }

  if (!allowAny) {
    const dt = new Date(Date.UTC(june.y, june.mo - 1, june.d, 12, 0, 0));
    const weekday = dt.getUTCDay(); // 4 = Thursday
    if (weekday !== 4) {
      setStatus(
        "compCalendarStatus",
        "Not a Thursday — tick “Allow any weekday (testing)” or use Next Thursday 19:00.",
        false
      );
      return;
    }
  }

  const juneLocal = formatPartsLocal(june).replace("T", " ") + ":00";
  const july = addDaysYmd(june, 7);
  const august = addDaysYmd(june, 14);

  if (
    !confirm(
      `Set calendar?\n\n` +
        `Season start / June: ${formatPartsReadable(june)}\n` +
        `July: ${formatPartsReadable(july)}\n` +
        `August (league): ${formatPartsReadable(august)}\n\n` +
        (allowAny
          ? `TESTING: any-weekday override is on.\n\n`
          : "") +
        `Each GPSL month = one real week.`
    )
  ) {
    return;
  }

  setStatus("compCalendarStatus", "Saving…");
  const { data, error } = await supabase.rpc("competition_admin_set_season_calendar", {
    p_season_id: seasonId,
    p_anchor_local: juneLocal.length >= 19 ? juneLocal.slice(0, 19) : juneLocal,
    p_allow_any_weekday: allowAny,
  });
  if (error) {
    const detail = [error.message, error.details, error.hint].filter(Boolean).join(" — ");
    setStatus(
      "compCalendarStatus",
      `❌ ${detail}${
        /Friday/i.test(detail)
          ? " — run patches/calendar_thursday_weeks_20260929.sql, then retry."
          : /Thursday|weekday/i.test(detail)
          ? " — tick “Allow any weekday (testing)” to override."
          : /check constraint|gpsl_month|sort_order|Could not find/i.test(detail)
            ? " — run patches/calendar_allow_any_weekday_testing.sql then retry."
            : ""
      }`,
      false
    );
    return;
  }
  setStatus(
    "compCalendarStatus",
    `✅ Calendar set${data?.allow_any_weekday ? " (testing weekday override)" : ""}. ` +
      `June ${data.june_uk || data.anchor_uk}; ` +
      `July ${data.july_uk || "?"}; August ${data.august_uk || "?"}; ends ${data.season_ends_uk}.`
  );
  await loadCalendarTableForSeason(seasonId);
  await refreshCompCalendarAdmin();
}

async function insertCompCalendarBreak() {
  const seasonId = Number(document.getElementById("compCalendarSeason").value);
  const weeks = Number(document.getElementById("compCalendarBreakWeeks")?.value);
  const startIso = document.getElementById("compCalendarBreakStart")?.value || "";
  if (!seasonId) return;
  if (weeks !== 1 && weeks !== 2) {
    setStatus("compCalendarStatus", "Break must be 1 or 2 weeks.", false);
    return;
  }
  if (!startIso) {
    setStatus("compCalendarStatus", "Choose the Thursday the break starts on.", false);
    return;
  }

  const { data: months, error: loadError } = await supabase
    .from("competition_season_calendar_public")
    .select("gpsl_month, gpsl_month_label, unlock_at, lock_at, sort_order")
    .eq("season_id", seasonId)
    .order("sort_order", { ascending: true });
  if (loadError) {
    setStatus("compCalendarStatus", "❌ " + loadError.message, false);
    return;
  }

  const startMs = new Date(startIso).getTime();
  const moving = (months || []).filter(
    (month) => new Date(month.unlock_at).getTime() >= startMs - 120000
  );
  if (!moving.length) {
    setStatus("compCalendarStatus", "That Thursday is not a remaining month start.", false);
    return;
  }
  const first = moving[0];
  const names = moving.map((month) => month.gpsl_month_label || month.gpsl_month).join(", ");
  const resumes = new Date(startMs + weeks * 7 * 24 * 60 * 60 * 1000);
  if (
    !confirm(
      `Insert a ${weeks}-week break from ${formatUkDateTime(startIso)} UK?\n\n` +
        `${names} move forward ${weeks} week${weeks === 1 ? "" : "s"}.\n` +
        `Play resumes ${formatUkDateTime(resumes)} UK, when ${first.gpsl_month_label || first.gpsl_month} opens.\n\n` +
        `Matches can still be arranged and played through the pause.\n` +
        `Reply deadlines, auction clocks and planned events on or after that Thursday move by the same ${weeks} week${weeks === 1 ? "" : "s"}. The break does not use up those clocks, and it does not add an extra wage or fine bill.\n` +
        `Holidays booked on those dates are cancelled and the days go back on the allowance. Agreed kickoff times stay put.\n` +
        `End Month → Open next during the pause cancels the break.`
    )
  ) {
    return;
  }

  setStatus("compCalendarStatus", "Inserting break…");
  const { data, error } = await supabase.rpc("competition_admin_insert_calendar_break", {
    p_season_id: seasonId,
    p_weeks: weeks,
    p_start: startIso,
  });
  if (error) {
    setStatus("compCalendarStatus", "❌ " + error.message, false);
    return;
  }
  const kickoffs = Number(data?.kickoffs_inside_pause) || 0;
  setStatus(
    "compCalendarStatus",
    `Break set from ${formatUkDateTime(data?.break_starts || startIso)} UK. ` +
      `${(data?.months || []).length} month(s) moved. Play resumes ${formatUkDateTime(data?.play_resumes)} UK.` +
      (kickoffs
        ? ` ${kickoffs} agreed kickoff${kickoffs === 1 ? "" : "s"} sit inside the pause and were left on their original time.`
        : "")
  );
  await loadCalendarTableForSeason(seasonId);
}

async function clearCompCalendar() {
  const seasonId = Number(document.getElementById("compCalendarSeason").value);
  if (!seasonId) return;
  if (!confirm("Clear calendar for this season?")) return;

  const { error } = await supabase.rpc("competition_admin_clear_season_calendar", {
    p_season_id: seasonId,
  });
  if (error) {
    setStatus("compCalendarStatus", "❌ " + error.message, false);
    return;
  }
  setStatus("compCalendarStatus", "✅ Calendar cleared.");
  await loadCalendarTableForSeason(seasonId);
}

async function sendMonthPreviewInbox() {
  const seasonId = Number(document.getElementById("compCalendarSeason").value) || null;
  if (!confirm("Send GPSL month fixture preview to all owners with matches this month?")) return;

  setStatus("compCalendarStatus", "Sending inbox previews…");
  const { data, error } = await supabase.rpc("owner_inbox_tick_monthly_notifications");
  if (error) {
    setStatus("compCalendarStatus", "❌ " + error.message, false);
    return;
  }
  if (data?.ok === false) {
    setStatus("compCalendarStatus", "⚠ " + (data.reason || "No active month"), false);
    return;
  }
  setStatus(
    "compCalendarStatus",
    `✅ Month ${data.gpsl_month} previews sent to ${data.notified ?? 0} club(s).`
  );
}

async function rebuildGpslSportEdition() {
  const seasonId = Number(document.getElementById("compCalendarSeason")?.value) || null;
  const gpslMonth = document.getElementById("compSportRebuildMonth")?.value?.trim() || "august";

  if (
    !confirm(
      `Rebuild GPSL Sport for ${gpslMonth}? Owners will see the edition as new again.`
    )
  ) {
    return;
  }

  setStatus("compCalendarStatus", `Rebuilding GPSL Sport (${gpslMonth})…`);

  const { data, error } = await supabase.rpc("competition_admin_regenerate_gpsl_sport", {
    p_gpsl_month: gpslMonth,
    p_season_id: seasonId || null,
  });

  if (error) {
    const hint = error.message?.includes("competition_admin_regenerate_gpsl_sport")
      ? " Run gpsl_sport_inseason_rich_edition.sql in Supabase first."
      : "";
    setStatus("compCalendarStatus", "❌ " + error.message + hint, false);
    return;
  }

  if (!data?.ok) {
    setStatus(
      "compCalendarStatus",
      "⚠ " + (data?.reason || "Sport edition was not rebuilt"),
      false
    );
    return;
  }

  setStatus(
    "compCalendarStatus",
    `✅ GPSL Sport rebuilt: ${data.edition_label || gpslMonth} (edition #${data.edition_id}). Hard-refresh the site and reopen GPSL Sport.`
  );
}
