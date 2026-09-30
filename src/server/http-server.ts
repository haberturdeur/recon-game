import { createHash, randomUUID } from "node:crypto";
import { brotliCompressSync,constants,gzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configForMap } from "../domain/map-config.js";
import { pointAlongEdge } from "../domain/graph.js";
import { generateOrganicMap, type OrganicMapOptions } from "../domain/organic-map.js";
import { simulatePlayers } from "../domain/player-simulator.js";
import { defaultEconomyConfig, resourceKinds } from "../domain/resources.js";
import type { DepoNotification, EconomyConfig, MatchState, Point, Report, ResourceCost, ResourceStorage, RoadMap, TeamConfig, TrajectorySegment } from "../domain/types.js";
import { crossroadsPage, page } from "./page.js";
import type { MatchRuntime } from "./runtime.js";
import { LatestOnlyWriter } from "./latest-only-writer.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.from(chunk as Uint8Array); size += value.length;
    if (size > 100_000) throw new Error("Požadavek je příliš velký");
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "content-type":"application/json; charset=utf-8", "cache-control":"no-store" });
  response.end(JSON.stringify(value));
}

function html(response: ServerResponse, value: string) {
  response.writeHead(200, { "content-type":"text/html; charset=utf-8", "cache-control":"no-store" }); response.end(value);
}

function immutableJson(request:IncomingMessage,response:ServerResponse,value:unknown):void {
  const raw=Buffer.from(JSON.stringify(value)); const accepted=request.headers["accept-encoding"]??"";
  const [body,encoding]=accepted.includes("br")
    ? [brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:5}}),"br"] as const
    : accepted.includes("gzip")?[gzipSync(raw),"gzip"] as const:[raw,undefined] as const;
  response.writeHead(200,{"content-type":"application/json; charset=utf-8","cache-control":"public, max-age=31536000, immutable","content-length":body.length,"vary":"accept-encoding",...(encoding?{"content-encoding":encoding}:{})});
  response.end(body);
}

function trajectoryPoint(map:RoadMap,segments:TrajectorySegment[],minute:number):Point|undefined {
  const segment=segments.find(item=>minute>=item.startMinute&&minute<=item.endMinute);
  const selected=segment??(minute<(segments[0]?.startMinute??0)?segments[0]:segments.at(-1));
  if (!selected) return undefined;
  const duration=selected.endMinute-selected.startMinute;
  const progress=!segment||duration<=0?(minute<selected.startMinute?0:1):Math.max(0,Math.min(1,(minute-selected.startMinute)/duration));
  return pointAlongEdge(map,selected.fromNodeId,selected.toNodeId,progress);
}

function adminLiveState(state:MatchState) {
  return {
    id:state.id,phase:state.phase,simMinute:state.simMinute,config:state.config,teams:state.teams,campNodeId:state.campNodeId,
    resourceStorageByTeam:state.resourceStorageByTeam,stations:state.stations,baits:state.baits,units:state.units,
    missions:state.missions.filter(mission=>mission.status==="active"),
    bandits:state.bandits.map(journey=>({
      teamId:journey.teamId,banditId:journey.banditId,index:journey.index,destinationNodeId:journey.destinationNodeId,
      startsAtMinute:journey.startsAtMinute,endsAtMinute:journey.endsAtMinute,baitId:journey.baitId,
      currentPoint:trajectoryPoint(state.map,journey.segments,state.simMinute),
    })),
  };
}

function adminPayload(runtime:MatchRuntime) {
  return {state:adminLiveState(runtime.engine.state),mapId:runtime.engine.state.map.id,ticksPerSecond:runtime.currentTicksPerSecond,standings:runtime.engine.standings()};
}

function teamPayload(runtime:MatchRuntime,teamId:string) {
  const view=runtime.engine.teamView(teamId); const {map,missions,...state}=view;
  return {state:{...state,missions:missions.filter(mission=>mission.status==="active")},mapId:map.id};
}

function adminTickPayload(runtime:MatchRuntime) {
  const state=runtime.engine.state;
  return {
    simMinute:state.simMinute,ticksPerSecond:runtime.currentTicksPerSecond,
    bandits:state.bandits.map(journey=>({teamId:journey.teamId,banditId:journey.banditId,currentPoint:trajectoryPoint(state.map,journey.segments,state.simMinute)})),
  };
}

function eventStream(request:IncomingMessage,response:ServerResponse,runtime:MatchRuntime,full:()=>unknown,tick:()=>unknown):void {
  response.writeHead(200,{"content-type":"text/event-stream; charset=utf-8","cache-control":"no-cache, no-transform","connection":"keep-alive"});
  response.flushHeaders();
  let lastVersion="";
  const writer=new LatestOnlyWriter(message=>response.write(message));
  const publish=()=>{
    writer.publish(()=>{
      const version=`${runtime.engine.state.id}:${runtime.engine.lastSequence}`;
      if (version!==lastVersion) {
        lastVersion=version;
        return `event: state\ndata: ${JSON.stringify(full())}\n\n`;
      }
      return `event: tick\ndata: ${JSON.stringify(tick())}\n\n`;
    });
  };
  publish();
  const unsubscribe=runtime.subscribe(publish);
  response.on("drain",()=>writer.drain());
  const keepalive=setInterval(()=>writer.writeOptional(": keepalive\n\n"),15_000);
  request.on("close",()=>{clearInterval(keepalive);unsubscribe();});
}

function requiredString(data: Record<string, unknown>, key: string): string {
  if (typeof data[key] !== "string" || data[key] === "") throw new Error(`Chybí údaj: ${key}`);
  return data[key];
}

function requiredNumber(data:Record<string,unknown>,key:string,minimum:number,maximum:number,integer=false):number {
  const value=data[key];
  if (typeof value!=="number"||!Number.isFinite(value)||value<minimum||value>maximum||(integer&&!Number.isInteger(value))) throw new Error(`Neplatná hodnota: ${key}`);
  return value;
}

function numberRecord(value: unknown, label: string): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  const result: Record<string, number> = {};
  for (const [key, amount] of Object.entries(value)) {
    if (typeof amount !== "number" || !Number.isFinite(amount)) throw new Error(`Invalid ${label}`);
    result[key] = amount;
  }
  return result;
}

function resourceCost(value: unknown, label: string): ResourceCost {
  return numberRecord(value, label) as ResourceCost;
}

function resourceStorage(value:unknown):ResourceStorage {
  if (!value||typeof value!=="object"||Array.isArray(value)) throw new Error("Invalid chest resources");
  const values=value as Record<string,unknown>;
  return Object.fromEntries(resourceKinds.map(resource=>[resource,requiredNumber(values,resource,0,Number.MAX_SAFE_INTEGER,true)])) as ResourceStorage;
}

function reportObservations(report:Report):Array<{kind:"bandit"|"camp";nodeId:string;direction:string}> {
  const candidates=report.structured.kind==="immediate-observation"?[report.structured.observation]
    :report.structured.kind==="mission-debrief"&&Array.isArray(report.structured.observations)?report.structured.observations:[];
  return candidates.flatMap(candidate=>{
    if (!candidate||typeof candidate!=="object"||Array.isArray(candidate)) return [];
    const value=candidate as Record<string,unknown>;
    return (value.kind==="bandit"||value.kind==="camp")&&typeof value.nodeId==="string"&&typeof value.direction==="string"
      ? [{kind:value.kind,nodeId:value.nodeId,direction:value.direction}]:[];
  });
}

export function depoNotifications(state:MatchState,teamId:string):DepoNotification[] {
  return state.reports.filter(report=>report.teamId===teamId&&!state.depoNotificationIds.includes(report.id)).flatMap(report=>{
    const observations=reportObservations(report);
    if (!observations.length) return [];
    return [{id:report.id,titleCs:report.titleCs,bodyCs:report.bodyCs}];
  });
}

function organicOptions(data:Record<string,unknown>):OrganicMapOptions {
  const seed=requiredString(data,"seed").trim();
  if (seed==="") throw new Error("Chybí údaj: seed");
  if (seed.length>80) throw new Error("Semínko mapy je příliš dlouhé");
  const gridSize=requiredNumber(data,"gridSize",31,301,true);
  if (gridSize%2===0) throw new Error("Jemnost tras musí být liché číslo");
  const values={
    seed,widthKm:requiredNumber(data,"widthKm",80,1_000),heightKm:requiredNumber(data,"heightKm",80,1_000),gridSize,
    poiCount:requiredNumber(data,"poiCount",0,500,true),centerDensityBias:requiredNumber(data,"centerDensityBias",0,6),
    thirdConnectionRatio:requiredNumber(data,"thirdConnectionRatio",0,1),
    loopRatio:requiredNumber(data,"loopRatio",0,.75),lakeCount:requiredNumber(data,"lakeCount",0,8,true),
    mountainCount:requiredNumber(data,"mountainCount",0,12,true),forestCount:requiredNumber(data,"forestCount",0,24,true),
    roadReuse:requiredNumber(data,"roadReuse",.15,.9),forestCost:requiredNumber(data,"forestCost",1,4),
  };
  const signature=createHash("sha256").update(JSON.stringify(values)).digest("hex").slice(0,10);
  const slug=seed.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,32)||"mapa";
  return {...values,id:`organic-ui-${slug}-${signature}`,name:`Generovaná krajina — ${seed}`};
}

function generatedMap(data:Record<string,unknown>) {
  const options=organicOptions(data); const map=generateOrganicMap(options);
  const campNodeId=map.defaultCampNodeId; const playable=campNodeId!==undefined&&map.edges.length>0;
  return {settings:options,map,campNodeId,stats:{pois:map.nodes.filter(node=>node.kind==="poi").length,nodes:map.nodes.length,roads:map.edges.length,playable}};
}

function newMatchId(prefix:"game"|"draft"):string {
  const timestamp=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"").replace("T","-");
  return `${prefix}-${timestamp}-${randomUUID().slice(0,8)}`;
}

function czechError(error: unknown): string {
  const message = (error as Error).message;
  const translations: Record<string,string> = {
    "Unit is not available":"Jednotka není volná.",
    "Too many patrol waypoints":"Patrola má příliš mnoho bodů.",
    "Scout stay exceeds limit":"Doba průzkumu překračuje povolený limit.",
    "Construction target is beyond deployment range":"Cíl stavby leží mimo dosah základny.",
    "Expected match phase running":"Hra právě neběží.",
    "Expected match phase draft":"Mapu lze měnit pouze během přípravy.",
    "Playable map requires at least two POIs":"Hratelná mapa potřebuje alespoň dva významné body.",
    "Movement speeds must be between 1 and 5000 km/h":"Rychlosti pohybu musí být mezi 1 a 5000 km/h.",
    "Simulation trials must be between 1 and 30":"Počet opakování simulace musí být mezi 1 a 30.",
    "Simulation duration must be between 10 and 240 minutes":"Délka simulace musí být mezi 10 a 240 minutami.",
    "Simulation needs at least one camp candidate":"Mapa nemá žádné vhodné místo pro simulovaný tábor.",
    "Resource income scenarios are invalid":"Scénáře příjmu musí obsahovat jednu až šest úplných sad zdrojů s hodnotami od 0 do 10000.",
    "Stored map preview not found":"Uložený náhled mapy nebyl nalezen. Vygenerujte mapu znovu.",
    "Unknown team":"Neznámý tým.",
    "Report not found":"Hlášení nebylo nalezeno.",
    "Unknown station":"Stanoviště nebylo nalezeno.",
    "TPS must be between 0.25 and 50":"TPS musí být mezi 0,25 a 50.",
    "Insufficient provisions in storage":"Ve skladu není dostatek zásob na cestu.",
    "Insufficient currency in storage":"Ve skladu není dostatek stříbra.",
    "Insufficient hide in storage":"Ve skladu není dostatek kůží.",
    "Insufficient lumber in storage":"Ve skladu není dostatek řeziva.",
    "Each team can have at most one DEPO chest":"Každý tým může mít přiřazené nejvýše jedno DEPO.",
    "DEPO chest already belongs to a different team":"Tato truhla DEPO už patří jinému týmu.",
    "Chest revision conflict":"Truhla ohlásila rozdílný obsah se stejnou revizí.",
    "The DEPO chest is authoritative":"Stav skladu určuje fyzická truhla DEPO.",
    "Active match changed during transition":"Aktivní hra se mezitím změnila. Opakujte požadavek.",
  };
  return translations[message] ?? message;
}

export function createReconServer(runtime: MatchRuntime, options: { newGameTeams?: TeamConfig[] } = {}) {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://local");
    try {
      if (url.pathname === "/") { html(response,crossroadsPage(runtime.engine.state.teams)); return; }
      if (url.pathname === "/admin") { html(response, page("Správa hry", "/assets/admin.js")); return; }
      if (url.pathname === "/depo-mux") { html(response, page("USB hub skladů", "/assets/depo-mux.js")); return; }
      const teamPage = url.pathname.match(/^\/game\/([a-z0-9_-]+)$/);
      if (teamPage) {
        const teamId = teamPage[1]!;
        runtime.engine.teamView(teamId);
        html(response, page("Organizátor týmu", "/assets/team.js", { teamId })); return;
      }
      const asset = url.pathname.match(/^\/assets\/(admin|team|shared|request-id|depo-mux)\.js$/);
      if (asset) {
        const contents = await readFile(path.join(currentDirectory, "..", "client", `${asset[1]}.js`));
        response.writeHead(200, { "content-type":"text/javascript; charset=utf-8", "cache-control":"no-store" }); response.end(contents); return;
      }
      const domainAsset=url.pathname.match(/^\/domain\/(graph|map-config|resources)\.js$/);
      if (domainAsset) {
        const contents=await readFile(path.join(currentDirectory,"..","domain",`${domainAsset[1]}.js`));
        response.writeHead(200,{"content-type":"text/javascript; charset=utf-8","cache-control":"no-store"}); response.end(contents); return;
      }
      const mapAsset=url.pathname.match(/^\/api\/map\/(.+)$/);
      if (mapAsset&&request.method==="GET") {
        if (decodeURIComponent(mapAsset[1]!)!==runtime.engine.state.map.id) { json(response,404,{error:"Nenalezeno"}); return; }
        const {defaultCampNodeId:_,...publicMap}=runtime.engine.state.map;
        immutableJson(request,response,publicMap); return;
      }
      if (url.pathname==="/api/admin/events"&&request.method==="GET") {
        eventStream(request,response,runtime,()=>adminPayload(runtime),()=>adminTickPayload(runtime)); return;
      }
      if (url.pathname === "/api/admin/state" && request.method === "GET") {
        json(response,200,adminPayload(runtime)); return;
      }
      if (url.pathname==="/api/admin/matches"&&request.method==="GET") {
        json(response,200,{activeMatchId:runtime.engine.state.id,matches:await runtime.listMatches()}); return;
      }
      if (url.pathname==="/api/admin/matches/load"&&request.method==="POST") {
        const data=await body(request);
        const matchId=await runtime.switchTo(requiredString(data,"matchId"),requiredString(data,"requestId"));
        json(response,200,{ok:true,matchId}); return;
      }
      if (url.pathname === "/api/admin/map/preview" && request.method === "GET") {
        if (runtime.engine.state.phase!=="draft") throw new Error("Expected match phase draft");
        json(response,200,{preview:await runtime.store.readMapPreview()}); return;
      }
      if (url.pathname === "/api/admin/map/preview" && request.method === "POST") {
        if (runtime.engine.state.phase!=="draft") throw new Error("Expected match phase draft");
        const generated=generatedMap(await body(request));
        await runtime.store.writeMapPreview({settings:generated.settings,map:generated.map,stats:generated.stats});
        json(response,200,{settings:generated.settings,map:generated.map,stats:generated.stats}); return;
      }
      if (url.pathname === "/api/admin/map/apply" && request.method === "POST") {
        if (runtime.engine.state.phase!=="draft") throw new Error("Expected match phase draft");
        const data=await body(request); const requestId=requiredString(data,"requestId"); const generated=generatedMap(data);
        const campNodeId=generated.campNodeId; if (!campNodeId) throw new Error("Playable map requires at least two POIs");
        await runtime.execute(async engine=>{ await engine.idempotent(requestId,async()=>engine.configureMap(generated.map,configForMap(generated.map,campNodeId,engine.state.config),campNodeId)); });
        json(response,200,{ok:true,mapId:generated.map.id}); return;
      }
      if (url.pathname === "/api/admin/config/speeds" && request.method === "POST") {
        if (runtime.engine.state.phase!=="draft") throw new Error("Expected match phase draft");
        const data=await body(request); const requestId=requiredString(data,"requestId");
        const speeds={scout:requiredNumber(data,"scout",1,5_000),patrol:requiredNumber(data,"patrol",1,5_000),bandit:requiredNumber(data,"bandit",1,5_000)};
        await runtime.execute(async engine=>{await engine.idempotent(requestId,async()=>engine.configureMovementSpeeds(speeds));});
        json(response,200,{ok:true}); return;
      }
      if (url.pathname === "/api/admin/config/economy" && request.method === "POST") {
        const data=await body(request); const requestId=requiredString(data,"requestId");
        const units=data.unitCosts;
        if (!units||typeof units!=="object"||Array.isArray(units)) throw new Error("Invalid unit costs");
        const values=units as Record<string,unknown>;
        const defaults=defaultEconomyConfig().priceMultipliers;
        const rawMultipliers=data.priceMultipliers;
        if (rawMultipliers!==undefined&&(!rawMultipliers||typeof rawMultipliers!=="object"||Array.isArray(rawMultipliers))) throw new Error("Invalid price multipliers");
        const multipliers=(rawMultipliers??{}) as Record<string,unknown>;
        const economy:EconomyConfig={
          unitCosts:{scout:resourceCost(values.scout,"scout unit cost"),patrol:resourceCost(values.patrol,"patrol unit cost")},
          baitCost:data.baitCost===undefined?defaultEconomyConfig().baitCost:resourceCost(data.baitCost,"bait cost"),
          towerCost:resourceCost(data.towerCost,"tower cost"),
          priceMultipliers:{
            scout:multipliers.scout===undefined?defaults.scout:requiredNumber(multipliers,"scout",1,10),
            patrol:multipliers.patrol===undefined?defaults.patrol:requiredNumber(multipliers,"patrol",1,10),
            tower:multipliers.tower===undefined?defaults.tower:requiredNumber(multipliers,"tower",1,10),
          },
        };
        await runtime.execute(async engine=>{await engine.idempotent(requestId,async()=>engine.configureEconomy({
          economy,
          patrolTravelProvisionsPerKm:requiredNumber(data,"patrolTravelProvisionsPerKm",0,1_000),
          scoutTravelProvisionsPerKm:requiredNumber(data,"scoutTravelProvisionsPerKm",0,1_000),
        }));});
        json(response,200,{ok:true,economy:runtime.engine.state.config.economy}); return;
      }
      if (url.pathname === "/api/world/storage" && request.method === "GET") {
        const teamId=url.searchParams.get("teamId");
        json(response,200,{sequence:runtime.engine.lastSequence,...(teamId?{storage:runtime.engine.resourceStorageForTeam(teamId)}:{storageByTeam:runtime.engine.state.resourceStorageByTeam})}); return;
      }
      if (url.pathname === "/api/world/storage" && request.method === "POST") {
        throw new Error("The DEPO chest is authoritative");
      }
      if (url.pathname === "/api/world/depo-mux" && request.method === "POST") {
        const data=await body(request);
        if (!Array.isArray(data.messages)||data.messages.length<1||data.messages.length>64) throw new Error("Mux requires 1-64 messages");
        const responses=[];
        for (const raw of data.messages) {
          let messageId="unknown";
          try {
            if (!raw||typeof raw!=="object"||Array.isArray(raw)) throw new Error("Invalid mux message");
            const message=raw as Record<string,unknown>;
            messageId=requiredString(message,"messageId");
            const type=requiredString(message,"type");
            const depoId=requiredString(message,"depoId");
            const teamId=requiredString(message,"teamId");
            const team=runtime.engine.state.teams.find(candidate=>candidate.id===teamId);
            if (!team) throw new Error("Unknown team");
            if (type==="status") await runtime.execute(engine=>engine.syncResourceChest(teamId,depoId,requiredNumber(message,"revision",0,Number.MAX_SAFE_INTEGER,true),resourceStorage(message.resources)));
            else if (type==="withdrawn") await runtime.execute(engine=>engine.confirmResourceWithdrawal(teamId,depoId,requiredString(message,"withdrawalId"),requiredNumber(message,"revision",0,Number.MAX_SAFE_INTEGER,true),resourceStorage(message.resources)));
            else if (type==="noticeAck") await runtime.execute(engine=>engine.acknowledgeDepoNotification(teamId,depoId,requiredString(message,"notificationId")));
            else throw new Error("Unknown mux message type");
            responses.push({
              messageId,depoId,ok:true,sequence:runtime.engine.lastSequence,
              storage:runtime.engine.resourceStorageForTeam(teamId),team:{id:team.id,displayName:team.displayName,color:team.color},
              withdrawals:runtime.engine.state.resourceWithdrawals.filter(candidate=>candidate.teamId===teamId).slice(0,1),
              notifications:depoNotifications(runtime.engine.state,teamId).slice(0,1),
            });
          } catch (caught) {
            responses.push({messageId,ok:false,error:czechError(caught)});
          }
        }
        json(response,200,{responses}); return;
      }
      if (url.pathname==="/api/admin/simulation/run"&&request.method==="POST") {
        if (runtime.engine.state.phase!=="draft") throw new Error("Expected match phase draft");
        const data=await body(request); const preview=await runtime.store.readMapPreview();
        if (!preview||preview.map.id!==requiredString(data,"mapPreviewId")) throw new Error("Stored map preview not found");
        const campNodeId=preview.map.defaultCampNodeId;
        if (!campNodeId) throw new Error("Playable map requires at least two POIs");
        const teamId=requiredString(data,"teamId");
        const team=runtime.engine.state.teams.find(candidate=>candidate.id===teamId);
        if (!team) throw new Error("Unknown team");
        const config=configForMap(preview.map,campNodeId,runtime.engine.state.config);
        config.speedKmPerHour={
          scout:requiredNumber(data,"scout",1,5_000),patrol:requiredNumber(data,"patrol",1,5_000),
          bandit:requiredNumber(data,"bandit",1,5_000),
        };
        if (!Array.isArray(data.resourceIncomeScenarios)||data.resourceIncomeScenarios.some(scenario=>!scenario||typeof scenario!=="object"||Array.isArray(scenario))) throw new Error("Resource income scenarios are invalid");
        const resourceIncomeScenarios=data.resourceIncomeScenarios.map(raw=>Object.fromEntries(resourceKinds.map(kind=>[kind,(raw as Record<string,unknown>)[kind]])) as ResourceStorage);
        if (!data.startingResources||typeof data.startingResources!=="object"||Array.isArray(data.startingResources)) throw new Error("Starting resources are invalid");
        const startingResources=Object.fromEntries(resourceKinds.map(kind=>[kind,(data.startingResources as Record<string,unknown>)[kind]])) as ResourceStorage;
        const result=await simulatePlayers({
          map:preview.map,config,team,ticksPerSecond:requiredNumber(data,"ticksPerSecond",.25,50),
          trials:requiredNumber(data,"trials",1,30,true),maxRealMinutes:requiredNumber(data,"maxRealMinutes",10,240,true),
          resourceIncomeScenarios,
          startingResources,
          seed:`${preview.map.id}:${teamId}`,
        });
        json(response,200,{result}); return;
      }
      if (url.pathname==="/api/admin/storage"&&request.method==="POST") {
        throw new Error("The DEPO chest is authoritative");
      }
      if (url.pathname === "/api/admin/action" && request.method === "POST") {
        const data = await body(request); const requestId = requiredString(data, "requestId");
        const action = requiredString(data, "action");
        if (action === "setTps") {
          runtime.setTicksPerSecond(Number(data.ticksPerSecond));
          json(response, 200, { ok:true }); return;
        }
        if (action==="start"||action==="newGame") {
          const previousMatchId=runtime.transitionResult(requestId);
          if (previousMatchId) { json(response,200,{ok:true,matchId:previousMatchId}); return; }
        }
        const sourceMatchId=runtime.engine.state.id;
        const storedPreview=action==="start"&&"mapPreviewId" in data?await runtime.store.readMapPreview():undefined;
        if ("mapPreviewId" in data&&(!storedPreview||storedPreview.map.id!==requiredString(data,"mapPreviewId"))) throw new Error("Stored map preview not found");
        if (action==="start") {
          const state=runtime.engine.state;
          if (state.phase!=="draft") throw new Error("Expected match phase draft");
          const banditCount="banditCount" in data?requiredNumber(data,"banditCount",0,500,true):undefined;
          let map=state.map; let campNodeId=state.campNodeId; let config=structuredClone(state.config);
          if (storedPreview) {
            map=storedPreview.map;
            campNodeId=map.defaultCampNodeId!;
            if (!campNodeId) throw new Error("Playable map requires at least two POIs");
            config=configForMap(map,campNodeId,config);
            config.speedKmPerHour={
              scout:requiredNumber(data,"scout",1,5_000),patrol:requiredNumber(data,"patrol",1,5_000),bandit:requiredNumber(data,"bandit",1,5_000),
            };
          } else if ("seed" in data) {
            const generated=generatedMap(data);
            if (!generated.campNodeId) throw new Error("Playable map requires at least two POIs");
            map=generated.map; campNodeId=generated.campNodeId; config=configForMap(map,campNodeId,config);
            config.speedKmPerHour={
              scout:requiredNumber(data,"scout",1,5_000),patrol:requiredNumber(data,"patrol",1,5_000),bandit:requiredNumber(data,"bandit",1,5_000),
            };
          }
          if (banditCount!==undefined) config.banditCount=banditCount;
          const matchId=await runtime.createAndSwitch({
            id:newMatchId("game"),seed:randomUUID(),map,config,teams:state.teams,campNodeId,
            resourceChestByTeam:state.resourceChestByTeam,
          },requestId,true,storedPreview,sourceMatchId);
          json(response,200,{ok:true,matchId}); return;
        }
        if (action==="newGame") {
          const state=runtime.engine.state;
          const preview=await runtime.store.readMapPreview();
          const matchId=await runtime.createAndSwitch({
            id:newMatchId("draft"),seed:randomUUID(),map:state.map,config:state.config,
            teams:options.newGameTeams??state.teams,campNodeId:state.campNodeId,
          },requestId,false,preview,sourceMatchId);
          json(response,200,{ok:true,matchId}); return;
        }
        await runtime.execute(async (engine) => {
          await engine.idempotent(requestId, async () => {
            if (action === "pause") await engine.pause();
            else if (action === "resume") await engine.resume(); else if (action === "end") await engine.end();
            else if (action === "reveal") await engine.reveal();
            else if (action === "banditAdd") await engine.addBanditToRecovery();
            else if (action === "banditDispatch") await engine.dispatchRecoveringBanditNow(requiredString(data,"banditId"));
            else if (action === "banditRemove") await engine.removeRecoveringBandit(requiredString(data,"banditId"));
            else throw new Error("Neznámý povel správce");
          });
        });
        json(response, 200, { ok:true }); return;
      }
      const teamState = url.pathname.match(/^\/api\/team\/([a-z0-9_-]+)\/state$/);
      if (teamState && request.method === "GET") {
        json(response,200,teamPayload(runtime,teamState[1]!)); return;
      }
      const teamEvents=url.pathname.match(/^\/api\/team\/([a-z0-9_-]+)\/events$/);
      if (teamEvents&&request.method==="GET") {
        const teamId=teamEvents[1]!; runtime.engine.teamView(teamId);
        eventStream(request,response,runtime,()=>teamPayload(runtime,teamId),()=>({simMinute:runtime.engine.state.simMinute})); return;
      }
      const teamOrder = url.pathname.match(/^\/api\/team\/([a-z0-9_-]+)\/order$/);
      if (teamOrder && request.method === "POST") {
        const teamId = teamOrder[1]!; runtime.engine.teamView(teamId);
        const data = await body(request); const requestId = requiredString(data,"requestId");
        const action = requiredString(data,"action");
        await runtime.execute(async engine => {
          await engine.idempotent(requestId, async () => {
            if (action === "patrol") await engine.dispatchPatrol(teamId,requiredString(data,"originStationId"),Array.isArray(data.waypointNodeIds)?data.waypointNodeIds.map(String):[]);
            else if (action === "scout") await engine.dispatchScout(teamId,requiredString(data,"originStationId"),requiredString(data,"destinationNodeId"),Number(data.stayMinutes));
            else if (action === "construction") await engine.dispatchConstruction(teamId,requiredString(data,"originStationId"),requiredString(data,"targetNodeId"));
            else if (action === "bait") await engine.dispatchBait(teamId,requiredString(data,"originStationId"),requiredString(data,"targetNodeId"));
            else if (action === "reportStatus") await engine.setReportStatus(teamId,requiredString(data,"reportId"),requiredString(data,"status") as "read"|"delivered");
            else throw new Error("Neznámý rozkaz");
          });
        });
        json(response,200,{ok:true}); return;
      }
      const teamQuote = url.pathname.match(/^\/api\/team\/([a-z0-9_-]+)\/quote$/);
      if (teamQuote && request.method === "POST") {
        const teamId = teamQuote[1]!; runtime.engine.teamView(teamId);
        const data = await body(request); const action = requiredString(data,"action");
        let quote;
        if (action === "patrol") quote = runtime.engine.quotePatrol(teamId,requiredString(data,"originStationId"),Array.isArray(data.waypointNodeIds)?data.waypointNodeIds.map(String):[]);
        else if (action === "scout") quote = runtime.engine.quoteScout(teamId,requiredString(data,"originStationId"),requiredString(data,"destinationNodeId"),Number(data.stayMinutes));
        else if (action === "construction") quote = runtime.engine.quoteConstruction(teamId,requiredString(data,"originStationId"),requiredString(data,"targetNodeId"));
        else if (action === "bait") quote = runtime.engine.quoteBait(teamId,requiredString(data,"originStationId"),requiredString(data,"targetNodeId"));
        else throw new Error("Tento rozkaz nelze nacenit");
        json(response,200,{quote}); return;
      }
      json(response, 404, { error:"Nenalezeno" });
    } catch (caught) {
      json(response, 400, { error:czechError(caught) });
    }
  });
}
