# Mining-flow prototype notes

Question: how many resources reach a team when the simulation includes real
players, travel, shared mine queues, card capacity, and the mine firmware's
session/recovery behavior?

Confirmed scenario:

> The original 60-second travel and low-output results below are historical.
> Current balance validation uses a 15-second one-way mining loop and the
> scaled firmware coefficients documented later in this file.

- 60 seconds is the estimated one-way travel between the play area and any mine.
- Each player has one card, initially Strength/Intelligence/Agility/Luck 1/1/1/1.
- Each team normally sends three of its five fully viable players as runners.
- DEPO and the single shared Enchanter are effectively instantaneous.
- Runners return through the play area/DEPO between mine visits.
- Runners distribute visits evenly across the four resources.
- The CLI can compare the firmware's guaranteed zero-yield-session award with
  the same system after that pity award is disabled.

Initial result from 250 deterministic trials:

- Three runners produce about 102 resources per team in two hours, approximately
  25 of each resource.
- Mean mine queue is about 5 seconds and p90 about 20 seconds. The twelve mines
  are only about 19% utilized, so travel and available runners dominate.
- One through five runners produce approximately 35, 69, 102, 132, and 160 total
  resources per team, respectively. Increasing production removes players from
  the strategy area almost one-for-one.
- Raising Strength from 1 to 2 increases expected production from about 102 to
  139 resources per team. Raising only Agility or Luck from 1 to 2 has no
  practically visible effect at this time scale.
- With pity disabled, the baseline falls from about 102 to 55 resources per
  team. Luck 1 to 6 raises it only to about 57, showing that the 1-to-255 scaling
  remains too shallow even after pity is removed.
- Pity reverses Agility's value at low Strength: Agility 1 to 6 lowers expected
  production from about 102 to 99 because it postpones the guaranteed award
  from roughly 30 to roughly 32 seconds. Without pity, the same change increases
  production from about 55 to 66 because the longer session permits more rolls.
- Simply deleting pity is therefore not a safe correction. It creates many
  empty returns after a two-minute round trip while leaving one-level Luck
  upgrades almost imperceptible.

Chosen no-pity candidate balance:

> Superseded by the high-output revision below.

- Strength retains per-resource carrying capacity.
- Intelligence removes one second from the eight-second attempt interval per
  level, capped at three seconds.
- Agility adds five seconds to a 30-second session and removes ten seconds from
  120-second recovery per level, capped at 120/30 seconds.
- Luck adds ten percentage points to 30% success per level, capped at 80%.
- With three runners, baseline production is about 74 resources/team. A single
  upgrade produces about 107 for Strength, 87 for Intelligence, 84 for Agility,
  and 87 for Luck. All four stats at level two produce about 187.

Still missing before integration with the reconnaissance simulator:

- Confirmed travel direction/timing and realistic DEPO interaction duration.
- Actual runner allocation behavior and whether players rotate between mines.
- Enchanter count and typical interaction duration.
- Starting chest resources and intended live prices.
- A policy for deciding between upgrades, mining, and returning to team play.

High-output revision:

- Strength remains the exact per-resource capacity.
- Attempts start every 3 seconds; Intelligence reduces that to 1 second.
- Success starts at 80%; Luck adds 5 percentage points per level to 100%.
- Sessions start at 60 seconds; Agility adds 15 seconds per level to 120.
  Recovery starts at 30 seconds and falls by 5 seconds per level to zero.
- The current target run uses three runners, a 15-second one-way loop, five
  seconds at DEPO, and upgrades through level 10 throughout the 90-minute game.
- In 300 mining trials this yields about 1.12 of each resource per team-minute
  without upgrades. Balanced upgrades yield 6.69 provisions, 6.99 silver,
  6.84 hide, and 6.78 lumber per team-minute after their costs.
- With an outpost price of 15 silver, 30 hide, and 20 lumber, three independent
  30-camp batches solved 30/30, 30/30, and 29/30. Their p90 discovery times
  were 37.8, 37.5, and 30.3 minutes, with 4.2–4.6 missions on average.

Inflated-economy experiment:

- One resource chunk is five displayed resources.
- Strength capacity is `10 * 2^(Strength - 1)`, capped at 255.
- Luck no longer changes success probability. Every Luck level after one adds a
  30% chance for another five-resource chunk on each successful attempt.
- This profile exists to test whether multiplicative Strength/Luck synergy is
  useful or becomes the only rational build. It is not a firmware decision.

Team-chest upgrade experiment:

- Deposits now enter an authoritative team chest. An upgrade removes its price
  from that chest, then changes the presenting runner card's live stats.
- The prototype reports gross mining, upgrade spend, remaining chest resources,
  upgrades bought, and final per-card stats separately.
- Prices use `base * 2.5^(current level - 1)`. Purchases stop after minute 60,
  allowing the second hour to reveal whether the investment pays back.
- The conservative default policy buys at most one upgrade per runner return
  and raises that card's lowest stat. Alternative policies concentrate all
  upgrades on one runner or buy only Strength and Luck.
- Without upgrades, the inflated profile produces about 518 resources/team.
- A base price of 20 produces about 971 gross and leaves about 683 after buying
  12.9 upgrades/team. This is cheap enough that upgrading is plainly dominant.
- A base price of 30 produces about 774 gross and leaves about 519 after buying
  8.5 upgrades/team. It is almost exactly mining-economy break-even over two
  hours: teams trade current chest stock for more production without creating
  free net value.
- A base price of 40 produces about 649 gross and leaves about 440 after buying
  5.2 upgrades/team. These upgrades do not repay themselves during this game.
- Concentrating upgrades on one runner does not break the curve. At base 30 it
  produces about 677 gross and leaves 546, less throughput but slightly more
  chest stock than the balanced policy.
- Buying only exponential Strength/Luck is also not a runaway strategy. At base
  30 it produces about 603 gross and leaves 492. Intelligence and Agility remain
  important because travel/session throughput limits how often capacity matters.

Current conclusion: chest payment makes the large prices technically and
economically workable. A provisional 1->2 price of 30 and 2->3 price of 75 per
stat is the safest starting curve in this isolated mining model. The result does
not yet include the reconnaissance game's other sources and sinks, so it should
not be treated as the final live price without integrating those mechanics.

Reconnaissance coupling note:

- Tomorrow's runbook promises a 90-minute game even though the initial physical
  estimate allowed two hours. Upgrade payback must therefore be evaluated at 90
  minutes first.
- The combined prototype feeds mining-derived team income into the existing
  player simulator, which uses the selected candidate map, the real mission
  engine, twelve bandits, and the configured scout/patrol/outpost costs.
- This first coupling smooths each profile's final chest balance over the game.
  It captures the total competition between upgrades and reconnaissance, but
  not the exact timing of individual DEPO deposits.
- At 90 minutes, no-upgrade mining produces about 388 usable resources/team.
  The greedy 30/75 upgrade policy produces about 543 gross but spends about 256
  on upgrades, leaving only about 287 for reconnaissance.
- Therefore 30/75 is mining-break-even only over the earlier two-hour horizon.
  In a 90-minute objective game, automatically prioritizing upgrades is a large
  reconnaissance handicap. Upgrades must be an explicit strategic choice, not
  an automatic recommendation.
- Three one-trial camp seeds all left the random, coverage, and intelligence
  policies unsolved at 90 minutes. No-upgrade teams funded roughly 8-9 missions;
  upgrade-first teams funded roughly 6-7. This sample is too small for a solve
  rate, but the repeated failure is a viability warning that must be separated
  from the unlimited-resource control before changing prices.
- On the first seed, every unlimited-resource control solved: systematic
  coverage found the camp in about 10 minutes, intelligence in about 30, random
  in about 40. The same world failed with mined resources, so the binding
  constraint is the economy rather than an intrinsically unsolvable map.
- Reconnaissance primarily consumes provisions and silver, while the simulated
  teams finish with much larger hide and lumber reserves. Equal production of
  all four resources therefore does not translate into equal strategic value.

Report-led strategy experiment:

- A separate experimental policy now sends at most one mobile mission at a
  time, uses one initial patrol to gather evidence, builds at most two outposts
  from the otherwise underused hide/lumber pool, and then sends short targeted
  scouts. If evidence has not arrived by minute 20 it falls back to searching.
- Fresh/weary direction clues combine multiplicatively across reports, causing
  intersecting evidence to sharpen likely camp candidates. Completed negative
  searches are still removed from consideration.
- The policy is opt-in through `SimulationOptions.policies`, so the existing
  admin simulation and its historical four-policy comparison are unchanged.
- In four sampled camp seeds with no upgrades, report-led solved two and missed
  two, the same tiny-sample solve count as coverage and the old intelligence
  policy. Its successful runs were much more resource-efficient: one mission in
  two easy seeds, while its unlimited-resource control used 1-4 missions rather
  than the old policies' roughly 10-12.
- This validates the staged behavior but not yet a solve-rate improvement. The
  current report format has no bandit journey identifier, so evidence can be
  intersected but not linked into a tracked traveller's route.

Greedy report-led variant:

- The one-mobile-mission limit and two-outpost cap were removed. On every
  decision the policy now buys all useful affordable outposts, optionally buys
  its initial evidence patrol, and then dispatches non-overlapping targeted
  scouts until provisions or silver run out.
- If the patrol is unaffordable, scouts leave immediately instead of waiting to
  accumulate its higher price. Newly arriving reports still update the ranking
  used by later waves.
- Across the same four sampled camps, the greedy variant again solved two and
  missed two under the no-upgrade mining budget. It removed waiting but did not
  improve the tiny-sample solve count. In one harder successful camp it used two
  missions and finished at minute 22 rather than the serial variant's one
  mission at minute 18.
- With unlimited resources it launched 27 non-overlapping actions immediately
  and matched the oracle timing in all four samples. That is the intended
  adversarial upper bound, but it demonstrates that greed can overwhelm the
  information strategy when resources cease to constrain it.

Target-map tuning experiment:

- The selected map has 39 non-base POI camp candidates spread over roughly 200
  km. The default scout radius of 8 km covers exactly one candidate from every
  POI. Increasing it to 10, 12, or even 15 km changes nothing.
- Economy-only changes failed the first three hard camps: a 20/20 starting
  reserve, focused mining, half mobile costs, and combinations funding up to 19
  missions all produced 0/3 solves. The fundamental problem was map scale.
- A 40 km scout radius covers 5.87 candidates on average; 45 km covers 7.26;
  55 km covers 10.03, with every target covering at least four candidates.
- Over 18 matched camps, baseline settings solved 5/18 (28%). A moderate bundle
  of focused provisions/silver mining, a 10/10 starting reserve, scout/patrol
  silver costs 7/10, travel rates .08/.10, and radius 40 solved 16/18 (89%).
- The stronger upgrade-tolerant radius-45 bundle solved 17/18 in its first three
  batches, but later independent samples exposed more misses; its late tail was
  also near minute 83.
- The best scale correction was radius 55 with scout/patrol silver costs 5/8
  and travel rates .06/.07. Using the pessimistic post-upgrade income of .8 of
  each resource per minute, this solved 17/18 camps without starting resources.
- Adding a 10/10 provisions/silver starting reserve solved 18/18 additional
  camps. Across its three six-camp batches, the worst observed p90 was minute
  81.8. A 20/20 reserve also solved 18/18 but did not materially improve the
  tail, so the extra preload is not justified.
- Radius 55 alone with the original prices solved 15/18 and had a batch p90 as
  late as minute 88.7. The cheaper mobile prices are therefore part of the
  safety margin, not merely economy inflation.

The radius-55 recommendation is rejected as a game-design answer despite its
solve rate: it makes each scout cover about ten candidates and allows resources
to substitute for deduction. It remains useful only as evidence that the target
map and default radii are on incompatible scales.

Evidence-gated report-led revision:

- There is no longer a time-based fallback to blind scout coverage.
- The policy greedily builds useful observation outposts and may fund at most
  two evidence patrols while it has fewer than three bandit clues.
- A scout wave unlocks only after at least three clues concentrate the posterior
  to eight or fewer plausible, unsearched candidates. A wave confirms at most
  three top candidates.
- A later scout wave requires at least one genuinely new clue, preventing a rich
  team from exhausting the map after one weak inference.
- The latest revision uses road-topology first-hop evidence rather than straight
  map rays. It requires eight informative fresh/weary clues before the first
  two exact-radius confirmation scouts, then five additional clues per later
  wave, with no more than eight confirmation scouts in total. The scout radius
  remains the original 8 km.
- Three matched six-camp batches produced 18/18 solves with 24 bandits, cheaper
  scout/patrol silver prices of 5/8, travel rates of .06/.07, and a 10/10
  provisions/silver starting reserve. The same 24-bandit profile without the
  reserve also produced 18/18 in those batches; the upgrade-income variant
  produced 17/18. Baseline happened to produce 15/18 in this sample, illustrating
  that the small batches remain seed-sensitive.
- Successful evidence-led runs typically used 2-5 missions and did not unlock
  confirmation searches until reports had accumulated. This is the desired
  behavior: resources accelerate evidence collection but cannot buy blind map
  coverage.
- The provisional live candidate is therefore 24 bandits plus the cheaper
  confirmation prices and travel rates. A 10/10 starting reserve is optional
  insurance, not yet proven necessary. Before treating this as final balance,
  run a larger matched sample and model the exact timing of DEPO deposits rather
  than smoothing final mining income across the game.

Final timed validation:

- Reconnaissance now receives each runner's actual DEPO arrival rather than a
  smoothed final balance. Upgrade-first runners pay the implemented on-card
  full-Strength price before depositing the remainder.
- The original `candidate-1.json` was an ignored runtime artifact and was absent
  from the branch. Validation therefore uses an explicit reproducible fallback:
  seed `candidate-1`, 200 × 200 km, grid 151, and 40 POIs. Supplying
  `RECON_TARGET_MAP` replaces it with the real frozen map.
- Report clues now include the observed road segment. The reference policy
  multiplies road-direction and fresh/weary likelihoods, builds as many
  posterior-directed observation outposts as exact timed mining deposits can
  afford at progressive prices, waits for three clues, confirms four regions,
  and requires one new clue for each later wave.
- The map configuration scales deployment to the farthest road distance. The
  selected economy uses 36 bandits, 45 km scout confirmation, prices 4/6,
  travel rates .03/.04, outposts 5 hide/3 lumber, and a physical 15/15
  provisions/silver opening reserve.
- Three independent 30-camp batches solved 30/30 each. Batch medians were 39.7,
  41.7, and 37.6 minutes; p90 values were 75.3, 50.9, and 53.1 minutes; average
  mission counts were 4.7, 4.3, and 4.2. This meets the ≥90% solve, sub-90-minute
  tail, and 2–5 mission targets on the reproducible candidate.

Outpost-led 1 TPS revision:

> Historical tuning result: the prices below predate the current 30/20 opening
> outpost cost and selected-stat-level enchantment pricing.

- Live validation now runs at 1 TPS. The map-scaled base deployment limit is
  100 road km on the fallback target map;
  an outpost extends reach by 75 road km (three quarters of the base radius,
  rounded up). Scouts and patrol waypoints are
  rejected when their selected origin cannot deploy to them.
- Scouts confirm within 35 km. The more expensive 8-hide/6-lumber outpost
  permanently searches 25 km for the camp and detects bandits out to 55 km.
- Repeat purchases now scale per team: scouts by 1.15, patrols by 1.20, and
  outposts by 1.40, rounded to whole resources. This produces opening curves of
  5/6/7/8/9/10 silver for scouts, 6/7/9/10/12 for patrols, and 8/6 then 11/8
  hide/lumber for outposts.
- With the outpost radius set to three quarters of the 100 km base radius,
  three 30-camp batches solved 28/30, 30/30, and 28/30, with p90 values 72.8,
  74.5, and 71.2 minutes. The 86/90 aggregate meets the 90% solve target.
- The earlier systematic-coverage result used the former 120 km outpost radius
  and is not directly comparable to this configuration.
