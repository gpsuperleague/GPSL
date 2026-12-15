# GPSL Competition Specification

Authoritative design notes from league owner (2026). Implementation should follow this document unless superseded.

**Season rulesets:** each `competition_seasons` row has `ruleset`.

| Ruleset | When | Championship |
|---------|------|----------------|
| **`s1`** | Season 1 (current) | 20 clubs / 38 MDs — **sections below through “Table zone labels” describe s1** |
| **`s2_ch10`** | Next season onward (stamped on `competition_create_season`) | 10 clubs / 27+split — see **Season 2 Championship** |

Do **not** change a season’s ruleset after fixtures are live. Season 1 stays `s1` for the rest of its life.

## Pyramid — Season 1 (`s1`, 60 clubs)

| Tier | Name | Teams | League games |
|------|------|-------|----------------|
| 1 | **SuperLeague** | 20 | 38 (double round-robin) |
| 2 | **Championship A** | 20 | 38 |
| 2 | **Championship B** | 20 | 38 |

**Total:** 60 clubs.

At **season start** (or end — confirm operational preference), all Championship clubs are **randomly assigned** to Championship A or Championship B (not fixed year-to-year).

---

## Season 2 Championship (`s2_ch10`)

Prepared in repo/SQL while Season 1 runs. **Activates only for seasons created after this ruleset patch** (create stamps `s2_ch10`). Super League stays **20 / 38**.

### Pyramid (starts with A/B; C/D later when the pool allows)

| Tier | Name | Teams | League games |
|------|------|-------|----------------|
| 1 | **SuperLeague** | 20 | 38 (unchanged) |
| 2 | **Championship A** | **10** | **31** played (27 + 4) |
| 2 | **Championship B** | **10** (optional until A is full) | same |

Extra owned clubs sit in **standby** / unassigned until more Championship divisions open.

### League programme (each Championship division)

1. **Phase 1 — 27 matchdays:** everyone plays everyone **3 times**. Fixture draw balances home counts as evenly as possible across the season (phase 2 finishes equalisation).
2. **Split lock after MD27:** table freezes into **top 5** and **bottom 5**. Clubs **cannot** move from top half ↔ bottom half for the rest of the season (places 1–5 and 6–10 are closed bands).
3. **Phase 2 — 5 calendar matchdays (28–32):** each half plays a single round-robin (odd group → one bye per round). Each club plays **4** more league games (only vs its half).

### Promotion & playoffs (2 Championship divisions)

| Movement | Rule |
|----------|------|
| **Direct promotion** | **1st** in each Championship division |
| **Championship playoffs** | Places **2–5** per division: semis **2v5** / **3v4** → division final |
| **Championships playoff final** | Division winners (A vs B) |
| **SuperLeague playoff final** | CH final winner vs SuperLeague **16v17** winner (SL side unchanged) |

With only two Championship divisions, direct promotions are **2** (not 4). SL relegation bands stay as Season 1 until a later ruleset revises them or Championship C/D open. Expand to four ×10 later for four direct promotions.

### Prestige cups (Championship, per division)

| Cup | Places |
|-----|--------|
| **Plate** | **1–2** |
| **Shield** | **3–7** |
| **Bowl** | **8–10** |

No Championship **16v17** Shield/Bowl playoff under `s2_ch10`. Super8 / SL Plate bands unchanged.

### Admin ops (Season 2 Championship)

1. Assign **exactly 10** clubs per active Championship division; shuffle/slots use 1–10.
2. **Generate league fixtures** → phase 1 only (27 MDs).
3. After MD27 all played: `competition_lock_championship_split` then `competition_generate_championship_s2_phase2`.
4. Playoffs week uses S2 seeds (direct 1st; PO 2–5).

---

## League points

- Win **3**, draw **1**, loss **0**.
- Tables must show zones and columns:
  - **Direct promotion** spots
  - **Playoff** spots
  - **Prestige qualification** spots (Super8 / Plate / Shield / Spoon — see below)
  - MP, W, D, L, GF, GA, GD, Pts
  - **Form (last 10)** — by **fixture order** (scheduled matchday order), not submission order

---

## Direct promotion & relegation

| Movement | Rule |
|----------|------|
| **Promoted to SuperLeague (direct)** | Top **2** from Championship A + top **2** from Championship B |
| **Relegated from SuperLeague (direct)** | Bottom **3** — places **18, 19, 20** (definite, no further playoff) |
| **Relegated from SuperLeague (playoff loser)** | **Loser** of SuperLeague **16th vs 17th** playoff match |

**Net movement:** 4 clubs leave SuperLeague (3 direct + 1 playoff loser), balanced by 4 direct promotions from the Championships.

| SuperLeague place | End-of-season outcome |
|-------------------|------------------------|
| 1–15 | Remain in SuperLeague (subject to cup runs) |
| **16 vs 17** | One match — **winner** → SuperLeague playoff final; **loser** → **relegated** |
| **18, 19, 20** | **Relegated** to Championship (A or B via season draw) |

---

## Playoffs (league)

### SuperLeague: 16th vs 17th

- **16th** vs **17th** in SuperLeague → single **relegation/promotion playoff** match.
- **Loser** → relegated to Championship immediately.
- **Winner** → **SuperLeague playoff final** vs winner of **Championships playoff final**.

### SuperLeague playoff final

- **Winner of SL 16v17** vs **winner of Championships playoff final**.
- **Winner** → SuperLeague next season.
- **Loser** → Championship (A or B per season draw).

### Championship playoffs (places 3–6 in each division)

Per division (A and B), same bracket:

| Semi-final 1 | Semi-final 2 |
|--------------|--------------|
| 3rd vs 6th | 4th vs 5th |

- Winners → **division playoff final** (Championship A final / Championship B final).
- Winners of division finals → **Championships playoff final** (A winner vs B winner).
- **Winner** of Championships playoff final → **SuperLeague playoff final** (vs winner of SL 16v17).
- All other playoff losers remain in Championship tier (division per draw).

### End-of-season flow (diagram)

```mermaid
flowchart TB
  subgraph sl_out [SuperLeague exits]
    R18[18th relegated]
    R19[19th relegated]
    R20[20th relegated]
    P1617[16th vs 17th]
    P1617 -->|loser| RLOSER[Relegated]
    P1617 -->|winner| SLFIN[SL playoff final]
  end
  subgraph ch_up [Championship route up]
    CHPO[CH 3rd–6th playoffs A and B]
    CHPO --> CHFIN[Championships playoff final]
    CHFIN -->|winner| SLFIN
  end
  SLFIN -->|winner| SLnext[SuperLeague next season]
  SLFIN -->|loser| CHnext[Championship next season]
```

---

## Prestige cups (cup competitions)

Qualification from **final league positions** that season:

| Competition | SuperLeague | Championship (each of A & B) |
|-------------|-------------|-------------------------------|
| **Super8** | Places **1–8** | — |
| **Plate** | Places **9–16** | Places **1–4** |
| **Shield** | — | Places **5–15** + **winners** of Week 11 16th vs 17th playoff |
| **Bowl** | — | Places **18–20** + **losers** of Week 11 16th vs 17th playoff |

### Championship 16th vs 17th (Prestige — Shield/Bowl)

- **16th** vs **17th** in each Championship division — played in **Playoffs week (Week 11)**.
- **Winner** → qualifies for next season **Shield** (with places 5–15).
- **Loser** → next season **Bowl** (with places 18–20 in that division).
- Admin can still record the outcome via playoff qualifier slots until fixtures are auto-generated (Phase 7).

*Note: This is the **Championship** Shield/Bowl playoff — separate from the **SuperLeague** 16v17 relegation playoff.*

### Admin (`admin.html`)

- Prize money for **appearance** and progression: quarters, semis, final (per competition).
- **Instant payout** when round is complete (Prestige cups + League cup).
- **League** prize money: paid **end of season** only.

---

## League cup

- All **60** clubs enter random draw.
- **4** clubs receive a **bye** (admin/configurable).
- Prize money per round — admin controlled, **instant payout** on progression.

---

## Fixtures & calendar

### Generator (`admin.html`)

- Random fixture generator **per season, per division**.
- **Dropdown per position** in each division (manual override / slot assignment).

### Match volume (38 league games)

| GPSL month | Real-world | Matches in month |
|------------|------------|------------------|
| August | Week 1 | **3** |
| September–April | 8 weeks | **4** each |
| May | Week 10 | **3** |
| **Playoffs** | **Week 11** | League playoffs only (not part of the 38) |

**Total league games:** 3 + 8×4 + 3 = **38**.

- **One GPSL month = one real-world week.**
- **May** finishes the league programme (MD 36–38) and the League Cup final.
- **Playoffs (Week 11)** after May locks. End-of-season archive / rollover waits until Playoffs locks.
- Season length with calendar set: **11 UK weeks** (anchor Thursday 19:00 → Playoffs lock = anchor + 77 days).
- **Weather** for each fixture derived from **GPSL month** (gameplay TBD).

### Playoffs week (Week 11) — ties to schedule

| Tie | Purpose |
|-----|---------|
| **SuperLeague 16th vs 17th** | Winner → SL playoff final; loser **relegated** |
| **Championship A & B — places 3–6** | Promotion playoff brackets → division finals → Championships playoff final → SL playoff final |
| **Championship A & B — 16th vs 17th** | **Shield/Bowl prestige playoff** (separate from promotion). Winner → next season **Shield**; loser → **Bowl** |
| **SuperLeague playoff final** | SL 16v17 winner vs Championships playoff winner — SuperLeague place next season |

Suggested pacing in the real week: early — CH semis + both 16v17s (SL + Shield/Bowl A/B); mid — CH division finals; late — Championships final + SL playoff final.

### Cup fixtures

- Separate draws / brackets; not mixed into league generator.

---

## Matchday (owners)

Flow (target UX):

1. **Dashboard → Match Day** — dropdown of **upcoming fixtures** for owner’s club.
2. **Pre-match:** pitch UI — formation, pick players in positions → **match squad** locked for that fixture.
3. **Post-match:** confirm:
   - Who played, goals, assists, **player of the match**, **ratings** per player
   - **Score**
4. Submission → **inbox notification** to opposition → **confirm** or **reject**.
5. On mutual confirm (or admin) → result official → update table, stats, gate receipts.

### Player database / stats

Persist per player:

- Match ratings, **season average**, **all-time** average
- Goals, assists, appearances (league + cups)
- Leaderboards: league top scorer, cup top scorers, assists, etc.

---

## Gate receipts

| Match type | Split |
|------------|--------|
| **Home league** | **100%** home club |
| **Cup** (incl. prestige + league cup) | **50% / 50%** home and away |

Formula inputs (to detail in finance spec):

- Stadium **capacity** (`Clubs.Capacity`)
- **Current league position**
- **Last 5 seasons** history
- **Implemented (Phase 5):** `total_gate = capacity × attendance_rate × ₿20`, `attendance_rate` capped at 95%:
  - Base 55% + position boost (1st ≈ 90% fill, 20th ≈ 55%)
  - +5% boost from avg of last **5** archived final positions (`competition_club_season_archive`)
  - Neutral history (avg 10) when no archive rows

---

## Pages & admin (target)

| Page | Purpose |
|------|---------|
| `fixtures.html` | View fixtures by division / matchday |
| `matchday.html` | Squad selection, result entry, confirmations |
| `progress.html` | Tables, zones, prestige qualification preview, Europe-style labels |
| `stadium.html` | Capacity, gate income context |
| `finances.html` | Balance, ledger (gates, prizes, transfers) |
| `history.html` | Season archives, 5-year record |
| `admin.html` | Fixture gen, cup draws, prize money, season end, playoffs |

---

## Implementation phases (suggested)

1. **Phase 0 — Schema & season** — divisions, `club_seasons`, `seasons`, 60-club registration, championship A/B draw.
2. **Phase 1 — Fixtures** — 38-match calendar, weather month, admin generator + position dropdown.
3. **Phase 2 — Standings & zones** — points table with promotion/playoff/prestige columns + form (last 10 by fixture order).
4. **Phase 3 — Matchday v1** — score submit + inbox confirm/reject (no formation UI yet).
5. **Phase 4 — Player stats** — G/A/apps, ratings, leaderboards.
6. **Phase 5 — Gate receipts & finances ledger** — league home 100%, cup 50/50.
7. **Phase 6 — Prestige cups + League cup** — draws, brackets, admin prize instant payout.
8. **Phase 7 — Playoffs & end of season** — Week 11 calendar + bracket generation (`competition_phase7_playoffs.sql`), owner page `playoffs.html` (League → Playoffs in Week 11), auto Shield/Bowl qualifiers, movements apply after SL final. Next-season division assign still uses movements list + admin setup.
9. **Phase 8 — Matchday v2** — formation / pitch / pre-match squad.

---

## Table zone labels (for `progress.html`)

### SuperLeague (20 teams)

| Places | Zone |
|--------|------|
| 1–8 | Super8 |
| 9–16 | Plate |
| 16–17 | **League playoff** (16v17 — winner → SL playoff final; loser relegated) |
| 18–20 | **Direct relegation** |
| — | Top 2 in each Championship (not on SL table) = direct promotion |

### Championship (each division, 20 teams)

| Places | Zone |
|--------|------|
| 1–2 | Direct promotion to SuperLeague |
| 3–6 | Championship playoffs |
| 1–4 | Plate |
| 5–15 | Shield |
| 16–17 | Shield/Spoon playoff |
| 18–20 | Spoon |

---

## Open clarifications (later)

1. **Championship draw timing:** Start of season only, or re-draw when clubs are promoted/relegated?
2. **Result reject:** Deadline / admin override if opposition never confirms?
3. **SL place 15:** Confirm no playoff involvement (between Plate zone and 16v17 playoff).
4. **Season 2:** When Championship C/D open, confirm four direct promotions and whether SL direct relegation stays at 3.
5. **Season 2 calendar:** Whether Championship MD 28–32 share Super League May/playoffs pacing or use a dedicated CH calendar.

---

## Related repo state (today)

- Transfer market, draft, special auctions: **live**.
- **Phase 0 competition:** `competition_phase0.sql` + `progress.html` + admin season UI.
- **Phase 1 fixtures:** `competition_phase1_fixtures.sql` + `fixtures.html` + admin generator.
- **Phase 2 standings:** `competition_phase2_standings.sql` + `progress.html` (zones, form).
- **Phase 3 matchday:** `competition_phase3_matchday.sql` + `matchday.html` (submit / confirm / reject).
- **Phase 4 player stats:** `competition_phase4_player_stats.sql` + `matchday.html` (squad G/A/rating/POTM on submit) + `league_stats.html` + squad season columns.
- **Phase 5 finances:** `competition_phase5_finances.sql` + `finances.html` + `stadium.html` (gates on confirm; cup split ready).
- **Phase 6 cups:** `competition_phase6_cups.sql` + `cups.html` + admin draws/prizes; league + prestige knockouts.
- **Player contracts:** not implemented — see [`player-contracts-spec.md`](./player-contracts-spec.md).
- `rollover_season` RPC: exists in Supabase for **player/transfer** rollover; separate from competition season activate; should drive contract season tick when built.
- `Clubs.Stadium`, `Clubs.Capacity`: used in gate formula.
