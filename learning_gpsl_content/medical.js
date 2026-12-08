/** Medical Room — doctor, physios, specialist consultants, training ground */

export const SECTION_MEDICAL = {
  id: "medical-room",
  title: "Medical Room",
  blocks: [
    {
      type: "p",
      html: `Open <a href="medical_room.html">Medical Room</a> from My Club. Hire a <b>club doctor</b> and
        <b>physios</b>, then use <b>specialist consultant</b> tokens to shorten injuries.
        Your <b>training ground</b> sets the base match injury risk (buy/upgrade on
        <a href="stadium.html">Stadium</a>; Medical shows the same figures read-only).
        Staff hiring is open in <b>GPSL June–August and January</b>.`,
    },
    { type: "h3", html: "Training ground (Season 2)" },
    {
      type: "p",
      html: `Base match injury risk starts at <b>20%</b> with no ground and steps down as you upgrade.
        Physios then cut up to <b>5%</b> more off that base. Buy or upgrade on
        <a href="stadium.html">Stadium</a> when admin turns Season 2 purchases on
        (grounds stay visible while locked).`,
    },
    {
      type: "ul",
      items: [
        `<b>None</b> — 20% base risk.`,
        `<b>Local Field</b> — ₿1m buy · ₿500k/year · 17.5%.`,
        `<b>3G Training Pitch</b> — ₿2.5m buy · ₿1.25m/year · 15%.`,
        `<b>Managed Training Ground</b> — ₿7.5m buy · ₿2.5m/year · 12.5%.`,
        `<b>Club developed Training facility</b> — ₿15m buy · ₿3.5m/year · 10%.`,
        `<b>One purchase per season</b> — you jump straight to the highest tier your club size allows (small → 3G max; medium → Managed max; big → full facility).`,
        `<b>Yearly maintenance</b> posts at <b>Close Finances</b> (same season accounts as stadium upkeep).`,
      ],
    },
    { type: "h3", html: "How an injury happens" },
    {
      type: "ul",
      items: [
        `After a <b>played</b> league or cup match, from <b>August</b> onward, each club is rolled <b>once</b> if someone from that club actually played. <b>June and July do not roll.</b>`,
        `A club stops at <b>4 injuries</b> in a season: at most <b>1 major</b>, <b>2 moderate</b>, and <b>4 minor</b>, and never more than 4 in total.`,
        `After an injury, a short gap of that club’s matches must pass before it can be hit again (<b>3</b> under the Season 2 model; older seasons used 5).`,
        `Risk starts from your <b>training ground</b> %, then physios take up to <b>5%</b> off. Fitness Concern / Injury Risk appearances can still push a given match up (capped). Each club also has a small season-long swing.`,
        `The player is picked from those who played. Your last fit goalkeeper is left out of the draw.`,
        `<b>Injured</b> — still has matches to miss, and cannot be selected for those. <b>Regaining fitness</b> — the missed matches are done; he can play while the meter climbs back. Length comes from the injury itself.`,
      ],
    },
    { type: "h3", html: "Match fitness" },
    {
      type: "ul",
      items: [
        `Every player has a meter: <b>Fully Fit → Match Ready → Managing Load → Fitness Concern → Injury Risk</b>.`,
        `Consecutive league or cup appearances climb it (about <b>4</b> in a row per step). Missing a club match drops one step.`,
        `Higher steps are more likely to be the one injured, and tilt toward a worse injury. They do not change how long that injury type lasts.`,
        `While he is hurt the squad label reads Injured or Regaining fitness. The meter keeps tracking underneath.`,
      ],
    },
    { type: "h3", html: "Club doctor" },
    {
      type: "ul",
      items: [
        `<b>Required</b> before specialist consults will work.`,
        `Assesses each injury. While hired, every <b>new</b> injury is shortened by <b>1 match</b> (out phase).`,
        `Name and gender assigned at random on hire. <b>3-season</b> contract, then retires.`,
        `Hire in <b>June–August and January</b>.`,
      ],
    },
    { type: "h3", html: "Physiotherapists" },
    {
      type: "p",
      html: `Fixed ladder — hire grades <b>1 → 5</b> in order (each unlocks the next). Each grade cuts squad
        injury chance a little more. Name and gender assigned at random. <b>3-season</b> contracts.
        Hire in <b>June–August and January</b>.`,
    },
    {
      type: "ul",
      items: [
        `<b>1</b> Trainee −0.2% (₿500k)`,
        `<b>2</b> Physio −0.35% (₿750k)`,
        `<b>3</b> Senior −0.6% (₿1.25m)`,
        `<b>4</b> Advanced −1% (₿2m)`,
        `<b>5</b> Consultant −2% (₿4m)`,
        `Full set: <b>−4.15%</b> injury chance for <b>₿8.5m</b> total.`,
      ],
    },
    { type: "h3", html: "Specialist consultants" },
    {
      type: "ul",
      items: [
        `After the doctor assesses an injury, spend <b>one consult token</b> to shorten recovery:
          <b>−2 / −4 / −6 / −8 / −10</b> matches depending on the token.`,
        `<b>Cap:</b> a consult can remove at most <b>half</b> of the matches still left on that injury
          (e.g. 18 left + a −10 token → removes 9 → <b>9 left</b>).`,
        `<b>One consult per injury</b> — you cannot stack multiple tokens on the same injury.`,
        `Same tokens work from Medical Room, <a href="club_prizes.html">Rewards Centre</a>, and the squad Action menu.`,
        `Challenge big-prize packs and other prizes can award medical tokens (e.g. 2–10 match reductions).`,
      ],
    },
    {
      type: "tip",
      html: `Injuries and suspensions also block Match Day selection — fix the squad before check-in.
        See <a href="injuries.html">Injuries</a> for league-wide status.`,
    },
    {
      type: "links",
      items: [
        { href: "medical_room.html", label: "Medical Room" },
        { href: "stadium.html", label: "Stadium (buy training ground)" },
        { href: "club_prizes.html", label: "Rewards Centre (tokens)" },
        { href: "injuries.html", label: "Injuries" },
        { href: "squad.html", label: "Squad" },
      ],
    },
  ],
};
