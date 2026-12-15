import { supabase, initGlobal, isGpslAdminUser } from "./global.js";
import { loadClubsMap, fullClubName } from "./clubs_lookup.js";

function setStatus(msg, ok = true) {
  const el = document.getElementById("absStatus");
  if (!el) return;
  el.textContent = msg || "";
  el.style.color = ok ? "#9fd4b0" : "#f88";
}

function money(n) {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  return `₿${Number(n).toLocaleString("en-GB")}`;
}

function statusClass(s) {
  if (s === "active") return "abs-status abs-status--active";
  if (s === "requested") return "abs-status abs-status--requested";
  if (s === "completed") return "abs-status abs-status--completed";
  return "abs-status";
}

async function refreshList() {
  const body = document.getElementById("absBody");
  if (!body) return;
  body.innerHTML = `<tr><td colspan="6">Loading…</td></tr>`;

  const { data, error } = await supabase.rpc("admin_club_season_absence_list");
  if (error) {
    body.innerHTML = `<tr><td colspan="6" style="color:#f88">${error.message}</td></tr>`;
    return;
  }

  const rows = Array.isArray(data) ? data : [];
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="6">No absence records this season.</td></tr>`;
    return;
  }

  body.innerHTML = rows
    .map((r) => {
      const actions = [];
      if (r.status === "requested") {
        actions.push(
          `<button type="button" class="button danger" data-reject="${r.id}">Reject</button>`
        );
      }
      if (r.status === "active") {
        actions.push(
          `<button type="button" class="button secondary" data-return="${r.club_short_name}">End early</button>`
        );
      }
      return `
        <tr>
          <td><b>${fullClubName(r.club_short_name) || r.club_name || r.club_short_name}</b><br>
            <span style="color:#888;font-size:11px">${r.club_short_name}</span></td>
          <td>${r.owner_tag || "—"}</td>
          <td><span class="${statusClass(r.status)}">${r.status}</span></td>
          <td>${money(r.club_balance)}</td>
          <td style="font-size:12px;color:#aaa">${
            r.activated_at
              ? new Date(r.activated_at).toLocaleString("en-GB")
              : r.requested_at
                ? `req ${new Date(r.requested_at).toLocaleString("en-GB")}`
                : "—"
          }</td>
          <td class="abs-actions">${actions.join(" ") || "—"}</td>
        </tr>`;
    })
    .join("");
}

document.addEventListener("DOMContentLoaded", async () => {
  await initGlobal();
  await loadClubsMap();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }
  if (!isGpslAdminUser(user)) {
    document.getElementById("adminMain").innerHTML =
      '<p class="note" style="color:#f88">Admin only.</p>';
    return;
  }

  await refreshList();

  document.getElementById("absRefreshBtn")?.addEventListener("click", () => {
    refreshList().catch((e) => setStatus(e.message, false));
  });

  document.getElementById("absBody")?.addEventListener("click", async (ev) => {
    const t = ev.target;
    if (!(t instanceof HTMLElement)) return;
    try {
      if (t.dataset.reject) {
        const note = prompt("Reject note (optional)") || null;
        const { error } = await supabase.rpc("admin_club_season_absence_reject", {
          p_id: Number(t.dataset.reject),
          p_note: note,
        });
        if (error) throw error;
        setStatus("Rejected.");
        await refreshList();
      } else if (t.dataset.return) {
        if (!confirm(`End season absence early for ${t.dataset.return}?`)) return;
        const { error } = await supabase.rpc("club_season_absence_return", {
          p_club_short_name: t.dataset.return,
        });
        if (error) throw error;
        setStatus("Absence ended — remaining fixtures live again.");
        await refreshList();
      }
    } catch (e) {
      setStatus(e.message || String(e), false);
    }
  });
});
