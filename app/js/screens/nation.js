import { loadMyNation, loadNationalSquad } from "../api.js";
import { escapeHtml, setStatus, appPlayerNameLinkHtml } from "../util.js?v=20261231-player-link";

export async function renderNation(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Nation</h1>
        <p class="screen-sub" id="ntSub">Your international side</p>
      </header>
      <p class="status" id="ntStatus">Loading…</p>
      <div id="ntBody"></div>
    </section>
  `;

  const status = root.querySelector("#ntStatus");
  const body = root.querySelector("#ntBody");
  const sub = root.querySelector("#ntSub");

  try {
    const nation = await loadMyNation();
    if (!nation?.code && !nation?.nation_code) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No nation assigned to this account yet.</p>`;
      return;
    }

    const code = nation.code || nation.nation_code;
    const name = nation.name || nation.nation_name || code;
    const squad = await loadNationalSquad(code);

    sub.textContent = name;
    setStatus(status, "");

    body.innerHTML = `
      <div class="fin-hero">
        <div class="fin-label">Your nation</div>
        <div class="fin-balance fin-balance-sm">${escapeHtml(name)}</div>
        <div class="fin-eos-note">${escapeHtml(code)}${
          nation.manager_name ? ` · Manager ${escapeHtml(nation.manager_name)}` : ""
        }</div>
      </div>
      <h2 class="section-title">Squad · ${squad.length}</h2>
      ${
        squad.length
          ? `<ul class="md-avail-list">${squad
              .map((p) => {
                const pname = p.player_name || p.Name || p.player_id || "Player";
                const pid = p.player_id || p.Konami_ID || p.konami_id || "";
                const pos = p.position || p.Position || "—";
                const rating = p.rating ?? p.Rating ?? "";
                const club = p.club_short_name || p.contracted_team || "";
                return (
                  `<li class="md-player">` +
                  `<span class="md-pos">${escapeHtml(pos)}</span>` +
                  `<span class="md-name">${appPlayerNameLinkHtml(pid, pname)}` +
                  (club ? `<em class="row-meta">${escapeHtml(club)}</em>` : "") +
                  `</span>` +
                  `<span class="md-rating">${escapeHtml(String(rating))}</span>` +
                  `</li>`
                );
              })
              .join("")}</ul>`
          : `<p class="empty">No players called up yet.</p>`
      }
    `;
  } catch (err) {
    setStatus(status, err?.message || "Could not load nation", true);
  }
}
