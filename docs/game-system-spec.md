# Recon Game system specification

Status: agreed baseline for implementation

## 1. Product intent

Recon Game is a competitive, non-adversarial reconnaissance game for two to
eight teams. All teams operate in the same simulated world but cannot see,
block, attack, or otherwise affect one another. They share no intelligence.

Players use physical cards and offline mining, DEPO, Enchanter, and initializer
boxes alongside an unlabeled printed field map. They discuss strategy, point to
desired locations, and manually mark reports. One organizer per team enters
orders in a private phone interface; the team's DEPO displays generated Czech
sighting reports directly. A game master operates an omniscient admin interface.

The objective is to discover a hidden bandit camp on the road network. The
system records each team's earliest discovery time and assigns ranks, but the
match continues until the game master ends it. Exact ties share a rank.

Physical DEPO chests are authoritative for resource inventories and payment;
the server mirrors their balances, reserves accepted costs, and requests only
withdrawals. Mobile units are single-use purchases.

## 2. Experience and timing

- Simulation is authoritative, continuous, and processed at 1 tick per real
  second.
- The default time scale is 1 real minute to 1 simulated hour. One tick therefore
  advances one simulated minute.
- Live time scale is fixed once a match begins.
- Time is presented as numbered story days and time of day, for example
  `2. den, 14:37`, rather than as a calendar date.
- A match is balanced for 90–120 real minutes but has no automatic time limit.
- Travel is continuous at an effective average speed; rest and overnight stops
  are abstracted into that speed.
- A representative full map is roughly a few days' horseback travel across.
  Map size and unit speeds should be calibrated so a fast unit could traverse
  approximately three map widths in a two-hour match.
- The game master can pause and resume. On shutdown or crash, simulated time
  remains paused at the last durable state until the game master explicitly
  resumes.

## 3. Roles and visibility

### Players

Players see only a printed map. They give orders by pointing to locations; they
do not use exact coordinates. They interpret verbal reports and mark their own
map.

### Team organizer

An organizer opens `/game/<team_color>` on a phone over the controlled LAN. No
authentication or PIN is required. The organizer can:

- enter and confirm orders for that team;
- choose mission origins;
- see that team's known outposts, locked mission routes, departure times, and
  expected return times;
- receive private reports in an inbox;
- mark reports `new`, `read`, and `verbally delivered`.

The organizer cannot see bandits, the camp, other teams, mobile-unit live
positions, buffered observations, or exact sighting markers. Sighting reports
are text-only.

### Game master

The unauthenticated `/admin` interface is omniscient. It can:

- create, configure, start, pause, resume, end, and reveal a match;
- use one full-screen map for setup and live play, with game controls on the
  collapsible left panel and generation settings on the collapsible right panel;
- inspect the camp, bandits, every team, live units, reports, and event history;
- use confirmed, logged emergency interventions;
- curate maps and export printable maps;
- inspect the final omniscient replay.

Emergency controls may cancel missions, reposition or rebuild units, add or
remove bandits, change locked settings, and inject a
Czech organizer report. Corrections append compensating events; persisted
history is never rewritten.

## 4. Map model

### Curated maps

A match chooses a versioned curated map. Version one starts with one bundled
synthetic map; the complete product includes an in-application map workshop.

The workshop must:

1. let the game master select a geographic area;
2. obtain and cache OSM data with as little manual work as possible, while
   retaining local `.osm.pbf` upload as a fallback;
3. filter traversable ways;
4. allow road segments to be disabled, added, or reconnected;
5. configure playable bounds, default central base, physical grid size, and
   print styling;
6. validate graph connectivity;
7. publish an immutable, versioned, offline map bundle.

The initial traversable-way policy includes roads, ordinary service roads,
tracks, and bridleways that are plausibly usable on horseback. It excludes
motorways, steps, indoor paths, private-access ways, and ferries. Modern one-way
and speed classifications do not affect routing. Curators may override the
filter.

### Geometry and routing

- Everything that can be placed or moved occupies the road graph: the central
  base, hidden camp, outposts, units, and waypoints.
- A valid position may lie anywhere along a road edge, not only at a junction.
  Routing inserts an internal split point when necessary.
- Player and logistics routes minimize road distance. Road class and surface do
  not change speed or route weight in version one.
- Deployment limits and travel price use shortest road-network distance.
- Detection uses straight-line geographic distance and accumulated exposure.
- Terrain, elevation, vegetation, weather, and line of sight do not affect
  version-one detection, but detection remains a replaceable policy.

### Visible map

The map uses a high-contrast, low-ink field-map style: off-white background,
dark roads, muted water, light forest and terrain fills, strong grid lines, and
a distinctive central-base symbol. It shows settlements, water, forest, and
major terrain shapes, but removes all real-world place names, road names, road
numbers, shops, transit stops, building footprints, and incidental points of
interest.

The grid has a configurable physical cell size in kilometres and a stored
origin. The phone map and printed output use identical bounds, projection,
styling, and grid settings. PDF export supports both single-sheet and tiled
multi-page output with configurable paper size and orientation.

### Central base and camp setup

Each curated map provides a validated default central-base position near its
visual and graph center. During match setup the game master may select another
road position, after which camp suggestions are rescored.

The setup UI proposes several valid hidden-camp road positions and lets the game
master add custom candidates. Every candidate receives an explainable hardness
score based initially on:

- road distance from the central base;
- expansion steps needed to reach it with outposts;
- local branching and route ambiguity;
- expected bandit visibility from plausible outpost locations;
- proximity to map boundaries or distinctive bottlenecks.

The game master chooses and locks one location. Simulation-based scoring may be
added after real play data exists.

## 5. Teams, structures, and units

### Privacy and coexistence

Teams have private structures, units, routes, reports, and intelligence.
Different teams may unknowingly place structures or units at the same road
position. No collision, blocking, combat, sabotage, or shared information
exists. Each team has a private copy of the bandit traffic, so bait never
changes another team's observations.

All non-detection capabilities begin equal across teams. Team handicaps affect
only the probability of detecting bandits.

### Central base

The central base is each team's initial station. It:

- has a configurable construction deployment limit measured by road distance;
- continuously detects bandits like an outpost;
- guarantees camp discovery within its configured camp-search radius;
- reports its observations immediately.

Its deployment and search settings may differ from ordinary outposts.

### Outpost

An outpost is the single combined forward-base and observation structure. There
is no separate tower or encampment type. Once construction completes, an
outpost:

- is permanently staffed without consuming a reusable unit;
- continuously attempts to detect passing bandits;
- reports successful sightings immediately;
- guarantees camp discovery within its configured search radius;
- serves as an origin for newly dispatched single-use units;
- extends construction reach by its configured road-distance deployment limit.

### Single-use units

Scouts and patrols are bought as part of each mission order. The player chooses
a friendly base or outpost and a destination or route. Confirming
the order atomically pays the unit's full silver price plus its travel
provisions. The unit starts at the selected station immediately and is removed
when it returns; there is no roster, recruitment queue, reuse, or transfer.

Only stationary scouts at their destination, patrols, and active static
structures perform detection.

## 6. Orders and missions

All mobile orders receive a route, ETA, unit-price, and `travel_cost` quote
before confirmation. Building orders receive an immediate construction quote.
The confirmation screen shows the snapped road positions, full planned route,
origin, mission duration, expected completion/return, and cost. Once confirmed,
an order is locked. Only a logged game-master intervention can change it.

Mobile units do not reveal their live position to team organizers. Merely
passing another friendly outpost does not deliver intelligence; mobile reports
arrive only when the mission completes at its assigned origin.

### Travel pricing

Each unit type has a configurable travel rate. The system charges the
complete locked travel distance, including every route leg and required return:

```text
travel_cost = ceil(total_road_km * rate[unit_type])
```

Rounding happens once, after the whole journey is calculated. The system
deducts the travel provisions and full unit price atomically when the mission is
committed. A rejected or duplicate command consumes nothing.

### Patrol

- Starts and ends at the same chosen station.
- The player chooses road positions by pointing; the organizer approximates
  those positions on the phone and the UI snaps them to the graph.
- A single configured limit controls the number of intermediate waypoints.
- The route is the concatenation of shortest paths from origin through each
  waypoint and back to origin.
- The patrol searches continuously along its route with a fixed guaranteed camp
  sweep radius.
- It probabilistically spots bandits throughout the route.
- All sightings remain buffered until return.

### Scout

- Starts at a chosen station, takes one destination, follows a shortest route,
  stays there for a player-selected duration, and returns to the same station.
- A single configured limit controls maximum on-site stay time.
- It observes nothing while traveling, including while leaving or returning to
  its station. Camp search and probabilistic bandit detection are active only
  during the selected stay at its destination.
- All sightings remain buffered until return.

### Construction

- The player selects a friendly base or outpost as the construction origin.
- The target must be a road point whose shortest route is within that station's
  deployment limit.
- Confirming an outpost atomically consumes its configured hide and lumber
  cost and activates it immediately. No builder unit, travel, or construction
  timer exists.
- Camp discovery by the newly active outpost is immediate.
- A one-use bait is likewise placed immediately within deployment reach.
- When placed, the bait becomes active. The earliest bandit copy
  belonging to that team whose departure has not happened is forced to use one
  deterministically selected active bait as its destination. Assignment
  consumes that bait; the bandit returns to camp normally afterward.

There is no transfer order because units exist only for the duration of their
mission.

## 7. Bandit simulation

The hidden camp is a locked point on the road graph. Bandits are unaware,
non-hostile moving signals: they do not detect units, avoid outposts, attack,
change behavior after sightings, or relocate the camp.

A match has a configurable fixed pool of bandit templates. Every team receives
its own private copy of each template. Without bait, corresponding copies use
identical destinations, routes, and timing, keeping traffic equally difficult
for every team. At the beginning of a match, the configured initially active
share starts at geographically distributed road nodes and travels toward the
camp, giving teams useful early returning traffic to observe. A logical bandit
does not begin its next journey until every
team copy has returned from the current one; its shared rest interval begins at
the latest return time. Initial departures are staggered. Each bandit copy
repeatedly:

1. waits at camp for a randomized configured rest interval;
2. chooses an eligible random destination within configured minimum and maximum
   road distance, unless an active bait forces the next departure to that bait;
3. travels there along a weighted-random near-shortest route;
4. pauses briefly;
5. returns to camp, potentially by a different near-shortest route.

One bandit copy is one group. Bandit count is per team. The initially-active
share, effective speed,
destination range, route variation, endpoint pause, and camp rest range are
match settings. The default pool contains 36 bandits. By default all begin at
distributed road nodes and return toward the camp; any remainder depart from
the camp at twenty-minute simulated intervals.

## 8. Detection and discovery

### Bandit detection

Version-one detection depends only on straight-line distance and exposure time.
Each team has separate configurable curves for static structures, patrols, and
scouts. A curve is a list of distance/probability points where probability means
the chance of detection during one simulated hour of continuous exposure at
that distance. The engine interpolates the curve and converts it to an
accumulating per-tick hazard, so results are not artifacts of tick frequency.
Probability reaches zero beyond the final range point.

Team handicaps change these probability curves only. Successful report
precision, speed, camp-search radius, costs, and unit capability remain
equal.

A given source may successfully report a given bandit at most once per complete
bandit out-and-back journey. This suppresses repeated tick-level sightings while
allowing other sources to observe that bandit independently.

A successful sighting can also include a truthful visual clue about the journey
leg. A rested, freshly provisioned traveller is moving away from the camp; a
weary, travel-stained traveller is returning toward it. The default reports this
condition for roughly two thirds of moving sightings. Other sightings omit the
condition rather than supplying false evidence, and a paused traveller has no
condition clue.

Detection is implemented behind a policy boundary so terrain, weather,
line-of-sight, or other models can be added without changing mission logic.

### Camp discovery

Camp discovery is guaranteed, never probabilistic, when the camp falls within:

- the moving sweep radius of a patrol;
- a scout's on-site search radius while it is staying at its destination;
- the active search radius of the central base or a completed outpost.

For a mobile source, the discovery event is timestamped at the exact simulated
encounter time but remains buffered until mission return. A static source reports
immediately. Standings use the encounter timestamp, not report delivery time.

Only a team's earliest discovery affects ranking. Later discoveries may still
produce reports and appear in history. Teams continue operating after discovery.
The match continues until the game master manually ends it.

Within a tick, geometry resolves fractional encounter times. Exact equal
timestamps share a rank; event processing order never breaks a tie.

## 9. Intelligence reports

All product-facing reports are deterministic Czech templates generated from
structured English domain data. Domain logic never stores Czech prose as the
only representation of an observation.

A bandit sighting contains internally:

- observation timestamp;
- source and source type;
- approximate road position;
- instantaneous travel direction;
- an optional truthful fresh-or-weary journey-condition clue;
- the two ends of the road segment occupied at the instant of detection;
- bandit journey reference;
- delivery policy and delivery timestamp.

It does not expose a persistent bandit identity or continued tracking.

The Czech rendered report identifies a location using:

- grid cell;
- a descriptive nearby junction, not a printed technical ID;
- road distance from that junction rounded to the nearest kilometre;
- one of eight compass directions;
- the grid cells joined by the observed road segment;
- narrative approximation language.

If several junctions match in a cell, the description adds a relative qualifier
such as northernmost. Real-world names are never used. Report accuracy is the
same for all teams.

Static structures create immediate individual sighting reports. A returning
patrol or scout creates one debrief containing all buffered sightings in
chronological order and an explicit completion result. A mission with no
sightings still generates a negative debrief. Web report status controls are
optional audit metadata; DEPO delivery does not require a human acknowledgement
and status does not affect simulation outcomes or ranking.

Immediate delivery is implemented as a reporting policy. A future version may
replace it with periodic runners without changing observation or detection
logic.

The validated report-led reference strategy models a competent team rather
than automating player decisions. It builds observation outposts whenever its
realistically timed mined resources can pay the progressive construction price,
combines truthful road direction and fresh/weary clues multiplicatively, and
waits for three clues before confirming the highest-posterior camp region. It
may confirm four regions in the first wave; every later wave requires at least
one genuinely new clue. Completed negative searches are excluded. Scouts and
outposts may originate from any friendly station. Scouts and patrol waypoints
must remain within that station's deployment limit. The central base reaches
at least half of the map's farthest routed distance (100 road km on the
validated target map), with a 45 km minimum. An outpost reaches three quarters
of the central base's deployment limit, rounded up (75 road km on the validated
target map).

## 10. Match lifecycle and results

The normal lifecycle is:

```text
draft --start as new archive--> running <-> paused -> ended -> revealed
any saved state --new preparation--> new draft
```

There is one admin start action and no organizer readiness gate or countdown.
That action creates a uniquely identified match archive and atomically stores
and locks the map currently previewed in the generator together with its
movement-speed configuration; there is no separate map-acceptance step.
Map generation itself is explicit rather than slider-driven. The last successful
preview and its generator settings are stored with the match and restored when
the admin interface is reopened; start and balance simulation reuse it without
running the generator again.
Only one match ticks at a time, but the installation stores multiple match
archives.

The admin UI lists saved matches and can switch the active runtime between them;
switching away from a running match pauses and snapshots it. Creating a new
preparation preserves the previous archive and establishes a separate clean
draft with a new identity and seed. Its previous map preview remains available
as the starting point for the next setup when one was stored.

Normal configuration is locked at start. Logged emergency overrides may change
it during play. Ending stops the simulation; revealing makes the hidden camp,
standings, and omniscient history available. Until reveal:

- each team may learn that it discovered the camp when its report arrives;
- teams never see their current rank or another team's progress;
- organizers never see the exact system camp position.

Replay is omniscient only in version one. It shows the camp, bandits, all teams,
routes, observations, report delivery, interventions, and discovery timing.

## 11. Configuration model

Named reusable presets contain at least:

- simulated starting time and real-to-simulated time ratio;
- effective scout, patrol, and bandit speed;
- patrol waypoint cap and travel-cost rate;
- scout maximum stay time and travel-cost rate;
- scout and patrol full unit prices;
- outpost hide and lumber costs;
- central-base and outpost deployment limits;
- structure, patrol, and scout camp-search radii;
- scout travel versus on-site search radii;
- per-source default detection curves;
- per-team handicap curves or handicap presets;
- bandit pool, destination ranges, route variation, and wait ranges;
- report rounding precision and compass granularity;
- snapshot cadence and operational limits where relevant.

Capabilities, speeds, prices, and search radii are equal across
teams. Only the detection curves are intended as team handicaps. Any emergency
deviation is logged.

## 12. Persistence, recovery, and determinism

The authoritative record is an append-only JSONL domain-event log. Each match
archive contains:

- match metadata;
- immutable curated-map ID and version;
- immutable starting preset plus logged overrides;
- JSONL events with schema versions and monotonic sequence numbers;
- periodic snapshots for fast recovery;
- report records and final standings artifacts as derived/exported data.

Snapshots are disposable accelerators, never a competing source of truth. On
load, the server validates the newest usable snapshot and replays subsequent
events. A corrupt or partial final JSONL line is quarantined and reported rather
than silently accepted.

Random choices use a match-seeded deterministic generator. Consequential random
outcomes are also recorded as domain events, protecting historical replay from
later algorithm changes. Ticks are not individually logged; commands,
decisions, observations, lifecycle transitions, and other meaningful domain
changes are.

Every mutating command has an idempotency key. Commands are validated against a
single authoritative state and append events before acknowledging success.

## 13. Language boundary

- Czech: all admin and organizer UI, validation messages, generated reports,
  PDFs, units, dates/times, and product help.
- English: code identifiers, JSONL event types and fields, configuration keys,
  tests, logs intended for developers, and developer documentation.
- UI text uses localization message keys. Domain events never depend on
  translated display strings.

## 14. First vertical slice

The first runnable milestone uses a bundled synthetic road graph and deliberately
excludes OSM acquisition, PDF export, polished cartography, and the final replay
viewer.

It includes:

1. A TypeScript/Node LAN server with one-second authoritative ticks.
2. JSONL event append, snapshots, restart recovery, seeded randomness, pause,
   resume, and deterministic replay tests.
3. One Czech admin screen and Czech organizer screens for six color teams.
4. Match creation from a preset, one-click start, pause/resume, manual end, and
   hidden final reveal data.
5. Central bases, outposts, single-use scouts and patrols, instantaneous
   construction, locked orders, route previews, ETA, and
   `travel_cost` quotes.
6. Persistent bandit journeys, private probabilistic detection, guaranteed camp
   discovery, buffered mobile observations, immediate static observations,
   Czech story reports, inbox state, and discovery standings.
7. Omniscient admin visibility and a minimal event/replay inspector.
8. Logged emergency overrides sufficient to recover from organizer mistakes.

### Acceptance scenarios

The vertical slice is acceptable when automated tests and a browser walkthrough
demonstrate all of the following:

- Two organizers can concurrently submit private orders without observing one
  another's state.
- A patrol route starts and ends at its selected station, respects its waypoint
  cap, charges its full unit price plus rounded whole-journey cost,
  locks on confirmation, and destroys its unit on return.
- A scout respects its stay-time cap, observes only while on site, and
  remains unable to detect either camps or bandits throughout both travel legs.
- A build cannot target beyond road-distance deployment reach; a valid outpost
  activates immediately and then detects continuously.
- A mobile sighting remains invisible until return and appears in a bundled
  Czech debrief; a static sighting creates an immediate Czech report.
- A no-sighting mobile mission still creates a debrief.
- Detection statistics are invariant, within seeded exact replay, when domain
  calculations are subdivided differently from the public tick.
- The same source does not report the same bandit twice in one bandit journey.
- A camp encounter is recorded at encounter time, delivered according to source
  policy, and ranked independently from delivery time.
- Two exact simultaneous encounters share a rank.
- Teams remain active and can generate later discovery reports after their first
  ranked discovery.
- Pause and crash recovery do not advance simulated time.
- Restart from a snapshot plus JSONL tail produces the same state as full replay.
- Admin intervention appends an auditable compensating event instead of editing
  history.
- Ending and revealing exposes omniscient results only through the admin flow.

## 15. Resource storage and cards

Each team owns one physical DEPO chest. Its persistent counters are
`provisions`, `silver`, `hide`, and `lumber`. Travel consumes provisions;
each dispatched unit consumes its current silver price; bait consumes its fixed
silver price plus one-way travel provisions; outpost construction consumes
silver, hides, and lumber. Prices progress independently per team and purchase type,
rounded to the nearest whole resource: scouts by 1.15×, patrols by 1.20×, and
outposts by 1.40× after every purchase. Admins may change base costs,
multipliers, and per-kilometre travel costs during any match phase. Existing
locked orders retain the cost recorded in their event.

The validated 90-minute target profile starts each physical chest with 15
provisions and 15 silver. Its defaults are 36 bandits; scout prices of
5, 6, 7, 8, 9, 10 silver; patrol prices of 6, 7, 9, 10, 12 silver; travel rates
of 0.03/0.04 provisions per kilometre; bait priced at 5 silver plus one-way
travel at the scout provisions rate; outpost prices of 15/30/20, 21/42/28, and
29/59/39 silver/hide/lumber; and a 35 km on-site scout confirmation radius. The printed map
price card lists these curves. Outposts are
the expensive reconnaissance anchor: they search 25 km for the camp, detect
bandits as far as 55 km, and extend deployment reach to three quarters of the
central base's build radius (75 road km on the validated target map).

The high-output mining profile keeps Strength as the exact capacity of each
resource. Attempts begin every 3 seconds and Intelligence reduces the interval
to 1 second. Success begins at 80%; Luck raises it by 5 percentage points per
level to 100%. Agility expands a 60-second session by 15 seconds per level to
120 seconds and reduces 30-second recovery by 5 seconds per level to zero. The
validated physical loop uses three runners per team and about 15 seconds of
one-way movement between DEPO and the mining area.

Depo boxes do not join the LAN. They connect by USB serial to an organizer PC
and speak the line-oriented `RECON/1` protocol. The organizer opens
`/depo-mux` in a Web Serial capable browser and may attach multiple DEPO ports.
The page batches chest status and withdrawal-confirmation messages through unauthenticated
`POST /api/world/depo-mux`; each
message carries a DEPO ID and receives an independent response, so one bad or
disconnected box does not block the others. Production DEPO firmware contains
no HTTP client, server URL, or Wi-Fi credentials.
The hub assigns every stable DEPO ID to a configured team and retains the
mapping in organizer-browser local storage. Unassigned boxes may report HELLO
but cannot receive server withdrawals. Every successful status response includes the
team ID, display name, and RGB color; the hub sends the ID and color back over
the originating serial port and the box applies them to its display. Only one
main DEPO chest may be assigned to a team. The server mirrors its reported
balance for quoting orders but cannot add resources or replace the balance.

The DEPO stores its balance and revision in NVS. A non-empty card transfers all
four counters into that chest and is cleared transactionally. An empty card
withdraws as much of every resource as possible, independently capped by its
Strength capacity. Card operations are journaled in NVS so an interrupted write
requires the original card and does not credit or debit the chest twice.

When an order is accepted, its event records an idempotent physical withdrawal
request in addition to reserving the mirrored balance. The USB hub delivers one
request at a time. DEPO subtracts it durably, remembers its ID, and reports the
new chest revision and balance. Repeated delivery returns the existing result
without another subtraction.

The same bridge delivers private spotting notifications to the assigned DEPO.
Only reports containing a bandit or camp observation create a popup; negative
debriefs do not. Each notification carries the web report's narrative title and
body. DEPO plays an arrival sound, displays that story in a full-screen popup for
at least ten seconds, scrolls longer bodies through their final line, and only
then acknowledges it. Acknowledgements are event-sourced, so
reconnects and server restarts do not repeat alerts that were already shown.
Alerts are delivered one at a time and never cross team boundaries. No organizer
must monitor the team page to relay a sighting, although the Web Serial hub must
remain connected as the transport.

The card's world payload uses two eight-byte banks. Each bank is:

```text
revision | provisions | silver | reserved | hide | reserved | lumber | reserved
```

The inactive bank's counters are written first and its wrapping revision
byte last. The newer modular revision is authoritative, so interrupted writes
leave the previous bank valid.
The reserved bytes retain the old premium-counter positions. When an older card
is first read, gold is folded into silver, stone and cut stone are folded into
hides, and hardwood is folded into lumber.

## 16. Card Enchanter

The Enchanter is an offline touch-operated box. Presenting a valid player card
shows four upgrade buttons for Strength, Intelligence, Agility, and Luck. Each
button shows the current and next level, the resource price, and the matching
resource balance carried on that card. A choice is disabled and greyed out when
the card cannot afford it or the stat is already 255.

Each successful purchase increases the selected stat by one. Strength costs
provisions, Intelligence costs silver, Agility costs hides, and Luck costs
lumber. The price is the selected stat's current level and does not depend on
Strength or any other stat. Thus upgrading Agility from 5 to 6 costs 5 hides.
A level-zero stat cannot be upgraded because its zero price is not a valid
payment.

Before changing a card, the box persists an NVS transaction journal containing
the card UID and both original bank revisions. It commits the resource deduction
first and the core-stat update second, each through the respective inactive bank.
If power is lost or the card is removed, only that same card can resume the
operation. The recorded revisions and values let the box recognize either
completed stage and avoid charging or upgrading twice.

## 17. Card initialization

Card initialization uses a dedicated firmware image rather than a DEPO mode, so
normal chest operation cannot accidentally overwrite a player card. It forcibly
formats any presented writable Ultralight card with Gwenlian magic `0x47`, format
version 1, a nonzero sequential player number, Strength, Intelligence, Agility,
and Luck at 1, the remaining four core slots at zero, and all four resources at
zero. Existing valid stats, identity, and resources are deliberately destroyed.

The old header is invalidated before both copies of the core and world
transactional banks are written and verified, then the replacement header is
published. The initializer journals the card UID and allocated player number in
NVS before writing. An interrupted operation accepts only that same UID and
advances the persistent player-number counter only after the complete default
payload is readable.

## 18. Deliberately deferred work

- Player-facing software.
- Team authentication on the controlled LAN.
- Combat, blocking, sabotage, bandit reactions, or camp relocation.
- Terrain, road-quality speed, elevation, weather, and line-of-sight detection.
- Delayed outpost reporting runners.
- Team-perspective replay.
- Direct OSM workshop, production offline tiles, and PDF export until the game
  loop is proven on the synthetic map.
- Fictional replacement place names.
