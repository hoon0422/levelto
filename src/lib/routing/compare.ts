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
  UnroutableReferenceComparison,
  WalkRouteComparisonRequest,
  WalkRouteResult,
  WalkRouteSegment,
  WalkRouteWithComparisonResult,
} from "./types";

const DOWNHILL_WARN_THRESHOLD_PCT = -5;
const DOWNHILL_CRITICAL_LIMIT_RATIO = 0.8;

const SEVERITY_RANK = {
  critical: 0,
  warn: 1,
  info: 2,
} as const;

const REASON_PRIORITY: Record<RouteComparisonReasonCode, number> = {
  OVER_GRADE_LIMIT: 1,
  STAIR_SUSPECTED: 2,
  STEEP_DOWNHILL: 3,
  NO_SIDEWALK: 4,
};

function classifyDownhillSeverity(
  gradePct: number,
  presetConfig: MobilityPresetConfig,
): "critical" | "warn" | null {
  if (gradePct >= 0) return null;
  if (Math.abs(gradePct) > DOWNHILL_CRITICAL_LIMIT_RATIO * presetConfig.gradeLimitPct) {
    return "critical";
  }
  if (gradePct < DOWNHILL_WARN_THRESHOLD_PCT) {
    return "warn";
  }
  return null;
}

function isNoSidewalkHazard(seg: WalkRouteSegment): boolean {
  return seg.sidewalk === "none" && !seg.flags.laneway;
}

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

  if (avoidedReasons[0]?.code === "OVER_GRADE_LIMIT") {
    return `Recommended Route is ${distText} and ${timeText} than the Shortest Route to stay within the Grade Limit.`;
  }

  if (avoidedReasons[0]?.code === "STAIR_SUSPECTED") {
    return `Recommended Route is ${distText} and ${timeText} than the Shortest Route to avoid suspected Stairs.`;
  }

  if (avoidedReasons[0]?.code === "STEEP_DOWNHILL") {
    return `Recommended Route is ${distText} and ${timeText} than the Shortest Route to avoid a steep downhill.`;
  }

  if (avoidedReasons[0]?.code === "NO_SIDEWALK") {
    return `Recommended Route is ${distText} and ${timeText} than the Shortest Route to avoid segments without a sidewalk.`;
  }

  return `Recommended Route is ${distText} and ${timeText} than the Shortest Route.`;
}

function buildStairSuspectedReason(
  stairSegments: WalkRouteSegment[],
  count: number,
  isAdditional = true,
): RouteComparisonReason {
  const streetNames = collectStreetNames(stairSegments);
  const segLabel = count === 1 ? "segment" : "segments";
  const qualifier = isAdditional ? "additional " : "";

  return {
    code: "STAIR_SUSPECTED",
    severity: "critical",
    segmentCount: count,
    streetNames,
    location: polylineMidpoint(stairSegments[0].points),
    summary: `Shortest Route crosses ${count} ${qualifier}suspected, unverified Stairs ${segLabel} on ${formatStreetNames(streetNames)}.`,
  };
}

function buildSteepDownhillReason(
  divergedDownhills: WalkRouteSegment[],
  severity: "critical" | "warn",
): RouteComparisonReason {
  let sharpest = divergedDownhills[0];
  let peakGradePct = Math.abs(sharpest.gradePct);

  for (const seg of divergedDownhills) {
    const absGrade = Math.abs(seg.gradePct);
    if (absGrade > peakGradePct) {
      peakGradePct = absGrade;
      sharpest = seg;
    }
  }

  const streetNames = collectStreetNames(divergedDownhills);
  const segLabel = divergedDownhills.length === 1 ? "segment" : "segments";
  const hazardDesc =
    severity === "critical" ? "a steep downhill braking hazard" : "a downhill braking hazard";

  return {
    code: "STEEP_DOWNHILL",
    severity,
    segmentCount: divergedDownhills.length,
    peakGradePct,
    streetNames,
    location: polylineMidpoint(sharpest.points),
    summary: `Shortest Route includes ${hazardDesc} on ${formatStreetNames(streetNames)} (down to -${peakGradePct.toFixed(1)}% Grade across ${divergedDownhills.length} ${segLabel}).`,
  };
}

function buildNoSidewalkReason(divergedNoSw: WalkRouteSegment[]): RouteComparisonReason {
  let longest = divergedNoSw[0];
  let affectedDistanceM = 0;

  for (const seg of divergedNoSw) {
    affectedDistanceM += seg.lengthM;
    if (seg.lengthM > longest.lengthM) {
      longest = seg;
    }
  }

  const streetNames = collectStreetNames(divergedNoSw);
  const segLabel = divergedNoSw.length === 1 ? "segment" : "segments";

  return {
    code: "NO_SIDEWALK",
    severity: "warn",
    segmentCount: divergedNoSw.length,
    affectedDistanceM,
    streetNames,
    location: polylineMidpoint(longest.points),
    summary: `Shortest Route lacks a sidewalk along ${formatStreetNames(streetNames)} (${Math.round(affectedDistanceM)} m across ${divergedNoSw.length} ${segLabel}).`,
  };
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

interface SegmentHazardCollection {
  overGradeSegments: WalkRouteSegment[];
  stairsSegments: WalkRouteSegment[];
  downhillSegments: WalkRouteSegment[];
  noSidewalkSegments: WalkRouteSegment[];
  shortestHighlights: ShortestSegmentHighlight[];
}

function collectSegmentHazards(
  segments: WalkRouteSegment[],
  presetConfig: MobilityPresetConfig,
): SegmentHazardCollection {
  const overGradeSegments: WalkRouteSegment[] = [];
  const stairsSegments: WalkRouteSegment[] = [];
  const downhillSegments: WalkRouteSegment[] = [];
  const noSidewalkSegments: WalkRouteSegment[] = [];
  const shortestHighlights: ShortestSegmentHighlight[] = [];

  for (const seg of segments) {
    const issueCodes: RouteComparisonReasonCode[] = [];
    if (Math.abs(seg.gradePct) > presetConfig.gradeLimitPct) {
      issueCodes.push("OVER_GRADE_LIMIT");
      overGradeSegments.push(seg);
    }
    if (seg.flags.stairsSuspected) {
      issueCodes.push("STAIR_SUSPECTED");
      stairsSegments.push(seg);
    }
    if (classifyDownhillSeverity(seg.gradePct, presetConfig) !== null) {
      issueCodes.push("STEEP_DOWNHILL");
      downhillSegments.push(seg);
    }
    if (isNoSidewalkHazard(seg)) {
      issueCodes.push("NO_SIDEWALK");
      noSidewalkSegments.push(seg);
    }

    if (issueCodes.length > 0) {
      issueCodes.sort((a, b) => REASON_PRIORITY[a] - REASON_PRIORITY[b]);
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

  return {
    overGradeSegments,
    stairsSegments,
    downhillSegments,
    noSidewalkSegments,
    shortestHighlights,
  };
}

function sortReasons(reasons: RouteComparisonReason[]): RouteComparisonReason[] {
  return reasons.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      REASON_PRIORITY[a.code] - REASON_PRIORITY[b.code],
  );
}

function buildUnroutableHeadline(
  presetConfig: MobilityPresetConfig,
  minRequiredGradePct: number,
): string {
  return `No Recommended Route is available within the ${presetConfig.id} Mobility Preset Grade Limit (${presetConfig.gradeLimitPct}%; Minimum Required Grade is ${minRequiredGradePct.toFixed(1)}%); Shortest Route is shown for reference only.`;
}

function buildUnroutableReferenceComparison(
  recommended: Extract<WalkRouteResult, { status: "UNROUTABLE_UNDER_PRESET" }>,
  shortest: Extract<WalkRouteResult, { status: "OK" }>,
  preset: MobilityPresetId,
): UnroutableReferenceComparison {
  const presetConfig = PRESETS[preset];
  const {
    overGradeSegments,
    stairsSegments,
    downhillSegments,
    noSidewalkSegments,
    shortestHighlights,
  } = collectSegmentHazards(shortest.segments, presetConfig);

  const shortestIssues: RouteComparisonReason[] = [];
  if (overGradeSegments.length > 0) {
    shortestIssues.push(buildOverGradeLimitReason(overGradeSegments, presetConfig));
  }
  if (stairsSegments.length > 0) {
    shortestIssues.push(buildStairSuspectedReason(stairsSegments, stairsSegments.length, false));
  }
  if (downhillSegments.length > 0) {
    const severity = downhillSegments.some(
      (s) => classifyDownhillSeverity(s.gradePct, presetConfig) === "critical",
    )
      ? "critical"
      : "warn";
    shortestIssues.push(buildSteepDownhillReason(downhillSegments, severity));
  }
  if (noSidewalkSegments.length > 0) {
    shortestIssues.push(buildNoSidewalkReason(noSidewalkSegments));
  }

  sortReasons(shortestIssues);

  return {
    status: "unroutable_reference",
    presetGradeLimitPct: presetConfig.gradeLimitPct,
    minRequiredGradePct: recommended.diagnostic.minRequiredGradePct,
    blockingWarnings: [...recommended.diagnostic.blockingWarnings],
    headline: buildUnroutableHeadline(presetConfig, recommended.diagnostic.minRequiredGradePct),
    shortestIssues,
    shortestHighlights,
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
  if (shortest.status !== "OK") {
    return null;
  }

  if (recommended.status === "UNROUTABLE_UNDER_PRESET") {
    return buildUnroutableReferenceComparison(recommended, shortest, preset);
  }

  if (recommended.status !== "OK") {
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

  const {
    overGradeSegments,
    stairsSegments: divergedStairs,
    downhillSegments: divergedDownhills,
    noSidewalkSegments: divergedNoSw,
    shortestHighlights,
  } = collectSegmentHazards(divergedShortest, presetConfig);

  const shortestStairsCount = shortest.segments.filter((s) => s.flags.stairsSuspected).length;
  const recStairsCount = recommended.segments.filter((s) => s.flags.stairsSuspected).length;

  const shortDownhills = shortest.segments.filter(
    (s) => classifyDownhillSeverity(s.gradePct, presetConfig) !== null,
  );
  const recDownhills = recommended.segments.filter(
    (s) => classifyDownhillSeverity(s.gradePct, presetConfig) !== null,
  );
  const shortCritDownCount = shortDownhills.filter(
    (s) => classifyDownhillSeverity(s.gradePct, presetConfig) === "critical",
  ).length;
  const recCritDownCount = recDownhills.filter(
    (s) => classifyDownhillSeverity(s.gradePct, presetConfig) === "critical",
  ).length;
  const shortMaxDownAbs = shortDownhills.reduce((max, s) => Math.max(max, Math.abs(s.gradePct)), 0);
  const recMaxDownAbs = recDownhills.reduce((max, s) => Math.max(max, Math.abs(s.gradePct)), 0);

  const avoidedReasons: RouteComparisonReason[] = [];
  if (overGradeSegments.length > 0) {
    avoidedReasons.push(buildOverGradeLimitReason(overGradeSegments, presetConfig));
  }
  if (shortestStairsCount > recStairsCount && divergedStairs.length > 0) {
    avoidedReasons.push(
      buildStairSuspectedReason(divergedStairs, shortestStairsCount - recStairsCount),
    );
  }
  if (
    divergedDownhills.length > 0 &&
    (shortCritDownCount > recCritDownCount ||
      (shortDownhills.length > recDownhills.length && shortMaxDownAbs >= recMaxDownAbs) ||
      shortMaxDownAbs > recMaxDownAbs + 0.05)
  ) {
    const hasDivCritical = divergedDownhills.some(
      (s) => classifyDownhillSeverity(s.gradePct, presetConfig) === "critical",
    );
    const severity =
      hasDivCritical &&
      (shortCritDownCount > recCritDownCount || shortMaxDownAbs > recMaxDownAbs + 0.05)
        ? "critical"
        : "warn";
    avoidedReasons.push(buildSteepDownhillReason(divergedDownhills, severity));
  }

  const shortNoSw = shortest.segments.filter(isNoSidewalkHazard);
  const recNoSw = recommended.segments.filter(isNoSidewalkHazard);
  const shortNoSwDistM = shortNoSw.reduce((sum, s) => sum + s.lengthM, 0);
  const recNoSwDistM = recNoSw.reduce((sum, s) => sum + s.lengthM, 0);
  if (
    divergedNoSw.length > 0 &&
    (shortNoSw.length > recNoSw.length || shortNoSwDistM > recNoSwDistM + 1)
  ) {
    avoidedReasons.push(buildNoSidewalkReason(divergedNoSw));
  }

  sortReasons(avoidedReasons);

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
