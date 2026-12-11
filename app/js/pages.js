/**
 * App destinations → local HTML copies under app/pages/ (not the live site).
 * Strategy: full browser UI copied here first; strip / replace screens over time.
 * Re-sync: powershell -File app/sync-pages.ps1
 */
export const PRIMARY_TABS = [
  { id: "wire", label: "Wire", icon: "⚡", href: "./pages/owner_calendar.html" },
  { id: "inbox", label: "Inbox", icon: "📥", href: "./pages/inbox.html" },
  { id: "chat", label: "Chat", icon: "💬", href: "./pages/chat.html" },
  { id: "matchday", label: "Matchday", icon: "⚽", href: "./pages/matchday.html" },
  { id: "more", label: "More", icon: "☰", href: null },
];

/** Full copied site surface — remove entries as we replace with native screens. */
export const MORE_SECTIONS = [
  {
    title: "Play",
    items: [
      { label: "Matchday", href: "./pages/matchday.html" },
      { label: "Matchday experience", href: "./pages/matchday_experience.html" },
      { label: "Schedule match", href: "./pages/fixture_schedule.html" },
      { label: "Club fixtures", href: "./pages/club_fixtures.html" },
      { label: "League fixtures", href: "./pages/fixtures.html" },
      { label: "Cups", href: "./pages/cups.html" },
      { label: "Friendlies board", href: "./pages/chat.html?room=friendlies" },
    ],
  },
  {
    title: "Club",
    items: [
      { label: "Club calendar / Wire", href: "./pages/owner_calendar.html" },
      { label: "Squad", href: "./pages/squad.html" },
      { label: "Finances", href: "./pages/finances.html" },
      { label: "Medical / suspended", href: "./pages/medical_room.html" },
      { label: "Stadium", href: "./pages/stadium.html" },
      { label: "Club details", href: "./pages/club_details.html" },
      { label: "Your nation", href: "./pages/national_team.html" },
    ],
  },
  {
    title: "League",
    items: [
      { label: "Tables", href: "./pages/progress.html" },
      { label: "League stats", href: "./pages/league_stats.html" },
      { label: "Playoffs", href: "./pages/playoffs.html" },
      { label: "World Cup", href: "./pages/world_cup.html" },
      { label: "Champions League", href: "./pages/champions_league.html" },
      { label: "Season calendar", href: "./pages/season_calendar.html" },
    ],
  },
  {
    title: "Transfers",
    items: [
      { label: "Transfer market", href: "./pages/all_listings.html" },
      { label: "Player database", href: "./pages/GPDB.html" },
      { label: "Player draft auction", href: "./pages/draftauction.html" },
      { label: "Manager database", href: "./pages/MGDB.html" },
      { label: "Manager market", href: "./pages/manager_listings.html" },
      { label: "Manager auction", href: "./pages/manager_draftauction.html" },
      { label: "Clubs", href: "./pages/clubs.html" },
      { label: "Club draft auction", href: "./pages/club_auction.html" },
      { label: "Scouting", href: "./pages/scouting.html" },
    ],
  },
  {
    title: "Chat rooms",
    items: [
      { label: "League chat", href: "./pages/chat.html" },
      { label: "Matchday chat", href: "./pages/chat.html?room=matchday" },
      { label: "Friendlies chat", href: "./pages/chat.html?room=friendlies" },
      { label: "Transfers chat", href: "./pages/chat.html?room=transfers" },
    ],
  },
  {
    title: "Account",
    items: [
      { label: "Inbox", href: "./pages/inbox.html" },
      { label: "Dashboard", href: "./pages/dashboard.html" },
      { label: "Handbook", href: "./pages/learning_gpsl.html" },
      { label: "Full site menu", href: "./pages/menu.html" },
    ],
  },
];
