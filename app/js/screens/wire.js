import {
  loadMe,
  loadMentionCount,
  loadCalendarDeadlines,
  loadMyFixtures,
} from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

function deadlineWhen(d) {
  return d.at || d.deadline_at || d.due_at || d.kickoff_at || d.sort_at || null;
}

function deadlineTitle(d) {
  return d.title || d.label || d.kind || d.deadline_type || "Reminder";
}

export async function renderWire(root, { go } = {}) {
  root.innerHTML = `
    <section class="screen screen-wire">
      <header class="screen-head">
        <h1>Wire</h1>
        <p class="screen-sub" id="wireSub">Your club agenda</p>
      </header>
      <p class="status" id="wireStatus">Loading…</p>
      <div id="wireBody"></div>
    </section>
  `;

  const status = root.querySelector("#wireStatus");
  const body = root.querySelector("#wireBody");
  const sub = root.querySelector("#wireSub");

  try {
    const [me, mentions, deadlines, fixtures] = await Promise.all([
      loadMe(),
      loadMentionCount().catch(() => 0),
      loadCalendarDeadlines().catch(() => []),
      loadMyFixtures({ limit: 12 }).catch(() => []),
    ]);
    setStatus(status, "");

    const club = me?.club_short_name || "No club yet";
    const tag = me?.display_tag || me?.owner_tag || "owner";
    sub.textContent = `${club} · @${tag}`;

    const now = Date.now();
    const agenda = (Array.isArray(deadlines) ? deadlines : [])
      .map((d) => ({
        kind: "deadline",
        title: deadlineTitle(d),
        detail: d.detail || d.blurb || d.chip || "",
        at: deadlineWhen(d),
      }))
      .filter((d) => d.at);

    const upcomingFx = (Array.isArray(fixtures) ? fixtures : [])
      .map((f) => {
        const at = f.agreed_kickoff_at || f.kickoff_at || f.scheduled_at;
        const home = f.home_club_short_name || f.home || "?";
        const away = f.away_club_short_name || f.away || "?";
        return {
          kind: "fixture",
          title: `${home} vs ${away}`,
          detail: f.competition_label || f.competition_type || "Fixture",
          at,
        };
      })
      .filter((f) => f.at && new Date(f.at).getTime() >= now - 36e5);

    const rows = [...agenda, ...upcomingFx].sort(
      (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()
    );

    body.innerHTML = `
      <div class="wire-quick">
        <button type="button" class="wire-q" data-go="inbox">Inbox</button>
        <button type="button" class="wire-q" data-go="chat">Chat${
          mentions > 0 ? ` · ${mentions}` : ""
        }</button>
        <button type="button" class="wire-q" data-go="matchday">Matchday</button>
      </div>
      <h2 class="section-title">Coming up</h2>
      ${
        rows.length
          ? `<ul class="agenda">${rows
              .slice(0, 40)
              .map((r) => {
                const badge = r.kind === "fixture" ? "Match" : "Due";
                return (
                  `<li class="agenda-row">` +
                  `<div class="agenda-badge">${badge}</div>` +
                  `<div class="agenda-main">` +
                  `<div class="agenda-title">${escapeHtml(r.title)}</div>` +
                  (r.detail
                    ? `<div class="agenda-detail">${escapeHtml(r.detail)}</div>`
                    : "") +
                  `</div>` +
                  `<div class="agenda-when">${escapeHtml(formatWhen(r.at))}</div>` +
                  `</li>`
                );
              })
              .join("")}</ul>`
          : `<p class="empty">Nothing on the wire right now. Fixtures and deadlines will show here.</p>`
      }
    `;

    body.querySelectorAll("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => go?.(btn.dataset.go));
    });
  } catch (err) {
    setStatus(status, err?.message || "Could not load wire", true);
  }
}
