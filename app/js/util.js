export function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatWhen(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

export function setStatus(el, text, isErr = false) {
  if (!el) return;
  el.textContent = text || "";
  el.classList.toggle("is-err", Boolean(isErr && text));
  el.hidden = !text;
}

/** Keep a website page inside the app shell, where the portrait menu is hidden. */
export function appPageHref(href) {
  const h = String(href || "").trim();
  if (!h) return h;
  if (h.startsWith("#") || /^https?:/i.test(h) || h.startsWith("mailto:")) return h;
  const cleaned = h.replace(/^\.\.\//, "").replace(/^\.\//, "");
  const match = cleaned.match(/^([A-Za-z0-9_.-]+\.html)([?#][A-Za-z0-9_=&%#.-]*)?$/i);
  if (!match) return h;
  return `#page/${match[1]}${match[2] || ""}`;
}

export function formatCountdown(iso, { withSeconds = false } = {}) {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "now";
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${mins}m`;
  if (withSeconds) return `${mins}m ${String(secs).padStart(2, "0")}s`;
  return `${Math.max(1, mins)}m`;
}

export function formatMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(Math.trunc(v));
  const formatted = abs.toLocaleString("en-GB");
  if (v < 0) return `−₿${formatted}`;
  return `₿${formatted}`;
}
