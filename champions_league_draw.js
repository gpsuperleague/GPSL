import { supabase, initGlobal, isGpslAdminUser } from "./global.js?v=20261205-qual-journey";
import { getAuthUser } from "./supabase_client.js";

let speedMul = 1;
let running = false;
let drawData = null;
const byClub = new Map();

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, Math.max(40, ms * speedMul)));
}

function setStatus(msg, ok = true) {
  const el = document.getElementById("drawStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.className = `cl-draw-status${ok ? "" : " err"}`;
}

function setAnnounce(phase, headline, sub = "") {
  document.getElementById("announcePhase").textContent = phase;
  document.getElementById("announceHeadline").textContent = headline;
  document.getElementById("announceSub").textContent = sub;
}

function modeFromUi() {
  return document.getElementById("modeSelect")?.value || "test";
}

function syncModeFromUrl() {
  const q = new URLSearchParams(window.location.search);
  const sel = document.getElementById("modeSelect");
  if (!sel) return;
  if (q.get("commit") === "1") sel.value = "commit";
  else if (q.get("size")) sel.value = `sim${q.get("size")}`;
  else if (q.get("test") === "1") sel.value = "test";
}

function rpcArgsForMode(mode) {
  if (mode === "test" || mode === "commit") return {};
  const n = Number(String(mode).replace("sim", ""));
  return Number.isFinite(n) && n >= 4 ? { p_simulate_count: n } : {};
}

function usesPots(data) {
  return Number(data?.clubs || 0) >= 8;
}

function ruleLabel(rule) {
  return (
    {
      home_and_away_all: "4 clubs — home and away",
      single_round_robin: "Single round-robin",
      pots_3_and_3: "Pots · 3 own + 3 other",
      pots_2_and_4: "Pots · 2 own + 4 other",
    }[rule] || rule || "—"
  );
}

function layoutBalls(pitId, seeds) {
  const pit = document.getElementById(pitId);
  if (!pit) return;
  pit.innerHTML = "";
  const w = pit.clientWidth || 220;
  const h = pit.clientHeight || 160;
  const size = 48;
  seeds.forEach((row, i) => {
    const ball = document.createElement("div");
    ball.className = "cl-draw-ball";
    ball.dataset.club = row.club;
    ball.innerHTML = `
      <div class="cl-draw-ball-inner">
        <div class="cl-draw-ball-face cl-draw-ball-front"><span class="seed-no">${escapeHtml(
          row.seed
        )}</span></div>
        <div class="cl-draw-ball-face cl-draw-ball-back">${escapeHtml(row.name || row.club)}</div>
      </div>`;
    const spread = Math.min(w * 0.36, 84);
    const left = w / 2 - size / 2 + (Math.random() - 0.5) * spread * 2;
    const top = h - size - 6 - Math.random() * Math.min(42, h * 0.26) - (i % 3) * 4;
    ball.style.left = `${Math.max(6, Math.min(w - size - 6, left))}px`;
    ball.style.top = `${Math.max(h * 0.32, Math.min(h - size - 4, top))}px`;
    pit.appendChild(ball);
  });
}

function showBowlSetup(data) {
  const pots = usesPots(data);
  document.getElementById("pot1Wrap").hidden = !pots;
  document.getElementById("pot2Wrap").hidden = !pots;
  document.getElementById("potSingleWrap").hidden = pots;
  const seeds = Array.isArray(data.seeds) ? data.seeds : [];
  if (pots) {
    layoutBalls(
      "ballPit1",
      seeds.filter((s) => Number(s.pot) === 1)
    );
    layoutBalls(
      "ballPit2",
      seeds.filter((s) => Number(s.pot) === 2)
    );
  } else {
    layoutBalls("ballPitSingle", seeds);
  }
}

async function shakeBowl(bowlId) {
  const bowl = document.getElementById(bowlId);
  if (!bowl) return;
  bowl.classList.remove("shaking");
  void bowl.offsetWidth;
  bowl.classList.add("shaking");
  await delay(560);
}

function findBall(club) {
  return document.querySelector(`.cl-draw-ball[data-club="${CSS.escape(club)}"]`);
}

function bowlIdForClub(club) {
  const seed = byClub.get(club);
  if (!usesPots(drawData)) return "bowlSingle";
  return Number(seed?.pot) === 1 ? "bowl1" : "bowl2";
}

async function revealPair(home, away) {
  const homeBall = findBall(home);
  const awayBall = findBall(away);
  await shakeBowl(bowlIdForClub(home));
  if (usesPots(drawData) && bowlIdForClub(away) !== bowlIdForClub(home)) {
    await shakeBowl(bowlIdForClub(away));
  }

  const ghosts = [];
  for (const ball of [homeBall, awayBall]) {
    if (!ball) continue;
    const ghost = ball.cloneNode(true);
    ghost.classList.add("ghost", "picked");
    const rect = ball.getBoundingClientRect();
    const stage = document.querySelector(".cl-draw-stage");
    const stageRect = stage.getBoundingClientRect();
    ghost.style.left = `${rect.left - stageRect.left}px`;
    ghost.style.top = `${rect.top - stageRect.top}px`;
    ghost.style.position = "absolute";
    stage.appendChild(ghost);
    ghosts.push(ghost);
  }

  await delay(180);
  ghosts.forEach((g) => g.classList.add("revealed"));
  await delay(520);
  ghosts.forEach((g) => g.classList.add("rise"));
  await delay(780);
  ghosts.forEach((g) => g.classList.add("fly-away"));
  await delay(380);
  ghosts.forEach((g) => g.remove());
}

function clearBoard() {
  document.getElementById("seedList").innerHTML = "";
  document.getElementById("resultsList").innerHTML = "";
}

function appendSeed(row) {
  const pot =
    row.pot != null ? `Pot ${row.pot}` : usesPots(drawData) ? "—" : "Field";
  document.getElementById("seedList").insertAdjacentHTML(
    "beforeend",
    `<div class="cl-draw-seed-row">
      <span class="seed">Seed ${escapeHtml(row.seed)}</span>
      <span class="pot-tag">${escapeHtml(pot)}</span>
      <span><b>${escapeHtml(row.name || row.club)}</b>${
        row.owner_tag ? `<br><span style="color:#889">${escapeHtml(row.owner_tag)}</span>` : ""
      }</span>
    </div>`
  );
}

function fixtureSide(club, name) {
  const seed = byClub.get(club);
  const clubName = name || club || "";
  const owner = seed?.owner_tag;
  return owner ? `${clubName} (${owner})` : clubName;
}

function appendFixture(row, index) {
  document.getElementById("resultsList").insertAdjacentHTML(
    "beforeend",
    `<div class="cl-draw-tie">
      <span class="match-no">R${escapeHtml(row.round)}.${escapeHtml(row.match)}</span>
      <span><b>${escapeHtml(fixtureSide(row.home, row.home_name))}</b></span>
      <span class="vs">v</span>
      <span><b>${escapeHtml(fixtureSide(row.away, row.away_name))}</b></span>
    </div>`
  );
  document.getElementById("resultsList").scrollTop =
    document.getElementById("resultsList").scrollHeight;
}

async function loadDrawPayload(mode) {
  const { data, error } = await supabase.rpc(
    "champions_league_admin_test_draw",
    rpcArgsForMode(mode)
  );
  if (error) throw error;
  return data;
}

async function runCeremony() {
  if (running) return;
  const mode = modeFromUi();
  running = true;
  document.getElementById("startBtn").disabled = true;
  document.getElementById("commitBtn").hidden = true;
  clearBoard();
  setStatus("Building the draw…");
  setAnnounce("Preparing", "Seeding the glass pots…", "Winter cup only — not GPSL cups.");

  try {
    drawData = await loadDrawPayload(mode);
  } catch (err) {
    setStatus(err.message || "Could not build the test draw.", false);
    running = false;
    document.getElementById("startBtn").disabled = false;
    return;
  }

  byClub.clear();
  for (const row of drawData.seeds || []) byClub.set(row.club, row);

  document.getElementById("drawMeta").textContent =
    `${drawData.simulate ? "Simulated" : "Current field"} · ${drawData.clubs} clubs · ${
      drawData.games_each
    } games each · ${ruleLabel(drawData.rule)} · separate from GPSL cups`;

  showBowlSetup(drawData);
  await delay(400);

  setAnnounce("Seeds", "Balls into the pots", usesPots(drawData) ? "Top half Pot 1 · bottom half Pot 2" : "One bowl for the field");
  document.getElementById("seedList").innerHTML =
    `<div class="cl-draw-section-label">Seeds</div>`;
  for (const row of drawData.seeds || []) {
    appendSeed(row);
    await delay(160);
  }

  await delay(500);
  setAnnounce("Fixtures", "Drawing the ties", "Each pairing rises from the glass");
  document.getElementById("resultsList").innerHTML =
    `<div class="cl-draw-section-label">Fixtures</div>`;

  let i = 0;
  for (const row of drawData.fixtures || []) {
    i += 1;
    const home = byClub.get(row.home);
    const away = byClub.get(row.away);
    setAnnounce(
      `Tie ${i} of ${drawData.fixtures.length}`,
      `${fixtureSide(row.home, row.home_name)}  v  ${fixtureSide(row.away, row.away_name)}`,
      home && away
        ? `Seed ${home.seed}${home.pot ? ` · Pot ${home.pot}` : ""}  vs  Seed ${away.seed}${
            away.pot ? ` · Pot ${away.pot}` : ""
          }`
        : ""
    );
    await revealPair(row.home, row.away);
    appendFixture(row, i);
    await delay(220);
  }

  setAnnounce(
    "Complete",
    mode === "commit" ? "Ceremony done — confirm to save" : "Test ceremony complete",
    mode === "commit"
      ? "Saving writes the real league-phase fixtures."
      : "Nothing was written. Run again or open Live field to save."
  );
  setStatus(
    mode === "commit"
      ? "Ceremony finished. Confirm & save if this field is final."
      : `Test ceremony finished · ${drawData.matches} fixtures · nothing saved.`
  );
  document.getElementById("commitBtn").hidden = mode !== "commit";
  running = false;
  document.getElementById("startBtn").disabled = false;
}

async function commitDraw() {
  if (!drawData?.ok || drawData.simulate) {
    setStatus("Run a live-field ceremony first.", false);
    return;
  }
  if (
    !window.confirm(
      "Save exactly these winter Champions League fixtures? This closes entry and marks the cup drawn."
    )
  ) {
    return;
  }
  setStatus("Saving the ceremony fixtures…");
  const { error } = await supabase.rpc("champions_league_admin_commit_draw", {
    p_payload: drawData,
  });
  if (error) {
    setStatus(error.message || "Could not save the draw.", false);
    return;
  }
  document.getElementById("commitBtn").hidden = true;
  setStatus("League-phase fixtures saved from the ceremony.");
  setAnnounce("Saved", "Fixtures are live", "Open the Champions League page for the board.");
}

document.getElementById("speedBar")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-speed]");
  if (!btn) return;
  speedMul = Number(btn.dataset.speed) || 1;
  document.querySelectorAll("#speedBar button").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
});

document.getElementById("startBtn")?.addEventListener("click", () => {
  runCeremony();
});

document.getElementById("commitBtn")?.addEventListener("click", () => {
  commitDraw();
});

document.addEventListener("DOMContentLoaded", async () => {
  await initGlobal();
  const user = await getAuthUser();
  if (!user) {
    window.location = "login.html";
    return;
  }
  if (!isGpslAdminUser(user)) {
    setStatus("Admin only.", false);
    document.getElementById("startBtn").disabled = true;
    return;
  }
  syncModeFromUrl();
  if (new URLSearchParams(window.location.search).get("autostart") === "1") {
    runCeremony();
  }
});
