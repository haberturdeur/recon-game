import assert from "node:assert/strict";
import test from "node:test";
import { mapSvg,routesSvg } from "../client/shared.js";
import { MatchEngine } from "../domain/engine.js";
import { pointAlongEdge,shortestDistances } from "../domain/graph.js";
import { configForMap } from "../domain/map-config.js";
import { generateOrganicMap } from "../domain/organic-map.js";
import { defaultConfig,exampleTeams } from "../domain/synthetic-map.js";

function segmentsCross(a:{x:number;y:number},b:{x:number;y:number},c:{x:number;y:number},d:{x:number;y:number}):boolean {
  const orientation=(first:{x:number;y:number},second:{x:number;y:number},third:{x:number;y:number})=>(second.x-first.x)*(third.y-first.y)-(second.y-first.y)*(third.x-first.x);
  return orientation(a,b,c)*orientation(a,b,d)<-1e-8&&orientation(c,d,a)*orientation(c,d,b)<-1e-8;
}

function pointInPolygon(point:{x:number;y:number},polygon:Array<{x:number;y:number}>):boolean {
  let inside=false;
  for (let index=0,previous=polygon.length-1;index<polygon.length;previous=index,index+=1) {
    const a=polygon[index]!; const b=polygon[previous]!;
    if ((a.y>point.y)!==(b.y>point.y)&&point.x<(b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}

test("organic maps are deterministic, sparse, connected, and cartographic",()=>{
  const first=generateOrganicMap({seed:"test-seed",widthKm:200,heightKm:200,poiCount:40});
  const again=generateOrganicMap({seed:"test-seed",widthKm:200,heightKm:200,poiCount:40});
  const different=generateOrganicMap({seed:"different-seed",widthKm:200,heightKm:200,poiCount:40});
  assert.deepEqual(first,again);
  assert.notDeepEqual(first.nodes,different.nodes);
  assert.ok(first.nodes.length>=40&&first.nodes.length<160);
  assert.ok(first.edges.length>=first.nodes.length-1);
  assert.deepEqual(first.nodes.find(node=>node.id===first.defaultBaseNodeId),{id:"P001",x:0,y:0,kind:"poi"});
  assert.equal(first.nodes.filter(node=>node.kind==="poi").length,40);
  assert.ok(first.defaultCampNodeId);
  assert.ok([...shortestDistances(first,first.defaultBaseNodeId).values()].every(Number.isFinite));
  assert.equal(first.features?.filter(feature=>feature.kind==="road").length,first.edges.length);
  assert.ok((first.features?.filter(feature=>feature.kind==="road"&&feature.detail==="major").length ?? 0)<first.edges.length/4);
  assert.ok(first.features?.some(feature=>feature.kind==="forest"));
  assert.ok(first.features?.some(feature=>feature.kind==="water"));
  assert.ok(first.features?.some(feature=>feature.kind==="mountain"));
  const blocked=first.features!.filter(feature=>feature.kind==="water"||feature.kind==="mountain");
  for (const edge of first.edges) for (let index=1;index<edge.geometry!.length;index+=1) {
    const from=edge.geometry![index-1]!; const to=edge.geometry![index]!;
    for (let sample=0;sample<=8;sample+=1) {
      const point={x:from.x+(to.x-from.x)*sample/8,y:from.y+(to.y-from.y)*sample/8};
      assert.equal(blocked.some(feature=>pointInPolygon(point,feature.points)),false,"roads must avoid lakes and mountains");
    }
  }
  for (let left=0;left<first.edges.length;left+=1) for (let right=left+1;right<first.edges.length;right+=1) {
    const a=first.edges[left]!; const b=first.edges[right]!;
    if ([a.a,a.b].some(nodeId=>nodeId===b.a||nodeId===b.b)) continue;
    const crosses=a.geometry!.slice(1).some((point,index)=>b.geometry!.slice(1).some((other,otherIndex)=>segmentsCross(a.geometry![index]!,point,b.geometry![otherIndex]!,other)));
    assert.equal(crosses,false,`roads ${a.a}-${a.b} and ${b.a}-${b.b} must not cross`);
  }
  const svg=mapSvg({map:first,stations:[]});
  assert.equal((svg.match(/data-node=/g) ?? []).length,first.nodes.length);
});

test("default POI spacing grows from the centre toward the map edge",()=>{
  const map=generateOrganicMap({seed:"radial-density",widthKm:200,heightKm:200,poiCount:40});
  const pois=map.nodes.filter(node=>node.kind==="poi");
  const radialDistance=(node:{x:number;y:number})=>Math.hypot(node.x/100,node.y/100)/Math.SQRT2;
  const nearestSpacing=(node:{id:string;x:number;y:number})=>Math.min(...pois.filter(other=>other.id!==node.id).map(other=>Math.hypot(other.x-node.x,other.y-node.y)));
  const inner=pois.filter(node=>radialDistance(node)<=.45).map(nearestSpacing);
  const outer=pois.filter(node=>radialDistance(node)>=.65).map(nearestSpacing);
  assert.ok(inner.length>=6&&outer.length>=3,"density comparison needs POIs in both radial bands");
  const average=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
  assert.ok(average(inner)<average(outer)*.75,`expected tighter central spacing, got ${average(inner).toFixed(1)} km versus ${average(outer).toFixed(1)} km`);
});

test("the second connectivity pass gives selected two-road POIs a third exit",()=>{
  const withoutPass=generateOrganicMap({seed:"third-connections",widthKm:200,heightKm:200,poiCount:40,thirdConnectionRatio:0});
  const fullPass=generateOrganicMap({seed:"third-connections",widthKm:200,heightKm:200,poiCount:40,thirdConnectionRatio:1});
  const degrees=(map:typeof withoutPass)=>new Map(map.nodes.map(node=>[node.id,map.edges.filter(edge=>edge.a===node.id||edge.b===node.id).length]));
  const before=degrees(withoutPass); const after=degrees(fullPass);
  const candidates=withoutPass.nodes.filter(node=>node.kind==="poi"&&before.get(node.id)===2);
  const upgraded=candidates.filter(node=>(after.get(node.id)??0)>=3);
  assert.ok(candidates.length>=5,"test seed needs enough two-road POIs");
  assert.ok(upgraded.length>=Math.floor(candidates.length*.7),`expected most candidates to gain a third exit, upgraded ${upgraded.length}/${candidates.length}`);
  assert.ok(fullPass.edges.length>withoutPass.edges.length);
});

test("forest cost changes route growth without blocking the terrain",()=>{
  const cheap=generateOrganicMap({seed:"forest-routing",widthKm:200,heightKm:200,poiCount:40,forestCost:1});
  const expensive=generateOrganicMap({seed:"forest-routing",widthKm:200,heightKm:200,poiCount:40,forestCost:4});
  assert.deepEqual(cheap.features?.filter(feature=>feature.kind==="forest"),expensive.features?.filter(feature=>feature.kind==="forest"));
  assert.notDeepEqual(cheap.edges.map(edge=>edge.geometry),expensive.edges.map(edge=>edge.geometry));
});

test("generated edge geometry drives routes and movement along curved roads",()=>{
  const map=generateOrganicMap({seed:"geometry-seed",gridSize:31,poiCount:14});
  const edge=map.edges.find(candidate=>(candidate.geometry?.length ?? 0)>2)!;
  const midpoint=pointAlongEdge(map,edge.a,edge.b,.5);
  const a=map.nodes.find(node=>node.id===edge.a)!; const b=map.nodes.find(node=>node.id===edge.b)!;
  assert.ok(Math.hypot(midpoint.x-(a.x+b.x)/2,midpoint.y-(a.y+b.y)/2)>.01);
  const route=routesSvg(map,[[edge.a,edge.b]]);
  assert.ok((route.match(/,/g) ?? []).length>2);
});

test("a generated map starts a populated match",async()=>{
  const map=generateOrganicMap({seed:"playable-seed",widthKm:200,heightKm:200,poiCount:40});
  const config=configForMap(map,map.defaultCampNodeId!,defaultConfig);
  const engine=await MatchEngine.create({id:"organic",seed:"engine",map,config,teams:exampleTeams(),campNodeId:map.defaultCampNodeId!},async()=>{});
  await engine.start();
  assert.equal(engine.state.bandits.length,defaultConfig.banditCount*engine.state.teams.length);
  assert.ok(engine.state.bandits.every(journey=>journey.routeNodeIds.length>1));
  assert.ok(engine.state.bandits.every(journey=>journey.routeNodeIds[0]===journey.destinationNodeId&&journey.routeNodeIds.at(-1)===map.defaultCampNodeId));
});

test("zero POIs produce a terrain-only non-playable preview",()=>{
  const map=generateOrganicMap({seed:"terrain-only",poiCount:0});
  assert.equal(map.nodes.filter(node=>node.kind==="poi").length,0);
  assert.equal(map.nodes.length,1);
  assert.equal(map.edges.length,0);
  assert.equal(map.defaultCampNodeId,undefined);
  assert.ok(map.features?.some(feature=>feature.kind==="water"));
});

test("the generator supports the 500 POI ceiling",()=>{
  const map=generateOrganicMap({seed:"poi-ceiling",poiCount:500,loopRatio:0,thirdConnectionRatio:0,lakeCount:0,mountainCount:0,forestCount:0});
  assert.equal(map.nodes.filter(node=>node.kind==="poi").length,500);
  assert.ok([...shortestDistances(map,map.defaultBaseNodeId).values()].every(Number.isFinite));
});
