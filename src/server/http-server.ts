import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { UnitType } from "../domain/types.js";
import { page } from "./page.js";
import type { MatchRuntime } from "./runtime.js";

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

function requiredString(data: Record<string, unknown>, key: string): string {
  if (typeof data[key] !== "string" || data[key] === "") throw new Error(`Chybí údaj: ${key}`);
  return data[key];
}

function czechError(error: unknown): string {
  const message = (error as Error).message;
  const translations: Record<string,string> = {
    "Unit is not available":"Jednotka není volná.",
    "Too many patrol waypoints":"Patrola má pro svou úroveň příliš mnoho bodů.",
    "Scout stay exceeds tier limit":"Doba průzkumu překračuje limit úrovně.",
    "Construction target is beyond deployment range":"Cíl stavby leží mimo dosah základny.",
    "Expected match phase running":"Hra právě neběží.",
    "Report not found":"Hlášení nebylo nalezeno.",
    "Unknown station":"Stanoviště nebylo nalezeno.",
    "TPS must be between 0.25 and 50":"TPS musí být mezi 0,25 a 50.",
  };
  return translations[message] ?? message;
}

export function createReconServer(runtime: MatchRuntime) {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://local");
    try {
      if (url.pathname === "/") { response.writeHead(302, { location:"/admin" }); response.end(); return; }
      if (url.pathname === "/admin") { html(response, page("Správa hry", "/assets/admin.js")); return; }
      const teamPage = url.pathname.match(/^\/game\/([a-z0-9_-]+)$/);
      if (teamPage) {
        const teamId = teamPage[1]!;
        runtime.engine.teamView(teamId);
        html(response, page("Organizátor týmu", "/assets/team.js", { teamId })); return;
      }
      const asset = url.pathname.match(/^\/assets\/(admin|team|shared|request-id)\.js$/);
      if (asset) {
        const contents = await readFile(path.join(currentDirectory, "..", "client", `${asset[1]}.js`));
        response.writeHead(200, { "content-type":"text/javascript; charset=utf-8", "cache-control":"no-store" }); response.end(contents); return;
      }
      if (url.pathname === "/domain/graph.js") {
        const contents=await readFile(path.join(currentDirectory,"..","domain","graph.js"));
        response.writeHead(200,{"content-type":"text/javascript; charset=utf-8","cache-control":"no-store"}); response.end(contents); return;
      }
      if (url.pathname === "/api/admin/state" && request.method === "GET") {
        json(response, 200, { state: runtime.engine.state, ticksPerSecond: runtime.currentTicksPerSecond, standings: runtime.engine.standings() }); return;
      }
      if (url.pathname === "/api/admin/action" && request.method === "POST") {
        const data = await body(request); const requestId = requiredString(data, "requestId");
        const action = requiredString(data, "action");
        if (action === "setTps") {
          runtime.setTicksPerSecond(Number(data.ticksPerSecond));
          json(response, 200, { ok:true }); return;
        }
        await runtime.execute(async (engine) => {
          await engine.idempotent(requestId, async () => {
            if (action === "start") await engine.start(); else if (action === "pause") await engine.pause();
            else if (action === "resume") await engine.resume(); else if (action === "end") await engine.end();
            else if (action === "reveal") await engine.reveal(); else throw new Error("Neznámý povel správce");
          });
        });
        json(response, 200, { ok:true }); return;
      }
      const teamState = url.pathname.match(/^\/api\/team\/([a-z0-9_-]+)\/state$/);
      if (teamState && request.method === "GET") { json(response, 200, { state:runtime.engine.teamView(teamState[1]!) }); return; }
      const teamOrder = url.pathname.match(/^\/api\/team\/([a-z0-9_-]+)\/order$/);
      if (teamOrder && request.method === "POST") {
        const teamId = teamOrder[1]!; runtime.engine.teamView(teamId);
        const data = await body(request); const requestId = requiredString(data,"requestId");
        const action = requiredString(data,"action");
        await runtime.execute(async engine => {
          await engine.idempotent(requestId, async () => {
            if (action === "patrol") await engine.dispatchPatrol(teamId,requiredString(data,"unitId"),Array.isArray(data.waypointNodeIds)?data.waypointNodeIds.map(String):[]);
            else if (action === "scout") await engine.dispatchScout(teamId,requiredString(data,"unitId"),requiredString(data,"destinationNodeId"),Number(data.stayMinutes));
            else if (action === "construction") await engine.dispatchConstruction(teamId,requiredString(data,"unitId"),requiredString(data,"targetNodeId"));
            else if (action === "transfer") await engine.transfer(teamId,requiredString(data,"unitId"),requiredString(data,"destinationStationId"));
            else if (action === "recruit") await engine.recruit(teamId,requiredString(data,"type") as UnitType,requiredString(data,"tierId"));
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
        if (action === "patrol") quote = runtime.engine.quotePatrol(teamId,requiredString(data,"unitId"),Array.isArray(data.waypointNodeIds)?data.waypointNodeIds.map(String):[]);
        else if (action === "scout") quote = runtime.engine.quoteScout(teamId,requiredString(data,"unitId"),requiredString(data,"destinationNodeId"),Number(data.stayMinutes));
        else if (action === "construction") quote = runtime.engine.quoteConstruction(teamId,requiredString(data,"unitId"),requiredString(data,"targetNodeId"));
        else if (action === "transfer") quote = runtime.engine.quoteTransfer(teamId,requiredString(data,"unitId"),requiredString(data,"destinationStationId"));
        else throw new Error("Tento rozkaz nelze nacenit");
        json(response,200,{quote}); return;
      }
      json(response, 404, { error:"Nenalezeno" });
    } catch (caught) {
      json(response, 400, { error:czechError(caught) });
    }
  });
}
