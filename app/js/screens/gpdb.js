import { loadClubsNameMap, loadMe } from "../api.js";
import { supabase } from "../supabase.js";
import {
  clearDraftMaxBid,
  draftBidContext,
  draftCreditSummary,
  draftStatusLabel,
  gpdbFreeAgentLockReason,
  isFreeAgent,
  loadDraftSettings,
  loadGpdbBidLocks,
  setDraftMaxBid,
  submitDraftBid,
} from "../draft_bid.js?v=20261222-app-gp-locks";
import { escapeHtml, formatMoney, setStatus, appPlayerNameLinkHtml } from "../util.js?v=20261231-player-link";
import {
  DRAFT_WALK_OPTIONS,
  walkthroughBarHtml,
} from "../walkthroughs.js?v=20261222-app-draft-walk";
import {
  APP_DRAFT_WALK_OPEN_ID,
  appDraftWalkClockLine,
  appDraftWalkPlayers,
  appDraftWalkState,
  clearAppDraftWalk,
  markAppDraftWalkOpened,
  readAppDraftWalk,
  resumeAppDraftWalkthrough,
  startAppDraftWalkthrough,
} from "../draft_walkthrough.js?v=20261222-app-draft-walk";

const POSITIONS = ["", "GK", "CB", "LB", "RB", "DMF", "CMF", "AMF", "LMF", "RMF", "LWF", "RWF", "SS", "CF"];
const COLS =
  "Konami_ID, Name, Position, Nation, Age, Rating, Contracted_Team, market_value, Playstyle, pesdb_unavailable, foreign_contract_club, foreign_contract_sold_season_id, foreign_contract_unlock_window, foreign_contract_unlock_season_label, foreign_contract_lock_kind";

function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const VALUE_STEP = 500000;
const VALUE_MAX = 200000000;
const GPDB_VIEW = "gpdb_players_view";

function comboHtml(id, label, placeholder) {
  return `<label class="gp-combo-label">${label}
    <span class="gp-combo">
      <input id="${id}" type="search" placeholder="${placeholder}" autocomplete="off" />
      <button type="button" class="gp-combo-open" data-combo="${id}" aria-label="Show ${label} list">▾</button>
      <span class="gp-combo-list" id="${id}List" hidden></span>
    </span>
  </label>`;
}

function rangeHtml(key, label) {
  return `<div class="gp-range" data-range="${key}">
    <div class="gp-range-label">${label} <span id="gp${key}Read"></span></div>
    <div class="gp-range-row">
      <span class="gp-range-pair">
        <button type="button" class="gp-range-btn" data-end="min" data-dir="-1" aria-label="Decrease ${label} minimum">−</button>
        <button type="button" class="gp-range-btn" data-end="min" data-dir="1" aria-label="Increase ${label} minimum">+</button>
      </span>
      <span class="gp-range-sliders">
        <span class="gp-range-track"></span>
        <input type="range" class="gp-range-min" aria-label="${label} minimum" />
        <input type="range" class="gp-range-max" aria-label="${label} maximum" />
      </span>
      <span class="gp-range-pair">
        <button type="button" class="gp-range-btn" data-end="max" data-dir="-1" aria-label="Decrease ${label} maximum">−</button>
        <button type="button" class="gp-range-btn" data-end="max" data-dir="1" aria-label="Increase ${label} maximum">+</button>
      </span>
    </div>
  </div>`;
}

async function loadDistinctColumn(column) {
  const values = new Set();
  let from = 0;
  for (;;) {
    const { data, error } = await supabase.from("Players").select(column).range(from, from + 999);
    if (error || !data?.length) break;
    for (const row of data) {
      const value = String(row[column] || "").trim();
      if (value) values.add(value);
    }
    if (data.length < 1000) break;
    from += 1000;
  }
  return [...values].sort((a, b) => a.localeCompare(b, "en"));
}

async function loadBound(column, ascending) {
  const { data } = await supabase
    .from("Players")
    .select(column)
    .not(column, "is", null)
    .order(column, { ascending })
    .limit(1);
  const n = Number(data?.[0]?.[column]);
  return Number.isFinite(n) ? n : null;
}

function numericMarketValue(value) {
  const n = Number(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

async function probeMarketValueN() {
  const { error } = await supabase.from(GPDB_VIEW).select("market_value_n", { head: true }).limit(1);
  return !error;
}

async function loadValueBounds(useValueN) {
  if (useValueN) {
    const read = async (ascending) => {
      const { data } = await supabase
        .from(GPDB_VIEW)
        .select("market_value_n")
        .not("market_value_n", "is", null)
        .order("market_value_n", { ascending })
        .limit(1);
      return numericMarketValue(data?.[0]?.market_value_n);
    };
    const [min, max] = await Promise.all([read(true), read(false)]);
    if (min != null && max != null) return { min, max };
  }
  let min = null;
  let max = null;
  let from = 0;
  for (;;) {
    const { data, error } = await supabase.from("Players").select("market_value").range(from, from + 999);
    if (error || !data?.length) break;
    for (const row of data) {
      const n = numericMarketValue(row.market_value);
      if (n == null) continue;
      if (min == null || n < min) min = n;
      if (max == null || n > max) max = n;
    }
    if (data.length < 1000) break;
    from += 1000;
  }
  return { min, max };
}

export async function renderGpdb(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Player database</h1>
        <p class="screen-sub" id="gpSub">Players</p>
      </header>
      <div class="app-walk-bar">
        ${walkthroughBarHtml(DRAFT_WALK_OPTIONS, "appGpdbWalkSelect")}
      </div>
      <p class="gp-draft" id="gpDraft">Loading draft…</p>
      <div class="search-row">
        <input id="gpSearch" type="search" placeholder="Player name…" autocomplete="off" />
      </div>
      <div class="filter-row" id="gpPos">
        ${POSITIONS.map(
          (p) =>
            `<button type="button" class="mail-chip${p === "" ? " is-on" : ""}" data-pos="${escapeHtml(p)}">${p || "All"}</button>`
        ).join("")}
      </div>
      <div class="gp-filters">
        ${comboHtml("gpNation", "Nation", "Any nation")}
        ${comboHtml("gpStyle", "Playstyle", "Any playstyle")}
        ${comboHtml("gpClub", "Club", "All clubs")}
        ${rangeHtml("Age", "Age")}
        ${rangeHtml("Rating", "Rating")}
        ${rangeHtml("Value", "Value")}
      </div>
      <div class="gp-pager">
        <button type="button" class="btn" id="gpPrev">Previous</button>
        <span id="gpPageLabel">Page 1</span>
        <button type="button" class="btn" id="gpNext">Next</button>
        <button type="button" class="btn" id="gpClear">Clear filters</button>
      </div>
      <p class="status" id="gpStatus">Loading players…</p>
      <div id="gpBody"></div>
      <div id="gpBid" hidden></div>
    </section>
  `;

  const walkNote = root.querySelector(".app-walk-note");
  if (walkNote) walkNote.textContent = "Runs on the app Player database and Player draft. Nothing is saved.";
  root.querySelector("#appGpdbWalkSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    beginDraftWalk(false);
    e.target.value = "";
  });

  const status = root.querySelector("#gpStatus");
  const body = root.querySelector("#gpBody");
  const bidHost = root.querySelector("#gpBid");
  const sub = root.querySelector("#gpSub");
  const me = await loadMe().catch(() => null);
  const club = me?.club_short_name || "";
  let settings = await loadDraftSettings();
  let locks = await loadGpdbBidLocks().catch(() => null);
  let walkOn = false;
  root.querySelector("#gpDraft").textContent = `${draftStatusLabel(settings)} · ${await draftCreditSummary(club, settings).catch(() => "Credits unavailable")}`;

  let page = 1;
  let total = 0;
  let position = "";
  let rows = [];
  let timer = null;
  const pageSize = 15;
  const useValueN = await probeMarketValueN();
  const clubNames = await loadClubsNameMap().catch(() => new Map());
  const comboOptions = {
    gpNation: [],
    gpStyle: [],
    gpClub: ["All clubs", "Free agents", ...(club ? ["My club"] : [])],
  };
  const ranges = {
    Age: { min: 15, max: 45, lo: 15, hi: 45, step: 1 },
    Rating: { min: 40, max: 99, lo: 40, hi: 99, step: 1 },
    Value: { min: 0, max: VALUE_MAX, lo: 0, hi: VALUE_MAX, step: VALUE_STEP },
  };

  function rangeLabel(key) {
    const range = ranges[key];
    if (key === "Value") return `${formatMoney(range.lo)} – ${formatMoney(range.hi)}`;
    return `${range.lo} – ${range.hi}`;
  }

  function paintRange(key) {
    const wrap = root.querySelector(`.gp-range[data-range="${key}"]`);
    const range = ranges[key];
    if (!wrap || !range) return;
    const minEl = wrap.querySelector(".gp-range-min");
    const maxEl = wrap.querySelector(".gp-range-max");
    const span = Math.max(range.max - range.min, 1);
    minEl.min = String(range.min);
    minEl.max = String(range.max);
    minEl.step = String(range.step);
    minEl.value = String(range.lo);
    maxEl.min = String(range.min);
    maxEl.max = String(range.max);
    maxEl.step = String(range.step);
    maxEl.value = String(range.hi);
    wrap.querySelector(".gp-range-track").style.setProperty("--range-min", `${((range.lo - range.min) / span) * 100}%`);
    wrap.querySelector(".gp-range-track").style.setProperty("--range-max", `${((range.hi - range.min) / span) * 100}%`);
    const read = root.querySelector(`#gp${key}Read`);
    if (read) read.textContent = rangeLabel(key);
  }

  function setRange(key, lo, hi, moved = "min") {
    const range = ranges[key];
    const snap = (n) => {
      const stepped = Math.round(n / range.step) * range.step;
      return Math.max(range.min, Math.min(range.max, stepped));
    };
    range.lo = snap(lo);
    range.hi = snap(hi);
    if (range.lo > range.hi) {
      if (moved === "max") range.hi = range.lo;
      else range.lo = range.hi;
    }
    paintRange(key);
  }

  function clubShortFromText(text) {
    const raw = String(text || "").trim();
    const tagged = raw.match(/\(([A-Za-z0-9]+)\)$/);
    const needle = tagged ? tagged[1] : raw;
    if (!needle) return "";
    const upper = needle.toUpperCase();
    if (clubNames.has(needle) || clubNames.has(upper)) return upper;
    for (const [short, name] of clubNames.entries()) {
      if (short !== short.toUpperCase()) continue;
      if (String(name || "").toLowerCase() === needle.toLowerCase()) return short;
    }
    return "";
  }

  function filters() {
    return {
      name: root.querySelector("#gpSearch").value || "",
      nation: root.querySelector("#gpNation").value || "",
      style: root.querySelector("#gpStyle").value || "",
      club: root.querySelector("#gpClub").value || "",
      ageMin: ranges.Age.lo > ranges.Age.min ? ranges.Age.lo : null,
      ageMax: ranges.Age.hi < ranges.Age.max ? ranges.Age.hi : null,
      ratMin: ranges.Rating.lo > ranges.Rating.min ? ranges.Rating.lo : null,
      ratMax: ranges.Rating.hi < ranges.Rating.max ? ranges.Rating.hi : null,
      mvMin: ranges.Value.lo > ranges.Value.min ? ranges.Value.lo : null,
      mvMax: ranges.Value.hi < ranges.Value.max ? ranges.Value.hi : null,
      size: pageSize,
    };
  }

  function applyFilters(query, f, nameKey, useValueN) {
    const needle = normalizeName(f.name);
    if (needle) {
      query = nameKey ? query.ilike("name_search_key", `%${needle}%`) : query.ilike("Name", `%${f.name.trim()}%`);
    }
    if (position) query = query.eq("Position", position);
    if (f.nation.trim()) query = query.ilike("Nation", `%${f.nation.trim()}%`);
    if (f.style.trim()) query = query.ilike("Playstyle", `%${f.style.trim()}%`);
    const clubText = f.club.trim();
    if (/^free agents$/i.test(clubText)) query = query.or("Contracted_Team.is.null,Contracted_Team.eq.");
    else if (/^my club$/i.test(clubText) && club) query = query.eq("Contracted_Team", club);
    else if (clubText && !/^all clubs$/i.test(clubText)) {
      const short = clubShortFromText(clubText);
      query = short ? query.eq("Contracted_Team", short) : query.ilike("Contracted_Team", `%${clubText}%`);
    }
    if (f.ageMin != null) query = query.gte("Age", f.ageMin);
    if (f.ageMax != null) query = query.lte("Age", f.ageMax);
    if (f.ratMin != null) query = query.gte("Rating", f.ratMin);
    if (f.ratMax != null) query = query.lte("Rating", f.ratMax);
    const valueCol = useValueN ? "market_value_n" : "market_value";
    if (f.mvMin != null) query = query.gte(valueCol, f.mvMin);
    if (f.mvMax != null) query = query.lte(valueCol, f.mvMax);
    if (club !== "REV" && !/^my club$/i.test(clubText)) {
      query = query.or("Contracted_Team.is.null,Contracted_Team.neq.REV");
    }
    return query;
  }

  function paintWalkGpdb() {
    const state = appDraftWalkState();
    rows = appDraftWalkPlayers();
    sub.textContent = "Walkthrough stand-ins: 2 free agents";
    root.querySelector("#gpDraft").textContent = appDraftWalkClockLine();
    root.querySelector("#gpPageLabel").textContent = "Walkthrough";
    root.querySelector("#gpPrev").disabled = true;
    root.querySelector("#gpNext").disabled = true;
    setStatus(status, "Walkthrough — nothing is saved.");
    body.innerHTML = `<ul class="list">${rows
      .map((p) => {
        const opened = String(p.Konami_ID) === APP_DRAFT_WALK_OPEN_ID && state.opened;
        const rival = String(p.Konami_ID) !== APP_DRAFT_WALK_OPEN_ID;
        const action =
          opened || rival
            ? `<span class="muted gp-lock">In Draft Auction</span>`
            : `<button type="button" class="btn gp-bid-btn" id="gpWalkOpenBid" data-bid="${escapeHtml(String(p.Konami_ID))}">Bid</button>`;
        return `<li class="list-row card gp-row">
          <div class="list-main">
            <div class="list-title">${appPlayerNameLinkHtml(p.Konami_ID, p.Name || "Player")}</div>
            <div class="list-snip">${escapeHtml(p.Position || "—")} · ${escapeHtml(String(p.Rating ?? "—"))} · ${escapeHtml(
              p.Nation || "—"
            )} · age ${escapeHtml(String(p.Age ?? "—"))}${p.Playstyle ? ` · ${escapeHtml(p.Playstyle)}` : ""}</div>
            <div class="muted">Free agent · ${escapeHtml(formatMoney(p.market_value))}</div>
          </div>
          ${action}
        </li>`;
      })
      .join("")}</ul>`;
  }

  function openWalkBid(player) {
    const opening = String(player.Konami_ID) === APP_DRAFT_WALK_OPEN_ID;
    const minimum = Number(player.market_value) || 0;
    bidHost.hidden = false;
    bidHost.innerHTML = `
      <section class="gp-bid-panel" id="gpWalkBidPanel">
        <h2>${escapeHtml(player.Name || "Player")}</h2>
        <p>${escapeHtml(player.Position || "")} · ${escapeHtml(String(player.Rating ?? ""))} · ${escapeHtml(formatMoney(player.market_value))}</p>
        <p>High bid: <b>None yet</b></p>
        <p>Minimum bid: <b>${escapeHtml(formatMoney(minimum))}</b></p>
        <p class="muted">Walkthrough — this opening bid is not saved. A first bid earns 2 draft credits.</p>
        <label>Bid amount <input id="gpBidAmount" type="text" inputmode="numeric" value="${escapeHtml(String(minimum))}" /></label>
        <button type="button" class="btn btn-primary" id="gpBidGo">Submit draft bid</button>
        <button type="button" class="btn" id="gpBidClose">Close</button>
        <p class="ow-msg" id="gpBidMsg"></p>
      </section>`;
    bidHost.querySelector("#gpBidClose").onclick = () => {
      bidHost.hidden = true;
    };
    bidHost.querySelector("#gpBidGo").onclick = () => {
      const msg = bidHost.querySelector("#gpBidMsg");
      if (!opening) {
        msg.textContent = "Walkthrough — R. Rival is already in the draft. Join that thread from Player draft.";
        msg.classList.add("is-err");
        return;
      }
      markAppDraftWalkOpened();
      msg.textContent = "Walkthrough opening bid recorded. No live bid was saved.";
      msg.classList.remove("is-err");
      paintWalkGpdb();
    };
  }

  function draftWalkHandlers(from) {
    return {
      from,
      paint: () => paintWalkGpdb(),
      openBid: (id) => {
        const player = appDraftWalkPlayers().find((p) => String(p.Konami_ID) === String(id));
        if (player) openWalkBid(player);
      },
      closeBid: () => {
        bidHost.hidden = true;
      },
      markOpened: () => {
        markAppDraftWalkOpened();
        paintWalkGpdb();
      },
      goPage: (page) => go?.(page),
      onExit: (dest) => go?.(dest || "gpdb"),
    };
  }

  function beginDraftWalk(resume) {
    walkOn = true;
    if (!resume) {
      clearAppDraftWalk();
      startAppDraftWalkthrough({ ...draftWalkHandlers("gpdb"), step: 0, from: "gpdb" });
    } else {
      resumeAppDraftWalkthrough(draftWalkHandlers(readAppDraftWalk()?.from || "gpdb"));
    }
    paintWalkGpdb();
  }

  async function loadPage() {
    if (walkOn) {
      paintWalkGpdb();
      return;
    }
    const f = filters();
    const from = (page - 1) * f.size;
    const to = from + f.size - 1;
    const source = useValueN ? GPDB_VIEW : "Players";
    setStatus(status, "Loading players…");
    let query = supabase.from(source).select(COLS, { count: "exact" }).order("Rating", { ascending: false }).range(from, to);
    query = applyFilters(query, f, true, useValueN);
    let { data, error, count } = await query;
    if (error && /name_search_key/i.test(error.message || "")) {
      let fallback = supabase.from(source).select(COLS, { count: "exact" }).order("Rating", { ascending: false }).range(from, to);
      fallback = applyFilters(fallback, f, false, useValueN);
      ({ data, error, count } = await fallback);
    }
    if (error) {
      setStatus(status, error.message || "Could not load players", true);
      body.innerHTML = "";
      return;
    }
    settings = await loadDraftSettings();
    locks = await loadGpdbBidLocks().catch(() => locks);
    root.querySelector("#gpDraft").textContent = `${draftStatusLabel(settings)} · ${await draftCreditSummary(club, settings).catch(() => "Credits unavailable")}`;
    rows = data || [];
    total = Number(count) || 0;
    const pages = Math.max(1, Math.ceil(total / f.size));
    if (page > pages) {
      page = pages;
      return loadPage();
    }
    sub.textContent = `${total.toLocaleString("en-GB")} players`;
    root.querySelector("#gpPageLabel").textContent = `Page ${page} of ${pages}`;
    root.querySelector("#gpPrev").disabled = page <= 1;
    root.querySelector("#gpNext").disabled = page >= pages;
    setStatus(status, rows.length ? `${rows.length} on this page` : "No players match.");
    renderRows();
  }

  function renderRows() {
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No players match.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${rows
      .map((p) => {
        const free = isFreeAgent(p);
        const lock = free ? gpdbFreeAgentLockReason(p, club, settings, locks) : "";
        const action = !free
          ? `<button type="button" class="btn gp-bid-btn" data-bid="${escapeHtml(String(p.Konami_ID))}">View</button>`
          : lock
            ? `<span class="muted gp-lock">${escapeHtml(lock)}</span>`
            : `<button type="button" class="btn gp-bid-btn" data-bid="${escapeHtml(String(p.Konami_ID))}">Bid</button>`;
        return `<li class="list-row card gp-row">
          <div class="list-main">
            <div class="list-title">${appPlayerNameLinkHtml(p.Konami_ID, p.Name || "Player")}</div>
            <div class="list-snip">${escapeHtml(p.Position || "—")} · ${escapeHtml(String(p.Rating ?? "—"))} · ${escapeHtml(
              p.Nation || "—"
            )} · age ${escapeHtml(String(p.Age ?? "—"))}${p.Playstyle ? ` · ${escapeHtml(p.Playstyle)}` : ""}</div>
            <div class="muted">${escapeHtml(free ? "Free agent" : p.Contracted_Team || "—")} · ${escapeHtml(formatMoney(p.market_value))}</div>
          </div>
          ${action}
        </li>`;
      })
      .join("")}</ul>`;
  }

  async function openBid(player) {
    bidHost.hidden = false;
    if (walkOn) {
      openWalkBid(player);
      return;
    }
    if (!isFreeAgent(player)) {
      bidHost.innerHTML = `<section class="gp-bid-panel"><h2>${escapeHtml(player.Name || "Player")}</h2><p>This player is contracted to ${escapeHtml(
        player.Contracted_Team
      )}. Draft bids are for free agents.</p><button type="button" class="btn" id="gpBidClose">Close</button></section>`;
      bidHost.querySelector("#gpBidClose").onclick = () => {
        bidHost.hidden = true;
      };
      return;
    }
    settings = await loadDraftSettings();
    locks = await loadGpdbBidLocks().catch(() => locks);
    const locked = gpdbFreeAgentLockReason(player, club, settings, locks);
    if (locked) {
      bidHost.innerHTML = `<section class="gp-bid-panel"><h2>${escapeHtml(player.Name || "Player")}</h2><p>${escapeHtml(
        locked
      )}</p><button type="button" class="btn" id="gpBidClose">Close</button></section>`;
      bidHost.querySelector("#gpBidClose").onclick = () => {
        bidHost.hidden = true;
      };
      return;
    }
    bidHost.innerHTML = `<section class="gp-bid-panel"><h2>${escapeHtml(player.Name || "Player")}</h2><p class="muted">Loading bid…</p></section>`;
    try {
      const ctx = await draftBidContext(player, club, settings);
      bidHost.innerHTML = `
        <section class="gp-bid-panel">
          <h2>${escapeHtml(player.Name || "Player")}</h2>
          <p>${escapeHtml(player.Position || "")} · ${escapeHtml(String(player.Rating ?? ""))} · ${escapeHtml(formatMoney(player.market_value))}</p>
          <p>High bid: <b>${ctx.high ? escapeHtml(formatMoney(ctx.high)) : "None yet"}</b>${
            ctx.leader ? ` · ${escapeHtml(ctx.leader)}` : ""
          }</p>
          <p>Minimum bid: <b>${escapeHtml(formatMoney(ctx.minimum))}</b></p>
          <p class="muted">Opening a free agent here earns draft credits. Joining an open thread uses a credit. After 6pm UK, bid from Draft Auction.</p>
          <label>Bid amount <input id="gpBidAmount" type="text" inputmode="numeric" value="${escapeHtml(
            String(ctx.minimum)
          )}" /></label>
          <button type="button" class="btn btn-primary" id="gpBidGo">Submit draft bid</button>
          <label>Max bid <input id="gpMaxAmount" type="text" inputmode="numeric" value="${
            ctx.maxBid ? escapeHtml(String(ctx.maxBid)) : ""
          }" /></label>
          <p class="muted">${ctx.maxBid ? `Max bid ${escapeHtml(formatMoney(ctx.maxBid))}` : "Max bid off"}</p>
          <div class="ow-actions">
            <button type="button" class="btn" id="gpMaxSet">Save max bid</button>
            <button type="button" class="btn" id="gpMaxClear">Clear max bid</button>
            <button type="button" class="btn" id="gpBidClose">Close</button>
          </div>
          <p class="ow-msg" id="gpBidMsg"></p>
        </section>`;
      const msg = (text, err = false) => {
        const el = bidHost.querySelector("#gpBidMsg");
        el.textContent = text || "";
        el.classList.toggle("is-err", Boolean(err && text));
      };
      bidHost.querySelector("#gpBidClose").onclick = () => {
        bidHost.hidden = true;
      };
      bidHost.querySelector("#gpBidGo").onclick = async () => {
        const amount = Number(String(bidHost.querySelector("#gpBidAmount").value || "").replace(/,/g, ""));
        const res = await submitDraftBid({ player, amount, club, source: "gpdb" });
        if (!res.ok) return msg(res.msg, true);
        msg(res.first ? "Opening bid submitted. This earns 2 draft credits." : "Bid submitted.");
        root.querySelector("#gpDraft").textContent = `${draftStatusLabel(settings)} · ${await draftCreditSummary(club, settings)}`;
      };
      bidHost.querySelector("#gpMaxSet").onclick = async () => {
        const amount = Number(String(bidHost.querySelector("#gpMaxAmount").value || "").replace(/,/g, ""));
        if (!amount || amount < ctx.minimum) return msg("Max bid must be at least the minimum bid.", true);
        const res = await setDraftMaxBid(player.Konami_ID, amount);
        msg(res.ok ? "Max bid saved." : res.msg, !res.ok);
      };
      bidHost.querySelector("#gpMaxClear").onclick = async () => {
        const res = await clearDraftMaxBid(player.Konami_ID);
        msg(res.ok ? "Max bid cleared." : res.msg, !res.ok);
      };
    } catch (err) {
      bidHost.innerHTML = `<section class="gp-bid-panel"><p>${escapeHtml(err.message || "Could not load the bid.")}</p><button type="button" class="btn" id="gpBidClose">Close</button></section>`;
      bidHost.querySelector("#gpBidClose").onclick = () => {
        bidHost.hidden = true;
      };
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      page = 1;
      void loadPage();
    }, 280);
  }

  function closeCombos(exceptId) {
    root.querySelectorAll(".gp-combo-list").forEach((list) => {
      if (list.id !== `${exceptId}List`) list.hidden = true;
    });
  }

  function paintCombo(id) {
    const input = root.querySelector(`#${id}`);
    const list = root.querySelector(`#${id}List`);
    if (!input || !list) return;
    const needle = input.value.trim().toLowerCase();
    const options = (comboOptions[id] || []).filter((value) => !needle || value.toLowerCase().includes(needle));
    list.innerHTML = options.length
      ? options
          .slice(0, 40)
          .map((value) => `<button type="button" class="gp-combo-option" data-value="${escapeHtml(value)}">${escapeHtml(value)}</button>`)
          .join("")
      : `<span class="gp-combo-empty">No match</span>`;
    list.hidden = false;
    closeCombos(id);
  }

  root.querySelector("#gpSearch").addEventListener("input", schedule);
  ["gpNation", "gpStyle", "gpClub"].forEach((id) => {
    const input = root.querySelector(`#${id}`);
    input.addEventListener("input", () => {
      paintCombo(id);
      schedule();
    });
    input.addEventListener("focus", () => paintCombo(id));
  });
  root.querySelector(".gp-filters").addEventListener("click", (e) => {
    const open = e.target.closest("[data-combo]");
    if (open) {
      paintCombo(open.dataset.combo);
      root.querySelector(`#${open.dataset.combo}`)?.focus();
      return;
    }
    const option = e.target.closest(".gp-combo-option");
    if (!option) return;
    const list = option.closest(".gp-combo-list");
    const id = String(list?.id || "").replace(/List$/, "");
    const input = root.querySelector(`#${id}`);
    if (!input) return;
    input.value = option.dataset.value === "All clubs" ? "" : option.dataset.value;
    list.hidden = true;
    page = 1;
    void loadPage();
  });
  if (root._gpComboClose) root.removeEventListener("click", root._gpComboClose);
  root._gpComboClose = (e) => {
    if (!e.target.closest(".gp-combo")) closeCombos("");
  };
  root.addEventListener("click", root._gpComboClose);
  root.querySelectorAll(".gp-range").forEach((wrap) => {
    const key = wrap.dataset.range;
    const minEl = wrap.querySelector(".gp-range-min");
    const maxEl = wrap.querySelector(".gp-range-max");
    const syncFromSliders = (changed) => {
      let lo = Number(minEl.value);
      let hi = Number(maxEl.value);
      if (lo > hi) {
        if (changed === "min") hi = lo;
        else lo = hi;
      }
      setRange(key, lo, hi, changed);
      schedule();
    };
    minEl.addEventListener("input", () => syncFromSliders("min"));
    maxEl.addEventListener("input", () => syncFromSliders("max"));
    wrap.addEventListener("click", (e) => {
      const btn = e.target.closest(".gp-range-btn");
      if (!btn) return;
      const range = ranges[key];
      const dir = Number(btn.dataset.dir) < 0 ? -1 : 1;
      if (btn.dataset.end === "min") setRange(key, range.lo + dir * range.step, range.hi, "min");
      else setRange(key, range.lo, range.hi + dir * range.step, "max");
      schedule();
    });
    paintRange(key);
  });
  root.querySelector("#gpPos").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pos]");
    if (!btn) return;
    position = btn.dataset.pos || "";
    root.querySelectorAll("#gpPos .mail-chip").forEach((c) => c.classList.toggle("is-on", c === btn));
    page = 1;
    void loadPage();
  });
  root.querySelector("#gpPrev").addEventListener("click", () => {
    if (page > 1) {
      page -= 1;
      void loadPage();
    }
  });
  root.querySelector("#gpNext").addEventListener("click", () => {
    page += 1;
    void loadPage();
  });
  root.querySelector("#gpClear").addEventListener("click", () => {
    root.querySelector("#gpSearch").value = "";
    root.querySelector("#gpNation").value = "";
    root.querySelector("#gpStyle").value = "";
    root.querySelector("#gpClub").value = "";
    closeCombos("");
    setRange("Age", ranges.Age.min, ranges.Age.max);
    setRange("Rating", ranges.Rating.min, ranges.Rating.max);
    setRange("Value", ranges.Value.min, ranges.Value.max);
    position = "";
    root.querySelectorAll("#gpPos .mail-chip").forEach((c) => c.classList.toggle("is-on", (c.dataset.pos || "") === ""));
    page = 1;
    void loadPage();
  });
  body.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-bid]");
    if (!btn) return;
    const player = rows.find((p) => String(p.Konami_ID) === btn.dataset.bid);
    if (player) void openBid(player);
  });

  if (readAppDraftWalk()) {
    beginDraftWalk(true);
    return;
  }

  await loadPage();

  const [nations, styles, ageMin, ageMax, ratMin, ratMax, valueBounds] = await Promise.all([
    loadDistinctColumn("Nation"),
    loadDistinctColumn("Playstyle"),
    loadBound("Age", true),
    loadBound("Age", false),
    loadBound("Rating", true),
    loadBound("Rating", false),
    loadValueBounds(useValueN),
  ]);
  const mvMin = valueBounds?.min ?? null;
  const mvMax = valueBounds?.max ?? null;
  comboOptions.gpNation = nations;
  comboOptions.gpStyle = styles;
  const clubs = [];
  for (const [short, name] of clubNames.entries()) {
    if (short !== short.toUpperCase()) continue;
    if (short === "REV" && club !== "REV") continue;
    clubs.push(name && name !== short ? `${name} (${short})` : short);
  }
  comboOptions.gpClub.push(...clubs.sort((a, b) => a.localeCompare(b, "en")));
  if (ageMin != null && ageMax != null) {
    ranges.Age.min = ageMin;
    ranges.Age.max = ageMax;
    setRange("Age", ageMin, ageMax);
  }
  if (ratMin != null && ratMax != null) {
    ranges.Rating.min = ratMin;
    ranges.Rating.max = ratMax;
    setRange("Rating", ratMin, ratMax);
  }
  if (mvMin != null && mvMax != null) {
    const lo = Math.max(0, Math.floor(mvMin / VALUE_STEP) * VALUE_STEP);
    const hi = Math.max(lo + VALUE_STEP, Math.ceil(mvMax / VALUE_STEP) * VALUE_STEP);
    ranges.Value.min = lo;
    ranges.Value.max = Math.min(VALUE_MAX, hi) || VALUE_MAX;
    if (ranges.Value.max < ranges.Value.min) ranges.Value.max = VALUE_MAX;
    setRange("Value", ranges.Value.min, ranges.Value.max);
  }
}
