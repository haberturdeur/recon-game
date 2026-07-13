import type { Point, RoadMap } from "./types.js";

export interface Route {
  nodeIds: string[];
  distanceKm: number;
}

function nodeById(map: RoadMap, id: string) {
  const node = map.nodes.find((candidate) => candidate.id === id);
  if (!node) throw new Error(`Unknown road node: ${id}`);
  return node;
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
  const edge = map.edges.find(
    (candidate) =>
      (candidate.a === a && candidate.b === b) ||
      (candidate.a === b && candidate.b === a),
  );
  if (!edge) throw new Error(`Nodes ${a} and ${b} are not connected`);
  return edge.distanceKm;
}

export function shortestRoute(map: RoadMap, start: string, end: string): Route {
  nodeById(map, start);
  nodeById(map, end);
  const distance = new Map<string, number>(map.nodes.map((node) => [node.id, Infinity]));
  const previous = new Map<string, string>();
  const unvisited = new Set(map.nodes.map((node) => node.id));
  distance.set(start, 0);

  while (unvisited.size > 0) {
    let current: string | undefined;
    let currentDistance = Infinity;
    for (const id of unvisited) {
      const candidate = distance.get(id) ?? Infinity;
      if (candidate < currentDistance || (candidate === currentDistance && id < (current ?? id))) {
        current = id;
        currentDistance = candidate;
      }
    }
    if (current === undefined || currentDistance === Infinity) break;
    unvisited.delete(current);
    if (current === end) break;

    for (const edge of map.edges) {
      const neighbor = edge.a === current ? edge.b : edge.b === current ? edge.a : undefined;
      if (!neighbor || !unvisited.has(neighbor)) continue;
      const alternative = currentDistance + edge.distanceKm;
      if (alternative < (distance.get(neighbor) ?? Infinity)) {
        distance.set(neighbor, alternative);
        previous.set(neighbor, current);
      }
    }
  }

  const total = distance.get(end) ?? Infinity;
  if (!Number.isFinite(total)) throw new Error(`No route from ${start} to ${end}`);
  const nodeIds = [end];
  while (nodeIds[0] !== start) {
    const parent = previous.get(nodeIds[0]!);
    if (!parent) throw new Error(`Incomplete route from ${start} to ${end}`);
    nodeIds.unshift(parent);
  }
  return { nodeIds, distanceKm: total };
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
