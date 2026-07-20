import { createHash } from "node:crypto";
import { MatchEngine } from "./engine.js";
import { mapGridLayout, shortestDistances, shortestRoute, straightLineKm } from "./graph.js";
import { allocateResourceCost, emptyResourceStorage, resourceKinds } from "./resources.js";
import type { GameConfig, ResourceCost, ResourceStorage, RoadMap, TeamConfig } from "./types.js";

export type SimulationPolicy="oracle"|"random"|"coverage"|"intelligence"|"report-led";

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
}

interface CoveragePlan {
  coverageAtMinute:number;
  campNodeIds:Set<string>;
}

interface SimulationModel {
  candidates:ReturnType<typeof campCandidates>;
  coverageByType:{scout:Map<string,Set<string>>;patrol:Map<string,Set<string>>;outpost:Map<string,Set<string>>};
  baseDistances:Map<string,number>;
  firstHopToCandidate:Map<string,Map<string,{x:number;y:number}>>;
  minimumX:number;
  minimumY:number;
}

const decisionIntervalRealMinutes=.25;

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
    tick() {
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
    const one=report.structured.observation as {kind?:string;nodeId?:string;direction?:string;travelCondition?:"fresh"|"weary"}|undefined;
    const many=report.structured.observations as Array<{kind?:string;nodeId?:string;direction?:string;travelCondition?:"fresh"|"weary"}>|undefined;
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
        const firstHop=model.firstHopToCandidate.get(node.id)?.get(candidate.id);
        const hopDistance=firstHop?Math.hypot(firstHop.x,firstHop.y):0;
        const routeAlignment=!direction||!firstHop||hopDistance<1e-9?1:(firstHop.x*direction.x+firstHop.y*direction.y)/(hopDistance*Math.hypot(direction.x,direction.y));
        const axisLikelihood=combineEvidence
          ? observation.travelCondition==="weary"?(routeAlignment+1)/2:(1-routeAlignment)/2
          : observation.travelCondition==="weary"?(alignment+1)/2:observation.travelCondition==="fresh"?(1-alignment)/2:Math.abs(alignment);
        const evidence=combineEvidence ? axisLikelihood**4 : (.5+.5*rangeLikelihood)*(.2+.8*axisLikelihood**2);
        priority.set(candidate.id,combineEvidence
          ? (priority.get(candidate.id)??1)+evidence
          : (priority.get(candidate.id)??1)+12*evidence);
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
    return {target,useful,score:input.policy==="intelligence"||input.policy==="report-led"?intelligenceScore*(1+coverageScore):coverageScore};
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
}) {
  const common={policy:input.policy,candidates:input.candidates,covered:input.covered,reserved:input.reserved,random:input.random,intelligencePriority:input.intelligencePriority};
  const originStationId=`base-${input.teamId}`;
  const durationByTarget=(type:"scout"|"patrol",fixedMinutes=0)=>new Map(input.candidates.map(target=>[
    target.id,
    ((input.baseDistances.get(target.id)??Infinity)*2/input.engine.state.config.speedKmPerHour[type]*60)+fixedMinutes,
  ]));
  if (input.type==="scout") {
    const stayMinutes=input.policy==="intelligence"?input.engine.state.config.scoutMaxStayMinutes:1;
    const choice=chooseTarget({...common,coverageByTarget:input.coverageByType.scout,durationByTarget:durationByTarget("scout",stayMinutes),affordableTarget:target=>canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quoteScout(input.teamId,originStationId,target.id,stayMinutes).resourceCost)});
    if (!choice) return false;
    const mission=await input.engine.dispatchScout(input.teamId,originStationId,choice.target.id,stayMinutes);
    choice.useful.forEach(id=>input.reserved.add(id));
    input.plans.set(mission.id,{coverageAtMinute:mission.endsAtMinute,campNodeIds:new Set(choice.useful)});
    return true;
  }
  if (input.type==="patrol") {
    const waypointIds:string[]=[]; const coveredByMission=new Set<string>();
    for (let index=0;index<input.engine.state.config.patrolMaxWaypoints;index+=1) {
      const localReserved=new Set([...input.reserved,...coveredByMission]);
      const choice=chooseTarget({...common,reserved:localReserved,coverageByTarget:input.coverageByType.patrol,durationByTarget:durationByTarget("patrol"),affordableTarget:target=>canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quotePatrol(input.teamId,originStationId,[...waypointIds,target.id]).resourceCost)});
      if (!choice) break;
      const tentative=[...waypointIds,choice.target.id];
      if (!canAfford(input.engine.resourceStorageForTeam(input.teamId),input.engine.quotePatrol(input.teamId,originStationId,tentative).resourceCost)) break;
      waypointIds.push(choice.target.id); choice.useful.forEach(id=>coveredByMission.add(id));
    }
    if (waypointIds.length===0) return false;
    const mission=await input.engine.dispatchPatrol(input.teamId,originStationId,waypointIds);
    coveredByMission.forEach(id=>input.reserved.add(id));
    input.plans.set(mission.id,{coverageAtMinute:mission.endsAtMinute,campNodeIds:coveredByMission});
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
  const accrual=resourceIncomePerRealMinute?createResourceAccrual(teamStorage,resourceIncomePerRealMinute,options.ticksPerSecond):undefined;
  await engine.start();

  const startMinute=engine.state.simMinute;
  const maximumMinute=startMinute+options.maxRealMinutes*60*options.ticksPerSecond;
  const resourceResult=()=>{
    const remaining=structuredClone(teamStorage());
    const available=unlimitedResources?startingResources:Object.fromEntries(resourceKinds.map(kind=>[kind,startingResources[kind]+accrual!.credited[kind]])) as ResourceStorage;
    return {resourcesSpent:resourceDifference(available,remaining),resourcesRemaining:unlimitedResources?null:remaining};
  };
  if (policy==="oracle") {
    let dispatched=false; let nextDecisionMinute=startMinute;
    while (engine.state.simMinute<maximumMinute&&!engine.state.reports.some(report=>reportContainsCamp(report.structured))) {
      if (!dispatched&&engine.state.simMinute>=nextDecisionMinute) {
        const quote=engine.quoteScout(team.id,`base-${team.id}`,campNodeId,1);
        if (canAfford(teamStorage(),quote.resourceCost)) { await engine.dispatchScout(team.id,`base-${team.id}`,campNodeId,1); dispatched=true; }
        nextDecisionMinute+=decisionIntervalRealMinutes*60*options.ticksPerSecond;
      }
      await engine.tick(1); accrual?.tick();
    }
    const solved=engine.state.reports.some(report=>reportContainsCamp(report.structured));
    return {policy,solved,realMinutes:(engine.state.simMinute-startMinute)/(60*options.ticksPerSecond),unitsDispatched:dispatched?1:0,missions:engine.state.missions.length,resourceIncomeScenarioIndex,resourceIncomePerRealMinute,...resourceResult(),banditReportsUsed:0,baitsBuilt:0,finalCampRank:null,finalPlausibleCandidates:null};
  }

  const {candidates,baseDistances,coverageByType}=model;
  const covered=new Set<string>(); const reserved=new Set<string>(); const plans=new Map<string,CoveragePlan>();
  const random=deterministicRandom(`${options.seed}:${trialIndex}:${policy}:decisions`);
  const processedReports=new Set<string>();
  const degree=new Map(engine.state.map.nodes.map(node=>[node.id,0]));
  for (const edge of engine.state.map.edges) { degree.set(edge.a,(degree.get(edge.a)??0)+1); degree.set(edge.b,(degree.get(edge.b)??0)+1); }
  const intelligencePriority=new Map(engine.state.map.nodes.map(node=>[node.id,policy==="report-led"?1:1+(degree.get(node.id)??0)**2]));
  let nextDecisionMinute=startMinute;
  let unitsDispatched=0; let banditReportsUsed=0;
  let reportLedPatrolsSent=0;
  let reportLedReportsAtLastScoutWave=0;
  let reportLedScoutsSent=0;

  while (engine.state.simMinute<maximumMinute&&!engine.state.reports.some(report=>reportContainsCamp(report.structured))) {
    for (const [missionId,plan] of [...plans]) {
      if (plan.coverageAtMinute>engine.state.simMinute) continue;
      plan.campNodeIds.forEach(id=>{reserved.delete(id);covered.add(id);}); plans.delete(missionId);
    }
    if (policy==="intelligence"||policy==="report-led") banditReportsUsed+=updateIntelligenceFromReports(engine,team.id,model,processedReports,intelligencePriority,policy==="report-led");
    if (engine.state.simMinute>=nextDecisionMinute) {
      if (policy==="report-led") {
        const common={engine,teamId:team.id,policy,candidates,coverageByType,covered,reserved,plans,random,baseDistances,intelligencePriority};
        for (let attempt=0;attempt<candidates.length;attempt+=1) {
          if (!await dispatchAction({...common,type:"outpost"})) break;
        }
        while (reportLedPatrolsSent<2&&banditReportsUsed<3) {
          const dispatched=await dispatchAction({...common,type:"patrol"});
          if (!dispatched) break;
          unitsDispatched+=1; reportLedPatrolsSent+=1;
        }
        const evidenceReady=banditReportsUsed>=8&&reportLedScoutsSent<8&&
          (reportLedReportsAtLastScoutWave===0||banditReportsUsed>=reportLedReportsAtLastScoutWave+5);
        let scoutsInWave=0;
        const waveLimit=Math.min(2,8-reportLedScoutsSent);
        while (evidenceReady&&scoutsInWave<waveLimit) {
          if (!await dispatchAction({...common,type:"scout"})) break;
          unitsDispatched+=1; scoutsInWave+=1; reportLedScoutsSent+=1;
        }
        if (scoutsInWave>0) reportLedReportsAtLastScoutWave=banditReportsUsed;
      } else {
        for (const type of ["scout","patrol","outpost"] as const) {
          const dispatched=await dispatchAction({engine,teamId:team.id,type,policy,candidates,coverageByType,covered,reserved,plans,random,baseDistances,intelligencePriority:policy==="intelligence"?intelligencePriority:undefined});
          if (dispatched&&type!=="outpost") unitsDispatched+=1;
        }
      }
      nextDecisionMinute+=decisionIntervalRealMinutes*60*options.ticksPerSecond;
    }
    await engine.tick(1); accrual?.tick();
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
  if (options.startingResources&&resourceKinds.some(kind=>!Number.isSafeInteger(options.startingResources![kind])||options.startingResources![kind]<0)) throw new Error("Starting resources are invalid");
  const defaultPolicies:SimulationPolicy[]=["oracle","random","coverage","intelligence"];
  const policies=options.policies??defaultPolicies;
  if (policies.length<1||new Set(policies).size!==policies.length||policies.some(policy=>!["oracle","random","coverage","intelligence","report-led"].includes(policy))) throw new Error("Simulation policies are invalid");
  const candidates=campCandidates(options.map,options.config);
  if (candidates.length===0) throw new Error("Simulation needs at least one camp candidate");
  const baseDistances=shortestDistances(options.map,options.map.defaultBaseNodeId);
  const firstHopToCandidate=new Map(options.map.nodes.map(origin=>[origin.id,new Map(candidates.map(candidate=>{
    const route=shortestRoute(options.map,origin.id,candidate.id);
    const next=options.map.nodes.find(node=>node.id===route.nodeIds[1]);
    return [candidate.id,next?{x:next.x-origin.x,y:next.y-origin.y}:{x:0,y:0}];
  }))]));
  const model:SimulationModel={candidates,baseDistances,firstHopToCandidate,minimumX:Math.min(...options.map.nodes.map(node=>node.x)),minimumY:Math.min(...options.map.nodes.map(node=>node.y)),coverageByType:{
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
  return {
    campCandidates:candidates.length,trials:options.trials,maxRealMinutes:options.maxRealMinutes,resourceIncomeScenarios:options.resourceIncomeScenarios,unlimitedResourcesRun:options.includeUnlimitedResources!==false,
    summaries:resourceScenarios.flatMap(index=>policies.map(policy=>summarize(policy,index,results))),
  };
}
