/**
 * Staff walkthrough on admin_qualifying — review pipeline, film ticks, approve.
 */

let active = false;
let stepIndex = 0;
let card = null;
let pointer = null;

const STEPS = [
  {
    text: "This is Admin Qualifying. You review new members through the same five-step journey they see on Qualifying.",
    target: "h1.admin-title, .card",
  },
  {
    text: "Where they are shows each member’s stage: who you are → friendlies → record → waiting list → club.",
    target: "#progress, h2.section",
  },
  {
    text: "Their journey opens the member Qualifying page as that owner, so you can see exactly what they see.",
    target: "#progress",
  },
  {
    text: "Recordings is the film queue. Tick what is clearly on the film, then Approve. A fail returns only the video.",
    target: "#list, h2.section",
  },
  {
    text: "Checklist: PA, advanced skill, match-room, manager, subtactic, fluid, squad, settings→ratings — plus default formations, no individual instructions, no dragging.",
    target: "#list .q-card, #list",
  },
  {
    text: "Approve puts them on the waiting list. Name one club if they are handpicking — they have 7 days to take it.",
    target: "#list .q-actions, #list",
  },
  {
    text: "That is the staff Qualifying board. Exit ends the tour.",
    target: ".card",
  },
];

function ensureChrome() {
  if (!document.getElementById("aqWalkStyles")) {
    const style = document.createElement("style");
    style.id = "aqWalkStyles";
    style.textContent = `
      .aq-walk-banner { position: sticky; top: 0; z-index: 40; padding: 10px 14px; border-bottom: 1px solid #665020; background: #2a2208; color: #e8c86a; font-size: 13px; }
      .aq-walk-card {
        position: fixed; left: 16px; right: 16px; bottom: 16px; z-index: 10050;
        width: auto; max-width: 400px; margin-inline: auto; box-sizing: border-box;
        max-height: min(42vh, 280px); overflow: auto;
        padding: 12px 14px; border: 1px solid #665020; border-radius: 10px;
        background: #1a160c; color: #eee; box-shadow: 0 8px 24px rgba(0,0,0,.45);
      }
      .aq-walk-kicker { margin: 0 0 6px; color: #ffcc66; font-size: 12px; font-weight: 700; }
      .aq-walk-text { margin: 0 0 10px; font-size: 14px; line-height: 1.4; }
      .aq-walk-actions { display: flex; flex-wrap: wrap; gap: 8px; }
      .aq-walk-actions .button { margin: 0; }
      .aq-walk-pointer {
        position: fixed; left: 0; top: 0; z-index: 10060; width: 18px; height: 18px;
        margin: -4px 0 0 -4px; border-radius: 50% 50% 50% 0; background: #ff9900;
        transform: rotate(-45deg); pointer-events: none;
      }
      .aq-walk-target { outline: 2px solid #ff9900; outline-offset: 3px; }
    `;
    document.head.appendChild(style);
  }
  if (!document.getElementById("aqWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "aqWalkBanner";
    banner.className = "aq-walk-banner";
    banner.hidden = true;
    banner.textContent = "Walkthrough — staff Qualifying board. Nothing is saved.";
    document.body.prepend(banner);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "aqWalkCard";
    card.className = "aq-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="aq-walk-kicker" id="aqWalkKicker"></p>
      <p class="aq-walk-text" id="aqWalkText"></p>
      <div class="aq-walk-actions">
        <button type="button" class="button" id="aqWalkBack">Back</button>
        <button type="button" class="button" id="aqWalkNext">Next</button>
        <button type="button" class="button" id="aqWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#aqWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#aqWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#aqWalkExit").addEventListener("click", () => stopAdminQualifyingWalkthrough());
  }
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "aqWalkPointer";
    pointer.className = "aq-walk-pointer";
    pointer.hidden = true;
    document.body.appendChild(pointer);
  }
}

function clearTargets() {
  document.querySelectorAll(".aq-walk-target").forEach((el) => {
    el.classList.remove("aq-walk-target");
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
  el.classList.add("aq-walk-target");
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  window.setTimeout(() => {
    if (!active) return;
    const r = el.getBoundingClientRect();
    pointer.hidden = false;
    pointer.style.transform = `translate(${Math.round(r.left + Math.min(36, r.width / 2))}px, ${Math.round(r.top + Math.min(22, r.height / 2))}px)`;
  }, 280);
}

function paint() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  card.querySelector("#aqWalkKicker").textContent = `${stepIndex + 1} of ${STEPS.length}`;
  card.querySelector("#aqWalkText").textContent = step.text;
  card.querySelector("#aqWalkBack").disabled = stepIndex === 0;
  card.querySelector("#aqWalkNext").textContent =
    stepIndex === STEPS.length - 1 ? "Finish" : "Next";
  window.setTimeout(() => pointAt(step.target || ""), 80);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopAdminQualifyingWalkthrough();
    return;
  }
  if (next < 0) return;
  stepIndex = next;
  paint();
}

export function startAdminQualifyingWalkthrough() {
  ensureChrome();
  active = true;
  stepIndex = 0;
  document.getElementById("aqWalkBanner").hidden = false;
  card.hidden = false;
  paint();
}

export function stopAdminQualifyingWalkthrough() {
  if (!active) return;
  active = false;
  clearTargets();
  document.getElementById("aqWalkBanner").hidden = true;
  if (card) card.hidden = true;
  if (pointer) pointer.hidden = true;
}
