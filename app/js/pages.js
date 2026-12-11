/**
 * Native app tabs — each screen is rebuilt under js/screens/*.
 * Browser site / portrait pages are never loaded here.
 *
 * Essentials: Wire (Club Wire) · Cal · Inbox · Chat · Matchday
 * More lives in the top bar (☰).
 */
export const PRIMARY_TABS = [
  { id: "wire", label: "Wire", icon: "⚡" },
  { id: "calendar", label: "Cal", icon: "📅" },
  { id: "inbox", label: "Inbox", icon: "📥" },
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "matchday", label: "Match", icon: "⚽" },
];

/** Placeholders until each screen is rebuilt for the app. */
export const MORE_ITEMS = [
  { id: "squad", label: "Squad", ready: false },
  { id: "finances", label: "Finances", ready: false },
  { id: "fixtures", label: "Fixtures", ready: false },
  { id: "transfers", label: "Transfer market", ready: false },
  { id: "gpdb", label: "Player database", ready: false },
  { id: "clubs", label: "Clubs", ready: false },
  { id: "tables", label: "Tables", ready: false },
  { id: "cups", label: "Cups", ready: false },
  { id: "nation", label: "Nation", ready: false },
  { id: "handbook", label: "Handbook", ready: false },
];
