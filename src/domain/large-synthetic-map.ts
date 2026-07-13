import type { RoadEdge, RoadMap, RoadNode } from "./types.js";

const sideNodes = 21;
const spacingKm = 10;
const center = Math.floor(sideNodes / 2);

function id(column: number, row: number): string {
  return `G${column}-${row}`;
}

const nodes: RoadNode[] = [];
for (let row = 0; row < sideNodes; row += 1) {
  for (let column = 0; column < sideNodes; column += 1) {
    nodes.push({
      id: id(column, row),
      x: (column - center) * spacingKm,
      y: (row - center) * spacingKm,
    });
  }
}

const edges: RoadEdge[] = [];
for (let row = 0; row < sideNodes; row += 1) {
  for (let column = 0; column < sideNodes; column += 1) {
    if (column + 1 < sideNodes) edges.push({ a: id(column, row), b: id(column + 1, row), distanceKm: spacingKm });
    if (row + 1 < sideNodes) edges.push({ a: id(column, row), b: id(column, row + 1), distanceKm: spacingKm });

    // Sparse diagonal corridors make routes less uniform without compromising
    // the predictable connected grid used for stress testing.
    if (column + 1 < sideNodes && row + 1 < sideNodes && (column + row) % 4 === 0) {
      edges.push({ a: id(column, row), b: id(column + 1, row + 1), distanceKm: Math.SQRT2 * spacingKm });
    }
    if (column > 0 && row + 1 < sideNodes && (column * 3 + row) % 7 === 0) {
      edges.push({ a: id(column, row), b: id(column - 1, row + 1), distanceKm: Math.SQRT2 * spacingKm });
    }
  }
}

export const largeSyntheticMap: RoadMap = {
  id: "synthetic-large-grid-v1",
  name: "Velká zkušební krajina (200 × 200 km)",
  nodes,
  edges,
  defaultBaseNodeId: id(center, center),
  gridCellKm: 10,
};

export const largeSyntheticCampNodeId = id(16, 15);
