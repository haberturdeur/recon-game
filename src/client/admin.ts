import { adminOverlaySvg, api, baitsSvg, detectionCurveSvg, enableMapNavigation, highlightMapRoute, mapAttributionHtml, mapSvg, missionTypeCs, phaseCs, routesSvg, stationsSvg, storyTime, syncMissionRouteList, type AdminPayload, type MapRoute } from "./shared.js";
import { createRequestId } from "./request-id.js";
import { baseRoundTripKm, defaultMovementSpeedsForMap, defaultRoundTripRealMinutes } from "../domain/map-config.js";
import type { MatchState, Mission, Point, RoadMap, SourceType, Station } from "../domain/types.js";

const app = document.querySelector<HTMLDivElement>("#app")!;
let last: AdminPayload | undefined;
let renderedMapId = "";
let previewSequence=0;
let previewReady=false;
let generatorInitialized=false;
let previewMap:RoadMap|undefined;
let detectionCursor:Point|undefined;
let speedControlsInitialized=false;
const hiddenMissionRouteIds=new Set<string>();
let adminRouteSignature="";
let highlightedMissionRoute="";

const range=(label:string,key:string,minimum:number,maximum:number,step:number,value:number,unit="",scale=1)=>`<label>${label}<span class="range-control"><input data-map-option="${key}" data-output-unit="${unit}" data-output-scale="${scale}" type="range" min="${minimum}" max="${maximum}" step="${step}" value="${value}"><output data-map-output="${key}">${value*scale}${unit}</output></span></label>`;

app.innerHTML = `<div class="admin-shell">
<div id="admin-map" class="admin-map"></div>
<header class="admin-topbar"><button id="toggle-play-panels" class="panel-toggle secondary" aria-controls="admin-play-sidebar" aria-expanded="true" title="Skrýt nebo zobrazit ovládání hry">☰</button><h1>Správa průzkumné hry</h1><span id="phase" class="status"></span><strong id="story-time"></strong></header>
<button id="toggle-setup-panels" class="panel-toggle secondary admin-setup-toggle" aria-controls="admin-setup-sidebar" aria-expanded="true" title="Skrýt nebo zobrazit nastavení mapy">⚙</button>
<div id="error" class="error admin-error"></div>
<aside id="admin-play-sidebar" class="admin-sidebar admin-play-sidebar" aria-label="Ovládání a stav hry">
<details class="admin-panel" id="game-controls" open><summary>Ovládání hry</summary><div class="admin-panel-content"><div class="actions">
  <button data-action="start">Spustit hru</button>
  <button data-action="pause">Pozastavit</button>
  <button data-action="resume">Pokračovat</button>
  <button class="danger" data-action="end">Ukončit</button>
  <button data-action="reveal">Odhalit výsledky</button>
  <label>Rychlost simulace<select id="tps">${[0.25,0.5,1,2,5,10,20,50].map(value=>`<option value="${value}">${value} TPS</option>`).join("")}</select></label>
</div></div></details>
<details class="admin-panel" id="status-panel" open><summary>Stav hry — <span id="map-name"></span></summary><div class="admin-panel-content">
  <h3>Týmy</h3><div id="teams"></div>
  <h3>Pořadí objevů</h3><div id="standings"></div>
  <h3>Trasy aktivních jednotek</h3><div id="missions" class="mission-route-list"></div>
</div></details>
</aside>
<aside id="admin-setup-sidebar" class="admin-sidebar admin-setup-sidebar" aria-label="Nastavení mapy a simulace">
<details class="admin-panel" id="map-workshop" open><summary>Generátor mapy</summary><div class="admin-panel-content">
  <p class="muted">Posuvníky připraví parametry; mapu změní až tlačítko „Vygenerovat mapu“. Poslední úspěšná mapa se uloží a spuštění hry ji uzamkne.</p>
  <div class="seed-row"><label>Semínko mapy<input id="generator-seed" value="organic-demo" maxlength="80"></label><button class="secondary" id="new-seed">Jiná varianta</button></div>
  <div class="map-generator-grid">
    ${range("Šířka krajiny","widthKm",80,1000,20,400," km")}
    ${range("Výška krajiny","heightKm",80,1000,20,400," km")}
    ${range("Počet významných míst","poiCount",0,500,1,500)}
    ${range("Hustota u středu","centerDensityBias",0,6,.1,2.2)}
    ${range("Množství okruhů","loopRatio",0,.75,.01,.32)}
    ${range("Třetí cesta u dvoucestných míst","thirdConnectionRatio",0,1,.05,.35," %",100)}
  </div>
  <details><summary>Terén a podoba cest</summary><div class="map-generator-grid">
    ${range("Jemnost tras","gridSize",31,301,2,301)}
    ${range("Jezera","lakeCount",0,8,1,3)}
    ${range("Hory","mountainCount",0,12,1,5)}
    ${range("Lesy","forestCount",0,24,1,11)}
    ${range("Sdílení existujících cest","roadReuse",.15,.9,.01,.38)}
    ${range("Nevýhodnost lesa","forestCost",1,4,.05,1.65)}
  </div></details>
  <div class="detection-inspector">
    <label>Tým pro ukázku<select id="detection-team"></select></label>
    <label>Entita<select id="detection-source"><option value="base">Hlavní základna</option><option value="outpost">Předsunutá strážní věž</option><option value="scout">Průzkumník na místě</option><option value="patrol">Patrola</option></select></label>
    <span id="detection-summary" class="muted"></span>
  </div>
  <p class="muted compact">Přesuňte kurzor nad mapu nebo klepněte na místo. Průhlednost kruhu odpovídá pravděpodobnosti spatření za hodinu.</p>
  <div class="actions"><button id="generate-map">Vygenerovat mapu</button><span id="generator-status" class="muted"></span></div>
</div></details>
<details class="admin-panel" id="movement-workshop"><summary>Rychlosti pohybu</summary><div class="admin-panel-content">
  <p class="muted">Výchozí rychlosti se počítají z mapy tak, aby při 1 TPS trvala cesta ze středové základny k nejvzdálenějšímu bodu a zpět přibližně 3,5 min průzkumníkovi, 4 min patrole, 5 min stavební četě a 6 min banditům.</p>
  <div class="speed-control-grid">
    <label>Průzkumník<input data-speed="scout" type="number" min="1" max="5000" step="0.1" value="1"> km / herní hodinu</label>
    <label>Patrola<input data-speed="patrol" type="number" min="1" max="5000" step="0.1" value="1"> km / herní hodinu</label>
    <label>Stavební četa<input data-speed="builder" type="number" min="1" max="5000" step="0.1" value="1"> km / herní hodinu</label>
    <label>Bandité<input data-speed="bandit" type="number" min="1" max="5000" step="0.1" value="1"> km / herní hodinu</label>
  </div>
  <div id="speed-estimates"></div>
  <p class="muted compact">Odhad zahrnuje cestu tam i zpět. Čekání na místě a patrola přes více bodů mohou trvat déle.</p>
  <p class="muted compact">Spuštění hry uzamkne i zde nastavené rychlosti.</p>
  <div class="actions"><button id="default-speeds" class="secondary">Obnovit výchozí pro mapu</button><span id="speed-status" class="muted"></span></div>
</div></details>
<details class="admin-panel admin-panel-wide" id="simulation-workshop"><summary>Simulace hráčů</summary><div class="admin-panel-content">
  <p class="muted">Porovná dolní mez, náhodné rozkazy, systematické pokrytí a strategii, která vyhodnocuje doručená hlášení o pohybu banditů. Všechny strategie řeší stejné náhodně umístěné tábory na právě zobrazené mapě.</p>
  <div class="simulation-controls">
    <label>Parametry týmu<select id="simulation-team"></select></label>
    <label>Počet opakování pro každou sazbu<input id="simulation-trials" type="number" min="1" max="30" step="1" value="2"></label>
    <label>Nejdelší hra<input id="simulation-duration" type="number" min="10" max="240" step="10" value="120"> reálných minut</label>
    <label>Příjmy mincí za reálnou minutu<input id="simulation-income" value="5, 15, 40" inputmode="numeric"></label>
  </div>
  <p class="muted compact">Tým začíná bez mincí, průběžně je získává zvolenou rychlostí a každou výpravu platí podle jejího skutečného <code>travel_cost</code>. Sazby oddělte čárkou; navíc se vždy spustí kontrolní varianta s neomezenými mincemi. Každých 10 reálných minut může strategie bezplatně koupit jednotku; současná pokrývací strategie volí dalšího průzkumníka.</p>
  <div class="actions"><button id="run-simulation" disabled>Spustit simulaci</button><span id="simulation-status" class="muted"></span></div>
  <div id="simulation-results"></div>
</div></details>
</aside>
<small id="map-attribution" class="muted admin-attribution"></small>
</div>`;

function showError(message: string) {
  document.querySelector<HTMLDivElement>("#error")!.textContent = message;
}

async function action(name: string) {
  if (name==="start"&&!previewReady) return;
  try {
    showError("");
    const data=name==="start"?{mapPreviewId:previewMap!.id,...movementSpeeds(),action:name,requestId:createRequestId()}:{action:name,requestId:createRequestId()};
    if (name==="start") {
      previewSequence++;
      document.querySelector("#generator-status")!.textContent="Uzamykám mapu a spouštím hru…";
      document.querySelector<HTMLButtonElement>("[data-action=start]")!.disabled=true;
    }
    await api("/api/admin/action", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(data) });
    if (name==="start") { previewReady=false; previewMap=undefined; renderedMapId=""; }
    await refresh();
  } catch (caught) {
    showError((caught as Error).message);
    if (name==="start"&&last?.state.phase==="draft") document.querySelector<HTMLButtonElement>("[data-action=start]")!.disabled=!previewReady;
  }
}

async function setTps(value: number) {
  try {
    showError("");
    await api("/api/admin/action", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({action:"setTps",ticksPerSecond:value,requestId:createRequestId()}) });
    await refresh();
  } catch (caught) { showError((caught as Error).message); }
}

type GenerationSettings={seed:string;widthKm:number;heightKm:number;gridSize:number;poiCount:number;centerDensityBias:number;thirdConnectionRatio:number;loopRatio:number;lakeCount:number;mountainCount:number;forestCount:number;roadReuse:number;forestCost:number};
type PreviewPayload={settings?:GenerationSettings;map:RoadMap;stats:{pois:number;nodes:number;roads:number;playable:boolean}};
type SimulationSummary={policy:"oracle"|"random"|"coverage"|"intelligence";solved:number;trials:number;solveRate:number;medianRealMinutes:number|null;p90RealMinutes:number|null;fastestRealMinutes:number|null;slowestRealMinutes:number|null;averageUnitsBought:number;averageMissions:number;coinIncomePerRealMinute:number|null;averageCoinsSpent:number;averageCoinsRemaining:number|null;averageBanditReportsUsed:number;averageBaitsBuilt:number};
type SimulationPayload={result:{campCandidates:number;trials:number;maxRealMinutes:number;purchaseIntervalRealMinutes:number;coinIncomeRates:number[];unlimitedMoneyRun:true;summaries:SimulationSummary[]}};

function generationSettings():GenerationSettings {
  const value=(key:keyof Omit<GenerationSettings,"seed">)=>Number(document.querySelector<HTMLInputElement>(`[data-map-option=${key}]`)!.value);
  return {seed:document.querySelector<HTMLInputElement>("#generator-seed")!.value.trim(),widthKm:value("widthKm"),heightKm:value("heightKm"),gridSize:value("gridSize"),poiCount:value("poiCount"),centerDensityBias:value("centerDensityBias"),thirdConnectionRatio:value("thirdConnectionRatio"),loopRatio:value("loopRatio"),lakeCount:value("lakeCount"),mountainCount:value("mountainCount"),forestCount:value("forestCount"),roadReuse:value("roadReuse"),forestCost:value("forestCost")};
}

function updateRangeLabels() {
  document.querySelectorAll<HTMLInputElement>("[data-map-option]").forEach(input=>{
    const scale=Number(input.dataset.outputScale??1); const unit=input.dataset.outputUnit??"";
    document.querySelector<HTMLOutputElement>(`[data-map-output=${input.dataset.mapOption}]`)!.value=`${Number(input.value)*scale}${unit}`;
  });
}

function applyGenerationSettings(settings:GenerationSettings) {
  document.querySelector<HTMLInputElement>("#generator-seed")!.value=settings.seed;
  for (const [key,value] of Object.entries(settings)) {
    if (key==="seed") continue;
    const input=document.querySelector<HTMLInputElement>(`[data-map-option=${key}]`);
    if (input) input.value=String(value);
  }
  updateRangeLabels();
}

function movementSpeeds() {
  const value=(type:"scout"|"patrol"|"builder"|"bandit")=>Number(document.querySelector<HTMLInputElement>(`[data-speed=${type}]`)!.value);
  return {scout:value("scout"),patrol:value("patrol"),builder:value("builder"),bandit:value("bandit")};
}

function formatGameMinutes(minutes:number):string {
  if (!Number.isFinite(minutes)) return "—";
  if (minutes>=1440) return `${(minutes/1440).toFixed(1)} dne`;
  if (minutes>=60) return `${(minutes/60).toFixed(1)} h`;
  return `${Math.round(minutes)} min`;
}

function formatRealMinutes(minutes:number):string {
  if (!Number.isFinite(minutes)) return "—";
  return minutes<1?`${Math.round(minutes*60)} s`:`${minutes.toFixed(1)} min`;
}

function renderSpeedEstimates() {
  if (!last) return;
  const map=previewMap??last.state.map; const roundTripKm=baseRoundTripKm(map); const speeds=movementSpeeds(); const tps=last.ticksPerSecond;
  const labels={scout:"Průzkumník",patrol:"Patrola",builder:"Stavební četa",bandit:"Bandité"};
  const rows=(Object.keys(speeds) as Array<keyof typeof speeds>).map(type=>{
    const gameMinutes=roundTripKm/speeds[type]*60; const realMinutes=roundTripKm/speeds[type]/tps; const requiredTps=roundTripKm/speeds[type]/5;
    return `<tr class="${realMinutes>5?"duration-warning":""}"><td>${labels[type]}</td><td>${speeds[type]} km/h</td><td>${formatGameMinutes(gameMinutes)}</td><td>${formatRealMinutes(realMinutes)}</td><td>${Math.max(.25,requiredTps).toFixed(1)} TPS</td></tr>`;
  }).join("");
  document.querySelector("#speed-estimates")!.innerHTML=`<p>Ze základny k nejvzdálenějšímu bodu a zpět: <strong>${roundTripKm.toFixed(0)} km</strong> · aktuálně <strong>${tps} TPS</strong></p><table><thead><tr><th>Entita</th><th>Rychlost</th><th>Herní čas</th><th>Reálný čas</th><th>TPS pro ≤ 5 min</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function applyDefaultMovementSpeeds(map=previewMap??last?.state.map) {
  if (!map) return;
  const speeds=defaultMovementSpeedsForMap(map);
  for (const [type,speed] of Object.entries(speeds)) document.querySelector<HTMLInputElement>(`[data-speed=${type}]`)!.value=String(speed);
  const targets=Object.values(defaultRoundTripRealMinutes).map(value=>value.toLocaleString("cs-CZ")).join(" / ");
  document.querySelector("#speed-status")!.textContent=`Výchozí časy při 1 TPS: ${targets} min.`;
  renderSpeedEstimates();
}

function simulationTime(value:number|null) {
  if (value===null) return "—";
  return value<10?`${value.toFixed(1)} min`:`${Math.round(value)} min`;
}

function simulationCoinIncomeRates() {
  return document.querySelector<HTMLInputElement>("#simulation-income")!.value.split(/[,;\s]+/).filter(Boolean).map(Number);
}

function attributeText(value:string) {
  return value.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
}

function renderSimulationResults(payload:SimulationPayload) {
  const labels={oracle:"Vševědoucí dolní mez",random:"Náhodné rozkazy",coverage:"Systematické pokrytí",intelligence:"Analýza hlášení"};
  const descriptions={
    oracle:"Zná skutečné umístění tábora a pošle průzkumníka přímo k němu. Slouží jako teoretická dolní mez, ne jako realistický hráč.",
    random:"Nezná tábor a z cenově dostupných legálních, dosud nepokrytých cílů vybírá náhodně. Negativní hlášení respektuje a stejné místo zbytečně neopakuje.",
    coverage:"Nezná tábor. Z cenově dostupných akcí volí nejlepší poměr nově garantovaně prohledaných míst k očekávané době mise.",
    intelligence:"Nezná tábor. Respektuje negativní výsledky průzkumu a z doručených hlášení o banditech odhaduje pravděpodobný směr a vzdálenost jejich ležení. Používá pouze přibližný čtverec mapy a směr uvedený v hlášení.",
  };
  const scenarios:Array<number|null>=[...payload.result.coinIncomeRates,null];
  const scenarioLabel=(rate:number|null)=>rate===null?"Neomezeně":String(rate);
  const detail=(summary:SimulationSummary)=>[
    `Příjem: ${summary.coinIncomePerRealMinute===null?"neomezené mince":`${summary.coinIncomePerRealMinute} mincí/min`}`,
    `Vyřešeno: ${summary.solved}/${summary.trials} (${Math.round(summary.solveRate*100)} %)`,
    `Medián: ${simulationTime(summary.medianRealMinutes)}`,
    `90. percentil: ${simulationTime(summary.p90RealMinutes)}`,
    `Rozsah: ${simulationTime(summary.fastestRealMinutes)}–${simulationTime(summary.slowestRealMinutes)}`,
    `Průměrně utraceno: ${summary.averageCoinsSpent.toFixed(0)}`,
    `Průměrně zůstalo: ${summary.averageCoinsRemaining===null?"∞":summary.averageCoinsRemaining.toFixed(0)}`,
    `Průměrné nákupy: ${summary.averageUnitsBought.toFixed(1)}`,
    `Průměrné výpravy: ${summary.averageMissions.toFixed(1)}`,
    `Využitá hlášení o banditech: ${summary.averageBanditReportsUsed.toFixed(1)}`,
    `Postavené návnady: ${summary.averageBaitsBuilt.toFixed(1)}`,
  ].join("\n");
  const rows=(Object.keys(labels) as Array<keyof typeof labels>).map(policy=>{
    const cells=scenarios.map(rate=>{
      const summary=payload.result.summaries.find(candidate=>candidate.policy===policy&&candidate.coinIncomePerRealMinute===rate)!;
      const tooltip=detail(summary); const solveClass=summary.solveRate===1?"solved":summary.solveRate>0?"partial":"unsolved";
      return `<td><span class="simulation-result ${solveClass}" tabindex="0" data-tooltip="${attributeText(tooltip)}" aria-label="${attributeText(`${labels[policy]}, ${scenarioLabel(rate)}: ${tooltip}`)}">${simulationTime(summary.medianRealMinutes)}</span></td>`;
    }).join("");
    return `<tr><th scope="row"><span class="strategy-description" title="${descriptions[policy]}" tabindex="0" aria-label="${labels[policy]}: ${descriptions[policy]}">${labels[policy]}</span></th>${cells}</tr>`;
  }).join("");
  const headers=scenarios.map(rate=>`<th scope="col">${scenarioLabel(rate)}</th>`).join("");
  document.querySelector("#simulation-results")!.innerHTML=`<p>Možných míst tábora: <strong>${payload.result.campCandidates}</strong> · limit jedné hry: <strong>${payload.result.maxRealMinutes} min</strong></p><p class="muted compact">Buňka ukazuje medián času úspěšného nalezení. Podrobnosti zobrazíte najetím nebo zaměřením buňky.</p><table class="simulation-matrix"><thead><tr><th scope="col">Strategie / příjem mincí za minutu</th>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
}

function activeMissions(state:MatchState):Mission[] {
  return state.missions.filter(mission=>mission.status==="active");
}

function adminMissionRoutes(state:MatchState):MapRoute[] {
  return activeMissions(state).filter(mission=>!hiddenMissionRouteIds.has(mission.id)).map(mission=>{
    const team=state.teams.find(candidate=>candidate.id===mission.teamId);
    return {id:mission.id,nodeIds:mission.routeNodeIds,color:team?.color??"#d18c18",label:`${team?.displayName??mission.teamId}: ${mission.unitId} — ${missionTypeCs(mission.type)}`};
  });
}

function patchAdminRouteLayer(state:MatchState,force=false):void {
  const routes=adminMissionRoutes(state);
  const signature=JSON.stringify(routes.map(route=>[route.id,route.color,route.nodeIds]));
  if (!force&&signature===adminRouteSignature) return;
  const container=document.querySelector<HTMLDivElement>("#admin-map")!;
  const layer=container.querySelector<SVGGElement>("[data-map-layer=routes]");
  if (layer) layer.innerHTML=routesSvg(state.map,routes);
  adminRouteSignature=signature;
  if (highlightedMissionRoute) highlightMapRoute(container,highlightedMissionRoute,true);
}

function renderAdminMissionList(state:MatchState):void {
  for (const id of hiddenMissionRouteIds) if (!state.missions.some(mission=>mission.id===id&&mission.status==="active")) hiddenMissionRouteIds.delete(id);
  syncMissionRouteList({
    container:document.querySelector<HTMLElement>("#missions")!,
    missions:activeMissions(state),
    simMinute:state.simMinute,
    hiddenMissionIds:hiddenMissionRouteIds,
    labelFor:mission=>{
      const team=state.teams.find(candidate=>candidate.id===mission.teamId);
      return `${team?.displayName??mission.teamId} · ${mission.unitId} · ${missionTypeCs(mission.type)}`;
    },
    colorFor:mission=>state.teams.find(team=>team.id===mission.teamId)?.color??"#d18c18",
    teamNameFor:mission=>state.teams.find(team=>team.id===mission.teamId)?.displayName,
    onVisibilityChange:(missionId,visible)=>{
      if (visible) hiddenMissionRouteIds.delete(missionId); else hiddenMissionRouteIds.add(missionId);
      if (last) { patchAdminRouteLayer(last.state,true); renderAdminMissionList(last.state); }
    },
    onHighlight:(missionId,highlighted)=>{
      highlightedMissionRoute=highlighted?missionId:"";
      highlightMapRoute(document.querySelector<HTMLElement>("#admin-map")!,missionId,highlighted);
    },
  });
}

async function runPlayerSimulation() {
  if (!previewReady||!last) return;
  const button=document.querySelector<HTMLButtonElement>("#run-simulation")!;
  const status=document.querySelector("#simulation-status")!;
  try {
    showError(""); button.disabled=true; status.textContent="Simuluji rozhodování a pohyb jednotek…";
    document.querySelector("#simulation-results")!.innerHTML="";
    const payload=await api<SimulationPayload>("/api/admin/simulation/run",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
      mapPreviewId:previewMap!.id,...movementSpeeds(),ticksPerSecond:last.ticksPerSecond,
      teamId:document.querySelector<HTMLSelectElement>("#simulation-team")!.value,
      trials:Number(document.querySelector<HTMLInputElement>("#simulation-trials")!.value),
      maxRealMinutes:Number(document.querySelector<HTMLInputElement>("#simulation-duration")!.value),
      coinIncomeRates:simulationCoinIncomeRates(),
    })});
    renderSimulationResults(payload); status.textContent=`Hotovo: ${payload.result.trials} stejné tábory × ${payload.result.coinIncomeRates.length+1} varianty financování pro každou strategii.`;
  } catch (caught) { showError((caught as Error).message); status.textContent="Simulace se nezdařila."; }
  finally { button.disabled=!previewReady; }
}

function populateDetectionTeams(payload:AdminPayload) {
  const select=document.querySelector<HTMLSelectElement>("#detection-team")!;
  const signature=payload.state.teams.map(team=>`${team.id}:${team.displayName}`).join("|");
  if (select.dataset.signature===signature) return;
  const selected=select.value;
  select.innerHTML=payload.state.teams.map(team=>`<option value="${team.id}">${team.displayName}</option>`).join("");
  if (payload.state.teams.some(team=>team.id===selected)) select.value=selected;
  select.dataset.signature=signature;
  const simulation=document.querySelector<HTMLSelectElement>("#simulation-team")!;
  if (simulation.dataset.signature!==signature) {
    const simulationSelected=simulation.value;
    simulation.innerHTML=payload.state.teams.map(team=>`<option value="${team.id}">${team.displayName}</option>`).join("");
    if (payload.state.teams.some(team=>team.id===simulationSelected)) simulation.value=simulationSelected;
    simulation.dataset.signature=signature;
  }
}

function renderDetectionPreview() {
  if (!previewMap||!last) return;
  const teamId=document.querySelector<HTMLSelectElement>("#detection-team")!.value;
  const source=document.querySelector<HTMLSelectElement>("#detection-source")!.value as SourceType;
  const team=last.state.teams.find(candidate=>candidate.id===teamId); if (!team) return;
  const curve=team.detectionCurves[source]??[];
  const layer=document.querySelector<SVGGElement>("#admin-map [data-map-layer=detection]"); if (!layer) return;
  const renderKey=JSON.stringify([previewMap.id,team.id,source,curve,detectionCursor]);
  if (layer.dataset.detectionKey!==renderKey) {
    layer.innerHTML=detectionCursor?detectionCurveSvg(detectionCursor,curve,team.color,`${team.id}-${source}`):"";
    layer.dataset.detectionKey=renderKey;
  }
  const maximum=Math.max(0,...curve.map(point=>point.distanceKm));
  const peak=Math.max(0,...curve.map(point=>point.probabilityPerHour));
  document.querySelector("#detection-summary")!.textContent=curve.length===0?"Bez detekční křivky":`Dosah ${maximum} km · nejvýše ${Math.round(peak*100)} % za hodinu${detectionCursor?"":" · umístěte kurzor do mapy"}`;
}

function enableDetectionCursor(container:HTMLDivElement) {
  const svg=container.querySelector<SVGSVGElement>("svg.map"); if (!svg) return;
  const update=(event:PointerEvent)=>{
    const matrix=svg.getScreenCTM()?.inverse(); if (!matrix) return;
    const point=svg.createSVGPoint(); point.x=event.clientX; point.y=event.clientY;
    const local=point.matrixTransform(matrix); detectionCursor={x:local.x,y:local.y}; renderDetectionPreview();
  };
  svg.addEventListener("pointermove",update);
  svg.addEventListener("pointerdown",update);
  svg.addEventListener("pointerleave",event=>{if(event.pointerType==="mouse"){detectionCursor=undefined;renderDetectionPreview();}});
}

function renderPreview(payload:PreviewPayload) {
  previewMap=payload.map;
  applyDefaultMovementSpeeds(payload.map);
  detectionCursor=undefined;
  const station:Station={id:"preview-base",teamId:"preview",kind:"base",nodeId:payload.map.defaultBaseNodeId,activeAtMinute:0};
  const container=document.querySelector<HTMLDivElement>("#admin-map")!;
  container.innerHTML=mapSvg({map:payload.map,stations:[station]});
  renderedMapId=`preview:${payload.map.id}`;
  enableMapNavigation(container);
  enableDetectionCursor(container);
  renderDetectionPreview();
  renderSpeedEstimates();
  document.querySelector("#generator-status")!.textContent=`${payload.stats.pois} významných míst · ${payload.stats.nodes} bodů pro umístění · ${payload.stats.roads} cest${payload.stats.playable?"":" · pouze náhled, mapa není hratelná"}`;
  previewReady=payload.stats.playable;
  document.querySelector<HTMLButtonElement>("[data-action=start]")!.disabled=!payload.stats.playable;
  document.querySelector<HTMLButtonElement>("#run-simulation")!.disabled=!payload.stats.playable;
  document.querySelector<HTMLElement>("#map-attribution")!.innerHTML=mapAttributionHtml(payload.map);
}

function markGenerationSettingsChanged() {
  const status=document.querySelector("#generator-status")!;
  status.textContent=previewMap?"Nastavení je změněné. Zobrazená uložená mapa zůstává beze změny, dokud ji znovu nevygenerujete.":"Nastavte parametry a stiskněte „Vygenerovat mapu“.";
}

async function loadStoredPreview() {
  try {
    const payload=await api<{preview?:PreviewPayload}>("/api/admin/map/preview");
    if (payload.preview) {
      if (payload.preview.settings) applyGenerationSettings(payload.preview.settings);
      renderPreview(payload.preview);
      document.querySelector("#generator-status")!.textContent+=` · načteno z uloženého náhledu`;
      return;
    }
    if (last) {
      const container=document.querySelector<HTMLDivElement>("#admin-map")!;
      container.innerHTML=mapSvg({map:last.state.map,stations:last.state.stations,teams:last.state.teams});
      renderedMapId=`draft:${last.state.map.id}`; enableMapNavigation(container);
    }
    markGenerationSettingsChanged();
  } catch (caught) { showError((caught as Error).message); }
}

async function generatePreview() {
  const sequence=++previewSequence;
  const status=document.querySelector("#generator-status")!;
  const button=document.querySelector<HTMLButtonElement>("#generate-map")!;
  const previousReady=previewReady;
  try {
    button.disabled=true; previewReady=false;
    document.querySelector<HTMLButtonElement>("[data-action=start]")!.disabled=true;
    document.querySelector<HTMLButtonElement>("#run-simulation")!.disabled=true;
    status.textContent="Vytvářím a ukládám krajinu…";
    const payload=await api<PreviewPayload>("/api/admin/map/preview",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(generationSettings())});
    if (sequence!==previewSequence) return;
    renderPreview(payload);
  } catch (caught) {
    if (sequence!==previewSequence) return;
    status.textContent=(caught as Error).message;
    previewReady=previousReady;
    document.querySelector<HTMLButtonElement>("[data-action=start]")!.disabled=!previousReady;
    document.querySelector<HTMLButtonElement>("#run-simulation")!.disabled=!previousReady;
  } finally {
    if (sequence===previewSequence) button.disabled=false;
  }
}

function patch(payload: AdminPayload) {
  last = payload;
  const state = payload.state;
  document.querySelector("#phase")!.textContent = phaseCs(state.phase);
  document.querySelector("#story-time")!.textContent = storyTime(state.simMinute);
  document.querySelector("#map-name")!.textContent = state.map.name;
  if (!speedControlsInitialized) {
    for (const [type,speed] of Object.entries(state.config.speedKmPerHour)) { const input=document.querySelector<HTMLInputElement>(`[data-speed=${type}]`); if (input) input.value=String(speed); }
    speedControlsInitialized=true;
  }
  renderSpeedEstimates();
  populateDetectionTeams(payload);
  renderDetectionPreview();
  document.querySelector<HTMLElement>("#map-workshop")!.hidden=state.phase!=="draft";
  document.querySelector<HTMLElement>("#movement-workshop")!.hidden=state.phase!=="draft";
  document.querySelector<HTMLElement>("#simulation-workshop")!.hidden=state.phase!=="draft";
  document.querySelector<HTMLButtonElement>("#toggle-setup-panels")!.hidden=state.phase!=="draft";
  if (state.phase!=="draft") document.querySelector<HTMLElement>("#admin-setup-sidebar")!.hidden=true;
  if (state.phase==="draft"&&!generatorInitialized) { generatorInitialized=true; void loadStoredPreview(); }

  const enabled: Record<string, boolean> = {
    start: state.phase === "draft" && previewReady,
    pause: state.phase === "running",
    resume: state.phase === "paused",
    end: ["running","paused"].includes(state.phase),
    reveal: state.phase === "ended",
  };
  document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => { button.disabled = !enabled[button.dataset.action!]; });
  const tps = document.querySelector<HTMLSelectElement>("#tps")!;
  if (Number(tps.value) !== payload.ticksPerSecond) tps.value = String(payload.ticksPerSecond);

  if (state.phase!=="draft") {
    const mapContainer=document.querySelector<HTMLDivElement>("#admin-map")!;
    const activeRoutes=adminMissionRoutes(state);
    if (renderedMapId!==state.map.id || !mapContainer.querySelector("svg.map")) {
      mapContainer.innerHTML=mapSvg({map:state.map,stations:state.stations,routes:activeRoutes,adminState:state});
      renderedMapId=state.map.id;
      adminRouteSignature=JSON.stringify(activeRoutes.map(route=>[route.id,route.color,route.nodeIds]));
      enableMapNavigation(mapContainer);
    } else {
      patchAdminRouteLayer(state);
      mapContainer.querySelector<SVGGElement>("[data-map-layer=stations]")!.innerHTML=stationsSvg(state.map,state.stations,state.teams);
      mapContainer.querySelector<SVGGElement>("[data-map-layer=baits]")!.innerHTML=baitsSvg(state.map,state.baits,state.teams);
      mapContainer.querySelector<SVGGElement>("[data-map-layer=admin]")!.innerHTML=adminOverlaySvg(state);
    }
    document.querySelector<HTMLElement>("#map-attribution")!.innerHTML=mapAttributionHtml(state.map);
  }
  document.querySelector<HTMLDivElement>("#teams")!.innerHTML = state.teams.map(team=>`<p><span style="color:${team.color}">●</span> <a href="/game/${team.id}">${team.displayName}</a> — ${state.units.filter(unit=>unit.teamId===team.id&&unit.status==="available").length} volných jednotek</p>`).join("");
  document.querySelector<HTMLDivElement>("#standings")!.innerHTML = payload.standings.length
    ? `<ol>${payload.standings.map(item=>`<li>${item.rank}. ${item.teamId} — ${storyTime(item.encounteredAtMinute)}</li>`).join("")}</ol>`
    : `<p class="muted">Tábor zatím nikdo nenalezl.</p>`;
  renderAdminMissionList(state);
}

document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => button.addEventListener("click", () => void action(button.dataset.action!)));
document.querySelector<HTMLSelectElement>("#tps")!.addEventListener("change", event => void setTps(Number((event.currentTarget as HTMLSelectElement).value)));
document.querySelectorAll<HTMLInputElement>("[data-map-option]").forEach(input=>input.addEventListener("input",()=>{updateRangeLabels();markGenerationSettingsChanged();}));
document.querySelector<HTMLInputElement>("#generator-seed")!.addEventListener("input",markGenerationSettingsChanged);
document.querySelector<HTMLButtonElement>("#new-seed")!.addEventListener("click",()=>{document.querySelector<HTMLInputElement>("#generator-seed")!.value=`mapa-${Date.now().toString(36)}`;markGenerationSettingsChanged();});
document.querySelector<HTMLButtonElement>("#generate-map")!.addEventListener("click",()=>void generatePreview());
document.querySelector<HTMLSelectElement>("#detection-team")!.addEventListener("change",renderDetectionPreview);
document.querySelector<HTMLSelectElement>("#detection-source")!.addEventListener("change",renderDetectionPreview);
document.querySelectorAll<HTMLInputElement>("[data-speed]").forEach(input=>input.addEventListener("input",renderSpeedEstimates));
document.querySelector<HTMLButtonElement>("#default-speeds")!.addEventListener("click",()=>applyDefaultMovementSpeeds());
document.querySelector<HTMLButtonElement>("#run-simulation")!.addEventListener("click",()=>void runPlayerSimulation());
function toggleSidebar(button:HTMLButtonElement,sidebar:HTMLElement,otherButton:HTMLButtonElement,otherSidebar:HTMLElement) {
  sidebar.hidden=!sidebar.hidden; button.setAttribute("aria-expanded",String(!sidebar.hidden));
  if (!sidebar.hidden&&matchMedia("(max-width: 600px)").matches) {
    otherSidebar.hidden=true; otherButton.setAttribute("aria-expanded","false");
  }
}
const playToggle=document.querySelector<HTMLButtonElement>("#toggle-play-panels")!;
const setupToggle=document.querySelector<HTMLButtonElement>("#toggle-setup-panels")!;
const playSidebar=document.querySelector<HTMLElement>("#admin-play-sidebar")!;
const setupSidebar=document.querySelector<HTMLElement>("#admin-setup-sidebar")!;
playToggle.addEventListener("click",()=>toggleSidebar(playToggle,playSidebar,setupToggle,setupSidebar));
setupToggle.addEventListener("click",()=>toggleSidebar(setupToggle,setupSidebar,playToggle,playSidebar));
if (matchMedia("(max-width: 600px)").matches) { playSidebar.hidden=true; playToggle.setAttribute("aria-expanded","false"); }
updateRangeLabels();

async function refresh() {
  try { patch(await api<AdminPayload>("/api/admin/state")); }
  catch (caught) { showError((caught as Error).message); }
}

void refresh();
setInterval(() => void refresh(), 500);
