# ADR 0001: Local event-sourced TypeScript system

Status: accepted

## Context

The game must run without internet on a laptop or Android device through Termux.
Several organizers connect from phone browsers over a controlled LAN. The server
owns a continuously ticking simulation that must recover safely after a crash,
preserve hidden information, support an omniscient replay, and explain standings
after a match.

The repository has no legacy implementation constraints. The chosen developer
language is TypeScript with Node.js. The requested persistence model is an
append-only JSONL event log with replay and snapshots.

## Decision

Build one local Node.js application with these logical boundaries:

- **Domain engine:** pure TypeScript commands, policies, state transitions,
  geometry-facing ports, and domain events. It has no Czech UI strings, HTTP,
  filesystem, or wall-clock dependencies.
- **Simulation runner:** owns the one-tick-per-second clock, converts elapsed real
  time to simulated time, schedules movement/detection work, and pauses safely.
- **Persistence adapter:** serializes schema-versioned domain events to one
  append-only JSONL stream per match and writes periodic replaceable snapshots.
- **Map/routing adapter:** serves immutable versioned road graphs and implements
  shortest-path, road-position, and distance queries.
- **HTTP application:** provides admin and team-scoped JSON APIs plus responsive
  Czech browser interfaces.
- **Report renderer:** turns structured observations and mission results into
  deterministic Czech story templates.

Use one authoritative writer for a running match. Mutating requests carry
idempotency keys and are serialized through the match runtime. A command is
acknowledged only after its resulting events have been durably appended.

Do not write a `TickAdvanced` event every second. Persist meaningful decisions
and outcomes: accepted orders, random route/delay choices, observations,
discoveries, mission transitions, reports, lifecycle changes, configuration
overrides, and interventions. State movement between meaningful events is
derived from timestamps and locked trajectories.

Use a deterministic seeded pseudo-random generator for live decisions and tests.
Also record consequential chosen outcomes, such as a bandit destination/route or
a successful observation, so replay remains stable if random algorithms or
probability implementations change later.

Snapshots contain the last applied event sequence, simulated clock state,
aggregate state, random-generator state, and a schema version. They are written
atomically and can always be discarded in favor of full event replay.

The application serves static bundled assets and map data itself. It must not
depend on a CDN, remote fonts, online map tiles, hosted database, or external
identity provider at match runtime.

## Initial implementation choices

The exact libraries may be selected during scaffolding, with these constraints:

- Node.js versions available in ordinary laptop environments and current Termux
  must be supported.
- HTTP and UI dependencies must work without native compilation where practical.
- The UI is a responsive TypeScript web client; a service worker is not required
  because the LAN server itself is the offline authority.
- A lightweight spatial index may accelerate proximity queries, but the
  authoritative road graph is a versioned local asset.
- JSONL is the match source of truth. A database may not silently become a second
  authoritative store. Derived indexes or caches must be rebuildable.

## Consequences

### Benefits

- A match is portable as a directory and inspectable with ordinary text tools.
- Crash recovery, audit, standings explanation, and omniscient replay share one
  event history.
- Pure domain logic can be driven by a fake clock and synthetic map in fast,
  deterministic tests.
- The LAN deployment remains independent of internet quality.
- Reporting, detection, pricing, routing, and communication delays can evolve as
  policies without rewriting mission state machines.

### Costs and risks

- Event schema evolution and snapshot migration require explicit discipline.
- JSONL append durability differs across filesystems, especially on Android;
  startup validation and partial-tail handling are mandatory.
- Careless logging could expose hidden information to team APIs. Read models
  must be projected explicitly for admin versus one team.
- Large OSM regions require preprocessing; raw OSM data cannot be used directly
  in the simulation tick.
- Determinism can be lost if domain code reads wall time, uses ambient randomness,
  or depends on unstable iteration order. These inputs must be injected or
  normalized.

## Rejected alternatives

### Hosted server and online map services

Rejected because match runtime must work on a LAN without internet.

### Database as the authoritative event store

Rejected for the initial system because the requested portable JSONL log is
sufficient for the expected one-active-match workload. A rebuildable index may
be introduced later if measurements justify it.

### Persisting every simulation tick

Rejected because it would create large noisy logs and make schema evolution more
difficult. Locked trajectories and timestamps allow state to be derived between
meaningful events.

### Trusting seed-only replay

Rejected because later changes to PRNG consumption, route enumeration, or
detection math could change historical outcomes. Recording consequential choices
provides a stable audit trail.
