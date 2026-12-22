/**
 * App schedule — reply, propose, and check-in without the desktop schedule page.
 */
import { supabase } from "../supabase.js";
import { loadClubsNameMap, fixtureCheckIn } from "../api.js?v=20261222-dm-owner";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

function fixtureIdFromHash() {
  const raw = String(location.hash || "").replace(/^#/, "");
  const q = raw.includes("?") ? raw.slice(raw.indexOf("?") + 1) : "";
  const id = Number(new URLSearchParams(q).get("fixture"));
  return Number.isFinite(id) && id > 0 ? id : 0;
}

function clubName(short, names) {
  const key = String(short || "").trim();
  if (!key) return "Opponent";
  return names.get(key) || names.get(key.toUpperCase()) || key;
}

function slotChoices(pending) {
  return [
    [1, pending?.kickoff_at],
    [2, pending?.kickoff_at_2],
    [3, pending?.kickoff_at_3],
  ].filter(([, iso]) => iso);
}

function futureSlots(ctx) {
  const mutual = Array.isArray(ctx?.intersection_slots) ? ctx.intersection_slots : [];
  const own = Array.isArray(ctx?.my_window_slots) ? ctx.my_window_slots : [];
  const source = mutual.length ? mutual : own;
  const now = Date.now();
  return source
    .filter((iso) => {
      const t = new Date(iso).getTime();
      return Number.isFinite(t) && t > now;
    })
    .slice(0, 24);
}

function statusLine(ctx) {
  const f = ctx?.fixture || {};
  const sch = ctx?.schedule || {};
  if (f.is_forfeit) return "Forfeit";
  if (f.status === "played") return "Played";
  if (ctx?.my_has_manager === false) return "No active manager";
  if (ctx?.new_owner_arrange_grace && sch.status !== "agreed") return "New-owner grace";
  if (sch.status === "agreed" && sch.agreed_kickoff_at) return "Kick-off agreed";
  if (ctx?.can_respond) return "Reply needed";
  if (ctx?.pending_proposal) return "Waiting for their reply";
  if (ctx?.can_propose_first) return "Propose a kick-off";
  return "Waiting";
}

export async function renderSchedule(root, { go } = {}) {
  const fixtureId = fixtureIdFromHash();
  root.innerHTML = `
    <section class="screen screen-schedule">
      <header class="screen-head">
        <h1 id="schedTitle">Schedule</h1>
        <p class="screen-sub" id="schedSub">Loading…</p>
      </header>
      <p class="status" id="schedStatus">Loading…</p>
      <div id="schedBody"></div>
    </section>
  `;

  const title = root.querySelector("#schedTitle");
  const sub = root.querySelector("#schedSub");
  const status = root.querySelector("#schedStatus");
  const body = root.querySelector("#schedBody");
  let picked = [];
  let counterOpen = false;

  if (!fixtureId) {
    setStatus(status, "Open a fixture from Club Wire to schedule it.", true);
    if (sub) sub.textContent = "";
    return;
  }

  async function load() {
    setStatus(status, "Loading…");
    const [{ data, error }, names] = await Promise.all([
      supabase.rpc("match_schedule_fixture_context", { p_fixture_id: fixtureId }),
      loadClubsNameMap(),
    ]);
    if (error) throw error;
    const ctx = data || {};
    const f = ctx.fixture || {};
    const home = clubName(f.home_club_short_name, names);
    const away = clubName(f.away_club_short_name, names);
    const mine = String(ctx.my_club_short_name || "").toUpperCase();
    const opp =
      mine && mine === String(f.home_club_short_name || "").toUpperCase()
        ? away
        : mine && mine === String(f.away_club_short_name || "").toUpperCase()
          ? home
          : `${home} vs ${away}`;
    if (title) title.textContent = opp.startsWith("vs ") ? opp : `vs ${opp}`;
    if (sub) sub.textContent = statusLine(ctx);
    setStatus(status, "");
    paint(ctx, names);
  }

  function paint(ctx, names) {
    const f = ctx.fixture || {};
    const sch = ctx.schedule || {};
    const pending = ctx.pending_proposal;
    const due = ctx.response_deadline?.due_at || sch.response_due_at || pending?.response_due_at;
    const parts = [];

    if (f.status === "played" || f.is_forfeit) {
      parts.push(`<p class="sched-note">${f.is_forfeit ? "This match is a forfeit." : "This match is played."}</p>`);
      body.innerHTML = parts.join("");
      return;
    }

    if (ctx.my_has_manager === false) {
      parts.push(`<p class="sched-note">Sign a manager before arranging or checking in.</p>`);
    }

    if (sch.status === "agreed" && sch.agreed_kickoff_at) {
      parts.push(`<p class="sched-ko">${escapeHtml(formatWhen(sch.agreed_kickoff_at))} UK</p>`);
      const ci = ctx.checkin || {};
      if (ci.can_check_in) {
        parts.push(`<button type="button" class="btn btn-primary sched-wide" id="schedCheckIn">Check in</button>`);
      } else if (ci.my_checked_in || ci.checked_in) {
        parts.push(`<p class="sched-note">Checked in.</p>`);
      }
      parts.push(
        `<a class="btn sched-wide" href="#matchday">Match Day</a>`
      );
      body.innerHTML = parts.join("");
      body.querySelector("#schedCheckIn")?.addEventListener("click", async () => {
        try {
          await fixtureCheckIn(fixtureId);
          await load();
        } catch (err) {
          setStatus(status, err?.message || "Check-in failed", true);
        }
      });
      return;
    }

    if (pending) {
      const from = clubName(pending.proposed_by_club_short_name, names);
      parts.push(`<p class="sched-note">${escapeHtml(from)} proposed:</p>`);
      if (due) parts.push(`<p class="sched-due">Reply by ${escapeHtml(formatWhen(due))}</p>`);
      for (const [choice, iso] of slotChoices(pending)) {
        const canAccept = ctx.can_respond && new Date(iso).getTime() > Date.now();
        parts.push(
          `<div class="sched-choice">` +
            `<strong>${escapeHtml(formatWhen(iso))} UK</strong>` +
            (canAccept
              ? `<button type="button" class="btn btn-primary" data-accept="${choice}">Accept</button>`
              : "") +
            `</div>`
        );
      }
      if (ctx.can_respond) {
        parts.push(
          `<button type="button" class="btn sched-wide" id="schedCounter">${
            counterOpen ? "Hide counter" : "Counter"
          }</button>`
        );
      }
    } else if (ctx.can_propose_first) {
      parts.push(`<p class="sched-note">Pick up to 3 times.</p>`);
      counterOpen = true;
    } else {
      parts.push(`<p class="sched-note">No reply needed from you right now.</p>`);
    }

    if (counterOpen && (ctx.can_respond || ctx.can_propose_first) && ctx.my_has_manager !== false) {
      const slots = futureSlots(ctx);
      parts.push(`<div class="sched-slots" id="schedSlots">`);
      if (!slots.length) {
        parts.push(`<p class="sched-note">No free slots showing. Update availability, then come back.</p>`);
      } else {
        for (const iso of slots) {
          const on = picked.includes(iso);
          parts.push(
            `<button type="button" class="sched-slot${on ? " is-on" : ""}" data-slot="${escapeHtml(iso)}">${escapeHtml(
              formatWhen(iso)
            )}</button>`
          );
        }
      }
      parts.push(`</div>`);
      parts.push(
        `<button type="button" class="btn btn-primary sched-wide" id="schedSend" ${
          picked.length ? "" : "disabled"
        }>${ctx.can_respond ? "Send counter" : "Propose"}</button>`
      );
    }

    body.innerHTML = parts.join("");

    body.querySelectorAll("[data-accept]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        const choice = Number(btn.dataset.accept) || 1;
        const rpc = choice === 1 ? "fixture_schedule_accept" : "fixture_schedule_accept_choice";
        const args =
          choice === 1
            ? { p_proposal_id: pending.id }
            : { p_proposal_id: pending.id, p_choice: choice };
        const { data, error } = await supabase.rpc(rpc, args);
        if (error || data?.ok === false) {
          setStatus(status, error?.message || data?.reason || "Could not accept", true);
          btn.disabled = false;
          return;
        }
        picked = [];
        counterOpen = false;
        await load();
      });
    });

    body.querySelector("#schedCounter")?.addEventListener("click", () => {
      counterOpen = !counterOpen;
      paint(ctx, names);
    });

    body.querySelector("#schedSlots")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-slot]");
      if (!btn) return;
      const iso = btn.dataset.slot;
      if (picked.includes(iso)) picked = picked.filter((x) => x !== iso);
      else if (picked.length < 3) picked = [...picked, iso];
      paint(ctx, names);
    });

    body.querySelector("#schedSend")?.addEventListener("click", async () => {
      if (!picked.length) return;
      const args = { p_fixture_id: fixtureId, p_kickoff_at: picked[0] };
      if (picked[1]) args.p_kickoff_at_2 = picked[1];
      if (picked[2]) args.p_kickoff_at_3 = picked[2];
      const { error } = await supabase.rpc("fixture_schedule_propose", args);
      if (error) {
        setStatus(status, error.message || "Could not send times", true);
        return;
      }
      picked = [];
      counterOpen = false;
      await load();
    });
  }

  try {
    await load();
  } catch (err) {
    setStatus(status, err?.message || "Could not load schedule", true);
    if (sub) sub.textContent = "";
  }
}
