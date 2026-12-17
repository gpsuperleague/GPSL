import { initAdminPage, primeAdminPageChrome, setStatus, supabase } from "./admin_common.js";
import {
  supporterMarkHtml,
  holidayStatusMarkHtml,
  loadOwnerHolidayStatusMap,
  ownerHolidayStatusForClub,
} from "./owner_badge.js?v=20261123-holiday-mark";

primeAdminPageChrome();

let clubAuctionStartingBalance = 650000000;

function formatBudgetLabel(n) {
  const v = Math.round(Number(n) || 0);
  if (v >= 1_000_000) return `₿${(v / 1_000_000).toLocaleString("en-GB")}m`;
  return `₿${v.toLocaleString("en-GB")}`;
}

/** Clubless member opening cash cell (650m + friendlies gate). */
function wlOpeningBudgetCell(row, { hasClub = false } = {}) {
  if (hasClub) {
    return `<td class="num" data-friendlies-gate="0"><span class="muted">—</span></td>`;
  }
  const gate = Number(row.pending_friendlies_gate);
  const openingRaw =
    row.opening_balance != null
      ? Number(row.opening_balance)
      : Number(row.pending_starting_balance);
  const opening = Number.isFinite(openingRaw) && openingRaw > 0
    ? openingRaw
    : clubAuctionStartingBalance + (Number.isFinite(gate) ? Math.max(gate, 0) : 0);
  const gateN = Number.isFinite(gate) ? Math.max(gate, 0) : 0;
  const tip =
    gateN > 0
      ? `Opening on claim: ${formatBudgetLabel(opening)} = ${formatBudgetLabel(clubAuctionStartingBalance)} default + ${formatBudgetLabel(gateN)} member friendlies`
      : `Opening on claim: ${formatBudgetLabel(opening)} (default starting budget; no member friendlies yet)`;
  const mark =
    gateN > 0
      ? `<span class="tag" style="margin-left:4px;border-color:#3a6;color:#9d9;" title="${escapeWl(tip)}">+F</span>`
      : "";
  return `<td class="num" data-friendlies-gate="${gateN}" title="${escapeWl(tip)}">${escapeWl(formatBudgetLabel(opening))}${mark}</td>`;
}

async function loadClubAuctionConfig() {
  const { data } = await supabase.rpc("club_auction_get_config");
  if (data?.starting_balance > 0) {
    clubAuctionStartingBalance = Math.round(Number(data.starting_balance));
  }
}

export async function bootOwnerAdminPage() {
  const needsAuctionConfig = !!document.getElementById("clubAuctionRegisterBtn");
  const needsOwnerList =
    !!document.getElementById("updateOwnerSelect") ||
    !!document.getElementById("tagOwnerSelect") ||
    !!document.getElementById("archiveOwnerSelect") ||
    !!document.getElementById("unarchiveOwnerSelect");
  const needsWaitingList = !!document.getElementById("wlAdminTableWrap");
  const needsClubOwnerRemove = !!document.getElementById("clubOwnersTableWrap");

  if (needsAuctionConfig) await loadClubAuctionConfig();
  if (needsOwnerList) await loadOwnerList();

  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };

  bind("addOwnerBtn", addOwner);
  bind("changeOwnerBtn", changeOwnerClub);
  bind("clubAuctionRegisterBtn", registerForClubAuction);
  bind("linkOwnerBtn", linkOwner);
  bind("breakOwnerBtn", () => removeFromClub({ addToWaitingList: false }));
  bind("breakOwnerWaitingBtn", () => removeFromClub({ addToWaitingList: true }));
  bind("archiveOwnerBtn", archiveOwner);
  bind("unarchiveOwnerBtn", unarchiveOwner);
  bind("updateEmailBtn", updateEmail);
  bind("setOwnerTagBtn", setOwnerTag);
  bind("setPasswordBtn", setOwnerPassword);
  bind("resetPasswordBtn", resetPassword);
  bind("refreshClubOwnersBtn", loadClubOwnersRemoveList);
  bind("removeAllWaitingBtn", () => bulkRemoveClubOwners({ addToWaitingList: true }));
  bind("removeAllOnlyBtn", () => bulkRemoveClubOwners({ addToWaitingList: false }));

  document.getElementById("tagOwnerSelect")?.addEventListener("change", syncOwnerTagInputFromSelect);
  document.getElementById("tagOwnerFilter")?.addEventListener("input", () => filterTagOwnerSelect());
  document.getElementById("tagOwnerMode")?.addEventListener("change", () => filterTagOwnerSelect());
  document.getElementById("clubOwnerFilter")?.addEventListener("input", () =>
    renderClubOwnersRemoveList(window.__clubOwnersRemoveCache || [])
  );
  document.getElementById("archiveOwnerFilter")?.addEventListener("input", (e) => {
    filterArchiveOwnerSelect(e.target.value);
  });
  document.getElementById("unarchiveOwnerFilter")?.addEventListener("input", (e) => {
    filterUnarchiveOwnerSelect(e.target.value);
  });

  document.getElementById("wlRefreshBtn")?.addEventListener("click", loadWaitingListAdmin);
  document.getElementById("wlRecordUnplayedBtn")?.addEventListener("click", recordUnplayedSnapshots);
  document.getElementById("wlRefreshCountryBtn")?.addEventListener("click", refreshOwnerCountries);
  document.getElementById("wlRestoreOrderBtn")?.addEventListener("click", restoreWaitingListOrder);
  document.getElementById("wlPickVisible")?.addEventListener("change", (e) => {
    const on = !!e.target.checked;
    document.querySelectorAll("#wlAdminTableWrap tr[data-owner-id], #wlArchivedTableWrap tr[data-owner-id], #wlVisitorsTableWrap tr[data-discord-id]").forEach((tr) => {
      if (tr.classList.contains("wl-filter-hide")) return;
      const box = tr.querySelector(".wl-row-pick");
      if (box) box.checked = on;
    });
  });
  document.getElementById("wlBulkS1Go")?.addEventListener("click", applyTickedSeason1Status);
  document.getElementById("wlBoardFilter")?.addEventListener("input", (e) => {
    filterSeasonOwnerBoard(e.target.value);
  });
  document.getElementById("wlClearColFilters")?.addEventListener("click", clearWlColumnFilters);
  document.getElementById("wlPaidYear")?.addEventListener("change", (e) => {
    supporterPayYear = Number(e.target.value) || null;
    loadWaitingListAdmin();
  });
  document.getElementById("wlPaidClose")?.addEventListener("click", closeSupporterPaidModal);
  document.getElementById("wlPaidClearAllBtn")?.addEventListener("click", clearSupporterPaidYearForAll);
  document.getElementById("wlPaidClearYear")?.addEventListener("click", clearSupporterPaidYearForOwner);
  document.getElementById("wlPaidMarkYear")?.addEventListener("click", markSupporterFullYearPaid);
  document.getElementById("wlRenewalSave")?.addEventListener("click", saveSupporterRenewalDue);
  document.getElementById("wlRenewalPlusMonth")?.addEventListener("click", () => bumpSupporterRenewal(1));
  document.getElementById("wlRenewalPlusYear")?.addEventListener("click", () => bumpSupporterRenewal(12));
  document.getElementById("wlRenewalClear")?.addEventListener("click", clearSupporterRenewalDue);
  document.getElementById("wlPaidModal")?.addEventListener("click", (e) => {
    if (e.target?.id === "wlPaidModal") closeSupporterPaidModal();
  });
  document.getElementById("wlPaidGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest?.("button[data-month]");
    if (btn) toggleSupporterPaidMonth(Number(btn.dataset.month), btn);
  });
  document.getElementById("wlAssignClubCancel")?.addEventListener("click", closeAssignClubModal);
  document.getElementById("wlAssignClubConfirm")?.addEventListener("click", confirmAssignClubModal);
  document.getElementById("wlAssignClubModal")?.addEventListener("click", (e) => {
    if (e.target?.id === "wlAssignClubModal") closeAssignClubModal();
  });

  if (needsWaitingList) await loadWaitingListAdmin();
  if (
    location.hash === "#owner-last-login" ||
    location.hash === "#season-owner-board"
  ) {
    document.getElementById("season-owner-board")?.scrollIntoView({ behavior: "smooth" });
  }
  if (needsClubOwnerRemove) await loadClubOwnersRemoveList();
}

document.addEventListener("DOMContentLoaded", async () => {
  if (window.__gpslStaffHub) return;
  if (!(await initAdminPage({ allowMod: true }))) return;
  await bootOwnerAdminPage();
});

async function loadOwnerList() {
  const dropdown = document.getElementById("updateOwnerSelect");
  const tagDropdown = document.getElementById("tagOwnerSelect");
  const archiveDropdown = document.getElementById("archiveOwnerSelect");
  const unarchiveDropdown = document.getElementById("unarchiveOwnerSelect");

  const owners = await fetchAdminOwnerRows();
  if (!owners.length) {
    const errHtml = `<option value="">Error loading owners</option>`;
    if (dropdown) dropdown.innerHTML = errHtml;
    if (tagDropdown) tagDropdown.innerHTML = errHtml;
    if (archiveDropdown) archiveDropdown.innerHTML = errHtml;
    if (unarchiveDropdown) unarchiveDropdown.innerHTML = errHtml;
    return;
  }

  if (dropdown) dropdown.innerHTML = "";
  if (archiveDropdown) {
    archiveDropdown.innerHTML = `<option value="">Select owner…</option>`;
  }
  if (unarchiveDropdown) {
    unarchiveDropdown.innerHTML = `<option value="">Select archived owner…</option>`;
  }

  const archiveOptions = [];
  const unarchiveOptions = [];
  const tagOptions = [];

  const statusLabel = (row) => {
    if (row.clubShortName) return row.clubShortName;
    if (row.registryStatus === "archived") {
      return `ARCHIVED (${row.lastClubShortName || "?"})`;
    }
    if (row.registryStatus === "on_break") {
      return `ON BREAK (${row.lastClubShortName || "?"})`;
    }
    if (row.registryStatus === "member") return "WAITING LIST";
    if (row.registryStatus === "on_absence") return "ABSENCE";
    if (row.registryStatus === "awaiting_club_auction") return "CLUB AUCTION";
    return "NO CLUB";
  };

  const formatTagOptionLabel = (shortName, email, tag, issue) => {
    if (issue?.kind === "missing") return `${shortName} — no tag — ${email}`;
    if (issue) return `${shortName} — ${tag || "?"} (${issue.label}) — ${email}`;
    if (tag) return `${shortName} — ${tag} — ${email}`;
    return `${shortName} — no tag — ${email}`;
  };

  owners.forEach((row) => {
    const shortName = statusLabel(row);
    // Raw registry tag only — resolve_tag falls back to email local-part and looks "set"
    const currentTag = String(row.ownerTagRaw ?? row.ownerTag ?? "").trim();
    const issue = classifyOwnerTagIssue(row);
    const option = document.createElement("option");
    option.value = row.id;
    option.textContent = `${shortName} — ${row.email}`;
    dropdown?.appendChild(option);

    const entry = {
      email: row.email,
      ownerId: row.id,
      label: formatTagOptionLabel(shortName, row.email, currentTag, issue),
      tag: currentTag,
      shortName,
      issueKind: issue?.kind || null,
      issueLabel: issue?.label || null,
      needsTag: !!issue,
      displayFallback: String(row.ownerTagResolved || "").trim(),
    };

    if (tagDropdown) tagOptions.push(entry);

    if (archiveDropdown && row.registryStatus !== "archived") {
      archiveOptions.push(entry);
    }
    if (unarchiveDropdown && row.registryStatus === "archived") {
      unarchiveOptions.push(entry);
    }
  });

  if (tagDropdown) {
    // Needs-attention first (missing / wrong), then club/email
    tagOptions.sort((a, b) => {
      if (a.needsTag !== b.needsTag) return a.needsTag ? -1 : 1;
      const ak = (a.shortName || a.email || "").toLowerCase();
      const bk = (b.shortName || b.email || "").toLowerCase();
      return ak.localeCompare(bk) || String(a.email).localeCompare(String(b.email));
    });
    window.__tagOwnerOptionsCache = tagOptions;
    filterTagOwnerSelect();
  }

  if (archiveDropdown) {
    window.__archiveOwnerOptionsCache = archiveOptions;
    filterArchiveOwnerSelect(document.getElementById("archiveOwnerFilter")?.value || "");
  }
  if (unarchiveDropdown) {
    window.__unarchiveOwnerOptionsCache = unarchiveOptions;
    filterUnarchiveOwnerSelect(document.getElementById("unarchiveOwnerFilter")?.value || "");
  }

  await syncOwnerTagInputFromSelect();
}

/** Placeholders / email-shaped / email-local / club-code / registry≠Clubs.owner */
function classifyOwnerTagIssue(row) {
  const raw = String(row.ownerTagRaw ?? "").trim();
  const emailLocal = String(row.email || "")
    .split("@")[0]
    .trim();
  const clubOwner = String(row.clubOwnerText || "").trim();
  const clubShort = String(row.clubShortName || "").trim();

  if (!raw) {
    return { kind: "missing", label: "no tag" };
  }

  const lower = raw.toLowerCase();
  const placeholders = new Set([
    "new owner",
    "@new owner",
    "—",
    "-",
    "–",
    "n/a",
    "na",
    "none",
    "tbd",
    "unknown",
    "owner",
    "discord",
    "@username",
  ]);
  if (placeholders.has(lower)) {
    return { kind: "placeholder", label: "placeholder" };
  }
  if (raw.includes("@") && /@.+\./.test(raw)) {
    return { kind: "email", label: "looks like email" };
  }
  if (emailLocal && lower === emailLocal.toLowerCase()) {
    return { kind: "email_local", label: "email username" };
  }
  if (clubShort && lower === clubShort.toLowerCase()) {
    return { kind: "club_code", label: "club code" };
  }
  if (
    clubOwner &&
    clubOwner.toLowerCase() !== lower &&
    clubOwner.toLowerCase() !== clubShort.toLowerCase()
  ) {
    return { kind: "mismatch", label: `club has ${clubOwner}` };
  }
  return null;
}

function filterTagOwnerSelect() {
  const dropdown = document.getElementById("tagOwnerSelect");
  if (!dropdown) return;

  const cache = window.__tagOwnerOptionsCache || [];
  const q = String(document.getElementById("tagOwnerFilter")?.value || "")
    .trim()
    .toLowerCase();
  const mode = document.getElementById("tagOwnerMode")?.value || "needs";
  const prev = dropdown.value;

  let rows = mode === "all" ? cache : cache.filter((r) => r.needsTag);
  if (q) {
    rows = rows.filter((row) => {
      const hay = [row.label, row.tag, row.email, row.shortName, row.issueLabel]
        .map((x) => String(x || "").toLowerCase())
        .join(" ");
      return hay.includes(q);
    });
  }

  dropdown.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  const scope =
    mode === "all" ? "owners" : "needing a tag";
  placeholder.textContent = rows.length
    ? q
      ? `Select owner… (${rows.length} match${rows.length === 1 ? "" : "es"})`
      : `Select owner… (${rows.length} ${scope})`
    : mode === "all"
      ? "No matching owners"
      : "No owners needing a tag — switch to All";
  dropdown.appendChild(placeholder);

  for (const row of rows) {
    const opt = document.createElement("option");
    opt.value = row.email;
    opt.dataset.ownerId = row.ownerId;
    if (row.tag) opt.dataset.currentTag = row.tag;
    if (row.issueKind) opt.dataset.issueKind = row.issueKind;
    if (row.displayFallback) opt.dataset.displayFallback = row.displayFallback;
    opt.textContent = row.label;
    dropdown.appendChild(opt);
  }

  if (prev && rows.some((r) => r.email === prev)) {
    dropdown.value = prev;
  }

  syncOwnerTagInputFromSelect();
}

function filterOwnerSelectDropdown(dropdownId, cacheKey, filterText, emptyLabel) {
  const dropdown = document.getElementById(dropdownId);
  if (!dropdown) return;

  const cache = window[cacheKey] || [];
  const q = String(filterText || "")
    .trim()
    .toLowerCase();
  const prev = dropdown.value;

  const matches = !q
    ? cache
    : cache.filter((row) => {
        const hay = [row.label, row.tag, row.email, row.shortName]
          .map((x) => String(x || "").toLowerCase())
          .join(" ");
        return hay.includes(q);
      });

  dropdown.innerHTML = "";
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = matches.length
    ? q
      ? `${emptyLabel} (${matches.length} match${matches.length === 1 ? "" : "es"})`
      : emptyLabel
    : "No matching owners";
  dropdown.appendChild(placeholder);

  for (const row of matches) {
    const opt = document.createElement("option");
    opt.value = row.email;
    opt.dataset.ownerId = row.ownerId;
    opt.textContent = row.label;
    dropdown.appendChild(opt);
  }

  if (prev && matches.some((r) => r.email === prev)) {
    dropdown.value = prev;
  }
}

function filterArchiveOwnerSelect(filterText) {
  filterOwnerSelectDropdown(
    "archiveOwnerSelect",
    "__archiveOwnerOptionsCache",
    filterText,
    "Select owner…"
  );
}

function filterUnarchiveOwnerSelect(filterText) {
  filterOwnerSelectDropdown(
    "unarchiveOwnerSelect",
    "__unarchiveOwnerOptionsCache",
    filterText,
    "Select archived owner…"
  );
}

async function fetchAdminOwnerRows() {
  const { data: rpcOwners, error: rpcError } = await supabase.rpc("admin_owner_list");
  const byId = new Map();

  if (!rpcError && rpcOwners?.length) {
    for (const row of rpcOwners) {
      const raw =
        row.registry_owner_tag != null
          ? String(row.registry_owner_tag || "").trim()
          : "";
      byId.set(row.owner_id, {
        id: row.owner_id,
        email: row.email,
        clubShortName: row.club_short_name || null,
        lastClubShortName: row.club_short_name || null,
        // owner_tag from RPC is resolve_tag (email local-part fallback) — display only
        ownerTagResolved: row.owner_tag || "",
        ownerTag: raw,
        ownerTagRaw: raw,
        clubOwnerText: String(row.club_owner_text || "").trim(),
        registryStatus: row.registry_status || null,
      });
    }
  }

  const { data: registry } = await supabase
    .from("gpsl_owner_registry")
    .select("owner_id, status, last_club_short_name, owner_tag");
  const { data: clubs } = await supabase.from("Clubs").select("ShortName, owner_id, owner");

  const { data: ownerData } = await supabase.functions.invoke("list-owners");
  if (ownerData?.users?.length) {
    for (const u of ownerData.users) {
      if (byId.has(u.id)) continue;
      const club = clubs?.find((c) => c.owner_id === u.id);
      const reg = registry?.find((r) => r.owner_id === u.id);
      const raw = String(reg?.owner_tag || "").trim();
      byId.set(u.id, {
        id: u.id,
        email: u.email,
        clubShortName: club?.ShortName || null,
        lastClubShortName: reg?.last_club_short_name || club?.ShortName || null,
        ownerTagResolved: raw || String(club?.owner || "").trim(),
        ownerTag: raw,
        ownerTagRaw: raw,
        clubOwnerText: String(club?.owner || "").trim(),
        registryStatus: reg?.status || null,
      });
    }
  }

  // Overlay raw registry + Clubs.owner so tag UI does not treat email fallback as a real tag
  for (const row of byId.values()) {
    const reg = registry?.find((r) => r.owner_id === row.id);
    const club = clubs?.find((c) => c.owner_id === row.id);
    if (reg) {
      row.ownerTagRaw = String(reg.owner_tag || "").trim();
      if (!row.registryStatus) row.registryStatus = reg.status || null;
      if (!row.lastClubShortName) {
        row.lastClubShortName = reg.last_club_short_name || row.lastClubShortName;
      }
    }
    if (club) {
      row.clubOwnerText = String(club.owner || "").trim();
      if (!row.clubShortName) row.clubShortName = club.ShortName || null;
    }
    // Editing uses raw only; resolved stays for "display fallback" hints
    row.ownerTag = row.ownerTagRaw;
  }

  return [...byId.values()].sort((a, b) => {
    const ak = (a.clubShortName || a.lastClubShortName || a.email || "").toLowerCase();
    const bk = (b.clubShortName || b.lastClubShortName || b.email || "").toLowerCase();
    return ak.localeCompare(bk) || String(a.email).localeCompare(String(b.email));
  });
}

async function syncOwnerTagInputFromSelect() {
  const tagDropdown = document.getElementById("tagOwnerSelect");
  const tagInput = document.getElementById("ownerTagInput");
  const hint = document.getElementById("currentTagHint");
  if (!tagDropdown || !tagInput) return;

  const opt = tagDropdown.selectedOptions[0];
  if (!opt?.value) {
    tagInput.value = "";
    tagInput.placeholder = "Discord username";
    if (hint) hint.textContent = "";
    return;
  }

  // Use raw registry tag from the option — never prefill resolve_tag email fallback
  const currentTag = String(opt.dataset?.currentTag || "").trim();
  const issueKind = String(opt.dataset?.issueKind || "").trim();
  const displayFallback = String(opt.dataset?.displayFallback || "").trim();

  tagInput.value = currentTag;
  tagInput.placeholder = currentTag ? currentTag : "Discord username";
  if (hint) {
    if (!currentTag || issueKind === "missing") {
      const fallbackNote =
        displayFallback && displayFallback.toLowerCase() !== currentTag.toLowerCase()
          ? ` Lists may still show “${displayFallback}” from email/club fallback until a real tag is saved.`
          : "";
      hint.textContent = `No Discord tag in registry.${fallbackNote}`;
    } else if (issueKind) {
      hint.textContent = `Current tag looks wrong (${issueKind.replace(/_/g, " ")}): ${currentTag}`;
    } else {
      hint.textContent = `Current tag: ${currentTag}`;
    }
  }
}

async function setOwnerTag() {
  const email = document.getElementById("tagOwnerSelect")?.value?.trim();
  const tag = document.getElementById("ownerTagInput")?.value?.trim();

  if (!email || email.includes("Error")) {
    setStatus("setOwnerTagStatus", "Select an owner.", false);
    return;
  }
  if (!tag) {
    setStatus("setOwnerTagStatus", "Enter a Discord tag.", false);
    return;
  }

  setStatus("setOwnerTagStatus", "Saving…");
  const { data, error } = await supabase.rpc("admin_owner_set_tag", {
    p_owner_email: email,
    p_tag: tag,
  });

  if (error) {
    const hint =
      error.message?.includes("admin_owner_set_tag") ||
      error.message?.includes("function")
        ? " — re-run patches/admin_owner_set_tag.sql in Supabase"
        : "";
    setStatus("setOwnerTagStatus", "❌ " + error.message + hint, false);
    return;
  }

  const clubNote = data?.club_short_name ? ` (${data.club_short_name})` : "";
  setStatus(
    "setOwnerTagStatus",
    `✅ Tag set to ${data?.owner_tag || tag} for ${data?.email || email}${clubNote}`,
    true
  );
  await loadOwnerList();
}

async function addOwner() {
  const email = document.getElementById("ownerEmail").value.trim();
  const password = document.getElementById("ownerPassword").value.trim();
  const club = document.getElementById("ownerClub").value.trim();
  const discordTag = document.getElementById("ownerDiscordTag")?.value?.trim() || "";

  if (!email || !password || !club) {
    setStatus("ownerStatus", "Fill email, password, and club ShortName.", false);
    return;
  }
  if (!discordTag) {
    setStatus(
      "ownerStatus",
      "Enter their Discord tag / display name (shown on Discord NEW OWNER news).",
      false
    );
    return;
  }

  setStatus("ownerStatus", "Creating login…");
  const { error } = await supabase.functions.invoke("create-owner", {
    body: { email, password, clubShortName: club },
  });

  if (error) {
    setStatus("ownerStatus", "❌ " + error.message, false);
    return;
  }

  // Save Discord tag before club link so the Discord news trigger can read it
  setStatus("ownerStatus", "Saving Discord tag…");
  const { error: tagErr } = await supabase.rpc("admin_owner_set_tag", {
    p_owner_email: email,
    p_tag: discordTag,
  });
  if (tagErr) {
  setStatus(
    "ownerStatus",
      `⚠️ Login created, but Discord tag failed: ${tagErr.message}. Set tag, then link club.`,
      false
    );
    await loadOwnerList();
    return;
  }

  setStatus("ownerStatus", "Login created — linking club…");
  const { data, error: linkErr } = await supabase.rpc("admin_assign_club_owner", {
    p_owner_email: email,
    p_club_short_name: club,
    p_owner_tag: discordTag,
  });

  if (linkErr) {
    // Fallback if 3-arg RPC not deployed yet
    const { data: data2, error: linkErr2 } = await supabase.rpc("admin_assign_club_owner", {
      p_owner_email: email,
      p_club_short_name: club,
    });
    if (linkErr2) {
      setStatus(
        "ownerStatus",
        `⚠️ Login + tag saved for ${email}, but club link failed: ${linkErr2.message}. Use Link existing login.`,
        false
      );
      await loadOwnerList();
    return;
  }
    setStatus(
      "ownerStatus",
      `✅ ${discordTag} created and linked to ${data2?.club_name || club}.`,
      true
    );
    await loadOwnerList();
    return;
  }

  setStatus(
    "ownerStatus",
    `✅ ${data?.owner_tag || discordTag} created and linked to ${data?.club_name || club}.`,
    true
  );
  await loadOwnerList();
}

async function removeFromClub({
  addToWaitingList = false,
  email: emailArg = null,
  ownerId = null,
  label = null,
  skipConfirm = false,
  statusId = "breakOwnerStatus",
} = {}) {
  const email =
    emailArg || document.getElementById("breakOwnerEmail")?.value?.trim() || null;
  const statusEl =
    document.getElementById(statusId) ? statusId : "breakOwnerStatus";
  if (!email && !ownerId) {
    setStatus(statusEl, "Enter owner email or pick someone from the list.", false);
    return false;
  }

  const who = label || email || ownerId;
  const waitBit = addToWaitingList
    ? "They will be added to the waiting list as a returning member."
    : "They will NOT join the waiting list — status becomes on_break (shown under On break on this board). Use → Waiting if you want them on the list.";

  if (
    !skipConfirm &&
    !confirm(
      `Remove ${who} from their club?\n\n${waitBit}\nHistory is kept.`
    )
  ) {
    return false;
  }

  setStatus(statusEl, "Removing…");
  document.getElementById(statusEl)?.scrollIntoView({ block: "nearest" });
  const payload = {
    p_add_to_waiting_list: !!addToWaitingList,
  };
  if (ownerId) payload.p_owner_id = ownerId;
  if (email) payload.p_owner_email = email;

  const { data, error } = await supabase.rpc("admin_owner_remove_from_club", payload);
  if (error) {
    setStatus(
      statusEl,
      `❌ ${error.message}${
        /admin_owner_remove_from_club|schema cache|Could not find/i.test(error.message || "")
          ? " — run supabase/sql/patches/admin_owners_remove_list.sql"
          : ""
      }`,
      false
    );
    document.getElementById(statusEl)?.scrollIntoView({ block: "nearest" });
    return false;
  }

  const waiting =
    data?.added_to_waiting_list === true
      ? " · added to waiting list"
      : " · on break (not on waiting list)";
  setStatus(
    statusEl,
    `✅ ${data?.owner_tag || email || who} removed from ${
      data?.club_name || data?.club_short_name || "club"
    }${data?.nation_code ? ` · nation ${data.nation_code} released` : ""}${waiting}`,
    true
  );

  if (document.getElementById("clubOwnersTableWrap")) {
    await loadClubOwnersRemoveList();
  }
  if (
    document.getElementById("updateOwnerSelect") ||
    document.getElementById("tagOwnerSelect") ||
    document.getElementById("archiveOwnerSelect") ||
    document.getElementById("unarchiveOwnerSelect")
  ) {
    await loadOwnerList();
  }
  if (document.getElementById("wlAdminTableWrap")) {
    await loadWaitingListAdmin();
  }
  return true;
}

function escapeOwnerHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadClubOwnersRemoveList() {
  const wrap = document.getElementById("clubOwnersTableWrap");
  if (!wrap) return;
  wrap.innerHTML = `<p class="note">Loading…</p>`;
  const owners = (await fetchAdminOwnerRows()).filter((r) => r.clubShortName);
  window.__clubOwnersRemoveCache = owners;
  renderClubOwnersRemoveList(owners);
}

function renderClubOwnersRemoveList(owners) {
  const wrap = document.getElementById("clubOwnersTableWrap");
  if (!wrap) return;

  const q = String(document.getElementById("clubOwnerFilter")?.value || "")
    .trim()
    .toLowerCase();
  const rows = (owners || []).filter((r) => {
    if (!q) return true;
    const hay = `${r.clubShortName || ""} ${r.ownerTag || ""} ${r.email || ""}`.toLowerCase();
    return hay.includes(q);
  });

  if (!owners?.length) {
    wrap.innerHTML = `<p class="note">No owners currently linked to a club.</p>`;
    return;
  }
  if (!rows.length) {
    wrap.innerHTML = `<p class="note">No owners match the filter.</p>`;
    return;
  }

  wrap.innerHTML = `
    <table class="owner-remove-table">
      <thead>
        <tr>
          <th>Club</th>
          <th>Tag</th>
          <th>Email</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((r) => {
            const label = escapeOwnerHtml(
              `${r.ownerTag || "—"} (${r.clubShortName})`
            );
            return `
          <tr>
            <td><code>${escapeOwnerHtml(r.clubShortName)}</code></td>
            <td>${escapeOwnerHtml(r.ownerTag || "—")}</td>
            <td>${escapeOwnerHtml(r.email || "—")}</td>
            <td>
              <div class="actions">
                <button type="button" class="button secondary remove-only-btn"
                  data-owner-id="${escapeOwnerHtml(r.id)}"
                  data-email="${escapeOwnerHtml(r.email || "")}"
                  data-label="${label}">Remove from club</button>
                <button type="button" class="button remove-waiting-btn"
                  data-owner-id="${escapeOwnerHtml(r.id)}"
                  data-email="${escapeOwnerHtml(r.email || "")}"
                  data-label="${label}">Remove + waiting list</button>
              </div>
            </td>
          </tr>`;
          })
          .join("")}
      </tbody>
    </table>
    <p class="note">${rows.length} owner${rows.length === 1 ? "" : "s"} shown.</p>`;

  wrap.querySelectorAll(".remove-only-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await removeFromClub({
          addToWaitingList: false,
          ownerId: btn.dataset.ownerId,
          email: btn.dataset.email || null,
          label: btn.dataset.label,
        });
      } finally {
        btn.disabled = false;
      }
    });
  });
  wrap.querySelectorAll(".remove-waiting-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        await removeFromClub({
          addToWaitingList: true,
          ownerId: btn.dataset.ownerId,
          email: btn.dataset.email || null,
          label: btn.dataset.label,
        });
      } finally {
        btn.disabled = false;
      }
    });
  });
}

async function bulkRemoveClubOwners({ addToWaitingList }) {
  const owners = (window.__clubOwnersRemoveCache || []).filter((r) => r.clubShortName);
  if (!owners.length) {
    setStatus("breakOwnerStatus", "No club owners to remove.", false);
    return;
  }

  const mode = addToWaitingList
    ? "remove + waiting list"
    : "remove only (no waiting list)";
  if (
    !confirm(
      `Remove ALL ${owners.length} club owner${owners.length === 1 ? "" : "s"}?\n\nMode: ${mode}.\nThis cannot be undone from this screen.`
    )
  ) {
    return;
  }

  setStatus("breakOwnerStatus", `Removing ${owners.length}…`);
  let ok = 0;
  let fail = 0;
  let lastErr = "";
  for (const r of owners) {
    const payload = {
      p_add_to_waiting_list: !!addToWaitingList,
      p_owner_id: r.id,
    };
    if (r.email) payload.p_owner_email = r.email;
    const { error } = await supabase.rpc("admin_owner_remove_from_club", payload);
    if (error) {
      fail += 1;
      lastErr = error.message;
    } else {
      ok += 1;
    }
  }
  setStatus(
    "breakOwnerStatus",
    `✅ Bulk done — ${ok} removed${fail ? `, ${fail} failed (${lastErr})` : ""}${
      addToWaitingList ? " (remove + waiting list)" : " (remove only)"
    }.`,
    fail === 0
  );
  await loadClubOwnersRemoveList();
}

async function archiveOwner() {
  const select = document.getElementById("archiveOwnerSelect");
  const email =
    select?.value?.trim() ||
    document.getElementById("archiveOwnerEmail")?.value?.trim() ||
    "";
  const note = document.getElementById("archiveOwnerNote")?.value?.trim() || null;
  const label = select?.selectedOptions?.[0]?.textContent?.trim() || email;
  if (!email || email.includes("Error")) {
    setStatus("archiveOwnerStatus", "Select an owner.", false);
    return;
  }
  if (
    !confirm(
      `Archive ${label}?\n\nThey will be archived (detached from any club/nation and removed from the waiting list). Unarchive before linking a club again.`
    )
  ) {
    return;
  }
  setStatus("archiveOwnerStatus", "Archiving…");
  const { data, error } = await supabase.rpc("admin_owner_archive", {
    p_owner_email: email,
    p_note: note,
  });
  if (error) {
    setStatus("archiveOwnerStatus", "❌ " + error.message, false);
    return;
  }
  const wasClub = data?.club_short_name || (data?.had_club === false ? "no club" : "club");
  setStatus(
    "archiveOwnerStatus",
    `✅ Archived ${data?.owner_tag || email} (was ${wasClub})`,
    true
  );
  if (document.getElementById("archiveOwnerNote")) {
    document.getElementById("archiveOwnerNote").value = "";
  }
  await loadOwnerList();
}

async function unarchiveOwner() {
  const select = document.getElementById("unarchiveOwnerSelect");
  const email =
    select?.value?.trim() ||
    document.getElementById("unarchiveOwnerEmail")?.value?.trim() ||
    "";
  const label = select?.selectedOptions?.[0]?.textContent?.trim() || email;
  if (!email || email.includes("Error")) {
    setStatus("unarchiveOwnerStatus", "Select an archived owner.", false);
    return;
  }
  if (!confirm(`Unarchive ${label}?\n\nThey will return to the waiting list as a returning member.`)) {
    return;
  }
  setStatus("unarchiveOwnerStatus", "Unarchiving…");
  const { data, error } = await supabase.rpc("admin_owner_unarchive", {
    p_owner_email: email,
  });
  if (error) {
    setStatus("unarchiveOwnerStatus", "❌ " + error.message, false);
    return;
  }
  setStatus(
    "unarchiveOwnerStatus",
    `✅ ${data?.owner_tag || data?.email || email} unarchived — on waiting list`,
    true
  );
  if (document.getElementById("unarchiveOwnerFilter")) {
    document.getElementById("unarchiveOwnerFilter").value = "";
  }
  await loadOwnerList();
}

async function changeOwnerClub() {
  const email = document.getElementById("changeOwnerEmail")?.value?.trim();
  const club = document.getElementById("changeOwnerClub")?.value?.trim();
  if (!email || !club) {
    setStatus("changeOwnerStatus", "Enter email and new club ShortName.", false);
    return;
  }
  if (
    !confirm(
      `Move ${email} to ${club.toUpperCase()}?\n\nThe club they leave loses every player and the manager. Its money, results and finance history stay, and it becomes empty.\n\nTheir personal wealth stays with them. ${club.toUpperCase()} must have no owner. Its bank resets to the starting balance. Its results and finance history stay.\n\nIf they still have to qualify, tick Skip on the season owner board first.`
    )
  ) {
    return;
  }
  setStatus("changeOwnerStatus", "Changing…");
  const { data, error } = await supabase.rpc("admin_owner_change_club", {
    p_owner_email: email,
    p_new_club_short_name: club,
  });
  if (error) {
    setStatus("changeOwnerStatus", "❌ " + error.message, false);
    return;
  }
  let msg = `✅ ${data?.from_club_short_name || "?"} → ${data?.to_club_name || data?.to_club_short_name || club}`;
  if (data?.released_nation) msg += ` · released ${data.released_nation} from old club`;
  if (data?.displaced_owner_email) msg += ` · displaced ${data.displaced_owner_email} (on break)`;
  setStatus("changeOwnerStatus", msg, true);
  await loadOwnerList();
}

async function invokeEdgeFunction(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let detail = error.message || "Request failed";
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === "function") {
        const payload = await ctx.json();
        if (payload?.error) detail = String(payload.error);
      }
    } catch {
      /* ignore */
    }
    if (data?.error) detail = String(data.error);
    return { data, error: new Error(detail) };
  }
  if (data?.error) {
    return { data, error: new Error(String(data.error)) };
  }
  return { data, error: null };
}

async function refreshOwnerCountries() {
  const btn = document.getElementById("wlRefreshCountryBtn");
  if (btn) btn.disabled = true;
  setWlActionStatus("Refreshing country lookups…");
  const { data, error } = await invokeEdgeFunction("backfill-owner-countries", {
    force: false,
  });
  if (btn) btn.disabled = false;
  if (error) {
    const hint = /not found|404|FunctionsFetchError/i.test(error.message || "")
      ? " — deploy supabase/functions/backfill-owner-countries"
      : "";
    setWlActionStatus(`❌ ${error.message}${hint}`, false);
    return;
  }
  await loadWaitingListAdmin();
  setWlActionStatus(
    `✅ Country refresh complete — looked up ${Number(data?.looked_up) || 0}, updated ${Number(data?.updated) || 0}, skipped ${Number(data?.skipped) || 0}.`,
    true
  );
}

async function registerForClubAuction() {
  const email = document.getElementById("clubAuctionEmail")?.value?.trim().toLowerCase();
  const password = document.getElementById("clubAuctionPassword")?.value?.trim() || "";
  const discordTag =
    document.getElementById("clubAuctionDiscordTag")?.value?.trim() || "";
  const registerOnly =
    document.getElementById("clubAuctionRegisterOnly")?.checked === true;

  if (!email) {
    setStatus("clubAuctionStatus", "Enter owner email.", false);
    return;
  }

  if (!registerOnly && password.length < 6) {
    setStatus("clubAuctionStatus", "Password must be at least 6 characters.", false);
    return;
  }

  if (!discordTag) {
    setStatus(
      "clubAuctionStatus",
      "Enter their Discord tag / display name.",
      false
    );
    return;
  }

  setStatus("clubAuctionStatus", registerOnly ? "Registering existing account…" : "Creating owner…");

  const { data, error } = await invokeEdgeFunction("create-owner-club-auction", {
    email,
    password: registerOnly ? undefined : password,
    startingBalance: clubAuctionStartingBalance,
    registerOnly,
    ownerTag: discordTag,
  });

  if (error) {
    const hint =
      error.message?.includes("404") || error.message?.includes("not found")
        ? " — deploy create-owner-club-auction edge function in Supabase"
        : "";
    setStatus("clubAuctionStatus", "❌ " + error.message + hint, false);
    return;
  }

  // Ensure tag is stored even if edge upsert skipped it
  const { error: tagErr } = await supabase.rpc("admin_owner_set_tag", {
    p_owner_email: email,
    p_tag: discordTag,
  });
  if (tagErr) {
    setStatus(
      "clubAuctionStatus",
      `⚠️ Account on waiting list, but Discord tag failed: ${tagErr.message}. Set tag under Owners.`,
      false
    );
    await loadOwnerList();
    return;
  }

  if (document.getElementById("clubAuctionEmail")) {
    document.getElementById("clubAuctionEmail").value = "";
  }
  if (document.getElementById("clubAuctionPassword")) {
    document.getElementById("clubAuctionPassword").value = "";
  }
  if (document.getElementById("clubAuctionDiscordTag")) {
    document.getElementById("clubAuctionDiscordTag").value = "";
  }

  const action = data?.register_only
    ? "registered (existing login kept)"
    : data?.auth_created
      ? "created"
      : data?.password_updated
        ? "updated"
        : "registered";

  setStatus(
    "clubAuctionStatus",
    `✅ ${discordTag} (${email}) ${action} — added to the bottom of the waiting list. Share login details; they start at member_home.html.`,
    true
  );
  await loadOwnerList();
}

async function linkOwner() {
  const email = document.getElementById("linkOwnerEmail").value.trim();
  const club = document.getElementById("linkOwnerClub").value.trim();
  const discordTag = document.getElementById("linkOwnerDiscordTag")?.value?.trim() || "";

  if (!email || !club) {
    setStatus("linkOwnerStatus", "Enter email and club ShortName.", false);
    return;
  }
  if (!discordTag) {
    setStatus(
      "linkOwnerStatus",
      "Enter their Discord tag / display name for Discord news.",
      false
    );
    return;
  }

  setStatus("linkOwnerStatus", "Saving Discord tag…");
  const { error: tagErr } = await supabase.rpc("admin_owner_set_tag", {
    p_owner_email: email,
    p_tag: discordTag,
  });
  if (tagErr) {
    setStatus("linkOwnerStatus", "❌ " + tagErr.message, false);
    return;
  }

  setStatus("linkOwnerStatus", "Linking…");
  let data = null;
  let error = null;
  ({ data, error } = await supabase.rpc("admin_assign_club_owner", {
    p_owner_email: email,
    p_club_short_name: club,
    p_owner_tag: discordTag,
  }));
  if (error) {
    ({ data, error } = await supabase.rpc("admin_assign_club_owner", {
      p_owner_email: email,
      p_club_short_name: club,
    }));
  }

  if (error) {
    setStatus("linkOwnerStatus", "❌ " + error.message, false);
    return;
  }

  setStatus(
    "linkOwnerStatus",
    `✅ ${data?.club_name || club} → ${data?.owner_tag || discordTag} (${data?.email || email})`,
    true
  );
  await loadOwnerList();
}

async function updateEmail() {
  const userId = document.getElementById("updateOwnerSelect").value;
  const newEmail = document.getElementById("newOwnerEmail").value.trim();

  if (!userId || !newEmail) {
    setStatus("updateEmailStatus", "Enter both fields.", false);
    return;
  }

  setStatus("updateEmailStatus", "Updating…");
  const { error } = await supabase.functions.invoke("update-owner-email", {
    body: { user_id: userId, new_email: newEmail },
  });

  setStatus("updateEmailStatus", error ? "❌ " + error.message : "✅ Email updated.", !error);
}

async function setOwnerPassword() {
  const email = document.getElementById("setPasswordEmail")?.value?.trim().toLowerCase();
  const password = document.getElementById("setPasswordValue")?.value?.trim() || "";

  if (!email) {
    setStatus("setPasswordStatus", "Enter owner email.", false);
    return;
  }
  if (password.length < 8) {
    setStatus(
      "setPasswordStatus",
      "Password must be at least 8 characters (use letters and numbers for Supabase).",
      false
    );
    return;
  }
  if (
    !confirm(
      `Set a new login password for ${email}?\n\nThey will use this on login.html. Share it securely.`
    )
  ) {
    return;
  }

  setStatus("setPasswordStatus", "Setting password…");
  const { data, error } = await invokeEdgeFunction("set-owner-password", {
    email,
    password,
  });

  if (error) {
    const hint =
      error.message?.includes("404") || error.message?.includes("not found")
        ? " — deploy set-owner-password edge function in Supabase"
        : "";
    setStatus("setPasswordStatus", "❌ " + error.message + hint, false);
    return;
  }

  if (document.getElementById("setPasswordValue")) {
    document.getElementById("setPasswordValue").value = "";
  }
  setStatus(
    "setPasswordStatus",
    `✅ Password updated for ${data?.email || email}. Test at login.html`,
    true
  );
}

async function resetPassword() {
  const email = document.getElementById("resetOwnerEmail").value.trim();
  if (!email) {
    setStatus("resetPasswordStatus", "Enter email.", false);
    return;
  }

  setStatus("resetPasswordStatus", "Sending…");
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: "https://gpsuperleague.github.io/GPSL/reset_password.html",
  });

  setStatus("resetPasswordStatus", error ? "❌ " + error.message : "✅ Reset email sent.", !error);
}

function setWlActionStatus(msg, ok) {
  setStatus("wlActionStatus", msg, ok);
}

function formatWlTimeSince(iso, nowMs = Date.now()) {
  if (!iso) return { text: "Never", minutes: Number.POSITIVE_INFINITY };
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return { text: "—", minutes: Number.POSITIVE_INFINITY };
  let mins = Math.floor((nowMs - then) / 60000);
  if (mins < 0) mins = 0;
  const weeks = Math.floor(mins / (7 * 24 * 60));
  const days = Math.floor((mins % (7 * 24 * 60)) / (24 * 60));
  const hours = Math.floor((mins % (24 * 60)) / 60);
  const minutes = mins % 60;
  const parts = [];
  if (weeks) parts.push(`${weeks}w`);
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes || parts.length === 0) parts.push(`${minutes}m`);
  return { text: parts.join(" "), minutes: mins };
}

function formatWlUkDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatWlUkDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function holidayMarkHtml(entry) {
  if (!entry?.code) return "";
  const start = entry.starts_at ? formatWlUkDate(entry.starts_at) : "";
  const end = entry.ends_at ? formatWlUkDate(entry.ends_at) : "";
  const when = [start, end].filter((d) => d && d !== "—").join(" – ");
  const label = entry.code === "OH" ? "On holiday" : "Upcoming holiday";
  return holidayStatusMarkHtml(entry.code, {
    title: when ? `${label}: ${when} UK` : label,
  });
}

function formatCountryName(code) {
  const cc = String(code || "").trim().toUpperCase();
  if (!cc) return "";
  try {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    return names.of(cc) || cc;
  } catch {
    return cc;
  }
}

function timezoneOffsetMinutes(timeZone) {
  const tz = String(timeZone || "").trim();
  if (!tz) return null;
  try {
    // Locale-string delta is more reliable than parsing GMT/UTC labels.
    const now = new Date();
    const utcMs = new Date(now.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
    const tzMs = new Date(now.toLocaleString("en-US", { timeZone: tz })).getTime();
    if (Number.isFinite(utcMs) && Number.isFinite(tzMs)) {
      return Math.round((tzMs - utcMs) / 60000);
    }
  } catch {
    /* fall through */
  }
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      timeZoneName: "shortOffset",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date());
    const label = parts.find((p) => p.type === "timeZoneName")?.value || "GMT";
    const m = label.match(/(?:GMT|UTC)(?:(\+|-)(\d{1,2})(?::?(\d{2}))?)?$/i);
    if (!m) return null;
    if (!m[1]) return 0;
    const sign = m[1] === "-" ? -1 : 1;
    return sign * (Number(m[2] || 0) * 60 + Number(m[3] || 0));
  } catch {
    return null;
  }
}

/** Representative IANA zone when we only know the country (multi-zone countries use a primary). */
function timezoneForCountry(countryCode) {
  const cc = String(countryCode || "").trim().toUpperCase();
  if (!cc) return "";
  const map = {
    GB: "Europe/London",
    UK: "Europe/London",
    IE: "Europe/Dublin",
    PT: "Europe/Lisbon",
    ES: "Europe/Madrid",
    FR: "Europe/Paris",
    BE: "Europe/Brussels",
    NL: "Europe/Amsterdam",
    LU: "Europe/Luxembourg",
    DE: "Europe/Berlin",
    AT: "Europe/Vienna",
    CH: "Europe/Zurich",
    IT: "Europe/Rome",
    MT: "Europe/Malta",
    PL: "Europe/Warsaw",
    CZ: "Europe/Prague",
    SK: "Europe/Bratislava",
    HU: "Europe/Budapest",
    RO: "Europe/Bucharest",
    BG: "Europe/Sofia",
    GR: "Europe/Athens",
    CY: "Asia/Nicosia",
    HR: "Europe/Zagreb",
    SI: "Europe/Ljubljana",
    RS: "Europe/Belgrade",
    BA: "Europe/Sarajevo",
    MK: "Europe/Skopje",
    AL: "Europe/Tirane",
    XK: "Europe/Belgrade",
    ME: "Europe/Podgorica",
    TR: "Europe/Istanbul",
    UA: "Europe/Kyiv",
    BY: "Europe/Minsk",
    RU: "Europe/Moscow",
    NO: "Europe/Oslo",
    SE: "Europe/Stockholm",
    FI: "Europe/Helsinki",
    DK: "Europe/Copenhagen",
    IS: "Atlantic/Reykjavik",
    EE: "Europe/Tallinn",
    LV: "Europe/Riga",
    LT: "Europe/Vilnius",
    US: "America/New_York",
    CA: "America/Toronto",
    MX: "America/Mexico_City",
    BR: "America/Sao_Paulo",
    AR: "America/Argentina/Buenos_Aires",
    CL: "America/Santiago",
    CO: "America/Bogota",
    PE: "America/Lima",
    VE: "America/Caracas",
    UY: "America/Montevideo",
    AU: "Australia/Sydney",
    NZ: "Pacific/Auckland",
    JP: "Asia/Tokyo",
    KR: "Asia/Seoul",
    CN: "Asia/Shanghai",
    HK: "Asia/Hong_Kong",
    TW: "Asia/Taipei",
    SG: "Asia/Singapore",
    MY: "Asia/Kuala_Lumpur",
    TH: "Asia/Bangkok",
    VN: "Asia/Ho_Chi_Minh",
    ID: "Asia/Jakarta",
    PH: "Asia/Manila",
    IN: "Asia/Kolkata",
    PK: "Asia/Karachi",
    BD: "Asia/Dhaka",
    AE: "Asia/Dubai",
    SA: "Asia/Riyadh",
    QA: "Asia/Qatar",
    KW: "Asia/Kuwait",
    IL: "Asia/Jerusalem",
    EG: "Africa/Cairo",
    ZA: "Africa/Johannesburg",
    NG: "Africa/Lagos",
    KE: "Africa/Nairobi",
    MA: "Africa/Casablanca",
    GH: "Africa/Accra",
  };
  return map[cc] || "";
}

/**
 * Prefer login-origin timezone, then country estimate, then saved profile.
 * Country column and UK +/- must stay consistent (no India + "Same").
 * @param {{ ownerTimezone?: string, originTimezone?: string, countryCode?: string }} opts
 */
function resolveDisplayTimezone({
  ownerTimezone = "",
  originTimezone = "",
  countryCode = "",
} = {}) {
  const origin = String(originTimezone || "").trim();
  const fromCountry = timezoneForCountry(countryCode);
  const saved = String(ownerTimezone || "").trim();

  if (origin) {
    if (fromCountry) {
      const originOff = timezoneOffsetMinutes(origin);
      const countryOff = timezoneOffsetMinutes(fromCountry);
      if (
        originOff != null &&
        countryOff != null &&
        Math.abs(originOff - countryOff) > 90
      ) {
        return { timeZone: fromCountry, approx: true };
      }
    }
    return { timeZone: origin, approx: false };
  }
  if (fromCountry) return { timeZone: fromCountry, approx: true };
  if (saved) return { timeZone: saved, approx: false };
  return { timeZone: "", approx: false };
}

function formatUkOffsetDelta(timeZone, { approx = false } = {}) {
  const target = timezoneOffsetMinutes(timeZone);
  const uk = timezoneOffsetMinutes("Europe/London");
  if (target == null || uk == null) return { text: "—", title: "" };
  const delta = target - uk;
  if (delta === 0) {
    return {
      text: approx ? "~Same" : "Same",
      title: approx
        ? `${timeZone} (from country) · same as UK`
        : `${timeZone} · same as UK`,
    };
  }
  const hours = Math.abs(delta) / 60;
  const label = Number.isInteger(hours)
    ? String(hours)
    : hours.toFixed(1).replace(/\.0$/, "");
  const signed = `${delta > 0 ? "+" : "-"}${label}h`;
  return {
    text: approx ? `~${signed}` : signed,
    title: approx
      ? `${timeZone} (approx from country) · ${signed} vs UK`
      : `${timeZone} · ${signed} vs UK`,
  };
}

async function fetchOwnerTimezoneMap() {
  const [regRes, clubRes] = await Promise.all([
    supabase.from("gpsl_owner_registry").select("owner_id, owner_timezone"),
    supabase.from("Clubs").select("owner_id, owner_timezone"),
  ]);
  const map = new Map();
  for (const row of regRes.data || []) {
    const ownerId = String(row.owner_id || "").trim();
    const tz = String(row.owner_timezone || "").trim();
    if (ownerId && tz) map.set(ownerId, tz);
  }
  for (const row of clubRes.data || []) {
    const ownerId = String(row.owner_id || "").trim();
    const tz = String(row.owner_timezone || "").trim();
    if (ownerId && tz) map.set(ownerId, tz);
  }
  return map;
}

let wlActivityMonthLabels = { previous: "Prev month", current: "Current month", next: "Next month" };

async function fetchOwnerActivityById() {
  const [
    { data, error },
    { data: secData, error: secError },
    { data: vidData },
    { data: homePropData, error: homePropError },
  ] = await Promise.all([
    supabase.rpc("admin_owner_last_logins"),
    supabase.rpc("admin_owner_login_security_map", { p_recent_days: 30 }),
    supabase.rpc("admin_match_video_owner_metrics"),
    supabase.rpc("admin_club_next_month_home_proposals"),
  ]);
  const byId = new Map();
  const securityById = new Map();
  const videoByClub = new Map();
  const homePropByClub = new Map();
  let previousLabel = "Prev month";
  let currentLabel = "Current month";
  let nextMonthLabel = null;
  if (error) {
    wlActivityMonthLabels = { previous: previousLabel, current: currentLabel, next: nextMonthLabel || "Next month" };
    return {
      byId,
      securityById,
      videoByClub,
      homePropByClub,
      previousLabel,
      currentLabel,
      nextMonthLabel,
      snapshotMonths: 0,
      error,
      securityError: secError,
      homePropError,
    };
  }
  const owners = Array.isArray(data?.owners) ? data.owners : Array.isArray(data) ? data : [];
  previousLabel = data?.previous_gpsl_month_label || previousLabel;
  currentLabel = data?.current_gpsl_month_label || currentLabel;
  const snapshotMonths = Number(data?.unplayed_snapshot_months) || 0;
  for (const row of owners) {
    if (row?.owner_id) byId.set(row.owner_id, row);
  }
  const secOwners = Array.isArray(secData?.owners) ? secData.owners : [];
  for (const row of secOwners) {
    if (row?.owner_id) securityById.set(row.owner_id, row);
  }
  const byClub = vidData?.by_club && typeof vidData.by_club === "object" ? vidData.by_club : {};
  for (const [club, stats] of Object.entries(byClub)) {
    videoByClub.set(String(club).toUpperCase(), {
      video_late_count: Number(stats?.video_late_count) || 0,
      video_failed_count: Number(stats?.video_failed_count) || 0,
      result_enter_late_count: Number(stats?.result_enter_late_count) || 0,
      result_confirm_late_count: Number(stats?.result_confirm_late_count) || 0,
    });
  }
  if (!homePropError && homePropData && typeof homePropData === "object") {
    nextMonthLabel = homePropData.next_gpsl_month_label || homePropData.next_gpsl_month || null;
    const map =
      homePropData.by_club && typeof homePropData.by_club === "object"
        ? homePropData.by_club
        : {};
    for (const [club, stats] of Object.entries(map)) {
      homePropByClub.set(String(club).toUpperCase(), {
        proposed: Number(stats?.proposed) || 0,
        total: Number(stats?.total) || 0,
      });
    }
  }
  wlActivityMonthLabels = {
    previous: previousLabel,
    current: currentLabel,
    next: nextMonthLabel || "Next month",
  };
  return {
    byId,
    securityById,
    videoByClub,
    homePropByClub,
    previousLabel,
    currentLabel,
    nextMonthLabel,
    snapshotMonths,
    error: null,
    securityError: secError,
    homePropError,
  };
}

function formatHomeProposalRatio(proposed, total) {
  if (total == null || !Number.isFinite(Number(total)) || Number(total) <= 0) {
    return `<span class="muted">—</span>`;
  }
  const p = Number(proposed) || 0;
  const t = Number(total) || 0;
  const cls = p >= t ? "" : p === 0 ? "unplayed-bad" : "unplayed-warn";
  return `<span class="${cls}">${p}/${t}</span>`;
}

/** Month-lock forecast / season fine total cell for season owner board (debit = −₿…). */
function formatFineBoardCell(amount, { detail = "", count = 0, empty = "—" } = {}) {
  const n = Number(amount) || 0;
  if (n <= 0 && !detail) {
    return `<span class="muted">${escapeWl(empty)}</span>`;
  }
  if (n <= 0 && detail) {
    return `<span class="unplayed-warn" title="${escapeWl(detail)}">warn</span>`;
  }
  const cls = n >= 5_000_000 ? "unplayed-bad" : "unplayed-warn";
  const tip = detail
    ? `${detail}${count ? ` (${count})` : ""}`
    : count
      ? `${count} fine(s)`
      : "";
  return `<span class="${cls}"${tip ? ` title="${escapeWl(tip)}"` : ""}>−${escapeWl(
    formatBudgetLabel(Math.abs(n))
  )}</span>`;
}

const wlColFilters = { main: {}, archived: {}, visitors: {} };

/** Main board, 38 columns. Groups must stay in this order. */
const WL_MAIN_GROUPS = [
  { id: "owner", label: "Owner", cols: 7 },
  { id: "join", label: "Join order", cols: 1 },
  { id: "qualifying", label: "Qualifying", cols: 4 },
  { id: "season2", label: "Season 2", cols: 1 },
  { id: "season", label: "Season", cols: 3 },
  { id: "support", label: "Support", cols: 2 },
  { id: "logins", label: "Logins", cols: 5 },
  { id: "fixtures", label: "Fixtures", cols: 4 },
  { id: "videos", label: "Videos", cols: 2 },
  { id: "results", label: "Results", cols: 2 },
  { id: "fines", label: "Fines", cols: 2 },
  { id: "place", label: "Place", cols: 5 },
  { id: "actions", label: "Actions", cols: 1 },
];
const WL_MAIN_FILTERS = [
  "skip", "skip", "skip", "values", "values", "values", "values",
  "s1", "values", "ratio", "skip", "tick", "s2", "tick", "tick", "opening",
  "tick", "paid",
  "login", "since", "count", "count", "curlogins",
  "count", "count", "ratio", "count",
  "count", "count",
  "count", "count",
  "money", "money",
  "discord", "offset", "values", "ip", "shared",
  "skip",
];

/** Same widths on the owner board, archived, and visitors, so the columns line up. */
const WL_BOARD_COL_WIDTHS = [
  72, 44, 36, 168, 210, 84, 156, 104, 124, 72, 148, 52, 168, 88, 72, 100, 88, 80,
  136, 72, 62, 62, 62, 70, 70, 76, 68, 60, 60, 60, 60, 72, 72, 112, 68, 96, 124, 84, 168,
];

function wlMainColgroupHtml() {
  return `<colgroup>${WL_BOARD_COL_WIDTHS.map((w) => `<col style="width:${w}px">`).join("")}</colgroup>`;
}

function wlBoardTableOpen() {
  const width = WL_BOARD_COL_WIDTHS.reduce((sum, n) => sum + n, 0);
  return `<table class="admin-table wl-board-table wl-board-main" style="width:${width}px;table-layout:fixed">`;
}

function wlTagLabelHtml(tag) {
  const text = String(tag || "").trim();
  if (!text || text === "—" || /^discord-\d+$/i.test(text)) {
    return `<span class="muted" title="No Discord tag on the account yet">No tag yet</span>`;
  }
  return escapeWl(text);
}

function wlBoardEmailHtml(email) {
  const text = String(email || "").trim();
  const placeholder = text.match(/^discord-(\d+)@visitor\.gpsl\.invalid$/i);
  if (placeholder) {
    return `<span class="muted" title="Discord spectator login ${escapeWl(placeholder[1])}">Discord login</span>`;
  }
  return escapeWl(text);
}

function wlMainBoardHeadHtml({
  prevLabel = "Prev month",
  curLabel = "Current month",
  nextLabel = "Next month",
  fineLockLabel = "month lock",
  auctionHead = "Auction",
  liveHead = "Live",
  paidYear = "",
} = {}) {
  return (
    wlGroupHeaderHtml(WL_MAIN_GROUPS) +
    `<tr>` +
    `<th class="wl-col-owner num">Overall</th>` +
    `<th class="num">#</th>` +
    `<th style="width:2em"></th>` +
    `<th>Tag</th><th>Email</th><th>Tier</th><th>Status</th>` +
    `<th class="wl-col-join" title="Join order. Click a cell to set or clear the number. Accepted and the other marks stay on the cell." style="text-align:center;line-height:1.25">Join order</th>` +
    `<th class="wl-col-qualifying" title="Qualifying stage. Film review stays on the Qualifying videos page.">Stage</th>` +
    `<th class="num" title="Friendlies logged, out of five">Friendlies</th>` +
    `<th title="What is still outstanding on the qualifying path">Where</th>` +
    `<th class="wl-col-qualifying" title="Tick to skip qualifying when they take a club or move from one club to another." style="text-align:center">Skip</th>` +
    `<th class="wl-col-season2" title="Discord check for Season 2. Copy DM fills their tag and a reply deadline one week from when the message is marked sent. You send the DM yourself.">Check</th>` +
    `<th class="wl-col-season" title="Invite to / remove from club draft auction" style="text-align:center;line-height:1.25">${auctionHead}</th>` +
    `<th title="Confirmed for live season" style="text-align:center;line-height:1.25">${liveHead}</th>` +
    `<th class="num" title="Clubless members: opening club cash on claim (₿650m default + member friendlies gate). Club owners: —">Opening</th>` +
    `<th title="Ko-fi Supporter (manual). Unset keeps perks until month end." style="text-align:center;line-height:1.25">Supporter</th>` +
    `<th title="Supporter months paid in ${escapeWl(paidYear)} — click a cell to tick months" style="text-align:center;line-height:1.25">Paid<br><span style="color:#888;font-weight:normal">${escapeWl(paidYear)}</span></th>` +
    `<th class="wl-col-activity wl-col-login">Last login</th>` +
    `<th class="num wl-num-login">Since</th>` +
    `<th class="num wl-num-login" title="Total GPSL site logins (all time)">Logins</th>` +
    `<th class="num wl-num-login" title="${escapeWl(prevLabel)} logins">${escapeWl(prevLabel)}</th>` +
    `<th class="num wl-num-login" title="${escapeWl(curLabel)} logins">${escapeWl(curLabel)}</th>` +
    `<th class="num wl-num-unplayed" title="Live unplayed fixtures in ${escapeWl(prevLabel)} (league + cups)">U ${escapeWl(prevLabel)}</th>` +
    `<th class="num wl-num-unplayed" title="Live unplayed fixtures in ${escapeWl(curLabel)} (league + cups)">U ${escapeWl(curLabel)}</th>` +
    `<th class="num wl-num-unplayed" title="Home club’s kick-off proposals for ${escapeWl(nextLabel)}, proposed/total, league and cup.">H ${escapeWl(nextLabel)}</th>` +
    `<th class="num wl-num-unplayed" title="Running total of unplayed fixtures frozen at month end.">U missed</th>` +
    `<th class="num wl-num-unplayed" title="Discord upload after the video cutoff: lock of the month the match was played in, plus 72 hours.">V late</th>` +
    `<th class="num wl-num-unplayed" title="Match video still missing at that same cutoff (₿500,000)">V fail</th>` +
    `<th class="num wl-num-unplayed" title="Result not entered by that same cutoff. If the other club had already entered, this is not counted.">R ent</th>` +
    `<th class="num wl-num-unplayed" title="Other club entered on time, and this club had not confirmed by that same cutoff.">R con</th>` +
    `<th class="num wl-num-fine" title="Projected strikes if ${escapeWl(fineLockLabel)} locks as things stand.">F lock</th>` +
    `<th class="num wl-num-fine" title="Season fine total applied this competition season (not waived)">F tot</th>` +
    `<th title="Discord server join date when known. Otherwise account created (muted).">Discord</th>` +
    `<th title="Offset vs British time.">UK +/-</th>` +
    `<th title="Latest login country (admin only).">Country</th>` +
    `<th title="Latest captured login IP address (admin only).">IP</th>` +
    `<th title="Recent shared-IP review signal (admin only).">Shared IP</th>` +
    `<th class="wl-col-actions">Actions</th>` +
    `</tr>` +
    wlColFilterRow(WL_MAIN_FILTERS)
  );
}

/** Archived board, 32 columns. No Paid column, and no next-month H column. */
const WL_ARCHIVED_GROUPS = [
  { id: "owner", label: "Owner", cols: 7 },
  { id: "join", label: "Join order", cols: 1 },
  { id: "season2", label: "Season 2", cols: 1 },
  { id: "season", label: "Season", cols: 3 },
  { id: "support", label: "Support", cols: 1 },
  { id: "logins", label: "Logins", cols: 5 },
  { id: "fixtures", label: "Fixtures", cols: 3 },
  { id: "videos", label: "Videos", cols: 2 },
  { id: "results", label: "Results", cols: 2 },
  { id: "fines", label: "Fines", cols: 2 },
  { id: "place", label: "Place", cols: 5 },
  { id: "actions", label: "Actions", cols: 1 },
];
const WL_ARCHIVED_FILTERS = [
  "skip", "skip", "skip", "values", "values", "values", "values",
  "s1", "s2", "tick", "tick", "opening",
  "tick",
  "login", "since", "count", "count", "curlogins",
  "count", "count", "count",
  "count", "count",
  "count", "count",
  "money", "money",
  "discord", "offset", "values", "ip", "shared",
  "skip",
];

const WL_FILTER_OPTIONS = {
  tick: [["yes", "Yes"], ["no", "No"]],
  count: [["any", "Any"], ["high", "3 or more"], ["none", "None"]],
  curlogins: [["under4", "Under 4"], ["ok", "4 or more"], ["none", "None"]],
  money: [["charged", "Charged"], ["warn", "Warning"], ["clear", "Clear"]],
  opening: [["friendlies", "Has friendlies income"], ["base", "Base only"], ["none", "None"]],
  ratio: [["done", "All proposed"], ["partial", "Part done"], ["none", "None proposed"], ["empty", "No fixtures"]],
  paid: [["owes", "Owes this month"], ["paid", "Some paid"], ["none", "Nothing paid"]],
  since: [["recent", "This week"], ["older", "Older than a week"], ["never", "Never"]],
  login: [["has", "Has logged in"], ["never", "Never"]],
  discord: [["discord", "Discord join"], ["account", "Account date"], ["missing", "Missing"]],
  offset: [["uk", "Same as UK"], ["ahead", "Ahead of UK"], ["behind", "Behind UK"], ["unknown", "Unknown"]],
  ip: [["has", "Has IP"], ["missing", "Missing"]],
  shared: [["yes", "Shared"], ["no", "Not shared"]],
  s1: [
    ["numbered", "Has a number"],
    ["invited", "Invited"],
    ["accepted", "Accepted"],
    ["rejected", "Rejected"],
    ["expired", "Expired"],
    ["queued", "Queued"],
    ["none", "Not in the queue"],
  ],
  s2: [
    ["none", "Not sent"],
    ["sent", "Message sent"],
    ["overdue", "Deadline passed"],
    ["season2", "Season 2 club"],
    ["later", "Later season"],
    ["discord", "Discord only"],
    ["away", "Stepping away"],
    ["no_reply", "No reply"],
  ],
};

function wlGroupHeaderHtml(groups) {
  return `<tr class="wl-group-row">${groups
    .map((group) => `<th colspan="${group.cols}" class="wl-group-${group.id}">${group.label}</th>`)
    .join("")}</tr>`;
}

function wlColFilterRow(kinds) {
  return `<tr class="wl-col-filters">${kinds
    .map((kind, i) => {
      if (!kind || kind === "skip") return `<th class="wl-col-filter-cell"></th>`;
      return (
        `<th class="wl-col-filter-cell">` +
        `<select class="wl-col-filter" data-col="${i}" data-kind="${kind}" aria-label="Filter column ${i + 1}">` +
        `<option value="">All</option>` +
        `</select></th>`
      );
    })
    .join("")}</tr>`;
}

function wlCellFilterText(cell) {
  if (!cell) return "";
  const box = cell.querySelector('input[type="checkbox"]');
  if (box) return box.checked ? "yes" : "no";
  return (cell.innerText || "").replace(/\s+/g, " ").trim();
}

function wlFilterOptionLabel(value) {
  if (value === "yes") return "Yes";
  if (value === "no") return "No";
  return value;
}

function wlNumberFromCell(cell) {
  const text = wlCellFilterText(cell);
  if (!text || text === "—" || text === "-") return null;
  const n = Number(String(text).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function wlCellMatchesFilter(cell, kind, value) {
  if (!value) return true;
  const text = wlCellFilterText(cell);
  const lower = text.toLowerCase();
  if (kind === "values" || kind === "tick") return lower === value.toLowerCase();
  if (kind === "count") {
    const n = wlNumberFromCell(cell);
    const none = n == null || n <= 0;
    if (value === "none") return none;
    if (value === "high") return n != null && n >= 3;
    return !none;
  }
  if (kind === "curlogins") {
    const n = wlNumberFromCell(cell) || 0;
    if (value === "none") return n <= 0;
    if (value === "under4") return n > 0 && n < 4;
    return n >= 4;
  }
  if (kind === "money") {
    if (value === "warn") return lower === "warn";
    if (value === "charged") return text.startsWith("−") || text.startsWith("-");
    return !text || text === "—" || text === "0" || lower === "0";
  }
  if (kind === "opening") {
    const gate = Number(cell?.dataset?.friendliesGate || 0);
    const has = Number.isFinite(gate) && gate > 0;
    if (value === "friendlies") return has;
    if (value === "base") return !has && !!text && text !== "—";
    return !text || text === "—";
  }
  if (kind === "ratio") {
    if (!text || text === "—") return value === "empty";
    const match = text.match(/(\d+)\s*\/\s*(\d+)/);
    if (!match) return value === "empty";
    const proposed = Number(match[1]);
    const total = Number(match[2]);
    if (total <= 0) return value === "empty";
    if (proposed <= 0) return value === "none";
    if (proposed >= total) return value === "done";
    return value === "partial";
  }
  if (kind === "paid") {
    const owes = !!cell.querySelector(".owes-now");
    const countText = cell.querySelector(".wl-paid-count")?.textContent || text;
    const count = Number(String(countText).match(/(\d+)/)?.[1] || 0);
    if (value === "owes") return owes;
    if (value === "paid") return count > 0;
    return count <= 0 && !owes;
  }
  if (kind === "since") {
    if (!text || text === "—" || lower === "never") return value === "never";
    if (/\d+\s*w/.test(lower)) return value === "older";
    return value === "recent";
  }
  if (kind === "login") {
    const never = !text || text === "—" || lower === "never";
    return value === "never" ? never : !never;
  }
  if (kind === "discord") {
    if (!text || text === "—") return value === "missing";
    if (lower.includes("acct")) return value === "account";
    return value === "discord";
  }
  if (kind === "offset") {
    if (!text || text === "—") return value === "unknown";
    if (lower.includes("same")) return value === "uk";
    if (text.includes("+")) return value === "ahead";
    if (text.includes("-") || text.includes("−")) return value === "behind";
    return value === "unknown";
  }
  if (kind === "ip") {
    const missing = !text || text === "—";
    return value === "missing" ? missing : !missing;
  }
  if (kind === "shared") return lower.startsWith("yes") ? value === "yes" : value === "no";
  if (kind === "s1") {
    const num = cell.querySelector(".wl-s1-num");
    const numbered = !!(num && !num.classList.contains("empty") && /\d/.test(num.textContent || ""));
    if (value === "numbered") return numbered;
    if (value === "accepted") return lower.includes("accepted");
    if (value === "rejected") return lower.includes("rejected") || lower.includes("declined");
    if (value === "expired") return lower.includes("expired");
    if (value === "invited") return lower.includes("invited") || lower.includes("offered");
    if (value === "queued") return lower.includes("queued");
    return !numbered && !/accepted|rejected|declined|expired|invited|offered|queued/.test(lower);
  }
  if (kind === "s2") return (cell?.dataset?.s2 || "none") === value;
  return true;
}

function wlFillColFilterSelects(table, board) {
  if (!table) return;
  const rows = [...table.querySelectorAll("tbody tr[data-owner-id], tbody tr[data-discord-id]")];
  const headerRow = table.querySelectorAll("thead tr")[1];
  const savedMap = wlColFilters[board] || {};
  table.querySelectorAll("select.wl-col-filter").forEach((sel) => {
    const col = Number(sel.dataset.col);
    const kind = sel.dataset.kind || "values";
    const header = (headerRow?.children[col]?.innerText || "").replace(/\s+/g, " ").trim();
    if (header) {
      sel.setAttribute("aria-label", `Filter ${header}`);
      sel.title = `Filter ${header}`;
    }
    let options = WL_FILTER_OPTIONS[kind] || [];
    if (kind === "values" || kind === "tick") {
      const seen = new Set();
      for (const tr of rows) {
        const text = wlCellFilterText(tr.children[col]);
        if (text) seen.add(text);
      }
      const values = [...seen];
      if (kind === "tick") values.sort((a, b) => (a === "yes" ? -1 : 1));
      else values.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
      options = values.map((value) => [value, wlFilterOptionLabel(value)]);
    }
    const saved = savedMap[col] || "";
    sel.innerHTML =
      `<option value="">All</option>` +
      options
        .map(([value, label]) => `<option value="${escapeWl(value)}">${escapeWl(label)}</option>`)
        .join("");
    const allowed = options.some(([value]) => value === saved);
    sel.value = allowed ? saved : "";
    if (sel.value !== saved) savedMap[col] = sel.value;
  });
}

const WL_FREEZE_COLS = 8;

function pinOwnerBoard(root) {
  const table = root?.querySelector?.("table.wl-board-table");
  if (!table?.tHead) return;
  const headRows = [...table.tHead.rows];
  let top = 0;
  for (const row of headRows) {
    const height = row.getBoundingClientRect().height;
    for (const cell of row.cells) {
      cell.style.position = "sticky";
      cell.style.top = `${top}px`;
      cell.style.zIndex = "2";
      cell.classList.add("wl-sticky-head");
    }
    top += height;
  }
  const titleRow = headRows[1];
  if (!titleRow) return;
  let left = 0;
  const widths = [];
  const mark = (cell, end, layer) => {
    if (!cell || cell.colSpan > 1) return;
    cell.style.position = "sticky";
    cell.style.left = `${left}px`;
    cell.style.zIndex = layer;
    cell.classList.add("wl-sticky-col");
    cell.classList.toggle("wl-sticky-end", !!end);
  };
  for (let i = 0; i < WL_FREEZE_COLS && i < titleRow.cells.length; i += 1) {
    const width = titleRow.cells[i].getBoundingClientRect().width;
    widths.push(width);
    const end = i === WL_FREEZE_COLS - 1;
    mark(titleRow.cells[i], end, "8");
    mark(headRows[2]?.cells[i], end, "8");
    for (const body of table.tBodies) {
      for (const tr of body.rows) mark(tr.cells[i], end, "5");
    }
    left += width;
  }
  const group = headRows[0];
  if (group?.cells[0]) {
    group.cells[0].style.left = "0px";
    group.cells[0].style.zIndex = "8";
    group.cells[0].classList.add("wl-sticky-col");
  }
  if (group?.cells[1]) {
    const joinLeft = widths.slice(0, 7).reduce((sum, n) => sum + n, 0);
    group.cells[1].style.left = `${joinLeft}px`;
    group.cells[1].style.zIndex = "8";
    group.cells[1].classList.add("wl-sticky-col", "wl-sticky-end");
  }
  const visible = `${root.clientWidth}px`;
  root.querySelectorAll(".wl-section-label").forEach((el) => {
    el.style.width = visible;
    el.style.maxWidth = visible;
  });
  root._wlFitTopScroll?.();
}

function wireBoardTopScroll(root) {
  if (!root) return;
  let bar = root.previousElementSibling;
  if (!bar?.classList.contains("wl-board-topscroll")) {
    bar = document.createElement("div");
    bar.className = "wl-board-topscroll";
    bar.setAttribute("aria-label", "Scroll the board sideways");
    const spacer = document.createElement("div");
    bar.appendChild(spacer);
    root.parentNode.insertBefore(bar, root);
  }
  const spacer = bar.firstElementChild;
  root._wlFitTopScroll = () => {
    spacer.style.width = `${root.scrollWidth}px`;
  };
  root._wlFitTopScroll();
  if (root.dataset.topScrollWired) return;
  root.dataset.topScrollWired = "1";
  let lock = false;
  bar.addEventListener("scroll", () => {
    if (lock) return;
    lock = true;
    root.scrollLeft = bar.scrollLeft;
    lock = false;
  });
  root.addEventListener("scroll", () => {
    if (lock) return;
    lock = true;
    bar.scrollLeft = root.scrollLeft;
    lock = false;
  });
}

function wireBoardPan(root) {
  if (!root || root.dataset.panWired) return;
  root.dataset.panWired = "1";
  let pan = null;
  const end = (e) => {
    if (!pan || (e && pan.id !== e.pointerId)) return;
    pan = null;
    root.classList.remove("wl-panning");
  };
  root.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("input, button, select, a, textarea, label, .wl-drag-cell")) return;
    pan = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: root.scrollLeft,
      top: root.scrollTop,
      on: false,
    };
  });
  root.addEventListener("pointermove", (e) => {
    if (!pan || pan.id !== e.pointerId) return;
    const dx = e.clientX - pan.x;
    const dy = e.clientY - pan.y;
    if (!pan.on) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      pan.on = true;
      root.classList.add("wl-panning");
      try {
        root.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    root.scrollLeft = pan.left - dx;
    root.scrollTop = pan.top - dy;
  });
  root.addEventListener("pointerup", end);
  root.addEventListener("pointercancel", end);
}

let wlBoardPinWired = false;
function wireOwnerBoardPin(root) {
  wireBoardTopScroll(root);
  wireBoardPan(root);
  requestAnimationFrame(() => pinOwnerBoard(root));
  if (wlBoardPinWired) return;
  wlBoardPinWired = true;
  window.addEventListener("resize", () => {
    document
      .querySelectorAll("#wlAdminTableWrap, #wlArchivedTableWrap, #wlVisitorsTableWrap")
      .forEach((el) => pinOwnerBoard(el));
  });
}

function bindWlBoardFilters(root, board) {
  const table = root?.querySelector?.("table");
  if (!table) return;
  table.dataset.board = board;
  wlFillColFilterSelects(table, board);
  table.querySelectorAll(".wl-col-filter").forEach((input) => {
    input.addEventListener("change", () => {
      wlColFilters[board][input.dataset.col] = input.value;
      filterSeasonOwnerBoard();
    });
  });
}

function clearWlColumnFilters() {
  wlColFilters.main = {};
  wlColFilters.archived = {};
  wlColFilters.visitors = {};
  document.querySelectorAll("select.wl-col-filter").forEach((sel) => {
    sel.value = "";
  });
  filterSeasonOwnerBoard();
}

function rowMatchesColumnFilters(tr) {
  const table = tr.closest("table");
  if (!table) return true;
  for (const input of table.querySelectorAll(".wl-col-filter")) {
    const value = input.value.trim();
    if (!value) continue;
    if (!wlCellMatchesFilter(tr.children[Number(input.dataset.col)], input.dataset.kind, value)) {
      return false;
    }
  }
  return true;
}

function filterSeasonOwnerBoard(filterText) {
  const q = String(filterText ?? document.getElementById("wlBoardFilter")?.value ?? "")
    .trim()
    .toLowerCase();
  const roots = [
    document.getElementById("wlAdminTableWrap"),
    document.getElementById("wlOnBreakTableWrap"),
    document.getElementById("wlArchivedTableWrap"),
    document.getElementById("wlVisitorsTableWrap"),
  ].filter(Boolean);

  for (const wrap of roots) {
    wrap.querySelectorAll("tr[data-owner-id], tr[data-discord-id]").forEach((tr) => {
      const textMiss = q && !(tr.dataset.filterText || "").toLowerCase().includes(q);
      const colMiss = !rowMatchesColumnFilters(tr);
      tr.classList.toggle("wl-filter-hide", textMiss || colMiss);
    });
  }
}

function activitySortMetrics(row) {
  const act = row?.activity || {};
  const currentMonthLogins = Number(act.logins_current_month) || 0;
  const previousMonthLogins = Number(act.logins_previous_month) || 0;
  const totalLogins = Number(act.logins_total) || 0;
  const lastLoginMs = act.last_sign_in_at ? Date.parse(act.last_sign_in_at) || 0 : 0;
  const discordJoinMs = act.discord_joined_at ? Date.parse(act.discord_joined_at) || 0 : 0;
  return {
    currentMonthLogins,
    previousMonthLogins,
    totalLogins,
    lastLoginMs,
    discordJoinMs,
    demoteLastLogin: currentMonthLogins < 4,
  };
}

function compareRowsByActivitySort(a, b) {
  const aa = activitySortMetrics(a);
  const bb = activitySortMetrics(b);

  if (aa.demoteLastLogin !== bb.demoteLastLogin) {
    return aa.demoteLastLogin ? 1 : -1;
  }

  if (!aa.demoteLastLogin && aa.lastLoginMs !== bb.lastLoginMs) {
    return bb.lastLoginMs - aa.lastLoginMs;
  }
  if (aa.currentMonthLogins !== bb.currentMonthLogins) {
    return bb.currentMonthLogins - aa.currentMonthLogins;
  }
  if (aa.discordJoinMs !== bb.discordJoinMs) {
    if (!aa.discordJoinMs) return 1;
    if (!bb.discordJoinMs) return -1;
    return aa.discordJoinMs - bb.discordJoinMs;
  }
  if (aa.previousMonthLogins !== bb.previousMonthLogins) {
    return bb.previousMonthLogins - aa.previousMonthLogins;
  }
  if (aa.totalLogins !== bb.totalLogins) {
    return bb.totalLogins - aa.totalLogins;
  }
  if (aa.demoteLastLogin && aa.lastLoginMs !== bb.lastLoginMs) {
    return bb.lastLoginMs - aa.lastLoginMs;
  }

  const aTag = String(a?.owner_tag || "").toLowerCase();
  const bTag = String(b?.owner_tag || "").toLowerCase();
  if (aTag !== bTag) return aTag.localeCompare(bTag);

  return String(a?.email || "").localeCompare(String(b?.email || ""));
}

function season1QueueNum(row) {
  const n = Number(row?.season1_invite_queue_num);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function season1InviteIsRejected(row) {
  const response = String(row?.season1_invite_response || "").toLowerCase();
  if (response === "declined" || response === "rejected") return true;
  const status = String(row?.season1_invite_status || "").toLowerCase();
  return status === "declined" || status === "rejected";
}

/** Active Ko-fi supporters (including grace) pin to the top of each section. */
function rowIsSupporterPinned(row) {
  return !!(row?.is_supporter || row?.supporter_active);
}

function compareRowsBySeason1ThenActivity(a, b) {
  // Supporters stay at the top of their section; leave supporter → fall back into
  // the same Season 1 / activity order as everyone else.
  const aSup = rowIsSupporterPinned(a);
  const bSup = rowIsSupporterPinned(b);
  if (aSup !== bSup) return aSup ? -1 : 1;

  // Season 1 rejects sink to the bottom of their section.
  const aRejected = season1InviteIsRejected(a);
  const bRejected = season1InviteIsRejected(b);
  if (aRejected !== bRejected) return aRejected ? 1 : -1;

  const aN = season1QueueNum(a);
  const bN = season1QueueNum(b);
  if (aN != null && bN != null && aN !== bN) return aN - bN;
  if (aN != null && bN == null) return -1;
  if (aN == null && bN != null) return 1;
  return compareRowsByActivitySort(a, b);
}

function season1InviteDeadlineLabel(row) {
  if (row?.season1_invite_deadline_label) {
    return String(row.season1_invite_deadline_label);
  }
  if (row?.season1_invite_deadline_at) {
    return formatWlUkDateTime(row.season1_invite_deadline_at);
  }
  return "";
}

function season1InviteDeadlinePassed(row) {
  if (row?.season1_invite_deadline_passed === true) return true;
  if (row?.season1_invite_deadline_passed === false) return false;
  const deadline = row?.season1_invite_deadline_at;
  if (!deadline) return false;
  const t = Date.parse(deadline);
  return Number.isFinite(t) && t < Date.now();
}

/** Offered + past deadline + no member response — needs admin confirm. */
function season1InviteNeedsExpiryConfirm(row) {
  const response = String(row?.season1_invite_response || "").toLowerCase();
  if (response) return false;
  const status = String(row?.season1_invite_status || "").toLowerCase();
  if (status === "expired") return false;
  if (status !== "offered") return false;
  return season1InviteDeadlinePassed(row);
}

/** Season 1 invite lifecycle for admin markers. */
function season1InviteLane(row) {
  const lane = String(row?.season1_invite_lane || "").toLowerCase();
  return lane === "mass" ? "mass" : "priority";
}

function season1InviteMarker(row) {
  const num = season1QueueNum(row);
  const lane = season1InviteLane(row);
  const isMass = lane === "mass";
  const response = String(row?.season1_invite_response || "").toLowerCase();
  const status = String(row?.season1_invite_status || "").toLowerCase();
  const respondedAt = row?.season1_invite_responded_at
    ? formatWlUkDateTime(row.season1_invite_responded_at)
    : "";
  const deadline = season1InviteDeadlineLabel(row);
  const offeredAt = row?.season1_invite_offered_at
    ? formatWlUkDateTime(row.season1_invite_offered_at)
    : "";

  if (response === "accepted") {
    return {
      kind: "accepted",
      cellLabel: isMass ? "Accepted (Mass)" : "Accepted",
      tagLabel: isMass ? "S1 Mass Accepted" : "S1 Accepted",
      deadline: "",
      title: respondedAt
        ? `Accepted ${respondedAt}${isMass ? " (mass — behind priority by accept time)" : ""}`
        : isMass
          ? "Accepted Season 1 mass invite"
          : "Accepted Season 1 invite",
    };
  }
  if (response === "declined") {
    return {
      kind: "rejected",
      cellLabel: "Rejected",
      tagLabel: "S1 Rejected",
      deadline: "",
      title: respondedAt ? `Rejected ${respondedAt}` : "Rejected Season 1 invite",
    };
  }
  // Past deadline while still offered — surface until admin confirms a status.
  if (season1InviteNeedsExpiryConfirm(row)) {
    return {
      kind: "expired-pending",
      cellLabel: isMass ? "Expired Mass" : "Expired Invite",
      tagLabel: isMass ? "Expired Mass Invite" : "Expired Invite",
      deadline,
      needsConfirm: true,
      title: [
        "Season 1 invite deadline passed — confirm expired, or record accept/decline from DM",
        isMass ? "Mass invite" : "",
        offeredAt ? `Offered ${offeredAt}` : "",
        deadline ? `Deadline ${deadline}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }
  if (status === "offered") {
    return {
      kind: "invited",
      cellLabel: isMass ? "Mass Invite" : "Invited",
      tagLabel: isMass ? "S1 Mass Invited" : "S1 Invited",
      deadline,
      title: [
        isMass
          ? "Season 1 mass invite — joins behind priority by accept order"
          : "Season 1 invite sent — awaiting reply",
        offeredAt ? `Offered ${offeredAt}` : "",
        deadline ? `Deadline ${deadline}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    };
  }
  if (status === "expired") {
    return {
      kind: "expired",
      cellLabel: "Expired",
      tagLabel: "S1 Expired",
      deadline,
      title: deadline
        ? `Season 1 invite expired (deadline ${deadline})`
        : "Season 1 invite expired without a reply",
    };
  }
  if (num != null || status === "queued") {
    return {
      kind: "queued",
      cellLabel: "Queued",
      tagLabel: "S1 Queued",
      deadline: "",
      title: num != null ? `Queued as S1#${num} — not invited yet` : "Queued for Season 1",
    };
  }
  return null;
}

function season1TagMarkHtml(row) {
  const m = season1InviteMarker(row);
  if (!m) return "";
  return `<span class="wl-s1-tag-mark ${escapeWl(m.kind)}" title="${escapeWl(m.title)}">${escapeWl(m.tagLabel)}</span>`;
}

function formatSeason1StatusCell(row) {
  const num = season1QueueNum(row);
  const m = season1InviteMarker(row);
  const badge = m
    ? `<div class="wl-s1-badge ${
        m.kind === "accepted"
          ? "ok"
          : m.kind === "rejected"
            ? "bad"
            : m.kind === "invited"
              ? "offer"
              : m.kind === "expired-pending"
                ? "expired-pending"
                : m.kind === "expired"
                  ? "muted"
                  : "queued"
      }" title="${escapeWl(m.title)}">${escapeWl(m.cellLabel)}</div>`
    : "";
  const deadlineHtml =
    m?.deadline
      ? `<div class="wl-s1-deadline${
          m.kind === "expired-pending" || m.kind === "expired" ? " is-past" : ""
        }" title="${escapeWl(`Invite expires / expired: ${m.deadline}`)}">${escapeWl(
          m.deadline
        )}</div>`
      : "";
  const numHtml =
    num != null
      ? `<span class="wl-s1-num">${num}</span>`
      : `<span class="wl-s1-num empty">+</span>`;
  const tip = m?.title
    ? `${m.title}. Click to assign/clear Season 1 #.`
    : "Click to assign next Season 1 # (click again to clear and bump others)";
  return `<td class="wl-col-join" style="text-align:center;padding:4px 2px">
    <button type="button" class="wl-s1-cell" data-owner-id="${escapeWl(row.owner_id)}"
      title="${escapeWl(tip)}">
      ${numHtml}${badge}${deadlineHtml}
    </button>
  </td>`;
}

async function mergeSeason1InviteStatus(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const { data, error } = await supabase.rpc("admin_season1_invite_status_map");
  if (error) {
    console.warn("admin_season1_invite_status_map", error);
    return list;
  }
  const map = data && typeof data === "object" ? data : {};
  return list.map((row) => {
    const s1 = map[row.owner_id] || map[String(row.owner_id)] || null;
    if (!s1) return row;
    return {
      ...row,
      season1_invite_queue_num: s1.queue_num ?? null,
      season1_invite_status: s1.status ?? null,
      season1_invite_response: s1.response ?? null,
      season1_invite_offered_at: s1.offered_at ?? null,
      season1_invite_deadline_at: s1.deadline_at ?? null,
      season1_invite_deadline_label: s1.deadline_label ?? null,
      season1_invite_deadline_passed: s1.deadline_passed ?? null,
      season1_invite_responded_at: s1.responded_at ?? null,
      season1_invite_lane: s1.lane ?? null,
    };
  });
}

async function toggleSeason1QueueNumber(ownerId) {
  if (!ownerId) return;
  const btn = document.querySelector(`button.wl-s1-cell[data-owner-id="${ownerId}"]`);
  const hasNum = !!btn?.querySelector(".wl-s1-num:not(.empty)");
  if (hasNum) {
    if (!confirm("Clear this Season 1 queue number? Everyone below will move up one.")) {
      return;
    }
    setWlActionStatus("Clearing Season 1 #…");
    const { data, error } = await supabase.rpc("admin_season1_invite_clear_number", {
      p_owner_id: ownerId,
    });
    if (error) {
      const conflict =
        Number(error.code) === 409 ||
        /409|unique|duplicate|23505/i.test(
          String(error.message || "") + String(error.code || "")
        );
      setWlActionStatus(
        conflict
          ? "❌ Queue renumber conflict — run season1_invite_renumber_unique_409_20260924.sql in Supabase, then retry."
          : "❌ " + error.message,
        false
      );
      return;
    }
    setWlActionStatus(
      data?.cleared
        ? `✅ Cleared S1#${data.cleared_num} (bumped ${data.bumped || 0})`
        : "ℹ️ No Season 1 number on this row",
      true
    );
  } else {
    setWlActionStatus("Assigning Season 1 #…");
    const { data, error } = await supabase.rpc("admin_season1_invite_assign_next", {
      p_owner_id: ownerId,
    });
    if (error) {
      setWlActionStatus("❌ " + error.message, false);
      return;
    }
    setWlActionStatus(
      data?.already
        ? `ℹ️ Already S1#${data.queue_num}`
        : `✅ Assigned Season 1 #${data.queue_num}`,
      true
    );
  }
  await loadWaitingListAdmin();
}

/** Record Season 1 accept/decline when the owner replied by DM (not the link). */
async function markSeason1ResponseOnBehalf({
  ownerId,
  email,
  tag,
  decision,
  existingResponse = "",
}) {
  const label = [tag, email].filter(Boolean).join(" — ") || ownerId;
  const verb = decision === "accepted" ? "accepted" : "declined";
  if (
    !confirm(
      `Mark ${label} as Season 1 ${verb}?\n\nUse this when they confirmed by DM (not the invite link).`
    )
  ) {
    return;
  }
  let force = false;
  const prev = String(existingResponse || "").toLowerCase();
  if (prev && prev !== verb) {
    if (
      !confirm(
        `They already show as "${prev}". Overwrite with ${verb}?`
      )
    ) {
      return;
    }
    force = true;
  } else if (prev === verb) {
    setWlActionStatus(`ℹ️ Already marked ${verb}`, true);
    return;
  }

  setWlActionStatus(`Recording Season 1 ${verb} for ${label}…`);
  const { data, error } = await supabase.rpc(
    "admin_season1_invite_respond_on_behalf",
    {
      p_owner_id: ownerId,
      p_decision: decision,
      p_force: force,
      p_note: "Recorded from Discord DM",
    }
  );
  if (error) {
    const detail = [error.message, error.details, error.hint]
      .filter(Boolean)
      .join(" — ");
    setWlActionStatus("❌ " + detail, false);
    console.warn("admin_season1_invite_respond_on_behalf", error);
    return;
  }
  if (data?.already) {
    setWlActionStatus(
      `ℹ️ Already ${data.response} — choose again and confirm overwrite if needed`,
      true
    );
    return;
  }
  setWlActionStatus(
    `✅ Marked Season 1 ${data?.response || verb} (on behalf)`,
    true
  );
  await loadWaitingListAdmin();
}

function tickedBoardPicks() {
  const boxes = [
    ...document.querySelectorAll(
      "#wlAdminTableWrap .wl-row-pick:checked, #wlArchivedTableWrap .wl-row-pick:checked, #wlVisitorsTableWrap .wl-row-pick:checked"
    ),
  ].filter((box) => !box.closest("tr")?.classList.contains("wl-filter-hide"));
  return {
    ownerIds: boxes.map((box) => box.dataset.id).filter(Boolean),
    discordIds: boxes.map((box) => box.dataset.discord).filter(Boolean),
  };
}

async function applyTickedSeason1Status() {
  const action = document.getElementById("wlBulkS1")?.value || "";
  const { ownerIds, discordIds } = tickedBoardPicks();
  const ids = ownerIds.concat(discordIds);
  if (!action) {
    setWlActionStatus("Choose an action for the ticked rows.", false);
    return;
  }
  if (!ids.length) {
    setWlActionStatus("Tick one or more rows first.", false);
    return;
  }
  const season2Bulk = {
    s2_sent: ["sent", "mark the Season 2 message sent, with a one-week deadline from now"],
    s2_season2: ["season2", "mark Season 2 club"],
    s2_later: ["later", "mark later season"],
    s2_discord: ["discord", "mark Discord only"],
    s2_away: ["away", "mark stepping away"],
    s2_no_reply: ["no_reply", "mark no reply"],
    s2_clear: ["", "clear the Season 2 check"],
  };
  const season2Action = season2Bulk[action];
  const label = season2Action
    ? season2Action[1]
    : action === "clear"
      ? "clear the Season 1 status"
      : action === "accepted"
        ? "mark Season 1 accepted"
        : action === "declined"
          ? "mark Season 1 declined"
          : "";
  if (!label) {
    setWlActionStatus("Choose an action for the ticked rows.", false);
    return;
  }
  if (!season2Action && !ownerIds.length) {
    setWlActionStatus(
      "Those ticked rows have no GPSL account. Season 1 applies to owners and archived accounts.",
      false
    );
    return;
  }
  const visitorNote =
    !season2Action && discordIds.length
      ? `\n\n${discordIds.length} visitor row${discordIds.length === 1 ? "" : "s"} have no GPSL account and will be left as they are.`
      : "";
  const applyCount = season2Action ? ids.length : ownerIds.length;
  if (
    !confirm(
      `${label} on ${applyCount} ticked row${applyCount === 1 ? "" : "s"}?${visitorNote}`
    )
  ) {
    return;
  }

  setWlActionStatus(`Updating ${applyCount} row${applyCount === 1 ? "" : "s"}…`);
  let done = 0;
  const failed = [];
  const targets = season2Action
    ? [
        ...ownerIds.map((ownerId) => ({ ownerId, discordId: "" })),
        ...discordIds.map((discordId) => ({ ownerId: "", discordId })),
      ]
    : ownerIds.map((ownerId) => ({ ownerId, discordId: "" }));
  for (const target of targets) {
    const { error } = season2Action
      ? await saveSeason2Check(target.ownerId, target.discordId, season2Action[0])
      : action === "clear"
        ? await supabase.rpc("admin_season1_invite_clear_response", { p_owner_id: target.ownerId })
        : await supabase.rpc("admin_season1_invite_respond_on_behalf", {
            p_owner_id: target.ownerId,
            p_decision: action,
            p_force: true,
            p_note: "Recorded from the season owner board",
          });
    if (error) failed.push(error.message);
    else done += 1;
  }
  const select = document.getElementById("wlBulkS1");
  if (select) select.value = "";
  const pickAll = document.getElementById("wlPickVisible");
  if (pickAll) pickAll.checked = false;
  if (failed.length) {
    setWlActionStatus(
      `Updated ${done}. ${failed.length} failed: ${failed[0]}`,
      false
    );
  } else {
    setWlActionStatus(
      `✅ Updated ${done} row${done === 1 ? "" : "s"}.`,
      true
    );
  }
  await loadWaitingListAdmin();
}

/** Wipe Season 1 accepted / rejected. Queue number stays. */
async function clearSeason1InviteStatus({ ownerId, email, tag, existingResponse = "" }) {
  const label = [tag, email].filter(Boolean).join(" — ") || ownerId;
  const prev = String(existingResponse || "").toLowerCase();
  if (
    !confirm(
      `Clear the Season 1 status for ${label}?\n\nAccepted or rejected comes off. Their queue number stays.`
    )
  ) {
    return;
  }
  setWlActionStatus(`Clearing Season 1 status for ${label}…`);
  const { data, error } = await supabase.rpc("admin_season1_invite_clear_response", {
    p_owner_id: ownerId,
  });
  if (error) {
    const detail = [error.message, error.details, error.hint].filter(Boolean).join(" — ");
    setWlActionStatus("❌ " + detail, false);
    return;
  }
  if (data?.already) {
    setWlActionStatus(`ℹ️ ${label} has no Season 1 accepted or rejected status`, true);
    return;
  }
  const was = data?.prev_response || prev || "status";
  setWlActionStatus(`✅ Cleared Season 1 ${was} for ${label}`, true);
  await loadWaitingListAdmin();
}

/** Confirm an offered invite whose deadline has passed (no member response). */
async function markSeason1InviteExpired({ ownerId, email, tag }) {
  const label = [tag, email].filter(Boolean).join(" — ") || ownerId;
  if (
    !confirm(
      `Confirm Season 1 invite expired for ${label}?\n\nUse this when the 48h deadline passed and they did not reply. Or use Mark S1 accepted/declined if they replied by DM.`
    )
  ) {
    return;
  }
  setWlActionStatus(`Confirming Season 1 expired for ${label}…`);
  const { data, error } = await supabase.rpc("admin_season1_invite_mark_expired", {
    p_owner_id: ownerId,
  });
  if (error) {
    const detail = [error.message, error.details, error.hint]
      .filter(Boolean)
      .join(" — ");
    setWlActionStatus("❌ " + detail, false);
    console.warn("admin_season1_invite_mark_expired", error);
    return;
  }
  if (data?.already && data?.response) {
    setWlActionStatus(
      `ℹ️ Already ${data.response} — highlight clears on reload`,
      true
    );
    await loadWaitingListAdmin();
    return;
  }
  if (data?.already) {
    setWlActionStatus(`ℹ️ Already marked expired`, true);
    await loadWaitingListAdmin();
    return;
  }
  setWlActionStatus(`✅ Confirmed Season 1 expired`, true);
  await loadWaitingListAdmin();
}

async function inviteOwnerToSeason1({
  ownerId,
  email,
  tag,
  alreadyInvited = false,
  lane = "priority",
}) {
  const label = [tag, email].filter(Boolean).join(" — ") || ownerId;
  const isMass = String(lane || "").toLowerCase() === "mass";
  const confirmMsg = isMass
    ? alreadyInvited
      ? `Re-send Season 1 mass invite to ${label}?\n\nRefreshes 48h deadline. They still join behind priority invites, ordered by who accepts first.`
      : `Mass-invite ${label} to Season 1?\n\nNo S1# needed. They join behind reserved (priority) places, ordered by who accepts first. 48h to reply.`
    : alreadyInvited
      ? `Re-send Season 1 invite to ${label}?\n\nThis refreshes their 48h deadline and sends inbox + Discord again (delivery repair).`
      : `Invite ${label} to Season 1?\n\nThey get 48 hours to accept (email + Discord news + inbox). Requires an S1# first.`;
  if (!confirm(confirmMsg)) {
    return;
  }
  setWlActionStatus(
    alreadyInvited
      ? `Re-sending Season 1 ${isMass ? "mass " : ""}invite to ${label}…`
      : `Sending Season 1 ${isMass ? "mass " : ""}invite to ${label}…`
  );
  // Prefer short RPC names; fall back to longer aliases.
  let data = null;
  let error = null;
  const primaryRpc = isMass ? "admin_s1_invite_send_mass" : "admin_s1_invite_send";
  const fallbackRpc = isMass
    ? "admin_season1_invite_send_mass"
    : "admin_season1_invite_send";
  ({ data, error } = await supabase.rpc(primaryRpc, { p_owner_id: ownerId }));
  if (
    error &&
    /404|not found|PGRST202|Could not find the function/i.test(
      String(error.message || "") + String(error.code || "")
    )
  ) {
    ({ data, error } = await supabase.rpc(fallbackRpc, { p_owner_id: ownerId }));
  }
  if (error) {
    const msg = String(error.message || "");
    const details = String(error.details || "");
    const hint = String(error.hint || "");
    const code = String(error.code || "");
    const is404 =
      /404|not found|PGRST202|Could not find the function/i.test(
        msg + details + hint + code
      );
    console.error(`Season 1 invite RPC failed: ${msg}${details ? ` | ${details}` : ""}${hint ? ` | ${hint}` : ""}`, {
      message: msg,
      details,
      hint,
      code,
      lane: isMass ? "mass" : "priority",
      error,
    });
    setWlActionStatus(
      `❌ ${msg}` +
        (hint ? ` (${hint})` : "") +
        (is404
          ? isMass
            ? " — run season1_invite_mass_lane_20260926.sql in Supabase, then hard-refresh."
            : " — run season1_invite_send_rpc_fix_404_20260923.sql in Supabase (final SELECT must show 2 rows), then hard-refresh."
          : /queue number|Assign a Season/i.test(msg)
            ? " — click the S1# cell first."
            : /clear the number|S1#/i.test(msg)
              ? " — clear their S1# first, or use Invite to season 1."
              : ""),
      false
    );
    return;
  }
  let mailNote = "";
  if (data?.email_outbox_id) {
    try {
      const { data: mailData, error: mailErr } = await supabase.functions.invoke(
        "season1-invite-mail",
        { body: { outbox_id: data.email_outbox_id } }
      );
      if (mailErr) mailNote = ` · email pending (${mailErr.message})`;
      else if (mailData?.skipped) mailNote = " · email queued (set RESEND_API_KEY to send)";
      else if (mailData?.ok) mailNote = " · email sent";
    } catch (e) {
      mailNote = ` · email pending (${e.message || "edge error"})`;
    }
  }
  let discordNote = "";
  try {
    const { data: feedData, error: feedErr } = await supabase.functions.invoke(
      "discord-sky-feed",
      { body: {} }
    );
    if (feedErr) {
      discordNote = ` · Discord pending (${feedErr.message})`;
    } else {
      const posted =
        Number(feedData?.posted) ||
        Number(feedData?.posted_news) ||
        Number(feedData?.news) ||
        0;
      discordNote =
        posted > 0
          ? ` · Discord news posted (${posted})`
          : " · Discord queue flushed";
    }
  } catch (e) {
    discordNote = ` · Discord pending (${e.message || "edge error"})`;
  }
  setWlActionStatus(
    `✅ Season 1 ${isMass ? "mass " : ""}invite${data?.resent ? " re-sent" : ""} → ${data?.owner_tag || label} (deadline ${data?.deadline_label || "48h"})${mailNote}${discordNote}`,
    true
  );
  await loadWaitingListAdmin();
}


async function recordUnplayedSnapshots() {
  const btn = document.getElementById("wlRecordUnplayedBtn");
  if (btn) btn.disabled = true;
  setStatus(
    "wlActionStatus",
    "Recording unplayed counts for locked months (+ current)… Do this before simulating leftovers."
  );
  try {
    const { data, error } = await supabase.rpc("admin_record_unplayed_snapshots", {
      p_include_current_month: true,
      p_force: false,
    });
    if (error) throw error;
    if (data?.ok === false) {
      throw new Error(data?.error || "Record failed");
    }
    const months = Array.isArray(data?.months) ? data.months : [];
    const results = Array.isArray(data?.results) ? data.results : [];
    const inserted = results.reduce((n, r) => n + (Number(r?.inserted) || 0), 0);
    setStatus(
      "wlActionStatus",
      `Recorded unplayed for ${months.length || 0} month(s)${
        months.length ? ` (${months.join(", ")})` : ""
      }. New club rows: ${inserted}. Existing snapshots kept.`,
      true
    );
    await loadWaitingListAdmin();
  } catch (err) {
    const msg = String(err?.message || err);
    const hint = /admin_record_unplayed_snapshots|PGRST202|42883/i.test(msg)
      ? " Run supabase/sql/patches/club_unplayed_month_snapshots_20260911.sql first."
      : "";
    setStatus("wlActionStatus", `❌ ${msg}.${hint}`, false);
  } finally {
    if (btn) btn.disabled = false;
  }
}

const QUAL_STAGE_LABEL = {
  who_you_are: "Who you are",
  friendlies: "Five friendlies",
  record: "Record friendly 5",
  with_staff: "With staff",
  waiting_list: "Waiting list",
  handpick: "Handpick",
};

function qualifyingWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB");
}

function qualifyingBoardWhere(r) {
  const bits = [];
  const stage = r.stage;
  if (stage === "who_you_are") {
    if (!r.tag_done) bits.push("Tag not set");
    if (!Number(r.availability_slots)) bits.push("Times not set");
    if (Number(r.friendly_count) > 0) bits.push(`${Number(r.friendly_count)} friendlies held`);
  } else if (stage === "friendlies") {
    const due = qualifyingWhen(r.friendly_deadline);
    if (due) bits.push(`Friendlies by ${due}`);
  } else if (stage === "record") {
    if (r.video_status === "rejected") bits.push("Last film sent back");
    const due = qualifyingWhen(r.video_deadline);
    if (due) bits.push(`Film by ${due}`);
  } else if (stage === "with_staff") {
    bits.push("Film in for review");
  } else if (stage === "waiting_list") {
    bits.push("Approved");
  } else if (stage === "handpick") {
    if (r.handpick_club) bits.push(r.handpick_club);
    const due = qualifyingWhen(r.handpick_due_at);
    if (due) bits.push(`Until ${due}`);
  }
  if (Number(r.reset_count) > 0) bits.push(`Restarted ${Number(r.reset_count)}`);
  return bits.join(" · ");
}

function qualifyingCellsHtml(q) {
  if (!q) {
    return `<td class="wl-col-qualifying" style="color:#555">—</td><td class="num" style="color:#555">—</td><td style="color:#555">—</td>`;
  }
  const stage = QUAL_STAGE_LABEL[q.stage] || q.stage || "—";
  const where = qualifyingBoardWhere(q);
  const n = Number(q.friendly_count) || 0;
  return (
    `<td class="wl-col-qualifying">${escapeWl(stage)}</td>` +
    `<td class="num">${n}/5</td>` +
    `<td>${where ? escapeWl(where) : "—"}</td>`
  );
}

function clubMoveMarkHtml(row) {
  const n = Number(row?.club_moves) || 0;
  return `<span class="tag" style="margin-left:6px;" title="Times an admin has moved this owner onto a new club. Personal wealth stays. The old club is emptied. The new club’s bank resets.">Moves ${n}</span>`;
}

function qualifyingSkipCell(row) {
  const waived = !!row?.qualifying_waived;
  const q = row?.qualifying;
  const through =
    q?.video_status === "approved" ||
    q?.stage === "waiting_list" ||
    q?.stage === "handpick";
  const canTrack = q && row?.owner_id && !row?.club_short_name && !through;
  const track = canTrack
    ? `<div><button type="button" class="button secondary wl-qual-fast" data-id="${escapeWl(row.owner_id)}" data-tag="${escapeWl(row.owner_tag || "")}" title="Mark five friendlies played and the video approved. Mid-season they can handpick. Between seasons they join the club auction." style="margin-top:4px;padding:2px 6px;font-size:11px">Fast track</button></div>`
    : "";
  return `<td class="wl-col-qualifying" style="text-align:center"><input type="checkbox" class="wl-qual-waive" data-id="${escapeWl(row?.owner_id || "")}" title="Skip qualifying. They can take a club, and move from one club to another, without the friendlies and the video." ${waived ? "checked" : ""}>${track}</td>`;
}

const SEASON2_CHECK_OPTIONS = [
  ["", "Not sent"],
  ["sent", "Message sent"],
  ["season2", "Season 2 club"],
  ["later", "Later season"],
  ["discord", "Discord only"],
  ["away", "Stepping away"],
  ["no_reply", "No reply"],
];

function season2CheckMessage(tag, deadlineIso) {
  const who = tag || "there";
  const by = formatWlUkDateTime(deadlineIso);
  return `Hi ${who},

Quick check before Season 2, so I know who to plan for.

Will you be active in Discord for Season 2, or are you looking at a later season?

And do you want to take a club for Season 2, or keep that for a future season? Taking a club for Season 2 means qualifying first, then a club.

A short reply is enough. One of these covers it:

- Season 2: active in Discord, and I want to qualify and take a club
- Later season: I want to take part, just not Season 2
- Discord only: active for Season 2, no club yet
- Stepping away

Please reply by ${by}. That is one week from this message.`;
}

function season2CheckCell(row) {
  const status = String(row?.season2_check_status || "");
  const deadline = row?.season2_check_deadline_at || "";
  const overdue = status === "sent" && deadline && Date.parse(deadline) < Date.now();
  const filter = overdue ? "overdue" : status || "none";
  const options = SEASON2_CHECK_OPTIONS.map(
    ([value, label]) =>
      `<option value="${value}"${value === status ? " selected" : ""}>${label}</option>`
  ).join("");
  const when = deadline
    ? overdue
      ? `<div class="unplayed-warn" title="One week from when the message was marked sent">Passed ${escapeWl(formatWlUkDateTime(deadline))}</div>`
      : `<div class="muted" title="One week from when the message was marked sent">By ${escapeWl(formatWlUkDateTime(deadline))}</div>`
    : "";
  const ownerId = row?.owner_id || "";
  const discordId = ownerId ? "" : row?.discord_user_id || "";
  return `<td class="wl-s2" data-s2="${filter}" style="min-width:148px">
    <select class="wl-s2-status" data-id="${escapeWl(ownerId)}" data-discord="${escapeWl(discordId)}" data-deadline="${escapeWl(deadline)}" aria-label="Season 2 check">${options}</select>
    ${when}
    <button type="button" class="button secondary wl-s2-copy" data-id="${escapeWl(ownerId)}" data-discord="${escapeWl(discordId)}" data-tag="${escapeWl(row?.owner_tag || "")}" data-status="${escapeWl(status)}" data-deadline="${escapeWl(deadline)}" title="Copy the Discord message. The reply date is one week from when it is marked sent." style="margin-top:4px;padding:2px 6px;font-size:11px">Copy DM</button>
  </td>`;
}

function wlBoardScrollPos(tableWrap) {
  return {
    top: tableWrap?.scrollTop || 0,
    left: tableWrap?.scrollLeft || 0,
    pageX: window.scrollX,
    pageY: window.scrollY,
  };
}

function restoreWlBoardScroll(tableWrap, pos) {
  if (!tableWrap || !pos) return;
  tableWrap.scrollTop = pos.top;
  tableWrap.scrollLeft = pos.left;
  window.scrollTo(pos.pageX, pos.pageY);
}

async function loadWaitingListAdmin() {
  const tableWrap = document.getElementById("wlAdminTableWrap");
  if (!tableWrap) return;

  const scrollPos = wlBoardScrollPos(tableWrap);
  const hadTable = !!tableWrap.querySelector("table");
  if (!hadTable) {
    tableWrap.innerHTML = "<p class='note'>Loading…</p>";
  }
  await loadOwnerHolidayStatusMap({ force: true });
  const [boardRes, activityRes, timezoneMap, supporterRes, paidRes, fineRes, handpickRes, qualRes, waiverRes, moveRes, season2Res, openingRes] =
    await Promise.all([
      supabase.rpc("waiting_list_admin"),
      fetchOwnerActivityById(),
      fetchOwnerTimezoneMap(),
      supabase.rpc("admin_owner_supporter_map"),
      supabase.rpc("admin_supporter_payments_map", { p_year: supporterPayYear }),
      supabase.rpc("admin_owner_board_fine_forecast"),
      supabase.rpc("admin_handpick_intake_map"),
      supabase.rpc("admin_qualifying_progress"),
      supabase.rpc("admin_owner_qualifying_waiver_map"),
      supabase.rpc("admin_owner_club_move_counts"),
      supabase.rpc("admin_owner_season2_check_map"),
      supabase.rpc("admin_member_opening_balance_map"),
    ]);
  window.__wlHandpickMap =
    handpickRes.error || !handpickRes.data || typeof handpickRes.data !== "object"
      ? {}
      : handpickRes.data;
  const openingMap =
    openingRes.error || !openingRes.data || typeof openingRes.data !== "object"
      ? {}
      : openingRes.data;
  const applyOpeningBalance = (row) => {
    if (!row?.owner_id || row.has_club) return row;
    const hit =
      openingMap[row.owner_id] ||
      openingMap[String(row.owner_id)] ||
      null;
    if (!hit) return row;
    if (row.opening_balance == null && hit.opening_balance != null) {
      row.opening_balance = hit.opening_balance;
    }
    if (row.pending_friendlies_gate == null && hit.pending_friendlies_gate != null) {
      row.pending_friendlies_gate = hit.pending_friendlies_gate;
    }
    if (row.pending_starting_balance == null && hit.pending_starting_balance != null) {
      row.pending_starting_balance = hit.pending_starting_balance;
    }
    return row;
  };
  const supporterMap =
    supporterRes.error || !supporterRes.data || typeof supporterRes.data !== "object"
      ? {}
      : supporterRes.data;
  supporterMapById = supporterMap;
  applySupporterPaidData(paidRes);

  if (boardRes.error) {
    tableWrap.innerHTML = `<p class="note" style="color:#f88">❌ ${boardRes.error.message} — run waiting_list_priority_board_20260829.sql</p>`;
    restoreWlBoardScroll(tableWrap, scrollPos);
    await loadArchivedOwnersSection();
    await loadDiscordVisitorsSection();
    wireWlBoardScrollSync();
    return;
  }

  const data = boardRes.data;
  const activityById = activityRes.byId;
  const videoByClub = activityRes.videoByClub || new Map();
  const homePropByClub = activityRes.homePropByClub || new Map();
  const prevLabel = activityRes.previousLabel || "Prev month";
  const curLabel = activityRes.currentLabel || "Current month";
  const nextMonthLabel = activityRes.nextMonthLabel || "Next month";
  const fineByClub =
    !fineRes.error && fineRes.data?.by_club && typeof fineRes.data.by_club === "object"
      ? fineRes.data.by_club
      : {};
  const fineLockLabel =
    fineRes.data?.lock_month_label || fineRes.data?.lock_month || "month lock";

  const withActivity = (r) => {
    const act = activityById.get(r.owner_id) || null;
    const clubKey = String(r.club_short_name || act?.club_short_name || "")
      .trim()
      .toUpperCase();
    const vid = clubKey ? videoByClub.get(clubKey) : null;
    const homeProp = clubKey ? homePropByClub.get(clubKey) : null;
    const fines = clubKey ? fineByClub[clubKey] || null : null;
    const fineFields = {
      fine_month_lock_amount: fines?.month_lock_amount ?? 0,
      fine_month_lock_count: fines?.month_lock_count ?? 0,
      fine_month_lock_detail: fines?.month_lock_detail || "",
      fine_season_total: fines?.season_total ?? 0,
      fine_season_count: fines?.season_count ?? 0,
    };
    const supp = supporterMap[r.owner_id] || supporterMap[String(r.owner_id)] || {};
    return {
      ...r,
      activity: {
        ...(act || {}),
        video_late_count: vid?.video_late_count ?? act?.video_late_count ?? 0,
        video_failed_count: vid?.video_failed_count ?? act?.video_failed_count ?? 0,
        result_enter_late_count: vid?.result_enter_late_count ?? act?.result_enter_late_count ?? 0,
        result_confirm_late_count: vid?.result_confirm_late_count ?? act?.result_confirm_late_count ?? 0,
        home_prop_proposed: homeProp?.proposed ?? null,
        home_prop_total: homeProp?.total ?? null,
        ...fineFields,
      },
      security: activityRes.securityById.get(r.owner_id) || null,
      owner_timezone: timezoneMap.get(r.owner_id) || "",
      video: vid || { video_late_count: 0, video_failed_count: 0 },
      home_proposals: homeProp || null,
      fines: fines || {
        month_lock_amount: 0,
        month_lock_count: 0,
        month_lock_detail: "",
        season_total: 0,
        season_count: 0,
      },
      is_supporter: !!supp.is_supporter,
      supporter_active: !!supp.supporter_active,
      supporter_grace_until: supp.supporter_grace_until || null,
      supporter_renewal_due_on: supp.supporter_renewal_due_on || null,
      renewal_leeway_until: supp.renewal_leeway_until || null,
      renewal_status: supp.renewal_status || (supp.supporter_renewal_due_on ? "ok" : "unset"),
      paid_months: supporterPaidMonths(r.owner_id),
      holiday:
        r.has_club || r.list_kind === "club_owner"
          ? ownerHolidayStatusForClub(clubKey)
          : null,
    };
  };

  const priority = (data?.priority || data?.waiting || []).map((r) =>
    withActivity({
      ...r,
      has_club: !!r.has_club || r.list_kind === "club_owner",
      invited_auction: false,
    })
  );
  const invited = (data?.invited_to_auction || []).map((r) =>
    withActivity({
      ...r,
      position: null,
      tier: "—",
      invited_auction: true,
      has_club: false,
    })
  );
  {
    const [p2, i2] = await Promise.all([
      mergeSeason1InviteStatus(priority),
      mergeSeason1InviteStatus(invited),
    ]);
    priority.splice(0, priority.length, ...p2);
    invited.splice(0, invited.length, ...i2);
  }
  const waiverMap =
    waiverRes.error || !waiverRes.data || typeof waiverRes.data !== "object"
      ? {}
      : waiverRes.data;
  const moveMap =
    moveRes.error || !moveRes.data || typeof moveRes.data !== "object"
      ? {}
      : moveRes.data;
  const season2Map =
    season2Res.error || !season2Res.data || typeof season2Res.data !== "object"
      ? {}
      : season2Res.data;
  const applyWaiver = (row) => {
    row.qualifying_waived = !!waiverMap[row.owner_id];
    row.club_moves = Number(moveMap[row.owner_id]) || 0;
    const check = season2Map[row.owner_id] || season2Map[String(row.owner_id)] || null;
    row.season2_check_status = check?.status || "";
    row.season2_check_sent_at = check?.sent_at || null;
    row.season2_check_deadline_at = check?.deadline_at || null;
    return row;
  };
  const qualList = Array.isArray(qualRes?.data) ? qualRes.data : [];
  const qualById = new Map(qualList.map((q) => [q.owner_id, q]));
  for (const row of [...priority, ...invited]) {
    row.qualifying = qualById.get(row.owner_id) || null;
    applyWaiver(row);
    applyOpeningBalance(row);
  }
  const onBoard = new Set([...priority, ...invited].map((row) => row.owner_id));
  const qualOnly = await mergeSeason1InviteStatus(
    qualList
      .filter((q) => q?.owner_id && !onBoard.has(q.owner_id))
      .map((q) =>
        applyOpeningBalance(
          withActivity({
            owner_id: q.owner_id,
            owner_tag: q.owner_tag,
            email: q.email || "",
            status: QUAL_STAGE_LABEL[q.stage] || q.stage || "qualifying",
            tier: "—",
            has_club: false,
            invited_auction: false,
            qualifying: q,
            qualifying_only: true,
          })
        )
      ).map(applyWaiver)
  );
  const rows = [...priority, ...invited];
  const ownerRows = priority.filter((r) => r.has_club).sort(compareRowsBySeason1ThenActivity);
  const waitingRows = [...priority.filter((r) => !r.has_club), ...qualOnly].sort(
    compareRowsBySeason1ThenActivity
  );
  invited.sort(compareRowsBySeason1ThenActivity);
  const waitingCombined = [...invited, ...waitingRows].map((row, index) => ({
    ...row,
    displayPosition: index + 1,
  }));
  const waitingCount = waitingCombined.length;
  const ownerCount = ownerRows.length;
  const auctionTotal = invited.length;
  const liveTotal = rows.filter((r) => !!r.confirmed_live_season).length;
  const activityHint = activityRes.error
    ? ` Activity unavailable: ${activityRes.error.message}.`
    : "";

  const snapMonths = Number(activityRes.snapshotMonths || 0);
  const snapNote =
    snapMonths > 0
      ? ` · ${snapMonths} month(s) snapshotted`
      : " · no month snapshots yet — click Record unplayed before simming leftovers";
  const homePropHint = activityRes.homePropError
    ? ` · H prop unavailable (run admin_next_month_home_proposals_20261019.sql)`
    : "";
  const fineHint = fineRes.error
    ? ` · Fines unavailable (run admin_owner_board_fine_forecast_20261021.sql)`
    : "";
  const season2Hint = season2Res.error
    ? ` · Season 2 check unavailable (${season2Res.error.message})`
    : "";

  const colSpan = 38;
  const sectionRow = (label) =>
    `<tr class="wl-section"><td colspan="${colSpan}"><div class="wl-section-label">${label}</div></td></tr>`;
  const noteRow = (label) =>
    `<tr class="wl-section-note"><td colspan="${colSpan}"><div class="wl-section-label">${label}</div></td></tr>`;
  let overallIndex = 0;

  let html =
    wlBoardTableOpen() +
    wlMainColgroupHtml() +
    `<thead>` +
    wlMainBoardHeadHtml({
      prevLabel,
      curLabel,
      nextLabel: nextMonthLabel,
      fineLockLabel,
      auctionHead: `Auction<br><span id="wlAuctionTotal" style="color:#ff9900">${auctionTotal}</span><span style="color:#888;font-weight:normal"> invited</span>`,
      liveHead: `Live<br><span id="wlLiveTotal" style="color:#ff9900">${liveTotal}</span><span style="color:#888;font-weight:normal"> / ${rows.length}</span>`,
      paidYear: supporterPayData.year,
    }) +
    `</thead><tbody id="wlPriorityTbody">`;

  html += sectionRow(
    `Owners (${ownerCount}). Current club owners. Drag sets season priority with the waiting list.${escapeWl(activityHint)}${escapeWl(snapNote)}${escapeWl(homePropHint)}${escapeWl(fineHint)}${escapeWl(season2Hint)}`
  );
  if (!ownerCount) {
    html += noteRow("No club owners on the board.");
  } else {
    for (let i = 0; i < ownerRows.length; i += 1) {
      overallIndex += 1;
      const row = ownerRows[i];
      html += renderWaitingListAdminRow(row, {
        invited: false,
        section: "owners",
        sectionIndex: i + 1,
        overallIndex,
      });
    }
  }

  html += sectionRow(
    `Waiting list (${waitingCount}` +
      (auctionTotal ? `, ${auctionTotal} invited to auction` : "") +
      `${qualOnly.length ? `, ${qualOnly.length} still qualifying` : ""}` +
      `). Qualifying accounts are in this list. Stage, Friendlies, and Where show how far they are. Film review is on <a href="admin_qualifying.html">Qualifying videos</a>. Reset owners stay at the top.`
  );
  if (qualRes?.error) {
    html += noteRow(`Qualifying progress did not load. ${escapeWl(qualRes.error.message)}`);
  }
  if (!waitingCombined.length) {
    html += noteRow("No one on the waiting list.");
  } else {
    for (let i = 0; i < waitingCombined.length; i += 1) {
      overallIndex += 1;
      const row = waitingCombined[i];
      html += renderWaitingListAdminRow(row, {
        invited: !!row.invited_auction,
        section: row.qualifying_only ? "qualifying" : "waiting",
        sectionIndex: i + 1,
        overallIndex,
      });
    }
  }

  html += "</tbody></table>";
  tableWrap.innerHTML = html;
  restoreWlBoardScroll(tableWrap, scrollPos);
  requestAnimationFrame(() => restoreWlBoardScroll(tableWrap, scrollPos));

  const filterEl = document.getElementById("wlBoardFilter");
  bindWlBoardFilters(tableWrap, "main");
  wireOwnerBoardPin(tableWrap);
  filterSeasonOwnerBoard(filterEl?.value);
  tableWrap.addEventListener("change", (e) => {
    if (
      e.target?.matches?.('input[type="checkbox"]') &&
      !e.target.classList.contains("wl-row-pick")
    ) {
      filterSeasonOwnerBoard();
    }
  });

  bindWaitingListPriorityDrag(tableWrap);
  bindWlRowActionSelects(tableWrap);
  tableWrap.querySelectorAll(".wl-confirm-season").forEach((cb) => {
    cb.addEventListener("pointerdown", (e) => e.stopPropagation());
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () =>
      setWaitingListSeasonConfirmed(cb.dataset.id, cb.dataset.which, cb.checked, cb)
    );
  });
  tableWrap.querySelectorAll(".wl-auction-invite").forEach((cb) => {
    cb.addEventListener("pointerdown", (e) => e.stopPropagation());
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () =>
      setWaitingListAuctionInvite(cb.dataset.id, cb.checked, cb)
    );
  });
  tableWrap.querySelectorAll(".wl-qual-waive").forEach((cb) => {
    cb.addEventListener("pointerdown", (e) => e.stopPropagation());
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () =>
      setOwnerQualifyingWaiver(cb.dataset.id, cb.checked, cb)
    );
  });
  tableWrap.querySelectorAll(".wl-qual-fast").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      fastTrackQualifying(btn);
    });
  });
  tableWrap.querySelectorAll(".wl-s2-status").forEach((sel) => {
    sel.addEventListener("pointerdown", (e) => e.stopPropagation());
    sel.addEventListener("click", (e) => e.stopPropagation());
    sel.addEventListener("change", () => setOwnerSeason2Check(sel));
  });
  tableWrap.querySelectorAll(".wl-s2-copy").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      copySeason2CheckMessage(btn);
    });
  });
  tableWrap.querySelectorAll(".wl-supporter").forEach((cb) => {
    cb.addEventListener("pointerdown", (e) => e.stopPropagation());
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () =>
      setOwnerSupporterFlag(cb.dataset.id, cb.checked, cb)
    );
  });

  tableWrap.querySelectorAll("button.wl-paid-cell").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openSupporterPaidModal(btn.dataset.ownerId, btn.dataset.tag);
    });
  });

  tableWrap.querySelectorAll("button.wl-s1-cell").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSeason1QueueNumber(btn.dataset.ownerId);
    });
  });

  renderOnBreakSection(Array.isArray(data?.on_break) ? data.on_break : []);
  await loadArchivedOwnersSection();
  await loadDiscordVisitorsSection();
  wireWlBoardScrollSync();
  restoreWlBoardScroll(tableWrap, scrollPos);
}

function wireWlBoardScrollSync() {
  const wraps = ["wlAdminTableWrap", "wlArchivedTableWrap", "wlVisitorsTableWrap"]
    .map((id) => document.getElementById(id))
    .filter((el) => el && el.querySelector("table"));
  if (wraps.length < 2 || wraps[0].dataset.scrollSync === "1") return;
  wraps.forEach((wrap) => {
    wrap.dataset.scrollSync = "1";
  });
  let lock = false;
  for (const wrap of wraps) {
    wrap.addEventListener("scroll", () => {
      if (lock) return;
      lock = true;
      for (const other of wraps) {
        if (other !== wrap) other.scrollLeft = wrap.scrollLeft;
      }
      lock = false;
    });
  }
}

function bindWlRowActionSelects(root) {
  if (!root) return;
  root.querySelectorAll("select.wl-row-action").forEach((sel) => {
    sel.addEventListener("pointerdown", (e) => e.stopPropagation());
    sel.addEventListener("click", (e) => e.stopPropagation());
    sel.addEventListener("change", async () => {
      const action = sel.value;
      if (!action) return;
      const payload = {
        ownerId: sel.dataset.id || null,
        email: sel.dataset.email || null,
        tag: sel.dataset.tag || "",
        club: sel.dataset.club || "",
        s1Status: sel.dataset.s1Status || "",
        s1Response: sel.dataset.s1Response || "",
        select: sel,
      };
      sel.value = "";
      await runWlRowAction(action, payload);
    });
  });
}

async function runWlRowAction(action, { ownerId, email, tag, club, s1Status, s1Response, select }) {
  const label = [tag, club ? `(${club})` : "", email].filter(Boolean).join(" ");
  if (!ownerId) {
    setWlActionStatus(
      "No GPSL account on that row, so this action stays on owners and archived accounts.",
      false
    );
    return;
  }
  if (action === "invite_season1") {
    const alreadyInvited =
      String(s1Status || "").toLowerCase() === "offered" ||
      String(s1Status || "").toLowerCase() === "invited";
    await inviteOwnerToSeason1({
      ownerId,
      email,
      tag,
      alreadyInvited,
      lane: "priority",
    });
    return;
  }
  if (action === "invite_season1_mass") {
    const alreadyInvited =
      String(s1Status || "").toLowerCase() === "offered" ||
      String(s1Status || "").toLowerCase() === "invited";
    await inviteOwnerToSeason1({
      ownerId,
      email,
      tag,
      alreadyInvited,
      lane: "mass",
    });
    return;
  }
  if (action === "s1_accept_dm") {
    await markSeason1ResponseOnBehalf({
      ownerId,
      email,
      tag,
      decision: "accepted",
      existingResponse: s1Response,
    });
    return;
  }
  if (action === "s1_decline_dm") {
    await markSeason1ResponseOnBehalf({
      ownerId,
      email,
      tag,
      decision: "declined",
      existingResponse: s1Response,
    });
    return;
  }
  if (action === "s1_mark_expired") {
    await markSeason1InviteExpired({ ownerId, email, tag });
    return;
  }
  if (action === "s1_clear_status") {
    await clearSeason1InviteStatus({ ownerId, email, tag, existingResponse: s1Response });
    return;
  }
  if (action === "remove_waiting") {
    await removeFromWaitingList({ ownerId, email, tag });
    return;
  }
  if (action === "add_club") {
    await assignClubFromWaitingRow({ email, tag });
    return;
  }
  if (action === "absence_on") {
    await setWaitingListAbsence(true, { email, tag });
    return;
  }
  if (action === "absence_off") {
    await setWaitingListAbsence(false, { email, tag });
    return;
  }
  if (action === "remove_club") {
    await removeFromClub({
      addToWaitingList: false,
      ownerId,
      email,
      label,
      statusId: "wlActionStatus",
    });
    return;
  }
  if (action === "handpick_on") {
    await setClubHandpickIntake(club, true, label);
    return;
  }
  if (action === "handpick_off") {
    await setClubHandpickIntake(club, false, label);
    return;
  }
  if (action === "handpick_open") {
    if (!club) {
      setWlActionStatus("No club on this row for handpick.", false);
      return;
    }
    window.location.assign(`handpick_squad.html?club=${encodeURIComponent(club)}`);
    return;
  }
  if (action === "to_waiting") {
    // From owners section: remove club + enqueue waiting
    if (club) {
      await removeFromClub({
        addToWaitingList: true,
        ownerId,
        email,
        label,
        statusId: "wlActionStatus",
      });
      return;
    }
    // From on-break (or waiting already): enqueue returning
    await returnOnBreakToWaitingList({ ownerId, email, tag });
    return;
  }
  if (action === "unarchive") {
    await unarchiveOwnerFromBoard({ email, tag });
    return;
  }
  if (action === "delete_gpsl") {
    await deleteArchivedOwner({
      ownerId,
      email,
      tag,
      button: select,
    });
  }
}

async function setClubHandpickIntake(club, enabled, label) {
  const short = String(club || "").trim();
  if (!short) {
    setWlActionStatus("No club on this row for handpick.", false);
    return;
  }
  if (enabled) {
    const ok = confirm(
      `Turn Handpick ON for ${label || short}?\n\n` +
        `This will:\n` +
        `• Release the whole squad to free agents (no fees paid to this club)\n` +
        `• Clear the manager (no MV payout)\n` +
        `• Set cash to starting balance (₿650m) — prior season history kept\n` +
        `• Charge Club takeover Fee (same as stadium purchase for new owners)\n\n` +
        `Other clubs’ past deals and ledgers are NOT reversed.`
    );
    if (!ok) return;
  } else {
    const ok = confirm(
      `Turn Handpick OFF for ${label || short}?\n\n` +
        `Pending wishlists are rejected. Squad/cash are left as they are.`
    );
    if (!ok) return;
  }

  setWlActionStatus(enabled ? "Enabling handpick (reset)…" : "Turning handpick off…");
  const { data, error } = await supabase.rpc("admin_club_handpick_set", {
    p_club_short_name: short,
    p_enabled: !!enabled,
    p_confirm_reset: !!enabled,
  });

  if (error) {
    const hint = /admin_club_handpick_set|schema cache|Could not find/i.test(error.message)
      ? " — run club_handpick_intake_20261030.sql"
      : "";
    setWlActionStatus(`❌ ${error.message}${hint}`, false);
    return;
  }
  if (!data?.ok) {
    setWlActionStatus(
      `❌ ${data?.detail || data?.reason || "Handpick update failed"}`,
      false
    );
    return;
  }

  if (enabled && data.action === "enabled") {
    setWlActionStatus(
      `✅ Handpick ON · ${data.club} · released ${data.players_released ?? 0} · cash ${data.balance_after ?? data.finances?.balance_after ?? "—"} (650m − takeover fee)`,
      true
    );
  } else if (enabled && data.already_on) {
    setWlActionStatus(`ℹ️ ${data.club} already in handpick (no re-reset)`, true);
  } else {
    setWlActionStatus(`✅ Handpick OFF · ${data.club || short}`, true);
  }
  await loadWaitingListAdmin();
}

let wlAssignClubPending = null;

async function assignClubFromWaitingRow({ email, tag }) {
  const who = tag || email || "this member";
  if (!email) {
    setWlActionStatus("Missing email for club assign.", false);
    return;
  }

  const modal = document.getElementById("wlAssignClubModal");
  const select = document.getElementById("wlAssignClubSelect");
  const whoEl = document.getElementById("wlAssignClubWho");
  const tagInput = document.getElementById("wlAssignClubTag");

  if (!modal || !select) {
    // Fallback if modal markup missing (other admin pages).
    const club = window.prompt(`Assign club to ${who}.\n\nEnter club ShortName:`, "")?.trim();
    if (!club) return;
    await finishAssignClubToWaitingMember({ email, tag: who, club, discordTag: "" });
    return;
  }

  wlAssignClubPending = { email, tag: who };
  if (whoEl) whoEl.textContent = `Assign a vacant club to ${who} (${email}).`;
  if (tagInput) tagInput.value = "";
  select.innerHTML = `<option value="">Loading vacant clubs…</option>`;
  modal.hidden = false;

  const clubs = await loadVacantClubsForAssignSelect();
  if (clubs == null) {
    select.innerHTML = `<option value="">Could not load clubs</option>`;
    return;
  }
  if (!clubs.length) {
    select.innerHTML = `<option value="">No vacant clubs available</option>`;
    return;
  }

  select.innerHTML =
    `<option value="">Select club…</option>` +
    buildVacantClubOptgroupsHtml(clubs);
}

/** Vacant (unowned) clubs for Add club — Super League → Champ A/B → not in a division. */
async function loadVacantClubsForAssignSelect() {
  const { data, error } = await supabase.rpc("staff_vacant_clubs_list");
  if (!error && data?.ok !== false && Array.isArray(data?.clubs)) {
    return data.clubs;
  }

  // Fallback if RPC missing / stale schema: flat vacant list, no division headers
  if (
    error &&
    /staff_vacant_clubs_list|schema cache|Could not find/i.test(error.message || "")
  ) {
    console.warn(
      "staff_vacant_clubs_list missing — run staff_vacant_clubs_list_undivided_20261027.sql"
    );
  } else if (error || data?.ok === false) {
    setWlActionStatus(
      "❌ " + (error?.message || data?.reason || "Could not load vacant clubs"),
      false
    );
    return null;
  }

  const { data: rows, error: clubsErr } = await supabase
    .from("Clubs")
    .select("ShortName, Club")
    .is("owner_id", null)
    .order("Club");
  if (clubsErr) {
    setWlActionStatus("❌ " + clubsErr.message, false);
    return null;
  }
  return (rows || [])
    .filter((c) => String(c.ShortName || "").toUpperCase() !== "FOREIGN")
    .map((c) => ({
      short_name: c.ShortName,
      club_name: c.Club || c.ShortName,
      division: null,
      division_label: "Vacant clubs",
    }));
}

function buildVacantClubOptgroupsHtml(clubs) {
  /** @type {Map<string, typeof clubs>} */
  const groups = new Map();
  for (const c of clubs || []) {
    const label = c.division_label || "Vacant clubs";
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(c);
  }
  const parts = [];
  for (const [label, rows] of groups) {
    const opts = rows
      .map((c) => {
        const full = c.club_name || c.short_name;
        const short = c.short_name || "";
        return `<option value="${escapeWl(short)}">${escapeWl(full)} (${escapeWl(
          short
        )})</option>`;
      })
      .join("");
    parts.push(
      `<optgroup label="${escapeWl(label)}">${opts}</optgroup>`
    );
  }
  return parts.join("");
}

function closeAssignClubModal() {
  const modal = document.getElementById("wlAssignClubModal");
  if (modal) modal.hidden = true;
  wlAssignClubPending = null;
}

async function confirmAssignClubModal() {
  const pending = wlAssignClubPending;
  const select = document.getElementById("wlAssignClubSelect");
  const club = select?.value?.trim();
  const clubLabel =
    select?.selectedOptions?.[0]?.textContent?.trim() || club?.toUpperCase() || club;
  const discordTag = document.getElementById("wlAssignClubTag")?.value?.trim() || "";
  if (!pending?.email) {
    closeAssignClubModal();
    return;
  }
  if (!club) {
    setWlActionStatus("Select a vacant club.", false);
    return;
  }
  closeAssignClubModal();
  await finishAssignClubToWaitingMember({
    email: pending.email,
    tag: pending.tag,
    club,
    clubLabel,
    discordTag,
  });
}

async function finishAssignClubToWaitingMember({ email, tag, club, clubLabel, discordTag }) {
  const who = tag || email;
  if (discordTag) {
    setWlActionStatus("Saving Discord tag…");
    const { error: tagErr } = await supabase.rpc("admin_owner_set_tag", {
      p_owner_email: email,
      p_tag: discordTag,
    });
    if (tagErr) {
      setWlActionStatus("❌ " + tagErr.message, false);
      return;
    }
  }

  setWlActionStatus("Assigning…");
  const { error } = await supabase.rpc("admin_waiting_list_assign_club", {
    p_owner_email: email,
    p_club_short_name: club,
  });
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  await loadWaitingListAdmin();
  await loadOwnerList();
  setWlActionStatus(
    `✅ ${who} assigned to ${clubLabel || club.toUpperCase()}.`,
    true
  );
}

async function unarchiveOwnerFromBoard({ email, tag }) {
  const who = tag || email || "this owner";
  if (!email) {
    setWlActionStatus("Missing email to unarchive.", false);
    return;
  }
  if (
    !confirm(
      `Unarchive ${who}?\n\nThey will return to the waiting list as a returning member.`
    )
  ) {
    return;
  }
  setWlActionStatus("Unarchiving…");
  const { data, error } = await supabase.rpc("admin_owner_unarchive", {
    p_owner_email: email,
  });
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  await loadWaitingListAdmin();
  await loadOwnerList();
  setWlActionStatus(
    `✅ ${data?.owner_tag || data?.email || who} unarchived — on waiting list`,
    true
  );
}

async function loadArchivedOwnersSection() {
  const section = document.getElementById("wlArchivedSection");
  const wrap = document.getElementById("wlArchivedTableWrap");
  if (!section || !wrap) return;

  const [
    { data, error },
    activityRes,
    { data: clubsData },
    timezoneMap,
    { data: supporterData },
    season2Res,
  ] = await Promise.all([
    supabase.rpc("admin_list_archived_owners"),
    fetchOwnerActivityById(),
    supabase.from("Clubs").select("ShortName, Club"),
    fetchOwnerTimezoneMap(),
    supabase.rpc("admin_owner_supporter_map"),
    supabase.rpc("admin_owner_season2_check_map"),
  ]);
  if (error) {
    section.hidden = false;
    wrap.innerHTML = `<p class="note" style="color:#f88">❌ ${escapeWl(
      error.message
    )} — run admin_archived_owners_delete_20260901.sql</p>`;
    return;
  }

  let rows = Array.isArray(data?.archived) ? data.archived : [];
  if (!rows.length) {
    section.hidden = false;
    wrap.innerHTML = `<p class="note">No archived owners.</p>`;
    return;
  }

  section.hidden = false;
  const activityById = activityRes.byId;
  const securityById = activityRes.securityById || new Map();
  const prevLabel = activityRes.previousLabel || "Prev month";
  const curLabel = activityRes.currentLabel || "Current month";
  const supporterMap =
    supporterData && typeof supporterData === "object" ? supporterData : {};
  const season2Map =
    season2Res.error || !season2Res.data || typeof season2Res.data !== "object"
      ? {}
      : season2Res.data;
  const clubNameByShort = new Map(
    (clubsData || []).map((c) => [
      String(c.ShortName || ""),
      String(c.Club || c.ShortName || ""),
    ])
  );

  rows = rows.map((r) => {
    const act = activityById.get(r.owner_id) || null;
    const supp = supporterMap[r.owner_id] || supporterMap[String(r.owner_id)] || {};
    const check = season2Map[r.owner_id] || season2Map[String(r.owner_id)] || null;
    return {
      ...r,
      activity: act,
      security: securityById.get(r.owner_id) || null,
      owner_timezone: timezoneMap.get(r.owner_id) || "",
      is_supporter: !!supp.is_supporter,
      supporter_active: !!supp.supporter_active,
      supporter_grace_until: supp.supporter_grace_until || null,
      season2_check_status: check?.status || "",
      season2_check_sent_at: check?.sent_at || null,
      season2_check_deadline_at: check?.deadline_at || null,
    };
  });
  rows = await mergeSeason1InviteStatus(rows);
  rows.sort((a, b) => {
    const aSup = rowIsSupporterPinned(a);
    const bSup = rowIsSupporterPinned(b);
    if (aSup !== bSup) return aSup ? -1 : 1;
    return compareRowsByActivitySort(a, b);
  });

  const formatUnplayed = (n) => {
    if (n == null) return `<span class="muted">—</span>`;
    const cls = n >= 3 ? "unplayed-bad" : n > 0 ? "unplayed-warn" : "";
    return `<span class="${cls}">${n}</span>`;
  };

    let html =
    wlBoardTableOpen() +
    wlMainColgroupHtml() +
    `<thead>` +
    wlMainBoardHeadHtml({
      prevLabel,
      curLabel,
      nextLabel: activityRes.nextMonthLabel || "Next month",
      paidYear: supporterPayData.year,
    }) +
    `</thead><tbody>`;

  let overallCounter =
    document.querySelectorAll("#wlAdminTableWrap tr[data-owner-id]").length +
    document.querySelectorAll("#wlOnBreakTableWrap tr[data-owner-id]").length;

  for (let i = 0; i < rows.length; i += 1) {
    overallCounter += 1;
    const row = rows[i];
      const email = row.email || "";
    const tag = row.owner_tag || "—";
    const liveOn = !!row.confirmed_live_season;
    const act = row.activity || {};
    const sec = row.security || {};
    const lastAt = act.last_sign_in_at || null;
    const since = formatWlTimeSince(lastAt);
    const sinceClass = !lastAt ? "never" : since.minutes >= 7 * 24 * 60 ? "stale" : "";
    const prevN = Number(act.logins_previous_month) || 0;
    const curN = Number(act.logins_current_month) || 0;
    const totalN = Number(act.logins_total) || 0;
    const unplayedPrev =
      act.unplayed_previous_month == null ? null : Number(act.unplayed_previous_month) || 0;
    const unplayedCur =
      act.unplayed_current_month == null ? null : Number(act.unplayed_current_month) || 0;
    const unplayedMissed =
      act.unplayed_missed_total != null
        ? Number(act.unplayed_missed_total) || 0
        : act.unplayed_season == null
          ? null
          : Number(act.unplayed_season) || 0;
    const videoLate = act.video_late_count != null ? Number(act.video_late_count) || 0 : null;
    const videoFail =
      act.video_failed_count != null ? Number(act.video_failed_count) || 0 : null;
    const resultEnter =
      act.result_enter_late_count != null ? Number(act.result_enter_late_count) || 0 : null;
    const resultConfirm =
      act.result_confirm_late_count != null ? Number(act.result_confirm_late_count) || 0 : null;

    const discordJoined = act.discord_joined_at || null;
    const discordSource = act.discord_join_source || (discordJoined ? "discord" : "account");
    const discordDisplayAt =
      discordJoined || (discordSource === "account" ? act.account_created_at : null);
    const discordCell =
      discordSource === "discord" && discordJoined
        ? escapeWl(formatWlUkDate(discordJoined))
        : discordDisplayAt
          ? `<span class="muted" title="No Discord join on file — showing GPSL account created date">${escapeWl(formatWlUkDate(discordDisplayAt))} · acct</span>`
          : `<span class="muted">—</span>`;

    const lastCountry = sec.last_country_code ? String(sec.last_country_code) : "";
    const lastCountryName = formatCountryName(lastCountry);
    const lastIp = sec.last_ip_address ? String(sec.last_ip_address) : "";
    const originTimezone = sec.last_timezone_name ? String(sec.last_timezone_name) : "";
    const resolvedTz = resolveDisplayTimezone({
      ownerTimezone: row.owner_timezone,
      originTimezone,
      countryCode: lastCountry,
    });
    const tzDelta = formatUkOffsetDelta(resolvedTz.timeZone, {
      approx: resolvedTz.approx,
    });
    const sharedCount = Number(sec.shared_recent_ip_owner_count) || 0;
    const sharedWith = Array.isArray(sec.shared_recent_with) ? sec.shared_recent_with : [];
    const otherShared = sharedWith.filter(
      (name) => String(name || "") && String(name || "") !== String(tag || "")
    );
    const sharedCell =
      sharedCount > 1
        ? `<span class="unplayed-warn" title="Shared recent IP with: ${escapeWl(otherShared.join(", ") || sharedWith.join(", "))}">Yes (${sharedCount})</span>`
        : `<span class="muted">No</span>`;

    const lastClubShort = String(row.last_club_short_name || "");
    const lastClubName = clubNameByShort.get(lastClubShort) || lastClubShort;
    const lastClubDisplay = lastClubShort
      ? lastClubName && lastClubName !== lastClubShort
        ? `${escapeWl(lastClubName)} <span class="muted">(${escapeWl(lastClubShort)})</span>`
        : escapeWl(lastClubShort)
      : "—";
    const archivedAt = formatWlUkDateTime(row.status_changed_at);
    const archivedTitle = row.status_note
      ? `Archived note: ${row.status_note}`
      : "Archived date (UK)";
    const s1Status = String(row.season1_invite_status || "").toLowerCase();
    const s1Response = String(row.season1_invite_response || "").toLowerCase();
    const s1Mark = season1InviteMarker(row);
    const s1ExpireOption =
      s1Mark?.kind === "expired-pending"
        ? `<option value="s1_mark_expired">Confirm S1 expired</option>`
        : "";

    const filterText = [
      tag,
      email,
      "archived",
      row.last_club_short_name,
      lastClubName,
      row.status_note,
      archivedAt,
      row.owner_timezone,
      originTimezone,
      resolvedTz.timeZone,
      tzDelta.text,
      lastCountry,
      lastCountryName,
      lastIp,
      s1Mark?.tagLabel,
      s1Mark?.cellLabel,
      row.season2_check_status || "",
    ]
      .filter(Boolean)
      .join(" ");

    html += `<tr data-owner-id="${escapeWl(row.owner_id)}" data-filter-text="${escapeWl(filterText)}">
      <td class="wl-col-owner num"><input type="checkbox" class="wl-row-pick" data-id="${escapeWl(row.owner_id)}" title="Tick to change Season 1 or the Season 2 check with other rows" aria-label="Select row">${overallCounter}</td>
      <td class="num">${i + 1}</td>
      <td class="wl-col-owner"></td>
      <td>${wlTagLabelHtml(tag)}${supporterMarkHtml(!!(row.supporter_active || row.is_supporter))}${season1TagMarkHtml(row)}</td>
        <td>${escapeWl(email)}</td>
      <td><span class="muted">—</span></td>
      <td title="${escapeWl(archivedTitle)}">Archived${
        lastClubDisplay !== "—" ? ` · ${lastClubDisplay}` : ""
      }<div class="muted" style="font-size:11px;margin-top:2px">${escapeWl(archivedAt || "—")}${
        row.status_note ? ` · ${escapeWl(row.status_note)}` : ""
      }</div></td>
      ${formatSeason1StatusCell(row)}
      ${qualifyingCellsHtml(null)}
      <td class="wl-col-qualifying" style="text-align:center"><span class="muted">—</span></td>
      ${season2CheckCell(row)}
      <td class="wl-col-season" style="text-align:center;color:#555">—</td>
      <td style="text-align:center">
        <input type="checkbox" class="wl-confirm-season" data-id="${escapeWl(row.owner_id)}" data-which="live"
          title="Confirmed live season" ${liveOn ? "checked" : ""}>
      </td>
      ${wlOpeningBudgetCell(row, { hasClub: false })}
      <td style="text-align:center">
        <input type="checkbox" class="wl-supporter" data-id="${escapeWl(row.owner_id)}"
          title="${row.supporter_grace_until && !row.is_supporter ? `Grace until ${escapeWl(row.supporter_grace_until)}` : "Ko-fi Supporter"}"
          ${row.is_supporter ? "checked" : ""}>
      </td>
      <td style="text-align:center"><span class="muted">—</span></td>
      <td class="wl-col-activity">${escapeWl(formatWlUkDateTime(lastAt))}</td>
      <td class="num wl-num-login ${sinceClass}">${escapeWl(since.text)}</td>
      <td class="num wl-num-login">${totalN}</td>
      <td class="num wl-num-login">${prevN}</td>
      <td class="num wl-num-login">${curN}</td>
      <td class="num wl-num-unplayed">${formatUnplayed(unplayedPrev)}</td>
      <td class="num wl-num-unplayed">${formatUnplayed(unplayedCur)}</td>
      <td class="num wl-num-unplayed"><span class="muted" title="No current club">—</span></td>
      <td class="num wl-num-unplayed">${formatUnplayed(unplayedMissed)}</td>
      <td class="num wl-num-unplayed">${formatUnplayed(videoLate)}</td>
      <td class="num wl-num-unplayed">${formatUnplayed(videoFail)}</td>
      <td class="num wl-num-unplayed">${formatUnplayed(resultEnter)}</td>
      <td class="num wl-num-unplayed">${formatUnplayed(resultConfirm)}</td>
      <td class="num wl-num-fine"><span class="muted" title="No current club">—</span></td>
      <td class="num wl-num-fine"><span class="muted" title="No current club">—</span></td>
      <td>${discordCell}</td>
      <td title="${tzDelta.title ? escapeWl(tzDelta.title) : ""}">${escapeWl(tzDelta.text)}</td>
      <td title="${lastCountry ? escapeWl(lastCountry) : ""}">${lastCountry ? escapeWl(lastCountryName) : `<span class="muted">—</span>`}</td>
      <td title="${lastIp ? escapeWl(lastIp) : ""}">${lastIp ? `<code>${escapeWl(lastIp)}</code>` : `<span class="muted">—</span>`}</td>
      <td>${sharedCell}</td>
      <td class="wl-col-actions">
        <select class="wl-row-action"
          data-id="${escapeWl(row.owner_id)}"
          data-email="${escapeWl(email)}"
          data-tag="${escapeWl(tag)}"
          data-s1-status="${escapeWl(s1Status)}"
          data-s1-response="${escapeWl(s1Response)}"
          aria-label="Actions for ${escapeWl(tag)}">
          <option value="">Actions…</option>
          <option value="invite_season1">${s1Status === "offered" ? "Re-send Season 1 invite" : "Invite to season 1"}</option>
          <option value="invite_season1_mass">${s1Status === "offered" ? "Re-send Season 1 mass invite" : "Invite Mass"}</option>
          <option value="s1_accept_dm">Mark S1 accepted (DM)</option>
          <option value="s1_decline_dm">Mark S1 declined (DM)</option>
          <option value="s1_clear_status">Clear S1 status</option>
          ${s1ExpireOption}
          <option value="unarchive">Unarchive → waiting</option>
          <option value="delete_gpsl">Delete from GPSL</option>
        </select>
        </td>
      </tr>`;
    }
  html += `</tbody></table>`;
  wrap.innerHTML = html;

  bindWlBoardFilters(wrap, "archived");
  wireOwnerBoardPin(wrap);
  bindWlRowActionSelects(wrap);
  wrap.querySelectorAll(".wl-confirm-season").forEach((cb) => {
    cb.addEventListener("pointerdown", (e) => e.stopPropagation());
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () =>
      setWaitingListSeasonConfirmed(cb.dataset.id, cb.dataset.which, cb.checked, cb)
    );
  });
  wrap.querySelectorAll(".wl-supporter").forEach((cb) => {
    cb.addEventListener("pointerdown", (e) => e.stopPropagation());
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () =>
      setOwnerSupporterFlag(cb.dataset.id, cb.checked, cb)
    );
  });
  wrap.querySelectorAll("button.wl-s1-cell").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSeason1QueueNumber(btn.dataset.ownerId);
    });
  });
  wrap.querySelectorAll(".wl-s2-status").forEach((sel) => {
    sel.addEventListener("pointerdown", (e) => e.stopPropagation());
    sel.addEventListener("click", (e) => e.stopPropagation());
    sel.addEventListener("change", () => setOwnerSeason2Check(sel));
  });
  wrap.querySelectorAll(".wl-s2-copy").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      copySeason2CheckMessage(btn);
    });
  });

  filterSeasonOwnerBoard();
}

function discordVisitorRoleLabel(tier) {
  const t = String(tier || "").toLowerCase();
  if (t === "visitor") return "Visitor";
  if (t === "member") return "Member role";
  if (t === "owner") return "Owner role";
  return t || "—";
}

async function loadDiscordVisitorsSection() {
  const section = document.getElementById("wlVisitorsSection");
  const wrap = document.getElementById("wlVisitorsTableWrap");
  if (!section || !wrap) return;
  section.hidden = false;
  const { data, error } = await supabase.rpc("admin_owner_board_discord_visitors");
  if (error) {
    wrap.innerHTML = `<p class="note" style="color:#f88">❌ ${escapeWl(error.message)}</p>`;
    return;
  }
  const rows = Array.isArray(data) ? data : [];
  if (!rows.length) {
    wrap.innerHTML = `<p class="note">Nobody in the Discord snapshot is without a GPSL account.</p>`;
    return;
  }

  const prevLabel = wlActivityMonthLabels.previous || "Prev month";
  const curLabel = wlActivityMonthLabels.current || "Current month";
  const dash = `<span class="muted">—</span>`;
  const dashTd = `<td style="text-align:center">${dash}</td>`;
  let html =
    wlBoardTableOpen() +
    wlMainColgroupHtml() +
    `<thead>` +
    wlMainBoardHeadHtml({
      prevLabel,
      curLabel,
      nextLabel: wlActivityMonthLabels.next || "Next month",
      paidYear: supporterPayData.year,
    }) +
    `</thead><tbody>`;

  let overallCounter = document.querySelectorAll(
    "#wlAdminTableWrap tr[data-owner-id], #wlOnBreakTableWrap tr[data-owner-id], #wlArchivedTableWrap tr[data-owner-id]"
  ).length;

  for (let i = 0; i < rows.length; i += 1) {
    overallCounter += 1;
    const row = rows[i];
    const discordId = row.discord_user_id || "";
    const name = row.display_name || discordId || "—";
    const role = discordVisitorRoleLabel(row.tier);
    const joined = formatWlUkDate(row.joined_at);
    const checkRow = {
      owner_id: "",
      discord_user_id: discordId,
      owner_tag: name,
      season2_check_status: row.season2_check_status || "",
      season2_check_deadline_at: row.season2_check_deadline_at || null,
    };
    const filterText = [
      name,
      discordId,
      role,
      "visitor",
      "discord",
      joined,
      row.season2_check_status || "",
    ]
      .filter(Boolean)
      .join(" ");
    html += `<tr data-discord-id="${escapeWl(discordId)}" data-filter-text="${escapeWl(filterText)}">
      <td class="wl-col-owner num"><input type="checkbox" class="wl-row-pick" data-discord="${escapeWl(discordId)}" title="Tick to change the Season 2 check with other rows" aria-label="Select row">${overallCounter}</td>
      <td class="num">${i + 1}</td>
      <td class="wl-col-owner"></td>
      <td>${wlTagLabelHtml(name)}<div class="muted" style="font-size:11px;margin-top:2px"><code>${escapeWl(discordId)}</code></div></td>
      <td><span class="muted" title="No GPSL account">—</span></td>
      ${dashTd}
      <td>${escapeWl(role)}</td>
      <td class="wl-col-join" style="text-align:center">${dash}</td>
      ${qualifyingCellsHtml(null)}
      <td class="wl-col-qualifying" style="text-align:center">${dash}</td>
      ${season2CheckCell(checkRow)}
      <td class="wl-col-season" style="text-align:center;color:#555">—</td>
      <td style="text-align:center"><input type="checkbox" disabled title="No GPSL account"></td>
      ${dashTd}
      <td style="text-align:center"><input type="checkbox" disabled title="No GPSL account"></td>
      ${dashTd}
      <td class="wl-col-activity">${dash}</td>
      <td class="num wl-num-login never">—</td>
      <td class="num wl-num-login">0</td>
      <td class="num wl-num-login">0</td>
      <td class="num wl-num-login">0</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-unplayed">${dash}</td>
      <td class="num wl-num-fine">${dash}</td>
      <td class="num wl-num-fine">${dash}</td>
      <td>${joined ? escapeWl(joined) : dash}</td>
      <td>${dash}</td>
      <td>${dash}</td>
      <td>${dash}</td>
      <td><span class="muted">No</span></td>
      <td class="wl-col-actions">
        <select class="wl-row-action" data-tag="${escapeWl(name)}" aria-label="Actions for ${escapeWl(name)}">
          <option value="">Actions…</option>
          <option value="invite_season1">Invite to season 1</option>
          <option value="invite_season1_mass">Invite Mass</option>
          <option value="s1_accept_dm">Mark S1 accepted (DM)</option>
          <option value="s1_decline_dm">Mark S1 declined (DM)</option>
          <option value="s1_clear_status">Clear S1 status</option>
          <option value="unarchive">Unarchive → waiting</option>
          <option value="delete_gpsl">Delete from GPSL</option>
        </select>
      </td>
    </tr>`;
  }
  html += `</tbody></table>`;
  wrap.innerHTML = html;

  bindWlBoardFilters(wrap, "visitors");
  wireOwnerBoardPin(wrap);
  bindWlRowActionSelects(wrap);
  wrap.querySelectorAll(".wl-s2-status").forEach((sel) => {
    sel.addEventListener("pointerdown", (e) => e.stopPropagation());
    sel.addEventListener("click", (e) => e.stopPropagation());
    sel.addEventListener("change", () => setOwnerSeason2Check(sel));
  });
  wrap.querySelectorAll(".wl-s2-copy").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => e.stopPropagation());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      copySeason2CheckMessage(btn);
    });
  });
  filterSeasonOwnerBoard();
}

function renderOnBreakSection(rows) {
  const section = document.getElementById("wlOnBreakSection");
  const wrap = document.getElementById("wlOnBreakTableWrap");
  if (!section || !wrap) return;

  section.hidden = false;
  if (!Array.isArray(rows) || !rows.length) {
    wrap.innerHTML = `<p class="note">No owners on break.</p>`;
    return;
  }

  let html =
    `<table class="admin-table wl-archived-table">` +
    `<thead><tr>` +
    `<th class="num">Overall</th><th class="num">#</th><th>Tag</th><th>Email</th><th>Last club</th><th>Since (UK)</th><th>Note</th>` +
    `<th class="wl-col-actions">Actions</th>` +
    `</tr></thead><tbody>`;

  const overallStart = document.querySelectorAll("#wlAdminTableWrap tr[data-owner-id]").length;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const email = row.email || "";
    const tag = row.owner_tag || "—";
    const filterText = [tag, email, row.last_club_short_name, row.status_note, "on_break"]
      .filter(Boolean)
      .join(" ");
    html += `<tr data-owner-id="${escapeWl(row.owner_id)}" data-filter-text="${escapeWl(filterText)}">
      <td class="num">${overallStart + i + 1}</td>
      <td class="num">${i + 1}</td>
      <td>${escapeWl(tag)}${supporterMarkHtml(!!(row.supporter_active || row.is_supporter))}</td>
      <td>${escapeWl(email)}</td>
      <td>${escapeWl(row.last_club_short_name || "—")}</td>
      <td>${escapeWl(formatWlUkDateTime(row.status_changed_at))}</td>
      <td>${escapeWl(row.status_note || "—")}</td>
      <td class="wl-col-actions">
        <select class="wl-row-action"
          data-id="${escapeWl(row.owner_id)}"
          data-email="${escapeWl(email)}"
          data-tag="${escapeWl(tag)}"
          data-s1-status="${escapeWl(String(row.season1_invite_status || "").toLowerCase())}"
          data-s1-response="${escapeWl(String(row.season1_invite_response || "").toLowerCase())}"
          aria-label="Actions for ${escapeWl(tag)}">
          <option value="">Actions…</option>
          <option value="invite_season1">Invite to season 1</option>
          <option value="invite_season1_mass">Invite Mass</option>
          <option value="s1_accept_dm">Mark S1 accepted (DM)</option>
          <option value="s1_decline_dm">Mark S1 declined (DM)</option>
          <option value="s1_clear_status">Clear S1 status</option>
          <option value="to_waiting">→ Waiting</option>
          <option value="add_club">Add club</option>
          <option value="remove_waiting">Archive</option>
        </select>
      </td>
    </tr>`;
  }
  html += `</tbody></table>`;
  wrap.innerHTML = html;
  bindWlRowActionSelects(wrap);
  filterSeasonOwnerBoard();
}

async function returnOnBreakToWaitingList({ ownerId, email, tag }) {
  const label = [tag, email].filter(Boolean).join(" — ") || ownerId;
  if (
    !confirm(
      `Put ${label} back on the waiting list as returning?\n\nThey keep their login; status becomes member.`
    )
  ) {
    return;
  }

  setStatus("wlActionStatus", "Returning to waiting list…");
  const payload = {};
  if (ownerId) payload.p_owner_id = ownerId;
  if (email) payload.p_owner_email = email;

  const { data, error } = await supabase.rpc(
    "admin_owner_return_to_waiting_list",
    payload
  );
  if (error) {
    setStatus(
      "wlActionStatus",
      `❌ ${error.message}${
        /admin_owner_return_to_waiting_list|schema cache|Could not find/i.test(
          error.message || ""
        )
          ? " — run waiting_list_on_break_section_20260902.sql"
          : ""
      }`,
      false
    );
    return;
  }

  setStatus(
    "wlActionStatus",
    data?.already_on_waiting_list
      ? `ℹ️ ${data?.owner_tag || label} was already on the waiting list`
      : `✅ ${data?.owner_tag || label} → waiting list (returning)`,
    true
  );
  await loadWaitingListAdmin();
}

async function deleteArchivedOwner({ ownerId, email, tag, button }) {
  const label = [tag, email].filter(Boolean).join(" — ") || ownerId;
  if (
    !confirm(
      `Permanently delete ${label} from GPSL?\n\n` +
        `This removes their login and registry row. Only archived owners can be deleted.\n` +
        `This cannot be undone.`
    )
  ) {
    return;
  }

  if (button) button.disabled = true;
  setWlActionStatus(`Deleting ${label}…`);

  const { data, error } = await invokeEdgeFunction("delete-archived-owner", {
    ownerId,
  });

  if (error) {
    if (button) button.disabled = false;
    const hint = /Failed to send|FunctionsFetchError|not found|404/i.test(
      error.message || ""
    )
      ? " — deploy supabase/functions/delete-archived-owner and apply admin_archived_owners_delete_20260901.sql"
      : "";
    setWlActionStatus("❌ " + error.message + hint, false);
    return;
  }

  setWlActionStatus(
    `✅ Deleted ${data?.owner_tag || data?.email || label} from GPSL`,
    true
  );
  await loadArchivedOwnersSection();
  if (document.getElementById("archiveOwnerSelect") || document.getElementById("unarchiveOwnerSelect")) {
    await loadOwnerList();
  }
}

function renderWaitingListAdminRow(
  row,
  { invited, section = "waiting", sectionIndex = null, overallIndex = null }
) {
  const email = row.email || "";
  const liveOn = !!row.confirmed_live_season;
  const hasClub = !!row.has_club && !invited;
  const pos = sectionIndex ?? row.displayPosition ?? (invited ? "—" : row.position);
  const act = row.activity || {};
  const clubFullName =
    row.club_name || act.club_name || row.club_short_name || act.club_short_name || "";
  let status = invited ? "awaiting_club_auction" : row.status || "";
  if (hasClub && clubFullName) {
    status = `owner · ${clubFullName}`;
  }
  const lastAt = act.last_sign_in_at || null;
  const since = formatWlTimeSince(lastAt);
  const sinceClass = !lastAt ? "never" : since.minutes >= 7 * 24 * 60 ? "stale" : "";
  const prevN = Number(act.logins_previous_month) || 0;
  const curN = Number(act.logins_current_month) || 0;
  const totalN = Number(act.logins_total) || 0;
  const unplayedPrev =
    act.unplayed_previous_month == null ? null : Number(act.unplayed_previous_month) || 0;
  const unplayedCur =
    act.unplayed_current_month == null ? null : Number(act.unplayed_current_month) || 0;
  const unplayedMissed =
    act.unplayed_missed_total != null
      ? Number(act.unplayed_missed_total) || 0
      : act.unplayed_season == null
        ? null
        : Number(act.unplayed_season) || 0;
  const videoLate =
    act.video_late_count != null
      ? Number(act.video_late_count) || 0
      : Number(row.video?.video_late_count) || 0;
  const videoFail =
    act.video_failed_count != null
      ? Number(act.video_failed_count) || 0
      : Number(row.video?.video_failed_count) || 0;
  const resultEnter =
    act.result_enter_late_count != null
      ? Number(act.result_enter_late_count) || 0
      : Number(row.video?.result_enter_late_count) || 0;
  const resultConfirm =
    act.result_confirm_late_count != null
      ? Number(act.result_confirm_late_count) || 0
      : Number(row.video?.result_confirm_late_count) || 0;
  const homePropProposed =
    act.home_prop_proposed != null
      ? Number(act.home_prop_proposed) || 0
      : row.home_proposals?.proposed != null
        ? Number(row.home_proposals.proposed) || 0
        : null;
  const homePropTotal =
    act.home_prop_total != null
      ? Number(act.home_prop_total) || 0
      : row.home_proposals?.total != null
        ? Number(row.home_proposals.total) || 0
        : null;
  const sec = row.security || {};
  const formatUnplayed = (n) => {
    if (n == null) return `<span class="muted">—</span>`;
    const cls =
      n >= 3 ? "unplayed-bad" : n > 0 ? "unplayed-warn" : "";
    return `<span class="${cls}">${n}</span>`;
  };
  const snapshotJoined = row.qualifying?.discord_joined_at || null;
  const discordJoined = act.discord_joined_at || snapshotJoined || null;
  const discordSource =
    act.discord_join_source || (act.discord_joined_at || snapshotJoined ? "discord" : "account");
  const discordDisplayAt =
    discordJoined || (discordSource === "account" ? act.account_created_at : null);
  const discordCell =
    row.qualifying?.in_discord === false && !discordJoined
      ? `<span class="muted" title="Not in the current Discord member list">Not in Discord</span>`
      : discordSource === "discord" && discordJoined
        ? escapeWl(formatWlUkDate(discordJoined))
        : discordDisplayAt
          ? `<span class="muted" title="No Discord join on file — showing GPSL account created date">${escapeWl(formatWlUkDate(discordDisplayAt))} · acct</span>`
          : `<span class="muted" title="No Discord join recorded (admin-added or joined before Discord gate)">—</span>`;
  const lastCountry = sec.last_country_code ? String(sec.last_country_code) : "";
  const lastCountryName = formatCountryName(lastCountry);
  const lastIp = sec.last_ip_address ? String(sec.last_ip_address) : "";
  const originTimezone = sec.last_timezone_name ? String(sec.last_timezone_name) : "";
  const resolvedTz = resolveDisplayTimezone({
    ownerTimezone: row.owner_timezone,
    originTimezone,
    countryCode: lastCountry,
  });
  const tzDelta = formatUkOffsetDelta(resolvedTz.timeZone, {
    approx: resolvedTz.approx,
  });
  const sharedCount = Number(sec.shared_recent_ip_owner_count) || 0;
  const sharedWith = Array.isArray(sec.shared_recent_with) ? sec.shared_recent_with : [];
  const otherShared = sharedWith.filter(
    (tag) => String(tag || "") && String(tag || "") !== String(row.owner_tag || "")
  );
  const sharedCell =
    sharedCount > 1
      ? `<span class="unplayed-warn" title="Shared recent IP with: ${escapeWl(otherShared.join(", ") || sharedWith.join(", "))}">Yes (${sharedCount})</span>`
      : `<span class="muted">No</span>`;
  const s1Mark = season1InviteMarker(row);
  const filterText = [
    row.owner_tag,
    email,
    status,
    row.tier,
    row.club_short_name,
    clubFullName,
    act.club_short_name,
    act.club_name,
    row.owner_timezone,
    originTimezone,
    resolvedTz.timeZone,
    tzDelta.text,
    lastCountry,
    lastCountryName,
    lastIp,
    s1Mark?.tagLabel,
    s1Mark?.cellLabel,
    s1Mark?.kind,
    row.holiday?.code,
    row.holiday?.code === "OH" ? "on holiday" : row.holiday?.code === "UH" ? "upcoming holiday" : "",
    row.qualifying ? QUAL_STAGE_LABEL[row.qualifying.stage] || row.qualifying.stage : "",
    row.qualifying ? qualifyingBoardWhere(row.qualifying) : "",
    row.qualifying ? `${Number(row.qualifying.friendly_count) || 0}/5` : "",
    row.qualifying_waived ? "skip qualifying" : "",
    row.season2_check_status || "",
    !hasClub && Number(row.pending_friendlies_gate) > 0 ? "friendlies income" : "",
    !hasClub ? "opening" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const qualifyingRow = section === "qualifying";
  const rowClass = [
    invited || qualifyingRow ? "" : "wl-priority-row",
    hasClub ? "wl-club-owner" : "",
    s1Mark?.kind === "expired-pending" ? "wl-s1-expired-pending" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const rowStyle = invited
    ? s1Mark?.kind === "expired-pending"
      ? ' style="background:#3a2414"'
      : ' style="background:#1a1814"'
    : "";
  const dragCell = invited || qualifyingRow
    ? `<td class="wl-col-owner"></td>`
    : `<td class="wl-col-owner wl-drag-cell" title="Drag to reorder"><span class="wl-drag-handle" aria-hidden="true">⠿</span></td>`;
  const auctionCell = hasClub || qualifyingRow
    ? `<td class="wl-col-season" style="text-align:center;color:#555" title="${qualifyingRow ? "Still qualifying" : "Already owns a club"}">—</td>`
    : `<td class="wl-col-season" style="text-align:center">
      <input type="checkbox" class="wl-auction-invite" data-id="${row.owner_id}"
        title="${invited ? "Remove from club auction (back to waiting list)" : "Invite to club auction"}"
        ${invited ? "checked" : ""}>
    </td>`;
  const s1Status = String(row.season1_invite_status || "").toLowerCase();
  const s1Response = String(row.season1_invite_response || "").toLowerCase();
  const s1InviteLabel =
    s1Status === "offered" ? "Re-send Season 1 invite" : "Invite to season 1";
  const s1MassLabel =
    s1Status === "offered" ? "Re-send Season 1 mass invite" : "Invite Mass";
  const s1ExpireOption =
    s1Mark?.kind === "expired-pending"
      ? `<option value="s1_mark_expired">Confirm S1 expired</option>`
      : "";
  const s1DmOptions = `
        <option value="s1_accept_dm">Mark S1 accepted (DM)</option>
        <option value="s1_decline_dm">Mark S1 declined (DM)</option>
        <option value="s1_clear_status">Clear S1 status</option>
        ${s1ExpireOption}`;
  const clubShortRaw = String(row.club_short_name || act.club_short_name || "").trim();
  const clubShort = clubShortRaw.toUpperCase();
  const hpMap = window.__wlHandpickMap || {};
  const handpickOn = !!(
    hpMap[clubShortRaw] ||
    hpMap[clubShort] ||
    Object.keys(hpMap).some((k) => String(k).toUpperCase() === clubShort)
  );
  const handpickOptions =
    section === "owners" || hasClub
      ? handpickOn
        ? `<option value="handpick_off">Handpick OFF</option>
        <option value="handpick_open">Open handpick page…</option>`
        : `<option value="handpick_on">Handpick ON (reset club)…</option>`
      : "";
  const actionSelect =
    section === "owners" || hasClub
      ? `<select class="wl-row-action" data-id="${row.owner_id}" data-email="${escapeWl(email)}" data-tag="${escapeWl(row.owner_tag || "")}" data-club="${escapeWl(row.club_short_name || "")}" data-s1-status="${escapeWl(s1Status)}" data-s1-response="${escapeWl(s1Response)}" aria-label="Actions">
        <option value="">Actions…</option>
        <option value="invite_season1">${s1InviteLabel}</option>
        <option value="invite_season1_mass">${s1MassLabel}</option>
        ${s1DmOptions}
        ${handpickOptions}
        <option value="remove_club">Remove club → on break</option>
        <option value="to_waiting">→ Waiting</option>
      </select>`
      : `<select class="wl-row-action" data-id="${row.owner_id}" data-email="${escapeWl(email)}" data-tag="${escapeWl(row.owner_tag || "")}" data-s1-status="${escapeWl(s1Status)}" data-s1-response="${escapeWl(s1Response)}" aria-label="Actions">
        <option value="">Actions…</option>
        <option value="invite_season1">${s1InviteLabel}</option>
        <option value="invite_season1_mass">${s1MassLabel}</option>
        ${s1DmOptions}
        <option value="add_club">Add club</option>
        <option value="absence_on">Mark on absence</option>
        <option value="absence_off">Clear absence</option>
        <option value="remove_waiting">Remove → archived</option>
      </select>`;
  const handpickMark = handpickOn
    ? `<span class="tag" style="margin-left:6px;border-color:#3a6;color:#9d9;" title="Handpick intake open">Handpick</span>`
    : "";

  return `<tr class="${rowClass}"${rowStyle} data-owner-id="${row.owner_id}" data-filter-text="${escapeWl(filterText)}">
    <td class="wl-col-owner num"><input type="checkbox" class="wl-row-pick" data-id="${escapeWl(row.owner_id || "")}" title="Tick to change Season 1 or the Season 2 check with other rows" aria-label="Select row">${overallIndex ?? "—"}</td>
    <td class="num wl-pos">${pos ?? "—"}</td>
    ${dragCell}
        <td>${wlTagLabelHtml(row.owner_tag)}${supporterMarkHtml(!!(row.supporter_active || row.is_supporter))}${holidayMarkHtml(row.holiday)}${season1TagMarkHtml(row)}${handpickMark}${clubMoveMarkHtml(row)}</td>
        <td>${wlBoardEmailHtml(email)}</td>
    <td>${escapeWl(hasClub ? "—" : row.tier || "—")}</td>
    <td>${escapeWl(status)}</td>
    ${formatSeason1StatusCell(row)}
    ${qualifyingCellsHtml(row.qualifying)}
    ${qualifyingSkipCell(row)}
    ${season2CheckCell(row)}
    ${auctionCell}
    <td style="text-align:center">
      <input type="checkbox" class="wl-confirm-season" data-id="${row.owner_id}" data-which="live"
        title="Confirmed live season" ${liveOn ? "checked" : ""}>
    </td>
    ${wlOpeningBudgetCell(row, { hasClub })}
    <td style="text-align:center">
      <input type="checkbox" class="wl-supporter" data-id="${row.owner_id}"
        title="${row.supporter_grace_until && !row.is_supporter ? `Grace until ${escapeWl(row.supporter_grace_until)}` : "Ko-fi Supporter"}"
        ${row.is_supporter ? "checked" : ""}>
    </td>
    <td style="text-align:center">${supporterPaidCellHtml(row)}</td>
    <td class="wl-col-activity">${escapeWl(formatWlUkDateTime(lastAt))}</td>
    <td class="num wl-num-login ${sinceClass}">${escapeWl(since.text)}</td>
    <td class="num wl-num-login">${totalN}</td>
    <td class="num wl-num-login">${prevN}</td>
    <td class="num wl-num-login">${curN}</td>
    <td class="num wl-num-unplayed" title="Unplayed previous GPSL month">${formatUnplayed(unplayedPrev)}</td>
    <td class="num wl-num-unplayed" title="Unplayed current GPSL month">${formatUnplayed(unplayedCur)}</td>
    <td class="num wl-num-unplayed" title="Next month proposals sent by the home club (league + cup). Away opening a cup is not counted.">${
      hasClub ? formatHomeProposalRatio(homePropProposed, homePropTotal) : `<span class="muted">—</span>`
    }</td>
    <td class="num wl-num-unplayed" title="Missed running total (month snapshots + live until snapshotted)">${formatUnplayed(unplayedMissed)}</td>
    <td class="num wl-num-unplayed" title="Discord upload after the video cutoff (month lock plus 72 hours)">${formatUnplayed(hasClub ? videoLate : null)}</td>
    <td class="num wl-num-unplayed" title="Match video still missing at that cutoff (₿500,000)">${formatUnplayed(hasClub ? videoFail : null)}</td>
    <td class="num wl-num-unplayed" title="Result not entered by that cutoff">${formatUnplayed(hasClub ? resultEnter : null)}</td>
    <td class="num wl-num-unplayed" title="Result not confirmed by that cutoff, after the other club entered on time">${formatUnplayed(hasClub ? resultConfirm : null)}</td>
    <td class="num wl-num-fine">${
      hasClub
        ? formatFineBoardCell(
            act.fine_month_lock_amount ?? row.fines?.month_lock_amount,
            {
              detail: act.fine_month_lock_detail || row.fines?.month_lock_detail || "",
              count: act.fine_month_lock_count ?? row.fines?.month_lock_count ?? 0,
            }
          )
        : `<span class="muted">—</span>`
    }</td>
    <td class="num wl-num-fine">${
      hasClub
        ? formatFineBoardCell(
            act.fine_season_total ?? row.fines?.season_total,
            {
              count: act.fine_season_count ?? row.fines?.season_count ?? 0,
              empty: "0",
            }
          )
        : `<span class="muted">—</span>`
    }</td>
    <td>${discordCell}</td>
    <td title="${tzDelta.title ? escapeWl(tzDelta.title) : ""}">${escapeWl(tzDelta.text)}</td>
    <td title="${lastCountry ? escapeWl(lastCountry) : ""}">${lastCountry ? escapeWl(lastCountryName) : `<span class="muted">—</span>`}</td>
    <td title="${lastIp ? escapeWl(lastIp) : ""}">${lastIp ? `<code>${escapeWl(lastIp)}</code>` : `<span class="muted">—</span>`}</td>
    <td>${sharedCell}</td>
    <td class="wl-col-actions">${actionSelect}</td>
      </tr>`;
    }

function bindWaitingListPriorityDrag(tableWrap) {
  const tbody = tableWrap.querySelector("#wlPriorityTbody");
  if (!tbody) return;

  let dragRow = null;
  let startIds = null;
  let pointerId = null;

  const priorityRows = () => [...tbody.querySelectorAll("tr.wl-priority-row")];

  const priorityIds = () =>
    priorityRows()
      .map((tr) => tr.dataset.ownerId)
      .filter(Boolean);

  const renumberPositions = () => {
    let n = 0;
    priorityRows().forEach((tr) => {
      n += 1;
      const pos = tr.querySelector(".wl-pos");
      if (pos) pos.textContent = String(n);
    });
  };

  const rowFromY = (clientY) => {
    const rows = priorityRows();
    for (const tr of rows) {
      if (tr === dragRow) continue;
      const rect = tr.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return { tr, before: true };
      if (clientY <= rect.bottom) return { tr, before: false };
    }
    const last = rows.filter((r) => r !== dragRow).pop();
    return last ? { tr: last, before: false } : null;
  };

  const endDrag = async () => {
    if (!dragRow) return;
    const row = dragRow;
    row.classList.remove("wl-dragging");
    row.querySelectorAll("td").forEach((td) => {
      td.style.boxShadow = "";
    });
    dragRow = null;
    pointerId = null;

    const ids = priorityIds();
    if (!ids.length || !startIds) return;
    const changed = ids.length !== startIds.length || ids.some((id, i) => id !== startIds[i]);
    startIds = null;
    if (!changed) return;
    await saveWaitingListPriorityOrder(ids);
  };

  tbody.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    // Never start a row-drag from controls — whole-row grab was eating checkbox clicks.
    if (e.target.closest("input,button,a,label,select,textarea")) {
      e.stopPropagation();
      return;
    }
    const handle = e.target.closest(".wl-drag-cell, .wl-drag-handle");
    if (!handle) return;
    const tr = handle.closest("tr.wl-priority-row");
    if (!tr) return;

    dragRow = tr;
    startIds = priorityIds();
    pointerId = e.pointerId;
    tr.classList.add("wl-dragging");
    try {
      tr.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    e.preventDefault();
  });

  tbody.addEventListener("pointermove", (e) => {
    if (!dragRow || (pointerId != null && e.pointerId !== pointerId)) return;
    e.preventDefault();
    const hit = rowFromY(e.clientY);
    if (!hit) return;
    const { tr, before } = hit;
    const anchor = before ? tr : tr.nextSibling;
    if (dragRow === tr) return;
    if (before && dragRow.nextSibling === tr) return;
    if (!before && tr.nextSibling === dragRow) return;
    tbody.insertBefore(dragRow, anchor);
    renumberPositions();
  });

  tbody.addEventListener("pointerup", (e) => {
    if (pointerId != null && e.pointerId !== pointerId) return;
    endDrag();
  });

  tbody.addEventListener("pointercancel", (e) => {
    if (pointerId != null && e.pointerId !== pointerId) return;
    endDrag();
  });
}

async function saveWaitingListPriorityOrder(ownerIds) {
  setWlActionStatus("Saving order…");
  const { error } = await supabase.rpc("admin_waiting_list_reorder", {
    p_owner_ids: ownerIds,
  });
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    await loadWaitingListAdmin();
    return;
  }
  await loadWaitingListAdmin();
  setWlActionStatus("✅ Priority order saved.", true);
}

function escapeWl(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function refreshWaitingListConfirmTotals() {
  const wrap = document.getElementById("wlAdminTableWrap");
  if (!wrap) return;
  const liveBoxes = [...wrap.querySelectorAll('.wl-confirm-season[data-which="live"]')];
  const auctionBoxes = [...wrap.querySelectorAll(".wl-auction-invite")];
  const liveEl = document.getElementById("wlLiveTotal");
  const auctionEl = document.getElementById("wlAuctionTotal");
  if (liveEl) liveEl.textContent = String(liveBoxes.filter((c) => c.checked).length);
  if (auctionEl) auctionEl.textContent = String(auctionBoxes.filter((c) => c.checked).length);
}

async function setWaitingListAuctionInvite(ownerId, invited, checkboxEl) {
  const { error } = await supabase.rpc("admin_waiting_list_set_auction_invite", {
    p_owner_id: ownerId,
    p_invited: !!invited,
    p_starting_balance: clubAuctionStartingBalance,
  });
  if (error) {
    if (checkboxEl) checkboxEl.checked = !invited;
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  await loadWaitingListAdmin();
  await loadOwnerList();
  setWlActionStatus(
    invited
      ? "✅ Invited to club auction."
      : "✅ Removed from club auction — back on waiting list.",
    true
  );
}

async function setWaitingListSeasonConfirmed(ownerId, which, confirmed, checkboxEl) {
  const { error } = await supabase.rpc("admin_waiting_list_set_season_confirmed", {
    p_owner_id: ownerId,
    p_which: which,
    p_confirmed: !!confirmed,
  });
  if (error) {
    if (checkboxEl) checkboxEl.checked = !confirmed;
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  refreshWaitingListConfirmTotals();
  const label = which === "live" ? "live" : "test";
  setWlActionStatus(
    confirmed
      ? `✅ Marked confirmed for ${label} season.`
      : `✅ Cleared ${label} season confirmation.`,
    true
  );
}

const PAID_MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** null = current UK year (board rolls into a fresh year on 1 Jan). */
let supporterPayYear = null;
let supporterPayData = {
  year: new Date().getFullYear(),
  current_year: new Date().getFullYear(),
  current_month: new Date().getMonth() + 1,
  years_with_data: [],
  paid: {},
  error: null,
};
/** @type {Record<string, object>} owner_id → supporter map row (includes renewal) */
let supporterMapById = {};
let supporterPaidModalOwner = null;

const RENEWAL_STATUS_LABEL = {
  ok: "On track",
  leeway: "In 3-day leeway",
  overdue: "Overdue",
  unset: "Not set",
};

function supporterRenewalFor(ownerId) {
  const row =
    supporterMapById[ownerId] ||
    supporterMapById[String(ownerId)] ||
    {};
  return {
    due_on: row.supporter_renewal_due_on || null,
    leeway_until: row.renewal_leeway_until || null,
    status: row.renewal_status || (row.supporter_renewal_due_on ? "ok" : "unset"),
    leeway_days: Number(row.leeway_days) || 3,
  };
}

function formatRenewalDate(iso) {
  if (!iso) return "—";
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function rememberSupporterRenewal(ownerId, payload) {
  const key = String(ownerId);
  const prev = supporterMapById[key] || supporterMapById[ownerId] || {};
  const next = {
    ...prev,
    supporter_renewal_due_on: payload?.supporter_renewal_due_on ?? null,
    renewal_leeway_until: payload?.renewal_leeway_until ?? null,
    renewal_status: payload?.renewal_status || "unset",
    leeway_days: Number(payload?.leeway_days) || prev.leeway_days || 3,
  };
  supporterMapById[key] = next;
  if (supporterMapById[ownerId]) supporterMapById[ownerId] = next;
}

function applySupporterPaidData(res) {
  const d = res?.data && typeof res.data === "object" ? res.data : null;
  const nowYear = new Date().getFullYear();
  supporterPayData = {
    year: Number(d?.year) || supporterPayYear || nowYear,
    current_year: Number(d?.current_year) || nowYear,
    current_month: Number(d?.current_month) || new Date().getMonth() + 1,
    years_with_data: Array.isArray(d?.years_with_data) ? d.years_with_data.map(Number) : [],
    paid: d?.paid && typeof d.paid === "object" ? d.paid : {},
    error: res?.error?.message || null,
  };
  renderSupporterPaidYearSelect();
}

function renderSupporterPaidYearSelect() {
  const sel = document.getElementById("wlPaidYear");
  if (!sel) return;
  const cur = Number(supporterPayData.current_year) || new Date().getFullYear();
  // Include next year so annual subs paid early (e.g. 2027 while still in 2026) can be marked.
  const years = new Set([
    cur + 1,
    cur,
    cur - 1,
    supporterPayData.year,
    ...supporterPayData.years_with_data,
  ]);
  const sorted = [...years].filter(Boolean).sort((a, b) => b - a);
  sel.innerHTML = sorted
    .map(
      (y) =>
        `<option value="${y}"${y === supporterPayData.year ? " selected" : ""}>${y}${
          y === cur ? " (this year)" : y === cur + 1 ? " (next year)" : ""
        }</option>`
    )
    .join("");
}

function supporterPaidMonths(ownerId) {
  const list = supporterPayData.paid[ownerId] || supporterPayData.paid[String(ownerId)] || [];
  return Array.isArray(list) ? list.map(Number) : [];
}

function supporterPaidCellHtml(row) {
  if (supporterPayData.error) {
    return `<span class="muted" title="${escapeWl(supporterPayData.error)} — run supporter_monthly_payments_20260930.sql">—</span>`;
  }
  const months = row.paid_months || [];
  const isThisYear = supporterPayData.year === supporterPayData.current_year;
  const curMonth = supporterPayData.current_month;
  const owesNow = isThisYear && row.is_supporter && !months.includes(curMonth);
  const renewal = {
    due_on: row.supporter_renewal_due_on,
    leeway_until: row.renewal_leeway_until,
    status: row.renewal_status || supporterRenewalFor(row.owner_id).status,
  };
  const renewalCls =
    renewal.status === "overdue"
      ? " renewal-overdue"
      : renewal.status === "leeway"
        ? " renewal-leeway"
        : "";
  const dots = PAID_MONTH_LABELS.map((label, i) => {
    const m = i + 1;
    const cls = [
      "wl-paid-dot",
      months.includes(m) ? "is-paid" : "",
      isThisYear && m === curMonth ? "is-now" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `<span class="${cls}" title="${label}"></span>`;
  }).join("");
  const titleParts = [
    months.length
      ? `Paid ${supporterPayData.year}: ${months.map((m) => PAID_MONTH_LABELS[m - 1]).join(", ")}`
      : `Nothing marked paid for ${supporterPayData.year}`,
  ];
  if (owesNow) titleParts.push(`${PAID_MONTH_LABELS[curMonth - 1]} not marked yet`);
  if (renewal.due_on) {
    titleParts.push(
      `Renewal due ${formatRenewalDate(renewal.due_on)} (${RENEWAL_STATUS_LABEL[renewal.status] || renewal.status}; leeway until ${formatRenewalDate(renewal.leeway_until)})`
    );
  } else if (row.is_supporter) {
    titleParts.push("No renewal due date set");
  }
  const renewalLine = renewal.due_on
    ? `<span class="wl-paid-renewal">${escapeWl(formatRenewalDate(renewal.due_on))}</span>`
    : row.is_supporter
      ? `<span class="wl-paid-renewal">no due</span>`
      : "";
  return `<button type="button" class="wl-paid-cell${owesNow ? " owes-now" : ""}${renewalCls}" data-owner-id="${escapeWl(
    row.owner_id
  )}" data-tag="${escapeWl(row.owner_tag || row.email || "")}" title="${escapeWl(
    titleParts.join(" · ")
  )}"><span class="wl-paid-count">${months.length}/12</span><span class="wl-paid-dots">${dots}</span>${renewalLine}</button>`;
}

function renderSupporterPaidGrid() {
  const grid = document.getElementById("wlPaidGrid");
  if (!grid || !supporterPaidModalOwner) return;
  const months = supporterPaidMonths(supporterPaidModalOwner.ownerId);
  const isThisYear = supporterPayData.year === supporterPayData.current_year;
  grid.innerHTML = PAID_MONTH_LABELS.map((label, i) => {
    const m = i + 1;
    const paid = months.includes(m);
    const now = isThisYear && m === supporterPayData.current_month;
    return `<button type="button" data-month="${m}" class="wl-paid-month${paid ? " is-paid" : ""}${
      now ? " is-now" : ""
    }" aria-pressed="${paid}">${label}<span>${paid ? "Paid" : "—"}</span></button>`;
  }).join("");
  const sum = document.getElementById("wlPaidSummary");
  if (sum) sum.textContent = `${months.length} of 12 months paid in ${supporterPayData.year}.`;
}

function renderSupporterRenewalPanel() {
  const who = supporterPaidModalOwner;
  const statusEl = document.getElementById("wlRenewalStatus");
  const dateEl = document.getElementById("wlRenewalDate");
  if (!who || !statusEl) return;
  const renewal = supporterRenewalFor(who.ownerId);
  const status = renewal.status || "unset";
  const label = RENEWAL_STATUS_LABEL[status] || status;
  if (!renewal.due_on) {
    statusEl.innerHTML = `<b class="unset">Not set</b> — pick the next payment-by date (3-day leeway after).`;
  } else {
    statusEl.innerHTML = `<b class="${escapeWl(status)}">${escapeWl(label)}</b> · due <b>${escapeWl(
      formatRenewalDate(renewal.due_on)
    )}</b> · leeway until <b>${escapeWl(formatRenewalDate(renewal.leeway_until))}</b>`;
  }
  if (dateEl) dateEl.value = renewal.due_on ? String(renewal.due_on).slice(0, 10) : "";
}

function openSupporterPaidModal(ownerId, tag) {
  if (!ownerId) return;
  supporterPaidModalOwner = { ownerId, tag: tag || "owner" };
  const title = document.getElementById("wlPaidTitle");
  if (title) title.textContent = `Supporter payments — ${supporterPaidModalOwner.tag}`;
  const yearEl = document.getElementById("wlPaidYearLabel");
  if (yearEl) yearEl.textContent = String(supporterPayData.year);
  renderSupporterPaidGrid();
  renderSupporterRenewalPanel();
  const modal = document.getElementById("wlPaidModal");
  if (modal) modal.hidden = false;
}

function closeSupporterPaidModal() {
  const modal = document.getElementById("wlPaidModal");
  if (modal) modal.hidden = true;
  supporterPaidModalOwner = null;
}

function refreshSupporterPaidCell(ownerId) {
  const btn = document.querySelector(
    `#wlAdminTableWrap button.wl-paid-cell[data-owner-id="${CSS.escape(String(ownerId))}"]`
  );
  const td = btn?.parentElement;
  if (!td) return;
  const tr = btn.closest("tr");
  const supporterCb = tr?.querySelector(".wl-supporter");
  const renewal = supporterRenewalFor(ownerId);
  td.innerHTML = supporterPaidCellHtml({
    owner_id: ownerId,
    owner_tag: btn.dataset.tag,
    is_supporter: !!supporterCb?.checked,
    paid_months: supporterPaidMonths(ownerId),
    supporter_renewal_due_on: renewal.due_on,
    renewal_leeway_until: renewal.leeway_until,
    renewal_status: renewal.status,
  });
  const fresh = td.querySelector("button.wl-paid-cell");
  fresh?.addEventListener("pointerdown", (e) => e.stopPropagation());
  fresh?.addEventListener("click", (e) => {
    e.stopPropagation();
    openSupporterPaidModal(fresh.dataset.ownerId, fresh.dataset.tag);
  });
}

async function toggleSupporterPaidMonth(month, btn) {
  const who = supporterPaidModalOwner;
  if (!who || !month) return;
  const paidNow = supporterPaidMonths(who.ownerId).includes(month);
  if (btn) btn.disabled = true;
  const { data, error } = await supabase.rpc("admin_supporter_payment_set", {
    p_owner_id: who.ownerId,
    p_year: supporterPayData.year,
    p_month: month,
    p_paid: !paidNow,
  });
  if (btn) btn.disabled = false;
  if (error) {
    setWlActionStatus(`❌ ${error.message}`, false);
    return;
  }
  supporterPayData.paid[who.ownerId] = Array.isArray(data?.months) ? data.months.map(Number) : [];
  renderSupporterPaidGrid();
  refreshSupporterPaidCell(who.ownerId);
  setWlActionStatus(
    `✅ ${who.tag}: ${PAID_MONTH_LABELS[month - 1]} ${supporterPayData.year} ${paidNow ? "unmarked" : "marked paid"}.`,
    true
  );
}

async function clearSupporterPaidYearForOwner() {
  const who = supporterPaidModalOwner;
  if (!who) return;
  if (!confirm(`Clear all ${supporterPayData.year} paid months for ${who.tag}?`)) return;
  const { error } = await supabase.rpc("admin_supporter_payments_clear_year", {
    p_year: supporterPayData.year,
    p_owner_id: who.ownerId,
  });
  if (error) {
    setWlActionStatus(`❌ ${error.message}`, false);
    return;
  }
  supporterPayData.paid[who.ownerId] = [];
  renderSupporterPaidGrid();
  refreshSupporterPaidCell(who.ownerId);
  setWlActionStatus(`✅ ${who.tag}: ${supporterPayData.year} payments cleared.`, true);
}

/** Mark all 12 months paid for the selected year (annual subscription). */
async function markSupporterFullYearPaid() {
  const who = supporterPaidModalOwner;
  if (!who) return;
  const y = supporterPayData.year;
  if (
    !confirm(
      `Mark all 12 months of ${y} as paid for ${who.tag}?\n\nAlso advances Ko-fi renewal due by +1 year (from max of today / current due).\n\nUse this for a full-year subscription.`
    )
  ) {
    return;
  }
  const btn = document.getElementById("wlPaidMarkYear");
  if (btn) btn.disabled = true;
  const { data, error } = await supabase.rpc("admin_supporter_payment_set_year", {
    p_owner_id: who.ownerId,
    p_year: y,
    p_paid: true,
  });
  if (error) {
    if (btn) btn.disabled = false;
    setWlActionStatus(
      `❌ ${error.message}${
        error.message?.includes("admin_supporter_payment_set_year")
          ? " — run supporter_mark_full_year_20261019.sql"
          : ""
      }`,
      false
    );
    return;
  }
  supporterPayData.paid[who.ownerId] = Array.isArray(data?.months)
    ? data.months.map(Number)
    : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  if (!supporterPayData.years_with_data.includes(y)) {
    supporterPayData.years_with_data = [...supporterPayData.years_with_data, y];
    renderSupporterPaidYearSelect();
  }

  const bump = await supabase.rpc("admin_supporter_renewal_bump", {
    p_owner_id: who.ownerId,
    p_months: 12,
  });
  if (btn) btn.disabled = false;
  if (bump.error) {
    renderSupporterPaidGrid();
    refreshSupporterPaidCell(who.ownerId);
    setWlActionStatus(
      `✅ ${who.tag}: full year ${y} marked paid — renewal bump failed (${bump.error.message}). Set due date manually.`,
      false
    );
    return;
  }
  rememberSupporterRenewal(who.ownerId, bump.data);
  renderSupporterPaidGrid();
  renderSupporterRenewalPanel();
  refreshSupporterPaidCell(who.ownerId);
  setWlActionStatus(
    `✅ ${who.tag}: full year ${y} marked paid · renewal due ${formatRenewalDate(
      bump.data?.supporter_renewal_due_on
    )}.`,
    true
  );
}

async function saveSupporterRenewalDue() {
  const who = supporterPaidModalOwner;
  if (!who) return;
  const raw = document.getElementById("wlRenewalDate")?.value || "";
  if (!raw) {
    setWlActionStatus("❌ Pick a renewal due date (or use Clear).", false);
    return;
  }
  const { data, error } = await supabase.rpc("admin_supporter_renewal_set", {
    p_owner_id: who.ownerId,
    p_due_on: raw,
  });
  if (error) {
    setWlActionStatus(
      `❌ ${error.message}${
        /admin_supporter_renewal_set|42883/i.test(error.message || "")
          ? " — run supporter_renewal_due_20261103.sql"
          : ""
      }`,
      false
    );
    return;
  }
  rememberSupporterRenewal(who.ownerId, data);
  renderSupporterRenewalPanel();
  refreshSupporterPaidCell(who.ownerId);
  setWlActionStatus(
    `✅ ${who.tag}: renewal due ${formatRenewalDate(data?.supporter_renewal_due_on)} (leeway until ${formatRenewalDate(
      data?.renewal_leeway_until
    )}).`,
    true
  );
}

async function bumpSupporterRenewal(months) {
  const who = supporterPaidModalOwner;
  if (!who) return;
  const n = Math.max(1, Number(months) || 1);
  const { data, error } = await supabase.rpc("admin_supporter_renewal_bump", {
    p_owner_id: who.ownerId,
    p_months: n,
  });
  if (error) {
    setWlActionStatus(
      `❌ ${error.message}${
        /admin_supporter_renewal_bump|42883/i.test(error.message || "")
          ? " — run supporter_renewal_due_20261103.sql"
          : ""
      }`,
      false
    );
    return;
  }
  rememberSupporterRenewal(who.ownerId, data);
  renderSupporterRenewalPanel();
  refreshSupporterPaidCell(who.ownerId);
  setWlActionStatus(
    `✅ ${who.tag}: renewal advanced +${n} month${n === 1 ? "" : "s"} → ${formatRenewalDate(
      data?.supporter_renewal_due_on
    )}.`,
    true
  );
}

async function clearSupporterRenewalDue() {
  const who = supporterPaidModalOwner;
  if (!who) return;
  if (!confirm(`Clear renewal due date for ${who.tag}?`)) return;
  const { data, error } = await supabase.rpc("admin_supporter_renewal_set", {
    p_owner_id: who.ownerId,
    p_due_on: null,
  });
  if (error) {
    setWlActionStatus(`❌ ${error.message}`, false);
    return;
  }
  rememberSupporterRenewal(who.ownerId, {
    supporter_renewal_due_on: null,
    renewal_leeway_until: null,
    renewal_status: "unset",
    leeway_days: data?.leeway_days || 3,
  });
  renderSupporterRenewalPanel();
  refreshSupporterPaidCell(who.ownerId);
  setWlActionStatus(`✅ ${who.tag}: renewal due cleared.`, true);
}

async function clearSupporterPaidYearForAll() {
  const y = supporterPayData.year;
  if (!confirm(`Clear ${y} paid months for EVERY owner?\n\nThis cannot be undone.`)) return;
  const { data, error } = await supabase.rpc("admin_supporter_payments_clear_year", { p_year: y });
  if (error) {
    setWlActionStatus(`❌ ${error.message}`, false);
    return;
  }
  setWlActionStatus(`✅ Cleared ${data?.cleared ?? 0} paid month(s) for ${y}.`, true);
  await loadWaitingListAdmin();
}

async function writeWlClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function saveSeason2Check(ownerId, discordId, status) {
  if (discordId && !ownerId) {
    return supabase.rpc("admin_discord_visitor_set_season2_check", {
      p_discord_user_id: discordId,
      p_status: status,
    });
  }
  return supabase.rpc("admin_owner_set_season2_check", {
    p_owner_id: ownerId,
    p_status: status,
  });
}

async function setOwnerSeason2Check(selectEl) {
  const ownerId = selectEl?.dataset?.id || "";
  const discordId = selectEl?.dataset?.discord || "";
  const next = selectEl?.value || "";
  const previousDeadline = selectEl?.dataset?.deadline || "";
  if (next === "sent" && previousDeadline) {
    if (!confirm("Start a new one-week reply deadline from now?")) {
      await loadWaitingListAdmin();
      return;
    }
  }
  const { error } = await saveSeason2Check(ownerId, discordId, next);
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    await loadWaitingListAdmin();
    return;
  }
  setWlActionStatus(
    next === "sent"
      ? "✅ Message marked sent. Reply deadline is one week from now."
      : next
        ? "✅ Season 2 check updated."
        : "✅ Season 2 check cleared.",
    true
  );
  await loadWaitingListAdmin();
}

async function copySeason2CheckMessage(buttonEl) {
  const ownerId = buttonEl?.dataset?.id || "";
  const discordId = buttonEl?.dataset?.discord || "";
  const tag = buttonEl?.dataset?.tag || "";
  let deadline = buttonEl?.dataset?.deadline || "";
  let markedSent = false;
  if (!deadline) {
    const { data, error } = await saveSeason2Check(ownerId, discordId, "sent");
    if (error) {
      setWlActionStatus("❌ " + error.message, false);
      return;
    }
    deadline = data?.deadline_at || "";
    markedSent = true;
  }
  const text = season2CheckMessage(tag, deadline);
  const copied = await writeWlClipboard(text);
  const by = formatWlUkDateTime(deadline);
  setWlActionStatus(
    copied
      ? `✅ Copied the DM for ${tag || "that row"}. Reply by ${by}.`
      : `Could not copy. Reply by ${by}.`,
    copied
  );
  if (markedSent) await loadWaitingListAdmin();
}

async function fastTrackQualifying(buttonEl) {
  const ownerId = buttonEl?.dataset?.id || "";
  const tag = buttonEl?.dataset?.tag || "this member";
  if (!ownerId) return;
  const ok = confirm(
    `Fast track ${tag}?\n\nThis marks five friendlies as played and the video as submitted and approved.\n\nMid-season they can choose an empty club and handpick. Between seasons they join the club auction list.`
  );
  if (!ok) return;
  buttonEl.disabled = true;
  const { data, error } = await supabase.rpc("admin_qualifying_fast_track", {
    p_owner_id: ownerId,
  });
  buttonEl.disabled = false;
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  const door = data?.door === "club_auction" ? "the club auction list" : "handpick";
  setWlActionStatus(`✅ ${tag} is fast tracked. Five friendlies and an approved video. Next step is ${door}.`, true);
  await loadWaitingListAdmin();
}

async function setOwnerQualifyingWaiver(ownerId, waived, checkboxEl) {
  const { error } = await supabase.rpc("admin_owner_set_qualifying_waiver", {
    p_owner_id: ownerId,
    p_waived: !!waived,
  });
  if (error) {
    if (checkboxEl) checkboxEl.checked = !waived;
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  setWlActionStatus(
    waived
      ? "✅ Qualifying skipped. They can take a club, or move from one club to another, without it."
      : "✅ Qualifying is required again before they take a club or change clubs.",
    true
  );
  await loadWaitingListAdmin();
}

async function setOwnerSupporterFlag(ownerId, isSupporter, checkboxEl) {
  const { data, error } = await supabase.rpc("admin_owner_set_supporter", {
    p_owner_id: ownerId,
    p_is_supporter: !!isSupporter,
    p_note: null,
  });
  if (error) {
    if (checkboxEl) checkboxEl.checked = !isSupporter;
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  setWlActionStatus(
    isSupporter
      ? "✅ Marked as Ko-fi Supporter — moved to top of section."
      : "✅ Supporter unset — returned to normal section order.",
    true
  );
  // Re-render so supporters pin / unpin in the current Season 1 + activity order.
  await loadWaitingListAdmin();
}

async function restoreWaitingListOrder() {
  setWlActionStatus("Restoring…");
  const { error } = await supabase.rpc("admin_waiting_list_restore_join_order");
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  await loadWaitingListAdmin();
  setWlActionStatus("✅ Join-date order restored (admin overrides cleared).", true);
}

function wlActionEmail() {
  return document.getElementById("wlActionEmail")?.value?.trim() || "";
}

async function directAssignFromWaitingList() {
  const email = wlActionEmail();
  const club = document.getElementById("wlAssignClub")?.value?.trim();
  let discordTag = document.getElementById("wlAssignDiscordTag")?.value?.trim() || "";
  if (!email || !club) {
    setWlActionStatus("Enter member email and club ShortName.", false);
    return;
  }
  if (!discordTag) {
    discordTag =
      window.prompt(
        "Discord tag / display name for NEW OWNER news (leave blank if already set):",
        ""
      )?.trim() || "";
  }
  if (discordTag) {
    setWlActionStatus("Saving Discord tag…");
    const { error: tagErr } = await supabase.rpc("admin_owner_set_tag", {
    p_owner_email: email,
      p_tag: discordTag,
  });
    if (tagErr) {
      setWlActionStatus("❌ " + tagErr.message, false);
    return;
  }
  }
  setWlActionStatus("Assigning…");
  const { error } = await supabase.rpc("admin_waiting_list_assign_club", {
    p_owner_email: email,
    p_club_short_name: club,
  });
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  await loadWaitingListAdmin();
  await loadOwnerList();
  setWlActionStatus(`✅ ${email} assigned to ${club.toUpperCase()}.`, true);
}

async function setWaitingListAbsence(on, { email = "", tag = "" } = {}) {
  const targetEmail = (email || wlActionEmail()).trim();
  if (!targetEmail) {
    setWlActionStatus("Enter member email, or use Actions on a waiting-list row.", false);
    return;
  }
  const who = tag || targetEmail;
  const note = on ? "Marked on absence by admin" : null;
  setWlActionStatus(on ? `Marking ${who} on absence…` : `Clearing absence for ${who}…`);
  const { error } = await supabase.rpc("admin_waiting_list_set_absence", {
    p_owner_email: targetEmail,
    p_on_absence: on,
    p_note: note,
  });
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  await loadWaitingListAdmin();
  setWlActionStatus(
    on ? `✅ ${who} marked on absence.` : `✅ Absence cleared for ${who}.`,
    true
  );
}

async function removeFromWaitingList({ ownerId = null, email = "", tag = "" } = {}) {
  const label = tag || email || "this member";
  if (!ownerId && !email) {
    setWlActionStatus("Enter member email, or use Remove on a row.", false);
    return;
  }
  if (
    !confirm(
      `Remove ${label} from the waiting list?\n\nTheir login stays; they are archived and can be unarchived later.`
    )
  ) {
    return;
  }

  setWlActionStatus("Removing…");
  const payload = {};
  if (ownerId) payload.p_owner_id = ownerId;
  if (email) payload.p_owner_email = email;

  const { data, error } = await supabase.rpc("admin_waiting_list_remove", payload);
  if (error) {
    setWlActionStatus("❌ " + error.message, false);
    return;
  }
  await loadWaitingListAdmin();
  await loadOwnerList();
  setWlActionStatus(
    `✅ Removed ${data?.owner_tag || data?.email || label} from waiting list.`,
    true
  );
}
