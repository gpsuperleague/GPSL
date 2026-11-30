/**
 * GPSL Sport — immersive newspaper modal
 */

import { stadiumImageUrl } from "./stadium_images.js";
import {
  PESDB_FALLBACK_CARD_IMG,
  playerThumbLinkHtml,
} from "./player_links.js";
import { renderFormationPitchHtml } from "./pitch_display.js?v=20261127-totm-rows";
import { DEFAULT_FORMATION_ID } from "./matchday_formations.js";
import { renderNationFlag } from "./international_flags.js";
import { APP_VERSION } from "./app_version.js";
import { formatNatterBody, natterPlainLead } from "./natter_format.js?v=20261129-bullets";

let sportEditionId = null;
let sportActivePage = "front";
let sportSupabase = null;
let sportArchive = [];
let sportRefreshError = null;

const TROPHY_IMAGES = {
  championship: "images/trophies/championship.png?v=20261130-championship3",
  championship_a: "images/trophies/championship.png?v=20261130-championship3",
  championship_b: "images/trophies/championship.png?v=20261130-championship3",
  superleague: "images/trophies/superleague.png?v=20261129-superleague",
  super8: "images/trophies/super8.png?v=20261129-super8-base",
  plate: "images/trophies/plate.png?v=20261129-plate",
  shield: "images/trophies/shield.png?v=20261129-shield",
  bowl: "images/trophies/bowl.png?v=20261129-bowl",
  league_cup: "images/trophies/league_cup.png?v=20261129-league-cup",
};

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

function clubBadgeUrl(short) {
  const code = String(short ?? "").trim();
  return code ? `images/club_badges/${code}.png` : null;
}

function imgTag(src, className, alt = "") {
  if (!src) return "";
  // Club badges / stadiums / trophies only — player cards use playerThumbHtml()
  return `<img class="${className}" src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" loading="lazy" onerror="this.classList.add('is-broken')">`;
}

/** Same card methodology as squad / GPDB / fantasy (player_links.js). */
function playerThumbHtml(konamiId, className = "gpsl-sport-story-player") {
  const id = storyPlayerId({ player_id: konamiId }) || String(konamiId ?? "").trim();
  if (!id) return "";
  return playerThumbLinkHtml(id, {
    className,
    alt: "",
    wrapLink: false,
    fallback: PESDB_FALLBACK_CARD_IMG,
  });
}

/** Prefer full nation name; never treat ISO codes as the display name. */
function nationDisplayName(row, side = "home") {
  const name = String(
    row?.[`${side}_name`] ||
      row?.[`${side}_nation_name`] ||
      row?.nation_name ||
      ""
  ).trim();
  const code = String(
    row?.[`${side}_nation`] || row?.[`${side}_code`] || row?.nation_code || ""
  ).trim();
  if (name && !/^[A-Za-z]{2,3}$/.test(name)) return name;
  if (code && name && name.toUpperCase() === code.toUpperCase()) return name;
  if (name) return name;
  return code || "Unknown";
}

/** Prefer PNG national flags (images/flags + flagcdn); never show raw ISO codes. */
function nationFlagHtml(rowOrFlag, side = "home") {
  if (rowOrFlag && typeof rowOrFlag === "object") {
    const code = String(
      rowOrFlag[`${side}_nation`] ||
        rowOrFlag[`${side}_code`] ||
        rowOrFlag.nation_code ||
        rowOrFlag.code ||
        ""
    )
      .trim()
      .toUpperCase();
    const name =
      side === "away"
        ? nationDisplayName(rowOrFlag, "away")
        : nationDisplayName(rowOrFlag, "home");
    const emoji = String(
      rowOrFlag[`${side}_flag`] || rowOrFlag.flag || rowOrFlag.flag_emoji || ""
    ).trim();
    if (code) {
      return `<span class="gpsl-sport-intl-flag">${renderNationFlag(
        { code, name, flag_emoji: /^[A-Za-z0-9]{2,3}$/.test(emoji) ? "🏳️" : emoji || "🏳️" },
        "sm"
      )}</span>`;
    }
    if (emoji && !/^[A-Za-z0-9]{2,3}$/.test(emoji)) {
      return `<span class="gpsl-sport-intl-flag" aria-hidden="true">${escapeHtml(emoji)}</span>`;
    }
    return "";
  }

  const t = String(rowOrFlag ?? "").trim();
  if (!t) return "";
  if (/^[A-Za-z0-9]{2,3}$/.test(t)) {
    return `<span class="gpsl-sport-intl-flag">${renderNationFlag({ code: t.toUpperCase() }, "sm")}</span>`;
  }
  return `<span class="gpsl-sport-intl-flag" aria-hidden="true">${escapeHtml(t)}</span>`;
}

function storyPlayerId(story) {
  const raw = story?.player_id ?? story?.playerId ?? null;
  if (raw == null || raw === "") return null;
  const id = String(raw).trim();
  return id && id !== "null" && id !== "undefined" ? id : null;
}

function formatParagraphs(text, dropcap = false) {
  return escapeHtml(text || "")
    .split(/\n\n+/)
    .map((p, i) => {
      const dc = dropcap && i === 0 ? " gpsl-sport-dropcap" : "";
      return `<p class="gpsl-sport-body${dc}">${p.replace(/\n/g, "<br>")}</p>`;
    })
    .join("");
}

function trophyUrl(code) {
  if (!code) return null;
  const key = String(code).toLowerCase();
  return TROPHY_IMAGES[key] || `images/trophies/${key}.png`;
}

function resolveHero(front, back, edition) {
  if (front?.hero && typeof front.hero === "object") return front.hero;

  const storyType = front?.story_type || edition?.story_type || "";

  if (storyType.includes("owner") && front?.hero?.kind === "owner_takeover") {
    return front.hero;
  }

  if (storyType.includes("preseason") || storyType.includes("transfer")) {
    const lead = back?.lead || {};
    const pid = storyPlayerId(lead) || storyPlayerId(front?.hero);
    if (pid) {
      return {
        kind: "transfer",
        club_short: lead.buyer_club_short || front?.hero?.club_short,
        player_id: pid,
        caption: lead.headline || front?.hero?.caption || "Transfer special",
      };
    }
  }

  if (storyType === "season_review" && edition?.detail?.champion_club_short) {
    return {
      kind: "champion",
      club_short: edition.detail.champion_club_short,
      trophy: "superleague",
      caption: "Champions of the GPSL",
    };
  }

  return { kind: "generic", caption: front?.edition_label || "GPSL Sport" };
}

function renderHeroBlock(hero) {
  if (!hero) return "";

  const kind = hero.kind || "generic";
  const caption = escapeHtml(hero.caption || "");
  const clubShort = hero.club_short || hero.club_short_name;
  const stadium = stadiumImageUrl(clubShort);
  const badge = clubBadgeUrl(clubShort);

  if (kind === "manager_signing" && clubShort) {
    return `
      <figure class="gpsl-sport-hero gpsl-sport-hero-manager">
        <div class="gpsl-sport-hero-bg" style="${stadium ? `--hero-bg:url('${escapeAttr(stadium)}')` : ""}"></div>
        <div class="gpsl-sport-hero-layer gpsl-sport-hero-layer-manager">
          ${badge ? imgTag(badge, "gpsl-sport-hero-badge gpsl-sport-hero-badge-lg", "") : ""}
          ${hero.manager_name ? `<div class="gpsl-sport-hero-manager-tag">${escapeHtml(hero.manager_name)}</div>` : ""}
        </div>
        ${caption ? `<figcaption class="gpsl-sport-hero-cap">${caption}</figcaption>` : ""}
      </figure>`;
  }

  if (kind === "owner_takeover" && clubShort) {
    return `
      <figure class="gpsl-sport-hero gpsl-sport-hero-owner">
        <div class="gpsl-sport-hero-bg" style="${stadium ? `--hero-bg:url('${escapeAttr(stadium)}')` : ""}"></div>
        <div class="gpsl-sport-hero-layer gpsl-sport-hero-layer-owner">
          ${badge ? imgTag(badge, "gpsl-sport-hero-badge gpsl-sport-hero-badge-lg", "") : ""}
          ${hero.owner_tag ? `<div class="gpsl-sport-hero-owner-tag">${escapeHtml(hero.owner_tag)}</div>` : ""}
        </div>
        ${caption ? `<figcaption class="gpsl-sport-hero-cap">${caption}</figcaption>` : ""}
      </figure>`;
  }

  if (kind === "transfer" && hero.player_id) {
    return `
      <figure class="gpsl-sport-hero gpsl-sport-hero-transfer">
        <div class="gpsl-sport-hero-bg" style="${stadium ? `--hero-bg:url('${escapeAttr(stadium)}')` : ""}"></div>
        <div class="gpsl-sport-hero-layer">
          ${badge ? imgTag(badge, "gpsl-sport-hero-badge", "") : ""}
          ${playerThumbHtml(hero.player_id, "gpsl-sport-hero-player")}
        </div>
        ${caption ? `<figcaption class="gpsl-sport-hero-cap">${caption}</figcaption>` : ""}
      </figure>`;
  }

  if (kind === "champion" || kind === "stadium") {
    const trophy = hero.trophy ? trophyUrl(hero.trophy) : null;
    return `
      <figure class="gpsl-sport-hero gpsl-sport-hero-stadium">
        <div class="gpsl-sport-hero-bg" style="${stadium ? `--hero-bg:url('${escapeAttr(stadium)}')` : ""}"></div>
        <div class="gpsl-sport-hero-layer gpsl-sport-hero-layer-champion">
          ${trophy ? imgTag(trophy, "gpsl-sport-hero-trophy", "Trophy") : ""}
          ${badge ? imgTag(badge, "gpsl-sport-hero-badge gpsl-sport-hero-badge-lg", "") : ""}
        </div>
        ${caption ? `<figcaption class="gpsl-sport-hero-cap">${caption}</figcaption>` : ""}
      </figure>`;
  }

  if (kind === "player" && hero.player_id) {
    return `
      <figure class="gpsl-sport-hero gpsl-sport-hero-player-only">
        ${playerThumbHtml(hero.player_id, "gpsl-sport-hero-player gpsl-sport-hero-player-solo")}
        ${caption ? `<figcaption class="gpsl-sport-hero-cap">${caption}</figcaption>` : ""}
      </figure>`;
  }

  return `
    <figure class="gpsl-sport-hero gpsl-sport-hero-generic">
      <div class="gpsl-sport-hero-bg gpsl-sport-hero-bg-fallback"></div>
      <div class="gpsl-sport-hero-masthead-watermark">GPSL Sport</div>
      ${caption ? `<figcaption class="gpsl-sport-hero-cap">${caption}</figcaption>` : ""}
    </figure>`;
}

function renderByline(text) {
  if (!text) return "";
  return `<p class="gpsl-sport-byline">${escapeHtml(text)}</p>`;
}

function renderPullQuote(text) {
  if (!text) return "";
  const q = String(text).replace(/^["']|["']$/g, "");
  return `<blockquote class="gpsl-sport-pullquote">${escapeHtml(q)}</blockquote>`;
}

function renderStorySection(title, items, opts = {}) {
  if (!title || !items?.length) return "";
  return `
    <section class="gpsl-sport-more">
      <h2 class="gpsl-sport-section-title">${escapeHtml(title)}</h2>
      <div class="${opts.columns === 1 ? "gpsl-sport-columns-1" : "gpsl-sport-columns"}">${items
        .map((s) => renderStoryCard(s, { compact: opts.compact }))
        .join("")}</div>
    </section>`;
}

const TOTM_SLOT_ORDER = [
  "GK",
  "LB",
  "CB1",
  "CB2",
  "RB",
  "LMF",
  "CMF",
  "RMF",
  "LWF",
  "CF",
  "RWF",
];

const DIVISION_ORDER = ["superleague", "championship_a", "championship_b"];

function divisionLabel(key, fallback) {
  const map = {
    superleague: "SuperLeague",
    championship_a: "Championship A",
    championship_b: "Championship B",
    championship: "Championship",
  };
  return fallback || map[key] || String(key || "").replace(/_/g, " ");
}

function stablePickIndex(seed, count) {
  let h = 2166136261;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return count > 0 ? (h >>> 0) % count : 0;
}

function parseRecentForm(form, n = 5) {
  const chars = String(form || "")
    .toUpperCase()
    .replace(/[^WDL]/g, "");
  const tail = chars.slice(-n);
  let pts = 0;
  let wins = 0;
  let losses = 0;
  for (const c of tail) {
    if (c === "W") {
      pts += 3;
      wins += 1;
    } else if (c === "D") pts += 1;
    else if (c === "L") losses += 1;
  }
  return { pts, played: tail.length, wins, losses };
}

function buildStandingsLeaderTeaser(div, divisionKey, editionSeed = "") {
  const l = div.leader || {};
  const divLabel = div.division_label || divisionLabel(divisionKey);
  const chasers = Array.isArray(div.chasers) ? div.chasers : [];
  const flying = Array.isArray(div.flying) ? div.flying : [];
  const leaderFly = flying.find((f) => f.club_short === l.club_short);
  const form = l.form || leaderFly?.form || "";
  const gap = Number(chasers[0]?.pts_behind ?? l.pts_ahead ?? 0);
  const owner = String(l.owner || "").trim();
  const club = l.club_name || l.club_short || "the leaders";
  const isSuperLeague = divisionKey === "superleague";
  const formInfo = parseRecentForm(form, 5);
  const seed = `${editionSeed}|${divisionKey}|${l.club_short}|${gap}|${l.pts ?? 0}`;
  const lines = [];

  if (gap === 0) {
    lines.push(
      owner
        ? `${owner} share top spot in ${divLabel} — dead level at the summit.`
        : `${club} are level at the top of ${divLabel} with rivals right alongside.`,
      owner
        ? `No daylight at the top of ${divLabel}; ${owner} are neck and neck with the pack.`
        : `Dead heat in ${divLabel} as ${club} cannot shake their closest rivals.`,
      owner
        ? `${owner} head ${divLabel} on points but know one slip could cost them the lead.`
        : `${club} lead ${divLabel} on the thinnest of margins — every point counts now.`,
    );
  } else if (gap === 1) {
    lines.push(
      owner
        ? `${owner} lead ${divLabel} by a solitary point — every match is a cup final.`
        : `${club} top ${divLabel} by a single point with the chasers closing in.`,
      owner
        ? `One point in it at the summit of ${divLabel}; ${owner} will feel the breath on their neck.`
        : `A one-point cushion is all ${club} have at the top of ${divLabel}.`,
      owner
        ? `${owner} sit top of ${divLabel} by the narrowest margin imaginable.`
        : `${club} cling to the ${divLabel} lead by the skin of their teeth.`,
    );
  } else if (gap <= 3) {
    lines.push(
      owner
        ? `${owner} sit top of ${divLabel} with the challengers breathing down their neck.`
        : `${club} lead ${divLabel} but the chasing pack are within striking distance.`,
      owner
        ? `${owner} hold a slender ${gap}-point advantage in ${divLabel} — no room for error.`
        : `${club} have a ${gap}-point lead in ${divLabel}; far from comfortable.`,
      owner
        ? `The chasing pack are within striking distance as ${owner} head the ${divLabel} table.`
        : `Chasers lurk just behind as ${club} top the ${divLabel} standings.`,
      owner
        ? `${owner} lead ${divLabel} but this is far from a procession — ${gap} points separate them from the hunt.`
        : `A tight ${divLabel} race: ${club} lead by ${gap} with rivals poised to pounce.`,
    );
  } else if (gap <= 6) {
    lines.push(
      owner
        ? `${owner} have a handy buffer at the top of ${divLabel}, but the chasers haven't gone away.`
        : `${club} enjoy a ${gap}-point cushion in ${divLabel}, though the pack are still in touch.`,
      owner
        ? `${owner} lead ${divLabel} with a bit of breathing space — for now.`
        : `${club} have opened a useful gap at the top of ${divLabel}.`,
      owner
        ? `A ${gap}-point cushion gives ${owner} some comfort at the ${divLabel} summit.`
        : `${club} sit ${gap} points clear at the top of ${divLabel}.`,
    );
  } else if (gap <= 11) {
    lines.push(
      owner
        ? `${owner} are starting to pull away at the top of ${divLabel}.`
        : `${club} are stretching their lead at the summit of ${divLabel}.`,
      owner
        ? `${owner} have opened up a healthy gap in ${divLabel} — the challengers are playing catch-up.`
        : `The chasing pack are losing touch as ${club} build a ${gap}-point lead in ${divLabel}.`,
      owner
        ? `${gap} points clear, ${owner} look well placed at the top of ${divLabel}.`
        : `${club} command a ${gap}-point advantage in ${divLabel}.`,
    );
  } else {
    lines.push(
      owner
        ? `${owner} are in a league of their own at the top of ${divLabel}.`
        : `${club} dominate the ${divLabel} summit with a commanding lead.`,
      owner
        ? `${owner} have built a commanding ${gap}-point lead in ${divLabel} — the rest are playing catch-up.`
        : `Runaway leaders: ${club} are ${gap} points clear in ${divLabel}.`,
      owner
        ? `${owner} command ${divLabel} with daylight between them and the chasing pack.`
        : `${club} have put real distance between themselves and the rest in ${divLabel}.`,
    );
  }

  if (formInfo.played >= 3 && formInfo.pts >= 10) {
    lines.push(
      owner
        ? `Ruthless recent form has propelled ${owner} to the ${divLabel} summit.`
        : `Scorching form has ${club} flying at the top of ${divLabel}.`,
      owner
        ? `${owner} are flying at the top of ${divLabel} — results that demand respect.`
        : `${club} arrive at the ${divLabel} summit on the back of a hot streak.`,
      owner
        ? `${owner}'s purple patch has them perched atop ${divLabel}.`
        : `A run of strong results has ${club} leading the ${divLabel} charge.`,
    );
  } else if (formInfo.played >= 3 && formInfo.pts <= 4 && gap <= 6) {
    lines.push(
      owner
        ? `${owner} still lead ${divLabel} despite a wobble in recent weeks — nervy times at the top.`
        : `${club} cling to the ${divLabel} lead despite dipping form.`,
      owner
        ? `The table says first; recent results say worry for ${owner} in ${divLabel}.`
        : `Leading ${divLabel} on points but not on form — ${club} will want a response.`,
    );
  }

  if (isSuperLeague && gap >= 4) {
    lines.push(
      owner
        ? `${owner} set the pace in the SuperLeague title race.`
        : `${club} are the team to catch at the top of the SuperLeague.`,
      owner
        ? `SuperLeague summit: ${owner} have the title race firmly in their sights.`
        : `The SuperLeague crown looks within reach for ${club} right now.`,
    );
  } else if (!isSuperLeague && gap >= 3) {
    lines.push(
      owner
        ? `${owner} head the promotion chase in ${divLabel}.`
        : `${club} lead the automatic promotion picture in ${divLabel}.`,
      owner
        ? `Promotion talk is getting louder around ${owner} at the top of ${divLabel}.`
        : `${club} are setting the promotion pace in ${divLabel}.`,
    );
  }

  if (!owner) {
    lines.push(
      `Top of ${divLabel}: ${club} on ${l.pts ?? 0} points with the chasing pack in pursuit.`,
      `${club} lead ${divLabel} after a busy month at the sharp end.`,
    );
  }

  const idx = stablePickIndex(seed, lines.length);
  return lines[idx] || `Top of ${divLabel} after a busy month.`;
}

function natterMediaPublicUrl(path) {
  const p = String(path || "").trim();
  if (!p || !sportSupabase) return null;
  try {
    const { data } = sportSupabase.storage.from("natter-media").getPublicUrl(p);
    return data?.publicUrl || null;
  } catch {
    return null;
  }
}

function renderClubNewsSection(clubNews) {
  const items = (Array.isArray(clubNews) ? clubNews : [])
    .filter((c) => c?.comment && String(c.comment).trim())
    .map((c) => ({
      kicker: c.owner || "Club owner",
      headline: c.club_name || c.club_short || "Club news",
      body: String(c.comment).trim(),
      byline: c.source_month_label
        ? `Submitted during ${c.source_month_label}`
        : "",
      club_short: c.club_short,
      story_kind: "club_news",
      image_url: natterMediaPublicUrl(c.image_path),
    }));
  return renderStorySection("Club news", items, { compact: true, columns: 1 });
}

function sortTotmRows(rows) {
  return [...(rows || [])].sort(
    (a, b) => TOTM_SLOT_ORDER.indexOf(a.pitch_slot) - TOTM_SLOT_ORDER.indexOf(b.pitch_slot)
  );
}

function totmMembersForPitch(rows) {
  return sortTotmRows(rows).map((p) => ({
    ...p,
    club_short_name: p.club_short_name || p.club_short,
    club_name: p.club_name || p.club_short_name || p.club_short,
  }));
}

function renderTotmStatsTable(rows) {
  const members = totmMembersForPitch(rows);
  if (!members.length) return "";
  return `
    <table class="gpsl-sport-totm-table">
      <thead>
        <tr>
          <th>Pos</th>
          <th>Player</th>
          <th>Club</th>
          <th>Apps</th>
          <th>G</th>
          <th>A</th>
          <th>Avg</th>
        </tr>
      </thead>
      <tbody>
        ${members
          .map((p) => {
            const badge = clubBadgeUrl(p.club_short_name || p.club_short);
            return `<tr>
              <td>${escapeHtml(p.slot_label || p.pitch_slot || "")}</td>
              <td>${escapeHtml(p.player_name || "—")}</td>
              <td class="gpsl-sport-totm-table-club">
                ${badge ? imgTag(badge, "gpsl-sport-totm-badge", "") : ""}
                ${escapeHtml(p.club_name || p.club_short_name || "")}
              </td>
              <td>${escapeHtml(String(p.appearances ?? 0))}</td>
              <td>${escapeHtml(String(p.goals ?? 0))}</td>
              <td>${escapeHtml(String(p.assists ?? 0))}</td>
              <td>${p.avg_rating != null ? escapeHtml(Number(p.avg_rating).toFixed(2)) : "—"}</td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>`;
}

function renderTotmSection(title, rows) {
  const members = totmMembersForPitch(rows);
  if (!members.length) {
    return `<section class="gpsl-sport-totm-block">
      <h3 class="gpsl-sport-subsection-title">${escapeHtml(title)}</h3>
      <p class="gpsl-sport-empty-note">No Team of the Month lineup for this division yet.</p>
    </section>`;
  }

  const formationId =
    members.find((m) => m.formation_id)?.formation_id || DEFAULT_FORMATION_ID;

  return `
    <section class="gpsl-sport-totm-block">
      <h3 class="gpsl-sport-subsection-title">${escapeHtml(title)}</h3>
      <div class="gpsl-sport-totm-pitch">
        ${renderFormationPitchHtml({
          formationId,
          members,
          tableHtml: renderTotmStatsTable(members),
        })}
      </div>
    </section>`;
}

function renderScorerRow(scorer) {
  const cardHtml = scorer.player_id
    ? playerThumbHtml(scorer.player_id, "gpsl-sport-scorer-player")
    : "";
  const badge = clubBadgeUrl(scorer.club_short);
  const goals = Number(scorer.goals ?? 0);
  const rank = Number(scorer.rank ?? 0) || "—";
  const goalLabel = goals === 1 ? "goal" : "goals";
  const gpg = Number(scorer.goals_per_game);
  const apps = Number(scorer.appearances);
  const gpgBit =
    Number.isFinite(gpg) && gpg > 0
      ? ` · ${gpg.toFixed(2)}/game`
      : Number.isFinite(apps) && apps > 0
        ? ` · ${apps} apps`
        : "";
  return `
    <li class="gpsl-sport-scorer-row">
      <span class="gpsl-sport-scorer-rank">${escapeHtml(String(rank))}</span>
      ${cardHtml ? `<div class="gpsl-sport-scorer-card">${cardHtml}</div>` : ""}
      <div class="gpsl-sport-scorer-info">
        <span class="gpsl-sport-scorer-name">${escapeHtml(scorer.player_name || "—")}</span>
        <span class="gpsl-sport-scorer-club">
          ${badge ? imgTag(badge, "gpsl-sport-scorer-badge", "") : ""}
          ${escapeHtml(scorer.club_name || scorer.club_short || "")}
          ${scorer.owner ? ` · ${escapeHtml(scorer.owner)}` : ""}
          ${gpgBit ? `<span class="gpsl-sport-scorer-gpg">${escapeHtml(gpgBit)}</span>` : ""}
        </span>
      </div>
      <span class="gpsl-sport-scorer-goals" title="${goals} ${goalLabel} (season to date)">
        <b>${escapeHtml(String(goals))}</b>
        <span class="gpsl-sport-scorer-goals-unit">${goalLabel}</span>
      </span>
    </li>`;
}

/**
 * Top 10 by goals, then goals-per-game. Prefer server rank when present.
 */
function rankTopScorers(rows, maxPlaces = 10) {
  const sorted = (Array.isArray(rows) ? rows : [])
    .slice()
    .sort((a, b) => {
      const g = Number(b.goals || 0) - Number(a.goals || 0);
      if (g) return g;
      const gpg = Number(b.goals_per_game || 0) - Number(a.goals_per_game || 0);
      if (gpg) return gpg;
      const as = Number(b.assists || 0) - Number(a.assists || 0);
      if (as) return as;
      return String(a.player_name || "").localeCompare(String(b.player_name || ""));
    });

  const out = [];
  for (let i = 0; i < sorted.length && out.length < maxPlaces; i++) {
    const s = sorted[i];
    const g = Number(s.goals || 0);
    if (!Number.isFinite(g) || g <= 0) continue;
    out.push({
      ...s,
      rank: s.rank != null ? Number(s.rank) : out.length + 1,
      goals: g,
    });
  }
  return out;
}

function renderTopScorersSection(topScorers) {
  const data = topScorers && typeof topScorers === "object" ? topScorers : {};
  const blocks = DIVISION_ORDER.filter((k) => Array.isArray(data[k]) && data[k].length)
    .map((key) => {
      const rows = rankTopScorers(data[key], 10);
      if (!rows.length) return "";
      return `
        <div class="gpsl-sport-scorers-division">
          <h3 class="gpsl-sport-subsection-title">${escapeHtml(divisionLabel(key))} golden boot</h3>
          <ol class="gpsl-sport-scorer-list">
            ${rows.map((s) => renderScorerRow(s)).join("")}
          </ol>
        </div>`;
    })
    .filter(Boolean)
    .join("");

  if (!blocks) return "";
  return `<section class="gpsl-sport-scorers-block">
    <h2 class="gpsl-sport-section-title">Golden boot (season to date)</h2>
    <p class="gpsl-sport-scorers-note">Top 10 by league goals through this GPSL month. Equal goals are separated by average goals per game.</p>
    <div class="gpsl-sport-scorers-grid">${blocks}</div>
  </section>`;
}

function renderStandingsTable(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return "";
  return `
    <div class="gpsl-sport-table-wrap">
      <table class="gpsl-sport-league-table">
        <thead>
          <tr>
            <th class="gpsl-sport-league-pos">#</th>
            <th class="gpsl-sport-league-club">Club</th>
            <th>P</th>
            <th>W</th>
            <th>D</th>
            <th>L</th>
            <th>GF</th>
            <th>GA</th>
            <th>GD</th>
            <th>Pts</th>
            <th class="gpsl-sport-league-form">Form</th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map((r) => {
              const badge = clubBadgeUrl(r.club_short);
              const gd = Number(r.gd ?? 0);
              const gdText = gd > 0 ? `+${gd}` : String(gd);
              return `<tr>
                <td class="gpsl-sport-league-pos">${escapeHtml(String(r.position ?? ""))}</td>
                <td class="gpsl-sport-league-club">
                  ${badge ? imgTag(badge, "gpsl-sport-standings-badge", "") : ""}
                  <span>
                    <strong>${escapeHtml(r.club_name || r.club_short || "—")}</strong>
                    ${r.owner ? `<em>${escapeHtml(r.owner)}</em>` : ""}
                  </span>
                </td>
                <td>${escapeHtml(String(r.mp ?? 0))}</td>
                <td>${escapeHtml(String(r.w ?? 0))}</td>
                <td>${escapeHtml(String(r.d ?? 0))}</td>
                <td>${escapeHtml(String(r.l ?? 0))}</td>
                <td>${escapeHtml(String(r.gf ?? 0))}</td>
                <td>${escapeHtml(String(r.ga ?? 0))}</td>
                <td>${escapeHtml(gdText)}</td>
                <td class="gpsl-sport-league-pts">${escapeHtml(String(r.pts ?? 0))}</td>
                <td class="gpsl-sport-league-form">${escapeHtml(r.form || "—")}</td>
              </tr>`;
            })
            .join("")}
        </tbody>
      </table>
    </div>`;
}

function renderStandingsHighlights(highlights, monthLabel) {
  const h = highlights && typeof highlights === "object" ? highlights : {};
  const blurbs = ["climber", "best_home", "best_away", "most_goals", "best_defence"]
    .map((key) => h[key]?.blurb)
    .filter(Boolean);
  if (!blurbs.length) return "";
  return `
    <div class="gpsl-sport-standings-notes">
      <h4>${escapeHtml(monthLabel ? `${monthLabel} desk notes` : "Desk notes")}</h4>
      ${blurbs.map((b) => `<p>${escapeHtml(b)}</p>`).join("")}
    </div>`;
}

function renderStandingsDivision(div) {
  if (!div) return "";
  const tableRows = Array.isArray(div.table) ? div.table : [];
  const monthLabel = div.as_of_month_label || "";

  if (tableRows.length) {
    return `
      <article class="gpsl-sport-standings-division gpsl-sport-standings-division-full">
        <h3 class="gpsl-sport-subsection-title">${escapeHtml(div.division_label || "Division")}</h3>
        ${monthLabel ? `<p class="gpsl-sport-standings-asof">Table through ${escapeHtml(monthLabel)}</p>` : ""}
        ${renderStandingsTable(tableRows)}
        ${renderStandingsHighlights(div.highlights, monthLabel)}
      </article>`;
  }

  // Legacy fallback (leader / chasers only)
  const leader = div.leader || {};
  const chasers = Array.isArray(div.chasers) ? div.chasers : [];
  const flying = Array.isArray(div.flying) ? div.flying : [];
  const leaderBadge = clubBadgeUrl(leader.club_short);
  const chaserHtml = chasers
    .map(
      (c) => `
      <li>
        ${clubBadgeUrl(c.club_short) ? imgTag(clubBadgeUrl(c.club_short), "gpsl-sport-standings-badge", "") : ""}
        <span><strong>${escapeHtml(c.club_name || c.club_short || "")}</strong>
        ${c.owner ? ` (${escapeHtml(c.owner)})` : ""} — ${escapeHtml(String(c.pts ?? 0))} pts
        ${c.pts_behind != null && c.pts_behind > 0 ? `, ${escapeHtml(String(c.pts_behind))} behind` : ""}</span>
      </li>`
    )
    .join("");
  const flyingHtml = flying
    .map(
      (f) => `
      <li>
        ${clubBadgeUrl(f.club_short) ? imgTag(clubBadgeUrl(f.club_short), "gpsl-sport-standings-badge", "") : ""}
        <span>${escapeHtml(f.club_name || f.club_short || "")}
        ${f.owner ? ` · ${escapeHtml(f.owner)}` : ""}
        ${f.form ? ` · form ${escapeHtml(f.form)}` : ""}</span>
      </li>`
    )
    .join("");

  return `
    <article class="gpsl-sport-standings-division">
      <h3 class="gpsl-sport-subsection-title">${escapeHtml(div.division_label || "Division")}</h3>
      <div class="gpsl-sport-standings-leader">
        ${leaderBadge ? imgTag(leaderBadge, "gpsl-sport-standings-leader-badge", "") : ""}
        <div>
          <div class="gpsl-sport-standings-leader-name">${escapeHtml(leader.club_name || leader.club_short || "—")}</div>
          ${leader.owner ? `<div class="gpsl-sport-standings-owner">${escapeHtml(leader.owner)}</div>` : ""}
          <div class="gpsl-sport-standings-pts">${escapeHtml(String(leader.pts ?? 0))} pts · P${escapeHtml(String(leader.position ?? 1))}</div>
        </div>
      </div>
      ${chaserHtml ? `<div class="gpsl-sport-standings-chasers"><h4>Chasing the lead</h4><ul>${chaserHtml}</ul></div>` : ""}
      ${flyingHtml ? `<div class="gpsl-sport-standings-flying"><h4>Flying high</h4><ul>${flyingHtml}</ul></div>` : ""}
    </article>`;
}

function renderStandingsSection(standings) {
  const data = standings && typeof standings === "object" ? standings : {};
  const blocks = DIVISION_ORDER.map((k) => data[k]).filter(Boolean);
  if (!blocks.length) return "";

  return `
    <section class="gpsl-sport-standings-block">
      <h2 class="gpsl-sport-section-title">Division standings</h2>
      <p class="gpsl-sport-scorers-note">Full league tables as of this GPSL month, plus the month's climbers, form stories and scoring trends.</p>
      <div class="gpsl-sport-standings-grid gpsl-sport-standings-grid-full">${blocks.map((d) => renderStandingsDivision(d)).join("")}</div>
    </section>`;
}

function renderStandingsSnapshotTeasers(snapshot, editionSeed = "") {
  const data = snapshot && typeof snapshot === "object" ? snapshot : {};
  const items = DIVISION_ORDER.map((key) => {
    const div = data[key];
    if (!div?.leader?.club_short) return null;
    const l = div.leader;
    return {
      kicker: div.division_label || divisionLabel(key),
      headline: `${l.club_name || l.club_short} lead on ${l.pts ?? 0} pts`,
      body: buildStandingsLeaderTeaser(div, key, editionSeed),
      club_short: l.club_short,
      story_kind: "standings_leader",
    };
  }).filter(Boolean);

  return renderStorySection("At the top of the tables", items, { compact: true, columns: 1 });
}

function renderStatsPage(editionLabel, statsPage) {
  const lead = statsPage.lead || {};
  const leadBlock = lead.headline || lead.body
    ? `<article class="gpsl-sport-lead-block gpsl-sport-lead-block-compact">
        <h1 class="gpsl-sport-headline">${escapeHtml(lead.headline || statsPage.page_title || "Stats special")}</h1>
        ${formatParagraphs(lead.body, true)}
      </article>`
    : "";

  return `
    <div class="gpsl-sport-page gpsl-sport-page-stats">
      ${renderMasthead(editionLabel, editionLabel, escapeHtml(statsPage.page_title || "Stats special"))}
      ${leadBlock}
      ${renderTotmSection("Super League Team of the Month", statsPage.totm_super)}
      ${renderTotmSection("Championship Team of the Month", statsPage.totm_championship)}
      ${renderTopScorersSection(statsPage.top_scorers)}
      ${renderStandingsSection(statsPage.standings)}
      <footer class="gpsl-sport-footer">GPSL Sport · Confirmed league stats · Player cards pesdb.net</footer>
    </div>`;
}

function formatMotmBody(text, dropcap = false) {
  return String(text || "")
    .split(/\n\n+/)
    .map((raw, i) => {
      const trimmed = raw.trim();
      if (/^[A-Z][A-Z0-9 &'/\-]{2,40}$/.test(trimmed)) {
        return `<h2 class="gpsl-sport-motm-section">${escapeHtml(trimmed)}</h2>`;
      }
      const dc = dropcap && i === 0 ? " gpsl-sport-dropcap" : "";
      return `<p class="gpsl-sport-body${dc}">${escapeHtml(raw).replace(/\n/g, "<br>")}</p>`;
    })
    .join("");
}

function renderMatchPage(editionLabel, matchPage) {
  const lead = matchPage.lead || {};
  const fixture = matchPage.fixture || {};
  const clubShort = lead.club_short || fixture.home_club;
  const hero = {
    kind: "stadium",
    club_short: clubShort,
    caption: lead.headline || matchPage.page_title || "Match of the Month",
  };

  const scoreboard = fixture.home_name
    ? `<div class="gpsl-sport-match-scoreboard">
        <div class="gpsl-sport-match-team">
          ${clubBadgeUrl(fixture.home_club) ? imgTag(clubBadgeUrl(fixture.home_club), "gpsl-sport-match-badge", "") : ""}
          <span class="gpsl-sport-match-team-name">${escapeHtml(fixture.home_name)}</span>
          ${fixture.home_owner ? `<span class="gpsl-sport-match-owner">${escapeHtml(fixture.home_owner)}</span>` : ""}
        </div>
        <div class="gpsl-sport-match-score">${escapeHtml(String(fixture.home_goals ?? 0))} – ${escapeHtml(String(fixture.away_goals ?? 0))}</div>
        <div class="gpsl-sport-match-team">
          ${clubBadgeUrl(fixture.away_club) ? imgTag(clubBadgeUrl(fixture.away_club), "gpsl-sport-match-badge", "") : ""}
          <span class="gpsl-sport-match-team-name">${escapeHtml(fixture.away_name || "")}</span>
          ${fixture.away_owner ? `<span class="gpsl-sport-match-owner">${escapeHtml(fixture.away_owner)}</span>` : ""}
        </div>
      </div>`
    : "";

  const tableSnap =
    fixture.home_table || fixture.away_table
      ? `<div class="gpsl-sport-match-table">
          <p class="gpsl-sport-match-table-title">League snapshot</p>
          ${fixture.home_table ? `<p><strong>${escapeHtml(fixture.home_name || "Home")}</strong> — ${escapeHtml(String(fixture.home_table.position))}th · ${escapeHtml(String(fixture.home_table.pts))} pts · GD ${escapeHtml(String(fixture.home_table.gd ?? 0))}${fixture.home_table.form ? ` · form ${escapeHtml(fixture.home_table.form)}` : ""}</p>` : ""}
          ${fixture.away_table ? `<p><strong>${escapeHtml(fixture.away_name || "Away")}</strong> — ${escapeHtml(String(fixture.away_table.position))}th · ${escapeHtml(String(fixture.away_table.pts))} pts · GD ${escapeHtml(String(fixture.away_table.gd ?? 0))}${fixture.away_table.form ? ` · form ${escapeHtml(fixture.away_table.form)}` : ""}</p>` : ""}
        </div>`
      : "";

  const scorers =
    fixture.scorers_home ||
    fixture.scorers_away ||
    fixture.assists_home ||
    fixture.assists_away ||
    fixture.clean_sheet_home ||
    fixture.clean_sheet_away
      ? `<div class="gpsl-sport-match-scorers">
        ${fixture.scorers_home && fixture.scorers_home !== "—" ? `<p><strong>${escapeHtml(fixture.home_name || "Home")} goals:</strong> ${escapeHtml(fixture.scorers_home)}</p>` : ""}
        ${fixture.assists_home ? `<p><strong>${escapeHtml(fixture.home_name || "Home")} assists:</strong> ${escapeHtml(fixture.assists_home)}</p>` : ""}
        ${fixture.scorers_away && fixture.scorers_away !== "—" ? `<p><strong>${escapeHtml(fixture.away_name || "Away")} goals:</strong> ${escapeHtml(fixture.scorers_away)}</p>` : ""}
        ${fixture.assists_away ? `<p><strong>${escapeHtml(fixture.away_name || "Away")} assists:</strong> ${escapeHtml(fixture.assists_away)}</p>` : ""}
        ${fixture.clean_sheet_home ? `<p><strong>Clean sheet:</strong> ${escapeHtml(fixture.home_name || "Home")}</p>` : ""}
        ${fixture.clean_sheet_away ? `<p><strong>Clean sheet:</strong> ${escapeHtml(fixture.away_name || "Away")}</p>` : ""}
      </div>`
      : "";

  return `
    <div class="gpsl-sport-page gpsl-sport-page-match">
      ${renderMasthead(editionLabel, editionLabel, escapeHtml(matchPage.page_title || "Match of the Month"))}
      <div class="gpsl-sport-front-grid gpsl-sport-front-grid-back">
        <article class="gpsl-sport-lead-block">
          ${renderHeroBlock(hero)}
          <h1 class="gpsl-sport-headline">${escapeHtml(lead.headline || matchPage.page_title || "Match of the Month")}</h1>
          ${lead.byline ? renderByline(lead.byline) : ""}
          ${scoreboard}
          ${tableSnap}
          ${formatMotmBody(lead.body, true)}
          ${lead.pull_quote ? renderPullQuote(lead.pull_quote) : ""}
          ${scorers}
        </article>
      </div>
      <footer class="gpsl-sport-footer">GPSL Sport · Match of the Month · Stadium photos official GPSL assets</footer>
    </div>`;
}

function renderStoryCard(story, { compact = false } = {}) {
  const clubShort = story.club_short || story.club_short_name || story.buyer_club_short;
  const playerId = storyPlayerId(story);
  const isManager = story.story_kind === "manager_signing" || story.manager_id;
  const isClubNews = story.story_kind === "club_news";
  const badge = clubBadgeUrl(clubShort);
  const stadium = !playerId && clubShort && !isManager ? stadiumImageUrl(clubShort) : null;
  const natterImage = story.image_url || null;
  const pageLink = String(story.page_link || "").trim();

  let media = "";
  if (playerId) {
    media = `<div class="gpsl-sport-story-media">${playerThumbHtml(playerId, "gpsl-sport-story-player")}</div>`;
  } else if (stadium && !compact) {
    media = `<div class="gpsl-sport-story-media gpsl-sport-story-media-stadium" style="--story-bg:url('${escapeAttr(stadium)}')"></div>`;
  } else if (badge) {
    media = `<div class="gpsl-sport-story-media gpsl-sport-story-media-badge">${imgTag(badge, "gpsl-sport-story-badge", "")}</div>`;
  }

  const attached =
    isClubNews && natterImage
      ? `<img class="gpsl-sport-club-news-image" src="${escapeAttr(natterImage)}" alt="" loading="lazy">`
      : "";

  const linkAttrs = pageLink
    ? ` href="#" data-sport-page="${escapeAttr(pageLink)}" role="button"`
    : "";
  const Tag = pageLink ? "a" : "article";

  return `
    <${Tag} class="gpsl-sport-story${compact ? " gpsl-sport-story-compact" : ""}${
      pageLink ? " gpsl-sport-story-link" : ""
    }"${linkAttrs}>
      <div class="gpsl-sport-story-inner">
        ${media}
        <div class="gpsl-sport-story-text">
          ${story.kicker ? `<div class="gpsl-sport-kicker">${escapeHtml(story.kicker)}</div>` : ""}
          <h3>${escapeHtml(story.headline)}</h3>
          ${story.byline ? renderByline(story.byline) : ""}
          <div class="gpsl-sport-body">${
            isClubNews ? formatNatterBody(story.body, { breaks: true }) : formatParagraphs(story.body)
          }</div>
          ${attached}
          ${story.pull_quote ? renderPullQuote(story.pull_quote) : ""}
        </div>
      </div>
    </${Tag}>`;
}

function pickPageTopStory(page, fallbackStories, leadOnFront) {
  const stories = Array.isArray(page?.stories) ? page.stories : [];
  if (leadOnFront) {
    return stories[0] || fallbackStories?.[1] || null;
  }
  if (page?.lead?.headline) return page.lead;
  return stories[0] || fallbackStories?.[0] || null;
}

function isLegacyInseasonEdition(edition) {
  const front = edition?.front_page || {};
  const stories = Array.isArray(front.stories) ? front.stories : [];
  const legacyStory = stories.some((s) =>
    String(s.body || "").includes("Full-time in") && String(s.body || "").includes("matchday")
  );
  const rich = edition?.detail?.inseason_rich === true;
  const month = String(edition?.gpsl_month || front.gpsl_month || "").toLowerCase();
  const inseason = month && !["may", "june", "july"].includes(month);
  return inseason && !rich && (legacyStory || !edition?.stats_page?.enabled);
}

function renderLegacyUpgradeNotice(edition, refreshError) {
  if (!isLegacyInseasonEdition(edition) && !refreshError) return "";
  const msg = refreshError
    ? `Rich edition rebuild failed: ${refreshError}`
    : "This month was generated with the old GPSL Sport template. An admin must run the rich-edition SQL patch and rebuild August.";
  return `<div class="gpsl-sport-upgrade-notice" role="status">${escapeHtml(msg)}</div>`;
}

function editionSportPages(edition, front = null) {
  const fp = front || edition?.front_page || {};
  const statsPage = edition?.stats_page || edition?.detail?.stats_page || {};
  const matchPage = edition?.match_page || edition?.detail?.match_page || {};
  const internationalsPage =
    edition?.internationals_page || edition?.detail?.internationals_page || {};
  const friendliesPage = edition?.friendlies_page || edition?.detail?.friendlies_page || {};
  const statsEnabled =
    statsPage.enabled === true ||
    (edition?.detail?.inseason_rich && Object.keys(statsPage).length > 1) ||
    Boolean(fp.standings_snapshot && Object.keys(fp.standings_snapshot).length);
  const matchEnabled =
    matchPage.enabled === true ||
    Boolean(matchPage.lead?.headline || matchPage.fixture?.home_name);
  const internationalsEnabled =
    internationalsPage.enabled === true ||
    Boolean(internationalsPage.lead?.headline) ||
    (Array.isArray(internationalsPage.results) && internationalsPage.results.length > 0);
  const friendliesEnabled =
    friendliesPage.enabled === true ||
    Boolean(friendliesPage.lead?.headline) ||
    (Array.isArray(friendliesPage.results) && friendliesPage.results.length > 0);

  return {
    statsPage,
    matchPage,
    internationalsPage,
    friendliesPage,
    statsEnabled,
    matchEnabled,
    internationalsEnabled,
    friendliesEnabled,
  };
}

function buildFrontRailTeasers(edition, front) {
  const teasers = [];
  const leadKind = String(front.lead_kind || front.hero?.kind || "");
  const managersPage = edition.managers_page || edition.detail?.managers_page || {};
  const ownersPage = edition.owners_page || edition.detail?.owners_page || {};
  const { statsPage, matchPage, statsEnabled, matchEnabled, internationalsEnabled, internationalsPage, friendliesEnabled, friendliesPage } =
    editionSportPages(edition, front);
  const back = edition.back_page || {};
  const managerStories = Array.isArray(front.manager_stories) ? front.manager_stories : [];
  const ownerStories = Array.isArray(front.owner_stories) ? front.owner_stories : [];
  const xferStories = Array.isArray(back.stories) ? back.stories : [];

  if (statsEnabled) {
    const totm = Array.isArray(statsPage.totm_super) ? statsPage.totm_super : [];
    const star = totm.find((p) => p.pitch_slot === "CF") || totm[0];
    const story = statsPage.lead?.headline
      ? {
          headline: statsPage.lead.headline,
          body: statsPage.lead.body,
          player_id: star?.player_id,
          club_short: star?.club_short,
        }
      : null;
    if (story?.headline) {
      teasers.push({ page: "stats", label: "Stats", story });
    }
  }

  if (matchEnabled && matchPage.lead?.headline) {
    teasers.push({
      page: "match",
      label: "Match of the Month",
      story: {
        ...matchPage.lead,
        club_short: matchPage.lead.club_short || matchPage.fixture?.home_club,
      },
    });
  }

  if (internationalsEnabled && internationalsPage.lead?.headline) {
    teasers.push({
      page: "internationals",
      label: "Internationals",
      story: internationalsPage.lead,
    });
  }

  if (friendliesEnabled && friendliesPage.lead?.headline) {
    teasers.push({
      page: "friendlies",
      label: "Friendlies",
      story: friendliesPage.lead,
    });
  }

  if (managersPage.enabled) {
    const story = pickPageTopStory(
      managersPage,
      managerStories,
      leadKind.includes("manager")
    );
    if (story?.headline) {
      teasers.push({ page: "managers", label: "Managers", story });
    }
  }

  if (ownersPage.enabled) {
    const story = pickPageTopStory(
      ownersPage,
      ownerStories,
      leadKind === "owner" || leadKind === "owner_takeover"
    );
    if (story?.headline) {
      teasers.push({ page: "owners", label: "New owners", story });
    }
  }

  if (back.enabled) {
    let story = null;
    if (leadKind === "transfer") {
      story = xferStories[0] || null;
    } else {
      story = back.lead?.headline ? back.lead : xferStories[0] || null;
    }
    if (story?.headline) {
      teasers.push({ page: "back", label: "Transfers", story });
    }
  }

  return teasers;
}

function renderRailTeaser({ page, label, story }) {
  const clubShort = story.club_short || story.club_short_name;
  const playerId = storyPlayerId(story);
  const badge = clubBadgeUrl(clubShort);
  const thumb = playerId
    ? playerThumbHtml(playerId, "gpsl-sport-rail-thumb-player")
    : badge
      ? imgTag(badge, "gpsl-sport-rail-thumb-badge", "")
      : "";
  const leadLine = String(story.body || "").split(/\n/)[0].trim();
  const snippet = (
    story.story_kind === "club_news" ? natterPlainLead(leadLine) : leadLine
  ).slice(0, 90);

  return `
    <a href="#" class="gpsl-sport-rail-teaser" data-sport-page="${escapeAttr(page)}" role="button">
      ${thumb ? `<div class="gpsl-sport-rail-teaser-media">${thumb}</div>` : ""}
      <div class="gpsl-sport-rail-teaser-text">
        <span class="gpsl-sport-rail-teaser-label">${escapeHtml(label)} →</span>
        <span class="gpsl-sport-rail-teaser-headline">${escapeHtml(story.headline)}</span>
        ${snippet ? `<span class="gpsl-sport-rail-teaser-snippet">${escapeHtml(snippet)}…</span>` : ""}
      </div>
    </a>`;
}

function switchSportPage(page) {
  sportActivePage = page || "front";
  document.getElementById("gpslSportTabs")?.querySelectorAll(".gpsl-sport-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.page === sportActivePage);
  });
  renderSportPaper();
}

function renderMasthead(label, editionLabel, pageTitle) {
  const sub = pageTitle || `${escapeHtml(editionLabel)} Edition`;
  return `
    <header class="gpsl-sport-masthead">
      <div class="gpsl-sport-masthead-rule"></div>
      <div class="gpsl-sport-masthead-name">GPSL Sport</div>
      <div class="gpsl-sport-masthead-tagline">The league's paper of record</div>
      <div class="gpsl-sport-masthead-rule"></div>
      <div class="gpsl-sport-masthead-edition">${sub}</div>
    </header>
    <div class="gpsl-sport-dateline">
      <span>${escapeHtml(label || editionLabel || "GPSL")}</span>
      <span class="gpsl-sport-dateline-sep">|</span>
      <span>Free inside the GPSL</span>
    </div>`;
}

function renderFriendliesPage(editionLabel, page) {
  const lead = page.lead || {};
  const highlights = Array.isArray(page.highlights) ? page.highlights : [];
  const results = Array.isArray(page.results) ? page.results : [];
  const sourceLabel = page.source_month_label || page.source_month || "Friendlies";

  const highlightCards = highlights
    .map((r) => {
      const score = escapeHtml(r.score || `${r.home_goals}-${r.away_goals}`);
      return `<article class="gpsl-sport-intl-result">
        <p class="gpsl-sport-intl-scoreline"><strong>${escapeHtml(r.home_name)}</strong>
          <span class="gpsl-sport-intl-score">${score}</span>
          <strong>${escapeHtml(r.away_name)}</strong></p>
        <p class="gpsl-sport-intl-meta">${escapeHtml(String(r.total_goals ?? 0))} goals · margin ${escapeHtml(String(r.margin ?? 0))}</p>
      </article>`;
    })
    .join("");

  const resultRows = results
    .map((r) => {
      const score = escapeHtml(r.score || `${r.home_goals}-${r.away_goals}`);
      const when = r.confirmed_at
        ? new Date(r.confirmed_at).toLocaleString("en-GB", {
            timeZone: "Europe/London",
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "";
      return `<tr>
        <td>${escapeHtml(r.home_name)} <span class="gpsl-sport-intl-tag">${escapeHtml(r.home_club || "")}</span></td>
        <td class="gpsl-sport-intl-score-cell">${score}</td>
        <td>${escapeHtml(r.away_name)} <span class="gpsl-sport-intl-tag">${escapeHtml(r.away_club || "")}</span></td>
        <td class="gpsl-sport-intl-tag">${escapeHtml(when)}</td>
      </tr>`;
    })
    .join("");

  return `
    <div class="gpsl-sport-page gpsl-sport-page-friendlies">
      ${renderMasthead(editionLabel, editionLabel, escapeHtml(page.page_title || "Friendlies"))}
      <p class="gpsl-sport-intl-banner">Pre-season friendlies · ${escapeHtml(sourceLabel)} · ${escapeHtml(String(page.played_count ?? results.length))} confirmed</p>
      <article class="gpsl-sport-lead-block">
        <h1 class="gpsl-sport-headline">${escapeHtml(lead.headline || "Friendlies")}</h1>
        ${lead.subhead ? `<p class="gpsl-sport-subhead">${escapeHtml(lead.subhead)}</p>` : ""}
        ${lead.byline ? renderByline(lead.byline) : ""}
        ${formatParagraphs(lead.body || "", true)}
      </article>
      ${highlightCards ? `<section class="gpsl-sport-intl-section"><h2>High-scoring friendlies</h2><div class="gpsl-sport-intl-shock-grid">${highlightCards}</div></section>` : ""}
      ${resultRows ? `<section class="gpsl-sport-intl-section"><h2>All confirmed friendlies</h2>
        <div class="gpsl-sport-table-wrap">
          <table class="gpsl-sport-league-table gpsl-sport-intl-results">
            <thead><tr><th>Home</th><th>Score</th><th>Away</th><th>Confirmed</th></tr></thead>
            <tbody>${resultRows}</tbody>
          </table>
        </div>
      </section>` : ""}
      <footer class="gpsl-sport-footer">GPSL Sport · Friendlies desk · Discord dual-confirm · ${escapeHtml(sourceLabel)}</footer>
    </div>`;
}

function renderInternationalsPage(editionLabel, page) {
  const lead = page.lead || {};
  const shocks = Array.isArray(page.shocks) ? page.shocks : [];
  const results = Array.isArray(page.results) ? page.results : [];
  const groups = Array.isArray(page.groups) ? page.groups : [];
  const feats = Array.isArray(page.brilliant_performances) ? page.brilliant_performances : [];
  const sourceLabel = page.source_month_label || page.source_month || "Internationals";

  const scorelineHtml = (r) => {
    const home = nationDisplayName(r, "home");
    const away = nationDisplayName(r, "away");
    const score = escapeHtml(r.score || `${r.home_goals}-${r.away_goals}`);
    return `${nationFlagHtml(r, "home")}<strong class="gpsl-sport-intl-nation">${escapeHtml(home)}</strong>
      <span class="gpsl-sport-intl-score">${score}</span>
      <strong class="gpsl-sport-intl-nation">${escapeHtml(away)}</strong>${nationFlagHtml(r, "away")}`;
  };

  const shockCards = shocks
    .map((r) => {
      const groupBit = r.group_code ? ` · Group ${escapeHtml(r.group_code)}` : "";
      const koBit = r.knockout_stage ? ` · ${escapeHtml(r.knockout_stage)}` : "";
      return `<article class="gpsl-sport-intl-result">
        <p class="gpsl-sport-intl-scoreline">${scorelineHtml(r)}</p>
        <p class="gpsl-sport-intl-meta">${escapeHtml(r.phase || "")}${groupBit}${koBit}</p>
      </article>`;
    })
    .join("");

  const resultRows = results
    .map((r) => {
      const home = nationDisplayName(r, "home");
      const away = nationDisplayName(r, "away");
      const score = escapeHtml(r.score || `${r.home_goals}-${r.away_goals}`);
      const tag = r.group_code
        ? `Grp ${escapeHtml(r.group_code)}`
        : r.knockout_stage
          ? escapeHtml(r.knockout_stage)
          : escapeHtml(r.phase || "");
      return `<tr>
        <td class="gpsl-sport-intl-nation-cell">${nationFlagHtml(r, "home")} ${escapeHtml(home)}</td>
        <td class="gpsl-sport-intl-score-cell">${score}</td>
        <td class="gpsl-sport-intl-nation-cell">${nationFlagHtml(r, "away")} ${escapeHtml(away)}</td>
        <td class="gpsl-sport-intl-tag">${tag}</td>
      </tr>`;
    })
    .join("");

  const groupBlocks = groups
    .map((g) => {
      const rows = Array.isArray(g.table) ? g.table : [];
      const body = rows
        .map((n, i) => {
          const name =
            n.nation_name && !/^[A-Za-z]{2,3}$/.test(String(n.nation_name).trim())
              ? n.nation_name
              : n.nation_name || n.nation_code || "Unknown";
          return `<tr>
          <td class="gpsl-sport-league-pos">${i + 1}</td>
          <td class="gpsl-sport-league-club gpsl-sport-intl-nation-cell">${nationFlagHtml(n)} ${escapeHtml(name)}</td>
          <td>${escapeHtml(String(n.played ?? 0))}</td>
          <td>${escapeHtml(String(n.won ?? 0))}</td>
          <td>${escapeHtml(String(n.drawn ?? 0))}</td>
          <td>${escapeHtml(String(n.lost ?? 0))}</td>
          <td>${escapeHtml(String(n.gf ?? 0))}</td>
          <td>${escapeHtml(String(n.ga ?? 0))}</td>
          <td>${escapeHtml(String(n.gd ?? 0))}</td>
          <td class="gpsl-sport-league-pts">${escapeHtml(String(n.pts ?? 0))}</td>
        </tr>`;
        })
        .join("");
      return `<div class="gpsl-sport-intl-group">
        <h3>Group ${escapeHtml(g.group_code || "?")} <span class="gpsl-sport-intl-phase">${escapeHtml(g.phase || "")}</span></h3>
        <div class="gpsl-sport-table-wrap">
          <table class="gpsl-sport-league-table gpsl-sport-intl-table">
            <thead><tr><th>#</th><th>Nation</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th></tr></thead>
            <tbody>${body || `<tr><td colspan="10">No standings yet</td></tr>`}</tbody>
          </table>
        </div>
      </div>`;
    })
    .join("");

  const featCards = feats
    .map((f) => {
      const bits = [];
      if (Number(f.goals) > 0) bits.push(`${f.goals} goal${Number(f.goals) === 1 ? "" : "s"}`);
      if (Number(f.assists) > 0) bits.push(`${f.assists} assist${Number(f.assists) === 1 ? "" : "s"}`);
      if (f.potm) bits.push("POTM");
      if (f.best_rating) bits.push(`best rating ${f.best_rating}`);
      const pid = storyPlayerId(f);
      const thumb = pid
        ? `<div class="gpsl-sport-intl-feat-media">${playerThumbHtml(pid, "gpsl-sport-story-player")}</div>`
        : "";
      return `<article class="gpsl-sport-intl-feat">
        ${thumb}
        <div>
          <p class="gpsl-sport-intl-feat-name">${escapeHtml(f.player_name || "Unknown")}</p>
          <p class="gpsl-sport-intl-feat-bits">${escapeHtml(bits.join(" · ") || "Standout shift")}</p>
        </div>
      </article>`;
    })
    .join("");

  // Clean lead headlines that baked in ISO codes as "flags"
  const leadHeadline = String(lead.headline || "Internationals")
    .replace(/\bWORLD STAGE:\s*[A-Za-z]{2,3}\s+/g, "WORLD STAGE: ")
    .replace(/^[A-Za-z]{2,3}\s+(?=[A-Z])/, "")
    .replace(/\s+[A-Za-z]{2,3}\s*(?=—|–|-)/g, " ")
    .replace(/\s+[A-Za-z]{2,3}\s*$/g, (m, _o, s) => {
      return /\bWORLD STAGE/.test(s) ? "" : m;
    });

  const leadScoreline =
    lead.home_nation || lead.home_name
      ? `<p class="gpsl-sport-intl-scoreline gpsl-sport-intl-lead-scoreline">${scorelineHtml({
          ...lead,
          home_goals: lead.home_goals,
          away_goals: lead.away_goals,
          score: lead.score,
        })}</p>`
      : "";

  return `
    <div class="gpsl-sport-page gpsl-sport-page-internationals">
      ${renderMasthead(editionLabel, editionLabel, escapeHtml(page.page_title || "Internationals"))}
      <p class="gpsl-sport-intl-banner">World stage pullout · ${escapeHtml(sourceLabel)} window · ${escapeHtml(String(page.played_count ?? results.length))} played</p>
      <article class="gpsl-sport-lead-block">
        <h1 class="gpsl-sport-headline">${escapeHtml(leadHeadline)}</h1>
        ${lead.subhead ? `<p class="gpsl-sport-subhead">${escapeHtml(lead.subhead)}</p>` : ""}
        ${lead.byline ? renderByline(lead.byline) : ""}
        ${leadScoreline}
        ${formatParagraphs(lead.body || "", true)}
      </article>
      ${shockCards ? `<section class="gpsl-sport-intl-section"><h2>Shocks &amp; scorelines</h2><div class="gpsl-sport-intl-shock-grid">${shockCards}</div></section>` : ""}
      ${featCards ? `<section class="gpsl-sport-intl-section"><h2>Brilliant performances</h2><div class="gpsl-sport-intl-feat-grid">${featCards}</div></section>` : ""}
      ${groupBlocks ? `<section class="gpsl-sport-intl-section"><h2>How the nations stand</h2><div class="gpsl-sport-intl-groups">${groupBlocks}</div></section>` : ""}
      ${resultRows ? `<section class="gpsl-sport-intl-section"><h2>Full results</h2>
        <div class="gpsl-sport-table-wrap">
          <table class="gpsl-sport-league-table gpsl-sport-intl-results">
            <thead><tr><th>Home</th><th>Score</th><th>Away</th><th></th></tr></thead>
            <tbody>${resultRows}</tbody>
          </table>
        </div>
      </section>` : ""}
      <footer class="gpsl-sport-footer">GPSL Sport · Internationals desk · ${escapeHtml(sourceLabel)}</footer>
    </div>`;
}

function renderInteriorPage(editionLabel, page, { defaultTitle = "GPSL Sport" } = {}) {
  const lead = page.lead || {};
  const stories = Array.isArray(page.stories) ? page.stories : [];
  const leadHero =
    lead.manager_slug || lead.story_kind === "manager_signing"
      ? {
          kind: "manager_signing",
          club_short: lead.club_short,
          manager_slug: lead.manager_slug,
          manager_name: lead.manager_name,
          caption: lead.headline || page.page_title,
        }
      : lead.story_kind === "owner_takeover"
        ? {
            kind: "owner_takeover",
            club_short: lead.club_short,
            owner_tag: lead.owner_tag,
            caption: lead.headline || page.page_title,
          }
        : lead.player_id
          ? {
              kind: "transfer",
              club_short: lead.buyer_club_short || lead.club_short,
              player_id: String(lead.player_id),
              caption: page.page_title,
            }
          : { kind: "generic", caption: page.page_title };

  const leadBlock =
    lead.headline || lead.body
      ? `<article class="gpsl-sport-lead-block">
          ${renderHeroBlock(leadHero)}
          <h1 class="gpsl-sport-headline">${escapeHtml(lead.headline || page.page_title || defaultTitle)}</h1>
          ${lead.byline ? renderByline(lead.byline) : ""}
          ${formatParagraphs(lead.body, true)}
          ${lead.pull_quote ? renderPullQuote(lead.pull_quote) : ""}
        </article>`
      : "";

  return `
    <div class="gpsl-sport-page gpsl-sport-page-interior">
      ${renderMasthead(editionLabel, editionLabel, escapeHtml(page.page_title || defaultTitle))}
      ${leadBlock ? `<div class="gpsl-sport-front-grid gpsl-sport-front-grid-back">${leadBlock}</div>` : ""}
      ${stories.length ? renderStorySection(page.page_title || defaultTitle, stories, { compact: false, columns: 1 }) : ""}
      <footer class="gpsl-sport-footer">GPSL Sport · Official GPSL assets · Player cards pesdb.net</footer>
    </div>`;
}

function renderSportPaper() {
  const paper = document.getElementById("gpslSportPaper");
  const edition = window.__gpslSportEdition;
  if (!paper || !edition) return;

  const front = edition.front_page || {};
  const back = edition.back_page || {};
  const backOwners = Array.isArray(back.owner_stories) ? back.owner_stories : [];
  const backStories = Array.isArray(back.stories) ? back.stories : [];
  const hero = resolveHero(front, back, edition);
  const editionLabel = edition.edition_label || front.edition_label || "";

  const managersPage = edition.managers_page || edition.detail?.managers_page || {};
  const ownersPage = edition.owners_page || edition.detail?.owners_page || {};
  const {
    statsPage,
    matchPage,
    internationalsPage,
    friendliesPage,
    statsEnabled,
    matchEnabled,
    internationalsEnabled,
    friendliesEnabled,
  } = editionSportPages(edition, front);

  if (sportActivePage === "stats" && statsEnabled) {
    paper.innerHTML = renderStatsPage(editionLabel, statsPage);
    return;
  }

  if (sportActivePage === "match" && matchEnabled) {
    paper.innerHTML = renderMatchPage(editionLabel, matchPage);
    return;
  }

  if (sportActivePage === "internationals" && internationalsEnabled) {
    paper.innerHTML = renderInternationalsPage(editionLabel, internationalsPage);
    return;
  }

  if (sportActivePage === "friendlies" && friendliesEnabled) {
    paper.innerHTML = renderFriendliesPage(editionLabel, friendliesPage);
    return;
  }

  if (sportActivePage === "managers" && managersPage.enabled) {
    paper.innerHTML = renderInteriorPage(editionLabel, managersPage, {
      defaultTitle: "Manager draft special",
    });
    return;
  }

  if (sportActivePage === "owners" && ownersPage.enabled) {
    paper.innerHTML = renderInteriorPage(editionLabel, ownersPage, {
      defaultTitle: "New owners",
    });
    return;
  }

  if (sportActivePage === "back" && back.enabled) {
    const lead = back.lead || {};
    const leadPlayerId = storyPlayerId(lead);
    const leadHero = {
      kind: "transfer",
      club_short: lead.buyer_club_short || lead.club_short,
      player_id: leadPlayerId,
      caption: "Back page — transfer special",
    };

    paper.innerHTML = `
      <div class="gpsl-sport-page gpsl-sport-page-back">
        ${renderMasthead(editionLabel, editionLabel, escapeHtml(back.page_title || "Transfer special"))}
        <div class="gpsl-sport-front-grid gpsl-sport-front-grid-back">
          <article class="gpsl-sport-lead-block">
            ${renderHeroBlock(leadPlayerId ? leadHero : hero)}
            <h1 class="gpsl-sport-headline">${escapeHtml(lead.headline)}</h1>
            ${lead.byline ? renderByline(lead.byline) : ""}
            ${formatParagraphs(lead.body, true)}
            ${lead.pull_quote ? renderPullQuote(lead.pull_quote) : ""}
          </article>
        </div>
        ${renderStorySection("New owners at the wheel", backOwners, { compact: true })}
        ${renderStorySection("Done deals", backStories, { compact: false })}
        <footer class="gpsl-sport-footer">GPSL Sport · Transfer desk · Player images via pesdb.net</footer>
      </div>`;
    return;
  }

  const railTeasers = buildFrontRailTeasers(edition, front);
  const frontStories = Array.isArray(front.stories) ? front.stories : [];
  const standingsTeasers = renderStandingsSnapshotTeasers(front.standings_snapshot, editionLabel);
  const clubNewsSection = renderClubNewsSection(front.club_news);
  const storiesTitle =
    front.result_mentions_title ||
    (frontStories.some((s) =>
      ["friendly_highlight", "intl_highlight"].includes(String(s.story_kind || ""))
    )
      ? "Pre-season scorelines worth mentioning"
      : "Shock results");

  paper.innerHTML = `
    <div class="gpsl-sport-page gpsl-sport-page-front">
      ${renderLegacyUpgradeNotice(edition, sportRefreshError)}
      ${renderMasthead(editionLabel, editionLabel)}
      <div class="gpsl-sport-front-grid">
        <article class="gpsl-sport-lead-block">
          ${renderHeroBlock(hero)}
          <h1 class="gpsl-sport-headline">${escapeHtml(front.headline)}</h1>
          ${front.subhead ? `<p class="gpsl-sport-subhead">${escapeHtml(front.subhead)}</p>` : ""}
          ${front.byline ? renderByline(front.byline) : ""}
          ${formatParagraphs(front.lead_paragraph, true)}
          ${front.pull_quote ? renderPullQuote(front.pull_quote) : ""}
        </article>
        ${
          railTeasers.length
            ? `<aside class="gpsl-sport-rail">
                <h2 class="gpsl-sport-rail-title">In brief</h2>
                <div class="gpsl-sport-rail-teasers">
                  ${railTeasers.map((t) => renderRailTeaser(t)).join("")}
                </div>
              </aside>`
            : `<aside class="gpsl-sport-rail gpsl-sport-rail-empty">
                <h2 class="gpsl-sport-rail-title">Inside this edition</h2>
                <p class="gpsl-sport-rail-blurb">Use the tabs above for stats, Match of the Month, managers, owners, friendlies and internationals.</p>
              </aside>`
        }
      </div>
      ${renderStorySection(storiesTitle, frontStories, { compact: true, columns: 1 })}
      ${clubNewsSection}
      ${standingsTeasers}
      <footer class="gpsl-sport-footer">GPSL Sport · Stadium photos &amp; club badges official GPSL assets · Player cards pesdb.net</footer>
    </div>`;
}

export function showSportModal() {
  const overlay = document.getElementById("gpslSportModal");
  if (!overlay) return;
  overlay.classList.add("is-open");
  overlay.removeAttribute("hidden");
  document.body.classList.add("gpsl-sport-open");
}

export function hideSportModal() {
  const overlay = document.getElementById("gpslSportModal");
  if (!overlay) return;
  overlay.classList.remove("is-open");
  overlay.setAttribute("hidden", "");
  document.body.classList.remove("gpsl-sport-open");
}

function renderSportArchiveSelect() {
  const wrap = document.getElementById("gpslSportArchiveWrap");
  const select = document.getElementById("gpslSportArchiveSelect");
  if (!wrap || !select) return;

  if (!sportArchive.length) {
    wrap.hidden = true;
    select.innerHTML = "";
    return;
  }

  wrap.hidden = false;
  select.innerHTML = sportArchive
    .map(
      (ed) =>
        `<option value="${escapeHtml(String(ed.id))}"${
          Number(ed.id) === Number(sportEditionId) ? " selected" : ""
        }>${escapeHtml(ed.edition_label || ed.gpsl_month || "Edition")}${
          ed.unread ? " (new)" : ""
        }</option>`
    )
    .join("");
}

function pickLatestArchiveEditionId() {
  if (!sportArchive.length) return null;
  // list is newest-first from SQL
  const id = Number(sportArchive[0]?.id);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function archiveHasEditionId(editionId) {
  const id = Number(editionId);
  if (!Number.isFinite(id) || id <= 0) return false;
  return sportArchive.some((ed) => Number(ed.id) === id);
}

export function ensureSportPitchStyles() {
  const sheets = [
    ["gpsl-matchday-squad-styles", "matchday_squad.css", APP_VERSION],
    ["gpsl-pitch-display-styles", "pitch_display.css", "20261127-totm-rows"],
  ];
  for (const [id, file, version] of sheets) {
    if (document.getElementById(id)) continue;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    try {
      link.href = new URL(`${file}?v=${version}`, import.meta.url).href;
    } catch {
      link.href = `${file}?v=${version}`;
    }
    document.head.appendChild(link);
  }
}

export function ensureSportModal() {
  ensureSportPitchStyles();
  if (document.getElementById("gpslSportModal")) return;

  const overlay = document.createElement("div");
  overlay.id = "gpslSportModal";
  overlay.className = "gpsl-sport-modal";
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="gpsl-sport-dialog" role="dialog" aria-modal="true" aria-labelledby="gpslSportTitle">
      <button type="button" class="gpsl-sport-close" id="gpslSportClose" aria-label="Close newspaper">×</button>
      <div class="gpsl-sport-archive-wrap" id="gpslSportArchiveWrap" hidden>
        <label for="gpslSportArchiveSelect" class="gpsl-sport-archive-label">Edition archive</label>
        <select id="gpslSportArchiveSelect" class="gpsl-sport-archive-select" aria-label="Choose edition"></select>
      </div>
      <div class="gpsl-sport-tabs" id="gpslSportTabs">
        <button type="button" class="gpsl-sport-tab active" data-page="front">Front</button>
        <button type="button" class="gpsl-sport-tab" data-page="stats" id="gpslSportStatsTab" hidden>Stats</button>
        <button type="button" class="gpsl-sport-tab" data-page="match" id="gpslSportMatchTab" hidden>Match of the Month</button>
        <button type="button" class="gpsl-sport-tab" data-page="internationals" id="gpslSportIntlTab" hidden>Internationals</button>
        <button type="button" class="gpsl-sport-tab" data-page="friendlies" id="gpslSportFriendliesTab" hidden>Friendlies</button>
        <button type="button" class="gpsl-sport-tab" data-page="managers" id="gpslSportManagersTab" hidden>Managers</button>
        <button type="button" class="gpsl-sport-tab" data-page="owners" id="gpslSportOwnersTab" hidden>Owners</button>
        <button type="button" class="gpsl-sport-tab" data-page="back" id="gpslSportBackTab" hidden>Transfers</button>
      </div>
      <div class="gpsl-sport-paper" id="gpslSportPaper"></div>
    </div>
  `;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) closeGpslSport();
  });
  document.getElementById("gpslSportClose")?.addEventListener("click", closeGpslSport);
  overlay.querySelectorAll(".gpsl-sport-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchSportPage(btn.dataset.page || "front"));
  });
  document.getElementById("gpslSportPaper")?.addEventListener("click", (e) => {
    const link = e.target.closest("[data-sport-page]");
    if (!link) return;
    e.preventDefault();
    switchSportPage(link.dataset.sportPage);
  });
  document.getElementById("gpslSportArchiveSelect")?.addEventListener("change", async (e) => {
    const nextId = Number(e.target.value);
    if (!nextId || nextId === Number(sportEditionId)) return;

    const paper = document.getElementById("gpslSportPaper");
    if (paper) {
      paper.innerHTML =
        '<div class="gpsl-sport-loading"><span class="gpsl-sport-loading-spinner"></span> Loading edition…</div>';
    }

    const result = await loadSportEdition(nextId, { markRead: true, preserveViewingEdition: true });
    if (!result?.ok) {
      renderSportArchiveSelect();
      if (paper) {
        paper.innerHTML = `<div class="gpsl-sport-loading">Could not load that edition${
          result?.reason ? ` (${escapeHtml(result.reason)})` : ""
        }. Try another month.</div>`;
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && overlay.classList.contains("is-open")) closeGpslSport();
  });
}

async function loadSportArchive(client) {
  if (!client) return;
  try {
    const { data, error } = await client.rpc("gpsl_sport_list_editions");
    if (error) throw error;
    sportArchive = Array.isArray(data?.editions) ? data.editions : [];
  } catch (err) {
    console.warn("GPSL Sport archive:", err);
    sportArchive = [];
  }
}

function readEditionIdFromNavButton() {
  const btn = document.getElementById("gpslSportNavBtn");
  const raw = btn?.dataset?.editionId;
  if (!raw) return null;
  const id = Number(raw);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export async function refreshGpslSportNav(supabase, { preserveViewingEdition = false } = {}) {
  const btn = document.getElementById("gpslSportNavBtn");
  const client = supabase || sportSupabase || window.supabase;
  if (!btn || !client) return;

  try {
    const { data, error } = await client.rpc("gpsl_sport_nav_state");
    if (error) throw error;

    await loadSportArchive(client);

    if (!data?.has_edition) {
      btn.hidden = true;
      btn.removeAttribute("data-edition-id");
      btn.classList.remove("has-unread");
      if (!preserveViewingEdition) sportEditionId = null;
      return;
    }

    btn.hidden = false;
    // Always keep the nav button on a live edition id.
    // Only preserve sportEditionId when browsing archive inside an open paper.
    btn.dataset.editionId = String(data.edition_id);
    if (!preserveViewingEdition) {
      sportEditionId = data.edition_id;
    } else if (!archiveHasEditionId(sportEditionId)) {
      sportEditionId = data.edition_id;
    }

    btn.title = data.headline
      ? `GPSL Sport — ${data.headline}`
      : `GPSL Sport — ${data.edition_label || "Latest"}`;
    btn.classList.toggle("has-unread", !!data.unread);

    let badge = btn.querySelector(".gpsl-sport-nav-badge");
    if (data.unread) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "gpsl-sport-nav-badge";
        badge.textContent = "NEW";
        btn.appendChild(badge);
      }
    } else if (badge) {
      badge.remove();
    }
  } catch (err) {
    console.warn("GPSL Sport nav:", err);
    btn.hidden = true;
    btn.removeAttribute("data-edition-id");
    if (!preserveViewingEdition) sportEditionId = null;
  }
}

function syncSportTabs(edition) {
  const statsTab = document.getElementById("gpslSportStatsTab");
  const matchTab = document.getElementById("gpslSportMatchTab");
  const intlTab = document.getElementById("gpslSportIntlTab");
  const friendliesTab = document.getElementById("gpslSportFriendliesTab");
  const managersTab = document.getElementById("gpslSportManagersTab");
  const ownersTab = document.getElementById("gpslSportOwnersTab");
  const backTab = document.getElementById("gpslSportBackTab");
  const managersPage = edition?.managers_page || edition?.detail?.managers_page || {};
  const ownersPage = edition?.owners_page || edition?.detail?.owners_page || {};
  const { statsEnabled, matchEnabled, internationalsEnabled, friendliesEnabled } =
    editionSportPages(edition);
  const backEnabled = !!edition?.back_page?.enabled;

  if (statsTab) statsTab.hidden = !statsEnabled;
  if (matchTab) matchTab.hidden = !matchEnabled;
  if (intlTab) intlTab.hidden = !internationalsEnabled;
  if (friendliesTab) friendliesTab.hidden = !friendliesEnabled;
  if (managersTab) managersTab.hidden = !managersPage.enabled;
  if (ownersTab) ownersTab.hidden = !ownersPage.enabled;
  if (backTab) backTab.hidden = !backEnabled;

  const pages = ["front"];
  if (statsEnabled) pages.push("stats");
  if (matchEnabled) pages.push("match");
  if (internationalsEnabled) pages.push("internationals");
  if (friendliesEnabled) pages.push("friendlies");
  if (managersPage.enabled) pages.push("managers");
  if (ownersPage.enabled) pages.push("owners");
  if (backEnabled) pages.push("back");
  if (!pages.includes(sportActivePage)) sportActivePage = "front";

  document.getElementById("gpslSportTabs")?.querySelectorAll(".gpsl-sport-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.page === sportActivePage);
  });
}

async function loadSportEdition(editionId, { markRead = false, preserveViewingEdition = false } = {}) {
  const client = sportSupabase || window.supabase;
  if (!client || !editionId) return false;

  sportEditionId = editionId;
  const btn = document.getElementById("gpslSportNavBtn");
  if (btn && !preserveViewingEdition) btn.dataset.editionId = String(editionId);

  const { data, error } = await client.rpc("gpsl_sport_get_edition", {
    p_edition_id: editionId,
  });

  if (error || !data?.ok) {
    const reason =
      error?.message ||
      error?.details ||
      data?.reason ||
      (data ? JSON.stringify(data) : "unknown");
    console.error("GPSL Sport load:", { editionId, reason, error, data });
    return { ok: false, reason: String(reason), notFound: data?.reason === "not_found" };
  }

  if (data.refresh_error) {
    console.warn("GPSL Sport refresh:", data.refresh_error);
  }

  window.__gpslSportEdition = data.edition;
  sportRefreshError = data.refresh_error || null;
  sportActivePage = "front";
  syncSportTabs(data.edition);

  renderSportArchiveSelect();
  renderSportPaper();

  if (markRead) {
    await client.rpc("gpsl_sport_mark_read", { p_edition_id: editionId });
    await refreshGpslSportNav(client, { preserveViewingEdition });
  }

  return { ok: true };
}

export async function openGpslSport(supabase, options = {}) {
  const client = supabase || sportSupabase || window.supabase;
  if (!client) {
    alert("GPSL Sport: not signed in.");
    return;
  }
  sportSupabase = client;

  ensureSportModal();

  const paper = document.getElementById("gpslSportPaper");
  if (paper) {
    paper.innerHTML =
      '<div class="gpsl-sport-loading"><span class="gpsl-sport-loading-spinner"></span> Printing edition…</div>';
  }
  showSportModal();
  renderSportArchiveSelect();

  // Resolve a live edition before load (never trust a stale button id like a deleted #58)
  sportEditionId = null;
  await refreshGpslSportNav(client, { preserveViewingEdition: false });
  const requested = Number(options?.editionId);
  sportEditionId =
    Number.isFinite(requested) && requested > 0
      ? requested
      : readEditionIdFromNavButton() || pickLatestArchiveEditionId();

  if (!sportEditionId) {
    hideSportModal();
    alert("No GPSL Sport edition is available yet. Republish June/July from Admin → GPSL Sport.");
    return;
  }

  renderSportArchiveSelect();

  let result = await loadSportEdition(sportEditionId, { markRead: true });
  if (!result?.ok) {
    await loadSportArchive(client);
    const fallbackId = pickLatestArchiveEditionId();
    if (fallbackId && fallbackId !== Number(sportEditionId)) {
      sportEditionId = fallbackId;
      renderSportArchiveSelect();
      result = await loadSportEdition(sportEditionId, { markRead: true });
    }
  }

  if (!result?.ok) {
    if (paper) {
      paper.innerHTML = `<div class="gpsl-sport-loading">Could not load edition${
        result?.reason ? ` (${escapeHtml(result.reason)})` : ""
      }. Use the edition archive menu above if available, or republish from Admin.</div>`;
    }
    renderSportArchiveSelect();
  }
}

export function closeGpslSport() {
  hideSportModal();
}

export async function initGpslSportUi(supabase) {
  sportSupabase = supabase || window.supabase;
  ensureSportModal();
  await refreshGpslSportNav(sportSupabase);
}
