import assert from "node:assert/strict";
import test from "node:test";
import { banditTravelCondition } from "../domain/bandit-journey.js";
import { MatchEngine, replayEvents } from "../domain/engine.js";
import { shortestDistances } from "../domain/graph.js";
import { defaultMovementSpeedsForMap } from "../domain/map-config.js";
import { immediateObservationReport } from "../domain/reports.js";
import { defaultEconomyConfig } from "../domain/resources.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { depoNotifications } from "../server/http-server.js";
import type { DomainEvent, GameConfig, MatchState } from "../domain/types.js";

async function fund(engine:MatchEngine) {
  for (const team of engine.state.teams) await engine.syncResourceChest(team.id,`depo_${team.id}`,1,{provisions:255,silver:255,hide:255,lumber:255});
}

async function createEngine(configChanges: Partial<GameConfig> = {}, campNodeId = "E2") {
  const events: DomainEvent[] = [];
  const config: GameConfig = { ...structuredClone(defaultConfig), ...configChanges };
  const engine = await MatchEngine.create({
    id: "test-match", seed: "fixed-seed", map: syntheticMap, config, teams: exampleTeams(), campNodeId,
  }, async (event) => { events.push(structuredClone(event)); });
  await fund(engine);
  return { engine, events };
}

test("default teams use the six configured Czech colors",()=>{
  assert.equal(defaultConfig.banditCount,36);
  assert.equal(defaultConfig.banditInitialActiveFraction,1);
  assert.equal(defaultConfig.baseDeploymentKm,45);
  assert.equal(defaultConfig.outpostDeploymentKm,34);
  assert.equal(defaultConfig.scoutSiteCampSearchKm,35);
  assert.equal(defaultConfig.outpostCampSearchKm,25);
  assert.equal(defaultConfig.scoutTravelCostPerKm,.03);
  assert.equal(defaultConfig.patrolTravelCostPerKm,.04);
  assert.deepEqual(defaultEconomyConfig(),{
    unitCosts:{scout:{currency:5},patrol:{currency:6}},baitCost:{currency:5},towerCost:{currency:15,hide:30,lumber:20},
    priceMultipliers:{scout:1.15,patrol:1.2,tower:1.4},
  });
  assert.deepEqual(exampleTeams().map(team=>[team.id,team.color,team.displayName]),[
    ["cervena","#dc2626","Červený tým"],
    ["zluta","#eab308","Žlutý tým"],
    ["modra","#2563eb","Modrý tým"],
    ["zelena","#16a34a","Zelený tým"],
    ["oranzova","#ea580c","Oranžový tým"],
    ["fialova","#9333ea","Fialový tým"],
  ]);
});

test("every mobile order charges the full unit price and construction is immediate",async()=>{
  const {engine}=await createEngine({banditCount:0});
  await engine.start();
  await engine.configureEconomy({
    economy:{unitCosts:{scout:{currency:12},patrol:{currency:18}},baitCost:{currency:7},towerCost:{hide:20,lumber:10},priceMultipliers:{scout:1,patrol:1,tower:1}},
    scoutTravelProvisionsPerKm:.12,patrolTravelProvisionsPerKm:.14,
  });
  const firstScout=await engine.dispatchScout("modra","base-modra","N1",1);
  assert.ok(engine.state.units.some(unit=>unit.id===firstScout.unitId));
  assert.equal(engine.resourceStorageForTeam("modra").silver,243);
  const secondScout=await engine.dispatchScout("modra","base-modra","S1",1);
  assert.ok(engine.state.units.some(unit=>unit.id===secondScout.unitId));
  assert.equal(engine.resourceStorageForTeam("modra").silver,231);
  const beforeProvisions=engine.resourceStorageForTeam("modra").provisions;
  const mission=await engine.dispatchPatrol("modra","base-modra",["E1"]);
  assert.equal(engine.resourceStorageForTeam("modra").provisions,beforeProvisions-mission.travelCost);
  assert.equal(engine.resourceStorageForTeam("modra").silver,213);
  const beforeHide=engine.resourceStorageForTeam("modra").hide; const beforeLumber=engine.resourceStorageForTeam("modra").lumber;
  const outpost=await engine.dispatchConstruction("modra","base-modra","E1");
  assert.ok(engine.state.stations.some(station=>station.id===outpost.id));
  assert.equal(engine.resourceStorageForTeam("modra").hide,beforeHide-20);
  assert.equal(engine.resourceStorageForTeam("modra").lumber,beforeLumber-10);
  assert.equal(engine.resourceStorageForTeam("cervena").provisions,255,"blue spending must not affect red storage");
});

test("prices progress independently for each team and purchase type",async()=>{
  const {engine}=await createEngine({banditCount:0});
  await engine.start();
  assert.equal(engine.quoteScout("modra","base-modra","N1",1).resourceCost.currency,5);
  await engine.dispatchScout("modra","base-modra","N1",1);
  assert.equal(engine.quoteScout("modra","base-modra","S1",1).resourceCost.currency,6);
  await engine.dispatchScout("modra","base-modra","S1",1);
  assert.equal(engine.quoteScout("modra","base-modra","E1",1).resourceCost.currency,7);
  assert.equal(engine.quoteScout("cervena","base-cervena","N1",1).resourceCost.currency,5,"another team starts at the base price");

  assert.equal(engine.quotePatrol("modra","base-modra",["N1"]).resourceCost.currency,6);
  await engine.dispatchPatrol("modra","base-modra",["N1"]);
  assert.equal(engine.quotePatrol("modra","base-modra",["S1"]).resourceCost.currency,7);

  const firstTowerQuote=engine.quoteConstruction("modra","base-modra","E1");
  assert.deepEqual(firstTowerQuote.resourceCost,{currency:15,hide:30,lumber:20});
  const outpost=await engine.dispatchConstruction("modra","base-modra","E1");
  assert.deepEqual(engine.quoteConstruction("modra",outpost.id,"E2").resourceCost,{currency:21,hide:42,lumber:28});
});

test("DEPO chest syncs reserve orders until physical withdrawals are confirmed",async()=>{
  const {engine}=await createEngine({banditCount:0});
  const physical={provisions:100,silver:100,hide:100,lumber:100};
  await engine.syncResourceChest("modra","depo_modra",2,physical);
  await engine.start();
  await engine.dispatchScout("modra","base-modra","C",1);
  assert.equal(engine.resourceStorageForTeam("modra").silver,95);
  assert.equal(engine.state.resourceWithdrawals.length,1);
  await engine.syncResourceChest("modra","depo_modra",2,physical);
  assert.equal(engine.resourceStorageForTeam("modra").silver,95,"an unchanged physical report must not release a reservation");
  const withdrawal=engine.state.resourceWithdrawals[0]!;
  const after={...physical,silver:95};
  await assert.rejects(
    ()=>engine.confirmResourceWithdrawal("modra","depo_modra",withdrawal.id,2,physical),
    /Invalid withdrawal revision/,
  );
  await assert.rejects(
    ()=>engine.confirmResourceWithdrawal("modra","depo_modra",withdrawal.id,3,physical),
    /does not match/,
  );
  assert.equal(engine.state.resourceWithdrawals.length,1,"invalid confirmation must remain queued");
  await engine.confirmResourceWithdrawal("modra","depo_modra",withdrawal.id,3,after);
  assert.equal(engine.state.resourceWithdrawals.length,0);
  assert.deepEqual(engine.resourceStorageForTeam("modra"),after);

  await engine.dispatchScout("modra","base-modra","C",1);
  const retriedWithdrawal=engine.state.resourceWithdrawals[0]!;
  const afterRetry={...after,silver:after.silver-6};
  await engine.syncResourceChest("modra","depo_modra",4,afterRetry);
  assert.equal(engine.state.resourceWithdrawals.some(item=>item.id===retriedWithdrawal.id),false,
    "a post-deduction HELLO must safely complete a confirmation lost in transit");
  assert.deepEqual(engine.resourceStorageForTeam("modra"),afterRetry);
  await engine.syncResourceChest("modra","depo_modra",5,{...afterRetry,silver:5});
  assert.equal(engine.resourceStorageForTeam("modra").silver,5,"local empty-card withdrawals must update the mirror");
  await assert.rejects(()=>engine.syncResourceChest("modra","depo_other",5,after),/at most one DEPO/);
});

test("spotted reports are queued once for the team's DEPO popup",async()=>{
  const {engine}=await createEngine({banditCount:0});
  await engine.start();
  const mission=await engine.dispatchPatrol("modra","base-modra",["E2"]);
  const campArrival=mission.segments.find(segment=>segment.toNodeId==="E2")!.endMinute;
  await engine.tick(campArrival-engine.state.simMinute);
  await engine.tick(mission.endsAtMinute-engine.state.simMinute);
  const notifications=depoNotifications(engine.state,"modra");
  assert.equal(notifications.length,1);
  const webReport=engine.teamView("modra").reports[0]!;
  assert.equal(notifications[0]!.titleCs,webReport.titleCs);
  assert.equal(notifications[0]!.bodyCs,webReport.bodyCs);
  await engine.acknowledgeDepoNotification("modra","depo_modra",notifications[0]!.id);
  assert.deepEqual(depoNotifications(engine.state,"modra"),[]);
  assert.equal(depoNotifications(engine.state,"cervena").length,0,"private spotting alerts must not cross teams");
});

test("patrol is locked, priced for its closed route, discovers camp, and reports on return", async () => {
  const { engine } = await createEngine({ banditCount: 0 });
  await engine.start();
  const mission=await engine.dispatchPatrol("modra","base-modra",["E2"]);

  assert.deepEqual(mission.routeNodeIds, ["C", "E1", "E2", "E1", "C"]);
  assert.equal(mission.travelCost,4);
  assert.ok(engine.teamView("modra").units.some(unit=>unit.id===mission.unitId));

  const campArrival=mission.segments.find(segment=>segment.toNodeId==="E2")!.endMinute;
  await engine.tick(campArrival-engine.state.simMinute);
  assert.equal(engine.state.discoveries.length, 1);
  assert.equal(engine.teamView("modra").reports.length, 0, "mobile discovery stays buffered");

  await engine.tick(mission.endsAtMinute-engine.state.simMinute);
  assert.equal(engine.teamView("modra").units.some(unit=>unit.id===mission.unitId),false,"single-use unit is removed on return");
  assert.match(engine.teamView("modra").reports[0]?.bodyCs ?? "", /nalezeno hledané ležení/);
});

test("scout enforces its stay limit and produces a negative debrief",async()=>{
  const { engine } = await createEngine({ banditCount: 0 }, "W2");
  await engine.start();
  await assert.rejects(()=>engine.dispatchScout("modra","base-modra","E1",361),/stay exceeds limit/);
  const mission=await engine.dispatchScout("modra","base-modra","E1",60);
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  const report = engine.teamView("modra").reports.at(-1);
  assert.match(report?.bodyCs ?? "", /nebylo nic podezřelého/);
});

test("scout observes nothing while travelling and starts observing on site",async()=>{
  const config=structuredClone(defaultConfig); config.banditCount=0; config.scoutSiteCampSearchKm=0;
  const teams=exampleTeams(); const blue=teams.find(team=>team.id==="modra")!;
  blue.detectionCurves.scoutTravel=[{distanceKm:0,probabilityPerHour:1},{distanceKm:100,probabilityPerHour:1}];
  blue.detectionCurves.scout=[{distanceKm:0,probabilityPerHour:1},{distanceKm:100,probabilityPerHour:1}];
  const engine=await MatchEngine.create({id:"scout-detection-mode",seed:"seed",map:syntheticMap,config,teams,campNodeId:"W2"},async()=>undefined);
  await fund(engine);
  await engine.start();
  const mission=await engine.dispatchScout("modra","base-modra","N1",60);
  engine.state.bandits.push({teamId:"modra",banditId:"test-bandit",index:0,destinationNodeId:"C",routeNodeIds:["C"],segments:[{fromNodeId:"C",toNodeId:"C",startMinute:engine.state.simMinute,endMinute:mission.endsAtMinute+100,mode:"pause"}],startsAtMinute:engine.state.simMinute,endsAtMinute:mission.endsAtMinute+100});
  const arrival=mission.segments.find(segment=>segment.mode==="site")!.startMinute;
  await engine.tick(arrival-engine.state.simMinute);
  const observations=()=>engine.state.missions.find(candidate=>candidate.id===mission.id)!.bufferedObservations;
  assert.equal(observations().length,0,"moving scout must not observe even at the base with a guaranteed travel curve");
  await engine.tick(1);
  assert.equal(observations().length,1,"stationary scout must switch to the site curve");
});

test("scout cannot discover a camp that it only passes during its journey",async()=>{
  const {engine}=await createEngine({banditCount:0,scoutSiteCampSearchKm:0},"E1");
  await engine.start();
  const mission=await engine.dispatchScout("modra","base-modra","E2",1);
  await engine.tick(mission.endsAtMinute-engine.state.simMinute);
  assert.equal(engine.state.discoveries.length,0);
  assert.match(engine.teamView("modra").reports.at(-1)?.bodyCs??"",/nebylo nic podezřelého/);
});

test("construction respects road deployment range and activates an outpost immediately",async()=>{
  const { engine } = await createEngine({ banditCount: 0, baseDeploymentKm: 25 }, "W2");
  await engine.start();
  await assert.rejects(()=>engine.dispatchConstruction("modra","base-modra","E2"),/deployment range/);
  await assert.rejects(()=>engine.dispatchScout("modra","base-modra","E2",1),/deployment range/);
  await assert.rejects(()=>engine.dispatchPatrol("modra","base-modra",["E2"]),/deployment range/);
  const outpost=await engine.dispatchConstruction("modra","base-modra","E1");
  assert.ok(engine.teamView("modra").stations.some(station=>station.id===outpost.id));
  assert.equal(outpost.activeAtMinute,engine.state.simMinute);
  assert.equal(engine.teamView("modra").units.length,0);
  await engine.dispatchScout("modra",outpost.id,"E2",1);
});

test("team projections do not expose other teams, bandits, camp, or buffered observations", async () => {
  const { engine } = await createEngine({ banditCount: 0 });
  await engine.start();
  await engine.dispatchPatrol("cervena","base-cervena",["E2"]);
  const blue = engine.teamView("modra");
  assert.equal(blue.units.some((unit) => unit.teamId === "cervena"), false);
  assert.equal(blue.missions.some((mission) => mission.teamId === "cervena"), false);
  assert.equal("campNodeId" in blue, false);
  assert.equal("bandits" in blue, false);
  assert.equal("earliestDiscoveryMinute" in blue, false);
});

test("team reports strip structured coordinates", async () => {
  const config = structuredClone(defaultConfig);
  config.banditCount = 1;
  config.defaultDetectionCurves.base = [{ distanceKm: 0, probabilityPerHour: 1 }, { distanceKm: 100, probabilityPerHour: 1 }];
  const teams = exampleTeams();
  teams.forEach((team) => { team.detectionCurves.base = structuredClone(config.defaultDetectionCurves.base); });
  const events: DomainEvent[] = [];
  const engine = await MatchEngine.create({id:"privacy",seed:"seed",map:syntheticMap,config,teams,campNodeId:"E2"},async event=>{events.push(event);});
  await fund(engine);
  await engine.start();
  await engine.tick(1);
  const report = engine.teamView("modra").reports[0];
  assert.ok(report);
  assert.deepEqual(Object.keys(report.structured), ["kind"]);
});

test("a configured share of bandits starts partway through its first journey",async()=>{
  const {engine}=await createEngine({banditCount:6,banditInitialActiveFraction:.5});
  await engine.start();
  const now=engine.state.simMinute;
  const blueJourneys=engine.state.bandits.filter(journey=>journey.teamId==="modra");
  const redJourneys=engine.state.bandits.filter(journey=>journey.teamId==="cervena");
  const alreadyTravelling=blueJourneys.filter(journey=>journey.startsAtMinute<now);
  const awaitingDeparture=blueJourneys.filter(journey=>journey.startsAtMinute>now);
  assert.equal(engine.state.bandits.length,36);
  assert.deepEqual(blueJourneys.map(journey=>[journey.destinationNodeId,journey.startsAtMinute]),redJourneys.map(journey=>[journey.destinationNodeId,journey.startsAtMinute]));
  assert.equal(alreadyTravelling.length,3);
  assert.equal(awaitingDeparture.length,3);
  assert.ok(alreadyTravelling.every(journey=>journey.endsAtMinute>now&&journey.segments.some(segment=>segment.startMinute<=now&&segment.endMinute>=now)));
  assert.deepEqual(awaitingDeparture.map(journey=>journey.startsAtMinute-now),[20,40,60]);
});

test("default initial bandits begin at distributed nodes and return toward camp",async()=>{
  const {engine}=await createEngine({banditCount:20,banditInitialActiveFraction:1});
  await engine.start();
  const now=engine.state.simMinute;
  const sampleMinute=now+1;
  const journeys=engine.state.bandits.filter(journey=>journey.teamId==="modra");
  const campDistances=shortestDistances(engine.state.map,engine.state.campNodeId);
  assert.equal(journeys.length,20);
  assert.ok(journeys.every(journey=>journey.startsAtMinute<now&&journey.endsAtMinute>now));
  assert.ok(journeys.every(journey=>journey.segments.find(segment=>segment.startMinute<=sampleMinute&&segment.endMinute>=sampleMinute)?.mode==="travel"));
  assert.ok(journeys.every(journey=>journey.routeNodeIds[0]===journey.destinationNodeId&&journey.routeNodeIds.at(-1)===engine.state.campNodeId));
  assert.ok(journeys.every(journey=>{
    const segment=journey.segments.find(candidate=>candidate.startMinute<=sampleMinute&&candidate.endMinute>=sampleMinute)!;
    return (campDistances.get(segment.toNodeId)??Infinity)<(campDistances.get(segment.fromNodeId)??Infinity);
  }),"every initially active bandit should be moving closer to camp");
  assert.ok(journeys.every(journey=>banditTravelCondition(journey,sampleMinute)==="weary"));
  assert.ok(new Set(journeys.map(journey=>journey.segments.find(segment=>segment.startMinute<=sampleMinute&&segment.endMinute>=sampleMinute)?.toNodeId)).size>1,"initial positions should cover multiple road waypoints");
  assert.ok(new Set(journeys.map(journey=>journey.destinationNodeId)).size>1,"initial bandits should cover multiple routes");
});

test("bandit condition distinguishes outward and returning journey legs",async()=>{
  const {engine}=await createEngine({banditCount:1,banditInitialActiveFraction:0});
  await engine.start();
  const journey=engine.state.bandits.find(candidate=>candidate.teamId==="modra")!;
  const pauseIndex=journey.segments.findIndex(segment=>segment.mode==="pause");
  const outward=journey.segments[0]!;
  const pause=journey.segments[pauseIndex]!;
  const returning=journey.segments[pauseIndex+1]!;
  const midpoint=(segment:typeof outward)=>(segment.startMinute+segment.endMinute)/2;
  assert.equal(banditTravelCondition(journey,midpoint(outward)),"fresh");
  assert.equal(banditTravelCondition(journey,midpoint(pause)),undefined);
  assert.equal(banditTravelCondition(journey,midpoint(returning)),"weary");
});

test("bandit reports turn journey condition into a player-facing clue",async()=>{
  const {engine}=await createEngine({banditCount:0});
  const report=(travelCondition?:"fresh"|"weary")=>immediateObservationReport(engine.state,"report","modra","Pozorovatelna",{
    id:"observation",observedAtMinute:engine.state.simMinute,nodeId:"N1",direction:"na sever",kind:"bandit",...(travelCondition?{travelCondition}:{}),
  }).bodyCs;
  assert.match(report("fresh"),/odpočatě a čerstvě zásobený/);
  assert.match(report("weary"),/unaveně a zaprášeně z dlouhé cesty/);
  assert.doesNotMatch(report(),/odpočatě|unaveně/);
  const roadReport=immediateObservationReport(engine.state,"road-report","modra","Pozorovatelna",{
    id:"road-observation",observedAtMinute:engine.state.simMinute,nodeId:"N1",direction:"na východ",kind:"bandit",
    travelCondition:"fresh",roadFromNodeId:"N1",roadToNodeId:"E1",
  }).bodyCs;
  assert.match(roadReport,/na cestě mezi čtverci [A-Z][0-9]+ a [A-Z][0-9]+/);
});

test("initial returning-bandit sightings sometimes include only truthful weary clues",async()=>{
  const config=structuredClone(defaultConfig);
  config.banditCount=8;
  config.banditInitialActiveFraction=1;
  config.defaultDetectionCurves.base=[{distanceKm:0,probabilityPerHour:1},{distanceKm:1_000,probabilityPerHour:1}];
  const teams=exampleTeams();
  teams.forEach(team=>{team.detectionCurves.base=structuredClone(config.defaultDetectionCurves.base);});
  const engine=await MatchEngine.create({id:"condition-clues",seed:"condition-seed",map:syntheticMap,config,teams,campNodeId:"E2"},async()=>undefined);
  await engine.start();
  await engine.tick(1);
  const observations=engine.state.reports.map(report=>report.structured.observation as {travelCondition?:string;roadFromNodeId?:string;roadToNodeId?:string});
  const clues=observations.filter(observation=>observation.travelCondition!==undefined);
  assert.ok(clues.length>0&&clues.length<observations.length,"some but not every sighting should carry a condition clue");
  assert.ok(clues.every(observation=>observation.travelCondition==="weary"));
  assert.ok(observations.every(observation=>observation.roadFromNodeId&&observation.roadToNodeId));
});

test("an active bait redirects the next scheduled bandit once and is replayable",async()=>{
  const {engine,events}=await createEngine({banditCount:2,banditInitialActiveFraction:0});
  await engine.start();
  const originalBlue=engine.state.bandits.find(journey=>journey.teamId==="modra"&&journey.banditId==="bandit-1")!;
  const matchingRed=engine.state.bandits.find(journey=>journey.teamId==="cervena"&&journey.banditId==="bandit-1")!;
  assert.equal(originalBlue.destinationNodeId,matchingRed.destinationNodeId);
  assert.deepEqual(originalBlue.routeNodeIds,matchingRed.routeNodeIds);
  assert.deepEqual(engine.quoteBait("modra","base-modra","E1").resourceCost,{provisions:1,currency:5});
  const bait=await engine.dispatchBait("modra","base-modra","E1");
  assert.deepEqual(engine.quoteBait("cervena","base-cervena","C").resourceCost,{currency:5});
  assert.equal(engine.resourceStorageForTeam("modra").silver,250);
  assert.equal(engine.resourceStorageForTeam("modra").provisions,254);

  const storedBait=engine.state.baits.find(candidate=>candidate.id===bait.id)!;
  const redirected=engine.state.bandits.find(journey=>journey.teamId==="modra"&&journey.banditId==="bandit-1")!;
  const untouched=engine.state.bandits.find(journey=>journey.teamId==="cervena"&&journey.banditId==="bandit-1")!;
  assert.equal(storedBait.status,"consumed");
  assert.equal(redirected.destinationNodeId,"E1");
  assert.equal(redirected.baitId,storedBait.id);
  assert.equal(untouched.destinationNodeId,matchingRed.destinationNodeId);
  assert.equal(untouched.baitId,undefined);
  assert.deepEqual(replayEvents(events),engine.state);
});

test("a logical bandit waits for every team copy before starting its next journey",async()=>{
  const {engine}=await createEngine({banditCount:1,banditInitialActiveFraction:0,banditRestMinutes:[30,30]});
  await engine.start();
  const now=engine.state.simMinute;
  const blue=engine.state.bandits.find(journey=>journey.teamId==="modra")!;
  const red=engine.state.bandits.find(journey=>journey.teamId==="cervena")!;
  for (const journey of engine.state.bandits) journey.endsAtMinute=now+1;
  red.endsAtMinute=now+3;

  await engine.tick(1);
  assert.ok(engine.state.bandits.every(journey=>journey.index===0),"the first returning copy must wait");
  await engine.tick(2);
  const nextBlue=engine.state.bandits.find(journey=>journey.teamId==="modra")!;
  const nextRed=engine.state.bandits.find(journey=>journey.teamId==="cervena")!;
  assert.equal(nextBlue.index,1);
  assert.equal(nextRed.index,1);
  assert.equal(nextBlue.startsAtMinute,now+33);
  assert.equal(nextRed.startsAtMinute,nextBlue.startsAtMinute);
  assert.equal(nextBlue.destinationNodeId,nextRed.destinationNodeId);
  assert.deepEqual(nextBlue.routeNodeIds,nextRed.routeNodeIds);
});

test("admin can manage logical bandits while they are in recovery and replay the changes",async()=>{
  const {engine,events}=await createEngine({banditCount:1,banditInitialActiveFraction:0,banditRestMinutes:[30,30]});
  await engine.start();
  const now=engine.state.simMinute;
  const scheduled=engine.state.bandits.filter(journey=>journey.banditId==="bandit-1");
  assert.equal(scheduled.length,engine.state.teams.length);
  assert.ok(scheduled.every(journey=>journey.startsAtMinute>now));

  await engine.dispatchRecoveringBanditNow("bandit-1");
  const dispatched=engine.state.bandits.filter(journey=>journey.banditId==="bandit-1");
  assert.ok(dispatched.every(journey=>journey.startsAtMinute===now));
  assert.deepEqual(dispatched.map(journey=>journey.destinationNodeId),scheduled.map(journey=>journey.destinationNodeId));
  await assert.rejects(()=>engine.removeRecoveringBandit("bandit-1"),/not in recovery/);

  const addedId=await engine.addBanditToRecovery();
  const added=engine.state.bandits.filter(journey=>journey.banditId===addedId);
  assert.equal(added.length,engine.state.teams.length);
  assert.ok(added.every(journey=>journey.startsAtMinute===now+30));
  assert.equal(new Set(added.map(journey=>journey.destinationNodeId)).size,1);
  await engine.removeRecoveringBandit(addedId);
  assert.equal(engine.state.bandits.some(journey=>journey.banditId===addedId),false);
  assert.deepEqual(replayEvents(events),engine.state);
});

test("domain events replay into the same durable state", async () => {
  const { engine, events } = await createEngine({ banditCount: 0 });
  await engine.setTeamResourceStorage("cervena",{provisions:1,silver:2,hide:4,lumber:6});
  await engine.start();
  const mission=await engine.dispatchScout("modra","base-modra","N1",0);
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  const replayed = replayEvents(events);
  assert.deepEqual(replayed, engine.state);
});

test("legacy shared storage is copied into every team inventory on recovery",async()=>{
  const {engine}=await createEngine({banditCount:0});
  const legacy=structuredClone(engine.state) as Omit<MatchState,"resourceStorageByTeam">&{resourceStorageByTeam?:MatchState["resourceStorageByTeam"]};
  delete legacy.resourceStorageByTeam;
  legacy.resourceStorage={provisions:9,silver:8,gold:7,stone:6,cut_stone:5,lumber:4,hardwood:3} as unknown as MatchState["resourceStorage"];
  const recovered=MatchEngine.recover(legacy as MatchState,async()=>undefined,1);
  for (const team of recovered.state.teams) assert.deepEqual(recovered.resourceStorageForTeam(team.id),{provisions:9,silver:15,hide:11,lumber:7});
});

test("movement speeds are configurable and durable only during preparation", async () => {
  const { engine, events } = await createEngine({ banditCount: 0 });
  const speeds={scout:24,patrol:18,bandit:20};

  assert.deepEqual(engine.state.config.speedKmPerHour,defaultMovementSpeedsForMap(syntheticMap));
  await engine.configureMovementSpeeds(speeds);
  assert.deepEqual(engine.state.config.speedKmPerHour, speeds);
  assert.deepEqual(replayEvents(events).config.speedKmPerHour, speeds);
  await assert.rejects(
    () => engine.configureMovementSpeeds({ ...speeds, scout: 0 }),
    /between 1 and 500/,
  );

  await engine.start();
  await assert.rejects(() => engine.configureMovementSpeeds(speeds), /phase draft/);
});
