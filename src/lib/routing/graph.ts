import { haversineM, projectPointOntoPolyline, slicePolyline } from "./geo";
import type {
  GraphEdge,
  GraphNode,
  GraphTile,
  LatLng,
  SidewalkType,
  TileIndex,
  TileSource,
} from "./types";

const PRELOAD_MARGIN_M = 500;
const EARTH_DEG_LAT_M = 111_195;
const MAX_GRID_ENUMERATION_CELLS = 10_000;

export interface DirectedEdge {
  edgeId: string;
  from: string;
  to: string;
  len: number;
  name: string;
  sw: SidewalkType;
  gradePct: number;
  maxG: number;
  climbM: number;
  descentM: number;
  stairs: boolean;
  aps: boolean;
  trail: boolean;
  laneway: boolean;
  points: [number, number][];
}

export interface SnapCandidate {
  edge: GraphEdge;
  point: LatLng;
  distanceM: number;
  fraction: number;
}

export interface WorkingGraph {
  nodes: Map<string, GraphNode>;
  edges: Map<string, GraphEdge>;
  adj: Map<string, DirectedEdge[]>;
  loadedTileIds: Set<string>;
}

/**
 * Enumerate indexed tile IDs intersecting the origin-destination bounding box padded by 500 m.
 */
export function getPreloadTileIds(index: TileIndex, origin: LatLng, destination: LatLng): string[] {
  const latPad = PRELOAD_MARGIN_M / EARTH_DEG_LAT_M;
  const midLatRad = (((origin.lat + destination.lat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(Math.abs(Math.cos(midLatRad)), 1e-6);
  const lngPad = latPad / cosLat;

  const minLat = Math.min(origin.lat, destination.lat) - latPad;
  const maxLat = Math.max(origin.lat, destination.lat) + latPad;
  const minLng = Math.min(origin.lng, destination.lng) - lngPad;
  const maxLng = Math.max(origin.lng, destination.lng) + lngPad;

  const { origin: gridOrigin, tileSizeDeg, tiles } = index;
  const minRow = Math.floor((minLat - gridOrigin.lat) / tileSizeDeg.lat);
  const maxRow = Math.floor((maxLat - gridOrigin.lat) / tileSizeDeg.lat);
  const minCol = Math.floor((minLng - gridOrigin.lng) / tileSizeDeg.lng);
  const maxCol = Math.floor((maxLng - gridOrigin.lng) / tileSizeDeg.lng);

  const cellCount = (maxRow - minRow + 1) * (maxCol - minCol + 1);
  if (cellCount > MAX_GRID_ENUMERATION_CELLS) {
    const matched: string[] = [];
    for (const id of Object.keys(tiles)) {
      const m = /^r(-?\d+)_c(-?\d+)$/.exec(id);
      if (!m) continue;
      const r = Number(m[1]);
      const c = Number(m[2]);
      if (r >= minRow && r <= maxRow && c >= minCol && c <= maxCol) {
        matched.push(id);
      }
    }
    return matched;
  }

  const ids: string[] = [];
  for (let r = minRow; r <= maxRow; r++) {
    for (let c = minCol; c <= maxCol; c++) {
      const id = `r${r}_c${c}`;
      if (Object.prototype.hasOwnProperty.call(tiles, id)) {
        ids.push(id);
      }
    }
  }
  return ids;
}

function addBidirectionalEdge(graph: WorkingGraph, edge: GraphEdge): void {
  const forwardPts: [number, number][] = edge.pts.map(([lat, lng]) => [lat, lng]);
  const reversePts: [number, number][] = [...forwardPts].reverse();

  const fwd: DirectedEdge = {
    edgeId: edge.id,
    from: edge.u,
    to: edge.v,
    len: edge.len,
    name: edge.name,
    sw: edge.sw,
    gradePct: edge.gFwd,
    maxG: edge.maxG,
    climbM: edge.climbFwd,
    descentM: edge.climbRev,
    stairs: edge.stairs,
    aps: edge.aps,
    trail: edge.trail,
    laneway: edge.laneway,
    points: forwardPts,
  };

  const rev: DirectedEdge = {
    edgeId: edge.id,
    from: edge.v,
    to: edge.u,
    len: edge.len,
    name: edge.name,
    sw: edge.sw,
    gradePct: edge.gFwd === 0 ? 0 : -edge.gFwd,
    maxG: edge.maxG,
    climbM: edge.climbRev,
    descentM: edge.climbFwd,
    stairs: edge.stairs,
    aps: edge.aps,
    trail: edge.trail,
    laneway: edge.laneway,
    points: reversePts,
  };

  let fwdList = graph.adj.get(edge.u);
  if (!fwdList) {
    fwdList = [];
    graph.adj.set(edge.u, fwdList);
  }
  fwdList.push(fwd);

  let revList = graph.adj.get(edge.v);
  if (!revList) {
    revList = [];
    graph.adj.set(edge.v, revList);
  }
  revList.push(rev);
}

export function createWorkingGraph(): WorkingGraph {
  return {
    nodes: new Map<string, GraphNode>(),
    edges: new Map<string, GraphEdge>(),
    adj: new Map<string, DirectedEdge[]>(),
    loadedTileIds: new Set<string>(),
  };
}

export function mergeTileIntoGraph(graph: WorkingGraph, tile: GraphTile): void {
  graph.loadedTileIds.add(tile.tileId);
  for (const [nodeId, node] of Object.entries(tile.nodes)) {
    const existing = graph.nodes.get(nodeId);
    if (!existing) {
      graph.nodes.set(nodeId, node);
    } else if (node.edgeTiles && node.edgeTiles.length > 0) {
      const merged = new Set([...(existing.edgeTiles ?? []), ...node.edgeTiles]);
      if (!existing.edgeTiles || merged.size > existing.edgeTiles.length) {
        graph.nodes.set(nodeId, { ...existing, edgeTiles: [...merged] });
      }
    }
  }
  for (const edge of tile.edges) {
    if (!graph.edges.has(edge.id)) {
      graph.edges.set(edge.id, edge);
      addBidirectionalEdge(graph, edge);
    }
  }
}

async function loadAndMergeTiles(
  graph: WorkingGraph,
  source: TileSource,
  tileIds: string[],
): Promise<void> {
  if (tileIds.length === 0) return;
  const loadedTiles = await Promise.all(tileIds.map((id) => source.getTile(id)));
  for (let i = 0; i < tileIds.length; i++) {
    const tile = loadedTiles[i];
    if (tile) {
      mergeTileIntoGraph(graph, tile);
    } else {
      graph.loadedTileIds.add(tileIds[i]);
    }
  }
}

export async function preloadWorkingGraph(
  source: TileSource,
  origin: LatLng,
  destination: LatLng,
): Promise<WorkingGraph> {
  const graph = createWorkingGraph();
  const tileIds = getPreloadTileIds(source.index, origin, destination);
  await loadAndMergeTiles(graph, source, tileIds);
  return graph;
}

/**
 * Lazily fetch and merge any unloaded Tiles referenced in `node.edgeTiles` (ADR-0002).
 */
export async function ensureNodeEdgeTilesLoaded(
  graph: WorkingGraph,
  source: TileSource,
  nodeId: string,
): Promise<void> {
  const node = graph.nodes.get(nodeId);
  const edgeTiles = node?.edgeTiles;
  if (!edgeTiles || edgeTiles.length === 0) {
    return;
  }

  const missing = edgeTiles.filter((id) => !graph.loadedTileIds.has(id));
  await loadAndMergeTiles(graph, source, missing);
}

export function findNearestEdgeSnap(graph: WorkingGraph, point: LatLng): SnapCandidate | null {
  let best: SnapCandidate | null = null;
  for (const edge of graph.edges.values()) {
    const proj = projectPointOntoPolyline(point, edge.pts);
    if (!best || proj.distanceM < best.distanceM) {
      best = {
        edge,
        point: proj.point,
        distanceM: proj.distanceM,
        fraction: proj.fraction,
      };
    }
  }
  return best;
}

export function findNearestCoverageDistanceM(graph: WorkingGraph, point: LatLng): number | null {
  const snap = findNearestEdgeSnap(graph, point);
  if (snap) {
    return snap.distanceM;
  }
  let best = Infinity;
  for (const node of graph.nodes.values()) {
    const d = haversineM(point, { lat: node.lat, lng: node.lng });
    if (d < best) {
      best = d;
    }
  }
  return Number.isFinite(best) ? best : null;
}

const SNAP_ENDPOINT_EPS = 1e-6;

function removeEdgeFromAdjacency(graph: WorkingGraph, edge: GraphEdge): void {
  const uList = graph.adj.get(edge.u);
  if (uList) {
    graph.adj.set(
      edge.u,
      uList.filter((de) => de.edgeId !== edge.id),
    );
  }
  const vList = graph.adj.get(edge.v);
  if (vList) {
    graph.adj.set(
      edge.v,
      vList.filter((de) => de.edgeId !== edge.id),
    );
  }
}

interface SplitPoint {
  nodeId: string;
  fraction: number;
}

function resolveSnapNode(
  graph: WorkingGraph,
  snap: SnapCandidate,
  virtualNodeId: string,
  splitsByEdge: Map<string, SplitPoint[]>,
): string {
  if (snap.fraction <= SNAP_ENDPOINT_EPS) {
    return snap.edge.u;
  }
  if (snap.fraction >= 1 - SNAP_ENDPOINT_EPS) {
    return snap.edge.v;
  }

  const list = splitsByEdge.get(snap.edge.id) ?? [];
  const existingSame = list.find((s) => Math.abs(s.fraction - snap.fraction) <= SNAP_ENDPOINT_EPS);
  if (existingSame) {
    return existingSame.nodeId;
  }

  const uNode = graph.nodes.get(snap.edge.u);
  const vNode = graph.nodes.get(snap.edge.v);
  const zU = uNode?.z ?? 0;
  const zV = vNode?.z ?? 0;

  graph.nodes.set(virtualNodeId, {
    lat: snap.point.lat,
    lng: snap.point.lng,
    z: zU + snap.fraction * (zV - zU),
  });

  list.push({ nodeId: virtualNodeId, fraction: snap.fraction });
  splitsByEdge.set(snap.edge.id, list);
  return virtualNodeId;
}

/**
 * Temporarily split snapped edges inside the working graph (without mutating cached tiles)
 * and return the resolved start and goal node IDs.
 */
export function applySnapSplits(
  graph: WorkingGraph,
  originSnap: SnapCandidate,
  destSnap: SnapCandidate,
): { startNodeId: string; goalNodeId: string } {
  const splitsByEdge = new Map<string, SplitPoint[]>();

  const startNodeId = resolveSnapNode(graph, originSnap, "__snap_origin", splitsByEdge);
  const goalNodeId = resolveSnapNode(graph, destSnap, "__snap_dest", splitsByEdge);

  for (const [edgeId, splits] of splitsByEdge.entries()) {
    const edge = graph.edges.get(edgeId);
    if (!edge) continue;

    removeEdgeFromAdjacency(graph, edge);
    splits.sort((a, b) => a.fraction - b.fraction);

    const stops: SplitPoint[] = [
      { nodeId: edge.u, fraction: 0 },
      ...splits,
      { nodeId: edge.v, fraction: 1 },
    ];

    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      const dt = b.fraction - a.fraction;
      if (dt <= 0) continue;

      const piece: GraphEdge = {
        ...edge,
        u: a.nodeId,
        v: b.nodeId,
        len: edge.len * dt,
        climbFwd: edge.climbFwd * dt,
        climbRev: edge.climbRev * dt,
        pts: slicePolyline(edge.pts, a.fraction, b.fraction),
      };
      addBidirectionalEdge(graph, piece);
    }
  }

  return { startNodeId, goalNodeId };
}
