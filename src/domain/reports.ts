import type { BufferedObservation, MatchState, Report, RoadNode } from "./types.js";

function storyTime(totalMinutes: number): string {
  const day = Math.floor(totalMinutes / 1_440) + 1;
  const minuteOfDay = ((totalMinutes % 1_440) + 1_440) % 1_440;
  const hour = Math.floor(minuteOfDay / 60);
  const minute = Math.floor(minuteOfDay % 60);
  return `${day}. den, ${hour.toString().padStart(2, "0")}:${minute.toString().padStart(2, "0")}`;
}

function gridReference(state: MatchState, node: RoadNode): string {
  const xs = state.map.nodes.map((candidate) => candidate.x);
  const ys = state.map.nodes.map((candidate) => candidate.y);
  const column = Math.max(0, Math.floor((node.x - Math.min(...xs)) / state.map.gridCellKm));
  const row = Math.max(0, Math.floor((node.y - Math.min(...ys)) / state.map.gridCellKm)) + 1;
  return `${columnName(column)}${row}`;
}

function columnName(index: number): string {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function nodeDescription(state: MatchState, nodeId: string): string {
  const node = state.map.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) return "na neznámém úseku cesty";
  const degree = state.map.edges.filter((edge) => edge.a === nodeId || edge.b === nodeId).length;
  const junction = degree >= 4 ? "u křižovatky čtyř cest" : degree === 3 ? "u rozcestí tří cest" : degree === 2 ? "na průjezdné cestě" : "u konce cesty";
  return `v čtverci ${gridReference(state, node)}, přibližně ${junction}`;
}

function observationLine(state: MatchState, observation: BufferedObservation): string {
  const where = nodeDescription(state, observation.nodeId);
  if (observation.kind === "camp") {
    return `${storyTime(observation.observedAtMinute)} — nalezeno hledané ležení ${where}.`;
  }
  return `${storyTime(observation.observedAtMinute)} — spatřen osamělý cestující ${where}, směřoval ${observation.direction}.`;
}

export function mobileDebrief(
  state: MatchState,
  id: string,
  teamId: string,
  sourceLabel: string,
  observations: BufferedObservation[],
): Report {
  const body = observations.length === 0
    ? `${sourceLabel} se vrátila. Během výpravy nebylo nic podezřelého zaznamenáno.`
    : `${sourceLabel} se vrátila a podává hlášení:\n\n${observations.map((item) => observationLine(state, item)).join("\n")}`;
  return {
    id,
    teamId,
    createdAtMinute: state.simMinute,
    titleCs: `Hlášení po návratu: ${sourceLabel}`,
    bodyCs: body,
    status: "new",
    structured: { kind: "mission-debrief", observations: structuredClone(observations) },
  };
}

export function immediateObservationReport(
  state: MatchState,
  id: string,
  teamId: string,
  sourceLabel: string,
  observation: BufferedObservation,
): Report {
  return {
    id,
    teamId,
    createdAtMinute: state.simMinute,
    titleCs: observation.kind === "camp" ? "Nalezeno hledané ležení" : `Okamžité hlášení: ${sourceLabel}`,
    bodyCs: observationLine(state, observation),
    status: "new",
    structured: { kind: "immediate-observation", observation: structuredClone(observation) },
  };
}

export { storyTime };
