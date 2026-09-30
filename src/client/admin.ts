import { adminOverlaySvg, api, baitsSvg, detectionCurveSvg, enableMapNavigation, highlightMapRoute, mapAttributionHtml, mapById, mapSvg, missionTypeCs, phaseCs, realSecondsCs, routesSvg, stationsSvg, storyTime, syncMissionRouteList, type AdminBanditView, type AdminLiveState, type AdminPayload, type AdminTickPayload, type AdminWirePayload, type MapRoute } from "./shared.js";
import { createRequestId } from "./request-id.js";
import { baseRoundTripKm, defaultMovementSpeedsForMap, defaultRoundTripRealMinutes } from "../domain/map-config.js";
import {progressiveResourceCost} from "../domain/resources.js";
import type { Mission, Point, ResourceStorage, RoadMap, SourceType, Station } from "../domain/types.js";

const resourceKinds:Array<keyof ResourceStorage>=["provisions","silver","hide","lumber"];

const app = document.querySelector<HTMLDivElement>("#app")!;
let last: AdminPayload | undefined;
let renderedMapId = "";
let previewSequence=0;
let previewReady=false;
let generatorInitialized=false;
let previewMap:RoadMap|undefined;
let detectionCursor:Point|undefined;
let speedControlsInitialized=false;
let economyControlsInitialized=false;
let banditCountInitialized=false;
const hiddenMissionRouteIds=new Set<string>();
let adminRouteSignature="";
let highlightedMissionRoute="";
let banditActionPending=false;
let renderedMatchId="";

const range=(label:string,key:string,minimum:number,maximum:number,step:number,value:number,unit="",scale=1)=>`<label>${label}<span class="range-control"><input data-map-option="${key}" data-output-unit="${unit}" data-output-scale="${scale}" type="range" min="${minimum}" max="${maximum}" step="${step}" value="${value}"><output data-map-output="${key}">${value*scale}${unit}</output></span></label>`;

app.innerHTML = `<div class="admin-shell">
<div id="admin-map" class="admin-map"></div>
<header class="admin-topbar"><button id="toggle-play-panels" class="panel-toggle secondary" aria-controls="admin-play-sidebar" aria-expanded="true" title="Skrýt nebo zobrazit ovládání hry">☰</button><h1>Správa průzkumné hry</h1><span id="phase" class="status"></span><strong id="story-time"></strong><button id="print-map" class="secondary" disabled title="Vytisknout mapu na jednu A4 nebo ji uložit jako PDF">Tisk / PDF</button><button id="print-map-tiled" class="secondary" disabled title="Vytisknout zvětšenou mapu na dvě A4 pro slepení">Tisk 2× A4</button></header>
<button id="toggle-setup-panels" class="panel-toggle secondary admin-setup-toggle" aria-controls="admin-setup-sidebar" aria-expanded="true" title="Skrýt nebo zobrazit nastavení mapy">⚙</button>
<div id="error" class="error admin-error"></div>
<aside id="admin-play-sidebar" class="admin-sidebar admin-play-sidebar" aria-label="Ovládání a stav hry">
<details class="admin-panel" id="game-controls" open><summary>Ovládání hry</summary><div class="admin-panel-content"><div class="actions">
  <button data-action="start">Spustit hru</button>
  <button data-action="pause">Pozastavit</button>
  <button data-action="resume">Pokračovat</button>
  <button class="danger" data-action="end">Ukončit</button>
  <button data-action="reveal">Odhalit výsledky</button>
  <button class="secondary" data-action="newGame">Nová příprava</button>
  <label>Rychlost simulace<select id="tps">${[0.25,0.5,1,2,5,10,20,50].map(value=>`<option value="${value}">${value} TPS</option>`).join("")}</select></label>
</div><div class="match-manager"><span>Aktivní hra: <strong id="active-match-name"></strong><small id="active-match-detail" class="muted"></small></span><label>Uložené hry<select id="saved-match"></select></label><button id="load-match" class="secondary">Načíst</button><span id="match-status" class="muted"></span></div></div></details>
<details class="admin-panel" id="economy-controls" open><summary>Hospodářství</summary><div class="admin-panel-content">
  <p class="muted compact">Ceny dalších nákupů rostou pro každý tým a typ zvlášť. Výsledná cena se zaokrouhluje na celé suroviny.</p>
  <h3>Cena jednorázové jednotky</h3><div class="speed-control-grid">
    <label>Průzkumník<input data-economy="scout-currency" type="number" min="0" step="1" value="5"></label>
    <label>Patrola<input data-economy="patrol-currency" type="number" min="0" step="1" value="6"></label>
    <label>Návnada<input data-economy="bait-currency" type="number" min="0" step="1" value="5"></label>
  </div>
  <h3>Cena strážní věže</h3><div class="speed-control-grid">
    <label>Stříbro<input data-economy="tower-currency" type="number" min="0" step="1" value="15"></label>
    <label>Kůže<input data-economy="tower-hide" type="number" min="0" step="1" value="30"></label>
    <label>Řezivo<input data-economy="tower-lumber" type="number" min="0" step="1" value="20"></label>
  </div>
  <h3>Násobení dalších nákupů</h3><div class="speed-control-grid">
    <label>Průzkumník<input data-economy="scout-multiplier" type="number" min="1" max="10" step="0.05" value="1.15"></label>
    <label>Patrola<input data-economy="patrol-multiplier" type="number" min="1" max="10" step="0.05" value="1.2"></label>
    <label>Strážní věž<input data-economy="tower-multiplier" type="number" min="1" max="10" step="0.05" value="1.4"></label>
  </div>
  <h3>Zásoby na kilometr</h3><div class="speed-control-grid">
    <label>Průzkumník<input data-economy="scout-travel" type="number" min="0" max="1000" step="0.01" value="0.03"></label>
    <label>Patrola<input data-economy="patrol-travel" type="number" min="0" max="1000" step="0.01" value="0.04"></label>
  </div>
  <p class="muted compact">Změny lze uložit i během rozehrané hry. Již potvrzené rozkazy si ponechají původní cenu.</p>
  <div class="actions"><button id="save-economy">Uložit ceny</button><span id="economy-status" class="muted"></span></div>
</div></details>
<details class="admin-panel" id="status-panel" open><summary>Stav hry — <span id="map-name"></span></summary><div class="admin-panel-content">
  <h3>Týmy</h3><div id="teams"></div>
  <h3>Pořadí objevů</h3><div id="standings"></div>
  <h3>Trasy aktivních jednotek</h3><div id="missions" class="mission-route-list"></div>
  <h3>Bandité v zotavení</h3><div class="actions"><button id="add-bandit" class="secondary">Přidat banditu do fronty</button></div><div id="bandit-recovery" class="bandit-recovery-list"></div>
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
    <label>Počet banditů<span class="range-control"><input id="bandit-count" type="range" min="0" max="500" step="1" value="36"><output id="bandit-count-output">36</output></span></label>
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
  <p class="muted">Výchozí rychlosti se počítají z mapy tak, aby při 1 TPS trvala cesta ze středové základny k nejvzdálenějšímu bodu a zpět přibližně 3,5 min průzkumníkovi, 4 min patrole a 6 min banditům.</p>
  <div class="speed-control-grid">
    <label>Průzkumník<input data-speed="scout" type="number" min="1" max="5000" step="0.1" value="1"> km / herní hodinu</label>
    <label>Patrola<input data-speed="patrol" type="number" min="1" max="5000" step="0.1" value="1"> km / herní hodinu</label>
    <label>Bandité<input data-speed="bandit" type="number" min="1" max="5000" step="0.1" value="1"> km / herní hodinu</label>
  </div>
  <div id="speed-estimates"></div>
  <p class="muted compact">Odhad zahrnuje cestu tam i zpět. Čekání na místě a patrola přes více bodů mohou trvat déle.</p>
  <p class="muted compact">Spuštění hry uzamkne i zde nastavené rychlosti.</p>
  <div class="actions"><button id="default-speeds" class="secondary">Obnovit výchozí pro mapu</button><span id="speed-status" class="muted"></span></div>
</div></details>
<details class="admin-panel admin-panel-wide" id="simulation-workshop"><summary>Simulace hráčů</summary><div class="admin-panel-content">
  <p class="muted">Porovná dolní mez, náhodné rozkazy, systematické pokrytí, starší analýzu a ověřenou strategii vedenou hlášeními. Všechny strategie řeší stejné náhodně umístěné tábory na právě zobrazené mapě.</p>
  <div class="simulation-controls">
    <label>Parametry týmu<select id="simulation-team"></select></label>
    <label>Počet opakování pro každou sazbu<input id="simulation-trials" type="number" min="1" max="30" step="1" value="2"></label>
    <label>Nejdelší hra<input id="simulation-duration" type="number" min="10" max="240" step="10" value="90"> reálných minut</label>
    <label>Počáteční zásoby<input data-simulation-start="provisions" type="number" min="0" step="1" value="15"></label>
    <label>Počáteční stříbro<input data-simulation-start="silver" type="number" min="0" step="1" value="15"></label>
    <label>Počáteční kůže<input data-simulation-start="hide" type="number" min="0" step="1" value="0"></label>
    <label>Počáteční řezivo<input data-simulation-start="lumber" type="number" min="0" step="1" value="0"></label>
    <label>Zásoby / min<input data-simulation-resource="provisions" value="1.12, 6.69" inputmode="decimal"></label>
    <label>Stříbro / min<input data-simulation-resource="silver" value="1.12, 6.99" inputmode="decimal"></label>
    <label>Kůže / min<input data-simulation-resource="hide" value="1.12, 6.84" inputmode="decimal"></label>
    <label>Řezivo / min<input data-simulation-resource="lumber" value="1.12, 6.78" inputmode="decimal"></label>
  </div>
  <p class="muted compact">Výchozí hodnoty odpovídají škálovanému fyzickému modelu: 15 zásob a 15 stříbra před začátkem, žádná počáteční kůže ani řezivo a přibližně 1,12 zdroje/min bez vylepšení nebo 6,7–7,0 s průběžným vylepšováním karet. Počítá se třemi běžci a asi 15 sekundami jedním směrem mezi DEPO a těžbou. Tato rychlá obrazovka příjem vyhlazuje; přesná validační simulace používá skutečné časy příchodů do DEPO. Hodnoty v každém řádku oddělte čárkou; sloupce se spojí do scénářů. Navíc se vždy spustí kontrola s neomezenými zdroji.</p>
  <div class="actions"><button id="run-simulation" disabled>Spustit simulaci</button><span id="simulation-status" class="muted"></span></div>
  <div id="simulation-results"></div>
</div></details>
</aside>
<small id="map-attribution" class="muted admin-attribution"></small>
<aside id="print-price-card" class="print-price-card" aria-label="Ceník"></aside>
</div><div id="print-map-atlas" class="print-map-atlas" aria-hidden="true"></div>`;

function showError(message: string) {
  document.querySelector<HTMLDivElement>("#error")!.textContent = message;
}

function updatePrintAvailability():void {
  const disabled=!document.querySelector("#admin-map svg.map");
  document.querySelector<HTMLButtonElement>("#print-map")!.disabled=disabled;
  document.querySelector<HTMLButtonElement>("#print-map-tiled")!.disabled=disabled;
}

function printPriceMarkup(state:AdminLiveState):string {
  const economy=state.config.economy;
  const amount=(value:number|undefined,label:string)=>`${value??0} ${label}`;
  const multiplier=(value:number)=>value.toFixed(2).replace(".",",");
  const unitCurve=(type:"scout"|"patrol")=>Array.from({length:6},(_,index)=>progressiveResourceCost(economy.unitCosts[type],economy.priceMultipliers[type],index).currency??0).join(" → ");
  const towerCurve=Array.from({length:3},(_,index)=>{const cost=progressiveResourceCost(economy.towerCost,economy.priceMultipliers.tower,index);return `${cost.currency??0}/${cost.hide??0}/${cost.lumber??0}`;}).join(" → ");
  const maximumRange=(type:SourceType)=>Math.max(0,...state.config.defaultDetectionCurves[type].map(point=>point.distanceKm));
  const ranges=[
    {type:"outpost" as const,label:"Strážní věž",color:"#596b35"},
    {type:"base" as const,label:"Základna",color:"#2563eb"},
    {type:"scout" as const,label:"Průzkumník",color:"#d18c18"},
    {type:"patrol" as const,label:"Patrola",color:"#8c2f26"},
  ].map(item=>({...item,distance:maximumRange(item.type)}));
  const rangeScale=Math.max(1,...ranges.map(item=>item.distance));
  const rangeGraphic=`<svg class="print-range-graphic" viewBox="0 0 170 58" role="img" aria-label="Poměr dosahů pozorování"><title>Poměr dosahů pozorování v kilometrech</title>`+
    ranges.map(item=>`<circle cx="48" cy="57" r="${(item.distance/rangeScale*45).toFixed(2)}" fill="none" stroke="${item.color}" stroke-width="1.8"/>`).join("")+
    ranges.map((item,index)=>`<g transform="translate(100 ${12+index*13})"><line x1="0" y1="-3" x2="12" y2="-3" stroke="${item.color}" stroke-width="2"/><text x="17" y="0">${item.label} ${item.distance} km</text></g>`).join("")+
    `</svg>`;
  return `<section class="print-reference-section"><strong>Ceník</strong>`+
    `<span>Průzkumníci: ${unitCurve("scout")}… stříbra (×${multiplier(economy.priceMultipliers.scout)}) + ${amount(state.config.scoutTravelCostPerKm,"zásob/km")}</span>`+
    `<span>Patroly: ${unitCurve("patrol")}… stříbra (×${multiplier(economy.priceMultipliers.patrol)}) + ${amount(state.config.patrolTravelCostPerKm,"zásob/km")}</span>`+
    `<span>Strážní věže (stříbro/kůže/řezivo): ${towerCurve}… (×${multiplier(economy.priceMultipliers.tower)})</span>`+
    `<span>Návnada: ${amount(economy.baitCost.currency,"stříbra")} + ${amount(state.config.scoutTravelCostPerKm,"zásob/km")} jednosměrně · pořadí nákupů se počítá zvlášť pro každý tým</span></section>`+
    `<section class="print-reference-section"><strong>Dosah pozorování</strong>${rangeGraphic}</section>`;
}

function printActiveMap(mode:"single"|"tiled"="single"):void {
  const svg=document.querySelector<SVGSVGElement>("#admin-map svg.map");
  if (!svg) return;
  const currentViewBox=svg.getAttribute("viewBox");
  const fullViewBox=svg.dataset.fullViewBox;
  if (fullViewBox) svg.setAttribute("viewBox",fullViewBox);
  const atlas=document.querySelector<HTMLDivElement>("#print-map-atlas")!;
  document.body.dataset.printMode=mode;
  if (mode==="tiled"&&fullViewBox) {
    const [x,y,width,height]=fullViewBox.split(/\s+/).map(Number) as [number,number,number,number];
    const attribution=document.querySelector<HTMLElement>("#map-attribution")!;
    for (let index=0;index<2;index++) {
      const sheet=document.createElement("section");
      sheet.className="print-map-sheet";
      const tile=svg.cloneNode(true) as SVGSVGElement;
      tile.setAttribute("viewBox",`${x+width*index/2} ${y} ${width/2} ${height}`);
      tile.setAttribute("preserveAspectRatio",index===0?"xMaxYMid meet":"xMinYMid meet");
      sheet.append(tile);
      if (index===0&&last) {
        const prices=document.createElement("aside");
        prices.className="print-price-card";
        prices.setAttribute("aria-label","Ceník");
        prices.innerHTML=printPriceMarkup(last.state);
        sheet.append(prices);
      }
      if (index===1) {
        const printAttribution=attribution.cloneNode(true) as HTMLElement;
        printAttribution.removeAttribute("id");
        sheet.append(printAttribution);
      }
      atlas.append(sheet);
    }
  }
  const restore=()=>{
    if (currentViewBox===null) svg.removeAttribute("viewBox"); else svg.setAttribute("viewBox",currentViewBox);
    atlas.replaceChildren();
    delete document.body.dataset.printMode;
  };
  window.addEventListener("afterprint",restore,{once:true});
  window.print();
}

async function action(name: string) {
  if (name==="start"&&!previewReady) return;
  if (name==="newGame"&&!window.confirm("Připravit novou hru? Aktivní hra se případně pozastaví a zůstane uložená; rozpracovaná příprava se také zachová.")) return;
  try {
    showError("");
    const data=name==="start"?{mapPreviewId:previewMap!.id,...movementSpeeds(),banditCount:Number(document.querySelector<HTMLInputElement>("#bandit-count")!.value),action:name,requestId:createRequestId()}:{action:name,requestId:createRequestId()};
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

interface MatchSummary {id:string;mapName:string;phase:AdminLiveState["phase"];simMinute:number;createdAt:string;updatedAt:string}

const matchDate=(value:string)=>new Intl.DateTimeFormat("cs-CZ",{dateStyle:"short",timeStyle:"short"}).format(new Date(value));

async function refreshMatches():Promise<void> {
  const payload=await api<{activeMatchId:string;matches:MatchSummary[]}>("/api/admin/matches");
  const select=document.querySelector<HTMLSelectElement>("#saved-match")!;
  const selected=select.value;
  select.replaceChildren(...payload.matches.map(match=>{
    const option=document.createElement("option"); option.value=match.id;
    option.textContent=`${match.mapName} · ${matchDate(match.createdAt)} · ${phaseCs(match.phase)}`;
    option.title=match.id; return option;
  }));
  select.value=payload.matches.some(match=>match.id===selected)?selected:payload.activeMatchId;
  document.querySelector<HTMLButtonElement>("#load-match")!.disabled=!select.value||select.value===payload.activeMatchId;
  const active=payload.matches.find(match=>match.id===payload.activeMatchId);
  document.querySelector<HTMLElement>("#active-match-name")!.textContent=active?.mapName??payload.activeMatchId;
  document.querySelector<HTMLElement>("#active-match-detail")!.textContent=active?`${matchDate(active.createdAt)} · ${phaseCs(active.phase)} · ${active.id}`:payload.activeMatchId;
}

async function loadSelectedMatch():Promise<void> {
  const select=document.querySelector<HTMLSelectElement>("#saved-match")!;
  if (!select.value||select.value===last?.state.id) return;
  if (last?.state.phase==="running"&&!window.confirm("Načtením jiné hry se aktivní hra pozastaví. Pokračovat?")) return;
  const status=document.querySelector<HTMLElement>("#match-status")!;
  try {
    status.textContent="Načítám…";
    await api("/api/admin/matches/load",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({matchId:select.value,requestId:createRequestId()})});
    await refresh(); await refreshMatches(); status.textContent="Hra načtena.";
  } catch (caught) { showError((caught as Error).message); status.textContent="Načtení se nezdařilo."; }
}

async function setTps(value: number) {
  try {
    showError("");
    await api("/api/admin/action", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify({action:"setTps",ticksPerSecond:value,requestId:createRequestId()}) });
    await refresh();
  } catch (caught) { showError((caught as Error).message); }
}

const economyValue=(key:string)=>Number(document.querySelector<HTMLInputElement>(`[data-economy=${key}]`)!.value);

async function saveEconomy() {
  try {
    showError("");
    const data={
      requestId:createRequestId(),
      unitCosts:{scout:{currency:economyValue("scout-currency")},patrol:{currency:economyValue("patrol-currency")}},
      baitCost:{currency:economyValue("bait-currency")},
      towerCost:{currency:economyValue("tower-currency"),hide:economyValue("tower-hide"),lumber:economyValue("tower-lumber")},
      priceMultipliers:{scout:economyValue("scout-multiplier"),patrol:economyValue("patrol-multiplier"),tower:economyValue("tower-multiplier")},
      scoutTravelProvisionsPerKm:economyValue("scout-travel"),
      patrolTravelProvisionsPerKm:economyValue("patrol-travel"),
    };
    await api("/api/admin/config/economy",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)});
    document.querySelector("#economy-status")!.textContent="Ceny uloženy.";
    await refresh();
  } catch (caught) { showError((caught as Error).message); }
}

type GenerationSettings={seed:string;widthKm:number;heightKm:number;gridSize:number;poiCount:number;centerDensityBias:number;thirdConnectionRatio:number;loopRatio:number;lakeCount:number;mountainCount:number;forestCount:number;roadReuse:number;forestCost:number};
type PreviewPayload={settings?:GenerationSettings;map:RoadMap;stats:{pois:number;nodes:number;roads:number;playable:boolean}};
type SimulationSummary={policy:"oracle"|"random"|"coverage"|"intelligence"|"report-led";solved:number;trials:number;solveRate:number;medianRealMinutes:number|null;p90RealMinutes:number|null;fastestRealMinutes:number|null;slowestRealMinutes:number|null;averageUnitsDispatched:number;averageMissions:number;resourceIncomeScenarioIndex:number|null;resourceIncomePerRealMinute:ResourceStorage|null;averageResourcesSpent:ResourceStorage;averageResourcesRemaining:ResourceStorage|null;averageBanditReportsUsed:number;averageBaitsBuilt:number};
type SimulationPayload={result:{campCandidates:number;trials:number;maxRealMinutes:number;resourceIncomeScenarios:ResourceStorage[];unlimitedResourcesRun:true;summaries:SimulationSummary[]}};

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
  const value=(type:"scout"|"patrol"|"bandit")=>Number(document.querySelector<HTMLInputElement>(`[data-speed=${type}]`)!.value);
  return {scout:value("scout"),patrol:value("patrol"),bandit:value("bandit")};
}

function renderSpeedEstimates() {
  if (!last) return;
  const map=previewMap??last.state.map; const roundTripKm=baseRoundTripKm(map); const speeds=movementSpeeds(); const tps=last.ticksPerSecond;
  const labels={scout:"Průzkumník",patrol:"Patrola",bandit:"Bandité"};
  const rows=(Object.keys(speeds) as Array<keyof typeof speeds>).map(type=>{
    const gameMinutes=roundTripKm/speeds[type]*60; const realMinutes=roundTripKm/speeds[type]/tps; const requiredTps=roundTripKm/speeds[type]/5;
    return `<tr class="${realMinutes>5?"duration-warning":""}"><td>${labels[type]}</td><td>${speeds[type]} km/h</td><td>${realSecondsCs(gameMinutes,tps)}</td><td>${Math.max(.25,requiredTps).toFixed(1)} TPS</td></tr>`;
  }).join("");
  document.querySelector("#speed-estimates")!.innerHTML=`<p>Ze základny k nejvzdálenějšímu bodu a zpět: <strong>${roundTripKm.toFixed(0)} km</strong> · aktuálně <strong>${tps} TPS</strong></p><table><thead><tr><th>Entita</th><th>Rychlost</th><th>Reálný čas</th><th>TPS pro ≤ 300 s</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function applyDefaultMovementSpeeds(map=previewMap??last?.state.map) {
  if (!map) return;
  const speeds=defaultMovementSpeedsForMap(map);
  for (const [type,speed] of Object.entries(speeds)) document.querySelector<HTMLInputElement>(`[data-speed=${type}]`)!.value=String(speed);
  const targets=Object.values(defaultRoundTripRealMinutes).map(value=>`${value*60} s`).join(" / ");
  document.querySelector("#speed-status")!.textContent=`Výchozí reálné časy při 1 TPS: ${targets}.`;
  renderSpeedEstimates();
}

function simulationTime(value:number|null) {
  if (value===null) return "—";
  return value<10?`${value.toFixed(1)} min`:`${Math.round(value)} min`;
}

function simulationResourceIncomeScenarios():ResourceStorage[] {
  const values=Object.fromEntries(resourceKinds.map(kind=>[
    kind,document.querySelector<HTMLInputElement>(`[data-simulation-resource=${kind}]`)!.value.split(/[,;\s]+/).filter(Boolean).map(Number),
  ])) as Record<keyof ResourceStorage,number[]>;
  const lengths=new Set(resourceKinds.map(kind=>values[kind].length));
  if (lengths.size!==1) throw new Error("Všechny řádky příjmů zdrojů musí mít stejný počet hodnot.");
  const count=values.provisions.length;
  return Array.from({length:count},(_,index)=>Object.fromEntries(resourceKinds.map(kind=>[kind,values[kind][index]])) as ResourceStorage);
}

function simulationStartingResources():ResourceStorage {
  return Object.fromEntries(resourceKinds.map(kind=>[
    kind,Number(document.querySelector<HTMLInputElement>(`[data-simulation-start=${kind}]`)!.value),
  ])) as ResourceStorage;
}

function attributeText(value:string) {
  return value.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
}

function renderSimulationResults(payload:SimulationPayload) {
  const labels={oracle:"Vševědoucí dolní mez",random:"Náhodné rozkazy",coverage:"Systematické pokrytí",intelligence:"Starší analýza hlášení","report-led":"Strategie vedená hlášeními"};
  const descriptions={
    oracle:"Zná skutečné umístění tábora a pošle průzkumníka přímo k němu. Slouží jako teoretická dolní mez, ne jako realistický hráč.",
    random:"Nezná tábor a z cenově dostupných legálních, dosud nepokrytých cílů vybírá náhodně. Negativní hlášení respektuje a stejné místo zbytečně neopakuje.",
    coverage:"Nezná tábor. Z cenově dostupných akcí volí nejlepší poměr nově garantovaně prohledaných míst k očekávané době mise.",
    intelligence:"Nezná tábor. Respektuje negativní výsledky průzkumu a z doručených hlášení o banditech odhaduje pravděpodobný směr a vzdálenost jejich ležení. Používá pouze přibližný čtverec mapy a směr uvedený v hlášení.",
    "report-led":"Nejprve staví nejvýše dvě pozorovací strážní věže. Údaje o cestě, směru a únavě banditů kombinuje do pořadí možných táborů. Po třech stopách potvrzuje nejpravděpodobnější oblast a další vlnu vyšle až po nové stopě.",
  };
  const resourceLabels:Record<keyof ResourceStorage,string>={provisions:"zásoby",silver:"stříbro",hide:"kůže",lumber:"řezivo"};
  const formatResources=(resources:ResourceStorage|null,suffix="")=>resources===null?"∞":resourceKinds.map(kind=>`${resourceLabels[kind]} ${resources[kind].toFixed(1)}${suffix}`).join(" · ");
  const scenarios:Array<number|null>=[...payload.result.resourceIncomeScenarios.keys(),null];
  const scenarioLabel=(index:number|null)=>index===null?"Neomezeně":`S${index+1}`;
  const detail=(summary:SimulationSummary)=>[
    `Příjem: ${summary.resourceIncomePerRealMinute===null?"neomezené zdroje":formatResources(summary.resourceIncomePerRealMinute,"/min")}`,
    `Vyřešeno: ${summary.solved}/${summary.trials} (${Math.round(summary.solveRate*100)} %)`,
    `Medián: ${simulationTime(summary.medianRealMinutes)}`,
    `90. percentil: ${simulationTime(summary.p90RealMinutes)}`,
    `Rozsah: ${simulationTime(summary.fastestRealMinutes)}–${simulationTime(summary.slowestRealMinutes)}`,
    `Průměrně utraceno: ${formatResources(summary.averageResourcesSpent)}`,
    `Průměrně zůstalo: ${formatResources(summary.averageResourcesRemaining)}`,
    `Průměrně vyslaných jednotek: ${summary.averageUnitsDispatched.toFixed(1)}`,
    `Průměrné výpravy: ${summary.averageMissions.toFixed(1)}`,
    `Využitá hlášení o banditech: ${summary.averageBanditReportsUsed.toFixed(1)}`,
    `Postavené návnady: ${summary.averageBaitsBuilt.toFixed(1)}`,
  ].join("\n");
  const rows=(Object.keys(labels) as Array<keyof typeof labels>).map(policy=>{
    const cells=scenarios.map(index=>{
      const summary=payload.result.summaries.find(candidate=>candidate.policy===policy&&candidate.resourceIncomeScenarioIndex===index)!;
      const tooltip=detail(summary); const solveClass=summary.solveRate===1?"solved":summary.solveRate>0?"partial":"unsolved";
      return `<td><span class="simulation-result ${solveClass}" tabindex="0" data-tooltip="${attributeText(tooltip)}" aria-label="${attributeText(`${labels[policy]}, ${scenarioLabel(index)}: ${tooltip}`)}">${simulationTime(summary.medianRealMinutes)}</span></td>`;
    }).join("");
    return `<tr><th scope="row"><span class="strategy-description" title="${descriptions[policy]}" tabindex="0" aria-label="${labels[policy]}: ${descriptions[policy]}">${labels[policy]}</span></th>${cells}</tr>`;
  }).join("");
  const headers=scenarios.map(index=>`<th scope="col" title="${attributeText(index===null?"Neomezené zdroje":formatResources(payload.result.resourceIncomeScenarios[index]!,"/min"))}">${scenarioLabel(index)}</th>`).join("");
  document.querySelector("#simulation-results")!.innerHTML=`<p>Možných míst tábora: <strong>${payload.result.campCandidates}</strong> · limit jedné hry: <strong>${payload.result.maxRealMinutes} min</strong></p><p class="muted compact">Buňka ukazuje medián času úspěšného nalezení. Podrobnosti včetně příjmů, útraty a zůstatků všech zdrojů zobrazíte najetím nebo zaměřením buňky.</p><table class="simulation-matrix"><thead><tr><th scope="col">Strategie / scénář zdrojů</th>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
}

function activeMissions(state:AdminLiveState):Mission[] {
  return state.missions.filter(mission=>mission.status==="active");
}

function adminMissionRoutes(state:AdminLiveState):MapRoute[] {
  return activeMissions(state).filter(mission=>!hiddenMissionRouteIds.has(mission.id)).map(mission=>{
    const team=state.teams.find(candidate=>candidate.id===mission.teamId);
    return {id:mission.id,nodeIds:mission.routeNodeIds,color:team?.color??"#d18c18",label:`${team?.displayName??mission.teamId}: ${mission.unitId} — ${missionTypeCs(mission.type)}`};
  });
}

function patchAdminRouteLayer(state:AdminLiveState,force=false):void {
  const routes=adminMissionRoutes(state);
  const signature=JSON.stringify(routes.map(route=>[route.id,route.color,route.nodeIds]));
  if (!force&&signature===adminRouteSignature) return;
  const container=document.querySelector<HTMLDivElement>("#admin-map")!;
  const layer=container.querySelector<SVGGElement>("[data-map-layer=routes]");
  if (layer) layer.innerHTML=routesSvg(state.map,routes);
  adminRouteSignature=signature;
  if (highlightedMissionRoute) highlightMapRoute(container,highlightedMissionRoute,true);
}

function renderAdminMissionList(state:AdminLiveState,ticksPerSecond:number):void {
  for (const id of hiddenMissionRouteIds) if (!state.missions.some(mission=>mission.id===id&&mission.status==="active")) hiddenMissionRouteIds.delete(id);
  syncMissionRouteList({
    container:document.querySelector<HTMLElement>("#missions")!,
    missions:activeMissions(state),
    simMinute:state.simMinute,
    ticksPerSecond,
    hiddenMissionIds:hiddenMissionRouteIds,
    labelFor:mission=>{
      const team=state.teams.find(candidate=>candidate.id===mission.teamId);
      return `${team?.displayName??mission.teamId} · ${mission.unitId} · ${missionTypeCs(mission.type)}`;
    },
    colorFor:mission=>state.teams.find(team=>team.id===mission.teamId)?.color??"#d18c18",
    teamNameFor:mission=>state.teams.find(team=>team.id===mission.teamId)?.displayName,
    onVisibilityChange:(missionId,visible)=>{
      if (visible) hiddenMissionRouteIds.delete(missionId); else hiddenMissionRouteIds.add(missionId);
      if (last) { patchAdminRouteLayer(last.state,true); renderAdminMissionList(last.state,last.ticksPerSecond); }
    },
    onHighlight:(missionId,highlighted)=>{
      highlightedMissionRoute=highlighted?missionId:"";
      highlightMapRoute(document.querySelector<HTMLElement>("#admin-map")!,missionId,highlighted);
    },
  });
}

function recoveringBandits(state:AdminLiveState):Array<{banditId:string;index:number;departureMinute:number;copies:AdminBanditView[]}> {
  const grouped=new Map<string,AdminBanditView[]>();
  for (const journey of state.bandits) grouped.set(journey.banditId,[...(grouped.get(journey.banditId)??[]),journey]);
  return [...grouped.entries()].flatMap(([banditId,copies])=>copies.length===state.teams.length&&copies.every(copy=>copy.startsAtMinute>state.simMinute)
    ? [{banditId,index:copies[0]!.index,departureMinute:Math.min(...copies.map(copy=>copy.startsAtMinute)),copies}]
    : []).sort((a,b)=>a.departureMinute-b.departureMinute||a.banditId.localeCompare(b.banditId));
}

function renderBanditRecoveryQueue(state:AdminLiveState,ticksPerSecond:number):void {
  const container=document.querySelector<HTMLElement>("#bandit-recovery")!;
  const entries=recoveringBandits(state);
  const ids=new Set(entries.map(entry=>entry.banditId));
  container.querySelectorAll<HTMLElement>("[data-bandit-recovery]").forEach(row=>{if(!ids.has(row.dataset.banditRecovery!))row.remove();});
  const empty=container.querySelector<HTMLElement>("[data-empty-bandits]");
  if (entries.length===0) {
    if (!empty) { const message=document.createElement("p"); message.className="muted compact"; message.dataset.emptyBandits=""; message.textContent="Fronta je prázdná."; container.append(message); }
  } else empty?.remove();
  const enabled=(state.phase==="running"||state.phase==="paused")&&!banditActionPending;
  document.querySelector<HTMLButtonElement>("#add-bandit")!.disabled=!enabled;
  for (const entry of entries) {
    let row=[...container.querySelectorAll<HTMLElement>("[data-bandit-recovery]")].find(candidate=>candidate.dataset.banditRecovery===entry.banditId);
    if (!row) {
      row=document.createElement("div"); row.className="bandit-recovery-item"; row.dataset.banditRecovery=entry.banditId;
      const body=document.createElement("span"); body.className="bandit-recovery-body";
      const name=document.createElement("strong"); name.className="bandit-recovery-name";
      const time=document.createElement("span"); time.className="bandit-recovery-time";
      body.append(name,time);
      const actions=document.createElement("span"); actions.className="bandit-recovery-actions";
      const dispatch=document.createElement("button"); dispatch.className="secondary"; dispatch.dataset.banditDispatch=entry.banditId; dispatch.textContent="Vypravit nyní";
      const remove=document.createElement("button"); remove.className="danger"; remove.dataset.banditRemove=entry.banditId; remove.textContent="Odstranit";
      actions.append(dispatch,remove); row.append(body,actions); container.append(row);
    }
    row.querySelector<HTMLElement>(".bandit-recovery-name")!.textContent=`${entry.banditId} · cesta ${entry.index+1}`;
    row.querySelector<HTMLElement>(".bandit-recovery-time")!.textContent=`Odjezd za ${realSecondsCs(entry.departureMinute-state.simMinute,ticksPerSecond)}`;
    row.querySelectorAll<HTMLButtonElement>("button").forEach(button=>button.disabled=!enabled);
    const destinations=[...new Set(entry.copies.map(copy=>copy.destinationNodeId))].join(", ");
    const baitTeams=entry.copies.filter(copy=>copy.baitId).map(copy=>state.teams.find(team=>team.id===copy.teamId)?.displayName??copy.teamId);
    row.title=[`Kopie pro týmy: ${entry.copies.length}`,`Cíl: ${destinations}`,baitTeams.length?`K návnadě míří: ${baitTeams.join(", ")}`:"Bez návnady"].join("\n");
  }
}

async function manageBandit(action:"banditAdd"|"banditDispatch"|"banditRemove",banditId?:string):Promise<void> {
  if (banditActionPending) return;
  banditActionPending=true; if(last)renderBanditRecoveryQueue(last.state,last.ticksPerSecond);
  try {
    showError("");
    await api("/api/admin/action",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,banditId,requestId:createRequestId()})});
    await refresh();
  } catch (caught) { showError((caught as Error).message); }
  finally { banditActionPending=false; if(last)renderBanditRecoveryQueue(last.state,last.ticksPerSecond); }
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
      resourceIncomeScenarios:simulationResourceIncomeScenarios(),
      startingResources:simulationStartingResources(),
    })});
    renderSimulationResults(payload); status.textContent=`Hotovo: ${payload.result.trials} stejné tábory × ${payload.result.resourceIncomeScenarios.length+1} varianty zdrojů pro každou strategii.`;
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
  updatePrintAvailability();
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
      renderedMapId=`draft:${last.state.map.id}`; updatePrintAvailability(); enableMapNavigation(container);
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
  const previousPhase=last?.state.phase;
  const previousMatchId=last?.state.id;
  last = payload;
  const state = payload.state;
  const changedMatch=previousMatchId!==undefined&&previousMatchId!==state.id;
  if (changedMatch) {
    renderedMapId=""; economyControlsInitialized=false; speedControlsInitialized=false; banditCountInitialized=false;
    hiddenMissionRouteIds.clear(); adminRouteSignature=""; highlightedMissionRoute="";
  }
  if (renderedMatchId!==state.id) { renderedMatchId=state.id; void refreshMatches().catch(caught=>showError((caught as Error).message)); }
  document.querySelector<HTMLElement>("#print-price-card")!.innerHTML=printPriceMarkup(state);
  const enteredFreshDraft=state.phase==="draft"&&previousPhase!==undefined&&(previousPhase!=="draft"||changedMatch);
  if (enteredFreshDraft) {
    previewSequence++;
    previewReady=false; previewMap=undefined; renderedMapId="";
    generatorInitialized=false; speedControlsInitialized=false; banditCountInitialized=false;
    hiddenMissionRouteIds.clear(); adminRouteSignature=""; highlightedMissionRoute="";
    const setup=document.querySelector<HTMLElement>("#admin-setup-sidebar")!;
    const openSetup=!matchMedia("(max-width: 600px)").matches;
    setup.hidden=!openSetup;
    document.querySelector<HTMLButtonElement>("#toggle-setup-panels")!.setAttribute("aria-expanded",String(openSetup));
  }
  document.querySelector("#phase")!.textContent = phaseCs(state.phase);
  document.querySelector("#story-time")!.textContent = storyTime(state.simMinute);
  document.querySelector("#map-name")!.textContent = state.map.name;
  if (!banditCountInitialized) {
    const input=document.querySelector<HTMLInputElement>("#bandit-count")!;
    input.value=String(state.config.banditCount);
    document.querySelector<HTMLOutputElement>("#bandit-count-output")!.value=String(state.config.banditCount);
    banditCountInitialized=true;
  }
  if (!speedControlsInitialized) {
    for (const [type,speed] of Object.entries(state.config.speedKmPerHour)) { const input=document.querySelector<HTMLInputElement>(`[data-speed=${type}]`); if (input) input.value=String(speed); }
    speedControlsInitialized=true;
  }
  if (!economyControlsInitialized) {
    const values:Record<string,number>={
      "scout-currency":state.config.economy.unitCosts.scout.currency??0,
      "patrol-currency":state.config.economy.unitCosts.patrol.currency??0,
      "bait-currency":state.config.economy.baitCost.currency??0,
      "tower-currency":state.config.economy.towerCost.currency??0,
      "tower-hide":state.config.economy.towerCost.hide??0,
      "tower-lumber":state.config.economy.towerCost.lumber??0,
      "scout-multiplier":state.config.economy.priceMultipliers.scout,
      "patrol-multiplier":state.config.economy.priceMultipliers.patrol,
      "tower-multiplier":state.config.economy.priceMultipliers.tower,
      "scout-travel":state.config.scoutTravelCostPerKm,
      "patrol-travel":state.config.patrolTravelCostPerKm,
    };
    for (const [key,value] of Object.entries(values)) document.querySelector<HTMLInputElement>(`[data-economy=${key}]`)!.value=String(value);
    economyControlsInitialized=true;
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
    newGame: true,
  };
  document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => { button.disabled = !enabled[button.dataset.action!]; });
  const tps = document.querySelector<HTMLSelectElement>("#tps")!;
  if (Number(tps.value) !== payload.ticksPerSecond) tps.value = String(payload.ticksPerSecond);

  if (state.phase!=="draft") {
    const mapContainer=document.querySelector<HTMLDivElement>("#admin-map")!;
    const activeRoutes=adminMissionRoutes(state);
    if (renderedMapId!==state.map.id || !mapContainer.querySelector("svg.map")) {
      mapContainer.innerHTML=mapSvg({map:state.map,stations:state.stations,routes:activeRoutes,adminState:state,ticksPerSecond:payload.ticksPerSecond});
      renderedMapId=state.map.id;
      updatePrintAvailability();
      adminRouteSignature=JSON.stringify(activeRoutes.map(route=>[route.id,route.color,route.nodeIds]));
      enableMapNavigation(mapContainer);
    } else {
      patchAdminRouteLayer(state);
      mapContainer.querySelector<SVGGElement>("[data-map-layer=stations]")!.innerHTML=stationsSvg(state.map,state.stations,state.teams);
      mapContainer.querySelector<SVGGElement>("[data-map-layer=baits]")!.innerHTML=baitsSvg(state.map,state.baits,state.teams);
      mapContainer.querySelector<SVGGElement>("[data-map-layer=admin]")!.innerHTML=adminOverlaySvg(state,payload.ticksPerSecond);
    }
    document.querySelector<HTMLElement>("#map-attribution")!.innerHTML=mapAttributionHtml(state.map);
  }
  document.querySelector<HTMLDivElement>("#teams")!.innerHTML = state.teams.map(team=>`<p><span style="color:${team.color}">●</span> <a href="/game/${team.id}">${team.displayName}</a> — ${state.units.filter(unit=>unit.teamId===team.id).length} jednotek na výpravě</p>`).join("");
  document.querySelector<HTMLDivElement>("#standings")!.innerHTML = payload.standings.length
    ? `<ol>${payload.standings.map(item=>`<li>${item.rank}. ${item.teamId} — nalezeno po ${realSecondsCs(item.encounteredAtMinute-state.config.initialStoryMinute,payload.ticksPerSecond)}</li>`).join("")}</ol>`
    : `<p class="muted">Tábor zatím nikdo nenalezl.</p>`;
  renderAdminMissionList(state,payload.ticksPerSecond);
  renderBanditRecoveryQueue(state,payload.ticksPerSecond);
}

document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button => button.addEventListener("click", () => void action(button.dataset.action!)));
document.querySelector<HTMLButtonElement>("#print-map")!.addEventListener("click",()=>printActiveMap());
document.querySelector<HTMLButtonElement>("#print-map-tiled")!.addEventListener("click",()=>printActiveMap("tiled"));
document.querySelector<HTMLSelectElement>("#tps")!.addEventListener("change", event => void setTps(Number((event.currentTarget as HTMLSelectElement).value)));
document.querySelector<HTMLButtonElement>("#save-economy")!.addEventListener("click",()=>void saveEconomy());
document.querySelector<HTMLButtonElement>("#load-match")!.addEventListener("click",()=>void loadSelectedMatch());
document.querySelector<HTMLSelectElement>("#saved-match")!.addEventListener("change",event=>{document.querySelector<HTMLButtonElement>("#load-match")!.disabled=(event.currentTarget as HTMLSelectElement).value===last?.state.id;});
document.querySelectorAll<HTMLInputElement>("[data-map-option]").forEach(input=>input.addEventListener("input",()=>{updateRangeLabels();markGenerationSettingsChanged();}));
document.querySelector<HTMLInputElement>("#bandit-count")!.addEventListener("input",event=>{document.querySelector<HTMLOutputElement>("#bandit-count-output")!.value=(event.currentTarget as HTMLInputElement).value;});
document.querySelector<HTMLInputElement>("#generator-seed")!.addEventListener("input",markGenerationSettingsChanged);
document.querySelector<HTMLButtonElement>("#new-seed")!.addEventListener("click",()=>{document.querySelector<HTMLInputElement>("#generator-seed")!.value=`mapa-${Date.now().toString(36)}`;markGenerationSettingsChanged();});
document.querySelector<HTMLButtonElement>("#generate-map")!.addEventListener("click",()=>void generatePreview());
document.querySelector<HTMLSelectElement>("#detection-team")!.addEventListener("change",renderDetectionPreview);
document.querySelector<HTMLSelectElement>("#detection-source")!.addEventListener("change",renderDetectionPreview);
document.querySelectorAll<HTMLInputElement>("[data-speed]").forEach(input=>input.addEventListener("input",renderSpeedEstimates));
document.querySelector<HTMLButtonElement>("#default-speeds")!.addEventListener("click",()=>applyDefaultMovementSpeeds());
document.querySelector<HTMLButtonElement>("#run-simulation")!.addEventListener("click",()=>void runPlayerSimulation());
document.querySelector<HTMLButtonElement>("#add-bandit")!.addEventListener("click",()=>void manageBandit("banditAdd"));
document.querySelector<HTMLElement>("#bandit-recovery")!.addEventListener("click",event=>{
  const button=(event.target as Element).closest<HTMLButtonElement>("button");
  if (button?.dataset.banditDispatch) void manageBandit("banditDispatch",button.dataset.banditDispatch);
  if (button?.dataset.banditRemove) void manageBandit("banditRemove",button.dataset.banditRemove);
});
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

let refreshPending=false;
async function applyWirePayload(payload:AdminWirePayload):Promise<void> {
  const map=await mapById(payload.mapId);
  patch({...payload,state:{...payload.state,map}});
}

async function refresh() {
  if (refreshPending) return;
  refreshPending=true;
  try {
    const payload=await api<AdminWirePayload>("/api/admin/state");
    await applyWirePayload(payload);
  }
  catch (caught) { showError((caught as Error).message); }
  finally { refreshPending=false; }
}

if ("EventSource" in window) {
  const events=new EventSource("/api/admin/events");
  events.addEventListener("state",event=>void applyWirePayload(JSON.parse((event as MessageEvent<string>).data) as AdminWirePayload).catch(caught=>showError((caught as Error).message)));
  events.addEventListener("tick",event=>{
    if (!last) return;
    const update=JSON.parse((event as MessageEvent<string>).data) as AdminTickPayload;
    last.state.simMinute=update.simMinute; last.ticksPerSecond=update.ticksPerSecond;
    const points=new Map(update.bandits.map(bandit=>[`${bandit.teamId}:${bandit.banditId}`,bandit.currentPoint]));
    for (const bandit of last.state.bandits) {
      const point=points.get(`${bandit.teamId}:${bandit.banditId}`);
      if (point) bandit.currentPoint=point; else delete bandit.currentPoint;
    }
    patch(last);
  });
} else {
  void refresh();
  setInterval(()=>void refresh(),2_000);
}
