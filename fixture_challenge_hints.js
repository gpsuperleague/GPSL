/**
 * Hover on a fixture when this game can still complete a challenge,
 * or a cup tie is a possible shock.
 */

import { supabase } from "./supabase_client.js";

export async function attachFixtureChallengeHints(root) {
  if (!root) return;
  const playedIds = new Set(
    [...root.querySelectorAll("[data-fixture-played]")].map((el) => String(el.dataset.fixtureId))
  );
  const hosts = [...root.querySelectorAll("[data-fixture-id]")];
  for (const host of hosts) {
    if (!playedIds.has(String(host.dataset.fixtureId))) continue;
    host.querySelector(":scope > .fixture-challenge-hint")?.remove();
  }
  const liveHosts = hosts.filter((el) => !playedIds.has(String(el.dataset.fixtureId)));
  const ids = [...new Set(liveHosts.map((el) => Number(el.dataset.fixtureId)).filter((id) => id > 0))];
  if (!ids.length) return;

  const { data, error } = await supabase.rpc("competition_fixture_challenge_hints", {
    p_fixture_ids: ids,
  });
  if (error) {
    console.warn("fixture challenge hints:", error.message || error);
    return;
  }

  const none = "No available challenges against this fixture";
  const byId = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    const lines = Array.isArray(row.lines) ? row.lines.filter(Boolean) : [];
    byId.set(String(row.fixture_id), lines.length ? lines.join("\n") : none);
  }

  for (const host of liveHosts) {
    const tip = byId.get(String(host.dataset.fixtureId)) || none;
    let badge = host.querySelector(":scope > .fixture-challenge-hint");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "fixture-challenge-hint gpsl-has-tip";
      badge.textContent = "Challenges";
      badge.tabIndex = 0;
      badge.style.cssText =
        "cursor:help;color:#e6c36a;font-size:11px;margin-left:6px;white-space:nowrap;";
      host.appendChild(badge);
    }
    badge.title = tip;
    badge.setAttribute("data-gpsl-tip", tip);
  }
}
