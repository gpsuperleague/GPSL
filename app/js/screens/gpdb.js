import { loadMe } from "../api.js";
import { supabase } from "../supabase.js";
import {
  clearDraftMaxBid,
  draftBidContext,
  draftCreditSummary,
  draftStatusLabel,
  isFreeAgent,
  loadDraftSettings,
  setDraftMaxBid,
  submitDraftBid,
} from "../draft_bid.js";
import { escapeHtml, formatMoney, setStatus } from "../util.js";
import {
  DRAFT_WALK_OPTIONS,
  openPageWalkthrough,
  walkthroughBarHtml,
} from "../walkthroughs.js?v=20261216-draft-walk";

const POSITIONS = ["", "GK", "CB", "LB", "RB", "DMF", "CMF", "AMF", "LMF", "RMF", "LWF", "RWF", "SS", "CF"];
const COLS = "Konami_ID, Name, Position, Nation, Age, Rating, Contracted_Team, market_value, Playstyle";

function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function numOrNull(value) {
  const n = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) && String(value ?? "").trim() !== "" ? n : null;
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
        <label>Nation <input id="gpNation" type="search" placeholder="Any nation" /></label>
        <label>Playstyle <input id="gpStyle" type="search" placeholder="Any playstyle" /></label>
        <label>Club
          <select id="gpClub">
            <option value="all">All clubs</option>
            <option value="fa">Free agents</option>
            <option value="mine">My club</option>
          </select>
        </label>
        <label>Age from <input id="gpAgeMin" type="number" inputmode="numeric" /></label>
        <label>Age to <input id="gpAgeMax" type="number" inputmode="numeric" /></label>
        <label>Rating from <input id="gpRatMin" type="number" inputmode="numeric" /></label>
        <label>Rating to <input id="gpRatMax" type="number" inputmode="numeric" /></label>
        <label>Value from <input id="gpMvMin" type="number" inputmode="numeric" placeholder="₿" /></label>
        <label>Value to <input id="gpMvMax" type="number" inputmode="numeric" placeholder="₿" /></label>
        <label>Per page
          <select id="gpSize">
            <option value="10">10</option>
            <option value="15" selected>15</option>
            <option value="20">20</option>
          </select>
        </label>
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

  root.querySelector("#appGpdbWalkSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    openPageWalkthrough(go, "GPDB.html", choice);
    e.target.value = "";
  });

  const status = root.querySelector("#gpStatus");
  const body = root.querySelector("#gpBody");
  const bidHost = root.querySelector("#gpBid");
  const sub = root.querySelector("#gpSub");
  const me = await loadMe().catch(() => null);
  const club = me?.club_short_name || "";
  const settings = await loadDraftSettings();
  root.querySelector("#gpDraft").textContent = `${draftStatusLabel(settings)} · ${await draftCreditSummary(club, settings).catch(() => "Credits unavailable")}`;

  let page = 1;
  let total = 0;
  let position = "";
  let rows = [];
  let timer = null;

  function filters() {
    return {
      name: root.querySelector("#gpSearch").value || "",
      nation: root.querySelector("#gpNation").value || "",
      style: root.querySelector("#gpStyle").value || "",
      club: root.querySelector("#gpClub").value || "all",
      ageMin: numOrNull(root.querySelector("#gpAgeMin").value),
      ageMax: numOrNull(root.querySelector("#gpAgeMax").value),
      ratMin: numOrNull(root.querySelector("#gpRatMin").value),
      ratMax: numOrNull(root.querySelector("#gpRatMax").value),
      mvMin: numOrNull(root.querySelector("#gpMvMin").value),
      mvMax: numOrNull(root.querySelector("#gpMvMax").value),
      size: Number(root.querySelector("#gpSize").value) || 15,
    };
  }

  function applyFilters(query, f, nameKey) {
    const needle = normalizeName(f.name);
    if (needle) {
      query = nameKey ? query.ilike("name_search_key", `%${needle}%`) : query.ilike("Name", `%${f.name.trim()}%`);
    }
    if (position) query = query.eq("Position", position);
    if (f.nation.trim()) query = query.ilike("Nation", `%${f.nation.trim()}%`);
    if (f.style.trim()) query = query.ilike("Playstyle", `%${f.style.trim()}%`);
    if (f.club === "fa") query = query.or("Contracted_Team.is.null,Contracted_Team.eq.");
    if (f.club === "mine" && club) query = query.eq("Contracted_Team", club);
    if (f.ageMin != null) query = query.gte("Age", f.ageMin);
    if (f.ageMax != null) query = query.lte("Age", f.ageMax);
    if (f.ratMin != null) query = query.gte("Rating", f.ratMin);
    if (f.ratMax != null) query = query.lte("Rating", f.ratMax);
    if (f.mvMin != null) query = query.gte("market_value", f.mvMin);
    if (f.mvMax != null) query = query.lte("market_value", f.mvMax);
    return query;
  }

  async function loadPage() {
    const f = filters();
    const from = (page - 1) * f.size;
    const to = from + f.size - 1;
    setStatus(status, "Loading players…");
    let query = supabase.from("Players").select(COLS, { count: "exact" }).order("Rating", { ascending: false }).range(from, to);
    query = applyFilters(query, f, true);
    let { data, error, count } = await query;
    if (error && /name_search_key/i.test(error.message || "")) {
      let fallback = supabase.from("Players").select(COLS, { count: "exact" }).order("Rating", { ascending: false }).range(from, to);
      fallback = applyFilters(fallback, f, false);
      ({ data, error, count } = await fallback);
    }
    if (error) {
      setStatus(status, error.message || "Could not load players", true);
      body.innerHTML = "";
      return;
    }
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
        return `<li class="list-row card gp-row">
          <div class="list-main">
            <div class="list-title">${escapeHtml(p.Name || "Player")}</div>
            <div class="list-snip">${escapeHtml(p.Position || "—")} · ${escapeHtml(String(p.Rating ?? "—"))} · ${escapeHtml(
              p.Nation || "—"
            )} · age ${escapeHtml(String(p.Age ?? "—"))}${p.Playstyle ? ` · ${escapeHtml(p.Playstyle)}` : ""}</div>
            <div class="muted">${escapeHtml(free ? "Free agent" : p.Contracted_Team || "—")} · ${escapeHtml(formatMoney(p.market_value))}</div>
          </div>
          <button type="button" class="btn gp-bid-btn" data-bid="${escapeHtml(String(p.Konami_ID))}">${
            free ? "Bid" : "View"
          }</button>
        </li>`;
      })
      .join("")}</ul>`;
  }

  async function openBid(player) {
    bidHost.hidden = false;
    if (!isFreeAgent(player)) {
      bidHost.innerHTML = `<section class="gp-bid-panel"><h2>${escapeHtml(player.Name || "Player")}</h2><p>This player is contracted to ${escapeHtml(
        player.Contracted_Team
      )}. Draft bids are for free agents.</p><button type="button" class="btn" id="gpBidClose">Close</button></section>`;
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

  root.querySelector("#gpSearch").addEventListener("input", schedule);
  ["#gpNation", "#gpStyle", "#gpAgeMin", "#gpAgeMax", "#gpRatMin", "#gpRatMax", "#gpMvMin", "#gpMvMax"].forEach((sel) => {
    root.querySelector(sel).addEventListener("input", schedule);
  });
  root.querySelector("#gpClub").addEventListener("change", () => {
    page = 1;
    void loadPage();
  });
  root.querySelector("#gpSize").addEventListener("change", () => {
    page = 1;
    void loadPage();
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
    root.querySelector("#gpClub").value = "all";
    ["#gpAgeMin", "#gpAgeMax", "#gpRatMin", "#gpRatMax", "#gpMvMin", "#gpMvMax"].forEach((sel) => {
      root.querySelector(sel).value = "";
    });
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

  await loadPage();
}
