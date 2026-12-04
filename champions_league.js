import { supabase, initGlobal } from "./global.js?v=20261204-champions-league";

const UK = "Europe/London";
let board = null;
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
  if (tie.status === "played" && tie.home_goals != null && tie.away_goals != null) {
    return `${tie.home_goals}–${tie.away_goals}`;
  }
  if (tie.fixture_id) return "Arrange";
  return "";
}

function tieHtml(tie) {
  const href = tie.fixture_id ? `fixture_schedule.html?fixture=${tie.fixture_id}` : "";
  const score = scoreText(tie);
  const scoreHtml = href
    ? `<a href="${href}">${escapeHtml(score)}</a>`
    : escapeHtml(score);
  return `<div class="cl-tie">
    <span>${escapeHtml(tie.home_name || tie.home)} v ${escapeHtml(tie.away_name || tie.away)}</span>
    <span class="cl-score">${scoreHtml}</span>
  </div>`;
}

function renderTies(list, hostId) {
  const host = document.getElementById(hostId);
  if (!list.length) {
    host.innerHTML = `<p class="cl-note">Not drawn yet.</p>`;
    return;
  }
  const rounds = new Map();
  list.forEach((tie) => {
    const key = `${tie.phase}-${tie.round}`;
    if (!rounds.has(key)) rounds.set(key, []);
    rounds.get(key).push(tie);
  });
  host.innerHTML = [...rounds.entries()].map(([, ties]) => {
    const label = ties[0].phase === "swiss" ? `Round ${ties[0].round}` : phaseLabel(ties[0].phase);
    return `<div class="cl-round"><h3>${escapeHtml(label)}</h3>${ties.map(tieHtml).join("")}</div>`;
  }).join("");
}

function renderField() {
  const rows = board.entries || [];
  const host = document.getElementById("field");
  if (!rows.length) {
    host.innerHTML = `<p class="cl-note">${board.joined || 0} of ${board.entry_cap} clubs. Entry ${board.entry_open ? "is open" : "is closed"}.</p>`;
    return;
  }
  host.innerHTML = `<table class="cl-table"><thead><tr><th>Seed</th><th>Club</th><th>League</th></tr></thead><tbody>
    ${rows.map((row) => `<tr>
      <td data-label="Seed">${row.seed ?? "—"}</td>
      <td data-label="Club">${escapeHtml(row.name || row.club)}</td>
      <td data-label="League">${escapeHtml(divisionLabel(row.division))}${row.place ? ` ${row.place}` : ""}</td>
    </tr>`).join("")}
  </tbody></table>`;
}

function renderTable() {
  const host = document.getElementById("table");
  const rows = board.table || [];
  if (!rows.length) {
    host.innerHTML = `<p class="cl-note">The table appears after the draw.</p>`;
    return;
  }
  const clCut = Number(board.cl_places || 0);
  const elCut = clCut + Number(board.el_places || 0);
  host.innerHTML = `<table class="cl-table"><thead><tr><th>#</th><th>Club</th><th>P</th><th>GD</th><th>Pts</th></tr></thead><tbody>
    ${rows.map((row) => {
      const cut = row.rank === clCut || (board.el_places && row.rank === elCut);
      return `<tr class="${cut ? "cut" : ""}">
        <td data-label="#">${row.rank}</td>
        <td data-label="Club">${escapeHtml(row.name || row.club)}</td>
        <td data-label="P">${row.mp}</td>
        <td data-label="GD">${row.gd > 0 ? `+${row.gd}` : row.gd}</td>
        <td data-label="Pts">${row.pts}</td>
      </tr>`;
    }).join("")}
  </tbody></table>`;
}

function renderHow() {
  const from = ukWhen(board.swiss_from);
  const swissEnd = ukWhen(board.swiss_until);
  const knockEnd = ukWhen(board.knock_until);
  document.getElementById("howCopy").textContent =
    `Entry takes an even number of clubs, up to ${board.entry_cap}. ` +
    `The six matches are drawn from the current league places: 1st in the Superleague, then 1st in Championship A, then 1st in Championship B, and the same order down the tables. ` +
    `Those matches are arranged from ${from} until ${swissEnd}. ` +
    `The knockout is played by ${knockEnd}. ` +
    `One table. With 4 or 6 clubs, the top 4 play the Champions League semi-finals. ` +
    `With 8 to 14 clubs, eight go through: the top 4 play the Champions League semi-finals and 5th to 8th play the Europa League semi-finals. ` +
    `With 16 or more, sixteen go through: the top 8 play the Champions League quarter-finals and 9th to 16th play the Europa League quarter-finals. ` +
    `The higher place is at home. A knockout draw is settled on penalties.`;
  document.getElementById("prizeCopy").innerHTML = `
    <p class="cl-note">Owner wealth, paid to the owner of the club when the tie is decided. Champions League: winner ₿10,000, runner-up ₿5,000, each semi-final loser ₿2,500. Europa League: winner ₿2,500, runner-up ₿1,000, each semi-final loser ₿500.</p>`;
}

function renderActions() {
  const join = document.getElementById("joinBtn");
  const leave = document.getElementById("leaveBtn");
  const admin = document.getElementById("adminLink");
  const open = board.entry_open && board.status !== "drawn" && board.status !== "complete";
  join.hidden = !(open && board.my_club && !board.my_joined);
  leave.hidden = !(open && board.my_joined);
  admin.hidden = !board.admin;
  if (board.my_joined && open) setStatus("Your club is in.");
  else if (!board.entry_open && board.status !== "drawn") setStatus("Entry is closed.");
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

function renderVideo() {
  const panel = document.getElementById("videoPanel");
  const player = document.getElementById("clVideo");
  const open = document.getElementById("videoOpen");
  const openLink = document.getElementById("videoOpenLink");
  if (!panel || !player) return;
  const shared = String(board?.video_url || "").trim();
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
        link.textContent = "Watch the video on OneDrive";
      }
    });
  }
  if (player.getAttribute("src") !== playable) {
    // Browsers only autoplay when muted. The viewer unmutes with the player controls.
    player.muted = true;
    player.autoplay = true;
    player.loop = true;
    player.src = playable;
    const go = player.play();
    if (go && go.catch) go.catch(() => {});
  }
  panel.hidden = false;
}

function render() {
  renderHow();
  renderActions();
  renderVideo();
  renderField();
  renderTable();
  const ties = board.ties || [];
  renderTies(ties.filter((tie) => tie.phase === "swiss"), "swiss");
  renderTies(ties.filter((tie) => tie.cup === "champions_league" && tie.phase !== "swiss"), "clKnock");
  renderTies(ties.filter((tie) => tie.cup === "europa_league"), "elKnock");
}

async function loadBoard() {
  const { data, error } = await supabase.rpc("champions_league_board");
  if (error) {
    setStatus(error.message || "Could not load the Champions League.", false);
    return;
  }
  board = data || {};
  render();
}

async function join() {
  const { error } = await supabase.rpc("champions_league_join");
  if (error) {
    setStatus(error.message || "Could not join.", false);
    return;
  }
  setStatus("You're in.");
  await loadBoard();
}

async function leave() {
  const { error } = await supabase.rpc("champions_league_leave");
  if (error) {
    setStatus(error.message || "Could not leave.", false);
    return;
  }
  setStatus("You've left.");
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
document.getElementById("leaveBtn").addEventListener("click", leave);
document.getElementById("soundBtn").addEventListener("click", toggleSound);

initGlobal().then(loadBoard);
