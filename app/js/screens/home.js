import {
  loadMe,
  loadClubProfile,
  loadClubBalance,
  loadMyFixtures,
  loadClubsNameMap,
  loadTickerStories,
  loadMatchdaySynopsis,
  pickNextFixture,
  clubBadgeUrl,
  loadClubSquadPlayers,
  loadMatchdayPitchAndSquad,
  loadFixtureUnavailableList,
} from "../api.js";
import {
  competitionLabel,
  matchStatusLine,
  matchPhase,
  needsMatchAction,
  minutesUntil,
  siteMatchdayHref,
} from "../matchMode.js";
import { renderWirePanel } from "./wire.js";
import { escapeHtml, formatWhen, formatMoney, setStatus } from "../util.js";

function storyLabel(story) {
  const h = String(story?.headline || "").trim();
  const b = String(story?.body || "").trim();
  if (h && b) return `${h}  ·  ${b}`;
  return h || b || "League news";
}

function rewriteSiteHref(href) {
  const h = String(href || "").trim();
  if (!h || h.startsWith("#") || h.startsWith("http")) return h;
  if (h.endsWith(".html") || h.includes(".html#")) {
    return h.startsWith("../") ? h : `../${h.replace(/^\.\//, "")}`;
  }
  return h;
}

function opponentLabel(fx, club, nameMap) {
  if (!fx) return "No fixture";
  const home = fx.home_club_short_name || fx.home || "";
  const away = fx.away_club_short_name || fx.away || "";
  const name = (s, fallback) => {
    const key = String(s || "").trim();
    if (fallback && String(fallback).trim() && String(fallback) !== key) {
      return String(fallback).trim();
    }
    return nameMap.get(key) || nameMap.get(key.toUpperCase()) || key || "?";
  };
  if (club && String(home) === String(club)) {
    return `vs ${name(away, fx.away_club_name)}`;
  }
  if (club && String(away) === String(club)) {
    return `@ ${name(home, fx.home_club_name)}`;
  }
  return `${name(home, fx.home_club_name)} vs ${name(away, fx.away_club_name)}`;
}

function renderTicker(stories, brandMode) {
  if (!stories.length) {
    return `<div class="home-ticker is-empty" hidden></div>`;
  }
  const brand =
    brandMode === "league"
      ? `<div class="tn-brand" aria-hidden="true"><span class="tn-brand-transfer">LEAGUE</span><span class="tn-brand-chevron">&gt;&gt;</span><span class="tn-brand-news">NEWS</span></div>`
      : `<div class="tn-brand" aria-hidden="true"><span class="tn-brand-transfer">TRANSFER</span><span class="tn-brand-chevron">&gt;&gt;</span><span class="tn-brand-news">NEWS</span></div>`;

  const items = stories
    .map((s) => {
      const href = escapeHtml(rewriteSiteHref(s.href || "transfer_center.html"));
      const kind = escapeHtml(s.kind || "transfer");
      const label = escapeHtml(storyLabel(s));
      return (
        `<a class="tn-item tn-kind-${kind}" href="${href}" target="_blank" rel="noopener">` +
        `<span class="tn-bullet" aria-hidden="true">◆</span>` +
        `<span class="tn-text">${label}</span>` +
        `</a>`
      );
    })
    .join('<span class="tn-sep" aria-hidden="true">|</span>');

  const duration = Math.max(32, stories.length * 12);
  return `
    <div class="home-ticker" aria-label="League news">
      <div class="tn-shell">
        ${brand}
        <div class="tn-viewport">
          <div class="tn-track" style="--tn-duration:${duration}s">
            <div class="tn-seq">${items}</div>
            <div class="tn-seq" aria-hidden="true">${items}</div>
          </div>
        </div>
      </div>
    </div>`;
}

export async function renderHome(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-home">
      <p class="status" id="homeStatus">Loading…</p>
      <div id="homeBody"></div>
    </section>
  `;
  const status = root.querySelector("#homeStatus");
  const body = root.querySelector("#homeBody");

  try {
    const me = await loadMe();
    const club = me?.club_short_name || null;
    const tag = me?.display_tag || me?.owner_tag || "owner";

    const [profile, balanceRow, fixtures, nameMap, ticker, synopsis, squadPlayers, pitchPack] =
      await Promise.all([
        loadClubProfile(club),
        loadClubBalance(club).catch(() => null),
        loadMyFixtures({ limit: 40 }).catch(() => []),
        loadClubsNameMap().catch(() => new Map()),
        loadTickerStories({ limit: 8 }).catch(() => ({
          stories: [],
          brandMode: "league",
        })),
        loadMatchdaySynopsis().catch(() => ({ fixtures: [] })),
        loadClubSquadPlayers(club).catch(() => []),
        loadMatchdayPitchAndSquad().catch(() => ({ squadRows: [] })),
      ]);

    setStatus(status, "");

    const clubName = profile?.Club || club || "No club yet";
    const badge = clubBadgeUrl(club);
    const next = pickNextFixture(fixtures, club);
    const liveFx = (synopsis.fixtures || [])[0] || null;
    const phase = matchPhase({ synopsisFx: liveFx, nextFx: next });
    const nextLabel = liveFx
      ? opponentLabel(
          {
            home_club_short_name: liveFx.home_club_short_name,
            away_club_short_name: liveFx.away_club_short_name,
            home_club_name: liveFx.home_club_name,
            away_club_name: liveFx.away_club_name,
          },
          club,
          nameMap
        )
      : opponentLabel(next, club, nameMap);
    const nextWhen = liveFx
      ? formatWhen(liveFx.agreed_kickoff_at) || "KO TBC"
      : next
        ? formatWhen(next.agreed_kickoff_at || next.kickoff_at) || "KO TBC"
        : "—";
    const bal = balanceRow?.balance;

    const focusFx = liveFx || next;
    const focusId = liveFx?.fixture_id || liveFx?.id || next?.id || null;
    const action = needsMatchAction(liveFx);
    const mins = minutesUntil(focusFx?.agreed_kickoff_at || focusFx?.kickoff_at);
    const timing =
      mins != null && mins > 0
        ? `KO in ${mins} min`
        : mins != null && mins > -90
          ? "Live window"
          : nextWhen;
    const matchTitle = action
      ? "Action needed"
      : phase === "warmup"
        ? "Warm-up"
        : liveFx
          ? "Match day"
          : "Next match";
    const matchClass = action
      ? "is-action"
      : phase === "warmup"
        ? "is-warmup"
        : liveFx
          ? "is-live"
          : "";
    const matchDetail = liveFx
      ? `${timing} · ${matchStatusLine(liveFx)}`
      : phase === "warmup"
        ? `${timing} · Confirm lineup`
        : nextWhen;

    body.innerHTML = `
      <header class="home-hero">
        <div class="home-hero-bg" aria-hidden="true"></div>
        <div class="home-hero-inner">
          <img class="home-logo" src="../images/League/Logos/GPSL_logo.png" alt="GPSL" />
          <div class="home-club">
            ${
              badge
                ? `<img class="home-badge" src="${escapeHtml(badge)}" alt="" onerror="this.style.display='none'" />`
                : ""
            }
            <div class="home-club-text">
              <div class="home-club-name">${escapeHtml(clubName)}</div>
              <div class="home-club-meta">@${escapeHtml(tag)}${
                profile?.Nation ? ` · ${escapeHtml(profile.Nation)}` : ""
              }</div>
            </div>
          </div>
        </div>
      </header>

      ${renderTicker(ticker.stories || [], ticker.brandMode || "league")}

      <a class="home-next ${matchClass}" href="${escapeHtml(siteMatchdayHref(focusId))}">
        <div class="home-match-banner-top">
          <span>${escapeHtml(matchTitle)}</span>
          <span>${escapeHtml(liveFx ? competitionLabel(liveFx) : "Match day")}</span>
        </div>
        <b>${escapeHtml(nextLabel)}</b>
        <em>${escapeHtml(matchDetail)}</em>
        <span class="home-next-go">Open match day</span>
      </a>

      <div class="home-chips">
        <button type="button" class="home-chip" data-go="finances">
          <span>Bank</span>
          <b>${escapeHtml(formatMoney(bal))}</b>
          <em>Balance</em>
        </button>
      </div>

      <section class="home-squad-panel">
        <header class="home-squad-head">
          <h2>Squad</h2>
          <button type="button" class="btn-ghost" data-go="squad">Open squad</button>
        </header>
        <div id="homeSquadBody"><p class="muted">Checking who can play…</p></div>
      </section>

      <div id="homeWire"></div>
    `;

    body.querySelectorAll("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof go === "function") go(btn.dataset.go);
      });
    });
    const squadBody = body.querySelector("#homeSquadBody");
    if (squadBody) {
      const unavailable = await loadFixtureUnavailableList(focusId, club).catch(() => []);
      const lineupIds = new Set(
        (pitchPack.squadRows || [])
          .map((row) => String(row.player_id || ""))
          .filter(Boolean)
      );
      const names = new Map(
        (squadPlayers || []).map((p) => [String(p.Konami_ID), p.Name || "Player"])
      );
      const inLineup = unavailable.filter((row) => lineupIds.has(String(row.player_id || "")));
      const shown = unavailable.slice(0, 6);
      if (!focusId) {
        squadBody.innerHTML = `<p>No upcoming match to check.</p>`;
      } else if (!unavailable.length) {
        squadBody.innerHTML = `<p>No player is unavailable for the next match.</p>`;
      } else {
        const items = shown
          .map((row) => {
            const id = String(row.player_id || "");
            const name = row.player_name || names.get(id) || "Player";
            const detail = row.detail || row.reason || "Unavailable";
            const lined = lineupIds.has(id) ? " · In the lineup" : "";
            return `<li><b>${escapeHtml(name)}</b><span>${escapeHtml(detail)}${lined}</span></li>`;
          })
          .join("");
        const more =
          unavailable.length > shown.length
            ? `<p class="muted">${unavailable.length - shown.length} more unavailable.</p>`
            : "";
        const change = inLineup.length
          ? `<a class="home-squad-fix" href="${escapeHtml(
              siteMatchdayHref(focusId, { selectSquad: true })
            )}">Change that player out</a>`
          : `<a class="home-squad-fix" href="${escapeHtml(
              siteMatchdayHref(focusId, { selectSquad: true })
            )}">Open match day lineup</a>`;
        squadBody.innerHTML = `<ul class="home-squad-out">${items}</ul>${more}${change}`;
      }
    }
    const wireHost = body.querySelector("#homeWire");
    if (wireHost) {
      renderWirePanel(wireHost).catch((err) => {
        wireHost.innerHTML = `<p class="status is-error">${escapeHtml(
          err?.message || "Could not load Club Wire"
        )}</p>`;
      });
    }
  } catch (err) {
    setStatus(status, err?.message || "Could not load home", true);
  }
}
