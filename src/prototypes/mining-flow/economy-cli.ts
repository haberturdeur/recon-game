import {readFile} from "node:fs/promises";
import {configForMap} from "../../domain/map-config.js";
import {defaultConfig,exampleTeams} from "../../domain/synthetic-map.js";
import type {RoadMap} from "../../domain/types.js";
import {simulateEconomy} from "./economy-model.js";
import type {MiningPrototypeConfig} from "./model.js";

const map=JSON.parse(await readFile("data/maps/candidate-1.json","utf8")) as RoadMap;
const gameConfig=configForMap(map,map.defaultCampNodeId!,defaultConfig);
gameConfig.banditCount=12;
const miningConfig:MiningPrototypeConfig={
  teams:6,viablePlayersPerTeam:5,runnersPerTeam:3,durationSeconds:5_400,
  oneWayTravelSeconds:60,depoSeconds:5,minesPerResource:3,trials:300,
  strength:1,intelligence:1,agility:1,luck:1,pityYield:false,balanceProfile:"inflated",
  upgradePolicy:"balanced",upgradeBaseCost:30,upgradeCostGrowth:2.5,upgradeMaxLevel:3,upgradeUntilSeconds:3_600,
};

console.log("PROTOTYPE — mining + reconnaissance economy\nRunning target scenario…");
const reconTrials=Math.max(1,Math.min(30,Number(process.env.RECON_PROTOTYPE_TRIALS??1)));
const seed=process.env.RECON_PROTOTYPE_SEED??"target-run-economy";
const result=await simulateEconomy({map,gameConfig,team:exampleTeams()[0]!,miningConfig,reconTrials,reconTicksPerSecond:.25,seed});
console.clear();
console.log(`PROTOTYPE — ${result.durationRealMinutes}-minute mining + reconnaissance economy\n`);
console.log(`Recon trials: ${reconTrials} (set RECON_PROTOTYPE_TRIALS for a slower batch)\n`);
for (const profile of result.profiles) {
  console.log(`${profile.name}: mined ${profile.mining.grossTotalPerTeam.toFixed(0)}, chest available to recon ${profile.mining.totalPerTeam.toFixed(0)}`);
  console.log(`  income/min P/S/H/L ${Object.values(profile.incomePerRealMinute).map(value=>value.toFixed(2)).join(" / ")}`);
}
console.log("\nCamp discovery using the actual reconnaissance engine:");
for (const row of result.rows) {
  const time=row.medianRealMinutes===null?"not found":`${row.medianRealMinutes.toFixed(1)} min`;
  const left=row.remaining===null?"∞":Object.values(row.remaining).map(value=>value.toFixed(0)).join("/");
  const inference=row.finalCampRank===null?"":` rank ${row.finalCampRank.toFixed(0)}/${row.plausibleCandidates?.toFixed(0)??"?"}`;
  console.log(`${row.profile.padEnd(28)} ${row.policy.padEnd(12)} ${(row.solveRate*100).toFixed(0).padStart(3)}%  ${time.padStart(10)}  ${row.missions.toFixed(1)} missions  ${row.reportsUsed.toFixed(0)} clues${inference}  left ${left}`);
}
console.log("\nApproximation: remaining mining chest is accrued smoothly; individual DEPO deposit timing is not yet coupled.");
