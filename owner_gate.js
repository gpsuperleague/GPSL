/**
 * Access control: owners with a club, waiting-list members, auction invitees, archived.
 */
import { supabase, isGpslAdminUser } from "./global.js";
import { getAuthUser } from "./supabase_client.js";
import {
  isAuthPage,
  isMemberAllowedPage,
  isMemberBrowsePage,
  isAuctionOnboardingPage,
  isClubOwnerPage,
  memberDefaultHome,
  auctionOnboardingHome,
  archivedHome,
  normalizePageId,
  isVisitorUser,
  isVisitorAllowedPage,
  visitorHome,
} from "./member_access.js?v=20261208-preclub-browse";

function isAdminPath() {
  const p = (window.location.pathname || "").toLowerCase();
  return p.includes("admin") || /^admin[_-]/.test(p);
}

function redirectTo(url) {
  const target = url.split("?")[0];
  const current = (window.location.pathname || "").split("/").pop() || "";
  if (current.toLowerCase() === target.toLowerCase()) return;
  window.location.assign(url);
}

function markPreClubSession(homeHref) {
  window.GPSL_PRE_CLUB = true;
  window.GPSL_MEMBER_HOME = homeHref;
  // Browse pages use visitor-style read-only chrome; action pages stay writable.
  window.GPSL_MEMBER_VIEW_ONLY = true;
}

async function applyPreClubBrowseChromeIfNeeded(page) {
  if (!isMemberBrowsePage(page)) return;
  try {
    const { applySpectatorReadOnlyChrome } = await import(
      `./visitor_chrome.js?v=20261208-preclub-browse`
    );
    applySpectatorReadOnlyChrome();
  } catch (chromeErr) {
    console.warn("Pre-club browse chrome skipped:", chromeErr);
  }
}

export async function enforceOwnerClubGate() {
  const page = normalizePageId(
    window.CURRENT_PAGE ? String(window.CURRENT_PAGE) : undefined
  );

  if (isAuthPage(page)) return;

  const user = await getAuthUser();
  if (!user) return;

  if (isVisitorUser(user) && !isGpslAdminUser(user)) {
    window.GPSL_VISITOR = true;
    if (!isVisitorAllowedPage(page)) {
      redirectTo(visitorHome());
      return;
    }
    try {
      const { applyVisitorChrome } = await import(
        `./visitor_chrome.js?v=20261208-preclub-browse`
      );
      applyVisitorChrome();
    } catch (chromeErr) {
      console.warn("Visitor chrome skipped:", chromeErr);
    }
    return;
  }

  if (isAdminPath()) return;

  if (isGpslAdminUser(user)) return;

  const { data: self, error } = await supabase.rpc("owner_registry_get_self");
  if (error) {
    console.warn("owner_registry_get_self:", error);
    return;
  }

  if (self?.has_club) return;

  // Qualifying progress stays sticky-home until they have a club, but they may
  // use chat + visitor-like browse of the league from day one.
  if (!self?.is_archived) {
    try {
      const { data: qualifying } = await supabase.rpc("owner_qualifying_state");
      if (qualifying?.subject === true && self?.has_club !== true) {
        markPreClubSession("qualifying.html");
        window.GPSL_QUALIFYING = true;
        if (
          page === "qualifying" ||
          page === "getting_started" ||
          page === "menu" ||
          isMemberAllowedPage(page)
        ) {
          await applyPreClubBrowseChromeIfNeeded(page);
          return;
        }
        redirectTo("qualifying.html");
        return;
      }
    } catch (qErr) {
      console.warn("owner_qualifying_state:", qErr);
    }
  }

  if (self?.is_archived) {
    if (page === "member_home") return;
    redirectTo(archivedHome());
    return;
  }

  if (self?.needs_club_auction || self?.status === "awaiting_club_auction") {
    markPreClubSession(auctionOnboardingHome());
    if (isAuctionOnboardingPage(page)) {
      await applyPreClubBrowseChromeIfNeeded(page);
      return;
    }
    redirectTo(auctionOnboardingHome());
    return;
  }

  if (self?.is_member) {
    markPreClubSession(memberDefaultHome());
    if (isMemberAllowedPage(page)) {
      await applyPreClubBrowseChromeIfNeeded(page);
      return;
    }
    if (isClubOwnerPage(page)) {
      redirectTo(memberDefaultHome());
      return;
    }
    redirectTo(memberDefaultHome());
    return;
  }

  // Unknown no-club state — treat as waiting-list surface
  markPreClubSession(memberDefaultHome());
  if (!isMemberAllowedPage(page)) {
    redirectTo(memberDefaultHome());
    return;
  }
  await applyPreClubBrowseChromeIfNeeded(page);
}

export {
  isMemberAllowedPage,
  isClubOwnerPage,
  normalizePageId,
} from "./member_access.js?v=20261208-preclub-browse";
