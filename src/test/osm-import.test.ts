import assert from "node:assert/strict";
import test from "node:test";
import { mapAttributionHtml, mapSvg } from "../client/shared.js";
import { shortestRoute } from "../domain/graph.js";
import { convertOverpassToRoadMap, overpassQuery, type OverpassResponse } from "../maps/osm-import.js";

const response:OverpassResponse={elements:[
  {type:"node",id:1,lat:50.00,lon:14.00},{type:"node",id:2,lat:50.00,lon:14.01},{type:"node",id:3,lat:50.00,lon:14.02},
  {type:"node",id:4,lat:50.01,lon:14.01},{type:"node",id:5,lat:50.02,lon:14.01},
  {type:"node",id:6,lat:50.03,lon:14.00},{type:"node",id:7,lat:50.03,lon:14.01},
  {type:"node",id:8,lat:50.0005,lon:14.01},
  {type:"node",id:10,lat:50.005,lon:14.012},{type:"node",id:11,lat:50.005,lon:14.018},
  {type:"node",id:12,lat:50.012,lon:14.018},{type:"node",id:13,lat:50.012,lon:14.012},
  {type:"way",id:101,nodes:[1,2,3],tags:{highway:"residential"}},
  {type:"way",id:102,nodes:[2,4,5],tags:{highway:"primary"}},
  {type:"way",id:103,nodes:[6,7],tags:{highway:"motorway"}},
  {type:"way",id:104,nodes:[10,11,12,13,10],tags:{landuse:"forest"}},
  {type:"way",id:105,nodes:[2,8],tags:{highway:"service"}},
]};

test("Overpass conversion separates simplified routing from full cartography",()=>{
  const map=convertOverpassToRoadMap(response,{id:"osm-fixture",name:"OSM fixture",bbox:[49.99,13.99,50.04,14.03],fetchedAt:"2026-07-13T00:00:00.000Z"});
  assert.equal(map.nodes.length,4);
  assert.equal(map.edges.length,3);
  assert.equal(map.features?.filter(feature=>feature.kind==="road").length,2);
  assert.equal(map.features?.filter(feature=>feature.kind==="forest").length,1);
  assert.equal(map.features?.some(feature=>feature.id==="osm-way-103"),false);
  assert.equal(map.features?.some(feature=>feature.id==="osm-way-105"),false);
  assert.equal(map.nodes.some(node=>node.id==="osm-8"),false);
  assert.ok(map.defaultCampNodeId);
  assert.ok(shortestRoute(map,"osm-1","osm-5").distanceKm>0);
  assert.equal(map.source?.attribution,"© OpenStreetMap contributors");

  const svg=mapSvg({map,stations:[{id:"base",teamId:"modra",kind:"base",nodeId:map.defaultBaseNodeId,activeAtMinute:0}]});
  assert.match(svg,/class="map-feature map-road minor"/);
  assert.match(svg,/class="map-feature map-forest minor"/);
  assert.match(svg,/data-map-layer="grid"/);
  assert.match(svg,/class="node osm-node placeable-node osm-junction /);
  assert.equal((svg.match(/osm-junction/g) ?? []).length,1);
  assert.equal((svg.match(/placeable-node/g) ?? []).length,map.nodes.length);
  assert.match(svg,/Bod pro umístění/);
  assert.match(mapAttributionHtml(map),/OpenStreetMap contributors/);

  const visualWidth=Math.max(...map.features!.flatMap(feature=>feature.points.map(point=>point.x)))-Math.min(...map.features!.flatMap(feature=>feature.points.map(point=>point.x)));
  const stationWidth=Number(svg.match(/class="station"[^>]*width="([^"]+)"/)?.[1]);
  const nodeRadius=Number(svg.match(/class="node osm-node[^>]*r="([^"]+)"/)?.[1]);
  assert.ok(stationWidth/visualWidth<0.015,"station symbol should occupy less than 1.5% of map width");
  assert.ok(nodeRadius*2/visualWidth<0.01,"routing-node symbol should occupy less than 1% of map width");
});

test("Overpass query requests roads and visible geographic context",()=>{
  const query=overpassQuery([49.9,14.1,50.0,14.2]);
  assert.match(query,/\["highway"\]/);
  assert.match(query,/waterway/);
  assert.match(query,/landuse/);
  assert.match(query,/49\.9,14\.1,50,14\.2/);
});
