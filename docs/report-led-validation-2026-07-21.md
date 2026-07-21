# Report-led strategy validation — 21 July 2026

> Historical validation record. Its 8/6 opening outpost cost and the older
> Strength-capacity enchantment price have since been replaced; rerun this
> validation before treating its solve rates as evidence for current defaults.

## Current high-output revision

The current profile retains the 15-provisions/15-silver opening chest and zero
opening hide/lumber. Mining uses three runners, a 15-second one-way loop, and
the scaled firmware coefficients. Outposts cost 15 silver, 30 hide, and 20
lumber before the 1.40 multiplier.

Three 30-camp batches (`fast-loop-a`, `fast-loop-b`, and `fast-loop-c`) solved
30/30, 30/30, and 29/30. Their median discovery times were 13.2, 18.2, and 16.9
minutes; p90 values were 37.8, 37.5, and 30.3 minutes; and mean mission counts
were 4.6, 4.5, and 4.2. This is 89/90 solved overall. The deliberately generous
late economy may leave teams with substantial unused resources.

## Decision

Use the report-led strategy and target-game defaults below for the first live
calibration:

- 36 bandits;
- 15 provisions and 15 silver physically preloaded into every DEPO;
- progressive scout prices of 5, 6, 7, 8, 9, 10 silver and patrol prices of
  6, 7, 9, 10, 12 silver;
- scout/patrol travel rates of 0.03/0.04 provisions per kilometre;
- progressive outpost prices of 8/6, 11/8, and 16/12 hide/lumber;
- 35 km scout confirmation radius;
- 100 km deployment from the base and 75 km deployment from an outpost;
- permanent outpost camp search within 25 km and bandit detection out to 55 km.

The reference strategy builds no evidence patrol by default. It has no
artificial outpost-count limit: exact timed mining deposits and progressive
construction prices determine how many it can afford. It combines road
direction with truthful fresh or weary clues, waits for three clues, and
confirms up to four high-posterior regions. A later wave requires at least one
new clue. Negative confirmations remove their covered candidates.

## Physical coupling

The mining model uses six teams, three runners per team, three shared mines per
resource, 60 seconds of one-way travel, five seconds at DEPO, the candidate
firmware's no-pity mining rules, and the real on-card Enchanter payment. Every
reconnaissance trial receives its own integer resource deposits at the exact
simulated DEPO arrival times; no final balance is smoothed over the match.

The original `data/maps/candidate-1.json` was not committed because `data/` is
ignored. The reproducible fallback uses seed `candidate-1`, 200 × 200 km, grid
151, and 40 POIs with the generator settings in the target-run runbook. Results
must be rerun with `RECON_TARGET_MAP` when the original frozen map is recovered.

## Results

The selected configuration was run on three sets of 30 matched camp placements.
All runs lasted at most 90 real minutes at the live-game speed of 1 TPS.

| Seed | Solved | Median | p90 | Missions | Clues |
| --- | ---: | ---: | ---: | ---: | ---: |
| `final-a` | 28/30 | 35.5 min | 72.8 min | 3.3 | 18.6 |
| `final-b` | 30/30 | 15.9 min | 74.5 min | 2.8 | 12.8 |
| `final-c` | 28/30 | 14.7 min | 71.2 min | 3.0 | 17.4 |

Aggregate solve rate is 86/90. Every batch meets the 90% solve target, remains
below the 90-minute tail limit, and averages within the intended two-to-six
mission range. The half-map base radius compensates for the shorter outpost
step without changing the progressive economy or reconnaissance radii.

## Exhaustive-search control and economy

The previous systematic-coverage control used the former 120 km outpost radius,
so its result is no longer directly comparable and must be rerun before using it
as a control. The 1.15× scout and 1.40× outpost curves still penalize blind
breadth while retaining an affordable first mission and the 8-hide/6-lumber
first outpost as the expansion investment.

Reproduce one batch with:

```sh
RECON_TUNING_FINAL=1 \
RECON_TUNING_TRIALS=30 \
RECON_TUNING_SEED=final-a \
npm run prototype:tuning
```
