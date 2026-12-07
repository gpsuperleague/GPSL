/**
 * Hover on a fixture when this game can still complete a challenge,
 * or a cup tie is a possible shock.
 *
 * Hosts must be `.fixture-challenge-host[data-fixture-id]` only —
 * never every [data-fixture-id] (report buttons share that attr).
 */

import { supabase } from "./supabase_client.js";

export async function attachFixtureChallengeHints(root) {
  if (!root) return;
  const hosts = [...root.querySelectorAll(".fixture-challenge-host[data-fixture-id]")];
  for (const host of hosts) {
    if (host.hasAttribute("data-fixture-played")) {
      host.querySelector(":scope > .fixture-challenge-hint")?.remove();
    }
  }
  const liveHosts = hosts.filter((el) => !el.hasAttribute("data-fixture-played"));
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
      host.appendChild(badge);
    }
    badge.title = tip;
    badge.setAttribute("data-gpsl-tip", tip);
  }
}
