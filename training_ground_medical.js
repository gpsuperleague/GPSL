import {
  TRAINING_GROUND_UI_ACTIVE,
  formatTrainingGroundMoney,
} from "./training_ground_rules.js?v=20261208-tg3";
import { trainingGroundArtHtml } from "./training_ground_art.js?v=20261208-tg3";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Read-only training ground reference on Medical Room.
 */
export async function mountTrainingGroundMedical(supabase, opts = {}) {
  const host = document.getElementById("trainingGroundMedPanel");
  const body = document.getElementById("trainingGroundMedContent");
  if (!host || !body || !TRAINING_GROUND_UI_ACTIVE) return;

  host.hidden = false;
  body.innerHTML = `<p class="med-muted">Loading training ground…</p>`;

  let board;
  try {
    const { data, error } = await supabase.rpc("gpsl_training_ground_my_board", {
      p_club: opts.clubShortName || null,
    });
    if (error) throw error;
    board = data;
  } catch (err) {
    body.innerHTML = `<p class="med-muted">Training ground pending SQL — run <code>training_ground_season2_core_20261208.sql</code>.</p>`;
    return;
  }

  if (!board?.ok) {
    body.innerHTML = `<p class="med-muted">Could not load training ground.</p>`;
    return;
  }

  const level = board.level || {};
  const groundPct = Number(level.risk) * 100;
  const physioPct = Number(board.physio_reduction_pct) || 0;
  const combined = Number(board.combined_risk_pct);
  const lockedNote = board.purchases_open
    ? "Upgrade on the Stadium page."
    : "Purchases unlock in Season 2 — figures below show how the ladder will work.";

  body.innerHTML = `
    <div class="tg-med-layout">
      <div class="tg-med-art">${trainingGroundArtHtml(board.level_id || "none")}</div>
      <div class="tg-med-copy">
        <p class="tg-med-kicker">Training ground</p>
        <h3 class="tg-med-title">${esc(level.label || "None")}</h3>
        <p class="med-intro" style="margin:8px 0 12px;">${esc(lockedNote)}</p>
        <dl class="tg-med-stats">
          <div><dt>Training ground</dt><dd>${esc(groundPct)}%</dd></div>
          <div><dt>Your physios</dt><dd>−${esc(physioPct)}% <span class="med-muted">(max −${esc(board.physio_max_pct)}%)</span></dd></div>
          <div><dt>Match injury chance</dt><dd class="tg-med-combined">${esc(combined)}%</dd></div>
          <div><dt>Maintain</dt><dd>${esc(formatTrainingGroundMoney(level.maintain))}/season</dd></div>
        </dl>
        <p class="med-muted" style="margin:10px 0 0;">
          Ground sets the base; physios cut on top. Upgrade the ground on Stadium to lower the base further.
        </p>
        <p class="med-muted" style="margin:12px 0 0;">
          Buy / upgrade: <a href="stadium.html">Stadium → Training ground</a>.
          Season 2 also uses a ${esc(board.cooldown_matches)}-match gap after an injury.
        </p>
      </div>
    </div>
  `;
}

export const TRAINING_GROUND_MEDICAL_CSS = `
.tg-med-layout {
  display: flex; gap: 18px; align-items: flex-start; flex-wrap: wrap;
}
.tg-med-art {
  flex: 0 0 220px; max-width: 100%;
  opacity: 0.85;
}
.tg-med-art .tg-art-figure { margin: 0; position: relative; }
.tg-med-art .tg-art {
  width: 100%; aspect-ratio: 16 / 9; object-fit: cover;
  display: block; border-radius: 10px; background: #0a1218;
}
.tg-med-art .tg-art-caption {
  position: absolute; left: 8px; right: 8px; bottom: 8px;
  margin: 0; padding: 4px 8px; border-radius: 4px;
  font-size: 11px; font-family: Georgia, serif; color: #e8eef4;
  background: rgba(8,12,18,0.72); text-align: center;
}
.tg-med-copy { flex: 1; min-width: 200px; }
.tg-med-kicker {
  margin: 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #7a9aaa;
}
.tg-med-title {
  margin: 4px 0 0; font-size: 20px; color: #9ed4f0; font-family: Georgia, serif;
}
.tg-med-stats {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px 14px; margin: 0;
}
.tg-med-stats dt { font-size: 11px; color: #7a9aaa; margin: 0; }
.tg-med-stats dd { margin: 2px 0 0; font-size: 16px; color: #e0f0f8; font-weight: 700; }
.tg-med-combined { color: #7ed9a8 !important; }
`;
