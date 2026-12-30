/**
 * Matchday squad picker — 23-man squad with drag-and-drop on a virtual pitch.
 */

import {
  DEFAULT_FORMATION_ID,
  FORMATION_LIST,
  getFormation,
  formationLayout,
  buildPitchLayoutPayload,
  resolvePitchLayout,
} from "./matchday_formations.js?v=20260926-catalogue-xy";
import {
  loadGpslFormations,
  listSelectableFormations,
  getSelectableFormation,
  formationPickerGroups,
  formationLabel,
  slotRoleOptions,
  validateOwnerPitchLabels,
  pitchRoleChangeBlockedReason,
  isUsingCatalogueFormations,
  getFormationsCache,
  resolveMatchdayPitchLayout,
  getFormationTemplateLayout,
  finalizeTemplatePositions,
  conformPitchLabels,
  conformPitchLabelsForFormation,
  pairedRoleLabels,
} from "./gpsl_formations.js?v=20261230-wide-roles2";
import {
  pesdbPlayerCardUrl,
  pesdbPlayerUrl,
  gpdbPlayerUrl,
  playerNameLinkHtml,
  playerNameStackedLinkHtml,
  PESDB_FALLBACK_CARD_IMG,
} from "./player_links.js?v=20260918-cards-narrow";
import { analyseMatchdayComposition } from "./squad_rules.js?v=20260925-no-u21-hg-mins";
import {
  bestEmptySlot,
  captureFluidSide,
  cloneFluidSide,
  fluidBlockPayload,
  readFluidBlock,
  syncFluidPlayers,
} from "./matchday_fluid.js?v=20261119-fluid";
import {
  extraPlayPositions,
  normalizePlayPosition,
  playerCanPlay,
} from "./play_positions.js?v=20261230-fit-pos";

export { buildPitchLayoutPayload } from "./matchday_formations.js?v=20260918-cards-narrow";

export const MAX_SQUAD = 23;
export const MAX_PITCH = 11;
export const MAX_BENCH = 12;
export const MAX_RESERVE = 0;

const SLOT_IDS = [
  "GK",
  "LB",
  "CB1",
  "CB2",
  "RB",
  "LMF",
  "CMF",
  "RMF",
  "LWF",
  "CF",
  "RWF",
];

/** Phone lineup list. Same GK → CF order as the Match Day stats table. */
const PITCH_LIST_ORDER = [
  "GK",
  "LB",
  "LWB",
  "CB",
  "RB",
  "RWB",
  "DMF",
  "LMF",
  "CMF",
  "RMF",
  "AMF",
  "LWF",
  "LW",
  "SS",
  "RWF",
  "RW",
  "CF",
];

function applyPitchListOrder(pitchEl) {
  if (!pitchEl) return;
  const ranked = [...pitchEl.querySelectorAll(":scope > .pitch-slot")].map((el) => {
    const label = (el.querySelector(".pitch-slot-label")?.textContent || "")
      .trim()
      .toUpperCase();
    const rank = PITCH_LIST_ORDER.indexOf(label);
    return {
      el,
      rank: rank >= 0 ? rank : PITCH_LIST_ORDER.length,
      left: parseFloat(el.style.left) || 0,
    };
  });
  ranked.sort((a, b) => a.rank - b.rank || a.left - b.left);
  ranked.forEach((row, i) => {
    row.el.style.order = String(i + 1);
  });
}

export const DEFAULT_PITCH_SLOTS = getFormation(DEFAULT_FORMATION_ID).slots;
/** @deprecated use formation presets */
export const PITCH_SLOTS = DEFAULT_PITCH_SLOTS;

function clampPct(n) {
  return Math.min(96, Math.max(4, Number(n) || 0));
}

function emptyPitchMap() {
  return new Map(SLOT_IDS.map((id) => [id, null]));
}

const POSITION_TO_PITCH = {
  GK: ["GK"],
  LB: ["LB"],
  CB: ["CB1", "CB2"],
  RB: ["RB"],
  DMF: ["CMF"],
  LMF: ["LMF"],
  CMF: ["CMF"],
  RMF: ["RMF"],
  AMF: ["CMF"],
  LWF: ["LWF"],
  LW: ["LWF"],
  SS: ["CF"],
  RWF: ["RWF"],
  RW: ["RWF"],
  CF: ["CF"],
};

const FALLBACK_IMG = PESDB_FALLBACK_CARD_IMG;

export function playerCardUrl(konamiId) {
  return pesdbPlayerCardUrl(konamiId);
}

function playerKey(p) {
  return String(p?.Konami_ID ?? p?.player_id ?? "");
}

function clonePlayer(p) {
  return { ...p };
}

function squadCount(state) {
  let n = 0;
  for (const p of state.pitch.values()) if (p) n += 1;
  for (const p of state.bench) if (p) n += 1;
  return n;
}

function findPlayerLocation(state, id) {
  for (const [slotId, p] of state.pitch.entries()) {
    if (p && playerKey(p) === id) return { area: "pitch", slotId };
  }
  for (let i = 0; i < state.bench.length; i++) {
    if (state.bench[i] && playerKey(state.bench[i]) === id) {
      return { area: "bench", index: i };
    }
  }
  const pi = state.pool.findIndex((p) => playerKey(p) === id);
  if (pi >= 0) return { area: "pool", index: pi };
  return null;
}

function removePlayerFromState(state, id) {
  const loc = findPlayerLocation(state, id);
  if (!loc) return null;
  let player = null;
  if (loc.area === "pitch") {
    player = state.pitch.get(loc.slotId);
    state.pitch.set(loc.slotId, null);
  } else if (loc.area === "bench") {
    player = state.bench[loc.index];
    state.bench[loc.index] = null;
  } else if (loc.area === "pool") {
    player = state.pool.splice(loc.index, 1)[0];
  }
  return player;
}

function isInSquad(state, id) {
  const loc = findPlayerLocation(state, id);
  return loc != null && loc.area !== "pool";
}

function isAppMatchdayCopy() {
  return document.body?.hasAttribute("data-gpsl-app-copy");
}

function placePlayer(state, target, player) {
  if (!player || !target) return null;
  const id = playerKey(player);
  const maxSquad = state.maxSquad ?? MAX_SQUAD;
  const fromLoc = findPlayerLocation(state, id);
  if (!fromLoc) return null;

  const sameSlot =
    target.area === fromLoc.area &&
    ((target.area === "pitch" && target.slotId === fromLoc.slotId) ||
      (target.area === "bench" && Number(target.index) === Number(fromLoc.index)) ||
      target.area === "pool");
  if (sameSlot) return null;

  let displaced = null;
  if (target.area === "pitch") {
    displaced = state.pitch.get(target.slotId) || null;
  } else if (target.area === "bench") {
    displaced = state.bench[target.index] || null;
  }

  if (
    !isInSquad(state, id) &&
    target.area !== "pool" &&
    !displaced &&
    squadCount(state) >= maxSquad
  ) {
    return { error: `Squad is full (${maxSquad} players).` };
  }

  removePlayerFromState(state, id);

  if (target.area === "pitch") {
    state.pitch.set(target.slotId, clonePlayer(player));
  } else if (target.area === "bench") {
    state.bench[target.index] = clonePlayer(player);
  } else if (target.area === "pool") {
    state.pool.push(clonePlayer(player));
  }

  if (displaced && playerKey(displaced) !== id) {
    if (fromLoc.area === "pitch") {
      state.pitch.set(fromLoc.slotId, clonePlayer(displaced));
    } else if (fromLoc.area === "bench") {
      state.bench[fromLoc.index] = clonePlayer(displaced);
    } else {
      state.pool.push(clonePlayer(displaced));
    }
  }
  return null;
}

export function buildSlotsPayload(state) {
  const out = [];
  for (const slotId of SLOT_IDS) {
    const p = state.pitch.get(slotId);
    if (p) {
      out.push({
        player_id: playerKey(p),
        slot_kind: "pitch",
        pitch_slot: slotId,
        sort_order: SLOT_IDS.indexOf(slotId),
      });
    }
  }
  state.bench.forEach((p, i) => {
    if (p) {
      out.push({
        player_id: playerKey(p),
        slot_kind: "bench",
        sort_order: i,
      });
    }
  });
  return out;
}

export function getDefaultStarters(savedRows) {
  if (!savedRows?.length) return [];
  return savedRows
    .filter((r) => r.slot_kind === "pitch")
    .map((r) => String(r.player_id));
}

export function getDefaultBenchIds(savedRows) {
  if (!savedRows?.length) return new Set();
  return new Set(
    savedRows
      .filter((r) => r.slot_kind === "bench")
      .map((r) => String(r.player_id))
  );
}

export function getSquadPlayerIds(savedRows) {
  if (!savedRows?.length) return null;
  return new Set(savedRows.map((r) => String(r.player_id)));
}

function buildStateFromSaved(allPlayers, savedRows, maxBench = MAX_BENCH) {
  const byId = new Map(allPlayers.map((p) => [playerKey(p), p]));
  const benchSize = Math.max(1, Number(maxBench) || MAX_BENCH);
  const state = {
    pitch: emptyPitchMap(),
    bench: Array(benchSize).fill(null),
    pool: [],
  };

  const used = new Set();
  for (const row of savedRows || []) {
    const p = byId.get(String(row.player_id));
    if (!p) continue;
    const pid = String(row.player_id);
    if (row.slot_kind === "pitch" && row.pitch_slot) {
      state.pitch.set(row.pitch_slot, clonePlayer(p));
      used.add(pid);
    } else if (row.slot_kind === "bench") {
      const idx = Math.min(Math.max(Number(row.sort_order) || 0, 0), benchSize - 1);
      if (!state.bench[idx]) {
        state.bench[idx] = clonePlayer(p);
        used.add(pid);
      }
    } else if (row.slot_kind === "reserve") {
      const emptyBench = state.bench.findIndex((x) => !x);
      if (emptyBench >= 0) {
        state.bench[emptyBench] = clonePlayer(p);
        used.add(pid);
      }
    }
  }

  for (const p of allPlayers) {
    if (!used.has(playerKey(p))) state.pool.push(clonePlayer(p));
  }

  return state;
}

function autoFillBestXi(allPlayers, maxBench = MAX_BENCH) {
  const benchSize = Math.max(1, Number(maxBench) || MAX_BENCH);
  const state = {
    pitch: emptyPitchMap(),
    bench: Array(benchSize).fill(null),
    pool: [],
  };
  const sorted = [...allPlayers].sort(
    (a, b) => Number(b.Rating || 0) - Number(a.Rating || 0)
  );
  const used = new Set();
  const slotFilled = new Set();

  for (const p of sorted) {
    const pos = String(p.Position || "").toUpperCase();
    const targets = POSITION_TO_PITCH[pos] || [];
    for (const slotId of targets) {
      if (slotFilled.has(slotId)) continue;
      state.pitch.set(slotId, clonePlayer(p));
      slotFilled.add(slotId);
      used.add(playerKey(p));
      break;
    }
    if (slotFilled.size >= MAX_PITCH) break;
  }

  for (const slotId of SLOT_IDS) {
    if (state.pitch.get(slotId)) continue;
    const next = sorted.find((p) => !used.has(playerKey(p)));
    if (!next) break;
    state.pitch.set(slotId, clonePlayer(next));
    used.add(playerKey(next));
  }

  const remaining = sorted.filter((p) => !used.has(playerKey(p)));
  let benchIdx = 0;
  for (const p of remaining) {
    if (benchIdx < benchSize) {
      state.bench[benchIdx++] = clonePlayer(p);
      used.add(playerKey(p));
    }
  }
  for (const p of allPlayers) {
    if (!used.has(playerKey(p))) state.pool.push(clonePlayer(p));
  }
  return state;
}

const MATCH_FITNESS_LABELS = {
  1: "Fully Fit",
  2: "Match Ready",
  3: "Managing Load",
  4: "Fitness Concern",
  5: "Injury Risk",
};

const MATCH_FITNESS_SHORT = {
  1: "Fit",
  2: "Ready",
  3: "Load",
  4: "Concern",
  5: "Risk",
};

function fitnessLevelOf(row) {
  return Math.max(1, Math.min(5, Number(row?.level) || 1));
}

/** Compact meter. Pitch uses a short word so the card stays the same height. */
function renderFitnessChip(row, { pitch = false, compact = false, status = null } = {}) {
  const level = fitnessLevelOf(row);
  const baseLabel = row?.label || MATCH_FITNESS_LABELS[level];
  let label = baseLabel;
  let short = MATCH_FITNESS_SHORT[level];
  if (status === "injured") {
    label = "Injured";
    short = "Out";
  } else if (status === "recovery") {
    label = "Regaining fitness";
    short = "Return";
  }
  const shown = pitch || compact ? short : label;
  const streak = Number(row?.consecutive);
  const streakNote =
    Number.isFinite(streak) && streak > 0 ? ` · streak ${streak}` : "";
  const title = status
    ? `${label} · meter ${baseLabel} (level ${level}/5)${streakNote}`
    : `${baseLabel} (level ${level}/5)${streakNote}`;
  const pips = [1, 2, 3, 4, 5]
    .map(
      (n) =>
        `<span class="md-fit-pip md-fit-pip-${n}${n === level ? " is-on" : ""}" aria-hidden="true"></span>`
    )
    .join("");
  return `<div class="md-fit md-fit-l${level}" title="${escapeText(title)}">
    <span class="md-fit-meter" aria-hidden="true">${pips}</span>
    <span class="md-fit-name">${escapeText(shown)}</span>
  </div>`;
}

function renderPlayerCard(
  player,
  {
    compact = false,
    pitch = false,
    removable = false,
    status = null,
    showGpdbLink = false,
    showPositions = !compact,
    fitness = null,
    playExtras = [],
  } = {}
) {
  const id = playerKey(player);
  const name = player.Name || player.player_name || id;
  const pos = player.Position || player.player_position || "";
  const also = extraPlayPositions(playExtras).filter(
    (item) => item !== normalizePlayPosition(pos)
  );
  const card = document.createElement("div");
  let statusClass = "";
  if (status === "suspended") statusClass = " squad-player-card--suspended";
  else if (status === "injured" || status === "recovery") {
    statusClass = " squad-player-card--injured";
  }
  card.className =
    "squad-player-card" +
    (pitch ? " squad-player-card--pitch" : "") +
    (removable ? " squad-player-card--removable" : "") +
    statusClass;
  if (status === "suspended") card.title = "Suspended";
  else if (status === "injured") card.title = "Injured";
  else if (status === "recovery") card.title = "Gaining match fitness";
  if (fitness) {
    const level = fitnessLevelOf(fitness);
    const base = fitness.label || MATCH_FITNESS_LABELS[level];
    const meter = `${base} (level ${level}/5)`;
    card.title = card.title ? `${card.title} · ${meter}` : meter;
  }
  const locked = isAppMatchdayCopy() && !!status;
  card.draggable = !locked;
  if (locked) {
    card.classList.add("squad-player-card--locked");
    card.title = card.title ? `${card.title} · Unavailable` : "Unavailable for this match";
  }
  card.dataset.playerId = id;
  card.innerHTML = `
    ${
      removable
        ? `<button type="button" class="spc-remove" title="Remove to pool" aria-label="Remove ${name}">✕</button>`
        : ""
    }
    <a href="${pesdbPlayerUrl(id)}" target="_blank" rel="noopener" class="squad-player-card-thumb-link" draggable="false">
      <img src="${playerCardUrl(id)}" alt="" draggable="false" width="80" height="105"
        onerror="this.src='${FALLBACK_IMG}'">
    </a>
    <div class="spc-meta">
      <div class="spc-name">${
        pitch
          ? playerNameStackedLinkHtml(id, name)
          : playerNameLinkHtml(id, name)
      }</div>
      ${fitness ? renderFitnessChip(fitness, { pitch, compact, status }) : ""}
      ${
        showPositions
          ? `<div class="spc-pos">${escapeText(pos)}${
              also.length ? ` <span class="spc-also">${also.map(escapeText).join(" · ")}</span>` : ""
            }${
              showGpdbLink && !compact
                ? ` · <a href="${gpdbPlayerUrl(id)}" class="gpsl-player-link" draggable="false">GPDB</a>`
                : ""
            }</div>`
          : ""
      }
    </div>`;
  const removeBtn = card.querySelector(".spc-remove");
  if (removeBtn) {
    removeBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
    removeBtn.addEventListener("mousedown", (e) => e.stopPropagation());
    removeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  }
  card.addEventListener("dragstart", (e) => {
    if (locked || e.target.closest?.(".spc-remove")) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.setData("text/player-id", id);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("dragging");
  });
  card.querySelectorAll("a").forEach((link) => {
    link.draggable = false;
    link.addEventListener("dragstart", (e) => e.preventDefault());
  });
  card.addEventListener("dragend", () => card.classList.remove("dragging"));
  return card;
}

function resolveDropTarget(el) {
  if (!el) return null;

  const pitchDrop = el.closest(".pitch-slot-drop[data-slot-id]");
  if (pitchDrop) {
    return { area: "pitch", slotId: pitchDrop.dataset.slotId };
  }

  const pitchSlot = el.closest(".pitch-slot[data-slot-id]");
  if (pitchSlot) {
    return { area: "pitch", slotId: pitchSlot.dataset.slotId };
  }

  const benchDrop = el.closest(".bench-slot-drop[data-bench-idx]");
  if (benchDrop) {
    return { area: "bench", index: Number(benchDrop.dataset.benchIdx) };
  }

  const benchSlot = el.closest(".bench-slot");
  if (benchSlot) {
    const nested = benchSlot.querySelector(".bench-slot-drop[data-bench-idx]");
    if (nested) {
      return { area: "bench", index: Number(nested.dataset.benchIdx) };
    }
  }

  if (el.closest("#squadPoolList")) {
    return { area: "pool" };
  }

  return null;
}

function dropTargetFromEvent(e) {
  const direct = resolveDropTarget(e.target);
  if (direct) return direct;

  if (typeof e.clientX === "number" && typeof e.clientY === "number") {
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (under && under !== e.target) {
      return resolveDropTarget(under);
    }
  }

  return null;
}

function dropHighlightEl(el) {
  return (
    el?.closest(".pitch-slot-drop") ||
    el?.closest(".pitch-slot") ||
    el?.closest(".bench-slot-drop") ||
    el?.closest(".bench-slot") ||
    el?.closest("#squadPoolList") ||
    null
  );
}

function wireDragDrop(root, getState, rerender) {
  root.addEventListener("dragover", (e) => {
    const target = dropTargetFromEvent(e);
    if (!target) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const dropEl = dropHighlightEl(
      document.elementFromPoint(e.clientX, e.clientY) || e.target
    );
    dropEl?.classList.add("drag-over");
  });

  root.addEventListener("dragleave", (e) => {
    const dropEl = dropHighlightEl(e.target);
    dropEl?.classList.remove("drag-over");
  });

  root.addEventListener("drop", (e) => {
    const target = dropTargetFromEvent(e);
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    root.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));

    const id =
      e.dataTransfer.getData("text/player-id") ||
      e.dataTransfer.getData("text/plain");
    if (!id) return;
    const state = typeof getState === "function" ? getState() : getState;
    if (!state) return;
    const loc = findPlayerLocation(state, id);
    if (!loc) return;
    let player = null;
    if (loc.area === "pitch") player = state.pitch.get(loc.slotId);
    else if (loc.area === "bench") player = state.bench[loc.index];
    else if (loc.area === "pool") player = state.pool[loc.index];
    if (!player) return;
    if (
      isAppMatchdayCopy() &&
      target.area !== "pool" &&
      root.querySelector(`.squad-player-card--locked[data-player-id="${CSS.escape(id)}"]`)
    ) {
      return;
    }

    const err = placePlayer(state, target, player);
    if (err?.error) {
      alert(err.error);
      return;
    }
    rerender();
  });
}

/**
 * @param {object} opts
 * @param {HTMLElement} opts.root
 * @param {Array} opts.allPlayers
 * @param {Array} opts.savedRows
 * @param {function} opts.onChange
 * @param {function} opts.onSave
 */

function playerSurname(player) {
  const name = String(player?.Name || player?.name || "").trim();
  if (!name) return "";
  const parts = name.split(/\s+/);
  return parts[parts.length - 1];
}

function playableLine(player, extras) {
  const main = normalizePlayPosition(player?.Position || player?.position || "");
  const extra = extraPlayPositions(extras).filter((pos) => pos !== main);
  return [main, ...extra].filter(Boolean).join(" · ") || "—";
}

function wirePitchLabelPicker(pitchEl, slotLabels, getOptionsForSlot, onBeforeChange, onChanged, getFormation) {
  const pitchStage = pitchEl.closest(".pitch-stage") || pitchEl.parentElement;
  let menu = pitchStage?.querySelector("#pitchLabelMenu");
  if (!menu && pitchStage) {
    menu = document.createElement("div");
    menu.id = "pitchLabelMenu";
    menu.className = "pitch-label-menu";
    menu.hidden = true;
    pitchStage.appendChild(menu);
  }
  if (!menu) return { openMenu() {} };

  function updateSlotLabelDom(slotId) {
    const wrap = pitchEl.querySelector(`.pitch-slot[data-slot-id="${slotId}"]`);
    const labelEl = wrap?.querySelector(".pitch-slot-label");
    if (labelEl) labelEl.textContent = slotLabels[slotId] || slotId;
    applyPitchListOrder(pitchEl);
  }

  function closeMenu() {
    menu.hidden = true;
  }

  function openMenu(slotId, anchorEl) {
    menu.innerHTML = "";

    const options =
      typeof getOptionsForSlot === "function"
        ? getOptionsForSlot(slotId)
        : [slotLabels[slotId] || slotId];
    const locked = options.length <= 1;

    const title = document.createElement("div");
    title.className = "pitch-label-menu-title";
    title.textContent = locked
      ? `Role locked — ${slotLabels[slotId] || slotId}`
      : `Change role — ${slotLabels[slotId] || slotId}`;
    menu.appendChild(title);

    if (locked) {
      const note = document.createElement("div");
      note.className = "pitch-label-menu-note";
      note.style.cssText = "font-size:11px;color:#999;margin:0 0 8px;";
      note.textContent = "This slot is locked for the selected formation.";
      menu.appendChild(note);
    }

    const grid = document.createElement("div");
    grid.className = "pitch-label-menu-grid";
    for (const label of options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "pitch-label-option" + (slotLabels[slotId] === label ? " selected" : "");
      btn.textContent = label;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (locked) {
          closeMenu();
          return;
        }
        if (typeof onBeforeChange === "function") {
          const blocked = onBeforeChange(slotId, label);
          if (blocked) {
            alert(blocked);
            return;
          }
        }
        const formation = typeof getFormation === "function" ? getFormation() : null;
        const paired = pairedRoleLabels(formation, slotLabels, slotId, label);
        for (const [id, nextLabel] of Object.entries(paired)) {
          if (!nextLabel || slotLabels[id] === nextLabel) continue;
          slotLabels[id] = nextLabel;
          updateSlotLabelDom(id);
        }
        closeMenu();
        if (typeof onChanged === "function") onChanged(slotId, label);
      });
      grid.appendChild(btn);
    }
    menu.appendChild(grid);

    menu.hidden = false;
    positionMenuNearAnchor(anchorEl);
  }

  function positionMenuNearAnchor(anchorEl) {
    const anchor = anchorEl.getBoundingClientRect();
    const menuW = menu.offsetWidth || 240;
    const menuH = menu.offsetHeight || 280;
    const gap = 6;
    const pad = 8;

    let left = anchor.left + anchor.width / 2 - menuW / 2;
    let top = anchor.bottom + gap;

    if (top + menuH > window.innerHeight - pad) {
      top = anchor.top - menuH - gap;
    }
    if (top < pad) top = pad;

    left = Math.max(pad, Math.min(left, window.innerWidth - menuW - pad));

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  pitchEl.addEventListener("contextmenu", (e) => {
    const wrap = e.target.closest(".pitch-slot[data-slot-id]");
    if (!wrap) return;
    e.preventDefault();
    openMenu(wrap.dataset.slotId, wrap);
  });

  pitchEl.addEventListener("click", (e) => {
    if (e.target.closest(".spc-remove")) return;

    const labelEl = e.target.closest(".pitch-slot-label");
    if (labelEl) {
      e.preventDefault();
      e.stopPropagation();
      const wrap = labelEl.closest(".pitch-slot[data-slot-id]");
      if (!wrap) return;
      openMenu(wrap.dataset.slotId, labelEl);
      return;
    }

    const portrait =
      (document.body.classList.contains("page-matchday") ||
        document.body.classList.contains("page-scouting")) &&
      window.matchMedia("(max-width: 720px)").matches;
    if (portrait) {
      const wrap = e.target.closest(".pitch-slot[data-slot-id]");
      if (!wrap || !pitchEl.contains(wrap)) return;
      if (e.target.closest(".slot-pick-btn")) return;
      e.preventDefault();
      e.stopPropagation();
      wrap.querySelector(".slot-pick-btn--pitch")?.click();
      return;
    }

    const card = e.target.closest(".pitch-slot .squad-player-card");
    if (card) {
      e.stopPropagation();
      const wrap = card.closest(".pitch-slot[data-slot-id]");
      if (!wrap) return;
      openMenu(wrap.dataset.slotId, card);
    }
  });

  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target)) closeMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenu();
  });

  return { openMenu };
}

let slotPickerStylesInjected = false;

function injectSlotPickerStyles() {
  if (slotPickerStylesInjected) return;
  slotPickerStylesInjected = true;
  const css = document.createElement("style");
  css.textContent = `
.slot-pick-btn { cursor: pointer; border: 1px solid #555; background: #222; color: var(--gpsl-accent-hover, #ffcc66);
  font-size: 10px; line-height: 1; padding: 2px 6px; border-radius: 4px; font-weight: bold; }
.slot-pick-btn:hover { background: #333; border-color: var(--gpsl-accent-hover, #ffcc66); }
.slot-pick-btn--pitch { margin-top: 2px; opacity: .85; }
.pitch-slot:hover .slot-pick-btn--pitch { opacity: 1; }
.bench-slot-label .slot-pick-btn { padding: 1px 5px; margin-left: 2px; vertical-align: middle; }
.slot-player-menu { position: fixed; z-index: 1001; width: 340px; max-height: 380px; display: flex; flex-direction: column;
  background: #1e1e1e; border: 1px solid #555; border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.55); color: #ddd; }
.slot-player-menu[hidden] { display: none; }
.slot-player-menu-title { padding: 8px 10px 4px; font-size: 12px; font-weight: bold; color: var(--gpsl-accent-hover, #ffcc66); }
.slot-player-menu-search { margin: 4px 10px 6px; padding: 5px 8px; border-radius: 4px; border: 1px solid #444;
  background: #111; color: #ddd; font-size: 12px; }
.slot-player-menu-list { overflow-y: auto; padding: 0 4px 6px; }
.slot-player-menu-group { font-size: 10px; text-transform: uppercase; letter-spacing: .5px; color: #888; padding: 6px 6px 2px; }
.slot-player-opt { display: flex; width: 100%; gap: 6px; align-items: center; text-align: left; background: none; border: 0;
  color: #ddd; padding: 5px 6px; border-radius: 4px; cursor: pointer; font-size: 12px; }
.slot-player-opt:hover, .slot-player-opt:focus { background: #2c2c2c; outline: none; }
.slot-player-opt .spo-pos { flex: 0 0 34px; font-size: 10px; font-weight: bold; color: #aaa; }
.slot-player-opt.is-match .spo-pos { color: #8fbf6a; }
.slot-player-opt .spo-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.slot-player-opt .spo-rt { flex: 0 0 auto; font-weight: bold; color: var(--gpsl-accent-hover, #ffcc66); }
.slot-player-opt .spo-where { flex: 0 0 auto; font-size: 10px; color: #888; }
.slot-player-opt.is-unavailable { opacity: 0.55; }
.slot-player-opt .spo-status { flex: 0 0 auto; font-size: 10px; font-weight: 700; color: #f88; text-transform: uppercase; }
.slot-player-opt--clear { color: #f99; }
.slot-player-menu-empty { padding: 10px; font-size: 12px; color: #888; }`;
  document.head.appendChild(css);
}

function normalizeSearch(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function escapeText(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** ▾ buttons on slots → searchable list of pool players (and swaps with placed players). */
const PICKER_STATUS_LABEL = {
  suspended: "Suspended",
  injured: "Injured",
  recovery: "Recovering",
};

function wireSlotPlayerPicker({
  root,
  getState,
  rerender,
  slotName,
  slotRole,
  statusFor = null,
  fitnessFor = null,
}) {
  injectSlotPickerStyles();
  let menu = document.querySelector("body > .slot-player-menu");
  if (!menu) {
    menu = document.createElement("div");
    menu.className = "slot-player-menu";
    menu.hidden = true;
    document.body.appendChild(menu);
    document.addEventListener("click", (e) => {
      if (menu.hidden) return;
      if (menu.contains(e.target) || e.target.closest?.(".slot-pick-btn")) return;
      menu.hidden = true;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") menu.hidden = true;
    });
  }

  let currentTarget = null;

  const close = () => {
    menu.hidden = true;
    currentTarget = null;
  };

  const whereLabel = (state, id) => {
    const loc = findPlayerLocation(state, id);
    if (!loc) return "";
    if (loc.area === "pitch") return slotName({ area: "pitch", slotId: loc.slotId });
    if (loc.area === "bench") return slotName({ area: "bench", index: loc.index });
    return "";
  };

  function pick(player) {
    const state = getState();
    if (!state || !currentTarget || !player) return;
    if (isAppMatchdayCopy() && statusFor?.(player)) return;
    const err = placePlayer(state, currentTarget, player);
    if (err?.error) {
      alert(err.error);
      return;
    }
    close();
    rerender();
  }

  function clearSlot() {
    const state = getState();
    if (!state || !currentTarget) return;
    const current =
      currentTarget.area === "pitch"
        ? state.pitch.get(currentTarget.slotId)
        : state.bench[currentTarget.index];
    if (!current) return;
    const removed = removePlayerFromState(state, playerKey(current));
    if (removed) state.pool.unshift(clonePlayer(removed));
    close();
    rerender();
  }

  function renderList(listEl, query) {
    const state = getState();
    if (!state) return;
    const q = normalizeSearch(query).trim();
    const role = String(slotRole(currentTarget) || "").toUpperCase();
    const current =
      currentTarget.area === "pitch"
        ? state.pitch.get(currentTarget.slotId)
        : state.bench[currentTarget.index];
    const currentId = current ? playerKey(current) : null;

    const matchesQ = (p) =>
      !q ||
      normalizeSearch(p.Name || p.player_name).includes(q) ||
      normalizeSearch(p.Position).includes(q);
    const isRoleMatch = (p) => role && String(p.Position || "").toUpperCase() === role;
    const unavailableOf = (p) => (statusFor ? statusFor(p) : null);
    const byFit = (a, b) =>
      Number(!!unavailableOf(a)) - Number(!!unavailableOf(b)) ||
      Number(isRoleMatch(b)) - Number(isRoleMatch(a)) ||
      Number(b.Rating || 0) - Number(a.Rating || 0);

    const pool = state.pool.filter(matchesQ).sort(byFit);
    const placed = [
      ...[...state.pitch.values()].filter(Boolean),
      ...state.bench.filter(Boolean),
    ]
      .filter((p) => playerKey(p) !== currentId && matchesQ(p))
      .sort(byFit);

    const optHtml = (p, where = "") => {
      const st = unavailableOf(p);
      const fit = fitnessFor ? fitnessFor(p) : null;
      const fitHtml = fit
        ? `<span class="spo-fit spo-fit-l${fitnessLevelOf(fit)}" title="${escapeText(
            fit.label || MATCH_FITNESS_LABELS[fitnessLevelOf(fit)]
          )}">${escapeText(MATCH_FITNESS_SHORT[fitnessLevelOf(fit)])}</span>`
        : "";
      return `
      <button type="button" class="slot-player-opt${isRoleMatch(p) ? " is-match" : ""}${st ? " is-unavailable" : ""}" data-pid="${escapeText(playerKey(p))}"${
        isAppMatchdayCopy() && st ? " disabled" : ""
      }>
        <span class="spo-pos">${escapeText(p.Position || "—")}</span>
        <span class="spo-name">${escapeText(p.Name || p.player_name || playerKey(p))}</span>
        ${fitHtml}
        ${st ? `<span class="spo-status">${escapeText(PICKER_STATUS_LABEL[st] || st)}</span>` : ""}
        ${where ? `<span class="spo-where">${escapeText(where)}</span>` : ""}
        <span class="spo-rt">${escapeText(p.Rating ?? "")}</span>
      </button>`;
    };

    let html = "";
    if (current) {
      html += `<button type="button" class="slot-player-opt slot-player-opt--clear" data-clear="1">✕ Empty this slot (${escapeText(current.Name || current.player_name || "")} → pool)</button>`;
    }
    html += `<div class="slot-player-menu-group">Available (${pool.length})</div>`;
    html += pool.length
      ? pool.map((p) => optHtml(p)).join("")
      : `<div class="slot-player-menu-empty">${q ? "No match." : "Everyone is already on the board."}</div>`;
    if (placed.length) {
      html += `<div class="slot-player-menu-group">On the board — swap</div>`;
      html += placed.map((p) => optHtml(p, whereLabel(state, playerKey(p)))).join("");
    }
    listEl.innerHTML = html;
  }

  function open(target, anchorEl) {
    currentTarget = target;
    menu.innerHTML = `
      <div class="slot-player-menu-title">Pick for ${escapeText(slotName(target))}</div>
      <input type="search" class="slot-player-menu-search" placeholder="Search name or position…" autocomplete="off">
      <div class="slot-player-menu-list"></div>`;
    const search = menu.querySelector(".slot-player-menu-search");
    const listEl = menu.querySelector(".slot-player-menu-list");
    renderList(listEl, "");
    search.addEventListener("input", () => renderList(listEl, search.value));
    listEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".slot-player-opt");
      if (!btn) return;
      e.stopPropagation();
      if (btn.dataset.clear) {
        clearSlot();
        return;
      }
      const state = getState();
      const loc = state ? findPlayerLocation(state, btn.dataset.pid) : null;
      if (!loc) return;
      const player =
        loc.area === "pitch"
          ? state.pitch.get(loc.slotId)
          : loc.area === "bench"
            ? state.bench[loc.index]
            : state.pool[loc.index];
      pick(player);
    });

    menu.hidden = false;
    const a = anchorEl.getBoundingClientRect();
    const w = menu.offsetWidth || 340;
    const h = menu.offsetHeight || 380;
    const pad = 8;
    let left = Math.max(pad, Math.min(a.left + a.width / 2 - w / 2, window.innerWidth - w - pad));
    let top = a.bottom + 6;
    if (top + h > window.innerHeight - pad) top = Math.max(pad, a.top - h - 6);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    search.focus();
  }

  root.addEventListener("click", (e) => {
    const btn = e.target.closest?.(".slot-pick-btn");
    if (!btn || !root.contains(btn)) return;
    e.preventDefault();
    const target =
      btn.dataset.pickArea === "pitch"
        ? { area: "pitch", slotId: btn.dataset.pickSlot }
        : { area: "bench", index: Number(btn.dataset.pickIdx) };
    open(target, btn);
  });
  root.addEventListener("dragstart", (e) => {
    if (e.target.closest?.(".slot-pick-btn")) e.preventDefault();
  });
}

function isTemplateFormationId(id) {
  return (
    listSelectableFormations().some((f) => f.id === id) ||
    FORMATION_LIST.some((f) => f.id === id)
  );
}

export function initMatchdaySquadPanel({
  root,
  allPlayers,
  savedRows = [],
  savedPitchLayout = null,
  savedFormations = [],
  maxBench = MAX_BENCH,
  /** First N bench slots labelled Sub; remaining labelled Squad (scouting fillers). */
  benchSubSlots = null,
  maxSquad = null,
  onChange,
  onSave,
  onSaveFormation,
  onLoadFormation,
  onDeleteFormation,
  /** Optional: replace default Auto-fill XI. Receives { allPlayers, maxBench, maxSquad, formationId, labels }. Return state or null. */
  customAutoFill = null,
  autoFillButtonLabel = null,
  /** When true, enforce Match Day composition mins (live strip + save block). GK in XI only — no U21/HG matchday mins. */
  matchdayComposition = false,
  clubNation = null,
  /** @type {Map<string, 'suspended'|'injured'|'recovery'>|null} */
  playerStatusById = null,
  /** When a Map is passed, every card and the pick list shows match fitness. */
  fitnessByPlayerId = null,
  showGpdbLink = false,
  /** When true, every pitch / sub / squad slot gets a ▾ button to pick a player from a list (drag-drop unchanged). */
  slotPicker = false,
  /** Owner-only extra positions. Missing map means only the registered position counts. */
  playPositionsByPlayer = null,
}) {
  /** @type {Map<string, 'suspended'|'injured'|'recovery'>} */
  let statusById = playerStatusById instanceof Map ? playerStatusById : new Map();
  const showFitness = fitnessByPlayerId instanceof Map;
  /** @type {Map<string, { level?: number, label?: string, consecutive?: number }>} */
  let fitnessById = showFitness ? fitnessByPlayerId : new Map();

  const statusFor = (player) => statusById.get(playerKey(player)) || null;
  const fitnessFor = (player) => {
    if (!showFitness) return null;
    return fitnessById.get(playerKey(player)) || { level: 1, label: MATCH_FITNESS_LABELS[1] };
  };
  const benchLimit = Math.max(1, Number(maxBench) || MAX_BENCH);
  const subSlotCount = Math.max(
    0,
    Math.min(
      benchLimit,
      benchSubSlots == null ? benchLimit : Number(benchSubSlots) || benchLimit
    )
  );
  const squadFillerCount = Math.max(0, benchLimit - subSlotCount);
  const effectiveSquadLimit =
    maxSquad != null
      ? Math.max(MAX_PITCH, Number(maxSquad) || MAX_PITCH + benchLimit)
      : MAX_PITCH + benchLimit;

  const resolved = resolveMatchdayPitchLayout(savedPitchLayout);
  let currentFormationId = resolved.formationId;
  let slotPositions = { ...resolved.positions };
  let slotLabels = { ...resolved.labels };
  const loadedFluid = readFluidBlock(savedPitchLayout);
  let fluidOn = !!loadedFluid;
  let activeFluidSide = loadedFluid?.side || "defensive";
  const fluidSides = { defensive: null, attacking: null };
  if (loadedFluid?.other) {
    const hidden = activeFluidSide === "attacking" ? "defensive" : "attacking";
    fluidSides[hidden] = cloneFluidSide(loadedFluid.other);
    fluidSides[hidden].labels = conformPitchLabelsForFormation(
      fluidSides[hidden].formationId,
      fluidSides[hidden].labels
    );
  }
  let state =
    savedRows?.length > 0
      ? buildStateFromSaved(allPlayers, savedRows, benchLimit)
      : {
          pitch: emptyPitchMap(),
          bench: Array(benchLimit).fill(null),
          pool: allPlayers.map(clonePlayer),
        };
  state.maxBench = benchLimit;
  state.maxSquad = effectiveSquadLimit;
  const subsRangeStart = MAX_PITCH + 1;
  const subsRangeEnd = MAX_PITCH + subSlotCount;
  const squadRangeStart = subsRangeEnd + 1;
  const squadRangeEnd = MAX_PITCH + benchLimit;

  const benchHeading =
    squadFillerCount > 0
      ? `Subs (${subsRangeStart}-${subsRangeEnd}) + Squad (${squadRangeStart}-${squadRangeEnd})`
      : `Bench (${benchLimit} subs)`;

  const benchHtml =
    squadFillerCount > 0
      ? `
        <div class="squad-bench-wrap">
          <div class="squad-bench squad-bench--subs">
            <h4>Subs <span class="bench-count">(${subsRangeStart}-${subsRangeEnd})</span></h4>
            <div class="bench-slots bench-slots-grid" id="benchSlotsSubs"></div>
          </div>
          <div class="squad-bench squad-bench--squad">
            <h4>Squad fillers <span class="bench-count">(${squadRangeStart}-${squadRangeEnd})</span></h4>
            <p class="bench-squad-hint">Not matchday substitutes — planning depth only. Drag here or use ✕ to return to the pool.</p>
            <div class="bench-slots bench-slots-grid" id="benchSlotsSquad"></div>
          </div>
        </div>`
      : `
        <div class="squad-bench">
          <h4>${benchHeading}</h4>
          <div class="bench-slots bench-slots-grid" id="benchSlotsSubs"></div>
        </div>`;

  const matchdaySections = matchdayComposition
    ? `
    <section class="md-squad-section" aria-labelledby="mdFormationHeading">
      <h3 id="mdFormationHeading">Formation</h3>
      <div class="formation-section-row">
        <select id="squadFormationSelect" class="formation-select" title="Formation template — marker spacing comes from Admin → Formations catalogue"></select>
        <button type="button" class="button secondary" id="squadApplyTemplateBtn" title="Reset markers and default roles from the selected formation template"${
          isAppMatchdayCopy() ? " hidden" : ""
        }>Apply Formation</button>
        ${
          isAppMatchdayCopy()
            ? ""
            : `<button type="button" class="button secondary" id="mdHowThisLooks">How this looks on the pitch</button>`
        }
      </div>
    </section>
    <section class="md-squad-section" aria-labelledby="mdTacticHeading">
      <h3 id="mdTacticHeading">Tactic</h3>
      <div class="squad-tactic-actions" id="squadTacticActions">
        <button type="button" class="button" id="squadSaveBtn">Save default squad</button>
        <button type="button" class="button secondary" id="squadClearBtn">Clear squad</button>
        <button type="button" class="button secondary" id="squadAutoFillBtn"${
          isAppMatchdayCopy() ? " hidden" : ""
        }>Auto-fill XI</button>
      </div>
      <div class="formation-section-row fluid-row">
        <label class="fluid-toggle" title="Two shapes, same starting 11. The bench stays one list.">
          <input type="checkbox" id="squadFluidToggle" ${fluidOn ? "checked" : ""} />
          Fluid
        </label>
        <div class="fluid-flip" id="squadFluidFlip" ${fluidOn ? "" : "hidden"}>
          <button type="button" class="button secondary" data-fluid-side="defensive">Defensive</button>
          <button type="button" class="button secondary" data-fluid-side="attacking">Attacking</button>
        </div>
      </div>
      <span class="squad-status" id="squadStatusText"></span>
    </section>
    <div class="matchday-comp-strip" id="matchdayCompStrip" aria-live="polite"></div>`
    : `
    <div class="squad-formations-bar">
      <div class="formation-section-row">
        <span class="formation-section-label">Formations</span>
        <select id="squadFormationSelect" class="formation-select" title="Formation template — marker spacing comes from Admin → Formations catalogue"></select>
        <button type="button" class="button secondary" id="squadApplyTemplateBtn" title="Reset markers and default roles from the selected formation template"${
          isAppMatchdayCopy() ? " hidden" : ""
        }>Apply Formation</button>
      </div>
      <div class="formation-section-row fluid-row">
        <label class="fluid-toggle" title="Two shapes, same starting 11. The bench stays one list.">
          <input type="checkbox" id="squadFluidToggle" ${fluidOn ? "checked" : ""} />
          Fluid
        </label>
        <div class="fluid-flip" id="squadFluidFlip" ${fluidOn ? "" : "hidden"}>
          <button type="button" class="button secondary" data-fluid-side="defensive">Defensive</button>
          <button type="button" class="button secondary" data-fluid-side="attacking">Attacking</button>
        </div>
        <span class="fluid-hint">Same players on both. A bench change lands on both. Positions stay separate.</span>
      </div>
    </div>
    <div class="squad-toolbar">
      <button type="button" class="button secondary" id="squadAutoFillBtn"${
        isAppMatchdayCopy() ? " hidden" : ""
      }>Auto-fill XI</button>
      <button type="button" class="button secondary" id="squadClearBtn">Clear squad</button>
      <button type="button" class="button" id="squadSaveBtn">Save default squad</button>
      <span class="squad-status" id="squadStatusText"></span>
    </div>`;

  root.innerHTML = `${matchdaySections}
    <div class="squad-layout">
      <div class="squad-pool">
        <h4>Squad pool</h4>
        <div class="squad-pool-count" id="squadPoolCount"></div>
        <div id="squadPoolList"></div>
      </div>
      <div class="pitch-stage">
        <p class="pitch-fluid-caption" id="squadFluidCaption" hidden></p>
        <div class="football-pitch" id="footballPitch">
          <div class="pitch-center-circle" aria-hidden="true"></div>
        </div>
        ${benchHtml}
      </div>
    </div>`;

  const pitchEl = root.querySelector("#footballPitch");
  const poolList = root.querySelector("#squadPoolList");
  const benchSlotsSubs = root.querySelector("#benchSlotsSubs");
  const benchSlotsSquad = root.querySelector("#benchSlotsSquad");
  const statusText = root.querySelector("#squadStatusText");
  const matchdayCompStrip = root.querySelector("#matchdayCompStrip");
  const formationSelect = root.querySelector("#squadFormationSelect");
  const appLineup = isAppMatchdayCopy();
  let appMoveFrom = null;
  let appPickTarget = null;
  let appLineupNote = "";
  let appLayoutForDisplay = savedPitchLayout;

  if (appLineup) {
    root.classList.add("md-app-lineup-root");
    const stage = root.querySelector(".pitch-stage");
    stage?.insertAdjacentHTML(
      "afterbegin",
      `<p class="md-app-lineup-hint">Tap a player, then another place, to swap. Minus drops a starter to the substitutes, and a substitute back to the squad. The position button changes that role.</p>
      <div class="md-app-pitch" id="mdAppPitch" aria-label="Matchday pitch">
        <div class="md-app-pitch-box md-app-pitch-box-top"></div>
        <div class="md-app-pitch-box md-app-pitch-box-bottom"></div>
        <div class="md-app-pitch-goal md-app-pitch-goal-top"></div>
        <div class="md-app-pitch-goal md-app-pitch-goal-bottom"></div>
        <div class="md-app-pitch-circle"></div>
      </div>
      <p class="md-app-lineup-note" id="mdAppLineupNote" hidden></p>`
    );
    stage?.insertAdjacentHTML(
      "beforeend",
      `<h4 class="md-app-bench-title">Substitutes</h4>
      <div class="md-app-bench" id="mdAppBench"></div>`
    );
    const poolTitle = root.querySelector(".squad-pool h4");
    if (poolTitle) poolTitle.textContent = "Squad";
  }

  function forEachBenchDrop(fn) {
    root.querySelectorAll(".bench-slot-drop").forEach(fn);
  }
  function fillFormationSelect() {
    formationSelect.innerHTML = "";
    for (const { group, formations } of formationPickerGroups()) {
      const og = document.createElement("optgroup");
      og.label = group;
      for (const f of formations) {
        const opt = document.createElement("option");
        opt.value = f.id;
        opt.textContent = formationLabel(f);
        og.appendChild(opt);
      }
      formationSelect.appendChild(og);
    }
    const ids = listSelectableFormations().map((f) => f.id);
    const preferred =
      currentFormationId && currentFormationId !== "custom"
        ? currentFormationId
        : formationSelect.value;
    formationSelect.value = ids.includes(preferred)
      ? preferred
      : ids.includes(currentFormationId)
        ? currentFormationId
        : ids[0] || DEFAULT_FORMATION_ID;
  }

  function applyCataloguePositions({ resetLabels = false, formationId = null } = {}) {
    const fid =
      (formationId && formationId !== "custom" ? formationId : null) ||
      (formationSelect?.value && formationSelect.value !== "custom"
        ? formationSelect.value
        : null) ||
      (currentFormationId && currentFormationId !== "custom"
        ? currentFormationId
        : DEFAULT_FORMATION_ID);
    const template = getFormationTemplateLayout(fid);
    if (!template?.positions) return false;

    const nextPositions = finalizeTemplatePositions(template.positions);
    replaceSlotMap(slotPositions, nextPositions);

    if (resetLabels) {
      replaceSlotMap(slotLabels, { ...template.labels });
    } else {
      for (const [id, label] of Object.entries(template.labels || {})) {
        if (!slotLabels[id]) slotLabels[id] = label;
      }
      const formation = getSelectableFormation(fid);
      replaceSlotMap(slotLabels, conformPitchLabels(formation, slotLabels));
      if (fluidOn) {
        for (const sideName of ["defensive", "attacking"]) {
          const side = fluidSides[sideName];
          if (!side?.labels) continue;
          side.labels = conformPitchLabelsForFormation(side.formationId, side.labels);
        }
      }
    }

    currentFormationId = template.formationId || fid;
    if (formationSelect && isTemplateFormationId(currentFormationId)) {
      formationSelect.value = currentFormationId;
    }
    buildPitchSlotElements();
    rerenderPlayerCards();
    return true;
  }

  function updateFormationRulesStatus() {
    const cache = getFormationsCache();
    const using = isUsingCatalogueFormations();
    const selected = formationSelect.value;
    const f = getSelectableFormation(selected);
    const cf = f?.slots?.find((s) => s.id === "CF");
    const cfHint = cf
      ? `CF slot → ${cf.allowRelabel ? (cf.allowedPositions || []).join("/") : cf.label + " (locked)"}`
      : "";
    if (matchdayComposition) {
      if (!using) {
        statusText.textContent = cache.error
          ? `Formation catalogue unavailable (${cache.error}). Using built-in presets.`
          : "Formation catalogue empty — using built-in presets. Enable formations in Admin → Formations.";
      } else if (/^Catalogue active/.test(statusText.textContent || "")) {
        statusText.textContent = "";
      }
      return;
    }
    if (!using) {
      statusText.textContent = cache.error
        ? `Formation catalogue unavailable (${cache.error}). Using built-in presets.`
        : "Formation catalogue empty — using built-in presets. Enable formations in Admin → Formations.";
      return;
    }
    statusText.textContent = `Catalogue active · ${selected} marker positions from Admin Formations${cfHint ? ` · ${cfHint}` : ""}`;
  }

  fillFormationSelect();
  updateFormationRulesStatus();

  // Catalogue often loads after first paint — refresh marker x/y from Admin when ready.
  void loadGpslFormations({ force: true }).then(() => {
    fillFormationSelect();
    applyCataloguePositions({ resetLabels: false });
    updateFormationRulesStatus();
  });

  formationSelect.addEventListener("change", () => {
    // Switching tactic in the dropdown immediately uses that template's spacing.
    // Fluid: this only restyles the shape on screen. The other shape is left as saved.
    if (isAppMatchdayCopy()) {
      applyFormation(formationSelect.value);
      appLayoutForDisplay = formationLayout(formationSelect.value);
    } else applyCataloguePositions({ resetLabels: true });
    updateFormationRulesStatus();
  });

  function hiddenFluidName() {
    return activeFluidSide === "attacking" ? "defensive" : "attacking";
  }

  function chosenFormationId() {
    if (formationSelect?.value && formationSelect.value !== "custom") {
      return formationSelect.value;
    }
    if (currentFormationId && currentFormationId !== "custom") return currentFormationId;
    return formationSelect?.value || DEFAULT_FORMATION_ID;
  }

  function loadFluidFromLayout(layout) {
    const loaded = readFluidBlock(layout);
    fluidSides.defensive = null;
    fluidSides.attacking = null;
    if (!loaded) {
      fluidOn = false;
      activeFluidSide = "defensive";
      return;
    }
    fluidOn = true;
    activeFluidSide = loaded.side;
    const hidden = activeFluidSide === "attacking" ? "defensive" : "attacking";
    fluidSides[hidden] = cloneFluidSide(loaded.other);
    fluidSides[hidden].labels = conformPitchLabelsForFormation(
      fluidSides[hidden].formationId,
      fluidSides[hidden].labels
    );
  }

  function syncInactiveFluid() {
    if (!fluidOn) return;
    const hidden = fluidSides[hiddenFluidName()];
    if (!hidden) return;
    const onPitch = [];
    for (const player of state.pitch.values()) if (player) onPitch.push(player);
    hidden.players = syncFluidPlayers(hidden.players, onPitch, hidden.labels);
  }

  function updateFluidChrome() {
    const flip = root.querySelector("#squadFluidFlip");
    const caption = root.querySelector("#squadFluidCaption");
    const toggle = root.querySelector("#squadFluidToggle");
    if (toggle) toggle.checked = fluidOn;
    if (flip) flip.hidden = !fluidOn;
    if (caption) {
      caption.hidden = !fluidOn;
      caption.textContent =
        activeFluidSide === "attacking" ? "Attacking shape" : "Defensive shape";
    }
    root.querySelectorAll("[data-fluid-side]").forEach((btn) => {
      btn.classList.toggle("is-on", fluidOn && btn.dataset.fluidSide === activeFluidSide);
    });
  }

  function applyFluidSide(side) {
    if (!side) return;
    currentFormationId = side.formationId || currentFormationId;
    replaceSlotMap(slotPositions, side.positions || {});
    replaceSlotMap(slotLabels, side.labels || {});
    const byId = new Map();
    for (const player of state.pitch.values()) {
      if (!player) continue;
      byId.set(String(player.Konami_ID ?? player.player_id ?? ""), player);
    }
    for (const slotId of SLOT_IDS) state.pitch.set(slotId, null);
    for (const slotId of SLOT_IDS) {
      const pid = side.players?.[slotId] ? String(side.players[slotId]) : "";
      const player = pid ? byId.get(pid) : null;
      if (!player) continue;
      state.pitch.set(slotId, player);
      byId.delete(pid);
    }
    for (const player of byId.values()) {
      const occupied = new Set(
        [...state.pitch.entries()].filter(([, value]) => value).map(([slotId]) => slotId)
      );
      const slot = bestEmptySlot(player, slotLabels, occupied);
      if (slot) state.pitch.set(slot, player);
    }
    if (formationSelect && isTemplateFormationId(currentFormationId)) {
      formationSelect.value = currentFormationId;
    }
    buildPitchSlotElements();
  }

  function currentLayoutPayload() {
    syncInactiveFluid();
    const layout = buildPitchLayoutPayload(
      slotPositions,
      slotLabels,
      chosenFormationId()
    );
    if (!fluidOn) return layout;
    const hidden = fluidSides[hiddenFluidName()];
    if (hidden) layout.fluid = fluidBlockPayload(activeFluidSide, hidden);
    return layout;
  }

  root.querySelector("#squadFluidToggle")?.addEventListener("change", (e) => {
    if (e.target.checked) {
      const snap = captureFluidSide(
        chosenFormationId(),
        slotPositions,
        slotLabels,
        state.pitch
      );
      fluidSides.defensive = snap;
      fluidSides.attacking = cloneFluidSide(snap);
      fluidOn = true;
      activeFluidSide = "defensive";
    } else {
      fluidOn = false;
    }
    updateFluidChrome();
    rerender();
    if (typeof onChange === "function") onChange(buildSlotsPayload(state), state);
  });

  root.querySelector("#squadFluidFlip")?.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-fluid-side]");
    if (!btn || !fluidOn) return;
    const side = btn.dataset.fluidSide;
    if (side !== "defensive" && side !== "attacking") return;
    if (side === activeFluidSide) return;
    syncInactiveFluid();
    fluidSides[activeFluidSide] = captureFluidSide(
      chosenFormationId(),
      slotPositions,
      slotLabels,
      state.pitch
    );
    activeFluidSide = side;
    applyFluidSide(fluidSides[side]);
    appLayoutForDisplay = buildPitchLayoutPayload(
      slotPositions,
      slotLabels,
      chosenFormationId()
    );
    updateFormationRulesStatus();
    rerender();
    if (typeof onChange === "function") onChange(buildSlotsPayload(state), state);
  });

  function applySlotPositionsToDom() {
    replaceSlotMap(slotPositions, finalizeTemplatePositions(slotPositions));
    for (const slotId of SLOT_IDS) {
      const wrap = pitchEl.querySelector(`.pitch-slot[data-slot-id="${slotId}"]`);
      if (!wrap) continue;
      const pos = slotPositions[slotId];
      if (!pos) continue;
      wrap.style.left = `${pos.x}%`;
      wrap.style.top = `${pos.y}%`;
      const labelEl = wrap.querySelector(".pitch-slot-label");
      if (labelEl) labelEl.textContent = slotLabels[slotId] || slotId;
    }
  }

  function buildPitchSlotElements() {
    replaceSlotMap(slotPositions, finalizeTemplatePositions(slotPositions));
    pitchEl.querySelectorAll(".pitch-slot").forEach((el) => el.remove());
    for (const slotId of SLOT_IDS) {
      const pos = slotPositions[slotId] || { x: 50, y: 50 };
      const wrap = document.createElement("div");
      wrap.className = "pitch-slot";
      wrap.dataset.slotId = slotId;
      wrap.style.left = `${pos.x}%`;
      wrap.style.top = `${pos.y}%`;
      const label = slotLabels[slotId] || slotId;
      wrap.innerHTML = `
        <button type="button" class="pitch-slot-label" title="Click to change role (or right-click slot)">${label}</button>
        <div class="pitch-slot-drop" data-slot-id="${slotId}">
          <span class="pitch-slot-placeholder" aria-hidden="true"></span>
        </div>${
          slotPicker
            ? `<button type="button" class="slot-pick-btn slot-pick-btn--pitch" draggable="false" data-pick-area="pitch" data-pick-slot="${slotId}" title="Pick a player for this position">▾ Pick</button>`
            : ""
        }`;
      pitchEl.appendChild(wrap);
    }
    applyPitchListOrder(pitchEl);
  }

  /**
   * Role rules must follow the formation chosen in the dropdown when possible.
   * Saved layouts often store formation_id "custom", which must NOT fall through
   * to an unrestricted hardcoded preset.
   */
  function formationForRoleRules() {
    const selected = String(formationSelect?.value || "").trim();
    if (selected && selected !== "custom") {
      const fromSelect = getSelectableFormation(selected);
      if (fromSelect) return fromSelect;
    }
    const current = String(currentFormationId || "").trim();
    if (current && current !== "custom") {
      const fromCurrent = getSelectableFormation(current);
      if (fromCurrent) return fromCurrent;
    }
    return getSelectableFormation(DEFAULT_FORMATION_ID);
  }

  function roleOptionsForSlot(slotId) {
    return slotRoleOptions(
      formationForRoleRules(),
      slotId,
      slotLabels[slotId] || slotId
    );
  }

  function guardFormationRules() {
    const formation = formationForRoleRules();
    const result = validateOwnerPitchLabels(formation, slotLabels);
    if (!result.ok) {
      alert(
        `Cannot save — formation rules failed:\n\n${result.errors.join("\n")}`
      );
      statusText.textContent = result.message;
      return false;
    }
    if (fluidOn) {
      const hidden = fluidSides[hiddenFluidName()];
      if (hidden?.labels) {
        const otherFormation =
          getSelectableFormation(hidden.formationId) || formation;
        const other = validateOwnerPitchLabels(otherFormation, hidden.labels);
        if (!other.ok) {
          const which = hiddenFluidName() === "attacking" ? "Attacking" : "Defensive";
          alert(
            `Cannot save — ${which} shape failed:\n\n${other.errors.join("\n")}`
          );
          statusText.textContent = other.message;
          return false;
        }
      }
    }
    return true;
  }

  function replaceSlotMap(target, next) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, next);
  }

  function applyLayoutFromResolved(resolved) {
    currentFormationId = resolved.formationId;
    replaceSlotMap(slotPositions, resolved.positions);
    replaceSlotMap(slotLabels, resolved.labels);
    formationSelect.value = isTemplateFormationId(currentFormationId)
      ? currentFormationId
      : DEFAULT_FORMATION_ID;
    buildPitchSlotElements();
    rerenderPlayerCards();
  }

  function applyFormation(formationId) {
    const applied = applyCataloguePositions({
      resetLabels: true,
      formationId,
    });
    if (applied) {
      updateFormationRulesStatus();
      return;
    }
    const base = formationLayout(formationId);
    currentFormationId = base.formationId;
    replaceSlotMap(slotPositions, finalizeTemplatePositions(base.positions));
    replaceSlotMap(slotLabels, base.labels);
    formationSelect.value = currentFormationId;
    buildPitchSlotElements();
    rerenderPlayerCards();
    updateFormationRulesStatus();
  }

  buildPitchSlotElements();

  for (let i = 0; i < benchLimit; i++) {
    const wrap = document.createElement("div");
    const isSub = i < subSlotCount;
    wrap.className = isSub ? "bench-slot bench-slot--sub" : "bench-slot bench-slot--squad";
    const label = isSub ? `Sub ${i + 1}` : `Squad ${i + 1}`;
    wrap.innerHTML = `
      <div class="bench-slot-label">${label}${
        slotPicker
          ? ` <button type="button" class="slot-pick-btn" draggable="false" data-pick-area="bench" data-pick-idx="${i}" title="Pick a player for ${label}">▾</button>`
          : ""
      }</div>
      <div class="bench-slot-drop" data-bench-idx="${i}"></div>`;
    const parent = isSub ? benchSlotsSubs : benchSlotsSquad || benchSlotsSubs;
    parent?.appendChild(wrap);
  }


  function updateStatus() {
    const pitchN = [...state.pitch.values()].filter(Boolean).length;
    const subN = state.bench.slice(0, subSlotCount).filter(Boolean).length;
    const fillerN =
      squadFillerCount > 0
        ? state.bench.slice(subSlotCount).filter(Boolean).length
        : 0;
    const total = squadCount(state);
    if (!matchdayComposition) {
      statusText.textContent =
        squadFillerCount > 0
          ? `Squad: ${total}/${effectiveSquadLimit} · Pitch ${pitchN}/${MAX_PITCH} · Subs ${subN}/${subSlotCount} · Squad ${fillerN}/${squadFillerCount}`
          : `Squad: ${total}/${effectiveSquadLimit} · Pitch ${pitchN}/${MAX_PITCH} · Bench ${subN}/${benchLimit}`;
    }
    root.querySelector("#squadPoolCount").textContent = `${state.pool.length} players available`;
    updateMatchdayCompositionStrip();
    onChange?.(buildSlotsPayload(state), state);
  }

  /** 12 subs, or every available non-starter when the club cannot name 12 fit players. */
  function requiredSubsCount() {
    const available = allPlayers.filter((p) => !statusFor(p)).length;
    return Math.max(0, Math.min(MAX_BENCH, benchLimit, available - MAX_PITCH));
  }

  function updateMatchdayCompositionStrip() {
    if (!matchdayComposition || !matchdayCompStrip) return;
    const pitchPlayers = [...state.pitch.values()].filter(Boolean);
    const benchPlayers = state.bench.filter(Boolean);
    const c = analyseMatchdayComposition(pitchPlayers, benchPlayers, clubNation);
    const chip = (label, value, min, ok) =>
      `<span class="matchday-comp-chip ${ok ? "ok" : "short"}" title="${label}: ${value} / ${min}">${label} <b>${value}</b><i>/${min}</i></span>`;
    const startersOk = pitchPlayers.length === MAX_PITCH;
    const subsRequired = requiredSubsCount();
    const subsOk = benchPlayers.length >= subsRequired;
    const unavailableN = unavailableSelectedErrors().length;
    let verdict;
    if (!c.ok) {
      verdict = `<span class="matchday-comp-warn">Fix before save</span>`;
    } else if (!startersOk) {
      verdict = `<span class="matchday-comp-warn" title="Check-in is refused until exactly ${MAX_PITCH} starters are saved">Not ready for check-in (${pitchPlayers.length}/${MAX_PITCH} starters)</span>`;
    } else if (!subsOk) {
      verdict = `<span class="matchday-comp-warn" title="Check-in is refused until ${subsRequired} subs are saved on the bench">Not ready for check-in (${benchPlayers.length}/${subsRequired} subs)</span>`;
    } else if (unavailableN) {
      verdict = `<span class="matchday-comp-warn">Remove ${unavailableN} unavailable player${unavailableN === 1 ? "" : "s"}</span>`;
    } else {
      verdict = `<span class="matchday-comp-ok" title="Remember to press Save">Ready for check-in once saved</span>`;
    }
    matchdayCompStrip.innerHTML = `
      <span class="matchday-comp-label">Matchday rules</span>
      ${chip("Starters", pitchPlayers.length, MAX_PITCH, startersOk)}
      ${chip("Subs", benchPlayers.length, subsRequired, subsOk)}
      ${chip("XI GK", c.gkXi ?? c.goalkeepers, c.minGk, c.gkOk)}
      <span class="matchday-comp-chip muted" title="U21 / home-grown minimums apply to your overall club squad only">No U21/HG min on matchday</span>
      ${verdict}`;
  }

  function unavailableSelectedErrors() {
    const errors = [];
    const check = (p, where) => {
      if (!p) return;
      const st = statusFor(p);
      if (st === "suspended") {
        errors.push(`${p.name || "Player"} (${where}) is suspended.`);
      } else if (st === "injured" || st === "recovery") {
        errors.push(
          `${p.name || "Player"} (${where}) is ${st === "recovery" ? "in recovery" : "injured"}.`
        );
      }
    };
    for (const [slotId, p] of state.pitch) {
      if (p) check(p, slotId);
    }
    state.bench.forEach((p, i) => {
      if (p) check(p, `bench ${i + 1}`);
    });
    return errors;
  }

  function matchdayCompositionErrors() {
    if (!matchdayComposition) return [];
    const pitchPlayers = [...state.pitch.values()].filter(Boolean);
    const benchPlayers = state.bench.filter(Boolean);
    return analyseMatchdayComposition(pitchPlayers, benchPlayers, clubNation)
      .errors;
  }

  function cardFitness(player) {
    const row = fitnessFor(player);
    return row ? { fitness: row } : {};
  }

  function appStatusLabel(player) {
    const st = statusFor(player);
    if (st === "suspended") return "Suspended";
    if (st === "injured") return "Injured";
    if (st === "recovery") return "Recovering";
    return "";
  }

  function appPlayerAt(target) {
    if (!target) return null;
    if (target.area === "pitch") return state.pitch.get(target.slotId) || null;
    return state.bench[target.index] || null;
  }

  function renderAppLineup() {
    if (!appLineup) return;
    const pitch = root.querySelector("#mdAppPitch");
    const benchHost = root.querySelector("#mdAppBench");
    const note = root.querySelector("#mdAppLineupNote");
    if (!pitch || !benchHost || !poolList) return;
    if (appMoveFrom && !appPlayerAt(appMoveFrom)) appMoveFrom = null;
    pitch.querySelectorAll(".md-app-slot").forEach((el) => el.remove());
    const displayPositions = resolvePitchLayout(
      appLayoutForDisplay ||
        buildPitchLayoutPayload(slotPositions, slotLabels, chosenFormationId()),
      chosenFormationId()
    ).positions;
    for (const slotId of SLOT_IDS) {
      const pos = displayPositions[slotId] || slotPositions[slotId] || { x: 50, y: 50 };
      const label = slotLabels[slotId] || slotId;
      const player = state.pitch.get(slotId);
      const picked =
        appMoveFrom?.area === "pitch" && String(appMoveFrom.slotId) === String(slotId);
      const wrap = document.createElement("div");
      wrap.className = "md-app-slot" + (picked ? " is-picked" : "");
      wrap.style.left = `${pos.x}%`;
      wrap.style.top = `${pos.y}%`;
      wrap.dataset.appKind = "pitch";
      wrap.dataset.slotId = slotId;
      if (!player) {
        wrap.innerHTML =
          `<button type="button" class="md-app-slot-pick" data-app-pick="pitch" data-slot-id="${escapeText(slotId)}">` +
          `<span class="md-app-slot-role" data-role-slot="${escapeText(slotId)}">${escapeText(label)}</span>` +
          `<span class="md-app-slot-empty">+</span></button>`;
      } else {
        const id = playerKey(player);
        const extras =
          playPositionsByPlayer instanceof Map ? playPositionsByPlayer.get(id) || [] : [];
        const outOfPos = !playerCanPlay(player, label, extras);
        const blocked = appStatusLabel(player);
        if (outOfPos) wrap.classList.add("is-oop");
        if (blocked) wrap.classList.add("is-out");
        wrap.dataset.playerId = id;
        wrap.innerHTML =
          `<button type="button" class="md-app-slot-pick" data-app-pick="pitch" data-slot-id="${escapeText(slotId)}" data-player-id="${escapeText(id)}">` +
          `<span class="md-app-slot-role" data-role-slot="${escapeText(slotId)}">${escapeText(label)}</span>` +
          `<span class="md-app-slot-name">${escapeText(playerSurname(player) || player.Name || "Player")}</span>` +
          `<span class="md-app-slot-meta">${
            showFitness ? renderFitnessChip(fitnessFor(player), { pitch: true, status: statusFor(player) }) : ""
          }${outOfPos ? `<span class="md-app-oop">Out</span>` : ""}${
            blocked ? `<span class="md-app-oop">${escapeText(blocked)}</span>` : ""
          }</span></button>` +
          `<button type="button" class="md-app-move" data-app-drop="pitch" data-slot-id="${escapeText(slotId)}" data-player-id="${escapeText(id)}" aria-label="Move ${escapeText(player.Name || "player")} to the substitutes">−</button>`;
      }
      pitch.appendChild(wrap);
    }

    const focusSlotId =
      appPickTarget?.area === "pitch"
        ? appPickTarget.slotId
        : appMoveFrom?.area === "pitch"
          ? appMoveFrom.slotId
          : "";
    const focusSlot = focusSlotId ? slotLabels[focusSlotId] || focusSlotId : "";
    const extrasFor = (player) =>
      playPositionsByPlayer instanceof Map
        ? playPositionsByPlayer.get(playerKey(player)) || []
        : [];
    const benchTitle = root.querySelector(".md-app-bench-title");
    if (benchTitle) {
      benchTitle.textContent = focusSlot
        ? `Substitutes · highlighted can play ${focusSlot}`
        : "Substitutes";
    }

    benchHost.innerHTML = state.bench
      .map((player, i) => {
        const picked = appMoveFrom?.area === "bench" && Number(appMoveFrom.index) === i;
        if (!player) {
          return (
            `<button type="button" class="md-app-bench-row is-empty" data-app-pick="bench" data-bench-idx="${i}">` +
            `<span class="md-app-bench-no">${i + 1}</span><span>Empty substitute</span></button>`
          );
        }
        const id = playerKey(player);
        const blocked = appStatusLabel(player);
        const extras = extrasFor(player);
        const fitForSlot = focusSlot && playerCanPlay(player, focusSlot, extras);
        return (
          `<div class="md-app-bench-row${picked ? " is-picked" : ""}${blocked ? " is-out" : ""}${
            fitForSlot ? " is-fit" : ""
          }">` +
          `<button type="button" class="md-app-bench-pick" data-app-pick="bench" data-bench-idx="${i}" data-player-id="${escapeText(id)}">` +
          `<span class="md-app-bench-no">${i + 1}</span>` +
          `<span class="md-app-pos">${escapeText(playableLine(player, extras))}</span>` +
          `<span class="md-app-bench-name">${escapeText(player.Name || "Player")}</span>` +
          `${showFitness ? renderFitnessChip(fitnessFor(player), { compact: true, status: statusFor(player) }) : ""}` +
          `<span class="md-app-rating">${escapeText(String(player.Rating ?? ""))}</span>` +
          `${blocked ? `<span class="md-app-oop">${escapeText(blocked)}</span>` : ""}` +
          `</button>` +
          `<button type="button" class="md-app-move" data-app-drop="bench" data-bench-idx="${i}" data-player-id="${escapeText(id)}" aria-label="Move ${escapeText(player.Name || "player")} back to the squad">−</button>` +
          `</div>`
        );
      })
      .join("");

    poolList.innerHTML = state.pool
      .map((player) => {
        const id = playerKey(player);
        const blocked = appStatusLabel(player);
        const extras = extrasFor(player);
        const fitForSlot = focusSlot && playerCanPlay(player, focusSlot, extras);
        return (
          `<div class="md-app-bench-row md-app-rest-row${blocked ? " is-out" : ""}${
            fitForSlot ? " is-fit" : ""
          }">` +
          `<div class="md-app-rest-pick">` +
          `<span class="md-app-pos">${escapeText(playableLine(player, extras))}</span>` +
          `<span class="md-app-bench-name">${escapeText(player.Name || "Player")}</span>` +
          `${showFitness ? renderFitnessChip(fitnessFor(player), { compact: true, status: statusFor(player) }) : ""}` +
          `<span class="md-app-rating">${escapeText(String(player.Rating ?? ""))}</span>` +
          `</div>` +
          (blocked
            ? `<span class="md-app-move is-off" title="${escapeText(blocked)}">+</span>`
            : `<button type="button" class="md-app-move md-app-move-add" data-app-add="${escapeText(id)}" aria-label="Add ${escapeText(player.Name || "player")} to the substitutes">+</button>`) +
          `</div>`
        );
      })
      .join("");

    root.querySelectorAll(".md-app-pick-sheet").forEach((el) => el.remove());
    if (appPickTarget) {
      const used = new Set();
      for (const p of state.pitch.values()) if (p) used.add(playerKey(p));
      for (const p of state.bench) if (p) used.add(playerKey(p));
      const current = appPlayerAt(appPickTarget);
      const choices = allPlayers
        .filter((p) => {
          const id = playerKey(p);
          if (statusFor(p)) return false;
          if (current && playerKey(current) === id) return true;
          return !used.has(id);
        })
        .sort((a, b) => {
          if (!focusSlot) return 0;
          const aFit = playerCanPlay(a, focusSlot, extrasFor(a)) ? 0 : 1;
          const bFit = playerCanPlay(b, focusSlot, extrasFor(b)) ? 0 : 1;
          return aFit - bFit;
        });
      const sheet = document.createElement("div");
      sheet.className = "md-app-pick-sheet";
      sheet.innerHTML =
        `<div class="md-app-pick-head"><b>${
          appPickTarget.area === "bench" ? "Choose a substitute" : "Choose a starter"
        }</b><button type="button" class="md-app-pick-close" data-app-pick-close>Close</button></div>` +
        (choices.length
          ? choices
              .map((p) => {
                const extras = extrasFor(p);
                const fit = focusSlot && playerCanPlay(p, focusSlot, extras);
                return (
                  `<button type="button" class="md-app-pick-row${fit ? " is-fit" : ""}" data-app-pick-player="${escapeText(playerKey(p))}">` +
                  `<span>${escapeText(playableLine(p, extras))}</span>` +
                  `<span>${escapeText(p.Name || "Player")}</span>` +
                  `<span>${escapeText(String(p.Rating ?? ""))}</span></button>`
                );
              })
              .join("")
          : `<p class="md-app-lineup-note">No available player left for this place.</p>`);
      root.appendChild(sheet);
    }

    if (note) {
      note.hidden = !appLineupNote;
      note.textContent = appLineupNote;
    }
  }

  function rerenderPlayerCards() {
    if (!appLineup) {
      poolList.innerHTML = "";
      for (const p of state.pool) {
        poolList.appendChild(
          renderPlayerCard(p, {
            status: statusFor(p),
            showGpdbLink,
            playExtras:
              playPositionsByPlayer instanceof Map
                ? playPositionsByPlayer.get(playerKey(p)) || []
                : [],
            ...cardFitness(p),
          })
        );
      }
    }

    for (const slotId of SLOT_IDS) {
      const drop = pitchEl.querySelector(`.pitch-slot-drop[data-slot-id="${slotId}"]`);
      if (!drop) continue;
      const p = state.pitch.get(slotId);
      drop.innerHTML = "";
      if (p) {
        const card = renderPlayerCard(p, {
          compact: true,
          pitch: true,
          removable: true,
          status: statusFor(p),
          showGpdbLink,
          ...cardFitness(p),
        });
        const extras =
          playPositionsByPlayer instanceof Map
            ? playPositionsByPlayer.get(String(p.Konami_ID ?? p.player_id ?? "")) || []
            : [];
        if (!playerCanPlay(p, slotLabels[slotId] || slotId, extras)) {
          card.classList.add("squad-player-card--oop");
          card.title = card.title
            ? `${card.title} · Not marked for ${slotLabels[slotId] || slotId}`
            : `Not marked for ${slotLabels[slotId] || slotId}`;
        }
        card.draggable = !(isAppMatchdayCopy() && statusFor(p));
        drop.appendChild(card);
      } else {
        drop.innerHTML = '<span class="pitch-slot-placeholder"></span>';
      }
    }

    forEachBenchDrop((drop) => {
      const idx = Number(drop.dataset.benchIdx);
      drop.innerHTML = "";
      const p = state.bench[idx];
      if (p) {
        drop.appendChild(
          renderPlayerCard(p, {
            compact: true,
            showPositions: true,
            removable: true,
            status: statusFor(p),
            showGpdbLink,
            playExtras:
              playPositionsByPlayer instanceof Map
                ? playPositionsByPlayer.get(playerKey(p)) || []
                : [],
            ...cardFitness(p),
          })
        );
      }
    });

    if (appLineup) renderAppLineup();
    updateStatus();
  }

  function rerender() {
    syncInactiveFluid();
    updateFluidChrome();
    rerenderPlayerCards();
  }

  wireDragDrop(root, () => state, rerender);
  const labelPicker = wirePitchLabelPicker(
    pitchEl,
    slotLabels,
    roleOptionsForSlot,
    (slotId, label) => pitchRoleChangeBlockedReason(slotLabels, slotId, label),
    () => {
      if (appLineup) rerender();
    },
    formationForRoleRules
  );

  if (appLineup) {
    const noteFull = "The substitutes are full, so this player went back to the squad.";
    root.addEventListener("click", (e) => {
      const roleBtn = e.target.closest?.("[data-role-slot]");
      if (roleBtn && root.contains(roleBtn)) {
        e.preventDefault();
        e.stopPropagation();
        labelPicker?.openMenu(roleBtn.dataset.roleSlot, roleBtn);
        return;
      }
      if (e.target.closest?.("[data-app-pick-close]")) {
        appPickTarget = null;
        rerender();
        return;
      }
      const chosen = e.target.closest?.("[data-app-pick-player]");
      if (chosen && appPickTarget) {
        const player = allPlayers.find((p) => playerKey(p) === String(chosen.dataset.appPickPlayer));
        if (!player || statusFor(player)) return;
        const occupant = appPlayerAt(appPickTarget);
        if (occupant && playerKey(occupant) !== playerKey(player)) {
          removePlayerFromState(state, playerKey(occupant));
          if (appPickTarget.area === "pitch") {
            const empty = state.bench.findIndex((row) => !row);
            if (empty >= 0) state.bench[empty] = clonePlayer(occupant);
            else state.pool.unshift(clonePlayer(occupant));
          } else {
            state.pool.unshift(clonePlayer(occupant));
          }
        }
        const err = placePlayer(state, appPickTarget, player);
        if (err?.error) {
          appLineupNote = err.error;
        } else {
          appLineupNote = "";
        }
        appPickTarget = null;
        appMoveFrom = null;
        rerender();
        return;
      }
      const drop = e.target.closest?.("[data-app-drop]");
      if (drop && root.contains(drop)) {
        e.preventDefault();
        e.stopPropagation();
        const player =
          drop.dataset.appDrop === "pitch"
            ? state.pitch.get(drop.dataset.slotId)
            : state.bench[Number(drop.dataset.benchIdx)];
        if (!player) return;
        if (drop.dataset.appDrop === "bench") {
          removePlayerFromState(state, playerKey(player));
          state.pool.unshift(clonePlayer(player));
          appLineupNote = "";
        } else {
          const empty = state.bench.findIndex((row) => !row);
          if (empty >= 0) {
            placePlayer(state, { area: "bench", index: empty }, player);
            appLineupNote = "";
          } else {
            removePlayerFromState(state, playerKey(player));
            state.pool.unshift(clonePlayer(player));
            appLineupNote = noteFull;
          }
        }
        appMoveFrom = null;
        appPickTarget = null;
        rerender();
        return;
      }
      const add = e.target.closest?.("[data-app-add]");
      if (add && root.contains(add)) {
        const player = allPlayers.find((p) => playerKey(p) === String(add.dataset.appAdd));
        if (!player || statusFor(player)) return;
        const empty = state.bench.findIndex((row) => !row);
        if (empty < 0) {
          appLineupNote = "The substitutes are full.";
          rerender();
          return;
        }
        placePlayer(state, { area: "bench", index: empty }, player);
        appLineupNote = "";
        appMoveFrom = null;
        appPickTarget = null;
        rerender();
        return;
      }
      const pick = e.target.closest?.("[data-app-pick]");
      if (!pick || !root.contains(pick)) return;
      const target =
        pick.dataset.appPick === "pitch"
          ? { area: "pitch", slotId: pick.dataset.slotId }
          : { area: "bench", index: Number(pick.dataset.benchIdx) };
      const occupant = appPlayerAt(target);
      if (appMoveFrom) {
        const same =
          appMoveFrom.area === target.area &&
          (target.area === "pitch"
            ? String(appMoveFrom.slotId) === String(target.slotId)
            : Number(appMoveFrom.index) === Number(target.index));
        if (same) {
          appMoveFrom = null;
          rerender();
          return;
        }
        const moving = appPlayerAt(appMoveFrom);
        if (!moving || statusFor(moving) || (occupant && statusFor(occupant))) {
          appMoveFrom = null;
          rerender();
          return;
        }
        placePlayer(state, target, moving);
        appMoveFrom = null;
        appPickTarget = null;
        appLineupNote = "";
        rerender();
        return;
      }
      if (occupant) {
        if (statusFor(occupant)) return;
        appMoveFrom = target;
        appPickTarget = null;
        rerender();
        return;
      }
      appPickTarget = target;
      appMoveFrom = null;
      rerender();
    });
  }

  if (slotPicker) {
    wireSlotPlayerPicker({
      root,
      getState: () => state,
      rerender,
      slotName: (target) =>
        target.area === "pitch"
          ? slotLabels[target.slotId] || target.slotId
          : target.index < subSlotCount
            ? `Sub ${target.index + 1}`
            : `Squad ${target.index + 1}`,
      slotRole: (target) =>
        target.area === "pitch" ? slotLabels[target.slotId] || target.slotId : null,
      statusFor,
      fitnessFor: showFitness ? fitnessFor : null,
    });
  }

  // Capture phase so ✕ remove runs before pitch role-picker card clicks
  root.addEventListener(
    "click",
    (e) => {
      const btn = e.target.closest?.(".spc-remove");
      if (!btn || !root.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      const card = btn.closest(".squad-player-card");
      const id = card?.dataset.playerId;
      if (!id) return;
      const player = removePlayerFromState(state, id);
      if (!player) return;
      state.pool.unshift(clonePlayer(player));
      rerender();
    },
    true
  );


  root.querySelector("#squadApplyTemplateBtn")?.addEventListener("click", () => {
    const templateId = formationSelect.value;
    const name = formationLabel(getSelectableFormation(templateId)) || templateId;
    if (
      !confirm(
        `Apply formation “${name}”? This resets all pitch marker positions and role labels (players stay put).`
      )
    ) {
      return;
    }
    applyFormation(templateId);
  });



  root.querySelector("#mdHowThisLooks")?.addEventListener("click", () => {
    root.querySelector("#footballPitch")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  root.querySelector("#squadAutoFillBtn")?.addEventListener("click", () => {
    if (typeof customAutoFill === "function") {
      const next = customAutoFill({
        allPlayers,
        maxBench: benchLimit,
        maxSquad: effectiveSquadLimit,
        formationId: currentFormationId,
        labels: { ...slotLabels },
        positions: { ...slotPositions },
        getState: () => state,
      });
      if (next) {
        state = next;
        state.maxBench = benchLimit;
        state.maxSquad = effectiveSquadLimit;
        rerender();
      }
      return;
    }
    state = autoFillBestXi(allPlayers, benchLimit);
    state.maxBench = benchLimit;
    state.maxSquad = effectiveSquadLimit;
    rerender();
  });
  if (autoFillButtonLabel) {
    const afBtn = root.querySelector("#squadAutoFillBtn");
    if (afBtn) afBtn.textContent = autoFillButtonLabel;
  }

  root.querySelector("#squadClearBtn").addEventListener("click", () => {
    if (!confirm("Clear the pitch and bench? Your saved squad only changes if you then press Save.")) return;
    state = {
      pitch: emptyPitchMap(),
      bench: Array(benchLimit).fill(null),
      pool: allPlayers.map(clonePlayer),
      maxBench: benchLimit,
      maxSquad: effectiveSquadLimit,
    };
    rerender();
  });

  function prepareSquadSave() {
    const payload = buildSlotsPayload(state);
    const pitchN = payload.filter((s) => s.slot_kind === "pitch").length;
    if (pitchN < MAX_PITCH) {
      if (
        !confirm(
          matchdayComposition
            ? `Only ${pitchN}/${MAX_PITCH} players on the pitch.\n\nYou can save this as a draft, but check-in will be refused until exactly ${MAX_PITCH} starters are saved. Save anyway?`
            : `Only ${pitchN}/${MAX_PITCH} players on the pitch. Save anyway?`
        )
      ) {
        return null;
      }
    }
    const benchN = payload.filter((s) => s.slot_kind === "bench").length;
    const subsRequired = requiredSubsCount();
    if (matchdayComposition && pitchN >= MAX_PITCH && benchN < subsRequired) {
      if (
        !confirm(
          `Only ${benchN}/${subsRequired} subs on the bench.\n\nYou can save this as a draft, but check-in will be refused until ${subsRequired} subs are saved. Save anyway?`
        )
      ) {
        return null;
      }
    }
    if (!guardFormationRules()) return null;

    const unavailErrors = unavailableSelectedErrors();
    if (unavailErrors.length) {
      alert(
        `Cannot save — remove unavailable players:\n\n${unavailErrors.join("\n")}`
      );
      statusText.textContent = "Injured / suspended players selected";
      return null;
    }

    const compErrors = matchdayCompositionErrors();
    if (compErrors.length) {
      alert(`Cannot save matchday squad:\n\n${compErrors.join("\n")}`);
      statusText.textContent = "Composition rules not met";
      updateMatchdayCompositionStrip();
      return null;
    }

    return {
      payload,
      layout: currentLayoutPayload(),
      pitchN,
      benchN,
      subsRequired,
    };
  }

  root.querySelector("#squadSaveBtn").addEventListener("click", async () => {
    const prepared = prepareSquadSave();
    if (!prepared) return;
    const { payload, layout, pitchN, benchN, subsRequired } = prepared;

    statusText.textContent = "Saving…";
    try {
      await onSave(payload, layout);
      state = buildStateFromSaved(allPlayers, payload, benchLimit);
      state.maxBench = benchLimit;
      state.maxSquad = effectiveSquadLimit;
      statusText.textContent =
        matchdayComposition && pitchN < MAX_PITCH
          ? `Saved ${payload.length} players — not ready for check-in (${pitchN}/${MAX_PITCH} starters).`
          : matchdayComposition && benchN < subsRequired
            ? `Saved ${payload.length} players — not ready for check-in (${benchN}/${subsRequired} subs).`
            : `Saved ${payload.length} players.`;
    } catch (err) {
      statusText.textContent = err?.message || "Save failed";
      alert(err?.message || "Save failed");
    }
  });

  rerender();
  return {
    getState: () => state,
    prepareSave: () => prepareSquadSave(),
    getFormationMeta: () => ({
      formationId: currentFormationId,
      labels: { ...slotLabels },
      positions: { ...slotPositions },
      pitchLayout: currentLayoutPayload(),
    }),
    applyState: (next) => {
      if (!next) return;
      state = next;
      state.maxBench = benchLimit;
      state.maxSquad = effectiveSquadLimit;
      rerender();
    },
    setSavedRows: (rows, layout) => {
      state = buildStateFromSaved(allPlayers, rows, benchLimit);
      state.maxBench = benchLimit;
      state.maxSquad = effectiveSquadLimit;
      loadFluidFromLayout(layout);
      appLayoutForDisplay = layout;
      if (layout != null) {
        applyLayoutFromResolved(resolveMatchdayPitchLayout(layout));
      }
      rerender();
    },
    setPlayerStatuses: (nextMap) => {
      statusById = nextMap instanceof Map ? nextMap : new Map();
      rerenderPlayerCards();
    },
    /** Walkthrough helper: fill XI and bench from players who are not blocked. */
    fillAvailable: (blockedIds) => {
      const blocked = blockedIds instanceof Set ? blockedIds : new Set(blockedIds || []);
      const pool = allPlayers.filter((p) => !blocked.has(playerKey(p)));
      state = autoFillBestXi(pool, benchLimit);
      state.maxBench = benchLimit;
      state.maxSquad = effectiveSquadLimit;
      rerender();
    },
    setPlayerFitness: (nextMap) => {
      if (!showFitness) return;
      fitnessById = nextMap instanceof Map ? nextMap : new Map();
      rerenderPlayerCards();
    },
    reloadFormations: async () => {
      await loadGpslFormations({ force: true });
      fillFormationSelect();
      applyCataloguePositions({ resetLabels: false });
      updateFormationRulesStatus();
    },
    refreshSavedFormations: () => {},
  };
}
