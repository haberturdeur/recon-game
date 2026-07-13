import { shortestDistances } from "../domain/graph.js";
import type { MapFeature, Point, RoadEdge, RoadMap, RoadNode } from "../domain/types.js";

export interface OverpassNode {
  type: "node";
  id: number;
  lat: number;
  lon: number;
}

export interface OverpassWay {
  type: "way";
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

export interface OverpassResponse {
  elements: Array<OverpassNode | OverpassWay | { type: string; id: number }>;
}

export interface OsmImportOptions {
  id: string;
  name: string;
  bbox: [number, number, number, number];
  fetchedAt: string;
  minimumDeadEndRoadKm?: number;
}

export const defaultMinimumDeadEndRoadKm = 0.2;

const allowedHighways = new Set([
  "primary", "secondary", "tertiary", "unclassified", "residential",
  "living_street", "service", "track", "bridleway", "path",
]);

function isTraversableRoad(way: OverpassWay): boolean {
  const tags = way.tags ?? {};
  if (!tags.highway || !allowedHighways.has(tags.highway)) return false;
  if (["private", "no"].includes(tags.access ?? "")) return false;
  if (tags.horse === "no") return false;
  return way.nodes.length >= 2;
}

function nonRoadFeatureKind(way: OverpassWay): MapFeature["kind"] | undefined {
  const tags = way.tags ?? {};
  if (tags.highway) return undefined;
  if (tags.natural === "water" || tags.water) return "water";
  if (tags.natural === "wood" || tags.landuse === "forest") return "forest";
  if (["residential", "commercial", "industrial", "retail"].includes(tags.landuse ?? "")) return "settlement";
  if (["river", "stream", "canal"].includes(tags.waterway ?? "")) return "river";
  return undefined;
}

function haversineKm(a: OverpassNode, b: OverpassNode): number {
  const radians = Math.PI / 180;
  const lat1 = a.lat * radians;
  const lat2 = b.lat * radians;
  const deltaLat = (b.lat - a.lat) * radians;
  const deltaLon = (b.lon - a.lon) * radians;
  const value = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  return 6_371.0088 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function projector(bbox: [number, number, number, number]) {
  const [south, west, north, east] = bbox;
  const centerLat = (south + north) / 2;
  const centerLon = (west + east) / 2;
  const cosLat = Math.cos(centerLat * Math.PI / 180);
  return (node: OverpassNode): Point => ({
    x: (node.lon - centerLon) * 111.32 * cosLat,
    y: -(node.lat - centerLat) * 110.574,
  });
}

function rawEdgeKey(a: number, b: number): string { return a < b ? `${a}:${b}` : `${b}:${a}`; }
function roadEdgeKey(a: string, b: string): string { return a < b ? `${a}:${b}` : `${b}:${a}`; }

function removeRawEdge(adjacency: Map<number, Map<number, number>>, a: number, b: number): void {
  adjacency.get(a)?.delete(b);
  adjacency.get(b)?.delete(a);
}

function pruneShortDeadEnds(adjacency: Map<number, Map<number, number>>, minimumKm: number): void {
  if (minimumKm <= 0) return;
  let changed = true;
  while (changed) {
    changed = false;
    const leaves = [...adjacency].filter(([,neighbors]) => neighbors.size === 1).map(([nodeId]) => nodeId);
    for (const leaf of leaves) {
      if ((adjacency.get(leaf)?.size ?? 0) !== 1) continue;
      const branch: Array<[number,number]> = [];
      let distanceKm = 0;
      let previous: number | undefined;
      let current = leaf;
      while (true) {
        const nextEntry = [...(adjacency.get(current) ?? [])].find(([nodeId]) => nodeId !== previous);
        if (!nextEntry) break;
        const [next,distance] = nextEntry;
        branch.push([current,next]);
        distanceKm += distance;
        previous = current;
        current = next;
        if ((adjacency.get(current)?.size ?? 0) !== 2) break;
      }
      if (distanceKm > minimumKm) continue;
      for (const [a,b] of branch) removeRawEdge(adjacency,a,b);
      changed = true;
    }
  }
  for (const [nodeId,neighbors] of adjacency) if (neighbors.size === 0) adjacency.delete(nodeId);
}

function largestComponent(nodes: RoadNode[], edges: RoadEdge[]) {
  const adjacency = new Map(nodes.map((node) => [node.id, [] as string[]]));
  for (const edge of edges) {
    adjacency.get(edge.a)?.push(edge.b);
    adjacency.get(edge.b)?.push(edge.a);
  }
  const unseen = new Set(nodes.map((node) => node.id));
  let largest = new Set<string>();
  while (unseen.size > 0) {
    const start = unseen.values().next().value as string;
    const component = new Set<string>();
    const queue = [start];
    unseen.delete(start);
    while (queue.length > 0) {
      const current = queue.shift()!;
      component.add(current);
      for (const neighbor of adjacency.get(current) ?? []) {
        if (unseen.delete(neighbor)) queue.push(neighbor);
      }
    }
    if (component.size > largest.size) largest = component;
  }
  return {
    nodes: nodes.filter((node) => largest.has(node.id)),
    edges: edges.filter((edge) => largest.has(edge.a) && largest.has(edge.b)),
  };
}

export function convertOverpassToRoadMap(response: OverpassResponse, options: OsmImportOptions): RoadMap {
  const osmNodes = new Map<number, OverpassNode>();
  const ways: OverpassWay[] = [];
  for (const element of response.elements) {
    if (element.type === "node" && "lat" in element) osmNodes.set(element.id, element as OverpassNode);
    if (element.type === "way" && "nodes" in element) ways.push(element as OverpassWay);
  }
  const project = projector(options.bbox);
  const minimumDeadEndRoadKm = options.minimumDeadEndRoadKm ?? defaultMinimumDeadEndRoadKm;
  if (!Number.isFinite(minimumDeadEndRoadKm) || minimumDeadEndRoadKm < 0) throw new Error("Minimum dead-end road length must be zero or greater");
  const roadWays = ways.filter(isTraversableRoad).filter((way) => way.nodes.every((nodeId) => osmNodes.has(nodeId)));
  if (roadWays.length === 0) throw new Error("OSM extract contains no eligible roads");

  const rawAdjacency = new Map<number, Map<number, number>>();
  const closedLoopAnchors = new Set<number>();
  const wayRawEdges = new Map<number,string[]>();
  for (const way of roadWays) {
    if (way.nodes[0] === way.nodes.at(-1) && way.nodes.length > 3) {
      closedLoopAnchors.add(way.nodes[0]!);
      closedLoopAnchors.add(way.nodes[Math.floor(way.nodes.length / 2)]!);
    }
    const edgeKeys: string[] = [];
    for (let index = 1; index < way.nodes.length; index += 1) {
      const a = way.nodes[index - 1]!;
      const b = way.nodes[index]!;
      if (a === b) continue;
      edgeKeys.push(rawEdgeKey(a,b));
      const distance = haversineKm(osmNodes.get(a)!, osmNodes.get(b)!);
      if (!rawAdjacency.has(a)) rawAdjacency.set(a, new Map());
      if (!rawAdjacency.has(b)) rawAdjacency.set(b, new Map());
      rawAdjacency.get(a)!.set(b, Math.min(rawAdjacency.get(a)!.get(b) ?? Infinity, distance));
      rawAdjacency.get(b)!.set(a, Math.min(rawAdjacency.get(b)!.get(a) ?? Infinity, distance));
    }
    wayRawEdges.set(way.id,edgeKeys);
  }
  pruneShortDeadEnds(rawAdjacency,minimumDeadEndRoadKm);

  const retained = new Set<number>();
  for (const [nodeId, neighbors] of rawAdjacency) {
    if (neighbors.size !== 2 || closedLoopAnchors.has(nodeId)) retained.add(nodeId);
  }
  const graphNodes: RoadNode[] = [...retained].map((nodeId) => ({ id:`osm-${nodeId}`, ...project(osmNodes.get(nodeId)!) }));
  const graphEdges = new Map<string, RoadEdge>();
  const visitedRawEdges = new Set<string>();
  for (const start of retained) {
    for (const [first, firstDistance] of rawAdjacency.get(start) ?? []) {
      const initialKey = rawEdgeKey(start, first);
      if (visitedRawEdges.has(initialKey)) continue;
      let previous = start;
      let current = first;
      let distanceKm = firstDistance;
      const geometry:Point[]=[project(osmNodes.get(start)!),project(osmNodes.get(first)!)];
      visitedRawEdges.add(initialKey);
      while (!retained.has(current)) {
        const nextEntry = [...(rawAdjacency.get(current) ?? [])].find(([nodeId]) => nodeId !== previous);
        if (!nextEntry) break;
        const [next, nextDistance] = nextEntry;
        visitedRawEdges.add(rawEdgeKey(current, next));
        previous = current;
        current = next;
        distanceKm += nextDistance;
        geometry.push(project(osmNodes.get(next)!));
      }
      if (current === start || !retained.has(current)) continue;
      const a = `osm-${start}`;
      const b = `osm-${current}`;
      const key = roadEdgeKey(a, b);
      const existing = graphEdges.get(key);
      if (!existing || distanceKm < existing.distanceKm) graphEdges.set(key, { a, b, distanceKm, geometry });
    }
  }
  const connected = largestComponent(graphNodes, [...graphEdges.values()]);
  if (connected.nodes.length < 2) throw new Error("OSM road graph has no connected playable component");

  const survivingRawEdges = new Set<string>();
  for (const [a,neighbors] of rawAdjacency) for (const b of neighbors.keys()) survivingRawEdges.add(rawEdgeKey(a,b));
  const visibleRoadWayIds = new Set(roadWays.filter((way) => wayRawEdges.get(way.id)?.some((key) => survivingRawEdges.has(key))).map((way) => way.id));
  const visualFeatures: MapFeature[] = ways.flatMap((way) => {
    const kind = visibleRoadWayIds.has(way.id) ? "road" : nonRoadFeatureKind(way);
    if (!kind || !way.nodes.every((nodeId) => osmNodes.has(nodeId))) return [];
    const points = way.nodes.map((nodeId) => project(osmNodes.get(nodeId)!));
    const highway = way.tags?.highway;
    return [{
      id:`osm-way-${way.id}`,
      kind,
      points,
      closed: way.nodes[0] === way.nodes.at(-1),
      detail: kind === "road" && ["primary","secondary","tertiary"].includes(highway ?? "") ? "major" : "minor",
    } satisfies MapFeature];
  });

  const base = connected.nodes.reduce((best, node) => Math.hypot(node.x,node.y) < Math.hypot(best.x,best.y) ? node : best, connected.nodes[0]!);
  const provisional: RoadMap = {
    id:options.id,
    name:options.name,
    nodes:connected.nodes,
    edges:connected.edges,
    defaultBaseNodeId:base.id,
    gridCellKm:Math.max(1, Math.round(Math.max(
      Math.max(...connected.nodes.map((node)=>node.x))-Math.min(...connected.nodes.map((node)=>node.x)),
      Math.max(...connected.nodes.map((node)=>node.y))-Math.min(...connected.nodes.map((node)=>node.y)),
    )/20)),
    features:visualFeatures,
    source:{kind:"osm",attribution:"© OpenStreetMap contributors",licenseUrl:"https://www.openstreetmap.org/copyright",fetchedAt:options.fetchedAt,bbox:options.bbox},
  };
  const candidates = [...shortestDistances(provisional,base.id)].filter(([,distance])=>Number.isFinite(distance)).sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0]));
  provisional.defaultCampNodeId = candidates[Math.max(0,Math.floor(candidates.length*0.75))]![0];
  return provisional;
}

export function overpassQuery(bbox: [number, number, number, number]): string {
  const bounds = bbox.join(",");
  return `[out:json][timeout:180];(way["highway"](${bounds});way["natural"~"water|wood"](${bounds});way["waterway"~"river|stream|canal"](${bounds});way["landuse"~"forest|residential|commercial|industrial|retail"](${bounds}););(._;>;);out body;`;
}
