/**
 * Native app tabs — each screen is rebuilt under js/screens/*.
 * Browser site / portrait pages are never loaded here.
 *
 * Essentials: Wire · Cal · Inbox · Chat · Match
 * More (☰): Squad, Fixtures, Finances, Transfers, …
 */
export const PRIMARY_TABS = [
  { id: "wire", label: "Wire", icon: "⚡" },
  { id: "calendar", label: "Cal", icon: "📅" },
  { id: "inbox", label: "Inbox", icon: "📥" },
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "matchday", label: "Match", icon: "⚽" },
];

export const MORE_ITEMS = [
  { id: "squad", label: "Squad", ready: true },
  { id: "fixtures", label: "Fixtures", ready: true },
  { id: "finances", label: "Finances", ready: true },
  { id: "transfers", label: "Transfer market", ready: true },
  { id: "gpdb", label: "Player database", ready: false },
  { id: "clubs", label: "Clubs", ready: false },
  { id: "tables", label: "Tables", ready: false },
  { id: "cups", label: "Cups", ready: false },
  { id: "nation", label: "Nation", ready: false },
  { id: "handbook", label: "Handbook", ready: false },
];
