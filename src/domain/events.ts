import type { Bait, DomainEvent, MatchState, Mission, Report, ResourceAllocation, ResourceStorage, ResourceWithdrawal, Station, Unit, BanditJourney, Discovery, BufferedObservation, GameConfig, RoadMap } from "./types.js";
import { normalizeEconomyConfig, normalizeResourceState, normalizeTeamResourceStorage, spendResources } from "./resources.js";
import { expandBanditJourney, type CompactBanditJourney } from "./bandit-journey.js";

function resourceStorageForTeam(state:MatchState,teamId:string):MatchState["resourceStorage"] {
  return state.resourceStorageByTeam?.[teamId]??state.resourceStorage;
}

function applyChestBalance(state:MatchState,teamId:string,resources:ResourceStorage):void {
  const available=normalizeResourceState(resources);
  for (const withdrawal of state.resourceWithdrawals.filter(candidate=>candidate.teamId===teamId)) {
    for (const [resource,quantity] of Object.entries(withdrawal.resources) as Array<[keyof ResourceStorage,number]>)
      available[resource]=Math.max(0,available[resource]-quantity);
  }
  state.resourceStorageByTeam[teamId]=available;
}

function expandedBandit(state:MatchState,journey:CompactBanditJourney):BanditJourney {
  return expandBanditJourney(journey,state.map,state.config.speedKmPerHour.bandit,state.config.banditPauseMinutes);
}

export function applyEvent(current: MatchState | undefined, event: DomainEvent): MatchState {
  if (event.type === "match.created"||event.type==="match.reset") {
    const payload=event.type==="match.reset"?(event.payload as {state:MatchState}).state:event.payload as MatchState;
    const created = structuredClone(payload);
    created.resourceStorage = normalizeResourceState(created.resourceStorage);
    created.resourceStorageByTeam=normalizeTeamResourceStorage(created.teams.map(team=>team.id),created.resourceStorageByTeam,created.resourceStorage);
    created.resourceChestByTeam??={};
    created.resourceWithdrawals??=[];
    created.depoNotificationIds??=[];
    created.config.economy = normalizeEconomyConfig(created.config.economy);
    created.processedIdempotencyKeys??=[];
    if (event.idempotencyKey&&!created.processedIdempotencyKeys.includes(event.idempotencyKey)) created.processedIdempotencyKeys.push(event.idempotencyKey);
    return created;
  }
  if (!current) throw new Error(`Cannot apply ${event.type} before match.created`);
  const state = current;
  state.simMinute = event.simMinute;
  state.processedIdempotencyKeys ??= [];
  state.baits ??= [];
  state.resourceStorage = normalizeResourceState(state.resourceStorage);
  state.resourceStorageByTeam=normalizeTeamResourceStorage(state.teams.map(team=>team.id),state.resourceStorageByTeam,state.resourceStorage);
  state.resourceChestByTeam??={};
  state.resourceWithdrawals??=[];
  state.depoNotificationIds??=[];
  state.config.economy = normalizeEconomyConfig(state.config.economy);
  if (event.idempotencyKey && !state.processedIdempotencyKeys.includes(event.idempotencyKey)) {
    state.processedIdempotencyKeys.push(event.idempotencyKey);
  }

  switch (event.type) {
    case "match.mapConfigured": {
      const payload=event.payload as {map:RoadMap;config:GameConfig;campNodeId:string};
      state.map=structuredClone(payload.map);
      state.config=structuredClone(payload.config);
      state.config.economy=normalizeEconomyConfig(state.config.economy);
      state.campNodeId=payload.campNodeId;
      for (const station of state.stations.filter(candidate=>candidate.kind==="base")) station.nodeId=payload.map.defaultBaseNodeId;
      break;
    }
    case "match.speedsConfigured": state.config.speedKmPerHour=structuredClone((event.payload as {speeds:GameConfig["speedKmPerHour"]}).speeds); break;
    case "match.economyConfigured": {
      const payload = event.payload as {
        economy: GameConfig["economy"];
        patrolTravelProvisionsPerKm: Record<string, number>;
        scoutTravelProvisionsPerKm: Record<string, number>;
        builderTravelProvisionsPerKm: number;
      };
      state.config.economy = normalizeEconomyConfig(structuredClone(payload.economy));
      for (const [tierId, rate] of Object.entries(payload.patrolTravelProvisionsPerKm)) if (state.config.patrolTiers[tierId]) state.config.patrolTiers[tierId]!.travelCostPerKm = rate;
      for (const [tierId, rate] of Object.entries(payload.scoutTravelProvisionsPerKm)) if (state.config.scoutTiers[tierId]) state.config.scoutTiers[tierId]!.travelCostPerKm = rate;
      state.config.builderTravelCostPerKm = payload.builderTravelProvisionsPerKm;
      break;
    }
    case "match.started": state.phase = "running"; break;
    case "match.paused": state.phase = "paused"; break;
    case "match.resumed": state.phase = "running"; break;
    case "match.ended": state.phase = "ended"; break;
    case "match.revealed": state.phase = "revealed"; break;
    case "mission.dispatched": {
      const payload = event.payload as { mission: Mission; resourceSpend?: Parameters<typeof spendResources>[1];withdrawal?:ResourceWithdrawal };
      if (payload.resourceSpend) spendResources(resourceStorageForTeam(state,payload.mission.teamId), payload.resourceSpend);
      if (payload.withdrawal) state.resourceWithdrawals.push(structuredClone(payload.withdrawal));
      const mission = structuredClone(payload.mission);
      state.missions.push(mission);
      const unit = state.units.find((candidate) => candidate.id === mission.unitId);
      if (unit) unit.status = "mission";
      break;
    }
    case "mission.completed": {
      const payload = event.payload as { missionId: string; destinationStationId?: string };
      const mission = state.missions.find((candidate) => candidate.id === payload.missionId);
      if (mission) {
        mission.status = "completed";
        const unit = state.units.find((candidate) => candidate.id === mission.unitId);
        if (unit) {
          unit.status = "available";
          unit.availableAtMinute = event.simMinute;
          if (payload.destinationStationId) unit.stationId = payload.destinationStationId;
        }
      }
      break;
    }
    case "mission.cancelled": {
      const { missionId } = event.payload as { missionId: string };
      const mission = state.missions.find((candidate) => candidate.id === missionId);
      if (mission) {
        mission.status = "cancelled";
        const unit = state.units.find((candidate) => candidate.id === mission.unitId);
        if (unit) unit.status = "available";
      }
      break;
    }
    case "outpost.activated": state.stations.push(structuredClone((event.payload as { station: Station }).station)); break;
    case "bait.activated": state.baits.push(structuredClone((event.payload as {bait:Bait}).bait)); break;
    case "bait.assigned": {
      const payload=event.payload as {baitId:string;journey:CompactBanditJourney};
      const journey=expandedBandit(state,payload.journey);
      const bait=state.baits.find(candidate=>candidate.id===payload.baitId);
      if (bait) { bait.status="consumed"; bait.consumedAtMinute=event.simMinute; }
      state.bandits=state.bandits.filter(candidate=>candidate.teamId!==journey.teamId||candidate.banditId!==journey.banditId);
      state.bandits.push(journey);
      break;
    }
    case "resources.deposited": {
      const payload = event.payload as { teamId?:string;resources: Partial<Record<keyof MatchState["resourceStorage"]|"gold"|"stone"|"cut_stone"|"hardwood", number>> };
      const storage=payload.teamId?resourceStorageForTeam(state,payload.teamId):state.resourceStorage;
      for (const [resource, quantity] of Object.entries(payload.resources)) if (quantity !== undefined) {
        const key=({gold:"silver",stone:"hide",cut_stone:"hide",hardwood:"lumber"}[resource]??resource) as keyof MatchState["resourceStorage"];
        if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 255 || storage[key] > Number.MAX_SAFE_INTEGER - quantity) throw new Error("Invalid resource deposit");
        storage[key] += quantity;
      }
      break;
    }
    case "resources.adjusted": {
      const payload=event.payload as {teamId:string;resources:MatchState["resourceStorage"]};
      if (!state.resourceStorageByTeam?.[payload.teamId]) throw new Error("Unknown team");
      state.resourceStorageByTeam[payload.teamId]=normalizeResourceState(payload.resources);
      break;
    }
    case "resources.chestSynced": {
      const payload=event.payload as {teamId:string;depoId:string;revision:number;resources:ResourceStorage};
      state.resourceChestByTeam[payload.teamId]={depoId:payload.depoId,revision:payload.revision,resources:normalizeResourceState(payload.resources)};
      applyChestBalance(state,payload.teamId,payload.resources);
      break;
    }
    case "resources.withdrawalConfirmed": {
      const payload=event.payload as {teamId:string;depoId:string;withdrawalId:string;revision:number;resources:ResourceStorage};
      state.resourceWithdrawals=state.resourceWithdrawals.filter(candidate=>candidate.id!==payload.withdrawalId);
      state.resourceChestByTeam[payload.teamId]={depoId:payload.depoId,revision:payload.revision,resources:normalizeResourceState(payload.resources)};
      applyChestBalance(state,payload.teamId,payload.resources);
      break;
    }
    case "unit.recruitmentStarted": {
      const payload = event.payload as { unit: Unit; resourceSpend?: Parameters<typeof spendResources>[1];withdrawal?:ResourceWithdrawal };
      if (payload.resourceSpend) spendResources(resourceStorageForTeam(state,payload.unit.teamId), payload.resourceSpend);
      if (payload.withdrawal) state.resourceWithdrawals.push(structuredClone(payload.withdrawal));
      state.units.push(structuredClone(payload.unit));
      break;
    }
    case "unit.recruited": {
      const { unitId } = event.payload as { unitId: string };
      const unit = state.units.find((candidate) => candidate.id === unitId);
      if (unit) unit.status = "available";
      break;
    }
    case "bandit.journeyStarted": {
      const journey=expandedBandit(state,(event.payload as {journey:CompactBanditJourney}).journey);
      state.bandits = state.bandits.filter((candidate) => candidate.teamId !== journey.teamId || candidate.banditId !== journey.banditId);
      state.bandits.push(journey);
      break;
    }
    case "bandit.journeysReplaced": {
      const payload=event.payload as {banditId:string;journeys:CompactBanditJourney[]};
      state.bandits=state.bandits.filter(candidate=>candidate.banditId!==payload.banditId);
      state.bandits.push(...payload.journeys.map(journey=>expandedBandit(state,journey)));
      break;
    }
    case "bandit.removed": {
      const {banditId}=event.payload as {banditId:string};
      state.bandits=state.bandits.filter(candidate=>candidate.banditId!==banditId);
      break;
    }
    case "observation.detected": {
      const payload = event.payload as { detectionKey: string; missionId?: string; observation: BufferedObservation };
      state.detectionKeys.push(payload.detectionKey);
      if (payload.missionId) {
        state.missions.find((candidate) => candidate.id === payload.missionId)?.bufferedObservations.push(structuredClone(payload.observation));
      }
      break;
    }
    case "camp.discovered": {
      const payload = event.payload as { encounterKey: string; discovery: Discovery; missionId?: string; observation: BufferedObservation };
      state.campEncounterKeys.push(payload.encounterKey);
      state.discoveries.push(structuredClone(payload.discovery));
      if (payload.missionId) {
        state.missions.find((candidate) => candidate.id === payload.missionId)?.bufferedObservations.push(structuredClone(payload.observation));
      }
      break;
    }
    case "report.created": state.reports.push(structuredClone((event.payload as { report: Report }).report)); break;
    case "report.depoNotified": {
      const {notificationId}=event.payload as {teamId:string;notificationId:string};
      if (!state.depoNotificationIds.includes(notificationId)) state.depoNotificationIds.push(notificationId);
      break;
    }
    case "report.statusChanged": {
      const payload = event.payload as { reportId: string; status: Report["status"] };
      const report = state.reports.find((candidate) => candidate.id === payload.reportId);
      if (report) report.status = payload.status;
      break;
    }
    case "admin.intervention": break;
    default: event.type satisfies never;
  }
  return state;
}
