import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultMovementSpeedsForMap } from "../domain/map-config.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import type { RoadMap } from "../domain/types.js";
import { createReconServer } from "../server/http-server.js";
import { MatchRuntime } from "../server/runtime.js";

const settings={seed:"ui-test",widthKm:120,heightKm:120,gridSize:31,poiCount:16,centerDensityBias:2.5,thirdConnectionRatio:.35,loopRatio:.2,lakeCount:1,mountainCount:1,forestCount:2,roadReuse:.4,forestCost:1.7};

test("admin can preview, apply, and replay a generated map before start",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"recon-generator-http-"));
  const runtime=await MatchRuntime.create(directory,{id:"generator",seed:"seed",map:syntheticMap,config:{...structuredClone(defaultConfig),banditCount:0},teams:exampleTeams(),campNodeId:"E2"});
  const server=createReconServer(runtime);
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let selectedMapId="";
  try {
    const adminAsset=await (await fetch(`${base}/assets/admin.js`)).text();
    assert.match(adminAsset,/Generátor mapy/);
    assert.match(adminAsset,/Entita/);
    assert.match(adminAsset,/Rychlosti pohybu/);
    assert.match(adminAsset,/Simulace hráčů/);
    assert.match(adminAsset,/teoretická dolní mez/);
    assert.match(adminAsset,/nejlepší poměr nově garantovaně prohledaných míst/);
    assert.match(adminAsset,/Analýza hlášení/);
    assert.match(adminAsset,/neomezenými mincemi/);
    assert.match(adminAsset,/simulation-matrix/);

    const terrainOnlyResponse=await fetch(`${base}/api/admin/map/preview`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,poiCount:0})});
    assert.equal(terrainOnlyResponse.status,200);
    const terrainOnly=await terrainOnlyResponse.json() as {stats:{pois:number;playable:boolean}};
    assert.deepEqual(terrainOnly.stats,{pois:0,nodes:1,roads:0,playable:false});
    const terrainOnlyApply=await fetch(`${base}/api/admin/map/apply`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,poiCount:0,requestId:"terrain-only"})});
    assert.equal(terrainOnlyApply.status,400);

    const previewResponse=await fetch(`${base}/api/admin/map/preview`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(settings)});
    assert.equal(previewResponse.status,200);
    const preview=await previewResponse.json() as {map:RoadMap;stats:{pois:number;nodes:number;roads:number}};
    assert.equal(preview.stats.pois,settings.poiCount);
    assert.ok(preview.stats.nodes>=settings.poiCount);
    assert.ok(preview.stats.roads>=preview.stats.nodes-1);
    selectedMapId=preview.map.id;

    const applyResponse=await fetch(`${base}/api/admin/map/apply`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,requestId:"apply-map-1"})});
    assert.equal(applyResponse.status,200);
    const speeds={scout:24,patrol:18,builder:12,bandit:20};
    const state=await (await fetch(`${base}/api/admin/state`)).json() as {state:{map:{id:string;defaultBaseNodeId:string};config:{speedKmPerHour:typeof speeds};stations:Array<{kind:string;nodeId:string}>}};
    assert.equal(state.state.map.id,preview.map.id);
    assert.deepEqual(state.state.config.speedKmPerHour,defaultMovementSpeedsForMap(preview.map));
    assert.ok(state.state.stations.filter(station=>station.kind==="base").every(station=>station.nodeId===state.state.map.defaultBaseNodeId));

    const simulationResponse=await fetch(`${base}/api/admin/simulation/run`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,...defaultMovementSpeedsForMap(preview.map),teamId:"modry",ticksPerSecond:1,trials:1,maxRealMinutes:10,coinIncomeRates:[5,20]})});
    assert.equal(simulationResponse.status,200);
    const simulation=await simulationResponse.json() as {result:{campCandidates:number;unlimitedMoneyRun:boolean;summaries:Array<{policy:string;trials:number;coinIncomePerRealMinute:number|null}>}};
    assert.ok(simulation.result.campCandidates>0);
    assert.equal(simulation.result.unlimitedMoneyRun,true);
    assert.deepEqual(simulation.result.summaries.map(summary=>summary.policy),["oracle","random","coverage","intelligence","oracle","random","coverage","intelligence","oracle","random","coverage","intelligence"]);
    assert.equal(simulation.result.summaries.filter(summary=>summary.coinIncomePerRealMinute===null).length,4);
    assert.ok(simulation.result.summaries.every(summary=>summary.trials===1));

    const speedResponse=await fetch(`${base}/api/admin/config/speeds`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...speeds,requestId:"configure-speeds"})});
    assert.equal(speedResponse.status,200);

    await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"start",requestId:"start-generated"})});
    const latePreview=await fetch(`${base}/api/admin/map/preview`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(settings)});
    assert.equal(latePreview.status,400);
    const lateApply=await fetch(`${base}/api/admin/map/apply`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,requestId:"late-map"})});
    assert.equal(lateApply.status,400);
    const lateSpeeds=await fetch(`${base}/api/admin/config/speeds`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...speeds,requestId:"late-speeds"})});
    assert.equal(lateSpeeds.status,400);
    const lateSimulation=await fetch(`${base}/api/admin/simulation/run`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,...speeds,teamId:"modry",ticksPerSecond:1,trials:1,maxRealMinutes:10,coinIncomeRates:[5,20]})});
    assert.equal(lateSimulation.status,400);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await runtime.close();
  }

  const recovered=await MatchRuntime.load(directory,"generator");
  assert.equal(recovered.engine.state.map.id,selectedMapId);
  assert.deepEqual(recovered.engine.state.config.speedKmPerHour,{scout:24,patrol:18,builder:12,bandit:20});
  assert.equal(recovered.engine.state.phase,"paused");
  await recovered.close();
});
