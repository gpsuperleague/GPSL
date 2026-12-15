/**
 * Squad page walkthroughs.
 * Demo players only. The host never writes listings, marks, or releases.
 */

export const DEMO_OOO_ID = "91000001";
export const DEMO_FOREIGN_STAR_ID = "91000002";
export const DEMO_FF_ID = "91000003";
export const DEMO_LIST_ID = "91000005";
export const DEMO_LISTED_ID = "91000006";

export const SQUAD_WALK_KINDS = [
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

function otherNation(clubNation) {
  const nation = String(clubNation || "England").trim() || "England";
  return nation.toLowerCase() === "spain" ? "England" : "Spain";
}

export function demoSquadPlayers(clubNation) {
  const home = String(clubNation || "England").trim() || "England";
  const away = otherNation(home);
  const row = (id, name, nation, position, rating, age, extras = {}) => ({
    Konami_ID: id,
    Name: name,
    Nation: nation,
    Position: position,
    Rating: rating,
    Age: age,
    market_value: rating * 1000000,
    Maximum_Reserve_Price: rating * 1200000,
    Playstyle: "—",
    Contracted_Team: "DEMO",
    Season_Signed: "2025",
    contract_seasons_remaining: 2,
    contract_wage: 20000,
    contract_end_window: "summer",
    contract_join_second_half: false,
    ...extras,
  });
  return [
    row("91000004", "A. Keeper", home, "GK", 74, 28),
    row(DEMO_FOREIGN_STAR_ID, "B. Star", away, "CB", 81, 27),
    row(DEMO_OOO_ID, "C. Homegrown", home, "CMF", 82, 24),
    row(DEMO_FF_ID, "D. Favourite", away, "CF", 77, 26),
    row(DEMO_LIST_ID, "E. Squad", home, "LB", 72, 22),
    row(DEMO_LISTED_ID, "F. Listed", home, "RB", 73, 23, {
      contract_wage: 18000,
      contract_seasons_remaining: 2,
    }),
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

/** Local-only scene for transfer tours. Nothing is saved. */
export function createWalkDemoState(kind) {
  const base = {
    kind,
    saleMarks: new Map(),
    listedIds: new Set(),
    pendingWindowIds: new Set(),
    listingCanRemove: new Map(),
    listingHasBid: new Map(),
    removedIds: new Set(),
    windowOpen: true,
    foreignSlots: 4,
    newOwnerSlots: 2,
    releaseCost: 40000,
    lastReserve: null,
  };
  if (kind === "unlist") {
    base.listedIds.add(DEMO_LISTED_ID);
    base.listingCanRemove.set(DEMO_LISTED_ID, true);
    base.listingHasBid.set(DEMO_LISTED_ID, false);
  }
  if (kind === "preview") {
    base.windowOpen = false;
  }
  return base;
}

export function demoTransferStatusState(demoState) {
  return {
    clubShortByKey: new Map([["DEMO", "DEMO"]]),
    pendingDirectAll: new Set(),
    pendingDirectBySeller: new Map(),
    activeListedPlayerIds: new Set(demoState?.listedIds || []),
    awaitingWindowPlayerIds: new Set(demoState?.pendingWindowIds || []),
    sellerReviewPlayerIds: new Set(),
    myExpiryWageBidPlayerIds: new Set(),
    currentSeasonLabel: "2026",
    currentSeasonId: null,
    activeGpslMonth: demoState?.windowOpen ? "january" : "october",
  };
}

export function walkthroughActionOptionsHtml(player, demoState) {
  const kind = demoState?.kind || "";
  const pid = String(player?.Konami_ID ?? "");
  if (kind === "ooo" || kind === "ff") return "";

  if (kind === "list" && pid === DEMO_LIST_ID) {
    if (demoState.listedIds?.has(pid)) {
      return `<option value="noop:listed">Listed on transfer market</option>`;
    }
    return `<option value="list">Transfer List</option>`;
  }
  if (kind === "preview" && pid === DEMO_LIST_ID) {
    if (demoState.pendingWindowIds?.has(pid)) {
      return `<option value="noop:pending">Listed — awaiting transfer window</option>`;
    }
    return `<option value="list_preview">List for preview</option>`;
  }
  if (kind === "unlist" && pid === DEMO_LISTED_ID) {
    if (demoState.listingHasBid.get(pid)) {
      return `<option value="noop:bid">A bid is in — cannot remove</option>`;
    }
    if (demoState.listingCanRemove.get(pid)) {
      return `<option value="unlist">Remove from listing</option>`;
    }
    return `<option value="noop:wait">Remove opens after 24 hours</option>`;
  }
  if (kind === "sell" && pid === DEMO_LIST_ID) {
    if (demoState.saleMarks.has(pid)) {
      return `<option value="notify_sale_interest">Notify 2 interested clubs</option>
            <option value="clear_sale_mark">Clear sale mark</option>`;
    }
    return `<option value="mark_sale">Mark for sale (private)</option>`;
  }
  if (kind === "foreign" && pid === DEMO_LIST_ID) {
    return `<option value="foreign">Sell to foreign club</option>`;
  }
  if (kind === "newowner") {
    if (pid === DEMO_FOREIGN_STAR_ID && !demoState.removedIds?.has(pid)) {
      return `<option value="new-owner-release">New Owner release (${demoState.newOwnerSlots ?? 2}/3 left — refund ₿ 8,000,000)</option>`;
    }
    if (pid === DEMO_LIST_ID && !demoState.listedIds?.has(pid) && !demoState.removedIds?.has(pid)) {
      return `<option value="new-owner-list">New Owner transfer list (${demoState.newOwnerSlots ?? 2}/3) — at market value</option>`;
    }
    if (pid === DEMO_LIST_ID && demoState.listedIds?.has(pid)) {
      return `<option value="noop:listed">Listed on transfer market</option>`;
    }
  }
  if (kind === "release" && pid === DEMO_LIST_ID) {
    return `<option value="release-contract">Release from contract (unlimited — pay ₿ 40,000)</option>`;
  }
  return "";
}

export function listingRemovalNoteForWalk(playerId, demoState) {
  const pid = String(playerId ?? "");
  if (!demoState?.listedIds?.has(pid)) return "";
  if (demoState.listingHasBid.get(pid)) {
    return "A bid is in, so this listing cannot be removed.";
  }
  if (demoState.listingCanRemove.get(pid)) {
    return "Can be removed now. That opened after the first 24 hours, if there are still no bids.";
  }
  return "Can be removed after 24 hours, if there are still no bids.";
}

let active = false;
let kind = "";
let stepIndex = 0;
let card = null;
let pointer = null;
let onExit = null;
let onApply = null;
let steps = [];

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
  if (!el || el.hidden || !pointer) {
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

function chooseAction(playerId, value) {
  const sel = document.querySelector(actionSelect(playerId));
  if (!sel) return;
  if (![...sel.options].some((opt) => opt.value === value)) return;
  sel.value = value;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
}

function applyHost(action, playerId) {
  onApply?.(action, playerId);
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
  if (walkKind === "ooo") {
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
  if (walkKind === "list") {
    return [
      {
        kicker: "1 of 7",
        text: "Transfer List puts a player on the GPSL market during an open window. This stand-in squad replaces yours. Nothing here is saved.",
        target: ".squad-players-panel",
      },
      {
        kicker: "2 of 7",
        text: "A player past the half-season signing lock can be listed. First-half signings wait until GPSL January. January signings wait until the next summer.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "3 of 7",
        text: "Open Action on E. Squad and choose Transfer List. Next opens the listing panel on this demo, with market value already filled as the reserve.",
        target: actionSelect(DEMO_LIST_ID),
        leaveForward: () => chooseAction(DEMO_LIST_ID, "list"),
      },
      {
        kicker: "4 of 7",
        text: "The panel shows market value and the maximum reserve. The reserve is already set to market value. On a real club you can change it, then press Confirm Listing. Next confirms on this demo.",
        target: "#list-player-modal",
        leaveForward: () => applyHost("confirm_list", DEMO_LIST_ID),
      },
      {
        kicker: "5 of 7",
        text: "E. Squad is now Listed on market. That is the end result on Squad. The auction stays up at least 24 hours and ends at 19:00 UK.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "6 of 7",
        text: "Clubs that scouted the player also get an Inbox when you list. You can still Remove the listing after 24 hours if nobody has bid.",
        target: 'tr[data-konami-id="91000005"] .squad-col-status',
      },
      {
        kicker: "7 of 7",
        text: "That is Transfer List. Exit returns your own squad.",
        target: ".squad-players-panel",
      },
    ];
  }
  if (walkKind === "unlist") {
    return [
      {
        kicker: "1 of 6",
        text: "You can take a listing off before anyone bids, once the first 24 hours have passed. F. Listed is already on the market in this demo.",
        target: 'tr[data-konami-id="91000006"]',
      },
      {
        kicker: "2 of 6",
        text: "Status shows Listed on market. The note under it says when Remove becomes available.",
        target: 'tr[data-konami-id="91000006"] .squad-col-status',
      },
      {
        kicker: "3 of 6",
        text: "After 24 hours with no bids, Action shows Remove from listing. Next does that on this demo.",
        target: actionSelect(DEMO_LISTED_ID),
        leaveForward: () => chooseAction(DEMO_LISTED_ID, "unlist"),
      },
      {
        kicker: "4 of 6",
        text: "Status is no longer Listed on market. On a real club that also frees the player to stay or be listed again later.",
        target: 'tr[data-konami-id="91000006"] .squad-col-status',
      },
      {
        kicker: "5 of 6",
        text: "If a bid is in, Remove disappears. Forced underperformance listings cannot be removed at all.",
        target: 'tr[data-konami-id="91000006"]',
      },
      {
        kicker: "6 of 6",
        text: "That is how you remove a listing before a bid. Exit returns your own squad.",
        target: ".squad-players-panel",
      },
    ];
  }
  if (walkKind === "sell") {
    return [
      {
        kicker: "1 of 7",
        text: "Mark for sale is private. Only you see the SELL badge. It is not a listing, and other clubs do not see the mark itself.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "2 of 7",
        text: "Use it when you are thinking of selling and want a reminder on Squad, or when you want to warn clubs that already scout that player.",
        target: actionSelect(DEMO_LIST_ID),
      },
      {
        kicker: "3 of 7",
        text: "Open Action and choose Mark for sale (private). Next does that on this demo.",
        target: actionSelect(DEMO_LIST_ID),
        leaveForward: () => chooseAction(DEMO_LIST_ID, "mark_sale"),
      },
      {
        kicker: "4 of 7",
        text: "The SELL badge is now on the name. Optional notes stay private to you.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "5 of 7",
        text: "If clubs have the player on their scouting shortlist, Action can Notify interested clubs. They get an Inbox asking if they want him before you list, once per club per day.",
        target: actionSelect(DEMO_LIST_ID),
      },
      {
        kicker: "6 of 7",
        text: "When you later Transfer List for real, those same scout clubs also get an automatic Inbox that he is listed. Clear sale mark removes the badge. The end result on Squad is the SELL mark until you list or clear it.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "7 of 7",
        text: "That is Mark for sale. Exit returns your own squad.",
        target: ".squad-players-panel",
      },
    ];
  }
  if (walkKind === "preview") {
    return [
      {
        kicker: "1 of 7",
        text: "While the transfer window is shut, players who will be sellable in the next window can be listed for preview. This demo treats the window as closed.",
        target: "#windowClosedMessage",
      },
      {
        kicker: "2 of 7",
        text: "Action shows List for preview instead of Transfer List. The card is view only until that window opens.",
        target: actionSelect(DEMO_LIST_ID),
      },
      {
        kicker: "3 of 7",
        text: "Next opens the preview listing panel, with market value filled as the reserve. Other clubs can see him and may show interest. That is not a bid.",
        target: actionSelect(DEMO_LIST_ID),
        leaveForward: () => chooseAction(DEMO_LIST_ID, "list_preview"),
      },
      {
        kicker: "4 of 7",
        text: "On a real club, Confirm Listing puts him as Pending Window. Next confirms on this demo.",
        target: "#list-player-modal",
        leaveForward: () => applyHost("confirm_list_preview", DEMO_LIST_ID),
      },
      {
        kicker: "5 of 7",
        text: "Status now reads Transfer listed — awaiting window. Bidding starts when the window opens. You can take him off before then.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "6 of 7",
        text: "Use preview to advertise early and gather interest without waiting for June–August or January to open.",
        target: 'tr[data-konami-id="91000005"] .squad-col-status',
      },
      {
        kicker: "7 of 7",
        text: "That is List for preview. Exit returns your own squad.",
        target: ".squad-players-panel",
      },
    ];
  }
  if (walkKind === "foreign") {
    return [
      {
        kicker: "1 of 7",
        text: "Sell to a foreign club uses a foreign-sale slot and pays market value compensation. The badge near the top of Squad shows how many slots you have left.",
        target: "#foreignInterestBadge",
      },
      {
        kicker: "2 of 7",
        text: "Base allowance is 6 a season. Owners Shop can add up to +3. The first 3 foreign sales in each transfer window pay 100% MV. Further sales in that window pay 80%, then 65%, then 50%.",
        target: "#foreignInterestBadge",
      },
      {
        kicker: "3 of 7",
        text: "Use it to free a squad place without a voluntary buy-out, or when you are at 28 and need room for a signing.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "4 of 7",
        text: "Open Action on E. Squad and choose Sell to foreign club. Next completes the sale on this demo.",
        target: actionSelect(DEMO_LIST_ID),
        leaveForward: () => chooseAction(DEMO_LIST_ID, "foreign"),
      },
      {
        kicker: "5 of 7",
        text: "E. Squad has left the demo squad, and one foreign-sale slot is used. On a real club you confirm the payout first. A summer-window sale can be signed from January.",
        target: "#foreignInterestBadge",
      },
      {
        kicker: "6 of 7",
        text: "Foreign sale is separate from Transfer List and from New Owner slots. Naturalisation and One of our own do not survive a foreign sale.",
        target: "#foreignInterestBadge",
      },
      {
        kicker: "7 of 7",
        text: "That is Sell to a foreign club. Exit returns your own squad.",
        target: ".squad-players-panel",
      },
    ];
  }
  if (walkKind === "newowner") {
    return [
      {
        kicker: "1 of 8",
        text: "New Owner actions are only in your first season at a club. You get 3 slots in total. Each slot is one release or one transfer list. The badge near the top of Squad shows how many are left.",
        target: "#newOwnerReleaseBadge",
      },
      {
        kicker: "2 of 8",
        text: "They are available in pre-season, June, July, August, or January. They are not replaced in later seasons.",
        target: "#newOwnerReleaseBadge",
      },
      {
        kicker: "3 of 8",
        text: "New Owner release makes the player a free agent. Central Bank refunds the fee your club paid for him. Action on B. Star shows that option.",
        target: actionSelect(DEMO_FOREIGN_STAR_ID),
      },
      {
        kicker: "4 of 8",
        text: "Next runs New Owner release on B. Star. He leaves the demo squad and one slot is used.",
        target: actionSelect(DEMO_FOREIGN_STAR_ID),
        leaveForward: () => chooseAction(DEMO_FOREIGN_STAR_ID, "new-owner-release"),
      },
      {
        kicker: "5 of 8",
        text: "New Owner transfer list is the other use of a slot. E. Squad can be listed at market value, even inside the half-season signing lock.",
        target: actionSelect(DEMO_LIST_ID),
      },
      {
        kicker: "6 of 8",
        text: "Next lists E. Squad on this demo. Status becomes Listed on market. If he does not sell for real, the slot comes back.",
        target: actionSelect(DEMO_LIST_ID),
        leaveForward: () => chooseAction(DEMO_LIST_ID, "new-owner-list"),
      },
      {
        kicker: "7 of 8",
        text: "E. Squad is Listed on market, B. Star is gone, and the New Owner badge shows slots used. Ordinary release and foreign sale do not spend these 3 first-season slots.",
        target: 'tr[data-konami-id="91000005"] .squad-col-status',
      },
      {
        kicker: "8 of 8",
        text: "That is New Owner release and the transfer list attached to it. Exit returns your own squad.",
        target: ".squad-players-panel",
      },
    ];
  }
  if (walkKind === "release") {
    return [
      {
        kicker: "1 of 6",
        text: "Release from contract is the ordinary buy-out. It is unlimited. You pay wage × seasons left on the contract.",
        target: "#voluntaryReleaseBadge",
      },
      {
        kicker: "2 of 6",
        text: "Use it when you need the squad place, the wages gone, or you do not want to wait for a market sale. It is separate from foreign sale and from New Owner slots.",
        target: 'tr[data-konami-id="91000005"]',
      },
      {
        kicker: "3 of 6",
        text: "Open Action and choose Release from contract. The label shows the buy-out. Next completes that on this demo.",
        target: actionSelect(DEMO_LIST_ID),
        leaveForward: () => chooseAction(DEMO_LIST_ID, "release-contract"),
      },
      {
        kicker: "4 of 6",
        text: "E. Squad has left the demo squad. On a real club he becomes a free agent. A summer-window release can be signed from January. A later release waits until the following summer.",
        target: ".squad-players-panel",
      },
      {
        kicker: "5 of 6",
        text: "Legacy cards cannot use ordinary market sales. Their Squad release for market value is a different June–July path. Overflow release of a 29th player is also separate.",
        target: "#voluntaryReleaseBadge",
      },
      {
        kicker: "6 of 6",
        text: "That is Release from contract. Exit returns your own squad.",
        target: ".squad-players-panel",
      },
    ];
  }
  return [];
}

function paint() {
  const step = steps[stepIndex];
  if (!step || !card) return;
  card.querySelector("#sqWalkKicker").textContent = step.kicker;
  card.querySelector("#sqWalkText").textContent = step.text;
  card.querySelector("#sqWalkBack").disabled = stepIndex === 0;
  card.querySelector("#sqWalkNext").textContent = stepIndex === steps.length - 1 ? "Finish" : "Next";
  const target = String(step.target || "");
  if (target.includes(",")) {
    const first = target
      .split(",")
      .map((s) => s.trim())
      .find((sel) => {
        const el = document.querySelector(sel);
        return el && !el.hidden;
      });
    pointAt(first || "");
    return;
  }
  pointAt(target);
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
  }, 80);
}

export function squadWalkthroughActive() {
  return active;
}

export function squadWalkthroughKind() {
  return kind;
}

export function startSquadWalkthrough(walkKind, handlers = {}) {
  ensureChrome();
  kind = SQUAD_WALK_KINDS.includes(walkKind) ? walkKind : "ooo";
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
  kind = "";
  steps = [];
  done?.();
}

export function squadWalkthroughApply() {
  return onApply;
}
