import {
  loadMe,
  loadClubSquadPlayers,
  loadClubProfile,
  loadSquadDiscipline,
  loadSquadMatchFitness,
} from "../api.js?v=20261214-app-tabs";
import { supabase } from "../supabase.js";
import {
  analyseSquadComposition,
  isHomeGrownPlayer,
  isUnder21,
} from "../squad_rules.js";
import {
  DESIGNATION_STAR,
  DESIGNATION_OOO,
  DESIGNATION_FF,
  designationForPlayer,
  designationRoleBadge,
  squadRoleActionOptionsHtml,
  loadSquadDesignationsState,
  setSquadDesignation,
  starComplianceRow,
  oooComplianceRow,
  fanFavouriteComplianceRow,
  playerEligibleStar,
} from "../../../squad_designations.js";
import {
  loadContractPhase,
  formatSquadContractCell,
  signingSellLockBadgeHtml,
  playerSellLockReason,
  getContractPhase,
} from "../../../player_contracts.js";
import {
  loadTransferStatusState,
  resolvePlayerTransferStatus,
  formatSquadStatusHtml,
} from "../../../player_transfer_status.js";
import { escapeHtml, setStatus } from "../util.js";
import {
  SQUAD_WALK_OPTIONS,
  openPageWalkthrough,
  walkthroughBarHtml,
} from "../walkthroughs.js?v=20261215-app-walk";

const MATCH_FITNESS_LABELS = {
  1: "Fully Fit",
  2: "Match Ready",
  3: "Managing Load",
  4: "Fitness Concern",
  5: "Injury Risk",
};

function byPlayerMap(rows, key = "player_id") {
  const map = new Map();
  for (const row of rows || []) {
    const id = String(row[key] || row.Konami_ID || "");
    if (!id) continue;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

function pendingLabels(rows) {
  const labels = [];
  for (const s of rows || []) {
    for (const m of s.pending_matches || []) {
      if (m?.label) labels.push(String(m.label));
    }
  }
  return [...new Set(labels)];
}

function injuryRawMatches(injuries) {
  return (injuries || []).flatMap((i) =>
    (i.pending_matches || [])
      .filter((m) => m?.label)
      .map((m) => ({ label: String(m.label), phase: m.phase || i.phase || "out" }))
  );
}

function injurySummary(injuries) {
  if (!injuries?.length) return null;
  const inj = injuries[0];
  const label = inj.label || "Injury";
  const outLeft = Number(inj.matches_out_remaining) || 0;
  const recLeft = Number(inj.recovery_remaining) || 0;
  const phase = String(inj.phase || "");
  const rawMatches = injuryRawMatches(injuries);
  if (outLeft > 0 || phase === "out") {
    return {
      kind: "injured",
      badge: "Injured",
      detail:
        recLeft > 0
          ? `${label} · out ${outLeft} · then ${recLeft} light`
          : `${label} · out ${outLeft}`,
      matches: rawMatches.map((m) => m.label),
      rawMatches,
    };
  }
  return {
    kind: "recovery",
    badge: "Building fitness",
    detail: `${label} · ${recLeft} light left`,
    matches: rawMatches.map((m) => m.label),
    rawMatches,
  };
}

function suspensionSummary(rows) {
  if (!rows?.length) return null;
  const pending = rows.some((s) => s.appeal_pending);
  const reason =
    rows[0]?.reason === "red_card"
      ? "Red card"
      : rows[0]?.reason === "yellow_accumulation"
        ? "Yellows"
        : "Suspended";
  const matches = pendingLabels(rows);
  return {
    kind: "suspended",
    badge: pending ? "Appeal pending" : "Suspended",
    detail: pending ? `${reason} · under review` : reason,
    matches,
    rawMatches: matches.map((label) => ({ label, phase: "suspended" })),
  };
}

export async function renderSquad(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-list screen-squad">
      <header class="screen-head">
        <h1 id="sqTitle">Squad</h1>
        <p class="screen-sub" id="sqSub">Your players</p>
      </header>
      <div class="app-walk-bar">
        ${walkthroughBarHtml(SQUAD_WALK_OPTIONS, "appSquadWalkSelect")}
      </div>
      <div class="app-tabs" id="sqTabs" role="tablist">
        <button type="button" class="app-tab is-on" data-tab="players">Players</button>
        <button type="button" class="app-tab" data-tab="compliance">Compliance</button>
      </div>
      <div id="sqCompliance" class="sq-compliance" hidden></div>
      <div class="filter-row" id="sqFilters">
        <button type="button" class="mail-chip is-on" data-pos="all">All</button>
        <button type="button" class="mail-chip" data-pos="in">In</button>
        <button type="button" class="mail-chip" data-pos="out">Out</button>
        <button type="button" class="mail-chip" data-pos="GK">GK</button>
        <button type="button" class="mail-chip" data-pos="DEF">DEF</button>
        <button type="button" class="mail-chip" data-pos="MID">MID</button>
        <button type="button" class="mail-chip" data-pos="ATT">ATT</button>
      </div>
      <p class="status" id="sqStatus">Loading…</p>
      <div id="sqBody"></div>
      <p class="status" id="sqActionNote" hidden></p>
    </section>
  `;

  const status = root.querySelector("#sqStatus");
  const actionNote = root.querySelector("#sqActionNote");
  const body = root.querySelector("#sqBody");
  const titleEl = root.querySelector("#sqTitle");
  const sub = root.querySelector("#sqSub");
  const complianceEl = root.querySelector("#sqCompliance");
  root.querySelector("#appSquadWalkSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    openPageWalkthrough(go, "squad.html", choice);
    e.target.value = "";
  });

  let players = [];
  let club = "";
  let clubNation = "";
  let filter = "all";
  let squadTab = "players";
  let injuriesById = new Map();
  let suspensionsById = new Map();
  let openDetailId = null;
  let designationsState = null;
  let transferState = null;
  let fitnessByPlayer = new Map();
  let seasonLabel = "";

  const DEF = new Set(["CB", "LB", "RB"]);
  const MID = new Set(["DMF", "CMF", "AMF", "LMF", "RMF"]);
  const ATT = new Set(["LWF", "RWF", "SS", "CF"]);

  function playerStatus(p) {
    const id = String(p.Konami_ID);
    const sus = suspensionSummary(suspensionsById.get(id));
    const inj = injurySummary(injuriesById.get(id));
    return { sus, inj, out: !!(sus || (inj && inj.kind === "injured")) };
  }

  function isAvailable(p) {
    const { sus, inj } = playerStatus(p);
    // Available for selection: not suspended, not fully injured (recovery can still train/play light)
    return !sus && !(inj && inj.kind === "injured");
  }

  function visible() {
    if (filter === "all") return players;
    if (filter === "in") return players.filter((p) => isAvailable(p));
    if (filter === "out") {
      return players.filter((p) => {
        const st = playerStatus(p);
        return st.out || st.inj;
      });
    }
    if (filter === "GK") return players.filter((p) => String(p.Position || "").toUpperCase() === "GK");
    if (filter === "DEF") return players.filter((p) => DEF.has(String(p.Position || "").toUpperCase()));
    if (filter === "MID") return players.filter((p) => MID.has(String(p.Position || "").toUpperCase()));
    if (filter === "ATT") return players.filter((p) => ATT.has(String(p.Position || "").toUpperCase()));
    return players;
  }

  function renderCompliance() {
    const c = analyseSquadComposition(players, clubNation);
    const extra = [];
    if (designationsState) {
      const star = starComplianceRow(designationsState);
      const ooo = oooComplianceRow(designationsState);
      const ff = fanFavouriteComplianceRow(designationsState);
      const starParts = String(star.count || "").split("/").map((s) => s.trim());
      extra.push(
        {
          label: "Stars",
          count: starParts[0] || "0",
          need: starParts[1] || String(designationsState.star_cap ?? "—"),
          ok: star.ok !== false,
        },
        {
          label: "OooO",
          count: ooo.count ? "1" : "0",
          need: "1",
          ok: true,
        },
        {
          label: "FF",
          count: ff.count ? "1" : "0",
          need: "1",
          ok: true,
        }
      );
    }
    const allRows = [
      ...c.rows.map((r) => ({
        label: r.label,
        count: r.count,
        need: r.need.replace(/[≥≤]/, ""),
        ok: r.ok,
      })),
      ...extra,
    ];
    const failCount = allRows.filter((r) => !r.ok).length;
    complianceEl.hidden = squadTab !== "compliance";
    complianceEl.className = `sq-compliance ${failCount ? "is-warn" : "is-ok"}`;
    complianceEl.innerHTML = `
      <div class="sq-comp-head">
        <strong>Squad compliance</strong>
        <span>${failCount ? `${failCount} short` : "All rules met"}</span>
      </div>
      <div class="sq-comp-grid">
        ${allRows
          .map(
            (r) =>
              `<div class="sq-comp-cell ${r.ok ? "ok" : "fail"}">` +
              `<span class="sq-comp-mark">${r.ok ? "✓" : "✗"}</span>` +
              `<span class="sq-comp-label">${escapeHtml(r.label)}</span>` +
              `<span class="sq-comp-count">${escapeHtml(String(r.count))}<em>/${escapeHtml(
                String(r.need)
              )}</em></span>` +
              `</div>`
          )
          .join("")}
      </div>
    `;
  }

  function roleBadgesHtml(p) {
    const pid = p.Konami_ID;
    const role = designationForPlayer(designationsState, pid);
    let html = "";
    if (role === DESIGNATION_OOO) html += designationRoleBadge(DESIGNATION_OOO);
    else if (role === DESIGNATION_FF) html += designationRoleBadge(DESIGNATION_FF);
    else if (
      playerEligibleStar(p, Number(designationsState?.star_min_rating ?? 79))
    ) {
      html += designationRoleBadge(DESIGNATION_STAR);
    }
    html += signingSellLockBadgeHtml(p, seasonLabel);
    return html;
  }

  function fitnessHtml(p) {
    const id = String(p.Konami_ID);
    const { inj } = playerStatus(p);
    const row = fitnessByPlayer.get(id);
    const level = Math.max(1, Math.min(5, Number(row?.level) || 1));
    let label = MATCH_FITNESS_LABELS[level] || MATCH_FITNESS_LABELS[1];
    let short = label;
    if (inj?.kind === "injured") {
      label = "Injured";
      short = "Out";
    } else if (inj?.kind === "recovery") {
      label = "Regaining fitness";
      short = "Rec";
    } else {
      short =
        { 1: "Fit", 2: "Ready", 3: "Load", 4: "Concern", 5: "Risk" }[level] ||
        "Fit";
    }
    const pips = [1, 2, 3, 4, 5]
      .map(
        (n) =>
          `<span class="sq-fit-pip sq-fit-pip-${n}${n === level ? " is-on" : ""}"></span>`
      )
      .join("");
    return (
      `<div class="sq-fit sq-fit-l${level}" title="${escapeHtml(label)} (level ${level}/5)">` +
      `<div class="sq-fit-meter" aria-hidden="true">${pips}</div>` +
      `<span class="sq-fit-label">${escapeHtml(short)}</span>` +
      `</div>`
    );
  }

  function ratingHtml(p) {
    return `<span class="sq-rating">${escapeHtml(String(p.Rating ?? "—"))}</span>`;
  }

  function statusHtml(p) {
    if (!transferState) return `<span class="sq-status-pill">—</span>`;
    const row = resolvePlayerTransferStatus({
      konamiId: p.Konami_ID,
      contractedTeam: p.Contracted_Team || club,
      viewerClubShort: club,
      state: transferState,
      seasonSigned: p.Season_Signed,
      contractSeasonsRemaining: p.contract_seasons_remaining,
      contractEndWindow: p.contract_end_window,
      contractJoinSecondHalf: p.contract_join_second_half === true,
    });
    return `<div class="sq-status-wrap">${formatSquadStatusHtml(row)}</div>`;
  }

  function contractHtml(p) {
    const ff = designationForPlayer(designationsState, p.Konami_ID) === DESIGNATION_FF;
    return `<div class="sq-contract">${formatSquadContractCell(p, {
      fanFavourite: ff,
    })}</div>`;
  }

  function detailHtml(p) {
    const { sus, inj } = playerStatus(p);
    if (!sus && !inj) {
      return `<div class="sq-detail"><p class="empty">Available — no suspension or injury.</p></div>`;
    }
    const blocks = [];
    if (sus) {
      const chips = (sus.matches || [])
        .map((m) => `<span class="sq-chip sq-chip-susp">${escapeHtml(m)}</span>`)
        .join("");
      blocks.push(
        `<div class="sq-detail-block">` +
          `<div class="sq-detail-kicker">${escapeHtml(sus.badge)}</div>` +
          `<div>${escapeHtml(sus.detail)}</div>` +
          (chips
            ? `<div class="sq-chips"><span class="sq-chips-label">Unavailable</span>${chips}</div>`
            : "") +
          `</div>`
      );
    }
    if (inj) {
      const outChips = (inj.rawMatches || [])
        .filter((m) => m.phase === "out" || !m.phase)
        .map((m) => `<span class="sq-chip sq-chip-out">${escapeHtml(m.label)}</span>`)
        .join("");
      const recChips = (inj.rawMatches || [])
        .filter((m) => m.phase === "recovery")
        .map((m) => `<span class="sq-chip sq-chip-rec">${escapeHtml(m.label)}</span>`)
        .join("");
      blocks.push(
        `<div class="sq-detail-block">` +
          `<div class="sq-detail-kicker">${escapeHtml(inj.badge)}</div>` +
          `<div>${escapeHtml(inj.detail)}</div>` +
          (outChips
            ? `<div class="sq-chips"><span class="sq-chips-label">Out</span>${outChips}</div>`
            : "") +
          (recChips
            ? `<div class="sq-chips"><span class="sq-chips-label">Light training</span>${recChips}</div>`
            : "") +
          `</div>`
      );
    }
    return `<div class="sq-detail">${blocks.join("")}</div>`;
  }

  function roleMenuItems(p) {
    const html = squadRoleActionOptionsHtml(p, designationsState, clubNation) || "";
    const items = [];
    const re = /<option value="([^"]*)">([^<]*)<\/option>/g;
    let match;
    while ((match = re.exec(html))) {
      items.push({ value: match[1], label: match[2], disabled: false });
    }
    return items;
  }

  function actionItems(p) {
    const lock = playerSellLockReason(p, seasonLabel);
    const listBlocked =
      lock === "signed_this_season" || lock === "final_half" || lock === "legacy";
    const items = [{ value: "details", label: "Details / unavailable", disabled: false }];
    items.push(...roleMenuItems(p));
    if (listBlocked) {
      items.push({ value: "noop:locked", label: "🔒 Listing locked", disabled: true });
    } else {
      items.push(
        { value: "list", label: "Transfer List", disabled: false },
        { value: "list_preview", label: "List for preview", disabled: false },
        { value: "mark_sale", label: "Mark for sale", disabled: false },
        { value: "foreign", label: "Sell to foreign club", disabled: false }
      );
    }
    items.push({ value: "release", label: "Voluntary release", disabled: false });
    return items;
  }

  function closeActionMenu() {
    document.querySelectorAll(".sq-action-menu").forEach((menu) => menu.remove());
    root.querySelectorAll(".sq-action-btn.is-open").forEach((btn) => {
      btn.classList.remove("is-open");
      btn.setAttribute("aria-expanded", "false");
    });
  }

  function placeActionMenu(menu, btn) {
    const rect = btn.getBoundingClientRect();
    const width = Math.max(rect.width, 196);
    let left = rect.right - width;
    if (left < 8) left = 8;
    if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
    menu.style.width = `${width}px`;
    menu.style.left = `${left}px`;
    const menuHeight = menu.offsetHeight || 140;
    const below = rect.bottom + 4;
    const top =
      below + menuHeight > window.innerHeight - 8
        ? Math.max(8, rect.top - menuHeight - 4)
        : below;
    menu.style.top = `${top}px`;
  }

  function openActionMenu(btn, player) {
    closeActionMenu();
    const menu = document.createElement("div");
    menu.className = "sq-action-menu";
    menu.setAttribute("role", "menu");
    menu.dataset.playerId = String(player.Konami_ID);
    menu.innerHTML = actionItems(player)
      .map((item) => {
        const disabled = item.disabled ? " disabled" : "";
        return `<button type="button" class="sq-action-item${
          item.disabled ? " is-disabled" : ""
        }" role="menuitem" data-action="${escapeHtml(item.value)}"${disabled}>${escapeHtml(
          item.label
        )}</button>`;
      })
      .join("");
    document.body.appendChild(menu);
    btn.classList.add("is-open");
    btn.setAttribute("aria-expanded", "true");
    placeActionMenu(menu, btn);
  }

  async function runSquadAction(pid, action) {
    if (!action || action.startsWith("noop:")) return;

    if (action === "details") {
      openDetailId = openDetailId === pid ? null : pid;
      render();
      return;
    }

    if (action.startsWith("role:")) {
      const designation = action.slice("role:".length) || null;
      try {
        setStatus(status, "Saving…");
        const data = await setSquadDesignation(supabase, pid, designation);
        designationsState =
          data?.state ||
          (await loadSquadDesignationsState(supabase, club)) ||
          designationsState;
        setStatus(status, "");
        note(
          designation === DESIGNATION_OOO
            ? "Set as One of our own"
            : designation === DESIGNATION_FF
              ? "Set as Fan Favourite"
              : "Designation cleared"
        );
        renderCompliance();
        render();
      } catch (err) {
        setStatus(status, "");
        note(err?.message || "Could not update designation", true);
      }
      return;
    }

    const labels = {
      list: "Transfer List",
      list_preview: "List for preview",
      mark_sale: "Mark for sale",
      foreign: "Foreign sale",
      release: "Voluntary release",
    };
    note(`${labels[action] || action} — use website Squad for now (app actions next).`);
  }

  function note(msg, isErr = false) {
    setStatus(actionNote, msg, isErr);
    if (msg) {
      window.setTimeout(() => setStatus(actionNote, ""), 3500);
    }
  }

  function posGroup(p) {
    const pos = String(p.Position || "").toUpperCase();
    if (pos === "GK") return "GK";
    if (DEF.has(pos)) return "DEF";
    if (MID.has(pos)) return "MID";
    if (ATT.has(pos)) return "ATT";
    return "OTHER";
  }

  const GROUP_META = {
    GK: { title: "Goalkeepers", order: 0 },
    DEF: { title: "Defenders", order: 1 },
    MID: { title: "Midfielders", order: 2 },
    ATT: { title: "Attackers", order: 3 },
    OTHER: { title: "Other", order: 4 },
  };

  function playerRowHtml(p) {
    const id = String(p.Konami_ID);
    const { sus, inj } = playerStatus(p);
    const badges = [];
    if (isHomeGrownPlayer(p, clubNation)) badges.push("HG");
    if (isUnder21(p)) badges.push("U21");
    if (sus) badges.push(sus.badge);
    if (inj) badges.push(inj.badge);
    const availText = sus
      ? "Suspended"
      : inj?.kind === "injured"
        ? "Injured"
        : inj
          ? "Building fitness"
          : "Available";
    const statusLine = [availText, sus?.detail, inj?.detail].filter(Boolean).join(" · ");
    const open = openDetailId === id;
    const roles = roleBadgesHtml(p);
    return (
      `<li class="sq-row${sus || inj?.kind === "injured" ? " is-out" : ""}" data-id="${escapeHtml(
        id
      )}">` +
      `<div class="sq-row-top">` +
      `<span class="md-pos">${escapeHtml(p.Position || "—")}</span>` +
      `<div class="sq-row-text">` +
      `<div class="sq-name-line">` +
      `<span class="md-name">${escapeHtml(p.Name || "Player")}${
        roles ? `<span class="sq-role-badges">${roles}</span>` : ""
      }</span>` +
      `</div>` +
      `<div class="row-meta">${escapeHtml(p.Nation || "")}${
        p.Age != null ? ` · ${escapeHtml(String(p.Age))}` : ""
      }` +
      (badges.length
        ? ` · ${badges.map((b) => `<span class="sq-badge">${escapeHtml(b)}</span>`).join(" ")}`
        : "") +
      `</div>` +
      (statusLine ? `<div class="sq-status-line">${escapeHtml(statusLine)}</div>` : "") +
      `</div>` +
      `</div>` +
      `<div class="sq-meta-row">` +
      fitnessHtml(p) +
      contractHtml(p) +
      statusHtml(p) +
      ratingHtml(p) +
      `<button type="button" class="sq-action-btn" data-player-id="${escapeHtml(
        id
      )}" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for ${escapeHtml(
        p.Name || "player"
      )}">Action…</button>` +
      `</div>` +
      (open ? detailHtml(p) : "") +
      `</li>`
    );
  }

  function applySquadTab() {
    const playersOn = squadTab === "players";
    root.querySelector("#sqFilters").hidden = !playersOn;
    body.hidden = !playersOn;
    if (!complianceEl.hidden || squadTab === "compliance") {
      complianceEl.hidden = playersOn || !complianceEl.innerHTML;
    }
    root.querySelectorAll("#sqTabs .app-tab").forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.tab === squadTab);
    });
  }

  function render() {
    applySquadTab();
    if (squadTab !== "players") return;
    const rows = visible();
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No players in this filter.</p>`;
      return;
    }

    /** @type {Map<string, object[]>} */
    const groups = new Map();
    for (const p of rows) {
      const g = posGroup(p);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(p);
    }
    const ordered = [...groups.entries()].sort(
      (a, b) => (GROUP_META[a[0]]?.order ?? 9) - (GROUP_META[b[0]]?.order ?? 9)
    );

    // Single-category filters keep a slim header; All / In / Out use full dividers.
    const showDividers =
      filter === "all" || filter === "in" || filter === "out" || ordered.length > 1;

    closeActionMenu();
    body.innerHTML = ordered
      .map(([key, list]) => {
        const meta = GROUP_META[key] || GROUP_META.OTHER;
        const head = showDividers
          ? `<div class="sq-group-head" role="heading" aria-level="2">` +
            `<span>${escapeHtml(meta.title)}</span>` +
            `<em>${list.length}</em>` +
            `</div>`
          : "";
        return (
          `<section class="sq-group" data-group="${escapeHtml(key)}">` +
          head +
          `<ul class="sq-list">${list.map(playerRowHtml).join("")}</ul>` +
          `</section>`
        );
      })
      .join("");
  }

  root.querySelector("#sqTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    squadTab = btn.dataset.tab;
    render();
    applySquadTab();
  });

  root.querySelector("#sqFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pos]");
    if (!btn) return;
    filter = btn.dataset.pos;
    root.querySelectorAll("#sqFilters .mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.pos === filter);
    });
    render();
  });

  body.addEventListener("click", (e) => {
    const btn = e.target.closest(".sq-action-btn");
    if (!btn) return;
    e.stopPropagation();
    const pid = btn.dataset.playerId;
    const player = players.find((p) => String(p.Konami_ID) === String(pid));
    if (!player) return;
    if (btn.classList.contains("is-open")) {
      closeActionMenu();
      return;
    }
    openActionMenu(btn, player);
  });

  const onDocClick = (e) => {
    const item = e.target.closest(".sq-action-item");
    if (item) {
      if (item.disabled || item.classList.contains("is-disabled")) return;
      const menu = item.closest(".sq-action-menu");
      const pid = menu?.dataset.playerId;
      const action = item.dataset.action;
      closeActionMenu();
      void runSquadAction(pid, action);
      return;
    }
    if (!e.target.closest(".sq-action-btn")) closeActionMenu();
  };
  if (document._sqActionDocClick) {
    document.removeEventListener("click", document._sqActionDocClick);
  }
  document._sqActionDocClick = onDocClick;
  document.addEventListener("click", onDocClick);

  const host = root.closest(".screen-host");
  if (host) {
    if (host._sqActionScroll) host.removeEventListener("scroll", host._sqActionScroll);
    host._sqActionScroll = closeActionMenu;
    host.addEventListener("scroll", closeActionMenu, { passive: true });
  }
  if (window._sqActionResize) window.removeEventListener("resize", window._sqActionResize);
  window._sqActionResize = closeActionMenu;
  window.addEventListener("resize", closeActionMenu);

  try {
    const me = await loadMe();
    club = me?.club_short_name || "";
    if (!club) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No club linked.</p>`;
      return;
    }

    const [list, profile, discipline, fitnessPack, desig, xfer] = await Promise.all([
      loadClubSquadPlayers(club),
      loadClubProfile(club),
      loadSquadDiscipline(club),
      loadSquadMatchFitness(club),
      loadSquadDesignationsState(supabase, club),
      loadTransferStatusState(supabase).catch((err) => {
        console.warn("transfer status", err);
        return null;
      }),
      loadContractPhase(supabase),
    ]);
    players = list;
    clubNation = profile?.Nation || "";
    injuriesById = byPlayerMap(discipline.injuries);
    suspensionsById = byPlayerMap(discipline.suspensions);
    fitnessByPlayer = fitnessPack.byPlayer;
    designationsState = desig;
    transferState = xfer;
    seasonLabel =
      xfer?.currentSeasonLabel || getContractPhase().currentLabel || "";

    const clubName = profile?.Club || club;
    if (titleEl) titleEl.textContent = `${clubName} Squad`;

    const outN = players.filter((p) => playerStatus(p).out || playerStatus(p).inj).length;
    const ooo = designationsState?.one_of_our_own_player_id ? " · OooO set" : "";
    const ff = designationsState?.fan_favourite_player_id ? " · FF set" : "";
    sub.textContent = `${players.length} players${
      outN ? ` · ${outN} out / recovering` : ""
    }${ooo}${ff}`;
    setStatus(status, "");
    renderCompliance();
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load squad", true);
  }
}
