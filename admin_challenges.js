import { initAdminPage, primeAdminPageChrome, setStatus, supabase } from "./admin_common.js";
import { formatMoney, loadCurrentSeason } from "./competition.js";
import {
  CHALLENGE_STAT_LABELS,
  challengeStatDescription,
} from "./challenge_labels.js?v=20261201-challenge-hover";

primeAdminPageChrome();

const CHALLENGE_MONEY_IDS = [
  "challengeDefaultPrize",
  "challengePeriodBonus",
  "packStartCash",
  "packMidCash",
  "packStartCredits",
  "packMidCredits",
  "challengePrize",
];

function parseMoneyInput(raw) {
  const n = Number(String(raw ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function formatMoneyInput(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  return Math.round(n).toLocaleString("en-GB");
}

function setMoneyInput(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  el.value = formatMoneyInput(value);
}

function readMoneyInput(id) {
  const el = document.getElementById(id);
  return parseMoneyInput(el?.value);
}

function wireMoneyInputs() {
  for (const id of CHALLENGE_MONEY_IDS) {
    const el = document.getElementById(id);
    if (!el || el.dataset.moneyWired === "1") continue;
    el.dataset.moneyWired = "1";
    el.addEventListener("focus", () => {
      const n = parseMoneyInput(el.value);
      el.value = Number.isFinite(n) && String(el.value).trim() !== "" ? String(Math.round(n)) : "";
    });
    el.addEventListener("blur", () => {
      if (String(el.value).trim() === "") {
        el.value = "";
        return;
      }
      el.value = formatMoneyInput(parseMoneyInput(el.value));
    });
  }
}

const STAT_LABELS = CHALLENGE_STAT_LABELS;

function buildRatedStatParam() {
  const maxRating = Number(document.getElementById("challengeMaxRating")?.value);
  const requireAge = !!document.getElementById("challengeRequireAge")?.checked;
  const maxAge = Number(document.getElementById("challengeMaxAge")?.value) || 21;
  const requireHg = !!document.getElementById("challengeRequireHg")?.checked;
  if (!Number.isFinite(maxRating) || maxRating < 1 || maxRating > 99) {
    throw new Error("Max rating must be between 1 and 99.");
  }
  if (requireAge && (maxAge < 15 || maxAge > 45)) {
    throw new Error("Max age must be between 15 and 45.");
  }
  return JSON.stringify({
    max_rating: maxRating,
    require_age: requireAge,
    max_age: maxAge,
    require_hg: requireHg,
  });
}

function fillRatedOptsFromParam(param) {
  let o = { max_rating: 65, require_age: false, max_age: 21, require_hg: false };
  if (param) {
    try {
      o = { ...o, ...(typeof param === "object" ? param : JSON.parse(param)) };
    } catch {
      const n = Number(param);
      if (Number.isFinite(n)) o.max_rating = n;
    }
  }
  const ratingEl = document.getElementById("challengeMaxRating");
  const ageChk = document.getElementById("challengeRequireAge");
  const ageEl = document.getElementById("challengeMaxAge");
  const hgChk = document.getElementById("challengeRequireHg");
  if (ratingEl) ratingEl.value = String(o.max_rating ?? 65);
  if (ageChk) ageChk.checked = !!o.require_age;
  if (ageEl) ageEl.value = String(o.max_age ?? 21);
  if (hgChk) hgChk.checked = !!o.require_hg;
}

let currentSeasonId = null;

document.addEventListener("DOMContentLoaded", async () => {
  if (!(await initAdminPage())) return;

  const season = await loadCurrentSeason(supabase);
  currentSeasonId = season?.id ?? null;

  wireMoneyInputs();

  document.getElementById("challengeWindow").onchange = syncWindowMonths;
  document.getElementById("challengeStatType").onchange = syncStatParamVisibility;
  document.getElementById("saveChallengeDefaultsBtn").onclick = saveChallengeDefaults;
  document.getElementById("saveChallengePacksBtn").onclick = saveChallengePacks;
  document.getElementById("seedChallengesBtn").onclick = seedChallenges;
  document.getElementById("recheckChallengesBtn").onclick = recheckChallenges;
  document.getElementById("refreshProgressBoardBtn").onclick = loadChallengeProgressBoard;
  document.getElementById("saveChallengeBtn").onclick = saveChallenge;
  document.getElementById("clearChallengeFormBtn").onclick = clearChallengeForm;
  document.getElementById("saveChallengeTemplateBtn").onclick = saveChallengeTemplate;
  document.getElementById("tplEditAddStart").onclick = () => addTemplateEditorRow("start");
  document.getElementById("tplEditAddMid").onclick = () => addTemplateEditorRow("mid");
  document.getElementById("tplEditSave").onclick = saveTemplateEditor;
  document.getElementById("tplEditCancel").onclick = closeTemplateEditor;

  syncWindowMonths();
  syncStatParamVisibility();
  await loadChallengeDefaults();
  await loadChallengePacks();
  await loadChallengeList();
  await loadChallengeTemplates();
  await loadChallengeProgressBoard();
  await loadChallengeAwards();
});

function parseIntList(raw, allowed) {
  return String(raw || "")
    .split(/[,;\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0 && (!allowed || allowed.includes(n)));
}

function fillPackFields(phase, row) {
  const pack = row?.pack || {};
  const prefix = phase === "start" ? "packStart" : "packMid";
  const nameEl = document.getElementById(`${prefix}Name`);
  if (nameEl) {
    nameEl.value =
      row?.pack_name ||
      (phase === "start" ? "Start of Season Challenge Prize" : "Mid-Season Challenge Prize");
  }
  setMoneyInput(`${prefix}Cash`, row?.cash_amount ?? 0);
  setMoneyInput(`${prefix}Credits`, pack.owner_credits ?? 0);
  document.getElementById(`${prefix}Medical`).value = (pack.medical_tokens || []).join(",");
  document.getElementById(`${prefix}Discount`).value = (pack.fee_discounts || []).join(",");
  document.getElementById(`${prefix}Appeals`).value = pack.appeal_cards ?? 0;
  const draftEl = document.getElementById(`${prefix}Draft`);
  if (draftEl) draftEl.value = pack.draft_tokens ?? 0;
}

async function loadChallengePacks() {
  const { data, error } = await supabase
    .from("competition_challenge_period_pack")
    .select("*");
  if (error) {
    setStatus("challengePacksStatus", "❌ " + error.message + " — run prize packs SQL", false);
    return;
  }
  for (const row of data || []) {
    if (row.window_phase === "start" || row.window_phase === "mid") {
      fillPackFields(row.window_phase, row);
    }
  }
}

function packPayload(phase) {
  const prefix = phase === "start" ? "packStart" : "packMid";
  return {
    window_phase: phase,
    pack_name: (document.getElementById(`${prefix}Name`)?.value || "").trim() || null,
    cash_amount: readMoneyInput(`${prefix}Cash`),
    pack: {
      medical_tokens: parseIntList(document.getElementById(`${prefix}Medical`).value, [2, 4, 6, 8, 10]),
      fee_discounts: parseIntList(document.getElementById(`${prefix}Discount`).value).filter((n) => n <= 50),
      appeal_cards: Math.max(0, Number(document.getElementById(`${prefix}Appeals`).value) || 0),
      draft_tokens: Math.max(0, Number(document.getElementById(`${prefix}Draft`)?.value) || 0),
      owner_credits: Math.max(0, readMoneyInput(`${prefix}Credits`)),
    },
  };
}

async function saveChallengePacks() {
  setStatus("challengePacksStatus", "Saving packs…");
  const { error } = await supabase.rpc("admin_update_challenge_period_packs", {
    p_packs: [packPayload("start"), packPayload("mid")],
  });
  if (error) {
    setStatus("challengePacksStatus", "❌ " + error.message, false);
    return;
  }
  setStatus(
    "challengePacksStatus",
    "✅ Big prize packs saved — first club to complete the number needed in a window gets this automatically.",
    true
  );
}

function syncWindowMonths() {
  const window = document.getElementById("challengeWindow").value;
  const from = document.getElementById("challengeMonthFrom");
  const to = document.getElementById("challengeMonthTo");
  if (window === "start") {
    from.value = "june";
    to.value = "december";
  } else {
    from.value = "january";
    to.value = "may";
  }
}

function syncTargetLabel(stat) {
  const labelEl = document.getElementById("challengeTargetLabel");
  const hintEl = document.getElementById("challengeTargetHint");
  if (!labelEl) return;

  const hints = {
    player_hattrick_matchday: {
      label: "Target (hat-tricks)",
      hint: "How many hat-trick matches to complete. 1 = one player scores 3+ goals in a single match on that matchday — not total goals.",
    },
    transfer_sign_nation: {
      label: "Target (signings)",
      hint: "How many qualifying signings are required (usually 1).",
    },
    transfer_sign_homegrown: {
      label: "Target (signings)",
      hint: "How many home-grown signings are required (usually 1).",
    },
    transfer_sign_rated: {
      label: "Target (signings)",
      hint: "How many qualifying low-rated signings are required (usually 1).",
    },
    player_max_goals: {
      label: "Target (goals)",
      hint: "At least one player must reach this many goals in the window (your best scorer’s total).",
    },
    player_max_assists: {
      label: "Target (assists)",
      hint: "At least one player must reach this many assists in the window (your best assister’s total).",
    },
    club_wins: { label: "Target (wins)", hint: "Club wins needed in the window." },
    club_goals_for: { label: "Target (goals)", hint: "Club goals scored needed in the window." },
    club_clean_sheets: {
      label: "Target (clean sheets)",
      hint: "Clean sheets needed in the window.",
    },
    club_potm_awards: {
      label: "Target (POTM)",
      hint: "Player-of-the-match awards needed in the window.",
    },
    match_hg_xi_unbeaten: {
      label: "Target (matches)",
      hint: "Matches with at least 5 home-grown starters in which you do not lose.",
    },
    match_defender_goal_unbeaten: {
      label: "Target (matches)",
      hint: "Matches in which a defender scores and you do not lose. Defenders are CB, LB, RB, LWB, RWB.",
    },
    league_position_held: {
      label: "Target (months)",
      hint: "Months in the window where your league place is the same or better than the month before.",
    },
    player_max_gk_clean_sheets: {
      label: "Target (clean sheets)",
      hint: "Clean sheets by your best goalkeeper in the window. He must have started.",
    },
    match_win_by_3_spread: {
      label: "Target (matches)",
      hint: "Wins by 3 or more goals, with 3 different scorers and 3 different assisters.",
    },
    transfer_sell_foreign_window: {
      label: "Target (sales)",
      hint: "Players sold to foreign clubs in June, July, August, or January, inside this window.",
    },
    unbeaten_run_scheduled: {
      label: "Target (matches in a row)",
      hint: "Longest run without a loss, in kick-off order. A draw keeps the run going.",
    },
    match_u21_xi: {
      label: "Target (matches)",
      hint: "Matches where 3 or more starters are aged 21 or under.",
    },
    match_young_xi: {
      label: "Target (matches)",
      hint: "Matches where the average age of the starters is under 25.",
    },
  };

  const conf = hints[stat] || { label: "Target", hint: "" };
  labelEl.textContent = conf.label;
  if (hintEl) hintEl.textContent = conf.hint || "";
}

function syncStatParamVisibility() {
  const stat = document.getElementById("challengeStatType").value;
  const nationWrap = document.getElementById("challengeStatParamWrap");
  const ratedWrap = document.getElementById("challengeRatedOptsWrap");
  const mdWrap = document.getElementById("challengeMatchdayWrap");
  if (nationWrap) nationWrap.hidden = stat !== "transfer_sign_nation";
  if (ratedWrap) ratedWrap.hidden = stat !== "transfer_sign_rated";
  if (mdWrap) mdWrap.hidden = stat !== "player_hattrick_matchday";
  syncTargetLabel(stat);

  if (
    stat === "transfer_sign_nation" ||
    stat === "transfer_sign_homegrown" ||
    stat === "transfer_sign_rated" ||
    stat === "player_hattrick_matchday"
  ) {
    const target = document.getElementById("challengeTarget");
    if (target && !target.value) target.value = "1";
  }
}

async function loadChallengeDefaults() {
  const { data, error } = await supabase.from("global_settings").select("*").eq("id", 1).single();
  if (error) {
    setStatus("challengeDefaultsStatus", "❌ " + error.message, false);
    return;
  }
  setMoneyInput("challengeDefaultPrize", data.challenge_default_prize ?? 1000000);
  setMoneyInput("challengePeriodBonus", data.challenge_period_bonus ?? 5000000);
  const maxEl = document.getElementById("challengeMaxPerWindow");
  if (maxEl) maxEl.value = data.challenge_max_per_window ?? 10;
  const reqEl = document.getElementById("challengeBigPrizeRequired");
  if (reqEl) reqEl.value = data.challenge_big_prize_required ?? 6;
  const prizeEl = document.getElementById("challengePrize");
  if (prizeEl && !String(prizeEl.value || "").trim()) {
    setMoneyInput("challengePrize", data.challenge_default_prize ?? 1000000);
  }
}

async function saveChallengeDefaults() {
  setStatus("challengeDefaultsStatus", "Saving…");
  const { error } = await supabase.rpc("admin_update_challenge_settings", {
    p_settings: {
      challenge_default_prize: readMoneyInput("challengeDefaultPrize"),
      challenge_period_bonus: readMoneyInput("challengePeriodBonus"),
      challenge_max_per_window: Number(document.getElementById("challengeMaxPerWindow")?.value) || null,
      challenge_big_prize_required: Number(document.getElementById("challengeBigPrizeRequired")?.value) || null,
    },
  });
  if (error) {
    setStatus("challengeDefaultsStatus", "❌ " + error.message, false);
    return;
  }
  setStatus("challengeDefaultsStatus", "✅ Defaults saved.", true);
}

function clearChallengeForm() {
  document.getElementById("challengeEditId").value = "";
  document.getElementById("challengeTitle").value = "";
  document.getElementById("challengeTarget").value = "";
  document.getElementById("challengeStatParam").value = "";
  document.getElementById("challengeWindow").value = "start";
  syncWindowMonths();
  document.getElementById("challengeStatType").value = "club_wins";
  fillRatedOptsFromParam(null);
  const mdEl = document.getElementById("challengeMatchday");
  if (mdEl) mdEl.value = "1";
  syncStatParamVisibility();
  document.getElementById("challengeIncludeLeague").checked = true;
  document.getElementById("challengeIncludeCup").checked = false;
  document.getElementById("challengeActive").checked = true;
  loadChallengeDefaults();
  setStatus("challengeFormStatus", "");
}

function fillChallengeForm(row) {
  document.getElementById("challengeEditId").value = String(row.id);
  document.getElementById("challengeTitle").value = row.title || "";
  document.getElementById("challengeWindow").value = row.window_phase || "start";
  document.getElementById("challengeMonthFrom").value = row.gpsl_month_from;
  document.getElementById("challengeMonthTo").value = row.gpsl_month_to;
  document.getElementById("challengeStatType").value = row.stat_type;
  document.getElementById("challengeStatParam").value =
    row.stat_type === "transfer_sign_nation" ? row.stat_param || "" : "";
  if (row.stat_type === "transfer_sign_rated") {
    fillRatedOptsFromParam(row.stat_param);
  }
  if (row.stat_type === "player_hattrick_matchday") {
    const mdEl = document.getElementById("challengeMatchday");
    if (mdEl) {
      mdEl.value = String(row.stat_param || "1").replace(/[^0-9]/g, "") || "1";
    }
  }
  document.getElementById("challengeTarget").value = String(row.target_value);
  setMoneyInput("challengePrize", row.prize_amount);
  document.getElementById("challengeIncludeLeague").checked = row.include_league !== false;
  document.getElementById("challengeIncludeCup").checked = !!row.include_cup;
  document.getElementById("challengeActive").checked = row.is_active !== false;
  syncStatParamVisibility();
}

async function loadChallengeList() {
  const list = document.getElementById("challengeList");
  if (!list) return;

  if (!currentSeasonId) {
    list.innerHTML = "<p class='note'>No current season.</p>";
    return;
  }

  const { data, error } = await supabase
    .from("competition_challenges_public")
    .select("*")
    .eq("season_id", currentSeasonId)
    .order("window_phase")
    .order("sort_order");

  if (error) {
    list.innerHTML = `<p class="note">❌ ${error.message} — run competition_challenges.sql</p>`;
    return;
  }

  if (!data?.length) {
    list.innerHTML = "<p class='note'>No challenges yet. Seed defaults or add one above.</p>";
    return;
  }

  const start = data.filter((r) => r.window_phase === "start");
  const mid = data.filter((r) => r.window_phase === "mid");

  function renderRow(row) {
    const comps = [row.include_league && "league", row.include_cup && "cup"].filter(Boolean).join("+");
    const human = challengeStatDescription(
      row.stat_type,
      row.target_value,
      row.stat_param,
      row.gpsl_month_from,
      row.gpsl_month_to
    );
    return `
      <div class="challenge-admin-item">
        <div>
          <b>${row.title}</b>
          <span class="challenge-admin-meta">
            ${row.gpsl_month_from_label}–${row.gpsl_month_to_label}
            · ${human}
            · ${formatMoney(row.prize_amount)} · ${comps || "—"}
            ${row.is_active ? "" : " · <i>inactive</i>"}
          </span>
        </div>
        <div class="challenge-admin-actions">
          <button type="button" class="button challenge-edit-btn" data-id="${row.id}">Edit</button>
          <button type="button" class="button challenge-del-btn" data-id="${row.id}">Delete</button>
        </div>
      </div>
    `;
  }

  function renderGroup(label, rows) {
    if (!rows.length) {
      return `<h3 style="margin:14px 0 8px;color:#ccc;font-size:14px;">${label}</h3>
        <p class="note">No targets in this window.</p>`;
    }
    return `<h3 style="margin:14px 0 8px;color:#ccc;font-size:14px;">${label}</h3>
      ${rows.map(renderRow).join("")}`;
  }

  list.innerHTML =
    renderGroup("Start of season", start) + renderGroup("Mid-season", mid);

  list.querySelectorAll(".challenge-edit-btn").forEach((btn) => {
    btn.onclick = () => {
      const row = data.find((r) => String(r.id) === btn.dataset.id);
      if (row) fillChallengeForm(row);
    };
  });

  list.querySelectorAll(".challenge-del-btn").forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm("Delete this challenge?")) return;
      const { error: delErr } = await supabase.rpc("competition_admin_delete_challenge", {
        p_challenge_id: Number(btn.dataset.id),
      });
      if (delErr) {
        setStatus("challengeListStatus", "❌ " + delErr.message, false);
        return;
      }
      await loadChallengeList();
      setStatus("challengeListStatus", "Challenge deleted.", true);
    };
  });
}

async function loadChallengeProgressBoard() {
  const board = document.getElementById("challengeProgressBoard");
  if (!board) return;

  board.innerHTML = "<p class='note'>Loading progress…</p>";
  const { data, error } = await supabase.rpc("competition_admin_challenge_progress_board", {
    p_season_id: currentSeasonId,
  });

  if (error) {
    board.innerHTML = `<p class="note">❌ ${error.message} — run competition_challenges_admin_recheck_board.sql</p>`;
    return;
  }

  const challenges = data?.challenges || [];
  const bigPrizes = data?.big_prizes || data?.period_bonuses || [];
  const winnersEl = document.getElementById("challengeBigPrizeWinners");

  if (winnersEl) {
    if (!bigPrizes.length) {
      winnersEl.innerHTML =
        "<p class='note'>No big-prize status yet — run competition_challenge_pack_names.sql then refresh.</p>";
    } else {
      winnersEl.innerHTML = bigPrizes
        .map((b) => {
          const name = b.pack_name || (b.window_phase === "mid" ? "Mid-Season Challenge Prize" : "Start of Season Challenge Prize");
          if (b.claimed || b.club_short_name) {
            const when = b.awarded_at
              ? new Date(b.awarded_at).toLocaleString("en-GB")
              : "";
            return `<div class="challenge-admin-item" style="display:block;">
              <b>${name}</b>
              <div class="note" style="margin:6px 0 0;color:#8d8;">
                Won by <b>${b.club_name || b.club_short_name}</b>
                ${b.amount != null ? ` · ${formatMoney(b.amount)}` : ""}
                ${when ? ` · ${when}` : ""}
              </div>
              ${b.pack_summary ? `<div class="note" style="margin-top:4px;">${b.pack_summary}</div>` : ""}
            </div>`;
          }
          return `<div class="challenge-admin-item" style="display:block;">
            <b>${name}</b>
            <div class="note" style="margin:6px 0 0;color:#fc6;">Still available — nobody has completed enough ${b.window_phase} challenges yet.</div>
            ${b.pack_summary ? `<div class="note" style="margin-top:4px;">${b.pack_summary}</div>` : ""}
          </div>`;
        })
        .join("");
    }
  }

  if (!challenges.length) {
    board.innerHTML = "<p class='note'>No active challenges to score.</p>";
    return;
  }

  board.innerHTML = challenges
    .map((c) => {
      const achievers = c.achievers || [];
      const list =
        achievers.length === 0
          ? `<div class="note" style="margin:6px 0 0;">Nobody has met this yet.</div>`
          : `<ul style="margin:8px 0 0;padding-left:18px;font-size:13px;line-height:1.5;">
              ${achievers
                .map((a) => {
                  const badge = a.awarded
                    ? `<span style="color:#8d8;">Paid</span>`
                    : `<span style="color:#fc6;">Met — unpaid</span>`;
                  return `<li><b>${a.club_name || a.club_short_name}</b> — ${a.current_value}/${a.target_value} · ${badge}</li>`;
                })
                .join("")}
            </ul>`;
      const openTag = c.window_open
        ? `<span style="color:#8d8;">window open</span>`
        : `<span style="color:#a88;">window closed</span>`;
      return `
        <div class="challenge-admin-item" style="display:block;">
          <div>
            <b>${c.title}</b>
            <span class="challenge-admin-meta">
              ${c.window_phase} · ${challengeStatDescription(
                c.stat_type,
                c.target_value,
                c.stat_param,
                c.gpsl_month_from,
                c.gpsl_month_to
              )} · ${formatMoney(c.prize_amount)} · ${openTag}
              · ${c.achiever_count || 0} club(s)
            </span>
          </div>
          ${list}
        </div>`;
    })
    .join("");
}

async function loadChallengeAwards() {
  const list = document.getElementById("challengeAwardsList");
  if (!list || !currentSeasonId) return;

  const { data, error } = await supabase
    .from("competition_challenge_awards_public")
    .select("*")
    .eq("season_id", currentSeasonId)
    .order("awarded_at", { ascending: false });

  if (error) {
    list.innerHTML = `<p class="note">❌ ${error.message}</p>`;
    return;
  }

  if (!data?.length) {
    list.innerHTML = "<p class='note'>No awards yet.</p>";
    return;
  }

  list.innerHTML = data
    .map(
      (a) =>
        `<div class="challenge-admin-item">
          <span><b>${a.club_name || a.club_short_name}</b> — ${a.challenge_title}
          (${a.stat_value}/${a.target_value}) · ${formatMoney(a.amount)}</span>
        </div>`
    )
    .join("");
}

async function saveChallenge() {
  if (!currentSeasonId) {
    setStatus("challengeFormStatus", "No current season.", false);
    return;
  }

  const title = document.getElementById("challengeTitle").value.trim();
  if (!title) {
    setStatus("challengeFormStatus", "Title required.", false);
    return;
  }

  const statType = document.getElementById("challengeStatType").value;
  let statParam = null;
  try {
    if (statType === "transfer_sign_nation") {
      statParam =
        (document.getElementById("challengeStatParam").value || "")
          .trim()
          .toUpperCase() || null;
      if (!statParam) {
        setStatus(
          "challengeFormStatus",
          "Nation code required (e.g. NOR, ESP, TPE).",
          false
        );
        return;
      }
    } else if (statType === "transfer_sign_rated") {
      statParam = buildRatedStatParam();
    } else if (statType === "player_hattrick_matchday") {
      const md = Number(document.getElementById("challengeMatchday")?.value);
      if (!Number.isFinite(md) || md < 1) {
        setStatus(
          "challengeFormStatus",
          "Matchday required (1 = opening day).",
          false
        );
        return;
      }
      statParam = String(md);
    } else if (statType === "transfer_sign_homegrown") {
      statParam = null;
    }
  } catch (err) {
    setStatus("challengeFormStatus", err.message || String(err), false);
    return;
  }

  const payload = {
    season_id: currentSeasonId,
    id: document.getElementById("challengeEditId").value || null,
    title,
    window_phase: document.getElementById("challengeWindow").value,
    gpsl_month_from: document.getElementById("challengeMonthFrom").value,
    gpsl_month_to: document.getElementById("challengeMonthTo").value,
    stat_type: statType,
    stat_param: statParam,
    target_value: Number(document.getElementById("challengeTarget").value),
    prize_amount: readMoneyInput("challengePrize"),
    include_league: document.getElementById("challengeIncludeLeague").checked,
    include_cup: document.getElementById("challengeIncludeCup").checked,
    is_active: document.getElementById("challengeActive").checked,
  };

  setStatus("challengeFormStatus", "Saving…");
  const { data, error } = await supabase.rpc("competition_admin_save_challenge", {
    p_challenge: payload,
  });

  if (error) {
    setStatus("challengeFormStatus", "❌ " + error.message, false);
    return;
  }

  clearChallengeForm();
  await loadChallengeList();
  setStatus("challengeFormStatus", `✅ Saved challenge #${data}.`, true);
}

async function seedChallenges() {
  if (!currentSeasonId) {
    setStatus("challengeListStatus", "No current season.", false);
    return;
  }
  setStatus("challengeListStatus", "Seeding…");
  const { data, error } = await supabase.rpc("competition_admin_seed_challenge_defaults", {
    p_season_id: currentSeasonId,
  });
  if (error) {
    setStatus("challengeListStatus", "❌ " + error.message, false);
    return;
  }
  await loadChallengeList();
  setStatus("challengeListStatus", `✅ Seeded ${data ?? 0} challenges.`, true);
}

async function loadChallengeTemplates() {
  const list = document.getElementById("challengeTemplateList");
  if (!list) return;

  const { data, error } = await supabase.rpc("competition_admin_list_challenge_templates");
  if (error) {
    list.innerHTML = `<p class="note">❌ ${error.message} — run competition_challenge_templates.sql</p>`;
    return;
  }

  const rows = Array.isArray(data) ? data : [];
  if (!rows.length) {
    list.innerHTML =
      "<p class='note'>No saved templates yet. Add targets above, then Save current targets.</p>";
    return;
  }

  list.innerHTML = rows
    .map((t) => {
      const when = t.updated_at
        ? new Date(t.updated_at).toLocaleDateString("en-GB")
        : "";
      const startN = Number(t.start_count) || 0;
      const midN = Number(t.mid_count) || 0;
      const anyN = Number(t.target_count) || startN + midN;
      return `<div class="challenge-admin-item">
        <div>
          <b>${t.name}</b>
          <span class="challenge-admin-meta">
            ${anyN} targets
            (${startN} start · ${midN} mid)
            ${when ? ` · updated ${when}` : ""}
          </span>
        </div>
        <div class="challenge-admin-actions">
          <button type="button" class="button tpl-apply-btn" data-id="${t.id}" data-phase="start" data-name="${encodeURIComponent(t.name || "")}" ${anyN ? "" : "disabled"}>Apply to Start</button>
          <button type="button" class="button tpl-apply-btn" data-id="${t.id}" data-phase="mid" data-name="${encodeURIComponent(t.name || "")}" ${anyN ? "" : "disabled"}>Apply to Mid</button>
          <button type="button" class="button secondary tpl-edit-btn" data-id="${t.id}">Edit</button>
          <button type="button" class="button tpl-delete-btn" data-id="${t.id}">Delete</button>
        </div>
      </div>`;
    })
    .join("");

  list.querySelectorAll(".tpl-apply-btn").forEach((btn) => {
    btn.onclick = () =>
      applyChallengeTemplate(
        Number(btn.dataset.id),
        decodeURIComponent(btn.dataset.name || ""),
        btn.dataset.phase
      );
  });
  list.querySelectorAll(".tpl-delete-btn").forEach((btn) => {
    btn.onclick = () => deleteChallengeTemplate(Number(btn.dataset.id));
  });
  list.querySelectorAll(".tpl-edit-btn").forEach((btn) => {
    btn.onclick = () => openTemplateEditor(Number(btn.dataset.id));
  });
}

let tplEditId = null;
let tplEditRows = [];

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function defaultMonths(phase) {
  return phase === "mid"
    ? { gpsl_month_from: "january", gpsl_month_to: "may" }
    : { gpsl_month_from: "august", gpsl_month_to: "december" };
}

function statParamToText(param) {
  if (param == null) return "";
  return typeof param === "object" ? JSON.stringify(param) : String(param);
}

async function openTemplateEditor(templateId) {
  const { data, error } = await supabase
    .from("competition_challenge_templates")
    .select("id, name, targets")
    .eq("id", templateId)
    .maybeSingle();
  if (error || !data) {
    setStatus("challengeTemplateStatus", "❌ " + (error?.message || "Template not found"), false);
    return;
  }
  tplEditId = data.id;
  tplEditRows = (Array.isArray(data.targets) ? data.targets : []).map((t) => ({ ...t }));
  document.getElementById("tplEditName").value = data.name || "";
  setStatus("tplEditStatus", "");
  renderTemplateEditorRows();
  const editor = document.getElementById("challengeTemplateEditor");
  editor.hidden = false;
  editor.scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeTemplateEditor() {
  tplEditId = null;
  tplEditRows = [];
  document.getElementById("challengeTemplateEditor").hidden = true;
}

function renderTemplateEditorRows() {
  const body = document.getElementById("tplEditRows");
  if (!body) return;
  const statOptions = (selected) =>
    Object.entries(STAT_LABELS)
      .map(
        ([k, label]) =>
          `<option value="${k}" ${k === selected ? "selected" : ""}>${escHtml(label)}</option>`
      )
      .join("") +
    (selected && !STAT_LABELS[selected]
      ? `<option value="${escHtml(selected)}" selected>${escHtml(selected)}</option>`
      : "");

  body.innerHTML = tplEditRows.length
    ? tplEditRows
        .map((r, i) => {
          const phase = r.window_phase === "mid" ? "mid" : "start";
          const prize = Number(r.prize_amount);
          return `<tr data-idx="${i}">
            <td><select class="tpl-f" data-f="window_phase">
              <option value="start" ${phase === "start" ? "selected" : ""}>Start</option>
              <option value="mid" ${phase === "mid" ? "selected" : ""}>Mid</option>
            </select></td>
            <td><input type="text" class="tpl-f" data-f="title" value="${escHtml(r.title)}" style="width:180px;"></td>
            <td><select class="tpl-f" data-f="stat_type">${statOptions(r.stat_type)}</select></td>
            <td><input type="text" class="tpl-f" data-f="stat_param" value="${escHtml(statParamToText(r.stat_param))}" style="width:160px;"></td>
            <td><input type="number" class="tpl-f" data-f="target_value" min="1" step="1" value="${escHtml(r.target_value ?? 1)}" style="width:70px;"></td>
            <td><input type="text" class="tpl-f" data-f="prize_amount" inputmode="numeric" value="${Number.isFinite(prize) && prize > 0 ? formatMoneyInput(prize) : ""}" style="width:110px;"></td>
            <td style="text-align:center;"><input type="checkbox" class="tpl-f" data-f="is_active" ${r.is_active === false ? "" : "checked"}></td>
            <td><button type="button" class="button secondary tpl-row-del">Remove</button></td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="8" class="note">No targets — add one below.</td></tr>`;

  body.querySelectorAll(".tpl-f").forEach((el) => {
    const evt = el.type === "checkbox" || el.tagName === "SELECT" ? "change" : "input";
    el.addEventListener(evt, () => {
      const idx = Number(el.closest("tr").dataset.idx);
      const row = tplEditRows[idx];
      if (!row) return;
      const f = el.dataset.f;
      if (f === "is_active") row.is_active = el.checked;
      else if (f === "target_value") row.target_value = Number(el.value) || 0;
      else if (f === "prize_amount") row.prize_amount = parseMoneyInput(el.value) || null;
      else if (f === "window_phase") {
        row.window_phase = el.value;
        Object.assign(row, defaultMonths(el.value));
      } else row[f] = el.value;
    });
  });
  body.querySelectorAll(".tpl-row-del").forEach((btn) => {
    btn.onclick = () => {
      tplEditRows.splice(Number(btn.closest("tr").dataset.idx), 1);
      renderTemplateEditorRows();
    };
  });
}

function addTemplateEditorRow(phase) {
  tplEditRows.push({
    title: "",
    window_phase: phase,
    ...defaultMonths(phase),
    stat_type: "club_wins",
    stat_param: null,
    target_value: 1,
    prize_amount: null,
    include_league: true,
    include_cup: false,
    is_active: true,
    sort_order: tplEditRows.length + 1,
  });
  renderTemplateEditorRows();
}

async function saveTemplateEditor() {
  if (!tplEditId) return;
  const name = (document.getElementById("tplEditName")?.value || "").trim();
  if (!name) {
    setStatus("tplEditStatus", "Enter a template name.", false);
    return;
  }
  const targets = tplEditRows.map((r, i) => ({
    ...r,
    title: String(r.title || "").trim(),
    stat_param: String(statParamToText(r.stat_param)).trim() || null,
    sort_order: i + 1,
  }));
  setStatus("tplEditStatus", "Saving…");
  const { data, error } = await supabase.rpc("competition_admin_update_challenge_template", {
    p_template_id: tplEditId,
    p_name: name,
    p_targets: targets,
  });
  if (error) {
    setStatus(
      "tplEditStatus",
      "❌ " + error.message +
        (/competition_admin_update_challenge_template/.test(error.message)
          ? " — run challenge_template_edit_20260928.sql"
          : ""),
      false
    );
    return;
  }
  closeTemplateEditor();
  await loadChallengeTemplates();
  setStatus(
    "challengeTemplateStatus",
    `✅ Template “${data?.name || name}” saved (${data?.start_count ?? 0} start · ${data?.mid_count ?? 0} mid active).`,
    true
  );
}

async function saveChallengeTemplate() {
  const name = (document.getElementById("challengeTemplateName")?.value || "").trim();
  if (!name) {
    setStatus("challengeTemplateStatus", "Enter a template name.", false);
    return;
  }
  setStatus("challengeTemplateStatus", "Saving template…");
  const { data, error } = await supabase.rpc("competition_admin_save_challenge_template", {
    p_name: name,
    p_season_id: currentSeasonId,
  });
  if (error) {
    setStatus(
      "challengeTemplateStatus",
      "❌ " + error.message + " — run competition_challenge_templates.sql",
      false
    );
    return;
  }
  document.getElementById("challengeTemplateName").value = "";
  await loadChallengeTemplates();
  setStatus(
    "challengeTemplateStatus",
    `✅ Saved “${data?.name || name}” (${data?.target_count ?? "?"} targets). Survives league reset.`,
    true
  );
}

async function applyChallengeTemplate(templateId, templateName, windowPhase) {
  if (!currentSeasonId) {
    setStatus("challengeTemplateStatus", "No current season.", false);
    return;
  }

  const phaseLabel = windowPhase === "mid" ? "Mid-season" : "Start of season";
  const monthHint =
    windowPhase === "mid" ? "January–May" : "August–December";
  if (
    !confirm(
      `Add “${templateName || templateId}” to ${phaseLabel}?\n\n` +
        `Only the target with this name is added. The other targets in that save stay where they are, and nothing already on the season is removed.\n` +
        `If its months are outside ${monthHint}, they are set to that range. You can edit them afterwards.`
    )
  ) {
    return;
  }

  setStatus("challengeTemplateStatus", `Adding ${templateName || "target"} to ${phaseLabel}…`);
  const { data, error } = await supabase.rpc("competition_admin_apply_challenge_template", {
    p_template_id: templateId,
    p_season_id: currentSeasonId,
    p_replace: false,
    p_window_phase: windowPhase,
  });
  if (error) {
    setStatus(
      "challengeTemplateStatus",
      "❌ " + error.message + " — re-run competition_challenge_templates.sql",
      false
    );
    return;
  }
  await loadChallengeList();
  await loadChallengeProgressBoard();
  if ((data?.inserted ?? 0) === 0 && (data?.skipped ?? 0) > 0) {
    setStatus(
      "challengeTemplateStatus",
      `“${templateName || "That target"}” is already on ${phaseLabel}. Nothing else was changed.`,
      true
    );
    return;
  }
  const monthNote = data?.remapped ? ` Months set to ${monthHint} where the saved months sit outside that window.` : "";
  setStatus(
    "challengeTemplateStatus",
    `✅ Added ${data?.inserted ?? 0} target to ${phaseLabel}.${monthNote} The other saved targets were left alone.`,
    true
  );
}

async function deleteChallengeTemplate(templateId) {
  if (!confirm("Delete this saved template? This cannot be undone.")) return;
  setStatus("challengeTemplateStatus", "Deleting…");
  const { error } = await supabase.rpc("competition_admin_delete_challenge_template", {
    p_template_id: templateId,
  });
  if (error) {
    setStatus("challengeTemplateStatus", "❌ " + error.message, false);
    return;
  }
  await loadChallengeTemplates();
  setStatus("challengeTemplateStatus", "✅ Template deleted.", true);
}

async function recheckChallenges() {
  setStatus("challengeListStatus", "Rechecking all clubs (catch-up payout)…");
  const { data, error } = await supabase.rpc("competition_admin_recheck_challenges", {
    p_season_id: currentSeasonId,
    p_ignore_window: true,
  });
  if (error) {
    setStatus(
      "challengeListStatus",
      "❌ " + error.message + " — run competition_challenges_admin_recheck_board.sql",
      false
    );
    return;
  }
  await loadChallengeProgressBoard();
  await loadChallengeAwards();
  setStatus(
    "challengeListStatus",
    `✅ Awarded ${data?.challenges_awarded ?? 0} new challenge prize(s). Progress board refreshed.`,
    true
  );
}
