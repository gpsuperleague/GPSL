import { initAdminPage, primeAdminPageChrome, supabase, whenDomReady } from "./admin_common.js?v=20261204-champions-league";

primeAdminPageChrome();

let board = null;

function setStatus(msg, ok = true) {
  const el = document.getElementById("pageStatus");
  el.textContent = msg || "";
  el.classList.toggle("err", ok === false);
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function render() {
  const cap = document.getElementById("cap");
  const current = Number(board?.entry_cap || 16);
  cap.innerHTML = "";
  for (let n = 4; n <= 30; n += 2) {
    const opt = document.createElement("option");
    opt.value = String(n);
    opt.textContent = String(n);
    if (n === current) opt.selected = true;
    cap.appendChild(opt);
  }
  const drawn = board?.status === "drawn" || board?.status === "complete";
  const apps = board?.applications || [];
  const pending = apps.filter((row) => row.status === "pending").length;
  document.getElementById("summary").textContent =
    `${board?.joined || 0} of ${board?.entry_cap || 0} clubs chosen. ` +
    `${pending} pending application${pending === 1 ? "" : "s"}. ` +
    `Applications are ${board?.entry_open ? "open" : "closed"}. ` +
    `Status: ${board?.status || "setup"}.`;
  document.getElementById("draw").disabled = drawn;
  document.getElementById("openEntry").disabled = drawn;
  document.getElementById("closeEntry").disabled = drawn;
  document.getElementById("saveCap").disabled = drawn;
  const video = document.getElementById("videoNow");
  if (video) {
    video.textContent = board?.video_url
      ? "A video link is on the Champions League page."
      : board?.video_path
        ? "An uploaded video is on the Champions League page."
        : "No video yet.";
  }
  const music = document.getElementById("musicNow");
  if (music) {
    music.textContent = board?.music_path
      ? "A track is on the Champions League page."
      : "No track yet. Music on plays the built-in loop until you upload one.";
  }
  const appHost = document.getElementById("applications");
  appHost.innerHTML = apps.length
    ? apps.map((row) => {
        const tag = escapeHtml(row.owner_tag || row.owner_id || "Unknown");
        const when = row.applied_at ? new Date(row.applied_at).toLocaleString("en-GB") : "";
        const actions = drawn || row.has_club
          ? ""
          : row.status === "pending"
            ? `<button type="button" data-approve="${row.id}">Approve</button> <button type="button" data-reject="${row.id}">Reject</button>`
            : row.status === "approved"
              ? `<button type="button" data-reject="${row.id}">Revoke approval</button>`
              : row.status === "rejected"
                ? `<button type="button" data-approve="${row.id}">Approve</button>`
                : "";
        return `<li><strong>${tag}</strong> · ${escapeHtml(row.status)}${row.has_club ? " · club chosen" : ""} · ${escapeHtml(when)} ${actions}</li>`;
      }).join("")
    : "<li>No applications yet.</li>";
  appHost.querySelectorAll("[data-approve]").forEach((btn) => {
    btn.addEventListener("click", () => decideApplication(Number(btn.dataset.approve), true));
  });
  appHost.querySelectorAll("[data-reject]").forEach((btn) => {
    btn.addEventListener("click", () => decideApplication(Number(btn.dataset.reject), false));
  });

  const clubs = board?.entries || [];
  document.getElementById("clubs").innerHTML = clubs.length
    ? clubs.map((row) => {
        const remove = drawn
          ? ""
          : `<button type="button" data-remove-owner="${row.owner_id}">Remove</button>`;
        const pot =
          row.seed && clubs.length >= 8
            ? ` · pot ${row.seed <= clubs.length / 2 ? "1" : "2"}`
            : "";
        return `<li>${row.seed ? `${row.seed}. ` : ""}${escapeHtml(row.name || row.club)}${pot} · ${escapeHtml(row.owner_tag || "—")} ${remove}</li>`;
      }).join("")
    : "<li>No clubs chosen yet.</li>";
  document.getElementById("clubs").querySelectorAll("[data-remove-owner]").forEach((btn) => {
    btn.addEventListener("click", () => removeEntry(btn.dataset.removeOwner));
  });

  const pool = board?.pool || [];
  document.getElementById("pool").innerHTML = pool.length
    ? pool.map((club) => `<li>${escapeHtml(club.name)}${club.taken ? ` · taken${club.taken_by ? ` by ${escapeHtml(club.taken_by)}` : ""}` : " · free"}</li>`).join("")
    : "<li>Pool not loaded.</li>";
}

async function decideApplication(id, approve) {
  const { error } = await supabase.rpc("champions_league_admin_decide_application", {
    p_id: id,
    p_approve: approve,
  });
  if (error) {
    setStatus(error.message || "Could not update that application.", false);
    return;
  }
  await loadBoard(approve ? "Application approved." : "Application rejected.");
}

async function removeEntry(ownerId) {
  if (!window.confirm("Remove this entrant and free their authentic club?")) return;
  const { error } = await supabase.rpc("champions_league_admin_remove_entry", {
    p_owner_id: ownerId,
  });
  if (error) {
    setStatus(error.message || "Could not remove that entrant.", false);
    return;
  }
  await loadBoard("Entrant removed.");
}

async function loadBoard(message) {
  const { data, error } = await supabase.rpc("champions_league_board");
  if (error) {
    setStatus(error.message || "Could not load the cup.", false);
    return;
  }
  board = data || {};
  render();
  if (message) setStatus(message);
}

async function run(name, args, okMessage) {
  const { error } = await supabase.rpc(name, args || {});
  if (error) {
    setStatus(error.message || "That did not save.", false);
    return;
  }
  await loadBoard(okMessage);
}

document.getElementById("saveCap").addEventListener("click", () => {
  run("champions_league_admin_set_cap", { p_cap: Number(document.getElementById("cap").value) }, "Cap saved.");
});
document.getElementById("openEntry").addEventListener("click", () => {
  run("champions_league_admin_set_entry", { p_open: true }, "Applications are open.");
});
document.getElementById("closeEntry").addEventListener("click", () => {
  run("champions_league_admin_set_entry", { p_open: false }, "Applications are closed.");
});
document.getElementById("invite").addEventListener("click", () => {
  run("champions_league_admin_invite", {}, "Invites sent.");
});
document.getElementById("draw").addEventListener("click", () => {
  if (
    !window.confirm(
      "Draw the league-phase fixtures now? Seeds use current Super League and Championship form. With 8+ clubs the field splits into two pots."
    )
  ) {
    return;
  }
  run("champions_league_admin_draw", {}, "League-phase fixtures drawn.");
});

function ruleLabel(rule) {
  return (
    {
      home_and_away_all: "4 clubs — home and away vs everyone",
      single_round_robin: "Under 8 — single round-robin",
      pots_3_and_3: "Pots — 3 from own pot, 3 from the other",
      pots_2_and_4: "Pots — 2 from own pot, 4 from the other",
    }[rule] || rule || "—"
  );
}

function renderTestDraw(data) {
  const host = document.getElementById("testDrawOut");
  if (!host) return;
  if (!data?.ok) {
    host.textContent = "No test draw yet.";
    return;
  }
  const seeds = Array.isArray(data.seeds) ? data.seeds : [];
  const fixtures = Array.isArray(data.fixtures) ? data.fixtures : [];
  host.innerHTML = `
    <p><b>${data.simulate ? "Simulated" : "Current field"}</b> · ${escapeHtml(
      String(data.clubs)
    )} clubs · ${escapeHtml(String(data.games_each))} games each · ${escapeHtml(
      String(data.matches)
    )} fixtures · ${escapeHtml(ruleLabel(data.rule))}</p>
    <p>${escapeHtml(data.note || "Test only.")}</p>
    <h3 style="color:#e8eef8;font-size:14px;margin:12px 0 6px">Seeds</h3>
    <table class="cl-test-table"><thead><tr><th>Seed</th><th>Pot</th><th>Club</th><th>Owner</th><th>GPSL</th></tr></thead>
    <tbody>${seeds
      .map(
        (row) => `<tr>
        <td>${escapeHtml(row.seed)}</td>
        <td>${escapeHtml(row.pot ?? "—")}</td>
        <td>${escapeHtml(row.name || row.club)}</td>
        <td>${escapeHtml(row.owner_tag || "—")}</td>
        <td>${escapeHtml(
          row.division
            ? `${row.division} ${row.place ?? ""}${row.pts != null ? ` · ${row.pts} pts` : ""}`
            : row.place != null
              ? `place ${row.place}`
              : "—"
        )}</td>
      </tr>`
      )
      .join("")}</tbody></table>
    <h3 style="color:#e8eef8;font-size:14px;margin:12px 0 6px">Fixtures</h3>
    <table class="cl-test-table"><thead><tr><th>R</th><th>M</th><th>Home</th><th>Away</th></tr></thead>
    <tbody>${fixtures
      .map(
        (row) => `<tr>
        <td>${escapeHtml(row.round)}</td>
        <td>${escapeHtml(row.match)}</td>
        <td>${escapeHtml(row.home_name || row.home)}</td>
        <td>${escapeHtml(row.away_name || row.away)}</td>
      </tr>`
      )
      .join("")}</tbody></table>`;
}

async function runTestDraw() {
  const sizeRaw = document.getElementById("testDrawSize")?.value || "";
  const args = sizeRaw ? { p_simulate_count: Number(sizeRaw) } : {};
  setStatus(sizeRaw ? `Simulating ${sizeRaw}…` : "Testing current field…");
  const { data, error } = await supabase.rpc("champions_league_admin_test_draw", args);
  if (error) {
    setStatus(error.message || "Test draw failed.", false);
    return;
  }
  renderTestDraw(data);
  setStatus(
    data?.simulate
      ? `Test draw ready — simulated ${data.clubs} clubs.`
      : `Test draw ready — current field (${data?.clubs || 0} clubs).`
  );
}

document.getElementById("testDraw").addEventListener("click", () => {
  runTestDraw();
});

async function uploadMusic() {
  const input = document.getElementById("musicFile");
  const file = input.files?.[0];
  if (!file) {
    setStatus("Choose an MP3 first.", false);
    return;
  }
  const name = file.name.toLowerCase();
  if (!name.endsWith(".mp3") || (file.type && file.type !== "audio/mpeg" && file.type !== "audio/mp3")) {
    setStatus("Use an MP3 file.", false);
    return;
  }
  if (file.size > 12 * 1024 * 1024) {
    setStatus("Keep the MP3 under 12 MB.", false);
    return;
  }
  const previous = board?.music_path || "";
  const path = `track-${Date.now()}.mp3`;
  setStatus("Uploading…");
  const { error } = await supabase.storage.from("champions-league").upload(path, file, {
    contentType: "audio/mpeg",
    upsert: false,
  });
  if (error) {
    setStatus(error.message || "Upload failed.", false);
    return;
  }
  const saved = await supabase.rpc("champions_league_admin_set_music", { p_path: path });
  if (saved.error) {
    await supabase.storage.from("champions-league").remove([path]);
    setStatus(saved.error.message || "That did not save.", false);
    return;
  }
  if (previous && previous !== path) {
    await supabase.storage.from("champions-league").remove([previous]);
  }
  input.value = "";
  await loadBoard("Music saved. Owners hear it from Music on.");
}

async function clearMusic() {
  const previous = board?.music_path || "";
  if (!previous) {
    setStatus("No track to remove.");
    return;
  }
  const saved = await supabase.rpc("champions_league_admin_set_music", { p_path: "" });
  if (saved.error) {
    setStatus(saved.error.message || "That did not save.", false);
    return;
  }
  await supabase.storage.from("champions-league").remove([previous]);
  await loadBoard("Music removed.");
}

document.getElementById("uploadMusic").addEventListener("click", uploadMusic);
document.getElementById("clearMusic").addEventListener("click", clearMusic);

async function uploadVideo() {
  const input = document.getElementById("videoFile");
  const file = input.files?.[0];
  if (!file) {
    setStatus("Choose a video first.", false);
    return;
  }
  const name = file.name.toLowerCase();
  const ext = name.endsWith(".webm") ? "webm" : name.endsWith(".mp4") ? "mp4" : "";
  if (!ext) {
    setStatus("Use an MP4 or WebM file.", false);
    return;
  }
  if (file.size > 50 * 1024 * 1024) {
    setStatus("Keep the video under 50 MB.", false);
    return;
  }
  const previous = board?.video_path || "";
  const path = `video-${Date.now()}.${ext}`;
  setStatus("Uploading…");
  const { error } = await supabase.storage.from("champions-league").upload(path, file, {
    contentType: ext === "webm" ? "video/webm" : "video/mp4",
    upsert: false,
  });
  if (error) {
    setStatus(error.message || "Upload failed.", false);
    return;
  }
  const saved = await supabase.rpc("champions_league_admin_set_video", { p_path: path });
  if (saved.error) {
    await supabase.storage.from("champions-league").remove([path]);
    setStatus(saved.error.message || "That did not save.", false);
    return;
  }
  if (previous && previous !== path) {
    await supabase.storage.from("champions-league").remove([previous]);
  }
  // A saved link would win over the uploaded file, so the link is cleared when a file is uploaded.
  if (board?.video_url) {
    await supabase.rpc("champions_league_admin_set_video_url", { p_url: "" });
  }
  input.value = "";
  await loadBoard("Video saved.");
}

async function clearVideo() {
  const previous = board?.video_path || "";
  if (!previous) {
    setStatus("No video to remove.");
    return;
  }
  const saved = await supabase.rpc("champions_league_admin_set_video", { p_path: "" });
  if (saved.error) {
    setStatus(saved.error.message || "That did not save.", false);
    return;
  }
  await supabase.storage.from("champions-league").remove([previous]);
  await loadBoard("Video removed.");
}

document.getElementById("uploadVideo").addEventListener("click", uploadVideo);
document.getElementById("clearVideo").addEventListener("click", clearVideo);

async function saveVideoLink() {
  const raw = document.getElementById("videoLink").value.trim();
  if (!raw) {
    setStatus("Paste the video link first.", false);
    return;
  }
  const { error } = await supabase.rpc("champions_league_admin_set_video_url", { p_url: raw });
  if (error) {
    setStatus(error.message || "That link did not save.", false);
    return;
  }
  await loadBoard("Video link saved.");
}

async function clearVideoLink() {
  if (!board?.video_url) {
    setStatus("No link to remove.");
    return;
  }
  const { error } = await supabase.rpc("champions_league_admin_set_video_url", { p_url: "" });
  if (error) {
    setStatus(error.message || "That did not save.", false);
    return;
  }
  document.getElementById("videoLink").value = "";
  await loadBoard("Video link removed.");
}

document.getElementById("saveVideoLink").addEventListener("click", saveVideoLink);
document.getElementById("clearVideoLink").addEventListener("click", clearVideoLink);

whenDomReady(async () => {
  if (!(await initAdminPage())) return;
  await loadBoard();
});
