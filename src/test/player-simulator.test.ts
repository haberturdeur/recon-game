import assert from "node:assert/strict";
import test from "node:test";
import { simulatePlayers } from "../domain/player-simulator.js";
import { emptyResourceStorage, resourceKinds } from "../domain/resources.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import type { RoadMap } from "../domain/types.js";

test("player simulator compares deterministic policies on identical camp trials",async()=>{
  const team=structuredClone(exampleTeams()[0]!);
  team.detectionCurves.base=[{distanceKm:1_000,probabilityPerHour:1}];
  const options={
    map:syntheticMap,config:{...structuredClone(defaultConfig),banditCount:1},team,
    ticksPerSecond:1,trials:3,maxRealMinutes:30,resourceIncomeScenarios:[
      emptyResourceStorage(),
      {provisions:20,silver:10,hide:10,lumber:10},
    ],seed:"balance-test",
  };
  const first=await simulatePlayers(options);
  const second=await simulatePlayers(options);

  assert.deepEqual(second,first);
  assert.equal(first.campCandidates,syntheticMap.nodes.length-1);
  assert.equal(first.unlimitedResourcesRun,true);
  const policies=["oracle","random","coverage","intelligence","report-led"];
  assert.deepEqual(first.summaries.map(summary=>summary.policy),Array.from({length:3},()=>policies).flat());
  assert.ok(first.summaries.every(summary=>summary.trials===options.trials));
  const oracle=first.summaries.find(summary=>summary.policy==="oracle"&&summary.resourceIncomeScenarioIndex===1)!;
  const coverage=first.summaries.find(summary=>summary.policy==="coverage"&&summary.resourceIncomeScenarioIndex===1)!;
  const reportLed=first.summaries.find(summary=>summary.policy==="report-led"&&summary.resourceIncomeScenarioIndex===1)!;
  assert.equal(oracle.solveRate,1);
  assert.equal(coverage.solveRate,1);
  assert.ok(reportLed.solveRate>0);
  assert.ok(reportLed.averageBanditReportsUsed>0,"the report-led strategy must consume delivered sightings");
  assert.ok(oracle.medianRealMinutes!==null&&coverage.medianRealMinutes!==null);
  assert.ok(coverage.averageUnitsDispatched>0,"the strategy must pay for and dispatch single-use units");
  assert.ok(first.summaries.filter(summary=>summary.resourceIncomeScenarioIndex!==null).every(summary=>resourceKinds.every(kind=>summary.averageResourcesSpent[kind]<=summary.resourceIncomePerRealMinute![kind]*options.maxRealMinutes+1e-6)));
  assert.ok(first.summaries.filter(summary=>summary.resourceIncomeScenarioIndex===0).every(summary=>summary.solveRate===0&&resourceKinds.every(kind=>summary.averageResourcesSpent[kind]===0)));
  const unlimited=first.summaries.filter(summary=>summary.resourceIncomeScenarioIndex===null);
  assert.equal(unlimited.length,5);
  assert.ok(unlimited.every(summary=>summary.averageResourcesRemaining===null));
  assert.ok(unlimited.some(summary=>summary.averageResourcesSpent.provisions>0));
  assert.ok(reportLed.averageResourcesSpent.hide>0&&reportLed.averageResourcesSpent.lumber>0,"the report-led strategy must pay for its uncapped outposts");
  assert.ok(first.summaries.some(summary=>summary.policy==="intelligence"&&summary.solveRate>0&&summary.averageBanditReportsUsed>0));
});

test("player simulator credits physical resources only when their DEPO deposit arrives",async()=>{
  const team=structuredClone(exampleTeams()[0]!);
  team.detectionCurves.base=[{distanceKm:1_000,probabilityPerHour:1}];
  const resources={provisions:100,silver:100,hide:100,lumber:100};
  const result=await simulatePlayers({
    map:syntheticMap,config:{...structuredClone(defaultConfig),banditCount:1},team,
    ticksPerSecond:1,trials:1,maxRealMinutes:10,resourceIncomeScenarios:[resources,resources],
    resourceDepositSchedules:[
      [[{realMinute:0,resources}]],
      [[{realMinute:9.9,resources}]],
    ],
    includeUnlimitedResources:false,policies:["oracle"],seed:"timed-deposit-test",
  });

  assert.equal(result.summaries[0]!.solveRate,1,"an immediately available deposit should fund the oracle scout");
  assert.equal(result.summaries[1]!.solveRate,0,"a late deposit must not fund an earlier mission");
  assert.deepEqual(result.summaries[1]!.averageResourcesSpent,emptyResourceStorage());
});

test("systematic coverage chains outposts before searching a distant camp",async()=>{
  const map:RoadMap={
    id:"coverage-chain",name:"Coverage chain",defaultBaseNodeId:"B",gridCellKm:10,
    nodes:[{id:"B",x:0,y:0},{id:"I1",x:40,y:0},{id:"I2",x:100,y:0},{id:"CAMP",x:180,y:0,kind:"poi"}],
    edges:[{a:"B",b:"I1",distanceKm:40},{a:"I1",b:"I2",distanceKm:60},{a:"I2",b:"CAMP",distanceKm:80}],
  };
  const config={...structuredClone(defaultConfig),banditCount:0,baseDeploymentKm:45,outpostDeploymentKm:120,scoutSiteCampSearchKm:0,outpostCampSearchKm:0};
  const result=await simulatePlayers({
    map,config,team:exampleTeams()[0]!,ticksPerSecond:1,trials:1,maxRealMinutes:10,
    resourceIncomeScenarios:[emptyResourceStorage()],startingResources:{provisions:100,silver:100,hide:100,lumber:100},
    includeUnlimitedResources:false,policies:["coverage"],seed:"coverage-chain",
  });
  const summary=result.summaries[0]!;
  assert.equal(summary.solveRate,1);
  assert.equal(summary.averageResourcesSpent.hide,72);
  assert.equal(summary.averageResourcesSpent.lumber,48);
  assert.equal(summary.averageResourcesSpent.silver,41);
});

test("report-led strategy has no artificial outpost-count limit",async()=>{
  const map:RoadMap={
    id:"uncapped-chain",name:"Uncapped chain",defaultBaseNodeId:"B",gridCellKm:10,
    nodes:[{id:"B",x:0,y:0},{id:"I1",x:40,y:0},{id:"I2",x:70,y:0},{id:"I3",x:100,y:0},{id:"CAMP",x:130,y:0,kind:"poi"}],
    edges:[{a:"B",b:"I1",distanceKm:40},{a:"I1",b:"I2",distanceKm:30},{a:"I2",b:"I3",distanceKm:30},{a:"I3",b:"CAMP",distanceKm:30}],
  };
  const config={...structuredClone(defaultConfig),banditCount:0,baseDeploymentKm:45,outpostDeploymentKm:34,scoutSiteCampSearchKm:0,outpostCampSearchKm:0};
  const result=await simulatePlayers({
    map,config,team:exampleTeams()[0]!,ticksPerSecond:1,trials:1,maxRealMinutes:10,
    resourceIncomeScenarios:[emptyResourceStorage()],startingResources:{provisions:500,silver:500,hide:500,lumber:500},
    includeUnlimitedResources:false,includeTrialDetails:true,policies:["report-led"],seed:"uncapped-chain",
  });
  assert.equal(result.summaries[0]!.solveRate,1);
  assert.ok(result.trialDetails![0]!.reportLedOutpostsBuilt>2);
});
