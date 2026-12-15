import {
  initAdminPage,
  isGpslAdminUser,
  isModView,
  primeAdminPageChrome,
  setStatus,
  supabase,
} from "./admin_common.js?v=20261116-mod-scope";

primeAdminPageChrome();

/** @type {Array<Record<string, unknown>>} */
let allMembers = [];
/** @type {Record<string, unknown>|null} */
let lastAudit = null;
/** @type {Record<string, unknown>|null} */
let lastGpslAudit = null;
let clubAuctionStartingBalance = 650000000;
/** @type {string|null} */
let openPanelId = null;
/** @type {"add"|"tag"|null} */
let openPanelKind = null;
let allowCreateLogin = false;

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatJoinedAt(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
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

async function loadClubAuctionConfig() {
  const { data } = await supabase.rpc("club_auction_get_config");
  if (data?.starting_balance > 0) {
    clubAuctionStartingBalance = Math.round(Number(data.starting_balance));
  }
}

function gpslStatusHtml(m) {
  if (m.awaiting_club_auction) {
    return `<span class="discord-status auction">Awaiting club auction</span>`;
  }
  if (m.on_waiting_list) {
    return `<span class="discord-status on-list">On waiting list</span>`;
  }
  if (m.gpsl_club) {
    return `<span class="discord-status active">${escapeHtml(m.gpsl_club)}</span>`;
  }
  if (m.gpsl_status) {
    return `<span class="discord-status active">${escapeHtml(m.gpsl_status)}</span>`;
  }
  return `<span class="discord-status none">Not on GPSL</span>`;
}

function roleTierHtml(m) {
  if (m.actual_tier == null && m.expected_tier) {
    return `<span class="discord-meta">expect ${escapeHtml(m.expected_tier)}</span>`;
  }
  const actual = m.actual_tier || "—";
  const expected = m.expected_tier || "—";
  const mismatch =
    m.role_mismatch === true ||
    (m.actual_tier && m.expected_tier && m.actual_tier !== m.expected_tier);
  const cls = mismatch ? "mismatch" : "ok-tier";
  return `<span class="discord-status ${cls}">${escapeHtml(actual)} → want ${escapeHtml(expected)}</span>`;
}

function memberRoleKey(m) {
  if (m.actual_tier) return String(m.actual_tier);
  return String(m.expected_tier || "none");
}

function memberGpslKey(m) {
  const status = String(m.gpsl_status || "").toLowerCase();
  if (status === "archived") return "archived";
  if (status === "on_break") return "on_break";
  if (status === "on_absence") return "on_absence";
  if (m.awaiting_club_auction || status === "awaiting_club_auction") return "auction";
  if (m.on_waiting_list || status === "member") return "waiting";
  if (m.gpsl_club || status === "active") return "club";
  return "none";
}

function filteredMembers() {
  const q = (document.getElementById("discordSearch")?.value || "")
    .trim()
    .toLowerCase();
  const hideKnown = document.getElementById("discordHideKnown")?.checked === true;
  const mismatchesOnly =
    document.getElementById("discordShowMismatches")?.checked === true;
  const roleFilter = document.getElementById("discordRoleFilter")?.value || "";
  const gpslFilter = document.getElementById("discordGpslFilter")?.value || "";

  return allMembers.filter((m) => {
    if (roleFilter && memberRoleKey(m) !== roleFilter) return false;
    if (gpslFilter && memberGpslKey(m) !== gpslFilter) return false;
    if (hideKnown && (m.on_waiting_list || m.awaiting_club_auction || m.gpsl_club || m.gpsl_status)) {
      return false;
    }
    if (
      mismatchesOnly &&
      !(
        m.role_mismatch === true ||
        (m.actual_tier && m.expected_tier && m.actual_tier !== m.expected_tier)
      )
    ) {
      return false;
    }
    if (!q) return true;
    const hay = [
      m.display_name,
      m.username,
      m.global_name,
      m.nick,
      m.gpsl_club,
      m.gpsl_matched_tag,
      m.gpsl_email,
      m.expected_tier,
      m.actual_tier,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

function renderAuditPanel() {
  const el = document.getElementById("discordAuditPanel");
  if (!el) return;

  const g = lastGpslAudit?.gpsl || null;
  const a = lastAudit || null;
  const dc = a?.discord_role_counts || null;
  const ex = a?.expected_from_guild_match || null;
  const link = a?.gpsl_linkage || g || null;

  if (!g && !a) {
    el.innerHTML = `<p class="note" style="margin:0;">Membership audit not loaded yet.</p>`;
    return;
  }

  const mismatchN = a?.role_mismatches;
  const ownersMissing =
    link?.club_owners_missing_discord_id ??
    g?.club_owners_missing_discord_id ??
    null;

  el.innerHTML = `
    <h3>Owner / Member / Visitor audit</h3>
    <div class="discord-audit-grid">
      <div>
        <div class="k">Discord Owner role</div>
        <div class="v">${dc ? escapeHtml(dc.owner) : "—"}</div>
      </div>
      <div>
        <div class="k">Discord Member role</div>
        <div class="v">${dc ? escapeHtml(dc.member) : "—"}</div>
      </div>
      <div>
        <div class="k">Discord Visitor role</div>
        <div class="v">${dc ? escapeHtml(dc.visitor) : "—"}</div>
      </div>
      <div>
        <div class="k">Discord none of 3</div>
        <div class="v">${dc ? escapeHtml(dc.none_of_three) : "—"}</div>
      </div>
      <div>
        <div class="k">GPSL club owners</div>
        <div class="v">${escapeHtml(g?.club_owners ?? link?.club_owners ?? "—")}</div>
      </div>
      <div>
        <div class="k">Owners with Discord ID</div>
        <div class="v">${escapeHtml(
          g?.club_owners_with_discord_id ?? link?.club_owners_with_discord_id ?? "—"
        )}</div>
      </div>
      <div>
        <div class="k">GPSL registry (non-archived)</div>
        <div class="v">${escapeHtml(g?.registry_non_archived ?? "—")}</div>
      </div>
      <div>
        <div class="k">Registry with Discord ID</div>
        <div class="v">${escapeHtml(
          g?.registry_non_archived_with_discord_id ??
            g?.registry_with_discord_id ??
            link?.registry_with_discord_id ??
            "—"
        )}</div>
      </div>
      <div>
        <div class="k">Expected from guild match</div>
        <div class="v" style="font-size:14px;">
          ${
            ex
              ? `O ${escapeHtml(ex.owner)} · M ${escapeHtml(ex.member)} · V ${escapeHtml(ex.visitor)}`
              : "—"
          }
        </div>
      </div>
      <div>
        <div class="k">Role mismatches</div>
        <div class="v ${mismatchN > 0 ? "warn" : ""}">${
          mismatchN == null ? "—" : escapeHtml(mismatchN)
        }</div>
      </div>
    </div>
    <p class="note" style="margin:10px 0 0;">
      ${
        ownersMissing > 0
          ? `<span class="warn">${escapeHtml(ownersMissing)} club owners have no discord_user_id on GPSL</span> — they cannot get the Owner role until linked. `
          : ""
      }
      Sync linked only touches linked accounts. Sync entire guild assigns Visitor to Discord-only people
      and corrects roles for everyone the bot can see.
      ${
        Array.isArray(a?.sample_mismatches) && a.sample_mismatches.length
          ? ` Sample gap: ${escapeHtml(
              a.sample_mismatches
                .slice(0, 3)
                .map(
                  (x) =>
                    `${x.display_name || x.username} (${x.actual}→${x.expected})`
                )
                .join("; ")
            )}.`
          : ""
      }
    </p>
  `;
}

function defaultTag(m) {
  return String(m.username || m.display_name || "").trim();
}

function renderTable() {
  const wrap = document.getElementById("discordTableWrap");
  if (!wrap) return;

  const rows = filteredMembers();
  const countEl = document.getElementById("discordFilterCount");
  if (countEl) {
    countEl.textContent = allMembers.length
      ? `${rows.length} of ${allMembers.length}`
      : "";
  }
  if (!allMembers.length) {
    wrap.innerHTML = `<p class="note">No members loaded yet — click Refresh from Discord.</p>`;
    return;
  }

  if (!rows.length) {
    wrap.innerHTML = `<p class="note">No members match the filter.</p>`;
    return;
  }

  wrap.innerHTML = `
    <table class="discord-table">
      <thead>
        <tr>
          <th>#</th>
          <th>Member</th>
          <th>Joined Discord</th>
          <th>GPSL</th>
          <th>Discord role</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${rows
          .map((m, idx) => {
            const id = String(m.discord_user_id);
            const avatar = m.avatar_url
              ? `<img class="discord-avatar" src="${escapeHtml(m.avatar_url)}" alt="">`
              : `<span class="discord-avatar" style="display:inline-block;"></span>`;
            const onGpsl =
              m.on_waiting_list || m.awaiting_club_auction || m.gpsl_club || m.gpsl_status;
            const addOpen = openPanelId === id && openPanelKind === "add";
            const tagOpen = openPanelId === id && openPanelKind === "tag";
            const tagValue = escapeHtml(defaultTag(m));
            const emailValue = escapeHtml(m.gpsl_email || "");
            return `
          <tr data-discord-id="${escapeHtml(id)}">
            <td class="discord-meta">${idx + 1}</td>
            <td>
              ${avatar}
              <b>${escapeHtml(m.display_name)}</b>
              <div class="discord-meta">@${escapeHtml(m.username || "—")}${
                m.gpsl_matched_tag
                  ? ` · tag ${escapeHtml(m.gpsl_matched_tag)}`
                  : ""
              }${
                m.gpsl_match_via === "discord_user_id"
                  ? " · linked id"
                  : m.gpsl_match_via === "tag"
                    ? " · tag match"
                    : ""
              }</div>
            </td>
            <td>${escapeHtml(formatJoinedAt(m.joined_at))}</td>
            <td>${gpslStatusHtml(m)}</td>
            <td>${roleTierHtml(m)}</td>
            <td>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">
                ${
                  onGpsl || !allowCreateLogin
                    ? ""
                    : `<button type="button" class="button secondary discord-add-btn" data-id="${escapeHtml(id)}">Add to waiting list</button>`
                }
                <button type="button" class="button secondary discord-tag-btn" data-id="${escapeHtml(id)}">Set owner tag</button>
              </div>
              ${
                allowCreateLogin
                  ? `<div class="discord-add-panel${addOpen ? " open" : ""}" id="add-panel-${escapeHtml(id)}">
                <div class="row">
                  <input type="email" class="discord-email" data-id="${escapeHtml(id)}" placeholder="Owner email" autocomplete="off">
                  <input type="password" class="discord-password" data-id="${escapeHtml(id)}" placeholder="Temp password (min 6)" autocomplete="new-password">
                  <input type="text" class="discord-tag-add" data-id="${escapeHtml(id)}" value="${tagValue}" placeholder="Owner tag">
                </div>
                <button type="button" class="button discord-confirm-add" data-id="${escapeHtml(id)}">Create &amp; add to list</button>
                <button type="button" class="button secondary discord-cancel-panel" data-id="${escapeHtml(id)}">Cancel</button>
              </div>`
                  : ""
              }
              <div class="discord-add-panel${tagOpen ? " open" : ""}" id="tag-panel-${escapeHtml(id)}">
                <div class="row">
                  <input type="email" class="discord-tag-email" data-id="${escapeHtml(id)}" value="${emailValue}" placeholder="GPSL owner email" autocomplete="off">
                  <input type="text" class="discord-tag-value" data-id="${escapeHtml(id)}" value="${tagValue}" placeholder="Owner tag (Discord name)">
                </div>
                <button type="button" class="button discord-confirm-tag" data-id="${escapeHtml(id)}">Save owner tag</button>
                <button type="button" class="button secondary discord-cancel-panel" data-id="${escapeHtml(id)}">Cancel</button>
              </div>
            </td>
          </tr>`;
          })
          .join("")}
      </tbody>
    </table>
  `;

  wrap.querySelectorAll(".discord-add-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPanelId = btn.getAttribute("data-id");
      openPanelKind = "add";
      renderTable();
    });
  });
  wrap.querySelectorAll(".discord-tag-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPanelId = btn.getAttribute("data-id");
      openPanelKind = "tag";
      renderTable();
    });
  });
  wrap.querySelectorAll(".discord-cancel-panel").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPanelId = null;
      openPanelKind = null;
      renderTable();
    });
  });
  wrap.querySelectorAll(".discord-confirm-add").forEach((btn) => {
    btn.addEventListener("click", () => confirmAdd(btn.getAttribute("data-id")));
  });
  wrap.querySelectorAll(".discord-confirm-tag").forEach((btn) => {
    btn.addEventListener("click", () => confirmSetTag(btn.getAttribute("data-id")));
  });
}

async function loadGpslAudit() {
  const { data, error } = await supabase.rpc("admin_discord_gpsl_roles_audit");
  if (error) {
    lastGpslAudit = null;
    // RPC may not be deployed yet — panel still works from Discord audit
    return;
  }
  lastGpslAudit = data && typeof data === "object" ? data : null;
  renderAuditPanel();
}

async function loadMembers() {
  setStatus("discordStatus", "Loading Discord members…");
  const { data, error } = await invokeEdgeFunction("discord-guild-members", {});
  if (error) {
    const hint =
      error.message?.includes("404") || error.message?.includes("FunctionsFetchError")
        ? " — deploy discord-guild-members and set DISCORD_BOT_TOKEN + DISCORD_GUILD_ID secrets"
        : "";
    setStatus("discordStatus", "❌ " + error.message + hint, false);
    return;
  }

  allMembers = Array.isArray(data?.members) ? data.members : [];
  lastAudit = data?.audit && typeof data.audit === "object" ? data.audit : null;
  renderAuditPanel();

  const mismatchN = lastAudit?.role_mismatches;
  setStatus(
    "discordStatus",
    `✅ ${allMembers.length} member${allMembers.length === 1 ? "" : "s"} (oldest first)` +
      (mismatchN != null ? ` · ${mismatchN} role mismatch${mismatchN === 1 ? "" : "es"}` : ""),
    true
  );
  openPanelId = null;
  openPanelKind = null;
  renderTable();
}

async function confirmAdd(discordId) {
  const emailEl = document.querySelector(`.discord-email[data-id="${discordId}"]`);
  const passEl = document.querySelector(`.discord-password[data-id="${discordId}"]`);
  const tagEl = document.querySelector(`.discord-tag-add[data-id="${discordId}"]`);

  const email = emailEl?.value?.trim().toLowerCase() || "";
  const password = passEl?.value?.trim() || "";
  const ownerTag = tagEl?.value?.trim() || "";

  if (!email) {
    setStatus("discordStatus", "Enter owner email.", false);
    return;
  }
  if (password.length < 6) {
    setStatus("discordStatus", "Password must be at least 6 characters.", false);
    return;
  }

  setStatus("discordStatus", `Creating ${email} and adding to waiting list…`);

  const { error } = await invokeEdgeFunction("create-owner-club-auction", {
    email,
    password,
    startingBalance: clubAuctionStartingBalance,
    ownerTag: ownerTag || undefined,
  });

  if (error) {
    setStatus("discordStatus", "❌ " + error.message, false);
    return;
  }

  if (ownerTag) {
    await supabase.rpc("admin_owner_set_tag", {
      p_owner_email: email,
      p_tag: ownerTag,
    });
  }

  setStatus(
    "discordStatus",
    `✅ ${email} added to waiting list${ownerTag ? ` (tag ${ownerTag})` : ""}. Share login; invite from Waiting list when ready.`,
    true
  );
  openPanelId = null;
  openPanelKind = null;
  await loadMembers();
}

async function confirmSetTag(discordId) {
  const emailEl = document.querySelector(`.discord-tag-email[data-id="${discordId}"]`);
  const tagEl = document.querySelector(`.discord-tag-value[data-id="${discordId}"]`);

  const email = emailEl?.value?.trim().toLowerCase() || "";
  const tag = tagEl?.value?.trim() || "";

  if (!email) {
    setStatus("discordStatus", "Enter the GPSL owner email to update.", false);
    return;
  }
  if (!tag) {
    setStatus("discordStatus", "Enter an owner tag.", false);
    return;
  }

  setStatus("discordStatus", `Saving tag “${tag}” for ${email}…`);

  const { data, error } = await supabase.rpc("admin_owner_set_tag", {
    p_owner_email: email,
    p_tag: tag,
  });

  if (error) {
    setStatus("discordStatus", "❌ " + error.message, false);
    return;
  }

  const clubNote = data?.club_short_name ? ` (${data.club_short_name})` : "";
  setStatus(
    "discordStatus",
    `✅ Tag set to “${data?.owner_tag || tag}” for ${email}${clubNote}`,
    true
  );
  openPanelId = null;
  openPanelKind = null;
  await loadMembers();
}

async function syncDiscordRolesFromGpsl() {
  const btn = document.getElementById("discordSyncRolesBtn");
  if (btn) btn.disabled = true;
  setStatus(
    "discordStatus",
    "Syncing Discord roles from GPSL (linked accounts)…"
  );

  const { data, error } = await invokeEdgeFunction("discord-sync-roles", {
    action: "sync_linked",
    limit: 200,
  });

  if (btn) btn.disabled = false;

  if (error) {
    const hint = /roles_not_configured|Unauthorized|Failed to send/i.test(
      error.message || ""
    )
      ? " — deploy discord-sync-roles, set DISCORD_ROLE_*_ID secrets, run discord_role_sync_from_gpsl_20261021.sql"
      : "";
    setStatus("discordStatus", "❌ " + error.message + hint, false);
    return;
  }
  if (data?.reason === "roles_not_configured" || data?.ok === false) {
    setStatus(
      "discordStatus",
      `❌ ${data?.error || data?.reason || "Role sync not ready"}`,
      false
    );
    return;
  }

  setStatus(
    "discordStatus",
    `✅ Linked sync: ${data?.changed ?? 0} updated · ${data?.scanned ?? 0} checked` +
      (data?.errors ? ` · ${data.errors} errors` : "") +
      " (Member = GPSL account, Owner = has club).",
    true
  );
  await loadMembers();
}

async function syncEntireGuildRoles() {
  const btn = document.getElementById("discordSyncGuildBtn");
  if (btn) btn.disabled = true;

  let after = null;
  let totalScanned = 0;
  let totalChanged = 0;
  let totalErrors = 0;
  let pages = 0;
  const failures = [];

  try {
    for (;;) {
      pages += 1;
      setStatus(
        "discordStatus",
        `Syncing entire guild… page ${pages} (scanned ${totalScanned})…`
      );
      const { data, error } = await invokeEdgeFunction("discord-sync-roles", {
        action: "sync_guild",
        limit: 80,
        after,
      });
      if (error) {
        setStatus("discordStatus", "❌ " + error.message, false);
        return;
      }
      if (data?.reason === "roles_not_configured" || data?.ok === false) {
        setStatus(
          "discordStatus",
          `❌ ${data?.error || data?.reason || "Role sync not ready"}`,
          false
        );
        return;
      }
      totalScanned += Number(data?.scanned || 0);
      totalChanged += Number(data?.changed || 0);
      totalErrors += Number(data?.errors || 0);
      if (Array.isArray(data?.failures)) {
        for (const row of data.failures) {
          if (failures.length >= 8) break;
          const who = row?.name || row?.discord_user_id || "someone";
          failures.push(`${who}: ${row?.error || "failed"}`);
        }
      }
      if (data?.done || !data?.next_after) break;
      after = data.next_after;
      if (pages >= 40) break;
    }

    const failNote = failures.length ? ` — ${failures.join(" · ")}` : "";
    setStatus(
      "discordStatus",
      `Guild sync: ${totalChanged} updated · ${totalScanned} checked` +
        (totalErrors ? ` · ${totalErrors} not changed` : "") +
        failNote,
      totalErrors === 0
    );
    await loadMembers();
  } finally {
    if (btn) btn.disabled = false;
  }
}

let welcomeSendOffset = 0;

const WELCOME_NUDGE = {
  action: "welcome_members",
  min_joined_days: 7,
  exclude_club_within_days: 21,
  dm_only: true,
  include_visitors: true,
};

function welcomeRecipientRows(recipients) {
  if (!Array.isArray(recipients) || !recipients.length) {
    return `<p class="note">Nobody matches.</p>`;
  }
  return `<table class="discord-table">
    <thead><tr><th>Name</th><th>Role</th><th>Days in server</th></tr></thead>
    <tbody>${recipients
      .map((r) => {
        const name = r.display_name || r.username || r.discord_user_id || "—";
        const role = r.audience === "member" ? "Member" : "Visitor";
        const days = r.days_in_server == null ? "—" : String(r.days_in_server);
        return `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(role)}</td><td>${escapeHtml(days)}</td></tr>`;
      })
      .join("")}</tbody>
  </table>`;
}

function renderWelcomePreview(data) {
  const box = document.getElementById("welcomePreview");
  if (!box) return;
  const members = Number(data?.member_not_owner || 0);
  const visitors = Number(data?.visitors_week_plus || 0);
  const total = Number(data?.matching_total || 0);
  const listed = Array.isArray(data?.recipients) ? data.recipients.length : 0;
  box.innerHTML = `<div class="discord-audit">
    <h3>${total} would get a DM</h3>
    <div class="discord-audit-grid">
      <div><div class="k">Members</div><div class="v">${members}</div></div>
      <div><div class="k">Visitors</div><div class="v">${visitors}</div></div>
      <div><div class="k">Owner role skipped</div><div class="v">${Number(data?.skipped_owner_role || 0)}</div></div>
      <div><div class="k">Joined in the last week</div><div class="v">${Number(data?.skipped_recent_join || 0)}</div></div>
      <div><div class="k">In charge within 3 weeks</div><div class="v">${Number(data?.skipped_club_charge || 0)}</div></div>
    </div>
  </div>
  ${total > listed ? `<p class="note">Showing ${listed} of ${total}.</p>` : ""}
  ${welcomeRecipientRows(data?.recipients)}`;
}

async function previewQualifyingWelcome() {
  if (!allowCreateLogin) return;
  const btn = document.getElementById("welcomePreviewBtn");
  const sendBtn = document.getElementById("welcomeSendBtn");
  welcomeSendOffset = 0;
  if (btn) btn.disabled = true;
  if (sendBtn) sendBtn.disabled = true;
  setStatus("welcomeStatus", "Previewing…");
  try {
    const { data, error } = await invokeEdgeFunction("discord-welcome-pack", {
      ...WELCOME_NUDGE,
      dry_run: true,
      limit: 500,
      offset: 0,
    });
    if (error || data?.ok === false) {
      setStatus("welcomeStatus", error?.message || data?.error || data?.reason || "Preview failed", false);
      return;
    }
    renderWelcomePreview(data);
    const total = Number(data?.matching_total || 0);
    setStatus("welcomeStatus", `Preview only. ${total} would be sent. Nothing has been sent.`, true);
    if (sendBtn) sendBtn.disabled = total < 1;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function sendQualifyingWelcome() {
  if (!allowCreateLogin) return;
  const previewBtn = document.getElementById("welcomePreviewBtn");
  const sendBtn = document.getElementById("welcomeSendBtn");
  if (previewBtn) previewBtn.disabled = true;
  if (sendBtn) sendBtn.disabled = true;
  let offset = welcomeSendOffset;
  let welcomed = 0;
  let failed = 0;
  let pages = 0;
  let finished = false;
  try {
    for (;;) {
      pages += 1;
      setStatus("welcomeStatus", `Sending… ${welcomed} sent so far (batch ${pages}).`);
      const { data, error } = await invokeEdgeFunction("discord-welcome-pack", {
        ...WELCOME_NUDGE,
        dry_run: false,
        limit: 12,
        offset,
      });
      if (error || data?.ok === false) {
        welcomeSendOffset = offset;
        setStatus(
          "welcomeStatus",
          `${error?.message || data?.error || data?.reason || "Send failed"} · ${welcomed} sent · ${failed} failed. Send again to continue from here.`,
          false
        );
        return;
      }
      welcomed += Number(data?.welcomed || 0);
      failed += Number(data?.errors || 0);
      const processed = Number(data?.processed || 0);
      const remaining = Number(data?.remaining || 0);
      if (processed < 1 || remaining < 1) {
        finished = true;
        break;
      }
      offset += processed;
      welcomeSendOffset = offset;
      if (pages >= 80) break;
    }
    if (finished) {
      welcomeSendOffset = 0;
      setStatus(
        "welcomeStatus",
        `Done. ${welcomed} sent` + (failed ? ` · ${failed} failed` : "") + ".",
        failed === 0
      );
    } else {
      setStatus(
        "welcomeStatus",
        `Stopped after ${welcomed} sent. Send again to continue.`,
        false
      );
    }
  } finally {
    if (previewBtn) previewBtn.disabled = false;
    if (sendBtn) sendBtn.disabled = finished;
  }
}

async function previewGreatHallRewrite() {
  if (!allowCreateLogin) return;
  const previewBtn = document.getElementById("hallRefreshPreviewBtn");
  const runBtn = document.getElementById("hallRefreshBtn");
  if (previewBtn) previewBtn.disabled = true;
  if (runBtn) runBtn.disabled = true;
  setStatus("welcomeStatus", "Listing recent Great Hall welcomes…");
  try {
    const { data, error } = await invokeEdgeFunction("discord-welcome-pack", {
      action: "refresh_great_hall",
      dry_run: true,
      limit: 10,
    });
    if (error || data?.ok === false) {
      setStatus(
        "welcomeStatus",
        error?.message || data?.error || data?.reason || "Could not list Great Hall posts",
        false
      );
      return;
    }
    const listed = Number(data?.listed || 0);
    const box = document.getElementById("welcomePreview");
    if (box) {
      box.innerHTML = listed
        ? `<p class="note">${listed} recent Great Hall welcome${listed === 1 ? "" : "s"} would be rewritten to the current pack. DMs stay.</p>`
        : `<p class="note">No tracked Great Hall welcomes found.</p>`;
    }
    setStatus(
      "welcomeStatus",
      listed
        ? `${listed} Great Hall post${listed === 1 ? "" : "s"} ready to rewrite. Nothing edited yet.`
        : "Nothing in Great Hall to rewrite.",
      true
    );
    if (runBtn) runBtn.disabled = listed < 1;
  } finally {
    if (previewBtn) previewBtn.disabled = false;
  }
}

async function rewriteGreatHallPosts() {
  if (!allowCreateLogin) return;
  const previewBtn = document.getElementById("hallRefreshPreviewBtn");
  const runBtn = document.getElementById("hallRefreshBtn");
  if (previewBtn) previewBtn.disabled = true;
  if (runBtn) runBtn.disabled = true;
  setStatus("welcomeStatus", "Rewriting Great Hall welcomes…");
  try {
    const { data, error } = await invokeEdgeFunction("discord-welcome-pack", {
      action: "refresh_great_hall",
      dry_run: false,
      limit: 10,
    });
    if (error || data?.ok === false) {
      setStatus(
        "welcomeStatus",
        error?.message || data?.error || "Rewrite failed",
        false
      );
      return;
    }
    const updated = Number(data?.updated || 0);
    const failed = Number(data?.errors || 0);
    setStatus(
      "welcomeStatus",
      `Great Hall rewritten: ${updated}` +
        (failed ? ` · ${failed} failed` : "") +
        ". DMs were left in place.",
      failed === 0
    );
  } finally {
    if (previewBtn) previewBtn.disabled = false;
    if (runBtn) runBtn.disabled = true;
  }
}

async function previewGreatHallRemovals() {
  if (!allowCreateLogin) return;
  const previewBtn = document.getElementById("hallRemovePreviewBtn");
  const removeBtn = document.getElementById("hallRemoveBtn");
  if (previewBtn) previewBtn.disabled = true;
  if (removeBtn) removeBtn.disabled = true;
  setStatus("welcomeStatus", "Checking Great Hall posts…");
  try {
    const { data, error } = await invokeEdgeFunction("discord-welcome-pack", {
      action: "remove_great_hall",
      dry_run: true,
      via: "welcome_members",
      within_hours: 72,
      limit: 200,
    });
    if (error || data?.ok === false) {
      setStatus(
        "welcomeStatus",
        error?.message || data?.error || data?.reason || "Could not check Great Hall posts",
        false
      );
      return;
    }
    const matching = Number(data?.matching || 0);
    const box = document.getElementById("welcomePreview");
    if (box) {
      box.innerHTML = matching
        ? `<p class="note">${matching} Great Hall post${matching === 1 ? "" : "s"} from the last 3 days. DMs are not removed.</p>`
        : `<p class="note">No Great Hall posts from the qualifying send in the last 3 days.</p>`;
    }
    setStatus(
      "welcomeStatus",
      matching
        ? `${matching} Great Hall post${matching === 1 ? "" : "s"} can be removed. Nothing deleted yet.`
        : "Nothing in Great Hall to remove.",
      true
    );
    if (removeBtn) removeBtn.disabled = matching < 1;
  } finally {
    if (previewBtn) previewBtn.disabled = false;
  }
}

async function removeGreatHallPosts() {
  if (!allowCreateLogin) return;
  const previewBtn = document.getElementById("hallRemovePreviewBtn");
  const removeBtn = document.getElementById("hallRemoveBtn");
  if (previewBtn) previewBtn.disabled = true;
  if (removeBtn) removeBtn.disabled = true;
  let deleted = 0;
  let missing = 0;
  let failed = 0;
  let pages = 0;
  try {
    for (;;) {
      pages += 1;
      setStatus("welcomeStatus", `Removing Great Hall posts… ${deleted} deleted so far.`);
      const { data, error } = await invokeEdgeFunction("discord-welcome-pack", {
        action: "remove_great_hall",
        dry_run: false,
        via: "welcome_members",
        within_hours: 72,
        limit: 15,
      });
      if (error || data?.ok === false) {
        setStatus(
          "welcomeStatus",
          `${error?.message || data?.error || "Remove failed"} · ${deleted} deleted`,
          false
        );
        return;
      }
      deleted += Number(data?.deleted || 0);
      missing += Number(data?.already_gone || 0);
      failed += Number(data?.errors || 0);
      const processed = Number(data?.processed || 0);
      const remaining = Number(data?.remaining || 0);
      if (processed < 1 || remaining < 1) break;
      if (pages >= 80) break;
    }
    setStatus(
      "welcomeStatus",
      `Great Hall posts removed: ${deleted}` +
        (missing ? ` · ${missing} already gone` : "") +
        (failed ? ` · ${failed} failed` : "") +
        ". DMs were left in place.",
      failed === 0
    );
  } finally {
    if (previewBtn) previewBtn.disabled = false;
    if (removeBtn) removeBtn.disabled = true;
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const user = await initAdminPage({ allowMod: true });
  if (!user) return;
  allowCreateLogin = isGpslAdminUser(user) && !isModView();

  await loadClubAuctionConfig();
  await loadGpslAudit();

  document.getElementById("discordRefreshBtn")?.addEventListener("click", loadMembers);
  document
    .getElementById("discordSyncRolesBtn")
    ?.addEventListener("click", syncDiscordRolesFromGpsl);
  document
    .getElementById("discordSyncGuildBtn")
    ?.addEventListener("click", syncEntireGuildRoles);
  document.getElementById("discordSearch")?.addEventListener("input", renderTable);
  document.getElementById("discordRoleFilter")?.addEventListener("change", renderTable);
  document.getElementById("discordGpslFilter")?.addEventListener("change", renderTable);
  document.getElementById("discordHideKnown")?.addEventListener("change", renderTable);
  document
    .getElementById("discordShowMismatches")
    ?.addEventListener("change", renderTable);
  document
    .getElementById("welcomePreviewBtn")
    ?.addEventListener("click", previewQualifyingWelcome);
  document
    .getElementById("welcomeSendBtn")
    ?.addEventListener("click", sendQualifyingWelcome);
  document
    .getElementById("hallRefreshPreviewBtn")
    ?.addEventListener("click", previewGreatHallRewrite);
  document
    .getElementById("hallRefreshBtn")
    ?.addEventListener("click", rewriteGreatHallPosts);
  document
    .getElementById("hallRemovePreviewBtn")
    ?.addEventListener("click", previewGreatHallRemovals);
  document
    .getElementById("hallRemoveBtn")
    ?.addEventListener("click", removeGreatHallPosts);

  await loadMembers();
});
