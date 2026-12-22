/**
 * App player-draft walkthrough.
 * Runs on the native Player database and Player draft screens.
 * Stand-in players only. Nothing is saved.
 */

import { draftPhaseLabel, getDraftCountdownTick } from "../../draft_timeline.js";

const STORE_KEY = "gpslAppDraftWalk";
const START_KEY = "gpslAppDraftWalkStart";

export const APP_DRAFT_WALK_OPEN_ID = "91001001";
export const APP_DRAFT_WALK_RIVAL_ID = "91001002";

let active = false;
let stepIndex = 0;
let card = null;
let handlers = {};
let hashWatch = null;
let tickTimer = null;

const STEPS = [
  {
    page: "gpdb",
    text: "This is the app player draft. Look a free agent up on Player database, open them from there, then bid on the Player draft threads. A. Draft and R. Rival stand in for this walkthrough. Nothing is saved.",
    target: ".screen-head",
  },
  {
    page: "gpdb",
    text: "Use the player name box to look someone up. The search covers the whole database, not only this page.",
    target: "#gpSearch",
  },
  {
    page: "gpdb",
    text: "Player database is the full list. Free agents can be opened while the draft is live. Contracted players are view only here. These two stand-in free agents stay on screen for the walkthrough.",
    target: "#gpBody",
  },
  {
    page: "gpdb",
    text: "The draft line counts the live window. Day 1 opens at 19:00 UK. Day 2 cutoff is 18:00 UK. After that, opening a free agent from Player database locks. This clock is the walkthrough clock.",
    target: "#gpDraft",
  },
  {
    page: "gpdb",
    text: "Draft credits sit on that same line. You start at 0. Opening a free agent is how you earn the credits used later to join someone else’s thread.",
    target: "#gpDraft",
  },
  {
    page: "gpdb",
    text: "Bid on a free agent starts that player’s auction. Next opens the stand-in bid panel for A. Draft. The first club to bid opens the thread.",
    target: "#gpWalkOpenBid",
    enter: () => handlers.closeBid?.(),
  },
  {
    page: "gpdb",
    text: "Submit draft bid places the first bid and opens the auction. That first bid earns 2 credits. This walkthrough records the demo only. A. Draft then shows In Draft Auction, and the credit count moves to 2.",
    target: "#gpBid",
    enter: () => handlers.openBid?.(APP_DRAFT_WALK_OPEN_ID),
    leaveForward: () => handlers.markOpened?.(),
  },
  {
    page: "draft",
    text: "Player draft lists threads someone has already opened. It is not the full free-agent pool. New names still start from Player database. A. Draft is now on this list because the walkthrough opened that thread.",
    target: "#drBody",
    enter: () => handlers.closeBid?.(),
  },
  {
    page: "draft",
    text: "The Player draft line uses the same clocks: open, cutoff, then the random finish. After 18:00 UK the label moves toward the 18:50 random window. The exact finish second stays hidden until bidding locks.",
    target: "#drStatusLine",
  },
  {
    page: "draft",
    text: "Credits are earned minus used. Each first bid earns 2. Joining a thread someone else opened uses 1. Raising a bid on a thread you already joined does not use another credit.",
    target: "#drStatusLine",
  },
  {
    page: "draft",
    text: "R. Rival is already open. Riverside Demo holds the high bid. To bid on a player already on this page, open Bid. That join needs at least 1 credit, unless your club is already in the thread.",
    target: "#drWalkRivalBid",
    enter: () => handlers.closeBid?.(),
  },
  {
    page: "draft",
    text: "This is the app bid panel. Highest bid, leading club, and the minimum bid sit at the top. Place a bid above the current high. A max bid can auto-raise by ₿500,000 up to your ceiling.",
    target: "#drBid",
    enter: () => handlers.openBid?.(APP_DRAFT_WALK_RIVAL_ID),
  },
  {
    page: "draft",
    text: "Submit bid on this stand-in join spends 1 credit. After you are in, later raises do not spend another credit.",
    target: "#drBidGo",
    enter: () => handlers.openBid?.(APP_DRAFT_WALK_RIVAL_ID),
    leaveForward: () => handlers.markJoined?.(),
  },
  {
    page: "draft",
    text: "Cut-offs: Player database can open a free agent only from Day 1 19:00 UK until Day 2 18:00 UK. After 18:00 you cannot start a new free agent. Threads already open stay bidable until the secret finish between 18:50 and 18:59 UK. When bidding locks, the high bid wins.",
    target: "#drStatusLine",
    enter: () => handlers.closeBid?.(),
  },
  {
    page: "draft",
    text: "That is the app draft walkthrough. Fair play still applies: do not open threads or min-step probe just to force a rival’s max bid up. Finish returns the live app pages.",
    target: "#drBody",
  },
];

function currentPage() {
  const hash = String(location.hash || "").replace(/^#/, "");
  if (hash === "draft") return "draft";
  return "gpdb";
}

function readStore() {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStore(patch) {
  const prev = readStore() || {};
  const next = { ...prev, ...patch };
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function readAppDraftWalk() {
  return readStore();
}

export function clearAppDraftWalk() {
  try {
    sessionStorage.removeItem(STORE_KEY);
    sessionStorage.removeItem(START_KEY);
  } catch {
    /* ignore */
  }
}

function demoStart() {
  try {
    const raw = sessionStorage.getItem(START_KEY);
    if (raw) {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const start = new Date(Date.now() - 2 * 60 * 60 * 1000);
    sessionStorage.setItem(START_KEY, start.toISOString());
    return start;
  } catch {
    return new Date(Date.now() - 2 * 60 * 60 * 1000);
  }
}

export function appDraftWalkState() {
  const stored = readStore() || {};
  const step = Number.isInteger(stored.step) ? stored.step : stepIndex;
  const opened = stored.opened === true || step >= 7;
  const joined = stored.joined === true || step >= 13;
  return {
    opened,
    joined,
    earned: opened ? 2 : 0,
    used: joined ? 1 : 0,
    credits: (opened ? 2 : 0) - (joined ? 1 : 0),
  };
}

export function appDraftWalkPlayers() {
  return [
    {
      Konami_ID: APP_DRAFT_WALK_OPEN_ID,
      Name: "A. Draft",
      Position: "CMF",
      Nation: "England",
      Age: 24,
      Rating: 78,
      market_value: 12000000,
      Playstyle: "Box-to-Box",
      Contracted_Team: "",
    },
    {
      Konami_ID: APP_DRAFT_WALK_RIVAL_ID,
      Name: "R. Rival",
      Position: "CF",
      Nation: "Spain",
      Age: 27,
      Rating: 80,
      market_value: 18000000,
      Playstyle: "Goal Poacher",
      Contracted_Team: "",
    },
  ];
}

export function appDraftWalkStatusLine() {
  const start = demoStart();
  const tick = getDraftCountdownTick(new Date(), start);
  const state = appDraftWalkState();
  return `Walkthrough clock · ${draftPhaseLabel(tick.phase)} · ${tick.label} · Draft credits: ${state.credits}`;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}

export function appDraftWalkClockLine() {
  const tick = getDraftCountdownTick(new Date(), demoStart());
  return `${appDraftWalkStatusLine()} · ${formatDuration(tick.ms)}`;
}

function ensureChrome() {
  if (!document.getElementById("drWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "drWalkBanner";
    banner.className = "sq-walk-banner";
    banner.hidden = true;
    document.body.appendChild(banner);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "drWalkCard";
    card.className = "sq-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="sq-walk-kicker" id="drWalkKicker"></p>
      <p class="sq-walk-text" id="drWalkText"></p>
      <div class="sq-walk-actions">
        <button type="button" class="sq-walk-btn" id="drWalkBack">Back</button>
        <button type="button" class="sq-walk-btn is-main" id="drWalkNext">Next</button>
        <button type="button" class="sq-walk-btn" id="drWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#drWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#drWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#drWalkExit").addEventListener("click", () => stopAppDraftWalkthrough());
  }
}

function clearTargets() {
  document.querySelectorAll(".sq-walk-target").forEach((el) => el.classList.remove("sq-walk-target"));
}

function placeCard() {
  if (!card || card.hidden) return;
  const target = document.querySelector(".sq-walk-target");
  card.style.top = "auto";
  card.style.bottom = "calc(var(--tab-h, 56px) + 10px)";
  if (!target) return;
  const cardBox = card.getBoundingClientRect();
  const targetBox = target.getBoundingClientRect();
  const overlap = !(
    cardBox.bottom <= targetBox.top + 8 ||
    cardBox.top >= targetBox.bottom - 8 ||
    cardBox.right <= targetBox.left ||
    cardBox.left >= targetBox.right
  );
  const targetLow = targetBox.top + targetBox.height / 2 > window.innerHeight * 0.48;
  if (overlap || targetLow) {
    card.style.top = "calc(var(--top-h, 56px) + 8px)";
    card.style.bottom = "auto";
  }
}

function pointAt(selector) {
  clearTargets();
  const el = selector ? document.querySelector(selector) : null;
  if (!el) return;
  el.classList.add("sq-walk-target");
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  window.setTimeout(placeCard, 40);
}

function paint() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  const banner = document.getElementById("drWalkBanner");
  if (banner) {
    banner.hidden = false;
    banner.textContent =
      "Walkthrough — A. Draft and R. Rival are standing in. Your live draft stays hidden, and nothing here is saved.";
  }
  card.querySelector("#drWalkKicker").textContent = `${stepIndex + 1} of ${STEPS.length}`;
  card.querySelector("#drWalkText").textContent = step.text;
  card.querySelector("#drWalkBack").disabled = stepIndex === 0;
  card.querySelector("#drWalkNext").textContent = stepIndex === STEPS.length - 1 ? "Finish" : "Next";
  writeStore({ step: stepIndex });
  handlers.paint?.();
  step.enter?.();
  const aim = () => {
    if (active) pointAt(step.target || "");
  };
  window.setTimeout(aim, 60);
  window.setTimeout(aim, 280);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopAppDraftWalkthrough();
    return;
  }
  if (next < 0) return;
  if (next > stepIndex) STEPS[stepIndex]?.leaveForward?.();
  const dest = STEPS[next];
  stepIndex = next;
  writeStore({ step: stepIndex });
  if ((dest.page || "gpdb") !== currentPage()) {
    handlers.goPage?.(dest.page);
    return;
  }
  paint();
}

function watchHash() {
  if (hashWatch) return;
  hashWatch = () => {
    const hash = String(location.hash || "").replace(/^#/, "");
    if (hash === "gpdb" || hash === "draft") return;
    if (!readStore() && !active) return;
    stopAppDraftWalkthrough({ stay: true });
  };
  window.addEventListener("hashchange", hashWatch);
}

export function startAppDraftWalkthrough(nextHandlers = {}) {
  handlers = nextHandlers;
  const stored = readStore();
  const resumeAt = Number.isInteger(nextHandlers.step)
    ? nextHandlers.step
    : Number.isInteger(stored?.step)
      ? stored.step
      : 0;
  stepIndex = Math.min(Math.max(resumeAt, 0), STEPS.length - 1);
  active = true;
  demoStart();
  ensureChrome();
  card.hidden = false;
  watchHash();
  writeStore({
    step: stepIndex,
    from: nextHandlers.from || stored?.from || currentPage(),
    opened: stored?.opened === true || stepIndex >= 7,
    joined: stored?.joined === true || stepIndex >= 13,
  });
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = window.setInterval(() => {
    if (active) handlers.paint?.();
  }, 1000);
  const step = STEPS[stepIndex];
  if ((step.page || "gpdb") !== currentPage()) {
    handlers.goPage?.(step.page);
    return;
  }
  paint();
}

export function resumeAppDraftWalkthrough(nextHandlers = {}) {
  const stored = readStore();
  if (!stored) return false;
  startAppDraftWalkthrough({ ...nextHandlers, step: stored.step, from: stored.from });
  return true;
}

export function markAppDraftWalkOpened() {
  writeStore({ opened: true });
}

export function markAppDraftWalkJoined() {
  writeStore({ joined: true });
}

export function stopAppDraftWalkthrough(opts = {}) {
  const from = readStore()?.from || "gpdb";
  active = false;
  clearTargets();
  const banner = document.getElementById("drWalkBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
  clearAppDraftWalk();
  const done = handlers.onExit;
  handlers = {};
  stepIndex = 0;
  if (opts.stay) {
    done?.();
    return;
  }
  done?.(from === "draft" ? "draft" : "gpdb");
}
