import { createHash } from "node:crypto";
import { MatchEngine } from "./engine.js";
import { mapGridLayout, shortestDistances, straightLineKm } from "./graph.js";
import type { GameConfig, Mission, RoadMap, TeamConfig, Unit, UnitType } from "./types.js";

export type SimulationPolicy="oracle"|"random"|"coverage"|"intelligence";

export interface SimulationOptions {
  map:RoadMap;
  config:GameConfig;
  team:TeamConfig;
  ticksPerSecond:number;
  trials:number;
  maxRealMinutes:number;
  coinIncomeRates:number[];
  seed:string;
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
  averageUnitsBought:number;
  averageMissions:number;
  coinIncomePerRealMinute:number|null;
  averageCoinsSpent:number;
  averageCoinsRemaining:number|null;
  averageBanditReportsUsed:number;
  averageBaitsBuilt:number;
}

export interface PlayerSimulationResult {
  campCandidates:number;
  trials:number;
  maxRealMinutes:number;
  purchaseIntervalRealMinutes:number;
  coinIncomeRates:number[];
  unlimitedMoneyRun:true;
  summaries:SimulationPolicySummary[];
}

interface TrialResult {
  policy:SimulationPolicy;
  solved:boolean;
  realMinutes:number;
  unitsBought:number;
  missions:number;
  coinIncomePerRealMinute:number|null;
  coinsSpent:number;
  coinsRemaining:number|null;
  banditReportsUsed:number;
  baitsBuilt:number;
}

interface CoveragePlan {
  coverageAtMinute:number;
  campNodeIds:Set<string>;
}

interface SimulationModel {
  candidates:ReturnType<typeof campCandidates>;
  coverageByType:Record<UnitType,Map<string,Set<string>>>;
  baseDistances:Map<string,number>;
  minimumX:number;
  minimumY:number;
}

const purchaseIntervalRealMinutes=10;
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

function updateIntelligenceFromReports(engine:MatchEngine,teamId:string,model:SimulationModel,processed:Set<string>,priority:Map<string,number>):number {
  let banditReports=0;
  for (const report of engine.state.reports.filter(candidate=>candidate.teamId===teamId&&!processed.has(candidate.id))) {
    processed.add(report.id);
    const one=report.structured.observation as {kind?:string;nodeId?:string;direction?:string}|undefined;
    const many=report.structured.observations as Array<{kind?:string;nodeId?:string;direction?:string}>|undefined;
    for (const observation of one?[one]:(many??[])) {
      if (observation.kind!=="bandit"||typeof observation.nodeId!=="string") continue;
      const node=engine.state.map.nodes.find(candidate=>candidate.id===observation.nodeId); if (!node) continue;
      banditReports+=1;
      const grid=mapGridLayout(engine.state.map);
      const approximate={
        x:grid.minX+(Math.floor((node.x-grid.minX)/grid.cellSize)+.5)*grid.cellSize,
        y:grid.minY+(Math.floor((node.y-grid.minY)/grid.cellSize)+.5)*grid.cellSize,
      };
      const direction=typeof observation.direction==="string"?directionVectors[observation.direction]:undefined;
      const maximumDistance=engine.state.config.banditDestinationMaxKm*1.25;
      for (const candidate of model.candidates) {
        const dx=candidate.x-approximate.x; const dy=candidate.y-approximate.y;
        const distance=Math.hypot(dx,dy);
        const rangeLikelihood=Math.max(0,1-distance/Math.max(1,maximumDistance));
        const axisLikelihood=!direction||distance<1e-9?1:Math.abs((dx*direction.x+dy*direction.y)/(distance*Math.hypot(direction.x,direction.y)));
        const evidence=rangeLikelihood*(.25+.75*axisLikelihood**2);
        priority.set(candidate.id,(priority.get(candidate.id)??1)+12*evidence);
      }
    }
  }
  return banditReports;
}

function availableUnits(engine:MatchEngine,type:UnitType) {
  return engine.state.units.filter(unit=>unit.type===type&&unit.status==="available");
}

function chooseTarget(input:{
  policy:Exclude<SimulationPolicy,"oracle">;
  candidates:ReturnType<typeof campCandidates>;
  coverageByTarget:Map<string,Set<string>>;
  covered:Set<string>;
  reserved:Set<string>;
  random:()=>number;
  durationByTarget?:Map<string,number>;
  travelCostByTarget?:Map<string,number>;
  availableCoins?:number;
  intelligencePriority?:Map<string,number>|undefined;
}) {
  const choices=input.candidates.map(target=>{
    const coverage=input.coverageByTarget.get(target.id)??new Set<string>();
    const useful=[...coverage].filter(id=>!input.covered.has(id)&&!input.reserved.has(id));
    const duration=input.durationByTarget?.get(target.id)??1;
    const travelCost=input.travelCostByTarget?.get(target.id)??0;
    const coverageScore=useful.length/Math.max(1,duration);
    const intelligenceScore=input.intelligencePriority?.get(target.id)??1;
    return {target,useful,score:input.policy==="intelligence"?intelligenceScore*(1+coverageScore):coverageScore,travelCost};
  }).filter(choice=>choice.useful.length>0&&choice.travelCost<=(input.availableCoins??Infinity)+1e-9);
  if (choices.length===0) return undefined;
  if (input.policy==="random") return choices[Math.floor(input.random()*choices.length)]!;
  return choices.sort((a,b)=>b.score-a.score||b.useful.length-a.useful.length||a.target.id.localeCompare(b.target.id))[0]!;
}

async function dispatchUnit(input:{
  engine:MatchEngine;
  unit:Unit;
  policy:Exclude<SimulationPolicy,"oracle">;
  candidates:ReturnType<typeof campCandidates>;
  coverageByType:Record<UnitType,Map<string,Set<string>>>;
  covered:Set<string>;
  reserved:Set<string>;
  plans:Map<string,CoveragePlan>;
  random:()=>number;
  baseDistances:Map<string,number>;
  availableCoins:number;
  intelligencePriority?:Map<string,number>|undefined;
}) {
  const common={policy:input.policy,candidates:input.candidates,covered:input.covered,reserved:input.reserved,random:input.random,intelligencePriority:input.intelligencePriority};
  const durationByTarget=(type:UnitType,fixedMinutes=0)=>new Map(input.candidates.map(target=>[
    target.id,
    ((input.baseDistances.get(target.id)??Infinity)*2/input.engine.state.config.speedKmPerHour[type]*60)+fixedMinutes,
  ]));
  const travelCostByTarget=(rate:number)=>new Map(input.candidates.map(target=>[
    target.id,Math.ceil((input.baseDistances.get(target.id)??Infinity)*2*rate),
  ]));
  if (input.unit.type==="scout") {
    const tier=input.engine.state.config.scoutTiers[input.unit.tierId]!;
    const rate=tier.travelCostPerKm;
    const stayMinutes=input.policy==="intelligence"?(tier.maxStayMinutes??0):1;
    const choice=chooseTarget({...common,coverageByTarget:input.coverageByType.scout,durationByTarget:durationByTarget("scout",stayMinutes),travelCostByTarget:travelCostByTarget(rate),availableCoins:input.availableCoins});
    if (!choice) return false;
    const mission=await input.engine.dispatchScout(input.unit.teamId,input.unit.id,choice.target.id,stayMinutes);
    choice.useful.forEach(id=>input.reserved.add(id));
    input.plans.set(mission.id,{coverageAtMinute:mission.endsAtMinute,campNodeIds:new Set(choice.useful)});
    return mission.travelCost;
  }
  if (input.unit.type==="patrol") {
    const rate=input.engine.state.config.patrolTiers[input.unit.tierId]!.travelCostPerKm;
    const waypointIds:string[]=[]; const coveredByMission=new Set<string>();
    for (let index=0;index<3;index+=1) {
      const localReserved=new Set([...input.reserved,...coveredByMission]);
      const choice=chooseTarget({...common,reserved:localReserved,coverageByTarget:input.coverageByType.patrol,durationByTarget:durationByTarget("patrol"),travelCostByTarget:travelCostByTarget(rate),availableCoins:input.availableCoins});
      if (!choice) break;
      const tentative=[...waypointIds,choice.target.id];
      if (input.engine.quotePatrol(input.unit.teamId,input.unit.id,tentative).travelCost>input.availableCoins+1e-9) break;
      waypointIds.push(choice.target.id); choice.useful.forEach(id=>coveredByMission.add(id));
    }
    if (waypointIds.length===0) return false;
    const mission=await input.engine.dispatchPatrol(input.unit.teamId,input.unit.id,waypointIds);
    coveredByMission.forEach(id=>input.reserved.add(id));
    input.plans.set(mission.id,{coverageAtMinute:mission.endsAtMinute,campNodeIds:coveredByMission});
    return mission.travelCost;
  }
  const reachable=new Map([...input.coverageByType.builder].filter(([nodeId])=>(input.baseDistances.get(nodeId)??Infinity)<=input.engine.state.config.baseDeploymentKm));
  const constructionTargets=input.engine.state.map.nodes.filter(node=>reachable.has(node.id));
  const constructionDuration=new Map(constructionTargets.map(target=>[target.id,((input.baseDistances.get(target.id)??Infinity)*2/input.engine.state.config.speedKmPerHour.builder*60)+input.engine.state.config.constructionMinutes]));
  const constructionCost=new Map(constructionTargets.map(target=>[target.id,Math.ceil((input.baseDistances.get(target.id)??Infinity)*2*input.engine.state.config.builderTravelCostPerKm)]));
  if (input.policy==="intelligence") {
    const baitInProgress=input.engine.state.missions.some(mission=>mission.teamId===input.unit.teamId&&mission.type==="bait"&&mission.status==="active");
    const activeBait=input.engine.state.baits.some(bait=>bait.teamId===input.unit.teamId&&bait.status==="active");
    const baitTarget=input.engine.state.stations.filter(station=>station.teamId===input.unit.teamId&&station.kind==="outpost").find(station=>{
      try { return input.engine.quoteBait(input.unit.teamId,input.unit.id,station.nodeId).travelCost<=input.availableCoins+1e-9; } catch { return false; }
    });
    if (!baitInProgress&&!activeBait&&baitTarget) {
      const mission=await input.engine.dispatchBait(input.unit.teamId,input.unit.id,baitTarget.nodeId);
      const build=mission.segments.find(segment=>segment.mode==="build")!;
      input.plans.set(mission.id,{coverageAtMinute:build.endMinute,campNodeIds:new Set()});
      return mission.travelCost;
    }
    const occupied=new Set([
      ...input.engine.state.stations.filter(station=>station.teamId===input.unit.teamId).map(station=>station.nodeId),
      ...input.engine.state.missions.filter(mission=>mission.teamId===input.unit.teamId&&mission.type==="construction"&&mission.status==="active").flatMap(mission=>mission.segments.filter(segment=>segment.mode==="build").map(segment=>segment.toNodeId)),
    ]);
    const target=constructionTargets.filter(candidate=>!occupied.has(candidate.id)&&(constructionCost.get(candidate.id)??Infinity)<=input.availableCoins+1e-9).sort((a,b)=>{
      const score=(nodeId:string)=>(input.intelligencePriority?.get(nodeId)??1)/Math.max(1,constructionDuration.get(nodeId)??Infinity);
      return score(b.id)-score(a.id)||a.id.localeCompare(b.id);
    })[0];
    if (!target) return false;
    const mission=await input.engine.dispatchConstruction(input.unit.teamId,input.unit.id,target.id);
    const build=mission.segments.find(segment=>segment.mode==="build")!;
    const campNodeIds=new Set(reachable.get(target.id)??[]);
    campNodeIds.forEach(id=>input.reserved.add(id));
    input.plans.set(mission.id,{coverageAtMinute:build.endMinute,campNodeIds});
    return mission.travelCost;
  }
  const choice=chooseTarget({...common,candidates:constructionTargets,coverageByTarget:reachable,durationByTarget:constructionDuration,travelCostByTarget:constructionCost,availableCoins:input.availableCoins});
  if (!choice) return false;
  const mission=await input.engine.dispatchConstruction(input.unit.teamId,input.unit.id,choice.target.id);
  const build=mission.segments.find(segment=>segment.mode==="build")!;
  choice.useful.forEach(id=>input.reserved.add(id));
  input.plans.set(mission.id,{coverageAtMinute:build.endMinute,campNodeIds:new Set(choice.useful)});
  return mission.travelCost;
}

async function runTrial(options:SimulationOptions,model:SimulationModel,policy:SimulationPolicy,campNodeId:string,trialIndex:number,coinIncomePerRealMinute:number|null):Promise<TrialResult> {
  const config=structuredClone(options.config);
  config.banditCount=policy==="intelligence"?config.banditCount:0;
  config.recruitmentMinutes={scout:0,patrol:0,builder:0};
  const team={...structuredClone(options.team),id:"sim"};
  const engine=await MatchEngine.create({
    id:`simulation-${policy}-${trialIndex}`,
    seed:`${options.seed}:${trialIndex}:world`,
    map:options.map,
    config,
    teams:[team],
    campNodeId,
  },async()=>undefined);
  await engine.start();

  const startMinute=engine.state.simMinute;
  const maximumMinute=startMinute+options.maxRealMinutes*60*options.ticksPerSecond;
  const unlimitedMoney=coinIncomePerRealMinute===null;
  const incomePerSimMinute=unlimitedMoney?0:coinIncomePerRealMinute/(60*options.ticksPerSecond);
  let coins=unlimitedMoney?Infinity:0; let coinsSpent=0;
  if (policy==="oracle") {
    const scout=availableUnits(engine,"scout")[0]!;
    let dispatched=false; let nextDecisionMinute=startMinute;
    while (engine.state.simMinute<maximumMinute&&!engine.state.reports.some(report=>reportContainsCamp(report.structured))) {
      if (!dispatched&&engine.state.simMinute>=nextDecisionMinute) {
        const quote=engine.quoteScout(team.id,scout.id,campNodeId,1);
        if (quote.travelCost<=coins+1e-9) {
          const mission=await engine.dispatchScout(team.id,scout.id,campNodeId,1);
          coins=Math.max(0,coins-mission.travelCost); coinsSpent+=mission.travelCost; dispatched=true;
        }
        nextDecisionMinute+=decisionIntervalRealMinutes*60*options.ticksPerSecond;
      }
      await engine.tick(1); coins+=incomePerSimMinute;
    }
    const solved=engine.state.reports.some(report=>reportContainsCamp(report.structured));
    return {policy,solved,realMinutes:(engine.state.simMinute-startMinute)/(60*options.ticksPerSecond),unitsBought:0,missions:engine.state.missions.length,coinIncomePerRealMinute,coinsSpent,coinsRemaining:unlimitedMoney?null:coins,banditReportsUsed:0,baitsBuilt:0};
  }

  const {candidates,baseDistances,coverageByType}=model;
  const covered=new Set<string>(); const reserved=new Set<string>(); const plans=new Map<string,CoveragePlan>();
  const random=deterministicRandom(`${options.seed}:${trialIndex}:${policy}:decisions`);
  const processedReports=new Set<string>();
  const degree=new Map(engine.state.map.nodes.map(node=>[node.id,0]));
  for (const edge of engine.state.map.edges) { degree.set(edge.a,(degree.get(edge.a)??0)+1); degree.set(edge.b,(degree.get(edge.b)??0)+1); }
  const intelligencePriority=new Map(engine.state.map.nodes.map(node=>[node.id,1+(degree.get(node.id)??0)**2]));
  let nextPurchase=startMinute+purchaseIntervalRealMinutes*60*options.ticksPerSecond;
  let nextDecisionMinute=startMinute;
  let unitsBought=0; let banditReportsUsed=0;

  while (engine.state.simMinute<maximumMinute&&!engine.state.reports.some(report=>reportContainsCamp(report.structured))) {
    for (const [missionId,plan] of [...plans]) {
      if (plan.coverageAtMinute>engine.state.simMinute) continue;
      plan.campNodeIds.forEach(id=>{reserved.delete(id);covered.add(id);}); plans.delete(missionId);
    }
    if (policy==="intelligence") banditReportsUsed+=updateIntelligenceFromReports(engine,team.id,model,processedReports,intelligencePriority);
    while (engine.state.simMinute>=nextPurchase) {
      const intelligenceBuilders=engine.state.units.filter(unit=>unit.teamId===team.id&&unit.type==="builder").length;
      const recruitedType:UnitType=policy==="intelligence"&&intelligenceBuilders<4?"builder":"scout";
      const scoutTier=Object.values(engine.state.config.scoutTiers).sort((a,b)=>(b.maxStayMinutes??0)-(a.maxStayMinutes??0))[0]?.id??"basic";
      await engine.recruit(team.id,recruitedType,recruitedType==="scout"&&policy==="intelligence"?scoutTier:recruitedType==="scout"?"basic":"standard"); unitsBought+=1;
      nextPurchase+=purchaseIntervalRealMinutes*60*options.ticksPerSecond;
    }
    if (engine.state.simMinute>=nextDecisionMinute) {
      for (const type of ["scout","patrol","builder"] as const) {
        for (const unit of availableUnits(engine,type)) {
          const spent=await dispatchUnit({engine,unit,policy,candidates,coverageByType,covered,reserved,plans,random,baseDistances,availableCoins:coins,intelligencePriority:policy==="intelligence"?intelligencePriority:undefined});
          if (typeof spent==="number"&&spent>0) { coins=Math.max(0,coins-spent); coinsSpent+=spent; }
        }
      }
      nextDecisionMinute+=decisionIntervalRealMinutes*60*options.ticksPerSecond;
    }
    await engine.tick(1); coins+=incomePerSimMinute;
  }
  const solved=engine.state.reports.some(report=>reportContainsCamp(report.structured));
  return {
    policy,solved,
    realMinutes:(engine.state.simMinute-startMinute)/(60*options.ticksPerSecond),
    unitsBought,
    missions:engine.state.missions.length,
    coinIncomePerRealMinute,coinsSpent,coinsRemaining:unlimitedMoney?null:coins,banditReportsUsed,baitsBuilt:engine.state.baits.length,
  };
}

function summarize(policy:SimulationPolicy,coinIncomePerRealMinute:number|null,results:TrialResult[]):SimulationPolicySummary {
  const selected=results.filter(result=>result.policy===policy&&result.coinIncomePerRealMinute===coinIncomePerRealMinute);
  const solved=selected.filter(result=>result.solved);
  const durations=solved.map(result=>result.realMinutes);
  return {
    policy,solved:solved.length,trials:selected.length,solveRate:solved.length/selected.length,
    medianRealMinutes:percentile(durations,.5),p90RealMinutes:percentile(durations,.9),
    fastestRealMinutes:durations.length?Math.min(...durations):null,
    slowestRealMinutes:durations.length?Math.max(...durations):null,
    averageUnitsBought:selected.reduce((sum,result)=>sum+result.unitsBought,0)/selected.length,
    averageMissions:selected.reduce((sum,result)=>sum+result.missions,0)/selected.length,
    coinIncomePerRealMinute,
    averageCoinsSpent:selected.reduce((sum,result)=>sum+result.coinsSpent,0)/selected.length,
    averageCoinsRemaining:coinIncomePerRealMinute===null?null:selected.reduce((sum,result)=>sum+(result.coinsRemaining??0),0)/selected.length,
    averageBanditReportsUsed:selected.reduce((sum,result)=>sum+result.banditReportsUsed,0)/selected.length,
    averageBaitsBuilt:selected.reduce((sum,result)=>sum+result.baitsBuilt,0)/selected.length,
  };
}

export async function simulatePlayers(options:SimulationOptions):Promise<PlayerSimulationResult> {
  if (options.trials<1||options.trials>30) throw new Error("Simulation trials must be between 1 and 30");
  if (options.maxRealMinutes<10||options.maxRealMinutes>240) throw new Error("Simulation duration must be between 10 and 240 minutes");
  if (options.ticksPerSecond<.25||options.ticksPerSecond>50) throw new Error("TPS must be between 0.25 and 50");
  if (options.coinIncomeRates.length<1||options.coinIncomeRates.length>6||options.coinIncomeRates.some(rate=>!Number.isFinite(rate)||rate<0||rate>10_000)) throw new Error("Coin income rates are invalid");
  const candidates=campCandidates(options.map,options.config);
  if (candidates.length===0) throw new Error("Simulation needs at least one camp candidate");
  const baseDistances=shortestDistances(options.map,options.map.defaultBaseNodeId);
  const model:SimulationModel={candidates,baseDistances,minimumX:Math.min(...options.map.nodes.map(node=>node.x)),minimumY:Math.min(...options.map.nodes.map(node=>node.y)),coverageByType:{
    scout:new Map(candidates.map(target=>[target.id,plannedCoverage(options.map,candidates,target.id,options.config.scoutSiteCampSearchKm)])),
    patrol:new Map(candidates.map(target=>[target.id,plannedCoverage(options.map,candidates,target.id,options.config.patrolCampSearchKm)])),
    builder:new Map(options.map.nodes.map(target=>[target.id,plannedCoverage(options.map,candidates,target.id,options.config.outpostCampSearchKm)])),
  }};
  const campRandom=deterministicRandom(`${options.seed}:camps`);
  const camps=Array.from({length:options.trials},()=>candidates[Math.floor(campRandom()*candidates.length)]!.id);
  const results:TrialResult[]=[];
  const coinScenarios:Array<number|null>=[...options.coinIncomeRates,null];
  for (const coinIncome of coinScenarios) {
    for (let trial=0;trial<options.trials;trial+=1) {
      for (const policy of ["oracle","random","coverage","intelligence"] as const) results.push(await runTrial(options,model,policy,camps[trial]!,trial,coinIncome));
      await new Promise<void>(resolve=>setImmediate(resolve));
    }
  }
  return {
    campCandidates:candidates.length,trials:options.trials,maxRealMinutes:options.maxRealMinutes,purchaseIntervalRealMinutes,coinIncomeRates:options.coinIncomeRates,unlimitedMoneyRun:true,
    summaries:coinScenarios.flatMap(rate=>(["oracle","random","coverage","intelligence"] as const).map(policy=>summarize(policy,rate,results))),
  };
}
