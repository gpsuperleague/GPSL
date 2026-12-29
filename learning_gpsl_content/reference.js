/** Rankings, bank, season rhythm, recent updates, help */

export const SECTION_OWNERS = {
  id: "owners",
  title: "Rankings &amp; challenges",
  blocks: [
    {
      type: "links",
      items: [
        { href: "owner_rankings.html", label: "Owner rankings" },
        { href: "challenges.html", label: "Season challenges" },
      ],
    },
    { type: "h3", html: "Owner rankings" },
    {
      type: "ul",
      items: [
        `Points from league position and cup runs each season. Rolling four seasons sets World Cup nation draft order.`,
        `The <b>Owner</b> column shows your <b>owner tag</b>, not the club short name.`,
      ],
    },
    { type: "h3", html: "Season challenges" },
    {
      type: "ul",
      items: [
        `Admin-set targets for the current season (e.g. goals, wins, clean sheets). Prizes post instantly when a match is confirmed.`,
        `First club to complete <b>all</b> targets in a window earns the period bonus.`,
      ],
    },
  ],
};

export const SECTION_CENTRAL_BANK = {
  id: "central-bank",
  title: "Central Bank",
  blocks: [
    {
      type: "p",
      html: `League-wide banking separate from your club balance — loans and services between owners and the league.`,
    },
    {
      type: "ul",
      items: [
        `Policy loan rate is usually <b>5%</b> p.a. New loans are refused while you are a <b>financial risk</b> (6 overdrawn month-ends in a row, FFP in the last 5 seasons, or 2 seasons ending overdrawn).`,
        `While at financial risk, monthly overdraft interest is higher (default <b>1%</b> vs <b>0.5%</b>).`,
        `If your <b>predicted end-of-season balance</b> is at or below <b>−₿100m</b> (FFP territory), the rating steps to <b>Watch — FFP forecast</b>: loans stay available, but the loan rate rises slightly (default <b>+1%</b>) and monthly overdraft interest sits between normal and bad-credit (default <b>0.75%</b>).`,
        `After you clear risk, new loans carry a <b>post-risk premium</b> for a set number of seasons (default <b>+2.5%</b> for <b>2</b> seasons) — then the normal policy rate returns.`,
      ],
    },
    {
      type: "links",
      items: [
        { href: "central_bank.html", label: "Bank balance" },
        { href: "central_bank_loans.html", label: "League loans" },
        { href: "central_bank_counter.html", label: "Service counter" },
      ],
    },
  ],
};

export const SECTION_SEASON = {
  id: "season",
  title: "Season rhythm &amp; inbox",
  blocks: [
    {
      type: "links",
      items: [
        { href: "inbox.html", label: "Inbox" },
        { href: "dashboard.html", label: "Dashboard" },
      ],
    },
    {
      type: "ul",
      items: [
        `At month start you receive a <b>match preview</b> (opponents, form, threats).`,
        `Transfer news, fines, cup draws, nation picks, <b>match scheduling</b>, and finance postings all go to the inbox — most messages link straight to the relevant page.`,
        `End of season: awards (Golden Boot, Ballon d'Or, etc.), manager retention, archived history, and season overview messages.`,
        `Unread count appears on the Inbox nav link.`,
      ],
    },
    { type: "h3", html: "Club expectations (summary)" },
    {
      type: "ul",
      items: [
        `Strong stadium attendance — underperformance reduces gate income and can trigger penalties (<a href="stadium.html">Stadium</a>).`,
        `Big and medium clubs that miss the season target may lose a star player via a <b>forced transfer listing</b> — <a href="#club-expectations">full rules</a>.`,
        `Stay within squad limits and composition minimums (<a href="squad.html">Squad</a>).`,
        `Meet manager targets or plan for a change at season end.`,
        `Respond to inbox actions promptly (confirm results, accept deals, pick your nation when called, <b>accept or counter match times</b>).`,
      ],
    },
  ],
};

export const SECTION_RECENT = {
  id: "recent-updates",
  title: "Recent updates (2026)",
  blocks: [
    {
      type: "p",
      html: `Summary of newer features and rule changes — also woven into the sections above.`,
    },
    { type: "h3", html: "December 2026 — joining, membership &amp; Season 2 risk" },
    {
      type: "ul",
      items: [
        `<b>Welcome pack</b> — <a href="welcome_gpsl.html">welcome_gpsl.html</a> covers browse → apply → learn; Discord role jargon removed for new joiners.`,
        `<b>Qualifying access</b> — from day one: <a href="chat.html">Chat</a> plus visitor-style read-only browse (tables, cups, fixtures, markets). Called out on <a href="qualifying.html">Qualifying</a>.`,
        `<b>Join / leave announcements</b> — new members, step-downs, and leaves post to league chat and the news ticker.`,
        `<b>Membership</b> — <a href="owner_details.html">Owner Details</a>: step down to the waiting list, or leave as a visitor (confirm phrases required).`,
        `<b>Training ground (Season 2)</b> — base injury risk 20%→10% by ground tier; physios cut up to 5%; one buy per season; club-size caps; maintenance at Close Finances. Buy on <a href="stadium.html">Stadium</a>; Medical shows the same board read-only. Purchases wait on the admin Season 2 switch.`,
        `<b>eFootball stadium rules</b> — load the designated home ground; custom stadiums only for home colours and standard borders (see Match Day).`,
      ],
    },
    { type: "h3", html: "November 2026 — mid-season &amp; scouting" },
    {
      type: "ul",
      items: [
        `<b>Handpick</b> — mid-season vacant rebuild: yellow nav chip, Dashboard banner, GPDB/MGDB tags, Finances / Squad / Handbook links on Handpick Squad. Overdraft floor ₿50m. See <a href="#waiting-room">Waiting Room</a>.`,
        `<b>Scouting</b> — players already at your club are not Active Targets; optional <b>Include club squad in stats</b> and <b>Add club squad to list</b>. See <a href="#transfers">Transfers</a>.`,
        `<b>Sale interest</b> — notify scout clubs before listing; automatic Inbox when you list. See <a href="#transfers">Transfers</a>.`,
        `<b>GPDB requests</b> — request missing players or legacy unlocks; admin gets a staff alert.`,
      ],
    },
    { type: "h3", html: "The Waiting Room" },
    {
      type: "ul",
      items: [
        `Owners without a club use a limited menu: waiting list, owner details, databases, and club draft auction.`,
        `Admin invites to auction with an <b>Auction</b> tick on the admin waiting list; untick returns them to the list.`,
        `Starting bank balance for new owners is currently <b>₿650m</b>.`,
        `Full menus unlock automatically once a club is assigned.`,
      ],
    },
    { type: "h3", html: "GPDB &amp; player values" },
    {
      type: "p",
      html: `Admin can sync the <a href="GPDB.html">Player Database</a> from pesdb.net between seasons (Season Break tools).
        After a sync, matched players get updated stats; new pesdb cards appear as free agents; missing cards become legacy.`,
    },
    {
      type: "ul",
      items: [
        `<b>Rating</b> in GPDB and squad may show as <b>85 (95)</b> — current OVR plus calculated potential used for economics.`,
        `<b>Pot.</b> column — calculated potential (league formula), not always the same as the raw pesdb max level.`,
        `<b>Market value</b> and <b>maximum reserve price</b> follow the league spreadsheet formulas (rating, potential, age, position). Maximum reserve is <b>1.5× market value</b>.`,
        `Stored values update when admin applies a sync — day-to-day screens use the database figures on listings, squad, and transfers.`,
      ],
    },
    {
      type: "links",
      items: [
        { href: "GPDB.html", label: "Player Database" },
        { href: "squad.html", label: "Squad" },
        { href: "all_listings.html", label: "Transfer Market" },
      ],
    },
    { type: "h3", html: "Legacy players" },
    {
      type: "p",
      html: `Cards that leave pesdb.net but remain in GPSL are tagged <b>legacy</b>. They still count for squad, home-grown, and match day.
        Transfer rules are restricted — full detail on <a href="legacy_players.html">Legacy players</a> and under
        <a href="#squad">Squad &amp; contracts</a>.`,
    },
    {
      type: "ul",
      items: [
        `Not sellable and not on the expiry wage auction.`,
        `Final-year renewals: <b>1 season</b> at a time from Squad.`,
        `Squad <b>Legacy cards</b> panel: always visible when you have one; <b>release for market value</b> only in GPSL June / July — no release quota; stays an unsignable legacy free agent.`,
        `League-wide list: Transfers → <a href="legacy_players.html">Legacy players</a>.`,
      ],
    },
    { type: "h3", html: "Match scheduling" },
    {
      type: "p",
      html: `Full rules: <a href="#match-scheduling">Match scheduling</a>. Summary — arrange from pre-season; play in the fixture month or catch up later;
        check in at kick-off; <b>fines at GPSL month lock</b> (arrangement, missed response, no-show if still unplayed).
        Missed check-in: the fine and strike stand until a result for that kick-off is confirmed. On <a href="fixture_schedule.html">Schedule</a> choose <b>enter result</b> if you played, or <b>Pick new time</b> if not.`,
    },
    { type: "h3", html: "Discipline &amp; fines handbook" },
    {
      type: "p",
      html: `Owners can read deadlines, automatic scheduling fines, match-video points strikes (including 3rd-strike escalation),
        recording tariffs, and how manual points deductions work in one section:
        <a href="#discipline">Discipline &amp; fines</a>.`,
    },
    { type: "h3", html: "Browser &amp; phone chat alerts" },
    {
      type: "ul",
      items: [
        `Chat can send browser notifications when you are tagged — no Discord required.`,
        `Enable from <a href="chat.html">Chat</a> (<b>Enable alerts</b>). Full device steps:
          <a href="#browser-alerts">Browser &amp; phone alerts</a> (Android, iPhone/iPad Home Screen, tablets, laptops/PCs).`,
        `Group tags like <b>@everyone</b> also raise Mentions on the account that sent them.`,
      ],
    },
    { type: "h3", html: "Manager draft auto-settlement" },
    {
      type: "ul",
      items: [
        `After the Day 2 random finish, winning manager bids settle automatically (fee debited, manager assigned to club).`,
        `If the high bidder already has a manager, that listing closes without a transfer.`,
        `The <a href="manager_draftauction.html">Manager draft list</a> should clear within about a minute of finish — refresh Club Details to see your signing.`,
      ],
    },
    { type: "h3", html: "Player career honours" },
    {
      type: "ul",
      items: [
        `<a href="player_career.html">Player career</a> pages show <b>winner medals</b> (league and cup) for players who met appearance thresholds.`,
        `League medals need <b>5+</b> league apps that season; cup medals need <b>1+</b> cup appearance.`,
      ],
    },
    { type: "h3", html: "Championship Team of the Month" },
    {
      type: "ul",
      items: [
        `Separate TOTM panels for <b>Championship A</b> and <b>Championship B</b> on <a href="league_stats.html">Stats</a>, in addition to Super League TOTM.`,
      ],
    },
  ],
};

export const SECTION_HELP = {
  id: "help",
  title: "Need help?",
  blocks: [
    {
      type: "ul",
      items: [
        `Brand new? Open the <a href="welcome_gpsl.html">welcome pack</a>, then <a href="join_gpsl.html">apply to join</a>.`,
        `If you do not have a club yet, start with <a href="#waiting-room">The Waiting Room</a> and your <a href="waiting_list.html">waiting list</a> place.`,
        `With a club, check your <a href="inbox.html">Inbox</a> first — it is the hub for anything needing action.`,
        `Use this page and the linked screens; rules on squad, finances, and match day are also shown in context where they apply.`,
        `Deadlines, fines, points deductions, and repeat offences: <a href="#discipline">Discipline &amp; fines</a>.`,
        `Ask in league chat (Natter) for day-to-day questions. League admins can assist with disputes, fines, account linking, and technical issues.`,
        `Chat mention alerts on phones and PCs: <a href="#browser-alerts">Browser &amp; phone alerts</a>.`,
      ],
    },
  ],
};
