import assert from "node:assert/strict";
import test from "node:test";
import { MatchEngine, replayEvents } from "../domain/engine.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import type { DomainEvent, GameConfig } from "../domain/types.js";

async function createEngine(configChanges: Partial<GameConfig> = {}, campNodeId = "E2") {
  const events: DomainEvent[] = [];
  const config: GameConfig = { ...structuredClone(defaultConfig), ...configChanges };
  const engine = await MatchEngine.create({
    id: "test-match", seed: "fixed-seed", map: syntheticMap, config, teams: exampleTeams(), campNodeId,
  }, async (event) => { events.push(structuredClone(event)); });
  return { engine, events };
}

test("patrol is locked, priced for its closed route, discovers camp, and reports on return", async () => {
  const { engine } = await createEngine({ banditCount: 0 });
  await engine.start();
  const mission = await engine.dispatchPatrol("modry", "patrol-modry-1", ["E2"]);

  assert.deepEqual(mission.routeNodeIds, ["C", "E1", "E2", "E1", "C"]);
  assert.equal(mission.travelCost, 8);
  assert.equal(engine.teamView("modry").units.find((unit) => unit.id === "patrol-modry-1")?.status, "mission");

  await engine.tick(400);
  assert.equal(engine.state.discoveries.length, 1);
  assert.equal(engine.teamView("modry").reports.length, 0, "mobile discovery stays buffered");

  await engine.tick(400);
  assert.equal(engine.teamView("modry").units.find((unit) => unit.id === "patrol-modry-1")?.status, "available");
  assert.match(engine.teamView("modry").reports[0]?.bodyCs ?? "", /nalezeno hledané ležení/);
});

test("scout enforces tier stay limit and produces a negative debrief", async () => {
  const { engine } = await createEngine({ banditCount: 0 }, "W2");
  await engine.start();
  await assert.rejects(() => engine.dispatchScout("modry", "scout-modry-1", "E1", 121), /tier limit/);
  const mission = await engine.dispatchScout("modry", "scout-modry-1", "E1", 60);
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  const report = engine.teamView("modry").reports.at(-1);
  assert.match(report?.bodyCs ?? "", /nebylo nic podezřelého/);
});

test("construction respects road deployment range and activates an outpost before builder return", async () => {
  const { engine } = await createEngine({ banditCount: 0, baseDeploymentKm: 25 }, "W2");
  await engine.start();
  await assert.rejects(() => engine.dispatchConstruction("modry", "builder-modry-1", "E2"), /deployment range/);
  const mission = await engine.dispatchConstruction("modry", "builder-modry-1", "E1");
  const build = mission.segments.find((segment) => segment.mode === "build")!;
  await engine.tick(build.endMinute - engine.state.simMinute);
  assert.ok(engine.teamView("modry").stations.some((station) => station.id === mission.outpostId));
  assert.equal(engine.teamView("modry").units.find((unit) => unit.id === "builder-modry-1")?.status, "mission");
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  assert.equal(engine.teamView("modry").units.find((unit) => unit.id === "builder-modry-1")?.status, "available");
});

test("team projections do not expose other teams, bandits, camp, or buffered observations", async () => {
  const { engine } = await createEngine({ banditCount: 0 });
  await engine.start();
  await engine.dispatchPatrol("cerveny", "patrol-cerveny-1", ["E2"]);
  const blue = engine.teamView("modry");
  assert.equal(blue.units.some((unit) => unit.teamId === "cerveny"), false);
  assert.equal(blue.missions.some((mission) => mission.teamId === "cerveny"), false);
  assert.equal("campNodeId" in blue, false);
  assert.equal("bandits" in blue, false);
  assert.equal("earliestDiscoveryMinute" in blue, false);
});

test("team reports strip structured coordinates", async () => {
  const config = structuredClone(defaultConfig);
  config.banditCount = 1;
  config.defaultDetectionCurves.base = [{ distanceKm: 0, probabilityPerHour: 1 }, { distanceKm: 100, probabilityPerHour: 1 }];
  const teams = exampleTeams();
  teams.forEach((team) => { team.detectionCurves.base = structuredClone(config.defaultDetectionCurves.base); });
  const events: DomainEvent[] = [];
  const engine = await MatchEngine.create({id:"privacy",seed:"seed",map:syntheticMap,config,teams,campNodeId:"E2"},async event=>{events.push(event);});
  await engine.start();
  await engine.tick(1);
  const report = engine.teamView("modry").reports[0];
  assert.ok(report);
  assert.deepEqual(Object.keys(report.structured), ["kind"]);
});

test("domain events replay into the same durable state", async () => {
  const { engine, events } = await createEngine({ banditCount: 0 });
  await engine.start();
  const mission = await engine.dispatchScout("modry", "scout-modry-1", "N1", 0);
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  const replayed = replayEvents(events);
  assert.deepEqual(replayed, engine.state);
});
