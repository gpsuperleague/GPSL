import {
  APP_CUP_CODES,
  APP_CUP_LABELS,
  loadCupBracket,
  loadClubsNameMap,
  loadMe,
} from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

export async function renderCups(root) {
  let cup = APP_CUP_CODES[0];
  try {
    const wanted = sessionStorage.getItem("gpslAppCup");
    if (wanted && APP_CUP_CODES.includes(wanted)) cup = wanted;
    sessionStorage.removeItem("gpslAppCup");
  } catch {
    cup = APP_CUP_CODES[0];
  }

  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Cups</h1>
        <p class="screen-sub" id="cpSub">Competition brackets</p>
      </header>
      <div class="filter-row" id="cpFilters">
        ${APP_CUP_CODES.map(
          (c, i) =>
            `<button type="button" class="mail-chip${c === cup ? " is-on" : ""}" data-cup="${c}">${escapeHtml(
              APP_CUP_LABELS[c] || c
            )}</button>`
        ).join("")}
      </div>
      <p class="status" id="cpStatus">Loading…</p>
      <div id="cpBody"></div>
    </section>
  `;

  const status = root.querySelector("#cpStatus");
  const body = root.querySelector("#cpBody");
  const sub = root.querySelector("#cpSub");
  let nameMap = new Map();
  let myClub = "";

  function clubLabel(short) {
    const s = String(short || "").trim();
    if (!s || s === "TBD" || s === "tbd") return "TBD";
    return nameMap.get(s) || nameMap.get(s.toUpperCase()) || s;
  }

  function roundLabel(n) {
    return (
      n.round_label ||
      n.stage ||
      (n.round_no != null ? `Round ${n.round_no}` : "Round")
    );
  }

  async function renderCup() {
    setStatus(status, "Loading…");
    try {
      const nodes = await loadCupBracket(cup);
      setStatus(status, "");
      sub.textContent = `${APP_CUP_LABELS[cup] || cup} · ${nodes.length} ties`;

      if (!nodes.length) {
        body.innerHTML = `<p class="empty">No bracket drawn yet for this cup.</p>`;
        return;
      }

      const byRound = new Map();
      for (const n of nodes) {
        const key = `${n.round_no ?? 0}:${roundLabel(n)}`;
        if (!byRound.has(key)) byRound.set(key, []);
        byRound.get(key).push(n);
      }

      const parts = [];
      for (const [, list] of byRound) {
        parts.push(`<h2 class="section-title">${escapeHtml(roundLabel(list[0]))}</h2>`);
        parts.push(
          `<ul class="list">${list
            .map((n) => {
              const home = clubLabel(n.home_club_short_name || n.home_club);
              const away = clubLabel(n.away_club_short_name || n.away_club);
              const score =
                n.home_goals != null && n.away_goals != null
                  ? `${n.home_goals}–${n.away_goals}`
                  : n.status || "Fixture";
              const mine =
                myClub &&
                (String(n.home_club_short_name) === myClub ||
                  String(n.away_club_short_name) === myClub);
              const when = formatWhen(n.agreed_kickoff_at || n.kickoff_at || n.scheduled_at);
              return (
                `<li class="list-row card${mine ? " is-mine-row" : ""}">` +
                `<div class="list-main">` +
                `<div class="list-title">${escapeHtml(home)} vs ${escapeHtml(away)}</div>` +
                `<div class="list-snip">${escapeHtml(String(score))}${
                  when ? ` · ${escapeHtml(when)}` : ""
                }</div>` +
                `</div></li>`
              );
            })
            .join("")}</ul>`
        );
      }
      body.innerHTML = parts.join("");
    } catch (err) {
      setStatus(status, err?.message || "Could not load cup", true);
    }
  }

  root.querySelector("#cpFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cup]");
    if (!btn) return;
    cup = btn.dataset.cup;
    root.querySelectorAll("#cpFilters .mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.cup === cup);
    });
    void renderCup();
  });

  try {
    const [me, clubs] = await Promise.all([loadMe(), loadClubsNameMap()]);
    myClub = me?.club_short_name || "";
    nameMap = clubs;
    await renderCup();
  } catch (err) {
    setStatus(status, err?.message || "Could not load cups", true);
  }
}
