/**
 * App Squad walkthrough.
 * Runs on the native Squad screen and the native Transfer Market.
 * Stand-in players only. Nothing is saved.
 */

const STORE_KEY = "gpslAppSquadWalk";

export const APP_SQUAD_WALK_KINDS = [
  "ooo",
  "ff",
  "list",
  "unlist",
  "sell",
  "preview",
  "foreign",
  "newowner",
  "release",
];

const DEMO_OOO_ID = "91000001";
const DEMO_FOREIGN_STAR_ID = "91000002";
const DEMO_FF_ID = "91000003";
const DEMO_LIST_ID = "91000005";
const DEMO_LISTED_ID = "91000006";

let active = false;
let kind = "";
let stepIndex = 0;
let steps = [];
let card = null;
let handlers = {};
let hashWatch = null;

function row(id) {
  return `.sq-row[data-id="${id}"]`;
}

function actionBtn(id) {
  return `.sq-action-btn[data-player-id="${id}"]`;
}

function stepsFor(walkKind) {
  if (walkKind === "ff") {
    return [
      { tab: "compliance", text: "Fan Favourite is set on Squad. This stand-in list replaces your players for the walkthrough.", target: "#sqCompliance" },
      { tab: "compliance", text: "The Fan Favourite row is here. One player rated 76 to 78, any nation. You can hold Fan Favourite or One of our own, not both. On your real squad this can be changed in GPSL preseason or January.", target: "#sqCompliance" },
      { tab: "players", text: "D. Favourite is rated 77, so they can be Fan Favourite. A star rated 79 or more cannot.", target: row(DEMO_FF_ID) },
      { tab: "players", text: "Open Action on that player and choose Set as Fan Favourite. Next does that on this demo.", target: actionBtn(DEMO_FF_ID), leaveForward: () => handlers.apply?.("role:fan_favourite", DEMO_FF_ID) },
      { tab: "players", text: "The FF badge is now on the player, and the Fan Favourite row reads Assigned. Central Bank pays 50% of that wage. Your real squad was not changed.", target: row(DEMO_FF_ID) },
      { tab: "compliance", text: "That is the Fan Favourite set. Exit returns your own squad.", target: "#sqCompliance" },
    ];
  }
  if (walkKind === "ooo") {
    return [
      { tab: "compliance", text: "One of our own is set on Squad. This stand-in list replaces your players for the walkthrough.", target: "#sqCompliance" },
      { tab: "compliance", text: "The One of our own row is here. It is optional, one slot, and it cannot be held with Fan Favourite. On your real squad this can be changed in GPSL preseason or January.", target: "#sqCompliance" },
      { tab: "players", text: "C. Homegrown is a star, rated 79 or more, and their nation matches the club. That is who can be One of our own.", target: row(DEMO_OOO_ID) },
      { tab: "players", text: "B. Star is also rated 79 or more, but their nation is different, so Action has no One of our own option for them.", target: row(DEMO_FOREIGN_STAR_ID) },
      { tab: "players", text: "Open Action on C. Homegrown and choose Set as One of our own. Next does that on this demo.", target: actionBtn(DEMO_OOO_ID), leaveForward: () => handlers.apply?.("role:one_of_our_own", DEMO_OOO_ID) },
      { tab: "players", text: "The OOO badge is now on the player. That star is excused from the star cap. Your real squad was not changed.", target: row(DEMO_OOO_ID) },
      { tab: "compliance", text: "That is the One of our own set. Exit returns your own squad.", target: "#sqCompliance" },
    ];
  }
  if (walkKind === "list") {
    return [
      { page: "squad", tab: "players", text: "Transfer List puts a player on the GPSL market during an open window. This stand-in squad replaces yours. Nothing here is saved.", target: "#sqBody" },
      { page: "squad", tab: "players", text: "A player past the half-season signing lock can be listed. First-half signings wait until GPSL January. January signings wait until the next summer.", target: row(DEMO_LIST_ID) },
      { page: "squad", tab: "players", text: "Open Action on E. Squad and choose Transfer List. Next opens the listing panel on this demo, with market value already filled as the reserve.", target: actionBtn(DEMO_LIST_ID), leaveForward: () => handlers.apply?.("list", DEMO_LIST_ID) },
      { page: "squad", tab: "players", text: "The panel shows market value and the reserve. On a real club you can change the reserve, then press Confirm Listing. Next confirms on this demo.", target: "#sqWalkListPanel", leaveForward: () => handlers.apply?.("confirm_list", DEMO_LIST_ID) },
      { page: "squad", tab: "players", text: "E. Squad is now Listed on market on Squad. Next opens the Transfer Market so you can see the same listing there.", target: `${row(DEMO_LIST_ID)} .sq-status-wrap` },
      { page: "market", text: "This is the Transfer Market. Live auctions for every club sit here. A stand-in card for E. Squad is pinned at the top for this walkthrough. Your real listings are unchanged.", target: "#walkDemoListingRow" },
      { page: "market", text: "E. Squad is Active on the market. Clubs can bid here. The auction stays up at least 24 hours and ends at 19:00 UK.", target: "#walkDemoListingRow" },
      { page: "market", text: "That is Transfer List — listed on Squad and visible on the Transfer Market. Exit returns you to Squad.", target: "#walkDemoListingRow" },
    ];
  }
  if (walkKind === "unlist") {
    return [
      { tab: "players", text: "You can take a listing off before anyone bids, once the first 24 hours have passed. F. Listed is already on the market in this demo.", target: row(DEMO_LISTED_ID) },
      { tab: "players", text: "Status shows Listed on market. The note under it says when Remove becomes available.", target: `${row(DEMO_LISTED_ID)} .sq-status-wrap` },
      { tab: "players", text: "After 24 hours with no bids, Action shows Remove from listing. Next does that on this demo.", target: actionBtn(DEMO_LISTED_ID), leaveForward: () => handlers.apply?.("unlist", DEMO_LISTED_ID) },
      { tab: "players", text: "Status is no longer Listed on market. On a real club that also frees the player to stay or be listed again later.", target: `${row(DEMO_LISTED_ID)} .sq-status-wrap` },
      { tab: "players", text: "If a bid is in, Remove disappears. Forced underperformance listings cannot be removed at all.", target: row(DEMO_LISTED_ID) },
      { tab: "players", text: "That is how you remove a listing before a bid. Exit returns your own squad.", target: "#sqBody" },
    ];
  }
  if (walkKind === "sell") {
    return [
      { tab: "players", text: "Mark for sale is private. Only you see the SELL badge. It is not a listing, and other clubs do not see the mark itself.", target: row(DEMO_LIST_ID) },
      { tab: "players", text: "Use it when you are thinking of selling and want a reminder on Squad, or when you want to warn clubs that already scout that player.", target: actionBtn(DEMO_LIST_ID) },
      { tab: "players", text: "Open Action and choose Mark for sale. Next does that on this demo.", target: actionBtn(DEMO_LIST_ID), leaveForward: () => handlers.apply?.("mark_sale", DEMO_LIST_ID) },
      { tab: "players", text: "The SELL badge is now on the name. Optional notes stay private to you.", target: row(DEMO_LIST_ID) },
      { tab: "players", text: "If clubs have the player on their scouting shortlist, Action can Notify interested clubs. They get an Inbox asking if they want him before you list.", target: actionBtn(DEMO_LIST_ID) },
      { tab: "players", text: "When you later Transfer List for real, those same scout clubs also get an automatic Inbox that he is listed. Clear sale mark removes the badge.", target: row(DEMO_LIST_ID) },
      { tab: "players", text: "That is Mark for sale. Exit returns your own squad.", target: "#sqBody" },
    ];
  }
  if (walkKind === "preview") {
    return [
      { page: "squad", tab: "players", text: "While the transfer window is shut, players who will be sellable in the next window can be listed for preview. This demo treats the window as closed.", target: "#sqWalkWindowNote" },
      { page: "squad", tab: "players", text: "Action shows List for preview instead of Transfer List. The card is view only until that window opens.", target: actionBtn(DEMO_LIST_ID) },
      { page: "squad", tab: "players", text: "Next opens the preview listing panel, with market value filled as the reserve. Other clubs can see him and may show interest. That is not a bid.", target: actionBtn(DEMO_LIST_ID), leaveForward: () => handlers.apply?.("list_preview", DEMO_LIST_ID) },
      { page: "squad", tab: "players", text: "On a real club, Confirm Listing puts him as Pending Window. Next confirms on this demo.", target: "#sqWalkListPanel", leaveForward: () => handlers.apply?.("confirm_list_preview", DEMO_LIST_ID) },
      { page: "squad", tab: "players", text: "Status now reads Transfer listed — awaiting window on Squad. Next opens the Transfer Market so you can see the preview listing there.", target: `${row(DEMO_LIST_ID)} .sq-status-wrap` },
      { page: "market", text: "This is the Transfer Market. Preview listings show as Awaiting window. A stand-in card for E. Squad is pinned at the top for this walkthrough.", target: "#walkDemoListingRow" },
      { page: "market", text: "Other clubs can see him and may show interest. That is not a bid. Bidding starts when the window opens.", target: "#walkDemoListingRow" },
      { page: "market", text: "That is List for preview — pending on Squad and visible on the Transfer Market. Exit returns you to Squad.", target: "#walkDemoListingRow" },
    ];
  }
  if (walkKind === "foreign") {
    return [
      { tab: "players", text: "Sell to a foreign club uses a foreign-sale slot and pays market value compensation. The badge on Squad shows how many slots you have left.", target: "#sqWalkForeignBadge" },
      { tab: "players", text: "Base allowance is 6 a season. Owners Shop can add up to +3. The first 3 foreign sales in each transfer window pay 100% MV. Further sales in that window pay less.", target: "#sqWalkForeignBadge" },
      { tab: "players", text: "Use it to free a squad place without a voluntary release, or when you are at 28 and need room for a signing.", target: row(DEMO_LIST_ID) },
      { tab: "players", text: "Open Action on E. Squad and choose Sell to foreign club. Next completes the sale on this demo.", target: actionBtn(DEMO_LIST_ID), leaveForward: () => handlers.apply?.("foreign", DEMO_LIST_ID) },
      { tab: "players", text: "E. Squad has left the demo squad, and one foreign-sale slot is used. On a real club you confirm the payout first.", target: "#sqWalkForeignBadge" },
      { tab: "players", text: "Foreign sale is separate from Transfer List and from New Owner slots.", target: "#sqWalkForeignBadge" },
      { tab: "players", text: "That is Sell to a foreign club. Exit returns your own squad.", target: "#sqBody" },
    ];
  }
  if (walkKind === "newowner") {
    return [
      { tab: "players", text: "New Owner actions are only in your first season at a club. You get 3 slots in total. Each slot is one release or one transfer list. The badge on Squad shows how many are left.", target: "#sqWalkNewOwnerBadge" },
      { tab: "players", text: "They are available in pre-season, June, July, August, or January. They are not replaced in later seasons.", target: "#sqWalkNewOwnerBadge" },
      { tab: "players", text: "New Owner release makes the player a free agent. Central Bank refunds the fee your club paid for him. Action on B. Star shows that option.", target: actionBtn(DEMO_FOREIGN_STAR_ID) },
      { tab: "players", text: "Next runs New Owner release on B. Star. He leaves the demo squad and one slot is used.", target: actionBtn(DEMO_FOREIGN_STAR_ID), leaveForward: () => handlers.apply?.("new-owner-release", DEMO_FOREIGN_STAR_ID) },
      { tab: "players", text: "New Owner transfer list is the other use of a slot. E. Squad can be listed at market value, even inside the half-season signing lock.", target: actionBtn(DEMO_LIST_ID) },
      { tab: "players", text: "Next lists E. Squad on this demo. Status becomes Listed on market. If he does not sell for real, the slot comes back.", target: actionBtn(DEMO_LIST_ID), leaveForward: () => handlers.apply?.("new-owner-list", DEMO_LIST_ID) },
      { tab: "players", text: "E. Squad is Listed on market, B. Star is gone, and the New Owner badge shows slots used.", target: `${row(DEMO_LIST_ID)} .sq-status-wrap` },
      { tab: "players", text: "That is New Owner release and the transfer list attached to it. Exit returns your own squad.", target: "#sqBody" },
    ];
  }
  if (walkKind === "release") {
    return [
      { tab: "players", text: "Voluntary release is the ordinary buy-out. It is unlimited. You pay wage × seasons left on the contract.", target: "#sqWalkReleaseBadge" },
      { tab: "players", text: "Use it when you need the squad place, the wages gone, or you do not want to wait for a market sale. It is separate from foreign sale and from New Owner slots.", target: row(DEMO_LIST_ID) },
      { tab: "players", text: "Open Action and choose Voluntary release. Next completes that on this demo.", target: actionBtn(DEMO_LIST_ID), leaveForward: () => handlers.apply?.("release-contract", DEMO_LIST_ID) },
      { tab: "players", text: "E. Squad has left the demo squad. On a real club he becomes a free agent.", target: "#sqBody" },
      { tab: "players", text: "Legacy cards cannot use ordinary market sales. Overflow release of a 29th player is also separate.", target: "#sqWalkReleaseBadge" },
      { tab: "players", text: "That is Voluntary release. Exit returns your own squad.", target: "#sqBody" },
    ];
  }
  return [];
}

function currentPage() {
  if (document.querySelector(".screen-tm")) return "market";
  return "squad";
}

function readStore() {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !APP_SQUAD_WALK_KINDS.includes(data.kind)) return null;
    return data;
  } catch {
    return null;
  }
}

function writeStore(patch) {
  const prev = readStore() || {};
  const next = { ...prev, ...patch, kind: patch.kind || prev.kind || kind };
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function readAppSquadWalk() {
  return readStore();
}

export function clearAppSquadWalk() {
  try {
    sessionStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
}

export function appSquadWalkthroughActive() {
  return active;
}

function ensureChrome() {
  if (!document.getElementById("sqWalkBanner")) {
    const banner = document.createElement("div");
    banner.id = "sqWalkBanner";
    banner.className = "sq-walk-banner";
    banner.hidden = true;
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
        <button type="button" class="sq-walk-btn" id="sqWalkBack">Back</button>
        <button type="button" class="sq-walk-btn is-main" id="sqWalkNext">Next</button>
        <button type="button" class="sq-walk-btn" id="sqWalkExit">Exit</button>
      </div>`;
    document.body.appendChild(card);
    card.querySelector("#sqWalkBack").addEventListener("click", () => go(stepIndex - 1));
    card.querySelector("#sqWalkNext").addEventListener("click", () => go(stepIndex + 1));
    card.querySelector("#sqWalkExit").addEventListener("click", () => stopAppSquadWalkthrough());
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
  const host = document.getElementById("screenHost");
  if (!host) return;
  const moved = card.getBoundingClientRect();
  const now = target.getBoundingClientRect();
  const still =
    !(moved.bottom <= now.top + 8 || moved.top >= now.bottom - 8 || moved.right <= now.left || moved.left >= now.right);
  if (!still) return;
  const cardAtTop = moved.top < window.innerHeight / 2;
  const freeTop = cardAtTop ? moved.bottom + 10 : 10;
  const freeBottom = cardAtTop ? window.innerHeight - 70 : moved.top - 10;
  const aim = (now.top + now.bottom) / 2 - (freeTop + freeBottom) / 2;
  host.scrollTop += aim;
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
  const step = steps[stepIndex];
  if (!step || !card) return;
  const banner = document.getElementById("sqWalkBanner");
  if (banner) {
    banner.hidden = false;
    banner.textContent =
      currentPage() === "market"
        ? "Walkthrough — a stand-in listing is on the Transfer Market. Nothing here is saved."
        : "Walkthrough — a stand-in squad is on screen. Your own players are hidden, and nothing here is saved.";
  }
  card.querySelector("#sqWalkKicker").textContent = `${stepIndex + 1} of ${steps.length}`;
  card.querySelector("#sqWalkText").textContent = step.text;
  card.querySelector("#sqWalkBack").disabled = stepIndex === 0;
  card.querySelector("#sqWalkNext").textContent = stepIndex === steps.length - 1 ? "Finish" : "Next";
  writeStore({ kind, step: stepIndex });
  if (step.tab) handlers.showTab?.(step.tab);
  handlers.paint?.();
  const aim = () => {
    if (active) pointAt(step.target || "");
  };
  window.setTimeout(aim, 60);
  window.setTimeout(aim, 280);
}

function pageFor(step) {
  return step?.page || "squad";
}

function go(next) {
  if (!active) return;
  if (next >= steps.length) {
    stopAppSquadWalkthrough();
    return;
  }
  if (next < 0) return;
  if (next > stepIndex) steps[stepIndex]?.leaveForward?.();
  const dest = steps[next];
  stepIndex = next;
  writeStore({ kind, step: stepIndex });
  if (pageFor(dest) !== currentPage()) {
    handlers.goPage?.(pageFor(dest));
    return;
  }
  paint();
}

function watchHash() {
  if (hashWatch) return;
  hashWatch = () => {
    const hash = String(location.hash || "").replace(/^#/, "");
    if (hash === "squad" || hash === "transfers") return;
    if (!readStore() && !active) return;
    stopAppSquadWalkthrough({ stay: true });
  };
  window.addEventListener("hashchange", hashWatch);
}

export function startAppSquadWalkthrough(walkKind, nextHandlers = {}) {
  if (!APP_SQUAD_WALK_KINDS.includes(walkKind)) return;
  handlers = nextHandlers;
  kind = walkKind;
  steps = stepsFor(walkKind);
  const stored = readStore();
  const resumeAt = Number.isInteger(nextHandlers.step)
    ? nextHandlers.step
    : stored?.kind === walkKind && Number.isInteger(stored.step)
      ? stored.step
      : 0;
  stepIndex = Math.min(Math.max(resumeAt, 0), Math.max(steps.length - 1, 0));
  active = true;
  ensureChrome();
  document.body.classList.add("sq-walk-on");
  card.hidden = false;
  watchHash();
  writeStore({ kind, step: stepIndex, fresh: false });
  const step = steps[stepIndex];
  if (pageFor(step) !== currentPage()) {
    handlers.goPage?.(pageFor(step));
    return;
  }
  paint();
}

export function resumeAppSquadWalkthrough(nextHandlers = {}) {
  const stored = readStore();
  if (!stored) return false;
  startAppSquadWalkthrough(stored.kind, { ...nextHandlers, step: stored.step });
  return true;
}

export function stopAppSquadWalkthrough(opts = {}) {
  const wasMarket = currentPage() === "market";
  active = false;
  clearTargets();
  document.body.classList.remove("sq-walk-on");
  const banner = document.getElementById("sqWalkBanner");
  if (banner) banner.hidden = true;
  if (card) card.hidden = true;
  clearAppSquadWalk();
  const done = handlers.onExit;
  handlers = {};
  kind = "";
  steps = [];
  stepIndex = 0;
  if (opts.stay) {
    done?.();
    return;
  }
  if (wasMarket) {
    done?.("squad");
    return;
  }
  done?.("squad");
}
