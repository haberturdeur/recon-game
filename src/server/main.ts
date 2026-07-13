import { access, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { defaultConfig, exampleTeams, syntheticMap } from "../domain/synthetic-map.js";
import { createReconServer } from "./http-server.js";
import { MatchRuntime } from "./runtime.js";

const dataDirectory = path.resolve(process.env.RECON_DATA_DIR ?? "data");
const matchId = process.env.RECON_MATCH_ID ?? "demo";
const port = Number(process.env.PORT ?? 8787);
await mkdir(dataDirectory, { recursive:true });

let runtime: MatchRuntime;
try {
  await access(path.join(dataDirectory, matchId, "events.jsonl"));
  runtime = await MatchRuntime.load(dataDirectory, matchId);
} catch {
  runtime = await MatchRuntime.create(dataDirectory, {
    id:matchId, seed:process.env.RECON_SEED ?? "demo-seed", map:syntheticMap,
    config:defaultConfig, teams:exampleTeams(), campNodeId:process.env.RECON_CAMP_NODE ?? "E2",
  });
}
runtime.startClock();
const server = createReconServer(runtime);
server.listen(port, "0.0.0.0", () => {
  const addresses = Object.values(os.networkInterfaces()).flat().filter((item) => item?.family === "IPv4" && !item.internal).map((item) => `http://${item!.address}:${port}/admin`);
  console.log(`Recon Game běží na http://localhost:${port}/admin`);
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
