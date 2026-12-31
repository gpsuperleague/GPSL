import { loadMe } from "../api.js";
import { supabase } from "../supabase.js";
import { escapeHtml, formatMoney, setStatus, appPlayerNameLinkHtml } from "../util.js?v=20261231-player-link";

function consults(state) {
  const list = [];
  for (const t of state?.prize_medical_tokens || []) {
    const tier = Number(t.param_int ?? t.matches_removed) || 2;
    const id = t.consult_id ?? t.id;
    list.push({
      key: id != null ? `consult:${id}` : `tier:${tier}:${list.length}`,
      consultId: id != null ? Number(id) : null,
      inventoryId: t.inventory_id != null ? Number(t.inventory_id) : null,
      tier,
      label: t.label || t.consultancy_label || `Specialist consult (−${tier} matches)`,
      noDoctorOk: !!t.no_doctor_ok,
    });
  }
  if (!list.length) {
    const n = Number(state?.specialist_tokens) || 0;
    const tier = Number(state?.specialist_matches_removed) || 2;
    for (let i = 0; i < n; i += 1) {
      list.push({
        key: i === 0 ? "specialist" : `specialist:${i}`,
        consultId: null,
        inventoryId: null,
        tier,
        label: `Specialist consult (−${tier} matches)`,
        noDoctorOk: false,
      });
    }
  }
  return list;
}

function usable(state) {
  const all = consults(state);
  return state?.has_doctor ? all : all.filter((c) => c.noDoctorOk);
}

function physioMeta(state, slot) {
  const fromApi = (state?.physio_grades || []).find((g) => Number(g.slot) === Number(slot));
  if (fromApi) return fromApi;
  const titles = {
    1: "Trainee physiotherapist",
    2: "Physiotherapist",
    3: "Senior physiotherapist",
    4: "Advanced physiotherapist",
    5: "Consultant physiotherapist",
  };
  const effects = { 1: 0.2, 2: 0.35, 3: 0.6, 4: 1, 5: 2 };
  return {
    slot,
    title: titles[slot] || `Physio ${slot}`,
    effect_pct: effects[slot] ?? 0.5,
    hire_cost: state?.physio_hire_costs?.[String(slot)],
    hireable: Number(state?.next_physio_slot) === Number(slot),
  };
}

export async function renderMedical(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Medical room</h1>
        <p class="screen-sub" id="medSub">Doctor, physios, injuries</p>
      </header>
      <p class="status" id="medStatus">Loading…</p>
      <div id="medBody"></div>
    </section>
  `;
  const status = root.querySelector("#medStatus");
  const body = root.querySelector("#medBody");

  async function load() {
    const me = await loadMe();
    if (!me?.club_short_name) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">Link a club to open the medical room.</p>`;
      return;
    }
    root.querySelector("#medSub").textContent = me.club_short_name;
    const { data, error } = await supabase.rpc("medical_room_state", { p_club: null });
    if (error) {
      setStatus(status, error.message || "Could not load the medical room", true);
      return;
    }
    if (!data?.ok) {
      setStatus(status, data?.error || "Could not load the medical room", true);
      return;
    }
    const state = data;
    const prize = await supabase.rpc("medical_room_prize_tokens", {
      p_club: state.club_short_name || null,
    });
    state.prize_medical_tokens = Array.isArray(prize.data) ? prize.data : [];

    const fit = await supabase.rpc("club_match_fitness_map", { p_club: null });
    const by = fit.data?.by_player && typeof fit.data.by_player === "object" ? fit.data.by_player : {};
    const injured = new Set(
      (state.active_injuries || [])
        .filter((i) => (Number(i.matches_out_remaining) || 0) > 0 || (Number(i.recovery_remaining) || 0) > 0)
        .map((i) => String(i.player_id))
    );
    const watch = Object.entries(by)
      .map(([pid, v]) => ({
        id: String(pid),
        level: Math.max(1, Math.min(5, Number(v?.level) || 1)),
        label: v?.label || "Load",
      }))
      .filter((r) => r.level >= 3 && !injured.has(r.id));
    let names = new Map();
    if (watch.length) {
      const p = await supabase.from("Players").select("Konami_ID, Name, Position").in(
        "Konami_ID",
        watch.map((r) => r.id)
      );
      names = new Map((p.data || []).map((row) => [String(row.Konami_ID), row]));
    }

    const windowOpen = state.hire_window_open !== false;
    const doctor = state.doctor;
    const physios = state.physios || state.physio_slots || [];
    const hired = new Map(
      (Array.isArray(physios) ? physios : []).map((row) => [Number(row.slot || row.grade), row])
    );
    const ready = consults(state);
    const canUse = usable(state);

    setStatus(
      status,
      windowOpen ? "" : state.hire_window?.message || "Medical staff hiring is closed. Open again in June–August and January."
    );

    body.innerHTML = `
      <section class="ow-card">
        <h2>Club doctor</h2>
        ${
          doctor
            ? `<p><b>${escapeHtml(doctor.display_name || "Club doctor")}</b></p><p class="muted">−1 match on new injuries · ${escapeHtml(
                String(doctor.seasons_remaining ?? "—")
              )} season(s) left</p>`
            : `<p class="muted">Vacant. Hire cost ${escapeHtml(formatMoney(state.doctor_hire_cost))} · 3-season contract.</p>
               <button type="button" class="btn btn-primary" id="medHireDoc" ${windowOpen ? "" : "disabled"}>${
                 windowOpen ? "Hire doctor" : "Hiring closed"
               }</button>`
        }
      </section>
      <section class="ow-card">
        <h2>Physios</h2>
        ${[1, 2, 3, 4, 5]
          .map((slot) => {
            const g = physioMeta(state, slot);
            const row = hired.get(slot);
            if (row) {
              return `<p><b>${escapeHtml(g.title)}</b> · ${escapeHtml(row.display_name || "Hired")} · −${escapeHtml(
                String(g.effect_pct ?? "")
              )}% injury chance</p>`;
            }
            const locked = !g.hireable || !windowOpen;
            return `<div class="med-slot">
              <div><b>Grade ${slot} · ${escapeHtml(g.title)}</b><span class="muted">${escapeHtml(
                formatMoney(g.hire_cost)
              )} · −${escapeHtml(String(g.effect_pct ?? ""))}%</span></div>
              <button type="button" class="btn" data-physio="${slot}" ${locked ? "disabled" : ""}>${
                !windowOpen ? "Closed" : locked ? "Locked" : "Hire"
              }</button>
            </div>`;
          })
          .join("")}
      </section>
      <section class="ow-card">
        <h2>Fitness watch</h2>
        ${
          watch.length
            ? watch
                .map((r) => {
                  const p = names.get(r.id);
                  return `<p><b>${appPlayerNameLinkHtml(r.id, p?.Name || r.id)}</b> · ${escapeHtml(p?.Position || "")} · ${escapeHtml(
                    r.label
                  )}</p>`;
                })
                .join("")
            : `<p class="muted">No players at Managing Load or above.</p>`
        }
      </section>
      <section class="ow-card">
        <h2>Specialist consults</h2>
        <p class="muted">${ready.length} ready${ready.length ? ` · ${ready.map((c) => `−${c.tier}`).join(", ")}` : ""}</p>
        ${
          (state.active_injuries || []).length
            ? (state.active_injuries || [])
                .map((inj) => {
                  const out = Number(inj.matches_out_remaining) || 0;
                  const rec = Number(inj.recovery_remaining) || 0;
                  const rem = out > 0 ? out : rec;
                  const half = Math.floor(rem / 2);
                  const used = !!inj.token_used;
                  const ok = canUse.length > 0 && !used && rem > 0 && half >= 1;
                  const phase =
                    out > 0
                      ? `Out for ${out} match${out === 1 ? "" : "es"}`
                      : `Light training for ${rec} match${rec === 1 ? "" : "es"}`;
                  return `<div class="med-inj">
                    <div><b>${appPlayerNameLinkHtml(inj.player_id, inj.player_name || inj.player_id)}</b><span class="muted">${escapeHtml(
                      inj.label || "Injury"
                    )} · ${escapeHtml(phase)}</span></div>
                    ${
                      ok
                        ? `<select data-consult="${inj.injury_id}">${canUse
                            .map((c) => `<option value="${escapeHtml(c.key)}">${escapeHtml(c.label)}</option>`)
                            .join("")}</select>`
                        : `<span class="muted">${
                            used ? "Consult already used" : !state.has_doctor && !canUse.length ? "Hire a doctor first" : "No consult available"
                          }</span>`
                    }
                    <button type="button" class="btn" data-refer="${inj.injury_id}" ${ok ? "" : "disabled"}>Refer</button>
                  </div>`;
                })
                .join("")
            : `<p class="muted">No active injuries.</p>`
        }
      </section>
      <p class="ow-msg" id="medMsg"></p>
    `;

    const msg = (text, err = false) => {
      const el = body.querySelector("#medMsg");
      if (!el) return;
      el.textContent = text || "";
      el.classList.toggle("is-err", Boolean(err && text));
    };

    body.querySelector("#medHireDoc")?.addEventListener("click", async () => {
      if (!window.confirm(`Hire a club doctor for ${formatMoney(state.doctor_hire_cost)}?`)) return;
      const res = await supabase.rpc("medical_hire_doctor");
      if (res.error) return msg(res.error.message, true);
      msg("Doctor hired.");
      await load();
    });
    body.querySelectorAll("[data-physio]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const slot = Number(btn.dataset.physio);
        const g = physioMeta(state, slot);
        if (!window.confirm(`Hire ${g.title} for ${formatMoney(g.hire_cost)}?`)) return;
        const res = await supabase.rpc("medical_hire_physio", { p_slot: slot });
        if (res.error) return msg(res.error.message, true);
        if (res.data && res.data.ok === false) return msg(res.data.error || "Hire failed", true);
        msg("Physio hired.");
        await load();
      });
    });
    body.querySelectorAll("[data-refer]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const injuryId = Number(btn.dataset.refer);
        const pick = body.querySelector(`select[data-consult="${injuryId}"]`)?.value || "";
        const chosen = canUse.find((c) => c.key === pick) || canUse[0];
        if (!chosen) return;
        if (!window.confirm(`Refer this injury to ${chosen.label}? One consult per injury. Max half of the matches left.`)) return;
        const payload = { p_injury_id: injuryId };
        if (chosen.consultId) payload.p_consult_id = chosen.consultId;
        else if (chosen.inventoryId) payload.p_inventory_id = chosen.inventoryId;
        else payload.p_prefer_specialist = true;
        const res = await supabase.rpc("medical_apply_specialist_token", payload);
        if (res.error) return msg(res.error.message, true);
        msg(`Consult used. ${res.data?.matches_removed ?? 0} match(es) removed.`);
        await load();
      });
    });
  }

  try {
    await load();
  } catch (err) {
    setStatus(status, err?.message || "Could not load the medical room", true);
  }
}
