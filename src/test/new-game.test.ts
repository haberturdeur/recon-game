import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { MatchStore } from "../persistence/match-store.js";
import { createReconServer } from "../server/http-server.js";
import { MatchRuntime } from "../server/runtime.js";

test("admin start and new preparation create separate selectable match records",async()=>{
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
    const economyResponse=await fetch(`${base}/api/admin/config/economy`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
      requestId:"custom-economy",unitCosts:{scout:{currency:9},patrol:{currency:13}},baitCost:{currency:8},towerCost:{hide:17,lumber:11},
      priceMultipliers:{scout:1.25,patrol:1.35,tower:1.45},scoutTravelProvisionsPerKm:.08,patrolTravelProvisionsPerKm:.1,
    })});
    assert.equal(economyResponse.status,200);
    await runtime.execute(engine=>engine.syncResourceChest("cervena","depo_cervena",4,{provisions:21,silver:34,hide:5,lumber:8}));

    const startResponse=await action({action:"start",banditCount:3,requestId:"start"});
    assert.equal(startResponse.status,200);
    const startedId=((await startResponse.json()) as {matchId:string}).matchId;
    assert.match(startedId,/^game-/);
    assert.notEqual(startedId,"new-game");
    assert.equal(runtime.engine.state.config.banditCount,3);
    assert.equal(runtime.engine.state.bandits.length,3*2);
    assert.equal(runtime.engine.state.config.economy.unitCosts.scout.currency,9);
    assert.deepEqual(runtime.engine.state.resourceChestByTeam.cervena,{depoId:"depo_cervena",revision:4,resources:{provisions:21,silver:34,hide:5,lumber:8}});
    const startedSequence=runtime.engine.lastSequence;
    const repeatedStart=await action({action:"start",banditCount:3,requestId:"start"});
    assert.equal(repeatedStart.status,200);
    assert.equal(((await repeatedStart.json()) as {matchId:string}).matchId,startedId);
    assert.equal(runtime.engine.lastSequence,startedSequence,"retrying start must not create or mutate another match");
    const matchesAfterRetry=await (await fetch(`${base}/api/admin/matches`)).json() as {matches:Array<{id:string}>};
    assert.deepEqual(matchesAfterRetry.matches.map(match=>match.id).sort(),["new-game",startedId].sort());

    const missingLoad=await fetch(`${base}/api/admin/matches/load`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({matchId:"missing-game",requestId:"load-missing"})});
    assert.equal(missingLoad.status,400);
    assert.equal(runtime.engine.state.id,startedId,"a failed load must leave the active match unchanged");
    assert.equal(runtime.engine.state.phase,"running");
    const activeLoad=await fetch(`${base}/api/admin/matches/load`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({matchId:startedId,requestId:"load-active"})});
    assert.equal(activeLoad.status,200);
    assert.equal(runtime.engine.state.phase,"running","loading the active game must not pause it");
    assert.equal(runtime.engine.lastSequence,startedSequence);
    const loadOriginal=await fetch(`${base}/api/admin/matches/load`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({matchId:"new-game",requestId:"load-original"})});
    assert.equal(loadOriginal.status,200);
    assert.equal(runtime.engine.state.id,"new-game");
    const pausedGame=await MatchRuntime.load(directory,startedId);
    assert.equal(pausedGame.engine.state.phase,"paused","switching away must pause a running match");
    await pausedGame.close();
    const loadStarted=await fetch(`${base}/api/admin/matches/load`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({matchId:startedId,requestId:"load-started"})});
    assert.equal(loadStarted.status,200);
    assert.equal(runtime.engine.state.phase,"paused");
    assert.equal((await action({action:"resume",requestId:"resume"})).status,200);
    assert.equal((await action({action:"end",requestId:"end"})).status,200);
    const endedSequence=runtime.engine.lastSequence;

    assert.equal((await action({action:"newGame",requestId:"new-game"})).status,200);
    const draftId=runtime.engine.state.id;
    assert.match(draftId,/^draft-/);
    assert.notEqual(draftId,startedId);
    assert.equal(runtime.engine.state.phase,"draft");
    assert.equal(runtime.engine.state.config.economy.unitCosts.scout.currency,9,"new preparation must inherit the configured economy");
    assert.deepEqual(runtime.engine.state.teams.map(team=>team.id),exampleTeams().map(team=>team.id));
    assert.equal(runtime.engine.state.stations.length,exampleTeams().length);
    assert.equal(runtime.engine.state.units.length,0);
    assert.equal(runtime.engine.state.simMinute,runtime.engine.state.config.initialStoryMinute);
    assert.notEqual(runtime.engine.state.seed,"original-seed");
    assert.equal(runtime.engine.state.missions.length,0);
    assert.equal(runtime.engine.state.bandits.length,0);
    assert.equal(runtime.engine.state.reports.length,0);
    const crossroads=await (await fetch(`${base}/`)).text();
    for (const team of exampleTeams()) assert.match(crossroads,new RegExp(`/game/${team.id}`));
    assert.equal(runtime.engine.lastSequence,1);
    const resetSequence=runtime.engine.lastSequence;
    assert.equal((await action({action:"newGame",requestId:"new-game"})).status,200);
    assert.equal(runtime.engine.lastSequence,resetSequence,"retrying the reset request must be idempotent");
    const matches=await (await fetch(`${base}/api/admin/matches`)).json() as {activeMatchId:string;matches:Array<{id:string;mapName:string;phase:string;createdAt:string}>};
    assert.equal(matches.activeMatchId,draftId);
    assert.equal(matches.matches.find(match=>match.id===startedId)?.phase,"ended");
    assert.equal(matches.matches.find(match=>match.id==="new-game")?.phase,"draft");
    assert.equal(matches.matches.find(match=>match.id===startedId)?.mapName,syntheticMap.name);
    assert.ok(matches.matches.every(match=>Number.isFinite(Date.parse(match.createdAt))));
    const loaded=await fetch(`${base}/api/admin/matches/load`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({matchId:startedId,requestId:"load-ended"})});
    assert.equal(loaded.status,200);
    assert.equal(runtime.engine.state.id,startedId);
    assert.equal(runtime.engine.state.phase,"ended");
    assert.ok(runtime.engine.lastSequence>=endedSequence);

    const reloadDraft=await fetch(`${base}/api/admin/matches/load`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({matchId:draftId,requestId:"reload-draft"})});
    assert.equal(reloadDraft.status,200);
    const secondStart=await action({action:"start",requestId:"start-second"});
    assert.equal(secondStart.status,200);
    const secondStartedId=((await secondStart.json()) as {matchId:string}).matchId;
    assert.match(secondStartedId,/^game-/);
    assert.notEqual(secondStartedId,startedId);
    assert.notEqual(secondStartedId,draftId);
    assert.equal(runtime.engine.state.phase,"running");
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await runtime.close();
  }
});

test("concurrent transitions from one source create only one archive",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"recon-concurrent-transition-"));
  const runtime=await MatchRuntime.create(directory,{
    id:"source-draft",seed:"source",map:syntheticMap,
    config:{...structuredClone(defaultConfig),banditCount:0},teams:exampleTeams(),campNodeId:"E2",
  });
  await runtime.activate();
  const input=(id:string)=>({
    id,seed:id,map:syntheticMap,config:{...structuredClone(defaultConfig),banditCount:0},teams:exampleTeams(),campNodeId:"E2",
  });
  try {
    const results=await Promise.allSettled([
      runtime.createAndSwitch(input("candidate-one"),"transition-one",true,undefined,"source-draft"),
      runtime.createAndSwitch(input("candidate-two"),"transition-two",true,undefined,"source-draft"),
    ]);
    assert.equal(results.filter(result=>result.status==="fulfilled").length,1);
    const rejected=results.find((result):result is PromiseRejectedResult=>result.status==="rejected");
    assert.match(String(rejected?.reason),/Active match changed during transition/);
    const matches=await MatchStore.list(directory);
    assert.equal(matches.length,2,"the source and exactly one created archive must remain");
    assert.equal(matches.filter(match=>match.id.startsWith("candidate-")).length,1);
    assert.equal(runtime.engine.state.phase,"running");
  } finally { await runtime.close(); }
});
