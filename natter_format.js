/**
 * Natter post markup. Stored as plain text, rendered after HTML-escaping.
 * **bold**  *italic*  __underline__  # Header
 * :gpsl:empty-pockets:  :badge:ARS:
 */

export const NATTER_CUSTOM_EMOJI = {
  "empty-pockets": {
    key: "gpsl:empty-pockets",
    src: "images/natter/empty-pockets.svg",
    label: "Empty pockets",
  },
};

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineImg(src, alt, kind) {
  const style =
    kind === "badge"
      ? "height:1.25em;width:1.25em;object-fit:contain;vertical-align:-0.28em;display:inline-block"
      : "height:1.15em;width:1.15em;object-fit:contain;vertical-align:-0.22em;display:inline-block";
  return (
    `<img class="natter-inline natter-inline--${kind}" src="${escapeHtml(src)}" ` +
    `alt="${escapeHtml(alt)}" title="${escapeHtml(alt)}" style="${style}" loading="lazy" ` +
    `onerror="this.replaceWith(document.createTextNode(this.alt))">`
  );
}

function formatInline(escapedLine) {
  let s = escapedLine;
  s = s.replace(/:badge:([A-Za-z0-9]{2,5}):/g, (_, code) =>
    inlineImg(`images/club_badges/${code}.png`, String(code).toUpperCase(), "badge")
  );
  s = s.replace(/:gpsl:([a-z0-9-]+):/g, (full, id) => {
    const item = NATTER_CUSTOM_EMOJI[id];
    if (!item) return full;
    return inlineImg(item.src, item.label, "emoji");
  });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_\n]+)__/g, "<u>$1</u>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  return s;
}

/** Safe HTML for a Natter body. breaks=true turns newlines into <br> (GPSL Sport). */
export function formatNatterBody(raw, { breaks = false } = {}) {
  const lines = escapeHtml(raw).split("\n").map((line) => {
    const header = line.match(/^# (.+)$/);
    const inner = formatInline(header ? header[1] : line);
    if (!header) return inner;
    return (
      `<div class="natter-h" style="font-size:1.2em;font-weight:800;line-height:1.25;margin:0.35em 0 0.15em">` +
      `${inner}</div>`
    );
  });
  if (!breaks) return lines.join("\n");
  return lines.join("<br>");
}

/** First-line preview with the markup markers removed. */
export function natterPlainLead(raw) {
  return String(raw || "")
    .replace(/^# /, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/:badge:([A-Za-z0-9]{2,5}):/g, "$1")
    .replace(/:gpsl:([a-z0-9-]+):/g, (_, id) => NATTER_CUSTOM_EMOJI[id]?.label || "");
}
