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

test("admin start locks the previewed map and speeds, then replay restores them",async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),"recon-generator-http-"));
  const runtime=await MatchRuntime.create(directory,{id:"generator",seed:"seed",map:syntheticMap,config:{...structuredClone(defaultConfig),banditCount:0},teams:exampleTeams(),campNodeId:"E2"});
  const server=createReconServer(runtime);
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let selectedMapId="";
  let startedMatchId="";
  try {
    const adminAsset=await (await fetch(`${base}/assets/admin.js`)).text();
    assert.match(adminAsset,/Generátor mapy/);
    assert.match(adminAsset,/Entita/);
    assert.match(adminAsset,/Rychlosti pohybu/);
    assert.match(adminAsset,/Simulace hráčů/);
    assert.match(adminAsset,/teoretická dolní mez/);
    assert.match(adminAsset,/nejlepší poměr nově garantovaně prohledaných míst/);
    assert.match(adminAsset,/Starší analýza hlášení/);
    assert.match(adminAsset,/Strategie vedená hlášeními/);
    assert.match(adminAsset,/neomezenými zdroji/);
    assert.match(adminAsset,/simulation-matrix/);
    assert.match(adminAsset,/admin-shell/);
    assert.match(adminAsset,/Uložené hry/);
    assert.match(adminAsset,/\/api\/admin\/matches\/load/);
    assert.match(adminAsset,/value="organic-demo"/);
    assert.match(adminAsset,/"widthKm",\s*80,\s*1000,\s*20,\s*400/);
    assert.match(adminAsset,/"poiCount",\s*0,\s*500,\s*1,\s*500/);
    assert.match(adminAsset,/"gridSize",\s*31,\s*301,\s*2,\s*301/);
    assert.match(adminAsset,/id="bandit-count"[^>]*value="36"/);
    assert.match(adminAsset,/id="simulation-duration"[^>]*value="90"/);
    assert.match(adminAsset,/Vygenerovat mapu/);
    assert.doesNotMatch(adminAsset,/Použít tuto mapu/);
    const emptyStoredPreview=await (await fetch(`${base}/api/admin/map/preview`)).json() as {preview?:unknown};
    assert.equal(emptyStoredPreview.preview,undefined);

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
    const storedPreview=await (await fetch(`${base}/api/admin/map/preview`)).json() as {preview:{settings:typeof settings;map:RoadMap}};
    assert.equal(storedPreview.preview.map.id,selectedMapId);
    assert.deepEqual(Object.fromEntries(Object.keys(settings).map(key=>[key,storedPreview.preview.settings[key as keyof typeof settings]])),settings);

    const speeds={scout:24,patrol:18,bandit:20};
    const resourceIncomeScenarios=[
      {provisions:5,silver:2,hide:1,lumber:1},
      {provisions:20,silver:10,hide:10,lumber:10},
    ];
    const startingResources={provisions:15,silver:15,hide:0,lumber:0};
    const simulationResponse=await fetch(`${base}/api/admin/simulation/run`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mapPreviewId:selectedMapId,...defaultMovementSpeedsForMap(preview.map),teamId:"modra",ticksPerSecond:1,trials:1,maxRealMinutes:10,resourceIncomeScenarios,startingResources})});
    assert.equal(simulationResponse.status,200);
    const simulation=await simulationResponse.json() as {result:{campCandidates:number;unlimitedResourcesRun:boolean;summaries:Array<{policy:string;trials:number;resourceIncomeScenarioIndex:number|null}>}};
    assert.ok(simulation.result.campCandidates>0);
    assert.equal(simulation.result.unlimitedResourcesRun,true);
    const policies=["oracle","random","coverage","intelligence","report-led"];
    assert.deepEqual(simulation.result.summaries.map(summary=>summary.policy),Array.from({length:3},()=>policies).flat());
    assert.equal(simulation.result.summaries.filter(summary=>summary.resourceIncomeScenarioIndex===null).length,5);
    assert.ok(simulation.result.summaries.every(summary=>summary.trials===1));

    const startResponse=await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mapPreviewId:selectedMapId,...speeds,action:"start",requestId:"start-generated"})});
    assert.equal(startResponse.status,200);
    startedMatchId=((await startResponse.json()) as {matchId:string}).matchId;
    const state=await (await fetch(`${base}/api/admin/state`)).json() as {mapId:string;state:{phase:string;config:{speedKmPerHour:typeof speeds};stations:Array<{kind:string;nodeId:string}>}};
    const appliedMap=await (await fetch(`${base}/api/map/${encodeURIComponent(state.mapId)}`)).json() as {id:string;defaultBaseNodeId:string};
    assert.equal(state.state.phase,"running");
    assert.equal(appliedMap.id,preview.map.id);
    assert.deepEqual(state.state.config.speedKmPerHour,speeds);
    assert.ok(state.state.stations.filter(station=>station.kind==="base").every(station=>station.nodeId===appliedMap.defaultBaseNodeId));
    const latePreview=await fetch(`${base}/api/admin/map/preview`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(settings)});
    assert.equal(latePreview.status,400);
    const lateApply=await fetch(`${base}/api/admin/map/apply`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...settings,requestId:"late-map"})});
    assert.equal(lateApply.status,400);
    const lateSpeeds=await fetch(`${base}/api/admin/config/speeds`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...speeds,requestId:"late-speeds"})});
    assert.equal(lateSpeeds.status,400);
    const lateSimulation=await fetch(`${base}/api/admin/simulation/run`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mapPreviewId:selectedMapId,...speeds,teamId:"modra",ticksPerSecond:1,trials:1,maxRealMinutes:10,resourceIncomeScenarios,startingResources})});
    assert.equal(lateSimulation.status,400);

    const newPreparation=await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"newGame",requestId:"new-preparation"})});
    assert.equal(newPreparation.status,200);
    const preparationId=((await newPreparation.json()) as {matchId:string}).matchId;
    assert.match(preparationId,/^draft-/);
    assert.equal(runtime.engine.state.phase,"draft");
    const carriedPreview=await (await fetch(`${base}/api/admin/map/preview`)).json() as {preview:{map:RoadMap;settings:typeof settings}};
    assert.equal(carriedPreview.preview.map.id,selectedMapId,"a new preparation must retain the selected preview");
    assert.deepEqual(Object.fromEntries(Object.keys(settings).map(key=>[key,carriedPreview.preview.settings[key as keyof typeof settings]])),settings);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await runtime.close();
  }

  const recovered=await MatchRuntime.load(directory,startedMatchId);
  assert.equal(recovered.engine.state.map.id,selectedMapId);
  assert.deepEqual(recovered.engine.state.config.speedKmPerHour,{scout:24,patrol:18,bandit:20});
  assert.equal(recovered.engine.state.phase,"paused");
  assert.equal((await recovered.store.readMapPreview())?.map.id,selectedMapId);
  await recovered.close();
  const originalDraft=await MatchRuntime.load(directory,"generator");
  assert.equal(originalDraft.engine.state.phase,"draft");
  assert.equal((await originalDraft.store.readMapPreview())?.map.id,selectedMapId);
  await originalDraft.close();
});
