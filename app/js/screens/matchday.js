/**
 * Matchday (app): pitch on top, available players below.
 * No browser matchday chrome / tabs / result form.
 */
import {
  loadMe,
  loadClubSquadPlayers,
  loadMyFixtures,
  loadMatchdayPitchAndSquad,
  loadUnavailableForFixture,
  pickNextFixture,
} from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

/** Default 4-3-3 slot anchors (% of pitch). */
const DEFAULT_SLOTS = [
  { id: "gk", x: 50, y: 90, label: "GK" },
  { id: "lb", x: 18, y: 72, label: "LB" },
  { id: "cb1", x: 38, y: 74, label: "CB" },
  { id: "cb2", x: 62, y: 74, label: "CB" },
  { id: "rb", x: 82, y: 72, label: "RB" },
  { id: "cm1", x: 30, y: 52, label: "CM" },
  { id: "cm2", x: 50, y: 48, label: "CM" },
  { id: "cm3", x: 70, y: 52, label: "CM" },
  { id: "lw", x: 20, y: 28, label: "LW" },
  { id: "st", x: 50, y: 22, label: "ST" },
  { id: "rw", x: 80, y: 28, label: "RW" },
];

function slotsFromLayout(layout) {
  if (!layout) return DEFAULT_SLOTS;
  const raw = layout.slots || layout.positions || layout;
  if (!Array.isArray(raw) || !raw.length) return DEFAULT_SLOTS;
  return raw.map((s, i) => ({
    id: String(s.id || s.slot_id || i),
    x: Number(s.x ?? s.left ?? 50),
    y: Number(s.y ?? s.top ?? 50),
    label: String(s.label || s.pos || s.position || ""),
  }));
}

export async function renderMatchday(root) {
  root.innerHTML = `
    <section class="screen screen-md">
      <p class="status" id="mdStatus">Loading…</p>
      <div id="mdBody"></div>
    </section>
  `;
  const status = root.querySelector("#mdStatus");
  const body = root.querySelector("#mdBody");

  try {
    const me = await loadMe();
    const club = me?.club_short_name || null;
    if (!club) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No club linked to this account yet.</p>`;
      return;
    }

    const [players, fixtures, pitchPack] = await Promise.all([
      loadClubSquadPlayers(club),
      loadMyFixtures({ limit: 40 }),
      loadMatchdayPitchAndSquad(),
    ]);

    const nextFx = pickNextFixture(fixtures, club);
    const unavailable = await loadUnavailableForFixture(nextFx?.id, club);

    const byId = new Map(players.map((p) => [String(p.Konami_ID), p]));
    const pitchRows = (pitchPack.squadRows || []).filter(
      (r) => String(r.slot_kind || r.kind || "") !== "bench"
    );
    const slots = slotsFromLayout(pitchPack.pitchLayout);

    const pitchPlayers = new Map();
    for (const row of pitchRows) {
      const slot =
        row.pitch_slot != null
          ? String(row.pitch_slot)
          : row.slot_id != null
            ? String(row.slot_id)
            : null;
      const pid = String(row.player_id || "");
      if (slot != null && pid) pitchPlayers.set(slot, byId.get(pid) || { Name: pid });
    }

    // If saved rows use sort_order without pitch_slot, fill DEFAULT order
    if (!pitchPlayers.size && pitchRows.length) {
      pitchRows
        .slice()
        .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
        .slice(0, slots.length)
        .forEach((row, i) => {
          const pid = String(row.player_id || "");
          if (pid) pitchPlayers.set(String(slots[i].id), byId.get(pid) || { Name: pid });
        });
    }

    const available = players.filter((p) => !unavailable.has(String(p.Konami_ID)));
    const outCount = players.length - available.length;

    const fxLine = nextFx
      ? `${nextFx.home_club_short_name || "?"} vs ${nextFx.away_club_short_name || "?"} · ${
          formatWhen(nextFx.agreed_kickoff_at || nextFx.kickoff_at) || "TBC"
        }`
      : "No upcoming fixture";

    setStatus(status, "");
    body.innerHTML = `
      <div class="md-pitch-wrap">
        <div class="football-pitch" id="appPitch" aria-label="Matchday pitch">
          <div class="pitch-center-circle"></div>
          ${slots
            .map((s) => {
              const p = pitchPlayers.get(String(s.id));
              const name = p ? p.Name || p.name || "" : "";
              return (
                `<div class="md-slot" style="left:${Number(s.x)}%;top:${Number(s.y)}%">` +
                `<span class="md-slot-label">${escapeHtml(s.label || "")}</span>` +
                (name
                  ? `<span class="md-slot-name">${escapeHtml(String(name).split(" ").pop())}</span>`
                  : `<span class="md-slot-empty">+</span>`) +
                `</div>`
              );
            })
            .join("")}
        </div>
      </div>
      <div class="md-avail-head">
        <h2>Available</h2>
        <p>${escapeHtml(fxLine)} · ${available.length}/${players.length} fit${
          outCount ? ` · ${outCount} out` : ""
        }</p>
      </div>
      <ul class="md-avail-list">
        ${
          available.length
            ? available
                .map(
                  (p) =>
                    `<li class="md-player">` +
                    `<span class="md-pos">${escapeHtml(p.Position || "—")}</span>` +
                    `<span class="md-name">${escapeHtml(p.Name || "Player")}</span>` +
                    `<span class="md-rating">${escapeHtml(String(p.Rating ?? ""))}</span>` +
                    `</li>`
                )
                .join("")
            : `<li class="empty">No available players found.</li>`
        }
      </ul>
    `;
  } catch (err) {
    setStatus(status, err?.message || "Could not load matchday", true);
  }
}
