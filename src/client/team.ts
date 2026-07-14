import { api, enableMapNavigation, highlightMapRoute, mapAttributionHtml, mapSvg, missionTypeCs, phaseCs, routesSvg, storyTime, syncMissionRouteList, unitStatusCs, unitTypeCs, type MapRoute, type OrganizerContext, type TeamPayload } from "./shared.js";
import { createRequestId } from "./request-id.js";
import type { Mission, TeamView } from "../domain/types.js";

declare global { var RECON_CONTEXT: OrganizerContext; }
const teamId = globalThis.RECON_CONTEXT.teamId;
const app = document.querySelector<HTMLDivElement>("#app")!;
let last: TeamPayload | undefined;
let selectedNode = "";
let patrolWaypoints: string[] = [];
let lastMapSignature = "";
let submittingOrder = false;
const hiddenMissionRouteIds=new Set<string>();
let teamRouteSignature="";
let highlightedMissionRoute="";

app.innerHTML = `<header><h1 id="team-name"></h1><span id="phase" class="status"></span><strong id="story-time"></strong></header>
<main><div id="error" class="error"></div>
<section class="card"><h2>Mapa pro zadávání rozkazů</h2><p class="muted">Klepnutím vyberte nejbližší bod cesty. Kolečkem nebo gestem mapu přibližte, tažením posuňte. Vybráno: <strong id="selected-node">nic</strong></p><div id="team-map"></div><small id="map-attribution" class="muted"></small><h3>Trasy aktivních jednotek</h3><div id="missions" class="mission-route-list"></div></section>
<div class="grid">
<section class="card team-order-card"><h2>Průzkumník</h2><label>Jednotka<select id="scout-unit"></select></label><label>Doba na místě (minut)<input id="scout-stay" type="number" min="0" value="60"></label><button id="send-scout">Zobrazit a potvrdit rozkaz</button></section>
<section class="card team-order-card"><h2>Patrola</h2><label>Jednotka<select id="patrol-unit"></select></label><p>Body: <span id="patrol-waypoints">žádné</span></p><div class="actions"><button class="secondary" id="add-waypoint">Přidat vybraný bod</button><button id="send-patrol">Zobrazit a potvrdit rozkaz</button></div></section>
<section class="card team-order-card"><h2>Stavba hlásky</h2><label>Stavební četa<select id="builder-unit"></select></label><button id="send-builder">Zobrazit a potvrdit rozkaz</button></section>
<section class="card team-order-card"><h2>Stavba návnady</h2><p class="muted">Aktivní návnada přesměruje nejbližšího dosud nevypraveného banditu a poté se spotřebuje.</p><label>Stavební četa<select id="bait-builder-unit"></select></label><button id="send-bait">Zobrazit a potvrdit rozkaz</button></section>
<section class="card team-order-card"><h2>Přesun jednotky</h2><label>Jednotka<select id="transfer-unit"></select></label><label>Cílová základna<select id="transfer-station"></select></label><button id="send-transfer">Zobrazit a potvrdit rozkaz</button></section>
<section class="card team-order-card"><h2>Nábor</h2><label>Typ<select id="recruit-type"><option value="scout">Průzkumník</option><option value="patrol">Patrola</option><option value="builder">Stavební četa</option></select></label><label>Úroveň<select id="recruit-tier"><option value="basic">Základní</option><option value="advanced">Pokročilá</option></select></label><button id="recruit">Zahájit nábor</button></section>
</div>
<section class="card"><h2>Návnady</h2><div id="baits"></div></section>
<section class="card"><h2>Jednotky</h2><table><thead><tr><th>Jednotka</th><th>Typ</th><th>Stav</th><th>Stanoviště</th></tr></thead><tbody id="units"></tbody></table></section>
<section class="card"><h2>Hlášení</h2><div id="reports"></div></section>
</main>`;

function showError(message: string) { document.querySelector<HTMLDivElement>("#error")!.textContent = message; }

function syncOptions(selectId: string, options: Array<{value:string;label:string}>) {
  const select = document.querySelector<HTMLSelectElement>(`#${selectId}`)!;
  const signature = options.map(option=>`${option.value}:${option.label}`).join("|");
  if (select.dataset.signature === signature) return;
  const previous = select.value;
  select.replaceChildren(...options.map(option => new Option(option.label, option.value)));
  if (options.some(option=>option.value===previous)) select.value = previous;
  select.dataset.signature = signature;
}

function activeMissions(state:TeamView):Mission[] {
  return state.missions.filter(mission=>mission.status==="active");
}

function teamMissionRoutes(state:TeamView):MapRoute[] {
  return activeMissions(state).filter(mission=>!hiddenMissionRouteIds.has(mission.id)).map(mission=>({
    id:mission.id,nodeIds:mission.routeNodeIds,color:state.team.color,label:`${mission.unitId} — ${missionTypeCs(mission.type)}`,
  }));
}

function patchTeamRouteLayer(state:TeamView,force=false):void {
  const routes=teamMissionRoutes(state);
  const signature=JSON.stringify(routes.map(route=>[route.id,route.color,route.nodeIds]));
  if (!force&&signature===teamRouteSignature) return;
  const container=document.querySelector<HTMLDivElement>("#team-map")!;
  const layer=container.querySelector<SVGGElement>("[data-map-layer=routes]");
  if (layer) layer.innerHTML=routesSvg(state.map,routes);
  teamRouteSignature=signature;
  if (highlightedMissionRoute) highlightMapRoute(container,highlightedMissionRoute,true);
}

function renderTeamMissionList(state:TeamView):void {
  for (const id of hiddenMissionRouteIds) if (!state.missions.some(mission=>mission.id===id&&mission.status==="active")) hiddenMissionRouteIds.delete(id);
  syncMissionRouteList({
    container:document.querySelector<HTMLElement>("#missions")!,missions:activeMissions(state),simMinute:state.simMinute,hiddenMissionIds:hiddenMissionRouteIds,
    labelFor:mission=>`${mission.unitId} · ${missionTypeCs(mission.type)}`,
    colorFor:()=>state.team.color,
    onVisibilityChange:(missionId,visible)=>{
      if (visible) hiddenMissionRouteIds.delete(missionId); else hiddenMissionRouteIds.add(missionId);
      if (last) { patchTeamRouteLayer(last.state,true); renderTeamMissionList(last.state); }
    },
    onHighlight:(missionId,highlighted)=>{
      highlightedMissionRoute=highlighted?missionId:"";
      highlightMapRoute(document.querySelector<HTMLElement>("#team-map")!,missionId,highlighted);
    },
  });
}

async function order(payload: Record<string, unknown>) {
  try {
    showError("");
    await api(`/api/team/${teamId}/order`, { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({...payload,requestId:createRequestId()}) });
    patrolWaypoints = [];
    await refresh();
  } catch (caught) { showError((caught as Error).message); }
}

async function quoteAndOrder(payload: Record<string, unknown>) {
  if (submittingOrder) return;
  submittingOrder = true;
  if (last) patch(last);
  try {
    showError("");
    const result = await api<{quote:{routeNodeIds:string[];totalDistanceKm:number;travelCost:number;endsAtMinute:number}}>(`/api/team/${teamId}/quote`, {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
    const quote = result.quote;
    if (window.confirm(`Potvrdit uzamčený rozkaz?\n\nTrasa: ${quote.routeNodeIds.join(" → ")}\nVzdálenost: ${quote.totalDistanceKm.toFixed(1)} km\nCena: ${quote.travelCost} travel_cost\nDokončení / návrat: ${storyTime(quote.endsAtMinute)}`)) await order(payload);
  } catch (caught) { showError((caught as Error).message); }
  finally {
    submittingOrder = false;
    if (last) patch(last);
  }
}

function patch(payload: TeamPayload) {
  last = payload;
  const state = payload.state;
  document.querySelector("#team-name")!.innerHTML = `<span style="color:${state.team.color}">●</span> ${state.team.displayName}`;
  document.querySelector("#phase")!.textContent = phaseCs(state.phase);
  document.querySelector("#story-time")!.textContent = storyTime(state.simMinute);
  document.querySelector("#selected-node")!.textContent = selectedNode || "nic";
  document.querySelector("#patrol-waypoints")!.textContent = patrolWaypoints.join(" → ") || "žádné";

  const activeRoutes = teamMissionRoutes(state);
  const mapSignature = JSON.stringify({map:state.map.id,stations:state.stations.map(station=>[station.id,station.nodeId]),baits:state.baits.map(bait=>[bait.id,bait.nodeId,bait.status])});
  const mapContainer=document.querySelector<HTMLDivElement>("#team-map")!;
  if (mapSignature !== lastMapSignature) {
    mapContainer.innerHTML = mapSvg({map:state.map,stations:state.stations,teams:[state.team],baits:state.baits,routes:activeRoutes,selectedNode});
    lastMapSignature = mapSignature;
    teamRouteSignature=JSON.stringify(activeRoutes.map(route=>[route.id,route.color,route.nodeIds]));
    enableMapNavigation(mapContainer);
  } else patchTeamRouteLayer(state);
  mapContainer.querySelectorAll<SVGElement>("[data-node].selected").forEach(node=>node.classList.remove("selected"));
  [...mapContainer.querySelectorAll<SVGElement>("[data-node]")].find(node=>node.dataset.node===selectedNode)?.classList.add("selected");
  document.querySelector<HTMLElement>("#map-attribution")!.innerHTML=mapAttributionHtml(state.map);
  renderTeamMissionList(state);

  const available = state.units.filter(unit=>unit.status==="available");
  const unitOptions = (type?: string) => available.filter(unit=>!type||unit.type===type).map(unit=>({value:unit.id,label:`${unit.id} (${unit.tierId})`}));
  syncOptions("scout-unit",unitOptions("scout"));
  syncOptions("patrol-unit",unitOptions("patrol"));
  syncOptions("builder-unit",unitOptions("builder"));
  syncOptions("bait-builder-unit",unitOptions("builder"));
  syncOptions("transfer-unit",unitOptions());
  syncOptions("transfer-station",state.stations.map(station=>({value:station.id,label:station.id})));

  const ordersEnabled = state.phase === "running" && !submittingOrder;
  const phaseHint = state.phase !== "running" ? "Rozkazy lze zadávat pouze během spuštěné hry." : submittingOrder ? "Zpracovává se předchozí rozkaz." : "";
  document.querySelectorAll<HTMLButtonElement>("#send-scout,#send-patrol,#send-builder,#send-bait,#send-transfer,#recruit").forEach(button=>button.title=phaseHint);
  document.querySelector<HTMLButtonElement>("#send-scout")!.disabled = !ordersEnabled || !selectedNode || available.every(unit=>unit.type!=="scout");
  document.querySelector<HTMLButtonElement>("#add-waypoint")!.disabled = submittingOrder || !selectedNode;
  document.querySelector<HTMLButtonElement>("#send-patrol")!.disabled = !ordersEnabled || patrolWaypoints.length===0 || available.every(unit=>unit.type!=="patrol");
  document.querySelector<HTMLButtonElement>("#send-builder")!.disabled = !ordersEnabled || !selectedNode || available.every(unit=>unit.type!=="builder");
  document.querySelector<HTMLButtonElement>("#send-bait")!.disabled = !ordersEnabled || !selectedNode || available.every(unit=>unit.type!=="builder");
  document.querySelector<HTMLButtonElement>("#send-transfer")!.disabled = !ordersEnabled || available.length===0 || state.stations.length===0;
  document.querySelector<HTMLButtonElement>("#recruit")!.disabled = !ordersEnabled;

  const unitsHtml = state.units.map(unit=>`<tr><td>${unit.id}</td><td>${unitTypeCs(unit.type)}</td><td>${unitStatusCs(unit.status)}</td><td>${unit.stationId}</td></tr>`).join("");
  document.querySelector("#baits")!.innerHTML=state.baits.length?state.baits.map(bait=>`<p><strong>${bait.status==="active"?"Aktivní":"Spotřebovaná"}</strong> · ${bait.nodeId}</p>`).join(""):`<p class="muted">Žádné návnady.</p>`;
  const unitsBody = document.querySelector<HTMLTableSectionElement>("#units")!;
  if (unitsBody.innerHTML !== unitsHtml) unitsBody.innerHTML = unitsHtml;
  const reportsHtml = state.reports.slice().reverse().map(report=>`<article class="report ${report.status}"><h3>${report.titleCs}</h3><p>${report.bodyCs}</p><div class="actions">${report.status==="new"?`<button data-report-read="${report.id}">Přečteno organizátorem</button>`:""}${report.status!=="delivered"?`<button data-report-delivered="${report.id}">Slovně předáno týmu</button>`:`<span class="status">Předáno</span>`}</div></article>`).join("") || `<p class="muted">Žádná hlášení.</p>`;
  const reports = document.querySelector<HTMLDivElement>("#reports")!;
  if (reports.innerHTML !== reportsHtml) reports.innerHTML = reportsHtml;
}

document.querySelector("#team-map")!.addEventListener("click", event => {
  const container=event.currentTarget as HTMLDivElement;
  if (container.dataset.suppressMapClick || !last) return;
  const node = (event.target as Element).closest<SVGElement>("[data-node]");
  if (node) selectedNode=node.dataset.node!;
  else {
    const svg=container.querySelector<SVGSVGElement>("svg.map");
    const matrix=svg?.getScreenCTM()?.inverse();
    if (!svg || !matrix) return;
    const point=svg.createSVGPoint();
    point.x=(event as MouseEvent).clientX; point.y=(event as MouseEvent).clientY;
    const local=point.matrixTransform(matrix);
    selectedNode=last.state.map.nodes.reduce((best,candidate)=>{
      const distance=Math.hypot(candidate.x-local.x,candidate.y-local.y);
      return distance<best.distance?{id:candidate.id,distance}:best;
    },{id:last.state.map.nodes[0]!.id,distance:Infinity}).id;
  }
  if (last) patch(last);
});
document.querySelector("#reports")!.addEventListener("click", event => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button");
  if (button?.dataset.reportRead) void order({action:"reportStatus",reportId:button.dataset.reportRead,status:"read"});
  if (button?.dataset.reportDelivered) void order({action:"reportStatus",reportId:button.dataset.reportDelivered,status:"delivered"});
});
document.querySelector("#add-waypoint")!.addEventListener("click",()=>{if(selectedNode){patrolWaypoints.push(selectedNode);if(last)patch(last);}});
document.querySelector("#send-scout")!.addEventListener("click",()=>void quoteAndOrder({action:"scout",unitId:(document.querySelector<HTMLSelectElement>("#scout-unit")!).value,destinationNodeId:selectedNode,stayMinutes:Number((document.querySelector<HTMLInputElement>("#scout-stay")!).value)}));
document.querySelector("#send-patrol")!.addEventListener("click",()=>void quoteAndOrder({action:"patrol",unitId:(document.querySelector<HTMLSelectElement>("#patrol-unit")!).value,waypointNodeIds:[...patrolWaypoints]}));
document.querySelector("#send-builder")!.addEventListener("click",()=>void quoteAndOrder({action:"construction",unitId:(document.querySelector<HTMLSelectElement>("#builder-unit")!).value,targetNodeId:selectedNode}));
document.querySelector("#send-bait")!.addEventListener("click",()=>void quoteAndOrder({action:"bait",unitId:(document.querySelector<HTMLSelectElement>("#bait-builder-unit")!).value,targetNodeId:selectedNode}));
document.querySelector("#send-transfer")!.addEventListener("click",()=>void quoteAndOrder({action:"transfer",unitId:(document.querySelector<HTMLSelectElement>("#transfer-unit")!).value,destinationStationId:(document.querySelector<HTMLSelectElement>("#transfer-station")!).value}));
document.querySelector("#recruit")!.addEventListener("click",()=>void order({action:"recruit",type:(document.querySelector<HTMLSelectElement>("#recruit-type")!).value,tierId:(document.querySelector<HTMLSelectElement>("#recruit-tier")!).value}));

async function refresh() {
  try { patch(await api<TeamPayload>(`/api/team/${teamId}/state`)); }
  catch (caught) { showError((caught as Error).message); }
}

void refresh();
setInterval(()=>void refresh(),2_000);
