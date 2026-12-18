import {
  supabase,
  initGlobal,
  isGpslAdminUser,
  fetchIsGpslModUser,
} from "./global.js?v=20261211-qual-browse";
import { getAuthUser } from "./supabase_client.js";
import { mountAvailabilityPanel } from "./owner_availability.js?v=20260930-world-tz";
import {
  ISO_DOW_LABELS,
  loadOnboardingAvailabilityContext,
  saveOnboardingWeeklyAvailability,
  setOnboardingTimezone,
} from "./match_scheduling.js";
import {
  resumeQualifyingWalkthrough,
  startQualifyingWalkthrough,
} from "./qualifying_walkthrough.js?v=20261217-qual-held";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function previewOwnerFromUrl() {
  try {
    const id = new URLSearchParams(window.location.search).get("owner");
    return id && /^[0-9a-f-]{36}$/i.test(id) ? id : "";
  } catch {
    return "";
  }
}

let state = null;
let avail = null;
let intakeMode = "pre_season";
let waitingList = null;
let staffMode = false;
let staffPreviewOwnerId = "";
let staffRoster = [];

const FRIENDLIES_CHANNEL_URL =
  "https://discord.com/channels/1483974134361886802/1572203558500311040";
const VIDEOS_CHANNEL_URL =
  "https://discord.com/channels/1483974134361886802/1572211108230463639";

function channelLink(name, url) {
  return `<a href="${url}" target="_blank" rel="noopener">${escapeHtml(name || "Discord")}</a>`;
}

/** Qualifying film checklist — staff tick the same keys on admin_qualifying. */
const RECORDING_ON_FILM = [
  "PA3 or PA4",
  "Advanced skill only",
  "Match-room settings clearly shown",
  "Manager clearly shown",
  "Subtactic clearly shown",
  "Fluid formation clearly shown",
  "Squad clearly shown",
  "Recording runs from the settings through to the ratings",
];

/** Rules the film must also prove (not just a HUD flash). */
const RECORDING_RULES = [
  "Default formations only",
  "No individual player instructions",
  "No dragging players on the formation",
];

function mixGoldGreen(t) {
  const clamped = Math.max(0, Math.min(1, t));
  const from = [255, 153, 0];
  const to = [62, 207, 110];
  const rgb = from.map((v, i) => Math.round(v + (to[i] - v) * clamped));
  return `rgb(${rgb.join(",")})`;
}

function clock(mins) {
  const h = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function availabilityLines(ctx) {
  const slots = Array.isArray(ctx?.weekly_slots) ? ctx.weekly_slots : [];
  if (!slots.length) return [];
  const byDay = new Map();
  for (const slot of slots) {
    const dow = Number(slot.iso_dow);
    const start = Number(slot.hour) * 60 + Number(slot.minute);
    if (!dow || Number.isNaN(start)) continue;
    if (!byDay.has(dow)) byDay.set(dow, []);
    byDay.get(dow).push(start);
  }
  const days = [];
  for (let dow = 1; dow <= 7; dow++) {
    const starts = (byDay.get(dow) || []).sort((a, b) => a - b);
    if (!starts.length) continue;
    const ranges = [];
    let from = starts[0];
    let to = starts[0];
    for (let i = 1; i < starts.length; i++) {
      if (starts[i] === to + 30) to = starts[i];
      else {
        ranges.push([from, to + 30]);
        from = to = starts[i];
      }
    }
    ranges.push([from, to + 30]);
    const text = ranges
      .map(([start, end]) => {
        const endLabel = end >= 24 * 60 ? "midnight" : clock(end);
        return `${clock(start)}–${endLabel}`;
      })
      .join(", ");
    days.push({ dow, text });
  }
  const groups = [];
  for (const day of days) {
    const prev = groups[groups.length - 1];
    if (prev && prev.text === day.text && prev.end === day.dow - 1) prev.end = day.dow;
    else groups.push({ start: day.dow, end: day.dow, text: day.text });
  }
  return groups.map((group) => {
    const start = ISO_DOW_LABELS[group.start - 1];
    const end = ISO_DOW_LABELS[group.end - 1];
    const label = group.start === group.end ? start : `${start}–${end}`;
    return `${label} ${group.text}`;
  });
}

function pill(done, locked) {
  if (done) {
    return `<span class="wax-stamp" aria-label="Completed"><span class="wax-text">DONE</span></span>`;
  }
  if (locked) return `<span class="pill">Locked</span>`;
  return `<span class="pill">To do</span>`;
}

function render(s) {
  const step1 = Boolean(s.step1_done);
  const step2 = Boolean(s.friendlies_done);
  const approved = Boolean(s.video_approved);
  const open = Boolean(s.video_open);
  const rejected = s.video?.status === "rejected";
  const friendlies = Array.isArray(s.friendlies) ? s.friendlies : [];
  const count = Number(s.friendly_count) || 0;

  const left = Math.max(0, 5 - count);
  const filled = Math.min(count, 5);
  const pips = Array.from({ length: 5 }, (_, i) => {
    const on = i < filled;
    const style = on
      ? ` style="--from:${mixGoldGreen(i / 4)};--to:${mixGoldGreen(Math.min(1, (i + 0.85) / 4))}"`
      : "";
    const film = i === 4;
    return `<span class="pip${film ? " film" : ""}"><i class="${on ? "on" : ""}"${style}></i>${
      film ? "<em>Film</em>" : ""
    }</span>`;
  }).join("");
  const tallyColor = filled ? mixGoldGreen((filled - 0.15) / 4) : "#ffcc66";
  const times = availabilityLines(avail);
  const tz = String(avail?.timezone || "").replace(/_/g, " ");
  const onFilmItems = RECORDING_ON_FILM.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  const ruleItems = RECORDING_RULES.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  const ordered = friendlies.slice(0, 5);
  const fifth = ordered[4] || null;
  const recordReady = Boolean(fifth);
  const recordCallout = recordReady
    ? `<p class="record-target"><span>Qualifying match 5</span><b>${escapeHtml(
        fifth.scoreline || `${fifth.played_on} · ${fifth.opponent}`
      )}</b></p>`
    : `<p class="record-target"><span>Qualifying match 5</span><b>${
        count
          ? `${left} still to play. The recording stays on match 5.`
          : "This slot is the one you film. The result appears here when it is registered."
      }</b></p>`;
  const friendlyItems = Array.from({ length: 5 }, (_, i) => {
    const match = ordered[i];
    const film = i === 4;
    const head = `<span class="slot-label">Qualifying match ${i + 1}${
      film ? `<span class="record-flag">Record this</span>` : ""
    }</span>`;
    if (!match) {
      return `<li class="match-slot${film ? " film-slot" : ""}">${head}<span class="slot-empty">Waiting for the result</span></li>`;
    }
    return `<li class="match-slot${film ? " film-slot" : ""}">${head}${
      match.scoreline ? `<span class="score">${escapeHtml(match.scoreline)}</span>` : ""
    }${escapeHtml(match.played_on)} · ${escapeHtml(match.opponent)}</li>`;
  }).join("");

  const videoHref = /^https:\/\//i.test(String(s.video?.video_url || ""))
    ? String(s.video.video_url)
    : "";
  const videoLink = videoHref
    ? `<p><a href="${escapeHtml(videoHref)}" target="_blank" rel="noopener">Open recording</a></p>`
    : "";
  const friendlyDue = formatWhen(s.friendly_deadline);
  const videoDue = formatWhen(s.video_deadline);
  const restarted = Number(s.qualifying_resets) > 0;
  const friendlyDeadline = friendlyDue
    ? `<ul class="step-todo">
         <li>All five have to be registered by <b>${escapeHtml(friendlyDue)}</b>.</li>
         <li>${
           restarted
             ? "The previous attempt ran out, so these 7 days started again."
             : "That is 7 days from the account being created."
         }</li>
         <li>Short of five, these results clear and the 7 days start again.</li>
       </ul>`
    : "";
  const videoDeadline =
    videoDue && !approved
      ? `<ul class="step-todo">
           <li>Post the film by <b>${escapeHtml(videoDue)}</b>.</li>
           <li>That is 72 hours after the 7-day deadline, once the five results are in.</li>
           <li>After that the five clear and you start again.</li>
         </ul>`
      : "";
  const code = escapeHtml(s.upload_code || "");
  const videoSubmitFields = `
    <label>Film URL
      <input id="qualVideoUrl" type="url" inputmode="url" autocomplete="off" placeholder="https://youtu.be/…, https://mega.nz/…, or https://drive.google.com/…" ${
        step2 ? "" : "disabled"
      }>
    </label>
    <button type="button" class="button" id="submitQualVideoBtn" ${step2 ? "" : "disabled"}>Post recording</button>
    <p id="qualVideoStatus" class="friendly-sub" role="status"></p>`;
  const videoBlock = approved
    ? `<div class="bring-in-block video-submit">
         <p class="friendly-sub"><b>Post your recording</b></p>
         <p class="friendly-sub">Your recording code</p>
         <p class="recording-code">${code}</p>
         <ul class="step-todo"><li>Approved. You are on the waiting list.</li></ul>
         ${videoLink}
       </div>`
    : open
      ? `<div class="bring-in-block video-submit">
           <p class="friendly-sub"><b>Post your recording</b></p>
           <p class="friendly-sub">Your recording code</p>
           <p class="recording-code">${code}</p>
           <ul class="step-todo">
             <li>Staff have this code and the film.</li>
             <li>The alert is on the admin desk.</li>
           </ul>
           ${videoLink}
         </div>`
      : `<div class="bring-in-block video-submit">
           <p class="friendly-sub"><b>Post your recording</b></p>
           <p class="friendly-sub">Your recording code</p>
           <p class="recording-code">${code}</p>
           ${
             rejected
               ? `<ul class="step-todo">
                    <li>Last video was sent back: ${escapeHtml(s.video?.review_note || "")}</li>
                    <li>The five you already logged still count.</li>
                    <li>The code above is the new one — post that with the new film.</li>
                  </ul>`
               : ""
           }
           <ul class="step-todo">
             ${
               step2
                 ? `<li>Paste a YouTube, MEGA, or Google Drive link below.</li>
                    <li>Staff get an alert with the film link.</li>
                    <li>Or post in ${channelLink(
                      s.video_channel,
                      VIDEOS_CHANNEL_URL
                    )} as <span class="code">[${code}] (film link)</span> from the Discord on your profile.</li>`
                 : `<li>Unlocks when all five friendlies are registered.</li>
                    <li>Then paste a YouTube, MEGA, or Google Drive link here.</li>
                    <li>Discord backup: ${channelLink(
                      s.video_channel,
                      VIDEOS_CHANNEL_URL
                    )} as <span class="code">[${code}] (film link)</span>.</li>`
             }
           </ul>
           ${videoSubmitFields}
         </div>`;

  const queueRows = Array.isArray(waitingList?.rows) ? waitingList.rows : [];
  const myPlace = Number(waitingList?.my_position) || 0;
  const queueTotal = Number(waitingList?.total) || queueRows.length;
  const queueItems = queueRows
    .map((row) => {
      const you = myPlace && Number(row.position) === myPlace;
      return `<li class="${you ? "you" : ""}"><span>${escapeHtml(row.position)}</span><b>${escapeHtml(
        row.owner_tag || "—"
      )}</b>${you ? "<em>You</em>" : ""}</li>`;
    })
    .join("");
  const waitingHtml = waitingList
    ? `${
        myPlace
          ? `<p class="wl-place"><b>#${myPlace}</b><span>of ${queueTotal} on the list</span></p>`
          : `<p class="wl-place"><b>${queueTotal}</b><span>waiting. You join when the recording is approved.</span></p>`
      }
      <ul class="wl-queue">${queueItems || `<li class="empty">The list is empty.</li>`}</ul>`
    : `<p>The waiting list could not be loaded.</p>`;
  const inSeason = intakeMode === "mid_season";
  const seasonTitle = s.handpick_club || inSeason ? "Handpick" : "Club auction";
  const guide = (href, label) => (approved ? `<a href="${href}">${label}</a>` : label);
  const seasonBody = s.handpick_club && !inSeason
    ? `<ul class="step-todo">
         <li>You can take <b>${escapeHtml(s.handpick_club)}</b> until ${escapeHtml(
           s.handpick_due_at
             ? new Date(s.handpick_due_at).toLocaleString("en-GB")
             : "the deadline"
         )}.</li>
         <li>After that the offer closes and you stay on the waiting list.</li>
         <li>You keep the club's cash. The old squad is released.</li>
         <li>In ${guide("GPDB.html", "GPDB")}, tick free agents. A tick is not a signing.</li>
         <li>${guide("handpick_squad.html", "Handpick Squad")} has to be green: squad size, home-grown, under-21s, a goalkeeper, the star cap, and the cash.</li>
         <li>In ${guide("MGDB.html", "MGDB")}, tick one manager.</li>
         <li>Submit the squad and the manager together. The fees leave when staff approve.</li>
       </ul>`
    : inSeason
      ? approved
        ? `<ul class="step-todo">
             <li>Pick an empty club in a division.</li>
             <li>You keep its cash. The old squad is released, then you handpick.</li>
           </ul>
           <p><button type="button" class="button" id="chooseClubBtn" data-href="waiting_list.html#wlClaimCard">Choose a club</button></p>
           <ul class="step-todo">
             <li>In ${guide("GPDB.html", "GPDB")}, tick free agents. Check the player is still in eFootball. A tick is not a signing.</li>
             <li>${guide("handpick_squad.html", "Handpick Squad")} has to be green: squad size, home-grown, under-21s, a goalkeeper, the star cap, and the cash.</li>
             <li>In ${guide("MGDB.html", "MGDB")}, tick one manager.</li>
             <li>Submit the squad and the manager together. The fees leave when staff approve.</li>
           </ul>`
        : `<ul class="step-todo">
             <li>When this opens, Choose a club takes you to the empty clubs in a division.</li>
             <li>You keep the cash. The old squad is released, then you handpick.</li>
             <li>In GPDB, tick free agents. Check the player is still in eFootball. A tick is not a signing.</li>
             <li>Handpick Squad has to be green: squad size, home-grown, under-21s, a goalkeeper, the star cap, and the cash.</li>
             <li>In MGDB, tick one manager.</li>
             <li>Submit the squad and the manager together. Staff approve. The fees leave then.</li>
           </ul>`
      : approved
        ? `<ul class="step-todo">
             <li>Between seasons you are on the next club auction.</li>
             <li>The waiting list still shows your place.</li>
           </ul>
           <p><button type="button" class="button" id="chooseClubBtn" data-href="waiting_list.html">Waiting list</button></p>
           <ul class="step-todo">
             <li>On ${guide("club_database.html", "Club Database")}, mark a first club and a backup.</li>
             <li>On ${guide("club_auction.html", "Club auction")}, bid only when that auction is open.</li>
             <li>The bid pays for the club and the stadium. What is left is your balance.</li>
             <li>Squad and manager then come through the drafts.</li>
           </ul>`
        : `<ul class="step-todo">
             <li>Between seasons the door is the club auction.</li>
             <li>When this opens you are added to the next one.</li>
             <li>On Club Database, mark a first club and a backup.</li>
             <li>The bid pays for the club and the stadium. What is left is your balance.</li>
             <li>Squad and manager then come through the drafts.</li>
           </ul>`;

  const tagShown = String(s.owner_tag || "YOURTAG");
  const tagOk = /^[A-Za-z0-9]{2,32}$/.test(tagShown);
  const pending = Array.isArray(s.pending) ? s.pending : [];
  const pendingItems = pending
    .map(
      (p) =>
        `<li><span class="score">${escapeHtml(p.scoreline || "")}</span></li>`
    )
    .join("");
  const current = !step1 ? 1 : !step2 ? 2 : !approved ? 3 : 5;
  const stepClass = (n, done, locked) =>
    `step${done ? " done" : ""}${locked ? " locked" : ""}${current === n && !done ? " current" : ""}`;

  document.getElementById("steps").innerHTML = `
    <div class="qual-steps">
    <section class="${stepClass(1, step1, false)}">
      <div class="step-head"><span class="step-no">1</span><h2>Who you are</h2>${pill(step1, false)}</div>
      <div class="step-body">
        <p class="friendly-sub"><b>Set (confirm) owner tag</b></p>
        <ul class="step-todo">
          <li>Letters and numbers only, 2 to 32 characters.</li>
          <li>While you qualify: use <a href="chat.html"><b>Chat</b></a> and browse the league <b>read only</b> (tables, cups, markets).</li>
        </ul>
        <label>Owner tag
          <input id="tagInput" type="text" maxlength="32" value="${escapeHtml(s.owner_tag || "")}">
        </label>
        <button type="button" class="button" id="saveTagBtn">Save tag</button>
        <div class="bring-in-block">
          <p class="friendly-sub"><b>When you can play${tz ? ` · ${escapeHtml(tz)}` : ""}</b></p>
          <ul class="step-todo">
            <li>Save the days and times you can play in the panel under this row.</li>
          </ul>
          ${
            times.length
              ? `<ul class="avail-summary">${times.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`
              : `<p>Times are not saved yet.</p>`
          }
        </div>
        <div id="howFoundBlock" class="bring-in-block">
          <p class="friendly-sub"><b>How did you find GPSL?</b></p>
          <ul class="step-todo">
            <li>Optional — Friend recommended unlocks their bring-in reward.</li>
            <li>Pick Reddit, Discord, Friend recommended, or Other.</li>
            <li>If a friend recommended you, choose their tag before you take a club.</li>
          </ul>
          <label>Choose one
            <select id="howFoundSelect">
              <option value="">Choose…</option>
              <option value="reddit">Reddit</option>
              <option value="discord">Discord</option>
              <option value="friend">Friend recommended</option>
              <option value="other">Other</option>
            </select>
          </label>
          <div id="friendPickWrap" hidden>
            <p>If you take a club and stay through one full GPSL season, they get ₿10,000 owner credits.</p>
            <label>Who recommended you?
              <select id="bringerSelect">
                <option value="">Loading members…</option>
              </select>
            </label>
          </div>
          <button type="button" class="button secondary" id="saveHowFoundBtn">Save</button>
          <p id="howFoundStatus" class="friendly-sub" role="status"></p>
        </div>
      </div>
    </section>
    <section class="${stepClass(2, step2, !step1)}">
      <div class="step-head"><span class="step-no">2</span><h2>Play 5 friendlies</h2>${pill(step2, !step1)}</div>
      <div class="step-body">
        <div class="friendly-tally" aria-label="${count} registered, ${left} ${left === 1 ? "fixture" : "fixtures"} left">
          <div><b style="color:${tallyColor}">${count}</b><span>registered</span></div>
          <div><b>${left}</b><span>${left === 1 ? "fixture left" : "fixtures left"}</span></div>
        </div>
        <div class="friendly-pips">${pips}</div>
        <ul class="step-todo">
          <li>Play five friendlies in ${channelLink(s.friendly_channel, FRIENDLIES_CHANNEL_URL)}.</li>
          <li>Both of you post the same line: <span class="code">@${escapeHtml(tagShown)} 2-1 @THEIRTAG</span>.</li>
          <li>Their matching post is what registers it.</li>
          <li>Friendly 5 is the one you film.</li>
          ${
            step1 || s.staff_preview
              ? ""
              : "<li>Results stay hidden until the tag and the times are saved. Games already played still count, and they appear here after that.</li>"
          }
        </ul>
        ${friendlyDeadline}
        ${
          step1 && !tagOk
            ? `<p>The tag in that line has to be letters and numbers only, 2 to 32 characters.</p>`
            : ""
        }
        <ul class="friendly-list match-slots">${friendlyItems}</ul>
        ${
          pendingItems
            ? `<p class="friendly-sub">Waiting on the other owner</p><ul class="friendly-list">${pendingItems}</ul>`
            : ""
        }
      </div>
    </section>
    <section class="${stepClass(3, approved, !step2)}">
      <div class="step-head"><span class="step-no">3</span><h2>Record friendly 5</h2>${
        open && !approved
          ? `<span class="pill">With staff</span>`
          : approved
            ? pill(true, false)
            : step2
              ? pill(false, false)
              : `<span class="pill">After 5</span>`
      }</div>
      <div class="step-body">
        ${recordCallout}
        ${videoDeadline}
        <div class="bring-in-block">
          <p class="friendly-sub"><b>Recording checklist</b></p>
          <ul class="step-todo">
            <li>10-minute match, injuries off.</li>
            <li>Start before match-room settings; stop after the player ratings.</li>
            <li>Most of the list below must be <b>clearly visible on the film</b> — staff tick each one when they review.</li>
          </ul>
          <p class="friendly-sub"><b>Must be clearly shown on the recording</b></p>
          <ul class="req">${onFilmItems}</ul>
          <p class="friendly-sub"><b>Rules the film must prove</b></p>
          <ul class="req">${ruleItems}</ul>
        </div>
        ${videoBlock}
      </div>
    </section>
    <section class="${stepClass(4, approved, !approved)}">
      <div class="step-head"><span class="step-no">4</span><h2>Join the waiting list</h2>${
        approved ? pill(true, false) : `<span class="pill">After the film</span>`
      }</div>
      <div class="step-body">
        ${
          approved
            ? `<ul class="step-todo">
                 <li>Recording approved — you are on the waiting list.</li>
                 <li>Your place in the queue is below.</li>
                 <li>Next step is the club.</li>
               </ul>${waitingHtml}`
            : `<ul class="step-todo">
                 <li>This opens when the recording is approved.</li>
                 <li>Until then this account is not on the waiting list.</li>
               </ul>`
        }
      </div>
    </section>
    <section class="${stepClass(5, false, !approved)}">
      <div class="step-head"><span class="step-no">5</span><h2>${escapeHtml(seasonTitle)}</h2>${pill(false, !approved)}</div>
      <div class="step-body">
        ${seasonBody}
      </div>
    </section>
    </div>
    ${
      step1 && !approved && !open
        ? `<section class="qual-reset">
            <h2>Start the 7 days again</h2>
            <p>Use this if the deadline is close and you want a new attempt. The friendlies logged so far are deleted, and the 7 days start again from now. Your tag and the times you can play stay.</p>
            <button type="button" class="button secondary" id="resetAttemptBtn">Reset this attempt</button>
          </section>`
        : ""
    }
    <section class="qual-avail">
      <h2>When you can play</h2>
      <p>Same step as the tag. Save both, then the friendlies already played appear on this page.</p>
      <div id="availRoot"></div>
    </section>`;

  // Always show How did you find GPSL? (even in staff preview).
  const howSel = document.getElementById("howFoundSelect");
  if (howSel) howSel.onchange = onHowFoundChange;

  if (!staffMode) {
    document.getElementById("saveTagBtn").onclick = saveTag;
    const howBtn = document.getElementById("saveHowFoundBtn");
    if (howBtn) howBtn.onclick = saveHowFound;
    const resetBtn = document.getElementById("resetAttemptBtn");
    if (resetBtn) resetBtn.onclick = resetAttempt;
    const chooseBtn = document.getElementById("chooseClubBtn");
    if (chooseBtn) {
      chooseBtn.onclick = () => {
        window.location.assign(chooseBtn.getAttribute("data-href") || "waiting_list.html");
      };
    }
    const videoBtn = document.getElementById("submitQualVideoBtn");
    if (videoBtn) videoBtn.onclick = submitQualVideo;
    paintHowFoundBlock();
  } else {
    const howBtn = document.getElementById("saveHowFoundBtn");
    if (howBtn) howBtn.disabled = true;
    if (howSel) howSel.disabled = true;
    const bringer = document.getElementById("bringerSelect");
    if (bringer) bringer.disabled = true;
    const videoBtn = document.getElementById("submitQualVideoBtn");
    if (videoBtn) videoBtn.disabled = true;
    const videoUrl = document.getElementById("qualVideoUrl");
    if (videoUrl) videoUrl.disabled = true;
  }
  const youRow = document.querySelector(".wl-queue .you");
  if (youRow?.parentElement) {
    youRow.parentElement.scrollTop = Math.max(0, youRow.offsetTop - 36);
  }
  if (!staffMode) mountAvailability();
}

function renderStaffBanner() {
  const box = document.getElementById("staffBanner");
  if (!box) return;
  if (!staffMode) {
    box.hidden = true;
    box.innerHTML = "";
    document.body.classList.remove("staff-preview");
    return;
  }
  document.body.classList.add("staff-preview");
  box.hidden = false;
  const options = staffRoster
    .map((r) => {
      const selected = r.owner_id === staffPreviewOwnerId ? " selected" : "";
      return `<option value="${escapeHtml(r.owner_id)}"${selected}>${escapeHtml(
        r.owner_tag || "—"
      )} · ${escapeHtml(r.stage || "")}</option>`;
    })
    .join("");
  const who = state?.owner_tag
    ? `Showing <b>${escapeHtml(state.owner_tag)}</b>’s journey — read only.`
    : "Pick a member to see the same five steps they see.";
  box.innerHTML = `<div class="staff-banner">
      <div>${who} Board: <a href="admin_qualifying.html">Qualifying</a>.</div>
      <label>Member
        <select id="staffOwnerSelect">
          <option value="">Choose…</option>
          ${options}
        </select>
      </label>
    </div>`;
  const sel = document.getElementById("staffOwnerSelect");
  if (sel) {
    sel.onchange = () => {
      const id = sel.value;
      const url = new URL(window.location.href);
      if (id) url.searchParams.set("owner", id);
      else url.searchParams.delete("owner");
      window.location.assign(url.pathname + url.search);
    };
  }
}

function setStatus(text, ok) {
  const el = document.getElementById("status");
  el.textContent = text || "";
  el.style.color = ok === false ? "#f88" : "#9c9";
}

async function loadStaffRoster() {
  const { data, error } = await supabase.rpc("admin_qualifying_progress");
  if (error) {
    staffRoster = [];
    return;
  }
  staffRoster = Array.isArray(data) ? data : [];
}

async function refresh() {
  staffPreviewOwnerId = previewOwnerFromUrl();
  try {
    const { data: mode } = await supabase.rpc("gpsl_owner_intake_mode");
    intakeMode = mode === "mid_season" ? "mid_season" : "pre_season";
  } catch {
    intakeMode = "pre_season";
  }

  if (staffMode) {
    await loadStaffRoster();
    if (staffPreviewOwnerId) {
      const { data, error } = await supabase.rpc("admin_qualifying_owner_state", {
        p_owner_id: staffPreviewOwnerId,
      });
      if (error) {
        setStatus(error.message, false);
        renderStaffBanner();
        return;
      }
      if (!data?.subject) {
        state = data;
        renderStaffBanner();
        document.getElementById("steps").innerHTML =
          `<p>That account is not on the qualifying journey.</p>`;
        return;
      }
      state = data;
      avail = {
        timezone: "",
        weekly_slots: [],
      };
      waitingList = null;
      if (data.video_approved) {
        try {
          const { data: list, error: listError } = await supabase.rpc("waiting_list_public");
          waitingList = listError ? null : list;
        } catch {
          waitingList = null;
        }
      }
      renderStaffBanner();
      render(data);
      return;
    }
    state = null;
    renderStaffBanner();
    document.getElementById("steps").innerHTML =
      staffRoster.length
        ? `<p>Choose a member above to open their five-step journey on this page.</p>`
        : `<p>Nobody is in qualifying right now.</p><p><a href="admin_qualifying.html">Qualifying board</a></p>`;
    return;
  }

  const { data, error } = await supabase.rpc("owner_qualifying_state");
  if (error) {
    setStatus(error.message, false);
    return;
  }
  state = data;
  try {
    avail = await loadOnboardingAvailabilityContext();
  } catch {
    avail = null;
  }
  try {
    if (data?.video_approved) {
      const { data: list, error: listError } = await supabase.rpc("waiting_list_public");
      waitingList = listError ? null : list;
    } else {
      waitingList = null;
    }
  } catch {
    waitingList = null;
  }
  renderStaffBanner();
  if (!data?.subject) {
    document.getElementById("steps").innerHTML =
      `<p>This account joined before qualifying. Use the waiting list.</p><p><a href="waiting_list.html">Waiting list</a></p>`;
    return;
  }
  render(data);
}

async function resetAttempt() {
  const ok = window.confirm(
    "Reset this attempt?\n\nThe friendlies logged so far will be deleted. The 7 days start again from now.\n\nYour tag and the times you can play stay.\n\nThis cannot be undone."
  );
  if (!ok) return;
  setStatus("Resetting this attempt…");
  const { error } = await supabase.rpc("owner_qualifying_reset_attempt");
  if (error) {
    setStatus(error.message, false);
    return;
  }
  setStatus("Attempt reset. The 7 days start again from now.", true);
  await refresh();
}

async function saveTag() {
  const tag = document.getElementById("tagInput")?.value?.trim();
  if (!tag) {
    setStatus("Enter a tag.", false);
    return;
  }
  setStatus("Saving tag…");
  const { error } = await supabase.rpc("owner_registry_set_tag", { p_tag: tag });
  if (error) {
    setStatus(error.message, false);
    return;
  }
  setStatus("Tag saved.", true);
  await refresh();
}

function setQualVideoStatus(msg, isError = false) {
  const el = document.getElementById("qualVideoStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.style.color = isError ? "#f88" : "#9c9";
}

async function submitQualVideo() {
  const url = document.getElementById("qualVideoUrl")?.value?.trim() || "";
  if (!url) {
    setQualVideoStatus("Paste a YouTube, MEGA, or Google Drive link.", true);
    return;
  }
  const btn = document.getElementById("submitQualVideoBtn");
  if (btn) btn.disabled = true;
  setQualVideoStatus("Posting recording…");
  try {
    const { data, error } = await supabase.rpc("owner_qualifying_submit_video", {
      p_video_url: url,
    });
    if (error) throw error;
    state = data;
    setQualVideoStatus("Posted. Staff have the film.");
    setStatus("Recording posted for review.", true);
    await refresh();
  } catch (err) {
    setQualVideoStatus(err?.message || "Could not post the recording.", true);
    if (btn) btn.disabled = false;
  }
}

function setHowFoundStatus(msg, isError = false) {
  const el = document.getElementById("howFoundStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.style.color = isError ? "#ff9a9a" : "";
}

function onHowFoundChange() {
  const src = document.getElementById("howFoundSelect")?.value || "";
  const wrap = document.getElementById("friendPickWrap");
  if (wrap) wrap.hidden = src !== "friend";
  if (src === "friend") loadBringerOptions();
}

async function loadBringerOptions(selectedTag = "") {
  const sel = document.getElementById("bringerSelect");
  if (!sel) return;
  if (sel.dataset.loaded === "1" && !selectedTag) return;
  try {
    const { data, error } = await supabase.rpc("owner_referral_bringer_options");
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    sel.innerHTML =
      `<option value="">Pick a member / owner…</option>` +
      rows
        .map((r) => {
          const tag = r?.tag || r;
          return `<option value="${escapeHtml(tag)}"${
            selectedTag && selectedTag === tag ? " selected" : ""
          }>${escapeHtml(tag)}</option>`;
        })
        .join("");
    sel.dataset.loaded = "1";
    if (selectedTag) sel.value = selectedTag;
  } catch (err) {
    sel.innerHTML = `<option value="">Could not load list</option>`;
    setHowFoundStatus(err?.message || "Could not load members.", true);
  }
}

async function paintHowFoundBlock() {
  const block = document.getElementById("howFoundBlock");
  const srcSel = document.getElementById("howFoundSelect");
  const btn = document.getElementById("saveHowFoundBtn");
  if (!block || !srcSel) return;
  try {
    const { data, error } = await supabase.rpc("owner_how_found_get");
    if (error) throw error;
    if (!data?.ok) return;
    const src = data.how_found || "";
    srcSel.value = src;
    const nom = data.nomination || {};
    const friendTag = nom.named ? nom.brought_by_tag || "" : "";
    onHowFoundChange();
    if (src === "friend" || friendTag) {
      await loadBringerOptions(friendTag);
      const wrap = document.getElementById("friendPickWrap");
      if (wrap) wrap.hidden = false;
      if (srcSel && !srcSel.value) srcSel.value = "friend";
    }
    if (!data.can_edit) {
      srcSel.disabled = true;
      const bringer = document.getElementById("bringerSelect");
      if (bringer) bringer.disabled = true;
      if (btn) btn.hidden = true;
      setHowFoundStatus(
        friendTag
          ? `Saved · friend recommended by ${friendTag}. Locked after taking a club.`
          : src
            ? `Saved · ${src}. Locked after taking a club.`
            : "Locked after taking a club."
      );
      return;
    }
    if (nom.named) {
      setHowFoundStatus(
        `Saved · friend recommended by ${nom.brought_by_tag || "them"}.`
      );
    } else if (src) {
      setHowFoundStatus(`Saved · ${src}.`);
    }
  } catch (err) {
    setHowFoundStatus(err?.message || "Could not load.", true);
  }
}

async function saveHowFound() {
  const src = document.getElementById("howFoundSelect")?.value || "";
  if (!src) {
    setHowFoundStatus("Pick how you found GPSL.", true);
    return;
  }
  const friendTag =
    src === "friend"
      ? document.getElementById("bringerSelect")?.value?.trim() || ""
      : "";
  if (src === "friend" && !friendTag) {
    setHowFoundStatus("Pick who recommended you.", true);
    return;
  }
  const btn = document.getElementById("saveHowFoundBtn");
  if (btn) btn.disabled = true;
  setHowFoundStatus("Saving…");
  try {
    const { data, error } = await supabase.rpc("owner_how_found_set", {
      p_source: src,
      p_brought_by_tag: friendTag || null,
    });
    if (error) throw error;
    const nom = data?.nomination;
    if (src === "friend" && nom?.brought_by_tag) {
      setHowFoundStatus(
        `Saved — ${nom.brought_by_tag} will get ₿${Number(
          data?.reward || 10000
        ).toLocaleString("en-GB")} after you take a club and stay a full season.`
      );
    } else {
      setHowFoundStatus("Saved.");
    }
    await paintHowFoundBlock();
  } catch (err) {
    setHowFoundStatus(err?.message || "Could not save.", true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function mountAvailability() {
  const root = document.getElementById("availRoot");
  if (!root) return;
  await mountAvailabilityPanel(root, {
    loadContext: loadOnboardingAvailabilityContext,
    saveWeekly: async (slots) => {
      const tzSel = document.getElementById("availTimezoneSelect");
      if (tzSel?.value) await setOnboardingTimezone(tzSel.value);
      const res = await saveOnboardingWeeklyAvailability(slots);
      if (res.ok) await refresh();
      return res;
    },
    setTimezone: async (timezone) => {
      const res = await setOnboardingTimezone(timezone);
      if (res.ok) await refresh();
      return res;
    },
    showHolidays: false,
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  await initGlobal();
  const user = await getAuthUser();
  if (!user) {
    window.location = "login.html";
    return;
  }
  staffMode = isGpslAdminUser(user) || (await fetchIsGpslModUser());
  await refresh();
  const walkSelect = document.getElementById("pageWalkthroughSelect");
  walkSelect?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (choice !== "qualify") return;
    startQualifyingWalkthrough({ fresh: true });
  });
  const walkParam = new URLSearchParams(window.location.search).get("walk");
  if (walkParam === "qualify") {
    resumeQualifyingWalkthrough();
  }
});
