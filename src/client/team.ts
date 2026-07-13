import { api, mapSvg, phaseCs, storyTime, unitStatusCs, unitTypeCs, type OrganizerContext, type TeamPayload } from "./shared.js";
import { createRequestId } from "./request-id.js";

declare global { var RECON_CONTEXT: OrganizerContext; }
const teamId = globalThis.RECON_CONTEXT.teamId;
const app = document.querySelector<HTMLDivElement>("#app")!;
let last: TeamPayload | undefined;
let selectedNode = "";
let patrolWaypoints: string[] = [];
let error = "";

async function order(payload: Record<string, unknown>) {
  try {
    error = "";
    await api(`/api/team/${teamId}/order`, { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({ ...payload, requestId:createRequestId() }) });
    patrolWaypoints = [];
    await refresh();
  } catch (caught) { error = (caught as Error).message; renderLast(); }
}

async function quoteAndOrder(payload: Record<string, unknown>) {
  try {
    const result = await api<{quote:{routeNodeIds:string[];totalDistanceKm:number;travelCost:number;endsAtMinute:number}}>(`/api/team/${teamId}/quote`, {
      method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(payload),
    });
    const quote = result.quote;
    const confirmed = window.confirm(`Potvrdit uzamčený rozkaz?\n\nTrasa: ${quote.routeNodeIds.join(" → ")}\nVzdálenost: ${quote.totalDistanceKm.toFixed(1)} km\nCena: ${quote.travelCost} travel_cost\nDokončení / návrat: ${storyTime(quote.endsAtMinute)}`);
    if (confirmed) await order(payload);
  } catch (caught) { error=(caught as Error).message; renderLast(); }
}

async function reportStatus(reportId: string, status: "read" | "delivered") {
  await order({ action:"reportStatus", reportId, status });
}

function unitOptions(type?: string) {
  const units = last?.state.units.filter(unit => unit.status === "available" && (!type || unit.type === type)) ?? [];
  return units.map(unit => `<option value="${unit.id}">${unit.id} (${unit.tierId})</option>`).join("");
}

function renderLast() { if (last) render(last); }
function render(payload: TeamPayload) {
  last = payload;
  const state = payload.state;
  app.innerHTML = `<header><h1><span style="color:${state.team.color}">●</span> ${state.team.displayName}</h1><span class="status">${phaseCs(state.phase)}</span><strong>${storyTime(state.simMinute)}</strong></header>
  <main><div class="error">${error}</div>
  <section class="card"><h2>Mapa pro zadávání rozkazů</h2><p class="muted">Klepnutím vyberte nejbližší bod cesty. Vybráno: <strong>${selectedNode || "nic"}</strong></p>${mapSvg({map:state.map,stations:state.stations,routes:state.missions.filter(m=>m.status==="active").map(m=>m.routeNodeIds),selectedNode})}</section>
  <div class="grid">
  <section class="card"><h2>Průzkumník</h2><label>Jednotka<select id="scout-unit">${unitOptions("scout")}</select></label><label>Doba na místě (minut)<input id="scout-stay" type="number" min="0" value="60"></label><button id="send-scout" ${!selectedNode ? "disabled" : ""}>Zobrazit a potvrdit rozkaz</button></section>
  <section class="card"><h2>Patrola</h2><label>Jednotka<select id="patrol-unit">${unitOptions("patrol")}</select></label><p>Body: ${patrolWaypoints.join(" → ") || "žádné"}</p><div class="actions"><button class="secondary" id="add-waypoint" ${!selectedNode ? "disabled" : ""}>Přidat vybraný bod</button><button id="send-patrol" ${patrolWaypoints.length===0 ? "disabled" : ""}>Zobrazit a potvrdit rozkaz</button></div></section>
  <section class="card"><h2>Stavba hlásky</h2><label>Stavební četa<select id="builder-unit">${unitOptions("builder")}</select></label><button id="send-builder" ${!selectedNode ? "disabled" : ""}>Zobrazit a potvrdit rozkaz</button></section>
  <section class="card"><h2>Přesun jednotky</h2><label>Jednotka<select id="transfer-unit">${unitOptions()}</select></label><label>Cílová základna<select id="transfer-station">${state.stations.map(station=>`<option value="${station.id}">${station.id}</option>`).join("")}</select></label><button id="send-transfer">Zobrazit a potvrdit rozkaz</button></section>
  <section class="card"><h2>Nábor</h2><label>Typ<select id="recruit-type"><option value="scout">Průzkumník</option><option value="patrol">Patrola</option><option value="builder">Stavební četa</option></select></label><label>Úroveň<select id="recruit-tier"><option value="basic">Základní</option><option value="advanced">Pokročilá</option></select></label><button id="recruit">Zahájit nábor</button></section>
  </div>
  <section class="card"><h2>Jednotky</h2><table><thead><tr><th>Jednotka</th><th>Typ</th><th>Stav</th><th>Stanoviště</th></tr></thead><tbody>${state.units.map(unit=>`<tr><td>${unit.id}</td><td>${unitTypeCs(unit.type)}</td><td>${unitStatusCs(unit.status)}</td><td>${unit.stationId}</td></tr>`).join("")}</tbody></table></section>
  <section class="card"><h2>Hlášení</h2>${state.reports.slice().reverse().map(report=>`<article class="report ${report.status}"><h3>${report.titleCs}</h3><p>${report.bodyCs}</p><div class="actions">${report.status==="new"?`<button data-report-read="${report.id}">Přečteno organizátorem</button>`:""}${report.status!=="delivered"?`<button data-report-delivered="${report.id}">Slovně předáno týmu</button>`:`<span class="status">Předáno</span>`}</div></article>`).join("") || `<p class="muted">Žádná hlášení.</p>`}</section>
  </main>`;
  document.querySelectorAll<SVGElement>("[data-node]").forEach(node => node.addEventListener("click", () => { selectedNode = node.dataset.node!; renderLast(); }));
  document.querySelector<HTMLButtonElement>("#add-waypoint")?.addEventListener("click",()=>{ if(selectedNode) patrolWaypoints.push(selectedNode); renderLast(); });
  document.querySelector<HTMLButtonElement>("#send-scout")?.addEventListener("click",()=>void quoteAndOrder({action:"scout",unitId:(document.querySelector<HTMLSelectElement>("#scout-unit")!).value,destinationNodeId:selectedNode,stayMinutes:Number((document.querySelector<HTMLInputElement>("#scout-stay")!).value)}));
  document.querySelector<HTMLButtonElement>("#send-patrol")?.addEventListener("click",()=>void quoteAndOrder({action:"patrol",unitId:(document.querySelector<HTMLSelectElement>("#patrol-unit")!).value,waypointNodeIds:patrolWaypoints}));
  document.querySelector<HTMLButtonElement>("#send-builder")?.addEventListener("click",()=>void quoteAndOrder({action:"construction",unitId:(document.querySelector<HTMLSelectElement>("#builder-unit")!).value,targetNodeId:selectedNode}));
  document.querySelector<HTMLButtonElement>("#send-transfer")?.addEventListener("click",()=>void quoteAndOrder({action:"transfer",unitId:(document.querySelector<HTMLSelectElement>("#transfer-unit")!).value,destinationStationId:(document.querySelector<HTMLSelectElement>("#transfer-station")!).value}));
  document.querySelector<HTMLButtonElement>("#recruit")?.addEventListener("click",()=>void order({action:"recruit",type:(document.querySelector<HTMLSelectElement>("#recruit-type")!).value,tierId:(document.querySelector<HTMLSelectElement>("#recruit-tier")!).value}));
  document.querySelectorAll<HTMLButtonElement>("[data-report-read]").forEach(button=>button.addEventListener("click",()=>void reportStatus(button.dataset.reportRead!,"read")));
  document.querySelectorAll<HTMLButtonElement>("[data-report-delivered]").forEach(button=>button.addEventListener("click",()=>void reportStatus(button.dataset.reportDelivered!,"delivered")));
}

async function refresh() { try { render(await api<TeamPayload>(`/api/team/${teamId}/state`)); } catch(caught) { error=(caught as Error).message; renderLast(); } }
void refresh();
setInterval(()=>void refresh(),2_000);
