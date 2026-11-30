/**
 * Player Draft Auction — owner-facing instructions (left-to-right modules).
 */
import { renderRulesPanel } from "./gpsl_rules_cards.js?v=20260812-draft-detail";

export function getDraftAuctionRules() {
  return {
    title: "How player draft works",
    lead: "The threads below are only players someone has already opened. They are not the full auction. Any free agent can be bid on from <a href=\"GPDB.html\">GPDB</a> — a <b>Draft Offer</b> there starts a new thread here. Join or raise bids on threads that are already open.",
    cards: [
      {
        heading: "1 · Credits",
        items: [
          "Any free agent in <a href=\"GPDB.html\">GPDB</a> can be opened. You are not limited to the names already listed on this page.",
          "The first <b>Draft Offer</b> on that free agent earns <b>2 credits</b>.",
          "Credits fund joining other threads — you need them to bid.",
        ],
      },
      {
        heading: "2 · Join / raise",
        items: [
          "Joining a thread costs <b>1 credit</b> (need ≥1 available).",
          "Once in, raise / outbid until the window ends. Your max bid can auto-raise.",
        ],
      },
      {
        heading: "3 · Winner",
        items: [
          "Random finish after <b>6:50pm UK</b> on Day 2.",
          "Whoever holds the leading bid when it closes wins the player.",
        ],
      },
      {
        heading: "Timing (UK)",
        items: [
          "No new bids or free-agent openings after <b>6pm</b>.",
          "Countdowns on this page use your local time.",
        ],
      },
      {
        heading: "On this page",
        items: [
          "<b>☆</b> saves a thread so you can find it again.",
          "Saved threads also appear in Transfer Centre.",
        ],
      },
      {
        heading: "Fair play",
        items: [
          "Don’t probe with tiny raises just to force rivals’ <b>max / auto-bids</b> up.",
          "Admins may remove bids and sanction rule-breaking.",
        ],
      },
    ],
  };
}

export function renderDraftAuctionRules(rootEl) {
  const root =
    rootEl ||
    document.getElementById("draftAuctionRules") ||
    document.querySelector(".info-box");
  renderRulesPanel(root, getDraftAuctionRules());
}
