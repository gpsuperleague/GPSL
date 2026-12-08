/**
 * Photoreal training-ground plates (images/training_ground/*.jpg).
 */

const LABELS = {
  none: "No dedicated pitch",
  local_field: "Local Field",
  pitch_3g: "3G Training Pitch",
  managed: "Managed Ground",
  club_facility: "Club Training Facility",
};

const SRC = {
  none: "images/training_ground/none.jpg?v=20261208-photo",
  local_field: "images/training_ground/local_field.jpg?v=20261208-photo",
  pitch_3g: "images/training_ground/pitch_3g.jpg?v=20261208-photo",
  managed: "images/training_ground/managed.jpg?v=20261208-photo",
  club_facility: "images/training_ground/club_facility.jpg?v=20261208-photo",
};

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function trainingGroundArtHtml(levelId) {
  const id = SRC[levelId] ? levelId : "none";
  const src = SRC[id];
  const label = LABELS[id] || LABELS.none;
  return `<figure class="tg-art-figure">
    <img class="tg-art" src="${esc(src)}" alt="${esc(label)}" loading="lazy" decoding="async" />
    <figcaption class="tg-art-caption">${esc(label)}</figcaption>
  </figure>`;
}

export function trainingGroundArtLabel(levelId, label) {
  return trainingGroundArtHtml(levelId);
}
