import { computePolylineCumulativeLengths } from "./geo";
import type { DirectedEdge } from "./graph";
import type { ElevationPoint, GraphNode, LatLng } from "./types";

/**
 * Build a vertex-by-vertex elevation profile with linear `z` interpolation and no duplicate boundary points.
 */
export function buildElevationProfile(
  path: DirectedEdge[],
  nodes: Map<string, GraphNode>,
  startNodeId: string,
  fallbackPoint: LatLng,
): ElevationPoint[] {
  if (path.length === 0) {
    const startNode = nodes.get(startNodeId);
    return [
      {
        distM: 0,
        elevM: startNode?.z ?? 0,
        gradePct: 0,
        lat: startNode?.lat ?? fallbackPoint.lat,
        lng: startNode?.lng ?? fallbackPoint.lng,
      },
    ];
  }

  const profile: ElevationPoint[] = [];
  let cumRouteDistM = 0;

  for (let segIdx = 0; segIdx < path.length; segIdx++) {
    const edge = path[segIdx];
    const pts = edge.points;
    const zStart = nodes.get(edge.from)?.z ?? 0;
    const zEnd = nodes.get(edge.to)?.z ?? zStart;

    const cumGeom = computePolylineCumulativeLengths(pts);
    const totalGeom = cumGeom[cumGeom.length - 1] ?? 0;
    const firstVertexIdx = segIdx === 0 ? 0 : 1;

    for (let vIdx = firstVertexIdx; vIdx < pts.length; vIdx++) {
      const ratio =
        totalGeom > 0 ? cumGeom[vIdx] / totalGeom : pts.length > 1 ? vIdx / (pts.length - 1) : 0;
      profile.push({
        distM: cumRouteDistM + ratio * edge.len,
        elevM: zStart + ratio * (zEnd - zStart),
        gradePct: edge.gradePct,
        lat: pts[vIdx][0],
        lng: pts[vIdx][1],
      });
    }

    cumRouteDistM += edge.len;
  }

  return profile;
}
