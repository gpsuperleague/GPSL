/**
 * Match Mode (app): next scheduled match, lineup, subs, and squad markers.
 */
import {
  loadMe,
  loadClubSquadPlayers,
  loadMyFixtures,
  loadFixtureMatchdaySquad,
  saveAppMatchdaySquad,
  loadUnavailableForFixture,
  loadFixtureUnavailableList,
  loadMatchdaySynopsis,
  loadCheckinReady,
  loadSquadMatchFitness,
  loadSquadDiscipline,
  loadClubSquadForm,
  fixtureCheckIn,
  pickNextFixture,
  clubBadgeUrl,
  loadClubsNameMap,
} from "../api.js?v=20261230-squad-form";
import {
  competitionLabel,
  matchStatusLine,
  matchPhase,
  needsMatchAction,
  siteMatchdayHref,
  isSquadCheckinBlockMessage,
  minutesUntil,
} from "../matchMode.js?v=20261214-app-pages";
import {
  FORMATION_LIST,
  DEFAULT_FORMATION_ID,
  buildPitchLayoutPayload,
} from "../../../matchday_formations.js";
import {
  loadGpslFormations,
  resolveMatchdayPitchLayout,
  getSelectableFormation,
  slotRoleOptions,
  pitchRoleChangeBlockedReason,
  validateOwnerPitchLabels,
  conformPitchLabelsForFormation,
  pairedRoleLabels,
} from "../../../gpsl_formations.js?v=20261230-wide-roles2";
import {
  captureFluidSide,
  cloneFluidSide,
  fluidBlockPayload,
  readFluidBlock,
  syncFluidPlayers,
} from "../../../matchday_fluid.js?v=20261230-play-pos";
import {
  extraPlayPositions,
  loadClubPlayPositions,
  normalizePlayPosition,
  playerCanPlay,
} from "../../../play_positions.js?v=20261230-play-pos";
import { supabase } from "../supabase.js";
import { escapeHtml, formatWhen, setStatus, appPlayerNameLinkHtml } from "../util.js?v=20261231-player-link";
import { playstyleIconHtml, playstyleKeyHtml } from "../playstyle_icons.js?v=20261229-ps-key";
import {
  MATCHDAY_WALK_OPTIONS,
  openPageWalkthrough,
  walkthroughBarHtml,
} from "../walkthroughs.js?v=20261215-app-walk";
import {
  loadMatchdayRecordingTicks,
  renderMatchdayRecordingBlock,
  bindMatchdayRecordingTicks,
} from "../../../matchday_checklist.js?v=20261220-break-april";

const MAX_BENCH = 12;
const DEF = new Set(["CB", "LB", "RB"]);
const MID = new Set(["DMF", "CMF", "AMF", "LMF", "RMF"]);
const ATT = new Set(["LWF", "RWF", "SS", "CF"]);
const GROUP_META = [
  ["GK", "Goalkeepers"],
  ["DEF", "Defenders"],
  ["MID", "Midfielders"],
  ["ATT", "Attackers"],
  ["OTHER", "Other"],
];
const FITNESS_SHORT = { 1: "Fit", 2: "Ready", 3: "Load", 4: "Concern", 5: "Risk" };
const FITNESS_LABEL = {
  1: "Fully Fit",
  2: "Match Ready",
  3: "Managing Load",
  4: "Fitness Concern",
  5: "Injury Risk",
};
const YELLOW_BAN_EVERY = 5;

function yellowBanProgress(count) {
  const y = Math.max(0, Number(count) || 0);
  if (y <= 0) return { shown: 0, warn: false, season: 0 };
  const rem = y % YELLOW_BAN_EVERY;
  const shown = rem === 0 ? YELLOW_BAN_EVERY : rem;
  return { shown, warn: shown === YELLOW_BAN_EVERY - 1, season: y };
}

function fitnessLevel(fit, avail) {
  if (avail === "Injured" || avail === "Building fitness") return 5;
  return Math.max(1, Math.min(5, Number(fit?.level) || 1));
}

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

function fitnessPipsHtml(fit, avail) {
  const level = fitnessLevel(fit, avail);
  const title =
    avail === "Injured"
      ? "Injured"
      : avail === "Building fitness"
        ? "Building fitness"
        : FITNESS_LABEL[level] || "Fully Fit";
  const pips = [1, 2, 3, 4, 5]
    .map((n) => `<span class="sq-fit-pip sq-fit-pip-${n}${n === level ? " is-on" : ""}"></span>`)
    .join("");
  return (
    `<span class="md-fit-pips sq-fit-l${level}" title="${escapeHtml(title)}">` +
    `<span class="sq-fit-meter" aria-hidden="true">${pips}</span>` +
    `</span>`
  );
}

const CLEAN_SHEET_POS = new Set(["GK", "CB", "LB", "RB", "LWB", "RWB", "DMF"]);

function formatAvg(value) {
  if (value == null || value === "") return "—";
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : "—";
}

function formTone(rating) {
  if (rating == null || !Number.isFinite(rating)) return "none";
  if (rating >= 7.5) return "high";
  if (rating >= 6.5) return "good";
  if (rating >= 5.5) return "mid";
  return "low";
}

function seasonLine(player, season) {
  const apps = Number(season?.appearances) || 0;
  if (!apps) return "No league appearances yet";
  const goals = Number(season?.goals) || 0;
  const assists = Number(season?.assists) || 0;
  const parts = [`${apps} app${apps === 1 ? "" : "s"}`, `${goals}G ${assists}A`];
  const pos = String(player?.Position || "").trim().toUpperCase();
  if (CLEAN_SHEET_POS.has(pos)) parts.push(`${Number(season?.clean_sheets) || 0} CS`);
  parts.push(`${formatAvg(season?.avg_rating)} avg`);
  return parts.join(" · ");
}

function formMarksHtml(matches) {
  const rows = Array.isArray(matches) ? matches.slice().reverse() : [];
  if (!rows.length) return `<span class="md-form md-form-empty">No form yet</span>`;
  return (
    `<span class="md-form" aria-label="Last league ratings, oldest to newest">` +
    rows
      .map((row) => {
        const label = row.rating == null ? "—" : Number(row.rating).toFixed(1);
        return `<i class="md-form-mark md-form-${formTone(row.rating)}">${escapeHtml(label)}</i>`;
      })
      .join("") +
    `</span>`
  );
}

function formSheetHtml(player, season, matches) {
  if (!player) return "";
  const rows = Array.isArray(matches) ? matches : [];
  const body = rows.length
    ? `<ol class="md-form-list">` +
      rows
        .map((row) => {
          const score =
            row.clubGoals == null || row.oppGoals == null
              ? "Score —"
              : `${row.clubGoals}–${row.oppGoals}`;
          const rating = row.rating == null ? "—" : Number(row.rating).toFixed(1);
          return (
            `<li>` +
            `<span>MD${escapeHtml(String(row.matchday || "—"))} · vs ${escapeHtml(row.opponent)}</span>` +
            `<b>${escapeHtml(score)}</b>` +
            `<span>${escapeHtml(rating)} · ${escapeHtml(String(row.goals))}G ${escapeHtml(String(row.assists))}A${
              row.potm ? " · POTM" : ""
            }</span>` +
            `</li>`
          );
        })
        .join("") +
      `</ol>`
    : `<p class="empty">No counted league appearances for this club yet.</p>`;
  return (
    `<div class="md-form-sheet" role="dialog" aria-label="Last league matches">` +
    `<div class="md-form-sheet-head">` +
    `<div><b>${appPlayerNameLinkHtml(player.Konami_ID, player.Name || "Player")}</b><em>${escapeHtml(seasonLine(player, season))}</em></div>` +
    `<button type="button" class="md-btn" data-form-close>Close</button>` +
    `</div>` +
    `<p class="md-form-note">Last league matches for this club, newest first. The marks on the squad list run oldest to newest.</p>` +
    body +
    `</div>`
  );
}

function fitnessBarHtml(fit, avail) {
  const level = fitnessLevel(fit, avail);
  const label =
    avail === "Injured" ? "Out" : avail === "Building fitness" ? "Rec" : FITNESS_SHORT[level] || "Fit";
  const title =
    avail === "Injured"
      ? "Injured"
      : avail === "Building fitness"
        ? "Building fitness"
        : FITNESS_LABEL[level] || "Fully Fit";
  const pips = [1, 2, 3, 4, 5]
    .map((n) => `<span class="sq-fit-pip sq-fit-pip-${n}${n === level ? " is-on" : ""}"></span>`)
    .join("");
  return (
    `<div class="sq-fit sq-fit-l${level}" title="${escapeHtml(title)}">` +
    `<div class="sq-fit-meter" aria-hidden="true">${pips}</div>` +
    `<span class="sq-fit-label">${escapeHtml(label)}</span>` +
    `</div>`
  );
}

function watchListHtml(title, rows, emptyText) {
  return (
    `<section class="md-watch">` +
    `<div class="md-watch-head"><h2>${escapeHtml(title)}</h2><span>${
      rows.length ? String(rows.length) : "None"
    }</span></div>` +
    (rows.length
      ? `<ul class="md-watch-list">${rows
          .map(
            (row) =>
              `<li><b>${appPlayerNameLinkHtml(row.id, row.name)}</b><span>${escapeHtml(row.detail)}</span></li>`
          )
          .join("")}</ul>`
      : `<p class="md-watch-empty">${escapeHtml(emptyText)}</p>`) +
    `</section>`
  );
}

const DEFAULT_SLOTS = [
  { id: "gk", x: 50, y: 90, label: "GK" },
  { id: "lb", x: 18, y: 72, label: "LB" },
  { id: "cb1", x: 38, y: 74, label: "CB" },
  { id: "cb2", x: 62, y: 74, label: "CB" },
  { id: "rb", x: 82, y: 72, label: "RB" },
  { id: "cm1", x: 30, y: 52, label: "CM" },
  { id: "cm2", x: 50, y: 48, label: "CM" },
  { id: "cm3", x: 70, y: 52, label: "CM" },
  { id: "lw", x: 20, y: 28, label: "LW" },
  { id: "st", x: 50, y: 22, label: "ST" },
  { id: "rw", x: 80, y: 28, label: "RW" },
];

/** App pitch markers follow the formation catalogue. The keeper sits in the 6-yard box. */
const APP_GK_Y = 93;

function slotsFromLayout(layout) {
  const resolved = resolveMatchdayPitchLayout(layout, DEFAULT_FORMATION_ID);
  if (resolved?.positions?.GK) {
    resolved.positions.GK = { ...resolved.positions.GK, y: APP_GK_Y };
  }
  if (resolved?.positions && typeof resolved.positions === "object") {
    const labels = resolved.labels || {};
    const rows = Object.entries(resolved.positions).map(([id, pos]) => ({
      id: String(id),
      x: Number(pos?.x ?? 50),
      y: Number(pos?.y ?? 50),
      label: String(labels[id] || id),
    }));
    if (rows.length) return rows;
  }
  if (!layout) return DEFAULT_SLOTS;
  const positions = layout.positions;
  if (positions && typeof positions === "object" && !Array.isArray(positions)) {
    const labels = layout.labels || {};
    const rows = Object.entries(positions).map(([id, pos]) => ({
      id: String(id),
      x: Number(pos?.x ?? 50),
      y: Number(pos?.y ?? 50),
      label: String(labels[id] || id),
    }));
    if (rows.length) return rows;
  }
  const raw = layout.slots || layout.positions || layout;
  if (!Array.isArray(raw) || !raw.length) return DEFAULT_SLOTS;
  return raw.map((s, i) => ({
    id: String(s.id || s.slot_id || i),
    x: Number(s.x ?? s.left ?? 50),
    y: Number(s.y ?? s.top ?? 50),
    label: String(s.label || s.pos || s.position || ""),
  }));
}

function vsLine(fx, nameMap) {
  const name = (short, fallback) => {
    const s = String(short || "").trim();
    if (fallback && String(fallback).trim() && String(fallback) !== s) {
      return String(fallback).trim();
    }
    return nameMap.get(s) || nameMap.get(s.toUpperCase()) || s || "?";
  };
  return `${name(fx.home_club_short_name, fx.home_club_name)} vs ${name(
    fx.away_club_short_name,
    fx.away_club_name
  )}`;
}

function checkDot(ok, label) {
  return `<span class="md-check ${ok ? "is-in" : ""}" title="${escapeHtml(label)}">${escapeHtml(
    label
  )}${ok ? "✓" : "·"}</span>`;
}

function upcomingFixtures(fixtures) {
  const open = (Array.isArray(fixtures) ? fixtures : []).filter((f) => {
    const st = String(f.status || "").toLowerCase();
    return st !== "played" && st !== "void" && st !== "cancelled";
  });
  open.sort((a, b) => {
    const ta = new Date(a.agreed_kickoff_at || a.kickoff_at || 0).getTime() || 1e15;
    const tb = new Date(b.agreed_kickoff_at || b.kickoff_at || 0).getTime() || 1e15;
    return ta - tb;
  });
  return open;
}

function posGroup(p) {
  const pos = String(p.Position || "").toUpperCase();
  if (pos === "GK") return "GK";
  if (DEF.has(pos)) return "DEF";
  if (MID.has(pos)) return "MID";
  if (ATT.has(pos)) return "ATT";
  return "OTHER";
}

function availabilityLabel(reason, disciplineId, suspensions, injuries) {
  if (reason) return String(reason);
  if ((suspensions.get(disciplineId) || []).length) return "Suspended";
  const inj = (injuries.get(disciplineId) || [])[0];
  if (inj) {
    const outLeft = Number(inj.matches_out_remaining) || 0;
    if (outLeft > 0 || String(inj.phase || "") === "out") return "Injured";
    return "Building fitness";
  }
  return "Available";
}

function mapByPlayer(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const id = String(row.player_id || row.Konami_ID || "");
    if (!id) continue;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

export async function renderMatchday(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-md">
      <header class="screen-head">
        <h1>Next match</h1>
        <p class="screen-sub" id="mdSub">Match, lineup and squad</p>
      </header>
      <div class="app-walk-bar">
        ${walkthroughBarHtml(MATCHDAY_WALK_OPTIONS, "appMatchdayWalkSelect")}
      </div>
      <div class="app-tabs" id="mdTabs" role="tablist">
        <button type="button" class="app-tab is-on" data-tab="match">Match</button>
        <button type="button" class="app-tab" data-tab="lineup">Lineup</button>
        <button type="button" class="app-tab" data-tab="squad">Squad</button>
      </div>
      ${playstyleKeyHtml()}
      <p class="status" id="mdStatus">Loading…</p>
      <div id="mdBody"></div>
    </section>
  `;
  const status = root.querySelector("#mdStatus");
  const body = root.querySelector("#mdBody");
  const sub = root.querySelector("#mdSub");
  root.querySelector("#appMatchdayWalkSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    openPageWalkthrough(go, "matchday.html", choice);
    e.target.value = "";
  });
  let refreshTimer = null;
  let mdTab = "match";
  let selectedFixtureId = null;
  try {
    const open = JSON.parse(sessionStorage.getItem("gpslAppMatchOpen") || "null");
    if (open?.tab) mdTab = open.tab;
    if (open?.fixtureId) selectedFixtureId = open.fixtureId;
    sessionStorage.removeItem("gpslAppMatchOpen");
  } catch {
    /* ignore */
  }
  let pickTarget = null;
  let moveFrom = null;
  let chosenFormationId = null;
  let formPlayerId = null;
  let fluidOn = false;
  let activeFluidSide = "defensive";
  let fluidOther = null;

  function applyMatchTab() {
    const titles = {
      match: "Kick-off, check-in and result",
      lineup: "Starters and substitutes",
      squad: "Availability, season form and fitness",
    };
    sub.textContent = titles[mdTab] || "Match, lineup and squad";
    root.querySelectorAll("#mdTabs .app-tab").forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.tab === mdTab);
    });
    body.querySelectorAll("[data-md]").forEach((el) => {
      el.hidden = el.dataset.md !== mdTab;
    });
  }

  root.querySelector("#mdTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    mdTab = btn.dataset.tab;
    applyMatchTab();
  });

  function clearRefresh() {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  async function paint() {
    try {
      const me = await loadMe();
      const club = me?.club_short_name || null;
      if (!club) {
        setStatus(status, "");
        body.innerHTML = `<p class="empty">No club linked to this account yet.</p>`;
        return;
      }

      const [synopsis, players, fixtures, nameMap, fitnessPack, discipline, formPack, playPack] = await Promise.all([
        loadMatchdaySynopsis(),
        loadClubSquadPlayers(club),
        loadMyFixtures({ limit: 80 }),
        loadClubsNameMap().catch(() => new Map()),
        loadSquadMatchFitness(club),
        loadSquadDiscipline(club),
        loadClubSquadForm(club).catch((err) => {
          console.warn("squad form", err);
          return { seasonByPlayer: new Map(), formByPlayer: new Map(), ok: false };
        }),
        loadClubPlayPositions(supabase, club),
        loadGpslFormations().catch((err) => {
          console.warn("formations", err);
          return null;
        }),
      ]);

      const open = upcomingFixtures(fixtures);
      const liveFx = (synopsis.fixtures || [])[0] || null;
      const nextFx = pickNextFixture(fixtures, club);
      if (
        selectedFixtureId == null ||
        !open.some((f) => String(f.id) === String(selectedFixtureId))
      ) {
        selectedFixtureId = liveFx?.fixture_id || liveFx?.id || nextFx?.id || open[0]?.id || null;
      }
      const focusIndex = Math.max(
        0,
        open.findIndex((f) => String(f.id) === String(selectedFixtureId))
      );
      const focusFx = open[focusIndex] || liveFx || nextFx || null;
      const liveId = liveFx?.fixture_id || liveFx?.id || null;
      const selectedIsLive = liveFx && String(liveId) === String(focusFx?.id);
      const phase = matchPhase({ synopsisFx: selectedIsLive ? liveFx : null, nextFx: focusFx });
      const focusId = focusFx?.id || liveId || null;

      const [pitchPack, unavailable, unavailableRows, ready] = await Promise.all([
        loadFixtureMatchdaySquad(club, focusId),
        loadUnavailableForFixture(focusId, club),
        loadFixtureUnavailableList(focusId, club).catch(() => []),
        focusId ? loadCheckinReady(focusId) : Promise.resolve(null),
      ]);

      const byId = new Map(players.map((p) => [String(p.Konami_ID), p]));
      const loadedFluid = readFluidBlock(pitchPack.pitchLayout);
      fluidOn = !!loadedFluid;
      activeFluidSide = loadedFluid?.side || "defensive";
      fluidOther = loadedFluid?.other ? cloneFluidSide(loadedFluid.other) : null;
      if (fluidOther) {
        fluidOther.labels = conformPitchLabelsForFormation(
          fluidOther.formationId,
          fluidOther.labels
        );
      }
      const formationId =
        chosenFormationId ||
        pitchPack.pitchLayout?.formation_id ||
        pitchPack.pitchLayout?.formationId ||
        DEFAULT_FORMATION_ID;
      const slots = slotsFromLayout(
        chosenFormationId ? { formation_id: chosenFormationId } : pitchPack.pitchLayout
      );
      const pitchPlayers = new Map();
      const bench = Array(MAX_BENCH).fill(null);
      for (const row of pitchPack.squadRows || []) {
        const pid = String(row.player_id || "");
        if (!pid) continue;
        const player = byId.get(pid) || { Konami_ID: pid, Name: pid };
        if (String(row.slot_kind || "") === "bench") {
          const idx = Math.min(Math.max(Number(row.sort_order) || 0, 0), MAX_BENCH - 1);
          if (!bench[idx]) bench[idx] = player;
          continue;
        }
        const slot =
          row.pitch_slot != null
            ? String(row.pitch_slot)
            : row.slot_id != null
              ? String(row.slot_id)
              : null;
        if (slot != null) pitchPlayers.set(slot, player);
      }
      if (!pitchPlayers.size) {
        (pitchPack.squadRows || [])
          .filter((r) => String(r.slot_kind || "") !== "bench")
          .slice()
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
          .slice(0, slots.length)
          .forEach((row, i) => {
            const pid = String(row.player_id || "");
            if (pid) pitchPlayers.set(String(slots[i].id), byId.get(pid) || { Name: pid });
          });
      }

      const suspensions = mapByPlayer(discipline.suspensions);
      const injuries = mapByPlayer(discipline.injuries);
      const starterIds = new Set(
        [...pitchPlayers.values()].map((p) => String(p.Konami_ID || p.player_id || ""))
      );
      const benchIds = new Set(bench.filter(Boolean).map((p) => String(p.Konami_ID || "")));
      const usedIds = new Set([...starterIds, ...benchIds]);

      const homeBadge = clubBadgeUrl(focusFx?.home_club_short_name || club);
      const awayBadge = clubBadgeUrl(focusFx?.away_club_short_name);
      setStatus(status, "");

      const kick = focusFx?.agreed_kickoff_at || focusFx?.kickoff_at || "";
      const kickText = kick ? formatWhen(kick) : "Kick-off not arranged";
      const comp = focusFx ? competitionLabel(focusFx) : "";
      const cycle =
        open.length > 1
          ? `<div class="md-cycle">
              <button type="button" class="md-btn" data-cycle="-1" ${focusIndex <= 0 ? "disabled" : ""}>Previous</button>
              <span>${focusIndex + 1} of ${open.length}</span>
              <button type="button" class="md-btn" data-cycle="1" ${
                focusIndex >= open.length - 1 ? "disabled" : ""
              }>Next</button>
            </div>`
          : "";

      let liveActions = "";
      if (selectedIsLive) {
        if (liveFx.can_check_in) {
          liveActions += `<button type="button" class="md-btn md-btn-primary" id="mdCheckIn">Check in</button>`;
        }
        if (liveFx.can_enter_result) {
          liveActions += `<a class="md-btn md-btn-primary" href="${escapeHtml(
            siteMatchdayHref(liveId)
          )}">Enter result</a>`;
        }
      }
      if (focusId) {
        liveActions += `<a class="md-btn md-btn-primary" href="#page/matchday_experience.html?fixture=${encodeURIComponent(
          focusId
        )}">Matchday Experience</a>`;
        liveActions += `<a class="md-btn" href="${escapeHtml(
          siteMatchdayHref(focusId, { selectSquad: true })
        )}">Full Match Day</a>`;
      }

      const readyOk = ready?.ok === true || ready?.ready === true;
      const readyIssues = Array.isArray(ready?.issues) ? ready.issues.filter(Boolean) : [];
      const readyMsg =
        ready == null
          ? phase === "warmup"
            ? "Confirm lineup before check-in opens (10 min before KO)."
            : ""
          : readyOk
            ? "Saved squad is legal for this match"
            : readyIssues[0] || ready?.reason || "Saved squad is not legal for this match";

      const unavailableById = new Map(
        (unavailableRows || []).map((row) => [String(row.player_id || ""), row])
      );
      const injuredRows = [];
      const suspendedRows = [];
      const recoveryRows = [];
      for (const row of unavailableRows || []) {
        const id = String(row.player_id || "");
        const player = byId.get(id);
        const name = player?.Name || row.player_name || "Player";
        const pos = player?.Position || row.position || "";
        const detail = [pos, row.detail || row.reason || "Unavailable"].filter(Boolean).join(" · ");
        const item = { id, name, detail };
        const reason = String(row.reason || "").toLowerCase();
        if (reason === "suspended") suspendedRows.push(item);
        else if (reason === "recovery") recoveryRows.push(item);
        else injuredRows.push(item);
      }

      const cardsById = new Map(
        (discipline.cards || []).map((row) => [String(row.player_id || ""), row])
      );
      const yellowRows = [];
      const injuryRiskRows = [];
      for (const p of players) {
        const id = String(p.Konami_ID);
        if (unavailableById.has(id) || unavailable.has(id)) continue;
        const cards = cardsById.get(id);
        const prog = yellowBanProgress(cards?.yellows);
        if (prog.warn) {
          yellowRows.push({
            id,
            name: p.Name || "Player",
            detail: `${p.Position || "—"} · ${prog.shown}/${YELLOW_BAN_EVERY} yellows · 1 away from a ban`,
          });
        }
        const fit = fitnessPack.byPlayer.get(id);
        const level = Math.max(1, Math.min(5, Number(fit?.level) || 1));
        if (level >= 4) {
          injuryRiskRows.push({
            id,
            name: p.Name || "Player",
            detail: `${p.Position || "—"} · ${FITNESS_LABEL[level]}`,
          });
        }
      }

      const legalPanel = focusFx
        ? `<section class="md-watch md-legal ${readyOk ? "is-ok" : "is-bad"}">
            <div class="md-watch-head">
              <h2>Saved squad</h2>
              <span>${ready == null ? "Checking" : readyOk ? "Legal" : "Not legal"}</span>
            </div>
            ${
              readyOk
                ? `<p class="md-watch-empty">11 starters, the required substitutes, a goalkeeper, and nobody injured or suspended.</p>`
                : readyIssues.length
                  ? `<ul class="md-watch-list">${readyIssues
                      .map((issue) => `<li><span>${escapeHtml(issue)}</span></li>`)
                      .join("")}</ul>`
                  : `<p class="md-watch-empty">${escapeHtml(
                      ready?.reason || "Could not check the saved squad for this match."
                    )}</p>`
            }
          </section>`
        : "";

      const watchPanel = focusFx
        ? `${legalPanel}
          ${watchListHtml("Injured", injuredRows, "No injured players for this match.")}
          ${watchListHtml("Building fitness", recoveryRows, "No players building fitness for this match.")}
          ${watchListHtml("Suspended", suspendedRows, "No suspended players for this match.")}
          ${watchListHtml("One yellow from a ban", yellowRows, "No player is one yellow from a ban.")}
          ${watchListHtml(
            "Increased injury risk",
            injuryRiskRows,
            "No available player is at Fitness Concern or Injury Risk."
          )}`
        : "";

      const matchPanel = focusFx
        ? `
          <div class="md-mode ${
            selectedIsLive && needsMatchAction(liveFx)
              ? "is-action"
              : selectedIsLive
                ? "is-live"
                : phase === "warmup"
                  ? "is-warmup"
                  : ""
          }">
            <div class="md-mode-top">
              <span class="md-mode-pill">${escapeHtml(
                selectedIsLive
                  ? needsMatchAction(liveFx)
                    ? "Action needed"
                    : "Match window"
                  : "Scheduled"
              )}</span>
              <span class="md-mode-comp">${escapeHtml(comp)}</span>
            </div>
            <div class="md-mode-vs">
              ${
                homeBadge
                  ? `<img src="${escapeHtml(homeBadge)}" alt="" onerror="this.style.display='none'" />`
                  : ""
              }
              <div>
                <b>${escapeHtml(vsLine(focusFx, nameMap))}</b>
                <em>${escapeHtml(kickText)}</em>
              </div>
              ${
                awayBadge
                  ? `<img src="${escapeHtml(awayBadge)}" alt="" onerror="this.style.display='none'" />`
                  : ""
              }
            </div>
            ${
              selectedIsLive
                ? `<div class="md-mode-checks">
                    ${checkDot(liveFx.home_checked_in, "H")}
                    ${checkDot(liveFx.away_checked_in, "A")}
                    <span class="md-mode-status">${escapeHtml(matchStatusLine(liveFx))}</span>
                  </div>`
                : ""
            }
            ${
              readyMsg
                ? `<p class="md-ready ${readyOk ? "is-ok" : ""}">${escapeHtml(readyMsg)}</p>`
                : ""
            }
            ${cycle}
            <div class="md-mode-actions">${liveActions}</div>
            <div id="mdChecklist" class="md-checklist" hidden></div>
          </div>
          ${watchPanel}`
        : `<p class="empty">No scheduled match.</p>`;

      const pickerPlayers = players.filter((p) => {
        const id = String(p.Konami_ID);
        if (unavailable.has(id)) return false;
        if (!pickTarget) return false;
        if (usedIds.has(id)) {
          const current =
            pickTarget.kind === "pitch"
              ? pitchPlayers.get(String(pickTarget.slot))
              : bench[Number(pickTarget.slot)];
          return current && String(current.Konami_ID) === id;
        }
        return true;
      });

      const formationOptions = FORMATION_LIST.map(
        (f) =>
          `<option value="${escapeHtml(f.id)}"${f.id === formationId ? " selected" : ""}>${escapeHtml(
            f.name
          )}</option>`
      ).join("");

      const focusSlot =
        (pickTarget?.kind === "pitch" &&
          slots.find((slot) => String(slot.id) === String(pickTarget.slot))?.label) ||
        (moveFrom?.kind === "pitch" &&
          slots.find((slot) => String(slot.id) === String(moveFrom.slot))?.label) ||
        "";
      const rankedPicker = pickerPlayers.slice().sort((a, b) => {
        if (!focusSlot) return 0;
        const aFit = playerCanPlay(a, focusSlot, playPack.byPlayer.get(String(a.Konami_ID)) || [])
          ? 0
          : 1;
        const bFit = playerCanPlay(b, focusSlot, playPack.byPlayer.get(String(b.Konami_ID)) || [])
          ? 0
          : 1;
        return aFit - bFit;
      });

      const picker = pickTarget
        ? `<div class="md-pick md-pick-sheet">
            <div class="md-pick-head">
              <b>${
                pickTarget.kind === "bench"
                  ? "Choose a substitute"
                  : `Choose a starter${focusSlot ? ` · ${focusSlot}` : ""}`
              }</b>
              <button type="button" class="md-btn" data-pick-close>Close</button>
            </div>
            ${
              rankedPicker.length
                ? rankedPicker
                    .map((p) => {
                      const style = String(p.Playstyle || "").trim();
                      const extras = playPack.byPlayer.get(String(p.Konami_ID)) || [];
                      const fit = focusSlot && playerCanPlay(p, focusSlot, extras);
                      return (
                        `<button type="button" class="md-pick-row${fit ? " is-fit" : ""}" data-pick-player="${escapeHtml(
                          String(p.Konami_ID)
                        )}">` +
                        `<span>${escapeHtml(playableLine(p, extras))}</span>` +
                        `<span>${escapeHtml(p.Name || "Player")}</span>` +
                        playstyleIconHtml(style || "None") +
                        `<span>${escapeHtml(String(p.Rating ?? ""))}</span>` +
                        `</button>`
                      );
                    })
                    .join("")
                : `<p class="empty">No available player left for this place.</p>`
            }
          </div>`
        : "";

      const restPlayers = players.filter((p) => !usedIds.has(String(p.Konami_ID)));
      const restHtml = restPlayers.length
        ? `<h2 class="md-group">Squad</h2>
          <div class="md-bench-list">
            ${restPlayers
              .map((p) => {
                const id = String(p.Konami_ID);
                const avail = availabilityLabel(unavailable.get(id), id, suspensions, injuries);
                const fit = fitnessPack.byPlayer.get(id);
                const style = String(p.Playstyle || "").trim();
                const canAdd = avail === "Available";
                const extras = playPack.byPlayer.get(id) || [];
                const fitForSlot = focusSlot && playerCanPlay(p, focusSlot, extras);
                return `<div class="md-bench-row md-rest-row${canAdd ? "" : " is-out"}${
                  fitForSlot ? " is-fit" : ""
                }">
                  <span class="md-pos">${escapeHtml(playableLine(p, extras))}</span>
                  <span class="md-bench-name">${appPlayerNameLinkHtml(id, p.Name || "Player")}</span>
                  ${playstyleIconHtml(style || "None")}
                  ${fitnessBarHtml(fit, avail)}
                  <span class="md-rating">${escapeHtml(String(p.Rating ?? ""))}</span>
                  ${
                    canAdd
                      ? `<button type="button" class="md-move md-move-add" data-add-bench="${escapeHtml(
                          id
                        )}" aria-label="Add ${escapeHtml(p.Name || "player")} to the substitutes">+</button>`
                      : `<span class="md-move is-off" title="${escapeHtml(avail)}">+</span>`
                  }
                </div>`;
              })
              .join("")}
          </div>`
        : "";

      const squadGroups = GROUP_META.map(([key, title]) => {
        const rows = players.filter((p) => posGroup(p) === key);
        if (!rows.length) return "";
        return (
          `<h2 class="md-group">${escapeHtml(title)}</h2>` +
          `<ul class="md-avail-list">` +
          rows
            .map((p) => {
              const id = String(p.Konami_ID);
              const avail = availabilityLabel(
                unavailable.get(id),
                id,
                suspensions,
                injuries
              );
              const fit = fitnessPack.byPlayer.get(id);
              const role = starterIds.has(id) ? "Starter" : benchIds.has(id) ? "Sub" : "";
              const style = String(p.Playstyle || "").trim();
              const season = formPack.seasonByPlayer.get(id);
              const recent = formPack.formByPlayer.get(id) || [];
              return (
                `<li>` +
                `<div class="md-player${avail === "Available" ? "" : " is-out"}" data-form-player="${escapeHtml(
                  id
                )}" role="button" tabindex="0">` +
                `<span class="md-pos">${escapeHtml(p.Position || "—")}</span>` +
                `<span class="md-name">${appPlayerNameLinkHtml(id, p.Name || "Player")}` +
                `<em class="md-mark">${escapeHtml(avail)}${role ? ` · ${escapeHtml(role)}` : ""}${
                  style ? ` · ${playstyleIconHtml(style)}${escapeHtml(style)}` : ""
                }</em>` +
                fitnessBarHtml(fit, avail) +
                `<span class="md-season">${escapeHtml(
                  formPack.ok ? seasonLine(p, season) : "Season figures unavailable"
                )}</span>` +
                (formPack.ok ? formMarksHtml(recent) : "") +
                (playPack.ready && (playPack.byPlayer.get(id) || []).length
                  ? `<span class="md-also">Also ${escapeHtml(
                      (playPack.byPlayer.get(id) || []).join(", ")
                    )}</span>`
                  : "") +
                `</span>` +
                `<span class="md-rating"><small>Card</small>${escapeHtml(String(p.Rating ?? ""))}</span>` +
                `</div>` +
                `</li>`
              );
            })
            .join("") +
          `</ul>`
        );
      }).join("");

      body.innerHTML = `
        <div data-md="match">
          ${matchPanel}
        </div>
        <div data-md="lineup" hidden>
          <div class="md-formation-bar">
            <label>Formation
              <select id="mdFormation">${formationOptions}</select>
            </label>
            <a class="md-btn" href="${escapeHtml(
              focusId
                ? `#page/matchday.html?fixture=${encodeURIComponent(focusId)}&select_squad=1`
                : "#page/matchday.html"
            )}">Match Day formation</a>
          </div>
          <div class="md-fluid-bar">
            <label class="md-fluid-toggle">
              <input type="checkbox" id="mdFluid" ${fluidOn ? "checked" : ""} />
              Fluid
            </label>
            <div class="md-fluid-flip" ${fluidOn ? "" : "hidden"}>
              <button type="button" class="md-btn${
                fluidOn && activeFluidSide === "defensive" ? " is-on" : ""
              }" data-fluid-side="defensive">Defensive</button>
              <button type="button" class="md-btn${
                fluidOn && activeFluidSide === "attacking" ? " is-on" : ""
              }" data-fluid-side="attacking">Attacking</button>
            </div>
            <p class="md-fluid-note">${
              fluidOn
                ? activeFluidSide === "attacking"
                  ? "Attacking shape. The same eleven. The bench stays one list."
                  : "Defensive shape. The same eleven. The bench stays one list."
                : "Turn Fluid on for a defensive shape and an attacking shape."
            }</p>
          </div>
          <p class="md-lineup-hint">Tap a player, then another place, to swap. Minus drops a starter to the substitutes, and a substitute back to the squad. Tap a position to change that role, within what this formation allows.</p>
          <div class="md-pitch-wrap">
            <div class="football-pitch" id="appPitch" aria-label="Matchday pitch">
              <div class="pitch-box pitch-box-top"></div>
              <div class="pitch-box pitch-box-bottom"></div>
              <div class="pitch-goal pitch-goal-top"></div>
              <div class="pitch-goal pitch-goal-bottom"></div>
              <div class="pitch-center-circle"></div>
              ${slots
                .map((s) => {
                  const p = pitchPlayers.get(String(s.id));
                  const selected =
                    moveFrom?.kind === "pitch" && String(moveFrom.slot) === String(s.id);
                  if (!p) {
                    return (
                      `<button type="button" class="md-slot is-empty" data-pick-kind="pitch" data-pick-slot="${escapeHtml(
                        String(s.id)
                      )}" style="left:${Number(s.x)}%;top:${Number(s.y)}%">` +
                      `<span class="md-slot-label" data-role-slot="${escapeHtml(String(s.id))}">${escapeHtml(s.label || "")}</span>` +
                      `<span class="md-slot-empty">+</span>` +
                      `</button>`
                    );
                  }
                  const id = String(p.Konami_ID || "");
                  const avail = availabilityLabel(unavailable.get(id), id, suspensions, injuries);
                  const fit = fitnessPack.byPlayer.get(id);
                  const style = String(p.Playstyle || "").trim();
                  const outOfPos = !playerCanPlay(
                    p,
                    s.label,
                    playPack.byPlayer.get(id) || []
                  );
                  return (
                    `<div class="md-slot${selected ? " is-picked" : ""}${
                      outOfPos ? " is-oop" : ""
                    }" style="left:${Number(s.x)}%;top:${Number(s.y)}%">` +
                    `<div class="md-slot-pick" data-pick-kind="pitch" data-pick-slot="${escapeHtml(
                      String(s.id)
                    )}" role="button" tabindex="0"${
                      outOfPos
                        ? ` title="${escapeHtml(
                            `${p.Name || "Player"} is not marked to play ${s.label || "this place"}`
                          )}"`
                        : ""
                    }>` +
                    `<span class="md-slot-label" data-role-slot="${escapeHtml(String(s.id))}">${escapeHtml(s.label || "")}</span>` +
                    `<span class="md-slot-name">${appPlayerNameLinkHtml(id, playerSurname(p))}</span>` +
                    `<span class="md-slot-meta">${playstyleIconHtml(style || "None")}${fitnessPipsHtml(fit, avail)}${
                      outOfPos ? `<span class="md-oop">Out</span>` : ""
                    }</span>` +
                    `</div>` +
                    `<button type="button" class="md-move" data-drop-kind="pitch" data-drop-slot="${escapeHtml(
                      String(s.id)
                    )}" aria-label="Move ${escapeHtml(p.Name || "player")} to the substitutes">−</button>` +
                    `</div>`
                  );
                })
                .join("")}
            </div>
          </div>
          <h2 class="md-group">Substitutes</h2>
          ${
            focusSlot
              ? `<p class="md-fit-note">Highlighted players can play ${escapeHtml(focusSlot)}.</p>`
              : `<p class="md-fit-note">Each player shows the positions they can play.</p>`
          }
          <div class="md-bench-list">
            ${bench
              .map((p, i) => {
                const selected = moveFrom?.kind === "bench" && String(moveFrom.slot) === String(i);
                if (!p) {
                  return `<button type="button" class="md-bench-row is-empty" data-pick-kind="bench" data-pick-slot="${i}">
                    <span class="md-bench-no">${i + 1}</span>
                    <span class="md-bench-name">Empty substitute</span>
                  </button>`;
                }
                const id = String(p.Konami_ID || "");
                const avail = availabilityLabel(unavailable.get(id), id, suspensions, injuries);
                const fit = fitnessPack.byPlayer.get(id);
                const style = String(p.Playstyle || "").trim();
                const extras = playPack.byPlayer.get(id) || [];
                const fitForSlot = focusSlot && playerCanPlay(p, focusSlot, extras);
                return `<div class="md-bench-row${selected ? " is-picked" : ""}${
                  fitForSlot ? " is-fit" : ""
                }">
                  <div class="md-bench-pick" data-pick-kind="bench" data-pick-slot="${i}" role="button" tabindex="0">
                    <span class="md-bench-no">${i + 1}</span>
                    <span class="md-pos">${escapeHtml(playableLine(p, extras))}</span>
                    <span class="md-bench-name">${appPlayerNameLinkHtml(id, p.Name || "Player")}</span>
                    ${playstyleIconHtml(style || "None")}
                    ${fitnessBarHtml(fit, avail)}
                    <span class="md-rating">${escapeHtml(String(p.Rating ?? ""))}</span>
                  </div>
                  <button type="button" class="md-move" data-drop-kind="bench" data-drop-slot="${i}" aria-label="Move ${escapeHtml(
                    p.Name || "player"
                  )} back to the squad">−</button>
                </div>`;
              })
              .join("")}
          </div>
          ${restHtml}
          ${picker}
        </div>
        <div data-md="squad" hidden>
          <div class="md-avail-head">
            <h2>Squad</h2>
            <p>${escapeHtml(
              focusFx ? `${vsLine(focusFx, nameMap)} · ${kickText}` : "No scheduled match"
            )}</p>
          </div>
          <p class="md-squad-note">League this season. Tap a player for the last five matches.</p>
          ${squadGroups || `<p class="empty">No players found.</p>`}
          ${
            formPlayerId
              ? formSheetHtml(
                  byId.get(String(formPlayerId)),
                  formPack.seasonByPlayer.get(String(formPlayerId)),
                  formPack.formByPlayer.get(String(formPlayerId)) || []
                )
              : ""
          }
        </div>
      `;
      applyMatchTab();

      body.querySelectorAll("[data-form-player]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          if (e.target.closest("a.gpsl-player-link")) return;
          formPlayerId = btn.dataset.formPlayer;
          void paint();
        });
      });
      body.querySelector("[data-form-close]")?.addEventListener("click", () => {
        formPlayerId = null;
        void paint();
      });

      body.querySelectorAll("[data-cycle]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const next = open[focusIndex + Number(btn.dataset.cycle)];
          if (!next) return;
          selectedFixtureId = next.id;
          pickTarget = null;
          moveFrom = null;
          formPlayerId = null;
          void paint();
        });
      });

      function currentSideCapture() {
        const positions = {};
        const labels = {};
        const pitch = new Map();
        for (const slot of slots) {
          positions[slot.id] = { x: Number(slot.x) || 50, y: Number(slot.y) || 50 };
          labels[slot.id] = slot.label || slot.id;
          pitch.set(String(slot.id), pitchPlayers.get(String(slot.id)) || null);
        }
        return captureFluidSide(formationId, positions, labels, pitch);
      }

      function layoutWithFluid(baseLayout) {
        const layout =
          baseLayout && typeof baseLayout === "object" ? { ...baseLayout } : {};
        if (fluidOn && fluidOther) {
          const onPitch = [...pitchPlayers.values()].filter(Boolean);
          const hidden = cloneFluidSide(fluidOther);
          hidden.players = syncFluidPlayers(hidden.players, onPitch, hidden.labels);
          fluidOther = hidden;
          layout.fluid = fluidBlockPayload(activeFluidSide, hidden);
        } else {
          delete layout.fluid;
        }
        return layout;
      }

      function templateLayout(id) {
        const formationId = id || DEFAULT_FORMATION_ID;
        const layout = resolveMatchdayPitchLayout({ formation_id: formationId }, formationId);
        if (layout.positions?.GK) layout.positions.GK = { ...layout.positions.GK, y: APP_GK_Y };
        return buildPitchLayoutPayload(layout.positions, layout.labels, layout.formationId);
      }

      async function persistSelection() {
        const payload = [];
        for (const slot of slots) {
          const p = pitchPlayers.get(String(slot.id));
          if (!p) continue;
          payload.push({
            player_id: String(p.Konami_ID),
            slot_kind: "pitch",
            pitch_slot: String(slot.id),
            sort_order: slots.indexOf(slot),
          });
        }
        bench.forEach((p, i) => {
          if (!p) return;
          payload.push({
            player_id: String(p.Konami_ID),
            slot_kind: "bench",
            sort_order: i,
          });
        });
        const base = chosenFormationId
          ? templateLayout(chosenFormationId)
          : pitchPack.pitchLayout;
        await saveAppMatchdaySquad({
          fixtureId: focusId,
          slots: payload,
          pitchLayout: layoutWithFluid(layoutWithCurrentLabels(base)),
        });
      }

      function layoutWithCurrentLabels(baseLayout) {
        const layout =
          baseLayout && typeof baseLayout === "object" ? { ...baseLayout } : {};
        for (const slot of slots) {
          const id = String(slot.id);
          const prev = layout[id] && typeof layout[id] === "object" ? layout[id] : {};
          layout[id] = {
            ...prev,
            x: Number(slot.x) || 50,
            y: Number(slot.y) || 50,
            label: slot.label || id,
          };
        }
        if (!layout.formation_id && !layout.formationId) layout.formation_id = formationId;
        return layout;
      }

      function currentSlotLabels() {
        const labels = {};
        for (const slot of slots) labels[String(slot.id)] = slot.label || slot.id;
        return labels;
      }

      function closeRoleMenu() {
        document.querySelectorAll(".md-role-backdrop, .md-role-menu").forEach((el) => el.remove());
      }

      function openRoleMenu(slotId, anchor) {
        closeRoleMenu();
        const slot = slots.find((row) => String(row.id) === String(slotId));
        if (!slot) return;
        const formation = getSelectableFormation(formationId);
        const options = slotRoleOptions(formation, slotId, slot.label);
        const locked = options.length <= 1;
        const backdrop = document.createElement("button");
        backdrop.type = "button";
        backdrop.className = "md-role-backdrop";
        backdrop.setAttribute("aria-label", "Close role menu");
        const menu = document.createElement("div");
        menu.className = "md-role-menu";
        menu.innerHTML =
          `<div class="md-role-title">${
            locked ? "Role locked" : "Change role"
          } — ${escapeHtml(slot.label || slotId)}</div>` +
          (locked
            ? `<p class="md-role-note">This slot is locked for the selected formation.</p>`
            : "") +
          `<div class="md-role-grid">${options
            .map(
              (label) =>
                `<button type="button" class="md-role-option${
                  String(slot.label).toUpperCase() === String(label).toUpperCase() ? " is-on" : ""
                }" data-role-pick="${escapeHtml(label)}">${escapeHtml(label)}</button>`
            )
            .join("")}</div>`;
        document.body.appendChild(backdrop);
        document.body.appendChild(menu);
        const box = anchor.getBoundingClientRect();
        const menuW = menu.offsetWidth || 220;
        const menuH = menu.offsetHeight || 160;
        let left = box.left + box.width / 2 - menuW / 2;
        let top = box.bottom + 6;
        if (top + menuH > window.innerHeight - 8) top = Math.max(8, box.top - menuH - 6);
        left = Math.max(8, Math.min(left, window.innerWidth - menuW - 8));
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;

        const showMenuError = (text) => {
          let note = menu.querySelector(".md-role-error");
          if (!note) {
            note = document.createElement("p");
            note.className = "md-role-error";
            menu.appendChild(note);
          }
          note.textContent = text;
          setStatus(status, text, true);
        };

        let busy = false;
        const applyPick = async (raw) => {
          if (busy) return;
          const next = String(raw || "").toUpperCase();
          if (locked || next === String(slot.label || "").toUpperCase()) {
            closeRoleMenu();
            return;
          }
          const blocked = pitchRoleChangeBlockedReason(currentSlotLabels(), slotId, next);
          if (blocked) {
            showMenuError(blocked);
            return;
          }
          const previousLabels = currentSlotLabels();
          const paired = pairedRoleLabels(formation, previousLabels, slotId, next);
          for (const row of slots) {
            const id = String(row.id);
            if (paired[id]) row.label = paired[id];
          }
          const rules = validateOwnerPitchLabels(formation, currentSlotLabels());
          if (!rules.ok) {
            for (const row of slots) {
              const id = String(row.id);
              if (previousLabels[id]) row.label = previousLabels[id];
            }
            showMenuError(rules.message);
            return;
          }
          busy = true;
          closeRoleMenu();
          mdTab = "lineup";
          try {
            await persistSelection();
            await paint();
          } catch (err) {
            for (const row of slots) {
              const id = String(row.id);
              if (previousLabels[id]) row.label = previousLabels[id];
            }
            await paint();
            setStatus(
              document.querySelector("#mdStatus"),
              err?.message || "Could not save the lineup",
              true
            );
          }
        };

        backdrop.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          closeRoleMenu();
        });
        menu.querySelectorAll("[data-role-pick]").forEach((btn) => {
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            void applyPick(btn.getAttribute("data-role-pick"));
          });
        });
      }

      body.querySelector("#mdFormation")?.addEventListener("change", async (e) => {
        const nextId = String(e.target.value || DEFAULT_FORMATION_ID);
        const nextSlots = slotsFromLayout({ formation_id: nextId });
        const nextIds = new Set(nextSlots.map((s) => String(s.id)));
        const moved = [];
        for (const [slot, player] of [...pitchPlayers.entries()]) {
          if (!nextIds.has(String(slot))) {
            pitchPlayers.delete(slot);
            if (player) moved.push(player);
          }
        }
        for (const player of moved) {
          const empty = bench.findIndex((p) => !p);
          if (empty >= 0) bench[empty] = player;
        }
        chosenFormationId = nextId;
        pickTarget = null;
        moveFrom = null;
        mdTab = "lineup";
        const payload = [];
        nextSlots.forEach((slot, i) => {
          const player = pitchPlayers.get(String(slot.id));
          if (!player) return;
          payload.push({
            player_id: String(player.Konami_ID),
            slot_kind: "pitch",
            pitch_slot: String(slot.id),
            sort_order: i,
          });
        });
        bench.forEach((player, i) => {
          if (!player) return;
          payload.push({
            player_id: String(player.Konami_ID),
            slot_kind: "bench",
            sort_order: i,
          });
        });
        try {
          const base = templateLayout(nextId);
          if (fluidOn && fluidOther) {
            const onPitch = [...pitchPlayers.values()].filter(Boolean);
            const hidden = cloneFluidSide(fluidOther);
            hidden.players = syncFluidPlayers(hidden.players, onPitch, hidden.labels);
            fluidOther = hidden;
            base.fluid = fluidBlockPayload(activeFluidSide, hidden);
          }
          await saveAppMatchdaySquad({
            fixtureId: focusId,
            slots: payload,
            pitchLayout: base,
          });
          chosenFormationId = null;
        } catch (err) {
          setStatus(status, err?.message || "Could not save the formation", true);
        }
        await paint();
      });

      body.querySelector("#mdFluid")?.addEventListener("change", async (e) => {
        mdTab = "lineup";
        if (e.target.checked) {
          const snap = currentSideCapture();
          fluidOn = true;
          activeFluidSide = "defensive";
          fluidOther = cloneFluidSide(snap);
        } else {
          fluidOn = false;
          fluidOther = null;
        }
        try {
          await persistSelection();
        } catch (err) {
          setStatus(status, err?.message || "Could not save Fluid", true);
        }
        await paint();
      });

      body.querySelector(".md-fluid-flip")?.addEventListener("click", async (e) => {
        const btn = e.target.closest("[data-fluid-side]");
        if (!btn || !fluidOn || !fluidOther) return;
        const side = btn.dataset.fluidSide;
        if (side !== "defensive" && side !== "attacking") return;
        if (side === activeFluidSide) return;
        const leaving = currentSideCapture();
        const arriving = cloneFluidSide(fluidOther);
        arriving.labels = conformPitchLabelsForFormation(
          arriving.formationId,
          arriving.labels
        );
        const onPitch = [...pitchPlayers.values()].filter(Boolean);
        arriving.players = syncFluidPlayers(arriving.players, onPitch, arriving.labels);
        const nextLayout = buildPitchLayoutPayload(
          arriving.positions,
          arriving.labels,
          arriving.formationId
        );
        const nextSlots = slotsFromLayout(nextLayout);
        const nextPitch = new Map();
        for (const slot of nextSlots) {
          const pid = arriving.players?.[slot.id] ? String(arriving.players[slot.id]) : "";
          const player = pid ? byId.get(pid) : null;
          if (player) nextPitch.set(String(slot.id), player);
        }
        const used = new Set(
          [...nextPitch.values()].map((player) => String(player.Konami_ID))
        );
        const nextBench = bench.slice();
        for (let i = 0; i < nextBench.length; i += 1) {
          if (nextBench[i] && used.has(String(nextBench[i].Konami_ID))) nextBench[i] = null;
        }
        for (const player of onPitch) {
          if (used.has(String(player.Konami_ID))) continue;
          const empty = nextBench.findIndex((row) => !row);
          if (empty >= 0) nextBench[empty] = player;
        }
        const payload = [];
        nextSlots.forEach((slot, i) => {
          const player = nextPitch.get(String(slot.id));
          if (!player) return;
          payload.push({
            player_id: String(player.Konami_ID),
            slot_kind: "pitch",
            pitch_slot: String(slot.id),
            sort_order: i,
          });
        });
        nextBench.forEach((player, i) => {
          if (!player) return;
          payload.push({
            player_id: String(player.Konami_ID),
            slot_kind: "bench",
            sort_order: i,
          });
        });
        nextLayout.fluid = fluidBlockPayload(side, leaving);
        mdTab = "lineup";
        chosenFormationId = null;
        try {
          await saveAppMatchdaySquad({
            fixtureId: focusId,
            slots: payload,
            pitchLayout: nextLayout,
          });
        } catch (err) {
          setStatus(status, err?.message || "Could not switch Fluid shape", true);
        }
        await paint();
      });

      function playerAt(target) {
        if (!target) return null;
        if (target.kind === "pitch") return pitchPlayers.get(String(target.slot)) || null;
        return bench[Number(target.slot)] || null;
      }

      function setAt(target, player) {
        if (!target) return;
        if (target.kind === "pitch") {
          if (player) pitchPlayers.set(String(target.slot), player);
          else pitchPlayers.delete(String(target.slot));
          return;
        }
        bench[Number(target.slot)] = player || null;
      }

      function clearPlayer(id) {
        for (const [slot, placed] of [...pitchPlayers.entries()]) {
          if (String(placed?.Konami_ID) === String(id)) pitchPlayers.delete(slot);
        }
        for (let i = 0; i < bench.length; i += 1) {
          if (String(bench[i]?.Konami_ID) === String(id)) bench[i] = null;
        }
      }

      async function saveLineup(note) {
        pickTarget = null;
        moveFrom = null;
        mdTab = "lineup";
        try {
          await persistSelection();
          await paint();
          if (note) setStatus(status, note, false);
        } catch (err) {
          setStatus(status, err?.message || "Could not save the lineup", true);
        }
      }

      body.querySelectorAll("[data-role-slot]").forEach((label) => {
        label.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openRoleMenu(label.dataset.roleSlot, label);
        });
      });

      body.querySelectorAll("[data-pick-kind]").forEach((btn) => {
        const runPick = async () => {
          const target = { kind: btn.dataset.pickKind, slot: btn.dataset.pickSlot };
          const occupant = playerAt(target);
          if (moveFrom) {
            if (moveFrom.kind === target.kind && String(moveFrom.slot) === String(target.slot)) {
              moveFrom = null;
              void paint();
              return;
            }
            const moving = playerAt(moveFrom);
            if (!moving) {
              moveFrom = null;
              void paint();
              return;
            }
            setAt(moveFrom, occupant);
            setAt(target, moving);
            await saveLineup();
            return;
          }
          if (occupant) {
            moveFrom = target;
            pickTarget = null;
            mdTab = "lineup";
            void paint();
            return;
          }
          pickTarget = target;
          moveFrom = null;
          mdTab = "lineup";
          void paint();
        };
        btn.addEventListener("click", (e) => {
          if (e.target.closest("a.gpsl-player-link")) return;
          void runPick();
        });
        btn.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          if (e.target.closest("a.gpsl-player-link")) return;
          e.preventDefault();
          void runPick();
        });
      });
      body.querySelector("[data-pick-close]")?.addEventListener("click", () => {
        pickTarget = null;
        void paint();
      });
      body.querySelectorAll("[data-drop-kind]").forEach((btn) => {
        btn.addEventListener("click", async (event) => {
          event.stopPropagation();
          const target = { kind: btn.dataset.dropKind, slot: btn.dataset.dropSlot };
          const player = playerAt(target);
          if (!player) return;
          if (target.kind === "bench") {
            setAt(target, null);
            await saveLineup();
            return;
          }
          const empty = bench.findIndex((row) => !row);
          setAt(target, null);
          if (empty >= 0) {
            bench[empty] = player;
            await saveLineup();
            return;
          }
          await saveLineup("The substitutes are full, so this player went back to the squad.");
        });
      });
      body.querySelectorAll("[data-add-bench]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const player = byId.get(String(btn.dataset.addBench));
          if (!player) return;
          const empty = bench.findIndex((row) => !row);
          if (empty < 0) {
            setStatus(status, "The substitutes are full.", true);
            return;
          }
          clearPlayer(player.Konami_ID);
          bench[empty] = player;
          await saveLineup();
        });
      });
      body.querySelectorAll("[data-pick-player]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!pickTarget) return;
          const player = byId.get(String(btn.dataset.pickPlayer));
          if (!player) return;
          const occupant = playerAt(pickTarget);
          clearPlayer(player.Konami_ID);
          if (occupant) {
            const empty = bench.findIndex((row) => !row);
            if (pickTarget.kind === "pitch" && empty >= 0) bench[empty] = occupant;
          }
          setAt(pickTarget, player);
          await saveLineup();
        });
      });

      const checklistHost = body.querySelector("#mdChecklist");
      if (checklistHost && selectedIsLive && liveFx?.my_checked_in) {
        const checklistFx = {
          fixture_id: liveId,
          agreed_kickoff_at: liveFx.agreed_kickoff_at || liveFx.kickoff_at || null,
          gpsl_month: liveFx.gpsl_month,
          competition_type: liveFx.competition_type,
          cup_code: liveFx.cup_code,
          cup_round: liveFx.cup_round,
          cup_leg: liveFx.cup_leg,
          steps: [{ key: "checkin", state: "done" }],
        };
        try {
          await loadMatchdayRecordingTicks([checklistFx]);
        } catch (err) {
          console.warn("match checklist ticks", err);
        }
        const block = renderMatchdayRecordingBlock(checklistFx, { omitResultLink: true });
        checklistHost.hidden = false;
        checklistHost.innerHTML =
          block ||
          `<p class="md-ready">Pre-match checklist is closed for this kick-off.</p>`;
        bindMatchdayRecordingTicks(checklistHost, () => {
          void paint();
        });
      }

      const checkBtn = body.querySelector("#mdCheckIn");
      if (checkBtn && selectedIsLive) {
        checkBtn.addEventListener("click", async () => {
          checkBtn.disabled = true;
          checkBtn.textContent = "Checking in…";
          try {
            await fixtureCheckIn(liveId);
            await paint();
          } catch (err) {
            const msg = err?.message || "Could not check in.";
            if (isSquadCheckinBlockMessage(msg)) {
              location.hash = siteMatchdayHref(liveId, { checkinFix: true });
            }
            setStatus(status, msg, true);
            checkBtn.disabled = false;
            checkBtn.textContent = "Check in";
          }
        });
      }

      clearRefresh();
      if (selectedIsLive && !pickTarget && !moveFrom) {
        refreshTimer = setInterval(() => {
          void paint();
        }, 30_000);
      }
    } catch (err) {
      setStatus(status, err?.message || "Could not load matchday", true);
    }
  }

  const obs = new MutationObserver(() => {
    if (!document.body.contains(body)) {
      clearRefresh();
      obs.disconnect();
    }
  });
  obs.observe(document.body, { childList: true, subtree: true });

  await paint();
}
