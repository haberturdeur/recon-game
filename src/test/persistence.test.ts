import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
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
  await runtime.execute((engine)=>engine.syncResourceChest("modra","depo_modra",1,{provisions:255,silver:0,hide:0,lumber:0}));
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
  await runtime.execute((engine)=>engine.syncResourceChest("modra","depo_modra",1,{provisions:255,silver:0,hide:0,lumber:0}));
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

test("new persistence stores maps once and keeps map and bandit geometry out of JSONL and snapshots",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"recon-compact-store-"));
  const runtime=await MatchRuntime.create(directory,{
    id:"compact",seed:"seed",map:syntheticMap,
    config:{...structuredClone(defaultConfig),banditCount:2},teams:exampleTeams(),campNodeId:"E2",
  });
  await runtime.execute(engine=>engine.start());
  await runtime.execute(engine=>engine.end());
  await runtime.execute(engine=>engine.resetForNewGame(exampleTeams()));
  await runtime.close();

  const rawLog=await readFile(runtime.store.eventPath,"utf8");
  const rawEvents=rawLog.trim().split("\n").map(line=>JSON.parse(line) as {type:string;payload:Record<string,unknown>});
  assert.doesNotMatch(rawLog,/"segments"/,"locked bandit routes must not repeat derived segments");
  assert.ok(rawEvents.every(event=>event.type!=="match.created"||"mapRef" in event.payload));
  const banditEvents=rawEvents.filter(event=>event.type.startsWith("bandit.")||event.type==="bait.assigned");
  assert.ok(banditEvents.length>0);
  assert.ok(banditEvents.every(event=>Buffer.byteLength(JSON.stringify(event))<5_000),"bandit event exceeds its payload budget");
  const reset=rawEvents.find(event=>event.type==="match.reset")!;
  assert.ok(JSON.stringify(reset).length<20_000,"reset event must reference, not embed, the map");

  const snapshot=JSON.parse(await readFile(runtime.store.snapshotPath,"utf8")) as {schemaVersion:number;mapRef?:unknown;state:Record<string,unknown>};
  assert.equal(snapshot.schemaVersion,2);
  assert.ok(snapshot.mapRef);
  assert.equal("map" in snapshot.state,false);
  const mapFiles=await readdir(path.join(directory,"compact","maps"));
  assert.equal(mapFiles.length,1,"identical map versions must be stored once");
  assert.ok((await stat(path.join(directory,"compact","maps",mapFiles[0]!))).size<Buffer.byteLength(JSON.stringify(syntheticMap)));

  const recovered=await MatchRuntime.load(directory,"compact");
  assert.equal(recovered.engine.state.map.id,syntheticMap.id);
  assert.equal(recovered.engine.state.phase,"draft");
  await recovered.close();
});

test("loading a legacy event stream atomically migrates embedded maps to map references",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"recon-legacy-storage-"));
  const runtime=await MatchRuntime.create(directory,{id:"legacy",seed:"legacy-seed",map:syntheticMap,config:defaultConfig,teams:exampleTeams(),campNodeId:"E2"});
  const expanded=await runtime.store.readEvents();
  await runtime.close();
  await writeFile(runtime.store.eventPath,`${expanded.map(event=>JSON.stringify(event)).join("\n")}\n`,"utf8");
  assert.match(await readFile(runtime.store.eventPath,"utf8"),/"map":/);

  const loaded=await MatchRuntime.load(directory,"legacy");
  const migrated=await readFile(loaded.store.eventPath,"utf8");
  assert.doesNotMatch(migrated,/"map":/);
  assert.match(migrated,/"mapRef":/);
  assert.equal(loaded.engine.state.map.id,syntheticMap.id);
  await loaded.close();
});
