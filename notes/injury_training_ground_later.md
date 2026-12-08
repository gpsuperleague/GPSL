# Injury chance and training grounds — Season 2 (built Dec 2026)

Built behind `gpsl_training_ground_settings.enabled` (default **false**).
UI is always visible on Stadium + Medical Room; purchases and the Season 2 injury model stay locked until admin enables.

## Apply

1. **Core (required for UI):** `training_ground_season2_core_20261208.sql`  
   — if the full file hit `statement timeout`, run this instead first.
2. **Full / remainder:** `training_ground_season2_20261208.sql`  
   — injury S2 branch + Close Finances maintenance inject (needs 180s timeout).

Admin: **Training Grounds (Season 2)** (`admin_training_ground.html`).

## Ladder (no physios)

| Level | Buy | Maintain / season | Risk |
|-------|-----|-------------------|------|
| None | free | free | 20% |
| Local Field | ₿1m | ₿500k | 17.5% |
| 3G Training Pitch | ₿2.5m | ₿1.25m | 15% |
| Managed Training Ground | ₿7.5m | ₿2.5m | 12.5% |
| Club developed Training facility | ₿15m | ₿3.5m | 10% |

Physios cut up to **−5%** (scaled from today’s ~4.15% ladder) → best case **5%**.

## Club size caps

- Small / low → max 3G
- Medium → max Managed
- Big → Club facility

One purchase per season; may jump to highest allowed tier.

## When enabled

- Injury roll uses training-ground base chance (not season pace / cap of 4)
- 3-match cooldown after an injury
- Close Finances posts **Training ground maintenance**
- Buys post **Training ground purchase**

## When disabled (Season 1 default)

- Stadium / Medical show the ladder and current level (None)
- Buy buttons locked
- Existing injury engine unchanged
- No training-ground maintenance charges
