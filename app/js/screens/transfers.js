import { loadTransferListings, loadTransferWindowOpen } from "../api.js";
import { escapeHtml, formatWhen, formatMoney, setStatus } from "../util.js";

export async function renderTransfers(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Transfers</h1>
        <p class="screen-sub" id="trSub">Transfer market</p>
      </header>
      <div class="filter-row" id="trFilters">
        <button type="button" class="mail-chip is-on" data-filter="open">Live</button>
        <button type="button" class="mail-chip" data-filter="pending">Pending window</button>
      </div>
      <p class="status" id="trStatus">Loading…</p>
      <div id="trBody"></div>
    </section>
  `;

  const status = root.querySelector("#trStatus");
  const body = root.querySelector("#trBody");
  const sub = root.querySelector("#trSub");
  let open = [];
  let pending = [];
  let filter = "open";

  function playerName(row) {
    return row.player_name || row.Name || row.player_id || "Player";
  }

  function render() {
    const rows = filter === "pending" ? pending : open;
    if (!rows.length) {
      body.innerHTML = `<p class="empty">${
        filter === "pending" ? "No pending-window listings." : "No live listings right now."
      }</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${rows
      .map((row) => {
        const bid = row.current_bid ?? row.current_highest_bid ?? row.market_value;
        const end = row.end_time ? formatWhen(row.end_time) : "Window";
        return (
          `<li class="list-row card">` +
          `<div class="list-main">` +
          `<div class="list-title">${escapeHtml(playerName(row))}</div>` +
          `<div class="list-snip">${escapeHtml(row.position || "—")} · ${escapeHtml(
            String(row.rating ?? "")
          )} · ${escapeHtml(row.selling_club || "?")}</div>` +
          `</div>` +
          `<div class="list-meta">` +
          `<div>${escapeHtml(bid != null ? formatMoney(bid) : "—")}</div>` +
          `<div class="muted">${escapeHtml(end)}</div>` +
          `</div>` +
          `</li>`
        );
      })
      .join("")}</ul>
      <p class="hint">Read-only list for now — bidding comes later.</p>`;
  }

  root.querySelector("#trFilters")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-filter]");
    if (!btn) return;
    filter = btn.dataset.filter;
    root.querySelectorAll("#trFilters .mail-chip").forEach((c) => {
      c.classList.toggle("is-on", c.dataset.filter === filter);
    });
    render();
  });

  try {
    const [pack, windowOpen] = await Promise.all([
      loadTransferListings({ limit: 60 }),
      loadTransferWindowOpen(),
    ]);
    open = pack.open || [];
    pending = pack.pending || [];
    const win =
      windowOpen === true ? "Window open" : windowOpen === false ? "Window closed" : "Market";
    sub.textContent = `${win} · ${open.length} live · ${pending.length} pending`;
    setStatus(status, "");
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load transfers", true);
  }
}
