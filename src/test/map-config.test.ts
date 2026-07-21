import assert from "node:assert/strict";
import test from "node:test";
import { baseRoundTripKm, configForMap, defaultMovementSpeedsForMap, defaultRoundTripRealMinutes } from "../domain/map-config.js";
import { defaultConfig, syntheticMap } from "../domain/synthetic-map.js";
import type { RoadMap } from "../domain/types.js";

test("map config derives movement speeds and scales outpost reach from the base", () => {
  const config = configForMap(syntheticMap, "E2", defaultConfig);
  assert.deepEqual(config.speedKmPerHour,defaultMovementSpeedsForMap(syntheticMap));
  assert.equal(config.baseDeploymentKm,defaultConfig.baseDeploymentKm);
  assert.equal(config.outpostDeploymentKm,Math.ceil(defaultConfig.baseDeploymentKm*3/4));
  assert.equal("banditDestinationMinKm" in config,false);
  assert.equal("banditDestinationMaxKm" in config,false);
});

test("default movement speeds target per-unit round-trip times for each map",()=>{
  const distance=baseRoundTripKm(syntheticMap);
  const speeds=defaultMovementSpeedsForMap(syntheticMap);
  for (const type of Object.keys(speeds) as Array<keyof typeof speeds>) {
    assert.ok(Math.abs(distance/speeds[type]-defaultRoundTripRealMinutes[type])<.02);
  }
});

test("map config accepts every size of connected map without fitting a bandit range", () => {
  const map: RoadMap = {
    id: "small",
    name: "Small",
    defaultBaseNodeId: "a",
    gridCellKm: 1,
    nodes: [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 1, y: 0 },
      { id: "c", x: 2, y: 0 },
      { id: "d", x: 3, y: 0 },
      { id: "e", x: 4, y: 0 },
    ],
    edges: [
      { a: "a", b: "b", distanceKm: 1 },
      { a: "b", b: "c", distanceKm: 1 },
      { a: "c", b: "d", distanceKm: 1 },
      { a: "d", b: "e", distanceKm: 1 },
    ],
  };
  const config = configForMap(map, "a", defaultConfig);
  assert.deepEqual(config.speedKmPerHour,defaultMovementSpeedsForMap(map));
  assert.equal(config.baseDeploymentKm,defaultConfig.baseDeploymentKm);
  assert.equal(config.outpostDeploymentKm,Math.ceil(defaultConfig.baseDeploymentKm*3/4));
  assert.equal("banditDestinationMinKm" in config,false);
  assert.equal("banditDestinationMaxKm" in config,false);
});

test("base covers one third of a large map and outposts cover three quarters of the base",()=>{
  const map:RoadMap={
    id:"long",name:"Long",defaultBaseNodeId:"a",gridCellKm:10,
    nodes:[{id:"a",x:0,y:0},{id:"b",x:100,y:0},{id:"c",x:200,y:0},{id:"d",x:300,y:0}],
    edges:[{a:"a",b:"b",distanceKm:100},{a:"b",b:"c",distanceKm:100},{a:"c",b:"d",distanceKm:100}],
  };
  const config=configForMap(map,"d",defaultConfig);
  assert.equal(config.baseDeploymentKm,100);
  assert.equal(config.outpostDeploymentKm,75);
});
