import { supabase, initGlobal, getAuthUserFast, refreshNatterNavBadge, isGpslAdminUser } from "./global.js";
import { formatNatterBody } from "./natter_format.js?v=20261214-app-badges";

const MAX_CHARS = 1000;
const ADMIN_CHARS = 1500;

function composeCharLimit() {
  if (isAdmin) return ADMIN_CHARS;
  return MAX_CHARS;
}
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1600;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** GPSL custom reactions — key stored in DB, rendered as image in UI. */
function siteAsset(path) {
  const rel = String(path || "").replace(/^\.\//, "");
  if (!rel) return "";
  if (/^https?:/i.test(rel) || rel.startsWith("/")) return rel;
  if (document.body?.dataset?.gpslAppCopy === "1") return `../../${rel}`;
  return rel;
}

const CUSTOM_REACTIONS = {
  "gpsl:empty-pockets": {
    src: siteAsset("images/natter/empty-pockets.svg"),
    label: "Empty pockets",
  },
};

const REACTION_EMOJIS = [
  "👍", "😂", "🔥", "⚽", "👏", "❤️",
  "🥅", "🧤", "🥇", "🥈", "🏆", "🏟️", "🚩", "🟥", "🟨",
  "💥", "💨", "🧊", "🕶️", "🧠", "🪄", "🕰️", "⏱️", "🧨",
  "😍", "🤯", "😤", "😎", "😱", "🤩", "😡", "🤔", "🥳", "😭",
  "🧢", "👕", "🧣", "🎽", "🧭", "🏴", "🗺️", "🧾", "💼",
  "🧍‍♂️🧍‍♀️",
  "gpsl:empty-pockets", "💯", "💵", "🤷‍♂️",
  "💬", "🗣️", "📣", "🧍‍♂️💬", "🕺", "🎤", "🧃", "🪩", "🧱", "🧩",
];
const MAX_REACTIONS_PER_POST = 3;

let composeState = null;
let selectedFile = null;
let selectedObjectUrl = null;
let isAdmin = false;
let viewSeasonId = null;
let viewMonth = null;
let canReact = false;
let feedPosts = [];

/** Active crop session (source image before crop/compress). */
let cropSession = null;
let cropDrag = null;

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function reactionLabel(emoji) {
  return CUSTOM_REACTIONS[emoji]?.label || emoji;
}

function renderReactionGlyph(emoji, { size = "chip" } = {}) {
  const custom = CUSTOM_REACTIONS[emoji];
  if (custom) {
    const px = size === "pick" ? 22 : 18;
    return (
      `<img class="natter-react-custom" src="${escapeHtml(custom.src)}" ` +
      `width="${px}" height="${px}" alt="" aria-hidden="true" loading="lazy">`
    );
  }
  return `<span aria-hidden="true">${emoji}</span>`;
}

function clubBadgeUrl(short) {
  const code = String(short || "").trim();
  return code ? siteAsset(`images/club_badges/${code}.png`) : null;
}

/** Admin-only "post as" authors (stored as natter_posts.author_kind). */
const LEAGUE_AUTHORS = {
  ADMIN: { label: "GPSL Admin", badge: siteAsset("images/League/Logos/GPSL_logo.png") },
  SUPERLEAGUE: { label: "SuperLeague", badge: siteAsset("images/league_badges/superleague.png") },
  CHAMPIONSHIP_A: { label: "Championship A", badge: siteAsset("images/league_badges/championship.png") },
  CHAMPIONSHIP_B: { label: "Championship B", badge: siteAsset("images/league_badges/championship.png") },
  CHAMPIONSHIP: { label: "Championship", badge: siteAsset("images/league_badges/championship.png") },
};

let postAs = "club";

function postBadgeUrl(post) {
  return LEAGUE_AUTHORS[post?.author_kind]?.badge || clubBadgeUrl(post?.club_short);
}

function ensurePostAsSelect() {
  if (!isAdmin || document.getElementById("natterPostAs")) return;
  const meta = document.getElementById("composeMeta");
  if (!meta) return;
  const wrap = document.createElement("div");
  wrap.className = "natter-compose-meta";
  wrap.style.marginTop = "4px";
  const hasClub = Boolean(composeState?.club_short_name && composeState?.can_compose);
  wrap.innerHTML =
    `<label>Post as <select id="natterPostAs">` +
    (hasClub ? `<option value="club">My club</option>` : "") +
    Object.entries(LEAGUE_AUTHORS)
      .map(([k, a]) => `<option value="${k}">${escapeHtml(a.label.toUpperCase())}</option>`)
      .join("") +
    `</select></label>`;
  meta.after(wrap);
  const sel = wrap.querySelector("select");
  if (!hasClub) postAs = sel.value;
  sel.addEventListener("change", () => {
    postAs = sel.value;
    renderComposeUi(composeState);
  });
}

function publicImageUrl(path) {
  if (!path) return null;
  const { data } = supabase.storage.from("natter-media").getPublicUrl(path);
  return data?.publicUrl || null;
}

function formatWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function showPageError(msg) {
  const el = document.getElementById("natterError");
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = msg;
}

function setComposeHint(msg, isError = false) {
  const el = document.getElementById("natterComposeHint");
  if (!el) return;
  el.textContent = msg || "";
  el.classList.toggle("is-error", Boolean(isError && msg));
}

function updateCharCount() {
  const input = document.getElementById("natterBody");
  const countEl = document.getElementById("natterCharCount");
  if (!input || !countEl) return;
  const limit = composeCharLimit();
  input.maxLength = limit;
  const n = String(input.value || "").length;
  countEl.textContent = `${n} / ${limit}`;
  countEl.classList.toggle("is-warn", n >= limit - 80 && n <= limit);
  countEl.classList.toggle("is-over", n > limit);
  syncPostButton();
}

function syncPostButton() {
  const btn = document.getElementById("natterPostBtn");
  const input = document.getElementById("natterBody");
  if (!btn || !input) return;
  const body = String(input.value || "").trim();
  const ok =
    (postAs === "club" ? Boolean(composeState?.can_compose) : isAdmin) &&
    body.length >= 1 &&
    body.length <= composeCharLimit();
  btn.disabled = !ok;
}

function clearSelectedImage() {
  selectedFile = null;
  const input = document.getElementById("natterImage");
  if (input) input.value = "";
  const nameEl = document.getElementById("natterImageName");
  if (nameEl) nameEl.textContent = "";
  const wrap = document.getElementById("natterImagePreviewWrap");
  if (wrap) wrap.hidden = true;
  if (selectedObjectUrl) {
    URL.revokeObjectURL(selectedObjectUrl);
    selectedObjectUrl = null;
  }
}

function parseAspect(value) {
  if (!value || value === "free") return null;
  const [a, b] = String(value).split(":").map(Number);
  if (!a || !b) return null;
  return a / b;
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read that image."));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not encode image."))),
      type,
      quality
    );
  });
}

/** Crop + downscale, then step quality/size until under MAX_IMAGE_BYTES. */
async function encodeCroppedImage(sourceImg, cropPx) {
  const cropW = Math.max(1, Math.round(cropPx.w));
  const cropH = Math.max(1, Math.round(cropPx.h));
  let outW = cropW;
  let outH = cropH;
  const longest = Math.max(outW, outH);
  if (longest > MAX_IMAGE_EDGE) {
    const scale = MAX_IMAGE_EDGE / longest;
    outW = Math.max(1, Math.round(outW * scale));
    outH = Math.max(1, Math.round(outH * scale));
  }

  let work = document.createElement("canvas");
  work.width = outW;
  work.height = outH;
  const ctx = work.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  // Dark letterbox if zoomed out past the image edges
  ctx.fillStyle = "#0a0e13";
  ctx.fillRect(0, 0, outW, outH);

  const sx = cropPx.x;
  const sy = cropPx.y;
  const sw = cropPx.w;
  const sh = cropPx.h;
  const nw = cropPx.naturalW ?? sourceImg.naturalWidth;
  const nh = cropPx.naturalH ?? sourceImg.naturalHeight;

  const ix0 = Math.max(0, sx);
  const iy0 = Math.max(0, sy);
  const ix1 = Math.min(nw, sx + sw);
  const iy1 = Math.min(nh, sy + sh);
  const iw = ix1 - ix0;
  const ih = iy1 - iy0;

  if (iw > 0 && ih > 0) {
    const dx = ((ix0 - sx) / sw) * outW;
    const dy = ((iy0 - sy) / sh) * outH;
    const dw = (iw / sw) * outW;
    const dh = (ih / sh) * outH;
    ctx.drawImage(sourceImg, ix0, iy0, iw, ih, dx, dy, dw, dh);
  }

  // JPEG compress with quality steps, then downscale further if still too big
  let quality = 0.88;
  let blob = await canvasToBlob(work, "image/jpeg", quality);

  for (let i = 0; i < 8 && blob.size > MAX_IMAGE_BYTES; i++) {
    if (quality > 0.5) {
      quality = Math.max(0.48, quality - 0.1);
      blob = await canvasToBlob(work, "image/jpeg", quality);
      continue;
    }
    const nextW = Math.max(1, Math.round(work.width * 0.85));
    const nextH = Math.max(1, Math.round(work.height * 0.85));
    if (nextW === work.width && nextH === work.height) break;
    const smaller = document.createElement("canvas");
    smaller.width = nextW;
    smaller.height = nextH;
    const sctx = smaller.getContext("2d");
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(work, 0, 0, nextW, nextH);
    work = smaller;
    quality = Math.max(0.42, quality - 0.05);
    blob = await canvasToBlob(work, "image/jpeg", quality);
  }

  if (blob.size > MAX_IMAGE_BYTES) {
    throw new Error("Could not compress under 3 MB — try a smaller crop.");
  }

  return new File([blob], "natter.jpg", { type: "image/jpeg" });
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function closeCropModal(revokeSource = true) {
  const modal = document.getElementById("natterCropModal");
  if (modal) modal.hidden = true;
  if (cropSession) {
    if (revokeSource && cropSession.url) URL.revokeObjectURL(cropSession.url);
    cropSession = null;
  }
  cropDrag = null;
  const fileInput = document.getElementById("natterImage");
  if (fileInput) fileInput.value = "";
}

function applyCropLayout() {
  if (!cropSession) return;
  const viewport = document.getElementById("natterCropViewport");
  const source = document.getElementById("natterCropSource");
  const frame = document.getElementById("natterCropFrame");
  const zoomEl = document.getElementById("natterCropZoom");
  if (!viewport || !source || !frame) return;

  const vw = viewport.clientWidth;
  const vh = viewport.clientHeight;
  if (!vw || !vh) return;

  const { naturalW, naturalH } = cropSession;
  const aspect = cropSession.aspect; // null = free uses natural image aspect for frame
  const frameAspect = aspect || naturalW / naturalH;

  // Frame fills viewport with padding, keeping aspect
  const pad = 24;
  let fw = vw - pad * 2;
  let fh = fw / frameAspect;
  if (fh > vh - pad * 2) {
    fh = vh - pad * 2;
    fw = fh * frameAspect;
  }
  const fx = (vw - fw) / 2;
  const fy = (vh - fh) / 2;
  frame.style.left = `${fx}px`;
  frame.style.top = `${fy}px`;
  frame.style.width = `${fw}px`;
  frame.style.height = `${fh}px`;

  const zoom = Math.min(3, Math.max(0.5, Number(zoomEl?.value) || 1));
  // zoom 1 = cover the frame; below 1 = zoom out (may letterbox); above 1 = zoom in
  const cover = Math.max(fw / naturalW, fh / naturalH) * zoom;
  const dispW = naturalW * cover;
  const dispH = naturalH * cover;

  const minOx = fx + fw - dispW;
  const minOy = fy + fh - dispH;
  const maxOx = fx;
  const maxOy = fy;

  if (cropSession.needsCenter) {
    cropSession.offsetX = fx + (fw - dispW) / 2;
    cropSession.offsetY = fy + (fh - dispH) / 2;
    cropSession.needsCenter = false;
  } else {
    // When zoomed out, image can be smaller than the frame — still clamp usefully
    if (dispW >= fw) {
      cropSession.offsetX = Math.min(maxOx, Math.max(minOx, cropSession.offsetX));
    } else {
      cropSession.offsetX = fx + (fw - dispW) / 2;
    }
    if (dispH >= fh) {
      cropSession.offsetY = Math.min(maxOy, Math.max(minOy, cropSession.offsetY));
    } else {
      cropSession.offsetY = fy + (fh - dispH) / 2;
    }
  }

  source.style.width = `${dispW}px`;
  source.style.height = `${dispH}px`;
  source.style.left = `${cropSession.offsetX}px`;
  source.style.top = `${cropSession.offsetY}px`;

  cropSession.frame = { x: fx, y: fy, w: fw, h: fh };
  cropSession.display = { w: dispW, h: dispH, cover };
  updateCropSizeHint();
}

function updateCropSizeHint() {
  const hint = document.getElementById("natterCropSizeHint");
  if (!hint || !cropSession?.frame || !cropSession.display) return;
  const { frame, display, naturalW, naturalH, offsetX, offsetY } = cropSession;
  const scale = naturalW / display.w;
  const cropW = Math.round(frame.w * scale);
  const cropH = Math.round(frame.h * scale);
  const outLong = Math.max(cropW, cropH);
  const outScale = outLong > MAX_IMAGE_EDGE ? MAX_IMAGE_EDGE / outLong : 1;
  const outW = Math.round(cropW * outScale);
  const outH = Math.round(cropH * outScale);
  void offsetX;
  void offsetY;
  void naturalH;
  hint.textContent = `Export ~${outW}×${outH} · under ${formatBytes(MAX_IMAGE_BYTES)}`;
}

function getCropRectInNaturalPixels() {
  const { frame, display, naturalW, naturalH, offsetX, offsetY } = cropSession;
  const scale = naturalW / display.w;
  // May extend outside the image when zoomed out — encoder letterboxes.
  return {
    x: (frame.x - offsetX) * scale,
    y: (frame.y - offsetY) * scale,
    w: frame.w * scale,
    h: frame.h * scale,
    naturalW,
    naturalH,
  };
}

async function openCropModal(file) {
  if (!file || !ALLOWED_TYPES.has(file.type)) {
    throw new Error("Use JPEG, PNG, or WebP.");
  }
  if (file.size > 25 * 1024 * 1024) {
    throw new Error("Image file is too large to load (max 25 MB source).");
  }

  const { img, url } = await loadImageElement(file);
  cropSession = {
    file,
    img,
    url,
    naturalW: img.naturalWidth,
    naturalH: img.naturalHeight,
    offsetX: 0,
    offsetY: 0,
    needsCenter: true,
    aspect: parseAspect(document.getElementById("natterCropAspect")?.value),
    frame: null,
    display: null,
  };

  const source = document.getElementById("natterCropSource");
  const modal = document.getElementById("natterCropModal");
  const zoomEl = document.getElementById("natterCropZoom");
  if (source) source.src = url;
  if (zoomEl) zoomEl.value = "1";
  if (modal) modal.hidden = false;

  requestAnimationFrame(() => {
    applyCropLayout();
  });
}

async function applyCropAndSelect() {
  if (!cropSession) return;
  const applyBtn = document.getElementById("natterCropApply");
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = "Compressing…";
  }
  try {
    const cropPx = getCropRectInNaturalPixels();
    const file = await encodeCroppedImage(cropSession.img, cropPx);
    // Keep source URL until we set preview, then close without revoking late
    const keepUrl = cropSession.url;
    cropSession.url = null;
    closeCropModal(false);
    URL.revokeObjectURL(keepUrl);

    clearSelectedImage();
    selectedFile = file;
    selectedObjectUrl = URL.createObjectURL(file);
    const preview = document.getElementById("natterImagePreview");
    const wrap = document.getElementById("natterImagePreviewWrap");
    const nameEl = document.getElementById("natterImageName");
    if (preview) preview.src = selectedObjectUrl;
    if (wrap) wrap.hidden = false;
    if (nameEl) {
      nameEl.textContent = `Cropped · ${formatBytes(file.size)}`;
    }
    setComposeHint("Image cropped and compressed — ready to post.");
  } catch (err) {
    setComposeHint(err?.message || "Could not process image.", true);
  } finally {
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.textContent = "Use image";
    }
  }
}

async function onImagePicked(file) {
  if (!file) return;
  try {
    setComposeHint("Opening crop tools…");
    await openCropModal(file);
    setComposeHint("");
  } catch (err) {
    setComposeHint(err?.message || "Could not use that image.", true);
    const input = document.getElementById("natterImage");
    if (input) input.value = "";
  }
}

function setComposeAvatar(clubShort, clubName, badgeOverride = null) {
  const badge = document.getElementById("composeBadge");
  const fallback = document.getElementById("composeFallback");
  const badgeSrc = badgeOverride || clubBadgeUrl(clubShort);

  if (badge && badgeSrc) {
    badge.alt = clubName || "";
    badge.hidden = false;
    if (fallback) fallback.hidden = true;
    badge.onerror = () => {
      badge.hidden = true;
      if (fallback) {
        fallback.hidden = false;
        fallback.textContent = (clubName || "?").slice(0, 1).toUpperCase();
      }
    };
    badge.src = badgeSrc;
  } else {
    if (badge) badge.hidden = true;
    if (fallback) {
      fallback.hidden = false;
      fallback.textContent = (clubName || "?").slice(0, 1).toUpperCase();
    }
  }
}

function natterWindowLabel(ctx) {
  const key = String(ctx?.gpsl_month || "");
  if (key === "preseason" || key === "summer_break") return ctx.month_label || key;
  return `${ctx?.month_label || "this"} GPSL month`;
}

function adminPostWindowLabel(state) {
  const key = String(state?.admin_gpsl_month || state?.context?.gpsl_month || "");
  const label = state?.admin_month_label || state?.context?.month_label || "";
  if (key === "preseason" || key === "summer_break") return label || key;
  return `${label || "this"} GPSL month`;
}

function adminCanPostNow(state) {
  return isAdmin && Boolean(state?.admin_can_compose || state?.context?.gpsl_month);
}

function renderComposeUi(state) {
  composeState = state;
  const compose = document.getElementById("natterCompose");
  const banner = document.getElementById("natterAlreadyPosted");
  const ctxEl = document.getElementById("natterContext");
  const ctx = state?.context || {};

  if (ctxEl) {
    const gapLabel = !ctx.month_label && isAdmin && state?.admin_month_label
      ? `${state.admin_month_label} GPSL · admin posts open`
      : "";
    const parts = [
      ctx.season_label || "",
      ctx.month_label
        ? ctx.gpsl_month === "preseason" || ctx.gpsl_month === "summer_break"
          ? ctx.month_label
          : `${ctx.month_label} GPSL`
        : gapLabel,
    ].filter(Boolean);
    ctxEl.textContent = parts.join(" · ") || "—";
  }

  const clubName = state?.club_name || state?.club_short_name || "Your club";
  const clubShort = state?.club_short_name || "";
  const composeClub = document.getElementById("composeClub");
  const composeMeta = document.getElementById("composeMeta");
  if (composeClub) composeClub.textContent = clubName;
  const postLimit = Number(state?.post_limit) || 1;
  const postsUsed = Number(state?.posts_used) || 0;
  if (composeMeta) {
    composeMeta.textContent = state?.can_compose
      ? postLimit > 1
        ? `Post ${postsUsed + 1} of ${postLimit} for ${natterWindowLabel(ctx)}`
        : `One post for ${natterWindowLabel(ctx)}`
      : state?.already_posted
        ? postLimit > 1
          ? `Both posts used for ${natterWindowLabel(ctx)}`
          : `Posted for ${natterWindowLabel(ctx)}`
        : "Compose window closed";
  }
  if (banner) {
    banner.textContent =
      postLimit > 1
        ? `You’ve used both of your Natters for ${natterWindowLabel(ctx)}. Browse the feed below.`
        : "You’ve already Nattered for this window — one-and-done. Browse the feed below.";
  }

  setComposeAvatar(clubShort, clubName);

  const adminCanPost = adminCanPostNow(state);
  if (adminCanPost && !state?.can_compose) postAs = postAs === "club" ? "ADMIN" : postAs;
  if (adminCanPost) ensurePostAsSelect();
  const league = postAs !== "club" ? LEAGUE_AUTHORS[postAs] : null;
  if (league) {
    if (composeClub) composeClub.textContent = league.label;
    if (composeMeta) {
      composeMeta.textContent = state?.admin_between_months
        ? `League post for ${adminPostWindowLabel(state)} — club posting opens with the next month`
        : `League post for ${adminPostWindowLabel(state)} — separate from your club's posts`;
    }
    setComposeAvatar("", league.label, league.badge);
  }

  if (compose) compose.hidden = !(state?.can_compose || adminCanPost);
  if (banner) banner.hidden = !state?.already_posted || adminCanPost;

  if (state?.can_compose || adminCanPost) {
    updateCharCount();
  }
}

function renderMonthTabs(months, activeMonth) {
  const nav = document.getElementById("natterMonthTabs");
  if (!nav) return;
  const tabs = Array.isArray(months) ? months : [];
  if (!tabs.length) {
    nav.innerHTML = "";
    return;
  }

  nav.innerHTML = tabs
    .map((m) => {
      const key = m.gpsl_month;
      const active = key === activeMonth ? " is-active" : "";
      const count = Number(m.post_count) || 0;
      return `<button type="button" class="natter-month-tab${active}" data-month="${escapeHtml(key)}">${escapeHtml(m.month_label || key)} · ${count}</button>`;
    })
    .join("");

  nav.querySelectorAll("[data-month]").forEach((btn) => {
    btn.addEventListener("click", () => {
      viewMonth = btn.getAttribute("data-month");
      void loadFeed();
    });
  });
}

function reactionDetailsList(post) {
  return Array.isArray(post?.reactions) ? post.reactions : [];
}

function ownerTooltip(owners) {
  const names = (Array.isArray(owners) ? owners : [])
    .map((o) => String(o || "").trim())
    .filter(Boolean);
  if (!names.length) return "";
  return names.join(", ");
}

function renderAttachedReactions(post) {
  const details = reactionDetailsList(post).filter(
    (r) => r?.emoji && Number(r.count) > 0
  );
  if (!details.length) return "";

  return details
    .map((r) => {
      const tip = ownerTooltip(r.owners);
      const title = tip ? `Reacted by ${tip}` : "";
      return (
        `<span class="natter-react-chip" ` +
        (title ? `title="${escapeHtml(title)}"` : "") +
        `>` +
        `<span class="natter-react-chip-emoji" aria-hidden="true">${renderReactionGlyph(r.emoji)}</span>` +
        `<span class="natter-react-chip-count">${Number(r.count)}</span>` +
        `</span>`
      );
    })
    .join("");
}

function renderReactionPicker(post, { open = false } = {}) {
  const myReactions = Array.isArray(post.my_reactions) ? post.my_reactions : [];
  const mineSet = new Set(myReactions);
  const mineCount = mineSet.size;
  const postId = Number(post.id);

  const buttons = REACTION_EMOJIS.map((emoji) => {
    const isActive = mineSet.has(emoji);
    const active = isActive ? " is-active" : "";

    let disabled = "";
    if (!canReact) {
      disabled = " disabled";
    } else if (!isActive && mineCount >= MAX_REACTIONS_PER_POST) {
      disabled = " disabled";
    }

    const title = !canReact
      ? "Club owners can react"
      : isActive
        ? `Remove your ${reactionLabel(emoji)} reaction`
        : mineCount >= MAX_REACTIONS_PER_POST
          ? `Limit reached (${MAX_REACTIONS_PER_POST}). Remove one to add another.`
          : `Add ${reactionLabel(emoji)} reaction`;

    const isWide =
      !CUSTOM_REACTIONS[emoji] && ([...emoji].length > 2 || emoji.length > 4);
    const wideClass = isWide ? " natter-react-pick--wide" : "";
    const pickClass = CUSTOM_REACTIONS[emoji] ? " natter-react-pick--custom" : "";

    return (
      `<button type="button" class="natter-react-pick${active}${wideClass}${pickClass}" ` +
      `data-post-id="${postId}" data-emoji="${escapeHtml(emoji)}" ` +
      `title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"${disabled}>` +
      renderReactionGlyph(emoji, { size: "pick" }) +
      `</button>`
    );
  }).join("");

  return `<div class="natter-react-panel"${open ? "" : " hidden"}>${buttons}</div>`;
}

function renderReactionBar(post, { pickerOpen = false } = {}) {
  const postId = Number(post.id);
  const attached = renderAttachedReactions(post);
  const plusHtml = canReact
    ? `<button type="button" class="natter-react-plus" aria-expanded="${pickerOpen ? "true" : "false"}" aria-label="Add reactions" data-post-id="${postId}">+</button>`
    : "";

  return `
    <div class="natter-react-wrap" data-post-id="${postId}">
      <div class="natter-react-row">
        ${attached ? `<div class="natter-react-attached">${attached}</div>` : ""}
        ${plusHtml}
      </div>
      ${canReact ? renderReactionPicker(post, { open: pickerOpen }) : ""}
    </div>
  `;
}

function renderFeed(posts) {
  const feed = document.getElementById("natterFeed");
  if (!feed) return;
  feedPosts = Array.isArray(posts) ? posts : [];
  if (!feedPosts.length) {
    feed.innerHTML = `<p class="natter-empty">No Natters for this month yet.</p>`;
    return;
  }

  feed.innerHTML = feedPosts
    .map((p) => {
      const club = p.club_name || p.club_short || "Club";
      const badge = postBadgeUrl(p);
      const avatar = badge
        ? `<img class="natter-avatar" src="${escapeHtml(badge)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling&&(this.nextElementSibling.hidden=false)">`
        : "";
      const fallbackLetter = escapeHtml(String(club).slice(0, 1).toUpperCase());
      const fallback = `<div class="natter-avatar-fallback"${badge ? " hidden" : ""}>${fallbackLetter}</div>`;
      const imgUrl = publicImageUrl(p.image_path);
      const img = imgUrl
        ? `<img class="natter-card-image" src="${escapeHtml(imgUrl)}" alt="" loading="lazy">`
        : "";
      const meta = [p.owner_tag, p.month_label, formatWhen(p.created_at)]
        .filter(Boolean)
        .join(" · ");
      const adminBtn = isAdmin
        ? `<span class="natter-admin-actions">
            <button type="button" class="natter-admin-edit" data-admin-edit="${Number(p.id)}" title="Edit post (admin)">Edit</button>
            <button type="button" class="natter-admin-delete" data-admin-delete="${Number(p.id)}" title="Delete post (admin)">Delete</button>
          </span>`
        : "";
      return `
        <article class="natter-card" data-post-id="${Number(p.id)}">
          <div class="natter-avatar-slot">
            ${avatar}
            ${fallback}
          </div>
          <div>
            <div class="natter-card-head">
              <span class="natter-card-club">${escapeHtml(club)}</span>
              <span class="natter-card-meta">${escapeHtml(meta)}</span>
              ${adminBtn}
            </div>
            <div class="natter-card-body">${formatNatterBody(p.body)}</div>
            ${img}
            ${renderReactionBar(p)}
          </div>
        </article>`;
    })
    .join("");
}

const ADMIN_EDIT_MAX = 1500;

function beginAdminEdit(postId) {
  const post = feedPosts.find((p) => Number(p.id) === Number(postId));
  const card = document.querySelector(`.natter-card[data-post-id="${Number(postId)}"]`);
  const body = card?.querySelector(".natter-card-body");
  if (!post || !body || body.querySelector("[data-admin-editor]")) return;
  body.innerHTML = `
    <textarea class="natter-admin-editor" data-admin-editor="${Number(postId)}" maxlength="${ADMIN_EDIT_MAX}">${escapeHtml(post.body)}</textarea>
    <div class="natter-admin-edit-actions">
      <button type="button" class="natter-admin-edit" data-admin-save="${Number(postId)}">Save</button>
      <button type="button" class="natter-admin-delete" data-admin-cancel="${Number(postId)}">Cancel</button>
    </div>`;
  body.querySelector("textarea")?.focus();
}

async function saveAdminEdit(postId) {
  const card = document.querySelector(`.natter-card[data-post-id="${Number(postId)}"]`);
  const editor = card?.querySelector("[data-admin-editor]");
  const text = String(editor?.value || "").trim();
  if (!text) {
    setComposeHint("Write something before saving.", true);
    return;
  }
  if (text.length > ADMIN_EDIT_MAX) {
    setComposeHint(`Too long — max ${ADMIN_EDIT_MAX} characters.`, true);
    return;
  }
  const saveBtn = card?.querySelector("[data-admin-save]");
  if (saveBtn) saveBtn.disabled = true;
  const { data, error } = await supabase.rpc("natter_admin_update_post", {
    p_post_id: Number(postId),
    p_body: text,
  });
  if (saveBtn) saveBtn.disabled = false;
  if (error) {
    setComposeHint(error.message || "Could not save.", true);
    return;
  }
  if (!data?.ok) {
    const reasons = {
      admin_only: "Admin only.",
      empty: "Write something before saving.",
      too_long: `Too long — max ${Number(data?.max_chars) || ADMIN_EDIT_MAX} characters.`,
      not_found: "That post is gone.",
    };
    setComposeHint(reasons[data?.reason] || "Could not save.", true);
    return;
  }
  const row = feedPosts.find((p) => Number(p.id) === Number(postId));
  if (row) row.body = data.body || text;
  renderFeed(feedPosts);
  setComposeHint("Post updated.", false);
}

async function adminDeletePost(postId) {
  if (!isAdmin || !postId) return;
  if (!confirm(`Delete this Natter post (#${postId})? The club can post again for that month.`)) {
    return;
  }
  const { data, error } = await supabase.rpc("natter_admin_delete_post", {
    p_post_id: Number(postId),
  });
  if (error) {
    setComposeHint(error.message || "Could not delete.", true);
    return;
  }
  if (!data?.ok) {
    setComposeHint(data?.reason === "admin_only" ? "Admin only." : "Could not delete.", true);
    return;
  }
  feedPosts = feedPosts.filter((p) => Number(p.id) !== Number(postId));
  renderFeed(feedPosts);
  setComposeHint("Post deleted.", false);
}

async function toggleReaction(postId, emoji) {
  if (!canReact || !postId || !emoji) return;
  const { data, error } = await supabase.rpc("natter_react", {
    p_post_id: Number(postId),
    p_emoji: emoji,
  });
  if (error) {
    setComposeHint(error.message || "Could not react.", true);
    return;
  }
  if (!data?.ok) {
    const reasons = {
      no_club: "Only club owners can react.",
      bad_emoji: "That reaction isn’t available.",
      not_found: "Post not found.",
      not_authenticated: "Sign in to react.",
      limit_reached: `You can react with up to ${MAX_REACTIONS_PER_POST} emojis per post.`,
    };
    setComposeHint(reasons[data?.reason] || "Could not react.", true);
    return;
  }

  const idx = feedPosts.findIndex((p) => Number(p.id) === Number(postId));
  if (idx >= 0) {
    const wrap = document.querySelector(
      `.natter-card[data-post-id="${Number(postId)}"] .natter-react-wrap`
    );
    const pickerOpen =
      wrap?.querySelector(".natter-react-panel")?.hidden === false;

    feedPosts[idx] = {
      ...feedPosts[idx],
      my_reactions: Array.isArray(data.my_reactions) ? data.my_reactions : [],
      reactions: data.reactions || [],
    };

    if (wrap) {
      wrap.outerHTML = renderReactionBar(feedPosts[idx], { pickerOpen });
    }
  }
}

async function loadComposeState() {
  const { data, error } = await supabase.rpc("natter_get_compose_state");
  if (error) {
    const msg = String(error.message || "");
    if (msg.includes("natter_get_compose_state") || msg.includes("function")) {
      showPageError("Run supabase/sql/patches/natter_platform.sql in Supabase.");
    } else {
      showPageError(msg || "Could not load Natter compose state.");
    }
    return null;
  }
  if (!data?.ok) {
    showPageError("Could not load Natter.");
    return null;
  }
  showPageError("");
  renderComposeUi(data);
  viewSeasonId = data.context?.season_id ?? null;
  if (!viewMonth && data.context?.gpsl_month) {
    viewMonth = data.context.gpsl_month;
  }
  return data;
}

async function loadMonths() {
  const { data, error } = await supabase.rpc("natter_list_months", {
    p_season_id: viewSeasonId || null,
  });
  if (error || !data?.ok) return [];
  let months = Array.isArray(data.months) ? data.months : [];

  const ctxMonth = composeState?.context?.gpsl_month;
  const ctxLabel = composeState?.context?.month_label;
  if (ctxMonth && !months.some((m) => m.gpsl_month === ctxMonth)) {
    months = [
      {
        gpsl_month: ctxMonth,
        month_label: ctxLabel || ctxMonth,
        post_count: 0,
      },
      ...months,
    ];
  }

  if (!viewMonth && months[0]?.gpsl_month) {
    viewMonth = months[0].gpsl_month;
  } else if (!viewMonth && ctxMonth) {
    viewMonth = ctxMonth;
  }
  renderMonthTabs(months, viewMonth);
  return months;
}

async function loadFeed() {
  const feed = document.getElementById("natterFeed");
  if (feed) feed.innerHTML = `<p class="natter-empty">Loading Natter…</p>`;

  const { data, error } = await supabase.rpc("natter_list_posts", {
    p_season_id: viewSeasonId || null,
    p_gpsl_month: viewMonth || null,
    p_limit: 100,
  });

  if (error) {
    if (feed) {
      feed.innerHTML = `<p class="natter-empty">Could not load posts.</p>`;
    }
    return;
  }

  canReact = data?.can_react === true;
  if (Array.isArray(data?.reaction_emojis) && data.reaction_emojis.length) {
    // Keep local constant in sync if server returns a custom set
    REACTION_EMOJIS.splice(0, REACTION_EMOJIS.length, ...data.reaction_emojis);
  }

  document.querySelectorAll("#natterMonthTabs [data-month]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.getAttribute("data-month") === viewMonth);
  });

  renderFeed(data?.posts || []);
}

async function uploadImage(clubShort) {
  if (!selectedFile || !clubShort) return null;
  const ext = selectedFile.type === "image/png" ? "png" : "jpg";
  const path = `${clubShort}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from("natter-media")
    .upload(path, selectedFile, {
      cacheControl: "3600",
      upsert: false,
      contentType: selectedFile.type,
    });
  if (error) {
    throw new Error(error.message || "Image upload failed.");
  }
  return path;
}

async function submitPost() {
  const input = document.getElementById("natterBody");
  const btn = document.getElementById("natterPostBtn");
  const asLeague = isAdmin && postAs !== "club";
  if (!input || !(composeState?.can_compose || asLeague)) return;

  const body = String(input.value || "").trim();
  if (!body) {
    setComposeHint("Write something before posting.", true);
    return;
  }
  if (body.length > composeCharLimit()) {
    setComposeHint(`Too long — max ${composeCharLimit()} characters.`, true);
    return;
  }

  if (btn) btn.disabled = true;
  setComposeHint("Posting…");

  try {
    let imagePath = null;
    if (selectedFile) {
      if (!composeState?.club_short_name) {
        throw new Error("Images need a club folder — remove the image or post from an account with a club.");
      }
      imagePath = await uploadImage(composeState.club_short_name);
    }

    const { data, error } = asLeague
      ? await supabase.rpc("natter_admin_create_league_post", {
          p_author_kind: postAs,
          p_body: body,
          p_image_path: imagePath,
        })
      : await supabase.rpc("natter_create_post", {
          p_body: body,
          p_image_path: imagePath,
        });

    if (error) {
      throw new Error(error.message || "Post failed.");
    }
    if (!data?.ok) {
      const reasons = {
        already_posted:
          (Number(data?.post_limit) || 1) > 1
            ? `You’ve used both posts for ${natterWindowLabel(composeState?.context)}.`
            : `You’ve already posted for ${natterWindowLabel(composeState?.context)}.`,
        window_closed: "Compose window is closed.",
        empty: "Write something before posting.",
        too_long: `Too long — max ${Number(data?.max_chars) || composeCharLimit()} characters.`,
        invalid_image_path: "Image path was rejected.",
        no_club: "No club found for your account.",
        admin_only: "Only the GPSL admin can post as the league.",
        bad_author: "Pick who to post as.",
        no_active_month: "No active Natter window right now.",
      };
      throw new Error(reasons[data?.reason] || "Could not post.");
    }

    input.value = "";
    clearSelectedImage();
    setComposeHint(
      asLeague
        ? `Posted as ${LEAGUE_AUTHORS[postAs]?.label || postAs}.`
        : "Posted — appears in next month’s GPSL Sport Club news."
    );
    if (data?.gpsl_month) viewMonth = data.gpsl_month;
    await loadComposeState();
    await loadMonths();
    await loadFeed();
  } catch (err) {
    setComposeHint(err?.message || "Could not post.", true);
    syncPostButton();
  }
}

function wireCropUi() {
  const viewport = document.getElementById("natterCropViewport");
  const zoomEl = document.getElementById("natterCropZoom");
  const aspectEl = document.getElementById("natterCropAspect");
  const cancelBtn = document.getElementById("natterCropCancel");
  const applyBtn = document.getElementById("natterCropApply");

  zoomEl?.addEventListener("input", () => {
    if (!cropSession) return;
    applyCropLayout();
  });

  aspectEl?.addEventListener("change", () => {
    if (!cropSession) return;
    cropSession.aspect = parseAspect(aspectEl.value);
    cropSession.needsCenter = true;
    applyCropLayout();
  });

  cancelBtn?.addEventListener("click", () => closeCropModal(true));
  applyBtn?.addEventListener("click", () => void applyCropAndSelect());

  const onPointerDown = (e) => {
    if (!cropSession || e.button != null && e.button !== 0) return;
    e.preventDefault();
    cropDrag = {
      startX: e.clientX,
      startY: e.clientY,
      origX: cropSession.offsetX,
      origY: cropSession.offsetY,
    };
    viewport?.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e) => {
    if (!cropDrag || !cropSession) return;
    cropSession.offsetX = cropDrag.origX + (e.clientX - cropDrag.startX);
    cropSession.offsetY = cropDrag.origY + (e.clientY - cropDrag.startY);
    applyCropLayout();
  };

  const onPointerUp = () => {
    cropDrag = null;
  };

  viewport?.addEventListener("pointerdown", onPointerDown);
  viewport?.addEventListener("pointermove", onPointerMove);
  viewport?.addEventListener("pointerup", onPointerUp);
  viewport?.addEventListener("pointercancel", onPointerUp);

  window.addEventListener("resize", () => {
    if (cropSession && !document.getElementById("natterCropModal")?.hidden) {
      applyCropLayout();
    }
  });
}

let insertRange = { start: 0, end: 0 };
let badgeClubs = null;

function rememberSelection() {
  const input = document.getElementById("natterBody");
  if (!input) return;
  insertRange = {
    start: input.selectionStart ?? input.value.length,
    end: input.selectionEnd ?? input.value.length,
  };
}

function insertAtRemembered(text) {
  const input = document.getElementById("natterBody");
  if (!input || !text) return;
  const limit = composeCharLimit();
  const value = input.value;
  const start = Math.min(insertRange.start, value.length);
  const end = Math.min(Math.max(insertRange.end, start), value.length);
  const next = value.slice(0, start) + text + value.slice(end);
  if (next.length > limit) {
    setComposeHint(`Too long — max ${limit} characters.`, true);
    return;
  }
  input.value = next;
  const cursor = start + text.length;
  insertRange = { start: cursor, end: cursor };
  input.focus();
  input.setSelectionRange(cursor, cursor);
  updateCharCount();
}

function wrapSelection(before, after) {
  closeInsertPanels();
  const input = document.getElementById("natterBody");
  if (!input) return;
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? 0;
  const value = input.value;
  const selected = value.slice(start, end);
  const insert = before + selected + after;
  const next = value.slice(0, start) + insert + value.slice(end);
  const limit = composeCharLimit();
  if (next.length > limit) {
    setComposeHint(`Too long — max ${limit} characters.`, true);
    return;
  }
  input.value = next;
  const cursor = selected ? start + insert.length : start + before.length;
  input.focus();
  input.setSelectionRange(cursor, selected ? cursor : cursor);
  if (!selected) input.setSelectionRange(start + before.length, start + before.length);
  updateCharCount();
}

function applyBullets() {
  closeInsertPanels();
  const input = document.getElementById("natterBody");
  if (!input) return;
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? 0;
  const value = input.value;
  const selected = value.slice(start, end);
  const source = selected || "Point";
  const prefixed = source
    .split("\n")
    .map((line) => (line.startsWith("- ") ? line : `- ${line}`))
    .join("\n");
  const next = value.slice(0, start) + prefixed + value.slice(end);
  const limit = composeCharLimit();
  if (next.length > limit) {
    setComposeHint(`Too long — max ${limit} characters.`, true);
    return;
  }
  input.value = next;
  const selStart = selected ? start : start + 2;
  const selEnd = start + prefixed.length;
  input.focus();
  input.setSelectionRange(selStart, selEnd);
  updateCharCount();
}

function applyHeader() {
  closeInsertPanels();
  const input = document.getElementById("natterBody");
  if (!input) return;
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? 0;
  const value = input.value;
  const selected = value.slice(start, end);
  const source = selected || "Header";
  const prefixed = source
    .split("\n")
    .map((line) => (line.startsWith("# ") ? line : `# ${line}`))
    .join("\n");
  const next = value.slice(0, start) + prefixed + value.slice(end);
  const limit = composeCharLimit();
  if (next.length > limit) {
    setComposeHint(`Too long — max ${limit} characters.`, true);
    return;
  }
  input.value = next;
  const selStart = selected ? start : start + 2;
  const selEnd = selected ? start + prefixed.length : start + prefixed.length;
  input.focus();
  input.setSelectionRange(selStart, selEnd);
  updateCharCount();
}

function closeInsertPanels() {
  const emoji = document.getElementById("natterEmojiPanel");
  const badges = document.getElementById("natterBadgePanel");
  if (emoji) emoji.hidden = true;
  if (badges) badges.hidden = true;
  document.getElementById("natterEmojiBtn")?.setAttribute("aria-expanded", "false");
  document.getElementById("natterBadgeBtn")?.setAttribute("aria-expanded", "false");
  document.getElementById("natterEmojiBtn")?.classList.remove("is-open");
  document.getElementById("natterBadgeBtn")?.classList.remove("is-open");
}

function fillEmojiPanel() {
  const panel = document.getElementById("natterEmojiPanel");
  if (!panel || panel.childElementCount) return;
  panel.innerHTML = REACTION_EMOJIS.map((emoji) => {
    const custom = CUSTOM_REACTIONS[emoji];
    const wide = !custom && ([...emoji].length > 2 || emoji.length > 4);
    return (
      `<button type="button" class="natter-insert-pick${wide ? " natter-insert-pick--wide" : ""}" ` +
      `data-insert-emoji="${escapeHtml(emoji)}" title="${escapeHtml(reactionLabel(emoji))}">` +
      renderReactionGlyph(emoji, { size: "pick" }) +
      `</button>`
    );
  }).join("");
}

function badgeToken(short) {
  return `:badge:${short}:`;
}

function renderBadgeGrid(filter) {
  const grid = document.getElementById("natterBadgeGrid");
  if (!grid) return;
  const q = String(filter || "").trim().toLowerCase();
  const rows = (badgeClubs || []).filter((c) => {
    if (!q) return true;
    return (
      c.short.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q)
    );
  });
  const buttons = rows
    .map(
      (c) =>
        `<button type="button" class="natter-insert-pick" data-insert-badge="${escapeHtml(c.short)}" title="${escapeHtml(c.name)} (${escapeHtml(c.short)})">` +
        `<img src="${escapeHtml(siteAsset(`images/club_badges/${c.short}.png`))}" alt="${escapeHtml(c.short)}" width="22" height="22" loading="lazy">` +
        `</button>`
    )
    .join("");
  grid.innerHTML = buttons
    ? buttons
    : `<p class="natter-badge-empty">${q ? "No club matches" : "No badges loaded"}</p>`;
}

async function ensureBadgeClubs() {
  if (badgeClubs) return;
  const { data, error } = await supabase
    .from("Clubs")
    .select("ShortName, Club")
    .order("Club");
  if (error) {
    setComposeHint(error.message || "Could not load club badges.", true);
    badgeClubs = [];
    return;
  }
  badgeClubs = (data || [])
    .map((row) => ({
      short: String(row.ShortName || "").trim(),
      name: String(row.Club || row.ShortName || "").trim(),
    }))
    .filter((c) => /^[A-Za-z0-9]{2,5}$/.test(c.short) && c.short.toUpperCase() !== "FOREIGN" && c.short.toUpperCase() !== "REV");
}

function wireCompose() {
  const input = document.getElementById("natterBody");
  const file = document.getElementById("natterImage");
  const clearBtn = document.getElementById("natterClearImage");
  const recropBtn = document.getElementById("natterRecropImage");
  const postBtn = document.getElementById("natterPostBtn");
  const feed = document.getElementById("natterFeed");

  input?.addEventListener("input", updateCharCount);
  file?.addEventListener("change", () => {
    void onImagePicked(file.files?.[0] || null);
  });
  clearBtn?.addEventListener("click", () => clearSelectedImage());
  recropBtn?.addEventListener("click", () => {
    document.getElementById("natterImage")?.click();
  });
  postBtn?.addEventListener("click", () => void submitPost());

  document.querySelectorAll("[data-fmt]").forEach((btn) => {
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", () => {
      const kind = btn.getAttribute("data-fmt");
      if (kind === "bold") wrapSelection("**", "**");
      else if (kind === "italic") wrapSelection("*", "*");
      else if (kind === "underline") wrapSelection("__", "__");
      else if (kind === "header") applyHeader();
      else if (kind === "bullet") applyBullets();
    });
  });

  const emojiBtn = document.getElementById("natterEmojiBtn");
  const badgeBtn = document.getElementById("natterBadgeBtn");
  emojiBtn?.addEventListener("mousedown", (e) => {
    e.preventDefault();
    rememberSelection();
  });
  badgeBtn?.addEventListener("mousedown", (e) => {
    e.preventDefault();
    rememberSelection();
  });
  emojiBtn?.addEventListener("click", () => {
    const wasOpen = emojiBtn.classList.contains("is-open");
    closeInsertPanels();
    if (wasOpen) return;
    fillEmojiPanel();
    const panel = document.getElementById("natterEmojiPanel");
    if (!panel) return;
    panel.hidden = false;
    emojiBtn.setAttribute("aria-expanded", "true");
    emojiBtn.classList.add("is-open");
  });
  badgeBtn?.addEventListener("click", () => {
    const wasOpen = badgeBtn.classList.contains("is-open");
    closeInsertPanels();
    if (wasOpen) return;
    const panel = document.getElementById("natterBadgePanel");
    if (!panel) return;
    panel.hidden = false;
    badgeBtn.setAttribute("aria-expanded", "true");
    badgeBtn.classList.add("is-open");
    void ensureBadgeClubs().then(() => {
      renderBadgeGrid(document.getElementById("natterBadgeFilter")?.value || "");
      document.getElementById("natterBadgeFilter")?.focus();
    });
  });
  document.getElementById("natterEmojiPanel")?.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-insert-emoji]");
    if (!btn) return;
    const emoji = btn.getAttribute("data-insert-emoji") || "";
    const custom = CUSTOM_REACTIONS[emoji];
    insertAtRemembered(custom ? `:${emoji}:` : emoji);
  });
  document.getElementById("natterBadgePanel")?.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-insert-badge]");
    if (!btn) return;
    insertAtRemembered(badgeToken(btn.getAttribute("data-insert-badge") || ""));
  });
  const badgeFilter = document.getElementById("natterBadgeFilter");
  badgeFilter?.addEventListener("input", () => {
    const q = badgeFilter.value;
    if (!badgeClubs) {
      void ensureBadgeClubs().then(() => renderBadgeGrid(q));
      return;
    }
    renderBadgeGrid(q);
  });
  badgeFilter?.addEventListener("keydown", (e) => e.stopPropagation());
  badgeFilter?.addEventListener("click", (e) => e.stopPropagation());

  feed?.addEventListener("click", (e) => {
    const del = e.target.closest?.("[data-admin-delete]");
    if (del) {
      e.stopPropagation();
      void adminDeletePost(Number(del.getAttribute("data-admin-delete")));
      return;
    }

    const edit = e.target.closest?.("[data-admin-edit]");
    if (edit) {
      e.stopPropagation();
      beginAdminEdit(Number(edit.getAttribute("data-admin-edit")));
      return;
    }

    const save = e.target.closest?.("[data-admin-save]");
    if (save) {
      e.stopPropagation();
      void saveAdminEdit(Number(save.getAttribute("data-admin-save")));
      return;
    }

    const cancel = e.target.closest?.("[data-admin-cancel]");
    if (cancel) {
      e.stopPropagation();
      renderFeed(feedPosts);
      return;
    }

    const plus = e.target.closest?.(".natter-react-plus");
    if (plus) {
      e.stopPropagation();
      const wrap = plus.closest(".natter-react-wrap");
      const panel = wrap?.querySelector(".natter-react-panel");
      if (!panel) return;

      const willOpen = panel.hidden === true;
      document.querySelectorAll(".natter-react-panel").forEach((p) => {
        p.hidden = true;
      });
      document.querySelectorAll(".natter-react-plus").forEach((btn) => {
        btn.setAttribute("aria-expanded", "false");
      });

      if (willOpen) {
        panel.hidden = false;
        plus.setAttribute("aria-expanded", "true");
      }
      return;
    }

    const btn = e.target.closest?.(".natter-react-pick");
    if (!btn || btn.disabled) return;
    e.stopPropagation();
    void toggleReaction(
      btn.getAttribute("data-post-id"),
      btn.getAttribute("data-emoji")
    );
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest?.(".natter-insert-wrap")) closeInsertPanels();
    if (e.target.closest?.(".natter-react-wrap")) return;
    document.querySelectorAll(".natter-react-panel").forEach((p) => {
      p.hidden = true;
    });
    document.querySelectorAll(".natter-react-plus").forEach((btn) => {
      btn.setAttribute("aria-expanded", "false");
    });
  });

  wireCropUi();
}

async function markNatterSeen() {
  try {
    await supabase.rpc("natter_mark_seen");
    await refreshNatterNavBadge();
  } catch (err) {
    console.warn("natter_mark_seen:", err);
  }
}

async function boot() {
  await initGlobal();
  const user = await getAuthUserFast();
  if (!user) {
    showPageError("Sign in to use Natter.");
    return;
  }
  isAdmin = isGpslAdminUser(user);

  wireCompose();
  const state = await loadComposeState();
  if (!state) return;
  await loadMonths();
  await loadFeed();
  await markNatterSeen();
}

boot().catch((err) => {
  console.error(err);
  showPageError(err?.message || "Natter failed to load.");
});
