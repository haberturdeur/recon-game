/**
 * PROTOTYPE — throw away after the target-run economy question is answered.
 *
 * Question: does physical mining fund enough real reconnaissance actions to
 * find the camp inside the run, and do chest-paid upgrades starve that loop?
 *
 * Mining and reconnaissance are coupled through each runner's deterministic
 * DEPO arrival. Upgrade-first schedules pay the implemented on-card,
 * selected-stat-level price before the remainder becomes team income.
 */

import {simulatePlayers,type ResourceDeposit,type SimulationPolicy} from "../../domain/player-simulator.js";
import type {GameConfig,ResourceStorage,RoadMap,TeamConfig} from "../../domain/types.js";
import {resourceKinds,simulateMining,simulateMiningDepositSchedules,type MiningPrototypeConfig,type MiningPrototypeSummary} from "./model.js";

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
    {name:"upgrade-first (card capacity)",upgradePolicy:"balanced" as const},
  ];
  const profilesWithSchedules=profileInputs.map(profile=>{
    const miningConfig={...input.miningConfig,upgradePolicy:profile.upgradePolicy};
    const mining=simulateMining(miningConfig);
    const depositSchedules:ResourceDeposit[][]=simulateMiningDepositSchedules(miningConfig,input.reconTrials).map(schedule=>schedule.map(deposit=>({
      realMinute:deposit.atSeconds/60,
      resources:deposit.resources,
    })));
    return {name:profile.name,mining,incomePerRealMinute:income(mining,durationRealMinutes),depositSchedules};
  });
  const recon=await simulatePlayers({
    map:input.map,config:input.gameConfig,team:input.team,
    ticksPerSecond:input.reconTicksPerSecond,trials:input.reconTrials,
    maxRealMinutes:durationRealMinutes,
    resourceIncomeScenarios:profilesWithSchedules.map(profile=>profile.incomePerRealMinute),
    resourceDepositSchedules:profilesWithSchedules.map(profile=>profile.depositSchedules),seed:input.seed,
    policies:["oracle","coverage","intelligence","report-led"],
  });
  return {
    durationRealMinutes,profiles:profilesWithSchedules.map(({depositSchedules:_depositSchedules,...profile})=>profile),
    rows:recon.summaries.map(summary=>({
      profile:summary.resourceIncomeScenarioIndex===null?"unlimited control":profilesWithSchedules[summary.resourceIncomeScenarioIndex]!.name,policy:summary.policy,
      solveRate:summary.solveRate,medianRealMinutes:summary.medianRealMinutes,p90RealMinutes:summary.p90RealMinutes,
      missions:summary.averageMissions,reportsUsed:summary.averageBanditReportsUsed,
      finalCampRank:summary.averageFinalCampRank,plausibleCandidates:summary.averageFinalPlausibleCandidates,spent:summary.averageResourcesSpent,
      remaining:summary.averageResourcesRemaining,
    })),
  };
}
