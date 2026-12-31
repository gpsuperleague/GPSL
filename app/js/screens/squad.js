import {
  loadMe,
  loadClubSquadPlayers,
  loadClubProfile,
  loadSquadDiscipline,
  loadSquadMatchFitness,
} from "../api.js?v=20261231-sq-market";
import { supabase } from "../supabase.js";
import {
  loadClubPlayPositions,
  playPositionPitchHtml,
  savePlayerPlayPositions,
  extraPlayPositions,
} from "../../../play_positions.js?v=20261230-play-pitch";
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
import {
  loadSquadMarketState,
  squadMarketActionItems,
  runSquadMarketAction,
  listingRemovalNote,
  squadMarketSummary,
} from "../squad_market.js?v=20261231-sq-market";
import { escapeHtml, setStatus, appPlayerNameLinkHtml } from "../util.js?v=20261231-player-link";
import { playstyleIconHtml, playstyleKeyHtml } from "../playstyle_icons.js?v=20261229-ps-key";
import {
  SQUAD_WALK_OPTIONS,
  walkthroughBarHtml,
} from "../walkthroughs.js?v=20261215-app-walk";
import {
  demoDesignationState,
  demoSquadPlayers,
  demoTransferStatusState,
  createWalkDemoState,
  listingRemovalNoteForWalk,
  walkthroughActionOptionsHtml,
  DEMO_LIST_ID,
} from "../../../squad_walkthrough.js?v=20261215-walk-card";
import {
  APP_SQUAD_WALK_KINDS,
  clearAppSquadWalk,
  readAppSquadWalk,
  resumeAppSquadWalkthrough,
  startAppSquadWalkthrough,
} from "../squad_walkthrough.js?v=20261222-app-squad-walk";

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
      ${playstyleKeyHtml()}
      <div class="filter-row" id="sqFilters">
        <button type="button" class="mail-chip is-on" data-pos="all">All</button>
        <button type="button" class="mail-chip" data-pos="in">In</button>
        <button type="button" class="mail-chip" data-pos="out">Out</button>
        <button type="button" class="mail-chip" data-pos="GK">GK</button>
        <button type="button" class="mail-chip" data-pos="DEF">DEF</button>
        <button type="button" class="mail-chip" data-pos="MID">MID</button>
        <button type="button" class="mail-chip" data-pos="ATT">ATT</button>
      </div>
      <div id="sqWalkBadges" class="sq-walk-badges" hidden></div>
      <p class="sq-market-line" id="sqMarketLine" hidden></p>
      <p class="status" id="sqStatus">Loading…</p>
      <p class="status" id="sqActionNote" hidden></p>
      <div id="sqWalkListPanel" class="sq-walk-list" hidden></div>
      <div id="sqBody"></div>
    </section>
  `;

  const status = root.querySelector("#sqStatus");
  const actionNote = root.querySelector("#sqActionNote");
  const body = root.querySelector("#sqBody");
  const titleEl = root.querySelector("#sqTitle");
  const sub = root.querySelector("#sqSub");
  const complianceEl = root.querySelector("#sqCompliance");
  const walkNote = root.querySelector(".app-walk-note");
  if (walkNote) walkNote.textContent = "Runs on this Squad screen. Nothing is saved.";
  root.querySelector("#appSquadWalkSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    if (!club) return;
    beginWalk(choice);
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
  let playPositionsByPlayer = new Map();
  let playPositionsReady = false;
  let seasonLabel = "";
  let walkOn = false;
  let walkKind = "";
  let walkDemo = null;
  let walkPlayers = [];
  let realPlayers = [];
  let realDesignations = null;
  let realTransferState = null;
  let realSeasonLabel = "";
  let marketState = null;
  let realMarketState = null;
  const marketLine = root.querySelector("#sqMarketLine");
  const badgesEl = root.querySelector("#sqWalkBadges");
  const listPanel = root.querySelector("#sqWalkListPanel");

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
    if (
      walkDemo?.saleMarks?.has(String(p.Konami_ID)) ||
      (!walkOn && marketState?.saleMarks?.has(String(p.Konami_ID)))
    ) {
      html += `<span class="sq-badge sq-sell-badge">SELL</span>`;
    }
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
    const note = walkOn
      ? listingRemovalNoteForWalk(p.Konami_ID, walkDemo)
      : listingRemovalNote(marketState, p.Konami_ID);
    return `<div class="sq-status-wrap">${formatSquadStatusHtml(row)}${
      note ? `<span class="squad-status-sub">${escapeHtml(note)}</span>` : ""
    }</div>`;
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

  function walkActionItems(p) {
    const items = [];
    const roleHtml = squadRoleActionOptionsHtml(p, designationsState, clubNation) || "";
    const roleRe = /<option value="([^"]*)">([^<]*)<\/option>/g;
    let roleMatch;
    while ((roleMatch = roleRe.exec(roleHtml))) {
      items.push({ value: roleMatch[1], label: roleMatch[2], disabled: false });
    }
    const html = walkthroughActionOptionsHtml(p, walkDemo) || "";
    const re = /<option value="([^"]*)">([^<]*)<\/option>/g;
    let match;
    while ((match = re.exec(html))) {
      const value = match[1];
      items.push({
        value,
        label: match[2],
        disabled: value.startsWith("noop:"),
      });
    }
    return items;
  }

  function paintMarketLine() {
    if (!marketLine) return;
    if (walkOn || !marketState) {
      marketLine.hidden = true;
      marketLine.textContent = "";
      return;
    }
    marketLine.hidden = false;
    marketLine.textContent = squadMarketSummary(marketState);
  }

  function actionItems(p) {
    if (walkOn) return walkActionItems(p);
    const items = [{ value: "details", label: "Details / unavailable", disabled: false }];
    items.push({
      value: "play-positions",
      label: "Playable Positions",
      disabled: false,
    });
    items.push(...roleMenuItems(p));
    items.push(...squadMarketActionItems(p, marketState));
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
    menu.addEventListener("click", (e) => {
      const item = e.target.closest(".sq-action-item");
      if (!item) return;
      e.preventDefault();
      e.stopPropagation();
      if (item.disabled || item.classList.contains("is-disabled")) return;
      const pid = menu.dataset.playerId;
      const action = item.dataset.action;
      closeActionMenu();
      void runSquadAction(pid, action);
    });
  }

  function paintWalkBadges() {
    if (!badgesEl) return;
    if (!walkOn || !walkDemo) {
      badgesEl.hidden = true;
      badgesEl.innerHTML = "";
      return;
    }
    const bits = [];
    if (walkKind === "preview") {
      bits.push(`<p id="sqWalkWindowNote" class="sq-walk-badge">Transfer window is closed. List for preview is on players who can be sold in the next window.</p>`);
    }
    if (walkKind === "foreign") {
      bits.push(`<p id="sqWalkForeignBadge" class="sq-walk-badge">${walkDemo.foreignSlots ?? 4} foreign-sale slots left</p>`);
    }
    if (walkKind === "newowner") {
      bits.push(`<p id="sqWalkNewOwnerBadge" class="sq-walk-badge">${walkDemo.newOwnerSlots ?? 2} first-season slots left · max 3</p>`);
    }
    if (walkKind === "release") {
      bits.push(`<p id="sqWalkReleaseBadge" class="sq-walk-badge">Voluntary release · unlimited · pay wage × seasons left</p>`);
    }
    badgesEl.hidden = !bits.length;
    badgesEl.innerHTML = bits.join("");
  }

  function closeWalkListPanel() {
    if (!listPanel) return;
    listPanel.hidden = true;
    listPanel.innerHTML = "";
  }

  function openWalkListPanel(preview) {
    const player = walkPlayers.find((p) => String(p.Konami_ID) === DEMO_LIST_ID);
    if (!player || !listPanel) return;
    const mv = Number(player.market_value) || 0;
    if (walkDemo) walkDemo.lastReserve = mv;
    listPanel.hidden = false;
    listPanel.innerHTML = `
      <strong>${preview ? "List for preview" : "Transfer List"} · ${escapeHtml(player.Name || "E. Squad")}</strong>
      <p>Market value ₿ ${mv.toLocaleString("en-GB")}. Reserve is set to market value on this demo.</p>
      <button type="button" class="sq-walk-btn is-main" id="sqWalkConfirmList">Confirm Listing</button>`;
    listPanel.querySelector("#sqWalkConfirmList")?.addEventListener("click", () => {
      applyWalkAction(preview ? "confirm_list_preview" : "confirm_list", DEMO_LIST_ID);
    });
  }

  function syncWalkStore() {
    if (!walkOn || !walkDemo) return;
    const stored = readAppSquadWalk() || {};
    try {
      sessionStorage.setItem(
        "gpslAppSquadWalk",
        JSON.stringify({
          ...stored,
          kind: walkKind,
          listed: walkDemo.listedIds.has(DEMO_LIST_ID),
          pending: walkDemo.pendingWindowIds.has(DEMO_LIST_ID),
          sale: walkDemo.saleMarks.has(DEMO_LIST_ID),
          removed: [...walkDemo.removedIds],
          foreignSlots: walkDemo.foreignSlots,
          newOwnerSlots: walkDemo.newOwnerSlots,
          ooo: designationsState?.one_of_our_own_player_id || null,
          ff: designationsState?.fan_favourite_player_id || null,
          unlisted: walkKind === "unlist" && !walkDemo.listedIds.has("91000006"),
        })
      );
    } catch {
      /* ignore */
    }
  }

  function applyWalkDesignation(playerId, designation) {
    const next = {
      ...(designationsState || demoDesignationState()),
      designations: {},
      one_of_our_own_player_id: null,
      fan_favourite_player_id: null,
    };
    const id = String(playerId || "");
    if (designation === "one_of_our_own" || designation === "fan_favourite") {
      next.designations[id] = designation;
      if (designation === "one_of_our_own") next.one_of_our_own_player_id = id;
      else next.fan_favourite_player_id = id;
    }
    designationsState = next;
    syncWalkStore();
    renderCompliance();
    render();
  }

  function applyWalkAction(action, playerId) {
    if (!walkDemo) return;
    const pid = String(playerId || "");
    if (String(action || "").startsWith("role:")) {
      applyWalkDesignation(pid, String(action).slice(5) || null);
      return;
    }
    if (action === "list" || action === "list_preview") {
      openWalkListPanel(action === "list_preview");
      return;
    }
    if (action === "confirm_list" || action === "confirm_list_preview") {
      if (action === "confirm_list_preview") {
        walkDemo.pendingWindowIds.add(DEMO_LIST_ID);
        walkDemo.listedIds.delete(DEMO_LIST_ID);
      } else {
        walkDemo.listedIds.add(DEMO_LIST_ID);
        walkDemo.pendingWindowIds.delete(DEMO_LIST_ID);
      }
      closeWalkListPanel();
    } else if (action === "unlist" && pid === "91000006") {
      walkDemo.listedIds.delete(pid);
      walkDemo.listingCanRemove.delete(pid);
      walkDemo.listingHasBid.delete(pid);
    } else if (action === "mark_sale" && pid === DEMO_LIST_ID) {
      walkDemo.saleMarks.set(pid, { note: "Demo note — private" });
    } else if (action === "clear_sale_mark" && pid === DEMO_LIST_ID) {
      walkDemo.saleMarks.delete(pid);
    } else if (action === "foreign" && pid) {
      walkDemo.foreignSlots = Math.max(0, (walkDemo.foreignSlots || 1) - 1);
      walkDemo.removedIds.add(pid);
    } else if (action === "new-owner-release" && pid) {
      walkDemo.newOwnerSlots = Math.max(0, (walkDemo.newOwnerSlots || 1) - 1);
      walkDemo.removedIds.add(pid);
    } else if (action === "new-owner-list" && pid) {
      walkDemo.newOwnerSlots = Math.max(0, (walkDemo.newOwnerSlots || 1) - 1);
      walkDemo.listedIds.add(pid);
    } else if (action === "release-contract" && pid) {
      walkDemo.removedIds.add(pid);
    }
    players = walkPlayers.filter((p) => !walkDemo.removedIds.has(String(p.Konami_ID)));
    transferState = demoTransferStatusState(walkDemo);
    if (transferState) transferState.clubShortByKey = new Map([[club, club], ["DEMO", club]]);
    syncWalkStore();
    paintWalkBadges();
    renderCompliance();
    render();
  }

  function showWalkTab(tab) {
    squadTab = tab === "compliance" ? "compliance" : "players";
    render();
    applySquadTab();
    if (squadTab === "compliance") renderCompliance();
  }

  function restoreRealSquad() {
    walkOn = false;
    walkKind = "";
    walkDemo = null;
    walkPlayers = [];
    players = realPlayers;
    designationsState = realDesignations;
    transferState = realTransferState;
    seasonLabel = realSeasonLabel;
    marketState = realMarketState;
    closeWalkListPanel();
    paintWalkBadges();
    paintMarketLine();
  }

  function beginWalk(choice, resume = false) {
    if (!APP_SQUAD_WALK_KINDS.includes(choice)) return;
    walkOn = true;
    walkKind = choice;
    walkDemo = createWalkDemoState(choice);
    const stored = resume ? readAppSquadWalk() : null;
    if (stored?.kind === choice) {
      if (stored.listed) walkDemo.listedIds.add(DEMO_LIST_ID);
      if (stored.pending) walkDemo.pendingWindowIds.add(DEMO_LIST_ID);
      if (stored.sale) walkDemo.saleMarks.set(DEMO_LIST_ID, { note: "Demo note — private" });
      if (stored.unlisted) walkDemo.listedIds.delete("91000006");
      for (const id of stored.removed || []) walkDemo.removedIds.add(String(id));
      if (stored.foreignSlots != null) walkDemo.foreignSlots = stored.foreignSlots;
      if (stored.newOwnerSlots != null) walkDemo.newOwnerSlots = stored.newOwnerSlots;
    }
    walkPlayers = demoSquadPlayers(clubNation).map((p) => ({ ...p, Contracted_Team: club }));
    players = walkPlayers.filter((p) => !walkDemo.removedIds.has(String(p.Konami_ID)));
    designationsState = demoDesignationState();
    if (stored?.ooo) {
      designationsState.one_of_our_own_player_id = stored.ooo;
      designationsState.designations[stored.ooo] = "one_of_our_own";
    }
    if (stored?.ff) {
      designationsState.fan_favourite_player_id = stored.ff;
      designationsState.designations[stored.ff] = "fan_favourite";
    }
    transferState = demoTransferStatusState(walkDemo);
    if (transferState) transferState.clubShortByKey = new Map([[club, club], ["DEMO", club]]);
    seasonLabel = "2026";
    filter = "all";
    if (sub) sub.textContent = "Walkthrough squad — your players are hidden";
    paintWalkBadges();
    paintMarketLine();
    renderCompliance();
    render();
    const walkHandlers = {
      showTab: showWalkTab,
      apply: applyWalkAction,
      paint: () => {
        paintWalkBadges();
        renderCompliance();
      },
      goPage: (page) => go?.(page === "market" ? "transfers" : "squad"),
      onExit: () => go?.("squad"),
    };
    if (resume) resumeAppSquadWalkthrough(walkHandlers);
    else {
      clearAppSquadWalk();
      startAppSquadWalkthrough(choice, { ...walkHandlers, step: 0 });
    }
    syncWalkStore();
  }

  async function runSquadAction(pid, action) {
    if (!action || action.startsWith("noop:")) return;
    if (walkOn) {
      applyWalkAction(action, pid);
      return;
    }

    if (action === "details") {
      openDetailId = openDetailId === pid ? null : pid;
      render();
      return;
    }

    if (action === "play-positions") {
      openPlayPositions(pid);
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

    const player = players.find((p) => String(p.Konami_ID) === String(pid));
    if (!player) return;
    try {
      const handled = await runSquadMarketAction({
        supabase,
        player,
        action,
        state: { ...marketState, club, clubNation, seasonLabel, transferState },
        go,
        onDone: () => reloadLiveSquad(),
      });
      if (!handled) return;
    } catch (err) {
      note(err?.message || "Could not complete that action", true);
    }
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
      `<span class="md-name">${appPlayerNameLinkHtml(id, p.Name || "Player")}${
        roles ? `<span class="sq-role-badges">${roles}</span>` : ""
      }</span>` +
      `</div>` +
      `<div class="row-meta">${escapeHtml(p.Nation || "")}${
        p.Age != null ? ` · ${escapeHtml(String(p.Age))}` : ""
      }${
        p.Playstyle
          ? ` · ${playstyleIconHtml(p.Playstyle)}${escapeHtml(p.Playstyle)}`
          : ""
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

  async function reloadLiveSquad() {
    if (!club || walkOn) return;
    const [list, desig, xfer] = await Promise.all([
      loadClubSquadPlayers(club),
      loadSquadDesignationsState(supabase, club),
      loadTransferStatusState(supabase).catch((err) => {
        console.warn("transfer status", err);
        return transferState;
      }),
    ]);
    players = list;
    realPlayers = list;
    designationsState = desig;
    realDesignations = desig;
    transferState = xfer;
    realTransferState = xfer;
    seasonLabel =
      xfer?.currentSeasonLabel || getContractPhase().currentLabel || seasonLabel;
    realSeasonLabel = seasonLabel;
    marketState = await loadSquadMarketState(supabase, club, list, desig);
    marketState.clubNation = clubNation;
    marketState.seasonLabel = marketState.seasonLabel || seasonLabel;
    marketState.transferState = xfer;
    realMarketState = marketState;
    const outN = players.filter((p) => playerStatus(p).out || playerStatus(p).inj).length;
    const ooo = designationsState?.one_of_our_own_player_id ? " · OooO set" : "";
    const ff = designationsState?.fan_favourite_player_id ? " · FF set" : "";
    if (sub) {
      sub.textContent = `${players.length} players${
        outN ? ` · ${outN} out / recovering` : ""
      }${ooo}${ff}`;
    }
    paintMarketLine();
    renderCompliance();
    render();
  }

  function render() {
    applySquadTab();
    paintMarketLine();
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

  function closePlayPositions() {
    document.querySelectorAll(".play-pitch-pop").forEach((el) => el.remove());
  }

  function openPlayPositions(pid) {
    closePlayPositions();
    const player = players.find((p) => String(p.Konami_ID) === String(pid));
    if (!player) return;
    const wrap = document.createElement("div");
    wrap.innerHTML = playPositionPitchHtml(player, playPositionsByPlayer.get(String(pid)) || [], {
      editable: playPositionsReady && !walkOn,
      ready: playPositionsReady,
    });
    const pop = wrap.firstElementChild;
    document.body.appendChild(pop);
    pop.addEventListener("click", async (e) => {
      if (e.target === pop || e.target.closest("[data-play-close]")) {
        closePlayPositions();
        return;
      }
      const spot = e.target.closest("[data-play-pos]");
      if (!spot || walkOn || !playPositionsReady) return;
      const pos = spot.dataset.playPos;
      const current = extraPlayPositions(playPositionsByPlayer.get(String(pid)) || []);
      const next = current.includes(pos)
        ? current.filter((item) => item !== pos)
        : [...current, pos];
      spot.disabled = true;
      try {
        await savePlayerPlayPositions(supabase, pid, next);
        playPositionsByPlayer.set(String(pid), next);
        openPlayPositions(pid);
      } catch (err) {
        setStatus(status, err?.message || "Could not save positions", true);
        spot.disabled = false;
      }
    });
  }

  body.addEventListener("click", async (e) => {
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
  let lastMenuWidth = window.innerWidth;
  window._sqActionResize = () => {
    if (window.innerWidth === lastMenuWidth) return;
    lastMenuWidth = window.innerWidth;
    closeActionMenu();
  };
  window.addEventListener("resize", window._sqActionResize);

  try {
    const me = await loadMe();
    club = me?.club_short_name || "";
    if (!club) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No club linked.</p>`;
      return;
    }

    const [list, profile, discipline, fitnessPack, desig, xfer, , playPack] = await Promise.all([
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
      loadClubPlayPositions(supabase, club),
    ]);
    playPositionsByPlayer = playPack.byPlayer;
    playPositionsReady = playPack.ready;
    players = list;
    clubNation = profile?.Nation || "";
    injuriesById = byPlayerMap(discipline.injuries);
    suspensionsById = byPlayerMap(discipline.suspensions);
    fitnessByPlayer = fitnessPack.byPlayer;
    designationsState = desig;
    transferState = xfer;
    seasonLabel =
      xfer?.currentSeasonLabel || getContractPhase().currentLabel || "";
    marketState = await loadSquadMarketState(supabase, club, list, desig);
    marketState.clubNation = clubNation;
    marketState.seasonLabel = marketState.seasonLabel || seasonLabel;
    marketState.transferState = xfer;
    realMarketState = marketState;
    paintMarketLine();

    const clubName = profile?.Club || club;
    if (titleEl) titleEl.textContent = `${clubName} Squad`;

    const outN = players.filter((p) => playerStatus(p).out || playerStatus(p).inj).length;
    const ooo = designationsState?.one_of_our_own_player_id ? " · OooO set" : "";
    const ff = designationsState?.fan_favourite_player_id ? " · FF set" : "";
    sub.textContent = `${players.length} players${
      outN ? ` · ${outN} out / recovering` : ""
    }${ooo}${ff}`;
    setStatus(
      status,
      playPositionsReady
        ? ""
        : "Extra positions need the database update before they can be marked."
    );
    realPlayers = list;
    realDesignations = desig;
    realTransferState = xfer;
    realSeasonLabel = seasonLabel;
    renderCompliance();
    render();
    const storedWalk = readAppSquadWalk();
    if (storedWalk?.kind) beginWalk(storedWalk.kind, true);
  } catch (err) {
    setStatus(status, err?.message || "Could not load squad", true);
  }
}
