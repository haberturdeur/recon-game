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
transfers, bandit movement and detection, reports, and discovery standings.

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

- `http://localhost:8787/game/modry`
- `http://localhost:8787/game/cerveny`

The server prints usable LAN addresses at startup. Match data is stored under
`data/demo/`. Set `RECON_DATA_DIR`, `RECON_MATCH_ID`, `RECON_SEED`,
`RECON_CAMP_NODE`, or `PORT` to override the demo defaults.

On startup, an existing running match is recovered in the paused state. The
admin must explicitly resume it.

The admin interface includes a runtime speed selector from 0.25 to 50 TPS. Each
tick still represents one simulated minute; changing TPS only changes how fast
real time drives the simulation. TPS resets to 1 after a server restart.

## Large test map

A deterministic 200 × 200 km road network with 441 junctions and more than 900
road segments is bundled for routing and simulation tests. Start it as a fresh
match with:

```sh
RECON_MAP=large RECON_MATCH_ID=large-test npm start
```

Use a new match ID or data directory when changing maps because a stored match
keeps the immutable map version with which it was created. The large map starts
at `G10-10`; its default hidden camp is `G16-15`.

## Generated organic map

The primary map-generation path creates lakes, mountains, forests, and POIs on
an internal terrain grid. It grows roads between POIs using terrain-aware path
finding: lakes and mountains block roads, forests discourage them, and existing
roads are cheaper so later routes naturally merge into shared trunks. Start the
built-in 200 × 200 km version with:

```sh
RECON_MAP=organic RECON_MAP_SEED=organic-demo \
RECON_MATCH_ID=organic-test npm start
```

Export a generated map as an offline JSON bundle with:

```sh
npm run map:generate -- \
  --seed organic-demo \
  --name "Generovaná krajina" \
  --width 200 --height 200 \
  --grid 61 --pois 40 --center-density-bias 2.2 --loop-ratio 0.32 \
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
or increase it up to `6` for a steeper centre-to-edge density falloff.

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
RECON_MAP_FILE=data/maps/karlstejnsko.json \
RECON_MATCH_ID=karlstejnsko-test \
npm start
```

Once imported, the game needs no internet connection. The admin and team pages
show the road, forest, water, river, and built-area layers beneath the game grid
and live overlays. Use the mouse wheel to zoom and drag to pan. OSM attribution
is displayed under every OSM-backed map.
