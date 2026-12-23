import { loadClubsDirectory } from "../api.js?v=20261223-review-owner";
import { escapeHtml, setStatus } from "../util.js";

function divLabel(d) {
  const s = String(d || "").toLowerCase();
  if (s === "superleague") return "SL";
  if (s.includes("championship_a") || s === "championships_a") return "CH A";
  if (s.includes("championship_b") || s === "championships_b") return "CH B";
  if (s.includes("championship")) return "CH";
  return d || "—";
}

export async function renderClubs(root) {
  root.innerHTML = `
    <section class="screen screen-list">
      <header class="screen-head">
        <h1>Clubs</h1>
        <p class="screen-sub" id="clSub">Directory</p>
      </header>
      <div class="search-row">
        <input id="clSearch" type="search" placeholder="Search club or owner…" autocomplete="off" />
      </div>
      <p class="status" id="clStatus">Loading…</p>
      <div id="clBody"></div>
    </section>
  `;

  const status = root.querySelector("#clStatus");
  const body = root.querySelector("#clBody");
  const sub = root.querySelector("#clSub");
  const search = root.querySelector("#clSearch");
  let clubs = [];
  let q = "";

  function visible() {
    const needle = q.trim().toLowerCase();
    if (!needle) return clubs;
    return clubs.filter((c) => {
      const hay = `${c.Club || ""} ${c.ShortName || ""} ${c.owner || ""} ${c.Nation || ""}`.toLowerCase();
      return hay.includes(needle);
    });
  }

  function render() {
    const rows = visible();
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No clubs match.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${rows
      .map((c) => {
        const vacant = !c.owner_id;
        return (
          `<li class="list-row card">` +
          `<div class="list-main">` +
          `<div class="list-title">${escapeHtml(c.Club || c.ShortName)}</div>` +
          `<div class="list-snip">${escapeHtml(c.ShortName || "")} · ${escapeHtml(
            divLabel(c.division)
          )} · ${escapeHtml(c.Nation || "—")}</div>` +
          `</div>` +
          `<div class="list-meta">${
            vacant ? "Vacant" : `@${escapeHtml(c.owner || "owner")}`
          }</div>` +
          `</li>`
        );
      })
      .join("")}</ul>`;
  }

  search.addEventListener("input", () => {
    q = search.value || "";
    render();
  });

  try {
    clubs = await loadClubsDirectory();
    sub.textContent = `${clubs.length} clubs`;
    setStatus(status, "");
    render();
  } catch (err) {
    setStatus(status, err?.message || "Could not load clubs", true);
  }
}
