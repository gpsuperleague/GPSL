/**
 * Match Day process walkthrough.
 * Live screens are pointed at where they exist. In-game, recording, and
 * Discord steps use a quiet board. Nothing here is saved.
 */

let active = false;
let stepIndex = 0;
let card = null;
let pointer = null;
let showTab = null;
let onExit = null;

const WEATHER = [
  ["images/conditions/weather-fine.svg", "Fine", "Set the weather the fixture lists."],
  ["images/conditions/weather-rain.svg", "Rain", "Rain is a fixture setting, not a choice on the night."],
  ["images/conditions/weather-snow.svg", "Snow", "Snow is used only when the fixture says Snow."],
];
const PITCH = [
  ["images/conditions/pitch-normal.svg", "Normal", "The usual surface."],
  ["images/conditions/pitch-dry.svg", "Dry", "Dry when the fixture says Dry."],
  ["images/conditions/pitch-wet.svg", "Wet", "Wet when the fixture says Wet."],
];

function tile(title, detail, icon) {
  const img = icon ? `<img src="${icon}" alt="">` : "";
  return `<div class="md-proc-tile">${img}<b>${title}</b><span>${detail}</span></div>`;
}

function board(kicker, title, lead, body, note) {
  return `
    <p class="md-proc-kicker">${kicker}</p>
    <h3>${title}</h3>
    <p class="md-proc-lead">${lead}</p>
    ${body}
    ${note ? `<p class="md-proc-note">${note}</p>` : ""}`;
}

function tiles(items) {
  return `<div class="md-proc-row">${items.map((item) => tile(item[0], item[1], item[2])).join("")}</div>`;
}

const BOARDS = {
  overview: board(
    "The night",
    "From the saved squad to the video",
    "The order is fixed. Each step has its own screen. The game itself is shown here as a quiet board, because the walkthrough cannot open eFootball.",
    `<ol class="md-proc-rail">
      <li>Squad</li><li>Check in</li><li>Conditions</li><li>Setup</li>
      <li>Record</li><li>Play</li><li>Result and stats</li><li>Confirm</li><li>Video</li>
    </ol>`,
    "Your own club stays on this page. Nothing in this walkthrough is submitted."
  ),
  checkin: board(
    "Before kick-off",
    "Check in on Schedule",
    "Both owners check in on the schedule page. The window opens 10 minutes before kick-off and closes 10 minutes after. Check-in reads the saved squad.",
    tiles([
      ["Opens", "10 minutes before kick-off"],
      ["Closes", "10 minutes after kick-off"],
      ["Then", "Play inside the 30-minute block"],
      ["If missed", "Fine and strike until the result is confirmed"],
    ]),
    "A missed check-in is ₿500k and a season strike. If the match was played, the result can still be entered after the play window. Confirming that result removes the missed check-in fine and strike for that kick-off."
  ),
  conditions: board(
    "Fixture conditions",
    "Weather, pitch, and kit season",
    "Home sets the match to the fixture. Weather is Fine, Rain, or Snow. Pitch is Normal, Dry, or Wet. Kit season is Summer, short sleeves, or Winter, long sleeves. The in-game season follows the home continent and the GPSL month.",
    `<div class="md-proc-row">
      ${WEATHER.map(([icon, name, detail]) => tile(name, detail, icon)).join("")}
      ${PITCH.map(([icon, name, detail]) => tile(name, detail, icon)).join("")}
      ${tile("Summer kit", "Short sleeves, when the fixture says Summer.")}
      ${tile("Winter kit", "Long sleeves, when the fixture says Winter.")}
      ${tile("Season", "Spring, Summer, Autumn, or Winter, as the fixture lists for that month.")}
    </div>`,
    "Read the chips on Schedule or the fixture before you load the match. Do not pick a different weather, pitch, or season for convenience."
  ),
  home: board(
    "Home club",
    "Stadium, weather, season, pitch",
    "The home club loads the ground named Use this stadium in game. A licensed stadium stays as provided. A Konami custom stadium uses home-kit colours and standard borders only.",
    tiles([
      ["Stadium", "The assigned in-game ground"],
      ["Weather", "Fine, Rain, or Snow"],
      ["Season", "The season on the fixture"],
      ["Pitch", "Normal, Dry, or Wet"],
    ]),
    "No statues, seasonal props, or other extras on a custom stadium."
  ),
  both: board(
    "Both clubs",
    "Kits and club",
    "Each club wears the kit listed for this fixture, home or away. A plain substitute kit is only for a clash. The club is the correct base team, or a small club renamed in matching colours.",
    tiles([
      ["Home kit", "The home side’s listed kit"],
      ["Away kit", "The away side’s listed kit"],
      ["Kit season", "Summer or Winter, as listed"],
      ["Club", "The right base team"],
    ])
  ),
  room: board(
    "Match room",
    "Settings to show on the recording",
    "Default room settings, except Injuries, which stay off. A one-leg cup adds Extra Time and Penalties. Two-leg Super8 and Bowl quarter-finals keep those off. A level aggregate then plays a 5-minute match with Penalties on and Extra Time off.",
    tiles([
      ["Length", "10-minute match"],
      ["Injuries", "Off"],
      ["Substitutes", "5"],
      ["Intervals", "3"],
      ["Form", "Random"],
      ["Pause", "PA3 or PA4, advanced skill"],
    ]),
    "PA1 and PA2 are not allowed."
  ),
  video: board(
    "Recording",
    "What the video has to show",
    "Start recording before the setup screens. The frames below are the moments that must be readable. They are a guide, not a picture of the game.",
    tiles([
      ["Room", "Match room settings"],
      ["Pre-match", "Stadium, kits, weather, pitch"],
      ["Manager", "Shown clearly"],
      ["Sub tactic", "Default formation, set before kick-off"],
      ["Squad", "Including substitutes"],
      ["Fluid", "Default formation, no dragging"],
      ["Instructions", "Left blank"],
      ["Pause", "PA level and advanced skill"],
      ["Match", "Scoreboard and HUD on"],
      ["End", "End scoreboard"],
      ["Ratings", "Player ratings"],
      ["POTM", "Player of the match"],
    ]),
    "Stop recording after the ratings and player of the match. Individual player instructions are not allowed."
  ),
  play: board(
    "On the pitch",
    "How the match is played",
    "Keep the scoreboard and the HUD on for the whole match. The result stands on the football that was played.",
    tiles([
      ["No DOGSO", "Do not deny a goal-scoring opportunity that way"],
      ["No time-wasting", "Play the match out"],
      ["Boosts", "Single Red or Blue from the 80th. Double from the 90th."],
      ["No dragging", "Formations stay the default set before kick-off"],
    ]),
    "If the connection becomes unplayable, stop and rearrange. Do not force a broken match through."
  ),
  stats: board(
    "After the match",
    "Score and squad stats",
    "On Submit result, pick the fixture and enter the score. Then fill your own squad.",
    tiles([
      ["Started", "Exactly 11"],
      ["Subbed on", "0 to 5"],
      ["Goals and assists", "For everyone who played"],
      ["Own goals", "Your G plus opponent own goals equals your score"],
      ["Rating", "Optional. A player who appeared starts at 3.0"],
      ["Player of the match", "Optional. One player at most"],
      ["Cards", "Yellow or red only if that player played"],
      ["Connection", "Rate the link, not the opponent"],
    ]),
    "A cup that is still level may ask for extra time, then the penalty winner."
  ),
  confirm: board(
    "Confirm",
    "The other club answers in Inbox",
    "Submit sends the score and your stats. The opponent confirms or rejects. A confirmed result updates the table and the player stats.",
    tiles([
      ["You", "Submit score and stats"],
      ["Opponent", "Confirm or reject in Inbox"],
      ["Then", "The fixture is played"],
    ])
  ),
  upload: board(
    "Video",
    "Post the recording after the result",
    "Each club posts its own video in the Discord Matchday videos channel for that GPSL month. Prefer confirming the result first. An early post is held until the result is confirmed.",
    tiles([
      ["Link", "YouTube, MEGA, or Google Drive"],
      ["Line", "Home score Away, then the tag"],
      ["Tags", "SL, CA, CB, or the cup code"],
      ["Fixtures", "H and A tick when each video matches"],
      ["Late", "A missing video after the grace hours is ₿500k"],
    ]),
    "Example shape: HomeShort 2-0 AwayShort [SL-MD5], with the link."
  ),
};

const STORE_KEY = "gpslMatchProcessWalk";

const PAGE_HREF = {
  matchday: "matchday.html?walk=process",
  squad: "squad.html?walk=process",
  dashboard: "dashboard.html?walk=process#clubWire",
  experience: "matchday_experience.html?walk=process",
  schedule: "fixture_schedule.html?walk=process",
  inbox: "inbox.html?walk=process",
  fixtures: "fixtures.html?walk=process",
};

function currentPage() {
  const file = String(location.pathname.split("/").pop() || "").toLowerCase();
  if (file === "squad.html") return "squad";
  if (file === "dashboard.html") return "dashboard";
  if (file === "matchday_experience.html") return "experience";
  if (file === "fixture_schedule.html") return "schedule";
  if (file === "inbox.html") return "inbox";
  if (file === "fixtures.html") return "fixtures";
  return "matchday";
}

function rememberStep(index) {
  sessionStorage.setItem(STORE_KEY, String(index));
}

function storedStep() {
  const raw = sessionStorage.getItem(STORE_KEY);
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

const STEPS = [
  {
    page: "matchday",
    text: "This is the match process. The walkthrough moves around the GPSL site: Club Wire, Matchday Experience, the match squad, the club Squad page, Schedule, then back for the result, the stats, Inbox, and the video. The game itself stays on a quiet board.",
    board: "overview",
    tab: "squad",
  },
  {
    page: "dashboard",
    text: "Club Wire on the Dashboard is the first stop. It shows what is due for your club, including arrange, reply, and check-in cut-offs for the match.",
    target: "#clubWire",
  },
  {
    page: "dashboard",
    text: "Beside it, the matchday checklist follows tonight’s fixture: kick-off, squad, check-in, the recording ticks, the result, and the video.",
    target: "#matchdayChecklist",
  },
  {
    page: "experience",
    text: "Matchday Experience is the one board for tonight. It walks the same order: kick-off, squad, check-in, checklist, result, and video.",
    target: "#xpMount",
  },
  {
    page: "matchday",
    text: "Choose the squad on Match Day before check-in: 11 starters, 12 subs, a goalkeeper, and nobody injured or suspended. Save it for this match, or leave the default if that lineup is the one you will use.",
    tab: "squad",
    target: "#squadPanel",
  },
  {
    page: "squad",
    text: "The club Squad page is the list those players come from. Check who is fit, injured, or suspended before you choose the matchday squad. One of our own and Fan Favourite stay on this page. Nothing is saved in this walkthrough.",
    target: "#squadSections",
  },
  {
    page: "schedule",
    text: "Schedule is where both clubs check in, from 10 minutes before kick-off until 10 minutes after. Open the fixture from Experience or Fixtures when a real match is on.",
    target: "#scheduleRoot",
    board: "checkin",
  },
  {
    page: "experience",
    text: "After both clubs check in, Matchday Experience opens the matchday checklist. Tick recording, room, squad, and tactics there before the result.",
    target: "#xpMount",
  },
  {
    page: "matchday",
    text: "The next stretch is in the game, so it stays on this board. Weather is Fine, Rain, or Snow. Pitch is Normal, Dry, or Wet. Kit season is Summer or Winter. Season is the one on the fixture.",
    board: "conditions",
    tab: "squad",
  },
  {
    page: "matchday",
    text: "The home club loads the assigned stadium, then sets weather, season, and pitch to the fixture.",
    board: "home",
  },
  {
    page: "matchday",
    text: "Both clubs set the listed kits and the correct club. A plain substitute kit is only used if the kits clash.",
    board: "both",
  },
  {
    page: "matchday",
    text: "Show the match room settings on the recording. Injuries stay off. The pause before kick-off is PA3 or PA4, with advanced skill.",
    board: "room",
  },
  {
    page: "matchday",
    text: "The video has to show the setup, the squad and tactics, the pause, the match with the HUD on, the end scoreboard, the ratings, and player of the match.",
    board: "video",
  },
  {
    page: "matchday",
    text: "During the match, keep the scoreboard and HUD on. No time-wasting, and no dragging players into a new shape.",
    board: "play",
  },
  {
    page: "matchday",
    text: "After the match, Submit result is on Match Day. Pick the fixture and enter the score. A fixture marked confirm is the opponent’s score, waiting for you.",
    tab: "submit",
    target: "#submitPanel",
  },
  {
    page: "matchday",
    text: "Stats are for your own squad. Eleven started, up to five subbed on, goals and assists, cards, and the connection rating. Rating and player of the match are optional.",
    tab: "submit",
    board: "stats",
  },
  {
    page: "inbox",
    text: "Inbox is where the opponent confirms or rejects the result. A confirmed result updates the table and the player stats.",
    target: "#inboxToolbar",
  },
  {
    page: "fixtures",
    text: "Fixtures shows the H and A ticks when each club’s video is matched. Click a tick to open that video.",
    target: "#fixturesRoot",
  },
  {
    page: "fixtures",
    text: "Each club posts its own video in the Discord Matchday videos channel after the result. Prefer confirming first. A missing video after the grace hours is ₿500k.",
    board: "upload",
  },
  {
    page: "experience",
    text: "Matchday Experience shows the same finish: result, confirm, and video. That is the match night. Exit ends the walkthrough on this page.",
    target: "#xpMount",
  },
];

function ensureStyles() {
  if (document.getElementById("mdProcWalkStyle")) return;
  const style = document.createElement("style");
  style.id = "mdProcWalkStyle";
  style.textContent = `
    .md-walk-banner { position: sticky; top: 0; z-index: 40; padding: 10px 14px; border-bottom: 1px solid #665020; background: #2a2208; color: #e8c86a; font-size: 13px; }
    .md-walk-card { position: fixed; right: 16px; bottom: 16px; z-index: 50; width: min(400px, calc(100vw - 32px)); padding: 12px 14px; border: 1px solid #665020; border-radius: 10px; background: #1a160c; color: #eee; box-shadow: 0 8px 24px rgba(0,0,0,.45); }
    .md-walk-kicker { margin: 0 0 6px; color: #ffcc66; font-size: 12px; font-weight: 700; }
    .md-walk-text { margin: 0 0 10px; font-size: 14px; line-height: 1.4; }
    .md-walk-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .md-walk-actions .button { margin: 0; padding: 8px 14px; border: none; border-radius: 6px; font-weight: 700; cursor: pointer; background: #ff9900; color: #111; }
    .md-walk-actions .button.secondary { background: #444; color: #eee; }
    .md-walk-pointer { position: fixed; left: 0; top: 0; z-index: 60; width: 18px; height: 18px; margin: -4px 0 0 -4px; border-radius: 50% 50% 50% 0; background: #ff9900; transform: rotate(-45deg); pointer-events: none; }
    .md-walk-target { outline: 2px solid #ff9900; outline-offset: 3px; }
    .md-proc-board { margin: 12px 16px 16px; padding: 16px 18px; border: 1px solid #3a3424; border-radius: 10px; background: #16140f; color: #ddd; }
    .md-proc-kicker { margin: 0 0 6px; color: #c4a15a; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; }
    .md-proc-board h3 { margin: 0 0 8px; color: #f0e2c0; font-size: 18px; }
    .md-proc-lead, .md-proc-note { color: #b7b1a4; font-size: 13px; line-height: 1.45; }
    .md-proc-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
    .md-proc-tile { min-height: 78px; padding: 10px 12px; border: 1px solid #3a3428; border-radius: 8px; background: #12100c; }
    .md-proc-tile b { display: block; color: #e8d7b0; font-size: 13px; }
    .md-proc-tile span { display: block; margin-top: 4px; color: #9a9488; font-size: 12px; line-height: 1.35; }
    .md-proc-tile img { width: 22px; height: 22px; display: block; margin-bottom: 6px; }
    .md-proc-rail { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
    .md-proc-rail li { padding: 6px 10px; border-radius: 999px; border: 1px solid #4a4030; color: #d8c9a4; font-size: 12px; }
  `;
  document.head.appendChild(style);
}

function ensureBoardHost() {
  let host = document.getElementById("mdProcessBoard");
  if (host) return host;
  host = document.createElement("div");
  host.id = "mdProcessBoard";
  host.className = "md-proc-board";
  host.hidden = true;
  const nav = document.getElementById("nav");
  if (nav?.parentNode) nav.parentNode.insertBefore(host, nav.nextSibling);
  else document.body.prepend(host);
  return host;
}

function ensureChrome() {
  ensureStyles();
  ensureBoardHost();
  if (!document.getElementById("mdProcBanner")) {
    const banner = document.createElement("div");
    banner.id = "mdProcBanner";
    banner.className = "md-walk-banner";
    banner.hidden = true;
    banner.textContent =
      "Walkthrough — the match process. Your club stays on the page, and nothing here is submitted.";
    document.body.appendChild(banner);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "mdProcCard";
    card.className = "md-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="md-walk-kicker" id="mdProcKicker"></p>
      <p class="md-walk-text" id="mdProcText"></p>
      <div class="md-walk-actions">
        <button type="button" class="button secondary" id="mdProcBack">Back</button>
        <button type="button" class="button" id="mdProcNext">Next</button>
        <button type="button" class="button secondary" id="mdProcExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#mdProcBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#mdProcNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#mdProcExit").addEventListener("click", () => stopMatchProcessWalkthrough());
  }
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "mdProcPointer";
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
  if (!el || el.hidden || !pointer) {
    if (pointer) pointer.hidden = true;
    return;
  }
  el.classList.add("md-walk-target");
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  window.setTimeout(() => {
    if (!active) return;
    const r = el.getBoundingClientRect();
    pointer.hidden = false;
    pointer.style.transform = `translate(${Math.round(r.left + Math.min(28, r.width / 2))}px, ${Math.round(r.top + Math.min(22, r.height / 2))}px)`;
  }, 280);
}

function paintBoard(key) {
  const host = document.getElementById("mdProcessBoard");
  if (!host) return;
  if (!key || !BOARDS[key]) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;
  host.innerHTML = BOARDS[key];
}

function paint() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  card.querySelector("#mdProcKicker").textContent = `${stepIndex + 1} of ${STEPS.length}`;
  card.querySelector("#mdProcText").textContent = step.text;
  card.querySelector("#mdProcBack").disabled = stepIndex === 0;
  card.querySelector("#mdProcNext").textContent = stepIndex === STEPS.length - 1 ? "Finish" : "Next";
  rememberStep(stepIndex);
  if (step.tab) showTab?.(step.tab);
  paintBoard(step.board || "");
  const aim = () => {
    if (!active) return;
    pointAt(step.target || (step.board ? "#mdProcessBoard" : ""));
  };
  window.setTimeout(aim, 80);
  window.setTimeout(aim, 700);
  window.setTimeout(aim, 1800);
  window.setTimeout(aim, 3600);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopMatchProcessWalkthrough();
    return;
  }
  if (next < 0) return;
  const step = STEPS[next];
  rememberStep(next);
  if (step?.page && step.page !== currentPage()) {
    location.href = PAGE_HREF[step.page] || PAGE_HREF.matchday;
    return;
  }
  stepIndex = next;
  paint();
}

function guardClicks(e) {
  if (!active) return;
  const el = e.target.closest?.("button, a, input, select, textarea");
  if (!el) return;
  if (el.closest("#mdProcCard, .matchday-walk-bar")) return;
  if (el.closest(".matchday-tabs")) return;
  e.preventDefault();
  e.stopPropagation();
}

export function matchProcessWalkthroughActive() {
  return active;
}

export function startMatchProcessWalkthrough(handlers = {}) {
  ensureChrome();
  showTab = handlers.showTab || null;
  onExit = handlers.onExit || null;
  active = true;
  const resumeAt = Number.isInteger(handlers.step) ? handlers.step : 0;
  stepIndex = Math.min(Math.max(resumeAt, 0), STEPS.length - 1);
  rememberStep(stepIndex);
  const step = STEPS[stepIndex];
  if (step?.page && step.page !== currentPage()) {
    location.href = PAGE_HREF[step.page] || PAGE_HREF.matchday;
    return;
  }
  document.body.classList.add("md-walk-on");
  document.getElementById("mdProcBanner").hidden = false;
  card.hidden = false;
  document.addEventListener("click", guardClicks, true);
  paint();
}

export function stopMatchProcessWalkthrough() {
  if (!active) return;
  active = false;
  clearTargets();
  paintBoard("");
  document.body.classList.remove("md-walk-on");
  const banner = document.getElementById("mdProcBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  if (pointer) pointer.hidden = true;
  document.removeEventListener("click", guardClicks, true);
  sessionStorage.removeItem(STORE_KEY);
  const done = onExit;
  showTab = null;
  onExit = null;
  done?.();
}

export function resumeMatchProcessWalkthrough(handlers = {}) {
  const step = storedStep();
  const flagged = new URLSearchParams(location.search).get("walk") === "process";
  if (step == null && !flagged) return false;
  if (active) return true;
  startMatchProcessWalkthrough({ ...handlers, step: step == null ? 0 : step });
  return true;
}
