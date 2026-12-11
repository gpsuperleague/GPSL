import { loadCalendarDeadlines } from "../api.js";
import { escapeHtml, formatWhen, setStatus } from "../util.js";

export async function renderCalendar(root) {
  root.innerHTML = `
    <section class="screen">
      <header class="screen-head">
        <h1>Calendar</h1>
        <p class="screen-sub">Club deadlines &amp; reminders</p>
      </header>
      <p class="status" id="calStatus">Loading…</p>
      <div id="calBody"></div>
    </section>
  `;
  const status = root.querySelector("#calStatus");
  const body = root.querySelector("#calBody");

  try {
    const deadlines = await loadCalendarDeadlines();
    const rows = Array.isArray(deadlines) ? deadlines : [];
    setStatus(status, "");
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No deadlines on your calendar board right now.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list">${rows
      .map((d) => {
        const title = d.title || d.label || d.kind || d.deadline_type || "Deadline";
        const when = formatWhen(d.at || d.deadline_at || d.due_at || d.kickoff_at);
        const detail = d.detail || d.blurb || d.club_short_name || "";
        return (
          `<li class="list-row card">` +
          `<div class="list-main">` +
          `<div class="list-title">${escapeHtml(title)}</div>` +
          (detail ? `<div class="list-snip">${escapeHtml(detail)}</div>` : "") +
          `</div>` +
          `<div class="list-meta">${escapeHtml(when)}</div>` +
          `</li>`
        );
      })
      .join("")}</ul>`;
  } catch (err) {
    setStatus(status, err?.message || "Could not load calendar", true);
  }
}
