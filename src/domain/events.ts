import type { Bait, DomainEvent, MatchState, Mission, Report, Station, Unit, BanditJourney, Discovery, BufferedObservation, GameConfig, RoadMap } from "./types.js";

export function applyEvent(current: MatchState | undefined, event: DomainEvent): MatchState {
  if (event.type === "match.created") {
    return structuredClone(event.payload as MatchState);
  }
  if (!current) throw new Error(`Cannot apply ${event.type} before match.created`);
  const state = current;
  state.simMinute = event.simMinute;
  state.processedIdempotencyKeys ??= [];
  state.baits ??= [];
  if (event.idempotencyKey && !state.processedIdempotencyKeys.includes(event.idempotencyKey)) {
    state.processedIdempotencyKeys.push(event.idempotencyKey);
  }

  switch (event.type) {
    case "match.mapConfigured": {
      const payload=event.payload as {map:RoadMap;config:GameConfig;campNodeId:string};
      state.map=structuredClone(payload.map);
      state.config=structuredClone(payload.config);
      state.campNodeId=payload.campNodeId;
      for (const station of state.stations.filter(candidate=>candidate.kind==="base")) station.nodeId=payload.map.defaultBaseNodeId;
      break;
    }
    case "match.speedsConfigured": state.config.speedKmPerHour=structuredClone((event.payload as {speeds:GameConfig["speedKmPerHour"]}).speeds); break;
    case "match.started": state.phase = "running"; break;
    case "match.paused": state.phase = "paused"; break;
    case "match.resumed": state.phase = "running"; break;
    case "match.ended": state.phase = "ended"; break;
    case "match.revealed": state.phase = "revealed"; break;
    case "mission.dispatched": {
      const mission = structuredClone((event.payload as { mission: Mission }).mission);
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
      const payload=event.payload as {baitId:string;journey:BanditJourney};
      const bait=state.baits.find(candidate=>candidate.id===payload.baitId);
      if (bait) { bait.status="consumed"; bait.consumedAtMinute=event.simMinute; }
      state.bandits=state.bandits.filter(candidate=>candidate.teamId!==payload.journey.teamId||candidate.banditId!==payload.journey.banditId);
      state.bandits.push(structuredClone(payload.journey));
      break;
    }
    case "unit.recruitmentStarted": state.units.push(structuredClone((event.payload as { unit: Unit }).unit)); break;
    case "unit.recruited": {
      const { unitId } = event.payload as { unitId: string };
      const unit = state.units.find((candidate) => candidate.id === unitId);
      if (unit) unit.status = "available";
      break;
    }
    case "bandit.journeyStarted": {
      const journey = structuredClone((event.payload as { journey: BanditJourney }).journey);
      state.bandits = state.bandits.filter((candidate) => candidate.teamId !== journey.teamId || candidate.banditId !== journey.banditId);
      state.bandits.push(journey);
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
