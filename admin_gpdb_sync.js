import { initAdminPage, primeAdminPageChrome, setStatus, supabase } from "./admin_common.js";
import {
  parsePesdbCsvToStagingRows,
  chunkRows,
  enrichRowsWithEconomics,
  dedupeRowsByKonamiId,
} from "./gpdb_pesdb_import.js";
import { renderAdminGpdbSyncRules } from "./admin_gpdb_sync_rules.js?v=20260816-rules";

primeAdminPageChrome();
renderAdminGpdbSyncRules();

const CONFIRM_TEXT = "SYNC GPDB";
const SCRAPE_FUNCTION = "gpdb-pesdb-scrape";
const CARD_CACHE_FUNCTION = "pesdb-card-cache";
const SCRAPE_PACE = "chunked";
const PROGRESS_KEY = "gpdb_pesdb_scrape_progress";
const LAST_APPLY_KEY = "gpdb_pesdb_last_apply";
const CARD_CACHE_PROGRESS_KEY = "gpdb_pesdb_card_cache_progress";
let scrapeAbort = false;
let scrapeRunning = false;
let cardCacheAbort = false;
let cardCacheRunning = false;
let playstyleAbort = false;
let playstyleRunning = false;
let liveTimerId = null;
let lastAuditRows = [];
let lastPreviewResult = null;

const PREVIEW_ACTION_ORDER = {
  mark_unavailable: 1,
  already_unavailable: 2,
  restore_and_update: 3,
  update_stats: 4,
  update_mv: 5,
  insert_free_agent: 6,
  unchanged: 99,
};

const PREVIEW_TABLE_LIMIT = 500;
const APPLY_BATCH_SIZE = 800;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function setPlayerLabel(text) {
  const el = document.getElementById("scrapePlayerLabel");
  if (el) el.textContent = text || "";
}

function setCardCacheButtons(running) {
  document.getElementById("cardCacheWarmBtn")?.toggleAttribute("disabled", running);
  const stopBtn = document.getElementById("cardCacheStopBtn");
  if (stopBtn) stopBtn.disabled = !running;
}

function stopLiveTimer() {
  if (liveTimerId != null) {
    clearInterval(liveTimerId);
    liveTimerId = null;
  }
}

/** Tick status every second while an async call runs (edge cold start can take 30–60s). */
async function withLiveProgress(statusId, messageFn, work) {
  const started = Date.now();
  const tick = () => {
    const sec = Math.floor((Date.now() - started) / 1000);
    const msg = messageFn(sec);
    setStatus(statusId, msg, true);
    setPlayerLabel(msg);
  };
  tick();
  liveTimerId = setInterval(tick, 1000);
  try {
    return await work();
  } finally {
    stopLiveTimer();
  }
}

async function sleepWithCountdown(statusId, label, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end && !scrapeAbort) {
    const left = Math.ceil((end - Date.now()) / 1000);
    setPlayerLabel(`${label} ${left}s…`);
    await sleep(500);
  }
  setPlayerLabel("");
}

function isRateLimitError(message) {
  return /429|rate limit/i.test(String(message || ""));
}

/** Gateway / edge timeouts (504) and flaky network — retry instead of aborting the sync. */
function isTransientEdgeError(message, error) {
  const status = error?.context?.status ?? error?.status;
  if (status === 502 || status === 503 || status === 504 || status === 546) return true;
  return /504|502|503|546|timeout|timed out|gateway|non-2xx|Failed to send|network|fetch failed/i.test(
    String(message || "")
  );
}

function readProgress() {
  try {
    return JSON.parse(localStorage.getItem(PROGRESS_KEY) || "null");
  } catch {
    return null;
  }
}

const OVERALL_SCRAPE_START_PAGE = 1;

function saveProgress(lastPage, endPage, stagingTotal, extra = {}) {
  localStorage.setItem(
    PROGRESS_KEY,
    JSON.stringify({
      lastPage,
      endPage,
      stagingTotal,
      rangeStartPage: OVERALL_SCRAPE_START_PAGE,
      inProgressPage: null,
      playersCompletedOnPage: 0,
      pagePlayerTotal: null,
      savedAt: new Date().toISOString(),
      ...extra,
      rangeStartPage: OVERALL_SCRAPE_START_PAGE,
    })
  );
}

function saveProgressPartial(page, endPage, stagingTotal, playersCompleted, pageTotal) {
  saveProgress(Math.max(0, page - 1), endPage, stagingTotal, {
    inProgressPage: page,
    playersCompletedOnPage: playersCompleted,
    pagePlayerTotal: pageTotal,
  });
}

function saveProgressPageComplete(page, endPage, stagingTotal) {
  saveProgress(page, endPage, stagingTotal, {
    inProgressPage: null,
    playersCompletedOnPage: 0,
    pagePlayerTotal: null,
  });
}

function midPageState(job) {
  const prog = readProgress();
  const page = prog?.inProgressPage || job?.in_progress_page || 0;
  const done = prog?.playersCompletedOnPage ?? job?.players_completed_on_page ?? 0;
  const total = prog?.pagePlayerTotal ?? job?.page_player_total ?? null;
  if (page > 0 && done > 0 && (total == null || done < total)) {
    return { page, done, total };
  }
  return null;
}

function clearProgress() {
  localStorage.removeItem(PROGRESS_KEY);
}

function readCardCacheProgress() {
  try {
    return JSON.parse(localStorage.getItem(CARD_CACHE_PROGRESS_KEY) || "null");
  } catch {
    return null;
  }
}

function saveCardCacheProgress(progress) {
  localStorage.setItem(
    CARD_CACHE_PROGRESS_KEY,
    JSON.stringify({
      nextIndex: 0,
      total: 0,
      cachedNow: 0,
      alreadyCached: 0,
      failed: 0,
      savedAt: new Date().toISOString(),
      ...progress,
    })
  );
}

function clearCardCacheProgress() {
  localStorage.removeItem(CARD_CACHE_PROGRESS_KEY);
}

function refreshCardCacheResumeLabel(total = null) {
  const el = document.getElementById("cardCacheResumeLabel");
  if (!el) return;
  const prog = readCardCacheProgress();
  if (!prog || Number(prog.nextIndex || 0) <= 0) {
    el.textContent = "No saved card-cache progress.";
    return;
  }
  const done = Number(prog.nextIndex || 0);
  const savedTotal = Number(total || prog.total || 0);
  const totalText = savedTotal > 0 ? `${Math.min(done, savedTotal)}/${savedTotal}` : `${done}`;
  const savedAt = prog.savedAt ? formatWhen(prog.savedAt) : "unknown time";
  el.textContent =
    `Saved progress: ${totalText} players checked · new ${Number(prog.cachedNow) || 0} · already cached ${Number(prog.alreadyCached) || 0} · failed ${Number(prog.failed) || 0} · saved ${savedAt}.`;
}

async function fetchAllPlayerKonamiIds() {
  const out = [];
  const seen = new Set();
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from("Players")
      .select("Konami_ID")
      .not("Konami_ID", "is", null)
      .order("Konami_ID", { ascending: true })
      .range(from, to);
    if (error) throw error;
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows) {
      const id = String(row.Konami_ID || "").trim();
      if (/^\d{4,12}$/.test(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    if (rows.length < pageSize) break;
  }
  return out;
}

async function invokeCardCache(ids) {
  const { data, error } = await supabase.functions.invoke(CARD_CACHE_FUNCTION, {
    body: { ids },
  });
  if (error) {
    let detail = error.message || "Card cache request failed";
    try {
      const payload = await error?.context?.json?.();
      if (payload?.error) detail = String(payload.error);
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  if (data?.error) throw new Error(String(data.error));
  return data || {};
}

async function warmPlayerCardCache() {
  if (cardCacheRunning) {
    setStatus("cardCacheStatus", "Card cache warm is already running.", false);
    return;
  }
  if (
    !window.confirm(
      "Pre-warm cached player cards for all GPDB players?\n\nThis can take a long time and may still hit PESDB rate limits, but it runs in small batches."
    )
  ) {
    return;
  }

  cardCacheAbort = false;
  cardCacheRunning = true;
  setCardCacheButtons(true);

  try {
    setStatus("cardCacheStatus", "Loading GPDB player IDs…", true);
    const ids = await fetchAllPlayerKonamiIds();
    if (!ids.length) {
      setStatus("cardCacheStatus", "No GPDB player IDs found.", false);
      return;
    }

    const batchSize = 25;
    const prog = readCardCacheProgress();
    let startIndex = 0;
    let cachedNow = 0;
    let alreadyCached = 0;
    let failed = 0;
    if (prog && Number(prog.nextIndex || 0) > 0 && Number(prog.nextIndex || 0) < ids.length) {
      startIndex = Number(prog.nextIndex || 0);
      cachedNow = Number(prog.cachedNow) || 0;
      alreadyCached = Number(prog.alreadyCached) || 0;
      failed = Number(prog.failed) || 0;
      setStatus(
        "cardCacheStatus",
        `Resuming card cache warm from ${startIndex + 1} of ${ids.length}…`,
        true
      );
    } else if (prog && Number(prog.nextIndex || 0) >= ids.length) {
      clearCardCacheProgress();
    }

    let done = startIndex;
    let failStreak = 0;

    for (let i = startIndex; i < ids.length; i += batchSize) {
      if (cardCacheAbort) break;
      const batch = ids.slice(i, i + batchSize);
      setStatus(
        "cardCacheStatus",
        `Caching player cards ${i + 1}-${i + batch.length} of ${ids.length}…`,
        true
      );

      const result = await invokeCardCache(batch);
      done += batch.length;
      cachedNow += Number(result.cached_now) || 0;
      alreadyCached += Number(result.already_cached) || 0;
      const batchFailed = Number(result.failed) || 0;
      failed += batchFailed;
      saveCardCacheProgress({
        nextIndex: Math.min(i + batch.length, ids.length),
        total: ids.length,
        cachedNow,
        alreadyCached,
        failed,
      });
      refreshCardCacheResumeLabel(ids.length);
      failStreak = batchFailed > 0 ? failStreak + 1 : 0;

      setStatus(
        "cardCacheStatus",
        `Player card cache: ${done}/${ids.length} · new ${cachedNow} · already cached ${alreadyCached} · failed ${failed}`,
        true
      );

      if (cardCacheAbort) break;
      if (failStreak >= 3) {
        setStatus(
          "cardCacheStatus",
          `PESDB looks unhappy — cooling 60s before continuing (${done}/${ids.length})…`,
          true
        );
        const coolEnd = Date.now() + 60000;
        while (Date.now() < coolEnd && !cardCacheAbort) {
          const left = Math.ceil((coolEnd - Date.now()) / 1000);
          setStatus(
            "cardCacheStatus",
            `PESDB cool-down: ${left}s (${done}/${ids.length})…`,
            true
          );
          await sleep(500);
        }
        failStreak = 0;
      } else {
        await sleep(800);
      }
    }

    if (cardCacheAbort) {
      setStatus(
        "cardCacheStatus",
        `Stopped after ${done}/${ids.length} players. New ${cachedNow}, already cached ${alreadyCached}, failed ${failed}.`,
        false
      );
    } else {
      clearCardCacheProgress();
      refreshCardCacheResumeLabel(ids.length);
      setStatus(
        "cardCacheStatus",
        `Card cache warm complete. ${done}/${ids.length} players checked · new ${cachedNow} · already cached ${alreadyCached} · failed ${failed}.`,
        true
      );
    }
  } catch (err) {
    setStatus("cardCacheStatus", err.message || "Card cache warm failed.", false);
  } finally {
    cardCacheAbort = false;
    cardCacheRunning = false;
    setCardCacheButtons(false);
  }
}

function stopPlayerCardCache() {
  if (!cardCacheRunning) return;
  cardCacheAbort = true;
  setStatus("cardCacheStatus", "Stopping after this batch…", true);
}

function resetPlayerCardCacheProgress() {
  if (!window.confirm("Clear saved player-card warm progress and restart from the beginning next time?")) {
    return;
  }
  clearCardCacheProgress();
  refreshCardCacheResumeLabel();
  setStatus("cardCacheStatus", "Card-cache warm progress cleared.", true);
}

function formatWhen(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function readLastApply() {
  try {
    return JSON.parse(localStorage.getItem(LAST_APPLY_KEY) || "null");
  } catch {
    return null;
  }
}

function saveLastApply(result) {
  localStorage.setItem(
    LAST_APPLY_KEY,
    JSON.stringify({
      at: new Date().toISOString(),
      staging_rows: result?.staging_rows,
      updated: result?.updated ?? result?.would_update,
      inserted: result?.inserted_free_agents ?? result?.would_insert_free_agents,
      legacy: result?.marked_unavailable ?? result?.would_mark_unavailable,
    })
  );
}

async function fetchStagingStats() {
  const { data, error } = await supabase.rpc("gpdb_pesdb_staging_stats");
  if (error) throw error;
  return data || { staging_count: 0 };
}

async function fetchScrapeJob() {
  const { data, error } = await supabase.rpc("gpdb_pesdb_scrape_job_get");
  if (error) throw error;
  return data?.ok ? data : null;
}

async function saveScrapeJob(patch) {
  const { data, error } = await supabase.rpc("gpdb_pesdb_scrape_job_save", {
    p_patch: patch,
  });
  if (error) {
    console.warn("scrape job save:", error);
    return null;
  }
  return data;
}

async function clearScrapeJob() {
  const { error } = await supabase.rpc("gpdb_pesdb_scrape_job_clear");
  if (error) throw error;
}

function resolveEndPage(job) {
  const prog = readProgress();
  const formEnd = Number(document.getElementById("scrapeEndPage")?.value) || 0;
  return Math.max(
    Number(job?.end_page ?? 0),
    Number(prog?.endPage ?? 0),
    formEnd,
    1
  );
}

/** Original scrape size — always page 1 through target end (never “pages left”). */
function resolveOverallEndPage(job) {
  return resolveEndPage(job);
}

function resolveCompletedPages(job, prog) {
  const p = prog ?? readProgress();
  const lastDone = Math.max(
    Number(job?.last_completed_page ?? 0),
    Number(p?.lastPage ?? 0)
  );
  const mid = midPageState(job);
  if (mid?.page > 0 && mid.done > 0) {
    const fullPagesBefore = Math.max(0, mid.page - 1);
    const frac = mid.total > 0 ? mid.done / mid.total : 0;
    return fullPagesBefore + frac;
  }
  if (lastDone > 0) return lastDone;
  const next = resolveResumePage(job);
  if (next > OVERALL_SCRAPE_START_PAGE) return next - 1;
  return 0;
}

function scrapeProgressMetrics({ job, prog } = {}) {
  const totalPages = resolveOverallEndPage(job);
  let completed = resolveCompletedPages(job, prog);
  completed = Math.min(totalPages, Math.max(0, completed));
  const pct = totalPages > 0 ? (completed / totalPages) * 100 : 0;
  return {
    completed,
    totalPages,
    pct,
    rangeStart: OVERALL_SCRAPE_START_PAGE,
    rangeEnd: totalPages,
    mid: midPageState(job),
  };
}

function syncScrapeProgressBar(job, stagingTotal) {
  const domCount = Number(document.getElementById("progStagingCount")?.textContent);
  const count =
    stagingTotal ??
    (Number.isFinite(domCount) ? domCount : null) ??
    job?.staging_count ??
    readProgress()?.stagingTotal ??
    0;
  updateScrapeProgressBar(
    scrapeProgressMetrics({ job, prog: readProgress() }),
    Number(count) || 0
  );
}

function resolveResumePage(job) {
  const mid = midPageState(job);
  if (mid) return mid.page;

  const prog = readProgress();
  const fromJobNext = Number(job?.next_page) || 0;
  const fromJobLast = (Number(job?.last_completed_page) || 0) + 1;
  const fromLocal = prog?.lastPage ? prog.lastPage + 1 : 0;
  return Math.max(fromJobNext, fromJobLast, fromLocal, 1);
}

function resolvePlayersStartIndex(page, job) {
  const mid = midPageState(job);
  if (mid && mid.page === page) return mid.done;
  return 0;
}

function shouldAutoResumeScrape(job) {
  if (document.getElementById("scrapeAutoResume")?.checked === false) return false;

  if (midPageState(job)) return true;

  const prog = readProgress();
  const endPage = resolveEndPage(job);
  const resumePage = resolveResumePage(job);

  if (resumePage > endPage) return false;
  if (job?.status === "complete") return false;
  if (job?.status === "running") return true;
  if (prog?.lastPage && prog.lastPage < endPage) return true;
  if (job?.status === "stopped" || job?.status === "error") return resumePage <= endPage;

  return false;
}

function applyResumeToForm(job) {
  const resumePage = resolveResumePage(job);
  const endPage = resolveEndPage(job);
  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el && val != null) el.value = String(val);
  };
  set("scrapeStartPage", resumePage);
  if (endPage) set("scrapeEndPage", endPage);
  if (job) {
    set("scrapePagesPerBatch", job.pages_per_batch);
    set("scrapeBatchCooldown", job.batch_cooldown_sec);
    set("scrapePlayerDelay", job.player_delay_sec);
  }
}

function readScrapeParams() {
  const { pagesPerBatch, batchCooldownMs, playerDelayMs } = scrapeSettings();
  const startPage = Math.max(1, Number(document.getElementById("scrapeStartPage")?.value) || 1);
  const endPage = Math.max(startPage, Number(document.getElementById("scrapeEndPage")?.value) || startPage);
  return {
    startPage,
    endPage,
    pagesPerBatch,
    batchCooldownMs,
    playerDelayMs,
    batchCooldownSec: batchCooldownMs / 1000,
    playerDelaySec: playerDelayMs / 1000,
  };
}

const RATE_LIMIT_RETRY_MS = 60000;
const TRANSIENT_RETRY_MS = 5000;
const TRANSIENT_MAX_RETRIES = 6;
const EMPTY_PAGE_RETRY_MS = 45000;
const EMPTY_PAGE_MAX_RETRIES = 6;

class PesdbScrapePauseError extends Error {
  constructor(message) {
    super(message);
    this.name = "PesdbScrapePauseError";
  }
}

/** PESDB has no more player pages (detect often overestimates vs real catalog end). */
class PesdbCatalogEndError extends Error {
  constructor(lastPage, message) {
    super(message);
    this.name = "PesdbCatalogEndError";
    this.lastPage = lastPage;
  }
}

function isEmptyPesdbListResponse(listData) {
  return !listData?.players?.length;
}

async function fetchPesdbPageList(page, endPage, lastCompletedPage = 0) {
  for (let attempt = 1; attempt <= EMPTY_PAGE_MAX_RETRIES; attempt++) {
    if (scrapeAbort) return null;

    const listData = await withLiveProgress(
      "scrapeStatus",
      (sec) => `Page ${page}/${endPage} — loading player list from PESDB… ${sec}s`,
      () =>
        invokePesdbScrape({
          action: "scrape_page",
          page,
        })
    );

    if (!isEmptyPesdbListResponse(listData)) {
      return listData;
    }

    // Page after the last successful one is empty → real end of catalog (not rate limit).
    if (lastCompletedPage > 0 && page > lastCompletedPage) {
      throw new PesdbCatalogEndError(
        lastCompletedPage,
        `End of PESDB catalog at page ${lastCompletedPage} (page ${page} has no players). Detect may overestimate; ${lastCompletedPage} is the last page with data.`
      );
    }

    if (attempt < EMPTY_PAGE_MAX_RETRIES) {
      const waitMs = EMPTY_PAGE_RETRY_MS * attempt;
      const msg = listData?.warning || `PESDB returned no players on page ${page}`;
      setStatus(
        "scrapeStatus",
        `${msg} — waiting ${Math.round(waitMs / 1000)}s before retry (${attempt}/${EMPTY_PAGE_MAX_RETRIES - 1})…`,
        true
      );
      setPlayerLabel(`2-page limit cooldown — retry ${attempt} in ${Math.round(waitMs / 1000)}s`);
      await sleep(waitMs);
      continue;
    }

    const hint =
      listData?.warning ||
      `No players on page ${page} — PESDB 2-page limit. Wait 30–60 min, then refresh to resume from page ${page}.`;
    throw new PesdbScrapePauseError(hint);
  }
  return null;
}

async function finalizeScrapeComplete(actualEndPage, stagingTotal) {
  const endPage = Math.max(1, actualEndPage);
  saveProgressPageComplete(endPage, endPage, stagingTotal);
  const endInput = document.getElementById("scrapeEndPage");
  if (endInput) {
    endInput.value = String(endPage);
    endInput.dataset.userEdited = "1";
  }
  await saveScrapeJob({
    status: "complete",
    start_page: OVERALL_SCRAPE_START_PAGE,
    end_page: endPage,
    last_completed_page: endPage,
    next_page: endPage + 1,
    in_progress_page: 0,
    players_completed_on_page: 0,
    page_player_total: 0,
    staging_count: stagingTotal,
    last_error: null,
  });
  setStatus(
    "scrapeStatus",
    `Scrape complete at page ${endPage} — ${stagingTotal} players in staging. Run preview next.`,
    true
  );
  renderProgressPanel(
    { staging_count: stagingTotal, last_loaded_at: new Date().toISOString() },
    {
      status: "complete",
      last_completed_page: endPage,
      end_page: endPage,
      next_page: endPage + 1,
      staging_count: stagingTotal,
    }
  );
  updateScrapeProgressBar(
    scrapeProgressMetrics({
      job: { end_page: endPage, last_completed_page: endPage },
    }),
    stagingTotal
  );
}

async function markScrapeComplete() {
  const job = await fetchScrapeJob().catch(() => null);
  const prog = readProgress();
  const stagingTotal = (await fetchStagingStats().catch(() => null))?.staging_count ?? 0;
  const lastPage = Math.max(
    Number(job?.last_completed_page ?? 0),
    Number(prog?.lastPage ?? 0)
  );
  if (!lastPage) {
    setStatus("progressStatus", "No completed pages yet — cannot mark complete.", false);
    return;
  }
  if (
    !confirm(
      `Mark scrape complete at page ${lastPage}? (${stagingTotal} players in staging). Use when PESDB has no more pages (detect overestimated).`
    )
  ) {
    return;
  }
  await finalizeScrapeComplete(lastPage, stagingTotal);
  setStatus(
    "progressStatus",
    `Marked complete at page ${lastPage}. You can run preview / apply.`,
    true
  );
}

function renderProgressPanel(stagingStats = null, scrapeJob = null) {
  const prog = readProgress();
  const lastApply = readLastApply();
  const job = scrapeJob || null;
  const stagingCount =
    stagingStats?.staging_count ?? job?.staging_count ?? prog?.stagingTotal ?? "—";
  const lastPage = job?.last_completed_page || prog?.lastPage;
  const endPage = resolveEndPage(job);
  const nextPage = resolveResumePage(job);
  const mid = midPageState(job);

  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text ?? "—";
  };

  const statusLabel = job?.status
    ? `${job.status}${
        mid
          ? ` (page ${mid.page} · ${mid.done}/${mid.total ?? "?"} players)`
          : job.status === "running"
            ? " (page " + nextPage + ")"
            : ""
      }`
    : mid
      ? `in progress (page ${mid.page} · ${mid.done}/${mid.total ?? "?"} players)`
      : "—";
  set("progJobStatus", statusLabel);
  set("progStagingCount", String(stagingCount));
  set(
    "progLastPage",
    mid ? `${mid.page} · ${mid.done}/${mid.total ?? "?"} players` : lastPage ? String(lastPage) : "—"
  );
  set("progTargetEnd", endPage ? String(endPage) : "—");
  set(
    "progNextPage",
    mid ? `Page ${mid.page} · player ${mid.done + 1}${mid.total ? ` of ${mid.total}` : ""}` : String(nextPage)
  );
  set("progLastSaved", formatWhen(job?.updated_at || prog?.savedAt));
  set(
    "progLastApply",
    lastApply?.at
      ? `${formatWhen(lastApply.at)} (${lastApply.updated ?? 0} updated, ${lastApply.inserted ?? 0} new)`
      : "Never"
  );

  if (stagingStats?.last_loaded_at) {
    const label = document.querySelector("#syncProgressCard .note");
    if (label) {
      label.textContent =
        `Staging: ${stagingCount} unique players. Job saved in database — refresh safe; reopen page to continue.`;
    }
  }

  syncScrapeProgressBar(job, Number(stagingCount) || 0);
}

async function refreshProgressPanel(statusId = "progressStatus") {
  try {
    const [stats, job] = await Promise.all([
      fetchStagingStats(),
      fetchScrapeJob().catch(() => null),
    ]);
    if (job || readProgress()?.lastPage) {
      applyResumeToForm(job);
    }
    renderProgressPanel(stats, job);
    if (statusId) setStatus(statusId, "Progress refreshed.", true);
    return { stats, job };
  } catch (err) {
    console.error("staging stats:", err);
    renderProgressPanel(null, null);
    if (statusId) setStatus(statusId, err.message || "Could not load staging stats.", false);
    return null;
  }
}

async function clearStagingTable() {
  const { data, error } = await supabase.rpc("gpdb_pesdb_staging_clear");
  if (error) {
    throw new Error(
      error.message ||
        "Could not clear staging (is gpdb_pesdb_staging_clear deployed? Admin only)."
    );
  }
  const cleared = data?.cleared;
  const stats = await fetchStagingStats().catch(() => null);
  const remaining = stats?.staging_count;
  if (typeof remaining === "number" && remaining > 0) {
    throw new Error(
      `Staging clear reported ${cleared ?? "?"} deleted, but ${remaining} rows remain. Try again or clear in SQL: DELETE FROM gpdb_pesdb_staging;`
    );
  }
  return data;
}

async function waitForScrapeIdle() {
  if (!scrapeRunning) return;
  stopPesdbScrape();
  setStatus("progressStatus", "Stopping scrape before clearing staging…", true);
  while (scrapeRunning) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function clearStagingAndProgress() {
  if (
    !window.confirm(
      "Clear all rows in gpdb_pesdb_staging and reset scrape progress? This does not change live Players until you apply."
    )
  ) {
    return;
  }
  await waitForScrapeIdle();
  setStatus("progressStatus", "Clearing staging…", true);
  await clearStagingTable();
  await clearScrapeJob();
  clearProgress();
  const startInput = document.getElementById("scrapeStartPage");
  if (startInput) startInput.value = "1";
  document.getElementById("scrapeClearStaging") &&
    (document.getElementById("scrapeClearStaging").checked = false);
  await refreshProgressPanel("progressStatus");
  setStatus(
    "progressStatus",
    "Staging cleared (0 rows). Set end page (Detect pages) and start fresh scrape.",
    true
  );
}

function applyResumeFromStorage() {
  const resume = document.getElementById("scrapeResume")?.checked !== false;
  if (!resume) return;
  if (!readProgress()?.lastPage) return;
  applyResumeToForm(null);
}

const fileInput = () => document.getElementById("csvFile");
const importBtn = () => document.getElementById("importBtn");

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
}

function scrapeSettings() {
  const pagesPerBatch = Math.min(
    2,
    Math.max(1, Number(document.getElementById("scrapePagesPerBatch")?.value) || 2)
  );
  const batchCooldownSec = Math.max(
    5,
    Number(document.getElementById("scrapeBatchCooldown")?.value) || 20
  );
  const playerDelaySec = Math.min(
    30,
    Math.max(2, Number(document.getElementById("scrapePlayerDelay")?.value) || 3.5)
  );
  return {
    pagesPerBatch,
    batchCooldownMs: batchCooldownSec * 1000,
    playerDelayMs: playerDelaySec * 1000,
  };
}

function previewFilterActions(filter) {
  if (filter === "legacy") {
    return ["mark_unavailable", "already_unavailable"];
  }
  if (filter === "new") {
    return ["insert_free_agent"];
  }
  if (filter === "all") {
    return [
      "mark_unavailable",
      "already_unavailable",
      "restore_and_update",
      "update_stats",
      "update_mv",
      "insert_free_agent",
    ];
  }
  return ["update_stats", "update_mv", "restore_and_update"];
}

function renderSummary(result, prefix = "") {
  const grid = document.getElementById("previewGrid");
  if (!grid || !result) return;
  grid.hidden = false;

  const dry = result.dry_run !== false;
  const mvOnly = result.would_update_mv_only ?? 0;
  const statUpdates = dry
    ? Math.max(0, (result.would_update ?? 0) - mvOnly)
    : result.updated ?? 0;

  grid.innerHTML = `
    <div><span>${result.staging_rows ?? "—"}</span> staging rows</div>
    <div><span>${dry ? result.would_mark_unavailable ?? result.marked_unavailable ?? 0 : result.marked_unavailable ?? 0}</span> ${prefix}legacy (off PESDB)</div>
    <div><span>${dry ? result.would_insert_free_agents ?? result.inserted_free_agents ?? 0 : result.inserted_free_agents ?? 0}</span> ${prefix}new free agents</div>
    <div><span>${statUpdates}</span> ${prefix}stat updates</div>
    ${mvOnly ? `<div><span>${mvOnly}</span> ${prefix}MV-only updates</div>` : ""}
    <div><span>${dry ? result.would_restore_from_legacy ?? result.restored_from_legacy ?? 0 : result.restored_from_legacy ?? 0}</span> ${prefix}restored from legacy</div>
    <div><span>${result.unchanged ?? 0}</span> unchanged (matched)</div>
  `;
}

function sortAuditRows(rows) {
  return [...(rows || [])].sort((a, b) => {
    const ao = PREVIEW_ACTION_ORDER[a.action] ?? 50;
    const bo = PREVIEW_ACTION_ORDER[b.action] ?? 50;
    if (ao !== bo) return ao - bo;
    return String(a.konami_id).localeCompare(String(b.konami_id));
  });
}

function renderAuditTable(rows) {
  const wrap = document.getElementById("previewTableWrap");
  const tbody = document.getElementById("previewBody");
  const filterRow = document.getElementById("previewFilterRow");
  const filterNote = document.getElementById("previewFilterNote");
  if (!wrap || !tbody) return;

  const unchangedCount = lastPreviewResult?.unchanged ?? 0;

  if (!rows?.length) {
    wrap.hidden = false;
    if (filterRow) filterRow.hidden = false;
    tbody.innerHTML = `<tr><td colspan="7" style="color:#888;padding:10px;">No rows in this filter. Try another filter or check the summary counts above.</td></tr>`;
    if (filterNote) {
      filterNote.textContent = `${unchangedCount.toLocaleString()} unchanged (matched) in summary above.`;
    }
    return;
  }

  const sorted = sortAuditRows(rows);
  const show = sorted.slice(0, PREVIEW_TABLE_LIMIT);

  if (filterRow) filterRow.hidden = false;
  if (filterNote) {
    const shown = show.length;
    const suffix = unchangedCount
      ? ` (${unchangedCount.toLocaleString()} unchanged in summary above)`
      : "";
    filterNote.textContent =
      sorted.length >= PREVIEW_TABLE_LIMIT
        ? `Showing first ${shown} rows in this filter${suffix}.`
        : `${sorted.length.toLocaleString()} row(s) in this filter${suffix}.`;
  }

  wrap.hidden = false;
  const actionClass = {
    mark_unavailable: "tag-warn",
    already_unavailable: "tag-blocked",
    insert_free_agent: "tag-ok",
    update_stats: "tag-ok",
    update_mv: "tag-ok",
    restore_and_update: "tag-ok",
  };

  const fmtMv = (v) => {
    if (v == null || v === "") return "—";
    const n = Number(v);
    return Number.isFinite(n) ? `₿ ${n.toLocaleString("en-GB")}` : "—";
  };

  tbody.innerHTML = show
    .map(
      (r) => `
    <tr>
      <td><span class="${actionClass[r.action] || ""}">${escapeHtml(r.action)}</span></td>
      <td>${escapeHtml(r.konami_id)}</td>
      <td>${escapeHtml(r.player_name || "—")}</td>
      <td>${escapeHtml(r.club || "—")}</td>
      <td>${escapeHtml(r.old_rating || "—")} → ${escapeHtml(r.new_rating || "—")}</td>
      <td>${fmtMv(r.old_mv)} → ${fmtMv(r.new_mv)}</td>
      <td><small>${escapeHtml(r.detail || "")}</small></td>
    </tr>`
    )
    .join("");

  if (sorted.length > show.length) {
    tbody.innerHTML += `<tr><td colspan="7" style="color:#888;padding:10px;">… ${sorted.length - show.length} more in this filter (export via SQL audit for full list).</td></tr>`;
  }
}

async function loadAuditRows(filter = "updates") {
  const { data, error } = await supabase.rpc("gpdb_pesdb_sync_audit", {
    p_actions: previewFilterActions(filter),
    p_limit: PREVIEW_TABLE_LIMIT,
    p_offset: 0,
  });
  if (error) throw error;
  return data || [];
}

async function loadUnavailableList() {
  const { data, error } = await supabase.rpc("gpdb_pesdb_unavailable_list");
  if (error) throw error;
  renderUnavailableTable(data || []);
}

function renderUnavailableTable(rows) {
  const tbody = document.getElementById("legacyBody");
  const wrap = document.getElementById("legacyTableWrap");
  if (!tbody || !wrap) return;

  if (!rows.length) {
    wrap.hidden = true;
    tbody.innerHTML = "";
    return;
  }

  wrap.hidden = false;
  tbody.innerHTML = rows
    .map(
      (r) => `
    <tr>
      <td>${escapeHtml(r.konami_id)}</td>
      <td>${escapeHtml(r.player_name)}</td>
      <td>${escapeHtml(r.club || "Free agent")}</td>
      <td>${escapeHtml(r.rating || "—")}</td>
      <td>${r.unavailable_since ? new Date(r.unavailable_since).toLocaleString() : "—"}</td>
      <td><button type="button" class="button restore-btn" data-id="${escapeHtml(r.konami_id)}" style="font-size:11px;padding:4px 8px;">Restore</button></td>
    </tr>`
    )
    .join("");
}

function fmtLegacyMoney(n) {
  return `₿${(Number(n) || 0).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
}

function fmtLegacyDate(iso) {
  return iso
    ? new Date(iso).toLocaleString("en-GB", {
        timeZone: "Europe/London",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";
}

async function loadLegacyClubsReport() {
  setStatus("legacyClubsStatus", "Loading…", true);
  const { data, error } = await supabase.rpc("admin_legacy_cards_report");
  if (error) {
    setStatus("legacyClubsStatus", error.message || "Could not load report.", false);
    return;
  }
  const cards = Array.isArray(data?.cards) ? data.cards : [];
  const refunds = Array.isArray(data?.refunds) ? data.refunds : [];
  const wrap = document.getElementById("legacyClubsWrap");
  const tbody = document.getElementById("legacyClubsBody");
  if (!wrap || !tbody) return;

  const whileLegacy = cards.filter((c) => c.bought_while_legacy).length;
  setStatus(
    "legacyClubsStatus",
    `${cards.length} legacy card(s) at clubs · ${whileLegacy} bought while legacy · ${refunds.length} release(s) recorded.`,
    true
  );
  wrap.hidden = !cards.length;
  tbody.innerHTML = cards
    .map((c) => {
      const payout = Number(c.refund) || 0;
      const mv = Number(c.market_value) || 0;
      return `<tr${c.bought_while_legacy ? ' style="background:#3a1820;"' : ""}>
        <td>${escapeHtml(c.club)}</td>
        <td>${escapeHtml(c.name)}${c.bought_while_legacy ? " <b>(bought while legacy)</b>" : ""}</td>
        <td>${escapeHtml(c.how || "—")}</td>
        <td>${escapeHtml(fmtLegacyDate(c.bought_at))}</td>
        <td>${escapeHtml(fmtLegacyDate(c.legacy_since))}</td>
        <td>${c.already_refunded ? "Already released" : `<b>${fmtLegacyMoney(mv || payout)}</b> market value`}</td>
        <td><button type="button" class="button legacy-admin-refund-btn" data-id="${escapeHtml(c.player_id)}" data-name="${escapeHtml(
          c.name
        )}" data-club="${escapeHtml(c.club)}" data-refund="${payout}" style="font-size:11px;padding:4px 8px;" ${
          c.already_refunded ? "disabled" : ""
        }>${
          c.already_refunded
            ? "Already released"
            : payout > 0
              ? `Release ${fmtLegacyMoney(payout)}`
              : "Release"
        }</button></td>
      </tr>`;
    })
    .join("");
}

async function adminRefundLegacyCard(btn) {
  const refund = Number(btn.dataset.refund) || 0;
  const msg =
    refund > 0
      ? `Release ${btn.dataset.name} from ${btn.dataset.club} for ${fmtLegacyMoney(refund)} (market value)? He becomes an unsignable legacy free agent.`
      : `Release ${btn.dataset.name} from ${btn.dataset.club}? Market value ₿0. He becomes an unsignable legacy free agent.`;
  if (!confirm(msg)) return;
  btn.disabled = true;
  const { data, error } = await supabase.rpc("admin_legacy_card_refund", { p_player_id: btn.dataset.id });
  if (error) {
    setStatus("legacyClubsStatus", error.message || "Release failed.", false);
    btn.disabled = false;
    return;
  }
  setStatus(
    "legacyClubsStatus",
    `${data?.player_name || btn.dataset.name} released from ${data?.club || btn.dataset.club} — ${fmtLegacyMoney(data?.refund)} (market value).`,
    true
  );
  await loadLegacyClubsReport();
}

let markLegacyPreview = null;

function setMarkLegacyButtons(enabled) {
  const mark = document.getElementById("markLegacyBtn");
  const refund = document.getElementById("markLegacyRefundBtn");
  if (mark) mark.disabled = !enabled;
  if (refund) refund.disabled = !enabled || !markLegacyPreview?.club;
}

async function lookupMarkLegacy() {
  markLegacyPreview = null;
  setMarkLegacyButtons(false);
  const id = document.getElementById("markLegacyId")?.value.trim();
  if (!id) {
    setStatus("markLegacyInfo", "Enter a Konami ID.", false);
    return;
  }
  const { data, error } = await supabase.rpc("admin_player_legacy_preview", { p_player_id: id });
  if (error) {
    setStatus("markLegacyInfo", error.message || "Lookup failed.", false);
    return;
  }
  markLegacyPreview = data;
  const where = data.club
    ? `at ${data.club} · ${data.how || "no purchase found"}${data.bought_at ? ` ${fmtLegacyDate(data.bought_at)}` : ""} · refund ${
        data.already_refunded ? "already done" : `${fmtLegacyMoney(data.refund)} market value`
      }`
    : "free agent — nothing to refund";
  setStatus(
    "markLegacyInfo",
    `${data.name} (${data.position || "?"}, ${data.rating ?? "?"}) — ${where}${data.legacy ? " · already legacy" : ""}`,
    true
  );
  setMarkLegacyButtons(true);
}

function legacyMarkResultMessage(data, preview, withRefund) {
  const name = data?.player_name || preview.name;
  if (!data) {
    return `${name}: the call returned nothing. Look the Konami ID up again before pressing it a second time.`;
  }
  if (data.ok === false) {
    return data.reason || data.note || `${name}: not completed.`;
  }
  const refund = Number(data.refund) || 0;
  const club = data.club || preview.club;
  if (withRefund && club && refund > 0) {
    return `${name} is now legacy.\nReleased from ${club}.\nRefunded ${fmtLegacyMoney(refund)}.`;
  }
  if (withRefund) {
    return `${name} is now legacy.\n${data.note || "No club refund was due."}`;
  }
  if (data.already_legacy) {
    return `${name} was already legacy.`;
  }
  return `${name} is now legacy.`;
}

async function runMarkLegacy(withRefund) {
  const p = markLegacyPreview;
  if (!p) return;
  const msg = withRefund
    ? `Mark ${p.name} as legacy, hand him back from ${p.club} and refund ${fmtLegacyMoney(p.refund)}?`
    : `Mark ${p.name} as legacy? He can't be bid on or signed until restored${p.club ? `; ${p.club} will be offered Return & refund` : ""}.`;
  if (!confirm(msg)) return;
  setMarkLegacyButtons(false);
  setStatus(
    "markLegacyInfo",
    withRefund
      ? `Working — marking ${p.name} legacy and refunding ${p.club || "the club"}. This can take a minute. Leave this page open.`
      : `Working — marking ${p.name} legacy. This can take a minute. Leave this page open.`,
    true
  );
  let data;
  let error;
  try {
    const res = await supabase.rpc(
      withRefund ? "admin_mark_legacy_and_refund" : "admin_mark_player_legacy",
      { p_player_id: p.player_id }
    );
    data = res.data;
    error = res.error;
  } catch (err) {
    error = err;
  }
  if (error) {
    const fail = error.message || "Failed.";
    setStatus("markLegacyInfo", fail, false);
    setMarkLegacyButtons(true);
    window.alert(fail);
    return;
  }
  const done = legacyMarkResultMessage(data, p, withRefund);
  setStatus("markLegacyInfo", done.replace(/\n/g, " "), data?.ok === false ? false : true);
  window.alert(done);
  markLegacyPreview = null;
  await Promise.all([loadUnavailableList().catch(() => {}), loadLegacyClubsReport()]);
}

async function uploadStagingRows(rows, statusId = "importStatus") {
  const unique = dedupeRowsByKonamiId(rows);
  if (!unique?.length) throw new Error("No rows to upload");

  await clearStagingTable();
  const chunks = chunkRows(unique);
  let stagingCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    setStatus(statusId, `Staging batch ${i + 1} / ${chunks.length}…`, true);
    const { data, error } = await supabase.rpc("gpdb_pesdb_staging_import", {
      p_rows: chunks[i],
      p_replace: i === 0,
    });
    if (error) throw error;
    stagingCount = data?.staging_count ?? stagingCount;
  }

  return stagingCount;
}

async function appendStagingRows(rows) {
  if (!rows?.length) return { stagingCount: 0, rowsNew: 0, rowsUpdated: 0 };
  const enriched = dedupeRowsByKonamiId(await enrichRowsWithEconomics(rows));
  const chunks = chunkRows(enriched);
  let stagingCount = 0;
  let rowsNew = 0;
  let rowsUpdated = 0;
  for (const chunk of chunks) {
    const { data, error } = await supabase.rpc("gpdb_pesdb_staging_import", {
      p_rows: chunk,
      p_replace: false,
    });
    if (error) throw error;
    stagingCount = data?.staging_count ?? stagingCount;
    rowsNew += data?.rows_new ?? 0;
    rowsUpdated += data?.rows_updated ?? 0;
  }
  return { stagingCount, rowsNew, rowsUpdated };
}

async function invokePesdbScrape(body, attempt = 1, opts = {}) {
  const soft = !!opts.soft;
  const aborted = () => {
    if (opts.ignorePlaystyleAbort) return !!scrapeAbort;
    return !!(scrapeAbort || playstyleAbort);
  };
  const maxTransient = soft ? 2 : TRANSIENT_MAX_RETRIES;
  const maxRateLimit = soft ? 1 : 8;
  const rateLimitBaseMs = soft ? 8000 : RATE_LIMIT_RETRY_MS;
  const transientBaseMs = soft ? 2500 : TRANSIENT_RETRY_MS;
  const statusId =
    opts.statusId ||
    (scrapeRunning ? "scrapeStatus" : "playstyleStatus");

  const { data, error } = await supabase.functions.invoke(SCRAPE_FUNCTION, {
    body: { ...body, pace: SCRAPE_PACE },
  });
  if (error) {
    let detail = error.message || "Scrape request failed";
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === "function") {
        const payload = await ctx.json();
        if (payload?.error) detail = String(payload.error);
      }
    } catch (_) {
      /* ignore parse errors */
    }
    if (data?.error) detail = String(data.error);

    if (isRateLimitError(detail) && attempt < maxRateLimit && !aborted()) {
      const waitMs = rateLimitBaseMs * attempt;
      setStatus(
        statusId,
        `PESDB rate limit — waiting ${Math.round(waitMs / 1000)}s before retry (${attempt}/${Math.max(maxRateLimit - 1, 1)})…`,
        true
      );
      await sleep(waitMs);
      return invokePesdbScrape(body, attempt + 1, opts);
    }

    if (isTransientEdgeError(detail, error) && attempt < maxTransient && !aborted()) {
      const waitMs = transientBaseMs * attempt;
      setStatus(
        statusId,
        `Edge timeout/gateway (504) — retrying in ${Math.round(waitMs / 1000)}s (${attempt}/${maxTransient - 1})…`,
        true
      );
      await sleep(waitMs);
      return invokePesdbScrape(body, attempt + 1, opts);
    }

    const hint = detail.includes("Failed to send")
      ? ` — deploy edge function ${SCRAPE_FUNCTION} in Supabase`
      : "";
    throw new Error(detail + hint);
  }
  if (data?.error) {
    if (isRateLimitError(data.error) && attempt < maxRateLimit && !aborted()) {
      const waitMs = rateLimitBaseMs * attempt;
      setStatus(
        statusId,
        `PESDB rate limit — waiting ${Math.round(waitMs / 1000)}s before retry (${attempt}/${Math.max(maxRateLimit - 1, 1)})…`,
        true
      );
      await sleep(waitMs);
      return invokePesdbScrape(body, attempt + 1, opts);
    }
    if (
      isTransientEdgeError(data.error) &&
      attempt < maxTransient &&
      !aborted()
    ) {
      const waitMs = transientBaseMs * attempt;
      setStatus(
        statusId,
        `Edge timeout/gateway (504) — retrying in ${Math.round(waitMs / 1000)}s (${attempt}/${maxTransient - 1})…`,
        true
      );
      await sleep(waitMs);
      return invokePesdbScrape(body, attempt + 1, opts);
    }
    throw new Error(String(data.error));
  }
  return data;
}

/** Hard cap so one slow PESDB/edge call cannot stall the playstyle refresh. */
const PLAYSTYLE_ENRICH_TIMEOUT_MS = 22000;

function withTimeout(promise, ms, label = "Timed out") {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Per-player detail fetch — mirrors local script: list row then max_level page. */
async function enrichPagePlayers(listPlayers, page, endPage, playerDelayMs, startIndex = 0, onPlayerDone) {
  const out = [];
  const total = listPlayers.length;

  if (startIndex > 0) {
    setStatus(
      "scrapeStatus",
      `Resuming page ${page}/${endPage} from player ${startIndex + 1}/${total}…`,
      true
    );
  }

  for (let i = startIndex; i < listPlayers.length; i++) {
    if (scrapeAbort) break;
    const player = listPlayers[i];
    const name = player.player_name || player.konami_id;
    const pos = player.position ? ` (${player.position})` : "";
    const isFirst = i === 0 && page === 1 && startIndex === 0;

    let data;
    try {
      data = await withLiveProgress(
        "scrapeStatus",
        (sec) => {
          const cold = isFirst && sec >= 8
            ? " — first request can take up to 60s (edge cold start)"
            : "";
          return `Page ${page}/${endPage} · ${i + 1}/${total}: ${name}${pos} — fetching max rating + style… ${sec}s${cold}`;
        },
        () =>
          invokePesdbScrape({
            action: "enrich_players",
            players: [player],
          })
      );
    } catch (err) {
      // Don't abort the whole sync for one flaky player after retries.
      if (isTransientEdgeError(err?.message || err, err) || /non-2xx|504/i.test(String(err?.message || err))) {
        console.warn("pesdb enrich skip after retries:", name, err);
        setPlayerLabel(`✗ ${name} — skipped after edge timeouts (${i + 1}/${total})`);
        setStatus(
          "scrapeStatus",
          `Page ${page}/${endPage} — skipped ${name} after timeouts; continuing…`,
          true
        );
        if (i < listPlayers.length - 1 && !scrapeAbort) {
          await sleepWithCountdown(
            "scrapeStatus",
            `Pause before next player on page ${page}:`,
            playerDelayMs
          );
        }
        continue;
      }
      throw err;
    }

    const row = (data.players || [])[0];
    if (row) {
      out.push(row);
      const ovr = row.max_level_rating ?? row.rating ?? "?";
      const style = row.playing_style || "None";
      setPlayerLabel(
        `✓ ${name}${pos} — max OVR ${ovr}, ${style} (${i + 1}/${total} on page ${page})`
      );
      setStatus(
        "scrapeStatus",
        `Page ${page}/${endPage} — ${i + 1}/${total} done: ${name} → OVR ${ovr}, ${style}`,
        true
      );
      if (onPlayerDone) {
        await onPlayerDone(row, i + 1, total);
      }
    } else {
      setPlayerLabel(`✗ ${name} — no detail returned (${i + 1}/${total})`);
    }

    if (i < listPlayers.length - 1 && !scrapeAbort) {
      await sleepWithCountdown(
        "scrapeStatus",
        `Pause before next player on page ${page}:`,
        playerDelayMs
      );
    }
  }

  return out;
}

function updateScrapeProgressBar(metrics, stagingTotal = 0, extraLabel = "") {
  const bar = document.getElementById("scrapeProgressBar");
  const label = document.getElementById("scrapeProgressLabel");
  if (!bar || !label || !metrics) return;
  bar.style.width = `${Math.min(100, Math.max(0, metrics.pct))}%`;
  const pctLabel = Math.round(metrics.pct * 10) / 10;
  const pageNote = metrics.mid
    ? ` · page ${metrics.mid.page}${
        metrics.mid.total ? ` (${metrics.mid.done}/${metrics.mid.total} players)` : ""
      }`
    : "";
  label.textContent =
    `${extraLabel}${pctLabel}% · ${metrics.completed.toFixed(1)} of ${metrics.totalPages} pages overall` +
    ` · ${stagingTotal} in staging${pageNote}`;
}

async function scrapeSinglePage(
  page,
  endPage,
  playerDelayMs,
  startPlayerIndex = 0,
  onPlayerDone,
  lastCompletedPage = 0
) {
  const listData = await fetchPesdbPageList(page, endPage, lastCompletedPage);
  if (!listData) return [];

  let players = listData.players || [];
  const resumeAt = Math.min(startPlayerIndex, players.length);
  if (resumeAt > 0) {
    setPlayerLabel(
      `List loaded — resuming page ${page} at player ${resumeAt + 1}/${players.length}.`
    );
  } else {
    setPlayerLabel(`List loaded — ${players.length} players on page ${page}. Starting details…`);
  }

  players = await enrichPagePlayers(
    players,
    page,
    endPage,
    playerDelayMs,
    resumeAt,
    onPlayerDone
  );
  setPlayerLabel(`Page ${page} complete — ${resumeAt + players.length}/${listData.players.length} players enriched this run.`);
  return players;
}

async function detectPesdbPages() {
  setStatus("scrapeStatus", "Detecting PESDB page count…", true);
  try {
    const data = await invokePesdbScrape({ action: "detect" });
    const endInput = document.getElementById("scrapeEndPage");
    if (endInput && data.estimated_pages) {
      endInput.value = String(data.estimated_pages);
      endInput.dataset.userEdited = "1";
    }
    setStatus(
      "scrapeStatus",
      `~${data.total_players ?? "?"} Dream Team Standard players · ~${data.estimated_pages ?? "?"} pages` +
        (data.players_per_page ? ` (${data.players_per_page}/page)` : "") +
        (data.max_page_link ? ` · pagination ${data.max_page_link}` : "") +
        (data.list_url ? ` · ${data.list_url}` : "") +
        `. Scrape stops at the first empty page after the last one with players.`,
      true
    );
  } catch (err) {
    console.error("pesdb detect:", err);
    setStatus("scrapeStatus", err.message || "Detect failed.", false);
  }
}

async function executePesdbScrapeLoop(params) {
  const {
    startPage,
    endPage,
    pagesPerBatch,
    batchCooldownMs,
    playerDelayMs,
    batchCooldownSec,
    playerDelaySec,
  } = params;

  scrapeAbort = false;
  scrapeRunning = true;
  document.getElementById("scrapeBtn")?.setAttribute("disabled", "disabled");
  document.getElementById("scrapeStopBtn")?.removeAttribute("disabled");

  const existingJob = await fetchScrapeJob().catch(() => null);

  let stagingTotal = (await fetchStagingStats().catch(() => null))?.staging_count ?? 0;

  try {
    await saveScrapeJob({
      status: "running",
      start_page: OVERALL_SCRAPE_START_PAGE,
      end_page: endPage,
      next_page: startPage,
      pages_per_batch: pagesPerBatch,
      batch_cooldown_sec: batchCooldownSec,
      player_delay_sec: playerDelaySec,
      staging_count: stagingTotal,
      last_error: null,
      started_at: existingJob?.started_at || new Date().toISOString(),
    });
    saveProgress(Math.max(0, startPage - 1), endPage, stagingTotal);
    syncScrapeProgressBar(
      {
        ...existingJob,
        start_page: OVERALL_SCRAPE_START_PAGE,
        end_page: endPage,
        last_completed_page: Math.max(
          Number(existingJob?.last_completed_page ?? 0),
          Number(readProgress()?.lastPage ?? 0),
          startPage > 1 ? startPage - 1 : 0
        ),
        staging_count: stagingTotal,
      },
      stagingTotal
    );

    setStatus(
      "scrapeStatus",
      `Chunked scrape pages ${startPage}–${endPage} (overall 1–${endPage}) · ${pagesPerBatch} pages/batch · ~${playerDelaySec}s per player…`,
      true
    );

    for (let batchStart = startPage; batchStart <= endPage; batchStart += pagesPerBatch) {
      if (scrapeAbort) break;

      const batchEnd = Math.min(batchStart + pagesPerBatch - 1, endPage);
      setStatus(
        "scrapeStatus",
        `Batch pages ${batchStart}–${batchEnd} (fresh PESDB session)…`,
        true
      );

      for (let page = batchStart; page <= batchEnd; page++) {
        if (scrapeAbort) break;

        const resumeJob = await fetchScrapeJob().catch(() => null);
        const startPlayerIndex = resolvePlayersStartIndex(page, resumeJob);
        const lastCompletedPage = Math.max(
          Number(resumeJob?.last_completed_page ?? 0),
          Number(readProgress()?.lastPage ?? 0)
        );

        await saveScrapeJob({
          status: "running",
          next_page: page,
          in_progress_page: startPlayerIndex > 0 ? page : 0,
          players_completed_on_page: startPlayerIndex,
          staging_count: stagingTotal,
        });

        const onPlayerDone = async (row, completedCount, totalOnPage) => {
          const importResult = await appendStagingRows([row]);
          stagingTotal = importResult.stagingCount;
          saveProgressPartial(page, endPage, stagingTotal, completedCount, totalOnPage);
          const jobPatch = {
            status: "running",
            start_page: OVERALL_SCRAPE_START_PAGE,
            end_page: endPage,
            next_page: page,
            in_progress_page: page,
            players_completed_on_page: completedCount,
            page_player_total: totalOnPage,
            staging_count: stagingTotal,
          };
          await saveScrapeJob(jobPatch);
          const liveJob = {
            ...existingJob,
            ...jobPatch,
            last_completed_page: Math.max(0, page - 1),
            updated_at: new Date().toISOString(),
          };
          renderProgressPanel(
            { staging_count: stagingTotal, last_loaded_at: new Date().toISOString() },
            liveJob
          );
          updateScrapeProgressBar(
            scrapeProgressMetrics({ job: liveJob }),
            stagingTotal
          );
        };

        let players;
        try {
          players = await scrapeSinglePage(
            page,
            endPage,
            playerDelayMs,
            startPlayerIndex,
            onPlayerDone,
            lastCompletedPage
          );
        } catch (err) {
          if (err?.name === "PesdbCatalogEndError") {
            await finalizeScrapeComplete(err.lastPage || lastCompletedPage, stagingTotal);
            return;
          }
          throw err;
        }
        if (scrapeAbort) break;

        saveProgressPageComplete(page, endPage, stagingTotal);
        await saveScrapeJob({
          status: "running",
          start_page: OVERALL_SCRAPE_START_PAGE,
          end_page: endPage,
          last_completed_page: page,
          next_page: page + 1,
          in_progress_page: 0,
          players_completed_on_page: 0,
          page_player_total: 0,
          staging_count: stagingTotal,
        });

        const pageCompleteJob = {
          status: "running",
          start_page: OVERALL_SCRAPE_START_PAGE,
          end_page: endPage,
          last_completed_page: page,
          next_page: page + 1,
          staging_count: stagingTotal,
        };
        updateScrapeProgressBar(
          scrapeProgressMetrics({ job: pageCompleteJob }),
          stagingTotal,
          `Batch ${batchStart}–${batchEnd}: `
        );
        const dupeNote =
          players.length > 0
            ? ` (${players.length} enriched this run)`
            : "";
        setStatus(
          "scrapeStatus",
          `Page ${page}/${endPage} done${dupeNote} (${stagingTotal} unique in staging).`,
          true
        );
        renderProgressPanel(
          { staging_count: stagingTotal, last_loaded_at: new Date().toISOString() },
          {
            status: "running",
            last_completed_page: page,
            next_page: page + 1,
            end_page: endPage,
            staging_count: stagingTotal,
            updated_at: new Date().toISOString(),
          }
        );
      }

      if (batchEnd < endPage && !scrapeAbort) {
        setStatus(
          "scrapeStatus",
          `Batch ${batchStart}–${batchEnd} complete. Cooldown ${batchCooldownMs / 1000}s before next batch…`,
          true
        );
        await sleep(batchCooldownMs);
      }
    }

    if (!scrapeAbort && startPage <= endPage) {
      const job = await fetchScrapeJob().catch(() => null);
      const actualEnd = Math.max(
        Number(job?.last_completed_page ?? 0),
        Number(readProgress()?.lastPage ?? 0),
        endPage
      );
      await finalizeScrapeComplete(actualEnd, stagingTotal);
    } else {
      await saveScrapeJob({
        status: "stopped",
        staging_count: stagingTotal,
        last_error: null,
      });
      const resumeJob = await fetchScrapeJob().catch(() => null);
      const resumePage = resolveResumePage(resumeJob);
      const mid = midPageState(resumeJob);
      setStatus(
        "scrapeStatus",
        mid
          ? `Stopped. ${stagingTotal} in staging. Refresh to continue page ${mid.page} from player ${mid.done + 1}${mid.total ? ` of ${mid.total}` : ""}.`
          : `Stopped. ${stagingTotal} in staging. Refresh to continue from page ${resumePage}.`,
        true
      );
    }
  } catch (err) {
    console.error("pesdb scrape:", err);
    if (err?.name === "PesdbCatalogEndError") {
      await finalizeScrapeComplete(err.lastPage || 0, stagingTotal);
      return;
    }
    const isPause =
      err?.name === "PesdbScrapePauseError" ||
      /2-page limit|No players parsed|No players on page/i.test(String(err.message || err));
    const resumeJob = await fetchScrapeJob().catch(() => null);
    const resumePage = resolveResumePage(resumeJob);
    await saveScrapeJob({
      status: isPause ? "stopped" : "error",
      last_error: String(err.message || err).slice(0, 500),
      staging_count: stagingTotal,
    });
    setStatus(
      "scrapeStatus",
      isPause
        ? `${err.message} Progress saved — ${stagingTotal} in staging. Wait 30–60 min, refresh this page (auto-resume will continue from page ${resumePage}).`
        : (err.message || `Scrape failed. Deploy ${SCRAPE_FUNCTION} edge function.`) +
            " Refresh this page to retry from the last saved page.",
      isPause
    );
  } finally {
    scrapeRunning = false;
    document.getElementById("scrapeBtn")?.removeAttribute("disabled");
    document.getElementById("scrapeStopBtn")?.setAttribute("disabled", "disabled");
    refreshProgressPanel(null).catch(() => {});
  }
}

async function runPesdbScrape() {
  if (scrapeRunning) return;

  const clearStaging = document.getElementById("scrapeClearStaging")?.checked === true;
  let params = readScrapeParams();

  try {
    if (clearStaging) {
      await clearStagingTable();
      await clearScrapeJob();
      clearProgress();
    } else {
      const job = await fetchScrapeJob().catch(() => null);
      const resume = document.getElementById("scrapeResume")?.checked !== false;
      if (resume) {
        const resumePage = resolveResumePage(job);
        const endFromJob = resolveEndPage(job);
        params = {
          ...params,
          startPage: resumePage,
          endPage: Math.max(params.endPage, endFromJob),
          pagesPerBatch: job?.pages_per_batch ?? params.pagesPerBatch,
          batchCooldownMs: (job?.batch_cooldown_sec ?? params.batchCooldownSec) * 1000,
          playerDelayMs: Number(job?.player_delay_sec ?? params.playerDelaySec) * 1000,
          batchCooldownSec: job?.batch_cooldown_sec ?? params.batchCooldownSec,
          playerDelaySec: Number(job?.player_delay_sec ?? params.playerDelaySec),
        };
        applyResumeToForm(job);
      }
    }

    await executePesdbScrapeLoop(params);
  } catch (err) {
    setStatus("scrapeStatus", err.message || "Could not start scrape.", false);
  }
}

async function maybeAutoResumeScrape() {
  if (scrapeRunning) return;

  let job = null;
  try {
    job = await fetchScrapeJob();
  } catch {
    /* use localStorage only */
  }

  if (!shouldAutoResumeScrape(job)) return;

  const resumePage = resolveResumePage(job);
  const endPage = resolveEndPage(job);
  const { pagesPerBatch, batchCooldownMs, playerDelayMs, batchCooldownSec, playerDelaySec } =
    scrapeSettings();

  applyResumeToForm(job);
  const mid = midPageState(job);
  setStatus(
    "scrapeStatus",
    mid
      ? `Auto-resuming page ${mid.page} from player ${mid.done + 1}${mid.total ? ` of ${mid.total}` : ""}…`
      : `Auto-resuming from page ${resumePage} of ${endPage} (saved progress)…`,
    true
  );

  await executePesdbScrapeLoop({
    startPage: resumePage,
    endPage,
    pagesPerBatch: job?.pages_per_batch ?? pagesPerBatch,
    batchCooldownMs: (job?.batch_cooldown_sec ?? batchCooldownSec) * 1000,
    playerDelayMs: Number(job?.player_delay_sec ?? playerDelaySec) * 1000,
    batchCooldownSec: job?.batch_cooldown_sec ?? batchCooldownSec,
    playerDelaySec: Number(job?.player_delay_sec ?? playerDelaySec),
  });
}

function stopPesdbScrape() {
  scrapeAbort = true;
  stopLiveTimer();
  setStatus("scrapeStatus", "Stopping after current player…", true);
  setPlayerLabel("Stop requested — finishing current request…");
  saveScrapeJob({ status: "stopped" }).catch(() => {});
}

async function importCsv() {
  const file = fileInput()?.files?.[0];
  if (!file) {
    setStatus("importStatus", "Choose a PESDB scrape CSV first.", false);
    return;
  }

  setStatus("importStatus", "Parsing CSV and computing economics…", true);
  importBtn()?.setAttribute("disabled", "disabled");

  try {
    const text = await file.text();
    const { rows, skipped, dupesRemoved } = await parsePesdbCsvToStagingRows(text);
    if (!rows.length) {
      throw new Error("No valid player rows in CSV");
    }

    const imported = await uploadStagingRows(rows, "importStatus");

    const skipNote = skipped.length ? ` (${skipped.length} rows skipped)` : "";
    const dupeNote = dupesRemoved ? ` (${dupesRemoved} CSV duplicates merged)` : "";
    setStatus(
      "importStatus",
      `Staging loaded — ${imported} players${skipNote}${dupeNote}. Run preview next.`,
      true
    );
    await refreshProgressPanel(null);
  } catch (err) {
    console.error("pesdb import:", err);
    setStatus("importStatus", err.message || "Import failed.", false);
  } finally {
    importBtn()?.removeAttribute("disabled");
  }
}

async function runPreview() {
  setStatus("previewStatus", "Loading…", true);
  try {
    const filter = document.getElementById("previewFilter")?.value ?? "updates";
    const [{ data: result, error }, auditRows] = await Promise.all([
      supabase.rpc("gpdb_pesdb_sync_apply", { p_dry_run: true }),
      loadAuditRows(filter),
    ]);
    if (error) throw error;

    lastPreviewResult = result;
    lastAuditRows = auditRows || [];

    renderSummary(result);
    renderAuditTable(lastAuditRows);

    const matched = (result.unchanged ?? 0) + (result.would_update ?? 0);
    const inserted = result.would_insert_free_agents ?? 0;
    const legacy = result.would_mark_unavailable ?? 0;
    let statusMsg = `Preview ready — ${matched.toLocaleString()} staging rows match existing GPDB; ${inserted.toLocaleString()} new cards; ${legacy.toLocaleString()} legacy.`;
    const stagingRows = result.staging_rows ?? 0;
    if (matched < 1000 && stagingRows > 5000) {
      statusMsg +=
        " ⚠️ Very few matches — check Konami IDs in staging vs Players (sample a known player ID in both tables).";
    }
    setStatus("previewStatus", statusMsg, true);
  } catch (err) {
    console.error("pesdb sync preview:", err);
    setStatus(
      "previewStatus",
      err.message || "Preview failed. Run patches/gpdb_pesdb_sync.sql first.",
      false
    );
  }
}

async function runApplyPhase(phase, batchOffset = 0) {
  return supabase.rpc("gpdb_pesdb_sync_apply", {
    p_dry_run: false,
    p_phase: phase,
    p_batch_offset: batchOffset,
    p_batch_size: APPLY_BATCH_SIZE,
  });
}

async function runApplyBatchedPhase(statusId, phase, label, onBatch) {
  let offset = 0;
  let hasMore = true;
  let totalDone = 0;
  let totalExpected = null;

  while (hasMore) {
    const { data, error } = await runApplyPhase(phase, offset);
    if (error) throw error;

    const batchCount = data?.rows_this_batch ?? 0;
    totalDone += batchCount;
    if (phase === "update") totalExpected = data?.total_matched ?? totalExpected;
    if (phase === "insert") totalExpected = data?.total_new ?? totalExpected;

    const progress =
      totalExpected != null
        ? `${totalDone.toLocaleString()} / ${totalExpected.toLocaleString()}`
        : totalDone.toLocaleString();

    setStatus(statusId, `${label}… ${progress}`, true);
    if (onBatch) onBatch(data, totalDone);

    hasMore = data?.has_more === true && batchCount > 0;
    offset = data?.next_offset ?? offset + batchCount;
  }

  return { totalDone, totalExpected };
}

async function runApply() {
  const confirm = document.getElementById("confirmInput")?.value?.trim();
  if (confirm !== CONFIRM_TEXT) {
    setStatus("applyStatus", `Type ${CONFIRM_TEXT} exactly to confirm.`, false);
    return;
  }

  if (
    !window.confirm(
      "Apply PESDB sync to live Players table? Back up Players first (export_players_csv.sql)."
    )
  ) {
    return;
  }

  const applyBtn = document.getElementById("applyBtn");
  applyBtn?.setAttribute("disabled", "disabled");

  setStatus(
    "applyStatus",
    "Applying in batches (legacy → updates → new players) — keep this tab open.",
    true
  );

  try {
    const { data: legacy, error: legacyErr } = await runApplyPhase("legacy");
    if (legacyErr) throw legacyErr;

    const totals = {
      ok: true,
      dry_run: false,
      staging_rows: legacy?.staging_rows ?? 0,
      marked_unavailable: legacy?.marked_unavailable ?? 0,
      restored_from_legacy: legacy?.restored_from_legacy ?? 0,
      updated: 0,
      inserted_free_agents: 0,
    };

    setStatus(
      "applyStatus",
      `Legacy marked: ${totals.marked_unavailable.toLocaleString()} — updating matched players…`,
      true
    );

    const updateRun = await runApplyBatchedPhase(
      "applyStatus",
      "update",
      "Updating matched players"
    );
    totals.updated = updateRun.totalDone;

    setStatus("applyStatus", "Inserting new free agents…", true);
    const insertRun = await runApplyBatchedPhase(
      "applyStatus",
      "insert",
      "Inserting new free agents"
    );
    totals.inserted_free_agents = insertRun.totalDone;

    saveLastApply(totals);
    renderSummary(totals, "applied ");
    const filter = document.getElementById("previewFilter")?.value ?? "updates";
    await Promise.all([
      loadAuditRows(filter).then((rows) => {
        lastAuditRows = rows;
        renderAuditTable(rows);
      }),
      loadUnavailableList(),
    ]);
    await refreshProgressPanel(null);
    setStatus(
      "applyStatus",
      `Sync applied — ${totals.updated.toLocaleString()} updated, ${totals.inserted_free_agents.toLocaleString()} new, ${totals.marked_unavailable.toLocaleString()} legacy.`,
      true
    );
  } catch (err) {
    console.error("pesdb sync apply:", err);
    setStatus("applyStatus", err.message || "Apply failed.", false);
  } finally {
    applyBtn?.removeAttribute("disabled");
  }
}

async function restorePlayer(playerId) {
  if (!window.confirm(`Restore ${playerId} as available (clear legacy flag)?`)) return;
  try {
    const { error } = await supabase.rpc("gpdb_pesdb_restore_player", {
      p_player_id: playerId,
    });
    if (error) throw error;
    await loadUnavailableList();
    setStatus("legacyStatus", `Restored ${playerId}. Re-sync when they reappear on pesdb.net.`, true);
  } catch (err) {
    setStatus("legacyStatus", err.message || "Restore failed.", false);
  }
}

/* ============================================================
   Playstyle-only refresh (Att/Def dual styles → one GPSL value)
   Checkpointed in gpdb_pesdb_playstyle_jobs (survives crash/refresh).
   ============================================================ */

function stopPlaystyleRefresh() {
  playstyleAbort = true;
  setStatus("playstyleStatus", "Stopping after current player…", true);
}

async function fetchPlaystyleJob() {
  const { data, error } = await supabase.rpc("gpdb_pesdb_playstyle_job_get");
  if (error) throw error;
  return data;
}

async function savePlaystyleJob(patch) {
  const { data, error } = await supabase.rpc("gpdb_pesdb_playstyle_job_save", {
    p_patch: patch,
  });
  if (error) throw error;
  return data;
}

async function clearPlaystyleJob() {
  const { data, error } = await supabase.rpc("gpdb_pesdb_playstyle_job_clear");
  if (error) throw error;
  return data;
}

function playstyleForceAllSelected() {
  return !!document.getElementById("playstyleForceAll")?.checked;
}

function setPlaystyleScopeUi(forceAll) {
  const empty = document.getElementById("playstyleEmptyOnly");
  const all = document.getElementById("playstyleForceAll");
  if (empty) empty.checked = !forceAll;
  if (all) all.checked = !!forceAll;
}

async function countPlaystyleQueueUi() {
  const label = document.getElementById("playstyleQueueCountLabel");
  const forceAll = playstyleForceAllSelected();
  if (label) label.textContent = "Counting…";
  try {
    const batch = await fetchPlaystyleQueueBatch(1, forceAll, null);
    const n = Number(batch[0]?.total_count);
    if (label) {
      label.textContent = Number.isFinite(n)
        ? `${forceAll ? "All players" : "Empty/placeholder only"}: ${n.toLocaleString()} in queue`
        : "Queue empty (or RPC missing).";
    }
    return Number.isFinite(n) ? n : 0;
  } catch (err) {
    if (label) label.textContent = err.message || "Count failed";
    return null;
  }
}

function renderPlaystyleCheckpoint(job) {
  const el = document.getElementById("playstyleCheckpointLabel");
  if (!el) return;
  if (!job || job.status === "idle" || !job.last_konami_id) {
    el.textContent = "Checkpoint: none (will start from the beginning).";
    return;
  }
  const mode = job.force_all ? "ALL players" : "empty/placeholder only";
  el.textContent =
    `Checkpoint: ${job.status} · ${mode} · last ${job.last_player_name || "?"} (${job.last_konami_id})` +
    ` · processed ${(job.processed_count ?? 0).toLocaleString()}` +
    ` · updated ${(job.updated_count ?? 0).toLocaleString()}` +
    ` · skipped ${(job.skipped_count ?? 0).toLocaleString()}` +
    (job.total_count != null ? ` · remaining queue ~${Number(job.total_count).toLocaleString()}` : "");
}

async function refreshPlaystyleCheckpointLabel() {
  try {
    const job = await fetchPlaystyleJob();
    renderPlaystyleCheckpoint(job);
    if (job && job.status !== "idle" && job.status !== "done") {
      setPlaystyleScopeUi(!!job.force_all);
    }
    if (job?.player_delay_sec) {
      const delay = document.getElementById("playstylePlayerDelay");
      if (delay && !delay.dataset.userEdited) delay.value = String(job.player_delay_sec);
    }
  } catch (err) {
    const el = document.getElementById("playstyleCheckpointLabel");
    if (el) {
      el.textContent =
        "Checkpoint unavailable — re-run gpdb_pesdb_playstyle_att_def_20260820.sql";
    }
  }
}

async function fetchPlaystyleQueueBatch(limit, forceAll, afterKonamiId) {
  const { data, error } = await supabase.rpc("gpdb_pesdb_playstyle_refresh_queue", {
    p_limit: limit,
    p_force_all: !!forceAll,
    p_after_konami_id: afterKonamiId || null,
  });
  if (error) {
    throw new Error(
      error.message ||
        "Playstyle queue RPC missing — run patches/gpdb_pesdb_playstyle_att_def_20260820.sql"
    );
  }
  return Array.isArray(data) ? data : [];
}

async function applyPlaystyleRows(rows) {
  if (!rows?.length) return { updated: 0, skipped: 0 };
  const { data, error } = await supabase.rpc("gpdb_pesdb_apply_playstyles", {
    p_rows: rows,
  });
  if (error) throw error;
  return data || { updated: 0, skipped: 0 };
}

async function runPlaystyleRefresh() {
  if (playstyleRunning || scrapeRunning) {
    setStatus(
      "playstyleStatus",
      scrapeRunning
        ? "Stop the main PESDB scrape first."
        : "Playstyle refresh already running.",
      false
    );
    return;
  }

  let forceAll = playstyleForceAllSelected();
  const wantResume = !!document.getElementById("playstyleResume")?.checked;
  const delaySec = Math.max(
    1,
    Number(document.getElementById("playstylePlayerDelay")?.value) || 2
  );
  const delayMs = Math.round(delaySec * 1000);

  let afterId = null;
  let updatedTotal = 0;
  let skippedTotal = 0;
  let processed = 0;
  let totalExpected = null;
  let existingJob = null;

  try {
    existingJob = await fetchPlaystyleJob();
  } catch (_) {
    existingJob = null;
  }

  const canResume =
    wantResume &&
    existingJob &&
    existingJob.last_konami_id &&
    ["running", "stopped", "error"].includes(String(existingJob.status || ""));

  if (canResume) {
    afterId = String(existingJob.last_konami_id);
    forceAll = !!existingJob.force_all;
    updatedTotal = Number(existingJob.updated_count) || 0;
    skippedTotal = Number(existingJob.skipped_count) || 0;
    processed = Number(existingJob.processed_count) || 0;
    totalExpected = existingJob.total_count != null ? Number(existingJob.total_count) : null;
    setPlaystyleScopeUi(forceAll);
  }

  let queuePeek = totalExpected;
  if (!canResume) {
    try {
      const peek = await fetchPlaystyleQueueBatch(1, forceAll, null);
      queuePeek = Number(peek[0]?.total_count);
      if (Number.isFinite(queuePeek)) totalExpected = queuePeek;
    } catch (_) {
      /* confirm without count */
    }
  }

  const scopeLabel = forceAll
    ? "ALL live Players (~20k+)"
    : "empty / placeholder playstyles only";
  const countBit = Number.isFinite(queuePeek)
    ? `\nAbout ${Number(queuePeek).toLocaleString()} in the queue.`
    : "";

  if (
    !window.confirm(
      canResume
        ? `Resume playstyle refresh (${scopeLabel}) after ${existingJob.last_player_name || "?"} (${afterId})?\n` +
            `Already processed ${processed.toLocaleString()} · updated ${updatedTotal.toLocaleString()}.` +
            countBit
        : forceAll
          ? `Refresh Playstyle for ${scopeLabel} from PESDB?${countBit}\n\nThis can take many hours. Prefer “Only empty / placeholder” unless you need a full re-scrape.`
          : `Refresh Playstyle for ${scopeLabel} from PESDB?${countBit}\n\nPlayers who already have a real playstyle are skipped.`
    )
  ) {
    return;
  }

  if (!canResume && existingJob?.last_konami_id && wantResume === false) {
    try {
      await clearPlaystyleJob();
    } catch (_) {
      /* ignore */
    }
  }

  playstyleAbort = false;
  playstyleRunning = true;
  document.getElementById("playstyleRefreshBtn")?.setAttribute("disabled", "disabled");
  document.getElementById("playstyleStopBtn")?.removeAttribute("disabled");

  const batchSize = 40;
  let consecutivePesdbFails = 0;

  try {
    await savePlaystyleJob({
      status: "running",
      force_all: forceAll,
      player_delay_sec: delaySec,
      last_konami_id: afterId,
      last_player_name: canResume ? existingJob.last_player_name : null,
      processed_count: processed,
      updated_count: updatedTotal,
      skipped_count: skippedTotal,
      total_count: totalExpected,
      last_error: null,
      started_at: canResume ? existingJob.started_at : new Date().toISOString(),
    });

    setStatus(
      "playstyleStatus",
      canResume
        ? `Resuming after ${afterId}…`
        : forceAll
          ? "Loading ALL players for playstyle refresh…"
          : "Loading empty/placeholder playstyles only…",
      true
    );

    while (!playstyleAbort) {
      const batch = await fetchPlaystyleQueueBatch(batchSize, forceAll, afterId);
      if (!batch.length) break;

      if (totalExpected == null) {
        totalExpected = Number(batch[0]?.total_count) || null;
      }

      for (let i = 0; i < batch.length; i++) {
        if (playstyleAbort) break;
        const row = batch[i];
        const kid = String(row.konami_id || "");
        const name = row.player_name || kid;
        if (!kid) continue;

        processed += 1;
        const prog =
          totalExpected != null
            ? `${processed.toLocaleString()} done · ~${Number(batch[0]?.total_count || 0).toLocaleString()} left in queue`
            : String(processed);

        document.getElementById("playstyleProgressLabel").textContent =
          `${prog} · updated ${updatedTotal.toLocaleString()} · skipped ${skippedTotal.toLocaleString()}`;
        document.getElementById("playstylePlayerLabel").textContent =
          `Fetching ${name} (${kid})…`;

        let detail;
        try {
          detail = await withLiveProgress(
            "playstyleStatus",
            (sec) => `Playstyle refresh ${prog}: ${name}… ${sec}s`,
            () =>
              withTimeout(
                invokePesdbScrape(
                  {
                    action: "enrich_players",
                    players: [
                      {
                        konami_id: kid,
                        player_name: name,
                        position: "CF",
                        nationality: "",
                        age: 25,
                        rating: 60,
                      },
                    ],
                  },
                  1,
                  { soft: true }
                ),
                PLAYSTYLE_ENRICH_TIMEOUT_MS,
                `Timed out after ${Math.round(PLAYSTYLE_ENRICH_TIMEOUT_MS / 1000)}s`
              )
          );
        } catch (err) {
          const msg = String(err.message || err);
          console.warn("playstyle enrich skip:", name, err);
          skippedTotal += 1;
          afterId = kid;
          document.getElementById("playstylePlayerLabel").textContent =
            `⚠ ${name} → request error · left GPDB unchanged · ${msg}`;
          await savePlaystyleJob({
            status: "running",
            force_all: forceAll,
            player_delay_sec: delaySec,
            last_konami_id: kid,
            last_player_name: name,
            processed_count: processed,
            updated_count: updatedTotal,
            skipped_count: skippedTotal,
            total_count: totalExpected,
            last_error: msg.slice(0, 300),
          });
          renderPlaystyleCheckpoint(await fetchPlaystyleJob().catch(() => null));

          // Rate-limit / gateway: pause hard so we don't burn the rest of the catalog.
          if (/429|rate limit|503|timeout|Timed out/i.test(msg)) {
            consecutivePesdbFails += 1;
            const coolSec = Math.min(180, 45 * consecutivePesdbFails);
            setStatus(
              "playstyleStatus",
              `PESDB throttling/timeouts — cooling ${coolSec}s (fail streak ${consecutivePesdbFails})…`,
              true
            );
            if (!playstyleAbort) {
              await sleepWithCountdown("playstyleStatus", "PESDB cool-down:", coolSec * 1000);
            }
          } else if (!playstyleAbort) {
            await sleepWithCountdown(
              "playstyleStatus",
              "Pause before next playstyle fetch:",
              delayMs
            );
          }
          continue;
        }

        // Edge may return ok:false with rate_limited while still including a stub player.
        if (detail?.rate_limited || detail?.ok === false) {
          consecutivePesdbFails += 1;
          const coolSec = Number(detail?.retry_after_sec) || Math.min(180, 60 * consecutivePesdbFails);
          skippedTotal += 1;
          afterId = kid;
          document.getElementById("playstylePlayerLabel").textContent =
            `⚠ ${name} → PESDB rate-limited · left GPDB unchanged · cooling ${coolSec}s`;
          await savePlaystyleJob({
            status: "running",
            force_all: forceAll,
            last_konami_id: kid,
            last_player_name: name,
            processed_count: processed,
            updated_count: updatedTotal,
            skipped_count: skippedTotal,
            last_error: String(detail?.error || "rate_limited").slice(0, 300),
          });
          if (!playstyleAbort) {
            await sleepWithCountdown("playstyleStatus", "PESDB cool-down:", coolSec * 1000);
          }
          continue;
        }

        const scraped = (detail.players || [])[0];
        const style =
          scraped && Object.prototype.hasOwnProperty.call(scraped, "playing_style")
            ? String(scraped.playing_style ?? "")
            : "None";
        const attLabel = scraped?.playing_style_att || "—";
        const defLabel = scraped?.playing_style_def || "—";
        const existingRaw = String(row.playstyle ?? "").trim();
        const existingStyle =
          existingRaw && !["none", "basic", "unknown"].includes(existingRaw.toLowerCase())
            ? existingRaw
            : "";
        let resultLabel;
        if (style === "") {
          consecutivePesdbFails = 0;
          resultLabel = "no specialised style on PESDB (Att/Def Basic) · cleared on GPDB";
        } else if (style === "None") {
          consecutivePesdbFails += 1;
          const why =
            scraped?.scrape_error ||
            (scraped?.has_playstyle_table === false
              ? "PESDB HTML had no playstyle table (throttled/blocked)"
              : "could not parse Att/Def from PESDB HTML");
          resultLabel = existingStyle
            ? `${why} · left GPDB as “${existingStyle}”`
            : `${why} · no GPDB playstyle to keep`;
        } else {
          consecutivePesdbFails = 0;
          resultLabel = `set GPDB to “${style}”`;
        }
        document.getElementById("playstylePlayerLabel").textContent =
          `${style === "None" ? "⚠" : "✓"} ${name} → ${resultLabel} · PESDB Att: ${attLabel} · Def: ${defLabel}`;

        const applyResult = await applyPlaystyleRows([
          { konami_id: kid, playing_style: style },
        ]);
        updatedTotal += Number(applyResult.updated) || 0;
        skippedTotal += Number(applyResult.skipped) || 0;
        afterId = kid;

        await savePlaystyleJob({
          status: "running",
          force_all: forceAll,
          player_delay_sec: delaySec,
          last_konami_id: kid,
          last_player_name: name,
          processed_count: processed,
          updated_count: updatedTotal,
          skipped_count: skippedTotal,
          total_count: Number(batch[0]?.total_count) || totalExpected,
          last_error: style === "None" ? String(scraped?.scrape_error || "parse_miss").slice(0, 300) : null,
        });

        // After a streak of empty PESDB pages, cool down instead of racing the blocklist.
        if (style === "None" && consecutivePesdbFails >= 5 && !playstyleAbort) {
          const coolSec = Math.min(180, 30 * consecutivePesdbFails);
          setStatus(
            "playstyleStatus",
            `PESDB returning empty playstyle pages (${consecutivePesdbFails} in a row) — cooling ${coolSec}s…`,
            true
          );
          await sleepWithCountdown("playstyleStatus", "PESDB cool-down:", coolSec * 1000);
        } else if (!playstyleAbort) {
          await sleepWithCountdown(
            "playstyleStatus",
            "Pause before next playstyle fetch:",
            delayMs
          );
        }
      }

      if (playstyleAbort) break;
      if (batch.length < batchSize) break;
    }

    const finalStatus = playstyleAbort ? "stopped" : "done";
    await savePlaystyleJob({
      status: finalStatus,
      force_all: forceAll,
      last_konami_id: afterId,
      processed_count: processed,
      updated_count: updatedTotal,
      skipped_count: skippedTotal,
      total_count: totalExpected,
      last_error: null,
    });
    await refreshPlaystyleCheckpointLabel();

    setStatus(
      "playstyleStatus",
      playstyleAbort
        ? `Stopped (checkpoint saved). Updated ${updatedTotal.toLocaleString()}, skipped ${skippedTotal.toLocaleString()} (${processed.toLocaleString()} processed). Re-open page / Start again with Resume checked.`
        : `Done. Updated ${updatedTotal.toLocaleString()}, skipped ${skippedTotal.toLocaleString()} (${processed.toLocaleString()} processed).`,
      true
    );
  } catch (err) {
    console.error("playstyle refresh:", err);
    try {
      await savePlaystyleJob({
        status: "error",
        last_konami_id: afterId,
        processed_count: processed,
        updated_count: updatedTotal,
        skipped_count: skippedTotal,
        last_error: String(err.message || err).slice(0, 300),
      });
    } catch (_) {
      /* ignore */
    }
    setStatus("playstyleStatus", err.message || "Playstyle refresh failed.", false);
  } finally {
    playstyleRunning = false;
    playstyleAbort = false;
    document.getElementById("playstyleRefreshBtn")?.removeAttribute("disabled");
    document.getElementById("playstyleStopBtn")?.setAttribute("disabled", "disabled");
    await refreshPlaystyleCheckpointLabel();
  }
}

async function clearPlaystyleCheckpointUi() {
  if (!window.confirm("Clear playstyle refresh checkpoint and start from the beginning next time?")) {
    return;
  }
  try {
    await clearPlaystyleJob();
    await refreshPlaystyleCheckpointLabel();
    setStatus("playstyleStatus", "Checkpoint cleared.", true);
  } catch (err) {
    setStatus("playstyleStatus", err.message || "Could not clear checkpoint.", false);
  }
}

/** ---- One-off player check (independent of bulk playstyle refresh) ---- */
let oneOffMatches = [];
let oneOffLastCompare = null;
let oneOffBusy = false;

function oneOffSelectedFields() {
  return {
    playstyle: !!document.getElementById("oneOffFieldPlaystyle")?.checked,
    rating: !!document.getElementById("oneOffFieldRating")?.checked,
    age: !!document.getElementById("oneOffFieldAge")?.checked,
    position: !!document.getElementById("oneOffFieldPosition")?.checked,
    nation: !!document.getElementById("oneOffFieldNation")?.checked,
  };
}

function setOneOffFields(mode) {
  const map = {
    playstyle: document.getElementById("oneOffFieldPlaystyle"),
    rating: document.getElementById("oneOffFieldRating"),
    age: document.getElementById("oneOffFieldAge"),
    position: document.getElementById("oneOffFieldPosition"),
    nation: document.getElementById("oneOffFieldNation"),
  };
  if (mode === "all") {
    Object.values(map).forEach((el) => {
      if (el) el.checked = true;
    });
  } else {
    Object.entries(map).forEach(([k, el]) => {
      if (el) el.checked = k === "playstyle";
    });
  }
}

function getOneOffSelectedPlayer() {
  const sel = document.getElementById("oneOffPlayerSelect");
  const kid = sel?.value || "";
  return oneOffMatches.find((p) => String(p.Konami_ID) === kid) || null;
}

async function searchOneOffPlayers() {
  const q = String(document.getElementById("oneOffPlayerSearch")?.value || "").trim();
  const sel = document.getElementById("oneOffPlayerSelect");
  const applyBtn = document.getElementById("oneOffApplyBtn");
  oneOffLastCompare = null;
  document.getElementById("oneOffCompareWrap")?.setAttribute("hidden", "");
  if (applyBtn) applyBtn.disabled = true;

  if (q.length < 2) {
    setStatus("oneOffStatus", "Type at least 2 characters of a name.", false);
    return;
  }

  setStatus("oneOffStatus", `Searching GPDB for “${q}”…`, true);
  const { data, error } = await supabase
    .from("Players")
    .select("Konami_ID, Name, Playstyle, Rating, Age, Position, Nation, Contracted_Team")
    .ilike("Name", `%${q}%`)
    .order("Name")
    .limit(40);

  if (error) {
    setStatus("oneOffStatus", error.message || "Search failed.", false);
    return;
  }

  oneOffMatches = Array.isArray(data) ? data : [];
  if (!sel) return;

  if (!oneOffMatches.length) {
    sel.innerHTML = `<option value="">No matches</option>`;
    sel.disabled = true;
    setStatus("oneOffStatus", "No GPDB players matched that name.", false);
    return;
  }

  sel.innerHTML = oneOffMatches
    .map((p) => {
      const club = p.Contracted_Team || "FA";
      const ps = p.Playstyle || "—";
      const label = `${p.Name} · ${p.Konami_ID} · ${club} · OVR ${p.Rating ?? "?"} · ${ps}`;
      return `<option value="${escapeHtml(String(p.Konami_ID))}">${escapeHtml(label)}</option>`;
    })
    .join("");
  sel.disabled = false;
  setStatus(
    "oneOffStatus",
    `${oneOffMatches.length} match${oneOffMatches.length === 1 ? "" : "es"} — pick one and Check on PESDB.`,
    true
  );
}

function renderOneOffCompare(gpdb, pesdb, fields) {
  const body = document.getElementById("oneOffCompareBody");
  const wrap = document.getElementById("oneOffCompareWrap");
  if (!body || !wrap) return;

  const rows = [];
  const push = (key, label, gpdbVal, pesdbVal, enabled) => {
    if (!enabled) return;
    const g = gpdbVal == null || gpdbVal === "" ? "—" : String(gpdbVal);
    const p = pesdbVal == null || pesdbVal === "" ? "—" : String(pesdbVal);
    const same = g === p || (g === "—" && p === "—");
    const diffClass = same ? "tag-ok" : "tag-warn";
    rows.push(
      `<tr>
        <td>${escapeHtml(label)}</td>
        <td>${escapeHtml(g)}</td>
        <td>${escapeHtml(p)}</td>
        <td class="${diffClass}">${same ? "same" : "diff"}</td>
      </tr>`
    );
  };

  push("playstyle", "Playstyle", gpdb.Playstyle, pesdb.playing_style, fields.playstyle);
  if (fields.playstyle) {
    rows.push(
      `<tr>
        <td>PESDB Att / Def</td>
        <td>—</td>
        <td>${escapeHtml(pesdb.playing_style_att || "—")} / ${escapeHtml(pesdb.playing_style_def || "—")}</td>
        <td></td>
      </tr>`
    );
  }
  push("rating", "Rating", gpdb.Rating, pesdb.max_level_rating, fields.rating);
  push("age", "Age", gpdb.Age, pesdb.age, fields.age);
  push("position", "Position", gpdb.Position, pesdb.position, fields.position);
  push("nation", "Nation", gpdb.Nation, pesdb.nationality, fields.nation);

  body.innerHTML =
    rows.join("") ||
    `<tr><td colspan="4">Tick at least one field above.</td></tr>`;
  wrap.hidden = false;
}

async function checkOneOffPlayer() {
  if (oneOffBusy) {
    setStatus("oneOffStatus", "One-off check already running.", false);
    return;
  }
  const player = getOneOffSelectedPlayer();
  if (!player) {
    setStatus("oneOffStatus", "Find and select a GPDB player first.", false);
    return;
  }
  const fields = oneOffSelectedFields();
  if (!Object.values(fields).some(Boolean)) {
    setStatus("oneOffStatus", "Tick at least one field to compare.", false);
    return;
  }

  oneOffBusy = true;
  document.getElementById("oneOffCheckBtn")?.setAttribute("disabled", "disabled");
  document.getElementById("oneOffApplyBtn").disabled = true;
  setStatus(
    "oneOffStatus",
    `Fetching PESDB for ${player.Name} (${player.Konami_ID})…` +
      (playstyleRunning ? " (bulk refresh still running — this won't stop it)" : ""),
    true
  );

  try {
    const detail = await withTimeout(
      invokePesdbScrape(
        {
          action: "enrich_players",
          players: [
            {
              konami_id: String(player.Konami_ID),
              player_name: player.Name || "",
              position: player.Position || "CF",
              nationality: player.Nation || "",
              age: Number(player.Age) || 25,
              rating: Number(player.Rating) || 60,
            },
          ],
        },
        1,
        {
          soft: true,
          statusId: "oneOffStatus",
          ignorePlaystyleAbort: true,
        }
      ),
      PLAYSTYLE_ENRICH_TIMEOUT_MS,
      `Timed out after ${Math.round(PLAYSTYLE_ENRICH_TIMEOUT_MS / 1000)}s`
    );

    if (detail?.rate_limited || detail?.ok === false) {
      throw new Error(detail?.error || "PESDB rate-limited");
    }

    const scraped = (detail.players || [])[0];
    if (!scraped) throw new Error("No PESDB payload returned");

    oneOffLastCompare = { gpdb: player, pesdb: scraped, fields };
    renderOneOffCompare(player, scraped, fields);

    const style = scraped.playing_style;
    const hint =
      style === "None"
        ? scraped.scrape_error || "Could not parse playstyle from PESDB"
        : style === ""
          ? "PESDB Att/Def are Basic (no specialised style)"
          : `PESDB playstyle “${style}”`;

    setStatus("oneOffStatus", `Checked ${player.Name}. ${hint}`, true);
    document.getElementById("oneOffApplyBtn").disabled = false;
  } catch (err) {
    oneOffLastCompare = null;
    setStatus("oneOffStatus", err.message || "PESDB check failed.", false);
  } finally {
    oneOffBusy = false;
    document.getElementById("oneOffCheckBtn")?.removeAttribute("disabled");
  }
}

async function applyOneOffPlayer() {
  if (!oneOffLastCompare) {
    setStatus("oneOffStatus", "Run Check on PESDB first.", false);
    return;
  }
  const fields = oneOffSelectedFields();
  if (!Object.values(fields).some(Boolean)) {
    setStatus("oneOffStatus", "Tick at least one field to apply.", false);
    return;
  }

  const { gpdb, pesdb } = oneOffLastCompare;
  const kid = String(gpdb.Konami_ID);
  const row = { konami_id: kid };

  if (fields.playstyle && Object.prototype.hasOwnProperty.call(pesdb, "playing_style")) {
    row.playing_style = String(pesdb.playing_style ?? "");
  }
  if (fields.rating && pesdb.max_level_rating != null) {
    row.rating = String(pesdb.max_level_rating);
  }
  if (fields.age && pesdb.age != null) {
    row.age = String(pesdb.age);
  }
  if (fields.position && pesdb.position) {
    row.position = String(pesdb.position);
  }
  if (fields.nation && pesdb.nationality) {
    row.nation = String(pesdb.nationality);
  }

  const keys = Object.keys(row).filter((k) => k !== "konami_id");
  if (!keys.length) {
    setStatus("oneOffStatus", "Nothing applyable from the last PESDB result for the ticked fields.", false);
    return;
  }

  if (
    !window.confirm(
      `Apply to ${gpdb.Name} (${kid})?\nFields: ${keys.join(", ")}\n\nBulk playstyle refresh is not affected.`
    )
  ) {
    return;
  }

  setStatus("oneOffStatus", "Applying…", true);
  try {
    const beforePs = String(gpdb.Playstyle ?? "").trim();
    let data;
    let error;
    ({ data, error } = await supabase.rpc("gpdb_pesdb_apply_player_fields", {
      p_rows: [row],
    }));
    if (error && /function|does not exist|404/i.test(error.message || "")) {
      // Fallback: playstyle-only via existing RPC
      if (!fields.playstyle || keys.some((k) => k !== "playing_style")) {
        throw new Error(
          "Run SQL patch gpdb_pesdb_one_off_player_20260822.sql for multi-field apply (playstyle-only fallback available if only Playstyle is ticked)."
        );
      }
      ({ data, error } = await supabase.rpc("gpdb_pesdb_apply_playstyles", {
        p_rows: [{ konami_id: kid, playing_style: row.playing_style }],
      }));
    }
    if (error) throw error;

    // Refresh GPDB snapshot in the match list
    const { data: fresh } = await supabase
      .from("Players")
      .select("Konami_ID, Name, Playstyle, Rating, Age, Position, Nation, Contracted_Team")
      .eq("Konami_ID", kid)
      .maybeSingle();
    if (fresh) {
      const idx = oneOffMatches.findIndex((p) => String(p.Konami_ID) === kid);
      if (idx >= 0) oneOffMatches[idx] = fresh;
      if (oneOffLastCompare) oneOffLastCompare.gpdb = fresh;
      renderOneOffCompare(fresh, pesdb, fields);
    }

    const rpcUpdated = Number(data?.updated) || 0;
    const afterPs = String(fresh?.Playstyle ?? "").trim();
    const playstyleChanged = beforePs !== afterPs;
    const looksApplied =
      rpcUpdated > 0 ||
      playstyleChanged ||
      (fields.playstyle &&
        afterPs &&
        afterPs.toLowerCase() === String(pesdb.playing_style || "").trim().toLowerCase());

    setStatus(
      "oneOffStatus",
      looksApplied
        ? `Applied to GPDB` +
            (rpcUpdated > 0 ? ` (${rpcUpdated} row)` : "") +
            (playstyleChanged
              ? ` · Playstyle “${beforePs || "—"}” → “${afterPs || "—"}”`
              : afterPs
                ? ` · Playstyle is now “${afterPs}”`
                : "") +
            `.`
        : `No change needed (already matched PESDB, or scrape miss skipped).`,
      true
    );
  } catch (err) {
    setStatus("oneOffStatus", err.message || "Apply failed.", false);
  }
}

let addMissingBusy = false;
let addMissingStagingRow = null;

function formatMoneyPlain(n) {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  return "₿" + Math.round(Number(n)).toLocaleString("en-GB");
}

function renderAddMissingPreview(row, meta = {}) {
  const body = document.getElementById("addMissingPreviewBody");
  const wrap = document.getElementById("addMissingPreviewWrap");
  if (!body || !wrap) return;
  const lines = [
    ["Konami ID", row.konami_id],
    ["Name", row.player_name],
    ["Position", row.position],
    ["Nation", row.nationality],
    ["Age", row.age],
    ["Rating / Potential", `${row.rating} / ${row.max_level_rating}`],
    ["Playstyle", row.playing_style],
    ["Height", row.height_cm ?? "—"],
    ["Foot", row.stronger_foot ?? "—"],
    ["Market value", formatMoneyPlain(row.market_value)],
    ["Max reserve", formatMoneyPlain(row.maximum_reserve_price)],
    ["PESDB URL", meta.detail_url || "—"],
    ["In GPDB already?", meta.inGpdb ? "YES — will not insert" : "No — can add"],
  ];
  body.innerHTML = lines
    .map(
      ([k, v]) =>
        `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v == null ? "—" : String(v))}</td></tr>`
    )
    .join("");
  wrap.hidden = false;
}

async function lookupMissingPesdbPlayer() {
  if (addMissingBusy) {
    setStatus("addMissingStatus", "Lookup already running.", false);
    return;
  }
  const kid = String(document.getElementById("addMissingKonamiId")?.value || "").trim();
  const insertBtn = document.getElementById("addMissingInsertBtn");
  addMissingStagingRow = null;
  if (insertBtn) insertBtn.disabled = true;
  document.getElementById("addMissingPreviewWrap")?.setAttribute("hidden", "");

  if (!/^\d+$/.test(kid)) {
    setStatus("addMissingStatus", "Enter a numeric Konami ID.", false);
    return;
  }

  addMissingBusy = true;
  try {
    setStatus("addMissingStatus", `Checking GPDB for ${kid}…`, true);
    const { data: existing, error: exErr } = await supabase
      .from("Players")
      .select("Konami_ID, Name, Contracted_Team, Rating")
      .eq("Konami_ID", kid)
      .maybeSingle();
    if (exErr) throw new Error(exErr.message);

    if (existing) {
      setStatus(
        "addMissingStatus",
        `Already in GPDB: ${existing.Name} · ${existing.Contracted_Team || "FA"} · OVR ${existing.Rating ?? "?"}. Use One-off player check to refresh fields.`,
        false
      );
      renderAddMissingPreview(
        {
          konami_id: kid,
          player_name: existing.Name,
          position: "—",
          nationality: "—",
          age: "—",
          rating: existing.Rating,
          max_level_rating: existing.Rating,
          playing_style: "—",
          market_value: null,
          maximum_reserve_price: null,
        },
        { inGpdb: true }
      );
      return;
    }

    setStatus("addMissingStatus", `Scraping PESDB for ${kid}…`, true);
    const { data, error } = await withLiveProgress(
      "addMissingStatus",
      (sec) => `Scraping PESDB for ${kid}… ${sec}s`,
      () =>
        supabase.functions.invoke(SCRAPE_FUNCTION, {
          body: {
            action: "enrich_players",
            pace: SCRAPE_PACE,
            players: [{ konami_id: kid, player_name: "", position: "CF", nationality: "", age: 25, rating: 60 }],
          },
        })
    );

    if (error) throw new Error(error.message || "PESDB scrape failed");
    if (data?.ok === false && data?.error) throw new Error(data.error);

    const scraped = Array.isArray(data?.players) ? data.players[0] : null;
    if (!scraped) throw new Error("No PESDB row returned — check Konami ID / redeploy scrape function.");
    if (scraped.scrape_error) {
      throw new Error(`PESDB scrape issue: ${scraped.scrape_error}`);
    }
    if (!scraped.player_name) {
      throw new Error("PESDB returned no player name — redeploy gpdb-pesdb-scrape (name parse) or try again.");
    }

    const [staging] = await enrichRowsWithEconomics([
      {
        konami_id: kid,
        player_name: scraped.player_name,
        position: scraped.position || "CF",
        nationality: scraped.nationality || "",
        age: scraped.age ?? 25,
        rating: scraped.max_level_rating ?? scraped.rating ?? 60,
        max_level_rating: scraped.max_level_rating ?? scraped.rating ?? 60,
        playing_style: scraped.playing_style || "None",
        height_cm: scraped.height_cm,
        stronger_foot: scraped.stronger_foot,
        weak_foot_usage: scraped.weak_foot_usage,
        weak_foot_accuracy: scraped.weak_foot_accuracy,
      },
    ]);

    addMissingStagingRow = staging;
    renderAddMissingPreview(staging, {
      inGpdb: false,
      detail_url: scraped.detail_url || `https://pesdb.net/efootball/?id=${kid}&mode=max_level`,
    });
    if (insertBtn) insertBtn.disabled = false;
    setStatus(
      "addMissingStatus",
      `PESDB match: ${staging.player_name} · ${staging.position} · OVR ${staging.rating} · ${formatMoneyPlain(staging.market_value)}. Review then Add.`,
      true
    );
  } catch (err) {
    setStatus("addMissingStatus", err.message || "Lookup failed.", false);
  } finally {
    addMissingBusy = false;
  }
}

async function insertMissingPesdbPlayer() {
  if (addMissingBusy) return;
  if (!addMissingStagingRow) {
    setStatus("addMissingStatus", "Lookup on PESDB first.", false);
    return;
  }

  const row = addMissingStagingRow;
  if (
    !confirm(
      `Add ${row.player_name} (${row.konami_id}) to GPDB as a free agent?\n\n` +
        `${row.position} · OVR ${row.rating} · ${row.playing_style}\n` +
        `MV ${formatMoneyPlain(row.market_value)}`
    )
  ) {
    return;
  }

  addMissingBusy = true;
  const insertBtn = document.getElementById("addMissingInsertBtn");
  if (insertBtn) insertBtn.disabled = true;
  try {
    setStatus("addMissingStatus", `Inserting ${row.player_name}…`, true);
    const { data, error } = await supabase.rpc("gpdb_pesdb_insert_one_free_agent", {
      p_row: row,
    });
    if (error) {
      const msg = error.message || "Insert failed";
      if (/gpdb_pesdb_insert_one_free_agent/i.test(msg) || /Could not find/i.test(msg)) {
        throw new Error("Run SQL patch gpdb_pesdb_insert_one_free_agent_20260926.sql first.");
      }
      throw new Error(msg);
    }
    addMissingStagingRow = null;
    setStatus(
      "addMissingStatus",
      `✅ Added ${data?.name || row.player_name} (${data?.konami_id || row.konami_id}) as free agent · MV ${formatMoneyPlain(data?.market_value ?? row.market_value)}.`,
      true
    );
  } catch (err) {
    if (insertBtn) insertBtn.disabled = false;
    setStatus("addMissingStatus", err.message || "Insert failed.", false);
  } finally {
    addMissingBusy = false;
  }
}

function formatMemberReqWhen(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-GB", {
      timeZone: "Europe/London",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

async function refreshMemberAddRequests() {
  const body = document.getElementById("memberAddReqBody");
  const filter = document.getElementById("memberAddReqFilter")?.value || "pending";
  if (!body) return;
  body.innerHTML = `<tr><td colspan="5" style="color:#888;">Loading…</td></tr>`;
  try {
    const { data, error } = await supabase.rpc("admin_gpdb_player_add_list", {
      p_status: filter,
    });
    if (error) {
      const msg = error.message || "Load failed";
      if (/admin_gpdb_player_add_list|Could not find/i.test(msg)) {
        throw new Error("Run SQL patch gpdb_player_add_request_20260926.sql first.");
      }
      throw new Error(msg);
    }
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="5" style="color:#888;">No ${escapeHtml(filter)} requests.</td></tr>`;
      setStatus("memberAddReqStatus", `0 ${filter} requests.`, true);
      return;
    }
    body.innerHTML = rows
      .map((r) => {
        const prev = r.preview || {};
        const detail = [
          prev.position || "",
          prev.nationality || "",
          prev.rating != null ? `OVR ${prev.rating}` : "",
          prev.playing_style || "",
        ]
          .filter(Boolean)
          .join(" · ");
        const actions =
          r.status === "pending"
            ? `<button type="button" class="button member-add-approve" data-id="${escapeHtml(
                String(r.id)
              )}" style="background:#446633;font-size:11px;padding:4px 8px;">Approve</button>
               <button type="button" class="button member-add-reject" data-id="${escapeHtml(
                 String(r.id)
               )}" style="background:#663333;font-size:11px;padding:4px 8px;">Reject</button>`
            : escapeHtml(r.admin_note || "—");
        return `<tr>
          <td>${escapeHtml(formatMemberReqWhen(r.created_at))}</td>
          <td>
            <b>${escapeHtml(r.player_name || "—")}</b>${
              prev.legacy_restore
                ? ' <span style="font-size:10px;padding:1px 6px;border:1px solid #a80;border-radius:3px;color:#fc6;">Legacy unlock</span>'
                : ""
            }
            <div style="font-size:11px;color:#888;">
              <a href="${escapeHtml(r.pesdb_url || "#")}" target="_blank" rel="noopener">${escapeHtml(
                r.konami_id
              )}</a>
              ${detail ? ` · ${escapeHtml(detail)}` : ""}
            </div>
          </td>
          <td>${escapeHtml(r.requester_tag || "—")}<div style="font-size:11px;color:#888;">${escapeHtml(
            r.requester_email || ""
          )}</div></td>
          <td>${escapeHtml(r.status)}</td>
          <td style="white-space:nowrap;">${actions}</td>
        </tr>`;
      })
      .join("");
    setStatus("memberAddReqStatus", `${rows.length} ${filter} request(s).`, true);

    body.querySelectorAll(".member-add-approve").forEach((btn) => {
      btn.addEventListener("click", () =>
        approveMemberAddRequest(Number(btn.dataset.id)).catch((err) =>
          setStatus("memberAddReqStatus", err.message, false)
        )
      );
    });
    body.querySelectorAll(".member-add-reject").forEach((btn) => {
      btn.addEventListener("click", () =>
        rejectMemberAddRequest(Number(btn.dataset.id)).catch((err) =>
          setStatus("memberAddReqStatus", err.message, false)
        )
      );
    });
  } catch (err) {
    body.innerHTML = `<tr><td colspan="5" style="color:#f88;">${escapeHtml(
      err.message || "Failed"
    )}</td></tr>`;
    setStatus("memberAddReqStatus", err.message || "Failed.", false);
  }
}

async function approveMemberAddRequest(id) {
  if (!id) return;
  if (
    !confirm(
      `Approve request #${id}? New players are added as free agents; legacy cards back on PESDB are unlocked.`
    )
  ) {
    return;
  }
  setStatus("memberAddReqStatus", `Approving #${id}…`, true);

  // Load list row preview from last refresh via RPC again for safety
  const { data: listData, error: listErr } = await supabase.rpc("admin_gpdb_player_add_list", {
    p_status: "pending",
  });
  if (listErr) throw new Error(listErr.message);
  const req = (Array.isArray(listData?.rows) ? listData.rows : []).find(
    (r) => Number(r.id) === Number(id)
  );
  if (!req) throw new Error("Pending request not found (may already be reviewed).");

  const kid = String(req.konami_id || "").trim();
  let staging = req.preview || {};

  // Fresh PESDB scrape + economics when possible
  try {
    setStatus("memberAddReqStatus", `Re-checking PESDB for ${kid}…`, true);
    const { data: scrape, error: scrapeErr } = await supabase.functions.invoke(SCRAPE_FUNCTION, {
      body: {
        action: "enrich_players",
        pace: SCRAPE_PACE,
        players: [
          {
            konami_id: kid,
            player_name: staging.player_name || "",
            position: staging.position || "CF",
            nationality: staging.nationality || "",
            age: staging.age ?? 25,
            rating: staging.rating ?? 60,
          },
        ],
      },
    });
    if (!scrapeErr && scrape?.ok !== false) {
      const scraped = Array.isArray(scrape?.players) ? scrape.players[0] : null;
      if (scraped?.player_name && !scraped.scrape_error) {
        const [enriched] = await enrichRowsWithEconomics([
          {
            konami_id: kid,
            player_name: scraped.player_name,
            position: scraped.position || "CF",
            nationality: scraped.nationality || "",
            age: scraped.age ?? 25,
            rating: scraped.max_level_rating ?? scraped.rating ?? 60,
            max_level_rating: scraped.max_level_rating ?? scraped.rating ?? 60,
            playing_style: scraped.playing_style || "None",
            height_cm: scraped.height_cm,
            stronger_foot: scraped.stronger_foot,
            weak_foot_usage: scraped.weak_foot_usage,
            weak_foot_accuracy: scraped.weak_foot_accuracy,
          },
        ]);
        staging = enriched;
      }
    }
  } catch {
    // Fall back to member snapshot + economics
    const [enriched] = await enrichRowsWithEconomics([
      {
        konami_id: kid,
        player_name: staging.player_name || req.player_name,
        position: staging.position || "CF",
        nationality: staging.nationality || "",
        age: staging.age ?? 25,
        rating: staging.rating ?? staging.max_level_rating ?? 60,
        max_level_rating: staging.max_level_rating ?? staging.rating ?? 60,
        playing_style: staging.playing_style || "None",
        height_cm: staging.height_cm,
        stronger_foot: staging.stronger_foot,
        weak_foot_usage: staging.weak_foot_usage,
        weak_foot_accuracy: staging.weak_foot_accuracy,
      },
    ]);
    staging = enriched;
  }

  const { data, error } = await supabase.rpc("admin_gpdb_player_add_approve", {
    p_id: id,
    p_row: staging,
    p_note: null,
  });
  if (error) throw new Error(error.message || "Approve failed");

  setStatus(
    "memberAddReqStatus",
    data?.legacy_restored
      ? `✅ #${id} approved — legacy card ${req.player_name} unlocked.`
      : data?.already_in_gpdb
      ? `✅ #${id} closed — already in GPDB.`
      : `✅ Approved #${id} — added ${data?.inserted?.name || req.player_name} as free agent.`,
    true
  );
  await refreshMemberAddRequests();
}

async function rejectMemberAddRequest(id) {
  if (!id) return;
  const note = prompt("Reject reason (optional):", "");
  if (note === null) return;
  setStatus("memberAddReqStatus", `Rejecting #${id}…`, true);
  const { error } = await supabase.rpc("admin_gpdb_player_add_reject", {
    p_id: id,
    p_note: note || null,
  });
  if (error) throw new Error(error.message || "Reject failed");
  setStatus("memberAddReqStatus", `Rejected request #${id}.`, true);
  await refreshMemberAddRequests();
}

document.addEventListener("DOMContentLoaded", async () => {
  await initAdminPage();
  applyResumeFromStorage();
  await refreshProgressPanel(null);
  await refreshPlaystyleCheckpointLabel();
  refreshCardCacheResumeLabel();

  document.getElementById("scrapeEndPage")?.addEventListener("input", (e) => {
    e.target.dataset.userEdited = "1";
  });

  document.getElementById("refreshProgressBtn")?.addEventListener("click", () => refreshProgressPanel("progressStatus"));
  document.getElementById("markCompleteBtn")?.addEventListener("click", () =>
    markScrapeComplete().catch((err) => setStatus("progressStatus", err.message, false))
  );
  document.getElementById("clearStagingBtn")?.addEventListener("click", () =>
    clearStagingAndProgress().catch((err) => setStatus("progressStatus", err.message, false))
  );

  document.getElementById("importBtn")?.addEventListener("click", importCsv);
  document.getElementById("detectPagesBtn")?.addEventListener("click", detectPesdbPages);
  document.getElementById("scrapeBtn")?.addEventListener("click", runPesdbScrape);
  document.getElementById("scrapeStopBtn")?.addEventListener("click", stopPesdbScrape);
  document.getElementById("cardCacheWarmBtn")?.addEventListener("click", warmPlayerCardCache);
  document.getElementById("cardCacheStopBtn")?.addEventListener("click", stopPlayerCardCache);
  document.getElementById("cardCacheResetBtn")?.addEventListener("click", resetPlayerCardCacheProgress);
  document.getElementById("playstyleRefreshBtn")?.addEventListener("click", runPlaystyleRefresh);
  document.getElementById("playstyleStopBtn")?.addEventListener("click", stopPlaystyleRefresh);
  document.getElementById("playstyleClearCheckpointBtn")?.addEventListener("click", clearPlaystyleCheckpointUi);
  document.getElementById("playstyleQueueCountBtn")?.addEventListener("click", countPlaystyleQueueUi);
  document.getElementById("playstyleEmptyOnly")?.addEventListener("change", countPlaystyleQueueUi);
  document.getElementById("playstyleForceAll")?.addEventListener("change", countPlaystyleQueueUi);
  document.getElementById("oneOffSearchBtn")?.addEventListener("click", searchOneOffPlayers);
  document.getElementById("oneOffPlayerSearch")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      searchOneOffPlayers();
    }
  });
  document.getElementById("oneOffCheckBtn")?.addEventListener("click", checkOneOffPlayer);
  document.getElementById("oneOffApplyBtn")?.addEventListener("click", applyOneOffPlayer);
  document.getElementById("oneOffFieldsAllBtn")?.addEventListener("click", () => setOneOffFields("all"));
  document.getElementById("oneOffFieldsPlaystyleOnlyBtn")?.addEventListener("click", () =>
    setOneOffFields("playstyle")
  );
  document.getElementById("addMissingLookupBtn")?.addEventListener("click", lookupMissingPesdbPlayer);
  document.getElementById("addMissingInsertBtn")?.addEventListener("click", insertMissingPesdbPlayer);
  document.getElementById("addMissingKonamiId")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      lookupMissingPesdbPlayer();
    }
  });
  document.getElementById("memberAddReqRefreshBtn")?.addEventListener("click", () =>
    refreshMemberAddRequests().catch((err) =>
      setStatus("memberAddReqStatus", err.message, false)
    )
  );
  document.getElementById("memberAddReqFilter")?.addEventListener("change", () =>
    refreshMemberAddRequests().catch((err) =>
      setStatus("memberAddReqStatus", err.message, false)
    )
  );
  refreshMemberAddRequests().catch(() => {});
  document.getElementById("playstylePlayerDelay")?.addEventListener("input", (e) => {
    e.target.dataset.userEdited = "1";
  });
  document.getElementById("previewBtn")?.addEventListener("click", runPreview);
  document.getElementById("previewFilter")?.addEventListener("change", async () => {
    const filter = document.getElementById("previewFilter")?.value ?? "updates";
    try {
      lastAuditRows = await loadAuditRows(filter);
      renderAuditTable(lastAuditRows);
    } catch (err) {
      setStatus("previewStatus", err.message || "Could not load preview filter.", false);
    }
  });
  document.getElementById("applyBtn")?.addEventListener("click", runApply);
  document.getElementById("refreshLegacyBtn")?.addEventListener("click", loadUnavailableList);

  document.getElementById("legacyBody")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".restore-btn");
    if (!btn) return;
    restorePlayer(btn.dataset.id);
  });

  document.getElementById("refreshLegacyClubsBtn")?.addEventListener("click", loadLegacyClubsReport);
  document.getElementById("markLegacyLookupBtn")?.addEventListener("click", lookupMarkLegacy);
  document.getElementById("markLegacyId")?.addEventListener("input", () => {
    markLegacyPreview = null;
    setMarkLegacyButtons(false);
  });
  document.getElementById("markLegacyBtn")?.addEventListener("click", () => runMarkLegacy(false));
  document.getElementById("markLegacyRefundBtn")?.addEventListener("click", () => runMarkLegacy(true));
  document.getElementById("legacyClubsBody")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".legacy-admin-refund-btn");
    if (btn) adminRefundLegacyCard(btn);
  });

  loadUnavailableList().catch(() => {});
  loadLegacyClubsReport().catch(() => {});
  void maybeAutoResumeScrape();
});
