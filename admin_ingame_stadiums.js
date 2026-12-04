import { initAdminPage, primeAdminPageChrome, supabase, whenDomReady } from "./admin_common.js?v=20261204-ingame-stadium";
import { stadiumImageUrl } from "./stadium_images.js";

primeAdminPageChrome();

let names = [];
let clubs = [];
let assigned = new Map();
let draft = new Map();

function setStatus(msg, ok = true) {
  const el = document.getElementById("pageStatus");
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle("err", ok === false);
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function nameById(id) {
  return names.find((row) => String(row.id) === String(id)) || null;
}

function searchText() {
  return String(document.getElementById("stadiumSearch")?.value || "")
    .trim()
    .toLowerCase();
}

function ownedOnly() {
  return Boolean(document.getElementById("ownedOnly")?.checked);
}

function clubIsOwned(club) {
  return Boolean(String(club?.owner_id || "").trim());
}

function renderNames() {
  const list = document.getElementById("nameList");
  const filter = searchText();
  if (!names.length) {
    list.innerHTML = `<li class="ig-note">No stadium names yet.</li>`;
    return;
  }
  const visible = names.filter((row) => {
    if (!filter) return true;
    return String(row.name || "").toLowerCase().includes(filter);
  });
  if (!visible.length) {
    list.innerHTML = `<li class="ig-note">No stadium names match.</li>`;
    return;
  }
  list.innerHTML = visible
    .map(
      (row) => `
      <li class="ig-row">
        <input type="text" maxlength="80" value="${escapeHtml(row.name)}" data-id="${row.id}" aria-label="Stadium name">
        <span class="ig-actions">
          <button type="button" class="primary" data-rename="${row.id}">Save name</button>
          <button type="button" class="danger" data-delete="${row.id}">Delete</button>
        </span>
      </li>`
    )
    .join("");
}

function stadiumOptions(selectedId) {
  const blank = `<option value="">Not set</option>`;
  const rest = names
    .map((row) => {
      const selected = String(row.id) === String(selectedId || "") ? " selected" : "";
      return `<option value="${row.id}"${selected}>${escapeHtml(row.name)}</option>`;
    })
    .join("");
  return blank + rest;
}

function rememberDraft() {
  for (const sel of document.querySelectorAll("#assignBody select[data-club]")) {
    draft.set(sel.dataset.club, sel.value);
  }
}

function assignedName(short) {
  const id = draft.has(short) ? draft.get(short) : assigned.get(short) || "";
  return nameById(id)?.name || "";
}

function renderAssignments() {
  const filter = searchText();
  const onlyOwned = ownedOnly();
  const body = document.getElementById("assignBody");
  const rows = clubs.filter((club) => {
    if (onlyOwned && !clubIsOwned(club)) return false;
    if (!filter) return true;
    const short = String(club.ShortName || "").trim().toUpperCase();
    const hay = `${club.Club || ""} ${short} ${club.Stadium || ""} ${assignedName(short)}`.toLowerCase();
    return hay.includes(filter);
  });
  if (!rows.length) {
    const empty = onlyOwned ? "No owned clubs match." : "No clubs match that stadium.";
    body.innerHTML = `<tr><td colspan="3">${empty}</td></tr>`;
    return;
  }
  body.innerHTML = rows
    .map((club) => {
      const short = String(club.ShortName || "").trim().toUpperCase();
      const saved = assigned.get(short) || "";
      const current = draft.has(short) ? draft.get(short) : saved;
      return `
        <tr>
          <td>${escapeHtml(club.Club || short)} <span class="ig-note">${escapeHtml(short)}</span></td>
          <td class="ig-real">
            <span class="ig-real-cell">
              <img src="${escapeHtml(stadiumImageUrl(short) || "")}" alt="${escapeHtml(club.Stadium || short)}" loading="lazy" onerror="this.hidden=true">
              <span>${escapeHtml(club.Stadium || "—")}</span>
            </span>
          </td>
          <td><select data-club="${escapeHtml(short)}" data-saved="${escapeHtml(saved)}">${stadiumOptions(current)}</select></td>
        </tr>`;
    })
    .join("");
}

async function loadAll(doneMsg) {
  setStatus("Loading…");
  const [nameRes, clubRes, assignRes] = await Promise.all([
    supabase.from("ingame_stadiums").select("id, name").order("name"),
    supabase.from("Clubs").select("ShortName, Club, Stadium, owner_id").order("Club"),
    supabase.from("club_ingame_stadium").select("club_short_name, stadium_id"),
  ]);
  const error = nameRes.error || clubRes.error || assignRes.error;
  if (error) {
    setStatus(error.message || "Could not load stadiums.", false);
    return;
  }
  names = nameRes.data || [];
  clubs = (clubRes.data || []).filter((row) => {
    const short = String(row.ShortName || "").trim().toUpperCase();
    return short && short !== "FOREIGN";
  });
  assigned = new Map();
  draft = new Map();
  for (const row of assignRes.data || []) {
    const short = String(row.club_short_name || "").trim().toUpperCase();
    if (short) assigned.set(short, String(row.stadium_id));
  }
  renderNames();
  renderAssignments();
  setStatus(
    doneMsg ||
      `${names.length} stadium name${names.length === 1 ? "" : "s"}. ${assigned.size} club${assigned.size === 1 ? "" : "s"} assigned.`
  );
}

async function addName(event) {
  event.preventDefault();
  const input = document.getElementById("newName");
  const name = String(input.value || "").trim();
  if (!name) return;
  setStatus("Adding…");
  const { error } = await supabase.from("ingame_stadiums").insert({ name });
  if (error) {
    setStatus(
      error.code === "23505" ? "That name is already in the list." : error.message,
      false
    );
    return;
  }
  input.value = "";
  await loadAll();
}

async function renameName(id) {
  const input = document.querySelector(`#nameList input[data-id="${id}"]`);
  const name = String(input?.value || "").trim();
  if (!name) {
    setStatus("Enter a stadium name.", false);
    return;
  }
  setStatus("Saving name…");
  const { error } = await supabase.from("ingame_stadiums").update({ name }).eq("id", id);
  if (error) {
    setStatus(
      error.code === "23505" ? "That name is already in the list." : error.message,
      false
    );
    return;
  }
  await loadAll();
}

async function deleteName(id) {
  const row = nameById(id);
  const label = row?.name || "this stadium";
  const users = [...assigned.values()].filter((value) => value === String(id)).length;
  const extra = users
    ? ` ${users} club${users === 1 ? "" : "s"} currently use it, and that assignment will clear.`
    : "";
  if (!window.confirm(`Delete “${label}”?${extra}`)) return;
  setStatus("Deleting…");
  const { error } = await supabase.from("ingame_stadiums").delete().eq("id", id);
  if (error) {
    setStatus(error.message || "Could not delete.", false);
    return;
  }
  await loadAll();
}

async function saveAssignments() {
  rememberDraft();
  const selects = clubs.map((club) => {
    const short = String(club.ShortName || "").trim().toUpperCase();
    const saved = assigned.get(short) || "";
    const next = draft.has(short) ? draft.get(short) : saved;
    return { dataset: { club: short, saved }, value: next };
  });
  const jobs = [];
  for (const sel of selects) {
    const club = sel.dataset.club;
    const next = sel.value;
    const prev = sel.dataset.saved || "";
    if (next === prev) continue;
    if (!next) {
      jobs.push(
        supabase.from("club_ingame_stadium").delete().eq("club_short_name", club)
      );
    } else {
      jobs.push(
        supabase.from("club_ingame_stadium").upsert(
          { club_short_name: club, stadium_id: Number(next) },
          { onConflict: "club_short_name" }
        )
      );
    }
  }
  if (!jobs.length) {
    setStatus("No assignment changes to save.");
    return;
  }
  setStatus("Saving assignments…");
  const results = await Promise.all(jobs);
  const failed = results.find((res) => res.error);
  if (failed?.error) {
    setStatus(failed.error.message || "Could not save assignments.", false);
    return;
  }
  await loadAll("Assignments saved.");
}

document.getElementById("nameList").addEventListener("click", (event) => {
  const rename = event.target.closest("[data-rename]");
  const del = event.target.closest("[data-delete]");
  if (rename) renameName(rename.dataset.rename);
  if (del) deleteName(del.dataset.delete);
});

document.getElementById("addForm").addEventListener("submit", addName);
document.getElementById("saveAssign").addEventListener("click", saveAssignments);
document.getElementById("reloadBtn").addEventListener("click", loadAll);
document.getElementById("stadiumSearch").addEventListener("input", () => {
  rememberDraft();
  renderNames();
  renderAssignments();
});
document.getElementById("ownedOnly").addEventListener("change", () => {
  rememberDraft();
  renderAssignments();
});

whenDomReady(async () => {
  if (!(await initAdminPage())) return;
  await loadAll();
});
