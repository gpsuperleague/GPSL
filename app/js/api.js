/** Thin RPC helpers for the app — same Supabase backend as the website. */
import { supabase } from "./supabase.js";

export async function loadMe() {
  const [{ data: reg, error: regErr }, { data: sessionData }] = await Promise.all([
    supabase.rpc("owner_registry_get_self"),
    supabase.auth.getSession(),
  ]);
  if (regErr) throw regErr;
  const userId = sessionData?.session?.user?.id || null;

  let club_short_name = reg?.club_short_name || null;
  if (!club_short_name && userId) {
    const { data: clubs } = await supabase
      .from("Clubs")
      .select("ShortName")
      .eq("owner_id", userId)
      .eq("is_archived", false)
      .order("ShortName")
      .limit(1);
    club_short_name = clubs?.[0]?.ShortName || null;
  }

  return {
    ...(reg || {}),
    user_id: userId,
    club_short_name,
    display_tag: reg?.owner_tag || reg?.display_tag || null,
  };
}

/** Qualifying pipeline for members without a club (same RPC as the site). */
export async function loadQualifyingState() {
  const { data, error } = await supabase.rpc("owner_qualifying_state");
  if (error) throw error;
  return data || null;
}

function buildInboxOrFilter(ownerId, club) {
  const parts = [];
  if (ownerId) parts.push(`owner_id.eq.${ownerId}`);
  if (club) parts.push(`recipient_club_short_name.eq.${club}`);
  return parts.length ? parts.join(",") : null;
}

export async function loadInbox({ limit = 80, archived = false } = {}) {
  const me = await loadMe();
  const ownerId = me?.user_id || null;
  const club = me?.club_short_name || null;
  const orFilter = buildInboxOrFilter(ownerId, club);
  if (!orFilter) return { me, items: [] };

  let query = supabase
    .from("competition_inbox")
    .select(
      "id, title, body, message_type, created_at, read_at, archived_at, is_favourite, action_href, from_owner_id, owner_id, recipient_club_short_name, fixture_id, submission_id"
    )
    .or(orFilter)
    .order("created_at", { ascending: false })
    .limit(Math.max(limit * 2, 100));
  query = archived ? query.not("archived_at", "is", null) : query.is("archived_at", null);
  const { data, error } = await query;

  if (error) throw error;

  const items = (data || [])
    .filter((m) => {
      const mine =
        (ownerId && String(m.owner_id) === String(ownerId)) ||
        (club && String(m.recipient_club_short_name || "") === String(club));
      const isArchived = !(m.archived_at == null || m.archived_at === "");
      return mine && (archived ? isArchived : !isArchived);
    })
    .slice(0, limit);

  return { me, items };
}

export async function markInboxRead(ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
  for (const id of list) {
    const { error } = await supabase.rpc("competition_inbox_mark_read", {
      p_inbox_id: id,
    });
    if (error) throw error;
  }
}

export async function markInboxAllRead() {
  const { data, error } = await supabase.rpc("competition_inbox_mark_all_read");
  if (error) throw error;
  return data;
}

export async function archiveInbox(ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
  const { data, error } = await supabase.rpc("competition_inbox_archive_messages", {
    p_inbox_ids: list,
  });
  if (error) throw error;
  return data;
}

export async function toggleInboxFavourite(id) {
  const { data, error } = await supabase.rpc("competition_inbox_toggle_favourite", {
    p_inbox_id: id,
  });
  if (error) throw error;
  return data === true;
}

export async function restoreInbox(ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Boolean);
  const { data, error } = await supabase.rpc("competition_inbox_restore_messages", {
    p_inbox_ids: list,
  });
  if (error) throw error;
  return data;
}

export async function sendOwnerDm(toOwnerId, body) {
  const text = String(body || "").trim();
  if (!toOwnerId) throw new Error("Pick an owner first.");
  if (!text) throw new Error("Write a message first.");
  const { data, error } = await supabase.rpc("owner_inbox_dm_send", {
    p_to_owner_id: toOwnerId,
    p_body: text,
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "Send failed");
  return data;
}

export async function loadChatPage({ room = "league", page = 1, pageSize = 40 } = {}) {
  const { data, error } = await supabase.rpc("gpsl_chat_page", {
    p_page: page,
    p_page_size: pageSize,
    p_room: room,
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "chat_failed");
  return data;
}

export async function sendChat({ body, room = "league" } = {}) {
  const text = String(body || "").trim();
  if (!text) throw new Error("empty");
  const { data, error } = await supabase.rpc("gpsl_chat_post", {
    p_body: text,
    p_gif_url: null,
    p_room: room,
  });
  if (error) throw error;
  if (!data?.ok) {
    const reasons = {
      muted: "You are muted.",
      empty: "Write something first.",
      too_long: "That message is too long.",
      rate: "Slow down — wait a few seconds.",
      rate_burst: "Too many messages — wait a few minutes.",
      auth: "Sign in again.",
    };
    throw new Error(reasons[data?.reason] || data?.reason || "Could not send.");
  }
  return data;
}

/** Club Wire cutoffs — preferred over owner_calendar_deadlines (live 400). */
export async function loadWireCutoffs() {
  const { data, error } = await supabase.rpc("club_wire_cutoffs");
  if (error) {
    console.warn("club_wire_cutoffs", error);
    return [];
  }
  return Array.isArray(data?.cutoffs) ? data.cutoffs : [];
}

export async function loadClubWire() {
  const [listRes, cutRes] = await Promise.all([
    supabase.rpc("club_wire_list", { p_limit: 20 }),
    supabase.rpc("club_wire_cutoffs"),
  ]);
  if (listRes.error) console.warn("club_wire_list", listRes.error);
  if (cutRes.error) console.warn("club_wire_cutoffs", cutRes.error);
  return {
    count: Number(listRes.data?.count) || 0,
    items: Array.isArray(listRes.data?.items) ? listRes.data.items : [],
    cutoffs: Array.isArray(cutRes.data?.cutoffs) ? cutRes.data.cutoffs : [],
    club: cutRes.data?.club_short_name || listRes.data?.club_short_name || null,
  };
}

export async function dismissClubWire(id = null) {
  const { error } = await supabase.rpc("club_wire_dismiss", { p_id: id ?? null });
  if (error) throw error;
}

/** @deprecated Prefer loadWireCutoffs — owner_calendar_deadlines returns 400 live. */
export async function loadCalendarDeadlines() {
  return loadWireCutoffs();
}

export async function loadMyFixtures({ limit = 80 } = {}) {
  const { data, error } = await supabase.rpc("club_fixtures_my_club");
  if (!error && data) {
    const rows = Array.isArray(data) ? data : data.fixtures || data.items || [];
    return rows.slice(0, limit);
  }
  console.warn("club_fixtures_my_club", error);
  return [];
}

export async function loadMentionCount() {
  const { data, error } = await supabase.rpc("gpsl_chat_mention_unread_count");
  if (error || !data?.ok) return 0;
  return Number(data.count) || 0;
}

const POS_ORDER = {
  GK: 0,
  CB: 1,
  LB: 2,
  RB: 3,
  DMF: 4,
  CMF: 5,
  AMF: 6,
  LMF: 7,
  RMF: 8,
  LWF: 9,
  RWF: 10,
  SS: 11,
  CF: 12,
};

const SQUAD_PLAYER_COLS_BASE =
  "Konami_ID, Name, Position, Rating, Age, Nation, market_value, Playstyle, Contracted_Team, Season_Signed, contract_seasons_remaining, contract_wage, contract_end_window, contract_join_second_half";
const SQUAD_PLAYER_COLS =
  `${SQUAD_PLAYER_COLS_BASE}, Maximum_Reserve_Price, pesdb_unavailable`;

export async function loadClubSquadPlayers(clubShort) {
  if (!clubShort) return [];
  let { data, error } = await supabase
    .from("Players")
    .select(SQUAD_PLAYER_COLS)
    .eq("Contracted_Team", clubShort);
  if (error && /Maximum_Reserve_Price|pesdb_unavailable/i.test(error.message || "")) {
    ({ data, error } = await supabase
      .from("Players")
      .select(SQUAD_PLAYER_COLS_BASE)
      .eq("Contracted_Team", clubShort));
  }
  if (error && /contract_|Playstyle|market_value|Season_Signed/i.test(error.message || "")) {
    ({ data, error } = await supabase
      .from("Players")
      .select("Konami_ID, Name, Position, Rating, Age, Nation, Contracted_Team")
      .eq("Contracted_Team", clubShort));
  }
  if (error) throw error;
  return (data || []).slice().sort((a, b) => {
    const pa = POS_ORDER[String(a.Position || "").toUpperCase()] ?? 50;
    const pb = POS_ORDER[String(b.Position || "").toUpperCase()] ?? 50;
    if (pa !== pb) return pa - pb;
    return Number(b.Rating || 0) - Number(a.Rating || 0);
  });
}

/**
 * League season totals and each player's last five counted league appearances
 * for this club. Form uses the same counted matches as the season totals.
 */
export async function loadClubSquadForm(clubShort) {
  const seasonByPlayer = new Map();
  const formByPlayer = new Map();
  const club = String(clubShort || "").trim();
  if (!club) return { seasonByPlayer, formByPlayer, ok: false };

  const { data: seasonRows, error: seasonErr } = await supabase
    .from("competition_player_season_stats_public")
    .select("player_id, appearances, goals, assists, avg_rating, clean_sheets, stat_role")
    .eq("club_short_name", club);
  if (seasonErr) {
    console.warn("squad season stats", seasonErr);
    return { seasonByPlayer, formByPlayer, ok: false };
  }
  for (const row of seasonRows || []) {
    const id = String(row.player_id || "");
    if (id) seasonByPlayer.set(id, row);
  }

  const { data: fixtures, error: fixtureErr } = await supabase
    .from("competition_fixtures_public")
    .select(
      "id, matchday, gpsl_month, home_club_short_name, away_club_short_name, home_club_name, away_club_name, home_goals, away_goals, status, competition_type"
    )
    .eq("competition_type", "league")
    .eq("status", "played")
    .or(`home_club_short_name.eq.${club},away_club_short_name.eq.${club}`);
  if (fixtureErr) {
    console.warn("squad form fixtures", fixtureErr);
    return { seasonByPlayer, formByPlayer, ok: false };
  }

  const counted = [];
  const fixtureRows = fixtures || [];
  for (let i = 0; i < fixtureRows.length; i += 12) {
    const chunk = fixtureRows.slice(i, i + 12);
    const flags = await Promise.all(
      chunk.map(async (fx) => {
        const { data, error } = await supabase.rpc("competition_fixture_counts_in_tables", {
          p_fixture_id: fx.id,
        });
        return !error && data === true;
      })
    );
    chunk.forEach((fx, idx) => {
      if (flags[idx]) counted.push(fx);
    });
  }
  const fixtureById = new Map(counted.map((fx) => [String(fx.id), fx]));
  const fixtureIds = counted.map((fx) => fx.id);
  if (!fixtureIds.length) return { seasonByPlayer, formByPlayer, ok: true };

  const { data: statRows, error: statErr } = await supabase
    .from("competition_match_player_stats")
    .select("player_id, fixture_id, appeared, goals, assists, rating, is_player_of_match")
    .eq("club_short_name", club)
    .eq("appeared", true)
    .in("fixture_id", fixtureIds)
    .limit(4000);
  if (statErr) {
    console.warn("squad form stats", statErr);
    return { seasonByPlayer, formByPlayer, ok: false };
  }

  const clubKey = club.toUpperCase();
  for (const row of statRows || []) {
    const id = String(row.player_id || "");
    const fx = fixtureById.get(String(row.fixture_id));
    if (!id || !fx) continue;
    const home = String(fx.home_club_short_name || "").trim().toUpperCase() === clubKey;
    const clubGoals = home ? fx.home_goals : fx.away_goals;
    const oppGoals = home ? fx.away_goals : fx.home_goals;
    const opponent = home
      ? fx.away_club_name || fx.away_club_short_name
      : fx.home_club_name || fx.home_club_short_name;
    const list = formByPlayer.get(id) || [];
    list.push({
      fixtureId: fx.id,
      matchday: Number(fx.matchday) || 0,
      opponent: opponent || "Opponent",
      clubGoals,
      oppGoals,
      goals: Number(row.goals) || 0,
      assists: Number(row.assists) || 0,
      rating: row.rating == null || row.rating === "" ? null : Number(row.rating),
      potm: !!row.is_player_of_match,
    });
    formByPlayer.set(id, list);
  }
  for (const [id, list] of formByPlayer) {
    list.sort((a, b) => b.matchday - a.matchday || Number(b.fixtureId) - Number(a.fixtureId));
    formByPlayer.set(id, list.slice(0, 5));
  }
  return { seasonByPlayer, formByPlayer, ok: true };
}

export async function loadSquadMatchFitness(clubShort) {
  const byPlayer = new Map();
  let toMax = 4;
  if (!clubShort) return { byPlayer, toMax };
  try {
    const { data, error } = await supabase.rpc("club_match_fitness_map", {
      p_club: clubShort,
    });
    if (error) {
      if (!/club_match_fitness_map|schema cache|Could not find/i.test(error.message || "")) {
        console.warn("club_match_fitness_map", error);
      }
      return { byPlayer, toMax };
    }
    const n = Number(data?.matches_to_max);
    toMax = Number.isFinite(n) && n >= 1 ? n : 4;
    const by = data?.by_player && typeof data.by_player === "object" ? data.by_player : {};
    for (const [id, v] of Object.entries(by)) {
      byPlayer.set(String(id), {
        level: Number(v?.level) || 1,
        consecutive: Number(v?.consecutive) || 0,
        label: v?.label || null,
      });
    }
  } catch (err) {
    console.warn("club_match_fitness_map", err);
  }
  return { byPlayer, toMax };
}

export async function loadClubNation(clubShort) {
  if (!clubShort) return null;
  const { data, error } = await supabase
    .from("Clubs")
    .select("Nation, Club, ShortName")
    .eq("ShortName", clubShort)
    .maybeSingle();
  if (error) {
    console.warn("club nation", error);
    return null;
  }
  return data?.Nation || null;
}

export async function loadSquadDiscipline(clubShort) {
  const empty = { cards: [], injuries: [], suspensions: [] };
  if (!clubShort) return empty;
  const [discRes, suspRes] = await Promise.all([
    supabase.rpc("competition_club_squad_discipline", { p_club: clubShort }),
    supabase.rpc("competition_active_suspensions", {
      p_club: clubShort,
      p_player_ids: null,
    }),
  ]);
  if (discRes.error) console.warn("squad discipline", discRes.error);
  if (suspRes.error) console.warn("suspensions", suspRes.error);
  return {
    cards: Array.isArray(discRes.data?.cards) ? discRes.data.cards : [],
    injuries: Array.isArray(discRes.data?.injuries) ? discRes.data.injuries : [],
    suspensions: Array.isArray(suspRes.data) ? suspRes.data : [],
  };
}

export async function loadMatchdayPitchAndSquad() {
  const [squadRes, layoutRes] = await Promise.all([
    supabase.from("club_matchday_squad_public").select("*"),
    supabase.from("club_matchday_pitch_layout_public").select("pitch_layout").maybeSingle(),
  ]);
  return {
    squadRows: squadRes.error ? [] : squadRes.data || [],
    pitchLayout: layoutRes.error ? null : layoutRes.data?.pitch_layout || null,
  };
}

/** Lineup saved for one fixture, falling back to the club default. */
export async function loadFixtureMatchdaySquad(club, fixtureId) {
  const fallback = await loadMatchdayPitchAndSquad();
  if (!club || fixtureId == null) return fallback;
  const [rowsRes, layoutRes] = await Promise.all([
    supabase.rpc("club_matchday_squad_for_fixture", {
      p_club: club,
      p_fixture_id: Number(fixtureId),
    }),
    supabase.rpc("club_matchday_pitch_layout_for_fixture", {
      p_club: club,
      p_fixture_id: Number(fixtureId),
    }),
  ]);
  if (rowsRes.error || !Array.isArray(rowsRes.data) || !rowsRes.data.length) return fallback;
  let layout = layoutRes.error ? null : layoutRes.data;
  if (layout && typeof layout === "object" && !Array.isArray(layout) && layout.pitch_layout) {
    layout = layout.pitch_layout;
  }
  return {
    squadRows: rowsRes.data,
    pitchLayout: layout || fallback.pitchLayout,
  };
}

export async function saveAppMatchdaySquad({ fixtureId, slots, pitchLayout }) {
  if (fixtureId != null) {
    const { error } = await supabase.rpc("club_save_fixture_matchday_squad", {
      p_fixture_id: Number(fixtureId),
      p_slots: slots,
      p_pitch_layout: pitchLayout || null,
    });
    if (error) throw error;
    return;
  }
  const { error } = await supabase.rpc("club_save_matchday_squad", {
    p_slots: slots,
    p_pitch_layout: pitchLayout || null,
  });
  if (error) throw error;
}

/** Unavailable players for this club on one fixture, with the reason shown on match day. */
export async function loadFixtureUnavailableList(fixtureId, clubShort) {
  if (fixtureId == null || !clubShort) return [];
  const { data, error } = await supabase.rpc("competition_fixture_unavailable_players", {
    p_fixture_id: Number(fixtureId),
  });
  if (error || !data) return [];
  const club = String(clubShort).trim().toUpperCase();
  const home = String(data.home_club_short_name || "").trim().toUpperCase();
  const rows = home === club ? data.home : data.away;
  return Array.isArray(rows) ? rows : [];
}

export async function loadUnavailableForFixture(fixtureId, clubShort) {
  const out = new Map();
  if (fixtureId == null) {
    const { data } = await supabase.rpc("competition_active_suspensions", {
      p_club: clubShort || null,
      p_player_ids: null,
    });
    for (const row of Array.isArray(data) ? data : []) {
      const id = String(row.player_id || row.Konami_ID || "");
      if (id) out.set(id, "suspended");
    }
    return out;
  }

  const { data, error } = await supabase.rpc("competition_fixture_unavailable_players", {
    p_fixture_id: Number(fixtureId),
  });
  if (error || !data) return out;

  const sides = [];
  if (Array.isArray(data.home)) sides.push(...data.home);
  if (Array.isArray(data.away)) sides.push(...data.away);
  if (Array.isArray(data.players)) sides.push(...data.players);
  for (const p of sides) {
    const club = p.club_short_name || p.club || "";
    if (clubShort && club && String(club) !== String(clubShort)) continue;
    const id = String(p.player_id || p.Konami_ID || "");
    if (!id) continue;
    out.set(id, p.status || p.reason || "unavailable");
  }
  return out;
}

export async function loadMatchdaySynopsis() {
  const { data, error } = await supabase.rpc("dashboard_my_matchday_synopsis");
  if (error) {
    console.warn("dashboard_my_matchday_synopsis", error);
    return { ok: false, fixtures: [], club: null };
  }
  return {
    ok: data?.ok !== false,
    club: data?.club || null,
    fixtures: Array.isArray(data?.fixtures) ? data.fixtures : [],
    preview_minutes: Number(data?.preview_minutes) || 30,
    checkin_minutes: Number(data?.checkin_minutes) || 10,
    block_minutes: Number(data?.block_minutes) || 30,
    server_now: data?.server_now || null,
  };
}

export async function fixtureCheckIn(fixtureId) {
  const { data, error } = await supabase.rpc("fixture_check_in", {
    p_fixture_id: Number(fixtureId),
  });
  if (error) throw error;
  return data;
}

export async function loadCheckinReady(fixtureId) {
  if (!fixtureId) return null;
  const { data, error } = await supabase.rpc("club_matchday_checkin_ready", {
    p_fixture_id: Number(fixtureId),
  });
  if (error) {
    console.warn("club_matchday_checkin_ready", error);
    return null;
  }
  return data;
}

export function pickNextFixture(fixtures, clubShort) {
  const now = Date.now();
  const open = (Array.isArray(fixtures) ? fixtures : []).filter((f) => {
    const st = String(f.status || "").toLowerCase();
    return st !== "played" && st !== "void" && st !== "cancelled";
  });
  open.sort((a, b) => {
    const ta = new Date(a.agreed_kickoff_at || a.kickoff_at || a.scheduled_at || 0).getTime() || 1e15;
    const tb = new Date(b.agreed_kickoff_at || b.kickoff_at || b.scheduled_at || 0).getTime() || 1e15;
    return ta - tb;
  });
  const upcoming = open.find((f) => {
    const t = new Date(f.agreed_kickoff_at || f.kickoff_at || 0).getTime();
    return !Number.isFinite(t) || t >= now - 3 * 3600_000;
  });
  return upcoming || open[0] || null;
}

export async function loadClubBalance(clubShort) {
  if (!clubShort) return null;
  const { data, error } = await supabase
    .from("Club_Finances")
    .select("balance, club_name")
    .eq("club_name", clubShort)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function loadFinanceLedgerRecent(clubShort, limit = 10) {
  if (!clubShort) return [];
  const { data, error } = await supabase
    .from("competition_finance_ledger_public")
    .select("*")
    .eq("club_short_name", clubShort)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    console.warn("finance ledger", error);
    return [];
  }
  return data || [];
}

/** Published EOS forecast, with live projectedBalance when site finance module is reachable. */
export async function loadEosForecast(clubShort, balanceNow = 0) {
  let published = null;
  if (clubShort) {
    const { data, error } = await supabase
      .from("club_finance_eos_forecast")
      .select("projected_balance, updated_at, source")
      .eq("club_short_name", clubShort)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!error && data) published = data;
  }

  // Live projection via existing site helper (same origin / repo root serve).
  try {
    const mod = await import("../../finance_page_common.js");
    if (typeof mod.loadFinanceSeasonContext === "function") {
      const ctx = await mod.loadFinanceSeasonContext(supabase, clubShort);
      if (ctx && Number.isFinite(Number(ctx.projectedBalance))) {
        return {
          projected: Number(ctx.projectedBalance),
          source: "live",
          published: published?.projected_balance != null ? Number(published.projected_balance) : null,
        };
      }
    }
  } catch (err) {
    console.warn("live eos forecast", err);
  }

  if (published?.projected_balance != null) {
    return {
      projected: Number(published.projected_balance),
      source: "published",
      published: Number(published.projected_balance),
    };
  }

  return {
    projected: Number.isFinite(Number(balanceNow)) ? Number(balanceNow) : null,
    source: "balance",
    published: null,
  };
}

export async function loadClubsNameMap() {
  let { data, error } = await supabase
    .from("Clubs")
    .select("ShortName, Club, owner, owner_id");
  if (error) {
    const fallback = await supabase.from("Clubs").select("ShortName, Club");
    data = fallback.data;
    error = fallback.error;
  }
  if (error) {
    console.warn("clubs map", error);
    return new Map();
  }
  const map = new Map();
  for (const row of data || []) {
    const short = String(row.ShortName || "").trim();
    if (!short) continue;
    map.set(short, row.Club || short);
    map.set(short.toUpperCase(), row.Club || short);
  }
  map.owners = new Map();
  map.ownerIds = new Map();
  for (const row of data || []) {
    const short = String(row.ShortName || "").trim();
    if (!short) continue;
    const tag = String(row.owner || "").trim();
    if (tag) {
      map.owners.set(short, tag);
      map.owners.set(short.toUpperCase(), tag);
    }
    if (row.owner_id) {
      map.ownerIds.set(short, String(row.owner_id));
      map.ownerIds.set(short.toUpperCase(), String(row.owner_id));
    }
  }
  return map;
}

export async function loadDmWireContacts(fixtureIds) {
  const ids = [...new Set((fixtureIds || []).map((id) => Number(id)).filter((id) => id > 0))].slice(0, 40);
  if (!ids.length) return new Map();
  const { data, error } = await supabase.rpc("gpsl_dm_wire_contacts", { p_fixture_ids: ids });
  if (error || !data?.ok) {
    if (error) console.warn("gpsl_dm_wire_contacts", error);
    return new Map();
  }
  const map = new Map();
  for (const row of data.contacts || []) {
    const id = Number(row?.fixture_id);
    if (id > 0) map.set(id, row);
  }
  return map;
}

export async function openFixtureDm(fixtureId) {
  const { data, error } = await supabase.rpc("gpsl_dm_open", { p_fixture_id: Number(fixtureId) });
  if (error) throw error;
  if (!data?.ok) {
    const reasons = {
      vacant: "That club has no owner, so a private chat cannot open.",
      forbidden: "Only the two club owners can open this chat.",
      auth: "Sign in again.",
    };
    throw new Error(reasons[data?.reason] || data?.reason || "Could not open chat.");
  }
  return data.room;
}

async function fillDmOwnerTags(rooms) {
  const list = (rooms || []).filter((room) => room && !String(room.opp_owner_tag || "").trim());
  const shorts = [
    ...new Set(list.map((room) => String(room.opp_club_short_name || "").trim()).filter(Boolean)),
  ];
  if (!shorts.length) return rooms;
  const { data, error } = await supabase.from("Clubs").select("ShortName, owner").in("ShortName", shorts);
  if (error || !Array.isArray(data)) return rooms;
  const tags = new Map();
  for (const row of data) {
    const tag = String(row.owner || "").trim();
    if (!tag) continue;
    tags.set(String(row.ShortName || "").trim(), tag);
    tags.set(String(row.ShortName || "").trim().toUpperCase(), tag);
  }
  for (const room of list) {
    const key = String(room.opp_club_short_name || "").trim();
    const tag = tags.get(key) || tags.get(key.toUpperCase());
    if (tag) room.opp_owner_tag = tag;
  }
  return rooms;
}

export async function listDmRooms() {
  const { data, error } = await supabase.rpc("gpsl_dm_list");
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "Could not load DMs.");
  const rooms = Array.isArray(data.rooms) ? data.rooms.filter(Boolean) : [];
  await fillDmOwnerTags(rooms);
  return rooms;
}

export async function loadDmPage({ roomId, page = 1, pageSize = 40 } = {}) {
  const { data, error } = await supabase.rpc("gpsl_dm_page", {
    p_room_id: Number(roomId),
    p_page: page,
    p_page_size: pageSize,
  });
  if (error) throw error;
  if (!data?.ok) {
    throw new Error(
      data?.reason === "forbidden"
        ? "This private chat is only for the two club owners."
        : data?.reason || "Could not load chat."
    );
  }
  if (data.room) await fillDmOwnerTags([data.room]);
  return data;
}

export async function sendDm({ roomId, body, gifUrl = null, replyToId = null } = {}) {
  const text = String(body || "").trim();
  const gif = String(gifUrl || "").trim();
  if (!text && !gif) throw new Error("empty");
  const args = {
    p_room_id: Number(roomId),
    p_body: text || null,
    p_gif_url: gif || null,
  };
  if (replyToId) args.p_reply_to_id = Number(replyToId);
  const { data, error } = await supabase.rpc("gpsl_dm_post", args);
  if (error) throw error;
  if (!data?.ok) {
    const reasons = {
      empty: "Write something first.",
      too_long: "That message is too long.",
      rate: "Slow down — wait a few seconds.",
      rate_burst: "Too many messages — wait a few minutes.",
      forbidden: "This private chat is only for the two club owners.",
      vacant: "That club has no owner, so this chat is closed.",
      auth: "Sign in again.",
    };
    throw new Error(reasons[data?.reason] || data?.reason || "Could not send.");
  }
  return data;
}

export async function editDm(messageId, body) {
  const { data, error } = await supabase.rpc("gpsl_dm_edit", {
    p_message_id: Number(messageId),
    p_body: String(body || "").trim() || null,
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "Could not edit.");
  return data;
}

export async function deleteDmMessage(messageId) {
  const { data, error } = await supabase.rpc("gpsl_dm_delete", {
    p_message_id: Number(messageId),
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "Could not delete.");
  return data;
}

export async function reactDm(messageId, emoji) {
  const { data, error } = await supabase.rpc("gpsl_dm_react_toggle", {
    p_message_id: Number(messageId),
    p_emoji: emoji,
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "Could not react.");
  return data;
}

export async function deleteDmRoom(roomId) {
  const { data, error } = await supabase.rpc("gpsl_dm_delete_room", {
    p_room_id: Number(roomId),
  });
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.reason || "Could not delete that chat.");
  return data;
}

export async function loadWageBill(clubShort) {
  if (!clubShort) return null;
  const { data, error } = await supabase.rpc("competition_club_upkeep_preview", {
    p_club_short_name: clubShort,
  });
  if (error) {
    console.warn("wage bill", error);
    return null;
  }
  const players = Number(data?.player_wage_bill ?? data?.wage_bill ?? 0) || 0;
  const manager = Number(data?.manager_salary ?? 0) || 0;
  const total = Number(data?.total_wage_bill) || Math.round(players + manager);
  return { players, manager, total };
}

const LISTING_COLS =
  "id, player_id, seller_club_id, status, listing_type, market_value, reserve_price, current_highest_bid, current_highest_bidder, end_time, created_at";
const LISTING_COLS_MIN =
  "id, player_id, seller_club_id, status, listing_type, market_value, current_highest_bid, end_time, created_at";

async function fetchListings(queryFn) {
  let { data, error } = await queryFn(LISTING_COLS);
  if (error && /reserve_price|current_highest_bidder/i.test(error.message || "")) {
    ({ data, error } = await queryFn(LISTING_COLS_MIN));
  }
  if (error) throw error;
  return data || [];
}

async function loadListingPlayers(ids) {
  const map = new Map();
  if (!ids.length) return map;
  let { data, error } = await supabase
    .from("Players")
    .select(
      "Konami_ID, Name, Position, Rating, Nation, Age, Playstyle, market_value, contract_wage"
    )
    .in("Konami_ID", ids);
  if (error) {
    ({ data, error } = await supabase
      .from("Players")
      .select("Konami_ID, Name, Position, Rating, Nation, Age")
      .in("Konami_ID", ids));
    if (error) {
      console.warn("listing players", error);
      return map;
    }
  }
  for (const p of data || []) map.set(String(p.Konami_ID), p);
  return map;
}

export async function loadTransferListings({ limit = 60 } = {}) {
  const nowIso = new Date().toISOString();
  const [open, pending, review] = await Promise.all([
    fetchListings((cols) =>
      supabase
        .from("Player_Transfer_Listings")
        .select(cols)
        .neq("listing_type", "draft")
        .eq("status", "Active")
        .gt("end_time", nowIso)
        .order("end_time", { ascending: true })
        .limit(limit)
    ),
    fetchListings((cols) =>
      supabase
        .from("Player_Transfer_Listings")
        .select(cols)
        .neq("listing_type", "draft")
        .eq("status", "Pending Window")
        .order("created_at", { ascending: true })
        .limit(Math.min(limit, 40))
    ).catch((err) => {
      console.warn("pending listings", err);
      return [];
    }),
    fetchListings((cols) =>
      supabase
        .from("Player_Transfer_Listings")
        .select(cols)
        .neq("listing_type", "draft")
        .in("status", ["Review", "Seller Review"])
        .order("end_time", { ascending: true })
        .limit(Math.min(limit, 40))
    ).catch((err) => {
      console.warn("review listings", err);
      return [];
    }),
  ]);

  const ids = [
    ...new Set(
      [...open, ...pending, ...review]
        .map((r) => Number(r.player_id))
        .filter((n) => Number.isFinite(n))
    ),
  ];
  const playerMap = await loadListingPlayers(ids);
  const clubs = await loadClubsNameMap();
  const listingIds = [...open, ...pending, ...review]
    .map((r) => r.id)
    .filter((id) => id != null);

  const bidsByListing = new Map();
  if (listingIds.length) {
    const { data: bids, error: bidErr } = await supabase
      .from("Player_Transfer_Bids")
      .select("listing_id, bidder_club_id, bid_amount, bid_time, status")
      .in("listing_id", listingIds)
      .order("bid_time", { ascending: false })
      .limit(400);
    if (bidErr) console.warn("listing bids", bidErr);
    for (const b of bids || []) {
      const key = String(b.listing_id);
      if (!bidsByListing.has(key)) bidsByListing.set(key, []);
      bidsByListing.get(key).push(b);
    }
  }

  const clubName = (short) => {
    const s = String(short || "").trim();
    return clubs.get(s) || clubs.get(s.toUpperCase()) || s || "?";
  };

  const enrich = (row) => {
    const p = playerMap.get(String(row.player_id));
    const seller = String(row.seller_club_id || "").trim();
    const bids = bidsByListing.get(String(row.id)) || [];
    const high = Number(row.current_highest_bid) || 0;
    const topBid = bids[0];
    const bidderShort = row.current_highest_bidder || topBid?.bidder_club_id || "";
    return {
      ...row,
      player_name: p?.Name || `Player ${row.player_id}`,
      position: p?.Position || "",
      rating: p?.Rating ?? "",
      nation: p?.Nation || "",
      age: p?.Age ?? "",
      playstyle: p?.Playstyle || "",
      contract_wage: p?.contract_wage ?? null,
      player_market_value: p?.market_value ?? row.market_value,
      selling_club: clubName(seller),
      current_bid: high || null,
      bid_count: bids.length,
      highest_club: bidderShort ? clubName(bidderShort) : "",
      highest_bidder_club_id: bidderShort,
      min_bid: !high
        ? Number(row.market_value) || 0
        : Math.max(Number(row.market_value) || 0, high + 500000),
    };
  };

  return {
    open: open.map(enrich),
    pending: pending.map(enrich),
    review: review.map(enrich),
  };
}

export async function loadRecentTransferDeals({ limit = 8 } = {}) {
  const { data, error } = await supabase
    .from("Transfer_History")
    .select(
      "player_id, seller_club_id, buyer_club_id, fee, transfer_time, foreign_buyer_name"
    )
    .order("transfer_time", { ascending: false })
    .limit(limit);
  if (error) {
    console.warn("recent transfers", error);
    return [];
  }
  const rows = data || [];
  const ids = [
    ...new Set(rows.map((r) => Number(r.player_id)).filter((n) => Number.isFinite(n))),
  ];
  const players = await loadListingPlayers(ids);
  const clubs = await loadClubsNameMap();
  const name = (short) => {
    const s = String(short || "").trim();
    return clubs.get(s) || clubs.get(s.toUpperCase()) || s || "—";
  };
  return rows.map((r) => ({
    ...r,
    player_name: players.get(String(r.player_id))?.Name || `Player ${r.player_id}`,
    position: players.get(String(r.player_id))?.Position || "",
    rating: players.get(String(r.player_id))?.Rating ?? "",
    from_club: name(r.seller_club_id),
    to_club: r.foreign_buyer_name || name(r.buyer_club_id),
  }));
}

export async function loadOwnerWallet() {
  const { data, error } = await supabase.rpc("owner_wallet_get_self");
  if (error) {
    console.warn("owner wallet", error);
    return null;
  }
  return data;
}

export async function loadNatterUnreadCount() {
  const { data, error } = await supabase.rpc("natter_unread_count");
  if (error || !data?.ok) return 0;
  return Number(data.count) || 0;
}

export async function loadCalendarStatus() {
  const { data, error } = await supabase
    .from("competition_calendar_status_public")
    .select(
      "season_label, calendar_phase, active_gpsl_month, active_gpsl_month_label, active_lock_at, next_gpsl_month, next_unlock_at, anchor_unlock_at, nav_month_label"
    )
    .maybeSingle();
  if (error) {
    console.warn("calendar status", error);
    return null;
  }
  return data;
}

/** Next transfer window from the GPSL month, not the phone's calendar month. */
export function nextTransferWindowLabel(gpslMonth, { windowOpen = false } = {}) {
  const month = String(gpslMonth || "").trim().toLowerCase();
  if (windowOpen) {
    if (["june", "july", "august"].includes(month)) return "Summer window";
    if (month === "january") return "January window";
  }
  if (["june", "july"].includes(month)) return "January window";
  if (month === "august" || month === "january") return "June window";
  if (["february", "march", "april", "may"].includes(month)) return "June window";
  if (["september", "october", "november", "december"].includes(month)) return "January window";
  return "June window";
}

export async function loadTransferWindowOpen() {
  const { data, error } = await supabase
    .from("global_settings_public")
    .select("transfer_window_open")
    .maybeSingle();
  if (error) {
    console.warn("transfer window", error);
    return null;
  }
  return data?.transfer_window_open === true;
}

export async function loadTablePlayoffQualifiers() {
  const empty = { championship_a: {}, championship_b: {} };
  try {
  const { data: season, error: seasonErr } = await supabase
    .from("competition_seasons")
    .select("id")
    .eq("is_current", true)
    .maybeSingle();
  if (seasonErr || !season?.id) return empty;

  const { data, error } = await supabase
    .from("competition_cup_manual_qualifiers")
    .select("division, cup_code, club_short_name")
    .eq("season_id", season.id)
    .in("division", ["championship_a", "championship_b"])
    .in("cup_code", ["shield", "bowl"]);
  if (error) {
    console.warn("table playoff qualifiers", error);
    return empty;
  }
  for (const row of data || []) {
    if (!empty[row.division]) continue;
    if (row.cup_code === "shield") empty[row.division].shield = row.club_short_name;
    if (row.cup_code === "bowl") empty[row.division].bowl = row.club_short_name;
  }
  return empty;
  } catch (err) {
    console.warn("table playoff qualifiers", err);
    return empty;
  }
}

export async function loadLeagueTableFixtures() {
  const pageSize = 1000;
  const all = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from("competition_fixtures_public")
      .select("*")
      .eq("competition_type", "league")
      .order("matchday", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const batch = data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

export async function loadTableCalendarStatus() {
  const { data, error } = await supabase
    .from("competition_calendar_status_public")
    .select("*")
    .maybeSingle();
  if (error) {
    console.warn("table calendar status", error);
    return null;
  }
  if (!data?.season_id) return data;
  const nowIso = new Date().toISOString();
  const { data: breakRow } = await supabase
    .from("competition_calendar_breaks")
    .select("starts_at, ends_at, play_gpsl_month")
    .eq("season_id", data.season_id)
    .lte("starts_at", nowIso)
    .gt("ends_at", nowIso)
    .order("starts_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!breakRow) return data;
  return {
    ...data,
    break_starts_at: breakRow.starts_at,
    break_ends_at: breakRow.ends_at,
    break_play_month: breakRow.play_gpsl_month,
  };
}

export async function loadStandingsLive() {
  let { data, error } = await supabase
    .from("competition_standings_prizes_live")
    .select("*")
    .order("table_position", { ascending: true });
  if (error) {
    ({ data, error } = await supabase
      .from("competition_standings_prizes_public")
      .select("*")
      .order("table_position", { ascending: true }));
  }
  if (error) {
    ({ data, error } = await supabase
      .from("competition_standings_public")
      .select("*")
      .order("table_position", { ascending: true }));
  }
  if (error) throw error;
  return data || [];
}

export const APP_CUP_CODES = [
  "league_cup",
  "premier_challenge",
  "super8",
  "plate",
  "shield",
  "bowl",
];

export const APP_CUP_LABELS = {
  league_cup: "League Cup",
  premier_challenge: "Challenge Cup",
  super8: "Super8",
  plate: "Plate",
  shield: "Shield",
  bowl: "Bowl",
};

export async function loadCupBracket(cupCode) {
  const { data, error } = await supabase
    .from("competition_cup_bracket_public")
    .select("*")
    .eq("cup_code", cupCode)
    .order("round_no", { ascending: true })
    .order("match_no", { ascending: true });
  if (error) {
    console.warn("cup bracket", error);
    return [];
  }
  return data || [];
}

export async function loadClubsDirectory() {
  const clubsRes = await supabase
    .from("Clubs")
    .select("ShortName, Club, owner, owner_id, Nation, is_archived")
    .neq("ShortName", "FOREIGN")
    .order("Club", { ascending: true });
  if (clubsRes.error) throw clubsRes.error;
  let rows = (clubsRes.data || []).filter(
    (c) => !c.is_archived && String(c.ShortName || "").toUpperCase() !== "REV"
  );

  const { data: season } = await supabase
    .from("competition_seasons")
    .select("id")
    .eq("is_current", true)
    .maybeSingle();

  const divisionByClub = new Map();
  if (season?.id) {
    const { data: seasons } = await supabase
      .from("competition_club_seasons")
      .select("club_short_name, division")
      .eq("season_id", season.id);
    for (const row of seasons || []) {
      divisionByClub.set(String(row.club_short_name), row.division);
    }
  }

  return rows.map((c) => ({
    ...c,
    division: divisionByClub.get(String(c.ShortName)) || null,
  }));
}

export async function loadMyNation() {
  const { data, error } = await supabase
    .from("international_my_nation_public")
    .select("*")
    .maybeSingle();
  if (error) {
    console.warn("my nation", error);
    return null;
  }
  return data;
}

export async function loadNationalSquad(nationCode) {
  if (!nationCode) return [];
  const { data, error } = await supabase
    .from("international_squad_public")
    .select("*")
    .eq("nation_code", nationCode)
    .order("player_name", { ascending: true });
  if (error) {
    console.warn("national squad", error);
    return [];
  }
  return data || [];
}

function normalizeGpdbSearch(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Club crest path relative to /app/. */
export function clubBadgeUrl(shortName) {
  const code = String(shortName ?? "").trim();
  if (!code) return null;
  return `../images/club_badges/${encodeURIComponent(code)}.png`;
}

export async function loadClubProfile(clubShort) {
  if (!clubShort) return null;
  const { data, error } = await supabase
    .from("Clubs")
    .select("ShortName, Club, Nation, owner, Stadium, Capacity")
    .eq("ShortName", clubShort)
    .maybeSingle();
  if (error) {
    console.warn("club profile", error);
    return null;
  }
  return data;
}

/** Real ground and the stadium name to select in game, for one club. */
export async function loadClubVenue(clubShort) {
  if (!clubShort) return { real: "", ingame: "" };
  const [clubRes, ingameRes] = await Promise.all([
    supabase.from("Clubs").select("Stadium").eq("ShortName", clubShort).maybeSingle(),
    supabase
      .from("club_ingame_stadium_public")
      .select("stadium_name")
      .eq("club_short_name", clubShort)
      .maybeSingle(),
  ]);
  return {
    real: String(clubRes.data?.Stadium || "").trim(),
    ingame: String(ingameRes.data?.stadium_name || "").trim(),
  };
}

export async function loadOwnerTimezone(clubShort) {
  if (!clubShort) return "Europe/London";
  const { data, error } = await supabase.rpc("match_schedule_club_timezone", {
    p_club: clubShort,
  });
  if (error) {
    console.warn("owner timezone", error.message);
    return "Europe/London";
  }
  return String(data || "").trim() || "Europe/London";
}

export async function loadClubManager(clubShort) {
  if (!clubShort) return null;
  const { data, error } = await supabase
    .from("manager_club_status_public")
    .select("manager_name, manager_rating")
    .eq("club_short_name", clubShort)
    .maybeSingle();
  if (error) {
    console.warn("club manager", error.message);
    return null;
  }
  return data;
}

export async function loadClubTablePlace(clubShort) {
  if (!clubShort) return null;
  const { data, error } = await supabase.rpc("competition_compute_stadium_fill", {
    p_club_short_name: clubShort,
  });
  if (error) {
    console.warn("club table place", error.message);
    return null;
  }
  return data;
}

/** Current club training-ground board, or null if the RPC is unavailable. */
export async function loadTrainingGroundBoard(clubShort) {
  if (!clubShort) return null;
  const { data, error } = await supabase.rpc("gpsl_training_ground_my_board", {
    p_club: null,
  });
  if (error) {
    console.warn("training ground board", error.message);
    return null;
  }
  return data?.ok ? data : null;
}

/** Signed-in club stadium expansion status. Does not start a build. */
export async function loadStadiumExpansionStatus() {
  const { data, error } = await supabase
    .from("stadium_expansion_status_public")
    .select("club_short_name, current_capacity, max_capacity, headroom, active_order_id, order_status")
    .maybeSingle();
  if (error) {
    console.warn("stadium expansion status", error.message);
    return null;
  }
  return data;
}

/** Transfer / league news stories for the home ticker. */
export async function loadTickerStories({ limit = 8 } = {}) {
  const calendar = await loadCalendarStatus().catch(() => null);
  const month = String(calendar?.active_gpsl_month || calendar?.next_gpsl_month || "")
    .trim()
    .toLowerCase();
  const inWindow = ["june", "july", "august", "january"].includes(month);

  const leagueRes = await supabase.rpc("gpsl_league_ticker_feed");
  const league =
    !leagueRes.error && leagueRes.data?.visible && Array.isArray(leagueRes.data.stories)
      ? leagueRes.data.stories
      : [];

  let transfer = [];
  let brandMode = "league";
  if (inWindow) {
    const tr = await supabase.rpc("gpsl_transfer_news_feed");
    if (!tr.error && tr.data?.visible && Array.isArray(tr.data.stories)) {
      transfer = tr.data.stories;
    }
    brandMode = "transfer";
  }

  const out = [];
  const seen = new Set();
  for (const s of [...transfer, ...league]) {
    if (!s) continue;
    const key = String(s.id || `${s.kind}:${s.headline}`);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= limit) break;
  }
  return { stories: out, brandMode };
}

/** Lightweight player lookup for the app GPDB screen. */
export async function searchGpdbPlayers({
  query = "",
  position = "",
  limit = 40,
} = {}) {
  const needle = normalizeGpdbSearch(query);
  const pos = String(position || "").trim();
  if (!needle && !pos) return [];

  const cols =
    "Konami_ID, Name, Position, Rating, Contracted_Team, market_value, Playstyle";

  let q = supabase
    .from("Players")
    .select(cols)
    .order("Rating", { ascending: false })
    .limit(limit);

  if (needle) {
    q = q.ilike("name_search_key", `%${needle}%`);
  }
  if (pos) {
    q = q.eq("Position", pos);
  }

  let { data, error } = await q;
  if (error && /name_search_key/i.test(error.message || "")) {
    let fallback = supabase
      .from("Players")
      .select(cols)
      .ilike("Name", `%${String(query || "").trim()}%`)
      .order("Rating", { ascending: false })
      .limit(limit);
    if (pos) fallback = fallback.eq("Position", pos);
    ({ data, error } = await fallback);
  }
  if (error) throw error;
  return data || [];
}
