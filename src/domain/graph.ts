import type { Point, RoadMap } from "./types.js";

export interface Route {
  nodeIds: string[];
  distanceKm: number;
}

interface Neighbor {
  id: string;
  distanceKm: number;
}

export const maximumMapGridCells = 26;

export function mapGridLayout(map:RoadMap):{
  minX:number;minY:number;maxX:number;maxY:number;cellSize:number;columns:number;rows:number;
} {
  const featurePoints=map.features?.flatMap(feature=>feature.points)??[];
  const points=[...map.nodes,...featurePoints];
  const rawMinX=Math.min(...points.map(point=>point.x));
  const rawMinY=Math.min(...points.map(point=>point.y));
  const rawMaxX=Math.max(...points.map(point=>point.x));
  const rawMaxY=Math.max(...points.map(point=>point.y));
  const rawWidth=rawMaxX-rawMinX;
  const rawHeight=rawMaxY-rawMinY;
  const margin=map.source?Math.max(.1,Math.max(rawWidth,rawHeight)*.03):8;
  const minX=rawMinX-margin;
  const minY=rawMinY-margin;
  const maxX=rawMaxX+margin;
  const maxY=rawMaxY+margin;
  const width=maxX-minX;
  const height=maxY-minY;
  const cellSize=Math.max(map.gridCellKm,width/maximumMapGridCells,height/maximumMapGridCells);
  return {
    minX,minY,maxX,maxY,cellSize,
    columns:Math.min(maximumMapGridCells,Math.max(1,Math.ceil(width/cellSize-1e-9))),
    rows:Math.min(maximumMapGridCells,Math.max(1,Math.ceil(height/cellSize-1e-9))),
  };
}

function nodeById(map: RoadMap, id: string) {
  const node = map.nodes.find((candidate) => candidate.id === id);
  if (!node) throw new Error(`Unknown road node: ${id}`);
  return node;
}

function roadEdge(map:RoadMap,a:string,b:string) {
  const edge=map.edges.find(candidate=>(candidate.a===a&&candidate.b===b)||(candidate.a===b&&candidate.b===a));
  if (!edge) throw new Error(`Nodes ${a} and ${b} are not connected`);
  return edge;
}

function adjacency(map: RoadMap): Map<string, Neighbor[]> {
  const result = new Map<string, Neighbor[]>(map.nodes.map((node) => [node.id, []]));
  for (const edge of map.edges) {
    result.get(edge.a)?.push({ id: edge.b, distanceKm: edge.distanceKm });
    result.get(edge.b)?.push({ id: edge.a, distanceKm: edge.distanceKm });
  }
  for (const neighbors of result.values()) neighbors.sort((a, b) => a.id.localeCompare(b.id));
  return result;
}

class MinHeap {
  private values: Array<{ id: string; distance: number }> = [];

  push(value: { id: string; distance: number }) {
    this.values.push(value);
    let index = this.values.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.compare(this.values[parent]!, value) <= 0) break;
      this.values[index] = this.values[parent]!;
      index = parent;
    }
    this.values[index] = value;
  }

  pop(): { id: string; distance: number } | undefined {
    const first = this.values[0];
    const last = this.values.pop();
    if (!first || !last || this.values.length === 0) return first;
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      if (left >= this.values.length) break;
      let child = left;
      if (right < this.values.length && this.compare(this.values[right]!, this.values[left]!) < 0) child = right;
      if (this.compare(last, this.values[child]!) <= 0) break;
      this.values[index] = this.values[child]!;
      index = child;
    }
    this.values[index] = last;
    return first;
  }

  get size() { return this.values.length; }
  private compare(a: { id: string; distance: number }, b: { id: string; distance: number }) {
    return a.distance - b.distance || a.id.localeCompare(b.id);
  }
}

function dijkstra(map: RoadMap, start: string, target?: string) {
  nodeById(map, start);
  if (target) nodeById(map, target);
  const neighbors = adjacency(map);
  const distances = new Map<string, number>(map.nodes.map((node) => [node.id, Infinity]));
  const previous = new Map<string, string>();
  const heap = new MinHeap();
  distances.set(start, 0);
  heap.push({ id: start, distance: 0 });

  while (heap.size > 0) {
    const current = heap.pop()!;
    if (current.distance !== distances.get(current.id)) continue;
    if (current.id === target) break;
    for (const neighbor of neighbors.get(current.id) ?? []) {
      const alternative = current.distance + neighbor.distanceKm;
      const known = distances.get(neighbor.id) ?? Infinity;
      if (alternative < known) {
        distances.set(neighbor.id, alternative);
        previous.set(neighbor.id, current.id);
        heap.push({ id: neighbor.id, distance: alternative });
      }
    }
  }
  return { distances, previous };
}

export function pointAtNode(map: RoadMap, nodeId: string): Point {
  const node = nodeById(map, nodeId);
  return { x: node.x, y: node.y };
}

export function straightLineKm(map: RoadMap, a: string, b: string): number {
  const first = nodeById(map, a);
  const second = nodeById(map, b);
  return Math.hypot(first.x - second.x, first.y - second.y);
}

export function edgeDistance(map: RoadMap, a: string, b: string): number {
  return roadEdge(map,a,b).distanceKm;
}

export function edgeGeometry(map:RoadMap,fromNodeId:string,toNodeId:string):Point[] {
  if (fromNodeId===toNodeId) return [pointAtNode(map,fromNodeId)];
  const edge=roadEdge(map,fromNodeId,toNodeId);
  const points=edge.geometry?.length ? edge.geometry : [pointAtNode(map,edge.a),pointAtNode(map,edge.b)];
  return edge.a===fromNodeId ? points : [...points].reverse();
}

export function pointAlongEdge(map:RoadMap,fromNodeId:string,toNodeId:string,progress:number):Point {
  const points=edgeGeometry(map,fromNodeId,toNodeId);
  if (points.length===1) return {...points[0]!};
  const lengths=points.slice(1).map((point,index)=>Math.hypot(point.x-points[index]!.x,point.y-points[index]!.y));
  const total=lengths.reduce((sum,length)=>sum+length,0);
  let target=Math.max(0,Math.min(1,progress))*total;
  for (let index=0;index<lengths.length;index+=1) {
    const segmentLength=lengths[index]!;
    if (target>segmentLength&&index<lengths.length-1) { target-=segmentLength; continue; }
    const from=points[index]!; const to=points[index+1]!;
    const local=segmentLength===0?1:target/segmentLength;
    return {x:from.x+(to.x-from.x)*local,y:from.y+(to.y-from.y)*local};
  }
  return {...points.at(-1)!};
}

export function shortestRoute(map: RoadMap, start: string, end: string): Route {
  const { distances, previous } = dijkstra(map, start, end);
  const total = distances.get(end) ?? Infinity;
  if (!Number.isFinite(total)) throw new Error(`No route from ${start} to ${end}`);
  const nodeIds = [end];
  while (nodeIds[0] !== start) {
    const parent = previous.get(nodeIds[0]!);
    if (!parent) throw new Error(`Incomplete route from ${start} to ${end}`);
    nodeIds.unshift(parent);
  }
  return { nodeIds, distanceKm: total };
}

export function shortestDistances(map: RoadMap, start: string): Map<string, number> {
  return dijkstra(map, start).distances;
}

export function joinRoutes(routes: Route[]): Route {
  const nodeIds: string[] = [];
  let distanceKm = 0;
  for (const route of routes) {
    nodeIds.push(...(nodeIds.length === 0 ? route.nodeIds : route.nodeIds.slice(1)));
    distanceKm += route.distanceKm;
  }
  return { nodeIds, distanceKm };
}

export function routeThrough(map: RoadMap, stops: string[]): Route {
  if (stops.length < 2) throw new Error("A route needs at least two stops");
  const routes: Route[] = [];
  for (let index = 1; index < stops.length; index += 1) {
    routes.push(shortestRoute(map, stops[index - 1]!, stops[index]!));
  }
  return joinRoutes(routes);
}
