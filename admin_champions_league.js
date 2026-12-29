import { initAdminPage, primeAdminPageChrome, supabase, whenDomReady } from "./admin_common.js?v=20261205-how-found";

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

function knockoutCuts(count) {
  const n = Number(count) || 0;
  if (n >= 16) return { cl: 8, el: 8 };
  if (n >= 8) return { cl: 4, el: 4 };
  if (n >= 4) return { cl: 4, el: 0 };
  return { cl: 0, el: 0 };
}

function renderAdminTable() {
  const host = document.getElementById("adminTable");
  if (!host) return;
  const live = board?.table || [];
  const entries = board?.entries || [];
  const rows = live.length
    ? live
    : entries.map((row, index) => ({
        rank: index + 1,
        name: row.name || row.club,
        club: row.club,
        mp: 0,
        gd: 0,
        pts: 0,
      }));
  if (!rows.length) {
    host.innerHTML = `<p class="cl-lead">No clubs chosen yet.</p>`;
    return;
  }
  const cuts = knockoutCuts(rows.length);
  const clEnd = cuts.cl;
  const elEnd = cuts.cl + cuts.el;
  const legend = cuts.cl
    ? `<p class="cl-cut-legend"><span><i class="cl-line-cl"></i>Champions League knockout</span>${
        cuts.el ? `<span><i class="cl-line-el"></i>Europa League knockout</span>` : ""
      }</p>`
    : "";
  host.innerHTML = `${legend}<table class="cl-table"><thead><tr><th>#</th><th>Club</th><th>P</th><th>GD</th><th>Pts</th></tr></thead><tbody>
    ${rows
      .map((row) => {
        const rank = Number(row.rank);
        const cut = rank === clEnd ? "cut-cl" : cuts.el && rank === elEnd ? "cut-el" : "";
        const note =
          rank === clEnd
            ? `<tr class="cl-zone cl-zone-cl"><td colspan="5">Champions League knockout · places 1–${clEnd}</td></tr>`
            : cuts.el && rank === elEnd
              ? `<tr class="cl-zone cl-zone-el"><td colspan="5">Europa League knockout · places ${clEnd + 1}–${elEnd}</td></tr>`
              : "";
        const gd = Number(row.gd) || 0;
        return `<tr class="${cut}">
          <td>${rank}</td>
          <td>${escapeHtml(row.name || row.club)}</td>
          <td>${row.mp ?? 0}</td>
          <td>${gd > 0 ? `+${gd}` : gd}</td>
          <td>${row.pts ?? 0}</td>
        </tr>${note}`;
      })
      .join("")}
  </tbody></table>`;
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
  const closeAt = board?.entry_closes_at
    ? new Date(board.entry_closes_at).toLocaleString("en-GB", {
        timeZone: "Europe/London",
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Wed 16 Dec, 19:00";
  document.getElementById("summary").textContent =
    `${board?.joined || 0} of ${board?.entry_cap || 0} clubs chosen. ` +
    `${pending} pending application${pending === 1 ? "" : "s"}. ` +
    `Applications are ${board?.entry_open ? "open" : "closed"} ` +
    `(cutoff ${closeAt} UK). ` +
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

  renderAdminTable();
  void renderAdminScores();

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

async function renderAdminScores() {
  const host = document.getElementById("adminScores");
  if (!host) return;
  const { data, error } = await supabase.rpc("champions_league_score_desk");
  if (error) {
    host.innerHTML = `<p class="cl-lead">Score entry is not switched on yet. Run the winter cup score SQL patch first.</p>`;
    return;
  }
  const matches = data?.matches || [];
  if (!matches.length) {
    host.innerHTML = `<p class="cl-lead">No matches yet.</p>`;
    return;
  }
  host.innerHTML = matches.map((match) => {
    const played = match.is_void
      ? " · Void"
      : match.status === "played"
        ? ` · ${match.home_goals}–${match.away_goals}`
        : "";
    const knockout = match.phase && match.phase !== "swiss";
    const pen = knockout
      ? `<select data-admin-pen="${match.fixture_id}">
          <option value="">Pens if level</option>
          <option value="${escapeHtml(match.home)}">${escapeHtml(match.home_name || match.home)}</option>
          <option value="${escapeHtml(match.away)}">${escapeHtml(match.away_name || match.away)}</option>
        </select>`
      : "";
    const canVoid = match.status !== "played" && !match.is_void;
    const voidBtn = canVoid
      ? `<button type="button" data-admin-void="${match.fixture_id}">Void</button>`
      : "";
    return `<div class="cl-row" style="margin-top:8px">
      <span>${escapeHtml(match.home_name || match.home)} v ${escapeHtml(match.away_name || match.away)}${escapeHtml(played)}</span>
      <input data-admin-home="${match.fixture_id}" type="number" min="0" max="30" style="width:4em" aria-label="Home goals">
      <input data-admin-away="${match.fixture_id}" type="number" min="0" max="30" style="width:4em" aria-label="Away goals">
      ${pen}
      <button type="button" data-admin-save="${match.fixture_id}">Set score</button>
      ${voidBtn}
    </div>`;
  }).join("");
  host.querySelectorAll("[data-admin-save]").forEach((btn) => {
    btn.addEventListener("click", () => saveAdminScore(btn.dataset.adminSave));
  });
  host.querySelectorAll("[data-admin-void]").forEach((btn) => {
    btn.addEventListener("click", () => voidAdminMatch(btn.dataset.adminVoid));
  });
}

async function voidAdminMatch(fixtureId) {
  if (!window.confirm("Void this unplayed match? Neither club gets the result. It counts as played on the table, with no points and no goals.")) return;
  const { error } = await supabase.rpc("champions_league_admin_void_match", {
    p_fixture_id: Number(fixtureId),
  });
  if (error) {
    setStatus(error.message || "That match was not voided.", false);
    return;
  }
  await loadBoard("Match voided. Neither club gets the result.");
}

async function saveAdminScore(fixtureId) {
  const homeRaw = document.querySelector(`[data-admin-home="${fixtureId}"]`)?.value ?? "";
  const awayRaw = document.querySelector(`[data-admin-away="${fixtureId}"]`)?.value ?? "";
  const home = Number(homeRaw);
  const away = Number(awayRaw);
  const penEl = document.querySelector(`[data-admin-pen="${fixtureId}"]`);
  const pen = penEl && home === away ? penEl.value || null : null;
  if (homeRaw === "" || awayRaw === "" || !Number.isInteger(home) || !Number.isInteger(away)) {
    setStatus("Enter both scores.", false);
    return;
  }
  try {
    const { error } = await supabase.rpc("champions_league_admin_set_score", {
      p_fixture_id: Number(fixtureId),
      p_home_goals: home,
      p_away_goals: away,
      p_pen_winner: pen,
    });
    if (error) {
      setStatus(error.message || error.details || "That score did not save.", false);
      return;
    }
  } catch (error) {
    setStatus(error?.message || "That score did not save.", false);
    return;
  }
  await loadBoard("Score saved.");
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
  window.location.assign("champions_league_draw.html?commit=1&autostart=1");
});

document.getElementById("testDraw").addEventListener("click", () => {
  const sizeRaw = document.getElementById("testDrawSize")?.value || "";
  if (sizeRaw === "commit") {
    window.location.assign("champions_league_draw.html?commit=1&autostart=1");
    return;
  }
  if (sizeRaw) {
    window.location.assign(
      `champions_league_draw.html?test=1&size=${encodeURIComponent(sizeRaw)}&autostart=1`
    );
    return;
  }
  window.location.assign("champions_league_draw.html?test=1&autostart=1");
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
