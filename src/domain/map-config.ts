import { shortestDistances } from "./graph.js";
import type { GameConfig, RoadMap, UnitType } from "./types.js";

export const defaultRoundTripRealMinutes:Record<UnitType|"bandit",number>={
  scout:3.5,
  patrol:4,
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
  const farthestRoadKm=baseRoundTripKm(map)/2;
  config.baseDeploymentKm=Math.max(source.baseDeploymentKm,Math.ceil(farthestRoadKm/3));
  config.outpostDeploymentKm=Math.ceil(config.baseDeploymentKm*3/4);
  const hasDestination=[...shortestDistances(map,campNodeId).values()].some(distance=>Number.isFinite(distance)&&distance>0);
  if (!hasDestination) throw new Error("Selected camp has no reachable bandit destinations");
  return config;
}
