import { supabase, initGlobal } from "./global.js";
import { initGpslInfoTips } from "./gpsl_info_tips.js";
import { loadClubsMap, clubWithOwnerHtml, ingameStadiumNoteHtml } from "./clubs_lookup.js?v=20261204-ingame";
import { formatMoney } from "./competition.js";
import { renderClubFriendliesRules } from "./club_friendlies_rules.js?v=20261207-member20k";

let myClub = { short: null };
/** Opponent ShortName (upper) → { fdr, ranking_fdr, bookies_fdr, bookies_rank, bookies_pool } */
let difficultyByClub = {};

const FORM_MONTHS = [
  { key: "june", label: "June" },
  { key: "july", label: "July" },
];

function myResult(row) {
  const left = Number(row.score_left);
  const right = Number(row.score_right);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  const mine = row.is_home ? left : right;
  const theirs = row.is_home ? right : left;
  if (mine > theirs) return { code: "W", mine, theirs };
  if (mine < theirs) return { code: "L", mine, theirs };
  return { code: "D", mine, theirs };
}

const RESULT_TITLES = { W: "Win", D: "Draw", L: "Loss" };

function resultChip(code, title) {
  if (!code) return "";
  return `<span class="wdl wdl--${code}" title="${escapeHtml(title || RESULT_TITLES[code])}">${code}</span>`;
}

function opponentShort(row) {
  const oppKind = row.is_home ? row.right_kind : row.left_kind;
  if (String(oppKind || "").toLowerCase() === "member") return "";
  return String((row.is_home ? row.club_right : row.club_left) || "").toUpperCase();
}

function sideLabelHtml(name, short, kind, memberTag, isMine) {
  const cls = isMine ? "mine" : "";
  const code = String(short || "");
  const isMember =
    String(kind || "").toLowerCase() === "member" || code.startsWith("M:");
  if (isMember) {
    let tag =
      String(memberTag || "").replace(/^@+/, "") ||
      String(name || "").replace(/^Member\s*\((.*)\)$/i, "$1") ||
      "";
    if (/^member$/i.test(tag)) tag = "";
    if (!tag && code.startsWith("@") && !/^@member$/i.test(code)) {
      tag = code.slice(1);
    }
    return `<span class="${cls}">@${escapeHtml(tag || "member")}</span>`;
  }
  return `<span class="${cls}">${clubWithOwnerHtml(name, short, "inline")}</span>`;
}

function difficultyChip(row) {
  const d = difficultyByClub[opponentShort(row)];
  const fdr = Number(d?.fdr);
  if (!Number.isFinite(fdr) || fdr < 1) return "";
  const parts = [];
  if (d.ranking_fdr != null) parts.push(`Ranking ${d.ranking_fdr}/5`);
  if (d.bookies_fdr != null) {
    parts.push(
      `Bookies ${d.bookies_fdr}/5` +
        (d.bookies_rank ? ` (#${d.bookies_rank} of ${d.bookies_pool})` : "")
    );
  }
  const title = `Difficulty ${fdr}/5 — ${parts.join(" · ") || "ranking"}`;
  return `<span class="fdr fdr--${fdr}" title="${escapeHtml(title)}">Diff ${fdr}</span>`;
}

function showError(msg) {
  const el = document.getElementById("friendliesError");
  if (!el) return;
  el.textContent = msg;
  el.style.display = msg ? "block" : "none";
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatWhen(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function matchLineHtml(row) {
  const leftShort = String(row.club_left || "").toUpperCase();
  const rightShort = String(row.club_right || "").toUpperCase();
  const mine = String(myClub.short || "").toUpperCase();
  const leftKind = String(row.left_kind || "club").toLowerCase();
  const rightKind = String(row.right_kind || "club").toLowerCase();
  const leftMine = leftKind === "club" && leftShort === mine;
  const rightMine = rightKind === "club" && rightShort === mine;
  return `
    ${sideLabelHtml(row.club_left_name, row.club_left, leftKind, row.left_member_tag, leftMine)}
    <span style="color:#666;margin:0 4px;">vs</span>
    ${sideLabelHtml(row.club_right_name, row.club_right, rightKind, row.right_member_tag, rightMine)}
  `;
}

function payoutBadge(row) {
  const paid = Number(row.my_payout);
  if (Number.isFinite(paid) && paid > 0) {
    return `<span class="friendly-badge paid">Paid ${escapeHtml(formatMoney(paid))}</span>`;
  }
  const reason = row.my_payout_skipped
    ? String(row.my_payout_skipped)
    : "No payout";
  return `<span class="friendly-badge unpaid" title="${escapeHtml(reason)}">No payout</span>`;
}

function renderConfirmedCard(row) {
  const res = myResult(row);
  return `
    <div class="friendly-card">
      <div class="friendly-top">
        ${resultChip(res?.code)}
        <span class="friendly-badge friendly">Friendly</span>
        <div class="friendly-match">${matchLineHtml(row)}</div>
        <span class="friendly-score">${escapeHtml(row.score_left)} - ${escapeHtml(row.score_right)}</span>
        ${difficultyChip(row)}
        ${payoutBadge(row)}
      </div>
      <div class="friendly-meta">
        <span><b>Stadium</b> ${escapeHtml(row.stadium || "—")}${ingameStadiumNoteHtml(
          String(row.left_kind || "club").toLowerCase() === "club" ? row.club_left : row.club_right
        )}</span>
        <span><b>Confirmed</b> ${escapeHtml(formatWhen(row.confirmed_at))}</span>
        <span><b>${row.is_home ? "Home" : "Away"}</b> (scoreline order)</span>
      </div>
    </div>
  `;
}

function renderPendingCard(row) {
  const waiting = row.i_reported
    ? "Waiting for opponent to post the matching result in Discord."
    : "Opponent posted — post the matching result in Discord to confirm.";
  const res = myResult(row);
  return `
    <div class="friendly-card">
      <div class="friendly-top">
        ${res ? `<span class="wdl-pending">${resultChip(res.code, `${RESULT_TITLES[res.code]} (not confirmed yet)`)}</span>` : ""}
        <span class="friendly-badge pending">Pending</span>
        <div class="friendly-match">${matchLineHtml(row)}</div>
        <span class="friendly-score">${escapeHtml(row.score_left)} - ${escapeHtml(row.score_right)}</span>
        ${difficultyChip(row)}
      </div>
      <div class="friendly-meta">
        <span><b>Stadium</b> ${escapeHtml(row.stadium || "—")}${ingameStadiumNoteHtml(
          String(row.left_kind || "club").toLowerCase() === "club" ? row.club_left : row.club_right
        )}</span>
        <span><b>Posted</b> ${escapeHtml(formatWhen(row.posted_at))}</span>
        <span><b>Reporter</b> ${escapeHtml(
          row.reporter_club_short_name ||
            (row.left_kind === "member" || row.right_kind === "member"
              ? row.left_member_tag || row.right_member_tag || "member"
              : "—")
        )}</span>
      </div>
      <p class="pending-note">${escapeHtml(waiting)}</p>
    </div>
  `;
}

function monthHasFriendlies(month) {
  const confirmed = Array.isArray(month?.friendlies) ? month.friendlies.length : 0;
  const pending = Array.isArray(month?.pending) ? month.pending.length : 0;
  return confirmed + pending > 0;
}

function monthFriendlyCount(month) {
  const confirmed = Array.isArray(month?.friendlies) ? month.friendlies.length : 0;
  const pending = Array.isArray(month?.pending) ? month.pending.length : 0;
  return confirmed + pending;
}

function renderMonthPanel(month) {
  const paid = Number(month.paid_count) || 0;
  const cap = Number(month.month_cap) || 20;
  const confirmed = Array.isArray(month.friendlies) ? month.friendlies : [];
  const pending = Array.isArray(month.pending) ? month.pending : [];
  const cards = [
    ...pending.map(renderPendingCard),
    ...confirmed.map(renderConfirmedCard),
  ].join("");

  if (!cards) return "";

  return `
    <section class="month-block">
      <div class="month-head">
        <span>${escapeHtml(month.gpsl_month_label || month.gpsl_month || "Month")}</span>
        <span class="cap">Paid friendlies: <b style="color:var(--gpsl-accent-hover, #ffcc66)">${paid}</b> / ${cap}</span>
      </div>
      ${cards}
    </section>
  `;
}

function renderMonthsAsTabs(months, activeMonthKey) {
  const withGames = (months || []).filter(monthHasFriendlies);
  if (!withGames.length) {
    return `<p class="empty">No friendlies yet.</p>`;
  }

  const activeKey = String(activeMonthKey || "").toLowerCase();
  let selected =
    withGames.find((m) => String(m.gpsl_month || "").toLowerCase() === activeKey) ||
    withGames[0];
  const selectedKey = String(selected.gpsl_month || "").toLowerCase();

  const tabs = withGames
    .map((m) => {
      const key = String(m.gpsl_month || "").toLowerCase();
      const label = m.gpsl_month_label || m.gpsl_month || "Month";
      const n = monthFriendlyCount(m);
      const on = key === selectedKey ? " is-active" : "";
      return `<button type="button" class="month-tab${on}" data-month="${escapeHtml(
        key
      )}" aria-pressed="${key === selectedKey ? "true" : "false"}">${escapeHtml(
        label
      )}<span class="tab-count">${n}</span></button>`;
    })
    .join("");

  return `
    <div class="month-tabs" role="tablist" aria-label="Friendly months">${tabs}</div>
    <div id="friendliesMonthPanel">${renderMonthPanel(selected)}</div>
  `;
}

function wireMonthTabs(months, activeMonthKey) {
  const root = document.getElementById("friendliesRoot");
  if (!root) return;
  const withGames = (months || []).filter(monthHasFriendlies);

  root.querySelectorAll(".month-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-month") || "";
      const month =
        withGames.find((m) => String(m.gpsl_month || "").toLowerCase() === key) ||
        withGames[0];
      if (!month) return;

      root.querySelectorAll(".month-tab").forEach((b) => {
        const on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });

      const panel = document.getElementById("friendliesMonthPanel");
      if (panel) panel.innerHTML = renderMonthPanel(month);
    });
  });

  // Prefer active GPSL month tab when present
  const prefer = String(activeMonthKey || "").toLowerCase();
  if (prefer) {
    const preferBtn = root.querySelector(`.month-tab[data-month="${prefer}"]`);
    if (preferBtn && !preferBtn.classList.contains("is-active")) {
      preferBtn.click();
    }
  }
}

function renderSummary(data) {
  const el = document.getElementById("friendliesSummary");
  if (!el) return;
  const seasonPaid = Number(data.season_paid_total) || 0;
  const seasonCap = Number(data.season_cap) || 1200000;
  const payout = Number(data.payout_amount) || 5000;
  const boostPay = Number(data.supporter_payout_amount) || 15000;
  const boostN = Number(data.supporter_boost_count) || 10;
  const monthCap = Number(data.month_cap) || 20;
  const supporter = data.supporter_active === true;
  const payLabel = supporter
    ? `${formatMoney(boostPay)} × first ${boostN}, then ${formatMoney(payout)} (to ${monthCap})`
    : `${formatMoney(payout)} each (first ${monthCap} / month)`;
  el.innerHTML = `
    <span class="pill">Club <b>${escapeHtml(data.club || "—")}</b></span>
    <span class="pill">Active month <b>${escapeHtml(data.active_gpsl_month_label || "—")}</b></span>
    <span class="pill">Pay <b>${escapeHtml(payLabel)}</b>${
      supporter ? ' <span title="Ko-fi Supporter">💛</span>' : ""
    }</span>
    <span class="pill">Season friendlies income <b>${escapeHtml(formatMoney(seasonPaid))}</b> / ${escapeHtml(formatMoney(seasonCap))}</span>
  `;
}

function renderFormTracker(months) {
  const el = document.getElementById("friendliesForm");
  if (!el) return;
  const byKey = new Map(
    months.map((m) => [String(m.gpsl_month || "").toLowerCase(), m])
  );

  const rows = FORM_MONTHS.map(({ key, label }) => {
    const games = (byKey.get(key)?.friendlies || [])
      .slice()
      .sort((a, b) => new Date(a.confirmed_at) - new Date(b.confirmed_at));
    const results = games.map((g) => ({ g, r: myResult(g) })).filter((x) => x.r);

    if (!results.length) {
      return `
        <div class="form-row">
          <span class="form-month">${label}</span>
          <span class="form-empty">No confirmed friendlies</span>
        </div>`;
    }

    const w = results.filter((x) => x.r.code === "W").length;
    const d = results.filter((x) => x.r.code === "D").length;
    const l = results.filter((x) => x.r.code === "L").length;
    const gf = results.reduce((s, x) => s + x.r.mine, 0);
    const ga = results.reduce((s, x) => s + x.r.theirs, 0);
    const ppg = (w * 3 + d) / results.length;
    const fdrs = results
      .map((x) => Number(difficultyByClub[opponentShort(x.g)]?.fdr))
      .filter((n) => Number.isFinite(n) && n > 0);
    const avgFdr = fdrs.length ? fdrs.reduce((s, n) => s + n, 0) / fdrs.length : null;

    const chips = results
      .map(({ g, r }) => {
        const opp = opponentShort(g);
        return resultChip(r.code, `${RESULT_TITLES[r.code]} ${r.mine}-${r.theirs} vs ${opp}`);
      })
      .join("");

    return `
      <div class="form-row">
        <span class="form-month">${label}</span>
        <span class="form-chips" title="Oldest → newest">${chips}</span>
        <span class="form-stats">
          <b>${w}</b>W <b>${d}</b>D <b>${l}</b>L ·
          Goals <b>${gf}-${ga}</b> ·
          <b>${ppg.toFixed(2)}</b> pts/game${
            avgFdr != null ? ` · Avg difficulty <b>${avgFdr.toFixed(1)}</b>` : ""
          }
        </span>
      </div>`;
  }).join("");

  el.innerHTML = `
    <div class="form-head">Pre-season form <span class="form-hint">(confirmed friendlies, oldest → newest)</span></div>
    ${rows}
  `;
  el.style.display = "block";
}

function fmtPts(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "0";
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function ordinal(n) {
  return n === 1 ? "1st" : n === 2 ? "2nd" : n === 3 ? "3rd" : `${n}th`;
}

function renderMonthTable(t) {
  const el = document.getElementById("friendliesTable");
  if (!el) return;
  if (!t?.ok || !t.month) {
    el.style.display = "none";
    return;
  }

  const prizes = Array.isArray(t.prizes) ? t.prizes.map(Number) : [3000, 1500];
  const minGames = Number(t.min_games) || 3;
  const rows = Array.isArray(t.rows) ? t.rows : [];
  const winners = Array.isArray(t.winners) ? t.winners : [];
  const mine = String(t.my_club || myClub.short || "").toUpperCase();
  const months = Array.isArray(t.months) ? t.months : [];

  const options = months
    .map(
      (m) =>
        `<option value="${escapeHtml(m.key)}"${m.key === t.month ? " selected" : ""}>${escapeHtml(m.label)}</option>`
    )
    .join("");

  let prizePlace = 0;
  const prizeClubs = new Set();
  if (!winners.length) {
    for (const r of rows) {
      if (!r.qualified || !r.has_owner) continue;
      prizePlace += 1;
      if (prizePlace > prizes.length) break;
      prizeClubs.add(r.club);
    }
  } else {
    winners.forEach((w) => prizeClubs.add(String(w.club || "").toUpperCase()));
  }

  const body = rows
    .map((r) => {
      const cls = [
        r.club === mine ? "mine" : "",
        prizeClubs.has(r.club) ? "prize" : "",
        r.qualified ? "" : "unqualified",
      ]
        .filter(Boolean)
        .join(" ");
      const extra = Number(r.played) - Number(r.counted);
      const notes = [];
      if (!r.qualified) notes.push(`needs ${minGames} games`);
      if (!r.has_owner) notes.push("no owner");
      return `
        <tr class="${cls}">
          <td>${r.place}</td>
          <td>${clubWithOwnerHtml(r.club_name, r.club, "inline")}${
            notes.length ? `<span class="ft-note">${escapeHtml(notes.join(" · "))}</span>` : ""
          }</td>
          <td class="num" title="${
            extra > 0
              ? `${r.counted} of ${r.played} count. Only the first ${Number(t.same_opponent_max) || 2} games against the same club each month count, up to ${Number(t.month_cap) || 20}. The rest still earn gate money.`
              : ""
          }">${r.counted}${extra > 0 ? `<span class="ft-note">of ${r.played}</span>` : ""}</td>
          <td class="num">${r.won}</td>
          <td class="num">${r.drawn}</td>
          <td class="num">${r.lost}</td>
          <td class="num">${r.goals_for}-${r.goals_against}</td>
          <td class="num">${Number(r.avg_difficulty).toFixed(1)}</td>
          <td class="num pts">${fmtPts(r.points)}</td>
        </tr>`;
    })
    .join("");

  const winnersHtml = winners.length
    ? `<div class="ft-winners">${winners
        .map(
          (w) =>
            `<span class="ft-winner">🏆 ${ordinal(Number(w.place))} ${escapeHtml(w.club)} · ${fmtPts(w.points)} pts · ${escapeHtml(formatMoney(Number(w.amount)))} paid</span>`
        )
        .join("")}</div>`
    : "";

  el.innerHTML = `
    <div class="ft-head">
      <span class="ft-title">Friendlies table — ${escapeHtml(t.month_label || t.month)}${
        t.is_active_month ? `<span class="ft-live">Live</span>` : ""
      }</span>
      ${months.length > 1 ? `<select id="ftMonthSelect" aria-label="Month">${options}</select>` : ""}
    </div>
    <div class="ft-prizes">
      At month end: 1st <b>${escapeHtml(formatMoney(prizes[0] || 0))}</b>,
      2nd <b>${escapeHtml(formatMoney(prizes[1] || 0))}</b> to the owner's account
      (needs ${minGames}+ counted friendlies).
    </div>
    ${winnersHtml}
    ${
      rows.length
        ? `<div class="ft-scroll"><table class="ft-table">
            <thead><tr>
              <th>#</th><th>Club</th>
              <th class="num" title="Friendlies that count (first ${Number(t.same_opponent_max) || 2} per opponent, max ${Number(t.month_cap) || 20})">Games</th>
              <th class="num">W</th><th class="num">D</th><th class="num">L</th>
              <th class="num">Goals</th>
              <th class="num" title="Average opponent difficulty, 1 easiest to 5 hardest">Avg diff</th>
              <th class="num">Pts</th>
            </tr></thead>
            <tbody>${body}</tbody>
          </table></div>`
        : `<p class="form-empty">No confirmed friendlies this month yet.</p>`
    }
    <div class="ft-key">
      Points by opponent difficulty (1 easiest → 5 hardest):
      win 2 / 3 / 4 / 5 / 6 · draw 0.5 / 1 / 1.5 / 2.5 / 3 · loss 0 / 0 / 0 / 0.5 / 1.
      Only your first ${Number(t.same_opponent_max) || 2} games against the same club each month count, up to ${Number(t.month_cap) || 20}
      ("15 of 26" means 15 counted out of 26 played); extra games still earn gate money.
      Difficulty is fixed for the month. Ties: higher average difficulty, then fewer games, then first to reach the total.
    </div>
  `;
  el.style.display = "block";

  document.getElementById("ftMonthSelect")?.addEventListener("change", (e) => {
    loadMonthTable(e.target.value);
  });
}

async function loadMonthTable(month = null) {
  const { data, error } = await supabase.rpc("gpsl_friendlies_month_table", {
    p_gpsl_month: month,
  });
  if (error) {
    console.warn("Friendlies table unavailable:", error.message);
    return;
  }
  renderMonthTable(data);
}

async function loadDifficulty() {
  const { data, error } = await supabase.rpc("club_friendlies_opponent_difficulty");
  if (error) {
    console.warn("Friendly difficulty unavailable:", error.message);
    difficultyByClub = {};
    return;
  }
  difficultyByClub = data && typeof data === "object" ? data : {};
}

async function loadPage() {
  showError("");
  const root = document.getElementById("friendliesRoot");
  root.innerHTML = `<p class="empty">Loading…</p>`;

  const [{ data, error }] = await Promise.all([
    supabase.rpc("club_friendlies_my_club"),
    loadDifficulty(),
  ]);
  if (error) {
    root.innerHTML = `<p class="empty">Could not load friendlies.</p>`;
    showError(
      error.message?.includes("club_friendlies_my_club")
        ? "Run supabase/sql/patches/club_friendlies_page.sql in Supabase SQL Editor."
        : error.message
    );
    return;
  }

  if (!data?.ok) {
    root.innerHTML = `<p class="empty">${escapeHtml(data?.reason || "No club linked.")}</p>`;
    return;
  }

  myClub.short = data.club;
  document.getElementById("friendliesTitle").textContent =
    `Friendlies — ${data.club}`;
  renderSummary(data);

  const months = Array.isArray(data.months) ? data.months : [];
  renderFormTracker(months);
  loadMonthTable();
  if (!months.length) {
    root.innerHTML = `
      <p class="empty">
        No friendlies yet. Post in Discord <b>#gpsl-friendly-results</b> as
        <code style="color:var(--gpsl-accent-hover, #ffcc66)">JUB 2 - 2 BEN</code>,
        <code style="color:var(--gpsl-accent-hover, #ffcc66)">ROS 2 - JUB 3</code>,
        or vs a clubless member
        <code style="color:var(--gpsl-accent-hover, #ffcc66)">@tag 3 - 0 JUB</code>.
        When your opponent posts the matching scoreline, it appears here.
      </p>`;
    return;
  }

  root.innerHTML = renderMonthsAsTabs(months, data.active_gpsl_month);
  wireMonthTabs(months, data.active_gpsl_month);
}

async function main() {
  initGpslInfoTips();
  await initGlobal();
  renderClubFriendliesRules();
  await loadClubsMap(supabase);
  await loadPage();
}

main().catch((e) => {
  console.error(e);
  showError(e.message || String(e));
});
