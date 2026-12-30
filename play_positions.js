/**
 * Extra positions an owner marks for their own squad.
 * The registered Players.Position stays the only public position.
 */

export const PLAY_POSITIONS = [
  "GK",
  "CB",
  "LB",
  "RB",
  "DMF",
  "CMF",
  "AMF",
  "LMF",
  "RMF",
  "LWF",
  "RWF",
  "SS",
  "CF",
];

const ALIAS = {
  LW: "LWF",
  RW: "RWF",
  LM: "LMF",
  RM: "RMF",
  ST: "CF",
  CM: "CMF",
  DM: "DMF",
  AM: "AMF",
};

export function normalizePlayPosition(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";
  return ALIAS[raw] || raw;
}

export function extraPlayPositions(list) {
  const out = [];
  const seen = new Set();
  for (const item of list || []) {
    const pos = normalizePlayPosition(item);
    if (!PLAY_POSITIONS.includes(pos) || seen.has(pos)) continue;
    seen.add(pos);
    out.push(pos);
  }
  return out;
}

export function playerCanPlay(player, slotLabel, extras) {
  const slot = normalizePlayPosition(slotLabel);
  if (!slot) return true;
  const main = normalizePlayPosition(player?.Position || player?.position || "");
  if (slot === main) return true;
  return extraPlayPositions(extras).includes(slot);
}

function escapeText(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function loadClubPlayPositions(supabase, club) {
  const byPlayer = new Map();
  const short = String(club || "").trim();
  if (!supabase || !short) return { byPlayer, ready: false };
  const { data, error } = await supabase
    .from("club_player_play_positions")
    .select("player_id, positions")
    .eq("club_short_name", short);
  if (error) {
    console.warn("play positions", error);
    return { byPlayer, ready: false };
  }
  for (const row of data || []) {
    const id = String(row.player_id || "");
    if (!id) continue;
    byPlayer.set(id, extraPlayPositions(row.positions));
  }
  return { byPlayer, ready: true };
}

export async function savePlayerPlayPositions(supabase, playerId, positions) {
  const { data, error } = await supabase.rpc("club_save_player_play_positions", {
    p_player_id: String(playerId || ""),
    p_positions: extraPlayPositions(positions),
  });
  if (error) throw error;
  if (data && data.ok === false) throw new Error(data.error || "Could not save positions");
  return data;
}

export function playPositionEditorHtml(player, extras, { editable = true } = {}) {
  const id = String(player?.Konami_ID || player?.player_id || "");
  const main = normalizePlayPosition(player?.Position || player?.position || "");
  const chosen = new Set(
    extraPlayPositions(extras).filter((pos) => pos !== main)
  );
  const chips = PLAY_POSITIONS.filter((pos) => pos !== main)
    .map((pos) => {
      const on = chosen.has(pos);
      if (!editable) {
        return on ? `<span class="play-pos-chip is-on">${escapeText(pos)}</span>` : "";
      }
      return (
        `<button type="button" class="play-pos-chip${on ? " is-on" : ""}" data-play-pos="${escapeText(
          pos
        )}" data-play-player="${escapeText(id)}" aria-pressed="${on ? "true" : "false"}">${escapeText(
          pos
        )}</button>`
      );
    })
    .filter(Boolean)
    .join("");
  return (
    `<div class="play-pos" data-play-wrap="${escapeText(id)}">` +
    `<span class="play-pos-label">Can also play</span>` +
    `<span class="play-pos-main">Main ${escapeText(main || "—")}</span>` +
    `<span class="play-pos-chips">${
      chips || `<span class="play-pos-none">${editable ? "None marked" : "None marked"}</span>`
    }</span>` +
    `</div>`
  );
}
