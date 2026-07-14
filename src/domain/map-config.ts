import { shortestDistances } from "./graph.js";
import type { GameConfig, RoadMap, UnitType } from "./types.js";

export const defaultRoundTripRealMinutes:Record<UnitType|"bandit",number>={
  scout:3.5,
  patrol:4,
  builder:5,
  bandit:6,
};

export function baseRoundTripKm(map:RoadMap):number {
  const distances=Array.from(shortestDistances(map,map.defaultBaseNodeId).values()).filter(Number.isFinite);
  return Math.max(0,...distances)*2;
}

export function defaultMovementSpeedsForMap(map:RoadMap):GameConfig["speedKmPerHour"] {
  const distanceKm=baseRoundTripKm(map);
  return Object.fromEntries(Object.entries(defaultRoundTripRealMinutes).map(([type,minutes])=>[
    type,
    Math.max(1,Math.min(5_000,Math.round(distanceKm/minutes*10)/10)),
  ])) as GameConfig["speedKmPerHour"];
}

export function configForMap(map: RoadMap, campNodeId: string, source: GameConfig): GameConfig {
  const config = structuredClone(source);
  config.speedKmPerHour=defaultMovementSpeedsForMap(map);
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
