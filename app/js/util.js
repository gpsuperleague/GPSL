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

/** Player name → GPSL career page, kept inside the app shell. */
export function appPlayerNameLinkHtml(konamiId, name) {
  const id = String(konamiId ?? "").trim();
  const label = escapeHtml(name || id || "Player");
  if (!id || /^9100/.test(id)) return label;
  const href = appPageHref(`player_career.html?id=${encodeURIComponent(id)}`);
  return `<a class="gpsl-player-link" href="${escapeHtml(href)}">${label}</a>`;
}

export function formatCountdown(iso) {
  if (!iso) return "";
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "now";
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const clock = [hours, mins, secs].map((n) => String(n).padStart(2, "0")).join(":");
  return days ? `${days}d ${clock}` : clock;
}

const liveCountdowns = new Set();
let liveCountdownTimer = 0;

function paintLiveCountdowns() {
  for (const el of [...liveCountdowns]) {
    if (!el.isConnected) {
      liveCountdowns.delete(el);
      continue;
    }
    const left = formatCountdown(el.dataset.countdown);
    const prefix = el.dataset.countdownPrefix || "";
    const done = el.dataset.countdownDone || "now";
    el.textContent = left && left !== "now" ? `${prefix} ${left}`.trim() : done;
  }
  if (!liveCountdowns.size && liveCountdownTimer) {
    clearInterval(liveCountdownTimer);
    liveCountdownTimer = 0;
  }
}

/** Live clock. prefix is what the timer is counting down to, for example "Kick-off in". */
export function bindCountdown(el, iso, { prefix = "", done = "now" } = {}) {
  if (!el) return;
  if (!iso) {
    liveCountdowns.delete(el);
    return;
  }
  el.dataset.countdown = iso;
  el.dataset.countdownPrefix = prefix;
  el.dataset.countdownDone = done;
  el.classList.add("app-timer");
  liveCountdowns.add(el);
  const left = formatCountdown(iso);
  el.textContent = left && left !== "now" ? `${prefix} ${left}`.trim() : done;
  if (!liveCountdownTimer) liveCountdownTimer = setInterval(paintLiveCountdowns, 1000);
}

export function bindCountdownNodes(root) {
  (root || document).querySelectorAll("[data-countdown]").forEach((el) => {
    bindCountdown(el, el.dataset.countdown, {
      prefix: el.dataset.countdownPrefix || "",
      done: el.dataset.countdownDone || "now",
    });
  });
}

export function formatMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(Math.trunc(v));
  const formatted = abs.toLocaleString("en-GB");
  if (v < 0) return `−₿${formatted}`;
  return `₿${formatted}`;
}
