import type { Bait, DetectionPoint, MatchState, Mission, Point, RoadMap, Station, TeamConfig, TeamView, TrajectorySegment } from "../domain/types.js";
import { edgeGeometry, pointAlongEdge } from "../domain/graph.js";

export function storyTime(totalMinutes: number): string {
  const day = Math.floor(totalMinutes / 1_440) + 1;
  const minuteOfDay = ((totalMinutes % 1_440) + 1_440) % 1_440;
  return `${day}. den, ${Math.floor(minuteOfDay / 60).toString().padStart(2, "0")}:${Math.floor(minuteOfDay % 60).toString().padStart(2, "0")}`;
}

export const phaseCs = (phase: string) => ({draft:"příprava",running:"hra běží",paused:"pozastaveno",ended:"ukončeno",revealed:"výsledky odhaleny"}[phase] ?? phase);
export const unitTypeCs = (type: string) => ({scout:"průzkumník",patrol:"patrola",builder:"stavební četa"}[type] ?? type);
export const unitStatusCs = (status: string) => ({available:"volná",mission:"na výpravě",recruiting:"ve výcviku"}[status] ?? status);
export const missionTypeCs = (type: string) => ({scout:"průzkum",patrol:"patrola",construction:"stavba",bait:"návnada",transfer:"přesun"}[type] ?? type);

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
  map:RoadMap;stations:Station[];teams?:TeamConfig[];baits?:Bait[];routes?:Array<string[]|MapRoute>;selectedNode?:string;adminState?:MatchState;
}): string {
  const { map } = input;
  const visualPoints = map.features?.flatMap((feature) => feature.points) ?? [];
  const allPoints = [...map.nodes, ...visualPoints];
  const rawWidth = Math.max(...allPoints.map((point) => point.x)) - Math.min(...allPoints.map((point) => point.x));
  const rawHeight = Math.max(...allPoints.map((point) => point.y)) - Math.min(...allPoints.map((point) => point.y));
  const margin = map.source ? Math.max(0.1, Math.max(rawWidth, rawHeight) * 0.03) : 8;
  const minX = Math.min(...allPoints.map((point) => point.x)) - margin;
  const minY = Math.min(...allPoints.map((point) => point.y)) - margin;
  const maxX = Math.max(...allPoints.map((point) => point.x)) + margin;
  const maxY = Math.max(...allPoints.map((point) => point.y)) + margin;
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
  return `<svg class="map" data-map-id="${map.id}" viewBox="${minX} ${minY} ${width} ${height}" role="img" aria-label="Mapa cest">
    <g data-map-layer="cartography">${cartography}</g>
    <g data-map-layer="grid">${gridSvg(map,minX,minY,maxX,maxY)}</g>
    <g data-map-layer="detection"></g>
    <g data-map-layer="routes">${routesSvg(map,input.routes ?? [])}</g>
    <g data-map-layer="nodes">${nodes}</g>
    <g data-map-layer="stations">${stationsSvg(map,input.stations,input.teams??input.adminState?.teams)}</g>
    <g data-map-layer="baits">${baitsSvg(map,input.baits??input.adminState?.baits??[],input.teams??input.adminState?.teams)}</g>
    <g data-map-layer="admin">${input.adminState ? adminOverlaySvg(input.adminState) : ""}</g>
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

function gridSvg(map: RoadMap, minX: number, minY: number, maxX: number, maxY: number): string {
  const cell = map.gridCellKm;
  const startX = Math.floor(minX/cell)*cell;
  const startY = Math.floor(minY/cell)*cell;
  const lines: string[] = [];
  for (let x=startX,column=0; x<=maxX; x+=cell,column+=1) {
    lines.push(`<line class="map-grid" x1="${x}" y1="${minY}" x2="${x}" y2="${maxY}"/><text class="map-grid-label" style="font-size:${Math.max(0.12,cell*0.18)}px" x="${x+cell*0.08}" y="${minY+cell*0.25}">${String.fromCharCode(65+(column%26))}</text>`);
  }
  for (let y=startY,row=1; y<=maxY; y+=cell,row+=1) {
    lines.push(`<line class="map-grid" x1="${minX}" y1="${y}" x2="${maxX}" y2="${y}"/><text class="map-grid-label" style="font-size:${Math.max(0.12,cell*0.18)}px" x="${minX+cell*0.08}" y="${y+cell*0.25}">${row}</text>`);
  }
  return lines.join("");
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
  if (mission.destinationStationId) return mission.destinationStationId;
  const stationary=mission.segments.find(segment=>segment.mode==="site"||segment.mode==="build");
  if (stationary) return stationary.toNodeId;
  if (mission.routeNodeIds[0]===mission.routeNodeIds.at(-1)&&mission.routeNodeIds.length>2) return `${mission.routeNodeIds.length-2} mezilehlých bodů`;
  return mission.routeNodeIds.at(-1)??"—";
}

export function missionRouteTooltipCs(mission:Mission,simMinute:number,teamName?:string):string {
  const progress=Math.round(missionProgress(mission,simMinute)*100);
  return [
    teamName?`Tým: ${teamName}`:undefined,
    `Jednotka: ${mission.unitId}`,
    `Úkol: ${missionTypeCs(mission.type)}`,
    `Výchozí stanoviště: ${mission.originStationId}`,
    `Cíl / trasa: ${missionTarget(mission)}`,
    `Začátek: ${storyTime(mission.startsAtMinute)}`,
    `Konec: ${storyTime(mission.endsAtMinute)}`,
    `Průběh: ${progress} %`,
    `Cena: ${mission.travelCost} travel_cost`,
  ].filter(Boolean).join("\n");
}

export function syncMissionRouteList(input:{
  container:HTMLElement;
  missions:Mission[];
  simMinute:number;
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
    row.querySelector<HTMLElement>(".mission-route-times")!.textContent=`${storyTime(mission.startsAtMinute)} → ${storyTime(mission.endsAtMinute)} · ${progress} %`;
    row.querySelector<HTMLProgressElement>(".mission-route-progress")!.value=progress;
    const tooltip=missionRouteTooltipCs(mission,input.simMinute,input.teamNameFor?.(mission));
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
    return `<rect data-map-marker data-station-kind="${station.kind}" class="station" x="${node.x-radius}" y="${node.y-radius}" width="${radius*2}" height="${radius*2}" fill="${fill}"><title>${team?`${team.displayName} — `:""}${station.kind === "base" ? "hlavní základna" : "předsunutá hláska"}</title></rect>`;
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

export function adminOverlaySvg(state: MatchState): string {
  const map=state.map;
  const size=mapDisplayDimension(map)/145;
  const camp = map.nodes.find((node) => node.id === state.campNodeId)!;
  const campMark = `<path data-map-marker class="camp" d="M${camp.x-size},${camp.y+size} L${camp.x},${camp.y-size*1.3} L${camp.x+size},${camp.y+size} Z"><title>Tábor banditů</title></path>`;
  const bandits = state.bandits.map((journey) => {
    const point=pointAlong(map,journey.segments,state.simMinute); if (!point) return "";
    const teamIndex=Math.max(0,state.teams.findIndex(team=>team.id===journey.teamId));
    const team=state.teams[teamIndex]; const radius=size*Math.max(.33,.78-teamIndex*.09);
    return `<circle data-map-marker class="bandit" style="fill:${team?.color??"#191919"}" cx="${point.x}" cy="${point.y}" r="${radius}"><title>${team?.displayName??journey.teamId}: ${journey.banditId}${journey.baitId?" — cesta k návnadě":""}</title></circle>`;
  }).join("");
  const units = state.missions.filter((mission) => mission.status === "active").map((mission) => {
    const point = pointAlong(map, mission.segments, state.simMinute);
    const unit = state.units.find((candidate) => candidate.id === mission.unitId);
    const teamIndex=state.teams.findIndex(candidate=>candidate.id===mission.teamId);
    const team = state.teams[teamIndex];
    if (!point || !unit || !team) return "";
    const radius=size*.9*Math.max(.45,1-teamIndex*.11);
    return `<circle data-map-marker data-mission-unit="${mission.id}" class="unit unit-${unit.type}" cx="${point.x}" cy="${point.y}" r="${radius}" fill="${team.color}"><title>${team.displayName}: ${unitTypeCs(unit.type)} — ${missionTypeCs(mission.type)}</title></circle>`;
  }).join("");
  return campMark+bandits+units;
}

export function mapAttributionHtml(map: RoadMap): string {
  return map.source ? `<a href="${map.source.licenseUrl}" target="_blank" rel="noreferrer">${map.source.attribution}</a> — ODbL` : "";
}

export function enableMapNavigation(container: HTMLElement, options: { pinchZoom?: boolean } = {}): void {
  const svg=container.querySelector<SVGSVGElement>("svg.map");
  if (!svg || svg.dataset.navigationEnabled) return;
  svg.dataset.navigationEnabled="true";
  let view=svg.viewBox.baseVal;
  const initialViewWidth=view.width;
  const setView=(x:number,y:number,width:number,height:number)=>{
    svg.setAttribute("viewBox",`${x} ${y} ${width} ${height}`);
    svg.style.setProperty("--map-marker-scale",String(Math.max(1,width/(initialViewWidth*1.15))));
  };
  svg.addEventListener("wheel",event=>{
    event.preventDefault();
    const rect=svg.getBoundingClientRect();
    const factor=event.deltaY<0?0.82:1.22;
    const px=(event.clientX-rect.left)/rect.width;
    const py=(event.clientY-rect.top)/rect.height;
    const width=view.width*factor;
    const height=view.height*factor;
    setView(view.x+(view.width-width)*px,view.y+(view.height-height)*py,width,height);
    view=svg.viewBox.baseVal;
  },{passive:false});
  let lastPoint:{x:number;y:number}|undefined;
  let dragged=false;
  const pointers=new Map<number,{x:number;y:number}>();
  let pinch:{distance:number;worldX:number;worldY:number;width:number;height:number}|undefined;
  const pinchState=()=>{
    const points=[...pointers.values()];
    if (points.length<2) return undefined;
    const [a,b]=points;
    const rect=svg.getBoundingClientRect();
    const centerX=(a!.x+b!.x)/2;
    const centerY=(a!.y+b!.y)/2;
    return {
      distance:Math.hypot(a!.x-b!.x,a!.y-b!.y),
      worldX:view.x+(centerX-rect.left)/rect.width*view.width,
      worldY:view.y+(centerY-rect.top)/rect.height*view.height,
      width:view.width,height:view.height,
    };
  };
  svg.addEventListener("pointerdown",event=>{
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    lastPoint={x:event.clientX,y:event.clientY};dragged=false;svg.setPointerCapture(event.pointerId);
    if (options.pinchZoom&&pointers.size===2) pinch=pinchState();
  });
  svg.addEventListener("pointermove",event=>{
    if (!svg.hasPointerCapture(event.pointerId)) return;
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    const rect=svg.getBoundingClientRect();
    if (options.pinchZoom&&pinch&&pointers.size>=2) {
      const points=[...pointers.values()];
      const [a,b]=points;
      const distance=Math.max(1,Math.hypot(a!.x-b!.x,a!.y-b!.y));
      const scale=pinch.distance/distance;
      const width=pinch.width*scale;
      const height=pinch.height*scale;
      const centerX=(a!.x+b!.x)/2;
      const centerY=(a!.y+b!.y)/2;
      setView(pinch.worldX-(centerX-rect.left)/rect.width*width,pinch.worldY-(centerY-rect.top)/rect.height*height,width,height);
      view=svg.viewBox.baseVal;
      dragged=true;
      return;
    }
    if (!lastPoint) return;
    const dx=(event.clientX-lastPoint.x)/rect.width*view.width;
    const dy=(event.clientY-lastPoint.y)/rect.height*view.height;
    if (Math.abs(dx)+Math.abs(dy)>view.width/1000) dragged=true;
    setView(view.x-dx,view.y-dy,view.width,view.height);
    view=svg.viewBox.baseVal;
    lastPoint={x:event.clientX,y:event.clientY};
  });
  svg.addEventListener("pointerup",event=>{
    if (dragged) { container.dataset.suppressMapClick="true"; setTimeout(()=>delete container.dataset.suppressMapClick,0); }
    pointers.delete(event.pointerId);
    pinch=undefined;
    lastPoint=[...pointers.values()].at(-1);
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
  });
  svg.addEventListener("pointercancel",event=>{
    pointers.delete(event.pointerId);
    pinch=undefined;
    lastPoint=[...pointers.values()].at(-1);
  });
}

export type OrganizerContext = { teamId: string };
export type AdminPayload = { state: MatchState; ticksPerSecond: number; standings: Array<{ rank: number; teamId: string; encounteredAtMinute: number }> };
export type TeamPayload = { state: TeamView };
