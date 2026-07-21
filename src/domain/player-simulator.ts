import { createHash } from "node:crypto";
import { MatchEngine } from "./engine.js";
import { mapGridLayout, shortestDistances, straightLineKm } from "./graph.js";
import { allocateResourceCost, emptyResourceStorage, resourceKinds } from "./resources.js";
import type { GameConfig, ResourceCost, ResourceStorage, RoadMap, TeamConfig } from "./types.js";

export type SimulationPolicy="oracle"|"random"|"coverage"|"intelligence"|"report-led";

export interface ResourceDeposit {
  realMinute:number;
  resources:ResourceStorage;
}

export interface ReportLedStrategyOptions {
  evidencePatrols:number;
  patrolWaypoints:number;
  maxEvidenceOutposts:number;
  firstScoutClues:number;
  additionalScoutClues:number;
  scoutsPerWave:number;
  maxScouts:number;
}

export interface SimulationOptions {
  map:RoadMap;
  config:GameConfig;
  team:TeamConfig;
  ticksPerSecond:number;
  trials:number;
  maxRealMinutes:number;
  resourceIncomeScenarios:ResourceStorage[];
  seed:string;
  policies?:SimulationPolicy[];
  startingResources?:ResourceStorage;
  includeUnlimitedResources?:boolean;
  resourceDepositSchedules?:ResourceDeposit[][][];
  reportLedStrategy?:Partial<ReportLedStrategyOptions>;
  includeTrialDetails?:boolean;
}

export interface SimulationPolicySummary {
  policy:SimulationPolicy;
  solved:number;
  trials:number;
  solveRate:number;
  medianRealMinutes:number|null;
  p90RealMinutes:number|null;
  fastestRealMinutes:number|null;
  slowestRealMinutes:number|null;
  averageUnitsDispatched:number;
  averageMissions:number;
  resourceIncomeScenarioIndex:number|null;
  resourceIncomePerRealMinute:ResourceStorage|null;
  averageResourcesSpent:ResourceStorage;
  averageResourcesRemaining:ResourceStorage|null;
  averageBanditReportsUsed:number;
  averageBaitsBuilt:number;
  averageFinalCampRank:number|null;
  averageFinalPlausibleCandidates:number|null;
}

export interface PlayerSimulationResult {
  campCandidates:number;
  trials:number;
  maxRealMinutes:number;
  resourceIncomeScenarios:ResourceStorage[];
  unlimitedResourcesRun:boolean;
  summaries:SimulationPolicySummary[];
  trialDetails?:SimulationTrialDetail[];
}

export interface SimulationTrialDetail {
  policy:SimulationPolicy;
  resourceIncomeScenarioIndex:number|null;
  campNodeId:string;
  solved:boolean;
  realMinutes:number;
  missions:number;
  activeMissions:number;
  reportLedScoutsSent:number;
  reportLedOutpostsBuilt:number;
  finalCampRank:number|null;
  campReserved:boolean;
  campReachable:boolean;
}

interface TrialResult {
  policy:SimulationPolicy;
  solved:boolean;
  realMinutes:number;
  unitsDispatched:number;
  missions:number;
  resourceIncomeScenarioIndex:number|null;
  resourceIncomePerRealMinute:ResourceStorage|null;
  resourcesSpent:ResourceStorage;
  resourcesRemaining:ResourceStorage|null;
  banditReportsUsed:number;
  baitsBuilt:number;
  finalCampRank:number|null;
  finalPlausibleCandidates:number|null;
  campNodeId:string;
  activeMissions:number;
  reportLedScoutsSent:number;
  reportLedOutpostsBuilt:number;
  campReserved:boolean;
  campReachable:boolean;
}

interface CoveragePlan {
  coverageAtMinute:number;
  campNodeIds:Set<string>;
}

interface SimulationModel {
  candidates:ReturnType<typeof campCandidates>;
  coverageByType:{scout:Map<string,Set<string>>;patrol:Map<string,Set<string>>;outpost:Map<string,Set<string>>};
  baseDistances:Map<string,number>;
  candidateDistances:Map<string,Map<string,number>>;
  minimumX:number;
  minimumY:number;
}

const decisionIntervalRealMinutes=.25;
const defaultReportLedStrategy:ReportLedStrategyOptions={
  evidencePatrols:0,
  patrolWaypoints:1,
  maxEvidenceOutposts:2,
  firstScoutClues:3,
  additionalScoutClues:1,
  scoutsPerWave:4,
  maxScouts:10,
};

function deterministicRandom(seed:string) {
  let state=createHash("sha256").update(seed).digest().readUInt32BE(0);
  return ()=>{
    state=(state+0x6d2b79f5)>>>0;
    let value=state;
    value=Math.imul(value^(value>>>15),value|1);
    value^=value+Math.imul(value^(value>>>7),value|61);
    return ((value^(value>>>14))>>>0)/0x1_0000_0000;
  };
}

function canAfford(storage:ResourceStorage,cost:ResourceCost):boolean {
  try { allocateResourceCost(storage,cost); return true; }
  catch { return false; }
}

function resourceDifference(available:ResourceStorage,remaining:ResourceStorage):ResourceStorage {
  return Object.fromEntries(resourceKinds.map(kind=>[kind,Math.max(0,available[kind]-remaining[kind])])) as ResourceStorage;
}

function averageResources(values:ResourceStorage[]):ResourceStorage {
  return Object.fromEntries(resourceKinds.map(kind=>[kind,values.reduce((sum,value)=>sum+value[kind],0)/values.length])) as ResourceStorage;
}

function createResourceAccrual(storage:()=>ResourceStorage,income:ResourceStorage,ticksPerSecond:number) {
  const earned=emptyResourceStorage();
  const credited=emptyResourceStorage();
  return {
    tick(_elapsedRealMinutes:number) {
      for (const kind of resourceKinds) {
        earned[kind]+=income[kind]/(60*ticksPerSecond);
        const target=Math.floor(earned[kind]+1e-9);
        const amount=target-credited[kind];
        if (amount>0) { storage()[kind]+=amount; credited[kind]=target; }
      }
    },
    credited,
  };
}

function createTimedResourceDeposits(storage:()=>ResourceStorage,schedule:ResourceDeposit[]) {
  const credited=emptyResourceStorage();
  let next=0;
  return {
    tick(elapsedRealMinutes:number) {
      while (next<schedule.length&&schedule[next]!.realMinute<=elapsedRealMinutes+1e-9) {
        for (const kind of resourceKinds) {
          const amount=schedule[next]!.resources[kind];
          storage()[kind]+=amount;
          credited[kind]+=amount;
        }
        next+=1;
      }
    },
    credited,
  };
}

function percentile(values:number[],ratio:number):number|null {
  if (values.length===0) return null;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*ratio)-1)]!;
}

function campCandidates(map:RoadMap,config:GameConfig) {
  const pois=map.nodes.filter(node=>node.kind==="poi"&&node.id!==map.defaultBaseNodeId);
  const source=pois.length>0?pois:map.nodes.filter(node=>node.id!==map.defaultBaseNodeId);
  const outsideBase=source.filter(node=>straightLineKm(map,map.defaultBaseNodeId,node.id)>config.baseCampSearchKm);
  return outsideBase.length>0?outsideBase:source;
}

function reportContainsCamp(structured:Record<string,unknown>):boolean {
  const observation=structured.observation as {kind?:string}|undefined;
  const observations=structured.observations as Array<{kind?:string}>|undefined;
  return observation?.kind==="camp"||observations?.some(item=>item.kind==="camp")===true;
}

function plannedCoverage(map:RoadMap,camps:ReturnType<typeof campCandidates>,targetNodeId:string,radiusKm:number) {
  return new Set(camps.filter(camp=>straightLineKm(map,targetNodeId,camp.id)<=radiusKm).map(camp=>camp.id));
}

const directionVectors:Record<string,{x:number;y:number}>={
  "na východ":{x:1,y:0},"na jihovýchod":{x:1,y:1},"na jih":{x:0,y:1},"na jihozápad":{x:-1,y:1},
  "na západ":{x:-1,y:0},"na severozápad":{x:-1,y:-1},"na sever":{x:0,y:-1},"na severovýchod":{x:1,y:-1},
};

function updateIntelligenceFromReports(engine:MatchEngine,teamId:string,model:SimulationModel,processed:Set<string>,priority:Map<string,number>,combineEvidence=false):number {
  let banditReports=0;
  for (const report of engine.state.reports.filter(candidate=>candidate.teamId===teamId&&!processed.has(candidate.id))) {
    processed.add(report.id);
    const one=report.structured.observation as {kind?:string;nodeId?:string;direction?:string;travelCondition?:"fresh"|"weary";roadFromNodeId?:string;roadToNodeId?:string}|undefined;
    const many=report.structured.observations as Array<{kind?:string;nodeId?:string;direction?:string;travelCondition?:"fresh"|"weary";roadFromNodeId?:string;roadToNodeId?:string}>|undefined;
    for (const observation of one?[one]:(many??[])) {
      if (observation.kind!=="bandit"||typeof observation.nodeId!=="string") continue;
      if (combineEvidence&&observation.travelCondition===undefined) continue;
      const node=engine.state.map.nodes.find(candidate=>candidate.id===observation.nodeId); if (!node) continue;
      banditReports+=1;
      const grid=mapGridLayout(engine.state.map);
      const approximate={
        x:grid.minX+(Math.floor((node.x-grid.minX)/grid.cellSize)+.5)*grid.cellSize,
        y:grid.minY+(Math.floor((node.y-grid.minY)/grid.cellSize)+.5)*grid.cellSize,
      };
      const direction=typeof observation.direction==="string"?directionVectors[observation.direction]:undefined;
      const xs=engine.state.map.nodes.map(candidate=>candidate.x);
      const ys=engine.state.map.nodes.map(candidate=>candidate.y);
      const maximumDistance=Math.hypot(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
      for (const candidate of model.candidates) {
        const dx=candidate.x-approximate.x; const dy=candidate.y-approximate.y;
        const distance=Math.hypot(dx,dy);
        const rangeLikelihood=Math.max(0,1-distance/Math.max(1,maximumDistance));
        const alignment=!direction||distance<1e-9?1:(dx*direction.x+dy*direction.y)/(distance*Math.hypot(direction.x,direction.y));
        const distances=model.candidateDistances.get(candidate.id);
        const fromDistance=observation.roadFromNodeId?distances?.get(observation.roadFromNodeId):undefined;
        const toDistance=observation.roadToNodeId?distances?.get(observation.roadToNodeId):undefined;
        const roadDelta=fromDistance!==undefined&&toDistance!==undefined
          ? Math.max(-1,Math.min(1,(toDistance-fromDistance)/Math.max(1,Math.abs(toDistance-fromDistance))))
          : undefined;
        const axisLikelihood=combineEvidence
          ? roadDelta===undefined
            ? observation.travelCondition==="weary"?(alignment+1)/2:(1-alignment)/2
            : observation.travelCondition==="weary"?(1-roadDelta)/2:(roadDelta+1)/2
          : observation.travelCondition==="weary"?(alignment+1)/2:observation.travelCondition==="fresh"?(1-alignment)/2:Math.abs(alignment);
        const evidence=combineEvidence ? .05+.95*axisLikelihood**4 : (.5+.5*rangeLikelihood)*(.2+.8*axisLikelihood**2);
        priority.set(candidate.id,combineEvidence
          ? (priority.get(candidate.id)??1)*evidence
          : (priority.get(candidate.id)??1)+12*evidence);
      }
      if (combineEvidence) {
        const maximum=Math.max(...priority.values());
        if (maximum>0) for (const [candidateId,value] of priority) priority.set(candidateId,value/maximum);
      }
    }
  }
  return banditReports;
}

function chooseTarget(input:{
  policy:Exclude<SimulationPolicy,"oracle">;
  candidates:ReturnType<typeof campCandidates>;
  coverageByTarget:Map<string,Set<string>>;
  covered:Set<string>;
  reserved:Set<string>;
  random:()=>number;
  durationByTarget?:Map<string,number>;
  affordableTarget?:(target:ReturnType<typeof campCandidates>[number])=>boolean;
  intelligencePriority?:Map<string,number>|undefined;
}) {
  const choices=input.candidates.map(target=>{
    const coverage=input.coverageByTarget.get(target.id)??new Set<string>();
    const useful=[...coverage].filter(id=>!input.covered.has(id)&&!input.reserved.has(id));
    const duration=input.durationByTarget?.get(target.id)??1;
    const coverageScore=useful.length/Math.max(1,duration);
    const intelligenceScore=input.intelligencePriority?.get(target.id)??1;
    const posteriorMass=useful.reduce((sum,id)=>sum+(input.intelligencePriority?.get(id)??0),0);
    const score=input.policy==="report-led"
      ? posteriorMass/(1+duration/60)
      : input.policy==="intelligence"?intelligenceScore*(1+coverageScore):coverageScore;
    return {target,useful,score};
  }).filter(choice=>choice.useful.length>0&&(input.affordableTarget?.(choice.target)??true));
  if (choices.length===0) return undefined;
  if (input.policy==="random") return choices[Math.floor(input.random()*choices.length)]!;
  return choices.sort((a,b)=>b.score-a.score||b.useful.length-a.useful.length||a.target.id.localeCompare(b.target.id))[0]!;
}

async function dispatchAction(input:{
  engine:MatchEngine;
  teamId:string;
  type:"scout"|"patrol"|"outpost";
  policy:Exclude<SimulationPolicy,"oracle">;
  candidates:ReturnType<typeof campCandidates>;
  coverageByType:SimulationModel["coverageByType"];
  covered:Set<string>;
  reserved:Set<string>;
  plans:Map<string,CoveragePlan>;
  random:()=>number;
  baseDistances:Map<string,number>;
  intelligencePriority?:Map<string,number>|undefined;
  patrolWaypointLimit?:number;
}) {
  const common={policy:input.policy,candidates:input.candidates,covered:input.covered,reserved:input.reserved,random:input.random,intelligencePriority:input.intelligencePriority};
  const originStationId=`base-${input.teamId}`;
  const durationByTarget=(type:"scout"|"patrol",fixedMinutes=0)=>new Map(input.candidates.map(target=>[
    target.id,
    ((input.baseDistances.get(target.id)??Infinity)*2/input.engine.state.config.speedKmPerHour[type]*60)+fixedMinutes,
  ]));
  if (input.type==="scout") {
    if (input.policy==="report-led"||input.policy==="coverage") {
      const stations=input.engine.state.stations.filter(station=>station.teamId===input.teamId);
      const choices=stations.flatMap(station=>{
        const distances=shortestDistances(input.engine.state.map,station.nodeId);
        const limit=station.kind==="base"?input.engine.state.config.baseDeploymentKm:input.engine.state.config.outpostDeploymentKm;
        return input.candidates.flatMap(target=>{
          const distance=distances.get(target.id)??Infinity;
          if (distance>limit) return [];
          const coverage=input.coverageByType.scout.get(target.id)??new Set<string>();
          const useful=[...coverage].filter(id=>!input.covered.has(id)&&!input.reserved.has(id));
          if (useful.length===0) return [];
          const quote=input.engine.quoteScout(input.teamId,station.id,target.id,1);
          if (!canAfford(input.engine.resourceStorageForTeam(input.teamId),quote.resourceCost)) return [];
          const posteriorMass=useful.reduce((sum,id)=>sum+(input.intelligencePriority?.get(id)??0),0);
          const duration=distance*2/input.engine.state.config.speedKmPerHour.scout*60+1;
          const score=input.policy==="report-led"?posteriorMass/(1+duration/60):useful.length/(1+duration/60);
          return [{station,target,useful,score}];
        });
      });
      const choice=choices.sort((a,b)=>b.score-a.score||b.useful.length-a.useful.length||a.target.id.localeCompare(b.target.id)||a.station.id.localeCompare(b.station.id))[0];
      if (!choice) return false;
      const mission=await input.engine.dispatchScout(input.teamId,choice.station.id,choice.target.id,1);
      choice.useful.forEach(id=>input.reserved.add(id));
      input.plans.set(mission.id,{coverageAtMinute:mission.endsAtMinute,campNodeIds:new Set(choice.useful)});
      return true;
    }
    const stayMinutes=input.policy==="intelligence"?input.engine.state.config.scoutMaxStayMinutes:1;
    const choice=chooseTarget({...common,coverageByTarget:input.coverageByType.scout,durationByTarget:durationByTarget("scout",stayMinutes),affordableTarget:target=>{
      try { return canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quoteScout(input.teamId,originStationId,target.id,stayMinutes).resourceCost); }
      catch { return false; }
    }});
    if (!choice) return false;
    const mission=await input.engine.dispatchScout(input.teamId,originStationId,choice.target.id,stayMinutes);
    choice.useful.forEach(id=>input.reserved.add(id));
    input.plans.set(mission.id,{coverageAtMinute:mission.endsAtMinute,campNodeIds:new Set(choice.useful)});
    return true;
  }
  if (input.type==="patrol") {
    const waypointIds:string[]=[]; const coveredByMission=new Set<string>();
    const waypointLimit=Math.min(input.engine.state.config.patrolMaxWaypoints,input.patrolWaypointLimit??input.engine.state.config.patrolMaxWaypoints);
    for (let index=0;index<waypointLimit;index+=1) {
      const localReserved=new Set([...input.reserved,...coveredByMission]);
      const choice=chooseTarget({...common,reserved:localReserved,coverageByTarget:input.coverageByType.patrol,durationByTarget:durationByTarget("patrol"),affordableTarget:target=>{
        try { return canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quotePatrol(input.teamId,originStationId,[...waypointIds,target.id]).resourceCost); }
        catch { return false; }
      }});
      if (!choice) break;
      const tentative=[...waypointIds,choice.target.id];
      try {
        if (!canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quotePatrol(input.teamId,originStationId,tentative).resourceCost)) break;
      } catch { break; }
      waypointIds.push(choice.target.id); choice.useful.forEach(id=>coveredByMission.add(id));
    }
    if (waypointIds.length===0) return false;
    const mission=await input.engine.dispatchPatrol(input.teamId,originStationId,waypointIds);
    coveredByMission.forEach(id=>input.reserved.add(id));
    input.plans.set(mission.id,{coverageAtMinute:mission.endsAtMinute,campNodeIds:coveredByMission});
    return true;
  }
  if (input.policy==="coverage") {
    const stations=input.engine.state.stations.filter(station=>station.teamId===input.teamId);
    const occupied=new Set(stations.map(station=>station.nodeId));
    const unresolved=new Set(input.candidates.map(candidate=>candidate.id).filter(id=>!input.covered.has(id)&&!input.reserved.has(id)));
    const searchableFrom=(nodeId:string,limit:number)=>{
      const distances=shortestDistances(input.engine.state.map,nodeId);
      const result=new Set<string>();
      for (const target of input.candidates) {
        if ((distances.get(target.id)??Infinity)>limit) continue;
        for (const campId of input.coverageByType.scout.get(target.id)??[]) if (unresolved.has(campId)) result.add(campId);
      }
      return result;
    };
    const currentlyReachable=new Set<string>();
    const currentDistanceToCamp=new Map<string,number>();
    for (const station of stations) {
      const limit=station.kind==="base"?input.engine.state.config.baseDeploymentKm:input.engine.state.config.outpostDeploymentKm;
      for (const campId of searchableFrom(station.nodeId,limit)) currentlyReachable.add(campId);
      const distances=shortestDistances(input.engine.state.map,station.nodeId);
      for (const campId of unresolved) currentDistanceToCamp.set(campId,Math.min(currentDistanceToCamp.get(campId)??Infinity,distances.get(campId)??Infinity));
    }
    const choices=stations.flatMap(station=>{
      const distances=shortestDistances(input.engine.state.map,station.nodeId);
      const limit=station.kind==="base"?input.engine.state.config.baseDeploymentKm:input.engine.state.config.outpostDeploymentKm;
      return input.engine.state.map.nodes.flatMap(target=>{
        if (occupied.has(target.id)||(distances.get(target.id)??Infinity)>limit) return [];
        let quote;
        try { quote=input.engine.quoteConstruction(input.teamId,station.id,target.id); }
        catch { return []; }
        if (!canAfford(input.engine.resourceStorageForTeam(input.teamId),quote.resourceCost)) return [];
        const futureReach=searchableFrom(target.id,input.engine.state.config.outpostDeploymentKm);
        const expanded=[...futureReach].filter(id=>!currentlyReachable.has(id));
        const targetDistances=shortestDistances(input.engine.state.map,target.id);
        const progress=[...unresolved].reduce((sum,campId)=>sum+Math.max(0,(currentDistanceToCamp.get(campId)??Infinity)-(targetDistances.get(campId)??Infinity)),0);
        if (expanded.length===0&&!(progress>0)) return [];
        const direct=[...(input.coverageByType.outpost.get(target.id)??[])].filter(id=>unresolved.has(id));
        return [{station,target,score:expanded.length*10_000+direct.length*100+progress}];
      });
    });
    const choice=choices.sort((left,right)=>right.score-left.score||left.target.id.localeCompare(right.target.id)||left.station.id.localeCompare(right.station.id))[0];
    if (!choice) return false;
    await input.engine.dispatchConstruction(input.teamId,choice.station.id,choice.target.id);
    for (const candidateId of input.coverageByType.outpost.get(choice.target.id)??[]) input.covered.add(candidateId);
    return true;
  }
  if (input.policy==="report-led") {
    const stations=input.engine.state.stations.filter(station=>station.teamId===input.teamId);
    const occupied=new Set(stations.map(station=>station.nodeId));
    const degree=new Map(input.engine.state.map.nodes.map(node=>[node.id,0]));
    for (const edge of input.engine.state.map.edges) { degree.set(edge.a,(degree.get(edge.a)??0)+1);degree.set(edge.b,(degree.get(edge.b)??0)+1); }
    const choices=stations.flatMap(station=>{
      const distances=shortestDistances(input.engine.state.map,station.nodeId);
      const limit=station.kind==="base"?input.engine.state.config.baseDeploymentKm:input.engine.state.config.outpostDeploymentKm;
      return input.engine.state.map.nodes.flatMap(target=>{
        if (occupied.has(target.id)||(distances.get(target.id)??Infinity)>limit) return [];
        const quote=input.engine.quoteConstruction(input.teamId,station.id,target.id);
        if (!canAfford(input.engine.resourceStorageForTeam(input.teamId),quote.resourceCost)) return [];
        const frontier=input.baseDistances.get(target.id)??0;
        const futureDistances=shortestDistances(input.engine.state.map,target.id);
        const posteriorReach=input.candidates.reduce((sum,candidate)=>
          sum+((futureDistances.get(candidate.id)??Infinity)<=input.engine.state.config.outpostDeploymentKm
            ? input.intelligencePriority?.get(candidate.id)??0 : 0),0);
        return [{station,target,score:posteriorReach*100+(1+(degree.get(target.id)??0))*(1+frontier/Math.max(1,input.engine.state.config.baseDeploymentKm))}];
      });
    });
    const choice=choices.sort((a,b)=>b.score-a.score||a.target.id.localeCompare(b.target.id)||a.station.id.localeCompare(b.station.id))[0];
    if (!choice) return false;
    await input.engine.dispatchConstruction(input.teamId,choice.station.id,choice.target.id);
    for (const candidateId of input.coverageByType.outpost.get(choice.target.id)??[]) input.covered.add(candidateId);
    return true;
  }
  const reachable=new Map([...input.coverageByType.outpost].filter(([nodeId])=>(input.baseDistances.get(nodeId)??Infinity)<=input.engine.state.config.baseDeploymentKm));
  const constructionTargets=input.engine.state.map.nodes.filter(node=>reachable.has(node.id));
  const constructionDuration=new Map(constructionTargets.map(target=>[target.id,1]));
  if (input.policy==="intelligence") {
    const activeBait=input.engine.state.baits.some(bait=>bait.teamId===input.teamId&&bait.status==="active");
    const baitTarget=input.engine.state.stations.filter(station=>station.teamId===input.teamId&&station.kind==="outpost").find(station=>{
      try { return canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quoteBait(input.teamId,station.id,station.nodeId).resourceCost); } catch { return false; }
    });
    if (!activeBait&&baitTarget) {
      await input.engine.dispatchBait(input.teamId,baitTarget.id,baitTarget.nodeId);
      return true;
    }
    const occupied=new Set(input.engine.state.stations.filter(station=>station.teamId===input.teamId).map(station=>station.nodeId));
    const target=constructionTargets.filter(candidate=>!occupied.has(candidate.id)&&canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quoteConstruction(input.teamId,originStationId,candidate.id).resourceCost)).sort((a,b)=>{
      const score=(nodeId:string)=>(input.intelligencePriority?.get(nodeId)??1)/Math.max(1,constructionDuration.get(nodeId)??Infinity);
      return score(b.id)-score(a.id)||a.id.localeCompare(b.id);
    })[0];
    if (!target) return false;
    await input.engine.dispatchConstruction(input.teamId,originStationId,target.id);
    const campNodeIds=new Set(reachable.get(target.id)??[]);
    campNodeIds.forEach(id=>input.covered.add(id));
    return true;
  }
  const choice=chooseTarget({...common,candidates:constructionTargets,coverageByTarget:reachable,durationByTarget:constructionDuration,affordableTarget:target=>canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quoteConstruction(input.teamId,originStationId,target.id).resourceCost)});
  if (!choice) return false;
  await input.engine.dispatchConstruction(input.teamId,originStationId,choice.target.id);
  choice.useful.forEach(id=>input.covered.add(id));
  return true;
}

async function runTrial(options:SimulationOptions,model:SimulationModel,policy:SimulationPolicy,campNodeId:string,trialIndex:number,resourceIncomeScenarioIndex:number|null):Promise<TrialResult> {
  const config=structuredClone(options.config);
  config.banditCount=policy==="intelligence"||policy==="report-led"?config.banditCount:0;
  const team={...structuredClone(options.team),id:"sim"};
  const engine=await MatchEngine.create({
    id:`simulation-${policy}-${trialIndex}`,
    seed:`${options.seed}:${trialIndex}:world`,
    map:options.map,
    config,
    teams:[team],
    campNodeId,
  },async()=>undefined);
  const resourceIncomePerRealMinute=resourceIncomeScenarioIndex===null?null:options.resourceIncomeScenarios[resourceIncomeScenarioIndex]!;
  const unlimitedResources=resourceIncomePerRealMinute===null;
  engine.state.resourceStorageByTeam[team.id]=unlimitedResources
    ? Object.fromEntries(resourceKinds.map(kind=>[kind,1_000_000_000])) as ResourceStorage
    : structuredClone(options.startingResources??emptyResourceStorage());
  const teamStorage=()=>engine.resourceStorageForTeam(team.id);
  const startingResources=structuredClone(teamStorage());
  const depositSchedule=resourceIncomeScenarioIndex===null?undefined:options.resourceDepositSchedules?.[resourceIncomeScenarioIndex]?.[trialIndex];
  const resourceProvider=depositSchedule
    ? createTimedResourceDeposits(teamStorage,depositSchedule)
    : resourceIncomePerRealMinute?createResourceAccrual(teamStorage,resourceIncomePerRealMinute,options.ticksPerSecond):undefined;
  await engine.start();

  const startMinute=engine.state.simMinute;
  resourceProvider?.tick(0);
  const maximumMinute=startMinute+options.maxRealMinutes*60*options.ticksPerSecond;
  const resourceResult=()=>{
    const remaining=structuredClone(teamStorage());
    const available=unlimitedResources?startingResources:Object.fromEntries(resourceKinds.map(kind=>[kind,startingResources[kind]+resourceProvider!.credited[kind]])) as ResourceStorage;
    return {resourcesSpent:resourceDifference(available,remaining),resourcesRemaining:unlimitedResources?null:remaining};
  };
  const trialDiagnostics=(reserved:Set<string>,reportLedScoutsSent=0,reportLedOutpostsBuilt=0)=>{
    const campReachable=engine.state.stations.filter(station=>station.teamId===team.id).some(station=>{
      const distances=shortestDistances(engine.state.map,station.nodeId);
      const limit=station.kind==="base"?engine.state.config.baseDeploymentKm:engine.state.config.outpostDeploymentKm;
      return model.candidates.some(target=>(distances.get(target.id)??Infinity)<=limit&&(model.coverageByType.scout.get(target.id)?.has(campNodeId)??false));
    });
    return {
      campNodeId,
      activeMissions:engine.state.missions.filter(mission=>mission.status==="active").length,
      reportLedScoutsSent,
      reportLedOutpostsBuilt,
      campReserved:reserved.has(campNodeId),
      campReachable,
    };
  };
  if (policy==="oracle") {
    let dispatched=false; let outpostsBuilt=0; let nextDecisionMinute=startMinute;
    while (engine.state.simMinute<maximumMinute&&!engine.state.reports.some(report=>reportContainsCamp(report.structured))) {
      if (!dispatched&&engine.state.simMinute>=nextDecisionMinute) {
        const stations=engine.state.stations.filter(station=>station.teamId===team.id);
        const reachable=stations.flatMap(station=>{
          try {
            const quote=engine.quoteScout(team.id,station.id,campNodeId,1);
            return [{station,quote,distance:shortestDistances(engine.state.map,station.nodeId).get(campNodeId)??Infinity}];
          } catch { return []; }
        }).sort((left,right)=>left.distance-right.distance);
        const scout=reachable.find(choice=>canAfford(teamStorage(),choice.quote.resourceCost));
        if (scout) {
          await engine.dispatchScout(team.id,scout.station.id,campNodeId,1); dispatched=true;
        } else if (reachable.length===0) {
          const occupied=new Set(stations.map(station=>station.nodeId));
          const construction=stations.flatMap(station=>{
            const distances=shortestDistances(engine.state.map,station.nodeId);
            const limit=station.kind==="base"?engine.state.config.baseDeploymentKm:engine.state.config.outpostDeploymentKm;
            return engine.state.map.nodes.flatMap(target=>{
              if (occupied.has(target.id)||(distances.get(target.id)??Infinity)>limit) return [];
              try {
                const quote=engine.quoteConstruction(team.id,station.id,target.id);
                if (!canAfford(teamStorage(),quote.resourceCost)) return [];
                return [{station,target,campDistance:model.candidateDistances.get(campNodeId)?.get(target.id)??Infinity}];
              } catch { return []; }
            });
          }).sort((left,right)=>left.campDistance-right.campDistance||left.target.id.localeCompare(right.target.id));
          const next=construction[0];
          if (next) { await engine.dispatchConstruction(team.id,next.station.id,next.target.id); outpostsBuilt+=1; }
        }
        nextDecisionMinute+=decisionIntervalRealMinutes*60*options.ticksPerSecond;
      }
      await engine.tick(1); resourceProvider?.tick((engine.state.simMinute-startMinute)/(60*options.ticksPerSecond));
    }
    const solved=engine.state.reports.some(report=>reportContainsCamp(report.structured));
    return {policy,solved,realMinutes:(engine.state.simMinute-startMinute)/(60*options.ticksPerSecond),unitsDispatched:dispatched?1:0,missions:engine.state.missions.length,resourceIncomeScenarioIndex,resourceIncomePerRealMinute,...resourceResult(),banditReportsUsed:0,baitsBuilt:0,finalCampRank:null,finalPlausibleCandidates:null,...trialDiagnostics(new Set(),0,outpostsBuilt)};
  }

  const {candidates,baseDistances,coverageByType}=model;
  const covered=new Set<string>(); const reserved=new Set<string>(); const plans=new Map<string,CoveragePlan>();
  const random=deterministicRandom(`${options.seed}:${trialIndex}:${policy}:decisions`);
  const processedReports=new Set<string>();
  const degree=new Map(engine.state.map.nodes.map(node=>[node.id,0]));
  for (const edge of engine.state.map.edges) { degree.set(edge.a,(degree.get(edge.a)??0)+1); degree.set(edge.b,(degree.get(edge.b)??0)+1); }
  const intelligencePriority=new Map(candidates.map(node=>[node.id,policy==="report-led"?1:1+(degree.get(node.id)??0)**2]));
  let nextDecisionMinute=startMinute;
  let unitsDispatched=0; let banditReportsUsed=0;
  let reportLedPatrolsSent=0;
  let reportLedOutpostsBuilt=0;
  let reportLedReportsAtLastScoutWave=0;
  let reportLedScoutsSent=0;
  const reportLedStrategy={...defaultReportLedStrategy,...options.reportLedStrategy};

  while (engine.state.simMinute<maximumMinute&&!engine.state.reports.some(report=>reportContainsCamp(report.structured))) {
    for (const [missionId,plan] of [...plans]) {
      if (plan.coverageAtMinute>engine.state.simMinute) continue;
      plan.campNodeIds.forEach(id=>{reserved.delete(id);covered.add(id);}); plans.delete(missionId);
    }
    if (policy==="intelligence"||policy==="report-led") banditReportsUsed+=updateIntelligenceFromReports(engine,team.id,model,processedReports,intelligencePriority,policy==="report-led");
    if (engine.state.simMinute>=nextDecisionMinute) {
      if (policy==="report-led") {
        const common={engine,teamId:team.id,policy,candidates,coverageByType,covered,reserved,plans,random,baseDistances,intelligencePriority};
        while (reportLedOutpostsBuilt<reportLedStrategy.maxEvidenceOutposts) {
          if (!await dispatchAction({...common,type:"outpost"})) break;
          reportLedOutpostsBuilt+=1;
        }
        while (reportLedPatrolsSent<reportLedStrategy.evidencePatrols) {
          const dispatched=await dispatchAction({...common,type:"patrol",patrolWaypointLimit:reportLedStrategy.patrolWaypoints});
          if (!dispatched) break;
          unitsDispatched+=1; reportLedPatrolsSent+=1;
        }
        const evidenceReady=banditReportsUsed>=reportLedStrategy.firstScoutClues&&reportLedScoutsSent<reportLedStrategy.maxScouts&&
          (reportLedReportsAtLastScoutWave===0||banditReportsUsed>=reportLedReportsAtLastScoutWave+reportLedStrategy.additionalScoutClues);
        let scoutsInWave=0;
        const waveLimit=Math.min(reportLedStrategy.scoutsPerWave,reportLedStrategy.maxScouts-reportLedScoutsSent);
        while (evidenceReady&&scoutsInWave<waveLimit) {
          if (!await dispatchAction({...common,type:"scout"})) break;
          unitsDispatched+=1; scoutsInWave+=1; reportLedScoutsSent+=1;
        }
        if (scoutsInWave>0) reportLedReportsAtLastScoutWave=banditReportsUsed;
      } else {
        const actionTypes=policy==="coverage"?["scout","outpost"] as const:["scout","patrol","outpost"] as const;
        for (const type of actionTypes) {
          const dispatched=await dispatchAction({engine,teamId:team.id,type,policy,candidates,coverageByType,covered,reserved,plans,random,baseDistances,intelligencePriority:policy==="intelligence"?intelligencePriority:undefined});
          if (dispatched&&type!=="outpost") unitsDispatched+=1;
        }
      }
      nextDecisionMinute+=decisionIntervalRealMinutes*60*options.ticksPerSecond;
    }
    await engine.tick(1); resourceProvider?.tick((engine.state.simMinute-startMinute)/(60*options.ticksPerSecond));
  }
  const solved=engine.state.reports.some(report=>reportContainsCamp(report.structured));
  return {
    policy,solved,
    realMinutes:(engine.state.simMinute-startMinute)/(60*options.ticksPerSecond),
    unitsDispatched,
    missions:engine.state.missions.length,
    resourceIncomeScenarioIndex,resourceIncomePerRealMinute,...resourceResult(),banditReportsUsed,baitsBuilt:engine.state.baits.length,
    ...(policy==="report-led"?{
      finalCampRank:[...intelligencePriority].sort((left,right)=>right[1]-left[1]||left[0].localeCompare(right[0])).findIndex(([candidateId])=>candidateId===campNodeId)+1,
      finalPlausibleCandidates:[...intelligencePriority.values()].filter(score=>score>=Math.max(...intelligencePriority.values())*.75).length,
    }:{finalCampRank:null,finalPlausibleCandidates:null}),
    ...trialDiagnostics(reserved,reportLedScoutsSent,reportLedOutpostsBuilt),
  };
}

function summarize(policy:SimulationPolicy,resourceIncomeScenarioIndex:number|null,results:TrialResult[]):SimulationPolicySummary {
  const selected=results.filter(result=>result.policy===policy&&result.resourceIncomeScenarioIndex===resourceIncomeScenarioIndex);
  const solved=selected.filter(result=>result.solved);
  const durations=solved.map(result=>result.realMinutes);
  const campRanks=selected.flatMap(result=>result.finalCampRank===null?[]:[result.finalCampRank]);
  const plausibleCounts=selected.flatMap(result=>result.finalPlausibleCandidates===null?[]:[result.finalPlausibleCandidates]);
  return {
    policy,solved:solved.length,trials:selected.length,solveRate:solved.length/selected.length,
    medianRealMinutes:percentile(durations,.5),p90RealMinutes:percentile(durations,.9),
    fastestRealMinutes:durations.length?Math.min(...durations):null,
    slowestRealMinutes:durations.length?Math.max(...durations):null,
    averageUnitsDispatched:selected.reduce((sum,result)=>sum+result.unitsDispatched,0)/selected.length,
    averageMissions:selected.reduce((sum,result)=>sum+result.missions,0)/selected.length,
    resourceIncomeScenarioIndex,
    resourceIncomePerRealMinute:selected[0]!.resourceIncomePerRealMinute,
    averageResourcesSpent:averageResources(selected.map(result=>result.resourcesSpent)),
    averageResourcesRemaining:resourceIncomeScenarioIndex===null?null:averageResources(selected.map(result=>result.resourcesRemaining!)),
    averageBanditReportsUsed:selected.reduce((sum,result)=>sum+result.banditReportsUsed,0)/selected.length,
    averageBaitsBuilt:selected.reduce((sum,result)=>sum+result.baitsBuilt,0)/selected.length,
    averageFinalCampRank:campRanks.length?campRanks.reduce((sum,value)=>sum+value,0)/campRanks.length:null,
    averageFinalPlausibleCandidates:plausibleCounts.length?plausibleCounts.reduce((sum,value)=>sum+value,0)/plausibleCounts.length:null,
  };
}

export async function simulatePlayers(options:SimulationOptions):Promise<PlayerSimulationResult> {
  if (options.trials<1||options.trials>30) throw new Error("Simulation trials must be between 1 and 30");
  if (options.maxRealMinutes<10||options.maxRealMinutes>240) throw new Error("Simulation duration must be between 10 and 240 minutes");
  if (options.ticksPerSecond<.25||options.ticksPerSecond>50) throw new Error("TPS must be between 0.25 and 50");
  if (options.resourceIncomeScenarios.length<1||options.resourceIncomeScenarios.length>6||options.resourceIncomeScenarios.some(scenario=>resourceKinds.some(kind=>!Number.isFinite(scenario[kind])||scenario[kind]<0||scenario[kind]>10_000))) throw new Error("Resource income scenarios are invalid");
  if (options.resourceDepositSchedules) {
    if (options.resourceDepositSchedules.length!==options.resourceIncomeScenarios.length||options.resourceDepositSchedules.some(schedules=>schedules.length!==options.trials)) throw new Error("Resource deposit schedules must match scenarios and trials");
    for (const schedules of options.resourceDepositSchedules) for (const schedule of schedules) {
      let previous=-Infinity;
      for (const deposit of schedule) {
        if (!Number.isFinite(deposit.realMinute)||deposit.realMinute<0||deposit.realMinute>options.maxRealMinutes||deposit.realMinute<previous||resourceKinds.some(kind=>!Number.isSafeInteger(deposit.resources[kind])||deposit.resources[kind]<0)) throw new Error("Resource deposit schedule is invalid");
        previous=deposit.realMinute;
      }
    }
  }
  if (options.startingResources&&resourceKinds.some(kind=>!Number.isSafeInteger(options.startingResources![kind])||options.startingResources![kind]<0)) throw new Error("Starting resources are invalid");
  const reportLedStrategy={...defaultReportLedStrategy,...options.reportLedStrategy};
  if (Object.values(reportLedStrategy).some(value=>!Number.isSafeInteger(value))||
      reportLedStrategy.evidencePatrols<0||reportLedStrategy.maxEvidenceOutposts<0||
      reportLedStrategy.patrolWaypoints<1||reportLedStrategy.firstScoutClues<1||reportLedStrategy.additionalScoutClues<1||
      reportLedStrategy.scoutsPerWave<1||reportLedStrategy.maxScouts<1||reportLedStrategy.scoutsPerWave>reportLedStrategy.maxScouts) throw new Error("Report-led strategy options are invalid");
  const defaultPolicies:SimulationPolicy[]=["oracle","random","coverage","intelligence","report-led"];
  const policies=options.policies??defaultPolicies;
  if (policies.length<1||new Set(policies).size!==policies.length||policies.some(policy=>!["oracle","random","coverage","intelligence","report-led"].includes(policy))) throw new Error("Simulation policies are invalid");
  const candidates=campCandidates(options.map,options.config);
  if (candidates.length===0) throw new Error("Simulation needs at least one camp candidate");
  const baseDistances=shortestDistances(options.map,options.map.defaultBaseNodeId);
  const candidateDistances=new Map(candidates.map(candidate=>[candidate.id,shortestDistances(options.map,candidate.id)]));
  const model:SimulationModel={candidates,baseDistances,candidateDistances,minimumX:Math.min(...options.map.nodes.map(node=>node.x)),minimumY:Math.min(...options.map.nodes.map(node=>node.y)),coverageByType:{
    scout:new Map(candidates.map(target=>[target.id,plannedCoverage(options.map,candidates,target.id,options.config.scoutSiteCampSearchKm)])),
    patrol:new Map(candidates.map(target=>[target.id,plannedCoverage(options.map,candidates,target.id,options.config.patrolCampSearchKm)])),
    outpost:new Map(options.map.nodes.map(target=>[target.id,plannedCoverage(options.map,candidates,target.id,options.config.outpostCampSearchKm)])),
  }};
  const campRandom=deterministicRandom(`${options.seed}:camps`);
  const camps=Array.from({length:options.trials},()=>candidates[Math.floor(campRandom()*candidates.length)]!.id);
  const results:TrialResult[]=[];
  const resourceScenarios:Array<number|null>=[...options.resourceIncomeScenarios.keys(),...(options.includeUnlimitedResources===false?[]:[null])];
  for (const resourceScenario of resourceScenarios) {
    for (let trial=0;trial<options.trials;trial+=1) {
      for (const policy of policies) results.push(await runTrial(options,model,policy,camps[trial]!,trial,resourceScenario));
      await new Promise<void>(resolve=>setImmediate(resolve));
    }
  }
  const trialDetails=results.map(result=>({
    policy:result.policy,resourceIncomeScenarioIndex:result.resourceIncomeScenarioIndex,campNodeId:result.campNodeId,
    solved:result.solved,realMinutes:result.realMinutes,missions:result.missions,activeMissions:result.activeMissions,
    reportLedScoutsSent:result.reportLedScoutsSent,reportLedOutpostsBuilt:result.reportLedOutpostsBuilt,
    finalCampRank:result.finalCampRank,campReserved:result.campReserved,campReachable:result.campReachable,
  }));
  return {
    campCandidates:candidates.length,trials:options.trials,maxRealMinutes:options.maxRealMinutes,resourceIncomeScenarios:options.resourceIncomeScenarios,unlimitedResourcesRun:options.includeUnlimitedResources!==false,
    summaries:resourceScenarios.flatMap(index=>policies.map(policy=>summarize(policy,index,results))),
    ...(options.includeTrialDetails?{trialDetails}:{}),
  };
}
