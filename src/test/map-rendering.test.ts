import assert from "node:assert/strict";
import test from "node:test";
import { detectionCurveSvg, mapSvg } from "../client/shared.js";
import { baseRoundTripKm } from "../domain/map-config.js";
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
  const mission=await engine.dispatchScout("modry", "scout-modry-1", "N1", 0);
  await engine.tick((mission.endsAtMinute-engine.state.simMinute)/4);

  const svg = mapSvg({
    map: engine.state.map,
    stations: engine.state.stations,
    routes: engine.state.missions.map((mission) => mission.routeNodeIds),
    adminState: engine.state,
  });

  assert.match(svg, /data-mission-unit="mission-/);
  assert.match(svg, /class="unit unit-scout"/);
});

test("detection curves render probability alpha at true map distances",()=>{
  const svg=detectionCurveSvg({x:0,y:0},[
    {distanceKm:0,probabilityPerHour:.8},
    {distanceKm:10,probabilityPerHour:.4},
    {distanceKm:20,probabilityPerHour:0},
  ],"#2563eb","blue-base");
  assert.match(svg,/class="detection-range"[^>]*r="20"/);
  assert.match(svg,/offset="50%"[^>]*stop-opacity="0.152"/);
  assert.match(svg,/class="detection-boundary"[^>]*r="10"/);
  assert.match(svg,/20 km — 0 % za hodinu/);
});

test("base round-trip estimate reaches the furthest routed point and returns",()=>{
  assert.equal(baseRoundTripKm({
    id:"line",name:"Line",defaultBaseNodeId:"B",gridCellKm:5,
    nodes:[{id:"A",x:0,y:0},{id:"B",x:10,y:0},{id:"C",x:25,y:0}],
    edges:[{a:"A",b:"B",distanceKm:10},{a:"B",b:"C",distanceKm:15}],
  }),30);
});
