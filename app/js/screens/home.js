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
  loadMatchdayPitchAndSquad,
  loadFixtureUnavailableList,
  loadMyNation,
  loadTransferWindowOpen,
  loadTransferListings,
  loadOwnerWallet,
  loadNatterUnreadCount,
  loadEosForecast,
} from "../api.js?v=20261214-app-tabs";
import { loadDraftSettings } from "../draft_bid.js";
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

    const balanceRow = await loadClubBalance(club).catch(() => null);
    const [profile, fixtures, nameMap, ticker, synopsis, pitchPack, nation, windowOpen, listings, draft, wallet, natterUnread, eos] =
      await Promise.all([
        loadClubProfile(club),
        loadMyFixtures({ limit: 40 }).catch(() => []),
        loadClubsNameMap().catch(() => new Map()),
        loadTickerStories({ limit: 8 }).catch(() => ({
          stories: [],
          brandMode: "league",
        })),
        loadMatchdaySynopsis().catch(() => ({ fixtures: [] })),
        loadMatchdayPitchAndSquad().catch(() => ({ squadRows: [] })),
        loadMyNation().catch(() => null),
        loadTransferWindowOpen().catch(() => null),
        loadTransferListings({ limit: 40 }).catch(() => ({ open: [], pending: [] })),
        loadDraftSettings().catch(() => null),
        loadOwnerWallet().catch(() => null),
        loadNatterUnreadCount().catch(() => 0),
        loadEosForecast(club, balanceRow?.balance).catch(() => null),
      ]);

    setStatus(status, "");

    const clubName = profile?.Club || club || "No club yet";
    const badge = clubBadgeUrl(club);
    const clubNation = String(profile?.Nation || "").trim();
    const nationalCountry = String(
      nation?.name || nation?.nation_name || nation?.code || nation?.nation_code || ""
    ).trim();
    const nationLine = clubNation
      ? nationalCountry
        ? `${clubNation} / ${nationalCountry}`
        : clubNation
      : nationalCountry;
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
    const liveAuctions = Array.isArray(listings?.open) ? listings.open.length : 0;
    const upcomingAuctions = Array.isArray(listings?.pending) ? listings.pending.length : 0;
    const draftUpcoming =
      draft?.enabled &&
      draft.start instanceof Date &&
      !Number.isNaN(draft.start.getTime()) &&
      draft.start.getTime() > Date.now();
    const transferState =
      windowOpen === true ? "Window open" : windowOpen === false ? "Window shut" : "Window";
    let transferNote = "No auctions";
    if (windowOpen === true) {
      transferNote = liveAuctions
        ? `${liveAuctions} live auction${liveAuctions === 1 ? "" : "s"}`
        : "No live auctions";
    } else if (upcomingAuctions || draftUpcoming) {
      const bits = [];
      if (upcomingAuctions) {
        bits.push(`${upcomingAuctions} upcoming`);
      }
      if (draftUpcoming) bits.push("Draft auction");
      transferNote = bits.join(" · ");
    }
    const ownerBal = wallet?.balance;
    const showTicker = windowOpen === true;
    const natterCount = Number(natterUnread) || 0;
    const seasonEnd = eos?.projected;

    body.innerHTML = `
      <header class="home-hero">
        <div class="home-hero-bg" aria-hidden="true"></div>
        <div class="home-hero-inner">
          <div class="home-hero-row">
            <img class="home-logo" src="../images/League/Logos/GPSL_logo.png" alt="GPSL" />
            ${
              badge
                ? `<img class="home-badge" src="${escapeHtml(badge)}" alt="" onerror="this.style.display='none'" />`
                : ""
            }
            <div class="home-club-text">
              <div class="home-club-name">${escapeHtml(clubName)}</div>
              <div class="home-club-meta">@${escapeHtml(tag)}${
                nationLine ? ` · ${escapeHtml(nationLine)}` : ""
              }</div>
            </div>
          </div>
        </div>
      </header>

      ${
        showTicker
          ? renderTicker(ticker.stories || [], ticker.brandMode || "league")
          : `<div class="home-ticker is-empty" hidden></div>`
      }

      <div class="home-panels">
        <button type="button" class="home-panel home-next ${matchClass}" data-go="matchday">
          <span>${escapeHtml(matchTitle)}</span>
          <b>${escapeHtml(nextLabel)}</b>
          <em>${escapeHtml(matchDetail)}</em>
        </button>
        <button type="button" class="home-panel" data-go="finances">
          <span>Bank</span>
          <b>${escapeHtml(formatMoney(bal))}</b>
          <em>Balance</em>
        </button>
        <button type="button" class="home-panel home-squad-tile" data-go="squad">
          <span>Squad</span>
          <b id="homeSquadState">Checking</b>
          <em id="homeSquadNote">Who can play</em>
        </button>
      </div>
      <div class="home-bank-forecast">
        <span>Season end ${escapeHtml(seasonEnd == null ? "—" : formatMoney(seasonEnd))}</span>
      </div>
      <div class="home-panels">
        <button type="button" class="home-panel" data-go="transfers">
          <span>Transfers</span>
          <b>${escapeHtml(transferState)}</b>
          <em>${escapeHtml(transferNote)}</em>
        </button>
        <button type="button" class="home-panel" data-go="owner">
          <span>Owner</span>
          <b>${escapeHtml(ownerBal == null ? "—" : formatMoney(ownerBal))}</b>
          <em>Owner details</em>
        </button>
        <button type="button" class="home-panel" data-go="club">
          <span>Club</span>
          <b>${escapeHtml(club || "—")}</b>
          <em>Club details</em>
        </button>
      </div>
      <div id="homeSquadAction"></div>

      <div id="homeWire"></div>

      <div class="home-shortcuts">
        <button type="button" class="home-short" data-go="natter">Natter${
          natterCount > 0 ? ` · ${natterCount > 99 ? "99+" : natterCount}` : ""
        }</button>
        <button type="button" class="home-short" data-go="handbook">Handbook</button>
      </div>
    `;

    body.querySelectorAll("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof go === "function") go(btn.dataset.go);
      });
    });
    const squadState = body.querySelector("#homeSquadState");
    const squadNote = body.querySelector("#homeSquadNote");
    const squadAction = body.querySelector("#homeSquadAction");
    if (squadState && squadNote) {
      const unavailable = await loadFixtureUnavailableList(focusId, club).catch(() => []);
      const lineupIds = new Set(
        (pitchPack.squadRows || [])
          .map((row) => String(row.player_id || ""))
          .filter(Boolean)
      );
      const inLineup = unavailable.filter((row) => lineupIds.has(String(row.player_id || "")));
      if (!focusId) {
        squadState.textContent = "Squad";
        squadNote.textContent = "No match";
      } else if (!unavailable.length) {
        squadState.textContent = "All clear";
        squadNote.textContent = "None out";
      } else {
        squadState.textContent = `${unavailable.length} out`;
        squadNote.textContent = inLineup.length
          ? `${inLineup.length} in lineup`
          : "None in lineup";
        if (squadAction && inLineup.length) {
          squadAction.innerHTML = `<a class="home-squad-fix" href="${escapeHtml(
            siteMatchdayHref(focusId, { selectSquad: true })
          )}">Change that player out</a>`;
        }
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
