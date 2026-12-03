import { supabase, initGlobal } from "./global.js";
import { initGpslInfoTips } from "./gpsl_info_tips.js";
import { loadClubsMap, fullClubName, clubPageHref, clubBadgeImgHtml } from "./clubs_lookup.js";
import { formatMoney, leagueBadgeHtml } from "./competition.js";
import { escapePlayerHtml, playerNameLinkHtml, playerThumbLinkHtml } from "./player_links.js";
import { trophyImageForCup } from "./trophy_assets.js?v=20261201-championship4";
import { renderChallengesIntro } from "./challenges_rules.js";
import { challengeStatDescription } from "./challenge_labels.js?v=20261201-challenge-hover";

let standingsData = null;
let myClubShort = null;
let activeStandingsTab = "overall";
let activeCatalogPhase = "start";
/** challenge_id -> win story rows from competition_challenge_win_stories */
let winStories = new Map();
/** window_phase -> big-prize winner row */
let bigPrizeWinnerByPhase = new Map();
/** Big-prize race targets (required_to_win), keyed by window_phase. */
let raceRequiredByPhase = { start: null, mid: null };
/** Active challenge counts per window (catalogue size). */
let raceActiveByPhase = { start: 0, mid: 0 };

function windowLabel(phase) {
  if (phase === "mid") return "Mid-season";
  if (phase === "start") return "Start of season";
  return phase || "—";
}

function packDisplayName(pack) {
  return (
    pack?.pack_name ||
    (pack?.window_phase === "mid"
      ? "Mid-Season Challenge Prize"
      : "Start of Season Challenge Prize")
  );
}

function splitByPhase(items) {
  const start = [];
  const mid = [];
  for (const item of items || []) {
    if (item.window_phase === "mid") mid.push(item);
    else start.push(item);
  }
  return { start, mid };
}

/** Big prize stays claimable until the latest challenge deadline in that phase. */
function phaseWindowOpen(progressItems, phase) {
  const rows = (progressItems || []).filter((c) => c.window_phase === phase);
  if (!rows.length) return null;
  return rows.some((c) => !c.expired);
}

document.addEventListener("DOMContentLoaded", async () => {
  initGpslInfoTips();
  renderChallengesIntro();
  await initGlobal();
  await loadClubsMap();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  const { data: club } = await supabase
    .from("Clubs")
    .select("ShortName")
    .eq("owner_id", user.id)
    .maybeSingle();

  const clubShort = club?.ShortName || null;
  myClubShort = clubShort;
  document.title = clubShort
    ? `Season challenges — ${fullClubName(clubShort) || clubShort}`
    : "Season challenges";

  // Progress is only needed for big-prize open/closed status
  let progressItems = [];
  if (clubShort) {
    const { data } = await supabase.rpc("competition_challenge_club_progress", {
      p_club_short_name: clubShort,
    });
    progressItems = data?.challenges || [];
  }

  bindStandingsTabs();
  bindCatalogTabs();

  // Race targets first so standings never fall back to catalogue size (e.g. 10).
  await loadRaceTargets();
  await loadWinStories();
  await Promise.all([loadBigPrizePacks(progressItems), loadStandings()]);
  await loadCatalog();
});

function applyPackRaceRow(p) {
  if (!p?.window_phase) return;
  const phase = p.window_phase === "mid" ? "mid" : "start";
  const active = Number(p.active_challenges);
  if (Number.isFinite(active) && active >= 0) {
    raceActiveByPhase[phase] = active;
  }
  const req = Number(p.required_to_win);
  if (Number.isFinite(req) && req > 0) {
    raceRequiredByPhase[phase] = req;
  }
}

/**
 * Resolve big-prize N for each window (e.g. 6), independent of standings RPC.
 * Tolerates older DBs missing required_to_win / the RPC (run
 * challenge_required_to_win_expose_20261022.sql).
 */
async function loadRaceTargets() {
  raceRequiredByPhase = { start: null, mid: null };
  raceActiveByPhase = { start: 0, mid: 0 };

  const seasonId = await loadCurrentSeasonId();

  // Prefer columns that exist on current DB; fall back if view is outdated
  let packs = null;
  {
    const full = await supabase
      .from("competition_challenge_period_packs_public")
      .select("window_phase, required_to_win, active_challenges");
    if (!full.error) {
      packs = full.data;
    } else {
      const basic = await supabase
        .from("competition_challenge_period_packs_public")
        .select("window_phase");
      if (!basic.error) packs = basic.data;
    }
  }
  for (const p of packs || []) applyPackRaceRow(p);

  if (seasonId) {
    for (const phase of ["start", "mid"]) {
      const { data, error } = await supabase.rpc("competition_challenge_required_to_win", {
        p_season_id: seasonId,
        p_window_phase: phase,
      });
      if (error) continue;
      const n = Number(data);
      if (Number.isFinite(n) && n > 0) {
        raceRequiredByPhase[phase] = n;
      }
    }
  }
}

async function loadCurrentSeasonId() {
  const { data } = await supabase
    .from("competition_season_public")
    .select("id")
    .eq("is_current", true)
    .maybeSingle();
  return data?.id ?? null;
}

async function loadBigPrizeWinners(seasonId) {
  if (!seasonId) {
    bigPrizeWinnerByPhase = new Map();
    return bigPrizeWinnerByPhase;
  }
  const { data, error } = await supabase
    .from("competition_challenge_period_bonus_awarded")
    .select("window_phase, club_short_name, amount, awarded_at, pack_snapshot")
    .eq("season_id", seasonId);

  if (error) {
    console.warn("big prize winners:", error.message);
    bigPrizeWinnerByPhase = new Map();
    return bigPrizeWinnerByPhase;
  }

  const map = new Map();
  for (const row of data || []) {
    map.set(row.window_phase, row);
  }
  bigPrizeWinnerByPhase = map;
  return map;
}

/** Prefer the Nth challenge completion time when stored on the award. */
function bigPrizeFinishedAt(winner) {
  const finish = winner?.pack_snapshot?.finished_at || winner?.pack_snapshot?.nth_completed_at;
  if (finish) return finish;
  return winner?.awarded_at || null;
}

function fallbackPackHtml(p) {
  const pack = p.pack || {};
  const med = (pack.medical_tokens || []).map((n) => `${n}-match`).join(", ") || "—";
  const disc = (pack.fee_discounts || []).map((n) => `${n}%`).join(", ") || "—";
  const appeals = pack.appeal_cards ?? 0;
  const drafts = pack.draft_tokens ?? 0;
  const credits = Number(pack.owner_credits || 0);
  return `Cash ${formatMoney(Number(p.cash_amount || 0))}` +
    (credits > 0 ? ` · Owner credits ${formatMoney(credits)}` : "") +
    ` · Medical: ${med} · Transfer discounts: ${disc} · Appeal cards: ${appeals} · Draft tokens: ${drafts}`;
}

function renderBigPrizeCard(pack, winner, windowOpen) {
  const label = packDisplayName(pack);
  const phase = pack.window_phase;
  const phaseName = windowLabel(phase).toLowerCase();
  const summary = pack.pack_summary || fallbackPackHtml(pack);
  let statusHtml;

  if (winner?.club_short_name) {
    const clubName = fullClubName(winner.club_short_name) || winner.club_short_name;
    const finishedAt = bigPrizeFinishedAt(winner);
    const when = finishedAt
      ? new Date(finishedAt).toLocaleString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Europe/London",
        })
      : "";
    statusHtml = `<div class="prize-status-won">
      Won by <b>${clubName}</b>
      ${winner.amount != null ? ` · ${formatMoney(Number(winner.amount))}` : ""}
      ${when ? ` · completed ${when}` : ""}
      <div class="challenge-meta" style="margin-top:4px;">
        ${
          phase === "start"
            ? `The pack has been claimed. Remaining challenges in this window still pay ${formatMoney(1000000)} each.`
            : "The pack has been claimed. Remaining challenges in this window still pay their own cash prizes."
        }
      </div>
    </div>`;
  } else if (windowOpen === false) {
    statusHtml = `<div class="prize-status-closed">
      Not claimed — the ${phaseName} window closed with no winner.
    </div>`;
  } else {
    statusHtml = `<div class="prize-status-open">
      Still available — first club to complete ${
        pack.required_to_win && pack.active_challenges
          ? `${pack.required_to_win} of the ${pack.active_challenges}`
          : pack.required_to_win
            ? pack.required_to_win
            : "all"
      } ${phaseName} challenges wins.
      Hitting the target after a winner is declared does not award this pack.
    </div>`;
  }

  return `<div class="big-prize-card">
    <span class="window-tag ${phase === "mid" ? "mid" : "start"}">${windowLabel(phase)}</span>
    <div style="margin-top:8px;"><b>${label}</b></div>
    <div class="challenge-meta" style="margin-top:6px;">${summary}</div>
    ${statusHtml}
  </div>`;
}

async function loadBigPrizePacks(progressItems = []) {
  const el = document.getElementById("challengeBigPrize");
  if (!el) return;

  const seasonId = await loadCurrentSeasonId();
  const winners = await loadBigPrizeWinners(seasonId);

  const { data, error } = await supabase
    .from("competition_challenge_period_packs_public")
    .select("*")
    .order("window_phase");

  let packs = data;
  if (error || !packs?.length) {
    const { data: fallback, error: err2 } = await supabase
      .from("competition_challenge_period_pack")
      .select("window_phase, cash_amount, pack, pack_name")
      .order("window_phase");
    if (err2 || !fallback?.length) {
      el.innerHTML =
        "Big prize packs not loaded yet — admin must run prize-pack SQL and set packs on Season challenges.";
      return;
    }
    packs = fallback;
  }

  const ordered = ["start", "mid"].map((phase) => {
    const pack = packs.find((p) => p.window_phase === phase);
    return pack || { window_phase: phase, pack_summary: "Pack not configured yet." };
  });

  for (const p of ordered) {
    const phase = p.window_phase === "mid" ? "mid" : "start";
    const req = Number(p.required_to_win);
    if (Number.isFinite(req) && req > 0) {
      raceRequiredByPhase[phase] = req;
    }
    const active = Number(p.active_challenges);
    if (Number.isFinite(active) && active >= 0) {
      raceActiveByPhase[phase] = active;
    }
  }

  el.innerHTML = ordered
    .map((p) =>
      renderBigPrizeCard(
        p,
        winners.get(p.window_phase),
        phaseWindowOpen(progressItems, p.window_phase)
      )
    )
    .join("");

  if (standingsData) renderStandings();
}

function formatUk(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
}

function storiesForChallenge(challengeId) {
  return winStories.get(String(challengeId)) || [];
}

function firstStory(challengeId) {
  const wins = storiesForChallenge(challengeId);
  if (!wins.length) return null;
  return [...wins].sort((a, b) => {
    const delta = new Date(a.awarded_at) - new Date(b.awarded_at);
    if (delta) return delta;
    return String(a.club_short_name).localeCompare(String(b.club_short_name));
  })[0];
}

function storiesForClubPhase(club, phase) {
  const rows = [];
  for (const list of winStories.values()) {
    for (const row of list) {
      if (row.club_short_name === club && row.window_phase === phase) rows.push(row);
    }
  }
  rows.sort((a, b) => new Date(a.awarded_at) - new Date(b.awarded_at));
  return rows;
}

function winPlayerHtml(player) {
  const bits = [];
  const goals = Number(player.goals || 0);
  const assists = Number(player.assists || 0);
  const potm = Number(player.potm || 0);
  if (goals > 0) bits.push(`${goals} ${goals === 1 ? "goal" : "goals"}`);
  if (assists > 0) bits.push(`${assists} ${assists === 1 ? "assist" : "assists"}`);
  if (potm > 0) bits.push(`${potm} POTM`);
  if (player.rating != null && player.rating !== "") bits.push(`OVR ${player.rating}`);
  if (player.age != null && player.age !== "") bits.push(`Age ${player.age}`);
  if (player.nation) bits.push(String(player.nation));
  const note = player.note ? `<br>${escapePlayerHtml(player.note)}` : "";
  return `<div class="win-player">
    ${playerThumbLinkHtml(player.konami_id, {
      className: "win-player-img",
      alt: player.name || "Player",
    })}
    <div>
      <div class="win-player-name">${playerNameLinkHtml(player.konami_id, player.name || "Player")}</div>
      <div class="challenge-meta">${escapePlayerHtml(bits.join(" · "))}${note}</div>
    </div>
  </div>`;
}

function compMarkHtml(ev) {
  const cupCode = String(ev.cup_code || "").trim().toLowerCase();
  if (ev.competition === "cup" || cupCode) {
    const src = trophyImageForCup(cupCode);
    const title = (cupCode || "cup").replace(/_/g, " ");
    if (!src) return `<span class="win-comp-fallback" title="${escapePlayerHtml(title)}">Cup</span>`;
    return `<img class="win-comp-mark" src="${src}" alt="" title="${escapePlayerHtml(title)}">`;
  }
  return leagueBadgeHtml(ev.division, { size: "sm" });
}

function winEventHtml(ev) {
  const home = fullClubName(ev.home) || ev.home || "";
  const away = fullClubName(ev.away) || ev.away || "";
  const meta = [ev.month, ev.matchday ? `MD${ev.matchday}` : ""]
    .filter(Boolean)
    .join(" · ");
  return `<li class="win-scoreline">
    <span class="win-score-meta">${escapePlayerHtml(meta)}</span>
    <span class="win-score-side win-score-side--home">${clubBadgeImgHtml(ev.home, { className: "club-badge-thumb win-crest" })}<span class="win-score-name">${escapePlayerHtml(home)}</span></span>
    <span class="win-score-num">${ev.home_goals}–${ev.away_goals}</span>
    <span class="win-score-side win-score-side--away"><span class="win-score-name">${escapePlayerHtml(away)}</span>${clubBadgeImgHtml(ev.away, { className: "club-badge-thumb win-crest" })}</span>
    ${compMarkHtml(ev)}
  </li>`;
}

function winStoryHtml(story) {
  const club = fullClubName(story.club_short_name) || story.club_name || story.club_short_name;
  const href = clubPageHref(story.club_short_name);
  const clubHtml = href
    ? `<a href="${href}">${escapePlayerHtml(club)}</a>`
    : escapePlayerHtml(club);
  const when = formatUk(story.awarded_at);
  const events = (story.events || []).map(winEventHtml).join("");
  const players = (story.players || []).map(winPlayerHtml).join("");
  const moreEvents = Number(story.more_events || 0);
  const morePlayers = Number(story.more_players || 0);
  return `<div class="win-story">
    <div class="win-who">${clubHtml}${when ? ` · ${escapePlayerHtml(when)}` : ""}${
      story.amount != null ? ` · ${formatMoney(Number(story.amount))}` : ""
    }</div>
    ${story.detail ? `<p class="win-detail">${escapePlayerHtml(story.detail)}</p>` : ""}
    ${events ? `<ul class="win-events">${events}</ul>` : ""}
    ${moreEvents > 0 ? `<p class="win-more">+ ${moreEvents} more</p>` : ""}
    ${players ? `<div class="win-players">${players}</div>` : ""}
    ${morePlayers > 0 ? `<p class="win-more">+ ${morePlayers} more players</p>` : ""}
  </div>`;
}

function renderChallengeCard(c, story) {
  const phaseClass = c.window_phase === "mid" ? "mid" : "start";
  const monthLine =
    c.gpsl_month_from_label
      ? `${escapePlayerHtml(c.gpsl_month_from_label)}–${escapePlayerHtml(c.gpsl_month_to_label)}<br>`
      : "";
  const target = c.stat_type
    ? `${escapePlayerHtml(challengeStatDescription(c.stat_type, c.target_value, c.stat_param, c.gpsl_month_from, c.gpsl_month_to))} · `
    : "";
  return `
    <div class="challenge-card${story ? " won" : ""}">
      <span class="window-tag ${phaseClass}">${windowLabel(c.window_phase)}</span>
      <h3>${escapePlayerHtml(c.title || story?.title || "Challenge")}</h3>
      <p class="challenge-meta">
        ${monthLine}
        ${target}Prize ${formatMoney(Number(c.prize_amount || story?.amount || 0))}
      </p>
      ${story ? winStoryHtml(story) : ""}
    </div>
  `;
}

function renderChallengeCards(items) {
  return items
    .map((c) => renderChallengeCard(c, firstStory(c.id)))
    .join("");
}

function packPathHtml(items, phase) {
  const winner = bigPrizeWinnerByPhase.get(phase);
  if (!winner?.club_short_name) return "";
  const need = raceRequired(phase) || 6;
  const rows = storiesForClubPhase(winner.club_short_name, phase).slice(0, need);
  if (!rows.length) return "";
  const club = fullClubName(winner.club_short_name) || winner.club_short_name;
  const cards = rows
    .map((story) => {
      const challenge = items.find((item) => String(item.id) === String(story.challenge_id)) || {
        id: story.challenge_id,
        title: story.title,
        window_phase: phase,
        prize_amount: story.amount,
      };
      return renderChallengeCard(challenge, story);
    })
    .join("");
  return `<h3>How ${escapePlayerHtml(club)} won the pack</h3><div class="challenge-grid">${cards}</div>`;
}

function phaseCatalogHtml(items, phase, emptyMsg) {
  if (!items.length) return `<p class="phase-empty">${emptyMsg}</p>`;
  const lead = packPathHtml(items, phase);
  const heading = lead ? `<h3>First to each challenge</h3>` : "";
  return `${lead}${heading}<div class="challenge-grid">${renderChallengeCards(items)}</div>`;
}

function renderPhaseGrids(items, startId, midId, emptyMsg) {
  const { start, mid } = splitByPhase(items);
  const startEl = document.getElementById(startId);
  const midEl = document.getElementById(midId);
  if (startEl) startEl.innerHTML = phaseCatalogHtml(start, "start", emptyMsg);
  if (midEl) midEl.innerHTML = phaseCatalogHtml(mid, "mid", emptyMsg);
}

function bindCatalogTabs() {
  const tabs = document.getElementById("catalogTabs");
  if (!tabs) return;
  tabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".standings-tab");
    if (!btn) return;
    activeCatalogPhase = btn.dataset.phase === "mid" ? "mid" : "start";
    tabs.querySelectorAll(".standings-tab").forEach((t) => {
      t.classList.toggle("active", t === btn);
    });
    const startEl = document.getElementById("catalogStart");
    const midEl = document.getElementById("catalogMid");
    if (startEl) startEl.hidden = activeCatalogPhase !== "start";
    if (midEl) midEl.hidden = activeCatalogPhase !== "mid";
  });
}

async function loadWinStories() {
  winStories = new Map();
  const { data, error } = await supabase.rpc("competition_challenge_win_stories");
  if (error || !Array.isArray(data)) return;
  for (const row of data) {
    const id = String(row.challenge_id);
    if (!winStories.has(id)) winStories.set(id, []);
    winStories.get(id).push(row);
  }
}

async function loadCatalog() {
  const { data, error } = await supabase
    .from("competition_challenges_public")
    .select("*")
    .order("window_phase")
    .order("sort_order");

  if (error) {
    renderPhaseGrids(
      [],
      "catalogStart",
      "catalogMid",
      `Could not load challenge list (${error.message}).`
    );
    return;
  }

  if (!data?.length) {
    renderPhaseGrids(
      [],
      "catalogStart",
      "catalogMid",
      "No challenges configured for the current season."
    );
    return;
  }

  renderPhaseGrids(data, "catalogStart", "catalogMid", "No targets in this window.");
}

function bindStandingsTabs() {
  const tabs = document.getElementById("standingsTabs");
  if (!tabs) return;
  tabs.addEventListener("click", (e) => {
    const btn = e.target.closest(".standings-tab");
    if (!btn) return;
    activeStandingsTab = btn.dataset.tab || "overall";
    tabs.querySelectorAll(".standings-tab").forEach((t) => {
      t.classList.toggle("active", t === btn);
    });
    renderStandings();
  });
}

async function loadStandings() {
  const el = document.getElementById("challengeStandings");
  if (!el) return;

  const { data, error } = await supabase.rpc("competition_challenge_league_table", {
    p_season_id: null,
  });
  if (error) {
    el.innerHTML = `<p class="phase-empty">Could not load standings (${error.message}). Run the league-table SQL patch if this is a new function.</p>`;
    return;
  }

  standingsData = data;
  renderStandings();
}

function standingsRowsForTab(tab) {
  if (!standingsData) return { rows: [], total: 0, mode: tab };
  if (tab === "start") {
    return {
      rows: standingsData.start || [],
      total: Number(standingsData.start_total || 0),
      mode: "start",
    };
  }
  if (tab === "mid") {
    return {
      rows: standingsData.mid || [],
      total: Number(standingsData.mid_total || 0),
      mode: "mid",
    };
  }
  return {
    rows: standingsData.overall || [],
    total:
      Number(standingsData.start_total || 0) + Number(standingsData.mid_total || 0),
    mode: "overall",
  };
}

function raceRequired(phase) {
  const fromPack = raceRequiredByPhase[phase];
  if (Number.isFinite(fromPack) && fromPack > 0) return fromPack;

  if (phase === "start") {
    const n = Number(standingsData?.start_required);
    // Ignore values that are just the catalogue size when we know the catalogue
    const catalogue = Number(standingsData?.start_total || raceActiveByPhase.start || 0);
    if (Number.isFinite(n) && n > 0 && !(catalogue > 0 && n === catalogue && raceRequiredByPhase.start == null)) {
      // Prefer standings only if it looks like a real race target, or packs never loaded
      if (catalogue <= 0 || n < catalogue) return n;
    }
  }
  if (phase === "mid") {
    const n = Number(standingsData?.mid_required);
    const catalogue = Number(standingsData?.mid_total || raceActiveByPhase.mid || 0);
    if (Number.isFinite(n) && n > 0 && (catalogue <= 0 || n < catalogue)) return n;
  }
  return null;
}

function phaseCatalogue(phase) {
  if (phase === "start") {
    return Number(
      raceActiveByPhase.start ||
        standingsData?.start_total ||
        0
    );
  }
  if (phase === "mid") {
    return Number(raceActiveByPhase.mid || standingsData?.mid_total || 0);
  }
  return 0;
}

/** Race denominator for a window: big-prize N, never the full catalogue unless N is unknown. */
function phaseRaceTarget(phase) {
  const req = raceRequired(phase);
  const catalogue = phaseCatalogue(phase);
  if (catalogue <= 0) return 0;
  if (req != null && req > 0) return Math.min(req, catalogue);
  return catalogue;
}

function overallRaceTarget() {
  let sum = 0;
  if (phaseCatalogue("start") > 0) sum += phaseRaceTarget("start");
  if (phaseCatalogue("mid") > 0) sum += phaseRaceTarget("mid");
  return sum;
}

function racePct(done, required) {
  if (!required || required <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((100 * done) / required)));
}

function rowMetrics(row, mode) {
  if (mode === "start") {
    const catalogue = phaseCatalogue("start");
    const required = phaseRaceTarget("start");
    const done = Number(row.start_completed || 0);
    return {
      done,
      required,
      catalogue,
      pct: racePct(done, required),
      prize: Number(row.start_prize || 0),
    };
  }
  if (mode === "mid") {
    const catalogue = phaseCatalogue("mid");
    const required = phaseRaceTarget("mid");
    const done = Number(row.mid_completed || 0);
    return {
      done,
      required,
      catalogue,
      pct: racePct(done, required),
      prize: Number(row.mid_prize || 0),
    };
  }
  const required = overallRaceTarget();
  const done = Number(row.total_completed || 0);
  return {
    done,
    required,
    catalogue:
      phaseCatalogue("start") + phaseCatalogue("mid"),
    pct: racePct(done, required),
    prize: Number(row.total_prize || 0),
  };
}

function raceDoneLabel(m) {
  const done = m.done;
  const req = m.required;
  if (!req) return String(done);
  if (done > req) return `${done} (${req} for prize)`;
  return `${done}/${req}`;
}

function renderStandings() {
  const el = document.getElementById("challengeStandings");
  if (!el) return;

  const { rows, total, mode } = standingsRowsForTab(activeStandingsTab);
  if (!total) {
    const label =
      mode === "start"
        ? "No start-of-season challenges configured."
        : mode === "mid"
          ? "No mid-season challenges configured."
          : "No challenges configured for the current season.";
    el.innerHTML = `<p class="phase-empty">${label}</p>`;
    return;
  }

  if (!rows.length) {
    el.innerHTML = `<p class="phase-empty">No clubs found for this season.</p>`;
    return;
  }

  const body = rows
    .map((row, i) => {
      const m = rowMetrics(row, mode);
      const short = row.club_short_name;
      const name = fullClubName(short) || row.club_name || short;
      const isMe = myClubShort && short === myClubShort;
      const pct = Math.max(0, Math.min(100, m.pct));
      const barClass = pct >= 100 ? "progress-bar complete" : "progress-bar";
      const href = clubPageHref(short);
      const clubCell = href
        ? `<a href="${href}">${name}</a>`
        : name;
      const raceTitle =
        m.required > 0
          ? `${m.done} completed · big prize needs ${m.required}${
              m.catalogue > m.required ? ` of ${m.catalogue} available` : ""
            }`
          : `${m.done} completed`;

      return `<tr class="${isMe ? "me" : ""}">
        <td class="pos">${i + 1}</td>
        <td class="club">${clubCell}</td>
        <td class="num ch-toward" title="${raceTitle}">${raceDoneLabel(m)}</td>
        <td class="bar-cell">
          <span class="${barClass}" title="${pct}% of big-prize target"><span style="width:${pct}%"></span></span>
          <span class="pct-label">${pct}%</span>
        </td>
        <td class="num ch-prize">${m.prize > 0 ? formatMoney(m.prize) : "—"}</td>
      </tr>`;
    })
    .join("");

  const startRace = raceRequired("start");
  const midRace = raceRequired("mid");
  const reqNote =
    mode === "start" && startRace
      ? `Big prize: first to ${startRace} start challenges.`
      : mode === "mid" && midRace
        ? `Big prize: first to ${midRace} mid challenges.`
        : startRace || midRace
          ? `Big prize targets: start ${startRace || "—"}, mid ${midRace || "—"}.`
          : "";

  el.innerHTML = `
    <table class="league-table">
      <thead>
        <tr>
          <th class="pos">#</th>
          <th>Club</th>
          <th class="num">Toward prize</th>
          <th>Progress</th>
          <th class="num">Prizes won</th>
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>
    ${reqNote ? `<p class="standings-note" style="margin-top:10px;">${reqNote}</p>` : ""}
  `;
}
