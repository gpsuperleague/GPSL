/**
 * Richer inline SVG plates for training ground levels (no external assets).
 * Unique gradient ids per level so multiple tiles on one page don’t clash.
 */

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plate(id, inner) {
  const g = `tg_${id}`;
  return `<svg class="tg-art" viewBox="0 0 320 160" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="${g}_sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#243848"/>
      <stop offset="55%" stop-color="#152028"/>
      <stop offset="100%" stop-color="#0a1016"/>
    </linearGradient>
    <linearGradient id="${g}_turf" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1c5a32"/>
      <stop offset="50%" stop-color="#147040"/>
      <stop offset="100%" stop-color="#0e4a2a"/>
    </linearGradient>
    <linearGradient id="${g}_mud" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#3a3224"/>
      <stop offset="100%" stop-color="#221c14"/>
    </linearGradient>
    <linearGradient id="${g}_build" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2a4058"/>
      <stop offset="100%" stop-color="#152030"/>
    </linearGradient>
    <radialGradient id="${g}_glow" cx="50%" cy="40%" r="55%">
      <stop offset="0%" stop-color="#6ad0a0" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#0a1016" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="320" height="160" rx="12" fill="url(#${g}_sky)"/>
  <ellipse cx="160" cy="40" rx="120" ry="36" fill="url(#${g}_glow)"/>
  ${inner}
</svg>`;
}

function pitchMarkings(x, y, w, h, stroke = "#9ee0b8") {
  const cx = x + w / 2;
  const cy = y + h / 2;
  return `
    <line x1="${cx}" y1="${y}" x2="${cx}" y2="${y + h}" stroke="${stroke}" stroke-width="1.2" opacity="0.55"/>
    <circle cx="${cx}" cy="${cy}" r="${Math.min(w, h) * 0.12}" fill="none" stroke="${stroke}" stroke-width="1.2" opacity="0.5"/>
    <rect x="${x}" y="${cy - h * 0.18}" width="${w * 0.08}" height="${h * 0.36}" fill="none" stroke="${stroke}" stroke-width="1" opacity="0.45"/>
    <rect x="${x + w - w * 0.08}" y="${cy - h * 0.18}" width="${w * 0.08}" height="${h * 0.36}" fill="none" stroke="${stroke}" stroke-width="1" opacity="0.45"/>
  `;
}

const ART = {
  none: plate(
    "none",
    `
    <path d="M0 95 Q80 78 160 92 T320 88 L320 160 L0 160 Z" fill="url(#tg_none_mud)"/>
    <path d="M20 110 Q70 95 120 112 T240 108 T300 118" fill="none" stroke="#5a4e38" stroke-width="3" opacity="0.55"/>
    <path d="M40 125 Q100 112 180 128 T290 122" fill="none" stroke="#4a4030" stroke-width="2" opacity="0.4"/>
    <circle cx="58" cy="72" r="10" fill="#2a3a28" opacity="0.55"/>
    <circle cx="72" cy="68" r="7" fill="#334830" opacity="0.45"/>
    <circle cx="250" cy="64" r="9" fill="#2a3a28" opacity="0.4"/>
    <rect x="190" y="58" width="8" height="38" rx="1" fill="#3a3428" opacity="0.7"/>
    <rect x="186" y="54" width="16" height="6" rx="1" fill="#4a4438" opacity="0.6"/>
    <text x="160" y="148" text-anchor="middle" fill="#9a9080" font-size="12" font-family="Georgia,serif" letter-spacing="0.04em">No dedicated pitch</text>
  `
  ),
  local_field: plate(
    "local",
    `
    <rect x="28" y="42" width="264" height="88" rx="6" fill="url(#tg_local_turf)" stroke="#3d8a55" stroke-width="2"/>
    ${pitchMarkings(28, 42, 264, 88, "#b8ecc8")}
    <rect x="28" y="118" width="264" height="10" fill="#1a3020" opacity="0.5"/>
    <path d="M36 38 L48 28 L60 38" fill="none" stroke="#6a9a70" stroke-width="2" opacity="0.5"/>
    <path d="M260 38 L272 28 L284 38" fill="none" stroke="#6a9a70" stroke-width="2" opacity="0.5"/>
    <text x="160" y="148" text-anchor="middle" fill="#9ed4b0" font-size="12" font-family="Georgia,serif">Local Field</text>
  `
  ),
  pitch_3g: plate(
    "g3",
    `
    <rect x="24" y="36" width="272" height="96" rx="5" fill="url(#tg_g3_turf)" stroke="#5ecf8a" stroke-width="2.2"/>
    ${pitchMarkings(24, 36, 272, 96, "#d4ffe4")}
    <line x1="24" y1="52" x2="296" y2="52" stroke="#2a8a50" stroke-width="6" opacity="0.15"/>
    <line x1="24" y1="68" x2="296" y2="68" stroke="#2a8a50" stroke-width="6" opacity="0.12"/>
    <line x1="24" y1="84" x2="296" y2="84" stroke="#2a8a50" stroke-width="6" opacity="0.15"/>
    <line x1="24" y1="100" x2="296" y2="100" stroke="#2a8a50" stroke-width="6" opacity="0.12"/>
    <circle cx="50" cy="28" r="4" fill="#ffe08a" opacity="0.7"/>
    <circle cx="270" cy="28" r="4" fill="#ffe08a" opacity="0.7"/>
    <text x="160" y="148" text-anchor="middle" fill="#8af0b8" font-size="12" font-family="Georgia,serif">3G Training Pitch</text>
  `
  ),
  managed: plate(
    "mgmt",
    `
    <rect x="18" y="50" width="178" height="78" rx="5" fill="url(#tg_mgmt_turf)" stroke="#6ad0a0" stroke-width="2"/>
    ${pitchMarkings(18, 50, 178, 78, "#c8f5d8")}
    <rect x="208" y="34" width="94" height="94" rx="6" fill="url(#tg_mgmt_build)" stroke="#7eb0d0" stroke-width="1.8"/>
    <rect x="220" y="48" width="28" height="20" rx="2" fill="#0c1824" stroke="#5a9aba"/>
    <rect x="258" y="48" width="28" height="20" rx="2" fill="#0c1824" stroke="#5a9aba"/>
    <rect x="220" y="78" width="28" height="20" rx="2" fill="#0c1824" stroke="#5a9aba"/>
    <rect x="258" y="78" width="28" height="20" rx="2" fill="#0c1824" stroke="#5a9aba"/>
    <rect x="236" y="106" width="38" height="14" rx="2" fill="#1a3040" stroke="#6ab0d0"/>
    <rect x="198" y="70" width="12" height="40" fill="#1a2830" opacity="0.8"/>
    <text x="160" y="148" text-anchor="middle" fill="#9ec8e8" font-size="12" font-family="Georgia,serif">Managed Ground</text>
  `
  ),
  club_facility: plate(
    "club",
    `
    <rect x="12" y="58" width="118" height="64" rx="4" fill="url(#tg_club_turf)" stroke="#7aefb0" stroke-width="1.8"/>
    ${pitchMarkings(12, 58, 118, 64, "#c8ffe0")}
    <rect x="138" y="58" width="70" height="48" rx="3" fill="url(#tg_club_turf)" stroke="#6ad0a0" stroke-width="1.5" opacity="0.9"/>
    ${pitchMarkings(138, 58, 70, 48, "#b8f0d0")}
    <rect x="218" y="24" width="90" height="108" rx="7" fill="url(#tg_club_build)" stroke="#9ed4f0" stroke-width="2"/>
    <rect x="230" y="38" width="28" height="22" rx="2" fill="#081420" stroke="#6ab8d8"/>
    <rect x="268" y="38" width="28" height="22" rx="2" fill="#081420" stroke="#6ab8d8"/>
    <rect x="230" y="70" width="28" height="22" rx="2" fill="#081420" stroke="#6ab8d8"/>
    <rect x="268" y="70" width="28" height="22" rx="2" fill="#081420" stroke="#6ab8d8"/>
    <rect x="242" y="102" width="42" height="20" rx="3" fill="#1a3848" stroke="#7ec8e8"/>
    <path d="M218 70 L208 70 L208 100 L218 100" fill="#152028" stroke="#5a90b0" stroke-width="1"/>
    <circle cx="70" cy="40" r="5" fill="#ffe08a" opacity="0.65"/>
    <circle cx="250" cy="16" r="4" fill="#ffe08a" opacity="0.55"/>
    <text x="160" y="148" text-anchor="middle" fill="#b0e0f8" font-size="12" font-family="Georgia,serif">Club Training Facility</text>
  `
  ),
};

export function trainingGroundArtHtml(levelId) {
  return ART[levelId] || ART.none;
}

export function trainingGroundArtLabel(levelId, label) {
  return `<div class="tg-art-wrap">${trainingGroundArtHtml(levelId)}<span class="tg-art-caption">${esc(label)}</span></div>`;
}
