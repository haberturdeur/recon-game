# ADR 0002: Compact storage and incremental live projections

Status: accepted

## Context

Generated maps and locked bandit trajectories are large. Embedding either in
every reset, map-configuration, snapshot, or live-state response caused match
files and repeated LAN traffic to grow by megabytes without adding information.
The road graph is immutable during play, while most browser updates change only
the simulated minute and moving positions.

## Decision

- Store each road graph once as a Brotli-compressed, SHA-256-addressed asset.
  Events, snapshots, and saved previews refer to that asset by hash and map ID.
- Keep locked bandit route node IDs in events, but derive their trajectory
  segments from the referenced road graph, configured speed, and timestamps.
  This preserves deterministic replay without duplicating geometry.
- Write version 2 snapshots without the road graph and without derived bandit
  segments. Continue reading version 1 snapshots and legacy event encodings.
- After a legacy stream has replayed successfully, atomically rewrite its
  equivalent compact encoding. The event order, sequence numbers, types, and
  consequential decisions remain unchanged.
- Serve the immutable map separately with Brotli or gzip content encoding and a
  one-year immutable cache policy.
- Deliver live changes over server-sent events. A domain event sends a fresh
  scoped read model; an ordinary clock tick sends only time and moving points.
  Retain compact HTTP state endpoints as a reconnect fallback.
- Enforce size budgets in integration tests for admin/team read models,
  compressed maps, snapshots, resets, and bandit events.

## Consequences

Large maps are paid for once per distinct content hash, old match directories
shrink on their next successful load, and a normal tick no longer transfers or
parses the whole match. Historical replay remains based on recorded routes and
outcomes rather than on current routing or random-number behavior.

The map asset directory is part of its match directory so a match remains
portable. A missing, corrupt, or hash-mismatched referenced asset prevents
replay instead of being masked by duplicated map copies. The browser-facing map
projection omits the hidden default camp node.
