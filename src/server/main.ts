import { access, mkdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { configForMap } from "../domain/map-config.js";
import { generateOrganicMap } from "../domain/organic-map.js";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { largeSyntheticCampNodeId, largeSyntheticMap } from "../domain/large-synthetic-map.js";
import type { RoadMap } from "../domain/types.js";
import { createReconServer } from "./http-server.js";
import { MatchRuntime } from "./runtime.js";
import { MatchStore } from "../persistence/match-store.js";

const dataDirectory = path.resolve(process.env.RECON_DATA_DIR ?? "data");
const requestedMatchId = process.env.RECON_MATCH_ID;
const port = Number(process.env.PORT ?? 8787);
const mapName = process.env.RECON_MAP ?? "standard";
const mapFile = process.env.RECON_MAP_FILE;
if (!mapFile && !(["standard", "large", "organic"] as const).includes(mapName as "standard" | "large" | "organic")) {
  throw new Error(`Unknown RECON_MAP: ${mapName}. Use standard, large, or organic.`);
}
const selectedMap: RoadMap = mapFile
  ? JSON.parse(await readFile(path.resolve(mapFile),"utf8")) as RoadMap
  : mapName === "large" ? largeSyntheticMap
  : mapName === "organic" ? generateOrganicMap({seed:process.env.RECON_MAP_SEED ?? "organic-demo"})
  : syntheticMap;
if (!selectedMap.id || selectedMap.nodes.length<2 || selectedMap.edges.length<1) throw new Error("Selected map file is not a valid road map");
const defaultCampNodeId = selectedMap.defaultCampNodeId ?? (mapName === "large" ? largeSyntheticCampNodeId : "E2");
const campNodeId = process.env.RECON_CAMP_NODE ?? defaultCampNodeId;
const selectedConfig = configForMap(selectedMap, campNodeId, defaultConfig);
await mkdir(dataDirectory, { recursive:true });

let runtime: MatchRuntime;
const savedMatches=await MatchStore.list(dataDirectory);
const matchId=requestedMatchId??savedMatches[0]?.id;
let matchExists=false;
if (matchId) {
  const selectedStore=new MatchStore(dataDirectory,matchId);
  try { await access(selectedStore.eventPath); matchExists=true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code!=="ENOENT") throw error; }
}
if (matchId&&matchExists) {
  runtime = await MatchRuntime.load(dataDirectory, matchId);
} else {
  const draftId=requestedMatchId??`draft-${new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"").replace("T","-")}-${randomUUID().slice(0,8)}`;
  runtime = await MatchRuntime.create(dataDirectory, {
    id:draftId, seed:process.env.RECON_SEED ?? randomUUID(), map:selectedMap,
    config:selectedConfig, teams:exampleTeams(), campNodeId,
  });
}
runtime.startClock();
const server = createReconServer(runtime,{newGameTeams:exampleTeams()});
server.listen(port, "0.0.0.0", () => {
  const addresses = Object.values(os.networkInterfaces()).flat().filter((item) => item?.family === "IPv4" && !item.internal).map((item) => `http://${item!.address}:${port}/admin`);
  console.log(`Recon Game běží na http://localhost:${port}/admin`);
  console.log(`USB DEPO hub: http://localhost:${port}/depo-mux`);
  for (const address of addresses) console.log(`LAN: ${address}`);
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
  await runtime.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
