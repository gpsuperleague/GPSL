/**
 * Match Day — owner-facing squad help (modular cards).
 */
import { renderRulesPanel } from "./gpsl_rules_cards.js?v=20260806-squad-rules2";
import { MATCHDAY_MIN_GOALKEEPERS } from "./squad_rules.js?v=20260925-no-u21-hg-mins";

/**
 * @returns {{ cards: { heading: string, items: string[] }[] }}
 */
export function getMatchdaySquadRules() {
  return {
    cards: [
      {
        heading: "How your squad is used",
        tip: "One saved 23 for every fixture until you change it. Validated at check-in (not when you press Save as a draft).",
        items: [
          "You save <b>one squad</b> and it is used for <b>every fixture</b> until you change it — there is no separate submit step.",
          "It is checked when you <b>check in</b> (from 10 minutes before kick-off): <b>exactly 11 starters</b>, <b>12 subs</b> (every fit player if you have fewer), a goalkeeper, and <b>no injured or suspended players</b>. If it fails, check-in is refused.",
          "Injuries and suspensions change between matches — re-check before each kick-off. You'll get an Inbox warning if your saved squad isn't valid for a kick-off in the next 48 hours.",
          "Your opponent can see your saved XI in the Match Centre preview.",
        ],
      },
      {
        heading: "Build the 23",
        tip: "Drag cards onto the pitch (11) and bench (12). Players must be from your club squad.",
        items: [
          "Drag player cards onto the pitch (<b>11 starters</b>) and bench (<b>12 subs</b>).",
          "This is your <b>default matchday squad</b> for the season — players must be from your <b>club squad</b>.",
          "Starters auto-tick <b>Started</b> on match stats.",
        ],
      },
      {
        heading: "Squad selection",
        tip: "No injured or suspended players. At least one GK in the starting XI. U21 / home-grown rules are for the club squad page, not this 23.",
        items: [
          "Only players currently at your club.",
          "<b>No injured</b> or <b>suspended</b> players in the matchday 23 (save is blocked).",
          `At least <b>${MATCHDAY_MIN_GOALKEEPERS} goalkeeper in the starting XI</b>.`,
          "Matchday 23 has <b>no under-21 or home-grown minimum</b> — those rules apply to your <b>overall club squad</b> only (see Squad page).",
          "Live counts appear above the pitch. Saving is blocked for unavailable players or a missing goalkeeper; fewer than 11 starters can be saved as a draft but won't pass check-in.",
        ],
      },
      {
        heading: "Formations",
        tip: "Dropdown presets only — no free marker drag. Role mirrors and DMF/AMF / CF+SS limits apply.",
        items: [
          "Pick a formation from the <b>dropdown</b> — the pitch layout updates straight away. <b>Apply Formation</b> resets the markers to that template.",
          "<b>No free positioning</b> — marker layout comes from the formation template set by the league.",
          "In eFootball, <b>sub tactic and Fluid</b> are set <b>before the match</b> on a default Konami formation. <b>No dragging players.</b> A video report needs staff approval: offender won or drew → replay; opponent won → result stands; 2 or more drags → −1 point.",
          "Click a position label to change its role, where the formation allows it.",
          "<b>Mirroring:</b> LB must have RB, LWF must have RWF, LMF must have RMF.",
          "<b>No</b> CF/CF/SS, CF/SS/SS, or SS/SS/SS (CF + SS combined ≤ 2).",
          "<b>No more than 2 DMFs</b> and <b>no more than 2 AMFs</b> on the pitch (hard rule — converting a third is blocked).",
        ],
      },
    ],
  };
}

export function renderMatchdaySquadRules(rootEl) {
  const root =
    rootEl ||
    document.getElementById("matchdaySquadRulesBody") ||
    document.getElementById("matchdaySquadRules");
  renderRulesPanel(root, getMatchdaySquadRules());
}
