import { loadMe, loadMentionCount, loadCalendarDeadlines } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

export async function renderHome(root, { go }) {
  root.innerHTML = `
    <section class="screen">
      <header class="screen-head">
        <h1>Club Wire</h1>
        <p class="screen-sub">Reminders &amp; what needs you</p>
      </header>
      <p class="status" id="homeStatus">Loading…</p>
      <div id="homeBody"></div>
    </section>
  `;
  const status = root.querySelector("#homeStatus");
  const body = root.querySelector("#homeBody");

  try {
    const [me, mentions, deadlines] = await Promise.all([
      loadMe(),
      loadMentionCount(),
      loadCalendarDeadlines().catch(() => []),
    ]);
    setStatus(status, "");
    const club = me?.club_short_name || "No club yet";
    const tag = me?.display_tag || me?.owner_tag || "owner";
    const topDeadlines = (Array.isArray(deadlines) ? deadlines : []).slice(0, 8);

    body.innerHTML = `
      <div class="card wire-id">
        <div class="wire-tag">@${escapeHtml(tag)}</div>
        <div class="wire-club">${escapeHtml(club)}</div>
      </div>
      <div class="quick-grid">
        <button type="button" class="quick" data-go="inbox">Inbox</button>
        <button type="button" class="quick" data-go="chat">Chat${
          mentions > 0 ? ` <span class="pill">${mentions}</span>` : ""
        }</button>
        <button type="button" class="quick" data-go="calendar">Calendar</button>
        <button type="button" class="quick" data-go="matchday">Matchday</button>
      </div>
      <h2 class="section-title">Coming up</h2>
      ${
        topDeadlines.length
          ? `<ul class="list">${topDeadlines
              .map((d) => {
                const title =
                  d.title || d.label || d.kind || d.deadline_type || "Reminder";
                const when = formatWhen(d.at || d.deadline_at || d.due_at || d.kickoff_at);
                return `<li class="list-row"><span>${escapeHtml(title)}</span><span class="muted">${escapeHtml(
                  when
                )}</span></li>`;
              })
              .join("")}</ul>`
          : `<p class="empty">No calendar deadlines right now. Wire alerts will land here.</p>`
      }
      <p class="hint">More screens (markets, finances, nation…) will join this app shell next — website stays as-is.</p>
    `;

    body.querySelectorAll("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => go(btn.dataset.go));
    });
  } catch (err) {
    setStatus(status, err?.message || "Could not load home", true);
  }
}
