import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { createReconServer } from "../server/http-server.js";
import { MatchRuntime } from "../server/runtime.js";

test("LAN HTTP surface separates admin and team projections and accepts orders", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "recon-http-"));
  const runtime = await MatchRuntime.create(directory, {
    id:"http", seed:"seed", map:syntheticMap,
    config:{...structuredClone(defaultConfig),banditCount:0}, teams:exampleTeams(), campNodeId:"E2",
  });
  const server = createReconServer(runtime);
  await new Promise<void>((resolve) => server.listen(0,"127.0.0.1",resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(`${base}/admin`)).status,200);
    assert.equal((await fetch(`${base}/game/modra`)).status,200);
    const requestIdAsset = await fetch(`${base}/assets/request-id.js`);
    assert.equal(requestIdAsset.status,200);
    assert.equal(requestIdAsset.headers.get("cache-control"),"no-store");
    const graphAsset=await fetch(`${base}/domain/graph.js`);
    assert.equal(graphAsset.status,200);
    assert.match(await graphAsset.text(),/pointAlongEdge/);
    const teamAsset=await (await fetch(`${base}/assets/team.js`)).text();
    assert.match(teamAsset,/Stavba návnady/);
    await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"start",requestId:"start-1"})});
    const tpsResponse = await fetch(`${base}/api/admin/action`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"setTps",ticksPerSecond:20,requestId:"tps-1"})});
    assert.equal(tpsResponse.status,200);
    const order = await fetch(`${base}/api/team/modra/order`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"patrol",unitId:"patrol-modra-1",waypointNodeIds:["N1"],requestId:"order-1"})});
    assert.equal(order.status,200);
    const baitQuote=await fetch(`${base}/api/team/modra/quote`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"bait",unitId:"builder-modra-1",targetNodeId:"C"})});
    assert.equal(baitQuote.status,200);
    assert.equal(((await baitQuote.json()) as {quote:{travelCost:number}}).quote.travelCost,0);
    const baitOrder=await fetch(`${base}/api/team/modra/order`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"bait",unitId:"builder-modra-1",targetNodeId:"C",requestId:"bait-1"})});
    assert.equal(baitOrder.status,200);
    const blue = await (await fetch(`${base}/api/team/modra/state`)).json() as {state:{missions:unknown[]}};
    const red = await (await fetch(`${base}/api/team/cervena/state`)).json() as {state:{missions:unknown[]}};
    const admin = await (await fetch(`${base}/api/admin/state`)).json() as {ticksPerSecond:number;state:{campNodeId:string,missions:unknown[]}};
    assert.equal(blue.state.missions.length,2);
    assert.equal(red.state.missions.length,0);
    assert.equal(admin.state.campNodeId,"E2");
    assert.equal(admin.state.missions.length,2);
    assert.equal(admin.ticksPerSecond,20);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    await runtime.close();
  }
});
