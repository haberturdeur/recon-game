import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { MatchRuntime } from "../server/runtime.js";

test("JSONL plus snapshot recovery returns a running match as paused", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "recon-game-"));
  const runtime = await MatchRuntime.create(directory, {
    id: "recovery", seed: "seed", map: syntheticMap,
    config: { ...structuredClone(defaultConfig), banditCount: 0 }, teams: exampleTeams(), campNodeId: "E2",
  });
  await runtime.execute((engine)=>engine.depositResources("modra","test_depo","04A1B2C3",1,{provisions:255}));
  await runtime.execute((engine) => engine.start());
  await runtime.execute((engine) => engine.dispatchPatrol("modra", "patrol-modra-1", ["N1"]));
  await runtime.close();

  const recovered = await MatchRuntime.load(directory, "recovery");
  assert.equal(recovered.engine.state.phase, "paused");
  assert.equal(recovered.engine.state.missions.length, 1);
  assert.equal(recovered.engine.state.units.find((unit) => unit.id === "patrol-modra-1")?.status, "mission");
  await recovered.close();
});

test("a partial final JSONL line is quarantined and the valid prefix remains loadable", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "recon-game-"));
  const runtime = await MatchRuntime.create(directory, {
    id: "tail", seed: "seed", map: syntheticMap,
    config: { ...structuredClone(defaultConfig), banditCount: 0 }, teams: exampleTeams(), campNodeId: "E2",
  });
  await runtime.close();
  await appendFile(runtime.store.eventPath, "{\"broken\":", "utf8");

  const recovered = await MatchRuntime.load(directory, "tail");
  const log = await readFile(runtime.store.eventPath, "utf8");
  assert.doesNotMatch(log, /broken/);
  assert.equal(recovered.engine.lastSequence, 1);
  await recovered.close();
});

test("idempotency keys survive event replay", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "recon-game-"));
  const runtime = await MatchRuntime.create(directory, {
    id: "idempotency", seed: "seed", map: syntheticMap,
    config: { ...structuredClone(defaultConfig), banditCount: 0 }, teams: exampleTeams(), campNodeId: "E2",
  });
  await runtime.execute((engine)=>engine.depositResources("modra","test_depo","04A1B2C3",1,{provisions:255}));
  await runtime.execute((engine) => engine.idempotent("start", () => engine.start()));
  await runtime.execute((engine) => engine.idempotent("patrol-order", () => engine.dispatchPatrol("modra", "patrol-modra-1", ["N1"])));
  await runtime.execute((engine) => engine.idempotent("patrol-order", () => engine.dispatchPatrol("modra", "patrol-modra-1", ["S1"])));
  assert.equal(runtime.engine.state.missions.length, 1);
  await runtime.close();

  const recovered = await MatchRuntime.load(directory, "idempotency");
  await recovered.execute((engine) => engine.idempotent("patrol-order", () => engine.dispatchPatrol("modra", "patrol-modra-1", ["S1"])));
  assert.equal(recovered.engine.state.missions.length, 1);
  await recovered.close();
});

test("TPS can be changed while the runtime clock is active", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "recon-game-"));
  const runtime = await MatchRuntime.create(directory, {
    id: "tps", seed: "seed", map: syntheticMap,
    config: { ...structuredClone(defaultConfig), banditCount: 0 }, teams: exampleTeams(), campNodeId: "E2",
  });
  await runtime.execute((engine) => engine.start());
  const before = runtime.engine.state.simMinute;
  runtime.startClock();
  runtime.setTicksPerSecond(20);
  await new Promise((resolve) => setTimeout(resolve, 220));
  runtime.stopClock();
  await runtime.execute(async () => undefined);
  assert.equal(runtime.currentTicksPerSecond, 20);
  assert.ok(runtime.engine.state.simMinute >= before + 2);
  assert.throws(() => runtime.setTicksPerSecond(51), /between 0.25 and 50/);
  await runtime.close();
});
