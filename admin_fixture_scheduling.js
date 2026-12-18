import {
  initAdminPage,
  primeAdminPageChrome,
  setStatus,
  supabase,
  whenDomReady,
} from "./admin_common.js";

primeAdminPageChrome();

const GPSL_MONTHS = [
  { value: "august", label: "August" },
  { value: "september", label: "September" },
  { value: "october", label: "October" },
  { value: "november", label: "November" },
  { value: "december", label: "December" },
  { value: "january", label: "January" },
  { value: "february", label: "February" },
  { value: "march", label: "March" },
  { value: "april", label: "April" },
  { value: "may", label: "May" },
];

/** @type {Map<number, Record<string, unknown>>} */
let fixtureMap = new Map();
/** @type {Array<Record<string, unknown>>} */
let timelineItems = [];
/** @type {{ fixture_id?: number, discipline_delayed?: boolean, gpsl_month?: string, note?: string|null } | null} */
let delayState = null;

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function selectedMonth() {
  return document.getElementById("monthSelect")?.value || "";
}

function selectedClub() {
  return document.getElementById("clubSelect")?.value || "";
}

function selectedFixtureId() {
  const typed = document.getElementById("fixtureIdInput")?.value?.trim();
  if (typed) {
    const n = Number(typed);
    if (Number.isFinite(n) && n > 0) return n;
  }
  const v = document.getElementById("fixtureSelect")?.value;
  return v ? Number(v) : null;
}

function populateMonthSelect() {
  const sel = document.getElementById("monthSelect");
  if (!sel) return;
  sel.innerHTML = GPSL_MONTHS.map(
    (m) => `<option value="${m.value}">${m.label}</option>`
  ).join("");
}

function fmtUk(iso) {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

function ts(iso) {
  if (!iso) return 0;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : 0;
}

async function loadClubs() {
  const month = selectedMonth();
  const clubSel = document.getElementById("clubSelect");
  const fixSel = document.getElementById("fixtureSelect");
  if (!clubSel || !fixSel) return;

  fixtureMap = new Map();
  fixSel.innerHTML = `<option value="">Select club first…</option>`;

  if (!month) {
    clubSel.innerHTML = `<option value="">Select month first…</option>`;
    return;
  }

  clubSel.innerHTML = `<option value="">Loading…</option>`;
  setStatus("pickStatus", "Loading clubs…");

  const { data, error } = await supabase.rpc("admin_testing_list_month_clubs", {
    p_gpsl_month: month,
    p_season_id: null,
  });

  if (error) {
    clubSel.innerHTML = `<option value="">Error</option>`;
    setStatus("pickStatus", "❌ " + error.message, false);
    return;
  }

  if (!data?.ok) {
    clubSel.innerHTML = `<option value="">—</option>`;
    setStatus("pickStatus", "⚠ " + (data?.reason || "Could not load clubs"), false);
    return;
  }

  const clubs = data.clubs || [];
  if (!clubs.length) {
    clubSel.innerHTML = `<option value="">No clubs with fixtures this month</option>`;
    setStatus("pickStatus", "No fixtures found for that month.", false);
    return;
  }

  clubSel.innerHTML =
    `<option value="">Select club…</option>` +
    clubs
      .map(
        (c) =>
          `<option value="${escapeHtml(c.club_short_name)}">${escapeHtml(
            c.club_name
          )} (${c.fixture_count ?? 0})</option>`
      )
      .join("");

  setStatus("pickStatus", `${clubs.length} club(s) with fixtures in ${month}.`);
}

async function loadFixtures() {
  const month = selectedMonth();
  const club = selectedClub();
  const fixSel = document.getElementById("fixtureSelect");
  if (!fixSel) return;

  fixtureMap = new Map();

  if (!month || !club) {
    fixSel.innerHTML = `<option value="">Select club first…</option>`;
    return;
  }

  fixSel.innerHTML = `<option value="">Loading…</option>`;
  setStatus("pickStatus", "Loading fixtures…");

  const { data, error } = await supabase.rpc("admin_testing_list_club_month_fixtures", {
    p_gpsl_month: month,
    p_club_short_name: club,
    p_season_id: null,
  });

  if (error) {
    fixSel.innerHTML = `<option value="">Error</option>`;
    setStatus("pickStatus", "❌ " + error.message, false);
    return;
  }

  if (!data?.ok) {
    fixSel.innerHTML = `<option value="">—</option>`;
    setStatus("pickStatus", "⚠ " + (data?.reason || "Could not load fixtures"), false);
    return;
  }

  const fixtures = data.fixtures || [];
  if (!fixtures.length) {
    fixSel.innerHTML = `<option value="">No fixtures</option>`;
    setStatus("pickStatus", "No fixtures for that club/month.", false);
    return;
  }

  for (const f of fixtures) {
    fixtureMap.set(Number(f.fixture_id), f);
  }

  fixSel.innerHTML =
    `<option value="">Select fixture…</option>` +
    fixtures
      .map((f) => {
        const venue = f.is_home ? "H" : "A";
        const score =
          f.status === "played" && f.home_goals != null
            ? ` ${f.home_goals}–${f.away_goals}`
            : "";
        const label = `#${f.fixture_id} · ${f.competition_label}${
          f.matchday != null ? ` MD${f.matchday}` : ""
        } · ${venue} vs ${f.opponent_name} · ${f.status}${score}`;
        return `<option value="${f.fixture_id}">${escapeHtml(label)}</option>`;
      })
      .join("");

  setStatus("pickStatus", `${fixtures.length} fixture(s) loaded.`);
}

function buildTimeline(payload) {
  /** @type {Array<Record<string, unknown>>} */
  const items = [];

  for (const p of payload.proposals || []) {
    items.push({
      kind: "proposal",
      at: p.created_at,
      sort: ts(p.created_at),
      status: p.status,
      who: p.proposed_by_club_short_name,
      title: `Proposed kick-off ${fmtUk(p.kickoff_at)}`,
      body: `Proposal #${p.id} · status ${p.status}`,
    });
  }

  for (const i of payload.inbox || []) {
    items.push({
      kind: "inbox",
      at: i.created_at,
      sort: ts(i.created_at),
      status: i.message_type,
      who: i.recipient_club_short_name,
      title: i.title || i.message_type,
      body: i.body || "",
    });
  }

  for (const o of payload.mutual_overrides || []) {
    items.push({
      kind: "override",
      at: o.created_at,
      sort: ts(o.created_at),
      status: o.status,
      who: o.requested_by_club,
      title: `Discord lock · ${o.kind} · ${fmtUk(o.proposed_kickoff_at)}`,
      body: `Status ${o.status}${o.applied_at ? ` · applied ${fmtUk(o.applied_at)}` : ""}`,
    });
  }

  for (const c of payload.checkins || []) {
    items.push({
      kind: "checkin",
      at: c.checked_in_at,
      sort: ts(c.checked_in_at),
      status: "checkin",
      who: c.club_short_name,
      title: "Checked in",
      body: "",
    });
  }

  for (const n of payload.no_show_events || []) {
    items.push({
      kind: "noshow",
      at: n.created_at,
      sort: ts(n.created_at),
      status: n.action,
      who: n.club_short_name,
      title: `No-show · attempt ${n.play_attempt_no} · ${n.action}`,
      body: `Kick-off was ${fmtUk(n.kickoff_at)}${n.both_miss ? " · both missed" : ""}`,
    });
  }

  items.sort((a, b) => a.sort - b.sort || String(a.kind).localeCompare(String(b.kind)));
  return items;
}

function renderDelayBox() {
  const status = document.getElementById("delayStatus");
  if (!status) return;
  if (!delayState?.fixture_id) {
    status.textContent = "—";
    status.className = "warn";
    return;
  }
  if (delayState.discipline_delayed) {
    status.className = "warn";
    status.textContent = `ON · GPSL ${delayState.gpsl_month || "—"} paused${
      delayState.note ? ` · ${delayState.note}` : ""
    }`;
  } else {
    status.className = "ok";
    status.textContent = `Off · GPSL ${delayState.gpsl_month || "—"}`;
  }
}

async function refreshDelayState(fixtureId) {
  delayState = null;
  const id = Number(fixtureId);
  if (!Number.isFinite(id) || id <= 0) {
    renderDelayBox();
    return;
  }
  try {
    const { data, error } = await supabase
      .from("competition_fixtures")
      .select(
        "id, gpsl_month, discipline_delayed, discipline_delayed_note, discipline_delayed_at"
      )
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      delayState = { fixture_id: id, discipline_delayed: false };
    } else {
      delayState = {
        fixture_id: Number(data.id),
        discipline_delayed: data.discipline_delayed === true,
        gpsl_month: data.gpsl_month || "",
        note: data.discipline_delayed_note || null,
      };
    }
  } catch {
    delayState = { fixture_id: id, discipline_delayed: false };
  }
  renderDelayBox();
}

function renderDelayedTracker(payload) {
  const summary = document.getElementById("delayedListSummary");
  const clubEl = document.getElementById("delayedClubList");
  const fixEl = document.getElementById("delayedFixtureList");
  if (!summary || !clubEl || !fixEl) return;

  if (!payload?.ok) {
    summary.textContent =
      payload?.reason === "forbidden"
        ? "Admin only"
        : payload?.hint
          ? `Could not load delayed list — run ${payload.hint.replace(/^run\s+/i, "")}`
          : "Could not load delayed list — run admin_list_discipline_delayed_20261210.sql";
    clubEl.innerHTML = "";
    fixEl.innerHTML = "";
    return;
  }

  const clubs = Array.isArray(payload.clubs) ? payload.clubs : [];
  const fixtures = Array.isArray(payload.fixtures) ? payload.fixtures : [];
  summary.textContent = clubs.length
    ? `${payload.fixture_count || fixtures.length} fixture(s) · ${
        payload.club_count || clubs.length
      } club(s)`
    : "None — no fixtures currently delayed";

  if (!clubs.length) {
    clubEl.innerHTML = '<p class="note" style="margin:0;">No clubs in delay mode.</p>';
  } else {
    clubEl.innerHTML = `
      <table class="admin-table" style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr>
            <th style="text-align:left;padding:4px 6px;">Club</th>
            <th style="text-align:right;padding:4px 6px;">Fixtures</th>
            <th style="text-align:left;padding:4px 6px;">Note</th>
            <th style="text-align:left;padding:4px 6px;">Latest</th>
            <th style="text-align:right;padding:4px 6px;"></th>
          </tr>
        </thead>
        <tbody>
          ${clubs
            .map((c) => {
              const club = String(c.club || "").toUpperCase();
              return `<tr>
                <td style="padding:4px 6px;"><b>${escapeHtml(club)}</b>${
                  c.club_name && c.club_name !== club
                    ? ` <span class="note">${escapeHtml(c.club_name)}</span>`
                    : ""
                }</td>
                <td style="padding:4px 6px;text-align:right;">${Number(
                  c.delayed_count || 0
                )}</td>
                <td style="padding:4px 6px;">${escapeHtml(c.notes || "—")}</td>
                <td style="padding:4px 6px;">${escapeHtml(
                  fmtUk(c.latest_at)
                )}</td>
                <td style="padding:4px 6px;text-align:right;">
                  <button type="button" class="button" data-clear-delay-club="${escapeHtml(
                    club
                  )}" style="background:#336699;padding:4px 8px;font-size:12px;">Clear</button>
                  <button type="button" class="button secondary" data-fill-delay-club="${escapeHtml(
                    club
                  )}" style="padding:4px 8px;font-size:12px;">Use</button>
                </td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
      <p class="note" style="margin:8px 0 0;">
        Sorted by fixture count — bulk-delayed clubs usually sit at the top.
        Opponents of delayed fixtures also appear (they share those matches).
      </p>`;
  }

  if (!fixtures.length) {
    fixEl.innerHTML = "";
  } else {
    fixEl.innerHTML = `
      <table class="admin-table" style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead>
          <tr>
            <th style="text-align:left;padding:3px 6px;">#</th>
            <th style="text-align:left;padding:3px 6px;">Match</th>
            <th style="text-align:left;padding:3px 6px;">Month</th>
            <th style="text-align:left;padding:3px 6px;">Note</th>
            <th style="text-align:left;padding:3px 6px;">Since</th>
          </tr>
        </thead>
        <tbody>
          ${fixtures
            .map(
              (f) => `<tr>
                <td style="padding:3px 6px;"><a href="?fixture=${Number(
                  f.id
                )}">#${Number(f.id)}</a></td>
                <td style="padding:3px 6px;">${escapeHtml(f.home)} vs ${escapeHtml(
                  f.away
                )}</td>
                <td style="padding:3px 6px;">${escapeHtml(f.gpsl_month || "—")}</td>
                <td style="padding:3px 6px;">${escapeHtml(f.note || "—")}</td>
                <td style="padding:3px 6px;">${escapeHtml(fmtUk(f.delayed_at))}</td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>`;
  }
}

function buildDelayedTrackerFromRows(rows) {
  const fixtures = (rows || []).map((f) => ({
    id: f.id,
    home: f.home_club_short_name,
    away: f.away_club_short_name,
    gpsl_month: f.gpsl_month,
    status: f.status,
    competition_type: f.competition_type,
    matchday: f.matchday,
    note: f.discipline_delayed_note || null,
    delayed_at: f.discipline_delayed_at || null,
  }));

  /** @type {Map<string, { club: string, club_name: string, delayed_count: number, latest_at: string|null, notes: string|null, noteSet: Set<string> }>} */
  const byClub = new Map();
  const touch = (club, row) => {
    const key = String(club || "")
      .trim()
      .toUpperCase();
    if (!key) return;
    let entry = byClub.get(key);
    if (!entry) {
      entry = {
        club: key,
        club_name: key,
        delayed_count: 0,
        latest_at: null,
        notes: null,
        noteSet: new Set(),
      };
      byClub.set(key, entry);
    }
    entry.delayed_count += 1;
    const at = row.discipline_delayed_at || null;
    if (at && (!entry.latest_at || Date.parse(at) > Date.parse(entry.latest_at))) {
      entry.latest_at = at;
    }
    const note = String(row.discipline_delayed_note || "").trim();
    if (note) entry.noteSet.add(note);
  };

  for (const row of rows || []) {
    touch(row.home_club_short_name, row);
    touch(row.away_club_short_name, row);
  }

  const clubs = [...byClub.values()]
    .map((c) => ({
      club: c.club,
      club_name: c.club_name,
      delayed_count: c.delayed_count,
      latest_at: c.latest_at,
      notes: c.noteSet.size ? [...c.noteSet].join(" · ") : null,
    }))
    .sort(
      (a, b) =>
        b.delayed_count - a.delayed_count ||
        String(a.club).localeCompare(String(b.club))
    );

  return {
    ok: true,
    fixture_count: fixtures.length,
    club_count: clubs.length,
    clubs,
    fixtures,
    source: "table",
  };
}

async function loadDelayedTrackerViaTable() {
  // Prefer current-season fixtures; fall back to any delayed rows if season join fails.
  const { data: seasons, error: seasonErr } = await supabase
    .from("competition_seasons")
    .select("id")
    .eq("is_current", true)
    .eq("status", "active")
    .order("id", { ascending: false })
    .limit(1);

  if (seasonErr) {
    return { ok: false, reason: seasonErr.message || "season_error" };
  }

  const seasonId = seasons?.[0]?.id;
  let query = supabase
    .from("competition_fixtures")
    .select(
      "id, home_club_short_name, away_club_short_name, gpsl_month, status, competition_type, matchday, discipline_delayed_note, discipline_delayed_at, season_id"
    )
    .eq("discipline_delayed", true)
    .in("competition_type", ["league", "cup"])
    .order("id", { ascending: true });

  if (seasonId != null) {
    query = query.eq("season_id", seasonId);
  }

  const { data, error } = await query;
  if (error) {
    return {
      ok: false,
      reason: error.message || "table_error",
      hint:
        error.message?.includes("discipline_delayed") || error.code === "PGRST204"
          ? "run fixture_discipline_delay_20261209.sql"
          : null,
    };
  }

  return buildDelayedTrackerFromRows(data || []);
}

async function refreshDelayedTracker() {
  const summary = document.getElementById("delayedListSummary");
  if (summary) summary.textContent = "Loading…";

  const { data, error } = await supabase.rpc("admin_list_discipline_delayed");
  if (!error && data?.ok) {
    renderDelayedTracker(data);
    return;
  }

  // RPC missing (404 / PGRST202) or failed — fall back to direct table read.
  const fallback = await loadDelayedTrackerViaTable();
  if (fallback.ok) {
    renderDelayedTracker(fallback);
    return;
  }

  const rpcMissing =
    error &&
    (error.code === "PGRST202" ||
      /404|could not find|not find the function|admin_list_discipline_delayed/i.test(
        String(error.message || "")
      ));

  renderDelayedTracker({
    ok: false,
    reason: fallback.reason || error?.message || "rpc_error",
    hint: rpcMissing
      ? "run admin_list_discipline_delayed_20261210.sql"
      : fallback.hint || null,
  });
}

function delayRpcErrorMessage(error, data) {
  const raw = String(error?.message || data?.message || data?.reason || "Failed");
  if (
    data?.reason === "busy" ||
    /lock timeout|canceling statement|statement timeout|57014|55P03/i.test(raw)
  ) {
    return "Fixture rows are busy. Wait a few seconds and try again.";
  }
  return raw;
}

async function clearDelayForClub(club) {
  const key = String(club || "")
    .trim()
    .toUpperCase();
  if (!key) return;
  const ok = window.confirm(
    `Clear delay for ${key}?\n\nUnplayed fixtures reanchor to the current GPSL month. Played fixtures keep the month they were played in.`
  );
  if (!ok) return;
  setStatus("bulkDelayStatus", `Clearing delays for ${key}…`);
  const { data, error } = await supabase.rpc(
    "admin_fixture_set_club_discipline_delay",
    {
      p_club_short_name: key,
      p_delayed: false,
      p_note: document.getElementById("bulkDelayNote")?.value || null,
      p_unplayed_only: true,
    }
  );
  if (error || !data?.ok) {
    setStatus(
      "bulkDelayStatus",
      "⚠ " + delayRpcErrorMessage(error, data),
      false
    );
    return;
  }
  setStatus(
    "bulkDelayStatus",
    `Cleared ${data.updated || 0} fixture(s) for ${key}.`,
    true
  );
  await refreshDelayedTracker();
}

async function setDisciplineDelay(delayed) {
  const id = Number(delayState?.fixture_id || selectedFixtureId() || 0);
  if (!Number.isFinite(id) || id <= 0) {
    setStatus("delayActionStatus", "Load a fixture first.", false);
    return;
  }
  const note = document.getElementById("delayNote")?.value || "";
  setStatus("delayActionStatus", delayed ? "Setting delay…" : "Clearing delay…");
  const { data, error } = await supabase.rpc("admin_fixture_set_discipline_delay", {
    p_fixture_id: id,
    p_delayed: Boolean(delayed),
    p_note: note || null,
  });
  if (error || !data?.ok) {
    setStatus(
      "delayActionStatus",
      "⚠ " + delayRpcErrorMessage(error, data),
      false
    );
    return;
  }
  setStatus(
    "delayActionStatus",
    delayed
      ? `Delay ON for #${id}${
          data.schedule_reset ? " · agreed kick-off cleared" : ""
        }${
          data.vacant_award?.ok
            ? ` · vacant walkover applied (${data.vacant_award.result || "ok"})`
            : ""
        }.`
      : `Delay cleared for #${id}${
          data.reanchored
            ? ` · reanchored ${data.previous_gpsl_month} → ${data.gpsl_month}`
            : ""
        }.`,
    true
  );
  await refreshDelayState(id);
  await loadHistory(id);
  await refreshDelayedTracker();
}

function renderSummary(payload) {
  const f = payload.fixture || {};
  const s = payload.schedule || null;
  const score =
    f.home_goals != null ? `${f.home_goals}–${f.away_goals}` : "—";
  const el = document.getElementById("fixtureSummary");
  if (!el) return;

  el.innerHTML = `
    <div><b>${escapeHtml(f.home_club_short_name)} vs ${escapeHtml(
      f.away_club_short_name
    )}</b>
      · fixture <code>#${f.fixture_id}</code>
      · ${escapeHtml(f.competition_type || "")}${
        f.matchday != null ? ` MD${f.matchday}` : ""
      }
      · GPSL ${escapeHtml(f.gpsl_month || "—")}
      · fixture status <b>${escapeHtml(f.status)}</b>
      · score ${escapeHtml(score)}
    </div>
    <div class="meta-row">
      <span>Schedule <b>${escapeHtml(s?.status || "none")}</b></span>
      <span>Agreed KO <b>${escapeHtml(fmtUk(s?.agreed_kickoff_at))}</b></span>
      <span>Home props <b>${s?.home_proposal_count ?? 0}</b></span>
      <span>Away props <b>${s?.away_proposal_count ?? 0}</b></span>
      <span>Response due <b>${
        s?.response_due_at
          ? `${escapeHtml(fmtUk(s.response_due_at))} (${escapeHtml(
              s.response_required_club_short_name || "?"
            )})`
          : "—"
      }</b></span>
      <span>Play attempts <b>${s?.play_attempt_count ?? 0}</b></span>
      <span>Proposals <b>${(payload.proposals || []).length}</b></span>
      <span>Inbox <b>${(payload.inbox || []).length}</b></span>
    </div>
  `;

  const ownerLink = document.getElementById("ownerScheduleLink");
  if (ownerLink) {
    ownerLink.href = `fixture_schedule.html?fixture=${f.fixture_id}`;
  }
  const resetLink = document.getElementById("resetLink");
  if (resetLink) {
    resetLink.href = `admin_fixture_reset.html?fixture=${f.fixture_id}`;
  }
}

function enabledKinds() {
  const out = new Set();
  document.querySelectorAll("#timelineFilters input[data-kind]").forEach((cb) => {
    if (cb.checked) out.add(cb.getAttribute("data-kind"));
  });
  return out;
}

function renderTimeline() {
  const ul = document.getElementById("timeline");
  const empty = document.getElementById("timelineEmpty");
  if (!ul) return;

  const kinds = enabledKinds();
  const visible = timelineItems.filter((it) => kinds.has(it.kind));

  if (!visible.length) {
    ul.innerHTML = "";
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;

  ul.innerHTML = visible
    .map((it) => {
      const tagClass = escapeHtml(String(it.status || "").toLowerCase());
      return `<li class="kind-${escapeHtml(it.kind)}">
        <div class="when">${escapeHtml(fmtUk(it.at))}</div>
        <div>
          <span class="tag ${tagClass}">${escapeHtml(it.kind)}</span>
          <span class="who">${escapeHtml(it.who || "—")}</span>
          · ${escapeHtml(it.title || "")}
        </div>
        ${
          it.body
            ? `<div class="body">${escapeHtml(it.body)}</div>`
            : ""
        }
      </li>`;
    })
    .join("");
}

async function loadHistory(fixtureId) {
  const card = document.getElementById("historyCard");
  if (!card) return;

  if (!fixtureId) {
    card.hidden = true;
    timelineItems = [];
    return;
  }

  card.hidden = false;
  const summary = document.getElementById("fixtureSummary");
  if (summary) summary.innerHTML = `<div>Loading fixture #${fixtureId}…</div>`;
  const ul = document.getElementById("timeline");
  if (ul) ul.innerHTML = "";
  setStatus("pickStatus", `Loading history for #${fixtureId}…`);

  const { data, error } = await supabase.rpc("admin_fixture_scheduling_history", {
    p_fixture_id: fixtureId,
  });

  if (error) {
    if (summary) {
      summary.innerHTML = `<div class="warn">❌ ${escapeHtml(error.message)}${
        /admin_fixture_scheduling_history|schema cache|Could not find/i.test(
          error.message || ""
        )
          ? " — run admin_fixture_scheduling_history_20261104.sql"
          : ""
      }</div>`;
    }
    setStatus("pickStatus", "❌ " + error.message, false);
    timelineItems = [];
    renderTimeline();
    return;
  }

  if (!data?.ok) {
    if (summary) {
      summary.innerHTML = `<div class="warn">⚠ ${escapeHtml(
        data?.reason || "Fixture not found"
      )}</div>`;
    }
    setStatus("pickStatus", "⚠ " + (data?.reason || "not found"), false);
    timelineItems = [];
    renderTimeline();
    return;
  }

  const idInput = document.getElementById("fixtureIdInput");
  if (idInput) idInput.value = String(data.fixture?.fixture_id || fixtureId);

  renderSummary(data);
  timelineItems = buildTimeline(data);
  renderTimeline();
  await refreshDelayState(data.fixture?.fixture_id || fixtureId);

  const n = timelineItems.length;
  setStatus(
    "pickStatus",
    `Loaded #${data.fixture.fixture_id}: ${n} event(s) · schedule ${
      data.schedule?.status || "none"
    }.`
  );

  // Keep URL shareable
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("fixture", String(data.fixture.fixture_id));
    window.history.replaceState({}, "", url);
  } catch {
    /* ignore */
  }
}

whenDomReady(async () => {
  const user = await initAdminPage();
  if (!user) return;

  populateMonthSelect();

  document.getElementById("monthSelect")?.addEventListener("change", async () => {
    await loadClubs();
  });
  document.getElementById("clubSelect")?.addEventListener("change", async () => {
    await loadFixtures();
  });
  document.getElementById("fixtureSelect")?.addEventListener("change", async () => {
    const id = selectedFixtureId();
    const idInput = document.getElementById("fixtureIdInput");
    if (idInput && id) idInput.value = String(id);
    await loadHistory(id);
  });
  document.getElementById("loadIdBtn")?.addEventListener("click", async () => {
    await loadHistory(selectedFixtureId());
  });
  document.getElementById("fixtureIdInput")?.addEventListener("keydown", async (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      await loadHistory(selectedFixtureId());
    }
  });
  document.getElementById("timelineFilters")?.addEventListener("change", () => {
    renderTimeline();
  });
  document.getElementById("delayOnBtn")?.addEventListener("click", () => {
    setDisciplineDelay(true);
  });
  document.getElementById("delayOffBtn")?.addEventListener("click", () => {
    const ok = window.confirm(
      "Clear delay for this fixture?\n\nIts play month will be reanchored to the current GPSL month, and normal fines/strikes resume from there."
    );
    if (ok) setDisciplineDelay(false);
  });
  document.getElementById("bulkDelayOnBtn")?.addEventListener("click", async () => {
    const club = String(document.getElementById("bulkDelayClub")?.value || "")
      .trim()
      .toUpperCase();
    const note = document.getElementById("bulkDelayNote")?.value || "";
    if (!club) {
      setStatus("bulkDelayStatus", "Enter a club short name.", false);
      return;
    }
    setStatus("bulkDelayStatus", `Delaying unplayed fixtures for ${club}…`);
    const { data, error } = await supabase.rpc(
      "admin_fixture_set_club_discipline_delay",
      {
        p_club_short_name: club,
        p_delayed: true,
        p_note: note || null,
        p_unplayed_only: true,
      }
    );
    if (error || !data?.ok) {
      setStatus(
        "bulkDelayStatus",
        "⚠ " + delayRpcErrorMessage(error, data),
        false
      );
      return;
    }
    setStatus(
      "bulkDelayStatus",
      `Delayed ${data.updated || 0} fixture(s) for ${club} · agreed kick-offs cleared while delayed.`,
      true
    );
    await refreshDelayedTracker();
  });
  document.getElementById("bulkDelayOffBtn")?.addEventListener("click", async () => {
    const club = String(document.getElementById("bulkDelayClub")?.value || "")
      .trim()
      .toUpperCase();
    const note = document.getElementById("bulkDelayNote")?.value || "";
    if (!club) {
      setStatus("bulkDelayStatus", "Enter a club short name.", false);
      return;
    }
    const ok = window.confirm(
      `Clear delay for ${club}?\n\nUnplayed fixtures reanchor to the current GPSL month. Played fixtures keep the month they were played in.`
    );
    if (!ok) return;
    setStatus("bulkDelayStatus", `Clearing delays for ${club}…`);
    const { data, error } = await supabase.rpc(
      "admin_fixture_set_club_discipline_delay",
      {
        p_club_short_name: club,
        p_delayed: false,
        p_note: note || null,
        p_unplayed_only: true,
      }
    );
    if (error || !data?.ok) {
      setStatus(
        "bulkDelayStatus",
        "⚠ " + delayRpcErrorMessage(error, data),
        false
      );
      return;
    }
    setStatus(
      "bulkDelayStatus",
      `Cleared ${data.updated || 0} fixture(s) for ${club}.`,
      true
    );
    await refreshDelayedTracker();
  });
  document.getElementById("clearAllDelayBtn")?.addEventListener("click", async () => {
    const ok = window.confirm(
      "Clear delay on every delayed fixture?\n\nUnplayed fixtures reanchor to the current GPSL month. Played fixtures keep the month they were played in."
    );
    if (!ok) return;
    setStatus("bulkDelayStatus", "Clearing every delay…");
    const { data, error } = await supabase.rpc("admin_fixture_clear_all_discipline_delay");
    if (error || !data?.ok) {
      setStatus(
        "bulkDelayStatus",
        "⚠ " + delayRpcErrorMessage(error, data),
        false
      );
      return;
    }
    setStatus(
      "bulkDelayStatus",
      `Cleared ${data.updated || 0} delayed fixture(s).`,
      true
    );
    await refreshDelayedTracker();
  });
  document.getElementById("refreshDelayedListBtn")?.addEventListener("click", () => {
    refreshDelayedTracker();
  });
  document.getElementById("delayedListBox")?.addEventListener("click", async (ev) => {
    const clearBtn = ev.target?.closest?.("[data-clear-delay-club]");
    if (clearBtn) {
      await clearDelayForClub(clearBtn.getAttribute("data-clear-delay-club"));
      return;
    }
    const fillBtn = ev.target?.closest?.("[data-fill-delay-club]");
    if (fillBtn) {
      const club = fillBtn.getAttribute("data-fill-delay-club") || "";
      const input = document.getElementById("bulkDelayClub");
      if (input) input.value = club;
    }
  });

  await refreshDelayedTracker();

  // Deep link ?fixture=8966
  const params = new URLSearchParams(window.location.search);
  const deep = Number(params.get("fixture") || "");
  if (Number.isFinite(deep) && deep > 0) {
    const idInput = document.getElementById("fixtureIdInput");
    if (idInput) idInput.value = String(deep);
    await loadHistory(deep);
  } else {
    await loadClubs();
  }
});
