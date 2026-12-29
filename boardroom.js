/**
 * Boardroom — club expectations + manager deal (moved from Club Details).
 */
import {
  supabase,
  initGlobal,
  refreshNavClubListingState,
  refreshNavListingIndicators,
} from "./global.js";
import { initGpslInfoTips, tipAttrs } from "./gpsl_info_tips.js";
import { loadClubsMap, fullClubName } from "./clubs_lookup.js";
import { formatMoney, loadClubLoans, leagueBadgeHtml } from "./competition.js";
import { loadCalendarStatus } from "./competition_calendar.js";
import { loadClubWageBillSummary } from "./club_wage_bill.js?v=20261014-ff-wage";
import { computeAdvisoryTransferBudget } from "./finance_advisory_budget.js?v=20261031-handpick-exp";
import {
  loadFinanceSeasonContext,
  resolveFinanceSeasonView,
} from "./finance_page_common.js?v=20261020-opening-650";
import {
  computeBoardFinanceRating,
  computeClubPerformanceRating,
  computeManagerBoardRating,
  renderBoardroomIntro,
} from "./boardroom_rules.js?v=20261119-pts-star";
import { loadSeasonPositionChart } from "./club_season_position_chart.js";

import {
  resolveAdminClubContext,
  mountAdminClubPicker,
} from "./staff_club_preview.js?v=20261111-admin-preview";

let pageClubShort = null;
let lastFinanceRating = null;
let boardPreview = false;

function setBtnVisible(btn, visible) {
  if (!btn) return;
  btn.classList.toggle("is-hidden", boardPreview ? true : !visible);
}

function showLoadError(message) {
  const el = document.getElementById("boardError");
  if (el) {
    el.textContent = message;
    el.hidden = false;
  }
}

function formatDivisionLabel(division) {
  if (division === "super_league") return "Super League";
  if (division === "championship_a") return "Championship A";
  if (division === "championship_b") return "Championship B";
  return division || "—";
}

function formatManagerTarget(row) {
  if (!row?.target_label) return "—";
  if (row.target_kind === "max_position" && row.target_value) {
    return `${row.target_label} (finish ≤ ${row.target_value})`;
  }
  return row.target_label;
}

function formatChartBands(row) {
  const parts = [row.boost1_label, row.boost2_label, row.boost3_label].filter(
    (label) => label && !/players 0–0\)/.test(label)
  );
  if (!parts.length) return null;
  return parts.join(" · ");
}

function formatOrdinal(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n ?? "—");
  const mod10 = num % 10;
  const mod100 = num % 100;
  let suffix = "th";
  if (mod10 === 1 && mod100 !== 11) suffix = "st";
  else if (mod10 === 2 && mod100 !== 12) suffix = "nd";
  else if (mod10 === 3 && mod100 !== 13) suffix = "rd";
  return `${num}${suffix}`;
}

function formatTargetProgress(row) {
  const pos = row?.season_position;
  const posLabel = pos != null ? ` (currently ${formatOrdinal(pos)})` : "";

  if (row?.pending_owner_renewal) {
    const hits = Number(row.deal_target_hits) || 0;
    return {
      text: `Deal complete — renew before August (${hits} target hit${hits === 1 ? "" : "s"})`,
      className: "manager-target--on",
    };
  }

  if (row?.target_met === true) {
    return { text: `On target${posLabel}`, className: "manager-target--on" };
  }
  if (row?.target_met === false) {
    return { text: `Off target${posLabel}`, className: "manager-target--off" };
  }
  if (pos != null) {
    return {
      text: `Position ${formatOrdinal(pos)} — target status unavailable`,
      className: "manager-target--pending",
    };
  }
  return {
    text: "No league position yet this season",
    className: "manager-target--pending",
  };
}

function formatClubTierLabel(tier) {
  if (tier === "big") return "Big club";
  if (tier === "medium") return "Medium club";
  if (tier === "low") return "Low club";
  return tier || "—";
}

function formatPerformanceBand(band) {
  if (!band || band === "—") return "—";
  const labels = {
    on_target: "On target",
    slight: "Slight miss",
    bad: "Bad miss",
    abysmal: "Abysmal miss",
  };
  return labels[band] || band;
}

function performanceBandClass(band) {
  if (!band || band === "on_target") return "expectation-band--on_target";
  if (band === "slight") return "expectation-band--slight";
  if (band === "bad") return "expectation-band--bad";
  if (band === "abysmal") return "expectation-band--abysmal";
  return "";
}

function clubFailurePunishmentItems(tier) {
  let transfer;
  if (tier === "big") {
    transfer =
      "Forced transfer request at market value (perpetual listing): slight miss → a lower-rated squad player (not your top four); bad/abysmal → one of your top four rated.";
  } else if (tier === "medium") {
    transfer =
      "Forced transfer request at market value (perpetual listing): slight miss → rated 68–73 (over 21); bad/abysmal → rated 74–78 (over 21).";
  } else {
    transfer =
      "A low-rated player (72 or below) may hand in a transfer request at market value (perpetual listing).";
  }
  return [
    transfer,
    "Protected — never asked to leave: One of our Own, Fan Favourite, home-grown aged 23 or under, non-home-grown aged 21 or under.",
    "At month end, stadium fill falls 5% if the league place is below expectation.",
    "Board may fine you 10% of your personal GPSL Building Society balance (manager target misses do not trigger this).",
  ];
}

function managerFailurePunishmentItems() {
  return [
    "After season 1 of the deal: if the club is 3+ places below expectation (bad or abysmal miss), the board sacks the manager — market value credited to the club.",
    "At deal end: miss their personal target in both seasons → they leave (refuse) — market value credited, 2-season rehire ban.",
    "At deal end: hit their personal target but the club misses expectation in both seasons → sacked — market value credited.",
    "Club prestige misses do not take a Building Society fine from a manager target miss alone — that fine is club expectation only.",
  ];
}

function failurePunishmentHtml(items, footerHtml) {
  const list = (items || [])
    .map((t) => `<li>${t}</li>`)
    .join("");
  return `
    <div class="expectation-block expectation-block--punishment">
      <h3>Failure punishment</h3>
      <ul class="punishment-list">${list}</ul>
      ${footerHtml ? `<p class="expectation-note">${footerHtml}</p>` : ""}
    </div>`;
}

function managerLiftNote(data) {
  const baseline = Number(data.baseline_expected_position);
  const combined = Number(data.expected_position);
  const rating = data.manager_rating;
  const tier = data.club_tier;

  if (!Number.isFinite(baseline) || !Number.isFinite(combined)) return "";

  if (tier === "big") {
    return "Big clubs are held to a high standard — manager rating does not lower the bar.";
  }

  const lift = baseline - combined;
  if (lift > 0 && rating) {
    return `Manager rating ${rating} raises expectation by ${lift} place${lift === 1 ? "" : "s"}.`;
  }
  if (rating && tier !== "big") {
    return `Manager rating ${rating} — rating below the lift threshold, so club baseline applies.`;
  }
  return "No manager signed — club baseline applies.";
}

function formatDealRecord(data) {
  const hits = Number(data?.deal_target_hits);
  const misses = Number(data?.deal_target_misses);
  if (!Number.isFinite(hits) && !Number.isFinite(misses)) return null;
  const h = Number.isFinite(hits) ? hits : 0;
  const m = Number.isFinite(misses) ? misses : 0;
  if (h + m <= 0) return "No completed seasons on this deal yet";
  return `${h} hit · ${m} miss (this deal)`;
}

function escapeXml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Fit club name onto the boardroom crest plaque. */
function setBoardCrestName(clubLabel) {
  const textEl = document.getElementById("boardCrestName");
  const plate = document.getElementById("boardCrestPlate");
  if (!textEl) return;

  const name = String(clubLabel || "Club").trim() || "Club";
  const label = `${name} Boardroom`;
  const len = label.length;
  let fontSize = 13;
  if (len > 28) fontSize = 8;
  else if (len > 22) fontSize = 9;
  else if (len > 18) fontSize = 11;
  else if (len > 14) fontSize = 12;

  if (plate) {
    if (len > 24) {
      plate.setAttribute("x", "55");
      plate.setAttribute("width", "290");
    } else if (len > 18) {
      plate.setAttribute("x", "70");
      plate.setAttribute("width", "260");
    } else if (len > 12) {
      plate.setAttribute("x", "90");
      plate.setAttribute("width", "220");
    } else {
      plate.setAttribute("x", "110");
      plate.setAttribute("width", "180");
    }
  }

  textEl.setAttribute("font-size", String(fontSize));
  textEl.textContent = label;
}

function renderHeroStats({ clubLabel, tier, managerName }) {
  setBoardCrestName(clubLabel);
  const el = document.getElementById("heroStats");
  if (!el) return;
  el.innerHTML = `
    <div class="board-stat">
      <div class="label">Club</div>
      <div class="value">${escapeXml(clubLabel) || "—"}</div>
    </div>
    <div class="board-stat">
      <div class="label">Tier</div>
      <div class="value">${escapeXml(tier) || "—"}</div>
    </div>
    <div class="board-stat">
      <div class="label">Manager</div>
      <div class="value">${escapeXml(managerName) || "Vacant"}</div>
    </div>
  `;
}

async function loadExpectationSection(clubShortName) {
  const statusEl = document.getElementById("expectationStatus");
  if (!statusEl) return null;

  const { data, error } = await supabase.rpc("competition_compute_stadium_fill", {
    p_club_short_name: clubShortName,
  });

  if (error) {
    const msg = String(error.message || "");
    statusEl.textContent = msg.includes("competition_compute_stadium_fill")
      ? "Run stadium_attendance_v2.sql to enable expectations."
      : msg;
    return null;
  }

  if (!data || data.error) {
    statusEl.textContent = data?.error || "Expectation data unavailable.";
    return null;
  }

  const baselinePos = data.baseline_expected_position ?? "—";
  const seasonPos = data.expected_position ?? "—";
  const actualPos = data.actual_position ?? "—";
  const statusReady = data.performance_status_ready !== false && data.performance_band != null;
  const band = statusReady ? data.performance_band : null;
  const tier = data.club_tier || "";
  const prestigeRank = data.prestige_rank ?? "—";
  const liftNote = managerLiftNote(data);
  const placesBelow = Number(actualPos) - Number(seasonPos);
  const placesNote = Number.isFinite(placesBelow)
    ? placesBelow > 0
      ? ` (${placesBelow} place${placesBelow === 1 ? "" : "s"} below)`
      : placesBelow < 0
        ? ` (${-placesBelow} place${placesBelow === -1 ? "" : "s"} above)`
        : " (on target)"
    : "";
  const deliveryLine = statusReady
    ? `League ${actualPos}${placesNote}`
    : "— (after first league month / next month unlocks)";
  const performanceLine = statusReady
    ? `<span class="${performanceBandClass(band)}">${formatPerformanceBand(band)}</span>`
    : "—";

  statusEl.innerHTML = `
    <div class="expectation-block">
      <h3>Club expectation</h3>
      <dl class="expectation-dl">
        <dt>Club tier</dt><dd>${formatClubTierLabel(tier)} · prestige rank ${prestigeRank}</dd>
        <dt>Expected finish</dt><dd>League position ${baselinePos}</dd>
      </dl>
      <p class="expectation-note">From 5-year prestige — where the club is expected to finish without manager lift.</p>
    </div>

    <div class="expectation-block">
      <h3>Season expectation</h3>
      <dl class="expectation-dl">
        <dt>Expected finish</dt><dd>League ${seasonPos}</dd>
        <dt>Current delivery</dt><dd>${deliveryLine}</dd>
        <dt>Performance</dt><dd>${performanceLine}</dd>
      </dl>
      ${liftNote ? `<p class="expectation-note">${liftNote}</p>` : ""}
      <p class="expectation-note">Judged on places below your expected finish: 1–2 = slight miss, 3–5 = bad, 6+ = abysmal.
        Super League relegation counts as at least a bad season (clubs expected to fight relegation are judged on staying up).
        Meeting a cup target rescues a slight miss.</p>
    </div>

    ${failurePunishmentHtml(
      clubFailurePunishmentItems(tier),
      `Checked at season archive. See <a href="learning_gpsl.html#club-expectations">Learning GPSL</a> and <a href="stadium.html">Stadium</a> for full rules.`
    )}
  `;

  return data;
}

function renderSubsidyGrid(preview, loadError) {
  const grid = document.getElementById("subsidyGrid");
  if (!grid) return;

  if (loadError) {
    grid.innerHTML = `<p class="subsidy-meta">${loadError}</p>`;
    return;
  }

  if (!preview) {
    grid.innerHTML = '<p class="subsidy-meta">Subsidy preview unavailable.</p>';
    return;
  }

  const hg = preview.homegrown || {};
  const youth = preview.youth || {};
  const bnb = preview.bnb || {};
  const statusOrDash = (s) => (s && s !== "—" ? s : "No tier");

  grid.innerHTML = `
    <div class="subsidy-card">
      <h3>Homegrown (HG)</h3>
      <p class="subsidy-status">${statusOrDash(hg.status)}</p>
      <p class="subsidy-meta">${hg.count ?? 0} homegrown player${hg.count === 1 ? "" : "s"} in squad</p>
      <p class="subsidy-amount">Est. payout ${formatMoney(Number(hg.amount || 0))}</p>
    </div>
    <div class="subsidy-card">
      <h3>Youth</h3>
      <p class="subsidy-status">${statusOrDash(youth.status)}</p>
      <p class="subsidy-meta">${youth.count ?? 0} under-21 player${youth.count === 1 ? "" : "s"} in squad</p>
      <p class="subsidy-amount">Est. payout ${formatMoney(Number(youth.amount || 0))}</p>
    </div>
    <div class="subsidy-card">
      <h3>Weak squad bonus</h3>
      <p class="subsidy-status">${statusOrDash(bnb.status)}</p>
      <p class="subsidy-meta">${bnb.count ?? 0} of ${bnb.min_required ?? 15} at rating ≤${bnb.max_rating ?? 73} · ${formatMoney(Number(bnb.flat_bonus ?? 10000000))} bonus when qualified</p>
      <p class="subsidy-amount">Est. payout ${formatMoney(Number(bnb.amount || 0))}</p>
    </div>
  `;
}

async function loadSubsidyStatus(clubShortName) {
  const { data, error } = await supabase.rpc("gov_subsidy_club_preview", {
    p_club_short_name: clubShortName,
  });

  if (error) {
    const msg = String(error.message || "");
    if (msg.includes("gov_subsidy_club_preview") || msg.includes("function")) {
      renderSubsidyGrid(
        null,
        "Run supabase/sql/government_subsidies.sql in Supabase to enable subsidy status."
      );
      return;
    }
    renderSubsidyGrid(null, msg || "Could not load subsidy status.");
    return;
  }

  renderSubsidyGrid(data, null);
}

function moneyClass(n) {
  const v = Number(n) || 0;
  if (v > 0.5) return "positive";
  if (v < -0.5) return "negative";
  return "muted";
}

function renderBoardFinanceSection({
  balance,
  wages,
  transferBudget,
  projected,
  loansOutstanding,
  loanCount,
  advisory,
}) {
  const grid = document.getElementById("boardFinanceGrid");
  if (!grid) return null;

  const wageHint =
    wages?.players != null
      ? `Players ${formatMoney(wages.players)} · Manager ${formatMoney(wages.manager)}${
          wages.fanFavourite ? ` · FF subsidy −${formatMoney(wages.fanFavourite.subsidy)}` : ""
        }`
      : "";
  const hpCount = Number(advisory?.bidBreakdown?.handpick?.count) || 0;
  const auctionCount = Math.max(0, (advisory?.bidCount || 0) - hpCount);
  const transferHint = advisory?.runwayNegative
    ? `Short by ${formatMoney(Math.abs(advisory.raw))} at season end — no spare money for transfers`
    : advisory?.bidExposure > 0.5
      ? `${
          hpCount > 0 && auctionCount > 0
            ? `${auctionCount} bid${auctionCount === 1 ? "" : "s"} + ${hpCount} handpick`
            : hpCount > 0
              ? `${hpCount} handpick tag${hpCount === 1 ? "" : "s"}`
              : `${advisory.bidCount} winning bid${advisory.bidCount === 1 ? "" : "s"}`
        } (−${formatMoney(advisory.bidExposure)})`
      : "Ops forecast excl. transfers";
  const loanHint =
    loanCount > 0
      ? `${loanCount} open loan${loanCount === 1 ? "" : "s"}`
      : "No open Central Bank loans";

  grid.innerHTML = `
    <a class="board-finance-stat" href="finances.html">
      <div class="label">Balance</div>
      <div class="value ${moneyClass(balance)}">${formatMoney(balance)}</div>
      <span class="hint">Current spendable cash →</span>
    </a>
    <a class="board-finance-stat" href="finances.html">
      <div class="label">Wage bill</div>
      <div class="value muted">${formatMoney(wages?.total ?? 0)}</div>
      <span class="hint">${wageHint || "Seasonal players + manager"} →</span>
    </a>
    <a class="board-finance-stat" href="transfer_center.html">
      <div class="label">Transfer budget</div>
      <div class="value ${moneyClass(transferBudget)}">${formatMoney(transferBudget)}</div>
      <span class="hint">${transferHint} →</span>
    </a>
    <a class="board-finance-stat" href="finances_accounts.html">
      <div class="label">Projected EOS</div>
      <div class="value ${moneyClass(projected)}">${formatMoney(projected)}</div>
      <span class="hint">Balance + pending forecasts →</span>
    </a>
    <a class="board-finance-stat" href="central_bank_counter.html">
      <div class="label">Loans</div>
      <div class="value ${loansOutstanding > 0.5 ? "negative" : "muted"}">${formatMoney(loansOutstanding)}</div>
      <span class="hint">${loanHint} →</span>
    </a>
  `;

  return computeBoardFinanceRating({
    balance,
    projected,
    wages: wages?.total ?? 0,
    loansOutstanding,
    transferBudget,
  });
}

function ratingCardHtml(title, rating, tip) {
  const gradeClass = rating.pending || rating.vacant ? "sound" : rating.className;
  const scoreBit =
    rating.pending || rating.vacant || rating.grade === "—"
      ? ""
      : ` ${rating.grade} — score ${rating.score}/100`;
  return `
    <div class="board-rating">
      <div${tipAttrs(`${tip}${scoreBit}`, `board-rating-grade ${gradeClass}`)}>${rating.grade}</div>
      <div class="board-rating-copy">
        <p class="title">${title} — ${rating.label}</p>
        <p class="summary">${rating.summary}</p>
        <p class="detail">${rating.detail}</p>
      </div>
    </div>
  `;
}

async function loadNetPointsDeducted(clubShort, seasonId) {
  if (!clubShort || !seasonId) return 0;
  const { data, error } = await supabase
    .from("competition_points_deducted_public")
    .select("pts_deducted")
    .eq("club_short_name", clubShort)
    .eq("season_id", seasonId)
    .maybeSingle();
  if (error) {
    console.warn("boardroom points deductions:", error);
    return 0;
  }
  return Math.max(0, Number(data?.pts_deducted) || 0);
}

async function renderBoardRatings({ financeRating, fill, manager }) {
  const el = document.getElementById("boardRatings");
  if (!el) return;

  if (financeRating) lastFinanceRating = financeRating;
  const finance = lastFinanceRating || computeBoardFinanceRating({});

  const statusReady =
    fill &&
    fill.performance_status_ready !== false &&
    fill.performance_band != null;

  const pointsDeducted = await loadNetPointsDeducted(
    fill?.club_short_name || pageClubShort,
    fill?.season_id
  );

  const club = computeClubPerformanceRating({
    ready: Boolean(statusReady),
    band: fill?.performance_band ?? null,
    gap: fill?.performance_gap,
    actualPos: fill?.actual_position,
    expectedPos: fill?.expected_position,
    tier: fill?.club_tier || "",
    pointsDeducted,
  });

  const mgr = computeManagerBoardRating({
    hasManager: Boolean(manager?.manager_id),
    targetMet: manager?.target_met ?? null,
    pendingRenewal: Boolean(manager?.pending_owner_renewal),
    dealHits: manager?.deal_target_hits,
    dealMisses: manager?.deal_target_misses,
    seasonsRemaining: manager?.contract_seasons_remaining,
    seasonPosition: manager?.season_position,
    targetKind: manager?.target_kind,
    targetValue: manager?.target_value,
    managerRating: manager?.manager_rating,
    archived: Boolean(manager?.manager_archived),
  });

  el.hidden = false;
  el.innerHTML = [
    ratingCardHtml(
      "Board finance rating",
      finance,
      "Based on balance, projected end-of-season, wages, and loans."
    ),
    ratingCardHtml(
      "Club performance rating",
      club,
      "Based on season delivery band vs expected finish, prestige tier, underperformance risk, and league points deducted."
    ),
    ratingCardHtml(
      "Manager rating",
      mgr,
      "Based on live deal target, deal hit/miss record, contract remaining, and manager ability rating."
    ),
  ].join("");
}

async function loadBoardFinanceSection(clubShortName) {
  const grid = document.getElementById("boardFinanceGrid");
  try {
    const seasonView = await resolveFinanceSeasonView(supabase, clubShortName);
    const [data, wageBill, loans] = await Promise.all([
      loadFinanceSeasonContext(supabase, clubShortName, { seasonView }),
      loadClubWageBillSummary(supabase, clubShortName).catch((err) => {
        console.warn("boardroom wage bill:", err);
        return { players: 0, manager: 0, total: 0 };
      }),
      loadClubLoans(supabase).catch((err) => {
        console.warn("boardroom loans:", err);
        return [];
      }),
    ]);

    if (data?.missingArchive) {
      if (grid) grid.innerHTML = `<p class="board-meta">Finance snapshot unavailable.</p>`;
      return null;
    }

    const openLoans = (loans || []).filter(
      (l) => Number(l.outstanding_principal || 0) > 0.5
    );
    const loansOutstanding = openLoans.reduce(
      (s, l) => s + Number(l.outstanding_principal || 0),
      0
    );

    let advisory = null;
    try {
      advisory = await computeAdvisoryTransferBudget(supabase, clubShortName, {
        balanceNow: data.balanceNow,
        byLine: data.byLine,
        pendingByLine: data.pendingByLine,
        bidExposure: data.bidExposure,
      });
    } catch (err) {
      console.warn("boardroom advisory budget:", err);
    }

    return renderBoardFinanceSection({
      balance: data.balanceNow,
      wages: wageBill,
      transferBudget: advisory?.spendable ?? 0,
      projected: data.projectedBalance,
      loansOutstanding,
      loanCount: openLoans.length,
      advisory,
    });
  } catch (err) {
    console.warn("boardroom finances:", err);
    if (grid) {
      grid.innerHTML = `<p class="board-meta">${escapeXml(err.message || "Could not load finances.")}</p>`;
    }
    return null;
  }
}

async function isManagerListSackWindow() {
  try {
    const { data, error } = await supabase.rpc("manager_list_sack_window_open");
    if (!error && data != null) return Boolean(data);
  } catch (_) {
    /* fall through */
  }
  const status = await loadCalendarStatus(supabase);
  if (!status?.calendar_configured) return false;
  const m = String(status.active_gpsl_month || "").toLowerCase();
  return ["june", "july", "january"].includes(m);
}

async function loadManagerSection(clubShortName) {
  const statusEl = document.getElementById("managerStatus");
  const hintEl = document.getElementById("managerHint");
  const listBtn = document.getElementById("listManagerBtn");
  const sackBtn = document.getElementById("sackManagerBtn");
  const renewBtn = document.getElementById("renewManagerBtn");

  const { data, error } = await supabase
    .from("manager_club_status_public")
    .select("*")
    .eq("club_short_name", clubShortName)
    .maybeSingle();

  if (error) {
    const msg = String(error.message || "");
    if (statusEl) {
      statusEl.textContent = msg.includes("manager_club_status")
        ? "Run supabase/sql/patches/managers_system.sql (and manager_two_season_deal_eval.sql) to enable managers."
        : msg;
    }
    return null;
  }

  if (!data?.manager_id) {
    if (statusEl) {
      statusEl.innerHTML =
        `<p class="expectation-note">No manager signed. <a href="MGDB.html">Browse MGDB</a> or the manager transfer market.</p>` +
        failurePunishmentHtml(
          managerFailurePunishmentItems(),
          `See <a href="learning_gpsl.html#managers">Learning GPSL</a> for full manager deal rules.`
        );
    }
    setBtnVisible(listBtn, false);
    setBtnVisible(sackBtn, false);
    setBtnVisible(renewBtn, false);
    return null;
  }

  const pendingRenewal = Boolean(data.pending_owner_renewal);
  const archived = Boolean(data.manager_archived);
  const dealRecord = formatDealRecord(data);
  const targetProgress = formatTargetProgress(data);
  const currentPos =
    data.season_position != null ? formatOrdinal(data.season_position) : "—";

  if (statusEl) {
    statusEl.innerHTML = `
      <dl class="expectation-dl">
        <dt>Manager</dt><dd><b>${data.manager_name}</b> (rating ${data.manager_rating})${
          archived
            ? ` <span class="manager-archived-tag">No longer in game</span>`
            : ""
        }</dd>
        <dt>Market value</dt><dd>${formatMoney(Number(data.market_value || 0))}</dd>
        <dt>Contract</dt><dd>${
          archived && pendingRenewal
            ? "Deal complete — cannot renew (catalog exit); full MV when they leave"
            : pendingRenewal
              ? "Deal complete — renew before August to keep them"
              : `${data.contract_seasons_remaining ?? 0} season(s) remaining`
        }</dd>
        <dt>Weekly wage</dt><dd>${formatMoney(Number(data.weekly_wage || 0))}</dd>
        <dt>Division</dt><dd>${leagueBadgeHtml(data.division, { size: "sm" })}${formatDivisionLabel(data.division)}</dd>
        <dt>League position</dt><dd>${currentPos}</dd>
        <dt>Target</dt><dd>${formatManagerTarget(data)}</dd>
        <dt>On target?</dt><dd><span class="${targetProgress.className}">${targetProgress.text}</span></dd>
        ${dealRecord ? `<dt>Deal record</dt><dd>${dealRecord}</dd>` : ""}
        ${formatChartBands(data) ? `<dt>Impact chart</dt><dd>${formatChartBands(data)}</dd>` : ""}
        <dt>Sack allowance</dt><dd>${data.manager_sacks_remaining ? "Available this season" : "Used"}</dd>
      </dl>
      ${
        archived
          ? `<p class="expectation-note expectation-note--archived">Removed from the live manager catalog. Keep them until the deal ends (full market value refund) or sack them. They cannot be listed or renewed. History is retained.</p>`
          : pendingRenewal
            ? `<p class="expectation-note">They hit their personal target in at least one season, and the club did not miss expectation both seasons. Renew in June or July for another 2 seasons — if not renewed before August starts, they are released for market value.</p>`
            : `<p class="expectation-note">On target uses the live league table vs their personal deal target. Club prestige expectation is separate. Final results lock when you run Process manager contracts.</p>`
      }
      ${failurePunishmentHtml(
        managerFailurePunishmentItems(),
        `See <a href="learning_gpsl.html#managers">Learning GPSL</a> for full manager deal rules.`
      )}
    `;
  }

  const januaryWindow = await isManagerListSackWindow();
  const tenureOk =
    archived || data.sack_tenure_eligible == null || Boolean(data.sack_tenure_eligible);

  let previewState = null;
  let openListing = null;
  if (data.manager_id) {
    const [{ data: preview }, { data: listing }] = await Promise.all([
      supabase.rpc("manager_preview_list_state", { p_manager_id: data.manager_id }),
      supabase
        .from("Manager_Transfer_Listings")
        .select("id, status")
        .eq("manager_id", data.manager_id)
        .in("status", ["Active", "Pending Window"])
        .limit(1)
        .maybeSingle(),
    ]);
    previewState = preview;
    openListing = listing;
  }
  const listMode =
    openListing?.status === "Pending Window"
      ? "cancel"
      : openListing?.status === "Active"
        ? "listed"
        : previewState?.available
          ? "preview"
          : "none";

  setBtnVisible(renewBtn, pendingRenewal && !archived);
  setBtnVisible(
    listBtn,
    !archived &&
      !pendingRenewal &&
      (listMode === "cancel" ||
        listMode === "preview" ||
        (januaryWindow && tenureOk && listMode !== "listed"))
  );
  if (listBtn) {
    listBtn.dataset.mode = listMode === "cancel" ? "cancel" : listMode === "preview" ? "preview" : "live";
    listBtn.dataset.previewLabel = previewState?.label || "";
    listBtn.textContent =
      listMode === "cancel"
        ? "Take off preview"
        : listMode === "preview"
          ? "List for preview"
          : "List for transfer";
  }
  setBtnVisible(
    sackBtn,
    januaryWindow &&
      !pendingRenewal &&
      Boolean(data.manager_sacks_remaining) &&
      tenureOk
  );

  if (listBtn) listBtn.dataset.managerId = String(data.manager_id);
  if (sackBtn) {
    sackBtn.dataset.clubShort = clubShortName;
    sackBtn.disabled = !data.manager_sacks_remaining || !tenureOk;
  }

  if (hintEl) {
    if (archived) {
      hintEl.textContent =
        "No longer in game — sack only (or keep until contract ends for full MV). Cannot list or renew.";
    } else if (pendingRenewal) {
      hintEl.textContent =
        "Renewal available in June/July only (also on Squad). Must be done before August or they leave for market value.";
    } else if (listMode === "preview") {
      hintEl.textContent = `List for preview. Other clubs can see them. Bidding starts when the ${previewState?.label || "next"} window opens.`;
    } else if (listMode === "cancel") {
      hintEl.textContent = "Preview listing is up. Take it off any time before the window opens. No bids yet.";
    } else if (!januaryWindow) {
      hintEl.textContent =
        "List for transfer and sack are available in June, July, and January (not August). Eligible managers can be listed for preview before the window opens.";
    } else if (!tenureOk) {
      hintEl.textContent =
        "List and sack: not until mid-season of this spell (summer signing → January; January signing → next June–July).";
    } else {
      hintEl.textContent =
        "List puts them on the Manager Transfer Market. Sack pays half MV (once per season).";
    }
  }

  return data;
}

async function renewManagerContract(hintEl) {
  const { error } = await supabase.rpc("manager_owner_renew");
  if (error) {
    if (hintEl) hintEl.textContent = error.message;
    return false;
  }
  if (hintEl) hintEl.textContent = "Manager renewed for 2 seasons.";
  return true;
}

function wireManagerActions() {
  const listBtn = document.getElementById("listManagerBtn");
  const sackBtn = document.getElementById("sackManagerBtn");
  const renewBtn = document.getElementById("renewManagerBtn");
  const hintEl = document.getElementById("managerHint");

  if (renewBtn && !renewBtn.dataset.wired) {
    renewBtn.dataset.wired = "1";
    renewBtn.addEventListener("click", async () => {
      if (boardPreview) return;
      if (
        !confirm(
          "Renew manager for another 2-season deal?\n\nIf not renewed before August starts they are released for market value."
        )
      ) {
        return;
      }
      renewBtn.disabled = true;
      const ok = await renewManagerContract(hintEl);
      renewBtn.disabled = false;
      if (ok && pageClubShort) {
        const [fill, mgr] = await Promise.all([
          loadExpectationSection(pageClubShort),
          loadManagerSection(pageClubShort),
        ]);
        renderBoardRatings({ fill, manager: mgr });
        renderHeroStats({
          clubLabel: fullClubName(pageClubShort) || pageClubShort,
          tier: formatClubTierLabel(fill?.club_tier),
          managerName: mgr?.manager_name,
        });
      }
    });
  }

  if (listBtn && !listBtn.dataset.wired) {
    listBtn.dataset.wired = "1";
    listBtn.addEventListener("click", async () => {
      if (boardPreview) return;
      const managerId = Number(listBtn.dataset.managerId);
      if (!managerId) return;
      const mode = listBtn.dataset.mode || "live";
      const when = listBtn.dataset.previewLabel
        ? `the ${listBtn.dataset.previewLabel} window opens`
        : "the next manager window opens";
      const confirmText =
        mode === "cancel"
          ? "Take this manager off the preview list?\n\nThey stay at your club. Nothing has gone to auction."
          : mode === "preview"
            ? `List this manager for preview?\n\nOther clubs can see them. Bidding does not start until ${when}.`
            : "List this manager on the Manager Transfer Market?\n\nOther clubs can bid. The auction runs at least 24 hours.";
      if (!confirm(confirmText)) return;
      listBtn.disabled = true;
      const { error } = await supabase.rpc(
        mode === "cancel" ? "manager_cancel_preview_listing" : "manager_list_for_transfer",
        { p_manager_id: managerId }
      );
      listBtn.disabled = false;
      if (error) {
        if (hintEl) hintEl.textContent = error.message;
        return;
      }
      if (hintEl) {
        hintEl.textContent =
          mode === "cancel"
            ? "Preview listing removed."
            : mode === "preview"
              ? `Listed for preview. Bidding starts when ${when}.`
              : "Manager listed — see Manager Transfer Market.";
      }
      if (pageClubShort) {
        await refreshNavClubListingState(pageClubShort);
        await loadManagerSection(pageClubShort);
      }
      refreshNavListingIndicators();
    });
  }

  if (sackBtn && !sackBtn.dataset.wired) {
    sackBtn.dataset.wired = "1";
    sackBtn.addEventListener("click", async () => {
      if (boardPreview) return;
      if (
        !confirm(
          "Sack manager? You receive half market value, cannot sack again this season, and cannot re-sign this manager until next season."
        )
      ) {
        return;
      }
      const short = sackBtn.dataset.clubShort;
      sackBtn.disabled = true;
      const { error } = await supabase.rpc("manager_sack");
      sackBtn.disabled = false;
      if (error) {
        if (hintEl) hintEl.textContent = error.message;
        return;
      }
      if (hintEl) {
        hintEl.textContent =
          "Manager sacked. You cannot re-sign them until next season.";
      }
      if (short) {
        const [fill, mgr] = await Promise.all([
          loadExpectationSection(short),
          loadManagerSection(short),
        ]);
        renderBoardRatings({ fill, manager: mgr });
        renderHeroStats({
          clubLabel: fullClubName(short) || short,
          tier: formatClubTierLabel(fill?.club_tier),
          managerName: mgr?.manager_name,
        });
      }
    });
  }
}

async function initBoardroom() {
  initGpslInfoTips();
  renderBoardroomIntro();
  await initGlobal();
  await loadClubsMap();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  const preview = await resolveAdminClubContext(user, "gpsl_admin_boardroom_club");
  await mountAdminClubPicker(preview, {
    sessionKey: "gpsl_admin_boardroom_club",
    label: "Preview club boardroom: ",
  });
  boardPreview = !!preview.adminPreview;

  if (preview.noClub || !preview.shortName) {
    showLoadError(
      "No club is linked to your account. Ask an admin to link your club under Owner administration."
    );
    return;
  }

  const { data: club, error } = await supabase
    .from("Clubs")
    .select("ShortName, Club")
    .eq("ShortName", preview.shortName)
    .maybeSingle();

  if (error) {
    showLoadError(`Could not load club (${error.message}).`);
    return;
  }

  if (!club?.ShortName) {
    showLoadError("Club not found.");
    return;
  }

  pageClubShort = club.ShortName;
  const clubLabel = fullClubName(club.ShortName) || club.Club || club.ShortName;
  setBoardCrestName(clubLabel);
  const title = document.getElementById("boardTitle");
  if (title) title.textContent = `${clubLabel} Boardroom`;
  const tagline = document.getElementById("boardTagline");
  if (tagline) {
    tagline.textContent = `Finances · performance · manager · subsidies · analysis`;
  }

  wireManagerActions();

  const [fill, mgr, , financeRating] = await Promise.all([
    loadExpectationSection(club.ShortName),
    loadManagerSection(club.ShortName),
    loadSubsidyStatus(club.ShortName),
    loadBoardFinanceSection(club.ShortName),
    loadSeasonPositionChart(supabase, club.ShortName, { maxSeasons: 2 }),
  ]);

  renderBoardRatings({
    financeRating,
    fill,
    manager: mgr,
  });

  renderHeroStats({
    clubLabel,
    tier: formatClubTierLabel(fill?.club_tier),
    managerName: mgr?.manager_name,
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initBoardroom().catch((err) => {
    console.error("Boardroom init failed:", err);
    showLoadError(
      err?.message || "Boardroom failed to load. Try a hard refresh (Ctrl+F5)."
    );
  });
});
