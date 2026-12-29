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
  loadTrainingGroundBoard,
  loadStadiumExpansionStatus,
  loadWageBill,
  loadClubSquadPlayers,
  loadFinanceLedgerRecent,
  loadSquadDiscipline,
  loadQualifyingState,
} from "../api.js?v=20261229-ground";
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
import { escapeHtml, formatWhen, formatMoney, bindCountdown, setStatus, appPageHref } from "../util.js?v=20261229-timer-box";
import { trainingGroundLevel } from "../../../training_ground_rules.js";

function trainingGroundLabel(board) {
  const fromBoard = String(board?.level?.label || "").trim();
  if (fromBoard) return fromBoard;
  return trainingGroundLevel(board?.level_id || "none").label;
}

function stadiumFillPct(place) {
  const display = Number(place?.display_fill_pct);
  if (Number.isFinite(display)) return display;
  const gate = Number(place?.gate_fill_pct);
  if (Number.isFinite(gate)) return gate;
  return null;
}

function groundStripHtml({ club, training, capacity, fillPct, expansion }) {
  if (!club) return "";
  const cap = Number(capacity);
  const capLabel =
    Number.isFinite(cap) && cap > 0 ? `${cap.toLocaleString("en-GB")} seats` : "—";
  const fill = Number(fillPct);
  const hasFill = Number.isFinite(fill);
  const fillLabel = hasFill ? `${fill.toFixed(1)}%` : "—";
  const bar = hasFill ? Math.max(0, Math.min(100, fill)) : 0;
  const expanding = Boolean(expansion?.active_order_id);
  const btn = expanding ? "Expansion in progress" : "Expand stadium";
  return `
      <section class="home-ground">
        <div class="home-ground-head">
          <h2>Ground</h2>
        </div>
        <div class="home-ground-facts">
          <div>
            <span>Training ground</span>
            <b>${escapeHtml(training)}</b>
          </div>
          <div>
            <span>Stadium capacity</span>
            <b>${escapeHtml(capLabel)}</b>
          </div>
        </div>
        <div class="home-fill">
          <div class="home-fill-label">
            <span>Current fill</span>
            <b>${escapeHtml(fillLabel)}</b>
          </div>
          <div class="home-fill-track" role="meter" aria-label="Stadium fill" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${hasFill ? Math.round(bar) : 0}">
            <i style="width:${bar}%"></i>
          </div>
        </div>
        <button type="button" class="home-ground-expand" data-go="page:stadium.html#expansionPanel">${escapeHtml(btn)}</button>
      </section>`;
}

function nextWindowOpens(calendar, windowOpen) {
  const month = calendar?.active_gpsl_month || calendar?.next_gpsl_month || "";
  const label = nextTransferWindowLabel(month, { windowOpen: windowOpen === true });
  const opens = String(label || "").replace(/\s+window$/i, "").trim() || "June";
  return `Next Transfer Window : Opens ${opens}`;
}

function storyLabel(story) {
  const h = String(story?.headline || "").trim();
  const b = String(story?.body || "").trim();
  if (h && b) return `${h}  ·  ${b}`;
  return h || b || "League news";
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

function kickoffStatic(arranged) {
  return arranged ? "" : "Kick-off not arranged";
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

function line(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  return `<em>${escapeHtml(t)}</em>`;
}

function injuredOutRows(injuries, squadPlayers) {
  const names = new Map(
    (squadPlayers || []).map((p) => [String(p.Konami_ID || ""), String(p.Name || "").trim()])
  );
  const byPlayer = new Map();
  for (const inj of injuries || []) {
    const outLeft = Number(inj.matches_out_remaining) || 0;
    const phase = String(inj.phase || "");
    if (!(outLeft > 0 || phase === "out")) continue;
    const id = String(inj.player_id || "");
    if (!id) continue;
    const misses = (inj.pending_matches || [])
      .filter((m) => String(m?.phase || "out") === "out" && m?.label)
      .map((m) => String(m.label));
    const prev = byPlayer.get(id);
    if (prev && prev.outLeft >= outLeft) continue;
    byPlayer.set(id, {
      name: names.get(id) || String(inj.player_name || "").trim() || "Player",
      label: String(inj.label || "Injury").trim(),
      outLeft,
      misses,
    });
  }
  return [...byPlayer.values()].sort((a, b) => b.outLeft - a.outLeft || a.name.localeCompare(b.name));
}

function injuryListHtml(rows) {
  if (!rows.length) {
    return `<p class="home-injury-empty">No players are injured.</p>`;
  }
  return `<ul class="home-injury-list">${rows
    .map((row) => {
      const miss =
        row.misses.length > 0
          ? `Misses ${row.misses.join(" · ")}`
          : row.outLeft === 1
            ? "Out for 1 match"
            : `Out for ${row.outLeft} matches`;
      return (
        `<li>` +
        `<b>${escapeHtml(row.name)}</b>` +
        `<span>${escapeHtml(row.label)}</span>` +
        `<em>${escapeHtml(miss)}</em>` +
        `</li>`
      );
    })
    .join("")}</ul>`;
}

function ledgerSheetHtml(rows) {
  const items = rows.length
    ? rows
        .map((row) => {
          const label =
            row.line_label || row.description || row.memo || row.category || row.line_key || "Entry";
          const amt = Number(row.amount ?? row.delta ?? 0);
          const when = formatWhen(row.created_at || row.posted_at);
          return (
            `<li>` +
            `<div><b>${escapeHtml(label)}</b>${when ? `<span>${escapeHtml(when)}</span>` : ""}</div>` +
            `<strong class="${amt < 0 ? "is-neg" : "is-pos"}">${escapeHtml(formatMoney(amt))}</strong>` +
            `</li>`
          );
        })
        .join("")
    : `<li class="home-ledger-empty">No recent ledger entry</li>`;
  return `
    <div class="home-ledger-sheet" id="homeLedgerSheet" hidden>
      <div class="home-ledger-card" role="dialog" aria-modal="true" aria-labelledby="homeLedgerTitle">
        <div class="home-ledger-head">
          <strong id="homeLedgerTitle">Recent ledger</strong>
          <button type="button" class="home-ledger-close" data-ledger-close>Close</button>
        </div>
        <ul class="home-ledger-list">${items}</ul>
        <button type="button" class="home-ledger-fin" data-go="finances">Open finances</button>
      </div>
    </div>`;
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
      const rawHref = s.href || "transfer_center.html";
      const href = escapeHtml(appPageHref(rawHref));
      const external = /^https?:/i.test(rawHref);
      const kind = escapeHtml(s.kind || "transfer");
      const label = escapeHtml(storyLabel(s));
      return (
        `<a class="tn-item tn-kind-${kind}" href="${href}"${external ? ' target="_blank" rel="noopener"' : ""}>` +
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
    const [profile, fixtures, nameMap, ticker, synopsis, pitchPack, nation, windowOpen, listings, draft, wallet, eos, directory, ownerTz, wages, squadPlayers, ledger, manager, tablePlace, calendar, discipline, trainingBoard, expansion] =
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
        loadFinanceLedgerRecent(club, 8).catch(() => []),
        loadClubManager(club).catch(() => null),
        loadClubTablePlace(club).catch(() => null),
        loadCalendarStatus().catch(() => null),
        loadSquadDiscipline(club).catch(() => ({ injuries: [] })),
        loadTrainingGroundBoard(club).catch(() => null),
        loadStadiumExpansionStatus().catch(() => null),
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
    let transferNote = "No current auctions";
    if (windowOpen === true) {
      transferNote = liveAuctions
        ? `${liveAuctions} live auction${liveAuctions === 1 ? "" : "s"}`
        : "No current auctions";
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
    const kickCount = kickoffStatic(arranged);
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
    const ledgerRows = Array.isArray(ledger) ? ledger.slice(0, 8) : [];
    const squadCount = Array.isArray(squadPlayers) ? squadPlayers.length : 0;
    const injured = injuredOutRows(discipline?.injuries, squadPlayers);
    const managerName = manager?.manager_name || "Vacant";
    const tableLine =
      tablePlace?.actual_position != null
        ? `League ${tablePlace.actual_position}${
            tablePlace.expected_position != null ? ` · expected ${tablePlace.expected_position}` : ""
          }`
        : tablePlace?.club_tier
          ? String(tablePlace.club_tier).replace(/_/g, " ")
          : "";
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
          ${line(competitionLine(focusFxFull))}
          ${line(conditions || "Conditions TBC")}
          ${stadiumLines(venue.real, venue.ingame).map((stadium) => line(stadium)).join("")}
          <em class="home-panel-ko" id="homeKo">${escapeHtml(arranged ? "" : kickCount)}</em>
          ${line(matchDetail)}
          <em class="home-panel-go">Matchday</em>
        </div>
        <div class="home-panel home-bank" data-ledger-open role="button" tabindex="0" aria-haspopup="dialog">
          <span>Finances</span>
          <b class="home-money">${escapeHtml(formatMoney(bal))}</b>
          ${line("Season end")}
          <em class="home-money">${escapeHtml(seasonEnd == null ? "—" : formatMoney(seasonEnd))}</em>
          ${line("Wages")}
          <em class="home-money">${escapeHtml(wages?.total != null ? formatMoney(wages.total) : "—")}</em>
          <em class="home-panel-go">Recent ledger</em>
        </div>
        <div class="home-panel home-squad-tile" data-go="squad" role="link" tabindex="0">
          <span>Squad</span>
          <b id="homeSquadState">${escapeHtml(String(squadCount || "—"))}</b>
          ${line(squadCount === 1 ? "1 player" : `${squadCount} players`)}
          <em id="homeSquadNote">${
            injured.length
              ? `${injured.length} injured`
              : "Checking availability"
          }</em>
          <em class="home-panel-go">Squad</em>
        </div>
      </div>
      <div class="home-panels">
        <div class="home-panel" data-go="transfers" role="link" tabindex="0">
          <span>Transfers</span>
          <b>${escapeHtml(transferState)}</b>
          ${line(transferNote)}
          ${draftUpcoming ? `<em id="homeDraftCount"></em>` : ""}
          ${line(windowOpen === false ? nextWindowOpens(calendar, windowOpen) : "")}
        </div>
        <div class="home-panel" data-go="owner" role="link" tabindex="0">
          <span>Owner</span>
          <b class="home-money">${escapeHtml(ownerBal == null ? "—" : formatMoney(ownerBal))}</b>
          ${line(ownerTz ? zoneShort(ownerTz) : "")}
          ${line(ownerNation)}
        </div>
        <div class="home-panel" data-go="club" role="link" tabindex="0">
          <span>Club</span>
          <b>${escapeHtml(managerName)}</b>
          ${line(profile?.Stadium || "")}
          ${line(tableLine)}
        </div>
      </div>
      ${groundStripHtml({
        club,
        training: trainingGroundLabel(trainingBoard),
        capacity:
          expansion?.current_capacity ??
          tablePlace?.capacity ??
          profile?.Capacity,
        fillPct: stadiumFillPct(tablePlace),
        expansion,
      })}
      <section class="home-injuries" id="homeInjuries">
        <div class="home-injuries-head">
          <h2>Injured</h2>
          <span>${injured.length ? `${injured.length} out` : "None"}</span>
        </div>
        ${injuryListHtml(injured)}
      </section>
      <div id="homeSquadAction"></div>
      ${ledgerSheetHtml(ledgerRows)}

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
    const ledgerSheet = body.querySelector("#homeLedgerSheet");
    const openLedger = () => {
      if (ledgerSheet) ledgerSheet.hidden = false;
    };
    const closeLedger = () => {
      if (ledgerSheet) ledgerSheet.hidden = true;
    };
    body.querySelectorAll("[data-ledger-open]").forEach((panel) => {
      panel.addEventListener("click", openLedger);
      panel.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openLedger();
        }
      });
    });
    ledgerSheet?.addEventListener("click", (e) => {
      if (e.target === ledgerSheet || e.target.closest("[data-ledger-close]")) closeLedger();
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
      if (injured.length) {
        squadNote.textContent = injured.length === 1 ? "1 injured" : `${injured.length} injured`;
      } else if (!focusId) {
        squadNote.textContent = "No match";
      } else if (!unavailable.length) {
        squadNote.textContent = "All available";
      } else {
        squadNote.textContent = `${unavailable.length} unavailable`;
      }
      if (squadAction && inLineup.length) {
        squadAction.innerHTML = `<a class="home-squad-fix" href="${escapeHtml(
          siteMatchdayHref(focusId, { selectSquad: true })
        )}">Change that player out</a>`;
      }
    }
    const koEl = body.querySelector("#homeKo");
    if (koEl && kickIso) {
      bindCountdown(koEl, kickIso, { prefix: "Kick-off in", done: "Live window" });
    }
    const draftEl = body.querySelector("#homeDraftCount");
    if (draftEl && draftUpcoming && draft?.start) {
      bindCountdown(draftEl, draft.start.toISOString(), {
        prefix: "Draft auction starts in",
        done: "Draft auction open",
      });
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
