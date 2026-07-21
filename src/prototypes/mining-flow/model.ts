/**
 * PROTOTYPE — throw away after the physical economy question is answered.
 *
 * Question: given real players, travel, shared mine queues, card capacity, and
 * the firmware's per-mine/per-card session state, how many resources reach each
 * team during a two-hour game, and what human/box bottlenecks form?
 */

export const resourceKinds=["provisions","silver","hide","lumber"] as const;
export type ResourceKind=typeof resourceKinds[number];
export const statKinds=["strength","intelligence","agility","luck"] as const;
export type StatKind=typeof statKinds[number];

export interface MiningPrototypeConfig {
  teams:number;
  viablePlayersPerTeam:number;
  runnersPerTeam:number;
  durationSeconds:number;
  oneWayTravelSeconds:number;
  depoSeconds:number;
  minesPerResource:number;
  trials:number;
  strength:number;
  intelligence:number;
  agility:number;
  luck:number;
  pityYield:boolean;
  balanceProfile:"legacy"|"candidate"|"inflated";
  upgradePolicy:"none"|"balanced"|"concentrated"|"strength-luck";
  upgradeMaxLevel:number;
  upgradeUntilSeconds:number;
}

export interface MiningDeposit {
  atSeconds:number;
  resources:Record<ResourceKind,number>;
}

interface CardMineRuntime {
  usedSessionSeconds:number;
  committedYields:number;
  recoveryUntil:number;
}

interface Mine {
  resource:ResourceKind;
  availableAt:number;
  busySeconds:number;
  runtimes:Map<string,CardMineRuntime>;
}

interface VisitResult {
  endsAt:number;
  serviceSeconds:number;
  recoveryWaitSeconds:number;
  amount:number;
}

interface Event { at:number; order:number; runner:Runner; kind:"arrive-mine"|"arrive-depo"; mine?:Mine; }
interface Stats { strength:number; intelligence:number; agility:number; luck:number; }
interface Runner extends Stats { id:string; team:number; trip:number; resources:Record<ResourceKind,number>; }

export interface MiningPrototypeSummary {
  resourcesPerTeam:Record<ResourceKind,number>;
  grossResourcesPerTeam:Record<ResourceKind,number>;
  upgradeSpendPerTeam:Record<ResourceKind,number>;
  upgradesPerTeam:Record<StatKind,number>;
  averageFinalStats:Record<StatKind,number>;
  totalPerTeam:number;
  grossTotalPerTeam:number;
  tripsPerTeam:number;
  averageMineQueueSeconds:number;
  p90MineQueueSeconds:number;
  averageRecoveryWaitSeconds:number;
  mineUtilization:number;
  playersRemainingAtPlayArea:number;
  depositsPerTeamByHalfHour:number[];
}

function scaledBonus(range:number,stat:number):number { return Math.floor((range*stat+127)/255); }
function parameters(config:MiningPrototypeConfig,stats:Stats) {
  if (config.balanceProfile==="inflated") return {
    tickIntervalSeconds:Math.max(3,8-Math.max(0,stats.intelligence-1)),
    sessionSeconds:Math.min(120,30+5*Math.max(0,stats.agility-1)),
    recoverySeconds:Math.max(30,120-10*Math.max(0,stats.agility-1)),
    success:.3,
    capacity:Math.min(255,10*2**Math.max(0,stats.strength-1)),
    yieldBase:5,yieldBonusRolls:Math.max(0,stats.luck-1),yieldBonusChance:.3,
  };
  if (config.balanceProfile==="candidate") return {
    tickIntervalSeconds:Math.max(3,8-Math.max(0,stats.intelligence-1)),
    sessionSeconds:Math.min(120,30+5*Math.max(0,stats.agility-1)),
    recoverySeconds:Math.max(30,120-10*Math.max(0,stats.agility-1)),
    success:Math.min(.8,.3+.1*Math.max(0,stats.luck-1)),
    capacity:stats.strength,
    yieldBase:1,yieldBonusRolls:0,yieldBonusChance:0,
  };
  return {
    tickIntervalSeconds:8,
    sessionSeconds:(30_000+scaledBonus(90_000,stats.agility))/1_000,
    recoverySeconds:(120_000-scaledBonus(90_000,stats.agility))/1_000,
    success:(2_000+scaledBonus(6_000,stats.luck))/10_000,
    capacity:stats.strength,
    yieldBase:1,yieldBonusRolls:0,yieldBonusChance:0,
  };
}

function randomGenerator(seed:number) {
  let value=seed>>>0;
  return ()=>{ value=(value+0x6d2b79f5)>>>0; let mixed=value; mixed=Math.imul(mixed^(mixed>>>15),mixed|1); mixed^=mixed+Math.imul(mixed^(mixed>>>7),mixed|61); return ((mixed^(mixed>>>14))>>>0)/0x1_0000_0000; };
}

function emptyResources():Record<ResourceKind,number> {
  return {provisions:0,silver:0,hide:0,lumber:0};
}

function percentile(values:number[],ratio:number):number {
  if (values.length===0) return 0;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*ratio)-1)]!;
}

function mineVisit(config:MiningPrototypeConfig,mine:Mine,runner:Runner,arrivesAt:number,currentAmount:number,random:()=>number):VisitResult {
  const rules=parameters(config,runner);
  let runtime=mine.runtimes.get(runner.id)??{usedSessionSeconds:0,committedYields:0,recoveryUntil:0};
  let startsAt=Math.max(arrivesAt,mine.availableAt);
  let recoveryWaitSeconds=0;
  if (runtime.recoveryUntil>startsAt) {
    recoveryWaitSeconds=runtime.recoveryUntil-startsAt;
    startsAt=runtime.recoveryUntil;
  }
  if (runtime.recoveryUntil>0&&runtime.recoveryUntil<=startsAt) runtime={usedSessionSeconds:0,committedYields:0,recoveryUntil:0};

  let elapsed=0;
  let amount=currentAmount;
  let awarded=0;
  const remainingSession=Math.max(0,rules.sessionSeconds-runtime.usedSessionSeconds);
  for (let tick=rules.tickIntervalSeconds;tick<remainingSession+1e-9;tick+=rules.tickIntervalSeconds) {
    elapsed=tick;
    if (random()<rules.success&&amount<rules.capacity) {
      let mined=rules.yieldBase;
      for (let bonus=0;bonus<rules.yieldBonusRolls;bonus+=1) if (random()<rules.yieldBonusChance) mined+=rules.yieldBase;
      const accepted=Math.min(mined,rules.capacity-amount);
      amount+=accepted; awarded+=accepted; runtime.committedYields+=accepted;
    }
    if (amount>=rules.capacity) break;
  }
  if (amount<rules.capacity&&elapsed<remainingSession) elapsed=remainingSession;
  const sessionEnded=elapsed>=remainingSession-1e-9;
  if (config.pityYield&&sessionEnded&&runtime.committedYields===0&&amount<rules.capacity) { amount+=1; awarded+=1; runtime.committedYields+=1; }
  runtime.usedSessionSeconds+=elapsed;
  if (sessionEnded) runtime.recoveryUntil=startsAt+elapsed+rules.recoverySeconds;

  mine.runtimes.set(runner.id,runtime);
  mine.availableAt=startsAt+elapsed;
  mine.busySeconds+=elapsed;
  return {endsAt:mine.availableAt,serviceSeconds:elapsed,recoveryWaitSeconds,amount:awarded};
}

const upgradeResource:Record<StatKind,ResourceKind>={strength:"provisions",intelligence:"silver",agility:"hide",luck:"lumber"};

function buyOneUpgrade(config:MiningPrototypeConfig,runner:Runner,spent:Record<ResourceKind,number>,upgrades:Record<StatKind,number>):void {
  if (config.upgradePolicy==="none") return;
  if (config.upgradePolicy==="concentrated"&&!runner.id.endsWith(":0")) return;
  const offset=(runner.team+runner.trip)%statKinds.length;
  const eligible=config.upgradePolicy==="strength-luck"?statKinds.filter(stat=>stat==="strength"||stat==="luck"):[...statKinds];
  const choices=eligible.sort((left,right)=>runner[left]-runner[right]||((statKinds.indexOf(left)-offset+statKinds.length)%statKinds.length)-((statKinds.indexOf(right)-offset+statKinds.length)%statKinds.length));
  for (const stat of choices) {
    const level=runner[stat];
    if (level>=config.upgradeMaxLevel) continue;
    const cost=runner.strength;
    const resource=upgradeResource[stat];
    if (cost===0||runner.resources[resource]<cost) continue;
    runner.resources[resource]-=cost; spent[resource]+=cost; runner[stat]+=1; upgrades[stat]+=1;
    return;
  }
}

function chooseResource(runner:Runner):ResourceKind {
  return resourceKinds[(runner.team+runner.trip)%resourceKinds.length]!;
}

function chooseMine(mines:Mine[],resource:ResourceKind,runnerId:string,arrival:number):Mine {
  return mines.filter(mine=>mine.resource===resource).sort((a,b)=>{
    const ready=(mine:Mine)=>Math.max(mine.availableAt,mine.runtimes.get(runnerId)?.recoveryUntil??0,arrival);
    return ready(a)-ready(b);
  })[0]!;
}

function runTrial(config:MiningPrototypeConfig,seed:number) {
  const random=randomGenerator(seed);
  const mines=resourceKinds.flatMap(resource=>Array.from({length:config.minesPerResource},()=>({resource,availableAt:0,busySeconds:0,runtimes:new Map<string,CardMineRuntime>()})));
  const teamResources=Array.from({length:config.teams},emptyResources);
  const teamGrossResources=Array.from({length:config.teams},emptyResources);
  const teamUpgradeSpend=Array.from({length:config.teams},emptyResources);
  const teamUpgrades=Array.from({length:config.teams},()=>({strength:0,intelligence:0,agility:0,luck:0}));
  const teamDeposits=Array.from({length:config.teams},()=>[] as MiningDeposit[]);
  const runners:Runner[]=[];
  const depoAvailableAt=Array.from({length:config.teams},()=>0);
  const halfHours=Math.ceil(config.durationSeconds/1_800);
  const depositsByHalfHour=Array.from({length:config.teams},()=>Array.from({length:halfHours},()=>0));
  const events:Event[]=[]; let order=0; const queueWaits:number[]=[]; const recoveryWaits:number[]=[]; let completedTrips=0;
  const schedule=(event:Omit<Event,"order">)=>{ events.push({...event,order:order++}); };
  for (let team=0;team<config.teams;team+=1) for (let index=0;index<config.runnersPerTeam;index+=1) {
    const runner:Runner={id:`${team}:${index}`,team,trip:index,resources:emptyResources(),strength:config.strength,intelligence:config.intelligence,agility:config.agility,luck:config.luck};
    runners.push(runner);
    const resource=chooseResource(runner); const arrival=config.oneWayTravelSeconds+random()*20;
    schedule({at:arrival,runner,kind:"arrive-mine",mine:chooseMine(mines,resource,runner.id,arrival)});
  }

  while (events.length) {
    events.sort((a,b)=>a.at-b.at||a.order-b.order); const event=events.shift()!;
    if (event.at>config.durationSeconds) break;
    if (event.kind==="arrive-mine") {
      const mine=event.mine!;
      queueWaits.push(Math.max(0,mine.availableAt-event.at));
      const result=mineVisit(config,mine,event.runner,event.at,event.runner.resources[mine.resource],random);
      recoveryWaits.push(result.recoveryWaitSeconds);
      event.runner.resources[mine.resource]+=result.amount;
      schedule({at:result.endsAt+config.oneWayTravelSeconds,runner:event.runner,kind:"arrive-depo"});
    } else {
      const startsAt=Math.max(event.at,depoAvailableAt[event.runner.team]!);
      const endsAt=startsAt+config.depoSeconds; depoAvailableAt[event.runner.team]=endsAt;
      if (endsAt>config.durationSeconds) continue;
      const returned=structuredClone(event.runner.resources);
      const returnedTotal=resourceKinds.reduce((sum,kind)=>sum+returned[kind],0);
      for (const kind of resourceKinds) teamGrossResources[event.runner.team]![kind]+=returned[kind];
      if (endsAt<=config.upgradeUntilSeconds) buyOneUpgrade(config,event.runner,teamUpgradeSpend[event.runner.team]!,teamUpgrades[event.runner.team]!);
      const deposit=emptyResources();
      const deposited=resourceKinds.reduce((sum,kind)=>{ const amount=event.runner.resources[kind]; deposit[kind]=amount; teamResources[event.runner.team]![kind]+=amount; event.runner.resources[kind]=0; return sum+amount; },0);
      if (returnedTotal>0) {
        completedTrips+=1;
        if (deposited>0) {
          teamDeposits[event.runner.team]!.push({atSeconds:endsAt,resources:deposit});
          const bucket=Math.min(halfHours-1,Math.floor(endsAt/1_800)); depositsByHalfHour[event.runner.team]![bucket]!+=deposited;
        }
      }
      event.runner.trip+=1;
      const resource=chooseResource(event.runner); const arrival=endsAt+config.oneWayTravelSeconds;
      schedule({at:arrival,runner:event.runner,kind:"arrive-mine",mine:chooseMine(mines,resource,event.runner.id,arrival)});
    }
  }
  return {teamResources,teamGrossResources,teamUpgradeSpend,teamUpgrades,teamDeposits,runners,completedTrips,queueWaits,recoveryWaits,mines,depositsByHalfHour};
}

export function simulateMiningDepositSchedules(config:MiningPrototypeConfig,trials=config.trials):MiningDeposit[][] {
  return Array.from({length:trials},(_,trial)=>{
    const result=runTrial(config,0x5eed_0000+trial);
    return result.teamDeposits[trial%config.teams]!.map(deposit=>({
      atSeconds:deposit.atSeconds,
      resources:structuredClone(deposit.resources),
    }));
  });
}

export function simulateMining(config:MiningPrototypeConfig):MiningPrototypeSummary {
  const resources=emptyResources(); const grossResources=emptyResources(); const upgradeSpend=emptyResources();
  const upgrades:Record<StatKind,number>={strength:0,intelligence:0,agility:0,luck:0};
  const finalStats:Record<StatKind,number>={strength:0,intelligence:0,agility:0,luck:0};
  const queueWaits:number[]=[]; const recoveryWaits:number[]=[];
  const buckets=Array.from({length:Math.ceil(config.durationSeconds/1_800)},()=>0); let trips=0; let busy=0;
  for (let trial=0;trial<config.trials;trial+=1) {
    const result=runTrial(config,0x5eed_0000+trial);
    for (const team of result.teamResources) for (const kind of resourceKinds) resources[kind]+=team[kind];
    for (const team of result.teamGrossResources) for (const kind of resourceKinds) grossResources[kind]+=team[kind];
    for (const team of result.teamUpgradeSpend) for (const kind of resourceKinds) upgradeSpend[kind]+=team[kind];
    for (const team of result.teamUpgrades) for (const stat of statKinds) upgrades[stat]+=team[stat];
    for (const runner of result.runners) for (const stat of statKinds) finalStats[stat]+=runner[stat];
    trips+=result.completedTrips; queueWaits.push(...result.queueWaits); recoveryWaits.push(...result.recoveryWaits);
    busy+=result.mines.reduce((sum,mine)=>sum+mine.busySeconds,0);
    for (const team of result.depositsByHalfHour) for (let index=0;index<team.length;index+=1) buckets[index]!+=team[index]!;
  }
  const divisor=config.trials*config.teams;
  const resourcesPerTeam=Object.fromEntries(resourceKinds.map(kind=>[kind,resources[kind]/divisor])) as Record<ResourceKind,number>;
  const grossResourcesPerTeam=Object.fromEntries(resourceKinds.map(kind=>[kind,grossResources[kind]/divisor])) as Record<ResourceKind,number>;
  const upgradeSpendPerTeam=Object.fromEntries(resourceKinds.map(kind=>[kind,upgradeSpend[kind]/divisor])) as Record<ResourceKind,number>;
  const upgradesPerTeam=Object.fromEntries(statKinds.map(stat=>[stat,upgrades[stat]/divisor])) as Record<StatKind,number>;
  const statDivisor=config.trials*config.teams*config.runnersPerTeam;
  const averageFinalStats=Object.fromEntries(statKinds.map(stat=>[stat,finalStats[stat]/statDivisor])) as Record<StatKind,number>;
  return {
    resourcesPerTeam,grossResourcesPerTeam,upgradeSpendPerTeam,upgradesPerTeam,averageFinalStats,
    totalPerTeam:resourceKinds.reduce((sum,kind)=>sum+resourcesPerTeam[kind],0),
    grossTotalPerTeam:resourceKinds.reduce((sum,kind)=>sum+grossResourcesPerTeam[kind],0),tripsPerTeam:trips/divisor,
    averageMineQueueSeconds:queueWaits.reduce((sum,value)=>sum+value,0)/Math.max(1,queueWaits.length),p90MineQueueSeconds:percentile(queueWaits,.9),
    averageRecoveryWaitSeconds:recoveryWaits.reduce((sum,value)=>sum+value,0)/Math.max(1,recoveryWaits.length),
    mineUtilization:busy/(config.trials*config.durationSeconds*config.minesPerResource*resourceKinds.length),
    playersRemainingAtPlayArea:config.viablePlayersPerTeam-config.runnersPerTeam,
    depositsPerTeamByHalfHour:buckets.map(value=>value/divisor),
  };
}
