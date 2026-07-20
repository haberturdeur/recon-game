/**
 * PROTOTYPE — throw away after the target-run balance decision.
 *
 * Question: which small, operationally plausible knobs make a greedy
 * report-led team reliably find the camp within 90 minutes on the target map?
 */

import {readFile} from "node:fs/promises";
import {configForMap} from "../../domain/map-config.js";
import {simulatePlayers} from "../../domain/player-simulator.js";
import {defaultConfig,exampleTeams} from "../../domain/synthetic-map.js";
import type {GameConfig,ResourceStorage,RoadMap} from "../../domain/types.js";

interface Hypothesis {
  name:string;
  income:ResourceStorage;
  starting:ResourceStorage;
  configure:(config:GameConfig)=>void;
}

const balanced={provisions:1.074,silver:1.082,hide:1.079,lumber:1.081};
const focused={provisions:1.50,silver:1.50,hide:.66,lumber:.66};
const upgrades={provisions:.80,silver:.80,hide:.80,lumber:.80};
const zero=()=>({provisions:0,silver:0,hide:0,lumber:0});
const start=(provisions:number,silver:number):ResourceStorage=>({provisions,silver,hide:0,lumber:0});
const unchanged=()=>undefined;
const cheaper=(config:GameConfig)=>{
  config.economy.unitCosts.scout={currency:5}; config.economy.unitCosts.patrol={currency:8};
  config.scoutTravelCostPerKm=.06; config.patrolTravelCostPerKm=.07;
};
const moderate=(config:GameConfig)=>{
  config.economy.unitCosts.scout={currency:7}; config.economy.unitCosts.patrol={currency:10};
  config.scoutTravelCostPerKm=.08; config.patrolTravelCostPerKm=.10;
};

const hypotheses:Hypothesis[]=[
  {name:"baseline",income:balanced,starting:zero(),configure:unchanged},
  {name:"cheap confirmations",income:balanced,starting:zero(),configure:cheaper},
  {name:"18 bandits + cheap",income:balanced,starting:zero(),configure:config=>{config.banditCount=18;cheaper(config);}},
  {name:"24 bandits + cheap",income:balanced,starting:zero(),configure:config=>{config.banditCount=24;cheaper(config);}},
  {name:"24 + cheap + start10",income:balanced,starting:start(10,10),configure:config=>{config.banditCount=24;cheaper(config);}},
  {name:"24 + upgrade income",income:upgrades,starting:start(10,10),configure:config=>{config.banditCount=24;cheaper(config);}},
  {name:"30 + upgrade income",income:upgrades,starting:start(10,10),configure:config=>{config.banditCount=30;cheaper(config);}},
  {name:"24 + very cheap",income:upgrades,starting:start(10,10),configure:config=>{
    config.banditCount=24; config.economy.unitCosts.scout={currency:4}; config.economy.unitCosts.patrol={currency:6};
    config.scoutTravelCostPerKm=.05; config.patrolTravelCostPerKm=.06;
  }},
];
const selectedHypotheses=process.env.RECON_TUNING_FINAL==="1"
  ? hypotheses.filter(hypothesis=>["baseline","cheap confirmations","24 bandits + cheap","24 + cheap + start10","24 + upgrade income"].includes(hypothesis.name))
  : hypotheses;

const map=JSON.parse(await readFile("data/maps/candidate-1.json","utf8")) as RoadMap;
const trials=Math.max(1,Math.min(30,Number(process.env.RECON_TUNING_TRIALS??6)));
const seed=process.env.RECON_TUNING_SEED??"target-run-tuning";
console.log(`PROTOTYPE — screening ${selectedHypotheses.length} hypotheses on ${trials} identical camps…`);
const rows=await Promise.all(selectedHypotheses.map(async hypothesis=>{
  const config=configForMap(map,map.defaultCampNodeId!,defaultConfig); config.banditCount=12; hypothesis.configure(config);
  const result=await simulatePlayers({map,config,team:exampleTeams()[0]!,ticksPerSecond:.25,trials,maxRealMinutes:90,
    resourceIncomeScenarios:[hypothesis.income],startingResources:hypothesis.starting,includeUnlimitedResources:false,
    policies:["report-led"],seed});
  const summary=result.summaries[0]!;
  return {hypothesis,summary};
}));
console.clear();
console.log(`PROTOTYPE — report-led tuning, ${trials} identical camp placements\n`);
console.log("hypothesis             solve   median    p90 missions rank/list  remaining P/S/H/L");
for (const {hypothesis,summary} of rows.sort((a,b)=>b.summary.solveRate-a.summary.solveRate||(a.summary.medianRealMinutes??Infinity)-(b.summary.medianRealMinutes??Infinity))) {
  const median=summary.medianRealMinutes===null?"—":summary.medianRealMinutes.toFixed(1);
  const p90=summary.p90RealMinutes===null?"—":summary.p90RealMinutes.toFixed(1);
  const remaining=Object.values(summary.averageResourcesRemaining!).map(value=>value.toFixed(0)).join("/");
  const inference=summary.averageFinalCampRank===null?"—":`${summary.averageFinalCampRank.toFixed(1)}/${summary.averageFinalPlausibleCandidates?.toFixed(1)??"?"}`;
  console.log(`${hypothesis.name.padEnd(22)} ${(summary.solveRate*100).toFixed(0).padStart(4)}% ${median.padStart(8)} ${p90.padStart(6)} ${summary.averageMissions.toFixed(1).padStart(8)} ${inference.padStart(9)}  ${remaining}`);
}
console.log("\nTarget: ≥80% solved, median ≤75 min, with changes that can be operated safely tomorrow.");
