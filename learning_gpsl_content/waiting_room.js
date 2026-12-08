/** Waiting list / pre-club / club draft auction */

export const SECTION_WAITING_ROOM = {
  id: "waiting-room",
  title: "The Waiting Room &amp; club auction",
  blocks: [
    {
      type: "p",
      html: `New to GPSL? Start with the <a href="welcome_gpsl.html">welcome pack</a>, then
        <a href="join_gpsl.html">apply to join</a>. After apply you go through
        <a href="qualifying.html">Qualifying</a>. Until you own a club, the site opens
        <b>The Waiting Room</b>: setup pages plus <b>Chat</b> and a <b>read-only browse</b> of the
        league (tables, cups, fixtures, markets, auctions — same spectator view as visitors).
        Admin invites you from the waiting list when a club slot is ready; then you bid from your starting bank balance.`,
    },
    {
      type: "links",
      items: [
        { href: "welcome_gpsl.html", label: "Welcome pack" },
        { href: "join_gpsl.html", label: "Apply to join" },
        { href: "qualifying.html", label: "Qualifying" },
        { href: "chat.html", label: "Chat" },
        { href: "progress.html", label: "Tables (browse)" },
        { href: "waiting_list.html", label: "Owner waiting list" },
        { href: "awaiting_club.html", label: "Owner details" },
        { href: "club_auction.html", label: "Club draft auction" },
        { href: "club_database.html", label: "Club Database" },
        { href: "GPDB.html", label: "Player Database" },
        { href: "MGDB.html", label: "Manager Database" },
      ],
    },
    { type: "h3", html: "Your place in GPSL" },
    {
      type: "ul",
      items: [
        `<b>Visitor</b> — browse tables, cups, and markets read-only (optional before you apply).`,
        `<b>Member / qualifying</b> — GPSL account: finish setup, use <a href="chat.html">Chat</a>, browse the league read-only, waiting list once approved.`,
        `<b>Owner</b> — you have an assigned club; full menus unlock.`,
      ],
    },
    { type: "h3", html: "Before you can bid" },
    {
      type: "ul",
      items: [
        `<b>Owner tag</b> — set on <a href="awaiting_club.html">Owner details</a>. Shown on the waiting list and as the auction leader.
          Once you are invited to the club auction, the tag <b>locks</b> and cannot be changed without admin help.`,
        `<b>Timezone</b> and <b>match availability</b> — also on Owner details. Required before you can enter the auction room and place bids
          (used later for fixture scheduling).`,
        `<b>Starting bank balance</b> — league-set budget for new owners (currently <b>₿650m</b>). Shown in the nav and on Owner details.
          Your winning bid is deducted when the club is assigned; the remainder becomes your club balance.`,
      ],
    },
    { type: "h3", html: "Club draft auction rules" },
    {
      type: "ul",
      items: [
        `You must be <b>invited</b> by admin (Auction tick on the admin waiting list) — status <code>awaiting_club_auction</code>.`,
        `<b>Opening bids</b> reflect club prestige and stadium (stadium cost = capacity × ₿1,500, same as Club Database stadium value). Check capacity, expected finish, gate income, and maintenance on the auction page before you bid.`,
        `<b>Countdown</b> — same timed window style as other drafts (Day 1 19:00 UK start when enabled). The timer only appears when the <b>club</b> auction is on — not when player/manager drafts are on.`,
        `You may only <b>lead one club</b> at a time. When the window closes, the highest bidder wins; settlement assigns the club and opens the full site.`,
      ],
    },
    {
      type: "tip",
      html: `You can fill in Owner details and mark <b>1 club interest + 1 backup</b> on
        <a href="club_database.html">Club Database</a> while still on the waiting list.
        Both marks are <b>required</b> before you can bid once invited.
        Once you have a club, your badge appears in the nav and the full owner menus unlock.`,
    },
    { type: "h3", html: "Mid-season vacant club (handpick)" },
    {
      type: "p",
      html: `Sometimes a club is empty during the season. On the waiting list you choose a free club.
        You keep the club’s cash, the previous squad is released,
        and you rebuild via <b>Handpick</b> — not a full club auction.`,
    },
    {
      type: "ul",
      items: [
        `Tag free agents in <a href="GPDB.html">GPDB</a> and one manager in <a href="MGDB.html">MGDB</a> (Handpick column).`,
        `Open <a href="handpick_squad.html">Handpick Squad</a> to review the checklist (size, HG, U21, GK, stars, cash / ₿50m overdraft floor), pick a planned One of our Own, then <b>Submit for approval</b>.`,
        `While handpick is open for your club, a yellow <b>Handpick Squad</b> chip appears in the top nav (after Dashboard). The Dashboard also shows a banner. Both disappear once admin approves.`,
        `Shortcuts on Handpick: Club Finances, Current squad, and the <a href="learning_gpsl.html">GPSL Handbook</a>.`,
        `Admin signs approved wishlists at market value (+ income tax). Tags are not contracts until approved.`,
        `Your first season at the club includes <b>3 slots</b> to release or list players — <a href="#squad--new-owner-release">New Owner release</a>.`,
      ],
    },
    { type: "h3", html: "Step down or leave" },
    {
      type: "ul",
      items: [
        `<b>Step down</b> — on <a href="owner_details.html">Owner Details</a> → Membership. Vacates your club and returns you to the waiting list as a returning member. Type <b>step down</b> to confirm.`,
        `<b>Leave to visitor</b> — same page, after you have no club. Browse only. Type <b>leave gpsl</b> to confirm.`,
        `Joins, step-downs, and leaves are announced in league chat and on the news ticker.`,
      ],
    },
  ],
};
