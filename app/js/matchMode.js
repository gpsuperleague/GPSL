/** Shared Match Mode helpers for Home + Match tab. */

export function minutesUntil(iso) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.round((t - Date.now()) / 60000);
}

export function competitionLabel(fx) {
  const t = String(fx?.competition_type || "").toLowerCase();
  if (t === "cup" || fx?.cup_code) {
    return fx.cup_code ? String(fx.cup_code).replace(/_/g, " ") : "Cup";
  }
  if (fx?.matchday != null) return `MD${fx.matchday}`;
  return "League";
}

export function matchStatusLine(fx) {
  if (!fx) return "";
  if (fx.can_enter_result) return "Both checked in — enter the result";
  if (fx.can_check_in) return "Check-in is open now";
  if (fx.my_checked_in && !(fx.home_checked_in && fx.away_checked_in)) {
    return "You're checked in — waiting for opponent";
  }
  if (fx.before_checkin || fx.before_kickoff) {
    const openAt = fx.checkin_opens_at || fx.agreed_kickoff_at;
    const m = minutesUntil(openAt);
    if (m != null && m > 0) return `Check-in opens in ${m} min`;
    return "Check-in opens 10 min before kick-off";
  }
  if (!fx.my_checked_in) return "Check-in window closed";
  return "Match window open";
}

/** live = synopsis window; warmup = next KO within 2h; quiet otherwise. */
export function matchPhase({ synopsisFx, nextFx } = {}) {
  if (synopsisFx) {
    if (synopsisFx.can_check_in || synopsisFx.can_enter_result) return "action";
    return "live";
  }
  if (!nextFx) return "quiet";
  const ko = new Date(nextFx.agreed_kickoff_at || nextFx.kickoff_at || 0).getTime();
  if (!Number.isFinite(ko)) return "quiet";
  const mins = (ko - Date.now()) / 60000;
  if (mins <= 120 && mins > -45) return "warmup";
  return "quiet";
}

export function needsMatchAction(fx) {
  return Boolean(fx && (fx.can_check_in || fx.can_enter_result));
}

export function shouldBootToMatch(synopsis) {
  const list = synopsis?.fixtures || [];
  return list.some(
    (f) =>
      f.can_check_in ||
      f.can_enter_result ||
      f.before_kickoff ||
      f.my_checked_in
  );
}

export function siteMatchdayHref(
  fixtureId,
  { checkinFix = false, selectSquad = false } = {}
) {
  const id = Number(fixtureId);
  if (!Number.isFinite(id) || id <= 0) return "#page/matchday.html";
  let href = `#page/matchday.html?fixture=${encodeURIComponent(id)}`;
  if (checkinFix) href += "&fix_checkin_squad=1";
  if (selectSquad) href += "&select_squad=1";
  return href;
}

export function isSquadCheckinBlockMessage(msg) {
  const text = String(msg || "").toLowerCase();
  return (
    text.includes("matchday squad") ||
    text.includes("starters") ||
    text.includes("subs") ||
    text.includes("saved matchday") ||
    text.includes("check-in is refused") ||
    text.includes("unavailable for this match") ||
    text.includes("not ready")
  );
}
