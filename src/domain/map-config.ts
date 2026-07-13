import { shortestDistances } from "./graph.js";
import type { GameConfig, RoadMap } from "./types.js";

export function configForMap(map: RoadMap, campNodeId: string, source: GameConfig): GameConfig {
  const config = structuredClone(source);
  const distances = [...shortestDistances(map, campNodeId).values()]
    .filter((distance) => Number.isFinite(distance) && distance > 0)
    .sort((a, b) => a - b);
  if (distances.some((distance) => distance >= config.banditDestinationMinKm && distance <= config.banditDestinationMaxKm)) return config;
  if (distances.length === 0) throw new Error("Selected camp has no reachable bandit destinations");

  const percentile = (ratio: number) => distances[Math.min(distances.length - 1, Math.floor(distances.length * ratio))]!;
  config.banditDestinationMinKm = percentile(0.25);
  config.banditDestinationMaxKm = percentile(0.85);
  return config;
}
