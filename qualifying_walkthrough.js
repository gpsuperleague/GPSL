/**
 * Member Qualifying walkthrough — stages on qualifying, hops to essentials
 * (Getting started, Chat friendlies, Handbook) before a club unlocks.
 */

const STORE_KEY = "gpslQualifyingWalk";

const PAGE_HREF = {
  qualifying: "qualifying.html?walk=qualify",
  guide: "getting_started.html?walk=qualify",
  chat: "chat.html?room=friendlies&walk=qualify",
  handbook: "learning_gpsl.html?walk=qualify",
};

function currentPage() {
  const file = String(location.pathname.split("/").pop() || "").toLowerCase();
  if (file === "getting_started.html") return "guide";
  if (file === "chat.html") return "chat";
  if (file === "learning_gpsl.html") return "handbook";
  return "qualifying";
}

function rememberStep(index) {
  try {
    sessionStorage.setItem(STORE_KEY, String(index));
  } catch {
    /* ignore */
  }
}

function storedStep() {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    if (raw == null) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

function clearStore() {
  try {
    sessionStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
}

const STEPS = [
  {
    page: "qualifying",
    text: "This is Qualifying — the path to your first GPSL club. Nothing in this walkthrough is saved. Work the real stages when you are ready.",
    target: "h1, .qual-steps-heading, main",
  },
  {
    page: "qualifying",
    text: "While you qualify you already have Chat and read-only browse. Club pages stay locked until you take a club.",
    target: ".qual-access-callout",
  },
  {
    page: "qualifying",
    text: "Stage 1 — set your owner tag, when you can play, and how you found GPSL. Save them or the later stages stay locked.",
    target: ".qual-steps .step:first-child, #tagInput, #howFoundBlock",
  },
  {
    page: "qualifying",
    text: "Stage 2 — play 5 friendlies (PA3/PA4). Arrange them in Discord or GPSL Chat. Friendly 5 is the one you film. Games played before the tag and times are saved still count, and the tally appears after that.",
    target: ".qual-steps .step:nth-child(2), .friendly-tally",
  },
  {
    page: "chat",
    text: "GPSL Chat → Friendlies is one place to arrange those matches with other owners. Discord Qualifying-Friendlies works the same way.",
    target: "#chatRoomTabs, #messages, main, body",
  },
  {
    page: "qualifying",
    text: "Stage 3 — film the final friendly. Follow the matchday checklist on this page, then upload via Discord or paste the film URL here.",
    target: ".qual-steps .step:nth-child(3), .video-submit, .record-callout",
  },
  {
    page: "guide",
    text: "Before you take a club, skim the Beginner's guide — match nights, recording, and the basics every new owner needs.",
    target: "h1, .learning-tip, main",
  },
  {
    page: "handbook",
    text: "The handbook is the full rulebook. Open it when a step is not enough — boardroom expectations, prestige cups, and consequences live here.",
    target: "h1, #learningRoot, main",
  },
  {
    page: "qualifying",
    text: "Stage 4 — an approved film puts you on the waiting list. In season you choose a vacant club. Between seasons you join the new-owner auctions when invited.",
    target: ".qual-steps .step:nth-child(4), .qual-steps .step:nth-child(5), .qual-resources",
  },
  {
    page: "qualifying",
    text: "That is Qualifying. Hit expectations in the boardroom and prestige opens up. Miss them and pressure hits. Exit ends the tour — your real progress is unchanged.",
    target: ".qual-resources, main",
  },
];

let active = false;
let stepIndex = 0;
let card = null;
let pointer = null;
let onExit = null;

function ensureChrome() {
  if (!document.getElementById("qualWalkStyles")) {
    const style = document.createElement("style");
    style.id = "qualWalkStyles";
    style.textContent = `
      .qual-walk-banner { position: sticky; top: 0; z-index: 40; padding: 10px 14px; border-bottom: 1px solid #665020; background: #2a2208; color: #e8c86a; font-size: 13px; }
      .qual-walk-card {
        position: fixed; left: 16px; right: 16px; bottom: 16px; z-index: 10050;
        width: auto; max-width: 400px; margin-inline: auto; box-sizing: border-box;
        max-height: min(42vh, 280px); overflow: auto;
        padding: 12px 14px; border: 1px solid #665020; border-radius: 10px;
        background: #1a160c; color: #eee; box-shadow: 0 8px 24px rgba(0,0,0,.45);
      }
      .qual-walk-kicker { margin: 0 0 6px; color: #ffcc66; font-size: 12px; font-weight: 700; }
      .qual-walk-text { margin: 0 0 10px; font-size: 14px; line-height: 1.4; }
      .qual-walk-actions { display: flex; flex-wrap: wrap; gap: 8px; }
      .qual-walk-actions .button { margin: 0; }
      .qual-walk-pointer {
        position: fixed; left: 0; top: 0; z-index: 10060; width: 18px; height: 18px;
        margin: -4px 0 0 -4px; border-radius: 50% 50% 50% 0; background: #ff9900;
        transform: rotate(-45deg); pointer-events: none;
        box-shadow: 0 0 0 4px rgba(255,153,0,.28);
      }
      .qual-walk-target { outline: 2px solid #ff9900; outline-offset: 3px; }
    `;
    document.head.appendChild(style);
  }
  if (!document.getElementById("qualWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "qualWalkBanner";
    banner.className = "qual-walk-banner";
    banner.hidden = true;
    banner.textContent =
      "Walkthrough — Qualifying essentials. Your real progress is not changed.";
    document.body.prepend(banner);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "qualWalkCard";
    card.className = "qual-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="qual-walk-kicker" id="qualWalkKicker"></p>
      <p class="qual-walk-text" id="qualWalkText"></p>
      <div class="qual-walk-actions">
        <button type="button" class="button" id="qualWalkBack">Back</button>
        <button type="button" class="button" id="qualWalkNext">Next</button>
        <button type="button" class="button" id="qualWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#qualWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#qualWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#qualWalkExit").addEventListener("click", () => stopQualifyingWalkthrough());
  }
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "qualWalkPointer";
    pointer.className = "qual-walk-pointer";
    pointer.hidden = true;
    pointer.setAttribute("aria-hidden", "true");
    document.body.appendChild(pointer);
  }
}

function clearTargets() {
  document.querySelectorAll(".qual-walk-target").forEach((el) => {
    el.classList.remove("qual-walk-target");
  });
}

function pointAt(selector) {
  clearTargets();
  const el = selector
    ? String(selector)
        .split(",")
        .map((s) => s.trim())
        .map((s) => document.querySelector(s))
        .find((node) => node && !node.hidden)
    : null;
  if (!el || !pointer) {
    if (pointer) pointer.hidden = true;
    return;
  }
  el.classList.add("qual-walk-target");
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  window.setTimeout(() => {
    if (!active) return;
    const r = el.getBoundingClientRect();
    const viewW = window.innerWidth || 0;
    const viewH = window.innerHeight || 0;
    const x = Math.max(12, Math.min(r.left + Math.min(36, r.width / 2), viewW - 24));
    const y = Math.max(12, Math.min(r.top + Math.min(22, r.height / 2), viewH - 24));
    pointer.hidden = false;
    pointer.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }, 280);
}

function paint() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  card.querySelector("#qualWalkKicker").textContent = `${stepIndex + 1} of ${STEPS.length}`;
  card.querySelector("#qualWalkText").textContent = step.text;
  card.querySelector("#qualWalkBack").disabled = stepIndex === 0;
  card.querySelector("#qualWalkNext").textContent =
    stepIndex === STEPS.length - 1 ? "Finish" : "Next";
  rememberStep(stepIndex);
  const aim = () => {
    if (active) pointAt(step.target || "");
  };
  window.setTimeout(aim, 80);
  window.setTimeout(aim, 700);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopQualifyingWalkthrough();
    return;
  }
  if (next < 0) return;
  const step = STEPS[next];
  rememberStep(next);
  if (step?.page && step.page !== currentPage()) {
    location.href = PAGE_HREF[step.page] || PAGE_HREF.qualifying;
    return;
  }
  stepIndex = next;
  paint();
}

export function qualifyingWalkthroughActive() {
  return active;
}

export function startQualifyingWalkthrough(handlers = {}) {
  ensureChrome();
  if (handlers.fresh) clearStore();
  onExit = handlers.onExit || null;
  active = true;
  const resumeAt = Number.isInteger(handlers.step)
    ? handlers.step
    : handlers.fresh
      ? 0
      : storedStep() ?? 0;
  stepIndex = Math.min(Math.max(resumeAt, 0), STEPS.length - 1);
  rememberStep(stepIndex);
  const step = STEPS[stepIndex];
  if (step?.page && step.page !== currentPage()) {
    location.href = PAGE_HREF[step.page] || PAGE_HREF.qualifying;
    return;
  }
  document.body.classList.add("qual-walk-on");
  document.getElementById("qualWalkBanner").hidden = false;
  card.hidden = false;
  paint();
}

export function stopQualifyingWalkthrough() {
  if (!active) return;
  active = false;
  clearTargets();
  clearStore();
  document.body.classList.remove("qual-walk-on");
  const banner = document.getElementById("qualWalkBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  if (pointer) pointer.hidden = true;
  const done = onExit;
  onExit = null;
  done?.();
}

export function resumeQualifyingWalkthrough(handlers = {}) {
  const step = storedStep();
  const flagged = new URLSearchParams(location.search).get("walk") === "qualify";
  if (step == null && !flagged) return false;
  if (active) return true;
  startQualifyingWalkthrough({
    ...handlers,
    step: step == null ? 0 : step,
  });
  return true;
}
