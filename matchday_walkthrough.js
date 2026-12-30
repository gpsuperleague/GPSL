/**
 * Match Day squad walkthrough. Demo players only — the host never saves this lineup.
 */

const DEMO_INJURED = "90000021";
const DEMO_SUSPENDED = "90000022";

/** Stand-in squad. High ratings put the injured and suspended players into the XI. */
export const DEMO_SQUAD_PLAYERS = [
  { Konami_ID: "90000001", Name: "A. Keeper", Position: "GK", Rating: 78, Age: 28, Nation: "England" },
  { Konami_ID: "90000002", Name: "B. Reserve", Position: "GK", Rating: 72, Age: 22, Nation: "England" },
  { Konami_ID: "90000003", Name: "C. Leftback", Position: "LB", Rating: 76, Age: 25, Nation: "England" },
  { Konami_ID: "90000004", Name: "D. Centre", Position: "CB", Rating: 77, Age: 27, Nation: "England" },
  { Konami_ID: "90000005", Name: "E. Centre", Position: "CB", Rating: 75, Age: 24, Nation: "England" },
  { Konami_ID: "90000006", Name: "F. Rightback", Position: "RB", Rating: 76, Age: 26, Nation: "England" },
  { Konami_ID: "90000007", Name: "G. Anchor", Position: "DMF", Rating: 77, Age: 29, Nation: "England" },
  { Konami_ID: "90000008", Name: "H. Midfield", Position: "CMF", Rating: 78, Age: 25, Nation: "England" },
  { Konami_ID: "90000009", Name: "I. Wide", Position: "LMF", Rating: 74, Age: 23, Nation: "England" },
  { Konami_ID: "90000010", Name: "J. Wide", Position: "RMF", Rating: 74, Age: 24, Nation: "England" },
  { Konami_ID: "90000011", Name: "K. Creator", Position: "AMF", Rating: 79, Age: 26, Nation: "England" },
  { Konami_ID: "90000012", Name: "L. Winger", Position: "LWF", Rating: 77, Age: 22, Nation: "England" },
  { Konami_ID: "90000013", Name: "M. Winger", Position: "RWF", Rating: 76, Age: 23, Nation: "England" },
  { Konami_ID: "90000014", Name: "N. Striker", Position: "CF", Rating: 80, Age: 27, Nation: "England" },
  { Konami_ID: "90000015", Name: "O. Forward", Position: "SS", Rating: 75, Age: 21, Nation: "England" },
  { Konami_ID: "90000016", Name: "P. Bench", Position: "CB", Rating: 71, Age: 20, Nation: "England" },
  { Konami_ID: "90000017", Name: "Q. Bench", Position: "CMF", Rating: 71, Age: 20, Nation: "England" },
  { Konami_ID: "90000018", Name: "R. Bench", Position: "CF", Rating: 70, Age: 19, Nation: "England" },
  { Konami_ID: "90000019", Name: "S. Bench", Position: "LB", Rating: 70, Age: 19, Nation: "England" },
  { Konami_ID: "90000020", Name: "T. Bench", Position: "RB", Rating: 70, Age: 19, Nation: "England" },
  { Konami_ID: DEMO_INJURED, Name: "U. Injured", Position: "CF", Rating: 88, Age: 28, Nation: "England" },
  { Konami_ID: DEMO_SUSPENDED, Name: "V. Suspended", Position: "CMF", Rating: 87, Age: 27, Nation: "England" },
  { Konami_ID: "90000023", Name: "W. Cover", Position: "GK", Rating: 68, Age: 32, Nation: "England" },
  { Konami_ID: "90000024", Name: "X. Depth", Position: "DMF", Rating: 69, Age: 30, Nation: "England" },
];

export function demoSquadStatuses() {
  return new Map([
    [DEMO_INJURED, "injured"],
    [DEMO_SUSPENDED, "suspended"],
  ]);
}

export function demoSquadFitness() {
  const map = new Map();
  for (const p of DEMO_SQUAD_PLAYERS) {
    map.set(String(p.Konami_ID), { level: 1, label: "Fully Fit" });
  }
  return map;
}

let active = false;
let stepIndex = 0;
let pointer = null;
let card = null;
let onExit = null;
let onFill = null;

function ensureChrome() {
  if (!document.getElementById("mdWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "mdWalkBanner";
    banner.className = "md-walk-banner";
    banner.hidden = true;
    banner.innerHTML =
      "<b>Walkthrough</b> — Harborough Demo is standing in for your club. Nothing on this pitch is saved.";
    document.body.appendChild(banner);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "mdWalkCard";
    card.className = "md-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="md-walk-kicker" id="mdWalkKicker"></p>
      <p class="md-walk-text" id="mdWalkText"></p>
      <div class="md-walk-actions">
        <button type="button" class="button secondary" id="mdWalkBack">Back</button>
        <button type="button" class="button" id="mdWalkNext">Next</button>
        <button type="button" class="button secondary" id="mdWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#mdWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#mdWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#mdWalkExit").addEventListener("click", () => stopSquadWalkthrough());
  }
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "mdWalkPointer";
    pointer.className = "md-walk-pointer";
    pointer.hidden = true;
    pointer.setAttribute("aria-hidden", "true");
    document.body.appendChild(pointer);
  }
}

function clearTargets() {
  document.querySelectorAll(".md-walk-target").forEach((el) => el.classList.remove("md-walk-target"));
}

function pointAt(selector) {
  clearTargets();
  const el = selector ? document.querySelector(selector) : null;
  if (!el || !pointer) {
    if (pointer) pointer.hidden = true;
    return;
  }
  el.classList.add("md-walk-target");
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  window.setTimeout(() => {
    if (!active) return;
    const r = el.getBoundingClientRect();
    pointer.hidden = false;
    pointer.style.transform = `translate(${Math.round(r.left + r.width / 2)}px, ${Math.round(r.top + Math.min(28, r.height / 2))}px)`;
  }, 280);
}

function clickEl(selector) {
  const el = document.querySelector(selector);
  if (!el) return;
  el.click();
}

function markedSelector(id) {
  return document.body?.hasAttribute("data-gpsl-app-copy")
    ? `[data-player-id="${id}"]`
    : `.squad-player-card[data-player-id="${id}"]`;
}

function removeMarked(id) {
  const cardEl = document.querySelector(`.squad-player-card[data-player-id="${id}"] .spc-remove`);
  if (cardEl) {
    cardEl.click();
    return;
  }
  document.querySelector(`[data-app-drop][data-player-id="${id}"]`)?.click();
}

const STEPS = [
  {
    kicker: "1 of 8",
    text: "This is the Match squad screen. Harborough Demo has replaced your club so the walkthrough can click around without touching your real lineup.",
    target: "#squadPanel",
  },
  {
    kicker: "2 of 8",
    text: "Pick a formation, then Apply Formation if you want the pitch markers reset to that shape.",
    target: "#squadFormationSelect",
    enter: () => pointAt("#squadFormationSelect"),
  },
  {
    kicker: "3 of 8",
    text: document.body?.hasAttribute("data-gpsl-app-copy")
      ? "The pitch shows the eleven. Tap a player, then another place, to swap. Minus drops a starter to the substitutes."
      : "Auto-fill XI places eleven players. Watch the pitch fill. You can still drag a card, or use the ▾ button on a slot, to swap someone.",
    target: document.body?.hasAttribute("data-gpsl-app-copy") ? "#mdAppPitch" : "#squadAutoFillBtn",
    enter: () => {
      const appCopy = document.body?.hasAttribute("data-gpsl-app-copy");
      pointAt(appCopy ? "#mdAppPitch" : "#squadAutoFillBtn");
      if (appCopy) return;
      window.setTimeout(() => {
        if (active && stepIndex === 2) clickEl("#squadAutoFillBtn");
      }, 700);
    },
  },
  {
    kicker: "4 of 8",
    text: "U. Injured is marked on the pitch. An injured player cannot be saved. Remove them, or press Next and the walkthrough will remove them.",
    target: markedSelector(DEMO_INJURED),
    enter: () => pointAt(markedSelector(DEMO_INJURED)),
    leaveForward: () => removeMarked(DEMO_INJURED),
  },
  {
    kicker: "5 of 8",
    text: "V. Suspended is marked the same way. Remove them before save, the same as an injured player.",
    target: markedSelector(DEMO_SUSPENDED),
    enter: () => pointAt(markedSelector(DEMO_SUSPENDED)),
    leaveForward: () => removeMarked(DEMO_SUSPENDED),
  },
  {
    kicker: "6 of 8",
    text: "The rules strip should now read ready once saved: 11 starters, a goalkeeper in the XI, and the bench filled from the players still available.",
    target: "#matchdayCompStrip",
    enter: () => {
      onFill?.();
      pointAt("#matchdayCompStrip");
    },
  },
  {
    kicker: "7 of 8",
    text: "Save default squad. On a real match this is the lineup check-in reads. This press only updates the demo.",
    target: "#squadSaveBtn",
    enter: () => {
      pointAt("#squadSaveBtn");
      window.setTimeout(() => {
        if (active && stepIndex === 6) clickEl("#squadSaveBtn");
      }, 700);
    },
  },
  {
    kicker: "8 of 8",
    text: "That is the squad save. On a real night you then check in from 10 minutes before kick-off. Exit returns your own club and your saved squad.",
    target: "#squadSaveBtn",
  },
];

function paint() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  card.querySelector("#mdWalkKicker").textContent = step.kicker;
  card.querySelector("#mdWalkText").textContent = step.text;
  card.querySelector("#mdWalkBack").disabled = stepIndex === 0;
  card.querySelector("#mdWalkNext").textContent = stepIndex === STEPS.length - 1 ? "Finish" : "Next";
  step.enter?.();
  if (!step.enter) pointAt(step.target);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopSquadWalkthrough();
    return;
  }
  if (next < 0) return;
  if (next > stepIndex) STEPS[stepIndex]?.leaveForward?.();
  stepIndex = next;
  paint();
}

function blockPlayerLinks(e) {
  if (!active) return;
  const link = e.target.closest?.("a.gpsl-player-link, a.squad-player-card-thumb-link");
  if (link && document.getElementById("squadPanel")?.contains(link)) {
    e.preventDefault();
  }
}

export function squadWalkthroughActive() {
  return active;
}

export function startSquadWalkthrough(handlers = {}) {
  ensureChrome();
  onExit = typeof handlers === "function" ? handlers : handlers.onExit;
  onFill = typeof handlers === "function" ? null : handlers.onFill;
  active = true;
  stepIndex = 0;
  document.body.classList.add("md-walk-on");
  document.getElementById("mdWalkBanner").hidden = false;
  card.hidden = false;
  document.addEventListener("click", blockPlayerLinks, true);
  paint();
}

export function stopSquadWalkthrough() {
  if (!active) return;
  active = false;
  clearTargets();
  document.body.classList.remove("md-walk-on");
  const banner = document.getElementById("mdWalkBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  if (pointer) pointer.hidden = true;
  document.removeEventListener("click", blockPlayerLinks, true);
  const done = onExit;
  onExit = null;
  onFill = null;
  done?.();
}
