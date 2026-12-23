import { supabase, getSessionUser } from "./supabase.js";

const BANNER_ID = "gpsl-review-club-banner";

function injectBanner() {
  if (document.getElementById(BANNER_ID)) return;
  const banner = document.createElement("div");
  banner.id = BANNER_ID;
  banner.setAttribute("role", "status");
  banner.style.cssText =
    "padding:8px 12px;background:#1a1408;border-bottom:1px solid #3a2a10;color:#ffcc66;font-size:13px;line-height:1.35;";
  banner.textContent =
    "Review club. This login is for Google Play review and cannot change the live league.";
  const top = document.getElementById("appTop");
  if (top?.parentNode) top.parentNode.insertBefore(banner, top.nextSibling);
  else document.body.prepend(banner);
}

export async function applyReviewClubChrome() {
  try {
    const user = await getSessionUser();
    if (!user) return;
    const { data } = await supabase.rpc("gpsl_user_is_review_owner", { p_uid: user.id });
    if (data !== true) return;
    injectBanner();
  } catch (err) {
    console.warn("Review club banner skipped:", err);
  }
}
