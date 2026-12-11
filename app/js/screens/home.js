import {
  loadMe,
  loadClubProfile,
  loadClubBalance,
  loadClubWire,
  loadInbox,
  loadMyFixtures,
  loadClubsNameMap,
  loadTickerStories,
  loadMatchdaySynopsis,
  pickNextFixture,
  clubBadgeUrl,
} from "../api.js";
import {
  competitionLabel,
  matchStatusLine,
  matchPhase,
  needsMatchAction,
  minutesUntil,
} from "../matchMode.js";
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

    const [profile, balanceRow, wire, inboxPack, fixtures, nameMap, ticker, synopsis] =
      await Promise.all([
        loadClubProfile(club),
        loadClubBalance(club).catch(() => null),
        loadClubWire().catch(() => ({ count: 0, items: [] })),
        loadInbox({ limit: 80 }).catch(() => ({ items: [] })),
        loadMyFixtures({ limit: 40 }).catch(() => []),
        loadClubsNameMap().catch(() => new Map()),
        loadTickerStories({ limit: 8 }).catch(() => ({
          stories: [],
          brandMode: "league",
        })),
        loadMatchdaySynopsis().catch(() => ({ fixtures: [] })),
      ]);

    setStatus(status, "");

    const clubName = profile?.Club || club || "No club yet";
    const badge = clubBadgeUrl(club);
    const unread = (inboxPack.items || []).filter((m) => !m.read_at).length;
    const wireCount = Number(wire.count) || (wire.items || []).length || 0;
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

    let matchBanner = "";
    if (liveFx || phase === "warmup") {
      const fx = liveFx || next;
      const action = needsMatchAction(liveFx);
      const mins = minutesUntil(fx?.agreed_kickoff_at || fx?.kickoff_at);
      const timing =
        mins != null && mins > 0
          ? `KO in ${mins} min`
          : mins != null && mins > -90
            ? "Live window"
            : nextWhen;
      matchBanner = `
        <button type="button" class="home-match-banner ${
          action ? "is-action" : phase === "warmup" ? "is-warmup" : "is-live"
        }" data-go="matchday">
          <div class="home-match-banner-top">
            <span>${escapeHtml(
              action ? "Action needed" : phase === "warmup" ? "Warm-up" : "Match Mode"
            )}</span>
            <span>${escapeHtml(liveFx ? competitionLabel(liveFx) : "Upcoming")}</span>
          </div>
          <b>${escapeHtml(nextLabel)}</b>
          <em>${escapeHtml(timing)}${
            liveFx ? ` · ${escapeHtml(matchStatusLine(liveFx))}` : " · Confirm lineup"
          }</em>
        </button>
      `;
    }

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

      ${matchBanner}

      <div class="home-chips">
        <button type="button" class="home-chip ${
          liveFx || phase === "warmup" ? "is-match-hot" : ""
        }" data-go="matchday">
          <span>${liveFx ? "Match Mode" : "Next match"}</span>
          <b>${escapeHtml(nextLabel)}</b>
          <em>${escapeHtml(nextWhen)}</em>
        </button>
        <button type="button" class="home-chip" data-go="finances">
          <span>Bank</span>
          <b>${escapeHtml(formatMoney(bal))}</b>
          <em>Balance</em>
        </button>
        <button type="button" class="home-chip" data-go="inbox">
          <span>Inbox</span>
          <b>${unread ? escapeHtml(String(unread)) : "0"}</b>
          <em>${unread ? "Unread" : "All clear"}</em>
        </button>
        <button type="button" class="home-chip" data-go="wire">
          <span>Wire</span>
          <b>${escapeHtml(String(wireCount))}</b>
          <em>${wireCount ? "Alerts" : "Quiet"}</em>
        </button>
      </div>

      <h2 class="home-section-title">Shortcuts</h2>
      <div class="home-shortcuts">
        <button type="button" class="home-short" data-go="matchday">Match</button>
        <button type="button" class="home-short" data-go="inbox">Inbox</button>
        <button type="button" class="home-short" data-go="transfers">Transfers</button>
        <button type="button" class="home-short" data-go="squad">Squad</button>
        <button type="button" class="home-short" data-go="calendar">Calendar</button>
        <button type="button" class="home-short" data-go="tables">Tables</button>
      </div>
    `;

    body.querySelectorAll("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof go === "function") go(btn.dataset.go);
      });
    });
  } catch (err) {
    setStatus(status, err?.message || "Could not load home", true);
  }
}
