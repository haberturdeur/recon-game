import { defaultMovementSpeedsForMap } from "./map-config.js";
import { defaultEconomyConfig } from "./resources.js";
import type { GameConfig, RoadMap, TeamConfig } from "./types.js";

export const syntheticMap: RoadMap = {
  id: "synthetic-crossroads-v1",
  name: "Zkušební krajina",
  defaultBaseNodeId: "C",
  gridCellKm: 10,
  nodes: [
    { id: "C", x: 0, y: 0 },
    { id: "N1", x: 0, y: -20 },
    { id: "N2", x: 0, y: -40 },
    { id: "S1", x: 0, y: 20 },
    { id: "S2", x: 0, y: 40 },
    { id: "E1", x: 20, y: 0 },
    { id: "E2", x: 40, y: 0 },
    { id: "W1", x: -20, y: 0 },
    { id: "W2", x: -40, y: 0 },
    { id: "NE", x: 25, y: -25 },
    { id: "SE", x: 25, y: 25 },
    { id: "SW", x: -25, y: 25 },
    { id: "NW", x: -25, y: -25 },
  ],
  edges: [
    { a: "C", b: "N1", distanceKm: 20 }, { a: "N1", b: "N2", distanceKm: 20 },
    { a: "C", b: "S1", distanceKm: 20 }, { a: "S1", b: "S2", distanceKm: 20 },
    { a: "C", b: "E1", distanceKm: 20 }, { a: "E1", b: "E2", distanceKm: 20 },
    { a: "C", b: "W1", distanceKm: 20 }, { a: "W1", b: "W2", distanceKm: 20 },
    { a: "N1", b: "NE", distanceKm: 21 }, { a: "NE", b: "E1", distanceKm: 21 },
    { a: "E1", b: "SE", distanceKm: 21 }, { a: "SE", b: "S1", distanceKm: 21 },
    { a: "S1", b: "SW", distanceKm: 21 }, { a: "SW", b: "W1", distanceKm: 21 },
    { a: "W1", b: "NW", distanceKm: 21 }, { a: "NW", b: "N1", distanceKm: 21 },
  ],
};

const detectionCurves = {
  base: [
    { distanceKm: 0, probabilityPerHour: 0.85 },
    { distanceKm: 6, probabilityPerHour: 0.5 },
    { distanceKm: 14, probabilityPerHour: 0.15 },
    { distanceKm: 20, probabilityPerHour: 0 },
  ],
  outpost: [
    { distanceKm: 0, probabilityPerHour: 0.99 },
    { distanceKm: 15, probabilityPerHour: 0.85 },
    { distanceKm: 35, probabilityPerHour: 0.45 },
    { distanceKm: 55, probabilityPerHour: 0 },
  ],
  scout: [
    { distanceKm: 0, probabilityPerHour: 0.9 },
    { distanceKm: 4, probabilityPerHour: 0.55 },
    { distanceKm: 8, probabilityPerHour: 0.15 },
    { distanceKm: 12, probabilityPerHour: 0 },
  ],
  scoutTravel: [],
  patrol: [
    { distanceKm: 0, probabilityPerHour: 0.65 },
    { distanceKm: 1.5, probabilityPerHour: 0.4 },
    { distanceKm: 3.5, probabilityPerHour: 0.12 },
    { distanceKm: 5, probabilityPerHour: 0 },
  ],
};

export const defaultConfig: GameConfig = {
  timeScale: 60,
  initialStoryMinute: 8 * 60,
  speedKmPerHour: defaultMovementSpeedsForMap(syntheticMap),
  patrolMaxWaypoints:6,
  scoutMaxStayMinutes:360,
  patrolTravelCostPerKm:.04,
  scoutTravelCostPerKm:.03,
  baseDeploymentKm: 45,
  outpostDeploymentKm: 120,
  baseCampSearchKm: 4,
  outpostCampSearchKm: 25,
  patrolCampSearchKm: 3,
  scoutTravelCampSearchKm: 0,
  scoutSiteCampSearchKm: 35,
  economy: defaultEconomyConfig(),
  banditCount: 36,
  banditInitialActiveFraction: 1,
  banditRestMinutes: [120, 360],
  banditPauseMinutes: 60,
  defaultDetectionCurves: detectionCurves,
};

export function exampleTeams(): TeamConfig[] {
  return [
    { id: "cervena", color: "#dc2626", displayName: "Červený tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
    { id: "zluta", color: "#eab308", displayName: "Žlutý tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
    { id: "modra", color: "#2563eb", displayName: "Modrý tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
    { id: "zelena", color: "#16a34a", displayName: "Zelený tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
    { id: "oranzova", color: "#ea580c", displayName: "Oranžový tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
    { id: "fialova", color: "#9333ea", displayName: "Fialový tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
  ];
}
