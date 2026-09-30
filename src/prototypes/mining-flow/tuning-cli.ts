/**
 * Matched validation of the report-led policy against physical, bursty DEPO
 * income. Set RECON_TUNING_FINAL=1 for the smaller confirmation set and vary
 * RECON_TUNING_SEED to run independent batches of up to 30 camps.
 */

import {configForMap} from "../../domain/map-config.js";
import {simulatePlayers,type ReportLedStrategyOptions,type ResourceDeposit} from "../../domain/player-simulator.js";
import {emptyResourceStorage,resourceKinds} from "../../domain/resources.js";
import {defaultConfig,exampleTeams} from "../../domain/synthetic-map.js";
import type {GameConfig,ResourceStorage} from "../../domain/types.js";
import {simulateMiningDepositSchedules,type MiningPrototypeConfig} from "./model.js";
import {loadTargetMap} from "./target-map.js";

interface Hypothesis {
  name:string;
  starting:ResourceStorage;
  upgradePolicy:MiningPrototypeConfig["upgradePolicy"];
  configure:(config:GameConfig)=>void;
  strategy?:Partial<ReportLedStrategyOptions>;
}

const zero=()=>emptyResourceStorage();
const start=(provisions:number,silver:number):ResourceStorage=>({provisions,silver,hide:0,lumber:0});
const unchanged=()=>undefined;
const cheaper=(config:GameConfig)=>{
  config.economy.unitCosts.scout={currency:5}; config.economy.unitCosts.patrol={currency:8};
  config.scoutTravelCostPerKm=.06; config.patrolTravelCostPerKm=.07;
};
const veryCheap=(config:GameConfig)=>{
  config.economy.unitCosts.scout={currency:4}; config.economy.unitCosts.patrol={currency:6};
  config.scoutTravelCostPerKm=.05; config.patrolTravelCostPerKm=.06;
};
const fullCheap=(config:GameConfig)=>{cheaper(config);config.economy.towerCost={hide:8,lumber:5};};
const radius25=(config:GameConfig)=>{cheaper(config);config.scoutSiteCampSearchKm=25;};
const radius30=(config:GameConfig)=>{cheaper(config);config.scoutSiteCampSearchKm=30;};
const radius35=(config:GameConfig)=>{cheaper(config);config.scoutSiteCampSearchKm=35;};
const radius25VeryCheap=(config:GameConfig)=>{veryCheap(config);config.scoutSiteCampSearchKm=25;};
const evidenceTowers=(config:GameConfig)=>{radius25(config);config.economy.towerCost={hide:5,lumber:3};};
const evidenceTowers30=(config:GameConfig)=>{radius30(config);config.economy.towerCost={hide:5,lumber:3};};
const evidenceTowers35=(config:GameConfig)=>{radius35(config);config.economy.towerCost={hide:5,lumber:3};};
const evidenceTowers40=(config:GameConfig)=>{cheaper(config);config.scoutSiteCampSearchKm=40;config.economy.towerCost={hide:5,lumber:3};};
const evidenceTowers45=(config:GameConfig)=>{cheaper(config);config.scoutSiteCampSearchKm=45;config.economy.towerCost={hide:5,lumber:3};};
const evidenceTowers40Cheap=(config:GameConfig)=>{veryCheap(config);config.scoutSiteCampSearchKm=40;config.economy.towerCost={hide:5,lumber:3};};
const deploy60Radius25=(config:GameConfig)=>{evidenceTowers(config);config.baseDeploymentKm=60;config.outpostDeploymentKm=60;};
const deploy60Radius35=(config:GameConfig)=>{evidenceTowers35(config);config.baseDeploymentKm=60;config.outpostDeploymentKm=60;};
const deploy80Radius25=(config:GameConfig)=>{evidenceTowers(config);config.baseDeploymentKm=80;config.outpostDeploymentKm=80;};
const deploy200Radius25=(config:GameConfig)=>{evidenceTowers(config);config.baseDeploymentKm=200;config.outpostDeploymentKm=200;};
const deploy200Radius35=(config:GameConfig)=>{evidenceTowers35(config);config.baseDeploymentKm=200;config.outpostDeploymentKm=200;};
const deploy200Radius35Cheap=(config:GameConfig)=>{evidenceTowers35(config);veryCheap(config);config.baseDeploymentKm=200;config.outpostDeploymentKm=200;};
const deploy200Radius40=(config:GameConfig)=>{evidenceTowers40(config);config.baseDeploymentKm=200;config.outpostDeploymentKm=200;};
const deploy200Radius45=(config:GameConfig)=>{evidenceTowers45(config);config.baseDeploymentKm=200;config.outpostDeploymentKm=200;};
const deploy200Radius45Cheap=(config:GameConfig)=>{evidenceTowers45(config);veryCheap(config);config.baseDeploymentKm=200;config.outpostDeploymentKm=200;};
const deploy200Radius45LightTravel=(config:GameConfig)=>{deploy200Radius45Cheap(config);config.scoutTravelCostPerKm=.03;config.patrolTravelCostPerKm=.04;};
const deploy200Radius50Cheap=(config:GameConfig)=>{deploy200Radius45Cheap(config);config.scoutSiteCampSearchKm=50;};
const selectedOutpostProfile=(config:GameConfig)=>{
  config.banditCount=36;
  config.economy.unitCosts.scout={currency:5}; config.economy.unitCosts.patrol={currency:6};
  config.economy.towerCost={currency:15,hide:30,lumber:20};
  config.scoutTravelCostPerKm=.03; config.patrolTravelCostPerKm=.04;
  config.scoutSiteCampSearchKm=35; config.outpostCampSearchKm=25;
};
const selectedOutpostCost=(hide:number,lumber:number)=>(config:GameConfig)=>{
  selectedOutpostProfile(config);
  config.economy.towerCost={hide,lumber};
};
const selectedOutpostSearch=(radius:number)=>(config:GameConfig)=>{
  selectedOutpostProfile(config);
  config.outpostCampSearchKm=radius;
};
const selectedDeployment=(base:number)=>(config:GameConfig)=>{
  selectedOutpostProfile(config);
  config.baseDeploymentKm=base;
  config.outpostDeploymentKm=Math.ceil(base*3/4);
};
const withBandits=(count:number,configure:(config:GameConfig)=>void)=>(config:GameConfig)=>{config.banditCount=count;configure(config);};
const efficient:Partial<ReportLedStrategyOptions>={evidencePatrols:2,patrolWaypoints:1,firstScoutClues:4,additionalScoutClues:2,scoutsPerWave:3,maxScouts:6};
const lean:Partial<ReportLedStrategyOptions>={...efficient,evidencePatrols:1};
const lean3:Partial<ReportLedStrategyOptions>={...lean,firstScoutClues:3};
const cautious:Partial<ReportLedStrategyOptions>={...efficient,firstScoutClues:6,scoutsPerWave:2};
const towerOnly:Partial<ReportLedStrategyOptions>={...lean3,evidencePatrols:0};
const towerWide:Partial<ReportLedStrategyOptions>={...towerOnly,additionalScoutClues:1,scoutsPerWave:4,maxScouts:10};
const towerEarly:Partial<ReportLedStrategyOptions>={...towerWide,firstScoutClues:2};

const hypotheses:Hypothesis[]=[
  {name:"normal baseline",starting:zero(),upgradePolicy:"none",configure:unchanged},
  {name:"24 + cheap + start10",starting:start(10,10),upgradePolicy:"none",configure:withBandits(24,cheaper)},
  {name:"24 + cheap + upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(24,cheaper)},
  {name:"24 efficient",starting:start(10,10),upgradePolicy:"none",configure:withBandits(24,cheaper),strategy:efficient},
  {name:"24 efficient upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(24,cheaper),strategy:efficient},
  {name:"24 lean",starting:start(10,10),upgradePolicy:"none",configure:withBandits(24,cheaper),strategy:lean},
  {name:"24 cautious",starting:start(10,10),upgradePolicy:"none",configure:withBandits(24,cheaper),strategy:cautious},
  {name:"36 efficient",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,cheaper),strategy:efficient},
  {name:"36 efficient upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,cheaper),strategy:efficient},
  {name:"36 + towers efficient",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,fullCheap),strategy:efficient},
  {name:"48 efficient",starting:start(10,10),upgradePolicy:"none",configure:withBandits(48,cheaper),strategy:efficient},
  {name:"36 lean3",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,cheaper),strategy:lean3},
  {name:"36 lean3 upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,cheaper),strategy:lean3},
  {name:"48 lean3",starting:start(10,10),upgradePolicy:"none",configure:withBandits(48,cheaper),strategy:lean3},
  {name:"36 very cheap lean3",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,veryCheap),strategy:lean3},
  {name:"36 towers lean3",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,fullCheap),strategy:lean3},
  {name:"24 radius25 lean3",starting:start(10,10),upgradePolicy:"none",configure:withBandits(24,radius25),strategy:lean3},
  {name:"36 radius25 lean3",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,radius25),strategy:lean3},
  {name:"36 radius25 upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,radius25),strategy:lean3},
  {name:"48 radius25 lean3",starting:start(10,10),upgradePolicy:"none",configure:withBandits(48,radius25),strategy:lean3},
  {name:"36 radius30 upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,radius30),strategy:lean3},
  {name:"48 radius25 upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(48,radius25),strategy:lean3},
  {name:"36 radius25 start15",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,radius25),strategy:lean3},
  {name:"36 radius25 very cheap",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,radius25VeryCheap),strategy:lean3},
  {name:"36 evidence towers",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers),strategy:lean3},
  {name:"48 evidence towers",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(48,evidenceTowers),strategy:lean3},
  {name:"36 radius35 upgrades",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,radius35),strategy:lean3},
  {name:"36 radius35 no upgrades",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,radius35),strategy:lean3},
  {name:"36 towers radius30",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers30),strategy:lean3},
  {name:"48 towers radius30",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(48,evidenceTowers30),strategy:lean3},
  {name:"36 towers30 passive",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers30),strategy:towerOnly},
  {name:"36 towers35 passive",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers35),strategy:towerOnly},
  {name:"36 towers40 passive",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers40),strategy:towerOnly},
  {name:"48 towers35 passive",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(48,evidenceTowers35),strategy:towerOnly},
  {name:"36 towers35 start15",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers35),strategy:towerOnly},
  {name:"36 towers35 no upgrades",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,evidenceTowers35),strategy:towerOnly},
  {name:"36 towers45 passive",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers45),strategy:towerOnly},
  {name:"36 towers40 cheap",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers40Cheap),strategy:towerOnly},
  {name:"36 towers40 start15",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,evidenceTowers40),strategy:towerOnly},
  {name:"36 deploy60 radius25",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy60Radius25),strategy:towerOnly},
  {name:"36 deploy60 radius35",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy60Radius35),strategy:towerOnly},
  {name:"36 deploy80 radius25",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy80Radius25),strategy:towerOnly},
  {name:"36 deploy60 no upgrades",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,deploy60Radius25),strategy:towerOnly},
  {name:"36 deploy200 radius25",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius25),strategy:towerOnly},
  {name:"36 deploy200 radius35",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius35),strategy:towerOnly},
  {name:"36 deploy200 no upgrades",starting:start(10,10),upgradePolicy:"none",configure:withBandits(36,deploy200Radius25),strategy:towerOnly},
  {name:"36 deploy200 wide",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius35),strategy:towerWide},
  {name:"36 deploy200 early",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius35),strategy:towerEarly},
  {name:"36 deploy200 wide start15",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius35),strategy:towerWide},
  {name:"36 deploy200 wide cheap",starting:start(10,10),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius35Cheap),strategy:towerWide},
  {name:"36 deploy200 r40 start15",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius40),strategy:towerWide},
  {name:"36 deploy200 r45 start15",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius45),strategy:towerWide},
  {name:"36 deploy200 r35 start20",starting:start(20,20),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius35),strategy:towerWide},
  {name:"36 deploy200 r40 start20",starting:start(20,20),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius40),strategy:towerWide},
  {name:"36 deploy200 r45 start20",starting:start(20,20),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius45),strategy:towerWide},
  {name:"36 deploy200 r45 cheap",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius45Cheap),strategy:towerWide},
  {name:"36 deploy200 r45 P30",starting:start(30,15),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius45Cheap),strategy:towerWide},
  {name:"36 deploy200 r45 travel03",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius45LightTravel),strategy:towerWide},
  {name:"36 deploy200 r50 cheap",starting:start(15,15),upgradePolicy:"balanced",configure:withBandits(36,deploy200Radius50Cheap),strategy:towerWide},
  {name:"outpost-led 1 TPS",starting:start(15,15),upgradePolicy:"balanced",configure:selectedOutpostProfile,strategy:towerWide},
  {name:"outpost-led cost 7/5",starting:start(15,15),upgradePolicy:"balanced",configure:selectedOutpostCost(7,5),strategy:towerWide},
  {name:"outpost-led cost 6/4",starting:start(15,15),upgradePolicy:"balanced",configure:selectedOutpostCost(6,4),strategy:towerWide},
  {name:"outpost-led cost 5/3",starting:start(15,15),upgradePolicy:"balanced",configure:selectedOutpostCost(5,3),strategy:towerWide},
  {name:"outpost-led search 35",starting:start(15,15),upgradePolicy:"balanced",configure:selectedOutpostSearch(35),strategy:towerWide},
  {name:"outpost-led search 45",starting:start(15,15),upgradePolicy:"balanced",configure:selectedOutpostSearch(45),strategy:towerWide},
  {name:"outpost-led search 55",starting:start(15,15),upgradePolicy:"balanced",configure:selectedOutpostSearch(55),strategy:towerWide},
  {name:"outpost-led deploy 80/60",starting:start(15,15),upgradePolicy:"balanced",configure:selectedDeployment(80),strategy:towerWide},
  {name:"outpost-led deploy 90/68",starting:start(15,15),upgradePolicy:"balanced",configure:selectedDeployment(90),strategy:towerWide},
  {name:"outpost-led deploy 100/75",starting:start(15,15),upgradePolicy:"balanced",configure:selectedDeployment(100),strategy:towerWide},
];
const finalNames=new Set(["outpost-led 1 TPS"]);
const selected=process.env.RECON_TUNING_FINAL==="1"?hypotheses.filter(hypothesis=>finalNames.has(hypothesis.name)):hypotheses;
const {map,source:mapSource}=await loadTargetMap();
const trials=Math.max(1,Math.min(30,Number(process.env.RECON_TUNING_TRIALS??6)));
const seed=process.env.RECON_TUNING_SEED??"target-run-tuning";
const miningBase:MiningPrototypeConfig={
  teams:6,viablePlayersPerTeam:5,runnersPerTeam:3,durationSeconds:5_400,
  oneWayTravelSeconds:15,depoSeconds:5,minesPerResource:3,trials,
  strength:1,intelligence:1,agility:1,luck:1,pityYield:false,balanceProfile:"candidate",
  upgradePolicy:"none",upgradeMaxLevel:10,upgradeUntilSeconds:5_400,
};
const schedulesByPolicy=new Map<MiningPrototypeConfig["upgradePolicy"],ResourceDeposit[][]>();
function schedules(policy:MiningPrototypeConfig["upgradePolicy"]):ResourceDeposit[][] {
  const cached=schedulesByPolicy.get(policy); if (cached) return cached;
  const generated=simulateMiningDepositSchedules({...miningBase,upgradePolicy:policy},trials).map(schedule=>schedule.map(deposit=>({realMinute:deposit.atSeconds/60,resources:deposit.resources})));
  schedulesByPolicy.set(policy,generated); return generated;
}
function averageIncome(deposits:ResourceDeposit[][]):ResourceStorage {
  const totals=emptyResourceStorage();
  for (const schedule of deposits) for (const deposit of schedule) for (const kind of resourceKinds) totals[kind]+=deposit.resources[kind];
  return Object.fromEntries(resourceKinds.map(kind=>[kind,totals[kind]/trials/90])) as ResourceStorage;
}

console.log(`PROTOTYPE — screening ${selected.length} report-led hypotheses on ${trials} matched camps…`);
const rows=[];
for (const hypothesis of selected) {
  const config=configForMap(map,map.defaultCampNodeId!,defaultConfig); config.banditCount=12; hypothesis.configure(config);
  const timed=schedules(hypothesis.upgradePolicy);
  const result=await simulatePlayers({
    map,config,team:exampleTeams()[0]!,ticksPerSecond:1,trials,maxRealMinutes:90,
    resourceIncomeScenarios:[averageIncome(timed)],resourceDepositSchedules:[timed],startingResources:hypothesis.starting,
    includeUnlimitedResources:false,includeTrialDetails:true,policies:["report-led"],...(hypothesis.strategy?{reportLedStrategy:hypothesis.strategy}:{}),seed,
  });
  rows.push({hypothesis,summary:result.summaries[0]!,details:result.trialDetails!});
}
console.clear();
console.log(`PROTOTYPE — report-led tuning, ${trials} matched camp placements`);
console.log(`Map: ${mapSource}; ${map.nodes.filter(node=>node.kind==="poi").length-1} non-base POI candidates`);
console.log(`Income: scaled candidate firmware, ${miningBase.runnersPerTeam} runners, exact DEPO arrival times\n`);
console.log("hypothesis                    solve median   p90 missns towers clues rank/list failRank fail U/R/L spent P/S/H/L  left P/S/H/L");
for (const {hypothesis,summary,details} of rows.sort((a,b)=>b.summary.solveRate-a.summary.solveRate||(a.summary.p90RealMinutes??Infinity)-(b.summary.p90RealMinutes??Infinity))) {
  const median=summary.medianRealMinutes===null?"—":summary.medianRealMinutes.toFixed(1);
  const p90=summary.p90RealMinutes===null?"—":summary.p90RealMinutes.toFixed(1);
  const remaining=Object.values(summary.averageResourcesRemaining!).map(value=>value.toFixed(0)).join("/");
  const spent=Object.values(summary.averageResourcesSpent).map(value=>value.toFixed(0)).join("/");
  const inference=summary.averageFinalCampRank===null?"—":`${summary.averageFinalCampRank.toFixed(1)}/${summary.averageFinalPlausibleCandidates?.toFixed(1)??"?"}`;
  const failures=details.filter(detail=>!detail.solved);
  const failureKinds=[failures.filter(detail=>!detail.campReachable).length,failures.filter(detail=>detail.campReachable&&detail.campReserved).length,failures.filter(detail=>detail.campReachable&&!detail.campReserved).length].join("/");
  const failureRanks=failures.flatMap(detail=>detail.finalCampRank===null?[]:[detail.finalCampRank]);
  const failureRank=failureRanks.length?(failureRanks.reduce((sum,value)=>sum+value,0)/failureRanks.length).toFixed(1):"—";
  const towers=(details.reduce((sum,detail)=>sum+detail.reportLedOutpostsBuilt,0)/details.length).toFixed(1);
  console.log(`${hypothesis.name.padEnd(29)} ${(summary.solveRate*100).toFixed(0).padStart(3)}% ${median.padStart(6)} ${p90.padStart(5)} ${summary.averageMissions.toFixed(1).padStart(6)} ${towers.padStart(6)} ${summary.averageBanditReportsUsed.toFixed(1).padStart(5)} ${inference.padStart(9)} ${failureRank.padStart(8)} ${failureKinds.padStart(10)} ${spent.padStart(13)} ${remaining.padStart(13)}`);
}
console.log("\nValidation target: ≥90% solved, p90 safely below 90 min, usually 2–6 evidence-driven missions.");
