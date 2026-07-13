import assert from "node:assert/strict";
import test from "node:test";
import { mapSvg } from "../client/shared.js";
import { MatchEngine } from "../domain/engine.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";

test("omniscient map renders active mission units at interpolated positions", async () => {
  const engine = await MatchEngine.create({
    id: "map-rendering",
    seed: "seed",
    map: syntheticMap,
    config: { ...structuredClone(defaultConfig), banditCount: 0 },
    teams: exampleTeams(),
    campNodeId: "E2",
  }, async () => undefined);
  await engine.start();
  await engine.dispatchScout("modry", "scout-modry-1", "N1", 0);
  await engine.tick(30);

  const svg = mapSvg({
    map: engine.state.map,
    stations: engine.state.stations,
    routes: engine.state.missions.map((mission) => mission.routeNodeIds),
    adminState: engine.state,
  });

  assert.match(svg, /data-mission-unit="mission-/);
  assert.match(svg, /class="unit unit-scout"/);
});
