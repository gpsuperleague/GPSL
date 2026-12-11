/** Squad, contracts, managers */

export const SECTION_SQUAD = {
  id: "squad",
  title: "Squad &amp; contracts",
  blocks: [
    {
      type: "p",
      html: `Rules are enforced when you sign players — warnings appear before you bid or confirm.`,
    },
    { type: "h3", html: "Squad size &amp; composition" },
    {
      type: "ul",
      items: [
        `<b>Maximum 28</b> registered players. You can still bid at 28, but a 29th signing triggers an automatic release of your highest-rated player who was <em>not</em> signed this season.`,
        `If a foreign sale slot is available, that route is used (no fine). Otherwise the player is released for market value and your club is fined <b>₿2,500,000</b>. A summer-window release can be signed from January. A later release waits until the following summer.`,
        `<b>Home-grown</b> — minimum <b>8</b> players whose nation matches your club nation.`,
        `<b>Under-21</b> — minimum <b>5</b> players aged 21 or younger.`,
        `<b>Star players</b> — automatic from rating (OooO excluded from the cap). Super League max <b>3</b>, Championship max <b>2</b>.`,
        `<b>One of our own</b> or <b>Fan Favourite</b> — choose one (not both). OooO = a <b>star</b> who is home-grown for your club nation, or <b>naturalised</b>: 5 consecutive GPSL seasons on one club’s books (this season counts). Naturalisation is for OooO only (does not help the ≥8 HG quota). It stays on a same-nation club→club move if already earned; listing then bought by another same-nation club keeps it if qualified, otherwise the tenure restarts; FA / foreign sale / return to the database wipes it. Fan Favourite = any 76–78 (any nation); Central Bank pays <b>50%</b> of their wage. Editable in <b>GPSL preseason</b> or <b>January</b>. A mid-season handpick owner who took the club after that window can still set one until the next January window closes. Nations with no GPDB stars can still use OooO once they have a naturalised star; otherwise Fan Favourite only.`,
        {
          html: `<b>August enforcement</b> — from GPSL August, clubs still short on size / HG / U21, or over the star cap, are auto-fixed once:`,
          children: [
            `<b>₿2.5m fine</b> per missing player (or per star released) + <b>₿2.5m</b> season-loan fee when a loan is issued.`,
            `Emergency loans are rating <b>≤72</b>, prefer home-grown, else any nation; picks favour positional gaps (2 GK / 8 DEF / 8 MID / 6 ATT) for the loan only. Owner emergency loans (fit squad under 24 from August) still work during an <b>FFP buy ban</b> — transfers and free-agent buys do not.`,
            `At 28 players, lowest eligible players are released (100% MV) to make room — never HG when fixing HG, never U21 when fixing U21, and <b>never OooO</b>.`,
            `Over the star cap: lowest-rated stars released at <b>market value</b> + ₿2.5m fine each (OooO protected); if that would drop under 24, a loan is taken first.`,
            `A summer-window release can be signed from January. A later release waits until the following summer.`,
          ],
        },
      ],
    },
    { type: "h3", html: "New Owner release" },
    {
      type: "p",
      html: `In your <b>first season</b> at a club you get <b>3 slots</b>. Each slot is one <b>release</b> or one <b>transfer list</b>. Squad shows how many are left. They are not replaced in later seasons.`,
    },
    {
      type: "ul",
      items: [
        `Use them in <b>pre-season, June, July, August, or January</b>.`,
        `<b>Release</b> — the player becomes a free agent. A summer-window release can be signed from January. A later release waits until the following summer. The Central Bank refunds the fee your club paid for him. If no purchase fee is on record, the refund is nothing.`,
        `<b>Transfer list</b> — he goes on at <b>market value</b>. This can list a player who is still inside the half-season signing lock. If he does not sell, the slot comes back.`,
        `A normal <a href="#squad--letting-a-player-go">contract release</a> or <a href="#transfers--selling-abroad">foreign sale</a> is separate and uses those allowances, not these 3 slots.`,
      ],
    },
    { type: "h3", html: "Letting a player go" },
    {
      type: "ul",
      items: [
        `<b>Release from contract</b> — <b>unlimited</b>, from Squad. You pay <b>wage × seasons left</b> on the contract. A summer-window release can be signed from January. A later release waits until the following summer.`,
        `<b>Sell to a foreign club</b> — up to <b>6 a season</b>. First <b>3 per transfer window</b> at <b>100%</b> MV; further releases in that window at <b>80% / 65% / 50%</b>. Owners Shop can add up to <b>+3</b> slots/season. Same FA availability: January after a summer sale, the following summer after a later sale. At 28 players you can nominate a release who only leaves if you win the next draft/auction signing.`,
        `<b>Overflow release</b> — the automatic 29th-player release above. Separate from voluntary contract releases.`,
        `<b>Legacy cards</b> — release for market value only in <b>June and July</b>. See below.`,
      ],
    },
    { type: "h3", html: "Contracts (summary)" },
    {
      type: "ul",
      items: [
        `Every contract is <b>3 seasons</b> from the window the player joined: summer signings end at the <b>summer rollover</b>, January signings end at <b>GPSL January</b>. A new January deal shows <b>3 seasons</b>. Later years show the half-seasons still left (2½, then 1½). Every signing — including buying a player in his final year — starts a fresh 3-season deal. Track expiry on <a href="expiring_contracts.html">Expiring Contracts</a> and the squad page.`,
        `<b>Sale windows</b> — the contract covers 6 half-seasons: the <b>first</b> is locked (half-season signing lock: 1st-half signing → sellable from GPSL January; 2nd-half signing → next summer), the <b>middle</b> halves are sellable, and the <b>final half-season</b> is locked again.`,
        `<b>Final half-season</b> (from GPSL January of the final year for summer deals; from the summer rollover for January deals) — you cannot list or sell the player. Hidden wage bids open then (all clubs, including yours, may bid once) and resolve when the contract ends — unless they are a <b>legacy card</b> (see below).`,
        `<b>Home-grown ≤23</b> or <b>non-home-grown ≤21</b> — protected from the expiry auction; renew uncontested on Squad while still eligible. Protection ends at age 24 (home-grown) or 22 (non-home-grown).`,
        `<b>One of our own</b> aged over the bracket also skips the contested market and renews at <b>+2.5%</b> wage.`,
        `Winning an expiry bid gives a new 3-season contract at the bid wage when the old contract ends (summer rollover, or GPSL January for January deals). Renewals keep the same end window.`,
      ],
    },
    { type: "h3", html: "Season squad charges (34+ fee &amp; star tax)" },
    {
      type: "p",
      html: `Charged once a season with your wage bill when admin runs <b>Close Finances</b> at season end, counted from the squad you hold at that moment. They are on top of player wages.`,
    },
    {
      type: "ul",
      items: [
        `<b>34+ fee</b> — <b><span data-gs="wage_34plus_per_player" data-gs-fmt="money">₿500,000</span></b> for every squad player aged <b><span data-gs="wage_34plus_min_rating" data-gs-fmt="int">34</span> or over</b>. It goes by <b>age</b>, not rating. Your <b>One of Our Own</b> player is exempt.`,
        `<b>Star tax</b> — <b><span data-gs="star_tax_per_player" data-gs-fmt="money">₿1,000,000</span></b> for every star player (rated <b><span data-gs="star_tax_min_rating" data-gs-fmt="int">79</span>+</b>). Your <b>One of our own</b> player is excused.`,
        `Check ages and ratings before renewing, winning expiry bids or signing older stars — selling or releasing before season end avoids the charge.`,
        `See each season's figures under <a href="finances.html">Finances</a> → Player upkeep.`,
      ],
    },
    { type: "h3", html: "Legacy cards (off PESDB)" },
    {
      type: "p",
      html: `When admin syncs GPDB with <a href="https://pesdb.net/efootball/" target="_blank" rel="noopener">pesdb.net</a>,
        players still in GPSL but no longer on the site are marked <b>legacy</b>. They stay at their club and remain playable.`,
    },
    {
      type: "ul",
      items: [
        `<b>Cannot be sold or listed</b> on the transfer market at any time.`,
        `<b>Not on the expiring-contracts wage bid market</b> — other clubs cannot bid for them.`,
        `In the <b>final contract year</b>, renew from <a href="squad.html">Squad</a>: <b>one season at a time</b> (not a new 3-year deal). Home-grown ≤23 and non-home-grown ≤21 may keep the same wage on renew.`,
        `Or choose <b>Expire — release for MV</b> from Squad to drop the player for market value.`,
        `If the card returns on a future sync, it becomes a normal GPDB card again.`,
        `Owners can <b>request an unlock</b> from GPDB if the card should be transferable again — admin reviews (staff alert). See <a href="#transfers">Transfers &amp; markets</a>.`,
      ],
    },
    {
      type: "links",
      items: [
        { href: "legacy_players.html", label: "Legacy players (league list)" },
        { href: "squad.html", label: "Squad" },
        { href: "expiring_contracts.html", label: "Expiring Contracts" },
        { href: "GPDB.html", label: "Player Database" },
        { href: "player_career.html", label: "Player career" },
        { href: "handpick_squad.html", label: "Handpick Squad" },
      ],
    },
  ],
};

export const SECTION_MANAGERS = {
  id: "managers",
  title: "Managers",
  blocks: [
    {
      type: "links",
      items: [
        { href: "MGDB.html", label: "Manager Database" },
        { href: "manager_listings.html", label: "Manager Market" },
        { href: "manager_draftauction.html", label: "Manager Draft Auction" },
      ],
    },
    {
      type: "ul",
      items: [
        `Each club has one manager. Their <b>rating</b> and your <b>division</b> set a league finish target for the season.`,
        `Miss the target and the manager may be released at season end (see inbox / season rollover messages).`,
        `Missing expectations can also trigger a <b>player transfer request</b> on big and medium clubs — see <a href="#club-expectations">Big &amp; medium club expectations</a>.`,
        `<b>List / sack</b> — the auction is in <b>June, July, and January</b> (not August). An eligible manager can be <b>listed for preview</b> before that window. The card is view only. Bidding starts when the window opens. Mid first spell still applies: summer signing → January; January signing → next June–July. From Squad or the Boardroom. Sack pays half market value (once per season) and is not available before the window.`,
        `<b>No active manager</b> — the club cannot arrange a kick-off, check in, play, or enter a result until a manager is signed.`,
        `<b>No instant list or sack</b> — you cannot list or sack a manager you just signed; wait until mid-spell as above.`,
        `<b>August without a manager</b> — you may still hire from the <a href="manager_listings.html">Manager Transfer Market</a> / FA board, but you <b>cannot arrange kick-offs, check in, or play fixtures</b> until a manager is signed.`,
        `<b>Manager Market FA board</b> — at the start of each of those four months, <b>10 random free-agent</b> managers are listed (rating mix). Unsold ones from the previous month are cleared. Bid like a normal listing; fee goes to the league (no seller club). <b>Clubs that already have a manager cannot bid</b> (sack or transfer first).`,
        `Manager draft auctions use the same timed window as player drafts but are controlled by a <b>separate enable flag</b> — only active when admin turns on the manager draft.`,
        `Use <b>View</b> to check live bids and history without bidding. Do <b>not</b> open auctions just to force rivals’ max/auto-bids upward — probing to inflate prices is against fair play.`,
        `When the random finish passes, winning bids are settled automatically (manager assigned, fee debited). If a club already has a manager, that auction closes without a transfer.`,
        `Season expectations message arrives in your <a href="inbox.html">Inbox</a> when a manager is signed.`,
      ],
    },
  ],
};
