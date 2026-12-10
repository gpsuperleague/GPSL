// Squad composition & home-grown rules (GPSL)

/** Registered squad size (league rule). */
export const SQUAD_SIZE = 28;

/** Minimum registered squad from GPSL August. */
export const MIN_SQUAD_SIZE = 24;

/** League fine per MV overflow forced release (not foreign overflow). */
export const SQUAD_OVERFLOW_MV_FINE = 10_000_000;

export const SQUAD_OVERFLOW_CONFIRM_MESSAGE =
  "You are at max squad size (28 players).\n\n" +
  "Are you sure?\n\n" +
  "If you have a foreign / contract-release / new-owner slot, you can nominate who leaves — " +
  "they are released only if you win. Otherwise overflow auto-releases your highest-rated " +
  "player not signed this season (foreign sale if a slot remains, else market value plus a fine). " +
  `Fine when no foreign slot: ₿ ${SQUAD_OVERFLOW_MV_FINE.toLocaleString("en-GB")}.`;

/**
 * When at 28 with a foreign / voluntary / new-owner release slot, nominate who
 * leaves — but only if this signing actually wins.
 * @returns {Promise<string|null>} release player id, or null if skipped/unavailable
 */
export async function pickConditionalReleasePlayer(
  supabase,
  clubShort,
  { targetPlayerId = null, source = "draft" } = {}
) {
  if (!supabase || !clubShort) return null;

  const { data: slots } = await supabase.rpc("club_release_slot_options", {
    p_club: clubShort,
  });
  if (!slots?.can_nominate) return null;

  const { data: optionsRaw, error } = await supabase.rpc(
    "prize_draft_token_squad_options"
  );
  const options = Array.isArray(optionsRaw)
    ? optionsRaw
    : Array.isArray(optionsRaw?.players)
      ? optionsRaw.players
      : [];
  if (error || !options.length) {
    console.warn("prize_draft_token_squad_options", error);
    return null;
  }

  const lines = options
    .slice(0, 40)
    .map(
      (p, i) =>
        `${i + 1}. ${p.name || p.Name || "?"} (${p.position || p.Position || "?"}) MV ${Number(
          p.market_value || p.marketValue || 0
        ).toLocaleString("en-GB")}`
    )
    .join("\n");

  const kind = slots.preferred_kind || "release";
  const raw = window.prompt(
    `Squad is full (28).\n\n` +
      `Pick who to release IF you win this signing (not before).\n` +
      `Uses your next ${kind} slot. Cancel = keep auto overflow.\n\n` +
      `${lines}\n\n` +
      `Type the number (1–${Math.min(options.length, 40)}):`
  );
  if (raw == null || !String(raw).trim()) return null;
  const idx = Number(String(raw).trim()) - 1;
  if (!Number.isFinite(idx) || idx < 0 || idx >= options.length) {
    window.alert("Invalid pick — using auto overflow instead.");
    return null;
  }
  const picked = options[idx];
  const releaseId = String(
    picked.player_id || picked.konami_id || picked.Konami_ID || ""
  );
  if (!releaseId) return null;

  if (targetPlayerId) {
    const { data, error: setErr } = await supabase.rpc(
      "club_set_signing_release_intent",
      {
        p_target_player_id: String(targetPlayerId),
        p_release_player_id: releaseId,
        p_source: source,
      }
    );
    if (setErr || !data?.ok) {
      window.alert(
        setErr?.message ||
          data?.detail ||
          "Could not save release fallback — bid will use auto overflow."
      );
      return null;
    }
    window.alert(
      `${data.release_player_name || "Player"} is set to leave only if you win. ` +
        `(${data.release_kind} slot)`
    );
  }
  return releaseId;
}

/**
 * Call before any action that will sign a player to this club.
 * @returns {Promise<boolean>} false if user cancelled
 */
export async function fetchClubSquadTotal(supabase, clubShort) {
  if (!clubShort || !supabase) return null;

  const { data, error } = await supabase.rpc("check_club_squad_composition", {
    p_club_short_name: clubShort,
  });

  if (error) {
    console.warn("check_club_squad_composition:", error);
    return null;
  }

  return Number(data?.total ?? 0);
}

/** Short warning for bid modals (all listings, GPDB, etc.). */
export function squadOverflowBidWarningText(squadTotal) {
  const n = Number(squadTotal);
  if (!Number.isFinite(n) || n < SQUAD_SIZE) return "";

  if (n === SQUAD_SIZE) {
    return (
      "You are at max squad size (28). If you win this player, going over 28 will " +
      "automatically release your highest-rated player (not signed this season) — " +
      "foreign sale if available (no fine), otherwise market value plus a ₿ 2,500,000 fine " +
      "and the player unavailable until the January window, or the following summer if this is not the summer window."
    );
  }

  return (
    `You have ${n} players (max ${SQUAD_SIZE}). If you win this player, overflow release ` +
    "will apply again (highest rated not signed this season)."
  );
}

export async function fetchClubSquadComposition(supabase, clubShort) {
  if (!clubShort || !supabase) return null;

  const { data, error } = await supabase.rpc("check_club_squad_composition", {
    p_club_short_name: clubShort,
  });

  if (error) {
    console.warn("check_club_squad_composition:", error);
    return null;
  }

  return {
    total: Number(data?.total ?? 0),
    homeGrown: Number(data?.home_grown ?? 0),
    under21: Number(data?.under_21 ?? 0),
    clubNation: data?.club_nation ?? null,
  };
}

/** Counts if this player is added to the squad (e.g. winning a bid). */
export function projectedSquadCompositionAfterSigning(
  composition,
  player,
  clubNation
) {
  const nation = clubNation ?? composition?.clubNation ?? null;
  let homeGrown = composition?.homeGrown ?? 0;
  let under21 = composition?.under21 ?? 0;
  let total = composition?.total ?? 0;

  if (player) {
    total += 1;
    if (isHomeGrownPlayer(player, nation)) homeGrown += 1;
    if (isUnder21(player)) under21 += 1;
  }

  return {
    total,
    homeGrown,
    under21,
    homeGrownOk: homeGrown >= MIN_HOME_GROWN,
    under21Ok: under21 >= MIN_UNDER_21,
  };
}

/** Lines for bid modal / confirm when HG or U21 minimums would still fail after winning. */
export function squadCompositionBidWarningLines(composition, player, clubNation) {
  if (!composition) return [];

  const proj = projectedSquadCompositionAfterSigning(
    composition,
    player,
    clubNation
  );
  const lines = [];

  if (!proj.homeGrownOk) {
    const helps = player && isHomeGrownPlayer(player, clubNation ?? composition.clubNation);
    const need = MIN_HOME_GROWN - proj.homeGrown;
    lines.push(
      helps
        ? `Home-grown: you have ${composition.homeGrown} (need ${MIN_HOME_GROWN}). If you win, this player counts as home-grown → ${proj.homeGrown} total (still need ${need} more).`
        : `Home-grown: you have ${composition.homeGrown} (need ${MIN_HOME_GROWN}). If you win, you would have ${proj.homeGrown} — still ${need} short.`
    );
  }

  if (!proj.under21Ok) {
    const helps = player && isUnder21(player);
    const need = MIN_UNDER_21 - proj.under21;
    const ageLabel =
      player?.Age != null && String(player.Age).trim() !== ""
        ? ` (age ${player.Age})`
        : "";
    lines.push(
      helps
        ? `Under-21: you have ${composition.under21} (need ${MIN_UNDER_21}). If you win, this player counts${ageLabel} → ${proj.under21} total (still need ${need} more).`
        : `Under-21: you have ${composition.under21} (need ${MIN_UNDER_21}). If you win, you would have ${proj.under21} — still ${need} short.`
    );
  }

  return lines;
}

/** Modal warning block (overflow + HG/U21). */
export async function squadRulesBidWarningLines(
  supabase,
  clubShort,
  clubNation,
  player
) {
  const composition = await fetchClubSquadComposition(supabase, clubShort);
  const lines = [];

  const overflow = squadOverflowBidWarningText(composition?.total);
  if (overflow) lines.push(overflow);

  lines.push(
    ...squadCompositionBidWarningLines(composition, player, clubNation)
  );

  return lines.filter(Boolean);
}

/**
 * Confirm before bid / signing (overflow + HG/U21 warnings — not a hard block).
 * @returns {Promise<boolean>} false if user cancelled
 */
export async function confirmSquadRulesBeforeBid(
  supabase,
  clubShort,
  clubNation,
  player,
  { source = "draft" } = {}
) {
  const composition = await fetchClubSquadComposition(supabase, clubShort);
  if (!composition) return true;

  const sections = [];

  const total = composition.total;
  if (total >= SQUAD_SIZE) {
    let msg = SQUAD_OVERFLOW_CONFIRM_MESSAGE;
    if (total > SQUAD_SIZE) {
      msg =
        `You have ${total} players (max ${SQUAD_SIZE}).\n\n` +
        "Are you sure?\n\n" +
        "Adding another player will automatically release your highest-rated player " +
        "who was not signed this season. If you have foreign club interest remaining, " +
        "that sale will be used; otherwise the player is released for market value.";
    }
    sections.push(msg);
  }

  const compLines = squadCompositionBidWarningLines(
    composition,
    player,
    clubNation
  );
  if (compLines.length) {
    sections.push(
      "Squad composition (minimum rules):\n\n" +
        compLines.map((l) => `• ${l}`).join("\n\n") +
        "\n\nYou can still place your bid, but your squad must meet home-grown and under-21 minimums."
    );
  }

  if (!sections.length) return true;

  const ok = window.confirm(
    sections.length === 1
      ? sections[0]
      : sections.join("\n\n────────────\n\n")
  );
  if (!ok) return false;

  if (total >= SQUAD_SIZE) {
    const targetId =
      player?.Konami_ID != null
        ? String(player.Konami_ID)
        : player?.konami_id != null
          ? String(player.konami_id)
          : player?.id != null
            ? String(player.id)
            : null;
    await pickConditionalReleasePlayer(supabase, clubShort, {
      targetPlayerId: targetId,
      source: source || "draft",
    });
  }
  return true;
}

/** @deprecated use confirmSquadRulesBeforeBid */
export async function confirmSquadOverflowBeforeSigning(
  supabase,
  clubShort,
  player = null,
  clubNation = null
) {
  return confirmSquadRulesBeforeBid(supabase, clubShort, clubNation, player);
}

/** Alert after assign if server auto-released a player (overflow). */
export function alertOverflowReleaseFromAssign(assignResult) {
  const rel = assignResult?.overflow_release;
  if (!rel?.released) return;

  const name = rel.player_name || rel.player_id || "A player";
  const rating = rel.rating != null ? ` (rating ${rel.rating})` : "";
  const fee = Number(rel.fee) || 0;
  const feeStr = `₿ ${fee.toLocaleString("en-GB")}`;

  if (rel.method === "foreign" && rel.foreign_buyer_name) {
    const until = rel.unavailable_until_season
      ? ` until ${rel.unavailable_until_season}`
      : " until the following summer";
    window.alert(
      `Squad was over 28 players.\n\n` +
        `${name}${rating} was sold to ${rel.foreign_buyer_name} (${feeStr}, market value).\n\n` +
        `The player is unavailable${until} (foreign contract). No overflow fine applies.`
    );
    return;
  }

  const fineStr = `₿ ${SQUAD_OVERFLOW_MV_FINE.toLocaleString("en-GB")}`;
  const until = rel.unavailable_until_season
    ? ` until ${rel.unavailable_until_season}`
    : " until the following summer";

  window.alert(
    `Squad was over 28 players.\n\n` +
      `${name}${rating} was released (contract paid up). Your club received ${feeStr} ` +
      `(market value) and was fined ${fineStr}.\n\n` +
      `The player is unavailable${until} due to contractual small print.`
  );
}

export const MIN_HOME_GROWN = 8;

/** Players aged 21 or younger. */
export const MIN_UNDER_21 = 5;

/** At least one goalkeeper in the registered squad. */
export const MIN_GOALKEEPERS = 1;

/** Match Day 23-man squad composition mins (pitch XI + bench). */
export const MATCHDAY_MIN_GOALKEEPERS = 1;
/** @deprecated Matchday no longer enforces U21/HG mins (club squad still does). */
export const MATCHDAY_MIN_UNDER_21 = 0;
/** @deprecated Matchday no longer enforces U21/HG mins (club squad still does). */
export const MATCHDAY_MIN_HG_STARTING_XI = 0;
/** @deprecated Matchday no longer enforces U21/HG mins (club squad still does). */
export const MATCHDAY_MIN_HG_SQUAD = 0;

/** Uncontested renew (no expiry wage auction): HG + this age or younger. */
export const HG_CONTRACT_MAX_AGE = 23;

/** Uncontested renew (no expiry wage auction): non-HG + this age or younger. */
export const NON_HG_UNCONTESTED_MAX_AGE = 21;

/**
 * Canonical aliases so display variants still match for HG
 * (e.g. Ivory Coast ↔ Côte d'Ivoire).
 * "COTE D IVOIRE" appears after stripping d'Ivoire → dIvoire → camelCase split.
 */
const NATION_KEY_ALIASES = {
  "IVORY COAST": "COTE DIVOIRE",
  "COTE DIVOIRE": "COTE DIVOIRE",
  "COTE D IVOIRE": "COTE DIVOIRE",
  "REPUBLIC OF COTE DIVOIRE": "COTE DIVOIRE",
  "REPUBLIC OF COTE D IVOIRE": "COTE DIVOIRE",
  CIV: "COTE DIVOIRE",
};

/**
 * Compare key for home-grown (Nation match).
 * Handles camelCase, accents, HTML entities (&apos;), apostrophes, CIV aliases.
 */
export function normalizeNation(value) {
  if (value == null) return "";
  const key = String(value)
    // GPDB / HTML leaks: literal &apos; in Nation (15 SOA players)
    .replace(/&apos;/gi, "'")
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'")
    .replace(/&rsquo;|&lsquo;|&prime;/gi, "'")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/['\u2018\u2019\u201A\u2032\u02BC`´]/g, "")
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
  return NATION_KEY_ALIASES[key] || key;
}

/** Human-readable nation label for UI (e.g. UnitedStates → United States). */
export function formatNationLabel(value) {
  if (value == null || !String(value).trim()) return "";
  const spaced = String(value)
    .trim()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return spaced
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/** Home-grown = player Nation matches club Nation (Clubs.Nation / Players.Nation). */
export function isHomeGrownPlayer(player, clubNation) {
  const pn = normalizeNation(player?.Nation);
  const cn = normalizeNation(clubNation);
  if (!pn || !cn) return false;
  return pn === cn;
}

export function isUnder21(player) {
  const age = Number(player?.Age);
  return Number.isFinite(age) && age <= 21;
}

export function isGoalkeeper(player) {
  const pos = String(player?.Position || "").trim().toUpperCase();
  return pos === "GK" || pos === "GOALKEEPER";
}

/** Inline badges beside player name on Squad (HG, U21, or HG & U21). */
export function playerSquadQualificationBadges(player, clubNation) {
  const hg = isHomeGrownPlayer(player, clubNation);
  const u21 = isUnder21(player);
  if (!hg && !u21) return "";

  const parts = [];
  const titleParts = [];
  if (hg) {
    parts.push("HG");
    titleParts.push("Home-grown (player Nation matches club Nation)");
  }
  if (u21) {
    parts.push("U21");
    titleParts.push("Under-21 (age 21 or younger)");
  }

  const label = parts.join(" & ");
  const title = titleParts.join(" · ");

  return ` <span class="squad-qual-badge" title="${title}">${label}</span>`;
}

/**
 * Final-year players exempt from the contested expiry wage auction by age:
 * - Home-grown and age ≤ 23
 * - Not home-grown and age ≤ 21
 */
export function isExpiryAgeExempt(player, clubNation) {
  const age = Number(player?.Age);
  if (!Number.isFinite(age)) return false;
  const hg = isHomeGrownPlayer(player, clubNation);
  if (hg && age <= HG_CONTRACT_MAX_AGE) return true;
  if (!hg && age <= NON_HG_UNCONTESTED_MAX_AGE) return true;
  return false;
}

/**
 * Skip contested expiry market: age brackets OR current One of our Own.
 * @param {string|null|undefined} oooPlayerId — club's one_of_our_own_player_id
 */
export function isExpiryAuctionExempt(player, clubNation, oooPlayerId = null) {
  if (isExpiryAgeExempt(player, clubNation)) return true;
  const ooo = oooPlayerId != null && String(oooPlayerId).trim() !== ""
    ? String(oooPlayerId).trim()
    : null;
  if (!ooo) return false;
  const pid = String(player?.Konami_ID ?? player?.player_id ?? "").trim();
  return !!pid && pid === ooo;
}

/**
 * OooO who would otherwise be contested: renew at +2.5% (not same-wage).
 */
export function isOooOWageUpliftRenew(player, clubNation, oooPlayerId = null) {
  if (isExpiryAgeExempt(player, clubNation)) return false;
  return isExpiryAuctionExempt(player, clubNation, oooPlayerId);
}

/** @deprecated Use isExpiryAuctionExempt — kept as alias for older imports. */
export function isHgContractProtected(player, clubNation, oooPlayerId = null) {
  return isExpiryAuctionExempt(player, clubNation, oooPlayerId);
}

/**
 * @param {object[]} players — contracted squad (Players rows)
 * @param {string} clubNation — Clubs.Nation
 */
export function analyseSquadComposition(players, clubNation) {
  const list = players || [];
  const total = list.length;

  let homeGrown = 0;
  let under21 = 0;
  let goalkeepers = 0;

  for (const p of list) {
    if (isHomeGrownPlayer(p, clubNation)) homeGrown += 1;
    if (isUnder21(p)) under21 += 1;
    if (isGoalkeeper(p)) goalkeepers += 1;
  }

  const issues = [];

  if (total > SQUAD_SIZE) {
    issues.push(
      `Squad size: you have ${total} players — maximum is ${SQUAD_SIZE}.`
    );
  }
  if (goalkeepers < MIN_GOALKEEPERS) {
    issues.push(
      `Goalkeepers: you have ${goalkeepers} — need at least ${MIN_GOALKEEPERS}.`
    );
  }
  if (homeGrown < MIN_HOME_GROWN) {
    issues.push(
      `Home-grown: you have ${homeGrown} — need ${MIN_HOME_GROWN - homeGrown} more with Nation matching your club.`
    );
  }
  if (under21 < MIN_UNDER_21) {
    issues.push(
      `Under-21: you have ${under21} — need ${MIN_UNDER_21 - under21} more aged 21 or younger.`
    );
  }

  return {
    total,
    homeGrown,
    under21,
    goalkeepers,
    squadSize: SQUAD_SIZE,
    minHomeGrown: MIN_HOME_GROWN,
    minUnder21: MIN_UNDER_21,
    minGoalkeepers: MIN_GOALKEEPERS,
    compliant: issues.length === 0,
    issues,
    homeGrownOk: homeGrown >= MIN_HOME_GROWN,
    under21Ok: under21 >= MIN_UNDER_21,
    goalkeepersOk: goalkeepers >= MIN_GOALKEEPERS,
    squadSizeOk: total <= SQUAD_SIZE,
    minSquadOk: total >= MIN_SQUAD_SIZE,
    homeGrownShort: Math.max(0, MIN_HOME_GROWN - homeGrown),
    under21Short: Math.max(0, MIN_UNDER_21 - under21),
    goalkeepersShort: Math.max(0, MIN_GOALKEEPERS - goalkeepers),
    squadOver: Math.max(0, total - SQUAD_SIZE),
    minSquadShort: Math.max(0, MIN_SQUAD_SIZE - total),
  };
}

/**
 * Match Day 23 composition.
 * Enforced: ≥1 GK in starting XI.
 * Not enforced on matchday (club squad rules still apply separately): U21 / home-grown mins.
 * @param {object[]} pitchPlayers
 * @param {object[]} benchPlayers
 * @param {string|null} clubNation
 */
export function analyseMatchdayComposition(
  pitchPlayers,
  benchPlayers,
  clubNation
) {
  const pitch = (pitchPlayers || []).filter(Boolean);
  const bench = (benchPlayers || []).filter(Boolean);

  let goalkeepers = 0;
  let gkXi = 0;
  let under21 = 0;
  let hgXi = 0;
  let hgTotal = 0;

  for (const p of pitch) {
    if (isGoalkeeper(p)) {
      goalkeepers += 1;
      gkXi += 1;
    }
    if (isUnder21(p)) under21 += 1;
    if (isHomeGrownPlayer(p, clubNation)) {
      hgXi += 1;
      hgTotal += 1;
    }
  }
  for (const p of bench) {
    if (isGoalkeeper(p)) goalkeepers += 1;
    if (isUnder21(p)) under21 += 1;
    if (isHomeGrownPlayer(p, clubNation)) hgTotal += 1;
  }

  const errors = [];
  if (gkXi < MATCHDAY_MIN_GOALKEEPERS) {
    errors.push(
      `Goalkeepers in starting XI: ${gkXi} — need at least ${MATCHDAY_MIN_GOALKEEPERS}.`
    );
  }

  return {
    total: pitch.length + bench.length,
    pitchCount: pitch.length,
    goalkeepers,
    gkXi,
    under21,
    hgXi,
    hgTotal,
    minGk: MATCHDAY_MIN_GOALKEEPERS,
    minU21: MATCHDAY_MIN_UNDER_21,
    minHgXi: MATCHDAY_MIN_HG_STARTING_XI,
    minHgSquad: MATCHDAY_MIN_HG_SQUAD,
    gkOk: gkXi >= MATCHDAY_MIN_GOALKEEPERS,
    u21Ok: true,
    hgXiOk: true,
    hgSquadOk: true,
    errors,
    ok: errors.length === 0,
  };
}

/** Current squad plus ghost (pending winning-bid) players for what-if compliance. */
export function analyseSquadCompositionProjected(
  players,
  ghostPlayers,
  clubNation
) {
  const ghosts = (ghostPlayers || []).filter(Boolean);
  const combined = [...(players || []), ...ghosts];
  const projected = analyseSquadComposition(combined, clubNation);
  return {
    ...projected,
    ghostCount: ghosts.length,
  };
}

/** @param {object} [minimumStatus] — club_squad_minimum_status RPC */
export function squadComplianceRuleRows(c, clubNation, minimumStatus = null) {
  const nation = clubNation?.trim() || null;
  const nationLabel = nation ? formatNationLabel(nation) : null;
  const nationHint = nationLabel
    ? `Player Nation = club Nation (${nationLabel})`
    : "Player Nation must match club Nation (set on Club Details)";

  const punishmentsActive = !!minimumStatus?.punishments_active;
  const minNote = punishmentsActive
    ? "₿2.5m fine + loan (≤72, prefer HG / position gaps) + ₿2.5m loan fee per missing player at August start"
    : "No penalty until August — build to 24 before the season month starts";

  return [
    {
      rule: "Minimum squad",
      whoCounts: "All contracted players (incl. season loans)",
      requirement: `At least ${MIN_SQUAD_SIZE} from August`,
      note: minNote,
      count: c.total,
      ok: c.minSquadOk,
      status: c.minSquadOk
        ? "Requirement met"
        : punishmentsActive
          ? `Need ${c.minSquadShort} more — penalties apply`
          : `Need ${c.minSquadShort} more by August`,
    },
    {
      rule: "Goalkeepers",
      whoCounts: "Position GK",
      requirement: `At least ${MIN_GOALKEEPERS}`,
      note: "Keep at least one goalkeeper registered",
      count: c.goalkeepers ?? 0,
      ok: c.goalkeepersOk !== false && (c.goalkeepers ?? 0) >= MIN_GOALKEEPERS,
      status:
        (c.goalkeepersOk !== false && (c.goalkeepers ?? 0) >= MIN_GOALKEEPERS)
          ? "Requirement met"
          : `Need ${c.goalkeepersShort ?? MIN_GOALKEEPERS} more`,
    },
    {
      rule: "Home-grown",
      whoCounts: nationHint,
      requirement: `At least ${MIN_HOME_GROWN}`,
      note: punishmentsActive
        ? "August: ₿2.5m + HG loan ≤72 per shortfall (release non-HG if at 28; OooO protected)"
        : "No upper limit",
      count: c.homeGrown,
      ok: c.homeGrownOk,
      status: c.homeGrownOk
        ? "Requirement met"
        : `Need ${c.homeGrownShort} more`,
    },
    {
      rule: "Under-21",
      whoCounts: "Age 21 or younger",
      requirement: `At least ${MIN_UNDER_21}`,
      note: punishmentsActive
        ? "August: ₿2.5m + U21 loan ≤72 per shortfall (release non-U21 if at 28; OooO protected)"
        : "No upper limit",
      count: c.under21,
      ok: c.under21Ok,
      status: c.under21Ok
        ? "Requirement met"
        : `Need ${c.under21Short} more`,
    },
    {
      rule: "Maximum squad",
      whoCounts: "All players on your contract list below",
      requirement: `No more than ${SQUAD_SIZE}`,
      note: "Signing a 29th auto-releases highest rated (not signed this season)",
      count: c.total,
      ok: c.squadSizeOk,
      status: c.squadSizeOk
        ? "Within limit"
        : c.total === SQUAD_SIZE
          ? "At max — next signing triggers overflow release"
          : `${c.squadOver} over limit — overflow may apply on next signing`,
    },
  ];
}

/** One-line requirement for compact compliance table. */
export function shortComplianceRequirement(row) {
  if (!row) return "";
  const rule = row.rule || "";
  if (rule === "Minimum squad") return `≥${MIN_SQUAD_SIZE} (Aug)`;
  if (rule === "Goalkeepers") return `≥${MIN_GOALKEEPERS} GK`;
  if (rule === "Home-grown") return `≥${MIN_HOME_GROWN} HG`;
  if (rule === "Under-21") return `≥${MIN_UNDER_21} U21`;
  if (rule === "Maximum squad") return `≤${SQUAD_SIZE}`;
  if (rule === "Star players") return row.requirement || `≤ cap`;
  if (rule === "One of our own") return "1 rec.";
  return row.requirement || "";
}

/** Short status line for compact table. */
export function shortComplianceStatus(row) {
  if (!row) return "";
  if (row.ok) {
    if (row.rule === "One of our own") {
      return row.status === "Assigned" ? "OK" : "—";
    }
    return "OK";
  }
  const st = String(row.status || "");
  const need = st.match(/Need (\d+)/);
  if (need) return `−${need[1]}`;
  if (row.rule === "Star players") return "Over";
  if (row.rule === "One of our own") return "Unset";
  if (st.includes("At max")) return "At max";
  if (st.includes("over limit")) return "Over";
  return st.slice(0, 20);
}

/** Tooltip combining who-counts + footnote. */
export function complianceRowTooltip(row) {
  if (!row) return "";
  const parts = [row.whoCounts, row.note].filter(Boolean);
  return parts.join(" · ");
}
