import { supabase, initGlobal } from "./global.js?v=20261204-cl-member";

const UK = "Europe/London";
let board = null;
let scoreDesk = null;
let playedScores = [];
let scoreOpenId = null;
let scoreBusy = false;
let scoreNote = "";
let scoreNoteOk = true;
let audio = null;
let track = null;
let trackSrc = "";
let usingTrack = false;
let soundOn = false;
let soundTimer = null;
let soundNodes = [];

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setStatus(msg, ok = true) {
  const el = document.getElementById("pageStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.classList.toggle("err", ok === false);
}

function ukWhen(iso) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: UK,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function divisionLabel(code) {
  if (code === "superleague") return "Superleague";
  if (code === "championship_a") return "Championship A";
  if (code === "championship_b") return "Championship B";
  return code || "";
}

function phaseLabel(phase) {
  if (phase === "qf") return "Quarter-final";
  if (phase === "sf") return "Semi-final";
  if (phase === "final") return "Final";
  return "Match";
}

function scoreText(tie) {
  if (tie.is_void) return "Void";
  if (tie.status === "played" && tie.home_goals != null && tie.away_goals != null) {
    const pens = tie.pen_winner ? " pens" : "";
    return `${tie.home_goals}–${tie.away_goals}${pens}`;
  }
  if (tie.fixture_id) return "Not played";
  return "";
}

function sideLabel(club, owner) {
  const name = club || "";
  return owner ? `${name} (${owner})` : name;
}

function tieHtml(tie) {
  const played = tie.is_void || (tie.status === "played" && tie.home_goals != null && tie.away_goals != null);
  const score = scoreText(tie);
  const scoreHtml = `${played ? `<span class="cl-tick" aria-hidden="true">✓</span>` : ""}${escapeHtml(score)}`;
  const home = sideLabel(tie.home_name || tie.home, tie.home_owner_tag);
  const away = sideLabel(tie.away_name || tie.away, tie.away_owner_tag);
  return `<div class="cl-tie${played ? " is-played" : ""}">
    <span>${escapeHtml(home)} v ${escapeHtml(away)}</span>
    <span class="cl-score">${scoreHtml}</span>
  </div>`;
}

const EXAMPLE_SEEDS = [
  "1st in the Superleague", "1st in Championship A", "1st in Championship B", "2nd in the Superleague",
  "2nd in Championship A", "2nd in Championship B", "3rd in the Superleague", "3rd in Championship A",
];

function exampleBadge() {
  return `<p class="cl-example-tag">Example · shows how this looks once the draw is made</p>`;
}

const roundTab = { swiss: "", clKnock: "", elKnock: "" };

function previewTie(a, b) {
  return `<div class="cl-tie cl-preview-tie"><span>${escapeHtml(a)}</span><span class="cl-preview-v">v</span><span>${escapeHtml(b)}</span></div>`;
}

function ordinalPlace(rank) {
  const n = Number(rank);
  const mod100 = n % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th");
  return `${n}${suffix}`;
}

function placeSide(rank) {
  const row = tableRows().find((item) => Number(item.rank) === Number(rank));
  if (!row) return ordinalPlace(rank);
  const entry = (board?.entries || []).find((item) => item.club === row.club);
  return `${sideLabel(row.name || row.club, entry?.owner_tag || row.owner_tag)} · ${ordinalPlace(rank)}`;
}

function winnerSide(ranks) {
  return `Winner: ${ranks.map((rank) => placeSide(rank)).join(" / ")}`;
}

function knockoutPreviewGroups(hostId) {
  const count = tableRows().length || (board?.entries || []).length || 0;
  const cuts = knockoutCuts(count);
  const europa = hostId === "elKnock";
  if (europa && !cuts.el) return [];
  const first = europa ? cuts.cl + 1 : 1;
  const size = europa ? cuts.el : cuts.cl;
  if (size >= 8) {
    const qf = [
      [first, first + 7],
      [first + 1, first + 6],
      [first + 2, first + 5],
      [first + 3, first + 4],
    ];
    return [
      {
        id: "qf",
        label: "Quarter-final",
        html: qf.map(([home, away]) => previewTie(placeSide(home), placeSide(away))).join(""),
        open: true,
      },
      {
        id: "sf",
        label: "Semi-final",
        html: `${previewTie(winnerSide(qf[0]), winnerSide(qf[3]))}${previewTie(winnerSide(qf[1]), winnerSide(qf[2]))}`,
        open: true,
      },
      {
        id: "final",
        label: "Final",
        html: previewTie(
          winnerSide([...qf[0], ...qf[3]]),
          winnerSide([...qf[1], ...qf[2]])
        ),
        open: true,
      },
    ];
  }
  const sf = [
    [first, first + 3],
    [first + 1, first + 2],
  ];
  return [
    {
      id: "sf",
      label: "Semi-final",
      html: sf.map(([home, away]) => previewTie(placeSide(home), placeSide(away))).join(""),
      open: true,
    },
    {
      id: "final",
      label: "Final",
      html: previewTie(winnerSide(sf[0]), winnerSide(sf[1])),
      open: true,
    },
  ];
}

function exampleRoundGroups(hostId) {
  const s = EXAMPLE_SEEDS;
  const tie = (a, b, score) =>
    `<div class="cl-tie"><span>${escapeHtml(a)} v ${escapeHtml(b)}</span><span class="cl-score">${score}</span></div>`;
  if (hostId === "swiss") {
    return [
      {
        id: "swiss-1",
        label: "Round 1",
        html: `${tie(s[0], s[7], "2–1")}${tie(s[1], s[6], "Not played")}${tie(s[2], s[5], "Not played")}`,
        open: true,
      },
      {
        id: "swiss-2",
        label: "Round 2",
        html: `${tie(s[3], s[0], "Not played")}${tie(s[4], s[1], "Not played")}`,
        open: true,
      },
    ];
  }
  return knockoutPreviewGroups(hostId);
}

function liveRoundGroups(list) {
  const rounds = new Map();
  list.forEach((tie) => {
    const key = `${tie.phase}-${tie.round}`;
    if (!rounds.has(key)) rounds.set(key, []);
    rounds.get(key).push(tie);
  });
  return [...rounds.entries()].map(([id, ties]) => ({
    id,
    label: ties[0].phase === "swiss" ? `Round ${ties[0].round}` : phaseLabel(ties[0].phase),
    html: ties.map(tieHtml).join(""),
    open: ties.some((tie) => tie.status !== "played" && !tie.is_void),
  }));
}

function renderRoundTabs(host, groups, example) {
  if (!groups.length) {
    host.innerHTML = `<p class="cl-note">No clubs from the current table reach this knockout.</p>`;
    return;
  }
  const ids = groups.map((group) => group.id);
  let active = roundTab[host.id];
  if (!ids.includes(active)) {
    active = (groups.find((group) => group.open) || groups[0]).id;
    roundTab[host.id] = active;
  }
  const badge = example === "preview"
    ? `<p class="cl-example-tag">Current table · pairings follow these places until the group matches finish</p>`
    : exampleBadge();
  host.innerHTML = `${example ? `<div class="cl-example">${badge}` : ""}
    <div class="cl-round-tabs" role="tablist">
      ${groups
        .map(
          (group) =>
            `<button type="button" class="cl-round-tab${group.id === active ? " is-on" : ""}" role="tab" aria-selected="${
              group.id === active ? "true" : "false"
            }" data-round="${escapeHtml(group.id)}">${escapeHtml(group.label)}</button>`
        )
        .join("")}
    </div>
    ${groups
      .map(
        (group) =>
          `<div class="cl-round" data-round-panel="${escapeHtml(group.id)}"${
            group.id === active ? "" : " hidden"
          }>${stageDeadlineHtml(host.id, group.label)}${group.html}</div>`
      )
      .join("")}${example ? "</div>" : ""}`;
  host.querySelectorAll(".cl-round-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      roundTab[host.id] = btn.dataset.round;
      host.querySelectorAll(".cl-round-tab").forEach((tab) => {
        const on = tab.dataset.round === roundTab[host.id];
        tab.classList.toggle("is-on", on);
        tab.setAttribute("aria-selected", on ? "true" : "false");
      });
      host.querySelectorAll("[data-round-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.roundPanel !== roundTab[host.id];
      });
    });
  });
}

function renderTies(list, hostId) {
  const host = document.getElementById(hostId);
  if (!list.length) {
    renderRoundTabs(host, exampleRoundGroups(hostId), hostId === "swiss" ? true : "preview");
    return;
  }
  renderRoundTabs(host, liveRoundGroups(list), false);
}

function potLabel(seed, count) {
  if (!seed || !count || count < 8) return "—";
  return seed <= count / 2 ? "1" : "2";
}

function renderField() {
  const rows = board.entries || [];
  const host = document.getElementById("field");
  const count = rows.length;
  if (!rows.length) {
    const closeNote = board.entry_closes_at
      ? ` Applications close ${ukWhen(board.entry_closes_at)} UK.`
      : "";
    host.innerHTML = `<p class="cl-note">${board.joined || 0} of ${board.entry_cap} authentic clubs chosen. Applications ${board.entry_open ? "are open" : "are closed"}.${closeNote}</p>
      <div class="cl-example">${exampleBadge()}<table class="cl-table"><thead><tr><th>Seed</th><th>Pot</th><th>Club</th><th>Player</th></tr></thead><tbody>
      ${["Liverpool", "Arsenal", "Real Madrid", "Dortmund", "PSG", "Ajax", "Inter", "Benfica"].map((name, i) => `<tr><td data-label="Seed">${i + 1}</td><td data-label="Pot">${i < 4 ? "1" : "2"}</td><td data-label="Club">${name}</td><td data-label="Player">Owner tag</td></tr>`).join("")}
      </tbody></table></div>`;
    return;
  }
  host.innerHTML = `<table class="cl-table"><thead><tr><th>Seed</th><th>Pot</th><th>Club</th><th>Player</th></tr></thead><tbody>
    ${rows.map((row) => `<tr>
      <td data-label="Seed">${row.seed ?? "—"}</td>
      <td data-label="Pot">${potLabel(row.seed, count)}</td>
      <td data-label="Club">${escapeHtml(row.name || row.club)}</td>
      <td data-label="Player">${escapeHtml(row.owner_tag || "—")}</td>
    </tr>`).join("")}
  </tbody></table>`;
}

function knockoutCuts(count) {
  const n = Number(count) || 0;
  if (n >= 16) return { cl: 8, el: 8 };
  if (n >= 8) return { cl: 4, el: 4 };
  if (n >= 4) return { cl: 4, el: 0 };
  return { cl: 0, el: 0 };
}

function tableRows() {
  const live = board.table || [];
  if (live.length) return live;
  return (board.entries || []).map((row, index) => ({
    rank: index + 1,
    name: row.name || row.club,
    club: row.club,
    mp: 0,
    gd: 0,
    pts: 0,
  }));
}

function cutClass(rank, cuts) {
  if (cuts.cl && rank === cuts.cl) return "cut cut-cl";
  if (cuts.el && rank === cuts.cl + cuts.el) return "cut cut-el";
  return "";
}

function zoneNote(rank, cuts) {
  if (cuts.cl && rank === cuts.cl) {
    return `<tr class="cl-zone cl-zone-cl"><td colspan="5">Champions League knockout · places 1–${cuts.cl}</td></tr>`;
  }
  if (cuts.el && rank === cuts.cl + cuts.el) {
    return `<tr class="cl-zone cl-zone-el"><td colspan="5">Europa League knockout · places ${cuts.cl + 1}–${cuts.cl + cuts.el}</td></tr>`;
  }
  return "";
}

function renderTable() {
  const host = document.getElementById("table");
  const live = (board.table || []).length > 0;
  const rows = tableRows();
  const count = live ? rows.length : (board.entries || []).length;
  const cuts = knockoutCuts(count || board.joined || 0);
  if (!rows.length) {
    const sample = [["Seed 1", 6, "+9", 15], ["Seed 2", 6, "+6", 13], ["Seed 3", 6, "+4", 11], ["Seed 4", 6, "+2", 9], ["Seed 5", 6, "0", 7], ["Seed 6", 6, "−3", 4]];
    host.innerHTML = `<p class="cl-note">The table appears once clubs are in the field.</p>
      <div class="cl-example">${exampleBadge()}<table class="cl-table"><thead><tr><th>#</th><th>Club</th><th>P</th><th>GD</th><th>Pts</th></tr></thead><tbody>
      ${sample.map((r, i) => `<tr class="${i === 3 ? "cut cut-cl" : ""}"><td data-label="#">${i + 1}</td><td data-label="Club">${r[0]}</td><td data-label="P">${r[1]}</td><td data-label="GD">${r[2]}</td><td data-label="Pts">${r[3]}</td></tr>`).join("")}
      </tbody></table></div>`;
    return;
  }
  const pending = !live
    ? `<p class="cl-note">Clubs already in the group stage are listed here before the draw. Places stay open until matches are played. The gold line is the Champions League knockout. The orange line is the Europa League knockout.</p>`
    : `<p class="cl-note">Gold line: Champions League knockout. Orange line: Europa League knockout.</p>`;
  const legend = cuts.cl
    ? `<p class="cl-cut-legend"><span><i class="cl-line-cl"></i>Champions League knockout</span>${
        cuts.el ? `<span><i class="cl-line-el"></i>Europa League knockout</span>` : ""
      }</p>`
    : "";
  host.innerHTML = `${pending}${legend}<table class="cl-table"><thead><tr><th>#</th><th>Club</th><th>P</th><th>GD</th><th>Pts</th></tr></thead><tbody>
    ${rows.map((row) => {
      const gd = Number(row.gd) || 0;
      return `<tr class="${cutClass(Number(row.rank), cuts)}">
        <td data-label="#">${row.rank}</td>
        <td data-label="Club">${escapeHtml(row.name || row.club)}</td>
        <td data-label="P">${row.mp ?? 0}</td>
        <td data-label="GD">${gd > 0 ? `+${gd}` : gd}</td>
        <td data-label="Pts">${row.pts ?? 0}</td>
      </tr>${zoneNote(Number(row.rank), cuts)}`;
    }).join("")}
  </tbody></table>`;
}

function deadlineLine(iso) {
  const when = ukWhen(iso);
  return when ? `Deadline: ${when} UK` : "";
}

function knockoutDeadlineLine() {
  const start = ukWhen(board?.knock_from);
  const end = ukWhen(board?.knock_until);
  if (start && end) return `Starts: ${start} UK · Deadline: ${end} UK`;
  return deadlineLine(board?.knock_until);
}

function stageDeadlineHtml(hostId, stageLabel) {
  if (hostId !== "clKnock" && hostId !== "elKnock") return "";
  const line = knockoutDeadlineLine();
  if (!line) return "";
  return `<p class="cl-deadline">${escapeHtml(stageLabel)} · ${escapeHtml(line)}</p>`;
}

function renderDeadlines() {
  const swiss = document.getElementById("swissDeadline");
  const cl = document.getElementById("clKnockDeadline");
  const el = document.getElementById("elKnockDeadline");
  if (swiss) swiss.textContent = deadlineLine(board?.swiss_until);
  if (cl) cl.textContent = knockoutDeadlineLine();
  if (el) el.textContent = knockoutDeadlineLine();
}

function renderHow() {
  const from = ukWhen(board.swiss_from);
  const swissEnd = ukWhen(board.swiss_until);
  const knockStart = ukWhen(board.knock_from);
  const knockEnd = ukWhen(board.knock_until);
  const host = document.getElementById("howCopy");
  if (!host) return;
  host.innerHTML = `
    <div class="cl-how-block">
      <h3>Entry</h3>
      <p>Separate from GPSL clubs. Apply, get approved, then pick an authentic eFootball club. First approved, first pick. Field size is even, up to ${escapeHtml(board.entry_cap)}. Applications close <b>${escapeHtml(board.entry_closes_at ? ukWhen(board.entry_closes_at) : "Wed 16 Dec, 19:00")} UK</b>. Draw is after that on 16 Dec, in time for fixtures from 17 Dec.</p>
    </div>
    <div class="cl-how-block">
      <h3>Format</h3>
      <p>Seeded from your current GPSL league form. Super League and Championship sit on one ladder. With 8 or more clubs the field splits into two pots. Each club plays three from its own pot and three from the other, all different opponents, three home and three away. With 4 clubs everyone plays everyone home and away. With 6 or 7 it is a single round-robin. One table.</p>
    </div>
    <div class="cl-how-block">
      <h3>Arranging and Match Day</h3>
      <p>This cup is separate from GPSL Match Day. Arrange the kick-off between yourselves. After you play, open <b>Your matches</b> on this page and enter the score. It goes on the table at once. If the score is wrong, the other player flags it and the result is removed. No squad stats and no match video. GPSL league and the other cups still use Match Day and recordings as usual.</p>
    </div>
    <div class="cl-how-block">
      <h3>Dates · two-week window</h3>
      <p>Entry closes <b>Wed 16 Dec, 19:00 UK</b>. Draw after that on the 16th.</p>
      <ul>
        <li><b>League phase</b> ${escapeHtml(from)} → ${escapeHtml(swissEnd)} UK — play these matches in this window, then enter each score under Your matches. With 8+ clubs you play six games: finish the rest before the ${escapeHtml(swissEnd)} lock.</li>
        <li><b>Knockout</b> ${escapeHtml(knockStart)} → ${escapeHtml(knockEnd)} UK — higher table place at home; a draw goes to penalties.</li>
      </ul>
    </div>
    <div class="cl-how-block">
      <h3>Knockout</h3>
      <ul>
        <li>4–6 clubs: top 4 play Champions League semis.</li>
        <li>8–14 clubs: top 4 Champions League semis, 5th–8th Europa League semis.</li>
        <li>16+ clubs: top 8 Champions League quarters, 9th–16th Europa League quarters.</li>
        <li>Higher place is at home. A draw goes to penalties.</li>
      </ul>
    </div>
    <div class="cl-how-block">
      <h3>Prizes</h3>
      <p>Owner wealth only, paid to the applicant’s account.</p>
      <ul>
        <li>Champions League: winner ₿10,000 · runner-up ₿5,000 · each semi loser ₿2,500</li>
        <li>Europa League: winner ₿2,500 · runner-up ₿1,000 · each semi loser ₿500</li>
      </ul>
    </div>`;
}

function renderPicker() {
  const panel = document.getElementById("choosePanel");
  const host = document.getElementById("clubPicker");
  if (!panel || !host) return;
  const canChoose = !!board.can_choose;
  panel.hidden = !canChoose;
  if (!canChoose) {
    host.innerHTML = "";
    return;
  }
  const pool = board.pool || [];
  host.innerHTML = pool.map((club) => {
    const taken = !!club.taken;
    return `<button type="button" data-club-id="${club.id}" ${taken ? "disabled" : ""}>
      ${escapeHtml(club.name)}
      ${taken ? `<span class="taken">Taken${club.taken_by ? ` · ${escapeHtml(club.taken_by)}` : ""}</span>` : ""}
    </button>`;
  }).join("");
  host.querySelectorAll("button[data-club-id]:not([disabled])").forEach((btn) => {
    btn.addEventListener("click", () => chooseClub(Number(btn.dataset.clubId), btn.textContent.trim()));
  });
}

function renderActions() {
  const join = document.getElementById("joinBtn");
  const withdraw = document.getElementById("withdrawBtn");
  const leave = document.getElementById("leaveBtn");
  const admin = document.getElementById("adminLink");
  const app = board.my_application;
  join.hidden = !board.can_apply;
  withdraw.hidden = !(app && (app.status === "pending" || app.status === "approved") && !board.my_joined && board.status !== "drawn" && board.status !== "complete");
  leave.hidden = !(board.my_joined && board.status !== "drawn" && board.status !== "complete");
  admin.hidden = !board.admin;
  if (board.my_joined) setStatus(`You're in with ${board.my_club_name || board.my_club}.`);
  else if (app?.status === "approved") setStatus("Approved. Choose your authentic club.");
  else if (app?.status === "pending") setStatus("Application pending approval.");
  else if (app?.status === "rejected") setStatus("Application was not approved.");
  else if (!board.entry_open && board.status !== "drawn") {
    setStatus(
      board.entry_closes_at && new Date(board.entry_closes_at) <= new Date()
        ? `Applications closed at ${ukWhen(board.entry_closes_at)} UK.`
        : "Applications are closed."
    );
  }
  else setStatus("");
}

function mediaUrl(path) {
  const clean = String(path || "").trim();
  if (!clean) return "";
  const { data } = supabase.storage.from("champions-league").getPublicUrl(clean);
  return data?.publicUrl || "";
}

function oneDrivePlayUrl(raw) {
  const text = String(raw || "").trim();
  let url;
  try {
    url = new URL(text);
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  const host = url.hostname.toLowerCase();
  // A file attached to a GitHub release of this site plays directly.
  if (host === "github.com" && /^\/gpsuperleague\/GPSL\/releases\/download\//i.test(url.pathname)) return url.toString();
  const personal = host === "1drv.ms" || host === "onedrive.live.com";
  const sharepoint = host.endsWith(".sharepoint.com");
  if (!personal && !sharepoint) return "";
  if (sharepoint) {
    if (!url.searchParams.has("download")) url.searchParams.set("download", "1");
    return url.toString();
  }
  const b64 = btoa(text).replace(/=+$/g, "").replace(/\//g, "_").replace(/\+/g, "-");
  return `https://api.onedrive.com/v1.0/shares/u!${b64}/root/content`;
}

function youtubeId(raw) {
  let url;
  try {
    url = new URL(String(raw || "").trim());
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  const host = url.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
  let id = "";
  if (host === "youtu.be") id = url.pathname.split("/")[1] || "";
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") id = url.searchParams.get("v") || "";
    else {
      const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
      id = m ? m[1] : "";
    }
  }
  return /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : "";
}

// Sound first. If the browser refuses, start muted and switch the sound on at the first tap or key press.
function startVideo(player) {
  player.muted = false;
  const attempt = player.play();
  if (!attempt || !attempt.catch) return;
  attempt.catch(() => {
    player.muted = true;
    const retry = player.play();
    if (retry && retry.catch) retry.catch(() => {});
    const unmute = () => {
      player.muted = false;
      player.volume = 1;
      if (player.paused) {
        const again = player.play();
        if (again && again.catch) again.catch(() => {});
      }
      ["pointerdown", "keydown", "touchstart"].forEach((name) => window.removeEventListener(name, unmute, true));
    };
    ["pointerdown", "keydown", "touchstart"].forEach((name) => window.addEventListener(name, unmute, true));
  });
}

const VIDEO_HIDE_KEY = "gpsl_cl_video_hidden";

function videoHidden() {
  try {
    return localStorage.getItem(VIDEO_HIDE_KEY) === "1";
  } catch {
    return false;
  }
}

function setVideoHidden(hidden) {
  try {
    if (hidden) localStorage.setItem(VIDEO_HIDE_KEY, "1");
    else localStorage.removeItem(VIDEO_HIDE_KEY);
  } catch {
    /* private mode can refuse storage */
  }
}

function stopVideoPlayback() {
  const player = document.getElementById("clVideo");
  const frame = document.getElementById("clFrame");
  if (player) {
    player.pause();
    if (player.getAttribute("src")) {
      player.removeAttribute("src");
      player.load();
    }
  }
  if (frame && frame.getAttribute("src")) frame.removeAttribute("src");
}

function applyVideoHidden(panel) {
  const body = document.getElementById("videoBody");
  const button = document.getElementById("videoHideBtn");
  const hidden = videoHidden();
  panel.classList.toggle("cl-video-min", hidden);
  if (body) body.hidden = hidden;
  if (button) button.textContent = hidden ? "Show" : "Hide";
  if (hidden) stopVideoPlayback();
}

function wireVideoHide() {
  const button = document.getElementById("videoHideBtn");
  if (!button || button.dataset.wired) return;
  button.dataset.wired = "1";
  button.addEventListener("click", () => {
    setVideoHidden(!videoHidden());
    renderVideo();
  });
}

function renderVideo() {
  const panel = document.getElementById("videoPanel");
  const player = document.getElementById("clVideo");
  const open = document.getElementById("videoOpen");
  const openLink = document.getElementById("videoOpenLink");
  if (!panel || !player) return;
  wireVideoHide();
  if (videoHidden()) {
    const shared = String(board?.video_url || "").trim();
    const playable = shared ? oneDrivePlayUrl(shared) || youtubeId(shared) : mediaUrl(board?.video_path);
    if (!playable && !shared) {
      panel.hidden = true;
      return;
    }
    applyVideoHidden(panel);
    panel.hidden = false;
    return;
  }
  applyVideoHidden(panel);
  const shared = String(board?.video_url || "").trim();
  const frame = document.getElementById("clFrame");
  const ytId = youtubeId(shared);
  if (frame) {
    if (ytId) {
      // YouTube plays inside the page and autoplays (muted until the viewer turns the sound up).
      const src = `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&mute=1&loop=1&playlist=${ytId}&rel=0&playsinline=1&modestbranding=1`;
      if (frame.getAttribute("src") !== src) frame.src = src;
      frame.hidden = false;
      player.hidden = true;
      if (player.getAttribute("src")) {
        player.removeAttribute("src");
        player.load();
      }
      if (open && openLink) {
        open.hidden = true;
      }
      panel.hidden = false;
      return;
    }
    frame.hidden = true;
    if (frame.getAttribute("src")) frame.removeAttribute("src");
    player.hidden = false;
  }
  const playable = shared ? oneDrivePlayUrl(shared) : mediaUrl(board?.video_path);
  if (open && openLink) {
    open.hidden = !shared;
    openLink.href = shared || "#";
  }
  if (!playable) {
    panel.hidden = !shared;
    if (player.getAttribute("src")) {
      player.removeAttribute("src");
      player.load();
    }
    return;
  }
  if (!player.dataset.wired) {
    player.dataset.wired = "1";
    player.addEventListener("error", () => {
      const note = document.getElementById("videoOpen");
      const link = document.getElementById("videoOpenLink");
      if (note && link && link.getAttribute("href") !== "#") {
        note.hidden = false;
        note.classList.add("cl-note-warn");
        link.textContent = "Open the video in a new tab";
      }
    });
  }
  if (player.getAttribute("src") !== playable) {
    player.autoplay = true;
    player.loop = true;
    player.playsInline = true;
    player.src = playable;
    startVideo(player);
  }
  panel.hidden = false;
}

function clubName(match, side) {
  return side === "home" ? match.home_name || match.home : match.away_name || match.away;
}

function pendingLine(match) {
  const pens = match.pending_pen_winner
    ? ` · ${match.pending_pen_winner === match.home ? clubName(match, "home") : clubName(match, "away")} won on penalties`
    : "";
  return `${match.pending_home_goals}–${match.pending_away_goals}${pens}`;
}

function mergePlayedScores() {
  if (!board?.ties || !playedScores.length) return;
  const byId = new Map(playedScores.map((match) => [Number(match.fixture_id), match]));
  board.ties = board.ties.map((tie) => {
    const match = byId.get(Number(tie.fixture_id));
    if (!match) return tie;
    return {
      ...tie,
      status: "played",
      is_void: Boolean(match.is_void),
      home_goals: match.home_goals,
      away_goals: match.away_goals,
      pen_winner: match.pen_winner,
    };
  });
}

async function loadPlayedScores() {
  const { data, error } = await supabase.rpc("champions_league_played_scores");
  playedScores = error ? [] : data || [];
}

async function loadScoreDesk() {
  const { data, error } = await supabase.rpc("champions_league_score_desk");
  if (error) {
    scoreDesk = { missing: true, matches: [] };
    return;
  }
  scoreDesk = data || { matches: [] };
}

function scoreMatchHtml(match) {
  const title = `${clubName(match, "home")} v ${clubName(match, "away")}`;
  const knockout = match.phase && match.phase !== "swiss";
  if (match.is_void) {
    return `<div class="cl-score-match is-played"><p><span class="cl-tick" aria-hidden="true">✓</span>${escapeHtml(title)}</p><p>Void · neither club gets the result</p></div>`;
  }
  if (match.status === "played") {
    const pens = match.pen_winner
      ? ` · ${match.pen_winner === match.home ? clubName(match, "home") : clubName(match, "away")} won on penalties`
      : "";
    const flag = match.can_flag
      ? `<div class="cl-score-actions"><button type="button" data-score-flag="${match.fixture_id}">Flag discrepancy</button></div>`
      : "";
    return `<div class="cl-score-match is-played"><p><span class="cl-tick" aria-hidden="true">✓</span>${escapeHtml(title)}</p><p>${escapeHtml(`${match.home_goals}–${match.away_goals}${pens}`)}</p>${flag}</div>`;
  }
  if (Number(scoreOpenId) !== Number(match.fixture_id)) {
    return `<div class="cl-score-match">
      <p>${escapeHtml(title)}</p>
      <div class="cl-score-actions"><button type="button" class="primary" data-score-open="${match.fixture_id}">We played</button></div>
    </div>`;
  }
  const pen = knockout
    ? `<label data-pen-wrap hidden>Penalty winner
        <select data-pen>
          <option value="">Choose</option>
          <option value="${escapeHtml(match.home)}">${escapeHtml(clubName(match, "home"))}</option>
          <option value="${escapeHtml(match.away)}">${escapeHtml(clubName(match, "away"))}</option>
        </select>
      </label>`
    : "";
  return `<div class="cl-score-match" data-score-form="${match.fixture_id}" data-knockout="${knockout ? "1" : "0"}">
    <p>${escapeHtml(title)}</p>
    <div class="cl-score-form">
      <label>${escapeHtml(clubName(match, "home"))} goals <input data-home-goals type="number" min="0" max="30" inputmode="numeric"></label>
      <label>${escapeHtml(clubName(match, "away"))} goals <input data-away-goals type="number" min="0" max="30" inputmode="numeric"></label>
      ${pen}
      <button type="button" class="primary" data-score-send="${match.fixture_id}">Save score</button>
      <button type="button" data-score-close>Close</button>
    </div>
  </div>`;
}

function renderScorePanel() {
  const panel = document.getElementById("scorePanel");
  const list = document.getElementById("scoreList");
  if (!panel || !list) return;
  const mine = (scoreDesk?.matches || []).filter((match) => match.mine);
  const show = Boolean(board?.my_joined && mine.length);
  panel.hidden = !show;
  if (!show) {
    list.innerHTML = "";
    return;
  }
  const note = document.getElementById("scoreNote");
  if (note) {
    note.hidden = !scoreNote;
    note.textContent = scoreNote;
    note.classList.toggle("err", scoreNoteOk === false);
  }
  if (scoreDesk?.missing) {
    list.innerHTML = `<p class="cl-note">Score entry is not switched on yet.</p>`;
    return;
  }
  list.innerHTML = mine.map(scoreMatchHtml).join("");
  if (scoreBusy) {
    list.querySelectorAll("button").forEach((btn) => {
      btn.disabled = true;
    });
  }
  list.querySelectorAll("[data-score-form]").forEach((form) => {
    const syncPen = () => {
      const wrap = form.querySelector("[data-pen-wrap]");
      if (!wrap) return;
      const home = form.querySelector("[data-home-goals]")?.value;
      const away = form.querySelector("[data-away-goals]")?.value;
      wrap.hidden = !(home !== "" && away !== "" && Number(home) === Number(away));
    };
    form.querySelector("[data-home-goals]")?.addEventListener("input", syncPen);
    form.querySelector("[data-away-goals]")?.addEventListener("input", syncPen);
  });
}

async function refreshScores(message) {
  await loadBoard();
  if (message) setStatus(message);
}

function setScoreNote(message, ok = true) {
  scoreNote = message || "";
  scoreNoteOk = ok;
  setStatus(scoreNote, ok);
}

function scoreSaveError(error, fallback) {
  const text = [error?.message, error?.details, error?.hint]
    .map((part) => String(part || "").trim())
    .find(Boolean);
  return text || fallback;
}

async function sendScore(fixtureId) {
  if (scoreBusy) return;
  const form = document.querySelector(`[data-score-form="${fixtureId}"]`);
  const homeRaw = form?.querySelector("[data-home-goals]")?.value ?? "";
  const awayRaw = form?.querySelector("[data-away-goals]")?.value ?? "";
  const home = Number(homeRaw);
  const away = Number(awayRaw);
  const knockout = form?.dataset.knockout === "1";
  const pen = knockout && home === away ? form.querySelector("[data-pen]")?.value || null : null;
  if (homeRaw === "" || awayRaw === "" || !Number.isInteger(home) || !Number.isInteger(away)) {
    setScoreNote("Enter both scores.", false);
    renderScorePanel();
    return;
  }
  scoreBusy = true;
  setScoreNote("Saving score…");
  renderScorePanel();
  try {
    const { error } = await supabase.rpc("champions_league_report_score", {
      p_fixture_id: Number(fixtureId),
      p_home_goals: home,
      p_away_goals: away,
      p_pen_winner: pen,
    });
    scoreBusy = false;
    if (error) {
      setScoreNote(scoreSaveError(error, "That score did not save."), false);
      renderScorePanel();
      return;
    }
  } catch (error) {
    scoreBusy = false;
    setScoreNote(scoreSaveError(error, "That score did not save."), false);
    renderScorePanel();
    return;
  }
  scoreOpenId = null;
  setScoreNote("Score saved. It is on the table.");
  await refreshScores("Score saved. It is on the table.");
}

async function answerScore(rpc, fixtureId, message) {
  if (scoreBusy) return;
  scoreBusy = true;
  setScoreNote("Saving…");
  renderScorePanel();
  try {
    const { error } = await supabase.rpc(rpc, { p_fixture_id: Number(fixtureId) });
    scoreBusy = false;
    if (error) {
      setScoreNote(scoreSaveError(error, "That did not save."), false);
      renderScorePanel();
      return;
    }
  } catch (error) {
    scoreBusy = false;
    setScoreNote(scoreSaveError(error, "That did not save."), false);
    renderScorePanel();
    return;
  }
  scoreOpenId = null;
  setScoreNote(message);
  await refreshScores(message);
}

function bindScorePanel() {
  const list = document.getElementById("scoreList");
  if (!list || list.dataset.wired) return;
  list.dataset.wired = "1";
  list.addEventListener("click", (event) => {
    const btn = event.target.closest("button");
    if (!btn) return;
    if (btn.dataset.scoreOpen) {
      scoreOpenId = Number(btn.dataset.scoreOpen);
      renderScorePanel();
      return;
    }
    if (btn.dataset.scoreClose != null) {
      scoreOpenId = null;
      renderScorePanel();
      return;
    }
    if (scoreBusy) return;
    if (btn.dataset.scoreSend) void sendScore(btn.dataset.scoreSend);
    if (btn.dataset.scoreFlag) void answerScore("champions_league_flag_score", btn.dataset.scoreFlag, "Result removed. Enter the correct score.");
  });
}

function bindRefreshButtons() {
  ["scoreRefreshBtn", "tableRefreshBtn"].forEach((id) => {
    const btn = document.getElementById(id);
    if (!btn || btn.dataset.wired) return;
    btn.dataset.wired = "1";
    btn.addEventListener("click", () => {
      void refreshScores("Table and results refreshed.");
    });
  });
}

function render() {
  renderHow();
  renderDeadlines();
  renderActions();
  renderPicker();
  renderVideo();
  renderScorePanel();
  renderField();
  renderTable();
  const ties = board.ties || [];
  renderTies(ties.filter((tie) => tie.phase === "swiss"), "swiss");
  renderTies(ties.filter((tie) => tie.cup === "champions_league" && tie.phase !== "swiss"), "clKnock");
  renderTies(ties.filter((tie) => tie.cup === "europa_league"), "elKnock");
}

async function loadBoard() {
  await supabase.rpc("champions_league_advance");
  const { data, error } = await supabase.rpc("champions_league_board");
  if (error) {
    setStatus(error.message || "Could not load the Champions League.", false);
    return;
  }
  board = data || {};
  render();
  await Promise.all([loadScoreDesk(), loadPlayedScores()]);
  mergePlayedScores();
  render();
}

async function join() {
  const { error } = await supabase.rpc("champions_league_apply");
  if (error) {
    setStatus(error.message || "Could not apply.", false);
    return;
  }
  setStatus("Application sent. Waiting for approval.");
  await loadBoard();
}

async function withdrawApplication() {
  const { error } = await supabase.rpc("champions_league_withdraw_application");
  if (error) {
    setStatus(error.message || "Could not withdraw.", false);
    return;
  }
  setStatus("Application withdrawn.");
  await loadBoard();
}

async function chooseClub(clubId, label) {
  if (!window.confirm(`Choose ${label || "this club"} for the holiday cup?`)) return;
  const { error } = await supabase.rpc("champions_league_choose_club", { p_club_id: clubId });
  if (error) {
    setStatus(error.message || "Could not choose that club.", false);
    await loadBoard();
    return;
  }
  setStatus("Club locked in.");
  await loadBoard();
}

async function leave() {
  if (!window.confirm("Leave the field and free your authentic club?")) return;
  const { error } = await supabase.rpc("champions_league_leave");
  if (error) {
    setStatus(error.message || "Could not leave.", false);
    return;
  }
  setStatus("You've left the field.");
  await loadBoard();
}

function playTone(freq, when, dur, type, peak) {
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.exponentialRampToValueAtTime(peak, when + 0.06);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(when);
  osc.stop(when + dur + 0.02);
  soundNodes.push(osc);
}

function playPhrase() {
  soundNodes = [];
  const t0 = audio.currentTime + 0.05;
  const beat = 0.52;
  const melody = [329.63, 392, 440, 523.25, 493.88, 440, 392, 329.63, 349.23, 440, 523.25, 659.25, 587.33, 523.25, 493.88, 440];
  const bass = [110, 110, 87.31, 87.31, 130.81, 130.81, 82.41, 82.41];
  melody.forEach((freq, i) => {
    playTone(freq, t0 + i * beat, beat * 0.92, "triangle", 0.045);
    playTone(freq * 2, t0 + i * beat, beat * 0.7, "sine", 0.012);
  });
  bass.forEach((freq, i) => {
    playTone(freq, t0 + i * beat * 2, beat * 1.9, "sine", 0.05);
  });
  return melody.length * beat * 1000 + 600;
}

function musicUrl() {
  return mediaUrl(board?.music_path);
}

function trackFile() {
  const src = musicUrl();
  if (!src) return null;
  if (track && trackSrc === src) return track;
  if (track) track.pause();
  track = new Audio(src);
  track.loop = true;
  track.preload = "auto";
  track.volume = 0.55;
  trackSrc = src;
  return track;
}

function trackCanPlay(file) {
  return new Promise((resolve) => {
    if (file.readyState >= 2) {
      resolve(true);
      return;
    }
    const ok = () => {
      cleanup();
      resolve(true);
    };
    const bad = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      file.removeEventListener("canplay", ok);
      file.removeEventListener("error", bad);
    };
    file.addEventListener("canplay", ok);
    file.addEventListener("error", bad);
    file.load();
  });
}

function startGenerated() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  if (!audio) audio = new Ctx();
  if (audio.state === "suspended") audio.resume();
  const wait = playPhrase();
  soundTimer = window.setTimeout(() => {
    if (soundOn && !usingTrack) startGenerated();
  }, wait);
}

async function startSound() {
  soundOn = true;
  document.getElementById("soundBtn").textContent = "Music off";
  const file = trackFile();
  if (!file) {
    usingTrack = false;
    startGenerated();
    return;
  }
  const ready = await trackCanPlay(file);
  if (!soundOn) return;
  if (ready) {
    try {
      await file.play();
      usingTrack = true;
      return;
    } catch {
      usingTrack = false;
    }
  }
  usingTrack = false;
  startGenerated();
}

function stopSound() {
  soundOn = false;
  usingTrack = false;
  if (soundTimer) window.clearTimeout(soundTimer);
  soundTimer = null;
  if (track) track.pause();
  soundNodes.forEach((node) => {
    try {
      node.stop();
    } catch {
      /* already finished */
    }
  });
  soundNodes = [];
  if (audio) audio.suspend();
  document.getElementById("soundBtn").textContent = "Music on";
}

function toggleSound() {
  if (soundOn) {
    stopSound();
    return;
  }
  startSound();
}

document.getElementById("joinBtn").addEventListener("click", join);
document.getElementById("withdrawBtn")?.addEventListener("click", withdrawApplication);
document.getElementById("leaveBtn").addEventListener("click", leave);
document.getElementById("soundBtn").addEventListener("click", toggleSound);

bindScorePanel();
bindRefreshButtons();
initGlobal().then(loadBoard);
