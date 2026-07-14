import assert from "node:assert/strict";
import test from "node:test";
import { MatchEngine, replayEvents } from "../domain/engine.js";
import { defaultMovementSpeedsForMap } from "../domain/map-config.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import type { DomainEvent, GameConfig, MatchState } from "../domain/types.js";

async function fund(engine:MatchEngine) {
  for (const team of engine.state.teams) await engine.depositResources(team.id,`test_depo_${team.id}`,"04A1B2C3",1,{provisions:255,silver:255,gold:255,stone:255,cut_stone:255,lumber:255,hardwood:255});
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
  assert.equal(defaultConfig.banditCount,120);
  assert.equal(defaultConfig.banditInitialActiveFraction,1);
  assert.deepEqual(exampleTeams().map(team=>[team.id,team.color,team.displayName]),[
    ["cervena","#dc2626","Červený tým"],
    ["zluta","#eab308","Žlutý tým"],
    ["modra","#2563eb","Modrý tým"],
    ["zelena","#16a34a","Zelený tým"],
    ["oranzova","#ea580c","Oranžový tým"],
    ["fialova","#9333ea","Fialový tým"],
  ]);
});

test("runtime economy charges storage atomically and premium payment creates premium units",async()=>{
  const {engine}=await createEngine({banditCount:0});
  await engine.start();
  await engine.configureEconomy({
    economy:{recruitmentCosts:{scout:{currency:12},patrol:{currency:18},builder:{}},towerCost:{stone:20,lumber:10}},
    scoutTravelProvisionsPerKm:{basic:.08,advanced:.12},patrolTravelProvisionsPerKm:{basic:.1,advanced:.14},builderTravelProvisionsPerKm:.12,
  });
  const advanced=await engine.recruit("modra","scout","advanced");
  assert.equal(advanced.tierId,"advanced");
  assert.equal(engine.resourceStorageForTeam("modra").gold,243);
  const standard=await engine.recruit("modra","scout","basic");
  assert.equal(standard.tierId,"basic");
  assert.equal(engine.resourceStorageForTeam("modra").silver,243);
  const beforeProvisions=engine.resourceStorageForTeam("modra").provisions;
  const mission=await engine.dispatchPatrol("modra","patrol-modra-1",["E1"]);
  assert.equal(engine.resourceStorageForTeam("modra").provisions,beforeProvisions-mission.travelCost);
  const beforeStone=engine.resourceStorageForTeam("modra").stone; const beforeLumber=engine.resourceStorageForTeam("modra").lumber;
  await engine.dispatchConstruction("modra","builder-modra-1","E1");
  assert.equal(engine.resourceStorageForTeam("modra").stone,beforeStone-20);
  assert.equal(engine.resourceStorageForTeam("modra").lumber,beforeLumber-10);
  assert.equal(engine.resourceStorageForTeam("cervena").provisions,255,"blue spending must not affect red storage");
});

test("patrol is locked, priced for its closed route, discovers camp, and reports on return", async () => {
  const { engine } = await createEngine({ banditCount: 0 });
  await engine.start();
  const mission = await engine.dispatchPatrol("modra", "patrol-modra-1", ["E2"]);

  assert.deepEqual(mission.routeNodeIds, ["C", "E1", "E2", "E1", "C"]);
  assert.equal(mission.travelCost, 8);
  assert.equal(engine.teamView("modra").units.find((unit) => unit.id === "patrol-modra-1")?.status, "mission");

  const campArrival=mission.segments.find(segment=>segment.toNodeId==="E2")!.endMinute;
  await engine.tick(campArrival-engine.state.simMinute);
  assert.equal(engine.state.discoveries.length, 1);
  assert.equal(engine.teamView("modra").reports.length, 0, "mobile discovery stays buffered");

  await engine.tick(mission.endsAtMinute-engine.state.simMinute);
  assert.equal(engine.teamView("modra").units.find((unit) => unit.id === "patrol-modra-1")?.status, "available");
  assert.match(engine.teamView("modra").reports[0]?.bodyCs ?? "", /nalezeno hledané ležení/);
});

test("scout enforces tier stay limit and produces a negative debrief", async () => {
  const { engine } = await createEngine({ banditCount: 0 }, "W2");
  await engine.start();
  await assert.rejects(() => engine.dispatchScout("modra", "scout-modra-1", "E1", 121), /tier limit/);
  const mission = await engine.dispatchScout("modra", "scout-modra-1", "E1", 60);
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  const report = engine.teamView("modra").reports.at(-1);
  assert.match(report?.bodyCs ?? "", /nebylo nic podezřelého/);
});

test("scout observes nothing while travelling and starts observing on site",async()=>{
  const config=structuredClone(defaultConfig); config.banditCount=0;
  const teams=exampleTeams(); const blue=teams.find(team=>team.id==="modra")!;
  blue.detectionCurves.scoutTravel=[{distanceKm:0,probabilityPerHour:1},{distanceKm:100,probabilityPerHour:1}];
  blue.detectionCurves.scout=[{distanceKm:0,probabilityPerHour:1},{distanceKm:100,probabilityPerHour:1}];
  const engine=await MatchEngine.create({id:"scout-detection-mode",seed:"seed",map:syntheticMap,config,teams,campNodeId:"W2"},async()=>undefined);
  await fund(engine);
  await engine.start();
  const mission=await engine.dispatchScout("modra","scout-modra-1","N1",60);
  engine.state.bandits.push({teamId:"modra",banditId:"test-bandit",index:0,destinationNodeId:"C",routeNodeIds:["C"],segments:[{fromNodeId:"C",toNodeId:"C",startMinute:engine.state.simMinute,endMinute:mission.endsAtMinute+100,mode:"pause"}],startsAtMinute:engine.state.simMinute,endsAtMinute:mission.endsAtMinute+100});
  const arrival=mission.segments.find(segment=>segment.mode==="site")!.startMinute;
  await engine.tick(arrival-engine.state.simMinute);
  const observations=()=>engine.state.missions.find(candidate=>candidate.id===mission.id)!.bufferedObservations;
  assert.equal(observations().length,0,"moving scout must not observe even at the base with a guaranteed travel curve");
  await engine.tick(1);
  assert.equal(observations().length,1,"stationary scout must switch to the site curve");
});

test("scout cannot discover a camp that it only passes during its journey",async()=>{
  const {engine}=await createEngine({banditCount:0},"E1");
  await engine.start();
  const mission=await engine.dispatchScout("modra","scout-modra-1","E2",1);
  await engine.tick(mission.endsAtMinute-engine.state.simMinute);
  assert.equal(engine.state.discoveries.length,0);
  assert.match(engine.teamView("modra").reports.at(-1)?.bodyCs??"",/nebylo nic podezřelého/);
});

test("construction respects road deployment range and activates an outpost before builder return", async () => {
  const { engine } = await createEngine({ banditCount: 0, baseDeploymentKm: 25 }, "W2");
  await engine.start();
  await assert.rejects(() => engine.dispatchConstruction("modra", "builder-modra-1", "E2"), /deployment range/);
  const mission = await engine.dispatchConstruction("modra", "builder-modra-1", "E1");
  const build = mission.segments.find((segment) => segment.mode === "build")!;
  await engine.tick(build.endMinute - engine.state.simMinute);
  assert.ok(engine.teamView("modra").stations.some((station) => station.id === mission.outpostId));
  assert.equal(engine.teamView("modra").units.find((unit) => unit.id === "builder-modra-1")?.status, "mission");
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  assert.equal(engine.teamView("modra").units.find((unit) => unit.id === "builder-modra-1")?.status, "available");
});

test("team projections do not expose other teams, bandits, camp, or buffered observations", async () => {
  const { engine } = await createEngine({ banditCount: 0 });
  await engine.start();
  await engine.dispatchPatrol("cervena", "patrol-cervena-1", ["E2"]);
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

test("default initial bandits begin at geographically distributed route waypoints",async()=>{
  const {engine}=await createEngine({banditCount:20,banditInitialActiveFraction:1});
  await engine.start();
  const now=engine.state.simMinute;
  const journeys=engine.state.bandits.filter(journey=>journey.teamId==="modra");
  assert.equal(journeys.length,20);
  assert.ok(journeys.every(journey=>journey.startsAtMinute<now&&journey.endsAtMinute>now));
  assert.ok(journeys.every(journey=>journey.segments.find(segment=>segment.startMinute<=now&&segment.endMinute>=now)?.mode==="travel"));
  assert.ok(new Set(journeys.map(journey=>journey.segments.find(segment=>segment.startMinute<=now&&segment.endMinute>=now)?.toNodeId)).size>1,"initial positions should cover multiple road waypoints");
  assert.ok(new Set(journeys.map(journey=>journey.destinationNodeId)).size>1,"initial bandits should cover multiple routes");
});

test("an active bait redirects the next scheduled bandit once and is replayable",async()=>{
  const {engine,events}=await createEngine({banditCount:2,banditInitialActiveFraction:0,constructionMinutes:0});
  await engine.start();
  const originalBlue=engine.state.bandits.find(journey=>journey.teamId==="modra"&&journey.banditId==="bandit-1")!;
  const matchingRed=engine.state.bandits.find(journey=>journey.teamId==="cervena"&&journey.banditId==="bandit-1")!;
  assert.equal(originalBlue.destinationNodeId,matchingRed.destinationNodeId);
  assert.deepEqual(originalBlue.routeNodeIds,matchingRed.routeNodeIds);
  const mission=await engine.dispatchBait("modra","builder-modra-1","C");
  assert.equal(engine.quoteBait("cervena","builder-cervena-1","C").travelCost,0);
  await engine.tick(1);

  const bait=engine.state.baits.find(candidate=>candidate.id===mission.baitId)!;
  const redirected=engine.state.bandits.find(journey=>journey.teamId==="modra"&&journey.banditId==="bandit-1")!;
  const untouched=engine.state.bandits.find(journey=>journey.teamId==="cervena"&&journey.banditId==="bandit-1")!;
  assert.equal(bait.status,"consumed");
  assert.equal(redirected.destinationNodeId,"C");
  assert.equal(redirected.baitId,bait.id);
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
  await engine.setTeamResourceStorage("cervena",{provisions:1,silver:2,gold:3,stone:4,cut_stone:5,lumber:6,hardwood:7});
  await engine.start();
  const mission = await engine.dispatchScout("modra", "scout-modra-1", "N1", 0);
  await engine.tick(mission.endsAtMinute - engine.state.simMinute);
  const replayed = replayEvents(events);
  assert.deepEqual(replayed, engine.state);
});

test("legacy shared storage is copied into every team inventory on recovery",async()=>{
  const {engine}=await createEngine({banditCount:0});
  const legacy=structuredClone(engine.state) as Omit<MatchState,"resourceStorageByTeam">&{resourceStorageByTeam?:MatchState["resourceStorageByTeam"]};
  delete legacy.resourceStorageByTeam;
  legacy.resourceStorage={provisions:9,silver:8,gold:7,stone:6,cut_stone:5,lumber:4,hardwood:3};
  const recovered=MatchEngine.recover(legacy as MatchState,async()=>undefined,1);
  for (const team of recovered.state.teams) assert.deepEqual(recovered.resourceStorageForTeam(team.id),legacy.resourceStorage);
});

test("movement speeds are configurable and durable only during preparation", async () => {
  const { engine, events } = await createEngine({ banditCount: 0 });
  const speeds = { scout: 24, patrol: 18, builder: 12, bandit: 20 };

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
