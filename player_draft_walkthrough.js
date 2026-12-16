/**
 * Player draft walkthrough.
 * Stand-in players only. The host never opens a listing, spends a credit, or saves a bid.
 * Hops GPDB → Draft Auction → the player bid page, and keeps the demo clocks running.
 */

import {
  getDraftCountdownTick,
  getDraftTimelineFromStart,
  draftPhaseLabel,
} from "./draft_timeline.js";

const STORE_KEY = "gpslPlayerDraftWalk";
const START_KEY = "gpslPlayerDraftWalkStart";
const OPEN_ID = "91001001";
const RIVAL_ID = "91001002";
const WALK = "draft";

const PAGE_HREF = {
  gpdb: `GPDB.html?walk=${WALK}`,
  draft: `draftauction.html?walk=${WALK}`,
  playerOpen: `draftauction_player.html?walk=${WALK}&player=${OPEN_ID}`,
  playerRival: `draftauction_player.html?walk=${WALK}&player=${RIVAL_ID}`,
};

let active = false;
let stepIndex = 0;
let card = null;
let pointer = null;
let tickTimer = null;
let observer = null;
let painting = false;

function currentPage() {
  const file = String(location.pathname.split("/").pop() || "").toLowerCase();
  if (file === "draftauction.html") return "draft";
  if (file === "draftauction_player.html") return "player";
  return "gpdb";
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

function walkState() {
  const opened = stepIndex >= 6;
  const joined = stepIndex >= 12;
  return {
    opened,
    joined,
    earned: opened ? 2 : 0,
    used: joined ? 1 : 0,
    credits: (opened ? 2 : 0) - (joined ? 1 : 0),
  };
}

function formatMoney(n) {
  return `₿ ${Number(n).toLocaleString("en-GB")}`;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}

function paintTimers() {
  if (!active) return;
  const start = demoStart();
  const now = new Date();
  const tick = getDraftCountdownTick(now, start);
  const timeline = getDraftTimelineFromStart(start);
  const line = `${tick.label} ${formatDuration(tick.ms)}`;
  const sub = timeline
    ? `Day 1 19:00 UK open · Day 2 18:00 UK cutoff · random finish 18:50–18:59 UK`
    : "";

  setText(document.getElementById("draftCountdown"), line);
  setText(document.getElementById("draftLocalStart"), sub);
  setText(document.getElementById("draftStatus"), draftPhaseLabel(tick.phase));
  setText(document.getElementById("timeRemaining"), line);
  setText(document.getElementById("timeRemainingSub"), sub);
}

function setHtml(el, html) {
  if (!el || el.innerHTML === html) return;
  el.innerHTML = html;
}

function setText(el, text) {
  if (!el || el.textContent === text) return;
  el.textContent = text;
}

function paintCredits() {
  const state = walkState();
  const html = `<b>Draft Credits:</b> ${state.credits}<br><span style="font-size:11px;color:#aaa;">Earned: ${state.earned} | Used: ${state.used}</span>`;
  setHtml(document.getElementById("draftCreditsPanel"), html);
  setHtml(document.getElementById("creditPanel"), html);
  setText(
    document.getElementById("creditsInfo"),
    `Draft credits: ${state.credits} (earned ${state.earned}, used ${state.used})`
  );
}

function gpdbDemoRowsHtml() {
  const head = document.querySelectorAll("#tableHead th");
  const colCount = Math.max(head.length, 4);
  const state = walkState();
  const openAction = state.opened
    ? `<span class="locked-msg">In Draft Auction</span>`
    : `<button type="button" class="button draft-offer-btn" data-player-id="${OPEN_ID}" data-walk-demo="1">Draft Offer</button>`;

  const cellsFor = (player) => {
    const cells = [];
    for (let i = 0; i < colCount; i += 1) {
      const col = head[i]?.getAttribute("data-col") || "";
      if (col === "Name" || i === 0) {
        cells.push(`<td data-col="Name"><strong>${player.name}</strong></td>`);
      } else if (col === "Position") {
        cells.push(`<td data-col="Position">${player.pos}</td>`);
      } else if (col === "Nation") {
        cells.push(`<td data-col="Nation">${player.nation}</td>`);
      } else if (col === "Rating") {
        cells.push(`<td data-col="Rating">${player.rating}</td>`);
      } else if (col === "market_value") {
        cells.push(`<td data-col="market_value">${formatMoney(player.mv)}</td>`);
      } else if (col === "Contracted_Team") {
        cells.push(`<td data-col="Contracted_Team">FREE AGENT</td>`);
      } else if (i === colCount - 1) {
        cells.push(`<td>${player.action}</td>`);
      } else {
        cells.push(`<td>—</td>`);
      }
    }
    return cells.join("");
  };

  return `
    <tr id="pdWalkOpenRow" data-walk-demo="1">
      ${cellsFor({
        name: "A. Draft",
        pos: "CMF",
        nation: "England",
        rating: "78",
        mv: 12000000,
        action: openAction,
      })}
    </tr>
    <tr id="pdWalkRivalRow" data-walk-demo="1">
      ${cellsFor({
        name: "R. Rival",
        pos: "CF",
        nation: "Spain",
        rating: "80",
        mv: 18000000,
        action: `<span class="locked-msg">In Draft Auction</span>`,
      })}
    </tr>
  `;
}

function paintGpdb() {
  const nameFilter = document.getElementById("filter-Name");
  if (nameFilter && nameFilter.value !== "Draft") nameFilter.value = "Draft";
  const body = document.getElementById("tableBody");
  if (!body) return;
  const html = gpdbDemoRowsHtml();
  const openRow = body.querySelector("#pdWalkOpenRow");
  const rivalRow = body.querySelector("#pdWalkRivalRow");
  const offerStillOpen = !!openRow?.querySelector(".draft-offer-btn");
  const wantOffer = !walkState().opened;
  if (!openRow || !rivalRow || offerStillOpen !== wantOffer || body.querySelectorAll("tr").length !== 2) {
    body.innerHTML = html;
  }
  setText(document.getElementById("gpdbPlayerCount"), "Walkthrough stand-ins: 2 free agents");
}

function paintDraftList() {
  const body = document.getElementById("draftTableBody");
  if (!body) return;
  const state = walkState();
  const rows = [];
  if (state.opened) {
    rows.push(`
      <tr id="pdWalkOpenThread" data-walk-demo="1" class="draft-row-my-leading">
        <td class="col-fav">☆</td>
        <td class="col-thumb"></td>
        <td class="col-player"><strong>A. Draft</strong></td>
        <td class="col-compact">CMF</td>
        <td class="col-compact">78</td>
        <td class="col-money">${formatMoney(12000000)}</td>
        <td class="col-money">${formatMoney(12000000)}</td>
        <td class="col-leading-club">Your club</td>
        <td class="col-owner">You</td>
        <td class="col-last-bid">Just now</td>
        <td class="col-compact">
          <button type="button" class="bid-btn enabled" data-konami-id="${OPEN_ID}" data-walk-demo="1">Bid</button>
        </td>
      </tr>`);
  }
  rows.push(`
    <tr id="pdWalkRivalThread" data-walk-demo="1" class="${state.joined ? "draft-row-my-bid" : ""}">
      <td class="col-fav">☆</td>
      <td class="col-thumb"></td>
      <td class="col-player"><strong>R. Rival</strong></td>
      <td class="col-compact">CF</td>
      <td class="col-compact">80</td>
      <td class="col-money">${formatMoney(18000000)}</td>
      <td class="col-money">${formatMoney(18500000)}</td>
      <td class="col-leading-club">Riverside Demo</td>
      <td class="col-owner">Demo</td>
      <td class="col-last-bid">2 min ago</td>
      <td class="col-compact">
        <button type="button" class="bid-btn enabled" data-konami-id="${RIVAL_ID}" data-walk-demo="1">Bid</button>
      </td>
    </tr>`);
  const html = rows.join("");
  const hasRival = !!body.querySelector("#pdWalkRivalThread");
  const hasOpen = !!body.querySelector("#pdWalkOpenThread");
  const joinedNow = body.querySelector("#pdWalkRivalThread")?.classList.contains("draft-row-my-bid") === true;
  if (
    !hasRival ||
    hasOpen !== state.opened ||
    joinedNow !== state.joined ||
    body.querySelectorAll("tr[data-walk-demo='1']").length !== (state.opened ? 2 : 1)
  ) {
    body.innerHTML = html;
  }
}

function playerIdFromUrl() {
  return String(new URLSearchParams(location.search).get("player") || RIVAL_ID);
}

function paintPlayerPage() {
  const rival = playerIdFromUrl() === RIVAL_ID;
  const state = walkState();
  setText(document.getElementById("playerName"), rival ? "R. Rival" : "A. Draft");
  setText(
    document.getElementById("playerMeta"),
    rival ? "CF · Spain · Rating 80 · Free agent" : "CMF · England · Rating 78 · Free agent"
  );
  setText(
    document.getElementById("playerValue"),
    rival ? `Market value ${formatMoney(18000000)}` : `Market value ${formatMoney(12000000)}`
  );
  setText(
    document.getElementById("currentHighest"),
    rival
      ? `Highest bid ${formatMoney(state.joined ? 19000000 : 18500000)}`
      : `Highest bid ${formatMoney(12000000)}`
  );
  setText(
    document.getElementById("leadingClub"),
    rival
      ? state.joined
        ? "Leading club: your club"
        : "Leading club: Riverside Demo"
      : "Leading club: your club"
  );
  const historyHtml = rival
    ? `<tr><td>Earlier</td><td>Riverside Demo</td><td>${formatMoney(18500000)}</td><td>First Bid</td><td>Earned 2 credits</td></tr>${
        state.joined
          ? `<tr><td>Just now</td><td>Your club</td><td>${formatMoney(19000000)}</td><td>Join Bid</td><td>Consumed 1 credit</td></tr>`
          : ""
      }`
    : `<tr><td>Just now</td><td>Your club</td><td>${formatMoney(12000000)}</td><td>First Bid</td><td>Earned 2 credits</td></tr>`;
  setHtml(document.getElementById("historyBody"), historyHtml);
  const amount = document.getElementById("bidAmount");
  if (amount && !amount.value) {
    amount.value = rival ? "19,000,000" : "12,000,000";
  }
}

function paintDemo() {
  if (!active || painting) return;
  painting = true;
  try {
    paintTimers();
    paintCredits();
    const page = currentPage();
    if (page === "gpdb") paintGpdb();
    if (page === "draft") paintDraftList();
    if (page === "player") paintPlayerPage();
  } finally {
    painting = false;
  }
}

function ensureStyles() {
  if (document.getElementById("pdWalkStyles")) return;
  const style = document.createElement("style");
  style.id = "pdWalkStyles";
  style.textContent = `
    .pd-walk-banner {
      position: sticky; top: 0; z-index: 40; margin: 0 0 12px; padding: 10px 12px;
      border: 1px solid #665020; background: #2a2208; color: #e8c86a; font-size: 13px;
    }
    .pd-walk-card {
      position: fixed; right: 16px; bottom: 16px; z-index: 80;
      width: min(380px, calc(100vw - 32px)); padding: 12px 14px;
      border: 1px solid #665020; border-radius: 10px; background: #1a160c; color: #eee;
      box-shadow: 0 8px 24px rgba(0,0,0,.45);
    }
    .pd-walk-kicker { margin: 0 0 6px; color: #ffcc66; font-size: 12px; font-weight: 700; }
    .pd-walk-text { margin: 0 0 10px; font-size: 14px; line-height: 1.4; }
    .pd-walk-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .pd-walk-pointer {
      position: fixed; left: 0; top: 0; z-index: 90; width: 18px; height: 18px;
      margin: -4px 0 0 -4px; border-radius: 50% 50% 50% 0; background: #ff9900;
      transform: rotate(-45deg); pointer-events: none;
      box-shadow: 0 0 0 4px rgba(255,153,0,.28);
    }
    .pd-walk-target { outline: 2px solid #ff9900; outline-offset: 3px; }
    .page-walk-pick {
      display: inline-flex; gap: 8px; align-items: center; margin: 0 0 12px;
      color: #ccc; font-size: 13px; font-weight: 700;
    }
    .page-walk-pick select {
      min-width: 190px; padding: 8px 10px; background: #222; color: #eee;
      border: 1px solid #555; border-radius: 6px;
    }
    @media (max-width: 720px) {
      .pd-walk-card { left: 12px; right: 12px; bottom: 12px; width: auto; }
    }
  `;
  document.head.appendChild(style);
}

function ensureChrome() {
  ensureStyles();
  if (!document.getElementById("pdWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "pdWalkBanner";
    banner.className = "pd-walk-banner";
    banner.hidden = true;
    banner.textContent =
      "Walkthrough — A. Draft and R. Rival are standing in. Your live draft stays hidden, and nothing here is saved.";
    document.body.insertBefore(banner, document.body.firstChild);
  }
  if (!card) {
    card = document.createElement("div");
    card.id = "pdWalkCard";
    card.className = "pd-walk-card";
    card.hidden = true;
    card.innerHTML = `
      <p class="pd-walk-kicker" id="pdWalkKicker"></p>
      <p class="pd-walk-text" id="pdWalkText"></p>
      <div class="pd-walk-actions">
        <button type="button" class="button secondary" id="pdWalkBack">Back</button>
        <button type="button" class="button" id="pdWalkNext">Next</button>
        <button type="button" class="button secondary" id="pdWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#pdWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#pdWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#pdWalkExit").addEventListener("click", () => stopPlayerDraftWalkthrough());
  }
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "pdWalkPointer";
    pointer.className = "pd-walk-pointer";
    pointer.hidden = true;
    pointer.setAttribute("aria-hidden", "true");
    document.body.appendChild(pointer);
  }
}

function clearTargets() {
  document.querySelectorAll(".pd-walk-target").forEach((el) => el.classList.remove("pd-walk-target"));
}

function pointAt(selector) {
  clearTargets();
  const el = selector ? document.querySelector(selector) : null;
  if (!el || !pointer) {
    if (pointer) pointer.hidden = true;
    return;
  }
  el.classList.add("pd-walk-target");
  el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  window.setTimeout(() => {
    if (!active) return;
    const r = el.getBoundingClientRect();
    pointer.hidden = false;
    pointer.style.transform = `translate(${Math.round(r.left + Math.min(28, r.width / 2))}px, ${Math.round(r.top + Math.min(22, r.height / 2))}px)`;
  }, 280);
}

function openDemoOffer() {
  const backdrop = document.getElementById("make-offer-modal-backdrop");
  if (!backdrop) return;
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("offerPlayerName", "A. Draft");
  set("offerPlayerPosition", "Position: CMF");
  set("offerPlayerPlaystyle", "Playstyle: Box-to-Box");
  set("offerPlayerRating", "Rating: 78");
  set("offerPlayerMV", "Market Value: ₿ 12,000,000");
  const amount = document.getElementById("offerAmount");
  if (amount) amount.value = "12,000,000";
  const confirmBtn = document.getElementById("confirmOfferBtn");
  if (confirmBtn) confirmBtn.textContent = "Submit opening draft bid";
  const maxBlock = document.getElementById("draftMaxBidBlock");
  if (maxBlock) maxBlock.style.display = "";
  const err = document.getElementById("offerError");
  if (err) err.textContent = "Walkthrough — this opening bid is not saved.";
  backdrop.style.display = "flex";
}

function closeDemoOffer() {
  const backdrop = document.getElementById("make-offer-modal-backdrop");
  if (backdrop) backdrop.style.display = "none";
}

const STEPS = [
  {
    page: "gpdb",
    text: "This is the player draft. Look players up on GPDB, open a free agent from there, then bid on the Draft Auction threads. A. Draft and R. Rival stand in for this walkthrough. The clocks on each page keep running. Nothing is saved.",
    target: "#pageTitle",
  },
  {
    page: "gpdb",
    text: "Use the Name filter to look a player up. Search ignores accents and looks across the whole database, not only the current page. Draft uses the same Name box.",
    target: "#filter-Name",
    enter: () => {
      const input = document.getElementById("filter-Name");
      if (input) input.value = "Draft";
    },
  },
  {
    page: "gpdb",
    text: "GPDB is the full player list. Free agents can be opened while the draft is live. Contracted players use Make Offer in a transfer window instead. The walkthrough keeps these two stand-in free agents on the page.",
    target: "#playersTable",
  },
  {
    page: "gpdb",
    text: "The timer on GPDB counts the live window. Day 1 opens at 19:00 UK. Day 2 cutoff is 18:00 UK. After that, GPDB Draft Offer locks. The countdown here is the walkthrough clock, not a closed live window.",
    target: "#draftCountdownContainer",
  },
  {
    page: "gpdb",
    text: "Draft credits sit beside the timer. You start at 0. Opening a free agent is how you earn the credits later used to join someone else’s thread.",
    target: "#draftCreditsPanel",
  },
  {
    page: "gpdb",
    text: "Draft Offer on a free agent starts that player’s auction. Next opens the stand-in offer box for A. Draft. The first club to bid opens the thread.",
    target: "#pdWalkOpenRow .draft-offer-btn, #pdWalkOpenRow",
    enter: () => closeDemoOffer(),
  },
  {
    page: "gpdb",
    text: "Submit opening draft bid places the first bid and opens the auction. That first bid earns 2 credits. This walkthrough records the demo only — A. Draft now shows In Draft Auction, and the credit count moves to 2.",
    target: "#make-offer-modal, #confirmOfferBtn",
    enter: () => openDemoOffer(),
  },
  {
    page: "draft",
    text: "Draft Auction lists threads someone has already opened. It is not the full free-agent pool. New names still start from GPDB. A. Draft is now on this list because the walkthrough opened that thread.",
    target: "#draftTableBody",
    enter: () => closeDemoOffer(),
  },
  {
    page: "draft",
    text: "The Draft Auction timer uses the same clocks: open, cutoff, then the random finish. After 18:00 UK the label moves to the 18:50 random window. The exact finish second stays hidden until bidding locks.",
    target: "#draftCountdownContainer",
  },
  {
    page: "draft",
    text: "Credits on this page are Earned minus Used. Each first bid earns 2. Joining a thread someone else opened uses 1. Raising a bid on a thread you already joined does not use another credit.",
    target: "#creditPanel",
  },
  {
    page: "draft",
    text: "R. Rival is already open. Riverside Demo holds the high bid. To bid on a player already on this page, open Bid. That join needs at least 1 credit, unless your club is already in the thread.",
    target: "#pdWalkRivalThread .bid-btn, #pdWalkRivalThread",
  },
  {
    page: "player",
    player: RIVAL_ID,
    text: "This is the player auction page. Highest bid, leading club, and the same draft timer sit at the top. Place a bid above the current high. Quick Bid and the ± buttons move by the usual steps.",
    target: ".bid-panel",
  },
  {
    page: "player",
    player: RIVAL_ID,
    text: "Submit Bid on this stand-in join spends 1 credit. History then shows Join Bid · Consumed 1 credit. After you are in, later raises do not spend another credit. Max bid can auto-raise by ₿500k up to your ceiling when someone outbids you.",
    target: "#submitBidBtn",
    enter: () => {
      const status = document.getElementById("bidStatus");
      if (status) status.textContent = "Walkthrough join bid recorded. No live bid was saved.";
    },
  },
  {
    page: "player",
    player: RIVAL_ID,
    text: "Cut-offs: GPDB can open a free agent only from Day 1 19:00 UK until Day 2 18:00 UK. After 18:00 you cannot start a new free agent. Threads already open stay bidable until the secret finish between 18:50 and 18:59 UK. A club already in a thread can keep raising. A club joining after cutoff still needs a credit. When bidding locks, the high bid wins and settlement follows.",
    target: "#timeRemaining",
  },
  {
    page: "draft",
    text: "Back on the list, saved threads use the star and also show in Transfer Centre. Limited Draft windows swap credits for a signing cap. Fair play still applies: do not open rooms or min-step probe just to force a rival’s max bid up. Exit returns you to the live pages.",
    target: "#draftAuctionRules",
  },
];

function stepHref(step) {
  if (!step) return PAGE_HREF.gpdb;
  if (step.page === "player") {
    return step.player === OPEN_ID ? PAGE_HREF.playerOpen : PAGE_HREF.playerRival;
  }
  return PAGE_HREF[step.page] || PAGE_HREF.gpdb;
}

function pageMatches(step) {
  if (!step) return false;
  if (step.page !== currentPage()) return false;
  if (step.page === "player" && step.player && playerIdFromUrl() !== step.player) return false;
  return true;
}

function paint() {
  const step = STEPS[stepIndex];
  if (!step || !card) return;
  paintDemo();
  step.enter?.();
  paintDemo();
  card.querySelector("#pdWalkKicker").textContent = `${stepIndex + 1} of ${STEPS.length}`;
  card.querySelector("#pdWalkText").textContent = step.text;
  card.querySelector("#pdWalkBack").disabled = stepIndex === 0;
  card.querySelector("#pdWalkNext").textContent =
    stepIndex === STEPS.length - 1 ? "Finish" : "Next";
  rememberStep(stepIndex);
  const aim = () => {
    if (active) pointAt(step.target || "");
  };
  window.setTimeout(aim, 80);
  window.setTimeout(aim, 700);
  window.setTimeout(aim, 2000);
}

function go(next) {
  if (!active) return;
  if (next >= STEPS.length) {
    stopPlayerDraftWalkthrough();
    return;
  }
  if (next < 0) return;
  const step = STEPS[next];
  rememberStep(next);
  if (!pageMatches(step)) {
    location.href = stepHref(step);
    return;
  }
  stepIndex = next;
  paint();
}

function blockLiveWrites(event) {
  if (!active) return;
  const el = event.target?.closest?.(
    "#confirmOfferBtn, #submitBidBtn, #playerMaxBidSetBtn, #gpdbMaxBidSetBtn, #quickBidBtn, .draft-offer-btn, .bid-btn, .free-pick-btn"
  );
  if (!el) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  if (el.classList.contains("draft-offer-btn")) {
    openDemoOffer();
    return;
  }
  if (el.id === "confirmOfferBtn") {
    closeDemoOffer();
    if (stepIndex < 6) go(6);
    paintDemo();
    return;
  }
  if (el.classList.contains("bid-btn")) {
    const id = el.getAttribute("data-konami-id") || RIVAL_ID;
    rememberStep(id === RIVAL_ID ? 11 : 11);
    location.href =
      id === OPEN_ID ? PAGE_HREF.playerOpen : PAGE_HREF.playerRival;
    return;
  }
  if (el.id === "submitBidBtn" && stepIndex < 12) {
    go(12);
  }
}

function watchDom() {
  if (observer) observer.disconnect();
  observer = new MutationObserver(() => {
    if (!active || painting) return;
    paintDemo();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

export function playerDraftWalkthroughActive() {
  return active;
}

export function startPlayerDraftWalkthrough(handlers = {}) {
  ensureChrome();
  if (handlers.fresh) {
    clearStore();
    demoStart();
  }
  active = true;
  const resumeAt = Number.isInteger(handlers.step)
    ? handlers.step
    : handlers.fresh
      ? 0
      : storedStep() ?? 0;
  stepIndex = Math.min(Math.max(resumeAt, 0), STEPS.length - 1);
  rememberStep(stepIndex);
  const step = STEPS[stepIndex];
  if (!pageMatches(step)) {
    location.href = stepHref(step);
    return;
  }
  document.body.classList.add("pd-walk-on");
  const banner = document.getElementById("pdWalkBanner");
  if (banner) banner.hidden = false;
  card.hidden = false;
  const select = document.getElementById("pageWalkthroughSelect");
  if (select) select.value = WALK;
  document.addEventListener("click", blockLiveWrites, true);
  watchDom();
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = window.setInterval(() => {
    if (!active) return;
    paintTimers();
    paintDemo();
  }, 1000);
  paint();
}

export function stopPlayerDraftWalkthrough() {
  if (!active) return;
  active = false;
  clearTargets();
  clearStore();
  document.body.classList.remove("pd-walk-on");
  document.removeEventListener("click", blockLiveWrites, true);
  if (observer) observer.disconnect();
  observer = null;
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
  const banner = document.getElementById("pdWalkBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  if (pointer) pointer.hidden = true;
  closeDemoOffer();
  const select = document.getElementById("pageWalkthroughSelect");
  if (select) select.value = "";
  if (currentPage() === "player") {
    location.href = "draftauction.html";
    return;
  }
  const url = new URL(location.href);
  url.searchParams.delete("walk");
  location.href = url.pathname + url.search;
}

export function resumePlayerDraftWalkthrough() {
  const flagged = new URLSearchParams(location.search).get("walk") === WALK;
  const step = storedStep();
  if (!flagged && step == null) return false;
  if (active) return true;
  startPlayerDraftWalkthrough({ step: step == null ? 0 : step });
  return true;
}

export function bootPlayerDraftWalkthrough() {
  const select = document.getElementById("pageWalkthroughSelect");
  select?.addEventListener("change", (event) => {
    if (event.target.value !== WALK) return;
    startPlayerDraftWalkthrough({ fresh: true });
  });
  resumePlayerDraftWalkthrough();
}
