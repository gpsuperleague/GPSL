import { supabase, initGlobal } from "./global.js";
import { formatMoney } from "./competition.js";
import {
  discordChatLinkHtml,
  wireDiscordChatLinks,
} from "./discord_open.js?v=20260921-app-first";
import { initGpslInfoTips, tipAttrs } from "./gpsl_info_tips.js";

const COLUMNS = [
  { key: "club_name", label: "Club", sort: "club_name", tip: "Click a club to open its page. “Vacant” means no owner yet." },
  { key: "stadium_name", label: "Stadium", sort: "stadium_name", tip: "The club's home ground." },
  { key: "nation", label: "Nation", sort: "nation", tip: "The club's country." },
  { key: "stadium_capacity", label: "Capacity", sort: "stadium_capacity", tip: "Current stadium seats." },
  { key: "stadium_max_capacity", label: "Max capacity", sort: "stadium_max_capacity", tip: "The most seats this stadium can be expanded to." },
  {
    key: "stadium_expansion_potential",
    label: "Expansion headroom",
    sort: "stadium_expansion_potential",
    tip: "Seats you can still add (max capacity minus current). Expanding needs the stadium filling to 100% first.",
  },
  {
    key: "club_expectation_label",
    label: "League expectation",
    sort: "club_expectation",
    tip: "The board's main target: the expected league finish, based on prestige rank. Same finish in either division. Hover a cell for the exact position.",
  },
  {
    key: "club_cup_expectation_sl",
    label: "Cup backup (Superleague)",
    sort: "club_cup_expectation_sl",
    tip: "Cup target if you're in the Superleague. Backup only: hitting it rescues a slight league miss (no board fine or forced listing), never a bad or abysmal season.",
  },
  {
    key: "club_cup_expectation_ch",
    label: "Cup backup (Championship)",
    sort: "club_cup_expectation_ch",
    tip: "Cup target if you're in the Championship. Backup only: hitting it rescues a slight league miss, never a bad or abysmal season.",
  },
  { key: "club_market_value", label: "Squad MV", sort: "club_market_value", tip: "Total market value of the club's contracted players." },
  { key: "stadium_value", label: "Stadium value", sort: "stadium_value", tip: "Capacity × ₿1,500." },
  { key: "stadium_maintenance_cost", label: "Stadium maintenance", sort: "stadium_maintenance_cost", tip: "Stadium upkeep: a set % of stadium value (admin-adjustable). Bigger stadiums cost more to run." },
  { key: "gate_money_full", label: "Gate 100%", sort: "gate_money_full", tip: "Gate money from a sold-out home match (capacity × ₿20)." },
  { key: "gate_money_80", label: "Gate 80%", sort: "gate_money_80", tip: "Gate money from a home match at 80% full." },
  { key: "owner_tag", label: "Owner", sort: "owner_tag", tip: "Current owner, or Vacant." },
  { key: "interest", label: "Interest", sort: null, tip: "Mark clubs you're interested in (or as a backup) ahead of the club auction, and see how many owners want each club." },
  { key: "prestige_rank", label: "Prestige", sort: "prestige_rank", tip: "Prestige rank (1 = biggest club) and club status (Big / Medium / Small). Drives the league expectation, club tier and attendance. Big clubs may register 1 extra star player." },
];

let allRows = [];
let sortKey = "prestige_rank";
let sortDir = "asc";
let page = 1;
let pageSize = 100;
/** @type {any} */
let interestState = null;
/** @type {any} */
let interestModalClub = null;

function setStatus(msg) {
  const el = document.getElementById("statusNote");
  if (el) el.textContent = msg || "";
}

function setError(msg) {
  const el = document.getElementById("cdbError");
  if (el) el.textContent = msg || "";
}

function moneyCell(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  return `<span class="money">${formatMoney(v)}</span>`;
}

function isVacant(row) {
  return row?.owner_id == null && String(row?.club_short_name || "").toUpperCase() !== "FOREIGN";
}

function interestsByClubMap() {
  const map = new Map();
  for (const row of interestState?.interests || []) {
    map.set(row.club_short_name, row);
  }
  return map;
}

function myMarkFor(clubShortName) {
  const interest = interestState?.mine_interest;
  const backup = interestState?.mine_backup;
  if (interest?.club_short_name === clubShortName) return interest;
  if (backup?.club_short_name === clubShortName) return backup;
  return null;
}

function ownersTooltip(owners, label) {
  if (!owners?.length) return `${label}: none`;
  return (
    `${label}:\n` +
    owners
      .map((o) => {
        const tag = o.owner_tag || "—";
        return o.note ? `• ${tag} — ${o.note}` : `• ${tag}`;
      })
      .join("\n")
  );
}

function renderInterestBanner() {
  const el = document.getElementById("interestBanner");
  if (!el) return;

  const url = interestState?.discord_chat_url || null;
  const frozen = Boolean(interestState?.frozen);
  const canMark = Boolean(interestState?.can_mark);
  const canView = Boolean(interestState?.can_view);
  const s1Confirmed = Boolean(interestState?.season1_confirmed);
  const mineI = interestState?.mine_interest;
  const mineB = interestState?.mine_backup;

  const parts = [];
  parts.push(
    `<b>Club preference</b> — Season 1 confirmed owners mark <b>1 interest</b> and <b>1 backup</b> on any club. Hover ★ / ☆ to see who and spot clashes.`
  );
  if (url) {
    parts.push(
      ` ${discordChatLinkHtml(url)} to discuss with others.`
    );
  } else {
    parts.push(
      ` <span class="discord-missing">Discord chat link not set yet</span> (admin: Transfer management → Club auction → Discord auction chat URL).`
    );
  }
  if (frozen) {
    parts.push(' <span class="frozen">Marks are frozen while bidding is open.</span>');
  } else if (canMark) {
    const iLabel = mineI ? escapeHtml(mineI.club_name || mineI.club_short_name) : "none";
    const bLabel = mineB ? escapeHtml(mineB.club_name || mineB.club_short_name) : "none";
    const incomplete = !mineI || !mineB;
    parts.push(` Your interest: <b>${iLabel}</b> · backup: <b>${bLabel}</b>.`);
    if (incomplete) {
      parts.push(
        ' <span class="frozen">Required before club auction:</span> mark <b>1 interest</b> and <b>1 backup</b> (click a club’s ★ button).'
      );
    }
  } else if (!s1Confirmed && canView) {
    parts.push(
      ' <span class="frozen">Only Season 1 confirmed owners can mark clubs.</span> You can view other people’s marks.'
    );
  } else if (canView) {
    parts.push(" You can view marks; set your owner tag on Owner details to mark clubs.");
  } else {
    parts.push(
      ' Sign in with a Season 1 confirmed owner account (and set your owner tag) to mark preferred clubs.'
    );
  }

  el.innerHTML = parts.join("");
  el.style.display = "block";
}

async function loadInterestState() {
  const { data, error } = await supabase.rpc("club_auction_interest_list");
  if (error) {
    console.warn("club_database: interest list failed", error);
    interestState = {
      ok: false,
      frozen: false,
      can_mark: false,
      can_view: false,
      season1_confirmed: false,
      max_interests: 1,
      max_backups: 1,
      my_interest_count: 0,
      my_backup_count: 0,
      discord_chat_url: null,
      interests: [],
      mine: [],
      mine_interest: null,
      mine_backup: null,
    };
  } else {
    interestState = data;
  }
  renderInterestBanner();
}

function interestCellHtml(row) {
  const clubShort = row.club_short_name || "";
  if (String(clubShort).toUpperCase() === "FOREIGN") {
    return `<td class="interest-cell"><span style="color:#555;">—</span></td>`;
  }

  const group = interestsByClubMap().get(clubShort);
  const canView = Boolean(interestState?.can_view);
  const canMark = Boolean(interestState?.can_mark);
  const frozen = Boolean(interestState?.frozen);
  const mine = myMarkFor(clubShort);

  const iCount = Number(group?.interest_count || 0);
  const bCount = Number(group?.backup_count || 0);
  const iOwners = group?.interest_owners || [];
  const bOwners = group?.backup_owners || [];

  let countsHtml = "";
  if (canView) {
    const iTitle = escapeHtml(ownersTooltip(iOwners, "Interest"));
    const bTitle = escapeHtml(ownersTooltip(bOwners, "Backup"));
    countsHtml = `<div class="interest-counts">
      <span class="interest-count" title="${iTitle}">★ ${iCount}</span>
      <span class="backup-count" title="${bTitle}">☆ ${bCount}</span>
    </div>`;
  } else {
    countsHtml = `<div class="interest-counts" style="color:#666;">—</div>`;
  }

  let btnHtml = "";
  if (canMark || mine) {
    const label = mine
      ? frozen
        ? mine.mark_kind === "backup"
          ? "Your backup"
          : "Your interest"
        : "Edit mark"
      : "Mark";
    const cls = "interest-btn" + (mine ? " is-marked" : "");
    const disabled = !canMark && !mine ? " disabled" : "";
    btnHtml = `<button type="button" class="${cls}" data-interest-club="${escapeHtml(
      clubShort
    )}"${disabled}>${label}</button>`;
  }

  return `<td class="interest-cell" data-club="${escapeHtml(clubShort)}">
    ${countsHtml}
    ${btnHtml}
  </td>`;
}

function buildHead() {
  const head = document.getElementById("tableHead");
  if (!head) return;
  head.innerHTML =
    "<tr>" +
    COLUMNS.map((c) => {
      if (!c.sort) return `<th${tipAttrs(c.tip)}>${c.label}</th>`;
      const cls =
        sortKey === c.sort ? (sortDir === "asc" ? "sort-asc" : "sort-desc") : "";
      return `<th${tipAttrs(c.tip, cls)} data-sort="${c.sort}">${c.label}</th>`;
    }).join("") +
    "</tr>";
  head.querySelectorAll("th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (sortKey === key) sortDir = sortDir === "asc" ? "desc" : "asc";
      else {
        sortKey = key;
        sortDir = "asc";
      }
      page = 1;
      render();
    });
  });
}

function filteredRows() {
  const q = String(document.getElementById("filterSearch")?.value || "")
    .trim()
    .toLowerCase();
  const nation = document.getElementById("filterNation")?.value || "";
  const ownerFilter = document.getElementById("filterOwner")?.value || "";
  const interestFilter = document.getElementById("filterInterest")?.value || "";
  const byClub =
    interestFilter === "multi" ? interestsByClubMap() : null;
  return allRows.filter((r) => {
    const short = String(r.club_short_name || "").toUpperCase();
    if (short === "REV" || short === "FOREIGN") return false;
    if (nation && String(r.nation || "") !== nation) return false;
    if (ownerFilter === "vacant" && !isVacant(r)) return false;
    if (ownerFilter === "owned" && isVacant(r)) return false;
    if (byClub) {
      const iCount = Number(
        byClub.get(r.club_short_name)?.interest_count || 0
      );
      if (iCount < 2) return false;
    }
    if (!q) return true;
    const hay = [
      r.club_name,
      r.club_short_name,
      r.stadium_name,
      r.nation,
      r.owner_tag,
      r.manager_name,
    ]
      .map((x) => String(x || "").toLowerCase())
      .join(" ");
    return hay.includes(q);
  });
}

function sortedRows(rows) {
  const dir = sortDir === "desc" ? -1 : 1;
  const key = sortKey;
  return [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === "number" || typeof bv === "number") {
      return (Number(av) - Number(bv)) * dir;
    }
    return String(av).localeCompare(String(bv), undefined, { sensitivity: "base" }) * dir;
  });
}

function render() {
  buildHead();
  const rows = sortedRows(filteredRows());
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (page > pages) page = pages;
  const start = (page - 1) * pageSize;
  const slice = rows.slice(start, start + pageSize);

  const body = document.getElementById("tableBody");
  if (!body) return;
  body.innerHTML = slice
    .map((r) => {
      const clubHref = `club.html?club=${encodeURIComponent(r.club_short_name || "")}`;
      const vacantBadge = isVacant(r) ? `<span class="vacant-badge">Vacant</span>` : "";
      return `<tr>
        <td class="left"><a class="club-link" href="${clubHref}">${escapeHtml(
          r.club_name || r.club_short_name
        )}</a>${vacantBadge}</td>
        <td class="left">${escapeHtml(r.stadium_name || "—")}</td>
        <td class="left">${escapeHtml(r.nation || "—")}</td>
        <td>${fmtInt(r.stadium_capacity)}</td>
        <td>${fmtInt(r.stadium_max_capacity)}</td>
        <td>${fmtInt(r.stadium_expansion_potential)}</td>
        <td class="left" title="${
          r.club_expectation != null ? `Baseline P${escapeHtml(String(r.club_expectation))}` : ""
        }">${escapeHtml(r.club_expectation_label || "—")}</td>
        <td class="left cup-backup" title="If in the Superleague. Backup only: rescues a slight league miss, never a bad one">${escapeHtml(
          r.club_cup_expectation_sl || "—"
        )}</td>
        <td class="left cup-backup" title="If in the Championship. Backup only: rescues a slight league miss, never a bad one">${escapeHtml(
          r.club_cup_expectation_ch || "—"
        )}</td>
        <td title="Sum of contracted players’ market values">${moneyCell(r.club_market_value)}</td>
        <td title="Capacity × ₿1,500">${moneyCell(r.stadium_value)}</td>
        <td>${moneyCell(r.stadium_maintenance_cost)}</td>
        <td>${moneyCell(r.gate_money_full)}</td>
        <td>${moneyCell(r.gate_money_80)}</td>
        <td>${escapeHtml(r.owner_tag || (isVacant(r) ? "Vacant" : "—"))}</td>
        ${interestCellHtml(r)}
        <td>${r.prestige_rank != null ? escapeHtml(String(r.prestige_rank)) : "—"}${clubTierBadgeHtml(r)}</td>
      </tr>`;
    })
    .join("");

  body.querySelectorAll("[data-interest-club]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const short = btn.getAttribute("data-interest-club");
      const row = allRows.find((r) => r.club_short_name === short);
      if (row) openInterestModal(row);
    });
  });

  setStatus(`${total} clubs · page ${page}/${pages}`);

  const pager = document.getElementById("pager");
  if (pager) {
    pager.innerHTML = `
      <button type="button" class="button gpsl-view-ok" id="prevPage" ${page <= 1 ? "disabled" : ""}>Prev</button>
      <button type="button" class="button gpsl-view-ok" id="nextPage" ${page >= pages ? "disabled" : ""}>Next</button>
    `;
    document.getElementById("prevPage")?.addEventListener("click", () => {
      page -= 1;
      render();
    });
    document.getElementById("nextPage")?.addEventListener("click", () => {
      page += 1;
      render();
    });
  }
}

function selectedMarkKind() {
  const el = document.querySelector('input[name="cdbMarkKind"]:checked');
  return el?.value === "backup" ? "backup" : "interest";
}

function openInterestModal(row) {
  interestModalClub = row;
  const modal = document.getElementById("cdbInterestModal");
  const title = document.getElementById("cdbInterestModalTitle");
  const note = document.getElementById("cdbInterestNote");
  const err = document.getElementById("cdbInterestModalError");
  const saveBtn = document.getElementById("cdbInterestSaveBtn");
  const clearBtn = document.getElementById("cdbInterestClearBtn");
  const help = document.getElementById("cdbInterestModalHelp");
  if (!modal || !row) return;

  const mine = myMarkFor(row.club_short_name);
  const frozen = Boolean(interestState?.frozen);
  const canMark = Boolean(interestState?.can_mark);
  const kind = mine?.mark_kind === "backup" ? "backup" : "interest";

  const interestRadio = document.getElementById("cdbMarkInterest");
  const backupRadio = document.getElementById("cdbMarkBackup");
  if (interestRadio) interestRadio.checked = kind === "interest";
  if (backupRadio) backupRadio.checked = kind === "backup";
  if (interestRadio) interestRadio.disabled = frozen || !canMark;
  if (backupRadio) backupRadio.disabled = frozen || !canMark;

  if (title) {
    title.textContent = `${mine ? "Your mark" : "Mark club"} — ${row.club_name || row.club_short_name}`;
  }
  if (help) {
    help.textContent =
      "Choose Interest (primary) or Backup (1 of each). Marking a new club as Interest/Backup replaces your previous pick of that type.";
  }
  if (note) {
    note.value = mine?.note || "";
    note.disabled = frozen || (!canMark && !mine);
  }
  if (err) err.textContent = "";
  if (saveBtn) {
    saveBtn.disabled = frozen || !canMark;
    saveBtn.textContent = mine ? "Update mark" : "Save mark";
  }
  if (clearBtn) clearBtn.disabled = frozen || !mine;

  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
}

function closeInterestModal() {
  const modal = document.getElementById("cdbInterestModal");
  if (modal) {
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
  }
  interestModalClub = null;
}

function wireInterestModal() {
  document.getElementById("cdbInterestModalClose")?.addEventListener("click", closeInterestModal);
  document.getElementById("cdbInterestModal")?.addEventListener("click", (e) => {
    if (e.target?.id === "cdbInterestModal") closeInterestModal();
  });

  document.getElementById("cdbInterestSaveBtn")?.addEventListener("click", async () => {
    if (!interestModalClub) return;
    const err = document.getElementById("cdbInterestModalError");
    const noteVal = document.getElementById("cdbInterestNote")?.value || "";
    const btn = document.getElementById("cdbInterestSaveBtn");
    if (btn) btn.disabled = true;
    if (err) err.textContent = "";
    const { data, error } = await supabase.rpc("club_auction_interest_set", {
      p_club_short_name: interestModalClub.club_short_name,
      p_note: noteVal.trim() || null,
      p_mark_kind: selectedMarkKind(),
    });
    if (btn) btn.disabled = false;
    if (error) {
      if (err) err.textContent = error.message;
      return;
    }
    interestState = data;
    renderInterestBanner();
    closeInterestModal();
    render();
  });

  document.getElementById("cdbInterestClearBtn")?.addEventListener("click", async () => {
    if (!interestModalClub) return;
    const err = document.getElementById("cdbInterestModalError");
    const btn = document.getElementById("cdbInterestClearBtn");
    if (btn) btn.disabled = true;
    if (err) err.textContent = "";
    const { data, error } = await supabase.rpc("club_auction_interest_clear", {
      p_club_short_name: interestModalClub.club_short_name,
    });
    if (btn) btn.disabled = false;
    if (error) {
      if (err) err.textContent = error.message;
      return;
    }
    interestState = data;
    renderInterestBanner();
    closeInterestModal();
    render();
  });
}

function fmtInt(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  return Math.round(v).toLocaleString("en-GB");
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function fillNationFilter() {
  const sel = document.getElementById("filterNation");
  if (!sel) return;
  const nations = [...new Set(allRows.map((r) => r.nation).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
  const cur = sel.value;
  sel.innerHTML =
    `<option value="">All</option>` +
    nations.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("");
  sel.value = cur;
}

async function loadClubs() {
  setError("");
  setStatus("Loading clubs…");
  const { data, error } = await supabase
    .from("clubs_database_public")
    .select("*")
    .order("prestige_rank", { ascending: true, nullsFirst: false });

  if (error) {
    setError(
      error.message +
        " — run supabase/sql/patches/clubs_database_public.sql in Supabase."
    );
    setStatus("");
    return;
  }
  allRows = data || [];
  fillNationFilter();
  render();
  void loadClubTiers();
}

/** club_short_name (upper) → "big" | "medium" | "low" */
const clubTierCache = new Map();

async function loadClubTiers() {
  const shorts = [
    ...new Set(allRows.map((r) => String(r.club_short_name || "").toUpperCase()).filter(Boolean)),
  ].filter((s) => !clubTierCache.has(s));
  if (!shorts.length) return;
  await Promise.all(
    shorts.map(async (short) => {
      const { data, error } = await supabase.rpc("competition_club_tier", {
        p_club_short_name: short,
      });
      if (!error && data) clubTierCache.set(short, String(data));
    })
  );
  render();
}

function clubTierFor(row) {
  const cached = clubTierCache.get(String(row.club_short_name || "").toUpperCase());
  if (cached) return cached;
  const rank = Number(row.prestige_rank);
  if (row.prestige_rank == null || !Number.isFinite(rank)) return "low";
  return rank <= 10 ? "big" : rank <= 35 ? "medium" : "low";
}

function clubTierBadgeHtml(row) {
  const tier = clubTierFor(row);
  const label = tier === "big" ? "Big" : tier === "medium" ? "Medium" : "Small";
  const tip =
    tier === "big"
      ? "Big club — top 10 prestige (+1 star player allowed)"
      : tier === "medium"
        ? "Medium club"
        : "Small club";
  return `<span class="club-tier club-tier-${tier}" title="${tip}">${label}</span>`;
}

document.addEventListener("DOMContentLoaded", async () => {
  initGpslInfoTips();
  await initGlobal();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  wireInterestModal();
  wireDiscordChatLinks();

  document.getElementById("filterSearch")?.addEventListener("input", () => {
    page = 1;
    render();
  });
  document.getElementById("filterNation")?.addEventListener("change", () => {
    page = 1;
    render();
  });
  document.getElementById("filterOwner")?.addEventListener("change", () => {
    page = 1;
    render();
  });
  document.getElementById("filterInterest")?.addEventListener("change", () => {
    page = 1;
    render();
  });
  document.getElementById("pageSize")?.addEventListener("change", (e) => {
    pageSize = Number(e.target.value) || 100;
    page = 1;
    render();
  });
  document.getElementById("clearFiltersBtn")?.addEventListener("click", () => {
    const s = document.getElementById("filterSearch");
    const n = document.getElementById("filterNation");
    const o = document.getElementById("filterOwner");
    const i = document.getElementById("filterInterest");
    if (s) s.value = "";
    if (n) n.value = "";
    if (o) o.value = "";
    if (i) i.value = "";
    page = 1;
    render();
  });

  await Promise.all([loadClubs(), loadInterestState()]);
  render();
});
