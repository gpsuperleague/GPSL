import {
  initAdminPage,
  primeAdminPageChrome,
  setStatus as setStatusEl,
  supabase,
} from "./admin_common.js?v=20261205-bring-in-flip";

primeAdminPageChrome();

function setStatus(msg, ok = true) {
  setStatusEl("pageStatus", msg, ok);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function statusLabel(row) {
  if (row.status === "paid") return "Paid";
  if (row.status === "left_early") return "Left early";
  if (row.status === "has_club") {
    if (row.awaits_next_season) return "Has a club · next season";
    return "Has a club";
  }
  return "Named";
}

function paintKpis(rows) {
  const wrap = document.getElementById("refKpis");
  if (!wrap) return;
  wrap.hidden = false;
  const count = (s) => rows.filter((r) => r.status === s).length;
  const set = (id, n) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(n);
  };
  set("kpiNamed", count("named"));
  set("kpiClub", count("has_club"));
  set("kpiLeft", count("left_early"));
  set("kpiPaid", count("paid"));
}

function renderRows(rows) {
  const body = document.getElementById("refBody");
  if (!body) return;
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="6" class="ref-muted">No bring-ins named yet.</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((r) => {
      const season =
        r.qualifying_season_label ||
        (r.awaits_next_season ? "Next full season" : "—");
      const club = r.club
        ? `${esc(r.club)}${r.still_has_club === false ? " (left)" : ""}`
        : "—";
      return `
        <tr>
          <td>${esc(r.brought_by_tag || "—")}</td>
          <td>${esc(r.new_owner_tag || "—")}</td>
          <td>${club}</td>
          <td>${esc(season)}</td>
          <td>${fmtWhen(r.named_at)}</td>
          <td><span class="ref-status ref-status--${esc(r.status)}">${esc(
            statusLabel(r)
          )}</span></td>
        </tr>`;
    })
    .join("");
}

async function loadSeasons() {
  const sel = document.getElementById("refSeasonSelect");
  const { data, error } = await supabase
    .from("competition_seasons")
    .select("id, label, is_current, status, ended_at, started_at")
    .order("id", { ascending: false });
  if (error) throw error;
  const seasons = data || [];
  if (!sel) return seasons;
  if (!seasons.length) {
    sel.innerHTML = `<option value="">No seasons</option>`;
    return seasons;
  }
  sel.innerHTML = seasons
    .map((s) => {
      const bits = [s.label || `Season ${s.id}`];
      if (s.is_current) bits.push("current");
      if (s.ended_at || ["complete", "completed", "ended"].includes(s.status))
        bits.push("ended");
      return `<option value="${s.id}">${esc(bits.join(" · "))}</option>`;
    })
    .join("");
  return seasons;
}

async function loadBoard() {
  setStatus("Loading bring-ins…");
  const { data, error } = await supabase.rpc("admin_owner_referral_list");
  if (error) throw error;
  const rows = Array.isArray(data) ? data : [];
  paintKpis(rows);
  renderRows(rows);
  setStatus(`${rows.length} bring-in${rows.length === 1 ? "" : "s"}.`);
  return rows;
}

async function settleSeason() {
  const sel = document.getElementById("refSeasonSelect");
  const seasonId = Number(sel?.value);
  if (!seasonId) {
    setStatus("Pick a season first.", false);
    return;
  }
  const label = sel.options[sel.selectedIndex]?.text || `season ${seasonId}`;
  if (
    !window.confirm(
      `Settle bring-in rewards for ${label}?\n\nPays ₿10,000 owner credits for each recruit who still owns a club after that full season.`
    )
  ) {
    return;
  }
  const btn = document.getElementById("refSettleBtn");
  if (btn) btn.disabled = true;
  setStatus("Settling…");
  try {
    const { data, error } = await supabase.rpc(
      "admin_owner_referral_settle_season",
      { p_season_id: seasonId }
    );
    if (error) throw error;
    const paid = data?.paid ?? 0;
    const left = data?.left_early ?? 0;
    setStatus(
      `Settled: ${paid} paid · ${left} left early · ₿${Number(
        data?.amount_each || 10000
      ).toLocaleString("en-GB")} each.`
    );
    await loadBoard();
  } catch (err) {
    setStatus(err?.message || "Settle failed.", false);
  } finally {
    if (btn) btn.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  await initAdminPage({ allowMod: true });
  document
    .getElementById("refRefreshBtn")
    ?.addEventListener("click", () =>
      loadBoard().catch((e) => setStatus(e.message, false))
    );
  document
    .getElementById("refSettleBtn")
    ?.addEventListener("click", () => settleSeason());
  try {
    await loadSeasons();
    await loadBoard();
  } catch (err) {
    setStatus(err?.message || "Could not load.", false);
  }
});
