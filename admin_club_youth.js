import { initGlobal, supabase, isGpslAdminUser, getAuthUserFast } from "./global.js";
import {
  CLUB_YOUTH_ACTIVE,
  CLUB_YOUTH_MAX_AGE,
  CLUB_YOUTH_MAX_OVR,
  CLUB_YOUTH_MAX_PER_CLUB,
  clubYouthDisabledReason,
} from "./club_youth_rules.js?v=20261208-scaffold";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadStatus() {
  const box = document.getElementById("statusBox");
  if (!box) return;

  const user = await getAuthUserFast();
  if (!user || !isGpslAdminUser(user)) {
    box.innerHTML = `<span>Staff only.</span>`;
    return;
  }

  let settings = null;
  try {
    const { data, error } = await supabase.rpc("gpsl_club_youth_status");
    if (error) throw error;
    settings = data;
  } catch (err) {
    box.innerHTML =
      `<span>SQL scaffold not applied yet (` +
      `<code>club_youth_scaffold_20261208.sql</code>). ` +
      `${escapeHtml(err?.message || "RPC missing")}</span>`;
    return;
  }

  const reason = clubYouthDisabledReason(settings);
  box.innerHTML =
    `<span><strong>FE flag</strong> ${CLUB_YOUTH_ACTIVE ? "ON" : "OFF"}</span>` +
    `<span><strong>DB enabled</strong> ${settings?.enabled ? "ON" : "OFF"}</span>` +
    `<span><strong>Cap</strong> ${Number(settings?.max_per_club) || CLUB_YOUTH_MAX_PER_CLUB}/club</span>` +
    `<span><strong>Eligible</strong> ≤${Number(settings?.max_age) || CLUB_YOUTH_MAX_AGE} / OVR ≤${Number(settings?.max_ovr) || CLUB_YOUTH_MAX_OVR}</span>` +
    (reason ? `<span class="muted">${escapeHtml(reason)}</span>` : "");
}

await initGlobal();
await loadStatus();
