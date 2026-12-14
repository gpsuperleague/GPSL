/**
 * Match Mode (app): fixture command centre when a match is close / live.
 * Quiet state keeps pitch + available players for planning.
 */
import {
  loadMe,
  loadClubSquadPlayers,
  loadMyFixtures,
  loadMatchdayPitchAndSquad,
  loadUnavailableForFixture,
  loadMatchdaySynopsis,
  loadCheckinReady,
  fixtureCheckIn,
  pickNextFixture,
  clubBadgeUrl,
  loadClubsNameMap,
} from "../api.js?v=20261214-app-tabs";
import {
  competitionLabel,
  matchStatusLine,
  matchPhase,
  needsMatchAction,
  siteMatchdayHref,
  isSquadCheckinBlockMessage,
  minutesUntil,
} from "../matchMode.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

const DEFAULT_SLOTS = [
  { id: "gk", x: 50, y: 90, label: "GK" },
  { id: "lb", x: 18, y: 72, label: "LB" },
  { id: "cb1", x: 38, y: 74, label: "CB" },
  { id: "cb2", x: 62, y: 74, label: "CB" },
  { id: "rb", x: 82, y: 72, label: "RB" },
  { id: "cm1", x: 30, y: 52, label: "CM" },
  { id: "cm2", x: 50, y: 48, label: "CM" },
  { id: "cm3", x: 70, y: 52, label: "CM" },
  { id: "lw", x: 20, y: 28, label: "LW" },
  { id: "st", x: 50, y: 22, label: "ST" },
  { id: "rw", x: 80, y: 28, label: "RW" },
];

function slotsFromLayout(layout) {
  if (!layout) return DEFAULT_SLOTS;
  const raw = layout.slots || layout.positions || layout;
  if (!Array.isArray(raw) || !raw.length) return DEFAULT_SLOTS;
  return raw.map((s, i) => ({
    id: String(s.id || s.slot_id || i),
    x: Number(s.x ?? s.left ?? 50),
    y: Number(s.y ?? s.top ?? 50),
    label: String(s.label || s.pos || s.position || ""),
  }));
}

function vsLine(fx, nameMap) {
  const name = (short, fallback) => {
    const s = String(short || "").trim();
    if (fallback && String(fallback).trim() && String(fallback) !== s) {
      return String(fallback).trim();
    }
    return nameMap.get(s) || nameMap.get(s.toUpperCase()) || s || "?";
  };
  return `${name(fx.home_club_short_name, fx.home_club_name)} vs ${name(
    fx.away_club_short_name,
    fx.away_club_name
  )}`;
}

function checkDot(ok, label) {
  return `<span class="md-check ${ok ? "is-in" : ""}" title="${escapeHtml(label)}">${escapeHtml(
    label
  )}${ok ? "✓" : "·"}</span>`;
}

export async function renderMatchday(root) {
  root.innerHTML = `
    <section class="screen screen-md">
      <header class="screen-head">
        <h1>Next match</h1>
        <p class="screen-sub" id="mdSub">Match, lineup and squad</p>
      </header>
      <div class="app-tabs" id="mdTabs" role="tablist">
        <button type="button" class="app-tab is-on" data-tab="match">Match</button>
        <button type="button" class="app-tab" data-tab="lineup">Lineup</button>
        <button type="button" class="app-tab" data-tab="squad">Squad</button>
      </div>
      <p class="status" id="mdStatus">Loading…</p>
      <div id="mdBody"></div>
    </section>
  `;
  const status = root.querySelector("#mdStatus");
  const body = root.querySelector("#mdBody");
  const sub = root.querySelector("#mdSub");
  let refreshTimer = null;
  let mdTab = "match";

  function applyMatchTab() {
    const titles = {
      match: "Kick-off, check-in and result",
      lineup: "Current starting lineup",
      squad: "Players available for this match",
    };
    sub.textContent = titles[mdTab] || "Match, lineup and squad";
    root.querySelectorAll("#mdTabs .app-tab").forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.tab === mdTab);
    });
    body.querySelectorAll("[data-md]").forEach((el) => {
      el.hidden = el.dataset.md !== mdTab;
    });
  }

  root.querySelector("#mdTabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    mdTab = btn.dataset.tab;
    applyMatchTab();
  });

  function clearRefresh() {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  async function paint() {
    try {
      const me = await loadMe();
      const club = me?.club_short_name || null;
      if (!club) {
        setStatus(status, "");
        body.innerHTML = `<p class="empty">No club linked to this account yet.</p>`;
        return;
      }

      const [synopsis, players, fixtures, pitchPack, nameMap] = await Promise.all([
        loadMatchdaySynopsis(),
        loadClubSquadPlayers(club),
        loadMyFixtures({ limit: 40 }),
        loadMatchdayPitchAndSquad(),
        loadClubsNameMap().catch(() => new Map()),
      ]);

      const liveFx = (synopsis.fixtures || [])[0] || null;
      const nextFx = pickNextFixture(fixtures, club);
      const focusFx = liveFx || nextFx;
      const phase = matchPhase({ synopsisFx: liveFx, nextFx });
      const focusId = liveFx?.fixture_id || liveFx?.id || nextFx?.id || null;

      const unavailable = await loadUnavailableForFixture(focusId, club);
      const ready = liveFx ? await loadCheckinReady(liveFx.fixture_id || liveFx.id) : null;

      const byId = new Map(players.map((p) => [String(p.Konami_ID), p]));
      const pitchRows = (pitchPack.squadRows || []).filter(
        (r) => String(r.slot_kind || r.kind || "") !== "bench"
      );
      const slots = slotsFromLayout(pitchPack.pitchLayout);
      const pitchPlayers = new Map();
      for (const row of pitchRows) {
        const slot =
          row.pitch_slot != null
            ? String(row.pitch_slot)
            : row.slot_id != null
              ? String(row.slot_id)
              : null;
        const pid = String(row.player_id || "");
        if (slot != null && pid) pitchPlayers.set(slot, byId.get(pid) || { Name: pid });
      }
      if (!pitchPlayers.size && pitchRows.length) {
        pitchRows
          .slice()
          .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
          .slice(0, slots.length)
          .forEach((row, i) => {
            const pid = String(row.player_id || "");
            if (pid) pitchPlayers.set(String(slots[i].id), byId.get(pid) || { Name: pid });
          });
      }

      const available = players.filter((p) => !unavailable.has(String(p.Konami_ID)));
      const outCount = players.length - available.length;
      const homeBadge = clubBadgeUrl(focusFx?.home_club_short_name || club);
      const awayBadge = clubBadgeUrl(focusFx?.away_club_short_name);

      setStatus(status, "");

      let modeBanner = "";
      if (liveFx) {
        const fid = liveFx.fixture_id || liveFx.id;
        const mins = minutesUntil(liveFx.agreed_kickoff_at);
        const koLabel =
          mins != null && mins > 0
            ? `KO in ${mins} min`
            : mins != null && mins > -90
              ? "Match window"
              : formatWhen(liveFx.agreed_kickoff_at) || "Kick-off";
        const readyOk = ready?.ok === true || ready?.ready === true;
        const readyMsg =
          ready == null
            ? ""
            : readyOk
              ? "Squad ready for check-in"
              : Array.isArray(ready?.issues)
                ? ready.issues[0]
                : ready?.reason || "Squad not ready for check-in";

        let actions = "";
        if (liveFx.can_check_in) {
          actions += `<button type="button" class="md-btn md-btn-primary" id="mdCheckIn">Check in</button>`;
        }
        if (liveFx.can_enter_result) {
          actions += `<a class="md-btn md-btn-primary" href="${escapeHtml(
            siteMatchdayHref(fid)
          )}" target="_blank" rel="noopener">Enter result</a>`;
        }
        actions += `<a class="md-btn" href="${escapeHtml(
          siteMatchdayHref(fid)
        )}" target="_blank" rel="noopener">Lineup / full Match Day</a>`;

        modeBanner = `
          <div class="md-mode ${needsMatchAction(liveFx) ? "is-action" : "is-live"}">
            <div class="md-mode-top">
              <span class="md-mode-pill">${escapeHtml(
                needsMatchAction(liveFx) ? "Action needed" : "Match Mode"
              )}</span>
              <span class="md-mode-comp">${escapeHtml(competitionLabel(liveFx))}</span>
            </div>
            <div class="md-mode-vs">
              ${
                homeBadge
                  ? `<img src="${escapeHtml(homeBadge)}" alt="" onerror="this.style.display='none'" />`
                  : ""
              }
              <div>
                <b>${escapeHtml(vsLine(liveFx, nameMap))}</b>
                <em>${escapeHtml(formatWhen(liveFx.agreed_kickoff_at) || "KO TBC")} · ${escapeHtml(
                  koLabel
                )}</em>
              </div>
              ${
                awayBadge
                  ? `<img src="${escapeHtml(awayBadge)}" alt="" onerror="this.style.display='none'" />`
                  : ""
              }
            </div>
            <div class="md-mode-checks">
              ${checkDot(liveFx.home_checked_in, "H")}
              ${checkDot(liveFx.away_checked_in, "A")}
              <span class="md-mode-status">${escapeHtml(matchStatusLine(liveFx))}</span>
            </div>
            ${
              readyMsg
                ? `<p class="md-ready ${readyOk ? "is-ok" : "is-warn"}">${escapeHtml(readyMsg)}</p>`
                : ""
            }
            <div class="md-mode-actions">${actions}</div>
          </div>
        `;
      } else if (phase === "warmup" && nextFx) {
        modeBanner = `
          <div class="md-mode is-warmup">
            <div class="md-mode-top">
              <span class="md-mode-pill">Warm-up</span>
              <span class="md-mode-comp">Within 2 hours</span>
            </div>
            <div class="md-mode-vs">
              <div>
                <b>${escapeHtml(vsLine(nextFx, nameMap))}</b>
                <em>${escapeHtml(
                  formatWhen(nextFx.agreed_kickoff_at || nextFx.kickoff_at) || "KO TBC"
                )}</em>
              </div>
            </div>
            <p class="md-ready">Confirm lineup before check-in opens (10 min before KO).</p>
            <div class="md-mode-actions">
              <a class="md-btn md-btn-primary" href="${escapeHtml(
                siteMatchdayHref(nextFx.id)
              )}" target="_blank" rel="noopener">Edit lineup</a>
            </div>
          </div>
        `;
      }

      const fxLine = focusFx
        ? `${vsLine(focusFx, nameMap)} · ${
            formatWhen(focusFx.agreed_kickoff_at || focusFx.kickoff_at) || "TBC"
          }`
        : "No upcoming fixture";

      body.innerHTML = `
        <div data-md="match">
        ${modeBanner || `<p class="empty">No live match window right now. The next fixture is listed with the lineup.</p>`}
        </div>
        <div data-md="lineup" hidden>
        <div class="md-pitch-wrap">
          <div class="football-pitch" id="appPitch" aria-label="Matchday pitch">
            <div class="pitch-center-circle"></div>
            ${slots
              .map((s) => {
                const p = pitchPlayers.get(String(s.id));
                const name = p ? p.Name || p.name || "" : "";
                return (
                  `<div class="md-slot" style="left:${Number(s.x)}%;top:${Number(s.y)}%">` +
                  `<span class="md-slot-label">${escapeHtml(s.label || "")}</span>` +
                  (name
                    ? `<span class="md-slot-name">${escapeHtml(String(name).split(" ").pop())}</span>`
                    : `<span class="md-slot-empty">+</span>`) +
                  `</div>`
                );
              })
              .join("")}
          </div>
        </div>
        </div>
        <div data-md="squad" hidden>
        <div class="md-avail-head">
          <h2>Available</h2>
          <p>${escapeHtml(fxLine)} · ${available.length}/${players.length} fit${
            outCount ? ` · ${outCount} out` : ""
          }</p>
        </div>
        <ul class="md-avail-list">
          ${
            available.length
              ? available
                  .map(
                    (p) =>
                      `<li class="md-player">` +
                      `<span class="md-pos">${escapeHtml(p.Position || "—")}</span>` +
                      `<span class="md-name">${escapeHtml(p.Name || "Player")}</span>` +
                      `<span class="md-rating">${escapeHtml(String(p.Rating ?? ""))}</span>` +
                      `</li>`
                  )
                  .join("")
              : `<li class="empty">No available players found.</li>`
          }
        </ul>
        </div>
      `;
      applyMatchTab();

      const checkBtn = body.querySelector("#mdCheckIn");
      if (checkBtn && liveFx) {
        checkBtn.addEventListener("click", async () => {
          checkBtn.disabled = true;
          checkBtn.textContent = "Checking in…";
          try {
            await fixtureCheckIn(liveFx.fixture_id || liveFx.id);
            await paint();
          } catch (err) {
            const msg = err?.message || "Could not check in.";
            if (isSquadCheckinBlockMessage(msg)) {
              window.open(
                siteMatchdayHref(liveFx.fixture_id || liveFx.id, { checkinFix: true }),
                "_blank",
                "noopener"
              );
            }
            setStatus(status, msg, true);
            checkBtn.disabled = false;
            checkBtn.textContent = "Check in";
          }
        });
      }

      clearRefresh();
      if (liveFx) {
        refreshTimer = setInterval(() => {
          void paint();
        }, 30_000);
      }
    } catch (err) {
      setStatus(status, err?.message || "Could not load matchday", true);
    }
  }

  root.addEventListener(
    "remove",
    () => {
      clearRefresh();
    },
    { once: true }
  );

  // Clear refresh when navigating away (host replaces innerHTML)
  const obs = new MutationObserver(() => {
    if (!document.body.contains(body)) {
      clearRefresh();
      obs.disconnect();
    }
  });
  obs.observe(document.body, { childList: true, subtree: true });

  await paint();
}
