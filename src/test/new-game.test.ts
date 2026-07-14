import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { applyEvent } from "../domain/events.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { createReconServer } from "../server/http-server.js";
import { MatchRuntime } from "../server/runtime.js";
import type { MatchState } from "../domain/types.js";

test("admin can start a fresh draft after ending a game without erasing its event history",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"recon-new-game-"));
  const runtime=await MatchRuntime.create(directory,{
    id:"new-game",seed:"original-seed",map:syntheticMap,
    config:{...structuredClone(defaultConfig),banditCount:0},teams:exampleTeams().slice(0,2),campNodeId:"E2",
  });
  const server=createReconServer(runtime,{newGameTeams:exampleTeams()});
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const action=(body:Record<string,unknown>)=>fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  try {
    assert.equal((await action({action:"start",banditCount:3,requestId:"start"})).status,200);
    assert.equal(runtime.engine.state.config.banditCount,3);
    assert.equal(runtime.engine.state.bandits.length,3*2);
    assert.equal((await action({action:"end",requestId:"end"})).status,200);
    const endedSequence=runtime.engine.lastSequence;

    assert.equal((await action({action:"newGame",requestId:"new-game"})).status,200);
    assert.equal(runtime.engine.state.phase,"draft");
    assert.deepEqual(runtime.engine.state.teams.map(team=>team.id),exampleTeams().map(team=>team.id));
    assert.equal(runtime.engine.state.stations.length,exampleTeams().length);
    assert.equal(runtime.engine.state.units.length,exampleTeams().length*3);
    assert.equal(runtime.engine.state.simMinute,runtime.engine.state.config.initialStoryMinute);
    assert.notEqual(runtime.engine.state.seed,"original-seed");
    assert.equal(runtime.engine.state.missions.length,0);
    assert.equal(runtime.engine.state.bandits.length,0);
    assert.equal(runtime.engine.state.reports.length,0);
    const crossroads=await (await fetch(`${base}/`)).text();
    for (const team of exampleTeams()) assert.match(crossroads,new RegExp(`/game/${team.id}`));
    assert.ok(runtime.engine.lastSequence>endedSequence);
    const resetSequence=runtime.engine.lastSequence;
    assert.equal((await action({action:"newGame",requestId:"new-game"})).status,200);
    assert.equal(runtime.engine.lastSequence,resetSequence,"retrying the reset request must be idempotent");
    const events=await runtime.store.readEvents();
    assert.ok(events.some(event=>event.type==="match.ended"));
    assert.equal(String(events.at(-1)?.type),"match.reset");
    let replayed:MatchState|undefined;
    for (const event of events) replayed=applyEvent(replayed,event);
    assert.deepEqual(replayed,runtime.engine.state);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await runtime.close();
  }
});
