# Recon Game

Recon Game is a LAN-hosted, real-time reconnaissance game. Teams command virtual
scouts, patrols, builders, and outposts while the players themselves work from a
static printed map. Their objective is to discover a hidden bandit camp before
the other teams do.

The product UI and generated reports are Czech. Source code, persisted domain
events, configuration keys, and developer documentation are English.

## Current status

The first runnable vertical slice is implemented. It includes the
authoritative simulation, JSONL event log and snapshots, Czech LAN interfaces,
private team projections, scouts, patrols, construction, outposts, recruitment,
transfers, one-use bandit bait, bandit movement and detection, reports, and
discovery standings.
The default world uses twelve bandit copies per team: six begin already spread
along their first journeys, while six depart in twenty-minute simulated
intervals.
An organizer may order a builder to construct bait on a reachable road node.
Each team has private copies of the same baseline bandit journeys. Once active,
bait reroutes only that team's earliest bandit copy that has not departed yet
and is consumed by that assignment; other teams keep the original route. The
logical bandit waits for all team copies to return before every subsequent set
of synchronized departures.

OSM map curation can import an online extract into an offline game bundle.
Printable PDF maps and the polished replay viewer remain deferred as specified.

- [Game system specification](docs/game-system-spec.md)
- [ADR 0001: Local event-sourced TypeScript system](docs/adr/0001-local-event-sourced-typescript-system.md)

## Run locally

Requires Node.js 22 or later. Internet is needed only once to install the
TypeScript development dependencies.

```sh
npm install
npm test
npm start
```

Open `http://localhost:8787/admin`. Team pages are available at:

- `http://localhost:8787/game/cervena`
- `http://localhost:8787/game/zluta`
- `http://localhost:8787/game/modra`
- `http://localhost:8787/game/zelena`
- `http://localhost:8787/game/oranzova`
- `http://localhost:8787/game/fialova`

The server prints usable LAN addresses at startup. Match data is stored in
separate generated directories under `data/`. The admin UI lists saved matches,
switches between them, and creates a separate persisted match whenever
**Spustit hru** is clicked. **Nová příprava** creates a draft without
overwriting an active or completed match. `RECON_DATA_DIR` and `PORT` remain
server settings. `RECON_MATCH_ID` is retained only as a boot-time compatibility
override; normal match selection happens in the UI. The selected match and
completed start/new/load requests are stored in a small runtime registry, so a
restart reopens the same archive and cannot repeat an already completed match
transition.

On startup, an existing running match is recovered in the paused state. The
admin must explicitly resume it.

The admin interface includes a runtime speed selector from 0.25 to 50 TPS. Each
tick still represents one simulated minute; changing TPS only changes how fast
real time drives the simulation. TPS resets to 1 after a server restart.

Each team has one authoritative physical DEPO chest tracking provisions,
silver, hides, and lumber in persistent NVS. The admin's **Sklad a
hospodářství** panel shows the latest chest totals and can change recruitment,
outpost, and travel prices during a running match. Travel spends provisions;
patrol/scout recruitment spends silver; outposts spend hides and lumber.
Open `http://localhost:8787/depo-mux` in a Web Serial capable browser on the
organizer PC. DEPO boxes communicate only
over USB; the page connects one chest per team, assigns every stable DEPO ID,
and forwards status, withdrawal requests, and confirmations through
`POST /api/world/depo-mux`. Mined resources are deposited directly from cards
into the chest. Presenting an empty card fills every resource independently up
to that card's Strength capacity and the amount available in the chest. Game
orders create idempotent physical withdrawal requests; the server never credits
card deposits or overwrites the chest balance. The assignment is retained in browser local storage.
Status replies include the selected team's color, which is applied to
the physical box display. New bandit and camp sightings are also delivered with
the same narrative title and body as the web report. DEPO plays an arrival sound
and shows each popup for at least ten seconds, scrolling longer stories before
acknowledgement, one at a time, so no organizer needs to
watch the team web page and relay them manually. The USB hub page still provides
the technical serial bridge to the server. The local LAN storage endpoints
intentionally require no authentication.

The separate offline Enchanter box upgrades the four stats stored on a player
card. It presents Strength, Intelligence, Agility, and Luck as touch buttons,
greys out unaffordable or maxed choices, and shows each price against the
resources currently carried by the card. Strength spends provisions,
Intelligence spends silver, Agility spends hides, and Luck spends lumber. Each
upgrade adds one stat point and costs the card's full per-resource carrying
capacity, equal to its current Strength. Card writes are journaled so an
interrupted upgrade resumes on the same card without charging twice. Cards with
zero Strength cannot be enchanted.

A separate Card Initializer firmware forcibly prepares player cards without
adding an overwrite mode to DEPO. It assigns persistent sequential player
numbers, starts all four stats at 1, clears resources, and writes both
transactional banks before publishing the Gwenlian header. Interrupted
formatting resumes on the same card. Already-valid cards are deliberately
overwritten, including their stats and resources.

During preparation, **Rychlosti pohybu** configures separate movement speeds
for scouts, patrols, builders, and bandits in kilometres per simulated hour.
It appears below the generated-map preview. New defaults are derived from that
map's round trip from the central base to the furthest reachable road node. At
1 TPS the target real durations are 3.5 minutes for scouts, 4 for patrols, 5
for builders, and 6 for bandits. The panel also estimates simulated and real
travel time at the selected TPS, highlights estimates over five real minutes,
and allows manual overrides. Speeds become locked when the match starts and
are persisted in the event log.

The setup page also includes **Simulace hráčů** below movement speeds. It runs
the current generated map through an omniscient lower bound, random orders, a
deterministic coverage heuristic, and a report-analysis strategy using the real
mission engine. The latter reweights plausible camp locations from delivered
bandit sightings using only their approximate map cell, direction, and the
geographic scale of the map. Before sightings arrive it favors
high-traffic outpost sites, recruits up to three extra builders, and leaves
scouts on site for their tier's full observation time. A zero report count is
kept as a legitimate result when the configured detection curves produce no
sightings. Camps are
sampled uniformly from eligible POIs, and every strategy receives the same
camp sequence. The simulated team starts with an empty resource store and
continuously earns provisions, silver, hides, and lumber according to each
configured comparison scenario. Missions,
construction, and recruitment use the same atomic resource allocation as the
real game. Every run also includes an unlimited-resource control. Every ten
real minutes the strategy may attempt to recruit another unit; the current
coverage policy chooses another scout. Results form a grid of resource-income
scenarios versus median solve time; hovering or focusing a cell reveals solve
rate, percentiles, range, per-resource spending and balances, purchases,
mission count, and bandit reports used by the strategy. The report-analysis strategy may also build bait at an
active outpost; simulator tooltips report how many baits were completed.

## Large test map

A deterministic 200 × 200 km road network with 441 junctions and more than 900
road segments is bundled for routing and simulation tests. Start it as a fresh
match with:

```sh
RECON_MAP=large npm start
```

This bootstrap setting is used when the data directory contains no saved match.
After that, select matches and prepare new games in the admin UI. The large map
starts at `G10-10`; its default hidden camp is `G16-15`.

## Generated organic map

The primary map-generation path creates lakes, mountains, forests, and POIs on
an internal terrain grid. It grows roads between POIs using terrain-aware path
finding: lakes and mountains block roads, forests discourage them, and existing
roads are cheaper so later routes naturally merge into shared trunks. Start the
built-in 400 × 400 km version with:

```sh
RECON_MAP=organic RECON_MAP_SEED=organic-demo npm start
```

The admin page uses one full-screen map for both preparation and the live
omniscient view. Game controls and status use a collapsible left panel; map
generation, movement settings, and simulation use a collapsible right panel.
Map markers retain a minimum screen size when zooming out.
While a match is in preparation, one panel contains **Generátor mapy**. Its
default is the original dense `organic-demo` preset: 400 × 400 km, 500 POIs,
and routing grid 301.
Changing sliders does not run the expensive generator. **Vygenerovat mapu**
explicitly creates and stores a new preview beside the match data; reopening the
admin page restores that map and its settings. **Spustit hru** locks the stored
preview and visible movement speeds into a new uniquely identified match,
without regenerating it. The preview can also display each team's base, outpost,
stationary scout, or patrol detection curve at true map scale; fill alpha represents the
probability of detection per hour. Move the cursor over the map, or tap it on a
touch device, to position the detection probe.

Export a generated map as an offline JSON bundle with:

```sh
npm run map:generate -- \
  --seed organic-demo \
  --name "Generovaná krajina" \
  --width 400 --height 400 \
  --grid 301 --pois 500 --center-density-bias 2.2 --loop-ratio 0.32 \
  --third-connection-ratio 0.35 \
  --lakes 3 --mountains 5 --forests 11 \
  --road-reuse 0.38 --forest-cost 1.65
```

The internal grid is not exposed as hundreds of placement choices. Degree-two
grid cells collapse into road geometry, leaving only POIs, junctions, and dead
ends as placeable nodes. The generator guarantees connectivity, and displayed
routes, units, and bandits follow the visible road geometry. Change the seed to
produce another candidate while keeping all other parameters stable. POIs are
packed more tightly around the central base and become progressively farther
apart toward the map edges. Set `--center-density-bias 0` for uniform spacing,
or increase it up to `6` for a steeper centre-to-edge density falloff. After
the main road network is built, `--third-connection-ratio` selects that share
of two-road POIs and gives each a new third exit; use `0` to disable the pass.

## OpenStreetMap map

Import a real region once while internet access is available:

```sh
npm run map:import -- \
  --bbox 49.925,14.165,49.955,14.215 \
  --name Karlstejnsko \
  --id karlstejnsko \
  --min-dead-end-km 0.2
```

The bounding box order is `south,west,north,east`. The importer downloads roads
and useful geographic context, builds a simplified routing graph, and stores the
full display geometry in `data/maps/karlstejnsko.json`. Public Overpass servers
are suitable for moderate test regions; large production maps will need a local
OSM/PBF import backend.

By default the importer prunes dead-end branches up to 200 metres while
preserving short roads that connect other roads. Change `--min-dead-end-km` to
tune dead-end pruning for a particular map; set it to `0` to disable pruning.

Start a fresh match from the downloaded map:

```sh
RECON_MAP_FILE=data/maps/karlstejnsko.json npm start
```

Once imported, the game needs no internet connection. The admin and team pages
show the road, forest, water, river, and built-area layers beneath the game grid
and live overlays. Use the mouse wheel or a two-finger pinch to zoom and drag to
pan. OSM attribution is displayed under every OSM-backed map.

Before changing either web interface, read the shared [UI rules](docs/ui-rules.md)
for spacing, responsive behavior, and map-interaction requirements.
