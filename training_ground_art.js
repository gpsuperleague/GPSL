/**
 * Transparent / reference SVGs for training ground levels (inline, no asset files).
 */

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Soft wash background shared by all plates. */
function plate(inner, opacity = 0.55) {
  return `<svg class="tg-art" viewBox="0 0 280 140" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="opacity:${opacity}">
  <defs>
    <linearGradient id="tgSky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1a2830"/>
      <stop offset="100%" stop-color="#0c1218"/>
    </linearGradient>
  </defs>
  <rect width="280" height="140" rx="10" fill="url(#tgSky)"/>
  ${inner}
</svg>`;
}

const ART = {
  none: plate(
    `
    <rect x="20" y="70" width="240" height="50" fill="#2a2418" opacity="0.7"/>
    <path d="M20 95 Q80 70 140 95 T260 95" fill="none" stroke="#5a4a30" stroke-width="2" opacity="0.5"/>
    <circle cx="60" cy="50" r="8" fill="#3a5030" opacity="0.35"/>
    <circle cx="200" cy="45" r="6" fill="#3a5030" opacity="0.3"/>
    <text x="140" y="128" text-anchor="middle" fill="#8a8070" font-size="11" font-family="Georgia,serif">No dedicated pitch</text>
  `,
    0.45
  ),
  local_field: plate(`
    <rect x="30" y="40" width="220" height="70" rx="4" fill="#1a3a22" stroke="#3a6a40" stroke-width="1.5" opacity="0.85"/>
    <line x1="140" y1="40" x2="140" y2="110" stroke="#4a7a50" stroke-width="1" opacity="0.6"/>
    <circle cx="140" cy="75" r="12" fill="none" stroke="#4a7a50" stroke-width="1" opacity="0.5"/>
    <text x="140" y="128" text-anchor="middle" fill="#8ab890" font-size="11" font-family="Georgia,serif">Local Field</text>
  `),
  pitch_3g: plate(`
    <rect x="28" y="36" width="224" height="74" rx="3" fill="#163828" stroke="#5ecf8a" stroke-width="1.5"/>
    <line x1="140" y1="36" x2="140" y2="110" stroke="#4aaa70" stroke-width="1.2"/>
    <circle cx="140" cy="73" r="14" fill="none" stroke="#4aaa70" stroke-width="1.2"/>
    <rect x="28" y="60" width="18" height="26" fill="none" stroke="#4aaa70" stroke-width="1"/>
    <rect x="234" y="60" width="18" height="26" fill="none" stroke="#4aaa70" stroke-width="1"/>
    <text x="140" y="128" text-anchor="middle" fill="#7ed9a8" font-size="11" font-family="Georgia,serif">3G Training Pitch</text>
  `),
  managed: plate(`
    <rect x="24" y="48" width="160" height="62" rx="3" fill="#163828" stroke="#6ad0a0" stroke-width="1.5"/>
    <rect x="190" y="40" width="66" height="70" rx="4" fill="#1a2838" stroke="#6a9aba" stroke-width="1.5"/>
    <rect x="200" y="52" width="20" height="14" fill="#0a1520" stroke="#4a7a9a"/>
    <rect x="226" y="52" width="20" height="14" fill="#0a1520" stroke="#4a7a9a"/>
    <rect x="208" y="78" width="30" height="22" fill="#122030" stroke="#5a8aaa"/>
    <text x="140" y="128" text-anchor="middle" fill="#8ec8e8" font-size="11" font-family="Georgia,serif">Managed Ground</text>
  `),
  club_facility: plate(`
    <rect x="16" y="52" width="120" height="56" rx="3" fill="#143820" stroke="#7aefb0" stroke-width="1.5"/>
    <rect x="144" y="28" width="120" height="80" rx="5" fill="#152838" stroke="#7ec8e8" stroke-width="1.8"/>
    <rect x="156" y="42" width="40" height="22" fill="#0a1520" stroke="#5a9aba"/>
    <rect x="208" y="42" width="40" height="22" fill="#0a1520" stroke="#5a9aba"/>
    <rect x="168" y="74" width="72" height="24" fill="#1a3040" stroke="#6ab0d0"/>
    <circle cx="76" cy="80" r="10" fill="none" stroke="#4aaa70" stroke-width="1"/>
    <text x="140" y="128" text-anchor="middle" fill="#9ed4f0" font-size="11" font-family="Georgia,serif">Club Training Facility</text>
  `),
};

export function trainingGroundArtHtml(levelId) {
  return ART[levelId] || ART.none;
}

export function trainingGroundArtLabel(levelId, label) {
  return `<div class="tg-art-wrap">${trainingGroundArtHtml(levelId)}<span class="tg-art-caption">${esc(label)}</span></div>`;
}
