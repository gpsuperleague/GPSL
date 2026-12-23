import { supabase, getAuthUser } from "./supabase_client.js";

const BANNER_ID = "gpsl-review-club-banner";

function injectBanner() {
  if (document.getElementById(BANNER_ID)) return;
  const banner = document.createElement("div");
  banner.id = BANNER_ID;
  banner.setAttribute("role", "status");
  banner.style.cssText =
    "margin:0;padding:10px 14px;background:#1a1408;border-bottom:1px solid #3a2a10;color:#ffcc66;font:14px/1.4 Arial,sans-serif;";
  banner.textContent =
    "Review club. This login is for Google Play review. It is not a league club, and it cannot change live fixtures, tables, transfers, or chat.";
  const nav = document.getElementById("nav");
  if (nav?.parentNode) nav.parentNode.insertBefore(banner, nav.nextSibling);
  else document.body.prepend(banner);
}

export async function applyReviewClubChrome() {
  try {
    const user = await getAuthUser();
    if (!user) return;
    const { data } = await supabase.rpc("gpsl_user_is_review_owner", { p_uid: user.id });
    if (data !== true) return;
    window.GPSL_REVIEW_CLUB = true;
    if (document.body) injectBanner();
    else document.addEventListener("DOMContentLoaded", injectBanner, { once: true });
  } catch (err) {
    console.warn("Review club banner skipped:", err);
  }
}
