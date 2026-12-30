/** Match scheduling & match day — owner-friendly handbook */

export const SECTION_MATCHDAY_CHECKLIST = {
  id: "matchday-checklist",
  title: "Matchday checklist",
  blocks: [
    {
      type: "p",
      html: `The whole match, start to finish. Details for each step are in
        <a href="#match-scheduling">Match scheduling</a> and <a href="#matchday">Match day &amp; results</a>.`,
    },

    { type: "h3", html: "Every season — Ready for August checklist" },
    {
      type: "tip",
      html: `The <b>Ready for August</b> checklist on your <a href="dashboard.html">Dashboard</a> is <b>mandatory</b>. Every required item must be ticked before your club can play matches each season.`,
    },
    {
      type: "ul",
      items: [
        `<b>Complete when GPSL August opens</b> — the checklist disappears and you carry on as normal`,
        {
          html: `<b>Anything left unticked</b> — your club is <b>locked</b>:`,
          children: [
            `You cannot <b>check in</b>, so you cannot play or enter results`,
            `You get an <a href="inbox.html">Inbox</a> message listing what is missing, and a red warning on every page`,
            `Missed check-ins still count as <b>no-shows</b> — your opponent can take the result`,
            `You can still propose and reply to fixtures (they are part of the checklist)`,
          ],
        },
        `<b>Finish the checklist</b> — matches unlock straight away and the checklist disappears`,
        `Once cleared, you stay unlocked for the rest of that season. It starts again next season`,
        `<b>Taking over a club mid-season?</b> You start locked until you complete the checklist`,
        `<b>Main sponsor</b> is recommended, not required — you have until the end of the month you take over to choose (one is picked for you after that). Taking over a club that already has a sponsor keeps that deal`,
        `<b>Friendlies</b> are not locked`,
        `Stuck on an item only an admin can fix (e.g. owner tag)? Ask an admin — they can unlock your club`,
      ],
    },

    { type: "h3", html: "Pre-matchday — fixture management" },
    {
      type: "tip",
      html: `Default: you can talk kick-offs anywhere, but they must be <b>finalised using the GPSL fixture management system</b>.
        Exception: if <b>both</b> clubs have <b>GPSL match system OFF</b>, they arrange fully off-site (see Match scheduling).`,
    },
    {
      type: "ul",
      items: [
        {
          html: `<b>Home club</b> (GPSL system ON)`,
          children: [
            `Proposes in GPSL at least <b>1 GPSL month before</b> the fixture (the propose-by date is on the schedule page and dashboard checklist)`,
            `Responds to counters from the opponent`,
          ],
        },
        {
          html: `<b>Away club</b> (GPSL system ON)`,
          children: [`Replies via <a href="inbox.html">Inbox</a> (Accept / Counter)`],
        },
        `<b>Cups:</b> arrange as soon as the draw appears (same GPSL ON / OFF rules)`,
      ],
    },

    { type: "h3", html: "Pre-matchday — squad selection" },
    {
      type: "ul",
      items: [
        {
          html: `Both clubs save a <a href="matchday.html">Match Day</a> squad <b>before kick-off</b> — it is checked when you check in. It needs:`,
          children: [
            `Exactly <b>11 starters</b> plus <b>0–12</b> on the bench (your club squad itself must be at least <b>24</b>)`,
            `At least <b>1 GK</b> in the starting XI`,
            `Injured and suspended players removed`,
            `Emergency loans added if required and prompted`,
          ],
        },
      ],
    },

    { type: "h3", html: "Matchday — check-in" },
    {
      type: "ul",
      items: [
        `Both owners must <b>check in</b> on the <a href="fixture_schedule.html">schedule page</a> — opens <b>10 minutes before</b> kick-off, closes <b>10 minutes after</b>`,
        `Check-in is refused while your <b>Ready for August</b> checklist is incomplete (from GPSL August each season)`,
        `Match should be played within the agreed <b>30-minute window</b>`,
      ],
    },

    { type: "h3", html: "Matchday — setup" },
    {
      type: "ul",
      items: [
        {
          html: `<b>Home club</b>`,
          children: [
            {
              html: `<b>Stadium</b>`,
              children: [
                `Licensed: OK`,
                `Load the assigned in-game stadium (Use this stadium in game). Home colours + standard borders only if it is a Konami custom stadium`,
              ],
            },
            {
              html: `<b>Weather · Season · Pitch</b>`,
              children: [`Set as per the fixture in GPSL`],
            },
          ],
        },
        {
          html: `<b>Both clubs</b>`,
          children: [
            {
              html: `<b>Kits</b>`,
              children: [
                `Home / Away as listed`,
                `Plain substitute kits only if needed`,
              ],
            },
            {
              html: `<b>Club</b>`,
              children: [`Correct base team, or rename a small club with matching colours`],
            },
          ],
        },
      ],
    },

    { type: "h3", html: "Matchday — recording &amp; settings" },
    {
      type: "ul",
      items: [
        `<b>Start recording</b> — <a href="https://discord.com/channels/1483974134361886802/1549828547814891550" target="_blank" rel="noopener">recording guide on Discord</a>`,
        {
          html: `<b>MATCH ROOM SETTINGS</b> clearly shown — <em>default except Injuries</em>`,
          children: [
            `10-minute match`,
            `Injuries: <b>Off</b>`,
            `Substitutes: 5`,
            `Sub intervals: 3`,
            `Form: Random`,
            `<b>One-leg cup:</b> same settings, with Extra Time and Penalties switched on`,
            `<b>Two-leg cup</b> (Super8 and Bowl quarter-finals): both legs stay the same as league — Extra Time off, Penalties off. If level on aggregate after the 2nd leg, play a third <b>5-minute</b> match with Penalties on and Extra Time off. That match is the extra time`,
          ],
        },
        {
          html: `<b>PRE-MATCH CONFIG</b> clearly shown`,
          children: [`Stadium`, `Kits`, `Weather / Pitch`],
        },
        {
          html: `<b>SQUAD &amp; TACTICS</b> clearly shown`,
          children: [
            `Manager (GP only)`,
            `Sub tactic (default Konami formation, set before kick-off)`,
            `Player instructions (blank)`,
            `Squad (including substitutes)`,
            `Fluid setup (default Konami formation, set before the match — no dragging)`,
          ],
        },
        {
          html: `<b>PAUSE BEFORE KICKOFF</b> clearly shown`,
          children: [
            `PA level: <b>PA3 or PA4</b> (PA1 and PA2 not allowed)`,
            `Advanced skill`,
          ],
        },
        {
          html: `During the <b>MATCH</b>`,
          children: [
            `Scoreboard on`,
            `HUD on for the whole match`,
            `End scoreboard`,
            `No DOGSO / time-wasting`,
          ],
        },
        {
          html: `After the <b>MATCH</b>`,
          children: [`Player ratings clearly shown`, `Player of the match clearly shown`],
        },
        `<b>Stop recording</b>`,
      ],
    },

    { type: "h3", html: "Post-match" },
    {
      type: "ul",
      items: [
        `Submit score + stats on <a href="matchday.html">Match Day</a>`,
        `Opponent confirms via <a href="inbox.html">Inbox</a>`,
        `Both clubs upload their videos (see <a href="#match-scheduling">Match videos</a>)`,
      ],
    },
  ],
};

export const SECTION_MATCH_SCHEDULING = {
  id: "match-scheduling",
  title: "Match scheduling",
  blocks: [
    {
      type: "p",
      html: `This is <b>match arranging</b>. Before you can play a <b>league or cup</b> game you and your opponent
        <b>agree a kick-off on the site</b> (Discord chat is fine for talking — then lock the time with
        <b>We agreed on Discord — lock this kick-off</b>). Owners who both switch <b>GPSL match system OFF</b>
        on Owner Details can skip that and arrange fully off-site (see below).
        Deadlines while you are arranging also show on <a href="dashboard.html#clubWire">Club Wire</a>.`,
    },
    {
      type: "links",
      items: [
        { href: "owner_details.html", label: "Owner Details (availability + match system)" },
        { href: "fixtures.html", label: "Fixtures" },
        { href: "club_fixtures.html", label: "My club fixtures" },
        { href: "inbox.html", label: "Inbox" },
        {
          href: "docs/gpsl-arrange-a-match.html",
          label: "How to arrange a match (pathways + fines)",
        },
        {
          href: "docs/gpsl-month-end-unplayed.html",
          label: "Month end & unplayed (full guide)",
        },
      ],
    },

    { type: "h3", html: "The short version" },
    {
      type: "ul",
      items: [
        `<b>1.</b> Set your weekly availability on <a href="owner_details.html">Owner Details</a> (and keep GPSL match system ON unless you want the manual lane).`,
        `<b>2.</b> Either club can propose a kick-off. The other club accepts or counters. If nobody has proposed by the end of the play month (cups: end of the play window), both clubs take a no-proposal strike.`,
        `<b>3.</b> Save your Match Day squad, then both <b>check in</b> (10 minutes before to 10 minutes after kick-off) and enter the result on Match Day.`,
        `<b>4.</b> If the month ends and the game still isn’t played, it becomes <b>catch-up</b> — you can still play it later. It is <b>not</b> an automatic 3–0 (unless there was a recorded no-show).`,
      ],
    },

    { type: "h3", html: "Optional — GPSL match system OFF (manual / Discord black box)" },
    {
      type: "tip",
      html: `This is an <b>opt-out of the safety net</b>. Default is <b>ON</b>. Only use OFF if you and your opponent both want to arrange completely off-site.`,
    },
    {
      type: "ul",
      items: [
        `Toggle on <a href="owner_details.html">Owner Details</a> → <b>GPSL match system</b>.`,
        `<b>July</b> window sets Aug–Dec. <b>December</b> window sets Jan onward (takes effect from January). No December change keeps your Aug–Dec choice.`,
        `<b>Both clubs OFF</b> for that fixture → no propose / reply deadlines; Fixtures shows <b>Manual arrange</b>. Play and enter the result on Match Day in the GPSL month.`,
        `<b>Either club ON</b> → normal GPSL arranging applies.`,
        `Still <b>unplayed at that month’s lock</b> → <b>mutual forfeit</b> (0 points each — not a draw) + <b>₿2.5m</b> each — unless either club has a <b>booked holiday</b> overlapping that GPSL month (forfeit waits). Cups: both go out; the next-round opponent gets a bye.`,
      ],
    },

    { type: "h3", html: "GPSL months" },
    {
      type: "ul",
      items: [
        `One real week = one <b>GPSL month</b>: <b>Thursday 19:00 UK → next Thursday 19:00 UK</b> (August–May, then Playoffs). The nav badge shows the live month.`,
        `<b>Arrange early.</b> Example: a <b>September</b> fixture should be arranged before <b>August</b> ends.`,
        `<b>Play in that month</b> when you can. If you don’t finish in time, the fixture rolls into <b>catch-up</b> (highlighted on Fixtures).`,
      ],
    },

    { type: "h3", html: "1 — Availability" },
    {
      type: "ul",
      items: [
        `On <a href="owner_details.html">Owner Details</a>, mark the <b>30-minute blocks</b> in <b>your timezone</b> that you are free each week.`,
        `Set your <b>timezone</b> so kick-offs show in your local time.`,
        `Availability stays with your owner account across seasons — set it once.`,
        `<b>Holidays</b> (up to 14 days/season, or 21 while you are an active GPSL supporter — extra days beyond 14 only stay valid while subscribed). When an <b>effective</b> holiday covers <b>4+ days</b> of a fixture’s GPSL month, that fixture alone gets a <b>holiday corridor</b>: arrange/play early (before the holiday) through the play month and catch-up (<b>+2</b> GPSL months for league, <b>+1</b> cups, May cups <b>+0</b> / season end). If that holiday runs past the ordinary deadline, the fixture stays open through the GPSL month they return into. It does not add a further month. A vacant opponent is still a walkover. Other months stay normal — play in-month. Book before that month opens; both clubs need a full squad (min 24) for early play. Details on Owner Details.`,
      ],
    },

    { type: "h3", html: "2 — Agree a time" },
    {
      type: "ul",
      items: [
        `<b>Either club can propose</b> — pick a kick-off from times free for <b>both</b> clubs (each owner’s local availability, matched as world time).`,
        `If nobody has proposed by the end of the play month (cups: end of the play window), both clubs take a no-proposal strike, and each later lock is another until someone proposes. A proposal from either club stops further no-proposal strikes.`,
        `Away gets an <a href="inbox.html">Inbox</a> message — <b>Accept</b> or <b>counter</b> with their own slot.`,
        `You can’t double-book a 30-minute slot already agreed or pending for either club.`,
        `You can agree on <b>Discord</b> anytime — then use <b>We agreed on Discord — lock this kick-off</b> on the schedule page so both clubs confirm (reply clocks keep running until locked).`,
        `<b>Reply on time.</b> Each turn is <b>48 hours</b>, and those 48 hours can run into the next GPSL month. Missing it is a <b>strike</b> (<b>₿500k</b>), for a league match and a cup. Still silent at the next month lock is another strike. The proposal stays open.`,
      ],
    },

    { type: "h3", html: "3 — Check in &amp; play" },
    {
      type: "ul",
      items: [
        `Before kick-off, save a valid squad on <a href="matchday.html">Match Day</a> (exactly 11 starters incl. a GK, 12 subs, no injured or suspended players) — check-in is refused otherwise.`,
        `Both owners open the <b>schedule page</b> and <b>Check in</b> — from 10 minutes before kick-off until 10 minutes after.`,
        `When both have checked in, Match Day unlocks for a <b>30-minute</b> play window.`,
        `<b>Only one checks in</b> — a strike: <b>₿500k</b>. Strikes on this fixture add up. The <b>3rd</b> forfeits the match and adds <b>₿1m</b>.`,
        `<b>Both miss check-in</b> — each club takes a strike (<b>₿500k</b>); pick a new time.`,
        `<b>Season strikes</b> — every strike is <b>₿500k</b>. Every <b>5th</b> (5, 10, 15…) adds another <b>₿1m</b>.`,
        `<b>Attempt 3</b> — rearrange freely through original month + <b>2 GPSL months</b> (or season end). Play now OK. Still unplayed at that lock: more strikes loses, then a missed check-in, or a kick-off left sitting after the 48-hour reply, then logins, matches, forfeit losses, other reply fines, and check-ins. Level: <b>void</b>.`,
        `<b>Voluntary drop</b> (≥24h before KO) — 1 per GPSL month; back to arranging. Not on catch-up.`,
        `<b>Emergency drop</b> (&lt;24h before KO) — 2 per season; if none left → 3–0 + fine. Not on catch-up.`,
        `<b>Mutual override</b> — either club can ask to play now or pick a new time; both must confirm in Inbox (expires in 24 hours). One free mutual new-time per fixture; Play now can be used again if both agree.`,
      ],
    },

    { type: "h3", html: "4 — What happens at month end?" },
    {
      type: "p",
      html: `When a GPSL month closes (Thursday 19:00 UK), the league checks unfinished <b>league and cup</b> fixtures. An unfinished arrangement does <b>not</b> mean an instant 3–0 — but deadlines and play windows do matter.`,
    },
    {
      type: "ul",
      items: [
        `<b>Home should propose in the month before</b> the fixture’s play month (e.g. September fixture → propose before August locks). You may propose as early as you like once fixtures exist.`,
        `<b>No proposal</b> by a lock → both clubs take one <b>strike</b> (<b>₿500k</b> each), repeating each later lock until someone proposes. League: first at the end of the play month. Cups: end of the play window. Three strikes on that fixture forfeits it and adds <b>₿1m</b>. A proposal from either club stops the sequence. Suppressed while a club is on a booked holiday.`,
        `<b>Cups</b> are arranged in the round month. The following month is still there to play the tie (May cups: no extra month). A new owner does not add a month beyond that. A holiday that runs past that deadline keeps the tie open through the GPSL month they return into. A vacant club is still a walkover when the round month locks. An overdue cup, one whose round month has already locked, is arranged and played before other fixtures.`,
        `<b>Reply</b> — 48 hours, league and cup, and that clock can cross a month lock. Missing it is a <b>strike</b> (<b>₿500k</b>). Still silent at the next lock is another strike. The proposal stays open.`,
        `<b>League play window</b>: scheduled month <b>+ 2</b> (August → end of October). <b>Cups</b>: scheduled month <b>+ 1</b> (May cups: no extra month).`,
        `<b>After the window</b>, still unplayed → the club with more strikes on that fixture loses. The same steps apply to league and cup. Still unscheduled, strikes level, and home never proposed → <b>home forfeits</b>. A holiday overlap of the original week does not name the other club in that case. Level strikes and a kick-off was agreed → the club that failed to check in loses (both or neither, this step is skipped). A time still waiting on a reply, and the 48 hours to answer had already finished → the club that left it sitting loses. A reply still inside those 48 hours is skipped. Then fewer logins, fewer matches played, more forfeit losses, more reply fines on other fixtures, fewer check-ins. Level again → the match is <b>void</b> (neither club takes a point). Proposal count is not used. Vacant club loses 3–0. Where a proposal was made, a holiday covering the scheduled month without playing → that club forfeits.`,
        `<b>Recorded one-sided no-show</b> and still unfinished → <b>3–0 + ₿2.5m</b> for the no-show club.`,
      ],
    },

    { type: "h3", html: "5 — Catch-up games" },
    {
      type: "ul",
      items: [
        `Shown with a <b>catch-up</b> badge on <a href="fixtures.html">Fixtures</a> / <a href="club_fixtures.html">My club fixtures</a> while still inside the play window.`,
        `Propose times in the <b>current</b> GPSL month. Reply deadlines still apply; overdue replies warn then fine at later locks, but negotiation keeps going.`,
        `If you agree a kick-off and one side no-shows, the same <b>3–0 + ₿2.5m</b> rule applies at the next month lock if you never finish the match.`,
        `Voluntary / emergency drops are <b>not</b> available on catch-up — use the schedule page reset for a stale agreed time if needed.`,
      ],
    },

    { type: "h3", html: "New owners" },
    {
      type: "ul",
      items: [
        `Take a club <b>during a play month</b> and that month’s matches are not arranged until the <b>next GPSL month</b>. The schedule shows <b>To be scheduled · grace period in play</b>. The same applies if the other owner arrived during that month.`,
        `<b>Scheduling fines</b> (no proposal, overdue reply) are skipped for a GPSL month that had already opened when you were appointed. You are liable from the first lock of a month you have owned the whole way through.`,
        `Unplayed <b>league</b> fixtures stay inside the play window through the month you joined <b>plus 3 further GPSL months</b>, when that is longer than the normal +2. A <b>cup</b> tie is not extended for a new owner or a holiday. It still finishes at the end of its round month, or the single month after it. May cups finish in May.`,
        `First-season squad slots (release or list) are under <a href="#squad--new-owner-release">New Owner release</a>.`,
      ],
    },

    { type: "h3", html: "Fines at a glance (league &amp; all cups)" },
    {
      type: "ul",
      items: [
        `<b>₿500k</b> — each strike. One strike per club per lock while nobody has proposed, until someone does. League: end of the play month. Cups: end of the play window. Either club can propose at any time.`,
        `<b>₿1m + forfeit</b> — 3 strikes on the same fixture.`,
        `<b>₿1m</b> — every 5th season strike (5, 10, 15…), on top of that strike’s ₿500k.`,
        `<b>Reply strike</b> — league and cup: missing the 48-hour reply is ₿500k and a strike. Still silent at the next lock is another.`,
        `<b>₿500k</b> — a missed check-in (a strike). Both miss → ₿500k each. If a result for that same kick-off is confirmed, that missed check-in fine and strike are removed. A new time leaves the miss in place.`,
        `<b>₿2.5m each + mutual forfeit</b> — manual-arrange fixture still unplayed at month lock.`,
        `<b>₿3m + 3–0</b> — emergency drop with no season allowance left.`,
      ],
    },
    {
      type: "tip",
      html: `Fines appear in <a href="inbox.html">Inbox</a> and on your balance. Full list of deadlines, video points strikes, recording tariffs, and repeat offences:
        <a href="#discipline">Discipline &amp; fines</a>.
        Longer walkthrough:
        <a href="docs/gpsl-month-end-unplayed.html">Month end &amp; unplayed fixtures</a>.
        Prefer a pathway walkthrough?
        <a href="docs/gpsl-arrange-a-match.html">How to arrange a match</a>.
        Site error? Ask a league admin about compensation.`,
    },

    { type: "h3", html: "Match videos (Discord)" },
    {
      type: "ul",
      items: [
        `After you play, post a YouTube link in the Discord <b>Matchday videos</b> channel for that GPSL month, using Discord’s link format:`,
        `<code>[HomeShort 2-0 AwayShort [SL-MD5]](https://youtu.be/xxxxx)</code> — https <b>YouTube</b>, <b>MEGA</b> (<code>mega.nz</code>), or <b>Google Drive</b> (anyone with the link). Division tag required: <b>SL</b> SuperLeague, <b>CA</b> Championship A, <b>CB</b> Championship B. Cups: <b>S8</b>/<b>PL</b>/<b>SH</b>/<b>BO</b>/<b>LC</b>. Score spacing flexible. GPSL verifies the poster is that club’s owner, plus division, matchday/round, clubs, and score.`,
        `GPSL ticks <b>H</b> / <b>A</b> on Fixtures when each side’s video is matched — click the tick to open the video.`,
        `Each club earns Matchday revenue <b>once</b> per fixture when <em>their</em> post is matched (amount set in Admin → Match videos). Prefer <b>enter/confirm the GPSL result first</b>, then post the video — if you post early, GPSL holds it (Discord ⏳ / amber tick) and matches automatically once the result is confirmed. Missing videos after the <b>month you played in</b> locks + grace hours (default 72h; catch-up / holiday-delayed use that later month): <b>₿500k</b> fine (plus the points ladder under <a href="#discipline">Discipline &amp; fines</a>). A match played in a one-week or two-week season break uses the month that opens when the break ends. For this break that is April: the video is due on 10 January 2027 at 19:00 UK. A match played before the break keeps its existing deadline.`,
        `Do <b>not</b> use <b>individual player instructions</b> (blocked — can be reported and fined ₿10m). <b>Manager</b>, <b>Subtactic</b>, and <b>Squad</b> clearly shown on the HUD. <b>Sub tactic and Fluid</b> are default Konami formations, set <b>before</b> the match. <b>No dragging players.</b> Report it from the Fixtures <b>R</b> button with how many times you saw it. <b>Staff must approve</b> before anything changes: offender won or drew → match replayed; opponent won → result stands; 2 or more drags → <b>−1 league point</b> as well. <b>Single Red/Blue</b> only from the <b>80th</b> minute; <b>Double Red/Blue</b> only from the <b>90th</b>.`,
      ],
    },

    { type: "h3", html: "Inbox — what you’ll see" },
    {
      type: "ul",
      items: [
        `<b>Match time proposed / countered</b> — Accept or open Schedule to counter.`,
        `<b>Match time agreed</b> — save your squad, then check in (10 minutes either side of kick-off).`,
        `<b>Reply / propose warnings</b> — deadlines approaching; act to avoid fines.`,
        `<b>Arrange-now reminders</b> — sent in the days before the propose-by date for fixtures you still need to arrange.`,
        `<b>Squad warning</b> — your saved squad would fail check-in for an upcoming kick-off (e.g. injured or suspended player picked).`,
        `<b>Fine applied</b> — scheduling or matchday; the note explains which fixture.`,
        `<b>Window award</b> — play window expired without a result. One club is awarded a 3–0. If strikes and activity are level, the match is void and neither club is given the win.`,
      ],
    },
  ],
};

export const SECTION_MATCHDAY = {
  id: "matchday",
  title: "Match day &amp; results",
  blocks: [
    {
      type: "links",
      items: [
        { href: "matchday.html", label: "Match Day" },
        { href: "fixture_schedule.html", label: "Fixture schedule / check-in" },
        { href: "fixtures.html", label: "Fixtures" },
        { href: "match_report.html", label: "Match Centre" },
        { href: "#discipline", label: "Discipline & fines" },
      ],
    },
    {
      type: "h3",
      html: "Match Day console (learn by navigating)",
    },
    {
      type: "p",
      html: `Rules sit on the screens you already use. Open
        <a href="matchday.html">Match Day</a> for squad/formation rules,
        <a href="fixture_schedule.html">Schedule</a> for the console strip before kick-off,
        and <a href="match_report.html">Match Centre</a> for the prematch checklist.`,
    },
    {
      type: "ul",
      items: [
        `<b>Display:</b> 10-minute match · <b>Injuries off</b> · clearly shown on the recording: Manager · Subtactic · Squad · Player instructions (<b>blank</b>). Sub tactic and Fluid are a <b>default Konami formation set before the match</b>. <b>No dragging.</b> Staff-approved report: won or drew → replay; opponent won → result stands; 2+ drags → −1 point.`,
        `<b>Boosts:</b> Single Red/Blue from the <b>80th</b> minute · Double Red/Blue from the <b>90th</b> only.`,
        `<b>Pause before KO:</b> PA3 or PA4 (PA1 and PA2 not allowed) · Advanced skill only.`,
        `<b>On the pitch:</b> NO DOGSO · NO TIMEWASTING · NO MATCH MANIPULATION.`,
        `<b>Formations:</b> dropdown presets only — no free marker drag; mirror LB↔RB, LWF↔RWF, LMF↔RMF; CF+SS ≤ 2; <b>DMF ≤ 2</b>; <b>AMF ≤ 2</b>.`,
        `<b>Squad:</b> club players only; no injured/suspended; ≥1 GK in the starting XI.`,
        `<b>Cups:</b> a one-leg tie is the league match with Extra Time and Penalties on. Super8 and Bowl quarter-finals are two legs, both with those switches off. Level on aggregate → a 5-minute match, Penalties on, Extra Time off. That match is the extra time, and its goals count with both legs.`,
      ],
    },
    { type: "h3", html: "eFootball stadium (home venue)" },
    {
      type: "ul",
      items: [
        `<b>In game:</b> load the stadium named <b>Use this stadium in game</b> on the fixture, on <a href="stadium.html">Stadium</a>, and on Club Details.`,
        `<b>Colours / accessories (Konami custom stadium only):</b> if the assigned ground is a <b>custom</b> stadium, decorate it in your <b>home kit</b> colours and use <b>standard borders only</b> — no statues, seasonal props, Halloween, or other extras. Licensed / preset stadiums: leave as provided.`,
        `The real stadium name on those pages is the club’s ground in GPSL. Capacity and gate money use that ground.`,
      ],
    },
    {
      type: "tip",
      html: `Also summarised on <a href="stadium.html">Stadium</a> and the Match Day console rules panel.`,
    },
    {
      type: "ul",
      items: [
        `Both clubs checked in: enter the result during the <b>30-minute</b> play window.`,
        `If a check-in was missed, either club can enter the result after that 30-minute window. The fine still stands. If nobody played, pick a new time. One club can report the other for not turning up; admin reviews that.`,
        `<b>Catch-up</b> games can be played in a later GPSL month once re-scheduled.`,
        `Submit score and squad stats on <a href="matchday.html">Match Day</a>. Opponent confirms or rejects via Inbox.`,
        `If a submitted score is closed because the opponent did not confirm, stats already entered stay. Only a club that entered no stats has its starters rated 3, with no goals, assists, cards, or player of the match. The result cannot be edited.`,
        `<b>League:</b> win 3 pts, draw 1, loss 0. <b>One-leg cups</b> cannot draw. <b>Two-leg cups</b> can draw each leg; the 5-minute match is only if the aggregate is level.`,
        `Confirmed results update tables, stats, and finances where applicable.`,
        `Holiday early-play: result can be saved early; league table/stats wait until that GPSL month is active. See <a href="owner_details.html">Owner Details</a>.`,
      ],
    },

    { type: "h3", html: "Bad connections in match" },
    {
      type: "tip",
      html: `This is about the <b>online connection</b> (lag, delay, freezes, heaviness, catch-up) — <b>not</b> your opponent as a person or how they played.`,
    },
    {
      type: "p",
      html: `If the link becomes <b>unplayable</b>, you may <b>stop the match</b>. Do not grind through a game that is clearly broken for either side. Agree a replay / new kick-off through the normal scheduling tools, and use Match Day’s
        <b>Network / mid-match issue</b> panel if you need a record for staff.`,
    },
    {
      type: "ul",
      items: [
        `<b>Stop when unplayable</b> — severe lag, freezes, constant catch-up, or heaviness that makes fair play impossible.`,
        `<b>Talk to your opponent</b> (Discord is fine) and rearrange on Fixtures → Schedule.`,
        `<b>Log a network report</b> on Match Day if you want evidence / staff visibility (optional; separate from the 1–5 connection rating on result submit).`,
        `When you do enter a result, the <b>connection quality</b> rating helps admins see where the league has weak links — rate the connection, not the person.`,
      ],
    },
  ],
};
