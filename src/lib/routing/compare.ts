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
  GENTLER_SLOPE: 5,
  UNPAVED_TRAIL: 6,
  NON_APS_CROSSING: 7,
  LANEWAY_AVOIDED: 8,
  SMOOTHER_ROUTE: 9,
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

function isNonApsCrosswalk(seg: WalkRouteSegment): boolean {
  return seg.sidewalk === "crosswalk" && !seg.flags.apsSignal;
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

const HEADLINE_REASON_PHRASE: Record<RouteComparisonReasonCode, string> = {
  OVER_GRADE_LIMIT: "stay within the Grade Limit",
  STAIR_SUSPECTED: "avoid suspected Stairs",
  STEEP_DOWNHILL: "avoid a steep downhill",
  NO_SIDEWALK: "avoid segments without a sidewalk",
  GENTLER_SLOPE: "take a gentler Grade",
  UNPAVED_TRAIL: "avoid potentially unpaved trails",
  NON_APS_CROSSING: "avoid crosswalks without an APS Crossing",
  LANEWAY_AVOIDED: "avoid laneways",
  SMOOTHER_ROUTE: "take a smoother route",
};

function formatReasonClause(avoidedReasons: RouteComparisonReason[]): string {
  if (avoidedReasons.length === 0) return "";
  const phrases = avoidedReasons.map((r) => HEADLINE_REASON_PHRASE[r.code]);
  if (phrases.length === 1) {
    return ` to ${phrases[0]}`;
  }
  if (phrases.length === 2) {
    return ` to ${phrases[0]} and ${phrases[1]}`;
  }
  if (phrases.length === 3) {
    return ` to ${phrases[0]}, ${phrases[1]}, and ${phrases[2]}`;
  }
  return ` to ${phrases[0]} and ${phrases[1]} (${phrases.length - 2} more factors)`;
}

function buildComparableHeadline(
  deltas: RouteComparisonDeltas,
  avoidedReasons: RouteComparisonReason[],
): string {
  const distRounded = Math.round(deltas.distanceM);
  const distText =
    distRounded > 0
      ? `${formatDistanceDelta(deltas.distanceM)} longer`
      : distRounded < 0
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

  let tradeoffText: string;
  if (distRounded > 0 && deltas.durationSec < -0.5) {
    tradeoffText = `${distText} but ${timeText}`;
  } else if (distRounded >= 0 && Math.abs(deltas.durationSec) <= 0.5) {
    tradeoffText = `${distText} with ${timeText}`;
  } else {
    tradeoffText = `${distText} and ${timeText}`;
  }

  return `Recommended Route is ${tradeoffText} than the Shortest Route${formatReasonClause(avoidedReasons)}.`;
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

function buildUnpavedTrailReason(divergedTrails: WalkRouteSegment[]): RouteComparisonReason {
  const { longest, affectedDistanceM, streetNames } = summarizeDistanceSegments(divergedTrails);
  const segLabel = divergedTrails.length === 1 ? "segment" : "segments";

  return {
    code: "UNPAVED_TRAIL",
    severity: "info",
    segmentCount: divergedTrails.length,
    affectedDistanceM,
    streetNames,
    location: polylineMidpoint(longest.points),
    summary: `Shortest Route uses ${divergedTrails.length} potentially unpaved trail ${segLabel} along ${formatStreetNames(streetNames)} (${Math.round(affectedDistanceM)} m).`,
  };
}

function buildNonApsCrossingReason(
  divergedNonAps: WalkRouteSegment[],
  netCount: number,
): RouteComparisonReason {
  const streetNames = collectStreetNames(divergedNonAps);
  const segLabel = netCount === 1 ? "segment" : "segments";

  return {
    code: "NON_APS_CROSSING",
    severity: "info",
    segmentCount: netCount,
    streetNames,
    location: polylineMidpoint(divergedNonAps[0].points),
    summary: `Shortest Route uses ${netCount} additional crosswalk ${segLabel} without an APS Crossing on ${formatStreetNames(streetNames)}.`,
  };
}

function buildLanewayAvoidedReason(divergedLaneways: WalkRouteSegment[]): RouteComparisonReason {
  const { longest, affectedDistanceM, streetNames } = summarizeDistanceSegments(divergedLaneways);
  const segLabel = divergedLaneways.length === 1 ? "laneway segment" : "laneway segments";

  return {
    code: "LANEWAY_AVOIDED",
    severity: "info",
    segmentCount: divergedLaneways.length,
    affectedDistanceM,
    streetNames,
    location: polylineMidpoint(longest.points),
    summary: `Recommended Route avoids ${divergedLaneways.length} ${segLabel} along ${formatStreetNames(streetNames)} (${Math.round(affectedDistanceM)} m).`,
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
    summary: `Recommended Route takes a smoother, lower-effort path than ${formatStreetNames(streetNames)} on the Shortest Route.`,
  };
}

function buildGentlerSlopeReason(
  divergedShortest: WalkRouteSegment[],
  shortestMaxAbsGradePct: number,
  recommendedMaxAbsGradePct: number,
  climbSavedM: number,
): RouteComparisonReason {
  const steeperDiverged = divergedShortest.filter(
    (s) => Math.abs(s.gradePct) > recommendedMaxAbsGradePct,
  );
  const uphillDiverged = divergedShortest.filter((s) => s.gradePct > 0);
  const targetSegments =
    steeperDiverged.length > 0
      ? steeperDiverged
      : uphillDiverged.length > 0
        ? uphillDiverged
        : divergedShortest;

  let steepestSeg = targetSegments[0];
  let divergedPeakGradePct = steepestSeg ? Math.abs(steepestSeg.gradePct) : shortestMaxAbsGradePct;
  for (const seg of targetSegments) {
    const absGrade = Math.abs(seg.gradePct);
    if (absGrade > divergedPeakGradePct) {
      divergedPeakGradePct = absGrade;
      steepestSeg = seg;
    }
  }

  const peakGradePct = Math.max(divergedPeakGradePct, shortestMaxAbsGradePct);
  const streetNames = collectStreetNames(targetSegments);
  const location = steepestSeg ? polylineMidpoint(steepestSeg.points) : { lat: 0, lng: 0 };
  const hasGradeDrop = shortestMaxAbsGradePct - recommendedMaxAbsGradePct >= 1.0;
  const hasClimbSaved = climbSavedM >= 2.0;

  let summary: string;
  if (hasGradeDrop && hasClimbSaved) {
    summary = `Recommended Route takes a gentler Grade than ${formatStreetNames(streetNames)} on the Shortest Route (peak ${shortestMaxAbsGradePct.toFixed(1)}% vs ${recommendedMaxAbsGradePct.toFixed(1)}% Grade, saving ${Math.round(climbSavedM)} m of uphill climb).`;
  } else if (hasGradeDrop) {
    summary = `Recommended Route avoids a steeper ${shortestMaxAbsGradePct.toFixed(1)}% Grade on ${formatStreetNames(streetNames)} (max ${recommendedMaxAbsGradePct.toFixed(1)}% Grade on the detour).`;
  } else {
    summary = `Recommended Route saves ${Math.round(climbSavedM)} m of uphill climb compared to ${formatStreetNames(streetNames)} on the Shortest Route.`;
  }

  return {
    code: "GENTLER_SLOPE",
    severity: "info",
    segmentCount: targetSegments.length,
    peakGradePct,
    ...(climbSavedM > 0 ? { climbSavedM } : {}),
    streetNames,
    location,
    summary,
  };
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
  const { longest, affectedDistanceM, streetNames } = summarizeDistanceSegments(divergedNoSw);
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

interface CollectSegmentHazardsOptions {
  emitUnpavedTrail?: boolean;
  emitNonApsCrossing?: boolean;
}

function collectSegmentHazards(
  segments: WalkRouteSegment[],
  presetConfig: MobilityPresetConfig,
  options: CollectSegmentHazardsOptions = {},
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
    if (options.emitUnpavedTrail && seg.flags.unpavedPossible) {
      issueCodes.push("UNPAVED_TRAIL");
    }
    if (options.emitNonApsCrossing && isNonApsCrosswalk(seg)) {
      issueCodes.push("NON_APS_CROSSING");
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

  const shortTrails = shortest.segments.filter((s) => s.flags.unpavedPossible);
  const recTrails = recommended.segments.filter((s) => s.flags.unpavedPossible);
  const shortTrailDistM = shortTrails.reduce((sum, s) => sum + s.lengthM, 0);
  const recTrailDistM = recTrails.reduce((sum, s) => sum + s.lengthM, 0);
  const divTrails = divergedShortest.filter((s) => s.flags.unpavedPossible);
  const emitUnpavedTrail =
    divTrails.length > 0 &&
    (shortTrails.length > recTrails.length || shortTrailDistM > recTrailDistM + 1);

  const shortNonAps = shortest.segments.filter(isNonApsCrosswalk);
  const recNonAps = recommended.segments.filter(isNonApsCrosswalk);
  const divNonAps = divergedShortest.filter(isNonApsCrosswalk);
  const emitNonApsCrossing = divNonAps.length > 0 && shortNonAps.length > recNonAps.length;

  const {
    overGradeSegments,
    stairsSegments: divergedStairs,
    downhillSegments: divergedDownhills,
    noSidewalkSegments: divergedNoSw,
    shortestHighlights,
  } = collectSegmentHazards(divergedShortest, presetConfig, {
    emitUnpavedTrail,
    emitNonApsCrossing,
  });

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

  const maxGradeDropPct = shortest.summary.maxAbsGradePct - recommended.summary.maxAbsGradePct;
  const climbSavedM = shortest.summary.totalClimbM - recommended.summary.totalClimbM;
  if (overGradeSegments.length === 0 && (maxGradeDropPct >= 1.0 || climbSavedM >= 2.0)) {
    avoidedReasons.push(
      buildGentlerSlopeReason(
        divergedShortest,
        shortest.summary.maxAbsGradePct,
        recommended.summary.maxAbsGradePct,
        climbSavedM,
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
      for (const seg of divLaneways) {
        const existing = shortestHighlights.find((h) => h.edgeId === seg.edgeId);
        if (existing) {
          existing.issueCodes.push("LANEWAY_AVOIDED");
          existing.issueCodes.sort((a, b) => REASON_PRIORITY[a] - REASON_PRIORITY[b]);
        } else {
          shortestHighlights.push({
            edgeId: seg.edgeId,
            streetName: seg.streetName,
            points: seg.points,
            midpoint: polylineMidpoint(seg.points),
            gradePct: seg.gradePct,
            lengthM: seg.lengthM,
            issueCodes: ["LANEWAY_AVOIDED"],
          });
        }
      }
      // Preserve Shortest Route traversal order if any highlight was appended
      const orderByEdgeId = new Map(divergedShortest.map((s, idx) => [s.edgeId, idx]));
      shortestHighlights.sort(
        (a, b) => (orderByEdgeId.get(a.edgeId) ?? 0) - (orderByEdgeId.get(b.edgeId) ?? 0),
      );
    } else {
      avoidedReasons.push(buildSmootherRouteReason(divergedShortest, shortest.segments));
    }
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
