import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { createReconServer } from "../server/http-server.js";
import { MatchRuntime } from "../server/runtime.js";

test("admin HTTP controls add, dispatch, and remove recovering bandits",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"recon-bandit-admin-"));
  const runtime=await MatchRuntime.create(directory,{
    id:"bandit-admin",seed:"seed",map:syntheticMap,
    config:{...structuredClone(defaultConfig),banditCount:0,banditRestMinutes:[30,30]},teams:exampleTeams(),campNodeId:"E2",
  });
  const server=createReconServer(runtime);
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const action=(body:Record<string,unknown>)=>fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  try {
    assert.equal((await action({action:"start",requestId:"start"})).status,200);
    assert.equal((await action({action:"banditAdd",requestId:"add-1"})).status,200);
    const afterAdd=runtime.engine.state;
    const addedId=afterAdd.bandits[0]!.banditId;
    assert.equal(afterAdd.bandits.length,afterAdd.teams.length);
    assert.ok(afterAdd.bandits.every(journey=>journey.startsAtMinute>afterAdd.simMinute));

    assert.equal((await action({action:"banditDispatch",banditId:addedId,requestId:"dispatch-1"})).status,200);
    assert.ok(runtime.engine.state.bandits.every(journey=>journey.startsAtMinute===runtime.engine.state.simMinute));
    assert.equal((await action({action:"banditRemove",banditId:addedId,requestId:"remove-active"})).status,400);

    assert.equal((await action({action:"banditAdd",requestId:"add-2"})).status,200);
    const removableId=runtime.engine.state.bandits.find(journey=>journey.startsAtMinute>runtime.engine.state.simMinute)!.banditId;
    assert.equal((await action({action:"banditRemove",banditId:removableId,requestId:"remove-2"})).status,200);
    assert.equal(runtime.engine.state.bandits.some(journey=>journey.banditId===removableId),false);
    assert.equal("bandits" in runtime.engine.teamView("modra"),false);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await runtime.close();
  }
});
