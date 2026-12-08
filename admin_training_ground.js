import { initGlobal, supabase, isGpslAdminUser, getAuthUserFast } from "./global.js";
import {
  TRAINING_GROUND_UI_ACTIVE,
  TRAINING_GROUND_COOLDOWN_MATCHES,
  TRAINING_GROUND_PHYSIO_MAX_PCT,
  trainingGroundDisabledReason,
} from "./training_ground_rules.js?v=20261208-tg";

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
  if (enabled && TRAINING_GROUND_UI_ACTIVE) {
    banner.classList.add("on");
    banner.textContent = "Season 2 ON — purchases + S2 injury model live";
  } else if (enabled) {
    banner.classList.add("on");
    banner.textContent = "League switch ON — FE flag still off";
  } else {
    banner.classList.remove("on");
    banner.textContent = "League switch OFF — visible, not purchasable";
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
  const reason = trainingGroundDisabledReason(settings);

  box.classList.remove("muted");
  box.innerHTML =
    `<span><strong>League</strong> ${enabled ? "ON" : "OFF"}</span>` +
    `<span><strong>FE UI</strong> ${TRAINING_GROUND_UI_ACTIVE ? "ON" : "OFF"}</span>` +
    `<span><strong>Cooldown</strong> ${Number(settings?.cooldown_matches) || TRAINING_GROUND_COOLDOWN_MATCHES}</span>` +
    `<span><strong>Physio max</strong> −${Number(settings?.physio_max_reduction_pct) || TRAINING_GROUND_PHYSIO_MAX_PCT}%</span>` +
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
        ? "Enabled — Stadium buys + S2 injury chance live."
        : "Disabled — safe default until Season 2."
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
    const { data, error } = await supabase.rpc("gpsl_training_ground_status");
    if (error) throw error;
    paintStatus(data);
  } catch (err) {
    paintStatus(
      null,
      `SQL not applied yet (training_ground_season2_core_20261208.sql). ${err?.message || "RPC missing"}`
    );
  }
}

async function setEnabled(next) {
  const enableBtn = document.getElementById("enableBtn");
  const disableBtn = document.getElementById("disableBtn");
  if (enableBtn) enableBtn.disabled = true;
  if (disableBtn) disableBtn.disabled = true;
  try {
    const { data, error } = await supabase.rpc("gpsl_training_ground_set_enabled", {
      p_enabled: Boolean(next),
    });
    if (error) throw error;
    if (!data?.ok) {
      throw new Error(data?.reason || "Could not update setting.");
    }
  } catch (err) {
    paintStatus(
      lastSettings,
      err?.message || "Could not update setting. Apply SQL patch first."
    );
    await loadStatus();
    return;
  }
  await loadStatus();
}

document.getElementById("enableBtn")?.addEventListener("click", () => setEnabled(true));
document.getElementById("disableBtn")?.addEventListener("click", () => setEnabled(false));

initGlobal().then(loadStatus);
