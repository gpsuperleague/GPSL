import { initAdminPage, primeAdminPageChrome, supabase, whenDomReady } from "./admin_common.js?v=20261204-champions-league";

primeAdminPageChrome();

let board = null;

function setStatus(msg, ok = true) {
  const el = document.getElementById("pageStatus");
  el.textContent = msg || "";
  el.classList.toggle("err", ok === false);
}

function divisionLabel(code) {
  if (code === "superleague") return "Superleague";
  if (code === "championship_a") return "Championship A";
  if (code === "championship_b") return "Championship B";
  return code || "";
}

function render() {
  const cap = document.getElementById("cap");
  const current = Number(board?.entry_cap || 16);
  cap.innerHTML = "";
  for (let n = 4; n <= 30; n += 2) {
    const opt = document.createElement("option");
    opt.value = String(n);
    opt.textContent = String(n);
    if (n === current) opt.selected = true;
    cap.appendChild(opt);
  }
  const drawn = board?.status === "drawn" || board?.status === "complete";
  document.getElementById("summary").textContent =
    `${board?.joined || 0} of ${board?.entry_cap || 0} clubs. ` +
    `Entry is ${board?.entry_open ? "open" : "closed"}. ` +
    `Status: ${board?.status || "setup"}.`;
  document.getElementById("draw").disabled = drawn;
  document.getElementById("openEntry").disabled = drawn;
  document.getElementById("closeEntry").disabled = drawn;
  document.getElementById("saveCap").disabled = drawn;
  const clubs = board?.entries || [];
  document.getElementById("clubs").innerHTML = clubs.length
    ? clubs.map((row) => `<li>${row.seed ? `${row.seed}. ` : ""}${row.name || row.club} · ${divisionLabel(row.division)}${row.place ? ` ${row.place}` : ""}</li>`).join("")
    : "<li>No clubs yet.</li>";
}

async function loadBoard(message) {
  const { data, error } = await supabase.rpc("champions_league_board");
  if (error) {
    setStatus(error.message || "Could not load the cup.", false);
    return;
  }
  board = data || {};
  render();
  if (message) setStatus(message);
}

async function run(name, args, okMessage) {
  const { error } = await supabase.rpc(name, args || {});
  if (error) {
    setStatus(error.message || "That did not save.", false);
    return;
  }
  await loadBoard(okMessage);
}

document.getElementById("saveCap").addEventListener("click", () => {
  run("champions_league_admin_set_cap", { p_cap: Number(document.getElementById("cap").value) }, "Cap saved.");
});
document.getElementById("openEntry").addEventListener("click", () => {
  run("champions_league_admin_set_entry", { p_open: true }, "Entry is open.");
});
document.getElementById("closeEntry").addEventListener("click", () => {
  run("champions_league_admin_set_entry", { p_open: false }, "Entry is closed.");
});
document.getElementById("invite").addEventListener("click", () => {
  run("champions_league_admin_invite", {}, "Invites sent.");
});
document.getElementById("draw").addEventListener("click", () => {
  if (!window.confirm("Draw the six matches for the clubs that have joined?")) return;
  run("champions_league_admin_draw", {}, "The six matches are drawn.");
});

whenDomReady(async () => {
  if (!(await initAdminPage())) return;
  await loadBoard();
});
