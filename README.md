# Recon Game

Recon Game is a LAN-hosted, real-time reconnaissance game. Teams command virtual
scouts, patrols, builders, and outposts while the players themselves work from a
static printed map. Their objective is to discover a hidden bandit camp before
the other teams do.

The product UI and generated reports are Czech. Source code, persisted domain
events, configuration keys, and developer documentation are English.

## Current status

The first runnable synthetic-map vertical slice is implemented. It includes the
authoritative simulation, JSONL event log and snapshots, Czech LAN interfaces,
private team projections, scouts, patrols, construction, outposts, recruitment,
transfers, bandit movement and detection, reports, and discovery standings.

OSM map curation, printable PDF maps, and the polished replay viewer remain
deferred as specified.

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
