import { loadMe } from "../api.js";
import { supabase } from "../supabase.js";
import {
  clearDraftMaxBid,
  draftBidContext,
  draftCreditSummary,
  draftStatusLabel,
  loadDraftSettings,
  setDraftMaxBid,
  submitDraftBid,
  draftAuctionBidOpen,
} from "../draft_bid.js?v=20261222-app-gp-locks";
import { escapeHtml, formatMoney, setStatus } from "../util.js";
import {
  DRAFT_WALK_OPTIONS,
  openPageWalkthrough,
  walkthroughBarHtml,
} from "../walkthroughs.js?v=20261216-draft-walk";

const PAGE = 15;

export async function renderDraft(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Player draft</h1>
        <p class="screen-sub" id="drSub">Free-agent auction</p>
      </header>
      <div class="app-walk-bar">
        ${walkthroughBarHtml(DRAFT_WALK_OPTIONS, "appDraftWalkSelect")}
      </div>
      <p class="gp-draft" id="drStatusLine">Loading…</p>
      <div class="search-row">
        <input id="drSearch" type="search" placeholder="Player name…" autocomplete="off" />
      </div>
      <div class="filter-row">
        <button type="button" class="mail-chip is-on" data-dr="all">All threads</button>
        <button type="button" class="mail-chip" data-dr="mine">My bids</button>
        <button type="button" class="mail-chip" data-dr="lead">Leading</button>
      </div>
      <div class="gp-pager">
        <button type="button" class="btn" id="drPrev">Previous</button>
        <span id="drPageLabel">Page 1</span>
        <button type="button" class="btn" id="drNext">Next</button>
        <button type="button" class="btn" id="drRefresh">Refresh</button>
      </div>
      <p class="status" id="drStatus">Loading auctions…</p>
      <div id="drBody"></div>
      <div id="drBid" hidden></div>
    </section>
  `;

  root.querySelector("#appDraftWalkSelect")?.addEventListener("change", (e) => {
    const choice = e.target.value;
    if (!choice) return;
    openPageWalkthrough(go, "draftauction.html", choice);
    e.target.value = "";
  });

  const status = root.querySelector("#drStatus");
  const body = root.querySelector("#drBody");
  const bidHost = root.querySelector("#drBid");
  const me = await loadMe().catch(() => null);
  const club = me?.club_short_name || "";
  let settings = await loadDraftSettings();
  let rows = [];
  let myBidIds = new Set();
  let page = 1;
  let mode = "all";
  let query = "";

  async function paintStatus() {
    settings = await loadDraftSettings();
    root.querySelector("#drStatusLine").textContent = `${draftStatusLabel(settings)} · ${await draftCreditSummary(
      club,
      settings
    ).catch(() => "Credits unavailable")}`;
    root.querySelector("#drSub").textContent = settings.enabled ? "Open threads" : "Auction closed";
  }

  async function load() {
    await paintStatus();
    if (!settings.enabled || !settings.start) {
      setStatus(status, "");
      body.innerHTML = `<p class="empty">Draft auction is not active. Open a free agent from the player database when the window starts.</p>`;
      rows = [];
      return;
    }
    setStatus(status, "Loading auctions…");
    const { data: listings, error } = await supabase
      .from("Player_Transfer_Listings")
      .select("id, player_id, current_highest_bid, current_highest_bidder, status")
      .eq("listing_type", "draft")
      .eq("status", "Active");
    if (error) {
      setStatus(status, error.message || "Could not load draft auctions", true);
      return;
    }
    const ids = [...new Set((listings || []).map((l) => String(l.player_id)).filter(Boolean))];
    let players = [];
    if (ids.length) {
      const res = await supabase
        .from("Players")
        .select("Konami_ID, Name, Position, Rating, Nation, Age, market_value, Playstyle, Contracted_Team")
        .in("Konami_ID", ids);
      players = res.data || [];
    }
    const byId = new Map(players.map((p) => [String(p.Konami_ID), p]));
    myBidIds = new Set();
    if (club && ids.length) {
      const mine = await supabase
        .from("Player_Transfer_Bids")
        .select("player_id")
        .eq("bidder_club_id", club)
        .eq("is_direct", true)
        .is("seller_club_id", null)
        .in("player_id", ids);
      for (const bid of mine.data || []) myBidIds.add(String(bid.player_id));
    }
    rows = (listings || []).map((listing) => ({
      listing,
      player: byId.get(String(listing.player_id)) || {
        Konami_ID: listing.player_id,
        Name: `Player ${listing.player_id}`,
        market_value: 0,
      },
    }));
    page = 1;
    render();
  }

  function visible() {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      const name = String(row.player.Name || "").toLowerCase();
      if (needle && !name.includes(needle)) return false;
      if (mode === "lead") return club && String(row.listing.current_highest_bidder || "") === club;
      if (mode === "mine") return myBidIds.has(String(row.player.Konami_ID));
      return true;
    });
  }

  function render() {
    const list = visible();
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (page > pages) page = pages;
    const slice = list.slice((page - 1) * PAGE, page * PAGE);
    root.querySelector("#drPageLabel").textContent = `Page ${page} of ${pages}`;
    root.querySelector("#drPrev").disabled = page <= 1;
    root.querySelector("#drNext").disabled = page >= pages;
    setStatus(status, list.length ? `${list.length} thread${list.length === 1 ? "" : "s"}` : "");
    if (!slice.length) {
      body.innerHTML = `<p class="empty">${rows.length ? "No threads match." : "No active draft auctions."}</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${slice
      .map((row) => {
        const p = row.player;
        const high = Number(row.listing.current_highest_bid) || 0;
        const lead = row.listing.current_highest_bidder || "—";
        const mine = club && lead === club;
        return `<li class="list-row card gp-row${mine ? " is-mine-row" : ""}">
          <div class="list-main">
            <div class="list-title">${escapeHtml(p.Name || "Player")}</div>
            <div class="list-snip">${escapeHtml(p.Position || "—")} · ${escapeHtml(String(p.Rating ?? "—"))} · ${escapeHtml(
              p.Nation || "—"
            )}</div>
            <div class="muted">${high ? `${escapeHtml(formatMoney(high))} · ${escapeHtml(lead)}` : "No bid yet"}</div>
          </div>
          ${
            draftAuctionBidOpen(settings)
              ? `<button type="button" class="btn gp-bid-btn" data-draft="${escapeHtml(String(p.Konami_ID))}">Bid</button>`
              : `<span class="muted gp-lock">${escapeHtml(draftStatusLabel(settings) || "Draft auction is closed.")}</span>`
          }
        </li>`;
      })
      .join("")}</ul>`;
  }

  async function openBid(player) {
    bidHost.hidden = false;
    settings = await loadDraftSettings();
    if (!draftAuctionBidOpen(settings)) {
      bidHost.innerHTML = `<section class="gp-bid-panel"><p>${escapeHtml(
        draftStatusLabel(settings) || "Draft auction is closed."
      )}</p><button type="button" class="btn" id="drBidClose">Close</button></section>`;
      bidHost.querySelector("#drBidClose").onclick = () => {
        bidHost.hidden = true;
      };
      return;
    }
    bidHost.innerHTML = `<section class="gp-bid-panel"><p class="muted">Loading bid…</p></section>`;
    try {
      const ctx = await draftBidContext(player, club, settings);
      bidHost.innerHTML = `
        <section class="gp-bid-panel">
          <h2>${escapeHtml(player.Name || "Player")}</h2>
          <p>High bid: <b>${ctx.high ? escapeHtml(formatMoney(ctx.high)) : "None yet"}</b>${
            ctx.leader ? ` · ${escapeHtml(ctx.leader)}` : ""
          }</p>
          <p>Minimum bid: <b>${escapeHtml(formatMoney(ctx.minimum))}</b></p>
          <p class="muted">Raising your own bid is free. Joining another club’s thread uses a draft credit unless you already joined. Auto-bid raises by ₿500,000 up to your max.</p>
          <label>Bid amount <input id="drBidAmount" type="text" inputmode="numeric" value="${escapeHtml(String(ctx.minimum))}" /></label>
          <button type="button" class="btn btn-primary" id="drBidGo">Submit bid</button>
          <label>Max bid <input id="drMaxAmount" type="text" inputmode="numeric" value="${ctx.maxBid ? escapeHtml(String(ctx.maxBid)) : ""}" /></label>
          <div class="ow-actions">
            <button type="button" class="btn" id="drMaxSet">Save max bid</button>
            <button type="button" class="btn" id="drMaxClear">Clear max bid</button>
            <button type="button" class="btn" id="drBidClose">Close</button>
          </div>
          <p class="ow-msg" id="drBidMsg"></p>
        </section>`;
      const msg = (text, err = false) => {
        const el = bidHost.querySelector("#drBidMsg");
        el.textContent = text || "";
        el.classList.toggle("is-err", Boolean(err && text));
      };
      bidHost.querySelector("#drBidClose").onclick = () => {
        bidHost.hidden = true;
      };
      bidHost.querySelector("#drBidGo").onclick = async () => {
        const amount = Number(String(bidHost.querySelector("#drBidAmount").value || "").replace(/,/g, ""));
        const res = await submitDraftBid({ player, amount, club, source: "draft" });
        if (!res.ok) return msg(res.msg, true);
        msg("Bid submitted.");
        await load();
        await paintStatus();
      };
      bidHost.querySelector("#drMaxSet").onclick = async () => {
        const amount = Number(String(bidHost.querySelector("#drMaxAmount").value || "").replace(/,/g, ""));
        if (!amount || amount < ctx.minimum) return msg("Max bid must be at least the minimum bid.", true);
        const res = await setDraftMaxBid(player.Konami_ID, amount);
        msg(res.ok ? "Max bid saved. Auto-bid will step up when you are outbid." : res.msg, !res.ok);
      };
      bidHost.querySelector("#drMaxClear").onclick = async () => {
        const res = await clearDraftMaxBid(player.Konami_ID);
        msg(res.ok ? "Max bid cleared." : res.msg, !res.ok);
      };
    } catch (err) {
      bidHost.innerHTML = `<section class="gp-bid-panel"><p>${escapeHtml(err.message || "Could not load the bid.")}</p></section>`;
    }
  }

  root.querySelector("#drSearch").addEventListener("input", () => {
    query = root.querySelector("#drSearch").value || "";
    page = 1;
    render();
  });
  root.querySelectorAll("[data-dr]").forEach((btn) => {
    btn.addEventListener("click", () => {
      mode = btn.dataset.dr;
      root.querySelectorAll("[data-dr]").forEach((c) => c.classList.toggle("is-on", c === btn));
      page = 1;
      render();
    });
  });
  root.querySelector("#drPrev").addEventListener("click", () => {
    if (page > 1) {
      page -= 1;
      render();
    }
  });
  root.querySelector("#drNext").addEventListener("click", () => {
    page += 1;
    render();
  });
  root.querySelector("#drRefresh").addEventListener("click", () => void load());
  body.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-draft]");
    if (!btn) return;
    const row = rows.find((r) => String(r.player.Konami_ID) === btn.dataset.draft);
    if (row) void openBid(row.player);
  });

  await load();
}
