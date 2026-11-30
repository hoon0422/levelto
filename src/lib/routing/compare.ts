import {
  buildComparableHeadline,
  buildSameRouteHeadline,
  buildUnroutableHeadline,
  formatGentlerSlopeSummary,
  formatLanewayAvoidedSummary,
  formatNoSidewalkSummary,
  formatNonApsCrossingSummary,
  formatOverGradeLimitSummary,
  formatSmootherRouteSummary,
  formatStairSuspectedSummary,
  formatSteepDownhillSummary,
  formatUnpavedTrailSummary,
} from "./compare-copy";
import { polylineMidpoint } from "./geo";
import { classifyDownhillSeverity, isNoSidewalkHazard, isNonApsCrosswalk } from "./hazards";
import { resolveGradeLimitPct } from "./presets";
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
  GENTLER_SLOPE: 5,
  UNPAVED_TRAIL: 6,
  NON_APS_CROSSING: 7,
  LANEWAY_AVOIDED: 8,
  SMOOTHER_ROUTE: 9,
};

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

function summarizeDistanceSegments(segments: WalkRouteSegment[]): {
  longest: WalkRouteSegment;
  affectedDistanceM: number;
  streetNames: string[];
} {
  let longest = segments[0];
  let affectedDistanceM = 0;

  for (const seg of segments) {
    affectedDistanceM += seg.lengthM;
    if (seg.lengthM > longest.lengthM) {
      longest = seg;
    }
  }

  return {
    longest,
    affectedDistanceM,
    streetNames: collectStreetNames(segments),
  };
}

function summarizeSteepestSegments(segments: WalkRouteSegment[]): {
  steepest: WalkRouteSegment | undefined;
  maxAbsGradePct: number;
  affectedDistanceM: number;
  streetNames: string[];
} {
  let steepest = segments[0];
  let maxAbsGradePct = steepest ? Math.abs(steepest.gradePct) : 0;
  let affectedDistanceM = 0;

  for (const seg of segments) {
    affectedDistanceM += seg.lengthM;
    const absGrade = Math.abs(seg.gradePct);
    if (absGrade > maxAbsGradePct) {
      maxAbsGradePct = absGrade;
      steepest = seg;
    }
  }

  return {
    steepest,
    maxAbsGradePct,
    affectedDistanceM,
    streetNames: collectStreetNames(segments),
  };
}

function buildShortestHighlights(
  segments: WalkRouteSegment[],
  getIssueCodes: (seg: WalkRouteSegment) => RouteComparisonReasonCode[],
): ShortestSegmentHighlight[] {
  const highlights: ShortestSegmentHighlight[] = [];

  for (const seg of segments) {
    const issueCodes = getIssueCodes(seg);
    if (issueCodes.length > 0) {
      issueCodes.sort((a, b) => REASON_PRIORITY[a] - REASON_PRIORITY[b]);
      highlights.push({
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

  return highlights;
}

function buildUnpavedTrailReason(divergedTrails: WalkRouteSegment[]): RouteComparisonReason {
  const { longest, affectedDistanceM, streetNames } = summarizeDistanceSegments(divergedTrails);

  return {
    code: "UNPAVED_TRAIL",
    severity: "info",
    segmentCount: divergedTrails.length,
    affectedDistanceM,
    streetNames,
    location: polylineMidpoint(longest.points),
    summary: formatUnpavedTrailSummary(divergedTrails.length, streetNames, affectedDistanceM),
  };
}

function buildNonApsCrossingReason(
  divergedNonAps: WalkRouteSegment[],
  netCount: number,
): RouteComparisonReason {
  const streetNames = collectStreetNames(divergedNonAps);

  return {
    code: "NON_APS_CROSSING",
    severity: "info",
    segmentCount: netCount,
    streetNames,
    location: polylineMidpoint(divergedNonAps[0].points),
    summary: formatNonApsCrossingSummary(netCount, streetNames),
  };
}

function buildLanewayAvoidedReason(divergedLaneways: WalkRouteSegment[]): RouteComparisonReason {
  const { longest, affectedDistanceM, streetNames } = summarizeDistanceSegments(divergedLaneways);

  return {
    code: "LANEWAY_AVOIDED",
    severity: "info",
    segmentCount: divergedLaneways.length,
    affectedDistanceM,
    streetNames,
    location: polylineMidpoint(longest.points),
    summary: formatLanewayAvoidedSummary(divergedLaneways.length, streetNames, affectedDistanceM),
  };
}

function buildSmootherRouteReason(
  divergedShortest: WalkRouteSegment[],
  shortestSegments: WalkRouteSegment[],
): RouteComparisonReason {
  const targetSegments = divergedShortest.length > 0 ? divergedShortest : shortestSegments;
  const affectedDistanceM = targetSegments.reduce((sum, s) => sum + s.lengthM, 0);
  const streetNames = collectStreetNames(targetSegments);
  const location = targetSegments[0]
    ? polylineMidpoint(targetSegments[0].points)
    : { lat: 0, lng: 0 };

  return {
    code: "SMOOTHER_ROUTE",
    severity: "info",
    segmentCount: targetSegments.length,
    affectedDistanceM,
    streetNames,
    location,
    summary: formatSmootherRouteSummary(streetNames),
  };
}

function buildGentlerSlopeReason(
  divergedShortest: WalkRouteSegment[],
  shortComparisonGradePct: number,
  recComparisonGradePct: number,
  climbSavedM: number,
  hasGradeDrop: boolean,
): RouteComparisonReason {
  const steeperDiverged = divergedShortest.filter(
    (s) => Math.abs(s.gradePct) > recComparisonGradePct,
  );
  const uphillDiverged = divergedShortest.filter((s) => s.gradePct > 0);
  const targetSegments =
    steeperDiverged.length > 0
      ? steeperDiverged
      : uphillDiverged.length > 0
        ? uphillDiverged
        : divergedShortest;

  const {
    steepest,
    maxAbsGradePct: divergedMaxAbsGradePct,
    streetNames,
  } = summarizeSteepestSegments(targetSegments);
  const maxAbsGradePct =
    targetSegments.length > 0 ? divergedMaxAbsGradePct : shortComparisonGradePct;
  const location = steepest ? polylineMidpoint(steepest.points) : { lat: 0, lng: 0 };

  return {
    code: "GENTLER_SLOPE",
    severity: "info",
    segmentCount: targetSegments.length,
    maxAbsGradePct,
    ...(climbSavedM > 0 ? { climbSavedM } : {}),
    streetNames,
    location,
    summary: formatGentlerSlopeSummary(
      streetNames,
      shortComparisonGradePct,
      recComparisonGradePct,
      climbSavedM,
      hasGradeDrop,
    ),
  };
}

function buildStairSuspectedReason(
  stairSegments: WalkRouteSegment[],
  count: number,
  isAdditional = true,
): RouteComparisonReason {
  const streetNames = collectStreetNames(stairSegments);

  return {
    code: "STAIR_SUSPECTED",
    severity: "critical",
    segmentCount: count,
    streetNames,
    location: polylineMidpoint(stairSegments[0].points),
    summary: formatStairSuspectedSummary(count, streetNames, isAdditional),
  };
}

function buildSteepDownhillReason(
  divergedDownhills: WalkRouteSegment[],
  severity: "critical" | "warn",
): RouteComparisonReason {
  const { steepest, maxAbsGradePct, streetNames } = summarizeSteepestSegments(divergedDownhills);

  return {
    code: "STEEP_DOWNHILL",
    severity,
    segmentCount: divergedDownhills.length,
    maxAbsGradePct,
    streetNames,
    location: steepest ? polylineMidpoint(steepest.points) : { lat: 0, lng: 0 },
    summary: formatSteepDownhillSummary(
      severity,
      streetNames,
      maxAbsGradePct,
      divergedDownhills.length,
    ),
  };
}

function buildNoSidewalkReason(divergedNoSw: WalkRouteSegment[]): RouteComparisonReason {
  const { longest, affectedDistanceM, streetNames } = summarizeDistanceSegments(divergedNoSw);

  return {
    code: "NO_SIDEWALK",
    severity: "warn",
    segmentCount: divergedNoSw.length,
    affectedDistanceM,
    streetNames,
    location: polylineMidpoint(longest.points),
    summary: formatNoSidewalkSummary(streetNames, affectedDistanceM, divergedNoSw.length),
  };
}

function buildOverGradeLimitReason(
  overGradeSegments: WalkRouteSegment[],
  preset: MobilityPresetId,
  gradeLimitPct: number,
): RouteComparisonReason {
  const { steepest, maxAbsGradePct, affectedDistanceM, streetNames } =
    summarizeSteepestSegments(overGradeSegments);

  return {
    code: "OVER_GRADE_LIMIT",
    severity: "critical",
    segmentCount: overGradeSegments.length,
    maxAbsGradePct,
    affectedDistanceM,
    streetNames,
    location: steepest ? polylineMidpoint(steepest.points) : { lat: 0, lng: 0 },
    summary: formatOverGradeLimitSummary(
      preset,
      gradeLimitPct,
      streetNames,
      maxAbsGradePct,
      overGradeSegments.length,
    ),
  };
}

function sortReasons(reasons: RouteComparisonReason[]): RouteComparisonReason[] {
  return reasons.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      REASON_PRIORITY[a.code] - REASON_PRIORITY[b.code],
  );
}

function maxSegmentAbsGrade(segments: WalkRouteSegment[]): number {
  let max = 0;
  for (const seg of segments) {
    const abs = Math.abs(seg.gradePct);
    if (abs > max) max = abs;
  }
  return max;
}

function sumSegmentLength(segments: WalkRouteSegment[]): number {
  let total = 0;
  for (const seg of segments) {
    total += seg.lengthM;
  }
  return total;
}

function buildUnroutableReferenceComparison(
  recommended: Extract<WalkRouteResult, { status: "UNROUTABLE_UNDER_PRESET" }>,
  shortest: Extract<WalkRouteResult, { status: "OK" }>,
  preset: MobilityPresetId,
  gradeLimitPct: number,
): UnroutableReferenceComparison {
  const overGradeSegments: WalkRouteSegment[] = [];
  const stairsSegments: WalkRouteSegment[] = [];
  const downhillSegments: WalkRouteSegment[] = [];
  const noSidewalkSegments: WalkRouteSegment[] = [];

  for (const seg of shortest.segments) {
    if (Math.abs(seg.gradePct) > gradeLimitPct) overGradeSegments.push(seg);
    if (seg.flags.stairsSuspected) stairsSegments.push(seg);
    if (classifyDownhillSeverity(seg.gradePct, gradeLimitPct) !== null) {
      downhillSegments.push(seg);
    }
    if (isNoSidewalkHazard(seg.sidewalk, seg.flags.laneway)) noSidewalkSegments.push(seg);
  }

  const shortestHighlights = buildShortestHighlights(shortest.segments, (seg) => {
    const issueCodes: RouteComparisonReasonCode[] = [];
    if (Math.abs(seg.gradePct) > gradeLimitPct) issueCodes.push("OVER_GRADE_LIMIT");
    if (seg.flags.stairsSuspected) issueCodes.push("STAIR_SUSPECTED");
    if (classifyDownhillSeverity(seg.gradePct, gradeLimitPct) !== null) {
      issueCodes.push("STEEP_DOWNHILL");
    }
    if (isNoSidewalkHazard(seg.sidewalk, seg.flags.laneway)) issueCodes.push("NO_SIDEWALK");
    return issueCodes;
  });

  const shortestIssues: RouteComparisonReason[] = [];
  if (overGradeSegments.length > 0) {
    shortestIssues.push(buildOverGradeLimitReason(overGradeSegments, preset, gradeLimitPct));
  }
  if (stairsSegments.length > 0) {
    shortestIssues.push(buildStairSuspectedReason(stairsSegments, stairsSegments.length, false));
  }
  if (downhillSegments.length > 0) {
    const severity = downhillSegments.some(
      (s) => classifyDownhillSeverity(s.gradePct, gradeLimitPct) === "critical",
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
    presetGradeLimitPct: gradeLimitPct,
    minRequiredGradePct: recommended.diagnostic.minRequiredGradePct,
    blockingWarnings: [...recommended.diagnostic.blockingWarnings],
    headline: buildUnroutableHeadline(
      preset,
      gradeLimitPct,
      recommended.diagnostic.minRequiredGradePct,
    ),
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
  gradeLimitPct?: number,
): RouteComparison | null {
  if (shortest.status !== "OK") {
    return null;
  }

  const effectiveGradeLimitPct = resolveGradeLimitPct(gradeLimitPct);

  if (recommended.status === "UNROUTABLE_UNDER_PRESET") {
    return buildUnroutableReferenceComparison(
      recommended,
      shortest,
      preset,
      effectiveGradeLimitPct,
    );
  }

  if (recommended.status !== "OK") {
    return null;
  }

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
      headline: buildSameRouteHeadline(preset, effectiveGradeLimitPct),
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
  const shortestEdgeIds = new Set(shortest.segments.map((s) => s.edgeId));
  const divergedShortest = shortest.segments.filter((s) => !recommendedEdgeIds.has(s.edgeId));
  const divergedRecommended = recommended.segments.filter((s) => !shortestEdgeIds.has(s.edgeId));

  const overGradeSegments = divergedShortest.filter(
    (s) => Math.abs(s.gradePct) > effectiveGradeLimitPct,
  );
  const divergedStairs = divergedShortest.filter((s) => s.flags.stairsSuspected);
  const divergedDownhills = divergedShortest.filter(
    (s) => classifyDownhillSeverity(s.gradePct, effectiveGradeLimitPct) !== null,
  );
  const divergedNoSw = divergedShortest.filter((s) =>
    isNoSidewalkHazard(s.sidewalk, s.flags.laneway),
  );

  const shortestStairsCount = shortest.segments.filter((s) => s.flags.stairsSuspected).length;
  const recStairsCount = recommended.segments.filter((s) => s.flags.stairsSuspected).length;
  const emitStairs = shortestStairsCount > recStairsCount && divergedStairs.length > 0;

  const divergedCriticalDownhills = divergedDownhills.filter(
    (s) => classifyDownhillSeverity(s.gradePct, effectiveGradeLimitPct) === "critical",
  );
  const divergedWarnDownhills = divergedDownhills.filter(
    (s) => classifyDownhillSeverity(s.gradePct, effectiveGradeLimitPct) === "warn",
  );
  const shortCritDownhills = shortest.segments.filter(
    (s) => classifyDownhillSeverity(s.gradePct, effectiveGradeLimitPct) === "critical",
  );
  const recCritDownhills = recommended.segments.filter(
    (s) => classifyDownhillSeverity(s.gradePct, effectiveGradeLimitPct) === "critical",
  );
  const shortWarnDownhills = shortest.segments.filter(
    (s) => classifyDownhillSeverity(s.gradePct, effectiveGradeLimitPct) === "warn",
  );
  const recWarnDownhills = recommended.segments.filter(
    (s) => classifyDownhillSeverity(s.gradePct, effectiveGradeLimitPct) === "warn",
  );
  const shortMaxCritAbs = maxSegmentAbsGrade(shortCritDownhills);
  const recMaxCritAbs = maxSegmentAbsGrade(recCritDownhills);
  const shortMaxWarnAbs = maxSegmentAbsGrade(shortWarnDownhills);
  const recMaxWarnAbs = maxSegmentAbsGrade(recWarnDownhills);

  const emitCriticalDownhill =
    divergedCriticalDownhills.length > 0 &&
    (shortCritDownhills.length > recCritDownhills.length ||
      (shortCritDownhills.length === recCritDownhills.length &&
        shortMaxCritAbs > recMaxCritAbs + 0.05));
  const emitWarnDownhill =
    !emitCriticalDownhill &&
    divergedWarnDownhills.length > 0 &&
    shortCritDownhills.length === recCritDownhills.length &&
    recMaxCritAbs <= shortMaxCritAbs + 0.05 &&
    ((shortWarnDownhills.length > recWarnDownhills.length && shortMaxWarnAbs >= recMaxWarnAbs) ||
      shortMaxWarnAbs > recMaxWarnAbs + 0.05);
  const downhillSeverity: "critical" | "warn" | null = emitCriticalDownhill
    ? "critical"
    : emitWarnDownhill
      ? "warn"
      : null;

  const shortNoSw = shortest.segments.filter((s) =>
    isNoSidewalkHazard(s.sidewalk, s.flags.laneway),
  );
  const recNoSw = recommended.segments.filter((s) =>
    isNoSidewalkHazard(s.sidewalk, s.flags.laneway),
  );
  const shortNoSwDistM = sumSegmentLength(shortNoSw);
  const recNoSwDistM = sumSegmentLength(recNoSw);
  const emitNoSidewalk =
    divergedNoSw.length > 0 &&
    (shortNoSwDistM > recNoSwDistM + 1 ||
      (shortNoSwDistM >= recNoSwDistM - 1 && shortNoSw.length > recNoSw.length));

  const shortTrails = shortest.segments.filter((s) => s.flags.unpavedPossible);
  const recTrails = recommended.segments.filter((s) => s.flags.unpavedPossible);
  const shortTrailDistM = sumSegmentLength(shortTrails);
  const recTrailDistM = sumSegmentLength(recTrails);
  const divTrails = divergedShortest.filter((s) => s.flags.unpavedPossible);
  const emitUnpavedTrail =
    divTrails.length > 0 &&
    (shortTrailDistM > recTrailDistM + 1 ||
      (shortTrailDistM >= recTrailDistM - 1 && shortTrails.length > recTrails.length));

  const shortNonAps = shortest.segments.filter((s) =>
    isNonApsCrosswalk(s.sidewalk, s.flags.apsSignal),
  );
  const recNonAps = recommended.segments.filter((s) =>
    isNonApsCrosswalk(s.sidewalk, s.flags.apsSignal),
  );
  const divNonAps = divergedShortest.filter((s) =>
    isNonApsCrosswalk(s.sidewalk, s.flags.apsSignal),
  );
  const emitNonApsCrossing = divNonAps.length > 0 && shortNonAps.length > recNonAps.length;

  const avoidedReasons: RouteComparisonReason[] = [];
  if (overGradeSegments.length > 0) {
    avoidedReasons.push(
      buildOverGradeLimitReason(overGradeSegments, preset, effectiveGradeLimitPct),
    );
  }
  if (emitStairs) {
    avoidedReasons.push(
      buildStairSuspectedReason(divergedStairs, shortestStairsCount - recStairsCount),
    );
  }
  if (downhillSeverity === "critical") {
    avoidedReasons.push(buildSteepDownhillReason(divergedDownhills, "critical"));
  } else if (downhillSeverity === "warn") {
    avoidedReasons.push(buildSteepDownhillReason(divergedWarnDownhills, "warn"));
  }
  if (emitNoSidewalk) {
    avoidedReasons.push(buildNoSidewalkReason(divergedNoSw));
  }

  const wholeGradeDropPct = shortest.summary.maxAbsGradePct - recommended.summary.maxAbsGradePct;
  const divergedShortMaxAbsGradePct = maxSegmentAbsGrade(divergedShortest);
  const divergedRecMaxAbsGradePct = maxSegmentAbsGrade(divergedRecommended);
  const divergedGradeDropPct =
    divergedShortest.length > 0 ? divergedShortMaxAbsGradePct - divergedRecMaxAbsGradePct : 0;
  const hasGradeDrop = wholeGradeDropPct >= 1.0 || divergedGradeDropPct >= 1.0;
  const climbSavedM = shortest.summary.totalClimbM - recommended.summary.totalClimbM;
  if (overGradeSegments.length === 0 && (hasGradeDrop || climbSavedM >= 2.0)) {
    const useDivergedGrades =
      divergedShortest.length > 0 && (divergedGradeDropPct >= 1.0 || wholeGradeDropPct < 1.0);
    const shortGradeRef = useDivergedGrades
      ? divergedShortMaxAbsGradePct
      : shortest.summary.maxAbsGradePct;
    const recGradeRef =
      useDivergedGrades && divergedRecommended.length > 0
        ? divergedRecMaxAbsGradePct
        : recommended.summary.maxAbsGradePct;
    avoidedReasons.push(
      buildGentlerSlopeReason(
        divergedShortest,
        shortGradeRef,
        recGradeRef,
        climbSavedM,
        hasGradeDrop,
      ),
    );
  }

  if (emitUnpavedTrail) {
    avoidedReasons.push(buildUnpavedTrailReason(divTrails));
  }

  if (emitNonApsCrossing) {
    avoidedReasons.push(
      buildNonApsCrossingReason(divNonAps, shortNonAps.length - recNonAps.length),
    );
  }

  const divLaneways = divergedShortest.filter((s) => Boolean(s.flags.laneway));
  const shortLaneways = shortest.segments.filter((s) => Boolean(s.flags.laneway));
  const recLaneways = recommended.segments.filter((s) => Boolean(s.flags.laneway));
  const emitLanewayFallback =
    avoidedReasons.length === 0 &&
    divLaneways.length > 0 &&
    shortLaneways.length > recLaneways.length;

  if (avoidedReasons.length === 0) {
    if (emitLanewayFallback) {
      avoidedReasons.push(buildLanewayAvoidedReason(divLaneways));
    } else {
      avoidedReasons.push(buildSmootherRouteReason(divergedShortest, shortest.segments));
    }
  }

  sortReasons(avoidedReasons);

  const shortestHighlights = buildShortestHighlights(divergedShortest, (seg) => {
    const issueCodes: RouteComparisonReasonCode[] = [];
    if (overGradeSegments.length > 0 && Math.abs(seg.gradePct) > effectiveGradeLimitPct) {
      issueCodes.push("OVER_GRADE_LIMIT");
    }
    if (emitStairs && seg.flags.stairsSuspected) {
      issueCodes.push("STAIR_SUSPECTED");
    }
    const segDownhillSev = classifyDownhillSeverity(seg.gradePct, effectiveGradeLimitPct);
    if (
      (downhillSeverity === "critical" && segDownhillSev !== null) ||
      (downhillSeverity === "warn" && segDownhillSev === "warn")
    ) {
      issueCodes.push("STEEP_DOWNHILL");
    }
    if (emitNoSidewalk && isNoSidewalkHazard(seg.sidewalk, seg.flags.laneway)) {
      issueCodes.push("NO_SIDEWALK");
    }
    if (emitUnpavedTrail && seg.flags.unpavedPossible) {
      issueCodes.push("UNPAVED_TRAIL");
    }
    if (emitNonApsCrossing && isNonApsCrosswalk(seg.sidewalk, seg.flags.apsSignal)) {
      issueCodes.push("NON_APS_CROSSING");
    }
    if (emitLanewayFallback && seg.flags.laneway) {
      issueCodes.push("LANEWAY_AVOIDED");
    }
    return issueCodes;
  });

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
    comparison: compareWalkRoutes(recommended, shortest, req.preset, req.gradeLimitPct),
  };
}
