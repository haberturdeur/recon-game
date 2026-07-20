/**
 * PROTOTYPE — throw away after the target-run economy question is answered.
 *
 * Question: does physical mining fund enough real reconnaissance actions to
 * find the camp inside the run, and do chest-paid upgrades starve that loop?
 *
 * This first coupling deliberately converts each mining profile's remaining
 * chest into a smooth per-minute income for the existing player simulator.
 * It preserves total resource scarcity and the real engine's action costs, but
 * not the several-minute timing of individual DEPO deposits.
 */

import {simulatePlayers,type SimulationPolicy} from "../../domain/player-simulator.js";
import type {GameConfig,ResourceStorage,RoadMap,TeamConfig} from "../../domain/types.js";
import {resourceKinds,simulateMining,type MiningPrototypeConfig,type MiningPrototypeSummary} from "./model.js";

export interface EconomyPrototypeProfile {
  name:string;
  mining:MiningPrototypeSummary;
  incomePerRealMinute:ResourceStorage;
}

export interface EconomyPrototypeRow {
  profile:string;
  policy:SimulationPolicy;
  solveRate:number;
  medianRealMinutes:number|null;
  p90RealMinutes:number|null;
  missions:number;
  reportsUsed:number;
  finalCampRank:number|null;
  plausibleCandidates:number|null;
  spent:ResourceStorage;
  remaining:ResourceStorage|null;
}

export interface EconomyPrototypeResult {
  durationRealMinutes:number;
  profiles:EconomyPrototypeProfile[];
  rows:EconomyPrototypeRow[];
}

function income(summary:MiningPrototypeSummary,durationRealMinutes:number):ResourceStorage {
  return Object.fromEntries(resourceKinds.map(kind=>[kind,summary.resourcesPerTeam[kind]/durationRealMinutes])) as ResourceStorage;
}

export async function simulateEconomy(input:{
  map:RoadMap;
  gameConfig:GameConfig;
  team:TeamConfig;
  miningConfig:MiningPrototypeConfig;
  reconTrials:number;
  reconTicksPerSecond:number;
  seed:string;
}):Promise<EconomyPrototypeResult> {
  const durationRealMinutes=input.miningConfig.durationSeconds/60;
  const profileInputs=[
    {name:"recon-first (no upgrades)",upgradePolicy:"none" as const},
    {name:`upgrade-first (${input.miningConfig.upgradeBaseCost}/${Math.ceil(input.miningConfig.upgradeBaseCost*input.miningConfig.upgradeCostGrowth)})`,upgradePolicy:"balanced" as const},
  ];
  const profiles=profileInputs.map(profile=>{
    const mining=simulateMining({...input.miningConfig,upgradePolicy:profile.upgradePolicy});
    return {name:profile.name,mining,incomePerRealMinute:income(mining,durationRealMinutes)};
  });
  const recon=await simulatePlayers({
    map:input.map,config:input.gameConfig,team:input.team,
    ticksPerSecond:input.reconTicksPerSecond,trials:input.reconTrials,
    maxRealMinutes:durationRealMinutes,
    resourceIncomeScenarios:profiles.map(profile=>profile.incomePerRealMinute),seed:input.seed,
    policies:["oracle","coverage","intelligence","report-led"],
  });
  return {
    durationRealMinutes,profiles,
    rows:recon.summaries.map(summary=>({
      profile:summary.resourceIncomeScenarioIndex===null?"unlimited control":profiles[summary.resourceIncomeScenarioIndex]!.name,policy:summary.policy,
      solveRate:summary.solveRate,medianRealMinutes:summary.medianRealMinutes,p90RealMinutes:summary.p90RealMinutes,
      missions:summary.averageMissions,reportsUsed:summary.averageBanditReportsUsed,
      finalCampRank:summary.averageFinalCampRank,plausibleCandidates:summary.averageFinalPlausibleCandidates,spent:summary.averageResourcesSpent,
      remaining:summary.averageResourcesRemaining,
    })),
  };
}
