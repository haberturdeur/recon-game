export type MatchPhase = "draft" | "running" | "paused" | "ended" | "revealed";
export type UnitType = "scout" | "patrol" | "builder";
export type ResourceKind = "provisions" | "silver" | "hide" | "lumber";
export type CostMaterial = "provisions" | "currency" | "hide" | "lumber";
export type ResourceCost = Partial<Record<CostMaterial, number>>;
export type ResourceAllocation = Partial<Record<ResourceKind, number>>;
export type ResourceStorage = Record<ResourceKind, number>;
export type UnitStatus = "available" | "mission" | "recruiting";
export type MissionType = "scout" | "patrol" | "construction" | "bait" | "transfer";
export type ReportStatus = "new" | "read" | "delivered";
export type SourceType = "base" | "outpost" | "scout" | "scoutTravel" | "patrol";

export interface Point {
  x: number;
  y: number;
}

export interface RoadNode extends Point {
  id: string;
  kind?: "junction" | "poi";
}

export interface RoadEdge {
  a: string;
  b: string;
  distanceKm: number;
  geometry?: Point[];
}

export type MapFeatureKind = "road" | "water" | "mountain" | "forest" | "settlement" | "river";

export interface MapFeature {
  id: string;
  kind: MapFeatureKind;
  points: Point[];
  closed: boolean;
  detail?: "major" | "minor";
}

export interface MapSource {
  kind: "osm";
  attribution: string;
  licenseUrl: string;
  fetchedAt: string;
  bbox: [number, number, number, number];
}

export interface RoadMap {
  id: string;
  name: string;
  nodes: RoadNode[];
  edges: RoadEdge[];
  defaultBaseNodeId: string;
  defaultCampNodeId?: string;
  gridCellKm: number;
  features?: MapFeature[];
  source?: MapSource;
}

export interface DetectionPoint {
  distanceKm: number;
  probabilityPerHour: number;
}

export interface UnitTier {
  id: string;
  maxWaypoints?: number;
  maxStayMinutes?: number;
  travelCostPerKm: number;
}

export interface GameConfig {
  timeScale: number;
  initialStoryMinute: number;
  speedKmPerHour: Record<UnitType | "bandit", number>;
  patrolTiers: Record<string, UnitTier>;
  scoutTiers: Record<string, UnitTier>;
  builderTravelCostPerKm: number;
  baseDeploymentKm: number;
  outpostDeploymentKm: number;
  baseCampSearchKm: number;
  outpostCampSearchKm: number;
  patrolCampSearchKm: number;
  scoutTravelCampSearchKm: number;
  scoutSiteCampSearchKm: number;
  constructionMinutes: number;
  recruitmentMinutes: Record<UnitType, number>;
  economy: EconomyConfig;
  banditCount: number;
  banditInitialActiveFraction: number;
  banditRestMinutes: [number, number];
  banditPauseMinutes: number;
  defaultDetectionCurves: Record<SourceType, DetectionPoint[]>;
}

export interface EconomyConfig {
  recruitmentCosts: Record<UnitType, ResourceCost>;
  towerCost: ResourceCost;
}

export interface TeamConfig {
  id: string;
  color: string;
  displayName: string;
  detectionCurves: Record<SourceType, DetectionPoint[]>;
}

export interface Unit {
  id: string;
  teamId: string;
  type: UnitType;
  tierId: string;
  status: UnitStatus;
  stationId: string;
  availableAtMinute: number;
}

export interface Station {
  id: string;
  teamId: string;
  kind: "base" | "outpost";
  nodeId: string;
  activeAtMinute: number;
}

export interface Bait {
  id: string;
  teamId: string;
  nodeId: string;
  activeAtMinute: number;
  status: "active" | "consumed";
  consumedAtMinute?: number;
}

export interface TrajectorySegment {
  fromNodeId: string;
  toNodeId: string;
  startMinute: number;
  endMinute: number;
  mode: "travel" | "site" | "build" | "pause";
}

export interface BufferedObservation {
  id: string;
  observedAtMinute: number;
  nodeId: string;
  direction: string;
  kind: "bandit" | "camp";
}

export interface Mission {
  id: string;
  teamId: string;
  unitId: string;
  type: MissionType;
  originStationId: string;
  destinationStationId?: string;
  routeNodeIds: string[];
  segments: TrajectorySegment[];
  startsAtMinute: number;
  endsAtMinute: number;
  travelCost: number;
  resourceCost?: ResourceCost;
  status: "active" | "completed" | "cancelled";
  bufferedObservations: BufferedObservation[];
  outpostId?: string;
  baitId?: string;
}

export interface BanditJourney {
  teamId: string;
  banditId: string;
  index: number;
  destinationNodeId: string;
  routeNodeIds: string[];
  segments: TrajectorySegment[];
  startsAtMinute: number;
  endsAtMinute: number;
  baitId?: string;
}

export interface Report {
  id: string;
  teamId: string;
  createdAtMinute: number;
  titleCs: string;
  bodyCs: string;
  status: ReportStatus;
  structured: Record<string, unknown>;
}

export interface Discovery {
  id: string;
  teamId: string;
  sourceId: string;
  encounteredAtMinute: number;
  reportedAtMinute: number;
}

export interface ResourceChestState {
  depoId:string;
  revision:number;
  resources:ResourceStorage;
}

export interface ResourceWithdrawal {
  id:string;
  teamId:string;
  resources:ResourceAllocation;
  sourceId:string;
}

export interface DepoNotification {
  id:string;
  titleCs:string;
  bodyCs:string;
}

export interface MatchState {
  id: string;
  seed: string;
  phase: MatchPhase;
  simMinute: number;
  map: RoadMap;
  config: GameConfig;
  /** @deprecated Kept only for replaying saves created before team inventories. */
  resourceStorage: ResourceStorage;
  resourceStorageByTeam: Record<string, ResourceStorage>;
  resourceChestByTeam:Record<string,ResourceChestState>;
  resourceWithdrawals:ResourceWithdrawal[];
  depoNotificationIds:string[];
  teams: TeamConfig[];
  campNodeId: string;
  stations: Station[];
  baits: Bait[];
  units: Unit[];
  missions: Mission[];
  bandits: BanditJourney[];
  reports: Report[];
  discoveries: Discovery[];
  detectionKeys: string[];
  campEncounterKeys: string[];
  processedIdempotencyKeys: string[];
  nextId: number;
}

export type DomainEventType =
  | "match.created"
  | "match.mapConfigured"
  | "match.speedsConfigured"
  | "match.economyConfigured"
  | "match.started"
  | "match.paused"
  | "match.resumed"
  | "match.ended"
  | "match.revealed"
  | "match.reset"
  | "mission.dispatched"
  | "mission.completed"
  | "mission.cancelled"
  | "resources.deposited"
  | "resources.adjusted"
  | "resources.chestSynced"
  | "resources.withdrawalConfirmed"
  | "outpost.activated"
  | "bait.activated"
  | "bait.assigned"
  | "unit.recruitmentStarted"
  | "unit.recruited"
  | "bandit.journeyStarted"
  | "bandit.journeysReplaced"
  | "bandit.removed"
  | "observation.detected"
  | "camp.discovered"
  | "report.created"
  | "report.depoNotified"
  | "report.statusChanged"
  | "admin.intervention";

export interface DomainEvent<T = unknown> {
  schemaVersion: 1;
  sequence: number;
  matchId: string;
  eventId: string;
  type: DomainEventType;
  simMinute: number;
  recordedAt: string;
  idempotencyKey?: string;
  payload: T;
}

export interface TeamView {
  id: string;
  phase: MatchPhase;
  simMinute: number;
  map: RoadMap;
  team: TeamConfig;
  economy: EconomyConfig;
  resourceStorage: ResourceStorage;
  stations: Station[];
  baits: Bait[];
  units: Unit[];
  missions: Mission[];
  reports: Report[];
  earliestDiscoveryMinute?: number;
}
