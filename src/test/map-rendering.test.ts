import assert from "node:assert/strict";
import test from "node:test";
import { detectionCurveSvg, gridColumnName, mapSvg, missionProgress, missionRouteTooltipCs, printDetectionLegendSvg, realSecondsCs, stationsSvg } from "../client/shared.js";
import { baseRoundTripKm } from "../domain/map-config.js";
import { mapGridLayout } from "../domain/graph.js";
import { MatchEngine } from "../domain/engine.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";

test("omniscient map renders active mission units at interpolated positions", async () => {
  const engine = await MatchEngine.create({
    id: "map-rendering",
    seed: "seed",
    map: syntheticMap,
    config: { ...structuredClone(defaultConfig), banditCount: 0 },
    teams: exampleTeams(),
    campNodeId: "E2",
  }, async () => undefined);
  await engine.syncResourceChest("modra","depo_modra",1,{provisions:255,silver:255,hide:0,lumber:0});
  await engine.start();
  const mission=await engine.dispatchScout("modra","base-modra","N1",0);
  await engine.tick((mission.endsAtMinute-engine.state.simMinute)/4);

  const svg = mapSvg({
    map: engine.state.map,
    stations: engine.state.stations,
    routes: engine.state.missions.map((activeMission) => ({id:activeMission.id,nodeIds:activeMission.routeNodeIds,color:"#dc2626",label:"Modří & průzkumník"})),
    adminState: engine.state,
    ticksPerSecond:2,
  });

  assert.match(svg, /data-mission-unit="mission-/);
  assert.match(svg, /class="unit unit-scout"/);
  assert.match(svg, new RegExp(`data-route-id="${mission.id}" class="route" style="stroke:#dc2626"`));
  assert.match(svg, /<title>Modří &amp; průzkumník<\/title>/);
  assert.ok(Math.abs(missionProgress(mission,engine.state.simMinute)-.25)<.001);
  const tooltip=missionRouteTooltipCs(mission,engine.state.simMinute,"Modří");
  assert.match(tooltip,/Začátek: 1\. den/);
  assert.match(tooltip,/Konec: 1\. den/);
  assert.match(tooltip,/Průběh: 25 %/);
  assert.match(tooltip,/Cíl \/ trasa: N1/);
  const adminTooltip=missionRouteTooltipCs(mission,engine.state.simMinute,"Modří",2);
  assert.match(adminTooltip,/Odjezd: před \d+ s/);
  assert.match(adminTooltip,/ETA: za \d+ s/);
  assert.match(adminTooltip,/Průběh: 25 %/);
  assert.match(svg,/ETA: za \d+ s · Průběh: 25 %/);
  assert.equal(realSecondsCs(30,2),"15 s");
});

test("team stations use team colors and nested sizes at a shared node",()=>{
  const teams=exampleTeams().slice(0,2);
  const svg=stationsSvg(syntheticMap,teams.map((team,index)=>({id:`base-${index}`,teamId:team.id,kind:"base",nodeId:"C",activeAtMinute:0})),teams);
  assert.match(svg,/fill="#dc2626"/);
  assert.match(svg,/fill="#eab308"/);
  const widths=[...svg.matchAll(/width="([^"]+)"/g)].map(match=>Number(match[1]));
  assert.equal(widths.length,2);
  assert.ok(widths[0]!>widths[1]!);
});

test("all placeable road nodes share one visual",()=>{
  const svg=mapSvg({
    map:{
      id:"node-visuals",name:"Node visuals",defaultBaseNodeId:"poi",gridCellKm:5,
      nodes:[
        {id:"poi",x:0,y:0,kind:"poi"},
        {id:"junction",x:10,y:0,kind:"junction"},
        {id:"road",x:20,y:0},
      ],
      edges:[
        {a:"poi",b:"junction",distanceKm:10},
        {a:"junction",b:"road",distanceKm:10},
      ],
    },
    stations:[],
  });
  const renderedNodes=[...svg.matchAll(/data-node="([^"]+)" class="node"[^>]*r="([^"]+)"/g)];
  assert.deepEqual(renderedNodes.map((match)=>match[1]),["poi","junction","road"]);
  assert.equal(new Set(renderedNodes.map((match)=>match[2])).size,1);
  assert.equal((svg.match(/<title>Bod pro umístění<\/title>/g) ?? []).length,3);
  assert.doesNotMatch(svg,/osm-node|osm-junction|poi-node|placeable-node/);
});

test("map grid uses Excel-style pointer-inert vector labels beyond Z",()=>{
  const map={
    id:"large-grid",name:"Large grid",defaultBaseNodeId:"A",gridCellKm:1,
    nodes:[{id:"A",x:0,y:0},{id:"B",x:30,y:30}],
    edges:[{a:"A",b:"B",distanceKm:42}],
  };
  const grid=mapGridLayout(map);
  const svg=mapSvg({map,stations:[]});
  assert.ok(grid.columns>26);
  assert.ok(grid.rows>26);
  assert.match(svg,/data-full-view-box="[^"]+"/);
  assert.match(svg,/data-grid-label="A"/);
  assert.match(svg,/data-grid-label="Z"/);
  assert.match(svg,/data-grid-label="AA"/);
  assert.doesNotMatch(svg,/<text\b/);
  const letterPath=svg.match(/data-grid-label="A"[^>]*d="([^"]+)"/)?.[1];
  const rowPath=svg.match(/data-grid-label="1"[^>]*d="([^"]+)"/)?.[1];
  assert.ok(letterPath&&rowPath&&letterPath!==rowPath,"top-left A and 1 labels must use separate positions");
  assert.deepEqual([0,25,26,27,51,52,701,702].map(gridColumnName),["A","Z","AA","AB","AZ","BA","ZZ","AAA"]);
});

test("detection curves render probability alpha at true map distances",()=>{
  const svg=detectionCurveSvg({x:0,y:0},[
    {distanceKm:0,probabilityPerHour:.8},
    {distanceKm:10,probabilityPerHour:.4},
    {distanceKm:20,probabilityPerHour:0},
  ],"#2563eb","blue-base");
  assert.match(svg,/class="detection-range"[^>]*r="20"/);
  assert.match(svg,/offset="50%"[^>]*stop-opacity="0.152"/);
  assert.match(svg,/class="detection-boundary"[^>]*r="10"/);
  assert.match(svg,/20 km — 0 % za hodinu/);
});

test("print legend renders configured detection circles in map kilometres",()=>{
  const svg=printDetectionLegendSvg(syntheticMap,defaultConfig.defaultDetectionCurves);
  assert.match(svg,/data-print-detection-legend/);
  assert.match(svg,/Dosah pozorování — měřítko mapy/);
  assert.match(svg,/print-detection-outpost[^>]*r="55"/);
  assert.match(svg,/print-detection-base[^>]*r="20"/);
  assert.match(svg,/print-detection-scout[^>]*r="12"/);
  assert.match(svg,/print-detection-patrol[^>]*r="5"/);
  assert.match(svg,/Strážní věž: 55 km/);
});

test("base round-trip estimate reaches the furthest routed point and returns",()=>{
  assert.equal(baseRoundTripKm({
    id:"line",name:"Line",defaultBaseNodeId:"B",gridCellKm:5,
    nodes:[{id:"A",x:0,y:0},{id:"B",x:10,y:0},{id:"C",x:25,y:0}],
    edges:[{a:"A",b:"B",distanceKm:10},{a:"B",b:"C",distanceKm:15}],
  }),30);
});
