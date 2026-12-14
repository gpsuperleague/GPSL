/**
 * Squad page walkthroughs for One of our own and Fan Favourite.
 * Demo players only. The host never writes a designation.
 */

export const DEMO_OOO_ID = "91000001";
export const DEMO_FOREIGN_STAR_ID = "91000002";
export const DEMO_FF_ID = "91000003";

function otherNation(clubNation) {
  const nation = String(clubNation || "England").trim() || "England";
  return nation.toLowerCase() === "spain" ? "England" : "Spain";
}

export function demoSquadPlayers(clubNation) {
  const home = String(clubNation || "England").trim() || "England";
  const away = otherNation(home);
  const row = (id, name, nation, position, rating, age) => ({
    Konami_ID: id,
    Name: name,
    Nation: nation,
    Position: position,
    Rating: rating,
    Age: age,
    market_value: rating * 1000000,
    Playstyle: "—",
    Contracted_Team: "DEMO",
    Season_Signed: "2026",
    contract_seasons_remaining: 3,
    contract_wage: 20000,
  });
  return [
    row("91000004", "A. Keeper", home, "GK", 74, 28),
    row(DEMO_FOREIGN_STAR_ID, "B. Star", away, "CB", 81, 27),
    row(DEMO_OOO_ID, "C. Homegrown", home, "CMF", 82, 24),
    row(DEMO_FF_ID, "D. Favourite", away, "CF", 77, 26),
    row("91000005", "E. Squad", home, "LB", 72, 22),
    row("91000006", "F. Squad", home, "RB", 73, 23),
  ];
}

export function demoDesignationState() {
  return {
    designation_edit_open: true,
    ooo_allowed: true,
    star_min_rating: 79,
    star_cap: 3,
    star_count: 2,
    division_tier: "superleague",
    one_of_our_own_player_id: null,
    fan_favourite_player_id: null,
    designations: {},
    naturalised_player_ids: [],
  };
}

let active = false;
let kind = "";
let stepIndex = 0;
let card = null;
let pointer = null;
let onExit = null;
let onApply = null;

function ensureChrome() {
  if (!document.getElementById("sqWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "sqWalkBanner";
    banner.className = "sq-walk-banner";
    banner.hidden = true;
    banner.textContent =
      "Walkthrough — a stand-in squad is on screen. Your own players are hidden, and nothing here is saved.";
    document.body.appendChild(banner);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "sqWalkCard";
    card.className = "sq-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="sq-walk-kicker" id="sqWalkKicker"></p>
      <p class="sq-walk-text" id="sqWalkText"></p>
      <div class="sq-walk-actions">
        <button type="button" class="button" id="sqWalkBack">Back</button>
        <button type="button" class="button" id="sqWalkNext">Next</button>
        <button type="button" class="button" id="sqWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#sqWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#sqWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#sqWalkExit").addEventListener("click", () => stopSquadWalkthrough());
  }
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "sqWalkPointer";
    pointer.className = "sq-walk-pointer";
    pointer.hidden = true;
    pointer.setAttribute("aria-hidden", "true");
    document.body.appendChild(pointer);
  }
}

function clearTargets() {
  document.querySelectorAll(".sq-walk-target").forEach((el) => el.classList.remove("sq-walk-target"));
}

function pointAt(selector) {
  clearTargets();
  const el = selector ? document.querySelector(selector) : null;
  if (!el || !pointer) {
    if (pointer) pointer.hidden = true;
    return;
  }
  el.classList.add("sq-walk-target");
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  window.setTimeout(() => {
    if (!active) return;
    const r = el.getBoundingClientRect();
    pointer.hidden = false;
    pointer.style.transform = `translate(${Math.round(r.left + Math.min(36, r.width / 2))}px, ${Math.round(r.top + Math.min(22, r.height / 2))}px)`;
  }, 280);
}

function actionSelect(playerId) {
  return `select.squad-action-select[data-player-id="${playerId}"]`;
}

function chooseRole(playerId, designation) {
  const sel = document.querySelector(actionSelect(playerId));
  if (!sel) return;
  sel.value = `role:${designation}`;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
}

function stepsFor(walkKind) {
  if (walkKind === "ff") {
    return [
      {
        kicker: "1 of 6",
        text: "Fan Favourite is set on Squad. This stand-in list replaces your players for the walkthrough.",
        target: "#squadCompliancePanel",
      },
      {
        kicker: "2 of 6",
        text: "The Fan Favourite row is here. One player rated 76 to 78, any nation. You can hold Fan Favourite or One of our own, not both. On your real squad this can be changed in GPSL preseason or January.",
        target: "#squadCompliancePanel",
      },
      {
        kicker: "3 of 6",
        text: "D. Favourite is rated 77, so they can be Fan Favourite. A star rated 79 or more cannot.",
        target: 'tr[data-konami-id="91000003"]',
      },
      {
        kicker: "4 of 6",
        text: "Open Action on that row and choose Set as Fan Favourite. Next does that on this demo.",
        target: actionSelect(DEMO_FF_ID),
        leaveForward: () => chooseRole(DEMO_FF_ID, "fan_favourite"),
      },
      {
        kicker: "5 of 6",
        text: "The FF badge is now on the player, and the Fan Favourite row reads Assigned. Central Bank pays 50% of that wage. Your real squad was not changed.",
        target: 'tr[data-konami-id="91000003"]',
      },
      {
        kicker: "6 of 6",
        text: "That is the Fan Favourite set. Exit returns your own squad.",
        target: "#squadCompliancePanel",
      },
    ];
  }
  return [
    {
      kicker: "1 of 7",
      text: "One of our own is set on Squad. This stand-in list replaces your players for the walkthrough.",
      target: "#squadCompliancePanel",
    },
    {
      kicker: "2 of 7",
      text: "The One of our own row is here. It is optional, one slot, and it cannot be held with Fan Favourite. On your real squad this can be changed in GPSL preseason or January. The demo keeps the menu open so you can see the step.",
      target: "#squadCompliancePanel",
    },
    {
      kicker: "3 of 7",
      text: "C. Homegrown is a star, rated 79 or more, and their nation matches the club. That is who can be One of our own. A naturalised star can also be chosen, after 5 seasons at one club.",
      target: 'tr[data-konami-id="91000001"]',
    },
    {
      kicker: "4 of 7",
      text: "B. Star is also rated 79 or more, but their nation is different, so Action has no One of our own option for them.",
      target: 'tr[data-konami-id="91000002"]',
    },
    {
      kicker: "5 of 7",
      text: "Open Action on C. Homegrown and choose Set as One of our own. Next does that on this demo.",
      target: actionSelect(DEMO_OOO_ID),
      leaveForward: () => chooseRole(DEMO_OOO_ID, "one_of_our_own"),
    },
    {
      kicker: "6 of 7",
      text: "The OOO badge is now on the player, and the One of our own row reads Assigned. That star is excused from the star cap. Your real squad was not changed.",
      target: 'tr[data-konami-id="91000001"]',
    },
    {
      kicker: "7 of 7",
      text: "That is the One of our own set. Exit returns your own squad.",
      target: "#squadCompliancePanel",
    },
  ];
}

let steps = [];

function paint() {
  const step = steps[stepIndex];
  if (!step || !card) return;
  card.querySelector("#sqWalkKicker").textContent = step.kicker;
  card.querySelector("#sqWalkText").textContent = step.text;
  card.querySelector("#sqWalkBack").disabled = stepIndex === 0;
  card.querySelector("#sqWalkNext").textContent = stepIndex === steps.length - 1 ? "Finish" : "Next";
  pointAt(step.target);
}

function go(next) {
  if (!active) return;
  if (next >= steps.length) {
    stopSquadWalkthrough();
    return;
  }
  if (next < 0) return;
  if (next > stepIndex) steps[stepIndex]?.leaveForward?.();
  stepIndex = next;
  window.setTimeout(() => {
    if (active) paint();
  }, 40);
}

export function squadWalkthroughActive() {
  return active;
}

export function startSquadWalkthrough(walkKind, handlers = {}) {
  ensureChrome();
  kind = walkKind === "ff" ? "ff" : "ooo";
  steps = stepsFor(kind);
  onExit = handlers.onExit || null;
  onApply = handlers.onApply || null;
  active = true;
  stepIndex = 0;
  document.body.classList.add("sq-walk-on");
  document.getElementById("sqWalkBanner").hidden = false;
  card.hidden = false;
  paint();
}

export function stopSquadWalkthrough() {
  if (!active) return;
  active = false;
  clearTargets();
  document.body.classList.remove("sq-walk-on");
  const banner = document.getElementById("sqWalkBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  if (pointer) pointer.hidden = true;
  const done = onExit;
  onExit = null;
  onApply = null;
  done?.();
}

export function squadWalkthroughApply() {
  return onApply;
}
