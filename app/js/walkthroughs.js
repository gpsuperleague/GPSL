/**
 * Native app entry points for the same website walkthroughs.
 * Tours run on the app page copies (iframe), not the simplified native screens.
 */

export const SQUAD_WALK_OPTIONS = [
  { value: "ooo", label: "One of our own" },
  { value: "ff", label: "Fan Favourite" },
  { value: "list", label: "Transfer list a player" },
  { value: "unlist", label: "Remove a listing before a bid" },
  { value: "sell", label: "Mark a player as Sell" },
  { value: "preview", label: "List a player for preview" },
  { value: "foreign", label: "Sell to a foreign club" },
  { value: "newowner", label: "New Owner release and transfer list" },
  { value: "release", label: "Release from contract" },
];

export const MATCHDAY_WALK_OPTIONS = [
  { value: "squad", label: "Set the match squad" },
  { value: "process", label: "The match process" },
];

export const SCHEDULE_WALK_OPTIONS = [
  { value: "schedule", label: "Match scheduling" },
];

export const DRAFT_WALK_OPTIONS = [
  { value: "draft", label: "Player draft auction" },
];

export function walkthroughBarHtml(options, selectId = "appWalkthroughSelect") {
  const opts = [
    `<option value="">Choose a walkthrough</option>`,
    ...options.map(
      (opt) =>
        `<option value="${escapeAttr(opt.value)}">${escapeAttr(opt.label)}</option>`
    ),
  ].join("");
  return `
    <label class="app-walk-pick" for="${escapeAttr(selectId)}">Walkthrough
      <select id="${escapeAttr(selectId)}">${opts}</select>
    </label>
    <p class="app-walk-note">Opens the full walkthrough on the phone page copy. Nothing is saved.</p>`;
}

function escapeAttr(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

/** Send the owner into the app page copy with ?walk= so the shared tour starts. */
export function openPageWalkthrough(go, pageFile, walkKind) {
  const kind = String(walkKind || "").trim();
  const file = String(pageFile || "").trim();
  if (!go || !kind || !file) return;
  go(`page:${file}?walk=${encodeURIComponent(kind)}`);
}
