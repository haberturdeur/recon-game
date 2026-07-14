import assert from "node:assert/strict";
import test from "node:test";
import { simulatePlayers } from "../domain/player-simulator.js";
import { emptyResourceStorage, resourceKinds } from "../domain/resources.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";

test("player simulator compares deterministic policies on identical camp trials",async()=>{
  const team=structuredClone(exampleTeams()[0]!);
  team.detectionCurves.base=[{distanceKm:1_000,probabilityPerHour:1}];
  const options={
    map:syntheticMap,config:{...structuredClone(defaultConfig),banditCount:1},team,
    ticksPerSecond:1,trials:3,maxRealMinutes:30,resourceIncomeScenarios:[
      emptyResourceStorage(),
      {provisions:20,silver:10,gold:2,stone:10,cut_stone:2,lumber:10,hardwood:2},
    ],seed:"balance-test",
  };
  const first=await simulatePlayers(options);
  const second=await simulatePlayers(options);

  assert.deepEqual(second,first);
  assert.equal(first.campCandidates,syntheticMap.nodes.length-1);
  assert.equal(first.unlimitedResourcesRun,true);
  assert.deepEqual(first.summaries.map(summary=>summary.policy),["oracle","random","coverage","intelligence","oracle","random","coverage","intelligence","oracle","random","coverage","intelligence"]);
  assert.ok(first.summaries.every(summary=>summary.trials===options.trials));
  const oracle=first.summaries.find(summary=>summary.policy==="oracle"&&summary.resourceIncomeScenarioIndex===1)!;
  const coverage=first.summaries.find(summary=>summary.policy==="coverage"&&summary.resourceIncomeScenarioIndex===1)!;
  assert.equal(oracle.solveRate,1);
  assert.equal(coverage.solveRate,1);
  assert.ok(oracle.medianRealMinutes!<=coverage.medianRealMinutes!);
  assert.ok(coverage.averageUnitsBought>0,"longer trials must exercise ten-minute unit purchases");
  assert.ok(first.summaries.filter(summary=>summary.resourceIncomeScenarioIndex!==null).every(summary=>resourceKinds.every(kind=>summary.averageResourcesSpent[kind]<=summary.resourceIncomePerRealMinute![kind]*options.maxRealMinutes+1e-6)));
  assert.ok(first.summaries.filter(summary=>summary.resourceIncomeScenarioIndex===0).every(summary=>summary.solveRate===0&&resourceKinds.every(kind=>summary.averageResourcesSpent[kind]===0)));
  const unlimited=first.summaries.filter(summary=>summary.resourceIncomeScenarioIndex===null);
  assert.equal(unlimited.length,4);
  assert.ok(unlimited.every(summary=>summary.averageResourcesSpent.provisions>0&&summary.averageResourcesRemaining===null));
  assert.ok(first.summaries.some(summary=>summary.policy==="intelligence"&&summary.averageBanditReportsUsed>0));
  assert.ok(first.summaries.some(summary=>summary.policy==="intelligence"&&summary.averageBaitsBuilt>0));
});
