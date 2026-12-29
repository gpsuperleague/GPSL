import {
  loadMe,
  loadClubBalance,
  loadWageBill,
  loadEosForecast,
  loadStadiumExpansionStatus,
  clubBadgeUrl,
} from "../api.js?v=20261229-ground";
import { supabase } from "../supabase.js";
import {
  computeBoardFinanceRating,
  computeClubPerformanceRating,
  computeManagerBoardRating,
} from "../../../boardroom_rules.js";
import { escapeHtml, formatMoney, setStatus } from "../util.js";

function tierLabel(tier) {
  if (tier === "big") return "Big club";
  if (tier === "medium") return "Medium club";
  if (tier === "low") return "Low club";
  return tier || "—";
}

function ratingBlock(title, rating) {
  const pending = rating?.pending || rating?.vacant || rating?.grade === "—";
  const grade = pending ? "—" : rating?.grade || "—";
  const score = pending ? rating?.label || "Pending" : `${rating.label} · ${rating.score}/100`;
  return `
    <article class="cd-rating">
      <div class="cd-grade">${escapeHtml(grade)}</div>
      <div>
        <h3>${escapeHtml(title)}</h3>
        <p class="cd-score">${escapeHtml(score)}</p>
        <p>${escapeHtml(rating?.summary || "")}</p>
        <p class="muted">${escapeHtml(rating?.detail || "")}</p>
      </div>
    </article>`;
}

function subsidyCard(title, row, countLabel) {
  const status = row?.status && row.status !== "—" ? row.status : "No tier";
  return `
    <article class="cd-sub">
      <h3>${escapeHtml(title)}</h3>
      <p class="cd-score">${escapeHtml(status)}</p>
      <p class="muted">${escapeHtml(String(row?.count ?? 0))} ${escapeHtml(countLabel)}</p>
      <p>Est. payout ${escapeHtml(formatMoney(Number(row?.amount || 0)))}</p>
    </article>`;
}

async function loadLoansOutstanding() {
  const { data, error } = await supabase
    .from("club_loans_public")
    .select("outstanding_principal");
  if (error) return 0;
  return (data || []).reduce((sum, row) => sum + Number(row.outstanding_principal || 0), 0);
}

async function loadTransferBudget(club, balance) {
  try {
    const finance = await import("../../../finance_page_common.js");
    const advisoryMod = await import("../../../finance_advisory_budget.js");
    if (
      typeof finance.loadFinanceSeasonContext !== "function" ||
      typeof advisoryMod.computeAdvisoryTransferBudget !== "function"
    ) {
      return 0;
    }
    const ctx = await finance.loadFinanceSeasonContext(supabase, club);
    const advisory = await advisoryMod.computeAdvisoryTransferBudget(supabase, club, {
      balanceNow: ctx?.balanceNow ?? balance,
      byLine: ctx?.byLine,
      pendingByLine: ctx?.pendingByLine,
      bidExposure: ctx?.bidExposure,
    });
    return Number(advisory?.spendable) || 0;
  } catch (err) {
    console.warn("club details transfer budget", err);
    return 0;
  }
}

export async function renderClubDetails(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Club Details</h1>
        <p class="screen-sub" id="cdSub">Your club</p>
        <div class="app-tabs" id="cdTabs" role="tablist" hidden>
          <button type="button" class="app-tab is-on" data-tab="club">Club</button>
          <button type="button" class="app-tab" data-tab="manager">Manager</button>
          <button type="button" class="app-tab" data-tab="stadium">Stadium</button>
          <button type="button" class="app-tab" data-tab="board">Board</button>
          <button type="button" class="app-tab" data-tab="subsidies">Subsidies</button>
        </div>
      </header>
      <p class="status" id="cdStatus">Loading…</p>
      <div id="cdBody"></div>
    </section>
  `;

  const status = root.querySelector("#cdStatus");
  const body = root.querySelector("#cdBody");
  const sub = root.querySelector("#cdSub");

  try {
    const me = await loadMe();
    const club = me?.club_short_name;
    if (!club) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">No club is linked to this account.</p>`;
      return;
    }

    const [
      clubRes,
      fillRes,
      managerRes,
      subsidyRes,
      stadiumRes,
      balanceRow,
      wages,
      loans,
      expansion,
    ] = await Promise.all([
      supabase
        .from("Clubs")
        .select("ShortName, Club, Stadium, Capacity, Nation")
        .eq("ShortName", club)
        .maybeSingle(),
      supabase.rpc("competition_compute_stadium_fill", { p_club_short_name: club }),
      supabase
        .from("manager_club_status_public")
        .select("*")
        .eq("club_short_name", club)
        .maybeSingle(),
      supabase.rpc("gov_subsidy_club_preview", { p_club_short_name: club }),
      supabase
        .from("club_ingame_stadium_public")
        .select("stadium_name")
        .eq("club_short_name", club)
        .maybeSingle(),
      loadClubBalance(club),
      loadWageBill(club),
      loadLoansOutstanding(),
      loadStadiumExpansionStatus().catch(() => null),
    ]);

    const profile = clubRes.data || {};
    const fill = fillRes.error ? null : fillRes.data;
    const manager = managerRes.error ? null : managerRes.data;
    const balance = Number(balanceRow?.balance ?? 0);
    const eos = await loadEosForecast(club, balance);
    const projected = Number(eos?.projected ?? balance);
    const transferBudget = await loadTransferBudget(club, balance);

    let pointsDeducted = 0;
    if (fill?.season_id) {
      const ded = await supabase
        .from("competition_points_deducted_public")
        .select("pts_deducted")
        .eq("club_short_name", club)
        .eq("season_id", fill.season_id)
        .maybeSingle();
      pointsDeducted = Math.max(0, Number(ded.data?.pts_deducted) || 0);
    }

    const financeRating = computeBoardFinanceRating({
      balance,
      projected,
      wages: wages?.total ?? 0,
      loansOutstanding: loans,
      transferBudget,
    });
    const statusReady =
      fill && fill.performance_status_ready !== false && fill.performance_band != null;
    const performanceRating = computeClubPerformanceRating({
      ready: Boolean(statusReady),
      band: fill?.performance_band ?? null,
      gap: fill?.performance_gap,
      actualPos: fill?.actual_position,
      expectedPos: fill?.expected_position,
      tier: fill?.club_tier || "",
      pointsDeducted,
    });
    const managerRating = computeManagerBoardRating({
      hasManager: Boolean(manager?.manager_id),
      targetMet: manager?.target_met ?? null,
      pendingRenewal: Boolean(manager?.pending_owner_renewal),
      dealHits: manager?.deal_target_hits,
      dealMisses: manager?.deal_target_misses,
      seasonsRemaining: manager?.contract_seasons_remaining,
      seasonPosition: manager?.season_position,
      targetKind: manager?.target_kind,
      targetValue: manager?.target_value,
      managerRating: manager?.manager_rating ?? fill?.manager_rating,
      archived: Boolean(manager?.manager_archived),
    });

    const name = profile.Club || club;
    const badge = clubBadgeUrl(club);
    const managerName = manager?.manager_name || "Vacant";
    const ability =
      manager?.manager_rating != null
        ? `Rating ${manager.manager_rating}`
        : fill?.manager_rating
          ? `Club manager rating ${fill.manager_rating}`
          : "No manager signed";
    const ingame = stadiumRes.data?.stadium_name || "";
    const subsidy = subsidyRes.error ? null : subsidyRes.data;
    const capacity =
      expansion?.current_capacity ?? profile.Capacity ?? fill?.capacity ?? null;
    const expandLabel = expansion?.active_order_id
      ? "Expansion in progress"
      : "Expand stadium";

    sub.textContent = `${name} · ${club}`;
    setStatus(status, "");

    body.innerHTML = `
      <div data-cd="club">
        <header class="cd-hero">
          ${badge ? `<img src="${escapeHtml(badge)}" alt="" onerror="this.style.display='none'" />` : ""}
          <div>
            <h2>${escapeHtml(name)}</h2>
            <p>${escapeHtml(profile.Nation || "—")} · ${escapeHtml(club)}</p>
          </div>
        </header>
        <div class="cd-facts">
          <div><span>Club tier</span><b>${escapeHtml(tierLabel(fill?.club_tier))}</b></div>
          <div><span>Nation</span><b>${escapeHtml(profile.Nation || "—")}</b></div>
          <div><span>Short name</span><b>${escapeHtml(club)}</b></div>
        </div>
        ${
          fillRes.error
            ? `<p class="empty">${escapeHtml(fillRes.error.message || "Club tier unavailable.")}</p>`
            : `<p class="cd-note">Expected finish ${escapeHtml(
                String(fill?.expected_position ?? "—")
              )} · league ${escapeHtml(String(fill?.actual_position ?? "—"))}</p>`
        }
      </div>
      <div data-cd="manager" hidden>
        <div class="cd-facts">
          <div><span>Manager</span><b>${escapeHtml(managerName)}</b><em>${escapeHtml(ability)}</em></div>
        </div>
        ${ratingBlock("Manager rating", managerRating)}
      </div>
      <div data-cd="stadium" hidden>
        <div class="cd-facts">
          <div><span>Stadium</span><b>${escapeHtml(profile.Stadium || "—")}</b><em>${
            capacity != null ? `${escapeHtml(Number(capacity).toLocaleString("en-GB"))} seats` : "Capacity —"
          }</em></div>
        </div>
        ${ingame ? `<p class="cd-note">Use this stadium in game: <b>${escapeHtml(ingame)}</b></p>` : ""}
        <button type="button" class="cd-expand" id="cdExpandStadium">${escapeHtml(expandLabel)}</button>
      </div>
      <div data-cd="board" hidden>
        <h2 class="cd-h">Board ratings</h2>
        ${ratingBlock("Board finance rating", financeRating)}
        ${ratingBlock("Club performance rating", performanceRating)}
      </div>
      <div data-cd="subsidies" hidden>
        <h2 class="cd-h">Government subsidies</h2>
        <p class="muted">Squad status now. Payouts post at season end.</p>
        ${
          subsidy
            ? `<div class="cd-subs">
                ${subsidyCard("Homegrown", subsidy.homegrown, "homegrown players")}
                ${subsidyCard("Youth", subsidy.youth, "under-21 players")}
                ${subsidyCard("Weak squad", subsidy.bnb, "players in the weak-squad band")}
              </div>`
            : `<p class="empty">${escapeHtml(
                subsidyRes.error?.message || "Subsidy status is available when you are signed in as this club’s owner."
              )}</p>`
        }
      </div>
    `;

    const tabs = root.querySelector("#cdTabs");
    if (tabs) tabs.hidden = false;
    const titles = {
      club: "Name, nation and league standing",
      manager: "Manager and manager rating",
      stadium: "Stadium and capacity",
      board: "Board finance and performance",
      subsidies: "Homegrown, youth and weak-squad payouts",
    };
    const showClubTab = (tab) => {
      body.querySelectorAll("[data-cd]").forEach((el) => {
        el.hidden = el.dataset.cd !== tab;
      });
      root.querySelectorAll("#cdTabs .app-tab").forEach((btn) => {
        btn.classList.toggle("is-on", btn.dataset.tab === tab);
      });
      sub.textContent = titles[tab] || `${name} · ${club}`;
    };
    showClubTab("club");
    tabs?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tab]");
      if (!btn) return;
      showClubTab(btn.dataset.tab);
    });
    root.querySelector("#cdExpandStadium")?.addEventListener("click", () => {
      if (typeof go === "function") go("page:stadium.html#expansionPanel");
    });
  } catch (err) {
    setStatus(status, err?.message || "Could not load club details", true);
  }
}
