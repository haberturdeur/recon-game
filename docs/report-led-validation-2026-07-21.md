# Report-led strategy validation — 21 July 2026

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
- 45 km deployment from the base and 120 km deployment from an outpost;
- permanent outpost camp search within 25 km and bandit detection out to 55 km.

The reference strategy builds no evidence patrol by default. It constructs at
most two observation outposts, combines road direction with truthful fresh or
weary clues, waits for three clues, and confirms up to four high-posterior
regions. A later wave requires at least one new clue. Negative confirmations
remove their covered candidates.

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
| `final-a` | 29/30 | 58.0 min | 83.3 min | 3.9 | 34.8 |
| `final-b` | 30/30 | 28.2 min | 76.6 min | 3.2 | 19.4 |
| `final-c` | 30/30 | 53.0 min | 72.3 min | 3.3 | 22.0 |

Aggregate solve rate is 89/90. Every batch meets the 90% target, remains below
the 90-minute tail limit, and averages within the intended two-to-six
mission range. On the same `final-a` camps, disabling outposts reduced solve rate
to 7/30; all 23 failures were unreachable from the base. This establishes that
the outpost chain, rather than map-wide base deployment, supplies the reach.

## Exhaustive-search control and economy

The systematic coverage policy now launches scouts from every friendly station
and builds chained outposts whenever they expand guaranteed searchable territory.
With progressive prices it solved 14/30, 22/30, and 18/30 on the same three
batches: 54/90 aggregate versus report-led's 89/90. It also dispatched more
scouts and commonly required a second outpost. The 1.15× scout and 1.40× outpost
curves penalize blind breadth while retaining an affordable first mission and
the 8-hide/6-lumber first outpost as the strong expansion investment.

Reproduce one batch with:

```sh
RECON_TUNING_FINAL=1 \
RECON_TUNING_TRIALS=30 \
RECON_TUNING_SEED=final-a \
npm run prototype:tuning
```
