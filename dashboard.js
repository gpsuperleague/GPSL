// ===============================
// DASHBOARD.JS — Customizable owner tiles (grouped sections)
// ===============================

import {
  supabase,
  initGlobal,
  isGpslAdminUser,
  wireDraftCountdownUI,
  isEmailHidden,
  setEmailHidden,
  loadClubWire,
} from "./global.js?v=20261204-champions-league";
import { loadClubsMap, fullClubName } from "./clubs_lookup.js";
import { fetchActiveSpecialAuction } from "./special_auction.js";
import { getDashboardPanel, getDashboardTileUrl } from "./dashboard_registry.js?v=20261111-discipline";
import {
  loadOwnerDashboardLayout,
  saveOwnerDashboardLayout,
  createDashboardSection,
  DEFAULT_SECTION_TITLE,
  resolvePanelLabel,
  defaultPanelLabel,
  PANEL_LABEL_MAX_LEN,
} from "./dashboard_layout.js?v=20261111-discipline";
import { refreshAllDashboardPins } from "./dashboard_pin.js?v=20261111-discipline";
import {
  applyClubDashboardTheme,
  loadClubDashboardTheme,
} from "./club_theme_common.js?v=20261026-theme-vars";
import { startDashboardMatchday } from "./dashboard_matchday.js?v=20261207-matchday-exp";
import { renderSupportBanner } from "./support_banner.js";
import { startMatchdayChecklist } from "./matchday_checklist.js?v=20261207-xp-checklist-step";
import { startOwnerReadyChecklist } from "./owner_ready_checklist.js?v=20261113-admin-view";
import { mountChatDock } from "./chat_dock.js?v=20261208-group-mentions";
import {
  leagueBadgeSrc,
  leagueTierForDivision,
  loadActiveSeasonRegistrations,
  divisionSlugForClub,
} from "./competition.js";
import {
  resolveAdminClubContext,
  mountAdminClubPicker,
} from "./staff_club_preview.js?v=20261113-admin-view";
import { setOwnerPreviewClub } from "./admin_owner_preview.js?v=20261113-admin-view";

let ownerId = null;
let isAdmin = false;

async function refreshDashboardSupporterPill() {
  const pill = document.getElementById("dashboardSupporterPill");
  const banner = document.getElementById("supportBanner");
  let active = false;
  try {
    const { data, error } = await supabase.rpc("owner_registry_get_self");
    if (!error) {
      active =
        data?.supporter_active === true ||
        data?.can_set_profile_image === true ||
        data?.is_supporter === true;
    }
  } catch (err) {
    console.warn("dashboard supporter pill:", err);
  }
  if (pill) pill.hidden = !active;
  renderSupportBanner(banner, { supporter: active });
}
let layoutSections = [];
let panelLabels = {};
let editMode = false;
let layoutSaveTimer = null;
let dashboardCtx = null;

/** Survives dragend-before-drop on some browsers. */
let activeTileDrag = null;
let activeSectionDrag = null;
let focusSectionId = null;

async function setDashboardLeagueBadge(clubShort) {
  const el = document.getElementById("leagueBadgeHeader");
  if (!el || !clubShort) return;
  try {
    const regs = await loadActiveSeasonRegistrations(supabase);
    const div = divisionSlugForClub(regs, clubShort);
    const src = leagueBadgeSrc(div);
    if (!src) {
      el.hidden = true;
      el.removeAttribute("src");
      return;
    }
    const tier = leagueTierForDivision(div);
    el.src = src;
    el.alt = tier === "superleague" ? "Super League" : "Championship";
    el.title = el.alt;
    el.hidden = false;
  } catch (e) {
    console.warn("setDashboardLeagueBadge", e);
    el.hidden = true;
  }
}

const DRAG_SCROLL_EDGE = 80;
const DRAG_SCROLL_MAX_SPEED = 22;
let dragScrollSpeed = 0;
let dragScrollFrame = null;
let dragAutoScrollBound = false;

function bindDragAutoScroll() {
  if (dragAutoScrollBound) return;
  dragAutoScrollBound = true;
  document.addEventListener("dragover", handleDragAutoScroll);
}

function handleDragAutoScroll(e) {
  if (!activeTileDrag && !activeSectionDrag) {
    stopDragAutoScroll();
    return;
  }

  const y = e.clientY;
  const vh = window.innerHeight;
  let speed = 0;

  if (y < DRAG_SCROLL_EDGE) {
    speed = -DRAG_SCROLL_MAX_SPEED * (1 - Math.max(0, y) / DRAG_SCROLL_EDGE);
  } else if (y > vh - DRAG_SCROLL_EDGE) {
    speed = DRAG_SCROLL_MAX_SPEED * (1 - Math.max(0, vh - y) / DRAG_SCROLL_EDGE);
  }

  dragScrollSpeed = speed;
  if (speed && !dragScrollFrame) {
    dragScrollFrame = requestAnimationFrame(runDragAutoScroll);
  } else if (!speed) {
    stopDragAutoScroll();
  }
}

function runDragAutoScroll() {
  if (!dragScrollSpeed || (!activeTileDrag && !activeSectionDrag)) {
    stopDragAutoScroll();
    return;
  }
  window.scrollBy(0, dragScrollSpeed);
  dragScrollFrame = requestAnimationFrame(runDragAutoScroll);
}

function stopDragAutoScroll() {
  dragScrollSpeed = 0;
  if (dragScrollFrame) {
    cancelAnimationFrame(dragScrollFrame);
    dragScrollFrame = null;
  }
}

const DRAG_TILE = "gpsl-tile";
const DRAG_SECTION = "gpsl-section";

function encodeDrag(kind, data) {
  if (kind === DRAG_SECTION) {
    return `${DRAG_SECTION}:${data.sectionId}`;
  }
  return `${kind}:${JSON.stringify(data)}`;
}

function decodeDrag(raw) {
  if (!raw || typeof raw !== "string") return null;
  if (raw.startsWith(`${DRAG_TILE}:`)) {
    try {
      const payload = JSON.parse(raw.slice(DRAG_TILE.length + 1));
      if (payload?.panelId && payload?.fromSectionId) return { kind: DRAG_TILE, payload };
    } catch (_) {
      /* fall through */
    }
  }
  if (raw.startsWith(`${DRAG_SECTION}:`)) {
    const sectionId = raw.slice(DRAG_SECTION.length + 1);
    if (sectionId) return { kind: DRAG_SECTION, payload: { sectionId } };
  }
  return null;
}

function readDragFromEvent(e) {
  const raw = e.dataTransfer?.getData("text/plain");
  const decoded = decodeDrag(raw);
  if (decoded) return decoded;
  if (activeTileDrag) return { kind: DRAG_TILE, payload: activeTileDrag };
  if (activeSectionDrag) return { kind: DRAG_SECTION, payload: activeSectionDrag };
  return null;
}

function isTileDrag(e) {
  if (activeSectionDrag) return false;
  if (activeTileDrag) return true;
  const raw = e.dataTransfer?.getData?.("text/plain");
  if (raw?.startsWith(`${DRAG_TILE}:`)) return true;
  return false;
}

function isSectionDrag(e) {
  if (activeTileDrag) return false;
  if (activeSectionDrag) return true;
  const raw = e.dataTransfer?.getData?.("text/plain");
  return !!raw?.startsWith(`${DRAG_SECTION}:`);
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    await initGlobal();
  } catch (err) {
    console.error("initGlobal failed:", err);
    wireDraftCountdownUI();
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    window.location = "login.html";
    return;
  }

  ownerId = user.id;
  isAdmin = isGpslAdminUser(user);
  if (isAdmin && !document.getElementById("dashboardAdminPinNote")) {
    const toolbar = document.querySelector(".dashboard-toolbar");
    if (toolbar) {
      const note = document.createElement("p");
      note.id = "dashboardAdminPinNote";
      note.className = "dashboard-admin-pin-note";
      note.textContent =
        "Admin menu: use + beside a link to pin it here. Those tiles stay on your dashboard only.";
      toolbar.insertAdjacentElement("afterend", note);
    }
  }
  const ownerTag = await loadOwnerTag();
  const emailEl = document.getElementById("userEmail");
  if (emailEl) emailEl.textContent = user.email;
  wireHideEmailToggle();
  void refreshDashboardSupporterPill();
  loadClubWire()
    .then((cw) => cw.mountClubWireCard(document.getElementById("clubWire")))
    .catch((err) => console.warn("Club Wire card skipped:", err));

  const preview = await resolveAdminClubContext(user, "gpsl_admin_dashboard_club");
  await mountAdminClubPicker(preview, {
    sessionKey: "gpsl_admin_dashboard_club",
    label: "Preview club dashboard: ",
    hint: "Admin only. This is the dashboard that club sees. Clicks are not saved.",
  });
  if (preview.adminPreview && preview.shortName) setOwnerPreviewClub(preview.shortName);

  const clubQuery = supabase.from("Clubs").select("*");
  const { data: club, error } = preview.shortName
    ? await clubQuery.eq("ShortName", preview.shortName).maybeSingle()
    : await clubQuery.eq("owner_id", user.id).maybeSingle();

  if (error) console.error("Club lookup failed:", error);

  const { data: settings } = await supabase
    .from("global_settings_public")
    .select("draft_auction_enabled")
    .eq("id", 1)
    .maybeSingle();

  const draftEnabled = settings?.draft_auction_enabled === true;
  const specialAuction = await fetchActiveSpecialAuction(supabase);
  dashboardCtx = { draftEnabled, specialAuction };

  await initDashboardGrid(user.id, dashboardCtx);
  wireDashboardToolbar();
  bindDragAutoScroll();

  // Season board status is admin-facing; keep it off the owner dashboard.
  const seasonSection = document.getElementById("ownerSeasonStatusSection");
  if (seasonSection) seasonSection.hidden = true;

  if (!club) {
    document.getElementById("dashboardTitle").textContent = "GPSL Dashboard";
    showNoClubBanner(user.email, ownerTag);
    return;
  }

  try {
    await loadClubsMap();
  } catch (err) {
    console.warn("loadClubsMap failed:", err);
  }

  const shortName = club.ShortName;
  const fullName = fullClubName(shortName) || club.Club || shortName;

  document.getElementById("dashboardTitle").textContent = `${fullName} Dashboard`;
  document.getElementById("clubBadgeHeader").src =
    `images/club_badges/${shortName}.png`;
  await setDashboardLeagueBadge(shortName);

  try {
    const theme = await loadClubDashboardTheme(supabase, shortName);
    applyClubDashboardTheme(theme, { pageKey: "dashboard" });
  } catch (err) {
    console.warn("Dashboard theme:", err);
  }

  renderHandpickDashboardBanner(club);

  startDashboardMatchday(shortName);
  startMatchdayChecklist(shortName);
  startOwnerReadyChecklist();

  // Desktop header dock: friendlies / league / cup kick-off chatter (room: arrange).
  const arrangeHost = document.getElementById("dashboardArrangeChat");
  if (arrangeHost && window.matchMedia("(min-width: 1100px)").matches) {
    arrangeHost.hidden = false;
    mountChatDock(arrangeHost, {
      sheet: false,
      room: "arrange",
      title: "Arrange matches",
      leagueLink: true,
    });
  }
});

function renderHandpickDashboardBanner(club) {
  const el = document.getElementById("handpickDashBanner");
  if (!el) return;
  if (!club?.handpick_intake) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const short = String(club.ShortName || "").toUpperCase();
  const clubName = fullClubName(short) || club.Club || short;
  el.hidden = false;
  el.innerHTML = `
    <h2>Handpick your squad</h2>
    <p>
      <b>${escapeDashHtml(clubName)}</b> is in mid-season handpick.
      Build a wishlist in GPDB / MGDB, review limits on Handpick Squad, then submit for admin approval.
      This banner and the Handpick menu disappear once your squad is approved.
    </p>
    <div class="hp-dash-actions">
      <a class="button" href="handpick_squad.html?club=${encodeURIComponent(short)}">Open Handpick Squad</a>
      <a class="button secondary" href="GPDB.html">Tag players in GPDB</a>
      <a class="button secondary" href="MGDB.html?club=${encodeURIComponent(short)}">Tag manager in MGDB</a>
    </div>`;
}

function escapeDashHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function refreshDashboardCtx() {
  const { data: settings } = await supabase
    .from("global_settings_public")
    .select("draft_auction_enabled")
    .eq("id", 1)
    .maybeSingle();
  const draftEnabled = settings?.draft_auction_enabled === true;
  const specialAuction = await fetchActiveSpecialAuction(supabase);
  dashboardCtx = { draftEnabled, specialAuction };
  return dashboardCtx;
}

async function initDashboardGrid(uid, ctx) {
  try {
    const layout = await loadOwnerDashboardLayout(supabase, uid);
    layoutSections = layout.sections;
    panelLabels = layout.panelLabels;
    hideLayoutWarn();
  } catch (err) {
    console.error("Load dashboard layout:", err);
    showLayoutWarn(
      "Custom layout unavailable — run supabase/sql/owner_dashboard_layout.sql, owner_dashboard_sections.sql, and owner_dashboard_panel_labels.sql. Showing defaults."
    );
    const { cloneDefaultSections } = await import("./dashboard_layout.js");
    layoutSections = cloneDefaultSections();
    panelLabels = {};
  }

  renderDashboardTiles(ctx);
}

function showLayoutWarn(msg) {
  const hint = document.getElementById("dashboardLayoutWarn");
  if (hint) {
    hint.hidden = false;
    hint.textContent = msg;
  }
}

function hideLayoutWarn() {
  const hint = document.getElementById("dashboardLayoutWarn");
  if (hint) hint.hidden = true;
}

function filterVisiblePanelIds(ids, ctx) {
  return ids.filter((id) => {
    const panel = getDashboardPanel(id);
    if (!panel) return false;
    if (panel.adminOnly && !isAdmin) return false;
    if (panel.requiresDraft && !ctx.draftEnabled) return false;
    if (panel.when === "special_auction" && !ctx.specialAuction) return false;
    return true;
  });
}

function visibleSections(ctx) {
  return layoutSections
    .map((sec) => ({
      ...sec,
      panelIds: filterVisiblePanelIds(sec.panelIds, ctx),
    }))
    .filter((sec) => editMode || sec.panelIds.length > 0);
}

function createTileElement(id, ctx) {
  const panel = getDashboardPanel(id);
  if (!panel) return null;

  const tile = document.createElement("div");
  tile.className = "tile dashboard-tile";
  tile.dataset.panelId = id;
  const tileArt = getDashboardTileUrl(panel);
  if (tileArt) {
    tile.dataset.tileImage = "1";
    tile.style.setProperty("--tile-art", `url("${tileArt}")`);
  }

  const displayLabel = resolvePanelLabel(id, panel, panelLabels, ctx);

  if (!editMode) {
    const label = document.createElement("span");
    label.className = "dashboard-tile-label";
    label.textContent = displayLabel;
    tile.appendChild(label);
    tile.addEventListener("click", () => {
      window.location.href = panel.href;
    });
  } else {
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.className = "dashboard-tile-label-input";
    labelInput.value = displayLabel;
    labelInput.maxLength = PANEL_LABEL_MAX_LEN;
    labelInput.placeholder = defaultPanelLabel(panel, { specialAuctionTitle: ctx.specialAuction?.title });
    labelInput.title = "Rename tile — only you see this";
    labelInput.setAttribute("aria-label", `Rename ${panel.label}`);
    if (panelLabels[id]) labelInput.classList.add("is-custom");
    labelInput.addEventListener("mousedown", (e) => e.stopPropagation());
    labelInput.addEventListener("click", (e) => e.stopPropagation());
    labelInput.addEventListener("change", () => updatePanelLabel(id, panel, labelInput.value, ctx));
    labelInput.addEventListener("blur", () => updatePanelLabel(id, panel, labelInput.value, ctx));
    labelInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") labelInput.blur();
    });
    tile.appendChild(labelInput);

    const grip = document.createElement("span");
    grip.className = "dashboard-tile-grip";
    grip.textContent = "⋮⋮";
    grip.title = "Drag to move or drop on another tile to create a group";
    grip.setAttribute("aria-hidden", "true");
    grip.draggable = true;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "dashboard-tile-remove";
    remove.setAttribute("aria-label", `Remove ${panel.label} from dashboard`);
    remove.textContent = "×";
    remove.addEventListener("click", (e) => {
      e.stopPropagation();
      removePanelFromLayout(id, ctx);
    });

    tile.prepend(grip);
    tile.appendChild(remove);
    wireTileGripDrag(grip, tile, id, ctx);
  }

  return tile;
}

function renderDashboardTiles(ctx) {
  const grid = document.getElementById("dashboardGrid");
  const empty = document.getElementById("dashboardEmpty");
  const addSectionBtn = document.getElementById("dashboardAddSectionBtn");
  if (!grid) return;

  const sections = visibleSections(ctx);
  const totalTiles = sections.reduce((n, sec) => n + sec.panelIds.length, 0);

  grid.innerHTML = "";
  grid.classList.toggle("dashboard-edit-mode", editMode);
  if (addSectionBtn) addSectionBtn.hidden = !editMode;

  if (!totalTiles && !editMode) {
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;

  if (editMode && !sections.length) {
    layoutSections = [createDashboardSection()];
    return renderDashboardTiles(ctx);
  }

  for (const sec of sections) {
    const sectionEl = document.createElement("section");
    sectionEl.className = "dashboard-section";
    sectionEl.dataset.sectionId = sec.id;

    const head = document.createElement("div");
    head.className = "dashboard-section-head";

    if (editMode) {
      const grip = document.createElement("span");
      grip.className = "dashboard-section-grip";
      grip.textContent = "⋮⋮";
      grip.title = "Drag to reorder group";
      grip.setAttribute("aria-hidden", "true");
      grip.draggable = true;
      head.appendChild(grip);

      const titleInput = document.createElement("input");
      titleInput.type = "text";
      titleInput.className = "dashboard-section-title-input";
      titleInput.value = sec.title || DEFAULT_SECTION_TITLE;
      titleInput.maxLength = 48;
      titleInput.placeholder = "Group name";
      titleInput.setAttribute("aria-label", "Group name");
      titleInput.addEventListener("change", () => {
        updateSectionTitle(sec.id, titleInput.value);
      });
      titleInput.addEventListener("blur", () => {
        updateSectionTitle(sec.id, titleInput.value);
      });
      if (focusSectionId === sec.id) {
        window.requestAnimationFrame(() => {
          titleInput.focus();
          titleInput.select();
          focusSectionId = null;
        });
      }
      head.appendChild(titleInput);

      const dropLabel = document.createElement("span");
      dropLabel.className = "dashboard-section-head-drop-label";
      dropLabel.textContent = "Drop tiles here";
      head.appendChild(dropLabel);

      if (layoutSections.length > 1) {
        const removeSec = document.createElement("button");
        removeSec.type = "button";
        removeSec.className = "dashboard-section-remove";
        removeSec.setAttribute("aria-label", `Remove group ${sec.title}`);
        removeSec.textContent = "×";
        removeSec.title = "Remove group (tiles move to group above)";
        removeSec.addEventListener("click", (e) => {
          e.stopPropagation();
          removeSection(sec.id, ctx);
        });
        head.appendChild(removeSec);
      }
    } else {
      const title = document.createElement("h2");
      title.className = "dashboard-section-title";
      title.textContent = sec.title || DEFAULT_SECTION_TITLE;
      head.appendChild(title);
    }

    const sectionGrid = document.createElement("div");
    sectionGrid.className = "tile-grid dashboard-section-grid";
    sectionGrid.dataset.sectionId = sec.id;

    let sectionGrip = null;

    for (const id of sec.panelIds) {
      const tile = createTileElement(id, ctx);
      if (!tile) continue;
      sectionGrid.appendChild(tile);
    }

    if (editMode) {
      sectionGrip = head.querySelector(".dashboard-section-grip");
    }

    sectionEl.appendChild(head);
    sectionEl.appendChild(sectionGrid);

    if (editMode && sectionGrip) {
      wireSectionGripDrag(sectionGrip, sec.id, sectionEl, ctx);
      wireSectionHeadTileDrop(head, sec.id, ctx);
      wireSectionGridDrop(sectionGrid, sec.id, ctx);
    }

    grid.appendChild(sectionEl);
  }
}

function findSectionIndex(sectionId) {
  return layoutSections.findIndex((s) => s.id === sectionId);
}

function removePanelFromAllSections(panelId) {
  return layoutSections.map((sec) => ({
    ...sec,
    panelIds: sec.panelIds.filter((id) => id !== panelId),
  }));
}

function movePanelToSection(panelId, fromSectionId, toSectionId) {
  const fromIdx = findSectionIndex(fromSectionId);
  const toIdx = findSectionIndex(toSectionId);
  if (fromIdx < 0 || toIdx < 0) return;

  let next = layoutSections.map((sec) => ({
    ...sec,
    panelIds: [...sec.panelIds],
  }));

  const fromIds = next[fromIdx].panelIds;
  const pos = fromIds.indexOf(panelId);
  if (pos < 0) return;
  fromIds.splice(pos, 1);

  const toIds = next[toIdx].panelIds;
  if (!toIds.includes(panelId)) toIds.push(panelId);

  layoutSections = next;
}

/** Android-style: drop tile A onto tile B → new named group with both. */
function createFolderFromTiles(draggedPanelId, targetPanelId, targetSectionId) {
  if (!draggedPanelId || !targetPanelId || draggedPanelId === targetPanelId) return;

  const targetIdx = findSectionIndex(targetSectionId);
  if (targetIdx < 0) return;

  let next = removePanelFromAllSections(draggedPanelId);
  next = next.map((sec) => ({
    ...sec,
    panelIds: sec.panelIds.filter((id) => id !== targetPanelId),
  }));

  const folder = createDashboardSection("New group", [targetPanelId, draggedPanelId]);
  next.splice(targetIdx, 0, folder);
  focusSectionId = folder.id;

  if (editMode) {
    layoutSections = next;
  } else {
    layoutSections = next.filter((sec) => sec.panelIds.length > 0);
  }
}

function reorderSection(fromSectionId, toSectionId) {
  const from = findSectionIndex(fromSectionId);
  const to = findSectionIndex(toSectionId);
  if (from < 0 || to < 0 || from === to) return;

  const next = [...layoutSections];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  layoutSections = next;
}

async function applyLayoutChange(ctx) {
  renderDashboardTiles(ctx);
  await commitLayoutSave();
}

function wireTileGripDrag(grip, tile, panelId, ctx) {
  grip.addEventListener("dragstart", (e) => {
    const sectionId = tile.closest(".dashboard-section-grid")?.dataset.sectionId;
    if (!sectionId) return;

    activeTileDrag = { panelId, fromSectionId: sectionId };
    activeSectionDrag = null;
    tile.classList.add("dashboard-tile-dragging");
    document.body.classList.add("dashboard-tile-dragging");
    bindDragAutoScroll();
    e.dataTransfer.setData(
      "text/plain",
      encodeDrag(DRAG_TILE, { panelId, fromSectionId: sectionId })
    );
    e.dataTransfer.effectAllowed = "move";
    e.stopPropagation();
  });

  grip.addEventListener("dragend", () => {
    tile.classList.remove("dashboard-tile-dragging");
    document.body.classList.remove("dashboard-tile-dragging");
    stopDragAutoScroll();
    window.setTimeout(() => {
      activeTileDrag = null;
    }, 0);
    clearDropHighlights();
  });

  tile.addEventListener("dragover", (e) => {
    if (!isTileDrag(e)) return;
    const drag = readDragFromEvent(e);
    if (!drag || drag.kind !== DRAG_TILE) return;
    if (drag.payload.panelId === panelId) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    tile.classList.add("dashboard-tile-folder-target");
  });

  tile.addEventListener("dragleave", (e) => {
    if (tile.contains(e.relatedTarget)) return;
    tile.classList.remove("dashboard-tile-folder-target");
  });

  tile.addEventListener("drop", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    tile.classList.remove("dashboard-tile-folder-target");

    const drag = readDragFromEvent(e);
    if (!drag || drag.kind !== DRAG_TILE) return;
    const { panelId: fromPanelId, fromSectionId } = drag.payload;
    const toSectionId = tile.closest(".dashboard-section-grid")?.dataset.sectionId;
    if (!toSectionId || fromPanelId === panelId) return;

    createFolderFromTiles(fromPanelId, panelId, toSectionId);
    await applyLayoutChange(ctx);
  });
}

function wireSectionHeadTileDrop(head, sectionId, ctx) {
  const onDragOver = (e) => {
    if (!isTileDrag(e)) return;
    if (e.target.closest(".dashboard-section-remove")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    head.classList.add("dashboard-section-head-tile-drop");
  };

  const onDragLeave = (e) => {
    if (head.contains(e.relatedTarget)) return;
    head.classList.remove("dashboard-section-head-tile-drop");
  };

  const onDrop = async (e) => {
    if (!isTileDrag(e)) return;
    if (e.target.closest(".dashboard-section-remove")) return;
    e.preventDefault();
    e.stopPropagation();
    head.classList.remove("dashboard-section-head-tile-drop");

    const drag = readDragFromEvent(e);
    if (!drag || drag.kind !== DRAG_TILE) return;
    const { panelId, fromSectionId } = drag.payload;
    if (!panelId || !fromSectionId || fromSectionId === sectionId) return;

    movePanelToSection(panelId, fromSectionId, sectionId);
    await applyLayoutChange(ctx);
  };

  // Capture so drops work over the title field and grip (whole header bar).
  head.addEventListener("dragover", onDragOver, true);
  head.addEventListener("dragleave", onDragLeave, true);
  head.addEventListener("drop", onDrop, true);
}

function wireSectionGridDrop(sectionGrid, sectionId, ctx) {
  sectionGrid.addEventListener("dragover", (e) => {
    if (e.target.closest(".dashboard-tile")) return;
    if (!isTileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    sectionGrid.classList.add("dashboard-section-grid-drop-target");
  });

  sectionGrid.addEventListener("dragleave", (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    sectionGrid.classList.remove("dashboard-section-grid-drop-target");
  });

  sectionGrid.addEventListener("drop", async (e) => {
    if (e.target.closest(".dashboard-tile")) return;
    e.preventDefault();
    e.stopPropagation();
    sectionGrid.classList.remove("dashboard-section-grid-drop-target");

    const drag = readDragFromEvent(e);
    if (!drag || drag.kind !== DRAG_TILE) return;
    const { panelId, fromSectionId } = drag.payload;
    if (!panelId || !fromSectionId) return;

    movePanelToSection(panelId, fromSectionId, sectionId);
    await applyLayoutChange(ctx);
  });
}

function wireSectionGripDrag(grip, sectionId, sectionEl, ctx) {
  grip.addEventListener("dragstart", (e) => {
    activeSectionDrag = { sectionId };
    activeTileDrag = null;
    sectionEl.classList.add("dashboard-section-dragging");
    bindDragAutoScroll();
    e.dataTransfer.setData("text/plain", encodeDrag(DRAG_SECTION, { sectionId }));
    e.dataTransfer.effectAllowed = "move";
    e.stopPropagation();
  });

  grip.addEventListener("dragend", () => {
    sectionEl.classList.remove("dashboard-section-dragging");
    stopDragAutoScroll();
    window.setTimeout(() => {
      activeSectionDrag = null;
    }, 0);
    clearDropHighlights();
  });

  sectionEl.addEventListener("dragover", (e) => {
    if (!isSectionDrag(e) || isTileDrag(e)) return;
    const drag = readDragFromEvent(e);
    if (!drag || drag.kind !== DRAG_SECTION) return;
    if (drag.payload.sectionId === sectionId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    sectionEl.classList.add("dashboard-section-drop-target");
  });

  sectionEl.addEventListener("dragleave", (e) => {
    if (sectionEl.contains(e.relatedTarget)) return;
    sectionEl.classList.remove("dashboard-section-drop-target");
  });

  sectionEl.addEventListener("drop", async (e) => {
    if (!isSectionDrag(e) || isTileDrag(e)) return;
    const drag = readDragFromEvent(e);
    if (!drag || drag.kind !== DRAG_SECTION) return;
    const fromId = drag.payload.sectionId;
    if (!fromId || fromId === sectionId) return;

    e.preventDefault();
    e.stopPropagation();
    sectionEl.classList.remove("dashboard-section-drop-target");

    reorderSection(fromId, sectionId);
    await applyLayoutChange(ctx);
  });
}

function clearDropHighlights() {
  document.querySelectorAll(".dashboard-tile-folder-target").forEach((el) => {
    el.classList.remove("dashboard-tile-folder-target");
  });
  document.querySelectorAll(".dashboard-section-drop-target").forEach((el) => {
    el.classList.remove("dashboard-section-drop-target");
  });
  document.querySelectorAll(".dashboard-section-grid-drop-target").forEach((el) => {
    el.classList.remove("dashboard-section-grid-drop-target");
  });
  document.querySelectorAll(".dashboard-section-head-tile-drop").forEach((el) => {
    el.classList.remove("dashboard-section-head-tile-drop");
  });
}

function removePanelFromLayout(panelId, ctx) {
  layoutSections = removePanelFromAllSections(panelId);
  const nextLabels = { ...panelLabels };
  delete nextLabels[panelId];
  panelLabels = nextLabels;
  applyLayoutChange(ctx);
  refreshAllDashboardPins();
}

function updatePanelLabel(panelId, panel, raw, ctx) {
  const trimmed = (raw || "").trim().slice(0, PANEL_LABEL_MAX_LEN);
  const fallback = defaultPanelLabel(panel, { specialAuctionTitle: ctx.specialAuction?.title });
  const next = { ...panelLabels };

  if (!trimmed || trimmed === fallback) {
    delete next[panelId];
  } else {
    next[panelId] = trimmed;
  }

  panelLabels = next;
  scheduleLayoutSave();
}

function updateSectionTitle(sectionId, title) {
  const trimmed = (title || "").trim().slice(0, 48) || DEFAULT_SECTION_TITLE;
  layoutSections = layoutSections.map((sec) =>
    sec.id === sectionId ? { ...sec, title: trimmed } : sec
  );
  scheduleLayoutSave();
}

function addSection(ctx) {
  layoutSections = [...layoutSections, createDashboardSection("New group")];
  applyLayoutChange(ctx);
}

function removeSection(sectionId, ctx) {
  if (layoutSections.length <= 1) return;
  const idx = findSectionIndex(sectionId);
  if (idx < 0) return;

  const removed = layoutSections[idx];
  const target = layoutSections[Math.max(0, idx - 1)];
  const mergedIds = [...target.panelIds];
  for (const id of removed.panelIds) {
    if (!mergedIds.includes(id)) mergedIds.push(id);
  }

  layoutSections = layoutSections
    .filter((sec) => sec.id !== sectionId)
    .map((sec) => (sec.id === target.id ? { ...sec, panelIds: mergedIds } : sec));

  applyLayoutChange(ctx);
}

async function commitLayoutSave() {
  if (!ownerId) return;
  clearTimeout(layoutSaveTimer);
  try {
    const saved = await saveOwnerDashboardLayout(
      supabase,
      ownerId,
      layoutSections,
      panelLabels
    );
    layoutSections = saved.sections;
    panelLabels = saved.panelLabels;
    hideLayoutWarn();
  } catch (err) {
    console.error("Save dashboard layout:", err);
    const msg = String(err?.message || err);
    showLayoutWarn(
      msg.includes("panel_labels")
        ? "Could not save tile names — run supabase/sql/patches/owner_dashboard_panel_labels.sql in Supabase."
        : msg.includes("sections")
          ? "Could not save groups — run supabase/sql/patches/owner_dashboard_sections.sql in Supabase."
          : `Could not save dashboard layout: ${msg}`
    );
  }
}

function scheduleLayoutSave() {
  clearTimeout(layoutSaveTimer);
  layoutSaveTimer = setTimeout(commitLayoutSave, 400);
}

function wireDashboardToolbar() {
  const btn = document.getElementById("dashboardEditBtn");
  const hint = document.getElementById("dashboardEditHint");
  const addSectionBtn = document.getElementById("dashboardAddSectionBtn");
  if (!btn) return;

  if (addSectionBtn) {
    addSectionBtn.addEventListener("click", async () => {
      const ctx = await refreshDashboardCtx();
      addSection(ctx);
    });
  }

  btn.addEventListener("click", async () => {
    if (editMode) {
      await commitLayoutSave();
    }
    editMode = !editMode;
    btn.textContent = editMode ? "Done arranging" : "Arrange tiles";
    btn.setAttribute("aria-pressed", editMode ? "true" : "false");
    if (hint) hint.hidden = !editMode;

    const ctx = await refreshDashboardCtx();
    renderDashboardTiles(ctx);
  });
}


async function loadOwnerTag() {
  try {
    const { data, error } = await supabase.rpc("owner_registry_get_self");
    if (error) return "";
    return String(data?.owner_tag || "").trim();
  } catch {
    return "";
  }
}

function escapeBannerText(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function wireHideEmailToggle() {
  const row = document.getElementById("userEmailRow");
  if (!row || document.getElementById("hideEmailToggle")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "hideEmailToggle";
  btn.className = "hide-email-toggle";
  const sync = () => {
    const hidden = isEmailHidden();
    btn.textContent = hidden ? "Show email" : "Hide email";
    btn.title = hidden
      ? "Email is hidden on every page (for recording videos). Click to show it again."
      : "Hide your email on every page (e.g. while recording videos)";
  };
  btn.addEventListener("click", () => {
    setEmailHidden(!isEmailHidden());
    sync();
  });
  sync();
  row.insertBefore(btn, document.getElementById("userEmail")?.nextSibling || null);
}

function showNoClubBanner(email, ownerTag = "") {
  let banner = document.getElementById("noClubBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "noClubBanner";
    banner.style.cssText =
      "background:#331a1a;border:1px solid #933;color:#fcc;" +
      "padding:14px 16px;border-radius:8px;margin-bottom:20px;font-size:14px;line-height:1.5;";
    const toolbar = document.querySelector(".dashboard-toolbar");
    const grid = document.getElementById("dashboardGrid");
    const anchor = toolbar || grid;
    if (anchor?.parentNode) {
      anchor.parentNode.insertBefore(banner, anchor);
    } else {
      document.querySelector(".page-container")?.prepend(banner);
    }
  }
  const tagPrompt = ownerTag
    ? ""
    : `<div style="color:#aaa;font-size:12px;margin-top:6px;">Set your Discord name on the <a href="awaiting_club.html" style="color:var(--gpsl-accent, #ff9900);">club auction page</a>.</div>`;
  const adminNote = isAdmin
    ? `<div style="color:#9f9;font-size:12px;margin-top:6px;">Admin: use the nav to preview any page while you wait.</div>`
    : "";
  banner.innerHTML = `
    <b>No club linked yet</b> — clubs are assigned through the
    <a href="awaiting_club.html" style="color:var(--gpsl-accent, #ff9900);">club auction</a>.
    ${tagPrompt}${adminNote}
  `;
  const badge = document.getElementById("clubBadgeHeader");
  if (badge) badge.style.visibility = "hidden";
}
