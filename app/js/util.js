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

export function formatMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(Math.trunc(v));
  const formatted = abs.toLocaleString("en-GB");
  if (v < 0) return `−₿${formatted}`;
  return `₿${formatted}`;
}
