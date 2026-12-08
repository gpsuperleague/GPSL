import {
  TRAINING_GROUND_UI_ACTIVE,
  formatTrainingGroundMoney,
  trainingGroundDisabledReason,
} from "./training_ground_rules.js?v=20261208-tg";
import { trainingGroundArtHtml } from "./training_ground_art.js?v=20261208-tg";
import { formatMoney } from "./competition.js";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function riskLabel(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return "—";
  return `${n}% match injury risk (no physios)`;
}

/**
 * Mount training ground panel on Stadium page.
 * Always visible; purchase buttons disabled until Season 2 enabled.
 */
export async function mountTrainingGroundStadium(supabase, clubShortName, opts = {}) {
  const host = document.getElementById("trainingGroundPanel");
  const body = document.getElementById("trainingGroundContent");
  if (!host || !body || !TRAINING_GROUND_UI_ACTIVE) return;

  host.hidden = false;
  body.innerHTML = `<p class="note">Loading training ground…</p>`;

  let board;
  try {
    const { data, error } = await supabase.rpc("gpsl_training_ground_my_board", {
      p_club: opts.adminPreview ? clubShortName : null,
    });
    if (error) throw error;
    board = data;
  } catch (err) {
    body.innerHTML = `<p class="note">Training ground SQL not applied yet — run <code>training_ground_season2_core_20261208.sql</code> in Supabase (use the core file if the full patch timed out). ${esc(err?.message || "")}</p>`;
    return;
  }

  if (!board?.ok) {
    body.innerHTML = `<p class="note">Could not load training ground (${esc(board?.reason || "error")}).</p>`;
    return;
  }

  const locked = !board.purchases_open;
  const reason = trainingGroundDisabledReason(board);
  const level = board.level || {};
  const levels = Array.isArray(board.levels) ? board.levels : [];

  const banner = locked
    ? `<p class="tg-banner tg-banner--locked">Season 2 — visible now, purchases locked until admin enables Training Grounds.</p>`
    : board.bought_this_season
      ? `<p class="tg-banner">One purchase used this season.</p>`
      : `<p class="tg-banner tg-banner--open">Purchases open — one upgrade per season. You may jump to the highest tier your club size allows.</p>`;

  const currentArt = trainingGroundArtHtml(board.level_id || "none");

  const rows = levels
    .map((lv) => {
      const id = lv.id;
      const isCurrent = Boolean(lv.current);
      const canBuy =
        !opts.readOnly &&
        !locked &&
        !board.bought_this_season &&
        Boolean(lv.upgrade) &&
        Boolean(lv.allowed);
      const tierBlocked = !lv.allowed && id !== "none";
      let action = "";
      if (isCurrent) {
        action = `<span class="tg-pill tg-pill--now">Current</span>`;
      } else if (tierBlocked) {
        action = `<span class="tg-pill">Above club size</span>`;
      } else if (locked) {
        action = `<button type="button" class="btn-result" disabled title="${esc(reason)}">Locked (Season 2)</button>`;
      } else if (board.bought_this_season) {
        action = `<button type="button" class="btn-result" disabled>One per season</button>`;
      } else if (canBuy) {
        action = `<button type="button" class="btn-result tg-buy" data-level="${esc(id)}">Buy ${esc(formatTrainingGroundMoney(lv.buy))}</button>`;
      } else if ((lv.sort || 0) <= (level.sort || 0)) {
        action = `<span class="tg-pill">Below current</span>`;
      } else {
        action = `<button type="button" class="btn-result" disabled>Unavailable</button>`;
      }

      return `<div class="tg-row${isCurrent ? " tg-row--current" : ""}${tierBlocked ? " tg-row--blocked" : ""}">
        <div class="tg-row-art">${trainingGroundArtHtml(id)}</div>
        <div class="tg-row-body">
          <div class="tg-row-title">${esc(lv.label)}</div>
          <div class="tg-row-meta">${esc(riskLabel(Number(lv.risk) * 100))}</div>
          <div class="tg-row-cost">Buy ${esc(formatTrainingGroundMoney(lv.buy))} · Maintain ${esc(formatTrainingGroundMoney(lv.maintain))}/season</div>
        </div>
        <div class="tg-row-action">${action}</div>
      </div>`;
    })
    .join("");

  body.innerHTML = `
    ${banner}
    <div class="tg-current">
      <div class="tg-current-art">${currentArt}</div>
      <div>
        <div class="tg-current-label">Your training ground</div>
        <div class="tg-current-name">${esc(level.label || "None")}</div>
        <div class="tg-current-meta">
          Club size max: <b>${esc(board.max_level_id)}</b>
          · Risk with this ground: <b>${esc(Number(level.risk) * 100)}%</b> (before physios)
          · Combined with medical: <b>${esc(board.combined_risk_pct)}%</b>
        </div>
      </div>
    </div>
    <div class="tg-list">${rows}</div>
    <p class="note" id="tgStadiumHint">${esc(reason || "Payment posts as Training ground purchase on Club Finances. Yearly upkeep posts at Close Finances.")}</p>
  `;

  body.querySelectorAll("button.tg-buy").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const levelId = btn.getAttribute("data-level");
      const lv = levels.find((x) => x.id === levelId);
      if (!lv) return;
      const ok = window.confirm(
        `Buy ${lv.label} for ${formatTrainingGroundMoney(lv.buy)}?\n` +
          `Maintain ${formatTrainingGroundMoney(lv.maintain)} each season.\n` +
          `One purchase per season.`
      );
      if (!ok) return;
      btn.disabled = true;
      const hint = document.getElementById("tgStadiumHint");
      try {
        const { data, error } = await supabase.rpc("gpsl_training_ground_purchase", {
          p_level_id: levelId,
        });
        if (error) throw error;
        if (!data?.ok) {
          throw new Error(
            data?.reason === "season2_locked"
              ? "Purchases locked until Season 2."
              : data?.reason === "one_per_season"
                ? "Already bought a training ground this season."
                : data?.reason === "tier_cap"
                  ? "Above your club size cap."
                  : data?.reason || "Purchase failed."
          );
        }
        if (hint) {
          hint.textContent = `Purchased ${data.label} (${formatMoney(-Math.abs(Number(data.cost) || 0))}).`;
        }
        await mountTrainingGroundStadium(supabase, clubShortName, opts);
      } catch (err) {
        btn.disabled = false;
        if (hint) hint.textContent = err?.message || "Purchase failed.";
      }
    });
  });
}

export const TRAINING_GROUND_STADIUM_CSS = `
.tg-banner {
  margin: 0 0 14px; padding: 10px 12px; border-radius: 6px;
  border: 1px solid #3a5530; background: #142018; color: #9dceb0; font-size: 13px;
}
.tg-banner--locked {
  border-color: #664422; background: #2a1f12; color: #e8c84a;
}
.tg-banner--open { border-color: #2a5530; }
.tg-current {
  display: flex; gap: 14px; align-items: flex-start; margin-bottom: 16px;
  padding: 12px; border: 1px solid #333; border-radius: 8px; background: #151515;
}
.tg-current-art { width: 140px; flex-shrink: 0; }
.tg-current-art .tg-art { width: 100%; height: auto; display: block; border-radius: 8px; }
.tg-current-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #888; }
.tg-current-name { font-size: 18px; font-weight: 700; color: var(--gpsl-accent, #ff9900); margin: 4px 0; }
.tg-current-meta { font-size: 12px; color: #aaa; line-height: 1.45; }
.tg-list { display: flex; flex-direction: column; gap: 10px; }
.tg-row {
  display: grid; grid-template-columns: 120px 1fr auto; gap: 12px; align-items: center;
  padding: 10px; border: 1px solid #333; border-radius: 8px; background: #1a1a1a;
}
.tg-row--current { border-color: #5a4313; background: #221c10; }
.tg-row--blocked { opacity: 0.55; }
.tg-row-art .tg-art { width: 100%; height: auto; display: block; border-radius: 6px; }
.tg-row-title { font-weight: 700; color: #eee; }
.tg-row-meta { font-size: 12px; color: #9dceb0; margin-top: 2px; }
.tg-row-cost { font-size: 12px; color: #888; margin-top: 4px; }
.tg-pill {
  display: inline-block; font-size: 11px; padding: 4px 8px; border-radius: 4px;
  border: 1px solid #444; color: #aaa;
}
.tg-pill--now { border-color: #5a4313; color: #ffcc66; }
@media (max-width: 700px) {
  .tg-row { grid-template-columns: 1fr; }
  .tg-row-art { max-width: 180px; }
  .tg-current { flex-direction: column; }
}
`;
