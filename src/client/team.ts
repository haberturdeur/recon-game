import { api, enableMapNavigation, mapAttributionHtml, mapSvg, phaseCs, storyTime, unitStatusCs, unitTypeCs, type OrganizerContext, type TeamPayload } from "./shared.js";
import { createRequestId } from "./request-id.js";

declare global { var RECON_CONTEXT: OrganizerContext; }
const teamId = globalThis.RECON_CONTEXT.teamId;
const app = document.querySelector<HTMLDivElement>("#app")!;
let last: TeamPayload | undefined;
let selectedNode = "";
let patrolWaypoints: string[] = [];
let lastMapSignature = "";
let submittingOrder = false;

const teamStyles = String.raw`
.team-app { min-width:0; }
.team-app .team-header { padding:max(.75rem,env(safe-area-inset-top)) max(1rem,env(safe-area-inset-right)) .75rem max(1rem,env(safe-area-inset-left)); }
.team-app .team-header-meta { display:flex; flex-wrap:wrap; gap:.5rem .75rem; align-items:center; justify-content:flex-end; }
.team-app .team-main { width:100%; max-width:1440px; padding:clamp(.75rem,2vw,1.5rem); }
.team-app .team-map-card,.team-app .team-order-card,.team-app .team-data-card { min-width:0; }
.team-app .team-map-help { margin:.25rem 0 .8rem; line-height:1.45; }
.team-app .team-map { min-width:0; overflow:hidden; border-radius:8px; }
.team-app .team-map svg.map { display:block; height:clamp(430px,62vh,760px); min-height:0; }
.team-app .team-orders { grid-template-columns:repeat(3,minmax(0,1fr)); }
.team-app .team-order-card button { min-height:44px; }
.team-app .team-order-card > button { margin-top:auto; }
.team-app .team-order-card select,.team-app .team-order-card input { width:100%; min-height:44px; }
.team-app .team-table-wrap { width:100%; overflow-x:auto; overscroll-behavior-inline:contain; }
.team-app .team-table-wrap table { min-width:580px; }
.team-app .report { overflow-wrap:anywhere; }
.team-app button:focus-visible,.team-app select:focus-visible,.team-app input:focus-visible,.team-app a:focus-visible { outline:3px solid #d18c18; outline-offset:2px; }
@media (max-width:980px) {
  .team-app .team-orders { grid-template-columns:repeat(2,minmax(0,1fr)); }
}
@media (max-width:600px) {
  .team-app .team-header { align-items:flex-start; flex-wrap:wrap; gap:.45rem .75rem; }
  .team-app .team-header h1 { flex-basis:100%; font-size:1.05rem; }
  .team-app .team-header-meta { width:100%; justify-content:space-between; }
  .team-app .team-main { padding:.65rem max(.65rem,env(safe-area-inset-right)) calc(.9rem + env(safe-area-inset-bottom)) max(.65rem,env(safe-area-inset-left)); gap:.75rem; }
  .team-app .team-orders { grid-template-columns:minmax(0,1fr); gap:.75rem; }
  .team-app .team-map-card { padding:.7rem; }
  .team-app .team-map-card h2 { font-size:1.1rem; }
  .team-app .team-map svg.map { height:clamp(300px,52vh,500px); }
  .team-app .team-order-card .actions { display:grid; grid-template-columns:1fr; }
  .team-app .team-order-card .actions button,.team-app .report .actions button { width:100%; min-height:44px; }
  .team-app .team-table-wrap { overflow:visible; }
  .team-app .team-table-wrap table,.team-app .team-table-wrap tbody,.team-app .team-table-wrap tr,.team-app .team-table-wrap td { display:block; width:100%; min-width:0; }
  .team-app .team-table-wrap thead { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
  .team-app .team-table-wrap tr { padding:.55rem 0; border-bottom:1px solid #d8cfb9; }
  .team-app .team-table-wrap td { display:grid; grid-template-columns:minmax(6rem,38%) minmax(0,1fr); gap:.65rem; padding:.28rem 0; border:0; overflow-wrap:anywhere; }
  .team-app .team-table-wrap td::before { content:attr(data-label); color:#6e624d; font-weight:650; }
}
@media (max-width:360px) {
  .team-app .team-header-meta { align-items:flex-start; flex-direction:column; }
  .team-app .team-map svg.map { height:280px; }
}
@media (prefers-reduced-motion:reduce) {
  .team-app * { scroll-behavior:auto !important; }
}
`;

document.head.insertAdjacentHTML("beforeend", `<style>${teamStyles}</style>`);
app.className = "team-app";

app.innerHTML = `<header class="team-header"><h1 id="team-name"></h1><div class="team-header-meta"><span id="phase" class="status"></span><strong id="story-time"></strong></div></header>
<main class="team-main"><div id="error" class="error" role="alert" aria-live="polite"></div>
<section class="card team-map-card"><h2>Mapa pro zadávání rozkazů</h2><p class="muted team-map-help">Klepnutím vyberte nejbližší bod cesty. Kolečkem nebo gestem mapu přibližte, tažením posuňte. Vybráno: <strong id="selected-node">nic</strong></p><div id="team-map" class="team-map"></div><small id="map-attribution" class="muted"></small></section>
<div class="grid team-orders">
<section class="card team-order-card"><h2>Průzkumník</h2><label>Jednotka<select id="scout-unit"></select></label><label>Doba na místě (minut)<input id="scout-stay" type="number" min="0" value="60"></label><button id="send-scout">Zobrazit a potvrdit rozkaz</button></section>
<section class="card team-order-card"><h2>Patrola</h2><label>Jednotka<select id="patrol-unit"></select></label><p>Body: <span id="patrol-waypoints">žádné</span></p><div class="actions"><button class="secondary" id="add-waypoint">Přidat vybraný bod</button><button id="send-patrol">Zobrazit a potvrdit rozkaz</button></div></section>
<section class="card team-order-card"><h2>Stavba hlásky</h2><label>Stavební četa<select id="builder-unit"></select></label><button id="send-builder">Zobrazit a potvrdit rozkaz</button></section>
<section class="card team-order-card"><h2>Přesun jednotky</h2><label>Jednotka<select id="transfer-unit"></select></label><label>Cílová základna<select id="transfer-station"></select></label><button id="send-transfer">Zobrazit a potvrdit rozkaz</button></section>
<section class="card team-order-card"><h2>Nábor</h2><label>Typ<select id="recruit-type"><option value="scout">Průzkumník</option><option value="patrol">Patrola</option><option value="builder">Stavební četa</option></select></label><label>Úroveň<select id="recruit-tier"><option value="basic">Základní</option><option value="advanced">Pokročilá</option></select></label><button id="recruit">Zahájit nábor</button></section>
</div>
<section class="card team-data-card"><h2>Jednotky</h2><div class="team-table-wrap"><table><thead><tr><th>Jednotka</th><th>Typ</th><th>Stav</th><th>Stanoviště</th></tr></thead><tbody id="units"></tbody></table></div></section>
<section class="card team-data-card"><h2>Hlášení</h2><div id="reports"></div></section>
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

  const activeRoutes = state.missions.filter(mission=>mission.status==="active").map(mission=>mission.routeNodeIds);
  const mapSignature = JSON.stringify({stations:state.stations.map(station=>[station.id,station.nodeId]),routes:activeRoutes,selectedNode});
  if (mapSignature !== lastMapSignature) {
    document.querySelector<HTMLDivElement>("#team-map")!.innerHTML = mapSvg({map:state.map,stations:state.stations,routes:activeRoutes,selectedNode});
    lastMapSignature = mapSignature;
    enableMapNavigation(document.querySelector<HTMLDivElement>("#team-map")!, { pinchZoom:true });
  }
  document.querySelector<HTMLElement>("#map-attribution")!.innerHTML=mapAttributionHtml(state.map);

  const available = state.units.filter(unit=>unit.status==="available");
  const unitOptions = (type?: string) => available.filter(unit=>!type||unit.type===type).map(unit=>({value:unit.id,label:`${unit.id} (${unit.tierId})`}));
  syncOptions("scout-unit",unitOptions("scout"));
  syncOptions("patrol-unit",unitOptions("patrol"));
  syncOptions("builder-unit",unitOptions("builder"));
  syncOptions("transfer-unit",unitOptions());
  syncOptions("transfer-station",state.stations.map(station=>({value:station.id,label:station.id})));

  const ordersEnabled = state.phase === "running" && !submittingOrder;
  const phaseHint = state.phase !== "running" ? "Rozkazy lze zadávat pouze během spuštěné hry." : submittingOrder ? "Zpracovává se předchozí rozkaz." : "";
  document.querySelectorAll<HTMLButtonElement>("#send-scout,#send-patrol,#send-builder,#send-transfer,#recruit").forEach(button=>button.title=phaseHint);
  document.querySelector<HTMLButtonElement>("#send-scout")!.disabled = !ordersEnabled || !selectedNode || available.every(unit=>unit.type!=="scout");
  document.querySelector<HTMLButtonElement>("#add-waypoint")!.disabled = submittingOrder || !selectedNode;
  document.querySelector<HTMLButtonElement>("#send-patrol")!.disabled = !ordersEnabled || patrolWaypoints.length===0 || available.every(unit=>unit.type!=="patrol");
  document.querySelector<HTMLButtonElement>("#send-builder")!.disabled = !ordersEnabled || !selectedNode || available.every(unit=>unit.type!=="builder");
  document.querySelector<HTMLButtonElement>("#send-transfer")!.disabled = !ordersEnabled || available.length===0 || state.stations.length===0;
  document.querySelector<HTMLButtonElement>("#recruit")!.disabled = !ordersEnabled;

  const unitsHtml = state.units.map(unit=>`<tr><td data-label="Jednotka">${unit.id}</td><td data-label="Typ">${unitTypeCs(unit.type)}</td><td data-label="Stav">${unitStatusCs(unit.status)}</td><td data-label="Stanoviště">${unit.stationId}</td></tr>`).join("");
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
  lastMapSignature = "";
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
document.querySelector("#send-transfer")!.addEventListener("click",()=>void quoteAndOrder({action:"transfer",unitId:(document.querySelector<HTMLSelectElement>("#transfer-unit")!).value,destinationStationId:(document.querySelector<HTMLSelectElement>("#transfer-station")!).value}));
document.querySelector("#recruit")!.addEventListener("click",()=>void order({action:"recruit",type:(document.querySelector<HTMLSelectElement>("#recruit-type")!).value,tierId:(document.querySelector<HTMLSelectElement>("#recruit-tier")!).value}));

async function refresh() {
  try { patch(await api<TeamPayload>(`/api/team/${teamId}/state`)); }
  catch (caught) { showError((caught as Error).message); }
}

void refresh();
setInterval(()=>void refresh(),2_000);
