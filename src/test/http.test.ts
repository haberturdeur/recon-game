import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type {EconomyConfig} from "../domain/types.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { createReconServer } from "../server/http-server.js";
import { MatchRuntime } from "../server/runtime.js";

test("LAN HTTP surface separates admin and team projections and accepts orders", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "recon-http-"));
  const runtime = await MatchRuntime.create(directory, {
    id:"http", seed:"seed", map:syntheticMap,
    config:{...structuredClone(defaultConfig),banditCount:120}, teams:exampleTeams(), campNodeId:"E2",
  });
  const server = createReconServer(runtime);
  await new Promise<void>((resolve) => server.listen(0,"127.0.0.1",resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const crossroads=await fetch(`${base}/`);
    assert.equal(crossroads.status,200);
    const crossroadsHtml=await crossroads.text();
    assert.match(crossroadsHtml,/Správa hry/);
    assert.match(crossroadsHtml,/USB hub skladů/);
    assert.match(crossroadsHtml,/\/api\/world\/depo-mux/);
    for (const team of exampleTeams()) assert.match(crossroadsHtml,new RegExp(`/game/${team.id}`));
    assert.equal((await fetch(`${base}/admin`)).status,200);
    assert.equal((await fetch(`${base}/assets/admin.js`)).status,200);
    const browserResources=await fetch(`${base}/domain/resources.js`);
    assert.equal(browserResources.status,200,"every browser-side admin import must be served");
    assert.match(await browserResources.text(),/progressiveResourceCost/);
    assert.equal((await fetch(`${base}/game/modra`)).status,200);
    const initialAdminResponse=await fetch(`${base}/api/admin/state`);
    const initialAdminText=await initialAdminResponse.text();
    const initialAdmin=JSON.parse(initialAdminText) as {mapId:string;state:Record<string,unknown>};
    assert.equal("map" in initialAdmin.state,false,"live admin polling must not repeat immutable map data");
    assert.equal(initialAdmin.mapId,syntheticMap.id);
    const rawMapBytes=Buffer.byteLength(JSON.stringify(syntheticMap));
    const mapResponse=await fetch(`${base}/api/map/${encodeURIComponent(initialAdmin.mapId)}`,{headers:{"accept-encoding":"br"}});
    assert.equal(mapResponse.status,200);
    assert.match(mapResponse.headers.get("cache-control")??"",/immutable/);
    assert.equal(mapResponse.headers.get("content-encoding"),"br");
    assert.ok(Number(mapResponse.headers.get("content-length"))<rawMapBytes,"compressed map transfer must be smaller than raw JSON");
    const publicMap=(await mapResponse.json()) as {id:string;defaultCampNodeId?:string};
    assert.equal(publicMap.id,syntheticMap.id);
    assert.equal(publicMap.defaultCampNodeId,undefined,"public static map must not disclose the hidden camp default");
    const initialTeam=await (await fetch(`${base}/api/team/modra/state`)).json() as {mapId:string;state:Record<string,unknown>};
    assert.equal("map" in initialTeam.state,false,"live team polling must not repeat immutable map data");
    assert.equal(initialTeam.mapId,syntheticMap.id);
    assert.ok(Buffer.byteLength(JSON.stringify(initialTeam))<50_000,"team live state exceeds its payload budget");

    const eventResponse=await fetch(`${base}/api/admin/events`);
    assert.equal(eventResponse.status,200);
    assert.match(eventResponse.headers.get("content-type")??"",/text\/event-stream/);
    const reader=eventResponse.body!.getReader(); const decoder=new TextDecoder(); let eventBuffer="";
    const nextEvent=async(name:string):Promise<string>=>{
      while (true) {
        const marker=eventBuffer.indexOf("\n\n");
        if (marker>=0) { const block=eventBuffer.slice(0,marker);eventBuffer=eventBuffer.slice(marker+2);if(block.includes(`event: ${name}`))return block;continue; }
        const {value,done}=await reader.read(); if(done)throw new Error(`SSE ended before ${name}`); eventBuffer+=decoder.decode(value,{stream:true});
      }
    };
    assert.match(await nextEvent("state"),/"mapId"/);
    runtime.setTicksPerSecond(2);
    const tickEvent=await nextEvent("tick");
    assert.match(tickEvent,/"ticksPerSecond":2/);
    assert.ok(Buffer.byteLength(tickEvent)<100_000,"admin tick exceeds its payload budget");
    await reader.cancel();
    const requestIdAsset = await fetch(`${base}/assets/request-id.js`);
    assert.equal(requestIdAsset.status,200);
    assert.equal(requestIdAsset.headers.get("cache-control"),"no-store");
    const graphAsset=await fetch(`${base}/domain/graph.js`);
    assert.equal(graphAsset.status,200);
    assert.match(await graphAsset.text(),/pointAlongEdge/);
    const teamAsset=await (await fetch(`${base}/assets/team.js`)).text();
    assert.match(teamAsset,/Postavit návnadu/);
    const adminAsset=await (await fetch(`${base}/assets/admin.js`)).text();
    assert.match(adminAsset,/Ceník/);
    assert.match(adminAsset,/Návnada:/);
    assert.doesNotMatch(adminAsset,/Návnada: zdarma/);
    assert.match(adminAsset,/Strážní věž/);
    assert.doesNotMatch(adminAsset,/Hláska|hláska/);
    assert.match(adminAsset,/scout-currency[^>]*value=\"5\"/);
    assert.match(adminAsset,/scout-multiplier[^>]*value=\"1\.15\"/);
    assert.match(adminAsset,/tower-currency[^>]*value=\"15\"/);
    assert.match(adminAsset,/tower-multiplier[^>]*value=\"1\.4\"/);
    assert.doesNotMatch(adminAsset,/team-resource-storage|Sklady týmů|Otevřít USB hub skladů/);
    const adminPage=await (await fetch(`${base}/admin`)).text();
    assert.match(adminPage,/\.print-price-card/);
    assert.match(adminPage,/\.print-detection-legend \{ display:none; \}/,"the detection reference must not overlay the printed map");
    assert.match(adminPage,/\.admin-map \{ position:absolute; inset:0 0 30mm 0;/,"single-page printing must reserve a footer below the map");
    assert.match(adminPage,/\.print-map-sheet svg\.map \{[^}]*height:245mm;/,"tiled printing must reserve a footer below the map");
    assert.match(adminPage,/\.print-price-card span \{[^}]*white-space:normal;/,"print reference text must wrap inside its footer");
    assert.match(adminPage,/\.print-range-graphic \{[^}]*height:15mm;/,"the proportional range graphic must stay inside the print footer");
    const initialStorage=await fetch(`${base}/api/world/storage`);
    assert.equal(initialStorage.status,200);
    assert.equal((await fetch(`${base}/depo-mux`)).status,200);
    assert.equal((await fetch(`${base}/assets/depo-mux.js`)).status,200);
    const mux=await fetch(`${base}/api/world/depo-mux`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({messages:[
      {messageId:"status-1",type:"status",depoId:"depo_one",teamId:"modra",revision:1,resources:{provisions:255,silver:40,hide:40,lumber:40}},
      {messageId:"status-2",type:"status",depoId:"depo_two",teamId:"cervena",revision:1,resources:{provisions:7,silver:8,hide:10,lumber:12}},
    ]})});
    assert.equal(mux.status,200);
    const muxBody=await mux.json() as {responses:Array<{ok:boolean;storage:{silver:number;hide:number};team:{id:string;color:string}}>};
    assert.deepEqual(muxBody.responses.map(item=>item.ok),[true,true]);
    assert.deepEqual({id:muxBody.responses[0]!.team.id,color:muxBody.responses[0]!.team.color},{id:"modra",color:"#2563eb"});
    assert.deepEqual({id:muxBody.responses[1]!.team.id,color:muxBody.responses[1]!.team.color},{id:"cervena",color:"#dc2626"});
    assert.equal(muxBody.responses[0]!.storage.silver,40);
    assert.equal(muxBody.responses[1]!.storage.hide,10);
    const duplicateDepo=await fetch(`${base}/api/world/depo-mux`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({messages:[
      {messageId:"duplicate-team",type:"status",depoId:"depo_three",teamId:"modra",revision:1,resources:{provisions:1,silver:2,hide:3,lumber:4}},
    ]})});
    const duplicateDepoBody=await duplicateDepo.json() as {responses:Array<{ok:boolean;error?:string}>};
    assert.equal(duplicateDepo.status,200);
    assert.deepEqual(duplicateDepoBody.responses,[{messageId:"duplicate-team",ok:false,error:"Každý tým může mít přiřazené nejvýše jedno DEPO."}]);
    const muxRetry=await fetch(`${base}/api/world/depo-mux`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({messages:[
      {messageId:"status-1-retry",type:"status",depoId:"depo_one",teamId:"modra",revision:1,resources:{provisions:255,silver:40,hide:40,lumber:40}},
      {messageId:"bad",type:"nonsense",depoId:"depo_bad",teamId:"modra"},
    ]})});
    const muxRetryBody=await muxRetry.json() as {responses:Array<{ok:boolean;storage?:{silver:number}}>};
    assert.equal(muxRetryBody.responses[0]!.storage!.silver,40,"an unchanged chest sync must be idempotent");
    assert.equal(muxRetryBody.responses[1]!.ok,false,"one invalid DEPO message must not fail the batch");
    const deposit=await fetch(`${base}/api/world/storage`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({requestId:"load-1",teamId:"modra",depoId:"test_depo",cardUid:"04A1B2C3",playerNumericId:1,resources:{provisions:255,silver:40,hide:40,lumber:40}})});
    assert.equal(deposit.status,400,"the server must not accept card deposits");
    const adjusted=await fetch(`${base}/api/admin/storage`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({requestId:"storage-adjust-1",teamId:"cervena",resources:{provisions:7,silver:8,hide:10,lumber:12}})});
    assert.equal(adjusted.status,400,"the server must not overwrite an authoritative chest");
    const blueStorage=((await (await fetch(`${base}/api/team/modra/state`)).json()) as {state:{resourceStorage:{provisions:number}}}).state.resourceStorage;
    const adjustedRedStorage=((await (await fetch(`${base}/api/team/cervena/state`)).json()) as {state:{resourceStorage:{provisions:number}}}).state.resourceStorage;
    assert.equal(blueStorage.provisions,255);
    assert.equal(adjustedRedStorage.provisions,7);
    await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"start",requestId:"start-1"})});
    await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"banditAdd",requestId:"bandit-add-1"})});
    const economy=await fetch(`${base}/api/admin/config/economy`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
      requestId:"economy-1",unitCosts:{scout:{currency:11},patrol:{currency:17}},baitCost:{currency:9},towerCost:{hide:20,lumber:10},
      priceMultipliers:{scout:1.1,patrol:1.2,tower:1.3},
      scoutTravelProvisionsPerKm:.12,patrolTravelProvisionsPerKm:.14,
    })});
    assert.equal(economy.status,200,"economy must remain configurable while running");
    assert.deepEqual(((await economy.json()) as {economy:EconomyConfig}).economy.priceMultipliers,{scout:1.1,patrol:1.2,tower:1.3});
    const tpsResponse = await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"setTps",ticksPerSecond:20,requestId:"tps-1"})});
    assert.equal(tpsResponse.status,200);
    const order=await fetch(`${base}/api/team/modra/order`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"patrol",originStationId:"base-modra",waypointNodeIds:["N1"],requestId:"order-1"})});
    assert.equal(order.status,200);
    const baitQuote=await fetch(`${base}/api/team/modra/quote`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"bait",originStationId:"base-modra",targetNodeId:"C"})});
    assert.equal(baitQuote.status,200);
    const quotedBait=(await baitQuote.json()) as {quote:{travelCost:number;resourceCost:{currency:number;provisions:number}}};
    assert.equal(quotedBait.quote.travelCost,0);
    assert.deepEqual(quotedBait.quote.resourceCost,{currency:9});
    const baitOrder=await fetch(`${base}/api/team/modra/order`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"bait",originStationId:"base-modra",targetNodeId:"C",requestId:"bait-1"})});
    assert.equal(baitOrder.status,200);
    const chest={provisions:255,silver:40,hide:40,lumber:40}; let chestRevision=1;
    const expectedWithdrawals=runtime.engine.state.resourceWithdrawals.filter(item=>item.teamId==="modra").length;
    assert.ok(expectedWithdrawals>0,"resource-bearing orders must enter the physical DEPO queue");
    let confirmedWithdrawals=0;
    while (runtime.engine.state.resourceWithdrawals.some(item=>item.teamId==="modra")) {
      const withdrawalPoll=await fetch(`${base}/api/world/depo-mux`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({messages:[
        {messageId:`withdrawal-poll-${confirmedWithdrawals}`,type:"status",depoId:"depo_one",teamId:"modra",revision:chestRevision,resources:chest},
      ]})});
      const withdrawalBody=await withdrawalPoll.json() as {responses:Array<{withdrawals:Array<{id:string;resources:Partial<Record<"provisions"|"silver"|"hide"|"lumber",number>>}>}>};
      assert.equal(withdrawalBody.responses[0]!.withdrawals.length,1,"the server must issue one physical withdrawal at a time");
      const withdrawal=withdrawalBody.responses[0]!.withdrawals[0]!;
      for (const resource of ["provisions","silver","hide","lumber"] as const) chest[resource]-=withdrawal.resources[resource]??0;
      chestRevision+=1;
      const confirmed=await fetch(`${base}/api/world/depo-mux`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({messages:[
        {messageId:`confirm-${withdrawal.id}`,type:"withdrawn",depoId:"depo_one",teamId:"modra",withdrawalId:withdrawal.id,revision:chestRevision,resources:chest},
      ]})});
      assert.equal(confirmed.status,200);
      confirmedWithdrawals+=1;
    }
    assert.equal(confirmedWithdrawals,expectedWithdrawals);
    assert.equal(runtime.engine.state.resourceWithdrawals.filter(item=>item.teamId==="modra").length,0);
    const blue = await (await fetch(`${base}/api/team/modra/state`)).json() as {state:{missions:unknown[]}};
    const red = await (await fetch(`${base}/api/team/cervena/state`)).json() as {state:{missions:unknown[]}};
    const admin = await (await fetch(`${base}/api/admin/state`)).json() as {ticksPerSecond:number;state:{campNodeId:string,missions:unknown[],bandits:Array<Record<string,unknown>>}};
    assert.equal(blue.state.missions.length,1,"instant bait construction does not create a mission");
    assert.equal(red.state.missions.length,0);
    assert.equal(admin.state.campNodeId,"E2");
    assert.equal(admin.state.missions.length,1);
    assert.ok(Buffer.byteLength(JSON.stringify(admin))<250_000,"admin live state exceeds its maximum-bandit payload budget");
    assert.ok(admin.state.bandits.length>0);
    assert.equal("segments" in admin.state.bandits[0]!,false,"live bandits must not repeat complete journey segments");
    assert.equal("routeNodeIds" in admin.state.bandits[0]!,false,"live bandits must not repeat complete routes");
    assert.equal(admin.ticksPerSecond,20);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await runtime.close();
  }
});
