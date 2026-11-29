import { supabase, initGlobal, isGpslAdminUser } from "./global.js";
import { loadClubsMap, fullClubName, clubWithOwnerHtml } from "./clubs_lookup.js";
import { loadCurrentSeason, CUP_LABELS, loadCupBracket, cupRoundLabel } from "./competition.js";
import { applyCupPageTheme, renderCupHero } from "./trophy_assets.js?v=20261129-championship-prev";

let isAdmin = false;
let seasonId = null;
let speedMul = 1;
let running = false;
let playerOrder = [];
let byeClubs = [];
let byeMatchNos = [];
let r1Pairings = [];
let r1Byes = [];
let roundCounts = [];
let replayMode = false;

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function cupFromUrl() {
  const raw = new URLSearchParams(window.location.search).get("cup");
  if (raw === "spoon") return "bowl";
  return raw || "league_cup";
}

function isReplayMode() {
  return new URLSearchParams(window.location.search).get("replay") === "1";
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, Math.max(40, ms * speedMul)));
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function clubLabel(code) {
  return fullClubName(code) || code;
}

/** Club name + owner tag under (same pattern as league fixtures). */
function clubDrawSideHtml(code) {
  const short = String(code || "").trim();
  if (!short) return "";
  return clubWithOwnerHtml(clubLabel(short), short, "block");
}

function setStatus(msg, kind = "") {
  const el = document.getElementById("drawStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.className = `cup-draw-status${kind ? ` ${kind}` : ""}`;
}

function setAnnounce(phase, headline, sub = "") {
  document.getElementById("announcePhase").textContent = phase;
  document.getElementById("announceHeadline").textContent = headline;
  document.getElementById("announceSub").textContent = sub;
}

function shuffle(arr) {
  const list = [...arr];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function layoutBallsInBowl(codes) {
  const pit = document.getElementById("ballPit");
  pit.innerHTML = "";
  const w = pit.clientWidth || 240;
  const h = pit.clientHeight || 168;
  const ballSize = 52;

  codes.forEach((code, i) => {
    const ball = document.createElement("div");
    ball.className = "cup-draw-ball";
    ball.dataset.code = code;
    ball.innerHTML = `
      <div class="cup-draw-ball-inner">
        <div class="cup-draw-ball-face cup-draw-ball-front" aria-hidden="true"></div>
        <div class="cup-draw-ball-face cup-draw-ball-back">${escapeHtml(clubLabel(code))}</div>
      </div>`;

    const spread = Math.min(w * 0.38, 90);
    const left = w / 2 - ballSize / 2 + (Math.random() - 0.5) * spread * 2;
    const top = h - ballSize - 6 - Math.random() * Math.min(48, h * 0.28) - (i % 3) * 4;
    ball.style.left = `${Math.max(8, Math.min(w - ballSize - 8, left))}px`;
    ball.style.top = `${Math.max(h * 0.35, Math.min(h - ballSize - 4, top))}px`;
    pit.appendChild(ball);
  });
}

function getBowlExitPosition() {
  const pit = document.getElementById("ballPit");
  const w = pit.clientWidth || 240;
  const h = pit.clientHeight || 168;
  return {
    left: w / 2 - 26,
    top: h - 54,
  };
}

function moveBallToExit(ball) {
  const exit = getBowlExitPosition();
  ball.style.left = `${exit.left}px`;
  ball.style.top = `${exit.top}px`;
}

function reparentBallToStage(ball) {
  const wrap = document.querySelector(".cup-draw-bowl-wrap");
  if (!wrap || ball.parentElement === wrap) return;
  const ballRect = ball.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  ball.style.left = `${ballRect.left - wrapRect.left}px`;
  ball.style.top = `${ballRect.top - wrapRect.top}px`;
  wrap.appendChild(ball);
}

async function shakeBowl() {
  const bowl = document.getElementById("bowl");
  const spotlight = document.getElementById("spotlight");
  bowl.classList.remove("shaking");
  void bowl.offsetWidth;
  bowl.classList.add("shaking");
  spotlight.classList.add("on");
  await delay(580);
  spotlight.classList.remove("on");
}

function findBall(code) {
  return document.querySelector(`.cup-draw-ball[data-code="${CSS.escape(code)}"]`);
}

async function pickBall(code) {
  await shakeBowl();
  const ball = findBall(code);
  if (!ball) return;

  moveBallToExit(ball);
  ball.classList.add("at-exit");
  await delay(480);

  reparentBallToStage(ball);
  ball.classList.add("picked");
  await delay(220);
  ball.classList.add("revealed");
  await delay(680);

  ball.classList.add("rise");
  await delay(900);

  ball.classList.add("fly-away");
  await delay(420);
  ball.classList.add("hidden");
}

function appendTie(html) {
  const list = document.getElementById("resultsList");
  list.insertAdjacentHTML("beforeend", html);
  list.scrollTop = list.scrollHeight;
}

function renderRoundStructure(totalTeams, byeCount) {
  const players = totalTeams - byeCount;
  const r1Fixtures = Math.floor(players / 2);
  const cols = [];
  let slots = totalTeams;
  while (slots >= 2) {
    cols.push(slots / 2);
    slots /= 2;
  }

  roundCounts = cols;
  const outline = document.getElementById("bracketOutline");
  const labels = cols.map((n, i) => {
    if (i === 0) return `R1 (${r1Fixtures + byeCount} ties)`;
    return cupRoundLabel(n) || `R${i + 1}`;
  });

  outline.innerHTML = `
    <div class="cup-draw-bracket-outline">
      ${labels
        .map(
          (title, ci) => `
        <div class="cup-draw-bracket-col" data-col="${ci}">
          <div class="col-title">${escapeHtml(title)}</div>
          ${Array.from({ length: cols[ci] }, (_, si) => `<div class="cup-draw-bracket-slot" data-slot="${ci}-${si}">TBD</div>`).join("")}
        </div>`
        )
        .join("")}
    </div>`;
}

function fillBracketSlot(col, slot, label) {
  const el = document.querySelector(
    `.cup-draw-bracket-slot[data-slot="${col}-${slot}"]`
  );
  if (el) {
    el.textContent = label;
    el.classList.add("filled");
  }
}

async function loadDrawContext(cup) {
  const { data, error } = await supabase.rpc("competition_cup_byes_get", {
    p_season_id: seasonId,
    p_cup_code: cup,
  });
  if (error) throw error;

  const qualified = (data?.qualified_clubs || []).map((c) => String(c).toUpperCase());
  byeClubs = (data?.selected_byes || []).map((c) => String(c).toUpperCase());
  const requiredByes = Number(data?.required_byes) || 0;

  if (requiredByes > 0 && byeClubs.length !== requiredByes) {
    throw new Error(
      `Assign exactly ${requiredByes} bye club(s) in GPSL Admin before the draw ceremony.`
    );
  }

  const players = qualified.filter((c) => !byeClubs.includes(c));
  playerOrder = shuffle(players);

  const slots = Number(data?.first_round_slots) || qualified.length;
  renderRoundStructure(slots, byeClubs.length);

  return { qualified, requiredByes, r1Fixtures: Math.floor(players.length / 2) };
}

function buildPairingsFromBracket(nodes) {
  const r1 = nodes.filter((n) => n.round_no === 1).sort((a, b) => a.match_no - b.match_no);
  r1Pairings = [];
  r1Byes = [];

  for (const n of r1) {
    const home = n.home_club_short_name;
    const away = n.away_club_short_name;
    if (home && away) {
      r1Pairings.push({ home, away, matchNo: n.match_no });
    } else if (home && !away) {
      r1Byes.push({ club: home, matchNo: n.match_no });
    }
  }

  const playing = r1Pairings.flatMap((p) => [p.home, p.away]);
  playerOrder = playing.length ? playing : [];
  byeClubs = r1Byes.map((b) => b.club);

  const slots = Math.pow(2, Math.ceil(Math.log2(r1.length * 2)));
  renderRoundStructure(slots, r1Byes.length);
}

async function runCeremony(ctx) {
  running = true;
  document.getElementById("startBtn").disabled = true;
  document.getElementById("resultsList").innerHTML = "";

  const replayByes = replayMode ? [...r1Byes] : [];
  const replayPairs = replayMode ? [...r1Pairings] : [];
  r1Pairings = [];
  r1Byes = [];
  byeMatchNos = [];

  const r1Total = (ctx.r1Fixtures || 0) + (byeClubs.length || 0);
  const byeQueue = [...byeClubs];
  shuffleInPlace(byeQueue);

  // Scatter bye slots randomly through the opening round (not always at the top/bottom)
  if (!replayMode && byeQueue.length && r1Total > 0) {
    const slots = Array.from({ length: r1Total }, (_, i) => i + 1);
    shuffleInPlace(slots);
    byeMatchNos = slots.slice(0, byeQueue.length).sort((a, b) => a - b);
  } else if (replayMode && replayByes.length) {
    byeMatchNos = replayByes.map((b) => b.matchNo).sort((a, b) => a - b);
  }

  const byeSlotSet = new Set(byeMatchNos);
  let byeIdx = 0;
  let pairIdx = 0;

  appendTie(`<div class="cup-draw-round-label">Opening round</div>`);

  if (replayMode && (replayPairs.length || replayByes.length)) {
    const byMatch = new Map();
    for (const b of replayByes) byMatch.set(b.matchNo, { type: "bye", ...b });
    for (const t of replayPairs) byMatch.set(t.matchNo, { type: "tie", ...t });
    for (let matchNo = 1; matchNo <= r1Total; matchNo += 1) {
      const row = byMatch.get(matchNo);
      if (!row) continue;
      if (row.type === "bye") {
        setAnnounce("Bye", clubLabel(row.club), `Match ${matchNo} · bye to next round`);
        await delay(350);
        r1Byes.push({ club: row.club, matchNo });
        appendTie(`
          <div class="cup-draw-tie bye">
            <span class="match-no">M${matchNo}</span>
            ${clubDrawSideHtml(row.club)}
            <span class="vs">·</span> Bye
          </div>`);
        fillBracketSlot(0, matchNo - 1, `${clubLabel(row.club)} (bye)`);
      } else {
        setAnnounce(
          "Pairing",
          `${clubLabel(row.home)} vs ${clubLabel(row.away)}`,
          `Match ${matchNo}`
        );
        await delay(400);
        r1Pairings.push({ home: row.home, away: row.away, matchNo });
        appendTie(`
          <div class="cup-draw-tie">
            <span class="match-no">M${matchNo}</span>
            ${clubDrawSideHtml(row.home)}
            <span class="vs">vs</span>
            ${clubDrawSideHtml(row.away)}
          </div>`);
        fillBracketSlot(0, matchNo - 1, `${clubLabel(row.home)} v ${clubLabel(row.away)}`);
      }
    }
  } else {
    for (let matchNo = 1; matchNo <= r1Total; matchNo += 1) {
      if (byeSlotSet.has(matchNo)) {
        const code = byeQueue[byeIdx++];
        setAnnounce(
          "Bye draw",
          clubLabel(code),
          `Match ${matchNo} · bye to next round (${byeIdx} of ${byeQueue.length})`
        );
        if (!replayMode) await pickBall(code);
        else await delay(350);

        r1Byes.push({ club: code, matchNo });
        appendTie(`
          <div class="cup-draw-tie bye">
            <span class="match-no">M${matchNo}</span>
            ${clubDrawSideHtml(code)}
            <span class="vs">·</span> Bye
          </div>`);
        fillBracketSlot(0, matchNo - 1, `${clubLabel(code)} (bye)`);
        await delay(300);
      } else {
        const home = playerOrder[pairIdx];
        const away = playerOrder[pairIdx + 1];
        pairIdx += 2;
        if (!away) break;

        setAnnounce(
          "Pairing draw",
          `${clubLabel(home)} vs ${clubLabel(away)}`,
          `Match ${matchNo} · opening round`
        );

        if (!replayMode) {
          await pickBall(home);
          setAnnounce("Pairing draw", clubLabel(away), `Joins ${clubLabel(home)}`);
          await pickBall(away);
        } else {
          await delay(400);
        }

        r1Pairings.push({ home, away, matchNo });
        appendTie(`
          <div class="cup-draw-tie">
            <span class="match-no">M${matchNo}</span>
            ${clubDrawSideHtml(home)}
            <span class="vs">vs</span>
            ${clubDrawSideHtml(away)}
          </div>`);
        fillBracketSlot(0, matchNo - 1, `${clubLabel(home)} v ${clubLabel(away)}`);
        await delay(280);
      }
    }
  }

  setAnnounce(
    "Draw complete",
    "Opening round set",
    `${r1Pairings.length} ties${r1Byes.length ? ` · ${r1Byes.length} byes` : ""} · ${roundCounts.length} rounds total`
  );

  for (let c = 1; c < roundCounts.length; c += 1) {
    for (let s = 0; s < roundCounts[c]; s += 1) {
      fillBracketSlot(c, s, "Winner TBD");
    }
  }

  running = false;
  document.getElementById("startBtn").disabled = replayMode;

  if (isAdmin && !replayMode) {
    document.getElementById("commitBtn").hidden = false;
    setStatus("Review the draw, then confirm to save the bracket.", "ok");
  } else if (replayMode) {
    setStatus("Replay complete — this bracket is already saved.", "ok");
    document.getElementById("viewBracketBtn").hidden = false;
  }
}

async function commitDraw(cup) {
  setStatus("Saving bracket…");
  document.getElementById("commitBtn").disabled = true;

  const result =
    cup === "league_cup"
      ? await supabase.rpc("competition_draw_league_cup", {
          p_season_id: seasonId,
          p_player_order: playerOrder,
          p_bye_match_nos: byeMatchNos.length ? byeMatchNos : null,
        })
      : await supabase.rpc("competition_draw_prestige_cup", {
          p_season_id: seasonId,
          p_cup_code: cup,
          p_player_order: playerOrder,
          p_bye_match_nos: byeMatchNos.length ? byeMatchNos : null,
        });

  if (result.error) {
    setStatus(result.error.message, "error");
    document.getElementById("commitBtn").disabled = false;
    return;
  }

  setStatus("✅ Bracket saved.", "ok");
  document.getElementById("commitBtn").hidden = true;
  document.getElementById("viewBracketBtn").hidden = false;
  document.getElementById("viewBracketBtn").href = `cups.html?cup=${encodeURIComponent(cup)}`;
}

async function startDraw() {
  if (running) return;
  const cup = document.getElementById("cupSelect").value;

  try {
    setStatus("");
    document.getElementById("commitBtn").hidden = true;
    document.getElementById("viewBracketBtn").hidden = true;

    if (replayMode) {
      const nodes = await loadCupBracket(supabase, cup);
      if (!nodes.length) {
        setStatus("No bracket to replay yet — run the draw first.", "error");
        return;
      }
      buildPairingsFromBracket(nodes);
      layoutBallsInBowl([...new Set([...byeClubs, ...playerOrder])]);
      await runCeremony({ r1Fixtures: r1Pairings.length });
      return;
    }

    if (!isAdmin) {
      setStatus("Only GPSL admins can run a live draw.", "error");
      return;
    }

    const ctx = await loadDrawContext(cup);
    layoutBallsInBowl([...byeClubs, ...playerOrder]);
    setAnnounce("Mixing the bowl", `${ctx.qualified.length} clubs`, CUP_LABELS[cup] || cup);
    await shakeBowl();
    await runCeremony(ctx);
  } catch (err) {
    console.error(err);
    setStatus(err.message || "Draw failed", "error");
    running = false;
    document.getElementById("startBtn").disabled = false;
  }
}

function wireSpeed() {
  document.querySelectorAll(".cup-draw-speed button").forEach((btn) => {
    btn.addEventListener("click", () => {
      speedMul = Number(btn.dataset.speed) || 1;
      document.querySelectorAll(".cup-draw-speed button").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
    });
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  await initGlobal();
  await loadClubsMap();
  wireSpeed();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  isAdmin = isGpslAdminUser(user);
  replayMode = isReplayMode();

  const season = await loadCurrentSeason(supabase);
  seasonId = season?.id ?? null;
  if (!seasonId) {
    setStatus("No active season.", "error");
    return;
  }

  const cup = cupFromUrl();
  document.getElementById("cupSelect").value = cup;
  applyCupPageTheme(cup);
  const hero = document.getElementById("cupHero");
  if (hero) hero.innerHTML = renderCupHero(cup, CUP_LABELS[cup]);

  document.getElementById("drawTitle").textContent = replayMode
    ? `${CUP_LABELS[cup] || cup} draw replay`
    : `${CUP_LABELS[cup] || cup} live draw`;

  document.getElementById("drawMeta").textContent = replayMode
    ? "Watch the opening-round pairings revealed again from the saved bracket."
    : isAdmin
      ? "Random draw from the bowl. Byes first, then opening-round pairings. Confirm to save."
      : "Admins run the live draw. You can replay after the bracket exists.";

  if (replayMode) {
    document.getElementById("startBtn").textContent = "Replay draw";
    document.getElementById("commitBtn").hidden = true;
  } else if (!isAdmin) {
    document.getElementById("startBtn").disabled = true;
    setStatus("Live draw is admin-only. Open with ?replay=1 after the bracket is drawn.", "");
  }

  document.getElementById("cupSelect").addEventListener("change", () => {
    const c = document.getElementById("cupSelect").value;
    const u = new URL(window.location.href);
    u.searchParams.set("cup", c);
    if (replayMode) u.searchParams.set("replay", "1");
    history.replaceState(null, "", u);
    applyCupPageTheme(c);
    if (hero) hero.innerHTML = renderCupHero(c, CUP_LABELS[c]);
  });

  document.getElementById("startBtn").addEventListener("click", () => void startDraw());
  document.getElementById("commitBtn").addEventListener("click", () => {
    void commitDraw(document.getElementById("cupSelect").value);
  });
});
