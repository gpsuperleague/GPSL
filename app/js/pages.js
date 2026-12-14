/**
 * Native app tabs — each screen is rebuilt under js/screens/*.
 * Browser site / portrait pages are never loaded here.
 */
export const PRIMARY_TABS = [
  { id: "home", label: "Home", icon: "⌂" },
  { id: "calendar", label: "Cal", icon: "📅" },
  { id: "inbox", label: "Inbox", icon: "📥" },
  { id: "chat", label: "Chat", icon: "💬" },
  { id: "natter", label: "Natter", icon: "🗒" },
  { id: "handbook", label: "Handbook", icon: "📘" },
];

export const MORE_ITEMS = [
  { id: "squad", label: "Squad", ready: true },
  { id: "fixtures", label: "Fixtures", ready: true },
  { id: "finances", label: "Finances", ready: true },
  { id: "transfers", label: "Transfer market", ready: true },
  { id: "tables", label: "Tables", ready: true },
  { id: "cups", label: "Cups", ready: true },
  { id: "club", label: "Club Details", ready: true },
  { id: "owner", label: "Owner", ready: true },
  { id: "clubs", label: "Clubs", ready: true },
  { id: "nation", label: "Nation", ready: true },
  { id: "gpdb", label: "Player database", ready: true },
  { id: "draft", label: "Player draft", ready: true },
  { id: "medical", label: "Medical room", ready: true },
  { id: "natter", label: "Natter", ready: true, href: "../natter.html" },
  { id: "handbook", label: "Handbook", ready: true },
];
