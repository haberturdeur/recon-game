import { createHash } from "node:crypto";
import { applyEvent } from "./events.js";
import { compactBanditJourney } from "./bandit-journey.js";
import { edgeDistance, pointAlongEdge, pointAtNode, routeThrough, shortestDistances, shortestRoute, straightLineKm, type Route } from "./graph.js";
import { immediateObservationReport, mobileDebrief } from "./reports.js";
import {
  addResourceCosts, allocateResourceCost,
  emptyResourceStorage, normalizeEconomyConfig, normalizeResourceState, normalizeTeamResourceStorage, resourceKinds, validateResourceCost,
} from "./resources.js";
import type {
  Bait, BanditJourney, BufferedObservation, Discovery, DomainEvent, DomainEventType,
  EconomyConfig, MatchState, Mission, Point, ResourceAllocation, ResourceCost, ResourceStorage, ResourceWithdrawal, SourceType, Station,
  TeamView, TrajectorySegment, Unit, UnitType,
} from "./types.js";

export type EventSink = (event: DomainEvent) => Promise<void>;

export interface CreateMatchInput {
  id: string;
  seed: string;
  map: MatchState["map"];
  config: MatchState["config"];
  teams: MatchState["teams"];
  campNodeId: string;
}

export interface MissionQuote {
  routeNodeIds: string[];
  startsAtMinute: number;
  endsAtMinute: number;
  totalDistanceKm: number;
  travelCost: number;
  resourceCost: ResourceCost;
}

function initialMatchState(input:CreateMatchInput):MatchState {
  const stations: Station[] = input.teams.map((team) => ({
    id: `base-${team.id}`, teamId: team.id, kind: "base", nodeId: input.map.defaultBaseNodeId, activeAtMinute: input.config.initialStoryMinute,
  }));
  const units: Unit[] = input.teams.flatMap((team) => ([
    { id: `scout-${team.id}-1`, teamId: team.id, type: "scout", tierId: "basic", status: "available", stationId: `base-${team.id}`, availableAtMinute: input.config.initialStoryMinute },
    { id: `patrol-${team.id}-1`, teamId: team.id, type: "patrol", tierId: "basic", status: "available", stationId: `base-${team.id}`, availableAtMinute: input.config.initialStoryMinute },
    { id: `builder-${team.id}-1`, teamId: team.id, type: "builder", tierId: "standard", status: "available", stationId: `base-${team.id}`, availableAtMinute: input.config.initialStoryMinute },
  ] as Unit[]));
  return {
    id: input.id, seed: input.seed, phase: "draft", simMinute: input.config.initialStoryMinute,
    map: structuredClone(input.map), config: structuredClone(input.config), teams: structuredClone(input.teams), campNodeId: input.campNodeId,
    resourceStorage:emptyResourceStorage(),
    resourceStorageByTeam:normalizeTeamResourceStorage(input.teams.map(team=>team.id),undefined,undefined),
    resourceChestByTeam:{},resourceWithdrawals:[],depoNotificationIds:[],
    stations,baits:[],units,missions:[],bandits:[],reports:[],discoveries:[],detectionKeys:[],campEncounterKeys:[],processedIdempotencyKeys:[],nextId:1,
  };
}

export class MatchEngine {
  private sequence: number;
  private idCounter = 0;
  private pendingIdempotencyKey: string | undefined;

  private constructor(public state: MatchState, private readonly sink: EventSink, sequence: number) {
    this.sequence = sequence;
  }

  static async create(input: CreateMatchInput, sink: EventSink): Promise<MatchEngine> {
    if (!input.map.nodes.some((node) => node.id === input.campNodeId)) throw new Error("Camp must be on the road graph");
    const state=initialMatchState(input);
    const engine = new MatchEngine(state, sink, 0);
    await engine.commit("match.created", structuredClone(state));
    return engine;
  }

  static recover(state: MatchState, sink: EventSink, sequence: number): MatchEngine {
    state.baits??=[];
    state.resourceStorage=normalizeResourceState(state.resourceStorage??emptyResourceStorage());
    state.resourceStorageByTeam=normalizeTeamResourceStorage(state.teams.map(team=>team.id),state.resourceStorageByTeam,state.resourceStorage);
    state.resourceChestByTeam??={};
    state.resourceWithdrawals??=[];
    state.depoNotificationIds??=[];
    state.config.economy=normalizeEconomyConfig(state.config.economy);
    state.config.banditInitialActiveFraction??=.5;
    if (state.bandits.some(journey=>!("teamId" in journey))) {
      state.bandits=state.bandits.flatMap(journey=>state.teams.map(team=>({...journey,teamId:team.id})));
    }
    return new MatchEngine(state, sink, sequence);
  }

  get lastSequence(): number { return this.sequence; }

  async configureMap(map:MatchState["map"],config:MatchState["config"],campNodeId:string):Promise<void> {
    this.requirePhase("draft");
    if (!map.nodes.some(node=>node.id===map.defaultBaseNodeId)) throw new Error("Map base must be on the road graph");
    if (!map.nodes.some(node=>node.id===campNodeId)) throw new Error("Camp must be on the road graph");
    await this.commit("match.mapConfigured",{map,config,campNodeId});
  }

  async configureMovementSpeeds(speeds:MatchState["config"]["speedKmPerHour"]):Promise<void> {
    this.requirePhase("draft");
    if (Object.values(speeds).some(speed=>!Number.isFinite(speed)||speed<1||speed>5_000)) throw new Error("Movement speeds must be between 1 and 5000 km/h");
    await this.commit("match.speedsConfigured",{speeds});
  }

  async configureEconomy(input: {
    economy: EconomyConfig;
    patrolTravelProvisionsPerKm: Record<string, number>;
    scoutTravelProvisionsPerKm: Record<string, number>;
    builderTravelProvisionsPerKm: number;
  }): Promise<void> {
    for (const [type, cost] of Object.entries(input.economy.recruitmentCosts)) validateResourceCost(cost, `${type} recruitment`);
    validateResourceCost(input.economy.towerCost, "tower");
    const validateRates = (rates: Record<string, number>, configured: Record<string, unknown>, label: string) => {
      if (Object.keys(configured).some((tierId) => rates[tierId] === undefined)) throw new Error(`${label} travel rates must cover every configured tier`);
      if (Object.entries(rates).some(([tierId, rate]) => !configured[tierId] || !Number.isFinite(rate) || rate < 0 || rate > 1_000)) throw new Error(`${label} travel rates are invalid`);
    };
    validateRates(input.patrolTravelProvisionsPerKm, this.state.config.patrolTiers, "Patrol");
    validateRates(input.scoutTravelProvisionsPerKm, this.state.config.scoutTiers, "Scout");
    if (!Number.isFinite(input.builderTravelProvisionsPerKm) || input.builderTravelProvisionsPerKm < 0 || input.builderTravelProvisionsPerKm > 1_000) throw new Error("Builder travel rate is invalid");
    await this.commit("match.economyConfigured", structuredClone(input));
  }

  resourceStorageForTeam(teamId:string):ResourceStorage {
    this.team(teamId);
    return this.state.resourceStorageByTeam[teamId]!;
  }

  async setTeamResourceStorage(teamId:string,resources:ResourceStorage):Promise<void> {
    this.team(teamId);
    for (const resource of resourceKinds) if (!Number.isSafeInteger(resources[resource])||resources[resource]<0) throw new Error("Invalid resource storage");
    await this.commit("resources.adjusted",{teamId,resources:structuredClone(resources)});
  }

  async syncResourceChest(teamId:string,depoId:string,revision:number,resources:ResourceStorage):Promise<void> {
    this.team(teamId);
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(depoId)) throw new Error("Invalid depo ID");
    if (!Number.isSafeInteger(revision)||revision<0) throw new Error("Invalid chest revision");
    for (const resource of resourceKinds) if (!Number.isSafeInteger(resources[resource])||resources[resource]<0) throw new Error("Invalid chest resources");
    const assigned=this.state.resourceChestByTeam[teamId];
    if (assigned&&assigned.depoId!==depoId) throw new Error("Team already has a different DEPO chest");
    if (Object.entries(this.state.resourceChestByTeam).some(([otherTeamId,chest])=>otherTeamId!==teamId&&chest.depoId===depoId)) throw new Error("DEPO chest already belongs to a different team");
    if (assigned&&revision<assigned.revision) throw new Error("Stale chest revision");
    if (assigned&&revision===assigned.revision) {
      if (resourceKinds.every(resource=>assigned.resources[resource]===resources[resource])) return;
      throw new Error("Chest revision conflict");
    }
    const pending=this.state.resourceWithdrawals.find(candidate=>candidate.teamId===teamId);
    if (assigned&&pending&&revision===assigned.revision+1&&resourceKinds.every(resource=>
      assigned.resources[resource]>=(pending.resources[resource]??0)&&
      resources[resource]===assigned.resources[resource]-(pending.resources[resource]??0))) {
      await this.commit("resources.withdrawalConfirmed",{
        teamId,depoId,withdrawalId:pending.id,revision,resources:structuredClone(resources),
      });
      return;
    }
    await this.commit("resources.chestSynced",{teamId,depoId,revision,resources:structuredClone(resources)});
  }

  async confirmResourceWithdrawal(teamId:string,depoId:string,withdrawalId:string,revision:number,resources:ResourceStorage):Promise<void> {
    const withdrawal=this.state.resourceWithdrawals.find(candidate=>candidate.id===withdrawalId&&candidate.teamId===teamId);
    const assigned=this.state.resourceChestByTeam[teamId];
    if (!assigned||assigned.depoId!==depoId) throw new Error("Unknown DEPO chest");
    if (!withdrawal) return;
    if (!Number.isSafeInteger(revision)||revision!==assigned.revision+1) throw new Error("Invalid withdrawal revision");
    for (const resource of resourceKinds) if (!Number.isSafeInteger(resources[resource])||resources[resource]<0) throw new Error("Invalid chest resources");
    for (const resource of resourceKinds) {
      const amount=withdrawal.resources[resource]??0;
      if (assigned.resources[resource]<amount||resources[resource]!==assigned.resources[resource]-amount)
        throw new Error("Withdrawal balance does not match the requested deduction");
    }
    await this.commit("resources.withdrawalConfirmed",{teamId,depoId,withdrawalId,revision,resources:structuredClone(resources)});
  }

  async acknowledgeDepoNotification(teamId:string,depoId:string,notificationId:string):Promise<void> {
    this.team(teamId);
    const assigned=this.state.resourceChestByTeam[teamId];
    if (!assigned||assigned.depoId!==depoId) throw new Error("Unknown DEPO chest");
    const report=this.state.reports.find(candidate=>candidate.id===notificationId&&candidate.teamId===teamId);
    if (!report||this.state.depoNotificationIds.includes(notificationId)) return;
    await this.commit("report.depoNotified",{teamId,notificationId});
  }

  async idempotent<T>(key: string, operation: () => Promise<T>): Promise<T | undefined> {
    if (this.state.processedIdempotencyKeys.includes(key)) return undefined;
    if (this.pendingIdempotencyKey) throw new Error("Another idempotent command is already active");
    this.pendingIdempotencyKey = key;
    try { return await operation(); } finally { this.pendingIdempotencyKey = undefined; }
  }

  async start(): Promise<void> {
    this.requirePhase("draft");
    await this.commit("match.started", {});
    const initiallyActive=Math.max(0,Math.min(this.state.config.banditCount,Math.round(this.state.config.banditCount*(this.state.config.banditInitialActiveFraction??.5))));
    for (const team of this.state.teams) {
      for (let index = 0; index < this.state.config.banditCount; index += 1) {
        if (index<initiallyActive) {
          const uniformProgress=(index+1)/(initiallyActive+1);
          const initialRadiusFraction=Math.sqrt(uniformProgress)*.75+uniformProgress*.25;
          await this.startBanditJourney(team.id,`bandit-${index + 1}`,0,this.state.simMinute,initialRadiusFraction);
        } else {
          await this.startBanditJourney(team.id,`bandit-${index + 1}`,0,this.state.simMinute+(index-initiallyActive+1)*20);
        }
      }
    }
  }

  async pause(): Promise<void> { this.requirePhase("running"); await this.commit("match.paused", {}); }
  async resume(): Promise<void> { this.requirePhase("paused"); await this.commit("match.resumed", {}); }
  async end(): Promise<void> { if (!(["running", "paused"] as const).includes(this.state.phase as "running" | "paused")) throw new Error("Match cannot end now"); await this.commit("match.ended", {}); }
  async reveal(): Promise<void> { this.requirePhase("ended"); await this.commit("match.revealed", {}); }

  async resetForNewGame(teams:MatchState["teams"]=this.state.teams):Promise<void> {
    if (!(this.state.phase==="ended"||this.state.phase==="revealed")) throw new Error("A new game can only be prepared after the current game has ended");
    const state=initialMatchState({
      id:this.state.id,seed:`${this.state.id}:game:${this.sequence+1}`,map:this.state.map,
      config:this.state.config,teams,campNodeId:this.state.campNodeId,
    });
    await this.commit("match.reset",{state});
  }

  async addBanditToRecovery():Promise<string> {
    this.requireBanditAdministration();
    const banditId=this.newId("bandit");
    const index=0;
    const rest=this.integerBetween(`${banditId}:${index}:rest`,...this.state.config.banditRestMinutes);
    const departureMinute=this.state.simMinute+rest;
    const destinationNodeId=this.banditDestinationNodeId(banditId,index);
    const journeys=this.state.teams.map(team=>this.banditJourney(team.id,banditId,index,destinationNodeId,departureMinute));
    await this.commit("bandit.journeysReplaced",{banditId,journeys:journeys.map(compactBanditJourney)});
    await this.assignActiveBaits();
    return banditId;
  }

  async dispatchRecoveringBanditNow(banditId:string):Promise<void> {
    const copies=this.recoveringBanditCopies(banditId);
    const journeys=copies.map(copy=>this.banditJourney(copy.teamId,copy.banditId,copy.index,copy.destinationNodeId,this.state.simMinute,undefined,copy.baitId));
    await this.commit("bandit.journeysReplaced",{banditId,journeys:journeys.map(compactBanditJourney)});
  }

  async removeRecoveringBandit(banditId:string):Promise<void> {
    this.recoveringBanditCopies(banditId);
    await this.commit("bandit.removed",{banditId});
  }

  async dispatchPatrol(teamId: string, unitId: string, waypointNodeIds: string[]): Promise<Mission> {
    const { unit, station } = this.availableUnit(teamId, unitId, "patrol");
    const tier = this.state.config.patrolTiers[unit.tierId];
    if (!tier) throw new Error("Unknown patrol tier");
    if (waypointNodeIds.length > (tier.maxWaypoints ?? 0)) throw new Error("Too many patrol waypoints");
    const route = routeThrough(this.state.map, [station.nodeId, ...waypointNodeIds, station.nodeId]);
    return this.dispatchTravelMission(teamId, unit, station, "patrol", route, tier.travelCostPerKm);
  }

  quotePatrol(teamId: string, unitId: string, waypointNodeIds: string[]): MissionQuote {
    const { unit, station } = this.availableUnit(teamId, unitId, "patrol");
    const tier = this.state.config.patrolTiers[unit.tierId];
    if (!tier) throw new Error("Unknown patrol tier");
    if (waypointNodeIds.length > (tier.maxWaypoints ?? 0)) throw new Error("Too many patrol waypoints");
    const route = routeThrough(this.state.map, [station.nodeId, ...waypointNodeIds, station.nodeId]);
    return this.quote(route, this.speed(unit.type), tier.travelCostPerKm);
  }

  async dispatchScout(teamId: string, unitId: string, destinationNodeId: string, stayMinutes: number): Promise<Mission> {
    const { unit, station } = this.availableUnit(teamId, unitId, "scout");
    const tier = this.state.config.scoutTiers[unit.tierId];
    if (!tier) throw new Error("Unknown scout tier");
    if (stayMinutes < 0 || stayMinutes > (tier.maxStayMinutes ?? 0)) throw new Error("Scout stay exceeds tier limit");
    const outbound = shortestRoute(this.state.map, station.nodeId, destinationNodeId);
    const inbound = shortestRoute(this.state.map, destinationNodeId, station.nodeId);
    const route = { nodeIds: [...outbound.nodeIds, ...inbound.nodeIds.slice(1)], distanceKm: outbound.distanceKm + inbound.distanceKm };
    const segments = this.travelSegments(outbound.nodeIds, this.state.simMinute, this.speed(unit.type));
    const arrival = segments.at(-1)?.endMinute ?? this.state.simMinute;
    segments.push({ fromNodeId: destinationNodeId, toNodeId: destinationNodeId, startMinute: arrival, endMinute: arrival + stayMinutes, mode: "site" });
    segments.push(...this.travelSegments(inbound.nodeIds, arrival + stayMinutes, this.speed(unit.type)));
    return this.commitMission({ teamId, unit, station, type: "scout", route, segments, rate: tier.travelCostPerKm });
  }

  quoteScout(teamId: string, unitId: string, destinationNodeId: string, stayMinutes: number): MissionQuote {
    const { unit, station } = this.availableUnit(teamId, unitId, "scout");
    const tier = this.state.config.scoutTiers[unit.tierId];
    if (!tier) throw new Error("Unknown scout tier");
    if (stayMinutes < 0 || stayMinutes > (tier.maxStayMinutes ?? 0)) throw new Error("Scout stay exceeds tier limit");
    const outbound = shortestRoute(this.state.map, station.nodeId, destinationNodeId);
    const inbound = shortestRoute(this.state.map, destinationNodeId, station.nodeId);
    const route = { nodeIds: [...outbound.nodeIds, ...inbound.nodeIds.slice(1)], distanceKm: outbound.distanceKm + inbound.distanceKm };
    const quote = this.quote(route, this.speed(unit.type), tier.travelCostPerKm);
    quote.endsAtMinute += stayMinutes;
    return quote;
  }

  async dispatchConstruction(teamId: string, unitId: string, targetNodeId: string): Promise<Mission> {
    const { unit, station } = this.availableUnit(teamId, unitId, "builder");
    const outbound = shortestRoute(this.state.map, station.nodeId, targetNodeId);
    const limit = station.kind === "base" ? this.state.config.baseDeploymentKm : this.state.config.outpostDeploymentKm;
    if (outbound.distanceKm > limit) throw new Error("Construction target is beyond deployment range");
    const inbound = shortestRoute(this.state.map, targetNodeId, station.nodeId);
    const route = { nodeIds: [...outbound.nodeIds, ...inbound.nodeIds.slice(1)], distanceKm: outbound.distanceKm + inbound.distanceKm };
    const segments = this.travelSegments(outbound.nodeIds, this.state.simMinute, this.speed("builder"));
    const arrival = segments.at(-1)?.endMinute ?? this.state.simMinute;
    segments.push({ fromNodeId: targetNodeId, toNodeId: targetNodeId, startMinute: arrival, endMinute: arrival + this.state.config.constructionMinutes, mode: "build" });
    segments.push(...this.travelSegments(inbound.nodeIds, arrival + this.state.config.constructionMinutes, this.speed("builder")));
    return this.commitMission({ teamId, unit, station, type: "construction", route, segments, rate: this.state.config.builderTravelCostPerKm, extraCost: this.state.config.economy.towerCost, outpostId: this.newId("outpost") });
  }

  quoteConstruction(teamId: string, unitId: string, targetNodeId: string): MissionQuote {
    const { station } = this.availableUnit(teamId, unitId, "builder");
    const outbound = shortestRoute(this.state.map, station.nodeId, targetNodeId);
    const limit = station.kind === "base" ? this.state.config.baseDeploymentKm : this.state.config.outpostDeploymentKm;
    if (outbound.distanceKm > limit) throw new Error("Construction target is beyond deployment range");
    const inbound = shortestRoute(this.state.map, targetNodeId, station.nodeId);
    const route = { nodeIds: [...outbound.nodeIds, ...inbound.nodeIds.slice(1)], distanceKm: outbound.distanceKm + inbound.distanceKm };
    const quote = this.quote(route, this.speed("builder"), this.state.config.builderTravelCostPerKm, this.state.config.economy.towerCost);
    quote.endsAtMinute += this.state.config.constructionMinutes;
    return quote;
  }

  async dispatchBait(teamId:string,unitId:string,targetNodeId:string):Promise<Mission> {
    const {unit,station}=this.availableUnit(teamId,unitId,"builder");
    const outbound=shortestRoute(this.state.map,station.nodeId,targetNodeId);
    const limit=station.kind==="base"?this.state.config.baseDeploymentKm:this.state.config.outpostDeploymentKm;
    if (outbound.distanceKm>limit) throw new Error("Construction target is beyond deployment range");
    const inbound=shortestRoute(this.state.map,targetNodeId,station.nodeId);
    const route={nodeIds:[...outbound.nodeIds,...inbound.nodeIds.slice(1)],distanceKm:outbound.distanceKm+inbound.distanceKm};
    const segments=this.travelSegments(outbound.nodeIds,this.state.simMinute,this.speed("builder"));
    const arrival=segments.at(-1)?.endMinute??this.state.simMinute;
    segments.push({fromNodeId:targetNodeId,toNodeId:targetNodeId,startMinute:arrival,endMinute:arrival+this.state.config.constructionMinutes,mode:"build"});
    segments.push(...this.travelSegments(inbound.nodeIds,arrival+this.state.config.constructionMinutes,this.speed("builder")));
    return this.commitMission({teamId,unit,station,type:"bait",route,segments,rate:this.state.config.builderTravelCostPerKm,baitId:this.newId("bait")});
  }

  quoteBait(teamId:string,unitId:string,targetNodeId:string):MissionQuote {
    const {station}=this.availableUnit(teamId,unitId,"builder");
    const outbound=shortestRoute(this.state.map,station.nodeId,targetNodeId);
    const limit=station.kind==="base"?this.state.config.baseDeploymentKm:this.state.config.outpostDeploymentKm;
    if (outbound.distanceKm>limit) throw new Error("Construction target is beyond deployment range");
    const inbound=shortestRoute(this.state.map,targetNodeId,station.nodeId);
    const route={nodeIds:[...outbound.nodeIds,...inbound.nodeIds.slice(1)],distanceKm:outbound.distanceKm+inbound.distanceKm};
    const quote=this.quote(route,this.speed("builder"),this.state.config.builderTravelCostPerKm);
    quote.endsAtMinute+=this.state.config.constructionMinutes;
    return quote;
  }

  quoteTransfer(teamId: string, unitId: string, destinationStationId: string): MissionQuote {
    const unit = this.state.units.find((candidate) => candidate.id === unitId && candidate.teamId === teamId);
    if (!unit || unit.status !== "available") throw new Error("Unit is not available");
    const station = this.stationFor(unit.stationId, teamId);
    const destination = this.stationFor(destinationStationId, teamId);
    const route = shortestRoute(this.state.map, station.nodeId, destination.nodeId);
    const rate = unit.type === "patrol" ? this.state.config.patrolTiers[unit.tierId]?.travelCostPerKm
      : unit.type === "scout" ? this.state.config.scoutTiers[unit.tierId]?.travelCostPerKm : this.state.config.builderTravelCostPerKm;
    if (rate === undefined) throw new Error("Unknown unit tier");
    return this.quote(route, this.speed(unit.type), rate);
  }

  async transfer(teamId: string, unitId: string, destinationStationId: string): Promise<Mission> {
    const unit = this.state.units.find((candidate) => candidate.id === unitId && candidate.teamId === teamId);
    if (!unit || unit.status !== "available") throw new Error("Unit is not available");
    const station = this.stationFor(unit.stationId, teamId);
    const destination = this.stationFor(destinationStationId, teamId);
    const route = shortestRoute(this.state.map, station.nodeId, destination.nodeId);
    const rate = unit.type === "patrol" ? this.state.config.patrolTiers[unit.tierId]?.travelCostPerKm
      : unit.type === "scout" ? this.state.config.scoutTiers[unit.tierId]?.travelCostPerKm
      : this.state.config.builderTravelCostPerKm;
    if (rate === undefined) throw new Error("Unknown unit tier");
    const segments = this.travelSegments(route.nodeIds, this.state.simMinute, this.speed(unit.type));
    return this.commitMission({ teamId, unit, station, type: "transfer", route, segments, rate, destinationStationId });
  }

  async recruit(teamId: string, type: UnitType, tierId: string): Promise<Unit> {
    this.requireRunning();
    this.team(teamId);
    if (type === "patrol" && !this.state.config.patrolTiers[tierId]) throw new Error("Unknown patrol tier");
    if (type === "scout" && !this.state.config.scoutTiers[tierId]) throw new Error("Unknown scout tier");
    const resourceSpend = allocateResourceCost(this.resourceStorageForTeam(teamId), this.state.config.economy.recruitmentCosts[type]);
    if (type === "builder") tierId = "standard";
    const unit: Unit = {
      id: this.newId(type), teamId, type, tierId, status: "recruiting", stationId: `base-${teamId}`,
      availableAtMinute: this.state.simMinute + this.state.config.recruitmentMinutes[type],
    };
    const withdrawal=this.resourceWithdrawal(unit.id,teamId,resourceSpend);
    await this.commit("unit.recruitmentStarted", { unit, resourceSpend, ...(withdrawal?{withdrawal}:{}) });
    return unit;
  }

  async setReportStatus(teamId: string, reportId: string, status: "read" | "delivered"): Promise<void> {
    const report = this.state.reports.find((candidate) => candidate.id === reportId && candidate.teamId === teamId);
    if (!report) throw new Error("Report not found");
    await this.commit("report.statusChanged", { reportId, status });
  }

  async tick(simMinutes = 1): Promise<void> {
    if (this.state.phase !== "running") return;
    const target = this.state.simMinute + simMinutes;
    while (this.state.simMinute < target) {
      this.state.simMinute = Math.min(target, this.state.simMinute + 1);
      await this.activateOutposts();
      await this.activateBaits();
      await this.detectCamp();
      await this.detectBandits();
      await this.finishRecruitment();
      await this.finishMissions();
      await this.rollBanditJourneys();
    }
  }

  teamView(teamId: string): TeamView {
    const team = this.team(teamId);
    const result: TeamView = {
      id: this.state.id, phase: this.state.phase, simMinute: this.state.simMinute, map: this.state.map, team,
      economy: this.state.config.economy, resourceStorage: this.resourceStorageForTeam(teamId),
      stations: this.state.stations.filter((item) => item.teamId === teamId),
      units: this.state.units.filter((item) => item.teamId === teamId),
      missions: this.state.missions.filter((item) => item.teamId === teamId).map((mission) => ({ ...mission, bufferedObservations: [] })),
      baits:this.state.baits.filter(item=>item.teamId===teamId),
      reports: this.state.reports.filter((item) => item.teamId === teamId).map((report) => ({
        ...report,
        structured: { kind: report.structured.kind },
      })),
    };
    return structuredClone(result);
  }

  standings(): Array<{ rank: number; teamId: string; encounteredAtMinute: number }> {
    const first = this.state.teams.flatMap((team) => {
      const discovery = this.state.discoveries.filter((item) => item.teamId === team.id).sort((a, b) => a.encounteredAtMinute - b.encounteredAtMinute)[0];
      return discovery ? [{ teamId: team.id, encounteredAtMinute: discovery.encounteredAtMinute }] : [];
    }).sort((a, b) => a.encounteredAtMinute - b.encounteredAtMinute || a.teamId.localeCompare(b.teamId));
    let lastMinute = -1;
    let rank = 0;
    return first.map((entry, index) => {
      if (entry.encounteredAtMinute !== lastMinute) rank = index + 1;
      lastMinute = entry.encounteredAtMinute;
      return { rank, ...entry };
    });
  }

  private async dispatchTravelMission(teamId: string, unit: Unit, station: Station, type: Mission["type"], route: Route, rate: number): Promise<Mission> {
    const segments = this.travelSegments(route.nodeIds, this.state.simMinute, this.speed(unit.type));
    return this.commitMission({ teamId, unit, station, type, route, segments, rate });
  }

  private quote(route: Route, speedKmPerHour: number, rate: number, extraCost: ResourceCost = {}): MissionQuote {
    const travelCost = Math.ceil(route.distanceKm * rate);
    return {
      routeNodeIds: route.nodeIds,
      startsAtMinute: this.state.simMinute,
      endsAtMinute: this.state.simMinute + route.distanceKm / speedKmPerHour * 60,
      totalDistanceKm: route.distanceKm,
      travelCost,
      resourceCost: addResourceCosts({ provisions: travelCost }, extraCost),
    };
  }

  private async commitMission(input: { teamId: string; unit: Unit; station: Station; type: Mission["type"]; route: Route; segments: TrajectorySegment[]; rate: number; extraCost?: ResourceCost; outpostId?: string; baitId?:string; destinationStationId?: string }): Promise<Mission> {
    this.requireRunning();
    const travelCost = Math.ceil(input.route.distanceKm * input.rate);
    const resourceCost = addResourceCosts({ provisions: travelCost }, input.extraCost ?? {});
    const resourceSpend = allocateResourceCost(this.resourceStorageForTeam(input.teamId), resourceCost);
    const mission: Mission = {
      id: this.newId("mission"), teamId: input.teamId, unitId: input.unit.id, type: input.type,
      originStationId: input.station.id, routeNodeIds: input.route.nodeIds, segments: input.segments,
      startsAtMinute: this.state.simMinute, endsAtMinute: input.segments.at(-1)?.endMinute ?? this.state.simMinute,
      travelCost, resourceCost, status: "active", bufferedObservations: [],
    };
    if (input.outpostId) mission.outpostId = input.outpostId;
    if (input.baitId) mission.baitId=input.baitId;
    if (input.destinationStationId) mission.destinationStationId = input.destinationStationId;
    const withdrawal=this.resourceWithdrawal(mission.id,input.teamId,resourceSpend);
    await this.commit("mission.dispatched", { mission, resourceSpend, ...(withdrawal?{withdrawal}:{}) });
    return mission;
  }

  private resourceWithdrawal(sourceId:string,teamId:string,resources:ResourceAllocation):ResourceWithdrawal|undefined {
    if (!Object.values(resources).some(quantity=>(quantity??0)>0)) return undefined;
    return {id:this.newId("withdrawal"),teamId,resources:structuredClone(resources),sourceId};
  }

  private travelSegments(nodeIds: string[], startMinute: number, speedKmPerHour: number): TrajectorySegment[] {
    const segments: TrajectorySegment[] = [];
    let cursor = startMinute;
    for (let index = 1; index < nodeIds.length; index += 1) {
      const fromNodeId = nodeIds[index - 1]!;
      const toNodeId = nodeIds[index]!;
      const duration = edgeDistance(this.state.map, fromNodeId, toNodeId) / speedKmPerHour * 60;
      segments.push({ fromNodeId, toNodeId, startMinute: cursor, endMinute: cursor + duration, mode: "travel" });
      cursor += duration;
    }
    return segments;
  }

  private async activateOutposts(): Promise<void> {
    for (const mission of this.state.missions.filter((item) => item.type === "construction" && item.status === "active" && item.outpostId)) {
      const build = mission.segments.find((segment) => segment.mode === "build");
      if (!build || build.endMinute > this.state.simMinute || this.state.stations.some((station) => station.id === mission.outpostId)) continue;
      const station: Station = { id: mission.outpostId!, teamId: mission.teamId, kind: "outpost", nodeId: build.toNodeId, activeAtMinute: build.endMinute };
      await this.commit("outpost.activated", { station });
    }
  }

  private async activateBaits():Promise<void> {
    for (const mission of this.state.missions.filter(item=>item.type==="bait"&&item.status==="active"&&item.baitId)) {
      const build=mission.segments.find(segment=>segment.mode==="build");
      if (!build||build.endMinute>this.state.simMinute||this.state.baits.some(bait=>bait.id===mission.baitId)) continue;
      const bait:Bait={id:mission.baitId!,teamId:mission.teamId,nodeId:build.toNodeId,activeAtMinute:build.endMinute,status:"active"};
      await this.commit("bait.activated",{bait});
      await this.assignActiveBaits();
    }
  }

  private async finishRecruitment(): Promise<void> {
    for (const unit of this.state.units.filter((candidate) => candidate.status === "recruiting" && candidate.availableAtMinute <= this.state.simMinute)) {
      await this.commit("unit.recruited", { unitId: unit.id });
    }
  }

  private async finishMissions(): Promise<void> {
    for (const mission of this.state.missions.filter((candidate) => candidate.status === "active" && candidate.endsAtMinute <= this.state.simMinute)) {
      if (mission.type === "scout" || mission.type === "patrol") {
        const label = mission.type === "scout" ? "Průzkumná hlídka" : "Jízdní patrola";
        const report = mobileDebrief(this.state, this.newId("report"), mission.teamId, label, mission.bufferedObservations);
        await this.commit("report.created", { report });
      }
      const payload: { missionId: string; destinationStationId?: string } = { missionId: mission.id };
      if (mission.type === "transfer" && mission.destinationStationId) payload.destinationStationId = mission.destinationStationId;
      await this.commit("mission.completed", payload);
    }
  }

  private async detectCamp(): Promise<void> {
    for (const station of this.state.stations) {
      const key = `camp:${station.id}`;
      const radius = station.kind === "base" ? this.state.config.baseCampSearchKm : this.state.config.outpostCampSearchKm;
      if (!this.state.campEncounterKeys.includes(key) && straightLineKm(this.state.map, station.nodeId, this.state.campNodeId) <= radius) {
        await this.recordCampDiscovery(station.teamId, station.id, key, station.nodeId);
      }
    }
    for (const mission of this.state.missions.filter((candidate) => candidate.status === "active" && (candidate.type === "patrol" || candidate.type === "scout"))) {
      const key = `camp:${mission.id}`;
      if (this.state.campEncounterKeys.includes(key)) continue;
      const segment = this.segmentAt(mission.segments, this.state.simMinute);
      if (mission.type==="scout"&&segment?.mode!=="site") continue;
      const position = this.positionForMission(mission);
      const radius = mission.type === "patrol" ? this.state.config.patrolCampSearchKm : this.state.config.scoutSiteCampSearchKm;
      if (this.distanceToNode(position, this.state.campNodeId) <= radius) {
        await this.recordCampDiscovery(mission.teamId, mission.id, key, this.nearestNode(position), mission.id, mission.endsAtMinute);
      }
    }
  }

  private async recordCampDiscovery(teamId: string, sourceId: string, encounterKey: string, nodeId: string, missionId?: string, reportedAtMinute = this.state.simMinute): Promise<void> {
    const observation: BufferedObservation = { id: this.newId("observation"), observedAtMinute: this.state.simMinute, nodeId, direction: "neznámým směrem", kind: "camp" };
    const discovery: Discovery = { id: this.newId("discovery"), teamId, sourceId, encounteredAtMinute: this.state.simMinute, reportedAtMinute };
    const payload: { encounterKey: string; discovery: Discovery; observation: BufferedObservation; missionId?: string } = { encounterKey, discovery, observation };
    if (missionId) payload.missionId = missionId;
    await this.commit("camp.discovered", payload);
    if (!missionId) {
      const report = immediateObservationReport(this.state, this.newId("report"), teamId, "Pozorovatelna", observation);
      await this.commit("report.created", { report });
    }
  }

  private async detectBandits(): Promise<void> {
    const sources: Array<{ id: string; teamId: string; type: SourceType; point: Point; missionId?: string }> = [];
    for (const station of this.state.stations) sources.push({ id: station.id, teamId: station.teamId, type: station.kind, point: pointAtNode(this.state.map, station.nodeId) });
    for (const mission of this.state.missions.filter((candidate) => candidate.status === "active" && (candidate.type === "patrol" || candidate.type === "scout"))) {
      const segment=this.segmentAt(mission.segments,this.state.simMinute);
      if (mission.type==="scout"&&segment?.mode!=="site") continue;
      const sourceType: SourceType = mission.type === "patrol" ? "patrol" : "scout";
      sources.push({ id: mission.id, teamId: mission.teamId, type: sourceType, point: this.positionForMission(mission), missionId: mission.id });
    }
    for (const source of sources) {
      for (const journey of this.state.bandits) {
        if (journey.teamId!==source.teamId) continue;
        const key = `${source.id}:${journey.banditId}:${journey.index}`;
        if (this.state.detectionKeys.includes(key)) continue;
        const banditPoint = this.positionForJourney(journey);
        const distance = Math.hypot(source.point.x - banditPoint.x, source.point.y - banditPoint.y);
        const probabilityHour = this.detectionProbability(source.teamId, source.type, distance);
        const probabilityTick = 1 - Math.pow(1 - probabilityHour, 1 / 60);
        if (this.random01(`${key}:${Math.floor(this.state.simMinute)}`) >= probabilityTick) continue;
        const nodeId = this.nearestNode(banditPoint);
        const observation: BufferedObservation = {
          id: this.newId("observation"), observedAtMinute: this.state.simMinute, nodeId,
          direction: this.directionForJourney(journey), kind: "bandit",
        };
        const payload: { detectionKey: string; observation: BufferedObservation; missionId?: string } = { detectionKey: key, observation };
        if (source.missionId) payload.missionId = source.missionId;
        await this.commit("observation.detected", payload);
        if (!source.missionId) {
          const label = source.type === "base" ? "Hlavní základna" : "Předsunutá strážní věž";
          const report = immediateObservationReport(this.state, this.newId("report"), source.teamId, label, observation);
          await this.commit("report.created", { report });
        }
      }
    }
  }

  private async rollBanditJourneys(): Promise<void> {
    const banditIds=[...new Set(this.state.bandits.map(journey=>journey.banditId))].sort();
    for (const banditId of banditIds) {
      const copies=this.state.bandits.filter(journey=>journey.banditId===banditId);
      if (copies.length!==this.state.teams.length||copies.some(journey=>journey.endsAtMinute>this.state.simMinute)) continue;
      const index=copies[0]!.index;
      if (copies.some(journey=>journey.index!==index)) continue;
      const latestReturn=Math.max(...copies.map(journey=>journey.endsAtMinute));
      const rest=this.integerBetween(`${banditId}:${index}:rest`,...this.state.config.banditRestMinutes);
      const departureMinute=latestReturn+rest;
      for (const team of this.state.teams) await this.startBanditJourney(team.id,banditId,index+1,departureMinute);
    }
  }

  private async startBanditJourney(teamId:string,banditId:string,index:number,departureMinute:number,initialRadiusFraction?:number):Promise<void> {
    const destinationNodeId=this.banditDestinationNodeId(banditId,index);
    const initialPositionNodeId=initialRadiusFraction===undefined?undefined:this.banditDestinationNodeId(`${banditId}:initial`,index,initialRadiusFraction);
    const journey=this.banditJourney(teamId,banditId,index,destinationNodeId,departureMinute,initialPositionNodeId);
    await this.commit("bandit.journeyStarted",{journey:compactBanditJourney(journey)});
    await this.assignActiveBaits();
  }

  private banditDestinationNodeId(banditId:string,index:number,destinationRadiusFraction?:number):string {
    const campDistances = shortestDistances(this.state.map, this.state.campNodeId);
    const candidates = this.state.map.nodes.filter((node) => {
      const distance = campDistances.get(node.id) ?? Infinity;
      return Number.isFinite(distance)&&distance>0;
    });
    if (candidates.length === 0) throw new Error("No eligible bandit destinations");
    const camp=pointAtNode(this.state.map,this.state.campNodeId);
    const radius=(node:MatchState["map"]["nodes"][number])=>Math.hypot(node.x-camp.x,node.y-camp.y);
    const maximumRadius=Math.max(...candidates.map(radius));
    const randomFraction=this.random01(`${banditId}:${index}:destination-radius`);
    const spatialFraction=destinationRadiusFraction??(Math.sqrt(randomFraction)*.75+randomFraction*.25);
    const targetRadius=maximumRadius*Math.max(0,Math.min(1,spatialFraction));
    const nearby=[...candidates]
      .sort((first,second)=>Math.abs(radius(first)-targetRadius)-Math.abs(radius(second)-targetRadius)||first.id.localeCompare(second.id))
      .slice(0,Math.min(12,candidates.length));
    return nearby[this.integerBetween(`${banditId}:${index}:destination-direction`,0,nearby.length-1)]!.id;
  }

  private banditJourney(teamId:string,banditId:string,index:number,destinationNodeId:string,departureMinute:number,initialPositionNodeId?:string,baitId?:string):BanditJourney {
    const destination=this.state.map.nodes.find(node=>node.id===destinationNodeId);
    if (!destination) throw new Error("Unknown bait destination");
    const outbound = initialPositionNodeId&&initialPositionNodeId!==destination.id
      ? routeThrough(this.state.map,[this.state.campNodeId,initialPositionNodeId,destination.id])
      : shortestRoute(this.state.map, this.state.campNodeId, destination.id);
    const inbound = shortestRoute(this.state.map, destination.id, this.state.campNodeId);
    const elapsedToInitial=initialPositionNodeId?shortestRoute(this.state.map,this.state.campNodeId,initialPositionNodeId).distanceKm/this.speed("bandit")*60:0;
    const effectiveDeparture=departureMinute-elapsedToInitial;
    const segments = this.travelSegments(outbound.nodeIds, effectiveDeparture, this.speed("bandit"));
    const arrival = segments.at(-1)?.endMinute ?? effectiveDeparture;
    segments.push({ fromNodeId: destination.id, toNodeId: destination.id, startMinute: arrival, endMinute: arrival + this.state.config.banditPauseMinutes, mode: "pause" });
    segments.push(...this.travelSegments(inbound.nodeIds, arrival + this.state.config.banditPauseMinutes, this.speed("bandit")));
    const journey: BanditJourney = {
      teamId,banditId,index,destinationNodeId:destination.id,
      routeNodeIds: [...outbound.nodeIds, ...inbound.nodeIds.slice(1)], segments,
      startsAtMinute: effectiveDeparture, endsAtMinute: segments.at(-1)?.endMinute ?? effectiveDeparture,
    };
    if (baitId) journey.baitId=baitId;
    return journey;
  }

  private async assignActiveBaits():Promise<void> {
    while (true) {
      const baits=this.state.baits.filter(bait=>bait.status==="active").sort((a,b)=>a.activeAtMinute-b.activeAtMinute||a.id.localeCompare(b.id));
      if (baits.length===0) return;
      const bait=baits.find(candidate=>this.state.bandits.some(journey=>journey.teamId===candidate.teamId&&journey.startsAtMinute>=this.state.simMinute&&!journey.baitId));
      if (!bait) return;
      const journeys=this.state.bandits.filter(journey=>journey.teamId===bait.teamId&&journey.startsAtMinute>=this.state.simMinute&&!journey.baitId).sort((a,b)=>a.startsAtMinute-b.startsAtMinute||a.banditId.localeCompare(b.banditId));
      const scheduled=journeys[0]!;
      const sameTeamBaits=baits.filter(candidate=>candidate.teamId===scheduled.teamId);
      const selectedBait=sameTeamBaits[this.integerBetween(`bait:${scheduled.teamId}:${scheduled.banditId}:${scheduled.index}`,0,sameTeamBaits.length-1)]!;
      const journey=this.banditJourney(scheduled.teamId,scheduled.banditId,scheduled.index,selectedBait.nodeId,scheduled.startsAtMinute,undefined,selectedBait.id);
      await this.commit("bait.assigned",{baitId:selectedBait.id,journey:compactBanditJourney(journey)});
    }
  }

  private positionForMission(mission: Mission): Point { return this.positionAlong(mission.segments, this.state.simMinute); }
  private positionForJourney(journey: BanditJourney): Point { return this.positionAlong(journey.segments, this.state.simMinute); }

  private positionAlong(segments: TrajectorySegment[], minute: number): Point {
    if (segments.length === 0) return { x: 0, y: 0 };
    const segment = this.segmentAt(segments, minute);
    if (!segment) return pointAtNode(this.state.map, minute < segments[0]!.startMinute ? segments[0]!.fromNodeId : segments.at(-1)!.toNodeId);
    const duration = segment.endMinute - segment.startMinute;
    const progress = duration <= 0 ? 1 : Math.max(0, Math.min(1, (minute - segment.startMinute) / duration));
    return pointAlongEdge(this.state.map,segment.fromNodeId,segment.toNodeId,progress);
  }

  private segmentAt(segments: TrajectorySegment[], minute: number): TrajectorySegment | undefined {
    return segments.find((segment) => minute >= segment.startMinute && minute <= segment.endMinute);
  }

  private directionForJourney(journey: BanditJourney): string {
    const segment = this.segmentAt(journey.segments, this.state.simMinute);
    if (!segment || segment.fromNodeId === segment.toNodeId) return "neurčeným směrem";
    const from = pointAtNode(this.state.map, segment.fromNodeId);
    const to = pointAtNode(this.state.map, segment.toNodeId);
    const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI + 360) % 360;
    const directions = ["na východ", "na jihovýchod", "na jih", "na jihozápad", "na západ", "na severozápad", "na sever", "na severovýchod"];
    return directions[Math.round(angle / 45) % 8]!;
  }

  private detectionProbability(teamId: string, sourceType: SourceType, distance: number): number {
    const teamCurves=this.team(teamId).detectionCurves;
    const configured=teamCurves[sourceType]??(sourceType==="scoutTravel"?teamCurves.scout:undefined)??[];
    const curve = [...configured].sort((a, b) => a.distanceKm - b.distanceKm);
    if (curve.length === 0 || distance > curve.at(-1)!.distanceKm) return 0;
    if (distance <= curve[0]!.distanceKm) return curve[0]!.probabilityPerHour;
    for (let index = 1; index < curve.length; index += 1) {
      const high = curve[index]!;
      const low = curve[index - 1]!;
      if (distance <= high.distanceKm) {
        const fraction = (distance - low.distanceKm) / (high.distanceKm - low.distanceKm);
        return low.probabilityPerHour + (high.probabilityPerHour - low.probabilityPerHour) * fraction;
      }
    }
    return 0;
  }

  private distanceToNode(point: Point, nodeId: string): number {
    const target = pointAtNode(this.state.map, nodeId);
    return Math.hypot(point.x - target.x, point.y - target.y);
  }

  private nearestNode(point: Point): string {
    return this.state.map.nodes.reduce((best, node) => {
      const distance = Math.hypot(point.x - node.x, point.y - node.y);
      return distance < best.distance ? { id: node.id, distance } : best;
    }, { id: this.state.map.nodes[0]!.id, distance: Infinity }).id;
  }

  private speed(type: UnitType | "bandit"): number { return this.state.config.speedKmPerHour[type]; }
  private requireBanditAdministration():void {
    if (!(this.state.phase==="running"||this.state.phase==="paused")) throw new Error("Bandits can only be managed during a running or paused match");
  }
  private recoveringBanditCopies(banditId:string):BanditJourney[] {
    this.requireBanditAdministration();
    const copies=this.state.bandits.filter(journey=>journey.banditId===banditId);
    if (copies.length!==this.state.teams.length||copies.some(journey=>journey.startsAtMinute<=this.state.simMinute)) throw new Error("Bandit is not in recovery");
    if (new Set(copies.map(journey=>journey.index)).size!==1) throw new Error("Bandit copies are inconsistent");
    return copies;
  }
  private team(teamId: string) { const team = this.state.teams.find((candidate) => candidate.id === teamId); if (!team) throw new Error("Unknown team"); return team; }
  private stationFor(stationId: string, teamId: string) { const station = this.state.stations.find((candidate) => candidate.id === stationId && candidate.teamId === teamId); if (!station) throw new Error("Unknown station"); return station; }
  private availableUnit(teamId: string, unitId: string, type: UnitType) {
    this.requireRunning();
    const unit = this.state.units.find((candidate) => candidate.id === unitId && candidate.teamId === teamId && candidate.type === type);
    if (!unit || unit.status !== "available") throw new Error("Unit is not available");
    return { unit, station: this.stationFor(unit.stationId, teamId) };
  }
  private requireRunning() { this.requirePhase("running"); }
  private requirePhase(phase: MatchState["phase"]) { if (this.state.phase !== phase) throw new Error(`Expected match phase ${phase}`); }

  private random01(key: string): number {
    const digest = createHash("sha256").update(`${this.state.seed}:${key}`).digest();
    return digest.readUInt32BE(0) / 0x1_0000_0000;
  }
  private integerBetween(key: string, min: number, max: number): number { return min + Math.floor(this.random01(key) * (max - min + 1)); }
  private newId(prefix: string): string { this.idCounter += 1; return `${prefix}-${this.sequence + 1}-${this.idCounter}`; }

  private async commit(type: DomainEventType, payload: unknown): Promise<void> {
    const sequence = this.sequence + 1;
    const event: DomainEvent = {
      schemaVersion: 1, sequence, matchId: this.state.id, eventId: `${this.state.id}:${sequence}`, type,
      simMinute: this.state.simMinute, recordedAt: new Date().toISOString(), payload: structuredClone(payload),
    };
    if (this.pendingIdempotencyKey) {
      event.idempotencyKey = this.pendingIdempotencyKey;
      this.pendingIdempotencyKey = undefined;
    }
    await this.sink(event);
    this.state = applyEvent(this.state, event);
    this.sequence = sequence;
    this.idCounter = 0;
  }
}

export function replayEvents(events: DomainEvent[]): MatchState {
  let state: MatchState | undefined;
  for (const event of events) state = applyEvent(state, event);
  if (!state) throw new Error("Event stream is empty");
  return state;
}
