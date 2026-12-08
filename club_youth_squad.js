/**
 * Squad page — Club Youth tab (wage contracts + open auction lots).
 */
import {
  CLUB_YOUTH_ACTIVE,
  CLUB_YOUTH_CAP_STAR1,
  CLUB_YOUTH_CAP_STAR2,
  CLUB_YOUTH_CAP_STAR3,
  clubYouthCapForTier,
  clubYouthFeatureLive,
} from "./club_youth_rules.js?v=20261208-squad-tab";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(n) {
  const v = Number(n) || 0;
  return `₿${v.toLocaleString("en-GB")}`;
}

function tierLabel(tier) {
  if (tier === "big") return "3★ big";
  if (tier === "medium") return "2★ medium";
  if (tier === "low") return "1★ small";
  return tier || "—";
}

export async function loadClubYouthBoard(supabase) {
  if (!CLUB_YOUTH_ACTIVE) {
    return { ok: true, enabled: false, fe_off: true };
  }
  const { data, error } = await supabase.rpc("gpsl_club_youth_my_board");
  if (error) {
    console.warn("gpsl_club_youth_my_board", error);
    return {
      ok: false,
      reason: "rpc",
      message: error.message || "Could not load Club Youth board.",
    };
  }
  return data || { ok: false, reason: "empty" };
}

export async function placeClubYouthBid(supabase, lotId, wage) {
  return supabase.rpc("gpsl_club_youth_bid", {
    p_lot_id: Number(lotId),
    p_wage: Number(wage),
  });
}

export function renderClubYouthPanel(board, { onBid } = {}) {
  if (!CLUB_YOUTH_ACTIVE) {
    return `<div class="cy-panel"><p class="cy-muted">Club Youth front-end is not activated yet.</p></div>`;
  }
  if (!board?.ok) {
    const msg =
      board?.reason === "no_club"
        ? "Assign a club to use Club Youth Setup."
        : board?.reason === "no_settings" || /schema|could not find|gpsl_club_youth/i.test(board?.message || "")
          ? "Run the Club Youth SQL patches in Supabase first."
          : board?.message || "Could not load Club Youth.";
    return `<div class="cy-panel"><p class="cy-warn">${escapeHtml(msg)}</p></div>`;
  }
  if (!board.enabled) {
    return `<div class="cy-panel">
      <p class="cy-muted">Club Youth Setup is off in league settings (Admin → Club Youth Setup).</p>
    </div>`;
  }

  const live = clubYouthFeatureLive(board);
  const cap = Number(board.cap) || clubYouthCapForTier(board.club_tier);
  const used = Number(board.used) || 0;
  const left = Number(board.slots_left) || Math.max(cap - used, 0);
  const contracts = Array.isArray(board.contracts) ? board.contracts : [];
  const lots = Array.isArray(board.lots) ? board.lots : [];
  const win = board.window;

  const contractRows = contracts.length
    ? contracts
        .map((c) => {
          const st = String(c.status || "");
          return `<tr>
            <td>${escapeHtml(c.player_name || c.player_id)}</td>
            <td class="num">${c.age ?? "—"}</td>
            <td class="num">${c.overall ?? "—"}</td>
            <td class="num">${money(c.wage)}</td>
            <td>${escapeHtml(st)}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="5" class="cy-muted">No youth wage contracts yet.</td></tr>`;

  const lotRows = lots.length
    ? lots
        .map((l) => {
          const min =
            l.high_bid_wage != null
              ? Number(l.high_bid_wage) + 1
              : Number(l.min_wage) || 0;
          const lead =
            l.high_bidder_club
              ? `${escapeHtml(l.high_bidder_club)} @ ${money(l.high_bid_wage)}`
              : "No bids";
          return `<tr data-cy-lot="${Number(l.id)}">
            <td>${escapeHtml(l.player_name || l.player_id)}</td>
            <td class="num">${l.age ?? "—"}</td>
            <td class="num">${l.overall ?? "—"}</td>
            <td class="num">${money(l.min_wage)}</td>
            <td>${lead}</td>
            <td class="cy-bid-cell">
              <input type="number" min="${min}" step="1" value="${min}" class="cy-bid-input" data-cy-bid-input="${Number(l.id)}" aria-label="Wage bid">
              <button type="button" class="button cy-bid-btn" data-cy-bid="${Number(l.id)}">Bid</button>
            </td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="6" class="cy-muted">${
        win
          ? "No open lots in this window yet — staff can seed eligible free agents from Admin → Club Youth Setup."
          : "No youth wage auction is open. When staff open a window, lots appear here."
      }</td></tr>`;

  return `
  <div class="cy-panel">
    <header class="cy-head">
      <div>
        <h2 class="cy-title">Club Youth</h2>
        <p class="cy-sub">
          Wage-contract pathway (U21 ≤${Number(board.max_ovr) || 65}).
          Your club: <strong>${escapeHtml(board.club_short_name)}</strong>
          (${escapeHtml(tierLabel(board.club_tier))}) ·
          slots <strong>${used}/${cap}</strong>${left ? ` · ${left} free` : " · full"}.
        </p>
      </div>
      <div class="cy-pills">
        <span class="cy-pill">1★ ≤${CLUB_YOUTH_CAP_STAR1}</span>
        <span class="cy-pill">2★ ≤${CLUB_YOUTH_CAP_STAR2}</span>
        <span class="cy-pill">3★ ≤${CLUB_YOUTH_CAP_STAR3}</span>
      </div>
    </header>

    <p class="cy-note">
      Alternative to emergency loans when fit squad dips below minimum: promote from these youth contracts
      (promote action ships with May convert / return). May / playoffs: sign permanently for MV + signing-on fee, or return to GPDB.
    </p>

    <section class="cy-block">
      <h3>Your youth contracts</h3>
      <div class="cy-table-wrap">
        <table class="cy-table">
          <thead><tr><th>Player</th><th>Age</th><th>OVR</th><th>Wage</th><th>Status</th></tr></thead>
          <tbody>${contractRows}</tbody>
        </table>
      </div>
    </section>

    <section class="cy-block">
      <h3>Youth wage auction ${
        win
          ? `<span class="cy-muted">· ${escapeHtml(win.season_label)} · ${escapeHtml(win.status)}</span>`
          : ""
      }</h3>
      <div class="cy-table-wrap">
        <table class="cy-table">
          <thead>
            <tr>
              <th>Player</th><th>Age</th><th>OVR</th><th>Min wage</th><th>High bid</th><th>Your bid</th>
            </tr>
          </thead>
          <tbody>${lotRows}</tbody>
        </table>
      </div>
      ${
        live
          ? ""
          : `<p class="cy-warn">Board loaded but feature gate is off.</p>`
      }
    </section>
  </div>`;
}

export function bindClubYouthPanel(root, { onBid } = {}) {
  if (!root || typeof onBid !== "function") return;
  root.querySelectorAll("[data-cy-bid]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = Number(btn.getAttribute("data-cy-bid"));
      const input = root.querySelector(`[data-cy-bid-input="${id}"]`);
      const wage = Number(input?.value);
      onBid(id, wage, btn);
    });
  });
}

export const CLUB_YOUTH_SQUAD_CSS = `
.squad-main-tabs {
  display:flex; gap:8px; flex-wrap:wrap; margin:0 0 14px;
}
.squad-main-tabs button {
  border:1px solid #444; background:#1a1a1a; color:#ccc;
  padding:8px 14px; border-radius:6px; font-weight:700; cursor:pointer;
}
.squad-main-tabs button.active {
  border-color: var(--gpsl-accent,#ff9900); color: var(--gpsl-accent,#ff9900);
  background:#241a0c;
}
.cy-panel { background:#161616; border:1px solid #333; border-radius:8px; padding:14px 16px; }
.cy-head { display:flex; flex-wrap:wrap; gap:12px; justify-content:space-between; align-items:flex-start; }
.cy-title { margin:0 0 4px; color:var(--gpsl-accent,#ff9900); font-size:18px; }
.cy-sub { margin:0; color:#aaa; font-size:13px; line-height:1.45; }
.cy-pills { display:flex; gap:6px; flex-wrap:wrap; }
.cy-pill { font-size:11px; border:1px solid #444; border-radius:999px; padding:3px 8px; color:#bbb; }
.cy-note { margin:12px 0; color:#9a9a9a; font-size:12px; line-height:1.45; }
.cy-block { margin-top:16px; }
.cy-block h3 { margin:0 0 8px; font-size:14px; color:#ddd; }
.cy-table-wrap { overflow-x:auto; }
.cy-table { width:100%; border-collapse:collapse; font-size:13px; }
.cy-table th, .cy-table td { padding:7px 8px; border-bottom:1px solid #2a2a2a; text-align:left; }
.cy-table th { color:#c9a86a; font-weight:600; }
.cy-table .num { text-align:right; font-variant-numeric:tabular-nums; }
.cy-muted { color:#888; }
.cy-warn { color:#e8c84a; }
.cy-bid-cell { display:flex; gap:6px; align-items:center; justify-content:flex-end; }
.cy-bid-input {
  width:110px; background:#111; border:1px solid #444; color:#eee;
  border-radius:4px; padding:6px 8px;
}
`;
