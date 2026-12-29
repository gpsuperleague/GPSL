/**
 * Club Wire (app) — cutoffs + market/result alerts.
 * Uses club_wire_list / club_wire_cutoffs (not owner_calendar_deadlines).
 */
import {
  loadClubWire,
  dismissClubWire,
  loadMe,
  loadClubsNameMap,
  loadDmWireContacts,
  openFixtureDm,
} from "../api.js?v=20261222-fixture-dm";
import { appPageHref, bindCountdownNodes, escapeHtml, formatWhen, setStatus } from "../util.js?v=20261229-timer-box";

const KIND_BADGE = {
  outbid: "OUTBID",
  offer_accepted: "ACCEPTED",
  offer_rejected: "REJECTED",
  review_needed: "REVIEW",
  under_review: "PENDING",
  review_accepted: "ACCEPTED",
  review_declined: "DECLINED",
  won: "WON",
  lost: "LOST",
  offer_received: "OFFER",
};

const CUTOFF_BADGE = {
  month_lock: "LOCK",
  propose: "PROPOSE",
  late_fee: "LATE FEE",
  reply: "REPLY",
  checkin: "CHECK-IN",
  noshow: "NO-SHOW",
  play_window: "PLAY BY",
  video: "VIDEO",
  video_suspend: "VIDEO PT",
  result_enter: "RESULT",
  result_close: "RESULT",
  result_month: "RESULT",
  result_void: "VOID",
};

const MARKET_LABEL = {
  player_draft: "Draft auction",
  transfer_list: "Transfer list",
  direct_offer: "Direct offer",
  club_auction: "Club auction",
  manager_draft: "Manager draft",
  manager_market: "Manager market",
  special_auction: "Special auction",
  wage_bid: "Wage bid",
};

function itemBlurb(it) {
  return (
    it.title ||
    it.summary ||
    it.body ||
    it.message ||
    it.detail ||
    [MARKET_LABEL[it.market], it.player_name || it.subject].filter(Boolean).join(" · ") ||
    "Alert"
  );
}

function siteHref(href, kind) {
  const raw = String(href || "").trim();
  if (kind === "month_lock" || /^fixtures\.html(?:[?#]|$)/i.test(raw)) return "#fixtures?lock=1";
  return appPageHref(href);
}

function expandShortsInLabel(text, names) {
  return String(text || "")
    .replace(/\bvs\s+([A-Za-z0-9]{2,6})\b/gi, (_, code) => {
      const full = names?.get(code) || names?.get(String(code).toUpperCase()) || code;
      return `vs ${full}`;
    })
    .replace(/\b(@|against)\s+([A-Za-z0-9]{2,6})\b/gi, (_, prep, code) => {
      const full = names?.get(code) || names?.get(String(code).toUpperCase()) || code;
      return `${prep} ${full}`;
    });
}

function ownerLine(contact, names, title) {
  if (contact) {
    if (contact.opp_owner_tag) return `Owner: ${contact.opp_owner_tag}`;
    if (contact.opp_club_short_name) return "Owner: Vacant";
  }
  const m = String(title || "").match(/\b(?:vs|@|against)\s+([A-Za-z0-9]{2,6})\b/i);
  const code = m ? m[1] : "";
  if (!code || !names) return "";
  const full = names.get(code) || names.get(code.toUpperCase());
  if (!full || full === code) return "";
  const tag = names.owners?.get(code) || names.owners?.get(code.toUpperCase());
  return tag ? `Owner: ${tag}` : "Owner: Vacant";
}

function chatIconHtml(contact) {
  if (!contact?.can_chat || !contact.fixture_id) return "";
  return `<button type="button" class="cw-dm" data-dm-fixture="${escapeHtml(
    String(contact.fixture_id)
  )}" aria-label="Open private chat">💬</button>`;
}

async function openDmFromWire(fixtureId, go) {
  const room = await openFixtureDm(fixtureId);
  if (!room?.id) throw new Error("Could not open chat.");
  try {
    sessionStorage.setItem("gpslAppChatDm", String(room.id));
  } catch {
    /* ignore */
  }
  if (typeof go === "function") await go("chat");
  else location.hash = "#chat";
}

function bindDmButtons(body, { status, go }) {
  body.querySelectorAll("[data-dm-fixture]").forEach((btn) => {
    const open = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.disabled) return;
      btn.disabled = true;
      setStatus(status, "Opening chat…");
      try {
        await openDmFromWire(btn.dataset.dmFixture, go);
      } catch (err) {
        setStatus(status, err?.message || "Could not open chat", true);
        btn.disabled = false;
      }
    };
    btn.addEventListener("click", open);
  });
}

function cutoffAction(kind) {
  if (kind === "video" || kind === "video_suspend") return "Upload";
  if (kind === "result_enter") return "Enter";
  if (kind === "result_close") return "Confirm";
  if (kind === "checkin") return "Check in";
  return "Open";
}

function itemAction(kind) {
  if (kind === "outbid") return "Rebid";
  if (kind === "review_needed" || kind === "offer_received") return "Review";
  return "Open";
}

function whenMs(iso) {
  const t = new Date(iso || "").getTime();
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
}

const CUTOFF_COUNT = {
  month_lock: "Month lock",
  propose: "Proposal",
  late_fee: "Late fee",
  reply: "Reply",
  checkin: "Check-in",
  noshow: "No-show",
  play_window: "Play-by",
  video: "Video",
  video_suspend: "Video points",
  result_enter: "Result",
  result_close: "Result close",
  result_month: "Result fine",
  result_void: "Result void",
};

function cutoffCountName(kind) {
  return CUTOFF_COUNT[kind] || "Due";
}

function dueCountdownHtml(iso, kind) {
  if (!iso) return "";
  const name = cutoffCountName(kind);
  return `<em data-countdown="${escapeHtml(iso)}" data-countdown-prefix="${escapeHtml(
    `${name} in`
  )}" data-countdown-done="${escapeHtml(`${name} overdue`)}"></em>`;
}

function updatedLabel(iso) {
  const when = formatWhen(iso);
  return when ? `Updated ${when}` : "";
}

async function mountWire(root, { panel = false, go } = {}) {
  root.innerHTML = panel
    ? `
      <section class="home-wire-panel">
        <header class="home-wire-head">
          <h2>Club Wire</h2>
          <button type="button" class="btn-ghost" id="wireClear" hidden>Clear</button>
        </header>
        <p class="status" id="wireStatus"></p>
        <div id="wireBody"></div>
      </section>
    `
    : `
    <section class="screen screen-wire">
      <header class="screen-head wire-head">
        <div>
          <h1>Club Wire</h1>
          <p class="screen-sub" id="wireSub">Cutoffs · videos · outbids &amp; results</p>
        </div>
        <button type="button" class="btn-ghost" id="wireClear" hidden>Clear all</button>
      </header>
      <p class="status" id="wireStatus">Loading…</p>
      <div id="wireBody"></div>
    </section>
  `;

  const status = root.querySelector("#wireStatus");
  const body = root.querySelector("#wireBody");
  const sub = root.querySelector("#wireSub");
  const clearBtn = root.querySelector("#wireClear");

  async function refresh() {
    setStatus(status, "Loading…");
    try {
      const [me, wire, names] = await Promise.all([loadMe(), loadClubWire(), loadClubsNameMap()]);
      const clubShort = me?.club_short_name || wire.club || "";
      const club =
        names.get(clubShort) || names.get(String(clubShort).toUpperCase()) || clubShort;
      if (sub) {
        sub.textContent = club
          ? `${club} · cutoffs · videos · outbids`
          : "Cutoffs · videos · outbids & results";
      }

      const cutoffs = wire.cutoffs || [];
      const items = wire.items || [];
      const contacts = await loadDmWireContacts(cutoffs.map((c) => c.fixture_id));
      clearBtn.hidden = panel ? true : !items.length;
      setStatus(status, "");

      if (!cutoffs.length && !items.length) {
        body.innerHTML = `<p class="empty">${
          panel ? "All quiet." : "All quiet — no outbids, results, or cutoffs right now."
        }</p>`;
        return;
      }

      if (panel) {
        const rows = [
          ...cutoffs.map((c) => {
            const contact = contacts.get(Number(c.fixture_id));
            const title = expandShortsInLabel(c.title || c.kind || "Cutoff", names);
            const owner = ownerLine(contact, names, c.title);
            return {
              rank: c.severity === "urgent" ? 0 : c.severity === "warn" ? 1 : 2,
              sort: whenMs(c.at),
              title: owner ? `${title} · ${owner}` : title,
              href: siteHref(c.href, c.kind),
              action: cutoffAction(c.kind),
              urgent: c.severity === "urgent",
              whenHtml: dueCountdownHtml(c.at || c.deadline_at || c.due_at, c.kind),
              contact,
            };
          }),
          ...items.map((it) => ({
            rank: it.kind === "outbid" || it.kind === "review_needed" ? 0 : 2,
            sort: whenMs(it.updated_at || it.created_at),
            title: itemBlurb(it),
            href: siteHref(it.href),
            action: itemAction(it.kind),
            urgent: it.kind === "outbid" || it.kind === "review_needed",
            whenHtml: updatedLabel(it.updated_at || it.created_at)
              ? `<em>${escapeHtml(updatedLabel(it.updated_at || it.created_at))}</em>`
              : "",
          })),
        ].sort((a, b) => a.sort - b.sort);
        const shown = rows.slice(0, 3);
        const more = rows.length > shown.length;
        body.innerHTML =
          `<ul class="home-wire-rows">${shown
            .map((row) => {
              const text =
                `<span>${escapeHtml(row.title)}</span>` +
                (row.whenHtml || "");
              const main = row.href
                ? `<a class="home-wire-main" href="${escapeHtml(row.href)}">${text}</a>`
                : `<div class="home-wire-main">${text}</div>`;
              return (
                `<li class="home-wire-row${row.urgent ? " is-urgent" : ""}">` +
                main +
                chatIconHtml(row.contact) +
                (row.href
                  ? `<a class="home-wire-go" href="${escapeHtml(row.href)}">${escapeHtml(row.action)}</a>`
                  : "") +
                `</li>`
              );
            })
            .join("")}</ul>` +
          (more
            ? `<button type="button" class="home-wire-all" id="wireSeeAll">See all ${rows.length} items</button>`
            : "");
        body.querySelector("#wireSeeAll")?.addEventListener("click", () => {
          if (typeof go === "function") go("wire");
        });
        bindDmButtons(body, { status, go });
        bindCountdownNodes(body);
        return;
      }

      body.innerHTML = `
        ${
          cutoffs.length
            ? `<h2 class="section-title">Cutoffs</h2>
               <ul class="cw-list">${[...cutoffs]
                 .sort((a, b) => whenMs(a.at) - whenMs(b.at))
                 .map((c) => {
                   const badge = CUTOFF_BADGE[c.kind] || "CUTOFF";
                   const sev =
                     c.severity === "urgent" || c.severity === "warn"
                       ? ` is-${c.severity}`
                       : "";
                   const href = siteHref(c.href, c.kind);
                   const contact = contacts.get(Number(c.fixture_id));
                   const rawTitle = expandShortsInLabel(c.title || c.kind || "Cutoff", names);
                   const title = escapeHtml(rawTitle);
                   const owner = ownerLine(contact, names, c.title);
                   return (
                     `<li class="cw-row${sev}">` +
                     `<span class="cw-badge">${escapeHtml(badge)}</span>` +
                     `<div class="cw-main">` +
                     (href
                       ? `<a class="cw-title" href="${escapeHtml(href)}">${title}</a>`
                       : `<div class="cw-title">${title}</div>`) +
                     (owner ? `<div class="cw-owner">${escapeHtml(owner)}</div>` : "") +
                     (c.detail
                       ? `<div class="cw-detail">${escapeHtml(c.detail)}</div>`
                       : "") +
                     `<div class="cw-due">${
                       dueCountdownHtml(c.at || c.deadline_at || c.due_at, c.kind) || "No deadline"
                     }</div>` +
                     `</div>` +
                     `<div class="cw-row-actions">` +
                     chatIconHtml(contact) +
                     (href
                       ? `<a class="cw-go" href="${escapeHtml(href)}">${escapeHtml(cutoffAction(c.kind))}</a>`
                       : "") +
                     `</div>` +
                     `</li>`
                   );
                 })
                 .join("")}</ul>`
            : ""
        }
        ${
          items.length
            ? `<h2 class="section-title">Alerts</h2>
               <ul class="cw-list">${[...items]
                 .sort(
                   (a, b) =>
                     whenMs(a.updated_at || a.created_at) - whenMs(b.updated_at || b.created_at)
                 )
                 .map((it) => {
                   const badge = KIND_BADGE[it.kind] || "ALERT";
                   const market = MARKET_LABEL[it.market] || "";
                   const href = siteHref(it.href);
                   const title = escapeHtml(itemBlurb(it));
                   return (
                     `<li class="cw-row" data-id="${escapeHtml(String(it.id))}">` +
                     `<span class="cw-badge cw-badge-alert">${escapeHtml(badge)}</span>` +
                     `<div class="cw-main">` +
                     (market
                       ? `<div class="cw-market">${escapeHtml(market)}</div>`
                       : "") +
                     (href
                       ? `<a class="cw-title" href="${escapeHtml(href)}">${title}</a>`
                       : `<div class="cw-title">${title}</div>`) +
                     `<div class="cw-due">${escapeHtml(
                       updatedLabel(it.updated_at || it.created_at) || "No date"
                     )}</div>` +
                     `</div>` +
                     `<div class="cw-row-actions">` +
                     (href
                       ? `<a class="cw-go" href="${escapeHtml(href)}">${escapeHtml(itemAction(it.kind))}</a>`
                       : "") +
                     `<button type="button" class="cw-x" data-dismiss="${escapeHtml(
                       String(it.id)
                     )}" aria-label="Dismiss">✕</button>` +
                     `</div>` +
                     `</li>`
                   );
                 })
                 .join("")}</ul>`
            : ""
        }
      `;

      bindDmButtons(body, { status, go });
      bindCountdownNodes(body);

      body.querySelectorAll("[data-dismiss]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            await dismissClubWire(Number(btn.dataset.dismiss));
            await refresh();
          } catch (err) {
            setStatus(status, err?.message || "Dismiss failed", true);
          }
        });
      });
    } catch (err) {
      setStatus(status, err?.message || "Could not load Club Wire", true);
    }
  }

  clearBtn.addEventListener("click", async () => {
    try {
      await dismissClubWire(null);
      await refresh();
    } catch (err) {
      setStatus(status, err?.message || "Clear failed", true);
    }
  });

  await refresh();
}

/** Full Club Wire screen. */
export function renderWire(root, { go } = {}) {
  return mountWire(root, { panel: false, go });
}

/** Home-page wire. Alerts and cutoffs live here, not as a tab. */
export function renderWirePanel(root, { go } = {}) {
  return mountWire(root, { panel: true, go });
}
