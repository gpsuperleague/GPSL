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

const PLAY_POSITION_SPOTS = [
  { pos: "LWF", x: 16, y: 14 },
  { pos: "CF", x: 50, y: 12 },
  { pos: "RWF", x: 84, y: 14 },
  { pos: "SS", x: 50, y: 26 },
  { pos: "LMF", x: 14, y: 42 },
  { pos: "AMF", x: 50, y: 40 },
  { pos: "RMF", x: 86, y: 42 },
  { pos: "CMF", x: 50, y: 51 },
  { pos: "DMF", x: 50, y: 63 },
  { pos: "LB", x: 16, y: 72 },
  { pos: "CB", x: 50, y: 74 },
  { pos: "RB", x: 84, y: 72 },
  { pos: "GK", x: 50, y: 90 },
];

export function playPositionPitchHtml(player, extras, { editable = true, ready = true } = {}) {
  const id = String(player?.Konami_ID || player?.player_id || "");
  const main = normalizePlayPosition(player?.Position || player?.position || "");
  const chosen = new Set(extraPlayPositions(extras).filter((pos) => pos !== main));
  const spots = PLAY_POSITION_SPOTS.map((spot) => {
    const isMain = spot.pos === main;
    const on = isMain || chosen.has(spot.pos);
    const label = isMain ? `${spot.pos} main` : spot.pos;
    if (!editable || isMain || !ready) {
      return (
        `<span class="play-pitch-spot${on ? " is-on" : ""}${isMain ? " is-main" : ""}" style="left:${spot.x}%;top:${spot.y}%">` +
        `<b>${escapeText(spot.pos)}</b>${isMain ? "<em>Main</em>" : on ? "<em>Yes</em>" : ""}` +
        `</span>`
      );
    }
    return (
      `<button type="button" class="play-pitch-spot${on ? " is-on" : ""}" style="left:${spot.x}%;top:${spot.y}%" data-play-pos="${escapeText(
        spot.pos
      )}" data-play-player="${escapeText(id)}" aria-pressed="${on ? "true" : "false"}" aria-label="${escapeText(
        label
      )}">` +
      `<b>${escapeText(spot.pos)}</b>${on ? "<em>Yes</em>" : ""}` +
      `</button>`
    );
  }).join("");
  return (
    `<div class="play-pitch-pop" role="dialog" aria-label="Playable positions">` +
    `<div class="play-pitch-card">` +
    `<div class="play-pitch-head">` +
    `<div><b>${escapeText(player?.Name || "Player")}</b><span>Playable positions</span></div>` +
    `<button type="button" class="play-pitch-close" data-play-close>Close</button>` +
    `</div>` +
    `<p class="play-pitch-note">${
      ready
        ? "The main position stays on. Tick every other place this player can play fully."
        : "These marks need the database update before they can be saved."
    }</p>` +
    `<div class="play-pitch" data-play-wrap="${escapeText(id)}">${spots}</div>` +
    `</div>` +
    `</div>`
  );
}
