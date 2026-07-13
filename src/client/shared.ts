import type { MatchState, RoadMap, Station, TeamView, TrajectorySegment } from "../domain/types.js";

export function storyTime(totalMinutes: number): string {
  const day = Math.floor(totalMinutes / 1_440) + 1;
  const minuteOfDay = ((totalMinutes % 1_440) + 1_440) % 1_440;
  return `${day}. den, ${Math.floor(minuteOfDay / 60).toString().padStart(2, "0")}:${Math.floor(minuteOfDay % 60).toString().padStart(2, "0")}`;
}

export const phaseCs = (phase: string) => ({draft:"příprava",running:"hra běží",paused:"pozastaveno",ended:"ukončeno",revealed:"výsledky odhaleny"}[phase] ?? phase);
export const unitTypeCs = (type: string) => ({scout:"průzkumník",patrol:"patrola",builder:"stavební četa"}[type] ?? type);
export const unitStatusCs = (status: string) => ({available:"volná",mission:"na výpravě",recruiting:"ve výcviku"}[status] ?? status);
export const missionTypeCs = (type: string) => ({scout:"průzkum",patrol:"patrola",construction:"stavba",transfer:"přesun"}[type] ?? type);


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
  const from = map.nodes.find((node) => node.id === selected.fromNodeId)!;
  const to = map.nodes.find((node) => node.id === selected.toNodeId)!;
  const duration = selected.endMinute - selected.startMinute;
  const progress = !segment || duration <= 0 ? (minute < selected.startMinute ? 0 : 1) : Math.max(0, Math.min(1, (minute - selected.startMinute) / duration));
  return { x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress };
}

export function mapSvg(input: {
  map: RoadMap; stations: Station[]; routes?: string[][]; selectedNode?: string; adminState?: MatchState;
}): string {
  const { map } = input;
  const margin = 8;
  const minX = Math.min(...map.nodes.map((node) => node.x)) - margin;
  const minY = Math.min(...map.nodes.map((node) => node.y)) - margin;
  const width = Math.max(...map.nodes.map((node) => node.x)) - minX + margin;
  const height = Math.max(...map.nodes.map((node) => node.y)) - minY + margin;
  const edges = map.edges.map((edge) => {
    const a = map.nodes.find((node) => node.id === edge.a)!; const b = map.nodes.find((node) => node.id === edge.b)!;
    return `<line class="road" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
  }).join("");
  const routes = (input.routes ?? []).map((route) => `<polyline class="route" points="${route.map((id) => { const node = map.nodes.find((item) => item.id === id)!; return `${node.x},${node.y}`; }).join(" ")}"/>`).join("");
  const nodes = map.nodes.map((node) => `<circle data-node="${node.id}" class="node ${node.id === input.selectedNode ? "selected" : ""}" cx="${node.x}" cy="${node.y}" r="2.6"><title>${node.id}</title></circle>`).join("");
  const stations = input.stations.map((station) => { const node = map.nodes.find((item) => item.id === station.nodeId)!; return `<rect class="station" x="${node.x - 2.7}" y="${node.y - 2.7}" width="5.4" height="5.4" fill="${station.kind === "base" ? "#2563eb" : "#6d733c"}"><title>${station.kind === "base" ? "Hlavní základna" : "Předsunutá hláska"}</title></rect>`; }).join("");
  let admin = "";
  if (input.adminState) {
    const camp = map.nodes.find((node) => node.id === input.adminState!.campNodeId)!;
    const campMark = `<path class="camp" d="M${camp.x-3},${camp.y+3} L${camp.x},${camp.y-4} L${camp.x+3},${camp.y+3} Z"><title>Tábor banditů</title></path>`;
    const bandits = input.adminState.bandits.map((journey) => { const point = pointAlong(map, journey.segments, input.adminState!.simMinute); return point ? `<circle class="bandit" cx="${point.x}" cy="${point.y}" r="2"><title>${journey.banditId}</title></circle>` : ""; }).join("");
    const units = input.adminState.missions.filter((mission) => mission.status === "active").map((mission) => {
      const point = pointAlong(map, mission.segments, input.adminState!.simMinute);
      const unit = input.adminState!.units.find((candidate) => candidate.id === mission.unitId);
      const team = input.adminState!.teams.find((candidate) => candidate.id === mission.teamId);
      if (!point || !unit || !team) return "";
      return `<circle data-mission-unit="${mission.id}" class="unit unit-${unit.type}" cx="${point.x}" cy="${point.y}" r="3.2" fill="${team.color}"><title>${team.displayName}: ${unitTypeCs(unit.type)} — ${missionTypeCs(mission.type)}</title></circle>`;
    }).join("");
    admin = campMark + bandits + units;
  }
  return `<svg class="map" viewBox="${minX} ${minY} ${width} ${height}" role="img" aria-label="Mapa cest">${edges}${routes}${nodes}${stations}${admin}</svg>`;
}

export type OrganizerContext = { teamId: string };
export type AdminPayload = { state: MatchState; ticksPerSecond: number; standings: Array<{ rank: number; teamId: string; encounteredAtMinute: number }> };
export type TeamPayload = { state: TeamView };
