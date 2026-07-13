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

const curve = [
  { distanceKm: 0, probabilityPerHour: 0.95 },
  { distanceKm: 8, probabilityPerHour: 0.5 },
  { distanceKm: 16, probabilityPerHour: 0.1 },
  { distanceKm: 20, probabilityPerHour: 0 },
];

export const defaultConfig: GameConfig = {
  timeScale: 60,
  initialStoryMinute: 8 * 60,
  speedKmPerHour: { scout: 8, patrol: 6, builder: 4, bandit: 6 },
  patrolTiers: {
    basic: { id: "basic", maxWaypoints: 3, travelCostPerKm: 0.1 },
    advanced: { id: "advanced", maxWaypoints: 6, travelCostPerKm: 0.14 },
  },
  scoutTiers: {
    basic: { id: "basic", maxStayMinutes: 120, travelCostPerKm: 0.08 },
    advanced: { id: "advanced", maxStayMinutes: 360, travelCostPerKm: 0.12 },
  },
  builderTravelCostPerKm: 0.12,
  baseDeploymentKm: 45,
  outpostDeploymentKm: 35,
  baseCampSearchKm: 4,
  outpostCampSearchKm: 6,
  patrolCampSearchKm: 3,
  scoutTravelCampSearchKm: 1,
  scoutSiteCampSearchKm: 8,
  constructionMinutes: 180,
  recruitmentMinutes: { scout: 180, patrol: 240, builder: 300 },
  banditCount: 4,
  banditRestMinutes: [120, 360],
  banditPauseMinutes: 60,
  banditDestinationMinKm: 30,
  banditDestinationMaxKm: 100,
  defaultDetectionCurves: { base: curve, outpost: curve, scout: curve, patrol: curve },
};

export function exampleTeams(): TeamConfig[] {
  return [
    { id: "modry", color: "#2563eb", displayName: "Modrý tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
    { id: "cerveny", color: "#dc2626", displayName: "Červený tým", detectionCurves: structuredClone(defaultConfig.defaultDetectionCurves) },
  ];
}
