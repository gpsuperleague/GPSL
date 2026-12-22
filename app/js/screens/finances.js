import {
  loadMe,
  loadClubBalance,
  loadFinanceLedgerRecent,
  loadWageBill,
  loadEosForecast,
} from "../api.js?v=20261214-app-tabs";
import { escapeHtml, formatWhen, formatMoney, setStatus, appPageHref } from "../util.js";

export async function renderFinances(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Finances</h1>
        <p class="screen-sub" id="finSub">Balance &amp; forecast</p>
      </header>
      <div class="app-tabs" id="finTabs" role="tablist">
        <button type="button" class="app-tab is-on" data-tab="balance">Balance</button>
        <button type="button" class="app-tab" data-tab="forecast">Forecast</button>
        <button type="button" class="app-tab" data-tab="wages">Wages</button>
        <button type="button" class="app-tab" data-tab="ledger">Recent ledger</button>
      </div>
      <p class="status" id="finStatus">Loading…</p>
      <div id="finBody"></div>
    </section>
  `;

  const status = root.querySelector("#finStatus");
  const body = root.querySelector("#finBody");
  const sub = root.querySelector("#finSub");

  try {
    const me = await loadMe();
    const club = me?.club_short_name;
    if (!club) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No club linked.</p>`;
      return;
    }

    const [bal, ledger, wages] = await Promise.all([
      loadClubBalance(club),
      loadFinanceLedgerRecent(club, 10),
      loadWageBill(club),
    ]);

    const balance = Number(bal?.balance ?? 0);
    const eos = await loadEosForecast(club, balance);
    const projected = eos?.projected;
    const eosSource =
      eos?.source === "live"
        ? "Live forecast"
        : eos?.source === "published"
          ? "Published forecast"
          : "Current balance (no forecast yet)";

    sub.textContent = club;
    setStatus(status, "");

    body.innerHTML = `
      <div data-fin="balance">
        <div class="fin-hero ${balance >= 0 ? "is-pos" : "is-neg"}">
          <div class="fin-label">Current balance</div>
          <div class="fin-balance">${escapeHtml(formatMoney(balance))}</div>
        </div>
        <a class="fin-accounts-link" href="${escapeHtml(appPageHref("finances_accounts.html"))}">Season accounts</a>
      </div>
      <div data-fin="forecast" hidden>
        <div class="fin-hero fin-eos ${
          projected == null ? "" : Number(projected) >= 0 ? "is-pos" : "is-neg"
        }">
          <div class="fin-label">Forecasted end-of-season</div>
          <div class="fin-balance fin-balance-sm">${escapeHtml(
            projected == null ? "—" : formatMoney(projected)
          )}</div>
          <div class="fin-eos-note">${escapeHtml(eosSource)}</div>
        </div>
      </div>
      <div data-fin="wages" hidden>
        ${
          wages
            ? `<div class="fin-stats">
                 <div class="fin-stat"><span>Players</span><b>${escapeHtml(
                   formatMoney(wages.players)
                 )}</b></div>
                 <div class="fin-stat"><span>Manager</span><b>${escapeHtml(
                   formatMoney(wages.manager)
                 )}</b></div>
                 <div class="fin-stat"><span>Wage bill</span><b>${escapeHtml(
                   formatMoney(wages.total)
                 )}</b></div>
               </div>`
            : `<p class="empty">No wage bill returned.</p>`
        }
      </div>
      <div data-fin="ledger" hidden>
        <h2 class="section-title">Recent ledger</h2>
        ${
          ledger.length
            ? `<ul class="list">${ledger
                .map((row) => {
                  const amt = Number(row.amount ?? row.delta ?? 0);
                  const label =
                    row.line_label ||
                    row.description ||
                    row.memo ||
                    row.category ||
                    row.line_key ||
                    "Entry";
                  return (
                    `<li class="list-row card">` +
                    `<div class="list-main">` +
                    `<div class="list-title">${escapeHtml(label)}</div>` +
                    `<div class="list-snip">${escapeHtml(
                      formatWhen(row.created_at || row.posted_at)
                    )}</div>` +
                    `</div>` +
                    `<div class="list-meta ${amt >= 0 ? "is-pos" : "is-neg"}">${escapeHtml(
                      formatMoney(amt)
                    )}</div>` +
                    `</li>`
                  );
                })
                .join("")}</ul>`
            : `<p class="empty">No ledger rows returned.</p>`
        }
      </div>
    `;

    const titles = {
      balance: "Current club balance",
      forecast: "Forecasted end-of-season",
      wages: "Wage bill",
      ledger: "Recent money in and out",
    };
    const showFinTab = (tab) => {
      body.querySelectorAll("[data-fin]").forEach((el) => {
        el.hidden = el.dataset.fin !== tab;
      });
      root.querySelectorAll("#finTabs .app-tab").forEach((btn) => {
        btn.classList.toggle("is-on", btn.dataset.tab === tab);
      });
      sub.textContent = titles[tab] || club;
    };
    showFinTab("balance");
    root.querySelector("#finTabs")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tab]");
      if (!btn) return;
      showFinTab(btn.dataset.tab);
    });
  } catch (err) {
    setStatus(status, err?.message || "Could not load finances", true);
  }
}
