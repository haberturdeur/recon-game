import type { Bait, BanditJourney, DetectionPoint, MatchState, Mission, Point, RoadMap, SourceType, Station, TeamConfig, TeamView, TrajectorySegment } from "../domain/types.js";
import { edgeGeometry, mapGridLayout, pointAlongEdge } from "../domain/graph.js";

export function storyTime(totalMinutes: number): string {
  const day = Math.floor(totalMinutes / 1_440) + 1;
  const minuteOfDay = ((totalMinutes % 1_440) + 1_440) % 1_440;
  return `${day}. den, ${Math.floor(minuteOfDay / 60).toString().padStart(2, "0")}:${Math.floor(minuteOfDay % 60).toString().padStart(2, "0")}`;
}

export function realSecondsCs(simMinutes:number,ticksPerSecond:number):string {
  const safeTps=Number.isFinite(ticksPerSecond)&&ticksPerSecond>0?ticksPerSecond:1;
  return `${Math.max(0,Math.ceil(simMinutes/safeTps))} s`;
}

export const phaseCs = (phase: string) => ({draft:"příprava",running:"hra běží",paused:"pozastaveno",ended:"ukončeno",revealed:"výsledky odhaleny"}[phase] ?? phase);
export const unitTypeCs=(type:string)=>({scout:"průzkumník",patrol:"patrola"}[type]??type);
export const missionTypeCs=(type:string)=>({scout:"průzkum",patrol:"patrola"}[type]??type);

export interface MapRoute {
  id:string;
  nodeIds:string[];
  color?:string;
  label?:string;
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json() as { error?: string } & T;
  if (!response.ok) throw new Error(body.error ?? "Požadavek se nezdařil");
  return body;
}

const mapCache=new Map<string,Promise<RoadMap>>();

export function mapById(mapId:string):Promise<RoadMap> {
  let pending=mapCache.get(mapId);
  if (!pending) {
    pending=api<RoadMap>(`/api/map/${encodeURIComponent(mapId)}`);
    mapCache.set(mapId,pending);
    pending.catch(()=>mapCache.delete(mapId));
  }
  return pending;
}

function pointAlong(map: RoadMap, segments: TrajectorySegment[], minute: number) {
  const segment = segments.find((item) => minute >= item.startMinute && minute <= item.endMinute);
  const selected = segment ?? (minute < (segments[0]?.startMinute ?? 0) ? segments[0] : segments.at(-1));
  if (!selected) return undefined;
  const duration = selected.endMinute - selected.startMinute;
  const progress = !segment || duration <= 0 ? (minute < selected.startMinute ? 0 : 1) : Math.max(0, Math.min(1, (minute - selected.startMinute) / duration));
  return pointAlongEdge(map,selected.fromNodeId,selected.toNodeId,progress);
}

function mapDisplayDimension(map: RoadMap): number {
  const featurePoints = map.features?.flatMap((feature) => feature.points) ?? [];
  const points = featurePoints.length > 0 ? featurePoints : map.nodes;
  const width = Math.max(...points.map((point) => point.x)) - Math.min(...points.map((point) => point.x));
  const height = Math.max(...points.map((point) => point.y)) - Math.min(...points.map((point) => point.y));
  return Math.max(width, height, 0.001);
}

export function mapSvg(input: {
  map:RoadMap;stations:Station[];teams?:TeamConfig[];baits?:Bait[];routes?:Array<string[]|MapRoute>;selectedNode?:string;adminState?:AdminLiveState;ticksPerSecond?:number;
}): string {
  const { map } = input;
  const {minX,minY,maxX,maxY}=mapGridLayout(map);
  const width = maxX - minX;
  const height = maxY - minY;
  const fallbackEdges = map.edges.map((edge) => {
    const a = map.nodes.find((node) => node.id === edge.a)!; const b = map.nodes.find((node) => node.id === edge.b)!;
    return `<line class="road" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
  }).join("");
  const cartography = map.features ? featureSvg(map) : fallbackEdges;
  const nodeRadius = mapDisplayDimension(map) / 800;
  const nodes = map.nodes.map((node) => {
    const className = node.id === input.selectedNode ? "node selected" : "node";
    return `<circle data-map-marker data-node="${node.id}" class="${className}" cx="${node.x}" cy="${node.y}" r="${nodeRadius}"><title>Bod pro umístění</title></circle>`;
  }).join("");
  return `<svg class="map" data-map-id="${map.id}" data-full-view-box="${minX} ${minY} ${width} ${height}" viewBox="${minX} ${minY} ${width} ${height}" role="img" aria-label="Mapa cest">
    <g data-map-layer="cartography">${cartography}</g>
    <g data-map-layer="grid">${gridSvg(map,minX,minY,maxX,maxY)}</g>
    <g data-map-layer="detection"></g>
    <g data-map-layer="routes">${routesSvg(map,input.routes ?? [])}</g>
    <g data-map-layer="nodes">${nodes}</g>
    <g data-map-layer="stations">${stationsSvg(map,input.stations,input.teams??input.adminState?.teams)}</g>
    <g data-map-layer="baits">${baitsSvg(map,input.baits??input.adminState?.baits??[],input.teams??input.adminState?.teams)}</g>
    <g data-map-layer="admin">${input.adminState ? adminOverlaySvg(input.adminState,input.ticksPerSecond) : ""}</g>
  </svg>`;
}

function featureSvg(map: RoadMap): string {
  const order = { settlement:0, forest:1, mountain:2, water:3, river:4, road:5 } as const;
  return [...(map.features ?? [])].sort((a,b)=>order[a.kind]-order[b.kind]).map((feature) => {
    const points = feature.points.map((point)=>`${point.x},${point.y}`).join(" ");
    const className = `map-feature map-${feature.kind} ${feature.detail ?? "minor"}`;
    return feature.closed && feature.kind !== "road" && feature.kind !== "river"
      ? `<polygon class="${className}" points="${points}"/>`
      : `<polyline class="${className}" points="${points}"/>`;
  }).join("");
}

const gridGlyphs:Record<string,string[]>={
  A:["010","101","111","101","101"],B:["110","101","110","101","110"],C:["011","100","100","100","011"],
  D:["110","101","101","101","110"],E:["111","100","110","100","111"],F:["111","100","110","100","100"],
  G:["011","100","101","101","011"],H:["101","101","111","101","101"],I:["111","010","010","010","111"],
  J:["001","001","001","101","010"],K:["101","101","110","101","101"],L:["100","100","100","100","111"],
  M:["101","111","111","101","101"],N:["101","111","111","111","101"],O:["010","101","101","101","010"],
  P:["110","101","110","100","100"],Q:["010","101","101","111","011"],R:["110","101","110","101","101"],
  S:["011","100","010","001","110"],T:["111","010","010","010","010"],U:["101","101","101","101","111"],
  V:["101","101","101","101","010"],W:["101","101","111","111","101"],X:["101","101","010","101","101"],
  Y:["101","101","010","010","010"],Z:["111","001","010","100","111"],
  "0":["111","101","101","101","111"],"1":["010","110","010","010","111"],"2":["110","001","010","100","111"],
  "3":["110","001","010","001","110"],"4":["101","101","111","001","001"],"5":["111","100","110","001","110"],
  "6":["011","100","110","101","010"],"7":["111","001","010","010","010"],"8":["010","101","010","101","010"],
  "9":["010","101","011","001","110"],
};

function gridLabelSvg(label:string,x:number,y:number,cell:number):string {
  const pixel=cell*.034;
  const gap=pixel*.32;
  const characterWidth=pixel*3+gap;
  const path=[...label].flatMap((character,characterIndex)=>(gridGlyphs[character]??[]).flatMap((row,rowIndex)=>[...row].flatMap((value,columnIndex)=>{
    if (value!=="1") return [];
    const left=x+characterIndex*characterWidth+columnIndex*pixel;
    const top=y+rowIndex*pixel;
    return `M${left} ${top}h${pixel*.82}v${pixel*.82}h-${pixel*.82}z`;
  }))).join("");
  return `<path class="map-grid-label" data-grid-label="${label}" aria-hidden="true" d="${path}"/>`;
}

function gridLabelWidth(label:string,cell:number):number {
  const pixel=cell*.034;
  const gap=pixel*.32;
  return Math.max(0,label.length-1)*(pixel*3+gap)+pixel*2.82;
}

function gridSvg(map: RoadMap, _minX: number, _minY: number, _maxX: number, _maxY: number): string {
  const {minX,minY,maxX,maxY,cellSize:cell,columns,rows}=mapGridLayout(map);
  const lines: string[] = [];
  for (let column=0;column<=columns;column+=1) {
    const x=Math.min(maxX,minX+column*cell);
    lines.push(`<line class="map-grid" x1="${x}" y1="${minY}" x2="${x}" y2="${maxY}"/>`);
    if (column<columns) {
      const label=gridColumnName(column);
      const availableWidth=Math.min(cell,maxX-x);
      lines.push(gridLabelSvg(label,x+(availableWidth-gridLabelWidth(label,cell))/2,minY+cell*.07,cell));
    }
  }
  for (let row=0;row<=rows;row+=1) {
    const y=Math.min(maxY,minY+row*cell);
    lines.push(`<line class="map-grid" x1="${minX}" y1="${y}" x2="${maxX}" y2="${y}"/>`);
    if (row<rows) {
      const label=String(row+1);
      const availableHeight=Math.min(cell,maxY-y);
      lines.push(gridLabelSvg(label,minX+cell*.07,y+(availableHeight-cell*.164)/2,cell));
    }
  }
  return lines.join("");
}

export function gridColumnName(index:number):string {
  let value=Math.max(0,Math.floor(index))+1;
  let result="";
  while (value>0) {
    value-=1;
    result=String.fromCharCode(65+(value%26))+result;
    value=Math.floor(value/26);
  }
  return result;
}

function markupAttribute(value:string):string {
  return value.replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
}

export function routesSvg(map: RoadMap, routes: Array<string[]|MapRoute>): string {
  return routes.map((entry,index) => {
    const route=Array.isArray(entry)?entry:entry.nodeIds;
    const id=Array.isArray(entry)?`route-${index}`:entry.id;
    const color=Array.isArray(entry)?undefined:entry.color;
    const label=Array.isArray(entry)?undefined:entry.label;
    const points=route.slice(1).flatMap((nodeId,pointIndex)=>edgeGeometry(map,route[pointIndex]!,nodeId).slice(pointIndex===0?0:1));
    return `<polyline data-route-id="${markupAttribute(id)}" class="route"${color?` style="stroke:${markupAttribute(color)}"`:""} points="${points.map(point=>`${point.x},${point.y}`).join(" ")}">${label?`<title>${markupAttribute(label)}</title>`:""}</polyline>`;
  }).join("");
}

export function missionProgress(mission:Mission,simMinute:number):number {
  const duration=mission.endsAtMinute-mission.startsAtMinute;
  return duration<=0?1:Math.max(0,Math.min(1,(simMinute-mission.startsAtMinute)/duration));
}

function missionTarget(mission:Mission):string {
  const stationary=mission.segments.find(segment=>segment.mode==="site"||segment.mode==="build");
  if (stationary) return stationary.toNodeId;
  if (mission.routeNodeIds[0]===mission.routeNodeIds.at(-1)&&mission.routeNodeIds.length>2) return `${mission.routeNodeIds.length-2} mezilehlých bodů`;
  return mission.routeNodeIds.at(-1)??"—";
}

export function missionRouteTooltipCs(mission:Mission,simMinute:number,teamName?:string,ticksPerSecond?:number):string {
  const progress=Math.round(missionProgress(mission,simMinute)*100);
  const timing=ticksPerSecond===undefined
    ? [`Začátek: ${storyTime(mission.startsAtMinute)}`,`Konec: ${storyTime(mission.endsAtMinute)}`]
    : [
      `Odjezd: před ${realSecondsCs(simMinute-mission.startsAtMinute,ticksPerSecond)}`,
      `ETA: za ${realSecondsCs(mission.endsAtMinute-simMinute,ticksPerSecond)}`,
      `Celkem: ${realSecondsCs(mission.endsAtMinute-mission.startsAtMinute,ticksPerSecond)}`,
    ];
  return [
    teamName?`Tým: ${teamName}`:undefined,
    `Jednotka: ${mission.unitId}`,
    `Úkol: ${missionTypeCs(mission.type)}`,
    `Výchozí stanoviště: ${mission.originStationId}`,
    `Cíl / trasa: ${missionTarget(mission)}`,
    ...timing,
    `Průběh: ${progress} %`,
    `Cena: ${mission.travelCost} travel_cost`,
  ].filter(Boolean).join("\n");
}

export function syncMissionRouteList(input:{
  container:HTMLElement;
  missions:Mission[];
  simMinute:number;
  ticksPerSecond?:number;
  hiddenMissionIds:Set<string>;
  labelFor:(mission:Mission)=>string;
  colorFor:(mission:Mission)=>string;
  teamNameFor?:(mission:Mission)=>string|undefined;
  onVisibilityChange:(missionId:string,visible:boolean)=>void;
  onHighlight:(missionId:string,highlighted:boolean)=>void;
}):void {
  const activeIds=new Set(input.missions.map(mission=>mission.id));
  input.container.querySelectorAll<HTMLElement>("[data-mission-route-row]").forEach(row=>{
    if (!activeIds.has(row.dataset.missionRouteRow!)) row.remove();
  });
  const empty=input.container.querySelector<HTMLElement>("[data-empty-missions]");
  if (input.missions.length===0) {
    if (!empty) { const message=document.createElement("p"); message.className="muted compact"; message.dataset.emptyMissions=""; message.textContent="Žádné aktivní výpravy."; input.container.append(message); }
    return;
  }
  empty?.remove();
  for (const mission of input.missions) {
    let row=input.container.querySelector<HTMLElement>(`[data-mission-route-row="${mission.id}"]`);
    if (!row) {
      row=document.createElement("label");
      row.className="mission-route-item";
      row.dataset.missionRouteRow=mission.id;
      row.tabIndex=0;
      const checkbox=document.createElement("input"); checkbox.type="checkbox"; checkbox.dataset.routeToggle=mission.id;
      const swatch=document.createElement("span"); swatch.className="mission-route-swatch";
      const body=document.createElement("span"); body.className="mission-route-body";
      const name=document.createElement("strong"); name.className="mission-route-name";
      const times=document.createElement("span"); times.className="mission-route-times";
      const progress=document.createElement("progress"); progress.className="mission-route-progress"; progress.max=100;
      body.append(name,times,progress); row.append(checkbox,swatch,body); input.container.append(row);
      checkbox.addEventListener("change",()=>input.onVisibilityChange(mission.id,checkbox.checked));
      row.addEventListener("mouseenter",()=>input.onHighlight(mission.id,true));
      row.addEventListener("mouseleave",()=>input.onHighlight(mission.id,false));
      row.addEventListener("focusin",()=>input.onHighlight(mission.id,true));
      row.addEventListener("focusout",()=>input.onHighlight(mission.id,false));
    }
    const progress=Math.round(missionProgress(mission,input.simMinute)*100);
    const checkbox=row.querySelector<HTMLInputElement>("[data-route-toggle]")!;
    checkbox.checked=!input.hiddenMissionIds.has(mission.id);
    row.querySelector<HTMLElement>(".mission-route-swatch")!.style.background=input.colorFor(mission);
    row.querySelector<HTMLElement>(".mission-route-name")!.textContent=input.labelFor(mission);
    row.querySelector<HTMLElement>(".mission-route-times")!.textContent=input.ticksPerSecond===undefined
      ? `${storyTime(mission.startsAtMinute)} → ${storyTime(mission.endsAtMinute)} · ${progress} %`
      : `Odjezd před ${realSecondsCs(input.simMinute-mission.startsAtMinute,input.ticksPerSecond)} · ETA ${realSecondsCs(mission.endsAtMinute-input.simMinute,input.ticksPerSecond)} · ${progress} %`;
    row.querySelector<HTMLProgressElement>(".mission-route-progress")!.value=progress;
    const tooltip=missionRouteTooltipCs(mission,input.simMinute,input.teamNameFor?.(mission),input.ticksPerSecond);
    row.title=tooltip; row.setAttribute("aria-label",tooltip);
  }
}

export function highlightMapRoute(container:HTMLElement,missionId:string,highlighted:boolean):void {
  container.querySelectorAll<SVGElement>("[data-route-id]").forEach(route=>{
    if (route.dataset.routeId===missionId) route.classList.toggle("highlighted",highlighted);
  });
}

export function stationsSvg(map: RoadMap, stations: Station[],teams:TeamConfig[]=[]): string {
  const baseRadius=mapDisplayDimension(map)/145;
  return stations.map((station) => {
    const node = map.nodes.find((item) => item.id === station.nodeId)!;
    const teamIndex=teams.findIndex(candidate=>candidate.id===station.teamId);
    const team=teams[teamIndex];
    const radius=baseRadius*(teamIndex<0?1:Math.max(.45,1-teamIndex*.11));
    const fill=team?.color??(station.kind === "base" ? "#2563eb" : "#6d733c");
    return `<rect data-map-marker data-station-kind="${station.kind}" class="station" x="${node.x-radius}" y="${node.y-radius}" width="${radius*2}" height="${radius*2}" fill="${fill}"><title>${team?`${team.displayName} — `:""}${station.kind === "base" ? "hlavní základna" : "předsunutá strážní věž"}</title></rect>`;
  }).join("");
}

export function baitsSvg(map:RoadMap,baits:Bait[],teams:TeamConfig[]=[]):string {
  const baseRadius=mapDisplayDimension(map)/145;
  return baits.map(bait=>{
    const node=map.nodes.find(item=>item.id===bait.nodeId); if (!node) return "";
    const teamIndex=teams.findIndex(candidate=>candidate.id===bait.teamId);
    const team=teams[teamIndex];
    const radius=baseRadius*(teamIndex<0?1:Math.max(.45,1-teamIndex*.11));
    const opacity=bait.status==="active"?1:.3;
    return `<path data-map-marker class="bait bait-${bait.status}" opacity="${opacity}" fill="${team?.color??"#d18c18"}" d="M${node.x-radius},${node.y-radius} L${node.x+radius},${node.y-radius} L${node.x},${node.y+radius} Z"><title>${team?`${team.displayName} — `:""}${bait.status==="active"?"aktivní návnada":"spotřebovaná návnada"}</title></path>`;
  }).join("");
}

export function detectionCurveSvg(center:Point,curve:DetectionPoint[],color:string,key:string):string {
  const points=[...curve].sort((a,b)=>a.distanceKm-b.distanceKm);
  const maximum=points.at(-1)?.distanceKm??0; if (maximum<=0||points.length===0) return "";
  const gradientId=`detection-${key.replace(/[^a-z0-9_-]/gi,"-")}`;
  const stops=points.map(point=>`<stop offset="${Math.max(0,Math.min(1,point.distanceKm/maximum))*100}%" stop-color="${color}" stop-opacity="${(Math.max(0,Math.min(1,point.probabilityPerHour))*.38).toFixed(3)}"/>`).join("");
  const boundaries=points.filter(point=>point.distanceKm>0).map(point=>`<circle class="detection-boundary" cx="${center.x}" cy="${center.y}" r="${point.distanceKm}" fill="none" stroke="${color}" stroke-opacity="${(.18+Math.max(0,Math.min(1,point.probabilityPerHour))*.62).toFixed(3)}"><title>${point.distanceKm} km — ${Math.round(point.probabilityPerHour*100)} % za hodinu</title></circle>`).join("");
  return `<defs><radialGradient id="${gradientId}" gradientUnits="userSpaceOnUse" cx="${center.x}" cy="${center.y}" r="${maximum}">${stops}</radialGradient></defs><circle class="detection-range" cx="${center.x}" cy="${center.y}" r="${maximum}" fill="url(#${gradientId})"/>${boundaries}`;
}

export function printDetectionLegendSvg(map:RoadMap,curves:Record<SourceType,DetectionPoint[]>):string {
  const sources:Array<{type:Exclude<SourceType,"scoutTravel">;label:string;color:string;dash:string}>=[
    {type:"outpost",label:"Strážní věž",color:"#596b35",dash:""},
    {type:"base",label:"Hlavní základna",color:"#2563eb",dash:"4 2"},
    {type:"scout",label:"Průzkumník",color:"#d18c18",dash:"2 2"},
    {type:"patrol",label:"Patrola",color:"#8c2f26",dash:"1 2"},
  ];
  const ranges=sources.map(source=>({
    ...source,
    radius:Math.max(0,...curves[source.type].map(point=>point.distanceKm)),
  })).filter(source=>source.radius>0).sort((left,right)=>right.radius-left.radius);
  if (ranges.length===0) return "";
  const {minX,minY,maxX,maxY}=mapGridLayout(map);
  const width=maxX-minX; const height=maxY-minY; const dimension=Math.max(width,height);
  const maximum=ranges[0]!.radius;
  const padding=Math.max(dimension/100,.5);
  const fontSize=Math.max(dimension/105,.75);
  const headingSize=fontSize*1.12;
  const lineHeight=fontSize*1.28;
  const textHeight=headingSize+lineHeight*(ranges.length+.35);
  const legendWidth=Math.min(width-padding*2,Math.max(maximum*2,dimension*.34));
  const circleCenterX=minX+padding+maximum;
  const circleCenterY=maxY-padding-maximum;
  const left=Math.max(minX+padding,circleCenterX-maximum-padding);
  const top=Math.max(minY+padding,circleCenterY-maximum-textHeight-padding);
  const right=Math.min(maxX-padding,Math.max(left+legendWidth,circleCenterX+maximum+padding));
  const bottom=Math.min(maxY-padding,circleCenterY+maximum+padding);
  const textX=left+padding;
  const textTop=top+padding+headingSize;
  const circles=ranges.map(source=>`<circle class="print-detection-circle print-detection-${source.type}" cx="${circleCenterX}" cy="${circleCenterY}" r="${source.radius}" fill="none" stroke="${source.color}"${source.dash?` stroke-dasharray="${source.dash}"`:""}><title>${source.label}: dosah ${source.radius} km</title></circle>`).join("");
  const labels=ranges.map((source,index)=>`<text class="print-detection-label" x="${textX}" y="${textTop+lineHeight*(index+1)}" font-size="${fontSize}" fill="${source.color}">${source.label}: ${source.radius} km</text>`).join("");
  return `<g class="print-detection-legend" data-print-detection-legend aria-label="Orientační dosah pozorování banditů">
    <rect class="print-detection-legend-background" x="${left}" y="${top}" width="${Math.max(0,right-left)}" height="${Math.max(0,bottom-top)}" rx="${padding}"/>
    ${circles}
    <text class="print-detection-heading" x="${textX}" y="${textTop}" font-size="${headingSize}">Dosah pozorování — měřítko mapy</text>
    ${labels}
  </g>`;
}

export function adminOverlaySvg(state: AdminLiveState,ticksPerSecond=1): string {
  const map=state.map;
  const size=mapDisplayDimension(map)/145;
  const camp = map.nodes.find((node) => node.id === state.campNodeId)!;
  const campMark = `<path data-map-marker class="camp" d="M${camp.x-size},${camp.y+size} L${camp.x},${camp.y-size*1.3} L${camp.x+size},${camp.y+size} Z"><title>Tábor banditů</title></path>`;
  const bandits = state.bandits.map((journey) => {
    const point=journey.currentPoint; if (!point) return "";
    const teamIndex=Math.max(0,state.teams.findIndex(team=>team.id===journey.teamId));
    const team=state.teams[teamIndex]; const radius=size*Math.max(.33,.78-teamIndex*.09);
    const progress=Math.round(Math.max(0,Math.min(1,(state.simMinute-journey.startsAtMinute)/(journey.endsAtMinute-journey.startsAtMinute||1)))*100);
    const timing=journey.startsAtMinute>state.simMinute
      ? `Odjezd: za ${realSecondsCs(journey.startsAtMinute-state.simMinute,ticksPerSecond)}`
      : `Odjezd: před ${realSecondsCs(state.simMinute-journey.startsAtMinute,ticksPerSecond)} · Návrat: za ${realSecondsCs(journey.endsAtMinute-state.simMinute,ticksPerSecond)} · Průběh: ${progress} %`;
    return `<circle data-map-marker class="bandit" style="fill:${team?.color??"#191919"}" cx="${point.x}" cy="${point.y}" r="${radius}"><title>${team?.displayName??journey.teamId}: ${journey.banditId}${journey.baitId?" — cesta k návnadě":""} · ${timing}</title></circle>`;
  }).join("");
  const units = state.missions.filter((mission) => mission.status === "active").map((mission) => {
    const point = pointAlong(map, mission.segments, state.simMinute);
    const unit = state.units.find((candidate) => candidate.id === mission.unitId);
    const teamIndex=state.teams.findIndex(candidate=>candidate.id===mission.teamId);
    const team = state.teams[teamIndex];
    if (!point || !unit || !team) return "";
    const radius=size*.9*Math.max(.45,1-teamIndex*.11);
    const progress=Math.round(missionProgress(mission,state.simMinute)*100);
    const title=`${team.displayName}: ${unitTypeCs(unit.type)} — ${missionTypeCs(mission.type)} · Odjezd: před ${realSecondsCs(state.simMinute-mission.startsAtMinute,ticksPerSecond)} · ETA: za ${realSecondsCs(mission.endsAtMinute-state.simMinute,ticksPerSecond)} · Průběh: ${progress} %`;
    return `<circle data-map-marker data-mission-unit="${mission.id}" class="unit unit-${unit.type}" cx="${point.x}" cy="${point.y}" r="${radius}" fill="${team.color}"><title>${title}</title></circle>`;
  }).join("");
  return campMark+bandits+units;
}

export function mapAttributionHtml(map: RoadMap): string {
  return map.source ? `<a href="${map.source.licenseUrl}" target="_blank" rel="noreferrer">${map.source.attribution}</a> — ODbL` : "";
}

export function enableMapNavigation(container: HTMLElement): void {
  const svg=container.querySelector<SVGSVGElement>("svg.map");
  if (!svg || svg.dataset.navigationEnabled) return;
  svg.dataset.navigationEnabled="true";
  type ScreenPoint = {x:number;y:number};
  const pointers=new Map<number,ScreenPoint>();
  const initialViewWidth=svg.viewBox.baseVal.width;
  const currentView=()=>{
    const view=svg.viewBox.baseVal;
    return {x:view.x,y:view.y,width:view.width,height:view.height};
  };
  const setView=(x:number,y:number,width:number,height:number)=>{
    svg.setAttribute("viewBox",`${x} ${y} ${width} ${height}`);
    svg.style.setProperty("--map-marker-scale",String(Math.max(1,width/(initialViewWidth*1.15))));
  };
  svg.addEventListener("wheel",event=>{
    event.preventDefault();
    const rect=svg.getBoundingClientRect();
    const view=currentView();
    const factor=event.deltaY<0?0.82:1.22;
    const px=(event.clientX-rect.left)/rect.width;
    const py=(event.clientY-rect.top)/rect.height;
    const width=view.width*factor;
    const height=view.height*factor;
    setView(view.x+(view.width-width)*px,view.y+(view.height-height)*py,width,height);
  },{passive:false});
  let dragged=false;
  svg.addEventListener("pointerdown",event=>{
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if (pointers.size===1) dragged=false;
    if (pointers.size>1) dragged=true;
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove",event=>{
    const previous=pointers.get(event.pointerId);
    if (!previous || !svg.hasPointerCapture(event.pointerId)) return;
    const rect=svg.getBoundingClientRect();
    const view=currentView();
    const next={x:event.clientX,y:event.clientY};
    if (pointers.size===1) {
      const dx=(next.x-previous.x)/rect.width*view.width;
      const dy=(next.y-previous.y)/rect.height*view.height;
      if (Math.abs(dx)+Math.abs(dy)>view.width/1000) dragged=true;
      setView(view.x-dx,view.y-dy,view.width,view.height);
    } else {
      const before=[...pointers.values()].slice(0,2) as [ScreenPoint,ScreenPoint];
      pointers.set(event.pointerId,next);
      const after=[...pointers.values()].slice(0,2) as [ScreenPoint,ScreenPoint];
      const oldDistance=Math.hypot(before[1].x-before[0].x,before[1].y-before[0].y);
      const newDistance=Math.hypot(after[1].x-after[0].x,after[1].y-after[0].y);
      if (oldDistance>0&&newDistance>0) {
        const oldCenter={x:(before[0].x+before[1].x)/2,y:(before[0].y+before[1].y)/2};
        const newCenter={x:(after[0].x+after[1].x)/2,y:(after[0].y+after[1].y)/2};
        const factor=Math.max(.5,Math.min(2,oldDistance/newDistance));
        const oldPx=(oldCenter.x-rect.left)/rect.width;
        const oldPy=(oldCenter.y-rect.top)/rect.height;
        const newPx=(newCenter.x-rect.left)/rect.width;
        const newPy=(newCenter.y-rect.top)/rect.height;
        const width=view.width*factor;
        const height=view.height*factor;
        const anchorX=view.x+view.width*oldPx;
        const anchorY=view.y+view.height*oldPy;
        setView(anchorX-width*newPx,anchorY-height*newPy,width,height);
      }
    }
    pointers.set(event.pointerId,next);
  });
  const finishPointer=(event:PointerEvent)=>{
    if (dragged) { container.dataset.suppressMapClick="true"; setTimeout(()=>delete container.dataset.suppressMapClick,0); }
    pointers.delete(event.pointerId);
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
  };
  svg.addEventListener("pointerup",finishPointer);
  svg.addEventListener("pointercancel",finishPointer);
}

export type OrganizerContext = { teamId: string };
export type AdminBanditView=Pick<BanditJourney,"teamId"|"banditId"|"index"|"destinationNodeId"|"startsAtMinute"|"endsAtMinute"|"baitId">&{currentPoint?:Point};
export type AdminLiveState=Pick<MatchState,"id"|"phase"|"simMinute"|"config"|"teams"|"campNodeId"|"resourceStorageByTeam"|"stations"|"baits"|"units"|"missions">&{map:RoadMap;bandits:AdminBanditView[]};
export type AdminPayload = { state:AdminLiveState;ticksPerSecond:number;standings:Array<{rank:number;teamId:string;encounteredAtMinute:number}> };
export type AdminWirePayload = Omit<AdminPayload,"state">&{mapId:string;state:Omit<AdminLiveState,"map">};
export type AdminTickPayload={simMinute:number;ticksPerSecond:number;bandits:Array<{teamId:string;banditId:string;currentPoint?:Point}>};
export type TeamPayload = { state: TeamView };
export type TeamWirePayload = {mapId:string;state:Omit<TeamView,"map">};
