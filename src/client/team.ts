import { api, enableMapNavigation, highlightMapRoute, mapAttributionHtml, mapById, mapSvg, missionTypeCs, phaseCs, routesSvg, storyTime, syncMissionRouteList, unitStatusCs, unitTypeCs, type MapRoute, type OrganizerContext, type TeamPayload, type TeamWirePayload } from "./shared.js";
import { createRequestId } from "./request-id.js";
import type { Mission, ResourceCost, TeamView } from "../domain/types.js";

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

const teamStyles = String.raw`
.team-app,.team-shell { min-width:0; }
.team-shell { position:fixed; inset:0; overflow:hidden; background:#f7f0dc; }
.team-map { position:absolute; inset:0; }
.team-map svg.map { display:block; width:100%; height:100%; min-height:0; border:0; border-radius:0; }
.team-topbar { right:auto; max-width:calc(100vw - 5rem); }
.team-topbar h1 { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.team-topbar #story-time { display:grid; align-self:stretch; place-items:center; line-height:normal; white-space:nowrap; }
.team-status-toggle { position:fixed; z-index:20; top:.75rem; right:.75rem; box-shadow:0 3px 14px #29251d55; }
.team-sidebar .admin-panel-content { display:grid; gap:.75rem; }
.team-sidebar .team-order-card { min-width:0; padding:.85rem 1rem 1rem; border:0; border-radius:0; background:transparent; box-shadow:none; }
.team-sidebar .team-order-card button,.team-sidebar select,.team-sidebar input { width:100%; min-height:44px; }
.team-sidebar .team-order-card .actions { display:grid; grid-template-columns:1fr; margin:0; }
.team-sidebar .team-order-card p { line-height:1.45; overflow-wrap:anywhere; }
.team-map-help { margin:0; line-height:1.45; }
.team-quick-menu { position:fixed; z-index:25; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.35rem; width:min(19rem,calc(100vw - 1.5rem)); padding:.4rem; border:1px solid #8d8068; border-radius:9px; background:#fffaf0f7; box-shadow:0 4px 18px #29251d66; }
.team-quick-menu button { min-width:0; min-height:42px; padding:.45rem .55rem; font-size:.78rem; line-height:1.2; }
.team-table-wrap { width:100%; overflow-x:auto; overscroll-behavior-inline:contain; }
.team-table-wrap table { min-width:460px; }
.team-sidebar .report { margin:.6rem 0; overflow-wrap:anywhere; }
.team-sidebar .report:first-child { margin-top:0; }
.team-sidebar .report:last-child { margin-bottom:0; }
.team-baits p { margin:.35rem 0; }
.team-app button:focus-visible,.team-app select:focus-visible,.team-app input:focus-visible,.team-app summary:focus-visible,.team-app a:focus-visible { outline:3px solid #d18c18; outline-offset:2px; }
@media (max-width:600px) {
  .team-topbar { top:.4rem; left:.4rem; right:.4rem; width:auto; max-width:none; padding:.55rem; gap:.4rem; }
  .team-topbar h1 { display:block; min-width:0; max-width:8rem; font-size:.95rem; }
  .team-topbar .status { padding:.18rem .4rem; white-space:nowrap; }
  .team-topbar #story-time { min-height:calc(2.05rem + 2px); font-size:.82rem; }
  .team-status-toggle { position:static; margin-left:auto; box-shadow:none; }
  .team-sidebar { max-height:calc(100vh - 5.55rem); max-height:calc(100dvh - 5.55rem - env(safe-area-inset-bottom)); padding-bottom:max(var(--layout-space),env(safe-area-inset-bottom)); scroll-padding-bottom:max(var(--layout-space),env(safe-area-inset-bottom)); }
  .team-sidebar .admin-panel-content { padding:.7rem .8rem .85rem; }
  .team-sidebar .report .actions { display:grid; grid-template-columns:1fr; }
  .team-sidebar .report .actions button { width:100%; min-height:44px; }
  .team-quick-menu { grid-template-columns:1fr; width:9rem; padding:.3rem; gap:.25rem; }
  .team-quick-menu button { min-height:36px; padding:.35rem .25rem; font-size:.8rem; }
  .team-table-wrap { overflow:visible; }
  .team-table-wrap table,.team-table-wrap tbody,.team-table-wrap tr,.team-table-wrap td { display:block; width:100%; min-width:0; }
  .team-table-wrap thead { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
  .team-table-wrap tr { padding:.55rem 0; border-bottom:1px solid #d8cfb9; }
  .team-table-wrap td { display:grid; grid-template-columns:minmax(6rem,38%) minmax(0,1fr); gap:.65rem; padding:.28rem 0; border:0; overflow-wrap:anywhere; }
  .team-table-wrap td::before { content:attr(data-label); color:#6e624d; font-weight:650; }
}
@media (max-width:420px) {
  .team-topbar h1 { max-width:5.5rem; }
  .team-topbar .status { display:none; }
}
`;

document.head.insertAdjacentHTML("beforeend", `<style>${teamStyles}</style>`);
app.className = "team-app";

app.innerHTML = `<div class="team-shell">
<div id="team-map" class="team-map"></div>
<div id="team-quick-menu" class="team-quick-menu" role="menu" aria-label="Rychlé akce ve vybraném bodě" hidden><button type="button" role="menuitem" data-quick-action="scout">Průzkumník</button><button type="button" role="menuitem" data-quick-action="patrol">+ bod patroly</button><button type="button" role="menuitem" data-quick-action="construction">Strážní věž</button><button type="button" role="menuitem" data-quick-action="bait">Návnada</button></div>
<header class="admin-topbar team-topbar"><button id="toggle-order-panels" class="panel-toggle secondary" aria-controls="team-order-sidebar" aria-expanded="true" title="Skrýt nebo zobrazit rozkazy">☰</button><h1 id="team-name"></h1><span id="phase" class="status"></span><strong id="story-time"></strong><button id="toggle-status-panels" class="panel-toggle secondary team-status-toggle" aria-controls="team-status-sidebar" aria-expanded="true" title="Skrýt nebo zobrazit stav týmu">☰</button></header>
<div id="error" class="error admin-error" role="alert" aria-live="polite"></div>
<aside id="team-order-sidebar" class="admin-sidebar admin-play-sidebar team-sidebar" aria-label="Rozkazy týmu">
<details class="admin-panel" open><summary>Cíl rozkazu — <strong id="selected-node">nic</strong></summary><div class="admin-panel-content"><p class="muted team-map-help">Klepnutím vyberte nejbližší bod cesty. Kolečkem nebo gestem mapu přibližte, tažením posuňte.</p></div></details>
<details class="admin-panel" open><summary>Průzkumník</summary><div class="admin-panel-content team-order-card"><label>Jednotka<select id="scout-unit"></select></label><label>Doba na místě (minut)<input id="scout-stay" type="number" min="0" value="60"></label><button id="send-scout">Zobrazit a potvrdit rozkaz</button></div></details>
<details class="admin-panel"><summary>Patrola</summary><div class="admin-panel-content team-order-card"><label>Jednotka<select id="patrol-unit"></select></label><p>Body: <span id="patrol-waypoints">žádné</span></p><div class="actions"><button class="secondary" id="add-waypoint">Přidat vybraný bod</button><button id="send-patrol">Zobrazit a potvrdit rozkaz</button></div></div></details>
<details class="admin-panel"><summary>Stavba strážní věže</summary><div class="admin-panel-content team-order-card"><label>Stavební četa<select id="builder-unit"></select></label><button id="send-builder">Zobrazit a potvrdit rozkaz</button></div></details>
<details class="admin-panel"><summary>Stavba návnady</summary><div class="admin-panel-content team-order-card"><p class="muted">Aktivní návnada přesměruje nejbližšího dosud nevypraveného banditu a poté se spotřebuje.</p><label>Stavební četa<select id="bait-builder-unit"></select></label><button id="send-bait">Zobrazit a potvrdit rozkaz</button></div></details>
<details class="admin-panel"><summary>Přesun jednotky</summary><div class="admin-panel-content team-order-card"><label>Jednotka<select id="transfer-unit"></select></label><label>Cílová základna<select id="transfer-station"></select></label><button id="send-transfer">Zobrazit a potvrdit rozkaz</button></div></details>
<details class="admin-panel"><summary>Nábor</summary><div class="admin-panel-content team-order-card"><label>Typ<select id="recruit-type"><option value="scout">Průzkumník</option><option value="patrol">Patrola</option><option value="builder">Stavební četa</option></select></label><label>Úroveň<select id="recruit-tier"><option value="basic">Základní</option><option value="advanced">Pokročilá</option></select></label><button id="recruit">Zahájit nábor</button></div></details>
</aside>
<aside id="team-status-sidebar" class="admin-sidebar admin-setup-sidebar team-sidebar" aria-label="Stav týmu a hlášení">
<details class="admin-panel" open><summary>Společný sklad</summary><div class="admin-panel-content"><div id="resource-storage" class="metrics"></div></div></details>
<details class="admin-panel" open><summary>Trasy aktivních jednotek</summary><div class="admin-panel-content"><div id="missions" class="mission-route-list"></div></div></details>
<details class="admin-panel" open><summary>Jednotky</summary><div class="admin-panel-content"><div class="team-table-wrap"><table><thead><tr><th>Jednotka</th><th>Typ</th><th>Stav</th><th>Stanoviště</th></tr></thead><tbody id="units"></tbody></table></div></div></details>
<details class="admin-panel"><summary>Návnady</summary><div class="admin-panel-content"><div id="baits" class="team-baits"></div></div></details>
<details class="admin-panel" open><summary>Hlášení</summary><div class="admin-panel-content"><div id="reports"></div></div></details>
</aside>
<small id="map-attribution" class="muted admin-attribution"></small>
</div>`;

function showError(message: string) { document.querySelector<HTMLDivElement>("#error")!.textContent = message; }

const quickMenu=document.querySelector<HTMLDivElement>("#team-quick-menu")!;

function closeQuickMenu():void {
  quickMenu.hidden=true;
}

function placeQuickMenu(clientX:number,clientY:number):void {
  const inset=8;
  const offset=10;
  quickMenu.hidden=false;
  const width=quickMenu.offsetWidth;
  const height=quickMenu.offsetHeight;
  const left=Math.min(Math.max(inset,clientX+offset),window.innerWidth-width-inset);
  const top=clientY-height/2;
  quickMenu.style.left=`${left}px`;
  quickMenu.style.top=`${Math.min(Math.max(inset,top),window.innerHeight-height-inset)}px`;
}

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

function formatCost(cost:ResourceCost):string {
  const labels={provisions:"zásob",currency:"mincí",stone:"kamene",lumber:"řeziva"};
  return Object.entries(cost).filter(([,quantity])=>quantity).map(([material,quantity])=>`${quantity} ${labels[material as keyof typeof labels]}`).join(", ")||"bez nákladů";
}

async function quoteAndOrder(payload: Record<string, unknown>) {
  if (submittingOrder) return;
  submittingOrder = true;
  if (last) patch(last);
  try {
    showError("");
    const result = await api<{quote:{routeNodeIds:string[];totalDistanceKm:number;travelCost:number;resourceCost:ResourceCost;endsAtMinute:number}}>(`/api/team/${teamId}/quote`, {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
    const quote = result.quote;
    if (window.confirm(`Potvrdit rozkaz?\nPo potvrzení ho nebude možné změnit.\n\nTrasa: ${quote.routeNodeIds.join(" → ")}\nVzdálenost: ${quote.totalDistanceKm.toFixed(1)} km\nCena: ${formatCost(quote.resourceCost)}\nDokončení / návrat: ${storyTime(quote.endsAtMinute)}`)) await order(payload);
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
  const resourceLabels={provisions:"Zásoby",silver:"Stříbro",gold:"Zlato",stone:"Kámen",cut_stone:"Opracovaný kámen",lumber:"Řezivo",hardwood:"Tvrdé dřevo"};
  document.querySelector("#resource-storage")!.innerHTML=Object.entries(state.resourceStorage).map(([resource,quantity])=>`<div><small>${resourceLabels[resource as keyof typeof resourceLabels]}</small><strong>${quantity}</strong></div>`).join("");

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
  const quickButtons=Object.fromEntries([...quickMenu.querySelectorAll<HTMLButtonElement>("[data-quick-action]")].map(button=>[button.dataset.quickAction!,button]));
  quickButtons.scout!.disabled=!ordersEnabled||available.every(unit=>unit.type!=="scout");
  quickButtons.patrol!.disabled=!ordersEnabled||available.every(unit=>unit.type!=="patrol");
  quickButtons.construction!.disabled=!ordersEnabled||available.every(unit=>unit.type!=="builder");
  quickButtons.bait!.disabled=!ordersEnabled||available.every(unit=>unit.type!=="builder");
  for (const button of Object.values(quickButtons)) button.title=button.disabled?phaseHint||"Není dostupná potřebná jednotka.":"";

  const unitsHtml = state.units.map(unit=>`<tr><td data-label="Jednotka">${unit.id}</td><td data-label="Typ">${unitTypeCs(unit.type)}</td><td data-label="Stav">${unitStatusCs(unit.status)}</td><td data-label="Stanoviště">${unit.stationId}</td></tr>`).join("");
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
  placeQuickMenu((event as MouseEvent).clientX,(event as MouseEvent).clientY);
});
quickMenu.addEventListener("click",event=>{
  const button=(event.target as Element).closest<HTMLButtonElement>("[data-quick-action]");
  if (!button||button.disabled||!last||!selectedNode) return;
  const available=last.state.units.filter(unit=>unit.status==="available");
  const firstUnit=(type:"scout"|"patrol"|"builder")=>available.find(unit=>unit.type===type)?.id;
  const action=button.dataset.quickAction;
  if (action==="patrol") {
    const unitId=firstUnit("patrol");
    if (!unitId) return;
    patrolWaypoints.push(selectedNode);
    const select=document.querySelector<HTMLSelectElement>("#patrol-unit")!;
    select.value=unitId;
    closeQuickMenu();
    patch(last);
    return;
  }
  const unitId=firstUnit(action==="scout"?"scout":"builder");
  if (!unitId) return;
  const targetNodeId=selectedNode;
  closeQuickMenu();
  if (action==="scout") void quoteAndOrder({action:"scout",unitId,destinationNodeId:targetNodeId,stayMinutes:Number((document.querySelector<HTMLInputElement>("#scout-stay")!).value)});
  if (action==="construction") void quoteAndOrder({action:"construction",unitId,targetNodeId});
  if (action==="bait") void quoteAndOrder({action:"bait",unitId,targetNodeId});
});
document.addEventListener("pointerdown",event=>{if (!(event.target as Element).closest("#team-quick-menu")) closeQuickMenu();});
document.addEventListener("keydown",event=>{if(event.key==="Escape") closeQuickMenu();});
window.addEventListener("resize",closeQuickMenu);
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

function toggleTeamSidebar(button:HTMLButtonElement,sidebar:HTMLElement,otherButton:HTMLButtonElement,otherSidebar:HTMLElement) {
  sidebar.hidden=!sidebar.hidden;
  button.setAttribute("aria-expanded",String(!sidebar.hidden));
  if (!sidebar.hidden&&matchMedia("(max-width: 600px)").matches) {
    otherSidebar.hidden=true;
    otherButton.setAttribute("aria-expanded","false");
  }
}
const orderToggle=document.querySelector<HTMLButtonElement>("#toggle-order-panels")!;
const statusToggle=document.querySelector<HTMLButtonElement>("#toggle-status-panels")!;
const orderSidebar=document.querySelector<HTMLElement>("#team-order-sidebar")!;
const statusSidebar=document.querySelector<HTMLElement>("#team-status-sidebar")!;
orderToggle.addEventListener("click",()=>toggleTeamSidebar(orderToggle,orderSidebar,statusToggle,statusSidebar));
statusToggle.addEventListener("click",()=>toggleTeamSidebar(statusToggle,statusSidebar,orderToggle,orderSidebar));
if (matchMedia("(max-width: 600px)").matches) {
  orderSidebar.hidden=true;
  statusSidebar.hidden=true;
  orderToggle.setAttribute("aria-expanded","false");
  statusToggle.setAttribute("aria-expanded","false");
}

let refreshPending=false;
async function applyWirePayload(payload:TeamWirePayload):Promise<void> {
  const map=await mapById(payload.mapId);
  patch({state:{...payload.state,map}});
}

async function refresh() {
  if (refreshPending) return;
  refreshPending=true;
  try {
    const payload=await api<TeamWirePayload>(`/api/team/${teamId}/state`);
    await applyWirePayload(payload);
  }
  catch (caught) { showError((caught as Error).message); }
  finally { refreshPending=false; }
}

if ("EventSource" in window) {
  const events=new EventSource(`/api/team/${teamId}/events`);
  events.addEventListener("state",event=>void applyWirePayload(JSON.parse((event as MessageEvent<string>).data) as TeamWirePayload).catch(caught=>showError((caught as Error).message)));
  events.addEventListener("tick",event=>{if(last){last.state.simMinute=(JSON.parse((event as MessageEvent<string>).data) as {simMinute:number}).simMinute;patch(last);}});
} else {
  void refresh();
  setInterval(()=>void refresh(),2_000);
}
