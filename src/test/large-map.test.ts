import assert from "node:assert/strict";
import test from "node:test";
import { MatchEngine } from "../domain/engine.js";
import { shortestDistances, shortestRoute } from "../domain/graph.js";
import { largeSyntheticCampNodeId, largeSyntheticMap } from "../domain/large-synthetic-map.js";
import { defaultConfig, exampleTeams } from "../domain/synthetic-map.js";

test("large synthetic map spans 200 km and is fully connected", () => {
  assert.equal(largeSyntheticMap.nodes.length, 441);
  assert.ok(largeSyntheticMap.edges.length > 900);
  const xs = largeSyntheticMap.nodes.map((node) => node.x);
  const ys = largeSyntheticMap.nodes.map((node) => node.y);
  assert.equal(Math.max(...xs) - Math.min(...xs), 200);
  assert.equal(Math.max(...ys) - Math.min(...ys), 200);

  const distances = shortestDistances(largeSyntheticMap, largeSyntheticMap.defaultBaseNodeId);
  assert.equal([...distances.values()].filter(Number.isFinite).length, largeSyntheticMap.nodes.length);
  assert.ok(Number.isFinite(shortestRoute(largeSyntheticMap, "G0-0", "G20-20").distanceKm));
});

test("large synthetic map can start a populated deterministic match", async () => {
  const events: unknown[] = [];
  const engine = await MatchEngine.create({
    id:"large-map",
    seed:"large-map-seed",
    map:largeSyntheticMap,
    config:defaultConfig,
    teams:exampleTeams(),
    campNodeId:largeSyntheticCampNodeId,
  }, async event => { events.push(event); });

  await engine.start();
  assert.equal(engine.state.bandits.length,defaultConfig.banditCount*engine.state.teams.length);
  assert.ok(engine.state.bandits.every((journey) => journey.routeNodeIds.length > 2));
  assert.ok(events.length >= defaultConfig.banditCount + 2);
});
