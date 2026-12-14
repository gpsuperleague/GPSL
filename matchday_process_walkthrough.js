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
      ["If missed", "Fine and strike still apply"],
    ]),
    "A missed check-in is ₿500k and a season strike. If the match was played, the result can still be entered after the play window."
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
      ["Link", "YouTube or MEGA"],
      ["Line", "Home score Away, then the tag"],
      ["Tags", "SL, CA, CB, or the cup code"],
      ["Fixtures", "H and A tick when each video matches"],
      ["Late", "A missing video after the grace hours is ₿500k"],
    ]),
    "Example shape: HomeShort 2-0 AwayShort [SL-MD5], with the link."
  ),
};

const STEPS = [
  {
    text: "This is the match process, from the saved squad through the result, the stats, and the video. The board is used where the game, the recording, or Discord cannot be opened here.",
    board: "overview",
    tab: "squad",
  },
  {
    text: "Save the match squad before check-in: 11 starters, a goalkeeper, and nobody injured or suspended. The other walkthrough on this page shows the pitch clicks. This tour treats that save as done.",
    tab: "squad",
    target: "#squadPanel",
  },
  {
    text: "Check in on the schedule page, from 10 minutes before kick-off until 10 minutes after. Both clubs have to check in before Match Day opens for the play block.",
    board: "checkin",
  },
  {
    text: "Weather, pitch, season, and kit season all come from the fixture. Home sets weather, season, and pitch. Both clubs wear the kit season listed, Summer or Winter.",
    board: "conditions",
  },
  {
    text: "The home club loads the assigned stadium, then sets weather, season, and pitch to the fixture.",
    board: "home",
  },
  {
    text: "Both clubs set the listed kits and the correct club. A plain substitute kit is only used if the kits clash.",
    board: "both",
  },
  {
    text: "Show the match room settings on the recording. Injuries stay off. The pause before kick-off is PA3 or PA4, with advanced skill.",
    board: "room",
  },
  {
    text: "The video has to show the setup, the squad and tactics, the pause, the match with the HUD on, the end scoreboard, the ratings, and player of the match.",
    board: "video",
  },
  {
    text: "During the match, keep the scoreboard and HUD on. No time-wasting, and no dragging players into a new shape.",
    board: "play",
  },
  {
    text: "After the match, open Submit result. Pick the fixture and enter the score. If you are confirming, the fixture marked confirm comes first.",
    tab: "submit",
    target: "#submitPanel",
  },
  {
    text: "Stats are for your own squad. Eleven started, up to five subbed on, goals and assists, cards, and the connection rating. Rating and player of the match are optional.",
    tab: "submit",
    board: "stats",
    target: "#playerStatsPanel",
  },
  {
    text: "Submit for confirmation sends the score and stats. The opponent confirms in Inbox. A wrong score can be rejected so it can be entered again.",
    tab: "submit",
    board: "confirm",
    target: "#submitResultBtn",
  },
  {
    text: "Then each club posts its own video. Fixtures shows a tick for home and for away when the post matches. A missing video after the grace period is fined.",
    board: "upload",
  },
  {
    text: "That is the match night: squad, check-in, conditions, setup, recording, play, result, stats, confirm, and video. Exit leaves this page as it was.",
    board: "overview",
    tab: "squad",
  },
];

function ensureChrome() {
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
  if (step.tab) showTab?.(step.tab);
  paintBoard(step.board || "");
  window.setTimeout(() => {
    if (!active) return;
    pointAt(step.board ? "#mdProcessBoard" : step.target);
  }, 40);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopMatchProcessWalkthrough();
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
  stepIndex = 0;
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
  const done = onExit;
  showTab = null;
  onExit = null;
  done?.();
}
