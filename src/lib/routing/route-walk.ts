import { buildElevationProfile } from "./elevation";
import { haversineM } from "./geo";
import {
  applySnapSplits,
  ensureNodeEdgeTilesLoaded,
  findNearestCoverageDistanceM,
  findNearestEdgeSnap,
  preloadWorkingGraph,
  type DirectedEdge,
  type WorkingGraph,
} from "./graph";
import { MinHeap } from "./heap";
import {
  classifySlopeTier,
  computeRecommendedEdgeCost,
  getSpeedMs,
  PRESETS,
  resolveGradeLimitPct,
} from "./presets";
import { runsAlongWorkZone } from "./road-work";
import { optionEdgeCost, overallLimitPct } from "./route-options";
import { buildRouteSteps } from "./steps";
import type {
  LatLng,
  TileSource,
  WalkRouteRequest,
  WalkRouteResult,
  WalkRouteSegment,
} from "./types";
import { buildRouteWarnings } from "./warnings";

const DEFAULT_SNAP_RADIUS_M = 100;
const DETOUR_ELLIPSE_CAP_M = 2000;
/** Walking along a reported work zone costs this much more: avoided when there is another way. */
const ROAD_WORK_PENALTY = 8;

interface AStarEntry {
  nodeId: string;
  f: number;
  g: number;
}

interface MinimaxEntry {
  nodeId: string;
  bottleneck: number;
  distM: number;
}

interface SearchContext {
  graph: WorkingGraph;
  source: TileSource;
  origin: LatLng;
  destination: LatLng;
  startNodeId: string;
  goalNodeId: string;
  maxEllipseDistM: number;
}

function reconstructPath(
  cameFrom: Map<string, DirectedEdge>,
  startNodeId: string,
  goalNodeId: string,
): DirectedEdge[] {
  const path: DirectedEdge[] = [];
  let cursor = goalNodeId;
  while (cursor !== startNodeId) {
    const edge = cameFrom.get(cursor);
    if (!edge) break;
    path.push(edge);
    cursor = edge.from;
  }
  path.reverse();
  return path;
}

async function expandNodeWithinCap(
  ctx: SearchContext,
  nodeId: string,
): Promise<DirectedEdge[] | null> {
  const node = ctx.graph.nodes.get(nodeId);
  if (
    node &&
    nodeId !== ctx.startNodeId &&
    haversineM(ctx.origin, node) + haversineM(node, ctx.destination) > ctx.maxEllipseDistM
  ) {
    return null;
  }
  await ensureNodeEdgeTilesLoaded(ctx.graph, ctx.source, nodeId);
  return ctx.graph.adj.get(nodeId) ?? [];
}

async function findPathWithAStar(
  ctx: SearchContext,
  getEdgeCost: (edge: DirectedEdge) => number | null,
  heuristicSpeedMs: number,
): Promise<DirectedEdge[] | null> {
  if (ctx.startNodeId === ctx.goalNodeId) {
    return [];
  }

  const goalNode = ctx.graph.nodes.get(ctx.goalNodeId);
  if (!goalNode) {
    return null;
  }
  const goalLatLng = { lat: goalNode.lat, lng: goalNode.lng };

  const gScore = new Map<string, number>([[ctx.startNodeId, 0]]);
  const cameFrom = new Map<string, DirectedEdge>();
  const heap = new MinHeap<AStarEntry>((a, b) => a.f - b.f);

  const startNode = ctx.graph.nodes.get(ctx.startNodeId);
  const startH = startNode
    ? haversineM({ lat: startNode.lat, lng: startNode.lng }, goalLatLng) / heuristicSpeedMs
    : 0;
  heap.push({ nodeId: ctx.startNodeId, f: startH, g: 0 });

  while (heap.size > 0) {
    const current = heap.pop()!;
    const bestG = gScore.get(current.nodeId);
    if (bestG === undefined || current.g > bestG) continue;

    if (current.nodeId === ctx.goalNodeId) {
      return reconstructPath(cameFrom, ctx.startNodeId, ctx.goalNodeId);
    }

    const edges = await expandNodeWithinCap(ctx, current.nodeId);
    if (!edges) continue;

    for (const edge of edges) {
      const edgeCost = getEdgeCost(edge);
      if (edgeCost === null) continue;
      const tentativeG = current.g + edgeCost;
      const prevG = gScore.get(edge.to);
      if (prevG === undefined || tentativeG < prevG) {
        gScore.set(edge.to, tentativeG);
        cameFrom.set(edge.to, edge);
        const nextNode = ctx.graph.nodes.get(edge.to);
        const h = nextNode
          ? haversineM({ lat: nextNode.lat, lng: nextNode.lng }, goalLatLng) / heuristicSpeedMs
          : 0;
        heap.push({ nodeId: edge.to, f: tentativeG + h, g: tentativeG });
      }
    }
  }

  return null;
}

function compareMinimax(
  a: { bottleneck: number; distM: number },
  b: { bottleneck: number; distM: number },
): number {
  return a.bottleneck !== b.bottleneck ? a.bottleneck - b.bottleneck : a.distM - b.distM;
}

async function findMinimaxDiagnostic(
  ctx: SearchContext,
  gradeLimitPct: number,
): Promise<{ minRequiredGradePct: number; blockingWarnings: string[] } | null> {
  if (ctx.startNodeId === ctx.goalNodeId) {
    return null;
  }

  const bestState = new Map<string, { bottleneck: number; distM: number }>([
    [ctx.startNodeId, { bottleneck: 0, distM: 0 }],
  ]);
  const cameFrom = new Map<string, DirectedEdge>();
  const heap = new MinHeap<MinimaxEntry>(compareMinimax);
  heap.push({ nodeId: ctx.startNodeId, bottleneck: 0, distM: 0 });

  while (heap.size > 0) {
    const current = heap.pop()!;
    const recorded = bestState.get(current.nodeId);
    if (!recorded || compareMinimax(current, recorded) > 0) continue;

    if (current.nodeId === ctx.goalNodeId) {
      const path = reconstructPath(cameFrom, ctx.startNodeId, ctx.goalNodeId);
      const blockingWarnings: string[] = [];
      for (const edge of path) {
        const absGrade = Math.abs(edge.gradePct);
        if (absGrade > gradeLimitPct) {
          const street = edge.name || "unnamed segment";
          blockingWarnings.push(
            `Grade ${absGrade.toFixed(1)}% on ${street} exceeds grade limit (${gradeLimitPct}%)`,
          );
        }
      }
      return {
        minRequiredGradePct: current.bottleneck,
        blockingWarnings,
      };
    }

    const edges = await expandNodeWithinCap(ctx, current.nodeId);
    if (!edges) continue;

    for (const edge of edges) {
      const next = {
        bottleneck: Math.max(current.bottleneck, Math.abs(edge.gradePct)),
        distM: current.distM + edge.len,
      };
      const prev = bestState.get(edge.to);
      if (!prev || compareMinimax(next, prev) < 0) {
        bestState.set(edge.to, next);
        cameFrom.set(edge.to, edge);
        heap.push({ nodeId: edge.to, ...next });
      }
    }
  }

  return null;
}

function buildRouteSegments(
  path: DirectedEdge[],
  gradeLimitPct: number,
  alongWork: (edge: DirectedEdge) => boolean,
): WalkRouteSegment[] {
  return path.map((edge) => ({
    edgeId: edge.edgeId,
    streetName: edge.name,
    points: edge.points,
    lengthM: edge.len,
    gradePct: edge.gradePct,
    maxGradePct: edge.maxG,
    slopeTier: classifySlopeTier(edge.gradePct, gradeLimitPct),
    sidewalk: edge.sw,
    flags: {
      stairsSuspected: edge.stairs,
      apsSignal: edge.aps,
      unpavedPossible: edge.trail,
      laneway: edge.laneway,
      ...(alongWork(edge) && { roadWork: true }),
    },
  }));
}

/**
 * Compute an accessible walking route over cached static Pedestrian Network tiles.
 */
export async function routeWalk(
  source: TileSource,
  req: WalkRouteRequest,
): Promise<WalkRouteResult> {
  const snapRadiusM = req.snapRadiusM ?? DEFAULT_SNAP_RADIUS_M;
  const graph = await preloadWorkingGraph(source, req.origin, req.destination);

  const originSnap = findNearestEdgeSnap(graph, req.origin);
  const destSnap = findNearestEdgeSnap(graph, req.destination);
  if (!originSnap || !destSnap) {
    const originDist = findNearestCoverageDistanceM(graph, req.origin);
    const destDist = findNearestCoverageDistanceM(graph, req.destination);
    return {
      status: "OUT_OF_COVERAGE",
      nearestNodeDistM:
        originDist !== null && destDist !== null
          ? Math.max(originDist, destDist)
          : (originDist ?? destDist),
    };
  }

  if (originSnap.distanceM > snapRadiusM || destSnap.distanceM > snapRadiusM) {
    return {
      status: "OUT_OF_COVERAGE",
      nearestNodeDistM: Math.max(originSnap.distanceM, destSnap.distanceM),
    };
  }

  const mode = req.mode ?? "recommended";
  const preset = PRESETS[req.preset];
  const opts = mode === "recommended" ? req.options : undefined;
  const gradeLimitPct = opts ? overallLimitPct(opts) : resolveGradeLimitPct(req.gradeLimitPct);
  const { startNodeId, goalNodeId } = applySnapSplits(graph, originSnap, destSnap);
  const ctx: SearchContext = {
    graph,
    source,
    origin: req.origin,
    destination: req.destination,
    startNodeId,
    goalNodeId,
    maxEllipseDistM: haversineM(req.origin, req.destination) + DETOUR_ELLIPSE_CAP_M,
  };

  const zones = req.options?.avoidRoadWork ? req.workZones : undefined;
  const seen = new Map<string, boolean>();
  const alongWork = (edge: DirectedEdge) => {
    if (!zones) return false;
    let hit = seen.get(edge.edgeId);
    if (hit === undefined) seen.set(edge.edgeId, (hit = runsAlongWorkZone(edge.points, zones)));
    return hit;
  };
  const optionCost = (edge: DirectedEdge) => {
    const cost = optionEdgeCost(edge, preset, opts!);
    return cost !== null && alongWork(edge) ? cost * ROAD_WORK_PENALTY : cost;
  };

  const path = await findPathWithAStar(
    ctx,
    mode === "shortest"
      ? (edge) => edge.len
      : opts
        ? optionCost
        : (edge) => computeRecommendedEdgeCost(edge, preset, gradeLimitPct),
    mode === "shortest" || opts?.prefer === "shortest" ? 1 : preset.vmaxMs,
  );
  if (!path) {
    if (mode === "recommended") {
      const diagnostic = await findMinimaxDiagnostic(ctx, gradeLimitPct);
      if (diagnostic) {
        return {
          status: "UNROUTABLE_UNDER_PRESET",
          reason: "SLOPE_LIMIT_EXCEEDED",
          diagnostic,
        };
      }
    }
    return { status: "DISCONNECTED" };
  }

  const segments = buildRouteSegments(path, gradeLimitPct, alongWork);
  let distanceM = 0;
  let durationSec = 0;
  let maxAbsGradePct = 0;
  let totalClimbM = 0;
  let totalDescentM = 0;
  let apsCrossingCount = 0;
  let prevEdgeId: string | null = null;

  for (const edge of path) {
    distanceM += edge.len;
    durationSec += edge.len / getSpeedMs(preset.id, edge.gradePct);
    maxAbsGradePct = Math.max(maxAbsGradePct, Math.abs(edge.gradePct));
    // Net rise and fall per edge, as the elevation chart draws it. The tiles' climbM/descentM add up
    // every 5 m DEM sample step, so DEM noise shows up as metres of climb on a flat route.
    const dz = (edge.gradePct / 100) * edge.len;
    totalClimbM += Math.max(0, dz);
    totalDescentM += Math.max(0, -dz);
    if (edge.sw === "crosswalk" && edge.aps && edge.edgeId !== prevEdgeId) {
      apsCrossingCount += 1;
    }
    prevEdgeId = edge.edgeId;
  }

  return {
    status: "OK",
    ...(req.options?.avoidRoadWork && { roadWork: zones ? "checked" : "unavailable" }),
    summary: {
      distanceM,
      durationSec,
      maxAbsGradePct,
      totalClimbM,
      totalDescentM,
      snapOriginM: originSnap.distanceM,
      snapDestM: destSnap.distanceM,
      apsCrossingCount,
    },
    segments,
    elevationProfile: buildElevationProfile(path, graph.nodes, startNodeId, originSnap.point),
    steps: buildRouteSteps(path, preset.id, originSnap.point, destSnap.point),
    warnings: buildRouteWarnings({ path, mode, gradeLimitPct, originSnap, destSnap }),
  };
}
