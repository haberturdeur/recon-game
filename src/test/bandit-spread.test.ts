import assert from "node:assert/strict";
import test from "node:test";
import { MatchEngine } from "../domain/engine.js";
import { pointAlongEdge } from "../domain/graph.js";
import { generateOrganicMap } from "../domain/organic-map.js";
import { defaultConfig, exampleTeams } from "../domain/synthetic-map.js";
import type { RoadMap } from "../domain/types.js";

function currentDistanceFromCamp(map:RoadMap,journey:MatchEngine["state"]["bandits"][number],minute:number):number {
  const segment=journey.segments.find(candidate=>candidate.startMinute<=minute&&candidate.endMinute>=minute);
  if (!segment) return 0;
  const duration=segment.endMinute-segment.startMinute;
  const progress=duration<=0?0:(minute-segment.startMinute)/duration;
  const {x,y}=pointAlongEdge(map,segment.fromNodeId,segment.toNodeId,progress);
  const camp=map.nodes.find(node=>node.id===map.defaultCampNodeId)!;
  return Math.hypot(x-camp.x,y-camp.y);
}

test("initial bandits spread across a wide map",async()=>{
  const coordinates=[-200,-150,-100,-50,0,50,100,150,200];
  const map:RoadMap={
    id:"wide-bandit-map",name:"Wide bandit map",defaultBaseNodeId:"n4",defaultCampNodeId:"n4",gridCellKm:10,
    nodes:coordinates.map((x,index)=>({id:`n${index}`,x,y:0})),
    edges:coordinates.slice(1).map((_,index)=>({a:`n${index}`,b:`n${index+1}`,distanceKm:50})),
  };
  const engine=await MatchEngine.create({
    id:"wide-bandits",seed:"spread-seed",map,
    config:{...structuredClone(defaultConfig),banditCount:40,banditInitialActiveFraction:1},teams:exampleTeams(),campNodeId:"n4",
  },async()=>undefined);
  await engine.start();
  const blue=engine.state.bandits.filter(journey=>journey.teamId==="modra");
  const destinationDistances=blue.map(journey=>Math.abs(map.nodes.find(node=>node.id===journey.destinationNodeId)!.x));
  const currentDistances=blue.map(journey=>currentDistanceFromCamp(map,journey,engine.state.simMinute)).sort((a,b)=>a-b);
  assert.ok(Math.max(...destinationDistances)>100,"bandits should reach beyond the former 100 km cap");
  assert.ok(new Set(blue.map(journey=>journey.destinationNodeId)).size>=6,"bandits should use routes throughout the map");
  assert.ok(currentDistances[19]!>=70,"the median initial position should not be compressed around the camp");
  assert.ok(currentDistances.filter(distance=>distance>100).length>=12,"many initial bandits should visibly cover the outer map");
});

test("bandit destinations have no minimum or maximum distance from camp",async()=>{
  for (const distanceKm of [1,5_000]) {
    const map:RoadMap={
      id:`unlimited-${distanceKm}`,name:"Unlimited",defaultBaseNodeId:"camp",defaultCampNodeId:"camp",gridCellKm:1,
      nodes:[{id:"camp",x:0,y:0},{id:"destination",x:distanceKm,y:0}],
      edges:[{a:"camp",b:"destination",distanceKm}],
    };
    const engine=await MatchEngine.create({
      id:`unlimited-${distanceKm}`,seed:"unlimited",map,
      config:{...structuredClone(defaultConfig),banditCount:1,banditInitialActiveFraction:1},teams:exampleTeams(),campNodeId:"camp",
    },async()=>undefined);
    await engine.start();
    assert.ok(engine.state.bandits.every(journey=>journey.destinationNodeId==="destination"));
  }
});

test("initial bandit positions cover geographic map radius rather than routed kilometres",async()=>{
  const map=generateOrganicMap({seed:"geographic-bandit-spread",widthKm:400,heightKm:400,poiCount:120,gridSize:101});
  const camp=map.nodes.find(node=>node.id===map.defaultCampNodeId)!;
  const maximumRadius=Math.max(...map.nodes.map(node=>Math.hypot(node.x-camp.x,node.y-camp.y)));
  const engine=await MatchEngine.create({
    id:"geographic-bandits",seed:"geographic-spread",map,
    config:{...structuredClone(defaultConfig),banditCount:120,banditInitialActiveFraction:1},teams:exampleTeams(),campNodeId:camp.id,
  },async()=>undefined);
  await engine.start();
  const distances=engine.state.bandits
    .filter(journey=>journey.teamId==="modra")
    .map(journey=>currentDistanceFromCamp(map,journey,engine.state.simMinute))
    .sort((a,b)=>a-b);
  assert.ok(distances[59]!>=maximumRadius*.45,"the median initial position should reach the middle geographic radius");
  assert.ok(distances[107]!>=maximumRadius*.72,"the outer initial positions should cover the geographic edge");
});
