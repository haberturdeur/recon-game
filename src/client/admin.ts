import { adminOverlaySvg, api, enableMapNavigation, mapAttributionHtml, mapSvg, missionTypeCs, phaseCs, routesSvg, stationsSvg, storyTime, type AdminPayload } from "./shared.js";
import { createRequestId } from "./request-id.js";

const app = document.querySelector<HTMLDivElement>("#app")!;
let last: AdminPayload | undefined;
let renderedMapId = "";

app.innerHTML = `<header><h1>Správa průzkumné hry</h1><span id="phase" class="status"></span><strong id="story-time"></strong></header>
<main><div id="error" class="error"></div>
<section class="card"><div class="actions">
  <button data-action="start">Spustit hru</button>
  <button data-action="pause">Pozastavit</button>
  <button data-action="resume">Pokračovat</button>
  <button class="danger" data-action="end">Ukončit</button>
  <button data-action="reveal">Odhalit výsledky</button>
  <label>Rychlost simulace<select id="tps">${[0.25,0.5,1,2,5,10,20,50].map(value=>`<option value="${value}">${value} TPS</option>`).join("")}</select></label>
</div></section>
<section class="card"><h2>Vševědoucí mapa — <span id="map-name"></span></h2><div id="admin-map"></div><small id="map-attribution" class="muted"></small></section>
<div class="grid"><section class="card"><h2>Týmy</h2><div id="teams"></div></section>
<section class="card"><h2>Pořadí objevů</h2><div id="standings"></div></section></div>
<section class="card"><h2>Aktivní výpravy</h2><table><thead><tr><th>Tým</th><th>Typ</th><th>Návrat</th><th>Cena</th></tr></thead><tbody id="missions"></tbody></table></section>
</main>`;

function showError(message: string) {
  document.querySelector<HTMLDivElement>("#error")!.textContent = message;
}

async function action(name: string) {
  try {
    showError("");
    await api("/api/admin/action", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({action:name,requestId:createRequestId()}) });
    await refresh();
  } catch (caught) { showError((caught as Error).message); }
}

async function setTps(value: number) {
  try {
    showError("");
    await api("/api/admin/action", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({action:"setTps",ticksPerSecond:value,requestId:createRequestId()}) });
    await refresh();
  } catch (caught) { showError((caught as Error).message); }
}

function patch(payload: AdminPayload) {
  last = payload;
  const state = payload.state;
  document.querySelector("#phase")!.textContent = phaseCs(state.phase);
  document.querySelector("#story-time")!.textContent = storyTime(state.simMinute);
  document.querySelector("#map-name")!.textContent = state.map.name;

  const enabled: Record<string, boolean> = {
    start: state.phase === "draft",
    pause: state.phase === "running",
    resume: state.phase === "paused",
    end: ["running","paused"].includes(state.phase),
    reveal: state.phase === "ended",
  };
  document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => { button.disabled = !enabled[button.dataset.action!]; });
  const tps = document.querySelector<HTMLSelectElement>("#tps")!;
  if (Number(tps.value) !== payload.ticksPerSecond) tps.value = String(payload.ticksPerSecond);

  const mapContainer=document.querySelector<HTMLDivElement>("#admin-map")!;
  const activeRoutes=state.missions.filter(mission=>mission.status==="active").map(mission=>mission.routeNodeIds);
  if (renderedMapId!==state.map.id || !mapContainer.querySelector("svg.map")) {
    mapContainer.innerHTML=mapSvg({map:state.map,stations:state.stations,routes:activeRoutes,adminState:state});
    renderedMapId=state.map.id;
    enableMapNavigation(mapContainer);
  } else {
    mapContainer.querySelector<SVGGElement>("[data-map-layer=routes]")!.innerHTML=routesSvg(state.map,activeRoutes);
    mapContainer.querySelector<SVGGElement>("[data-map-layer=stations]")!.innerHTML=stationsSvg(state.map,state.stations);
    mapContainer.querySelector<SVGGElement>("[data-map-layer=admin]")!.innerHTML=adminOverlaySvg(state);
  }
  document.querySelector<HTMLElement>("#map-attribution")!.innerHTML=mapAttributionHtml(state.map);
  document.querySelector<HTMLDivElement>("#teams")!.innerHTML = state.teams.map(team=>`<p><span style="color:${team.color}">●</span> <a href="/game/${team.id}">${team.displayName}</a> — ${state.units.filter(unit=>unit.teamId===team.id&&unit.status==="available").length} volných jednotek</p>`).join("");
  document.querySelector<HTMLDivElement>("#standings")!.innerHTML = payload.standings.length
    ? `<ol>${payload.standings.map(item=>`<li>${item.rank}. ${item.teamId} — ${storyTime(item.encounteredAtMinute)}</li>`).join("")}</ol>`
    : `<p class="muted">Tábor zatím nikdo nenalezl.</p>`;
  document.querySelector<HTMLTableSectionElement>("#missions")!.innerHTML = state.missions.filter(mission=>mission.status==="active").map(mission=>`<tr><td>${mission.teamId}</td><td>${missionTypeCs(mission.type)}</td><td>${storyTime(mission.endsAtMinute)}</td><td>${mission.travelCost}</td></tr>`).join("");
}

document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => button.addEventListener("click", () => void action(button.dataset.action!)));
document.querySelector<HTMLSelectElement>("#tps")!.addEventListener("change", event => void setTps(Number((event.currentTarget as HTMLSelectElement).value)));

async function refresh() {
  try { patch(await api<AdminPayload>("/api/admin/state")); }
  catch (caught) { showError((caught as Error).message); }
}

void refresh();
setInterval(() => void refresh(), 500);
