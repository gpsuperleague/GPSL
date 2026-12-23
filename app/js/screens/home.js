import {
  loadMe,
  loadClubProfile,
  loadClubBalance,
  loadMyFixtures,
  loadClubsNameMap,
  loadTickerStories,
  loadCalendarStatus,
  nextTransferWindowLabel,
  loadMatchdaySynopsis,
  pickNextFixture,
  clubBadgeUrl,
  loadMatchdayPitchAndSquad,
  loadFixtureUnavailableList,
  loadMyNation,
  loadTransferWindowOpen,
  loadTransferListings,
  loadOwnerWallet,
  loadEosForecast,
  loadClubsDirectory,
  loadClubVenue,
  loadOwnerTimezone,
  loadClubManager,
  loadClubTablePlace,
  loadWageBill,
  loadClubSquadPlayers,
  loadFinanceLedgerRecent,
  loadQualifyingState,
} from "../api.js?v=20261223-review-owner";
import { loadDraftSettings } from "../draft_bid.js";
import {
  competitionLabel,
  matchStatusLine,
  matchPhase,
  needsMatchAction,
  minutesUntil,
  siteMatchdayHref,
} from "../matchMode.js?v=20261214-app-pages";
import { renderWirePanel } from "./wire.js?v=20261222-app-fixtures";
import { escapeHtml, formatWhen, formatMoney, formatCountdown, setStatus } from "../util.js?v=20261222-app-home";

function nextWindowHint(calendar, windowOpen) {
  const month = calendar?.active_gpsl_month || calendar?.next_gpsl_month || "";
  return nextTransferWindowLabel(month, { windowOpen: windowOpen === true });
}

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

function zoneShort(timeZone) {
  const z = String(timeZone || "").trim();
  if (!z) return "";
  return z.split("/").pop().replace(/_/g, " ");
}

function formatOwnerWhen(iso, timeZone) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const zone = String(timeZone || "Europe/London").trim() || "Europe/London";
  try {
    const when = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
    return `${when} ${zoneShort(zone)}`;
  } catch {
    return formatWhen(iso);
  }
}

function competitionLine(fx) {
  if (!fx) return "No fixture";
  const cup = String(fx.competition_type || "").toLowerCase() === "cup" || Boolean(fx.cup_code);
  if (cup) {
    const name = String(fx.cup_code || "Cup").replace(/_/g, " ");
    const round = String(fx.cup_round || "").replace(/_/g, " ").trim();
    return round ? `${round} · ${name}` : name;
  }
  if (fx.matchday != null) return `Matchday ${fx.matchday} · League`;
  return "League";
}

function seasonLabel(kit) {
  const v = String(kit || "").toLowerCase();
  if (v === "winter") return "Winter";
  if (v === "summer") return "Summer";
  return "";
}

function weatherLabel(value) {
  const v = String(value || "").toLowerCase();
  if (v === "fine") return "Fine";
  if (v === "rain") return "Rain";
  if (v === "snow") return "Snow";
  return String(value || "").trim();
}

function pitchLabel(value) {
  const v = String(value || "").toLowerCase();
  if (v === "normal") return "Normal";
  if (v === "dry") return "Dry";
  if (v === "wet") return "Wet";
  return String(value || "").trim();
}

function stadiumLines(real, ingame) {
  const a = String(real || "").trim();
  const b = String(ingame || "").trim();
  if (a && b && a.toLowerCase() !== b.toLowerCase()) return [a, `Use: ${b}`];
  return [a || b || "Stadium TBC"];
}

function kickoffCountdown(iso, arranged) {
  if (!arranged) return iso ? "Kick-off not arranged" : "No fixture";
  const left = formatCountdown(iso, { withSeconds: true });
  if (!left) return "Kick-off not arranged";
  if (left === "now") return "Live window";
  return `KO in ${left}`;
}

const CHAT_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>`;

function opponentShort(fx, club) {
  if (!fx) return "";
  const home = String(fx.home_club_short_name || fx.home || "").trim();
  const away = String(fx.away_club_short_name || fx.away || "").trim();
  if (club && home === String(club)) return away;
  if (club && away === String(club)) return home;
  return "";
}

function homeShortOf(fx, club) {
  if (!fx) return "";
  if (fx.is_home === true) return String(club || fx.home_club_short_name || "").trim();
  return String(fx.home_club_short_name || fx.home || club || "").trim();
}

function fact(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  return `<em>${escapeHtml(t)}</em>`;
}

function bullet(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  return `<em class="home-panel-bullet">${escapeHtml(t)}</em>`;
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
    const qualifying = !club
      ? await loadQualifyingState().catch(() => null)
      : null;
    const inQualifying = Boolean(qualifying?.subject);

    const balanceRow = await loadClubBalance(club).catch(() => null);
    const [profile, fixtures, nameMap, ticker, synopsis, pitchPack, nation, windowOpen, listings, draft, wallet, eos, directory, ownerTz, wages, squadPlayers, ledger, manager, tablePlace, calendar] =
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
        loadEosForecast(club, balanceRow?.balance).catch(() => null),
        loadClubsDirectory().catch(() => []),
        loadOwnerTimezone(club).catch(() => "Europe/London"),
        loadWageBill(club).catch(() => null),
        loadClubSquadPlayers(club).catch(() => []),
        loadFinanceLedgerRecent(club, 5).catch(() => []),
        loadClubManager(club).catch(() => null),
        loadClubTablePlace(club).catch(() => null),
        loadCalendarStatus().catch(() => null),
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
      ? matchStatusLine(liveFx)
      : phase === "warmup"
        ? "Confirm lineup"
        : "";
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
    const seasonEnd = eos?.projected;
    const focusFxFull = liveFx
      ? { ...(next || {}), ...liveFx }
      : next;
    const oppShort = opponentShort(focusFxFull, club);
    const oppClub = (directory || []).find(
      (row) => String(row.ShortName || "").toUpperCase() === String(oppShort).toUpperCase()
    );
    const oppOwner = String(oppClub?.owner || "").trim();
    const kickIso = focusFxFull?.agreed_kickoff_at || "";
    const arranged = Boolean(kickIso);
    const kickCount = kickoffCountdown(kickIso, arranged);
    const venue = await loadClubVenue(homeShortOf(focusFxFull, club)).catch(() => ({
      real: "",
      ingame: "",
    }));
    const conditions = [
      seasonLabel(focusFxFull?.kit_season),
      weatherLabel(focusFxFull?.weather),
      pitchLabel(focusFxFull?.pitch_condition),
    ]
      .filter(Boolean)
      .join(" · ");
    const ledgerRows = Array.isArray(ledger) ? ledger.slice(0, 5) : [];
    const ledgerItems = ledgerRows.length
      ? ledgerRows
          .map((row) => {
            const label =
              row.line_label || row.description || row.memo || row.category || row.line_key || "Entry";
            const amt = formatMoney(row.amount ?? row.delta ?? 0);
            return `<em class="home-panel-bullet home-panel-bullet--indent">${escapeHtml(`${label} ${amt}`)}</em>`;
          })
          .join("")
      : `<em class="home-panel-bullet home-panel-bullet--indent">No recent ledger entry</em>`;
    const squadCount = Array.isArray(squadPlayers) ? squadPlayers.length : 0;
    const managerName = manager?.manager_name || "Vacant";
    const tableLine =
      tablePlace?.actual_position != null
        ? `League ${tablePlace.actual_position}${
            tablePlace.expected_position != null ? ` · expected ${tablePlace.expected_position}` : ""
          }`
        : tablePlace?.club_tier
          ? String(tablePlace.club_tier).replace(/_/g, " ")
          : "";
    const draftWhen =
      draftUpcoming && draft?.start ? formatOwnerWhen(draft.start.toISOString(), ownerTz) : "";
    const ownerNation = String(
      nation?.name || nation?.nation_name || nation?.code || nation?.nation_code || ""
    ).trim();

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

      ${
        inQualifying
          ? `<div class="home-panels">
        <div class="home-panel home-qualifying is-action" data-go="page:qualifying.html" role="link" tabindex="0">
          <span>Qualifying</span>
          <b>Become an owner</b>
          ${bullet("Four stages before a club unlocks")}
          ${bullet("Tag · friendlies · film · waiting list")}
          <em class="home-panel-go">Open Qualifying</em>
        </div>
        <div class="home-panel" data-go="page:qualifying.html?walk=qualify" role="link" tabindex="0">
          <span>Tour</span>
          <b>Qualifying essentials</b>
          ${bullet("Walkthrough — Getting started, Chat, handbook")}
          <em class="home-panel-go">Start walkthrough</em>
        </div>
        <div class="home-panel" data-go="page:getting_started.html" role="link" tabindex="0">
          <span>Guide</span>
          <b>Getting started</b>
          ${bullet("Short version before you take a club")}
          <em class="home-panel-go">Open guide</em>
        </div>
      </div>`
          : ""
      }

      <div class="home-panels">
        <div class="home-panel home-next ${matchClass}" data-go="matchday" role="link" tabindex="0">
          <span>${escapeHtml(matchTitle)}</span>
          <b>${escapeHtml(nextLabel)}</b>
          ${
            oppOwner
              ? `<em class="home-panel-owner">${escapeHtml(oppOwner)} <button type="button" class="home-chat-ico" data-chat="matchday" aria-label="Chat with ${escapeHtml(oppOwner)}">${CHAT_ICON}</button></em>`
              : fact(oppShort ? "Owner TBC" : "")
          }
          ${bullet(competitionLine(focusFxFull))}
          ${bullet(conditions || "Conditions TBC")}
          ${stadiumLines(venue.real, venue.ingame).map((line) => bullet(line)).join("")}
          <em class="home-panel-bullet" data-ko-count="${escapeHtml(kickIso)}">${escapeHtml(kickCount)}</em>
          ${bullet(matchDetail)}
          <em class="home-panel-go">Matchday</em>
        </div>
        <div class="home-panel" data-go="finances" role="link" tabindex="0">
          <span>Bank</span>
          <b>${escapeHtml(formatMoney(bal))}</b>
          ${bullet(`Season end ${seasonEnd == null ? "—" : formatMoney(seasonEnd)}`)}
          ${bullet(wages?.total != null ? `Wage bill ${formatMoney(wages.total)}` : "Wage bill —")}
          <em class="home-panel-mini">Recent ledger</em>
          ${ledgerItems}
        </div>
        <div class="home-panel home-squad-tile" data-go="squad" role="link" tabindex="0">
          <span>Squad</span>
          <b id="homeSquadState">${escapeHtml(String(squadCount || "—"))}</b>
          ${bullet(`${squadCount} players`)}
          <em class="home-panel-bullet" id="homeSquadNote">Checking availability</em>
        </div>
      </div>
      <div class="home-panels">
        <div class="home-panel" data-go="transfers" role="link" tabindex="0">
          <span>Transfers</span>
          <b>${escapeHtml(transferState)}</b>
          ${bullet(transferNote)}
          ${bullet(draftWhen ? `Draft ${draftWhen}` : "")}
          ${bullet(windowOpen === false ? `Next ${nextWindowHint(calendar, windowOpen)}` : "")}
        </div>
        <div class="home-panel" data-go="owner" role="link" tabindex="0">
          <span>Owner</span>
          <b>${escapeHtml(ownerBal == null ? "—" : formatMoney(ownerBal))}</b>
          ${bullet("Personal balance")}
          ${bullet(tag || "")}
          ${bullet(ownerTz ? zoneShort(ownerTz) : "")}
          ${bullet(ownerNation)}
        </div>
        <div class="home-panel" data-go="club" role="link" tabindex="0">
          <span>Club</span>
          <b>${escapeHtml(clubName)}</b>
          ${bullet(club || "")}
          ${bullet(clubNation)}
          ${bullet(managerName)}
          ${bullet(profile?.Stadium || "")}
          ${bullet(tableLine)}
        </div>
      </div>
      <div id="homeSquadAction"></div>

      <div id="homeWire"></div>
    `;

    body.querySelectorAll("[data-go]").forEach((btn) => {
      const open = () => {
        if (typeof go === "function") go(btn.dataset.go);
      };
      btn.addEventListener("click", open);
      btn.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      });
    });
    body.querySelectorAll("[data-chat]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        try {
          sessionStorage.setItem("gpslAppChatRoom", btn.dataset.chat || "matchday");
        } catch {
          /* ignore */
        }
        if (typeof go === "function") go("chat");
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
        squadState.textContent = String(squadCount || "All clear");
        squadNote.textContent = `${squadCount} available · none out`;
      } else {
        squadState.textContent = `${unavailable.length} out`;
        squadNote.textContent = inLineup.length
          ? `${squadCount} players · ${inLineup.length} in lineup`
          : `${squadCount} players · none in lineup`;
        if (squadAction && inLineup.length) {
          squadAction.innerHTML = `<a class="home-squad-fix" href="${escapeHtml(
            siteMatchdayHref(focusId, { selectSquad: true })
          )}">Change that player out</a>`;
        }
      }
    }
    const koEl = body.querySelector("[data-ko-count]");
    if (koEl && kickIso) {
      const tick = () => {
        if (!koEl.isConnected) {
          clearInterval(timer);
          return;
        }
        koEl.textContent = kickoffCountdown(kickIso, true);
      };
      const timer = setInterval(tick, 1000);
    }
    const wireHost = body.querySelector("#homeWire");
    if (wireHost) {
      renderWirePanel(wireHost, { go }).catch((err) => {
        wireHost.innerHTML = `<p class="status is-error">${escapeHtml(
          err?.message || "Could not load Club Wire"
        )}</p>`;
      });
    }
  } catch (err) {
    setStatus(status, err?.message || "Could not load home", true);
  }
}
