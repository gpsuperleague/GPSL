import {
  loadMe,
  loadClubSquadPlayers,
  loadClubNation,
  loadSquadDiscipline,
} from "../api.js";
import {
  analyseSquadComposition,
  isHomeGrownPlayer,
  isUnder21,
} from "../squad_rules.js";
import { escapeHtml, setStatus } from "../util.js";

function byPlayerMap(rows, key = "player_id") {
  const map = new Map();
  for (const row of rows || []) {
    const id = String(row[key] || row.Konami_ID || "");
    if (!id) continue;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(row);
  }
  return map;
}

function pendingLabels(rows) {
  const labels = [];
  for (const s of rows || []) {
    for (const m of s.pending_matches || []) {
      if (m?.label) labels.push(String(m.label));
    }
  }
  return [...new Set(labels)];
}

function injuryRawMatches(injuries) {
  return (injuries || []).flatMap((i) =>
    (i.pending_matches || [])
      .filter((m) => m?.label)
      .map((m) => ({ label: String(m.label), phase: m.phase || i.phase || "out" }))
  );
}

function injurySummary(injuries) {
  if (!injuries?.length) return null;
  const inj = injuries[0];
  const label = inj.label || "Injury";
  const outLeft = Number(inj.matches_out_remaining) || 0;
  const recLeft = Number(inj.recovery_remaining) || 0;
  const phase = String(inj.phase || "");
  const rawMatches = injuryRawMatches(injuries);
  if (outLeft > 0 || phase === "out") {
    return {
      kind: "injured",
      badge: "Injured",
      detail:
        recLeft > 0
          ? `${label} · out ${outLeft} · then ${recLeft} light`
          : `${label} · out ${outLeft}`,
      matches: rawMatches.map((m) => m.label),
      rawMatches,
    };
  }
  return {
    kind: "recovery",
    badge: "Building fitness",
    detail: `${label} · ${recLeft} light left`,
    matches: rawMatches.map((m) => m.label),
    rawMatches,
  };
}

function suspensionSummary(rows) {
  if (!rows?.length) return null;
  const pending = rows.some((s) => s.appeal_pending);
  const reason =
    rows[0]?.reason === "red_card"
      ? "Red card"
      : rows[0]?.reason === "yellow_accumulation"
        ? "Yellows"
        : "Suspended";
  const matches = pendingLabels(rows);
  return {
    kind: "suspended",
    badge: pending ? "Appeal pending" : "Suspended",
    detail: pending ? `${reason} · under review` : reason,
    matches,
    rawMatches: matches.map((label) => ({ label, phase: "suspended" })),
  };
}

export async function renderSquad(root) {
  root.innerHTML = `
    <section class="screen screen-list screen-squad">
      <header class="screen-head">
        <h1>Squad</h1>
        <p class="screen-sub" id="sqSub">Your players</p>
      </header>
      <div id="sqCompliance" class="sq-compliance" hidden></div>
      <div class="filter-row" id="sqFilters">
        <button type="button" class="mail-chip is-on" data-pos="all">All</button>
        <button type="button" class="mail-chip" data-pos="out">Out</button>
        <button type="button" class="mail-chip" data-pos="GK">GK</button>
        <button type="button" class="mail-chip" data-pos="DEF">DEF</button>
        <button type="button" class="mail-chip" data-pos="MID">MID</button>
        <button type="button" class="mail-chip" data-pos="ATT">ATT</button>
      </div>
      <p class="status" id="sqStatus">Loading…</p>
      <div id="sqBody"></div>
      <p class="status" id="sqActionNote" hidden></p>
    </section>
  `;

  const status = root.querySelector("#sqStatus");
  const actionNote = root.querySelector("#sqActionNote");
  const body = root.querySelector("#sqBody");
  const sub = root.querySelector("#sqSub");
  const complianceEl = root.querySelector("#sqCompliance");

  let players = [];
  let clubNation = "";
  let filter = "all";
  let injuriesById = new Map();
  let suspensionsById = new Map();
  let openDetailId = null;

  const DEF = new Set(["CB", "LB", "RB"]);
  const MID = new Set(["DMF", "CMF", "AMF", "LMF", "RMF"]);
  const ATT = new Set(["LWF", "RWF", "SS", "CF"]);

  function playerStatus(p) {
    const id = String(p.Konami_ID);
    const sus = suspensionSummary(suspensionsById.get(id));
    const inj = injurySummary(injuriesById.get(id));
    return { sus, inj, out: !!(sus || (inj && inj.kind === "injured")) };
  }

  function visible() {
    if (filter === "all") return players;
    if (filter === "out") return players.filter((p) => playerStatus(p).out || playerStatus(p).inj);
    if (filter === "GK") return players.filter((p) => String(p.Position || "").toUpperCase() === "GK");
    if (filter === "DEF") return players.filter((p) => DEF.has(String(p.Position || "").toUpperCase()));
    if (filter === "MID") return players.filter((p) => MID.has(String(p.Position || "").toUpperCase()));
    if (filter === "ATT") return players.filter((p) => ATT.has(String(p.Position || "").toUpperCase()));
    return players;
  }

  function renderCompliance() {
    const c = analyseSquadComposition(players, clubNation);
    complianceEl.hidden = false;
    complianceEl.className = `sq-compliance ${c.compliant ? "is-ok" : "is-warn"}`;
    complianceEl.innerHTML = `
      <div class="sq-comp-head">
        <strong>Squad compliance</strong>
        <span>${c.compliant ? "All rules met" : `${c.failCount} short`}</span>
      </div>
      <div class="sq-comp-grid">
        ${c.rows
          .map(
            (r) =>
              `<div class="sq-comp-cell ${r.ok ? "ok" : "fail"}">` +
              `<span class="sq-comp-mark">${r.ok ? "✓" : "✗"}</span>` +
              `<span class="sq-comp-label">${escapeHtml(r.label)}</span>` +
              `<span class="sq-comp-count">${r.count}<em>/${escapeHtml(
                r.need.replace(/[≥≤]/, "")
              )}</em></span>` +
              `</div>`
          )
          .join("")}
      </div>
    `;
  }

  function detailHtml(p) {
    const { sus, inj } = playerStatus(p);
    if (!sus && !inj) {
      return `<div class="sq-detail"><p class="empty">Available — no suspension or injury.</p></div>`;
    }
    const blocks = [];
    if (sus) {
      const chips = (sus.matches || [])
        .map((m) => `<span class="sq-chip sq-chip-susp">${escapeHtml(m)}</span>`)
        .join("");
      blocks.push(
        `<div class="sq-detail-block">` +
          `<div class="sq-detail-kicker">${escapeHtml(sus.badge)}</div>` +
          `<div>${escapeHtml(sus.detail)}</div>` +
          (chips
            ? `<div class="sq-chips"><span class="sq-chips-label">Unavailable</span>${chips}</div>`
            : "") +
          `</div>`
      );
    }
    if (inj) {
      const outChips = (inj.rawMatches || [])
        .filter((m) => m.phase === "out" || !m.phase)
        .map((m) => `<span class="sq-chip sq-chip-out">${escapeHtml(m.label)}</span>`)
        .join("");
      const recChips = (inj.rawMatches || [])
        .filter((m) => m.phase === "recovery")
        .map((m) => `<span class="sq-chip sq-chip-rec">${escapeHtml(m.label)}</span>`)
        .join("");
      blocks.push(
        `<div class="sq-detail-block">` +
          `<div class="sq-detail-kicker">${escapeHtml(inj.badge)}</div>` +
          `<div>${escapeHtml(inj.detail)}</div>` +
          (outChips
            ? `<div class="sq-chips"><span class="sq-chips-label">Out</span>${outChips}</div>`
            : "") +
          (recChips
            ? `<div class="sq-chips"><span class="sq-chips-label">Light training</span>${recChips}</div>`
            : "") +
          `</div>`
      );
    }
    return `<div class="sq-detail">${blocks.join("")}</div>`;
  }

  function actionOptions() {
    return `
      <option value="">Action…</option>
      <option value="details">Details / unavailable</option>
      <option value="list">Transfer List</option>
      <option value="list_preview">List for preview</option>
      <option value="mark_sale">Mark for sale</option>
      <option value="foreign">Sell to foreign club</option>
      <option value="release">Voluntary release</option>
    `;
  }

  function note(msg, isErr = false) {
    setStatus(actionNote, msg, isErr);
    if (msg) {
      window.setTimeout(() => setStatus(actionNote, ""), 3500);
    }
  }

  function posGroup(p) {
    const pos = String(p.Position || "").toUpperCase();
    if (pos === "GK") return "GK";
    if (DEF.has(pos)) return "DEF";
    if (MID.has(pos)) return "MID";
    if (ATT.has(pos)) return "ATT";
    return "OTHER";
  }

  const GROUP_META = {
    GK: { title: "Goalkeepers", order: 0 },
    DEF: { title: "Defenders", order: 1 },
    MID: { title: "Midfielders", order: 2 },
    ATT: { title: "Attackers", order: 3 },
    OTHER: { title: "Other", order: 4 },
  };

  function playerRowHtml(p) {
    const id = String(p.Konami_ID);
    const { sus, inj } = playerStatus(p);
    const badges = [];
    if (isHomeGrownPlayer(p, clubNation)) badges.push("HG");
    if (isUnder21(p)) badges.push("U21");
    if (sus) badges.push(sus.badge);
    if (inj) badges.push(inj.badge);
    const statusLine = [sus?.detail, inj?.detail].filter(Boolean).join(" · ");
    const open = openDetailId === id;
    return (
      `<li class="sq-row${sus || inj?.kind === "injured" ? " is-out" : ""}" data-id="${escapeHtml(
        id
      )}">` +
      `<div class="sq-row-main">` +
      `<span class="md-pos">${escapeHtml(p.Position || "—")}</span>` +
      `<div class="sq-row-text">` +
      `<div class="sq-name-line">` +
      `<span class="md-name">${escapeHtml(p.Name || "Player")}</span>` +
      `<span class="md-rating">${escapeHtml(String(p.Rating ?? ""))}</span>` +
      `</div>` +
      `<div class="row-meta">${escapeHtml(p.Nation || "")}${
        p.Age != null ? ` · ${escapeHtml(String(p.Age))}` : ""
      }` +
      (badges.length
        ? ` · ${badges.map((b) => `<span class="sq-badge">${escapeHtml(b)}</span>`).join(" ")}`
        : "") +
      `</div>` +
      (statusLine ? `<div class="sq-status-line">${escapeHtml(statusLine)}</div>` : "") +
      `</div>` +
      `<select class="sq-action" data-player-id="${escapeHtml(
        id
      )}" aria-label="Actions for ${escapeHtml(p.Name || "player")}">${actionOptions()}</select>` +
      `</div>` +
      (open ? detailHtml(p) : "") +
      `</li>`
    );
  }

  function render() {
    const rows = visible();
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No players in this filter.</p>`;
      return;
    }

    /** @type {Map<string, object[]>} */
    const groups = new Map();
    for (const p of rows) {
      const g = posGroup(p);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(p);
    }
    const ordered = [...groups.entries()].sort(
      (a, b) => (GROUP_META[a[0]]?.order ?? 9) - (GROUP_META[b[0]]?.order ?? 9)
    );

    // Single-category filters keep a slim header; All / Out use full dividers.
    const showDividers = filter === "all" || filter === "out" || ordered.length > 1;

    body.innerHTML = ordered
      .map(([key, list]) => {
        const meta = GROUP_META[key] || GROUP_META.OTHER;
        const head = showDividers
          ? `<div class="sq-group-head" role="heading" aria-level="2">` +
            `<span>${escapeHtml(meta.title)}</span>` +
            `<em>${list.length}</em>` +
            `</div>`
          : "";
        return (
          `<section class="sq-group" data-group="${escapeHtml(key)}">` +
          head +
          `<ul class="sq-list">${list.map(playerRowHtml).join("")}</ul>` +
          `</section>`
        );
      })
      .join("");
  }

  root.querySelector("#sqFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pos]");
    if (!btn) return;
    filter = btn.dataset.pos;
    root.querySelectorAll("#sqFilters .mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.pos === filter);
    });
    render();
  });

  body.addEventListener("change", (e) => {
    const sel = e.target.closest("select.sq-action");
    if (!sel) return;
    const action = sel.value;
    const pid = sel.dataset.playerId;
    sel.value = "";
    if (!action) return;

    if (action === "details") {
      openDetailId = openDetailId === pid ? null : pid;
      render();
      return;
    }

    const labels = {
      list: "Transfer List",
      list_preview: "List for preview",
      mark_sale: "Mark for sale",
      foreign: "Foreign sale",
      release: "Voluntary release",
    };
    note(`${labels[action] || action} — use website Squad for now (app actions next).`);
  });

  try {
    const me = await loadMe();
    const club = me?.club_short_name;
    if (!club) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No club linked.</p>`;
      return;
    }

    const [list, nation, discipline] = await Promise.all([
      loadClubSquadPlayers(club),
      loadClubNation(club),
      loadSquadDiscipline(club),
    ]);
    players = list;
    clubNation = nation || "";
    injuriesById = byPlayerMap(discipline.injuries);
    suspensionsById = byPlayerMap(discipline.suspensions);

    const outN = players.filter((p) => playerStatus(p).out || playerStatus(p).inj).length;
    sub.textContent = `${club} · ${players.length} players${outN ? ` · ${outN} out / recovering` : ""}`;
    setStatus(status, "");
    renderCompliance();
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load squad", true);
  }
}
