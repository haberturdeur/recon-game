import {emitKeypressEvents} from "node:readline";
import {resourceKinds,simulateMining,type MiningPrototypeConfig} from "./model.js";

const config:MiningPrototypeConfig={
  teams:6,viablePlayersPerTeam:5,runnersPerTeam:3,durationSeconds:7_200,
  oneWayTravelSeconds:60,depoSeconds:5,minesPerResource:3,trials:250,
  strength:1,intelligence:1,agility:1,luck:1,pityYield:false,balanceProfile:"inflated",
  upgradePolicy:"balanced",upgradeBaseCost:30,upgradeCostGrowth:2.5,upgradeMaxLevel:3,upgradeUntilSeconds:3_600,
};

const bold="\x1b[1m",dim="\x1b[2m",reset="\x1b[0m";
const number=(value:number,digits=1)=>value.toFixed(digits);

function render() {
  const result=simulateMining(config);
  console.clear();
  console.log(`${bold}PROTOTYPE — physical mining flow${reset}`);
  console.log(`${dim}Question: what reaches one team after real travel, shared queues, card limits, and firmware sessions?${reset}\n`);
  console.log(`${bold}Scenario${reset}`);
  console.log(`teams                 ${config.teams}`);
  console.log(`viable players/team   ${config.viablePlayersPerTeam}`);
  console.log(`runners/team          ${config.runnersPerTeam}`);
  console.log(`players left planning ${result.playersRemainingAtPlayArea}`);
  console.log(`duration              ${config.durationSeconds/60} min`);
  console.log(`one-way travel        ${config.oneWayTravelSeconds} s`);
  console.log(`mines/resource        ${config.minesPerResource}`);
  console.log(`card S/I/A/L          ${config.strength}/${config.intelligence}/${config.agility}/${config.luck}\n`);
  console.log(`pity yield            ${config.pityYield?"on":"off"}\n`);
  console.log(`balance profile       ${config.balanceProfile}\n`);
  console.log(`upgrades              ${config.upgradePolicy}, cost ${config.upgradeBaseCost} × ${config.upgradeCostGrowth}^(level-1), until ${config.upgradeUntilSeconds/60} min\n`);
  console.log(`${bold}Expected result per team${reset}`);
  for (const kind of resourceKinds) console.log(`${kind.padEnd(12)} gross ${number(result.grossResourcesPerTeam[kind]).padStart(6)}  spent ${number(result.upgradeSpendPerTeam[kind]).padStart(6)}  chest ${number(result.resourcesPerTeam[kind]).padStart(6)}`);
  console.log(`total                 gross ${number(result.grossTotalPerTeam)}  chest ${number(result.totalPerTeam)}`);
  console.log(`upgrades S/I/A/L      ${Object.values(result.upgradesPerTeam).map(value=>number(value)).join(" / ")}`);
  console.log(`final S/I/A/L         ${Object.values(result.averageFinalStats).map(value=>number(value,2)).join(" / ")}`);
  console.log(`completed trips       ${number(result.tripsPerTeam)}`);
  console.log(`deposits / 30 min     ${result.depositsPerTeamByHalfHour.map(value=>number(value)).join("  ")}`);
  console.log(`mean mine queue       ${number(result.averageMineQueueSeconds)} s`);
  console.log(`p90 mine queue        ${number(result.p90MineQueueSeconds)} s`);
  console.log(`mean recovery wait    ${number(result.averageRecoveryWaitSeconds)} s`);
  console.log(`mine utilization      ${number(result.mineUtilization*100)}%\n`);
  console.log(`${bold}[r/R]${reset}${dim} runners -/+${reset}  ${bold}[t/T]${reset}${dim} travel -/+10s${reset}  ${bold}[s/S]${reset}${dim} Strength -/+${reset}`);
  console.log(`${bold}[i/I]${reset}${dim} Intelligence -/+${reset} ${bold}[a/A]${reset}${dim} Agility -/+5${reset} ${bold}[l/L]${reset}${dim} Luck -/+5${reset}`);
  console.log(`${bold}[p]${reset}${dim} pity on/off${reset}`);
  console.log(`${bold}[b]${reset}${dim} balance profile${reset}  ${bold}[u]${reset}${dim} upgrade strategy${reset}  ${bold}[c/C]${reset}${dim} cost -/+10${reset}  ${bold}[q]${reset}${dim} quit${reset}`);
}

emitKeypressEvents(process.stdin); if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("keypress",(_text,key)=>{
  if (key.name==="q"||key.ctrl&&key.name==="c") { console.clear(); process.exit(0); }
  if (key.name==="r") config.runnersPerTeam=key.shift?Math.min(config.viablePlayersPerTeam,config.runnersPerTeam+1):Math.max(1,config.runnersPerTeam-1);
  if (key.name==="t") config.oneWayTravelSeconds=key.shift?config.oneWayTravelSeconds+10:Math.max(0,config.oneWayTravelSeconds-10);
  if (key.name==="s") config.strength=key.shift?Math.min(255,config.strength+1):Math.max(1,config.strength-1);
  if (key.name==="i") config.intelligence=key.shift?Math.min(255,config.intelligence+1):Math.max(1,config.intelligence-1);
  if (key.name==="a") config.agility=key.shift?Math.min(255,config.agility+5):Math.max(1,config.agility-5);
  if (key.name==="l") config.luck=key.shift?Math.min(255,config.luck+5):Math.max(1,config.luck-5);
  if (key.name==="p") config.pityYield=!config.pityYield;
  if (key.name==="b") config.balanceProfile=config.balanceProfile==="legacy"?"candidate":config.balanceProfile==="candidate"?"inflated":"legacy";
  if (key.name==="u") config.upgradePolicy=config.upgradePolicy==="none"?"balanced":config.upgradePolicy==="balanced"?"concentrated":config.upgradePolicy==="concentrated"?"strength-luck":"none";
  if (key.name==="c") config.upgradeBaseCost=key.shift?config.upgradeBaseCost+10:Math.max(0,config.upgradeBaseCost-10);
  render();
});
render();
