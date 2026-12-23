import { loadMe } from "../api.js?v=20261214-app-tabs";
import { supabase } from "../supabase.js";
import { escapeHtml, setStatus } from "../util.js";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = Array.from({ length: 18 }, (_, i) => 6 + i);
const ZONES = [
  "Europe/London",
  "Europe/Dublin",
  "Europe/Lisbon",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Madrid",
  "Europe/Rome",
  "Europe/Amsterdam",
  "Europe/Warsaw",
  "Europe/Athens",
  "Europe/Istanbul",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Australia/Sydney",
];

function slotKey(isoDow, hour, minute) {
  return `${isoDow}:${hour}:${minute}`;
}

function slotsFromKeys(keys) {
  return [...keys].map((key) => {
    const [iso_dow, hour, minute] = key.split(":").map(Number);
    return { iso_dow, hour, minute };
  });
}

function dayCount(startDate, endDate) {
  const start = new Date(`${startDate}T12:00:00`);
  const end = new Date(`${endDate}T12:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
  return Math.round((end - start) / 86400000) + 1;
}

function ukRange(startsAt, endsAt) {
  const opts = { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" };
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  end.setMilliseconds(end.getMilliseconds() - 1);
  const a = start.toLocaleDateString("en-GB", opts);
  const b = end.toLocaleDateString("en-GB", opts);
  return a === b ? a : `${a} – ${b}`;
}

function holidayLabel(row) {
  if (row.is_active) return "Active";
  if (row.is_upcoming) return "Upcoming";
  if (row.is_ended) return "Ended";
  return "—";
}

async function verifyPassword(email, password) {
  if (!email || !password) return { ok: false, msg: "Enter your current password." };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { ok: false, msg: "Current password is incorrect." };
  return { ok: true };
}

export async function renderOwner(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Owner</h1>
        <p class="screen-sub" id="owSub">Account</p>
        <div class="app-tabs" id="owTabs" role="tablist">
          <button type="button" class="app-tab is-on" data-tab="account">Account</button>
          <button type="button" class="app-tab" data-tab="times">Play times</button>
          <button type="button" class="app-tab" data-tab="holiday">Holiday</button>
          <button type="button" class="app-tab" data-tab="club">Club</button>
        </div>
      </header>
      <p class="status" id="owStatus">Loading…</p>
      <div id="owBody"></div>
    </section>
  `;

  const status = root.querySelector("#owStatus");
  const body = root.querySelector("#owBody");
  const sub = root.querySelector("#owSub");

  try {
    const { data: userData } = await supabase.auth.getUser();
    const user = userData?.user;
    const me = await loadMe();
    const email = user?.email || "";
    const tag = me?.owner_tag || me?.display_tag || "";
    const hasClub = Boolean(me?.club_short_name);
    sub.textContent = tag ? `@${tag}` : email || "Account";
    setStatus(status, "");

    body.innerHTML = `
      <section class="ow-card" data-ow="account">
        <h2>Login email</h2>
        <p>${escapeHtml(email || "—")}</p>
        <label>New email <input id="owNewEmail" type="email" autocomplete="email" /></label>
        <label>Current password <input id="owEmailPass" type="password" autocomplete="current-password" /></label>
        <button type="button" class="btn btn-primary" id="owEmailBtn">Change email</button>
        <p class="ow-msg" id="owEmailMsg"></p>
      </section>

      <section class="ow-card" data-ow="account">
        <h2>Change password</h2>
        <label>Current password <input id="owCurPass" type="password" autocomplete="current-password" /></label>
        <label>New password <input id="owNewPass" type="password" autocomplete="new-password" /></label>
        <label>Confirm new password <input id="owConfirmPass" type="password" autocomplete="new-password" /></label>
        <button type="button" class="btn btn-primary" id="owPassBtn">Save password</button>
        <p class="ow-msg" id="owPassMsg"></p>
      </section>

      <section class="ow-card" data-ow="account">
        <h2>Owner tag</h2>
        <p class="muted">Discord username shown on fixtures and markets.</p>
        <label>Owner tag <input id="owTag" type="text" maxlength="64" autocomplete="off" value="${escapeHtml(tag)}" ${
          tag ? "disabled" : ""
        } /></label>
        <div class="ow-actions">
          <button type="button" class="btn" id="owTagEdit" ${tag ? "" : "hidden"}>Edit</button>
          <button type="button" class="btn btn-primary" id="owTagSave" ${tag ? "hidden" : ""}>Save</button>
        </div>
        <p class="ow-msg" id="owTagMsg"></p>
      </section>

      <section class="ow-card" data-ow="times">
        <h2>Match availability</h2>
        <p class="muted">Weekly free slots in your timezone, in 30-minute blocks.</p>
        <label>Timezone
          <select id="owTz"></select>
        </label>
        <button type="button" class="btn" id="owTzDetect">Use my device timezone</button>
        <div class="ow-days" id="owDays"></div>
        <div class="ow-slots" id="owSlots"></div>
        <p class="muted" id="owSlotCount"></p>
        <div class="ow-actions">
          <button type="button" class="btn" id="owMarkAll">Mark all</button>
          <button type="button" class="btn" id="owClearAll">Clear</button>
          <button type="button" class="btn btn-primary" id="owAvailSave">Save availability</button>
        </div>
        <p class="ow-msg" id="owAvailMsg"></p>
      </section>

      <section class="ow-card" data-ow="holiday">
        <h2>Holiday booking</h2>
        <p id="owHolQuota" class="muted">Loading allowance…</p>
        <div id="owHolList"></div>
        <label>From <input id="owHolStart" type="date" /></label>
        <label>To <input id="owHolEnd" type="date" /></label>
        <p class="muted" id="owHolDays"></p>
        <div class="ow-actions">
          <button type="button" class="btn btn-primary" id="owHolBook">Book holiday</button>
          <button type="button" class="btn" id="owHolCancelEdit" hidden>Cancel edit</button>
        </div>
        <p class="ow-msg" id="owHolMsg"></p>
      </section>

      <section class="ow-card" data-ow="club">
        <h2>GPSL match system</h2>
        <p id="owMsNote" class="muted">Loading…</p>
        <label class="ow-check"><input id="owMsOn" type="checkbox" /> GPSL match system on</label>
        <button type="button" class="btn btn-primary" id="owMsSave">Save match system</button>
        <p class="ow-msg" id="owMsMsg"></p>
      </section>

      <section class="ow-card" data-ow="club">
        <h2>Membership</h2>
        <p id="owMemSummary">${
          hasClub
            ? "You own a club. Step down to return to the waiting list."
            : "You have no club."
        }</p>
        ${
          hasClub
            ? `<label>Type step down to confirm <input id="owStepInput" type="text" autocomplete="off" /></label>
               <button type="button" class="btn ow-danger" id="owStepBtn">Step down</button>`
            : ""
        }
        <p class="ow-msg" id="owMemMsg"></p>
        <p class="muted"><a href="#page/account_deletion.html">Request account deletion</a></p>
        <p class="muted"><a href="#page/privacy_contact.html">Privacy contact</a> · <a href="#page/privacy.html">Privacy policy</a></p>
      </section>
    `;

    const showOwnerTab = (tab) => {
      body.querySelectorAll(".ow-card").forEach((card) => {
        card.hidden = card.dataset.ow !== tab;
      });
      root.querySelectorAll("#owTabs .app-tab").forEach((btn) => {
        btn.classList.toggle("is-on", btn.dataset.tab === tab);
      });
      const titles = {
        account: "Login, password and owner tag",
        times: "Weekly match availability",
        holiday: "Holiday booking",
        club: "Match system and membership",
      };
      sub.textContent = titles[tab] || (tag ? `@${tag}` : "Account");
    };
    showOwnerTab("account");
    root.querySelector("#owTabs")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tab]");
      if (!btn) return;
      showOwnerTab(btn.dataset.tab);
    });

    const msg = (id, text, err = false) => {
      const el = body.querySelector(id);
      if (!el) return;
      el.textContent = text || "";
      el.classList.toggle("is-err", Boolean(err && text));
    };

    body.querySelector("#owEmailBtn").addEventListener("click", async () => {
      const next = body.querySelector("#owNewEmail").value.trim().toLowerCase();
      const pass = body.querySelector("#owEmailPass").value;
      msg("#owEmailMsg", "");
      if (!next) return msg("#owEmailMsg", "Enter a new email address.", true);
      if (next === email.toLowerCase()) return msg("#owEmailMsg", "That is already your login email.", true);
      const verified = await verifyPassword(email, pass);
      if (!verified.ok) return msg("#owEmailMsg", verified.msg, true);
      const btn = body.querySelector("#owEmailBtn");
      btn.disabled = true;
      const { error } = await supabase.auth.updateUser(
        { email: next },
        { emailRedirectTo: new URL("index.html", window.location.href).href }
      );
      btn.disabled = false;
      if (error) return msg("#owEmailMsg", error.message || "Could not update email.", true);
      body.querySelector("#owNewEmail").value = "";
      body.querySelector("#owEmailPass").value = "";
      msg("#owEmailMsg", `Confirmation sent to ${next}. Open the link in that email to finish the change.`);
    });

    body.querySelector("#owPassBtn").addEventListener("click", async () => {
      const current = body.querySelector("#owCurPass").value;
      const next = body.querySelector("#owNewPass").value;
      const confirm = body.querySelector("#owConfirmPass").value;
      msg("#owPassMsg", "");
      if (!next || next.length < 6) return msg("#owPassMsg", "New password must be at least 6 characters.", true);
      if (next !== confirm) return msg("#owPassMsg", "New passwords do not match.", true);
      if (next === current) return msg("#owPassMsg", "Choose a different password from your current one.", true);
      const verified = await verifyPassword(email, current);
      if (!verified.ok) return msg("#owPassMsg", verified.msg, true);
      const btn = body.querySelector("#owPassBtn");
      btn.disabled = true;
      const { error } = await supabase.auth.updateUser({
        password: next,
        current_password: current,
      });
      btn.disabled = false;
      if (error) return msg("#owPassMsg", error.message || "Could not update password.", true);
      body.querySelector("#owCurPass").value = "";
      body.querySelector("#owNewPass").value = "";
      body.querySelector("#owConfirmPass").value = "";
      msg("#owPassMsg", "Password updated.");
    });

    const tagInput = body.querySelector("#owTag");
    body.querySelector("#owTagEdit")?.addEventListener("click", () => {
      tagInput.disabled = false;
      body.querySelector("#owTagEdit").hidden = true;
      body.querySelector("#owTagSave").hidden = false;
      tagInput.focus();
    });
    body.querySelector("#owTagSave").addEventListener("click", async () => {
      const value = tagInput.value.replace(/^@/, "").trim();
      if (!value) return msg("#owTagMsg", "Enter your Discord tag before saving.", true);
      const { error } = await supabase.rpc("club_owner_set_tag", { p_tag: value });
      if (error) return msg("#owTagMsg", error.message || "Could not save owner tag.", true);
      tagInput.value = value;
      tagInput.disabled = true;
      body.querySelector("#owTagEdit").hidden = false;
      body.querySelector("#owTagSave").hidden = true;
      sub.textContent = `@${value}`;
      msg("#owTagMsg", "Owner tag saved.");
    });

    const selected = new Set();
    let activeDay = 1;
    const tzSelect = body.querySelector("#owTz");
    const paintTz = (current) => {
      const zones = ZONES.includes(current) || !current ? ZONES : [current, ...ZONES];
      tzSelect.innerHTML = zones
        .map((z) => `<option value="${escapeHtml(z)}"${z === current ? " selected" : ""}>${escapeHtml(z)}</option>`)
        .join("");
    };
    const paintDays = () => {
      body.querySelector("#owDays").innerHTML = DAYS.map(
        (label, i) =>
          `<button type="button" class="ow-day${activeDay === i + 1 ? " is-on" : ""}" data-day="${i + 1}">${label}</button>`
      ).join("");
    };
    const paintSlots = () => {
      const bits = [];
      for (const hour of HOURS) {
        for (const minute of [0, 30]) {
          const key = slotKey(activeDay, hour, minute);
          const label = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
          bits.push(
            `<button type="button" class="ow-slot${selected.has(key) ? " is-on" : ""}" data-slot="${key}">${label}</button>`
          );
        }
      }
      body.querySelector("#owSlots").innerHTML = bits.join("");
      body.querySelector("#owSlotCount").textContent = `${selected.size} slots marked available this week.`;
    };
    paintTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London");
    paintDays();
    paintSlots();

    body.querySelector("#owDays").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-day]");
      if (!btn) return;
      activeDay = Number(btn.dataset.day);
      paintDays();
      paintSlots();
    });
    body.querySelector("#owSlots").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-slot]");
      if (!btn) return;
      if (selected.has(btn.dataset.slot)) selected.delete(btn.dataset.slot);
      else selected.add(btn.dataset.slot);
      paintSlots();
    });
    body.querySelector("#owMarkAll").addEventListener("click", () => {
      for (let d = 1; d <= 7; d += 1) {
        for (const hour of HOURS) {
          for (const minute of [0, 30]) selected.add(slotKey(d, hour, minute));
        }
      }
      paintSlots();
    });
    body.querySelector("#owClearAll").addEventListener("click", () => {
      selected.clear();
      paintSlots();
    });
    body.querySelector("#owTzDetect").addEventListener("click", () => {
      paintTz(Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/London");
    });

    try {
      const { data: ctx, error } = await supabase.rpc("club_availability_context");
      if (error) throw error;
      selected.clear();
      for (const slot of ctx?.weekly_slots || []) {
        selected.add(slotKey(slot.iso_dow, slot.hour, slot.minute));
      }
      paintTz(ctx?.timezone || "Europe/London");
      paintSlots();
    } catch (err) {
      msg("#owAvailMsg", err?.message || "Could not load availability.", true);
    }

    body.querySelector("#owAvailSave").addEventListener("click", async () => {
      const tz = tzSelect.value;
      const tzRes = await supabase.rpc("club_owner_timezone_set", { p_timezone: tz });
      if (tzRes.error) return msg("#owAvailMsg", tzRes.error.message, true);
      const { error } = await supabase.rpc("club_availability_save_weekly", {
        p_slots: slotsFromKeys(selected),
      });
      if (error) return msg("#owAvailMsg", error.message || "Could not save availability.", true);
      msg("#owAvailMsg", "Availability saved.");
    });

    let holidayEditId = null;
    const refreshHolidays = async () => {
      const [listRes, quotaRes] = await Promise.all([
        supabase.from("club_owner_holidays_public").select("*").order("starts_at", { ascending: true }),
        supabase.rpc("club_holiday_my_quota"),
      ]);
      const quota = quotaRes.data;
      const holidays = listRes.data || [];
      const maxDays = Number(quota?.max_days) || 14;
      const used = Number(quota?.days_used) || 0;
      const left = quota?.days_remaining != null ? Number(quota.days_remaining) : Math.max(0, maxDays - used);
      body.querySelector("#owHolQuota").textContent = `${left} of ${maxDays} days left this season.`;
      if (listRes.error) {
        body.querySelector("#owHolList").innerHTML = `<p class="empty">${escapeHtml(listRes.error.message)}</p>`;
        return;
      }
      body.querySelector("#owHolList").innerHTML = holidays.length
        ? holidays
            .map((h) => {
              const upcoming = Boolean(h.is_upcoming);
              return `<div class="ow-hol">
                <div><b>${escapeHtml(ukRange(h.starts_at, h.ends_at))}</b><span>${escapeHtml(
                  holidayLabel(h)
                )} · ${escapeHtml(String(h.day_count || ""))} days</span></div>
                ${
                  upcoming
                    ? `<div class="ow-actions">
                        <button type="button" class="btn" data-hol-amend="${h.id}">Amend</button>
                        <button type="button" class="btn" data-hol-cancel="${h.id}">Cancel</button>
                      </div>`
                    : ""
                }
              </div>`;
            })
            .join("")
        : `<p class="empty">No holidays booked this season.</p>`;
    };
    await refreshHolidays();

    const previewDays = () => {
      const start = body.querySelector("#owHolStart").value;
      const end = body.querySelector("#owHolEnd").value;
      const n = start && end ? dayCount(start, end) : 0;
      body.querySelector("#owHolDays").textContent = n ? `${n} day${n === 1 ? "" : "s"}` : "";
    };
    body.querySelector("#owHolStart").addEventListener("change", previewDays);
    body.querySelector("#owHolEnd").addEventListener("change", previewDays);

    const bookOrAmend = async (confirmClear) => {
      const start = body.querySelector("#owHolStart").value;
      const end = body.querySelector("#owHolEnd").value;
      if (!start || !end) return msg("#owHolMsg", "Choose a start and end date.", true);
      const rpc = holidayEditId ? "club_holiday_amend" : "club_holiday_book";
      const args = holidayEditId
        ? { p_holiday_id: holidayEditId, p_start_date: start, p_end_date: end, p_confirm_clear: confirmClear }
        : { p_start_date: start, p_end_date: end, p_confirm_clear: confirmClear };
      const { error } = await supabase.rpc(rpc, args);
      if (error) {
        const raw = String(error.message || "");
        const marker = "HOLIDAY_CLEARS_KO:";
        const idx = raw.indexOf(marker);
        if (idx >= 0 && !confirmClear) {
          const note = raw.slice(idx + marker.length).trim() || raw;
          if (window.confirm(note)) return bookOrAmend(true);
        }
        return msg("#owHolMsg", raw || "Could not save holiday.", true);
      }
      holidayEditId = null;
      body.querySelector("#owHolBook").textContent = "Book holiday";
      body.querySelector("#owHolCancelEdit").hidden = true;
      msg("#owHolMsg", "Holiday saved.");
      await refreshHolidays();
    };
    body.querySelector("#owHolBook").addEventListener("click", () => bookOrAmend(false));
    body.querySelector("#owHolCancelEdit").addEventListener("click", () => {
      holidayEditId = null;
      body.querySelector("#owHolBook").textContent = "Book holiday";
      body.querySelector("#owHolCancelEdit").hidden = true;
      msg("#owHolMsg", "");
    });
    body.querySelector("#owHolList").addEventListener("click", async (e) => {
      const cancel = e.target.closest("[data-hol-cancel]");
      const amend = e.target.closest("[data-hol-amend]");
      if (cancel) {
        if (!window.confirm("Cancel this holiday booking?")) return;
        const { error } = await supabase.rpc("club_holiday_cancel", {
          p_holiday_id: Number(cancel.dataset.holCancel),
        });
        if (error) return msg("#owHolMsg", error.message, true);
        msg("#owHolMsg", "Holiday cancelled.");
        await refreshHolidays();
      }
      if (amend) {
        const { data } = await supabase
          .from("club_owner_holidays_public")
          .select("*")
          .eq("id", Number(amend.dataset.holAmend))
          .maybeSingle();
        if (!data) return;
        const start = new Date(data.starts_at);
        const end = new Date(data.ends_at);
        end.setMilliseconds(end.getMilliseconds() - 1);
        const ymd = (d) =>
          new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
        body.querySelector("#owHolStart").value = ymd(start);
        body.querySelector("#owHolEnd").value = ymd(end);
        holidayEditId = Number(data.id);
        body.querySelector("#owHolBook").textContent = "Save holiday";
        body.querySelector("#owHolCancelEdit").hidden = false;
        previewDays();
      }
    });

    const msBox = body.querySelector("#owMsOn");
    const refreshMatchSystem = async () => {
      const { data, error } = await supabase.rpc("owner_match_system_status");
      if (error) {
        body.querySelector("#owMsNote").textContent = error.message || "Match system status unavailable.";
        body.querySelector("#owMsSave").hidden = true;
        msBox.disabled = true;
        return;
      }
      const on = data?.effective_gpsl_system_on !== false;
      const half = data?.editable_half;
      const canEdit = Boolean(half);
      const editOn = half === "h2" ? data?.h2_gpsl_system_on !== false : data?.h1_gpsl_system_on !== false;
      msBox.checked = canEdit ? editOn : on;
      msBox.disabled = !canEdit;
      body.querySelector("#owMsSave").hidden = !canEdit;
      const windowNote = canEdit
        ? half === "h1"
          ? "July window — saving applies to August–December."
          : "December window — saving applies from January."
        : "Locked until the next July or December window.";
      body.querySelector("#owMsNote").textContent = `${
        on ? "On. GPSL handles propose, reply, and fines." : "Off. You arrange off-site with other clubs that are also off."
      } ${windowNote}`;
    };
    await refreshMatchSystem();
    body.querySelector("#owMsSave").addEventListener("click", async () => {
      if (!msBox.checked) {
        const ok = window.confirm(
          "Turn GPSL match system off? Against other off clubs you arrange off-site. Still unplayed at month lock: both clubs forfeit, 0 points and ₿2.5m each, unless a booked holiday overlaps that month."
        );
        if (!ok) {
          msBox.checked = true;
          return;
        }
      }
      const { data, error } = await supabase.rpc("owner_match_system_set", {
        p_gpsl_system_on: msBox.checked,
        p_half: null,
      });
      if (error) return msg("#owMsMsg", error.message, true);
      msg("#owMsMsg", data?.saved_on === false ? "Saved. GPSL match system is off for this window." : "Saved. GPSL match system is on for this window.");
      await refreshMatchSystem();
    });

    body.querySelector("#owStepBtn")?.addEventListener("click", async () => {
      const confirm = (body.querySelector("#owStepInput").value || "").trim();
      if (confirm.toLowerCase() !== "step down") {
        return msg("#owMemMsg", 'Type "step down" exactly to confirm.', true);
      }
      const btn = body.querySelector("#owStepBtn");
      btn.disabled = true;
      const { data, error } = await supabase.rpc("owner_self_step_down_from_club", { p_confirm: confirm });
      btn.disabled = false;
      if (error) return msg("#owMemMsg", error.message || "Could not step down.", true);
      if (!data?.ok) {
        const need = data?.need ? ` (${data.need})` : "";
        return msg("#owMemMsg", `Could not step down${data?.reason ? `: ${data.reason}` : ""}${need}.`, true);
      }
      msg("#owMemMsg", "Stepped down. Reloading the app.");
      window.location.reload();
    });
  } catch (err) {
    setStatus(status, err?.message || "Could not load owner details", true);
  }
}
