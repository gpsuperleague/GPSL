/**
 * Structured GPSL system cards in chat
 * (Matchday results, arranged kick-offs, league tables).
 * payload.kind: match_result | match_arranged | league_tables
 */

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clubBadgeUrl(shortName) {
  const code = String(shortName || "")
    .trim()
    .toUpperCase();
  return code ? `images/club_badges/${code}.png` : null;
}

function badgeImg(shortName, className) {
  const src = clubBadgeUrl(shortName);
  if (!src) return "";
  return (
    `<img class="${escapeHtml(className)}" src="${escapeHtml(src)}" alt="" ` +
    `width="28" height="28" loading="lazy" decoding="async" ` +
    `onerror="this.classList.add('gpsl-card-badge--missing')">`
  );
}

function sideBlock(side, goalsClass) {
  if (!side || typeof side !== "object") return "";
  const name = escapeHtml(side.name || side.short || "—");
  const tag = String(side.tag || "")
    .trim()
    .replace(/^@+/, "");
  const tagHtml = tag
    ? `<span class="gpsl-card-tag">@${escapeHtml(tag)}</span>`
    : `<span class="gpsl-card-tag gpsl-card-tag--vacant">Vacant</span>`;
  const goals = side.goals != null ? String(side.goals) : "—";
  return (
    `<div class="gpsl-card-side">` +
    `<div class="gpsl-card-club">` +
    badgeImg(side.short, "gpsl-card-badge") +
    `<span class="gpsl-card-club-text">` +
    `<span class="gpsl-card-club-name">${name}</span>` +
    tagHtml +
    `</span></div>` +
    `<span class="${escapeHtml(goalsClass)}">${escapeHtml(goals)}</span>` +
    `</div>`
  );
}

/** Subtle ARRANGED / REARRANGED kick-off notice. */
export function renderMatchArrangedCard(payload, { prefix = "gpsl" } = {}) {
  const p = payload && typeof payload === "object" ? payload : null;
  if (!p || p.kind !== "match_arranged") return "";
  const rearrange = Boolean(p.rearrange);
  const meta = [p.competition, p.detail].filter(Boolean).join(" · ");
  const ko = escapeHtml(p.kickoff_label || "");
  const home = p.home || {};
  const away = p.away || {};
  const homeTag = String(home.tag || "")
    .trim()
    .replace(/^@+/, "");
  const awayTag = String(away.tag || "")
    .trim()
    .replace(/^@+/, "");
  return (
    `<div class="${prefix}-card ${prefix}-card--arranged" role="status">` +
    `<div class="${prefix}-card-kicker">${rearrange ? "REARRANGED" : "ARRANGED"}</div>` +
    (meta ? `<div class="${prefix}-card-meta">${escapeHtml(meta)}</div>` : "") +
    `<div class="${prefix}-card-arranged-line">` +
    badgeImg(home.short, `${prefix}-card-badge ${prefix}-card-badge--sm`) +
    `<span class="${prefix}-card-arranged-club">${escapeHtml(home.name || home.short || "Home")}</span>` +
    (homeTag
      ? `<span class="${prefix}-card-tag">@${escapeHtml(homeTag)}</span>`
      : "") +
    `<span class="${prefix}-card-arranged-vs">vs</span>` +
    badgeImg(away.short, `${prefix}-card-badge ${prefix}-card-badge--sm`) +
    `<span class="${prefix}-card-arranged-club">${escapeHtml(away.name || away.short || "Away")}</span>` +
    (awayTag
      ? `<span class="${prefix}-card-tag">@${escapeHtml(awayTag)}</span>`
      : "") +
    `</div>` +
    (ko ? `<div class="${prefix}-card-arranged-ko">${ko}</div>` : "") +
    `</div>`
  );
}

/** FULL TIME vidi-printer style card (fixtures-like clubs + score). */
export function renderMatchResultCard(payload, { prefix = "gpsl" } = {}) {
  const p = payload && typeof payload === "object" ? payload : null;
  if (!p || p.kind !== "match_result") return "";
  const meta = [p.month, p.competition, p.detail].filter(Boolean).join(" · ");
  const pens = p.pens_winner
    ? `<div class="${prefix}-card-pens">Pens: ${escapeHtml(String(p.pens_winner))}</div>`
    : "";
  return (
    `<div class="${prefix}-card ${prefix}-card--result" role="status">` +
    `<div class="${prefix}-card-kicker">FULL TIME</div>` +
    (meta ? `<div class="${prefix}-card-meta">${escapeHtml(meta)}</div>` : "") +
    `<div class="${prefix}-card-scoreboard">` +
    sideBlock(p.home, `${prefix}-card-goals`) +
    sideBlock(p.away, `${prefix}-card-goals`) +
    `</div>` +
    pens +
    `</div>`
  );
}

/** Daily league table card for one division. */
export function renderLeagueTableCard(payload, { prefix = "gpsl" } = {}) {
  const p = payload && typeof payload === "object" ? payload : null;
  if (!p || p.kind !== "league_tables") return "";
  const rows = Array.isArray(p.rows) ? p.rows : [];
  const title = escapeHtml(p.title || "League table");
  const date = p.uk_date ? escapeHtml(String(p.uk_date)) : "";
  const body = rows
    .map((r) => {
      const pos = r.pos != null ? String(r.pos) : "—";
      const name = escapeHtml(r.name || r.short || "—");
      const tag = String(r.tag || "")
        .trim()
        .replace(/^@+/, "");
      const tagHtml = tag
        ? `<span class="${prefix}-card-tag">@${escapeHtml(tag)}</span>`
        : "";
      const pts = r.pts != null ? String(r.pts) : "0";
      const form = [r.mp, r.w, r.d, r.l, r.gd]
        .map((n) => (n != null ? String(n) : "—"))
        .join(" · ");
      return (
        `<div class="${prefix}-card-table-row">` +
        `<span class="${prefix}-card-pos">${escapeHtml(pos)}</span>` +
        `<span class="${prefix}-card-club">` +
        badgeImg(r.short, `${prefix}-card-badge ${prefix}-card-badge--sm`) +
        `<span class="${prefix}-card-club-text">` +
        `<span class="${prefix}-card-club-name">${name}</span>` +
        tagHtml +
        `</span></span>` +
        `<span class="${prefix}-card-form" title="P · W · D · L · GD">${escapeHtml(form)}</span>` +
        `<span class="${prefix}-card-pts">${escapeHtml(pts)}</span>` +
        `</div>`
      );
    })
    .join("");

  return (
    `<div class="${prefix}-card ${prefix}-card--table" role="status">` +
    `<div class="${prefix}-card-kicker">TABLE</div>` +
    `<div class="${prefix}-card-meta">${title}${date ? " · " + date : ""}</div>` +
    `<div class="${prefix}-card-table-head">` +
    `<span>#</span><span>Club</span><span>P·W·D·L·GD</span><span>Pts</span>` +
    `</div>` +
    `<div class="${prefix}-card-table-body">${body}</div>` +
    `</div>`
  );
}

/**
 * One-line fold summary for tall system cards (FULL TIME / tables / arranged).
 * Returns plain text (caller escapes) or "" if unknown.
 */
export function systemCardFoldSummary(payload) {
  const p = payload && typeof payload === "object" ? payload : null;
  if (!p?.kind) return "";
  const sideName = (side) =>
    String(side?.name || side?.short || "").trim() || "—";
  if (p.kind === "match_result") {
    const home = sideName(p.home);
    const away = sideName(p.away);
    const hg = p.home?.goals != null ? String(p.home.goals) : "—";
    const ag = p.away?.goals != null ? String(p.away.goals) : "—";
    const pens = p.pens_winner ? ` · Pens ${String(p.pens_winner)}` : "";
    return `FULL TIME · ${home} ${hg}–${ag} ${away}${pens}`;
  }
  if (p.kind === "match_arranged") {
    const label = p.rearrange ? "REARRANGED" : "ARRANGED";
    const home = sideName(p.home);
    const away = sideName(p.away);
    const ko = p.kickoff_label ? ` · ${String(p.kickoff_label)}` : "";
    return `${label} · ${home} vs ${away}${ko}`;
  }
  if (p.kind === "league_tables") {
    const title = String(p.title || "League table").trim();
    const date = p.uk_date ? ` · ${String(p.uk_date)}` : "";
    const n = Array.isArray(p.rows) ? p.rows.length : 0;
    return `TABLE · ${title}${date}${n ? ` · ${n} clubs` : ""}`;
  }
  return "";
}

/** Returns HTML for a system card, or "" if payload is not a known card. */
export function renderSystemCard(payload, opts) {
  if (!payload || typeof payload !== "object") return "";
  if (payload.kind === "match_result") return renderMatchResultCard(payload, opts);
  if (payload.kind === "match_arranged") return renderMatchArrangedCard(payload, opts);
  if (payload.kind === "league_tables") return renderLeagueTableCard(payload, opts);
  return "";
}
