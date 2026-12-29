/** Small playstyle marks for the app. Each drawing follows the style name. */

const ICONS = {
  "goal poacher":
    '<path d="M4 18V7h16v11"/><path d="M4 11h16"/><circle cx="12" cy="15" r="2.2"/><path d="M12 7V4"/>',
  "fox in the box":
    '<rect x="5" y="6" width="14" height="12" rx="1.5"/><path d="M8 10.5c1.2-2 2.6-2.4 4-1.2 1.4-1.2 2.8-.8 4 1.2"/><circle cx="10" cy="13" r=".7"/><circle cx="14" cy="13" r=".7"/><path d="M11 15.2h2"/>',
  "deep-lying forward":
    '<circle cx="12" cy="7" r="2.2"/><path d="M12 10v4"/><path d="M8 18l4-4 4 4"/><path d="M7 12h10"/>',
  "target man":
    '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
  "dummy runner":
    '<path d="M5 16c3-6 6-6 9 0"/><path d="M10 8c3-5 6-5 9 0" stroke-dasharray="2 2"/><circle cx="16.5" cy="7.2" r="1.4"/>',
  "hole player":
    '<path d="M4 8h6M14 8h6M4 16h6M14 16h6"/><path d="M12 5v14"/><path d="M9.5 12H14l-1.6-1.6M14 12l-1.6 1.6"/>',
  "creative playmaker":
    '<circle cx="7" cy="12" r="2"/><path d="M9.5 12h3.2"/><path d="M13 8.5 18 6M13 12h6M13 15.5 18 18"/>',
  "classic no. 10":
    '<path d="M8 5h8l2 3v11H6V8z"/><path d="M10 11.2c0-1.2 2.2-1.4 2.2 0 0 1.6-2.2 1.4-2.2 3h2.6"/><path d="M14.2 10.2v4.2"/>',
  "prolific winger":
    '<path d="M5 19V5"/><path d="M8 16c4-1 7-4 9-9"/><path d="M14 7h3v3"/><circle cx="17.5" cy="16.5" r="1.6"/>',
  "roaming flank":
    '<path d="M5 18c0-8 4-12 10-12"/><path d="M12 6h4v4"/><path d="M8 18h11"/>',
  "cross specialist":
    '<path d="M4 17c5-9 11-9 16-2"/><path d="M17 12.5 20 15l-3.2.6"/><circle cx="6" cy="17" r="1.5"/>',
  "box-to-box":
    '<rect x="3.5" y="8" width="6" height="8" rx="1"/><rect x="14.5" y="8" width="6" height="8" rx="1"/><path d="M10 10.5h4M12.6 9.2 14 10.5 12.6 11.8"/><path d="M14 13.5h-4M11.4 12.2 10 13.5l1.4 1.3"/>',
  orchestrator:
    '<circle cx="12" cy="12" r="2.2"/><path d="M12 4v4M12 16v4M4 12h4M16 12h4M6.4 6.4l2.6 2.6M15 15l2.6 2.6M17.6 6.4 15 9M9 15l-2.6 2.6"/>',
  "anchor man":
    '<circle cx="12" cy="6.5" r="1.8"/><path d="M12 8.5v9"/><path d="M8 12h8"/><path d="M6 16.5c1.6 2.4 3.6 3.5 6 3.5s4.4-1.1 6-3.5"/>',
  "the destroyer":
    '<path d="M12 3.5 19 7v5.2c0 4-2.8 6.8-7 8.3-4.2-1.5-7-4.3-7-8.3V7z"/><path d="M8.5 12.5 11 15l4.8-5"/>',
  "offensive full-back":
    '<path d="M6 19V6"/><path d="M6 16h5"/><path d="M11 16c3-1 5-4 6-8"/><path d="M14.5 8H18v3.2"/>',
  "full-back finisher":
    '<path d="M5 19V7"/><path d="M5 15h4"/><path d="M9 15c3 0 5-2 6-5"/><circle cx="17.5" cy="8" r="1.7"/><path d="M16 11.5 19 14"/>',
  "defensive full-back":
    '<path d="M6 19V6"/><path d="M6 15h4"/><path d="M13 8.5 18 11v3.2c0 2.2-1.6 3.8-5 4.8"/>',
  "build up":
    '<path d="M5 17h4l2-4h4l2-4h3"/><circle cx="5" cy="17" r="1.3"/><circle cx="11" cy="13" r="1.3"/><circle cx="17" cy="9" r="1.3"/>',
  "extra frontman":
    '<circle cx="8" cy="15" r="2"/><circle cx="16" cy="8" r="2"/><path d="M9.6 13.6 14.4 9.4"/><path d="M13 8h3v3"/>',
  "offensive goalkeeper":
    '<path d="M4 18V8h16v10"/><path d="M8 18v-5h8v5"/><path d="M12 13V9"/><path d="M10 10.5 12 9l2 1.5"/>',
  "defensive goalkeeper":
    '<path d="M4 18V8h16v10"/><path d="M9 18v-6h6v6"/><path d="M7 11h10"/>',
  none: '<circle cx="12" cy="12" r="7"/><path d="M8 12h8"/>',
};

function normalizePlaystyle(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/\s+/g, " ");
}

export function playstyleIconKey(name) {
  const key = normalizePlaystyle(name);
  if (!key || key === "none" || key === "playstyle not set") return "none";
  return ICONS[key] ? key : "none";
}

export function playstyleIconHtml(name, label) {
  const key = playstyleIconKey(name);
  const title = String(label || name || "No playstyle").trim() || "No playstyle";
  return (
    `<span class="ps-ico" title="${title.replace(/"/g, "&quot;")}" aria-hidden="true">` +
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[key]}</svg>` +
    `</span>`
  );
}

export const PLAYSTYLE_ICON_NAMES = [
  "Goal Poacher",
  "Fox in the Box",
  "Deep-Lying Forward",
  "Target Man",
  "Dummy Runner",
  "Hole Player",
  "Creative Playmaker",
  "Classic No. 10",
  "Prolific Winger",
  "Roaming Flank",
  "Cross Specialist",
  "Box-to-Box",
  "Orchestrator",
  "Anchor Man",
  "The Destroyer",
  "Offensive Full-back",
  "Full-back Finisher",
  "Defensive Full-back",
  "Build Up",
  "Extra Frontman",
  "Offensive Goalkeeper",
  "Defensive Goalkeeper",
  "None",
];

const PLAYSTYLE_KEY = [
  ["Forwards", [
    ["Goal Poacher", "Ball in the goal"],
    ["Fox in the Box", "Face inside the box"],
    ["Deep-Lying Forward", "Drops back, then turns"],
    ["Target Man", "Target"],
    ["Dummy Runner", "Solid run, dashed decoy"],
  ]],
  ["Creators", [
    ["Hole Player", "Arrow through the gap"],
    ["Creative Playmaker", "Passes spreading out"],
    ["Classic No. 10", "Number 10 shirt"],
  ]],
  ["Wide", [
    ["Prolific Winger", "Run off the touchline"],
    ["Roaming Flank", "Curves in from the wing"],
    ["Cross Specialist", "Ball arcing across"],
  ]],
  ["Midfield", [
    ["Box-to-Box", "Arrow between two boxes"],
    ["Orchestrator", "Passes in every direction"],
    ["Anchor Man", "Anchor"],
    ["The Destroyer", "Shield"],
  ]],
  ["Defence", [
    ["Offensive Full-back", "Runs forward from the line"],
    ["Full-back Finisher", "Runs in to shoot"],
    ["Defensive Full-back", "Stays on the line"],
    ["Build Up", "Passes stepping out"],
    ["Extra Frontman", "Steps up from the back"],
  ]],
  ["Keepers", [
    ["Offensive Goalkeeper", "Comes off the line"],
    ["Defensive Goalkeeper", "Stays on the line"],
  ]],
];

function escapeKey(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function playstyleKeyHtml() {
  return (
    `<details class="ps-key">` +
    `<summary>Playstyle key</summary>` +
    `<p>The name stays with the mark. This is what each drawing means.</p>` +
    PLAYSTYLE_KEY.map(
      ([group, rows]) =>
        `<h3>${escapeKey(group)}</h3><ul>` +
        rows
          .map(
            ([name, hint]) =>
              `<li>${playstyleIconHtml(name)}<span><b>${escapeKey(name)}</b><em>${escapeKey(hint)}</em></span></li>`
          )
          .join("") +
        `</ul>`
    ).join("") +
    `</details>`
  );
}
