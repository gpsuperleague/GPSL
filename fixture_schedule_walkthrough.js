/**
 * Schedule match walkthrough. A stand-in fixture is shown.
 * The host never proposes, confirms, checks in, or drops a real match.
 */

let active = false;
let stepIndex = 0;
let card = null;
let pointer = null;
let showScene = null;
let onExit = null;

function ensureChrome() {
  if (!document.getElementById("fsWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "fsWalkBanner";
    banner.className = "fs-walk-banner";
    banner.hidden = true;
    banner.textContent =
      "Walkthrough — Harborough Demo vs Riverside Demo is standing in. Your real fixture stays hidden, and nothing here is saved.";
    document.body.appendChild(banner);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "fsWalkCard";
    card.className = "fs-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="fs-walk-kicker" id="fsWalkKicker"></p>
      <p class="fs-walk-text" id="fsWalkText"></p>
      <div class="fs-walk-actions">
        <button type="button" class="button secondary" id="fsWalkBack">Back</button>
        <button type="button" class="button" id="fsWalkNext">Next</button>
        <button type="button" class="button secondary" id="fsWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#fsWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#fsWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#fsWalkExit").addEventListener("click", () => stopScheduleWalkthrough());
  }
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "fsWalkPointer";
    pointer.className = "fs-walk-pointer";
    pointer.hidden = true;
    pointer.setAttribute("aria-hidden", "true");
    document.body.appendChild(pointer);
  }
}

function clearTargets() {
  document.querySelectorAll(".fs-walk-target").forEach((el) => el.classList.remove("fs-walk-target"));
}

function pointAt(selector) {
  clearTargets();
  const el = selector ? document.querySelector(selector) : null;
  if (!el || !pointer) {
    if (pointer) pointer.hidden = true;
    return;
  }
  el.classList.add("fs-walk-target");
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  window.setTimeout(() => {
    if (!active) return;
    const r = el.getBoundingClientRect();
    pointer.hidden = false;
    pointer.style.transform = `translate(${Math.round(r.left + Math.min(28, r.width / 2))}px, ${Math.round(r.top + Math.min(22, r.height / 2))}px)`;
  }, 280);
}

function clickEl(selector) {
  document.querySelector(selector)?.click();
}

const STEPS = [
  {
    scene: "intro",
    text: "This is Schedule match. A stand-in fixture replaces yours so the walkthrough can show every path. Either club can propose a kick-off. Availability comes from Owner Details, matched as world time.",
    target: "#scheduleRoot",
  },
  {
    scene: "intro",
    text: "Home and away timezones are shown so both clubs can see the same kick-off on each local clock. Green times are free for both. Blue times are a compromise within 2 hours.",
    target: ".tz-compare",
  },
  {
    scene: "intro",
    text: "Pick up to 3 kick-offs. The first click is 1st choice, then 2nd, then 3rd. Click a chosen time again to remove it. Next selects the first mutual time on this demo.",
    target: "#slotList",
    enter: () => {
      clickEl("#slotList .slot-btn");
      pointAt("#slotList .slot-btn.selected");
    },
  },
  {
    scene: "intro",
    text: "Propose kick-off sends those choices. The other club has 48 hours to accept one or counter. That reply clock can run into the next GPSL month. A missed reply is a strike. Next sends the demo proposal only.",
    target: "#proposeBtn",
  },
  {
    scene: "sent",
    text: "The proposal is waiting on Riverside Demo. They can accept any of the times, or counter with up to 3 of their own. Nothing was sent to your real opponent.",
    target: ".status-pending",
  },
  {
    scene: "incoming",
    text: "When they propose, each time has its own Accept. You can accept one choice, or counter. An availability poke, offered outside the shared weekly slots, is accepted or countered the same way.",
    target: "[data-accept-choice='1']",
  },
  {
    scene: "poke",
    text: "If the weekly slots do not overlap, the page switches to a poke. You can offer one of their times, one of yours, a compromise, or any future 30-minute kick-off. Times already suggested stay grey.",
    target: "#pokePanel",
  },
  {
    scene: "discord",
    text: "If you already agreed a time on Discord, open Agreed on Discord scheduling. Any 30-minute kick-off in this fixture’s GPSL month can be locked, even outside weekly availability. The other club still confirms here. Reply clocks keep running until both lock.",
    target: "#tabBtnDiscord",
    enter: () => {
      clickEl("#tabBtnDiscord");
      pointAt("#discordLockPanel");
    },
  },
  {
    scene: "already",
    text: "Already played is for a match finished before the arrangement was locked. One club files it with the video. The other confirms. Both take a ₿500k fine and a season strike, then Match Day unlocks for the result. Cancel my confirm undoes only your own press.",
    target: ".already-played-bar",
  },
  {
    scene: "agreed",
    text: "Once a kick-off is agreed, check-in opens 10 minutes before and closes 10 minutes after. Save the Match Day squad first: 11 starters, a goalkeeper, and nobody injured or suspended.",
    target: ".agreed-when",
  },
  {
    scene: "playnow",
    text: "Play now is for when both of you can play before the agreed kick-off. The first press opens a shared 20-minute check-in. Both clubs press it, then check in. No allowance is used. The agreed kick-off stays unless the match is played.",
    target: "#playNowReadyBtn",
  },
  {
    scene: "playnow-live",
    text: "This is Play now in progress. You have pressed. Riverside Demo has not. Check in when your squad is ready. Cancel Play now ends the session and keeps the original kick-off. Missing the window is a Play now no-show.",
    target: "#playNowCheckInBtn",
  },
  {
    scene: "change",
    text: "Change kick-off needs both clubs to confirm in Inbox within 24 hours. No fine. A time you are both marked free uses the one free change for this fixture. A different 10-minute time from the calendar does not use that free change, and it has to be earlier than the agreed kick-off.",
    target: ".ko-tab[data-ko-tab='change']",
    enter: () => {
      clickEl(".ko-tab[data-ko-tab='change']");
      pointAt("[data-ko-pane='change']");
    },
  },
  {
    scene: "voluntary",
    text: "Voluntary drop throws away an agreed kick-off when it is still more than 24 hours away. Once per GPSL month. No fine. The other club does not have to agree. Use it when you cannot reach them. If Change kick-off is still open, use that instead. Not on a catch-up.",
    target: "#voluntaryDropBtn",
    enter: () => {
      clickEl(".ko-tab[data-ko-tab='voluntary']");
      pointAt("#voluntaryDropBtn");
    },
  },
  {
    scene: "emergency",
    text: "Emergency drop is inside the last 24 hours, and only before kick-off. Two per season. It unschedules the match for the next play attempt. If none are left, the kick-off moves only when both clubs agree a new time. Not on a catch-up.",
    target: "#emergencyDropBtn",
    enter: () => {
      clickEl(".ko-tab[data-ko-tab='emergency']");
      pointAt("#emergencyDropBtn");
    },
  },
  {
    scene: "checkin",
    text: "Check-in is open on this demo kick-off. Both clubs press Check in now. Match Day then unlocks for the 30-minute play block. A valid squad is required.",
    target: "#checkInBtn",
  },
  {
    scene: "noshow-one",
    text: "One club missing check-in is a no-show: ₿500k and a season strike. Those stay applied. After the 30-minute play window, either club can enter the result if you played. If you did not, pick a new time. That reset does not use the monthly reschedule allowance. You can also report a no-show for admin to review.",
    target: "#catchUpResetBtn",
  },
  {
    scene: "noshow-both",
    text: "If neither club checked in, each takes ₿500k and a strike. Same choice after the play window: enter the result if you played, or pick a new time. A recorded one-sided no-show that is still unfinished at the later lock can become 3–0. The fine for that miss stays ₿500k.",
    target: ".panel",
  },
  {
    scene: "catchup",
    text: "A fixture still unplayed after its month becomes catch-up. Propose times in the current GPSL month. Reply deadlines still apply. Voluntary drop and emergency drop are not available on catch-up.",
    target: ".catch-up-banner",
  },
  {
    scene: "catchup-agreed",
    text: "A stale catch-up kick-off can be reset so both clubs pick a new time. The reset does not use the monthly allowance. No-show fines already applied stay in place.",
    target: "#catchUpResetBtn",
  },
  {
    scene: "manual",
    text: "Manual arrange appears only when both clubs have GPSL match system OFF. There are no propose or reply clocks. Play and enter the result on Match Day in the GPSL month. Still unplayed at that month’s lock: mutual forfeit, 0 points each, and ₿500k each, unless a booked holiday overlaps that month.",
    target: "#scheduleRoot .panel",
  },
  {
    scene: "nomanager",
    text: "With no active manager, the match cannot be arranged, checked in, or entered. Hire a manager, then come back to this page.",
    target: "#scheduleRoot .panel",
  },
  {
    scene: "intro",
    text: "That is the scheduling path: propose or lock a Discord time, play or change the kick-off, and use drop, check-in, no-show, or catch-up when the match does not go ahead. Exit returns your own fixture.",
    target: "#pageWalkthroughSelect",
  },
];

function paint() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  card.querySelector("#fsWalkKicker").textContent = `${stepIndex + 1} of ${STEPS.length}`;
  card.querySelector("#fsWalkText").textContent = step.text;
  card.querySelector("#fsWalkBack").disabled = stepIndex === 0;
  card.querySelector("#fsWalkNext").textContent = stepIndex === STEPS.length - 1 ? "Finish" : "Next";
  showScene?.(step.scene);
  window.setTimeout(() => {
    if (!active) return;
    if (step.enter) step.enter();
    else pointAt(step.target);
  }, 40);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopScheduleWalkthrough();
    return;
  }
  if (next < 0) return;
  stepIndex = next;
  paint();
}

function guardClicks(e) {
  if (!active) return;
  const el = e.target.closest?.("button, a, input, select, textarea");
  if (!el) return;
  if (el.closest("#fsWalkCard, .schedule-walk-pick")) return;
  if (el.classList?.contains("schedule-tab") || el.classList?.contains("ko-tab") || el.classList?.contains("slot-btn")) {
    return;
  }
  if (el.matches?.("input, select, textarea") && !el.closest("a")) return;
  e.preventDefault();
  e.stopPropagation();
}

export function scheduleWalkthroughActive() {
  return active;
}

export function startScheduleWalkthrough(handlers = {}) {
  ensureChrome();
  showScene = handlers.showScene || null;
  onExit = handlers.onExit || null;
  active = true;
  stepIndex = 0;
  document.body.classList.add("fs-walk-on");
  document.getElementById("fsWalkBanner").hidden = false;
  card.hidden = false;
  document.addEventListener("click", guardClicks, true);
  paint();
}

export function stopScheduleWalkthrough() {
  if (!active) return;
  active = false;
  clearTargets();
  document.body.classList.remove("fs-walk-on");
  const banner = document.getElementById("fsWalkBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  if (pointer) pointer.hidden = true;
  document.removeEventListener("click", guardClicks, true);
  const done = onExit;
  showScene = null;
  onExit = null;
  done?.();
}
