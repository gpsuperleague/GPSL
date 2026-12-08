import { initGlobal, supabase, isGpslAdminUser, getAuthUserFast } from "./global.js";
import {
  CLUB_YOUTH_ACTIVE,
  CLUB_YOUTH_MAX_AGE,
  CLUB_YOUTH_MAX_OVR,
  CLUB_YOUTH_CAP_STAR1,
  CLUB_YOUTH_CAP_STAR2,
  CLUB_YOUTH_CAP_STAR3,
  clubYouthDisabledReason,
} from "./club_youth_rules.js?v=20261208-star-caps";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

let lastSettings = null;
let staffOk = false;

function paintBanner(enabled) {
  const banner = document.getElementById("inactiveBanner");
  if (!banner) return;
  if (enabled && CLUB_YOUTH_ACTIVE) {
    banner.classList.add("on");
    banner.textContent = "League + FE flags ON — owner surfaces still limited until youth draft UI ships";
  } else if (enabled) {
    banner.classList.add("on");
    banner.textContent =
      "League switch ON — FE owner hooks still off (CLUB_YOUTH_ACTIVE=false) until auction UI ships";
  } else {
    banner.classList.remove("on");
    banner.textContent = "League switch OFF — owner auction / squad hooks still scaffolded";
  }
}

function paintStatus(settings, errText = "") {
  const box = document.getElementById("statusBox");
  const enableBtn = document.getElementById("enableBtn");
  const disableBtn = document.getElementById("disableBtn");
  const hint = document.getElementById("toggleHint");
  if (!box) return;

  if (errText) {
    box.classList.add("muted");
    box.innerHTML = `<span>${escapeHtml(errText)}</span>`;
    if (enableBtn) enableBtn.disabled = true;
    if (disableBtn) disableBtn.disabled = true;
    paintBanner(false);
    return;
  }

  lastSettings = settings;
  const enabled = Boolean(settings?.enabled);
  const s1 = Number(settings?.max_star1) || CLUB_YOUTH_CAP_STAR1;
  const s2 = Number(settings?.max_star2) || CLUB_YOUTH_CAP_STAR2;
  const s3 = Number(settings?.max_star3) || CLUB_YOUTH_CAP_STAR3;
  const reason = clubYouthDisabledReason(settings);

  box.classList.remove("muted");
  box.innerHTML =
    `<span><strong>League</strong> ${enabled ? "ON" : "OFF"}</span>` +
    `<span><strong>FE flag</strong> ${CLUB_YOUTH_ACTIVE ? "ON" : "OFF"}</span>` +
    `<span><strong>1★</strong> ≤${s1}</span>` +
    `<span><strong>2★</strong> ≤${s2}</span>` +
    `<span><strong>3★</strong> ≤${s3}</span>` +
    `<span><strong>Eligible</strong> ≤${Number(settings?.max_age) || CLUB_YOUTH_MAX_AGE} / OVR ≤${Number(settings?.max_ovr) || CLUB_YOUTH_MAX_OVR}</span>` +
    (reason ? `<span class="muted">${escapeHtml(reason)}</span>` : "");

  paintBanner(enabled);

  if (enableBtn) {
    enableBtn.disabled = !staffOk || enabled;
    enableBtn.classList.toggle("on", enabled);
  }
  if (disableBtn) {
    disableBtn.disabled = !staffOk || !enabled;
  }
  if (hint) {
    hint.textContent = staffOk
      ? enabled
        ? "Enabled for the league settings flag."
        : "Disabled — safe default."
      : "Staff only.";
  }
}

async function loadStatus() {
  const user = await getAuthUserFast();
  staffOk = Boolean(user && isGpslAdminUser(user));
  if (!staffOk) {
    paintStatus(null, "Staff only.");
    return;
  }

  try {
    const { data, error } = await supabase.rpc("gpsl_club_youth_status");
    if (error) throw error;
    paintStatus(data);
  } catch (err) {
    paintStatus(
      null,
      `SQL scaffold not applied yet (club_youth_scaffold_20261208.sql` +
        ` / club_youth_star_caps_20261208.sql). ${err?.message || "RPC missing"}`
    );
  }
}

async function setEnabled(next) {
  const enableBtn = document.getElementById("enableBtn");
  const disableBtn = document.getElementById("disableBtn");
  if (enableBtn) enableBtn.disabled = true;
  if (disableBtn) disableBtn.disabled = true;
  try {
    const { data, error } = await supabase.rpc("gpsl_club_youth_set_enabled", {
      p_enabled: Boolean(next),
    });
    if (error) throw error;
    if (!data?.ok) {
      throw new Error(data?.reason || "Could not update setting.");
    }
  } catch (err) {
    paintStatus(
      lastSettings,
      err?.message || "Could not update setting. Apply SQL patches first."
    );
    await loadStatus();
    return;
  }
  await loadStatus();
}

document.getElementById("enableBtn")?.addEventListener("click", () => setEnabled(true));
document.getElementById("disableBtn")?.addEventListener("click", () => setEnabled(false));

await initGlobal();
await loadStatus();
