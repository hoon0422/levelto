import { polylineMidpoint } from "./geo";
import { PRESETS, type MobilityPresetConfig } from "./presets";
import { routeWalk } from "./route-walk";
import type {
  MobilityPresetId,
  RouteComparison,
  RouteComparisonDeltas,
  RouteComparisonReason,
  RouteComparisonReasonCode,
  ShortestSegmentHighlight,
  TileSource,
  WalkRouteComparisonRequest,
  WalkRouteResult,
  WalkRouteSegment,
  WalkRouteWithComparisonResult,
} from "./types";

function hasSameSegmentOrder(a: WalkRouteSegment[], b: WalkRouteSegment[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((seg, idx) => seg.edgeId === b[idx]?.edgeId);
}

function collectStreetNames(segments: WalkRouteSegment[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];

  for (const seg of segments) {
    const trimmed = seg.streetName.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(trimmed);
  }

  return names.length > 0 ? names : ["unnamed segment"];
}

function formatStreetNames(names: string[]): string {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]}, and ${names.length - 2} more`;
}

function formatDistanceDelta(distanceM: number): string {
  const abs = Math.abs(distanceM);
  if (abs >= 1000) {
    return `${(abs / 1000).toFixed(1)} km`;
  }
  return `${Math.round(abs)} m`;
}

function formatDurationDelta(durationSec: number): string {
  const abs = Math.abs(durationSec);
  if (abs >= 60) {
    return `${Math.round(abs / 60)} min`;
  }
  return `${Math.max(1, Math.round(abs))} s`;
}

function buildComparableHeadline(
  deltas: RouteComparisonDeltas,
  avoidedReasons: RouteComparisonReason[],
): string {
  const distText =
    Math.round(deltas.distanceM) > 0
      ? `${formatDistanceDelta(deltas.distanceM)} longer`
      : Math.round(deltas.distanceM) < 0
        ? `${formatDistanceDelta(deltas.distanceM)} shorter`
        : "the same distance";

  let timeText: string;
  if (deltas.durationSec < -0.5) {
    timeText = `${formatDurationDelta(deltas.durationSec)} faster`;
  } else if (deltas.durationSec > 0.5) {
    timeText = `${formatDurationDelta(deltas.durationSec)} slower`;
  } else {
    timeText = "about the same travel time";
  }

  if (avoidedReasons.some((r) => r.code === "OVER_GRADE_LIMIT")) {
    return `Recommended Route is ${distText} and ${timeText} than the Shortest Route to stay within the Grade Limit.`;
  }

  return `Recommended Route is ${distText} and ${timeText} than the Shortest Route.`;
}

function buildOverGradeLimitReason(
  overGradeSegments: WalkRouteSegment[],
  presetConfig: MobilityPresetConfig,
): RouteComparisonReason {
  let steepest = overGradeSegments[0];
  let peakGradePct = Math.abs(steepest.gradePct);
  let affectedDistanceM = 0;

  for (const seg of overGradeSegments) {
    affectedDistanceM += seg.lengthM;
    const absGrade = Math.abs(seg.gradePct);
    if (absGrade > peakGradePct) {
      peakGradePct = absGrade;
      steepest = seg;
    }
  }

  const streetNames = collectStreetNames(overGradeSegments);
  const segLabel = overGradeSegments.length === 1 ? "segment" : "segments";

  return {
    code: "OVER_GRADE_LIMIT",
    severity: "critical",
    segmentCount: overGradeSegments.length,
    peakGradePct,
    affectedDistanceM,
    streetNames,
    location: polylineMidpoint(steepest.points),
    summary: `Shortest Route exceeds the ${presetConfig.gradeLimitPct}% ${presetConfig.id} Grade Limit on ${formatStreetNames(streetNames)} (up to ${peakGradePct.toFixed(1)}% Grade across ${overGradeSegments.length} ${segLabel}).`,
  };
}

/**
 * Compare an already-computed Recommended Route and Shortest Route under a Mobility Preset.
 */
export function compareWalkRoutes(
  recommended: WalkRouteResult,
  shortest: WalkRouteResult,
  preset: MobilityPresetId,
): RouteComparison | null {
  if (recommended.status !== "OK" || shortest.status !== "OK") {
    return null;
  }

  const presetConfig = PRESETS[preset];
  const isSameRoute = hasSameSegmentOrder(recommended.segments, shortest.segments);

  if (isSameRoute) {
    return {
      status: "comparable",
      isSameRoute: true,
      deltas: {
        distanceM: 0,
        durationSec: 0,
        maxAbsGradePct: 0,
        totalClimbM: 0,
        totalDescentM: 0,
      },
      headline: `Shortest Route is already accessible for the ${presetConfig.id} Mobility Preset (${presetConfig.gradeLimitPct}% Grade Limit).`,
      avoidedReasons: [],
      shortestHighlights: [],
    };
  }

  const deltas: RouteComparisonDeltas = {
    distanceM: recommended.summary.distanceM - shortest.summary.distanceM,
    durationSec: recommended.summary.durationSec - shortest.summary.durationSec,
    maxAbsGradePct: recommended.summary.maxAbsGradePct - shortest.summary.maxAbsGradePct,
    totalClimbM: recommended.summary.totalClimbM - shortest.summary.totalClimbM,
    totalDescentM: recommended.summary.totalDescentM - shortest.summary.totalDescentM,
  };

  const recommendedEdgeIds = new Set(recommended.segments.map((s) => s.edgeId));
  const divergedShortest = shortest.segments.filter((s) => !recommendedEdgeIds.has(s.edgeId));

  const overGradeSegments: WalkRouteSegment[] = [];
  const shortestHighlights: ShortestSegmentHighlight[] = [];

  for (const seg of divergedShortest) {
    const issueCodes: RouteComparisonReasonCode[] = [];
    if (Math.abs(seg.gradePct) > presetConfig.gradeLimitPct) {
      issueCodes.push("OVER_GRADE_LIMIT");
      overGradeSegments.push(seg);
    }

    if (issueCodes.length > 0) {
      shortestHighlights.push({
        edgeId: seg.edgeId,
        streetName: seg.streetName,
        points: seg.points,
        midpoint: polylineMidpoint(seg.points),
        gradePct: seg.gradePct,
        lengthM: seg.lengthM,
        issueCodes,
      });
    }
  }

  const avoidedReasons: RouteComparisonReason[] = [];
  if (overGradeSegments.length > 0) {
    avoidedReasons.push(buildOverGradeLimitReason(overGradeSegments, presetConfig));
  }

  return {
    status: "comparable",
    isSameRoute: false,
    deltas,
    headline: buildComparableHeadline(deltas, avoidedReasons),
    avoidedReasons,
    shortestHighlights,
  };
}

/**
 * Compute Recommended Route and Shortest Route in parallel over a shared TileSource and compare them.
 */
export async function routeWalkWithComparison(
  source: TileSource,
  req: WalkRouteComparisonRequest,
): Promise<WalkRouteWithComparisonResult> {
  const [recommended, shortest] = await Promise.all([
    routeWalk(source, { ...req, mode: "recommended" }),
    routeWalk(source, { ...req, mode: "shortest" }),
  ]);

  return {
    recommended,
    shortest,
    comparison: compareWalkRoutes(recommended, shortest, req.preset),
  };
}
