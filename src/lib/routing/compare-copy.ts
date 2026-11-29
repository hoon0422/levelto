import type { MobilityPresetConfig } from "./presets";
import type {
  RouteComparisonDeltas,
  RouteComparisonReason,
  RouteComparisonReasonCode,
} from "./types";

export const HEADLINE_REASON_PHRASE: Record<RouteComparisonReasonCode, string> = {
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

export function formatStreetNames(names: string[]): string {
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]}, and ${names.length - 2} more`;
}

export function formatDistanceDelta(distanceM: number): string {
  const abs = Math.abs(distanceM);
  if (abs >= 1000) {
    return `${(abs / 1000).toFixed(1)} km`;
  }
  return `${Math.round(abs)} m`;
}

export function formatDurationDelta(durationSec: number): string {
  const abs = Math.abs(durationSec);
  if (abs >= 60) {
    return `${Math.round(abs / 60)} min`;
  }
  return `${Math.max(1, Math.round(abs))} s`;
}

export function formatReasonClause(avoidedReasons: RouteComparisonReason[]): string {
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

export function buildSameRouteHeadline(presetConfig: MobilityPresetConfig): string {
  return `Shortest Route is already accessible for the ${presetConfig.id} Mobility Preset (${presetConfig.gradeLimitPct}% Grade Limit).`;
}

export function buildUnroutableHeadline(
  presetConfig: MobilityPresetConfig,
  minRequiredGradePct: number,
): string {
  return `No Recommended Route is available within the ${presetConfig.id} Mobility Preset Grade Limit (${presetConfig.gradeLimitPct}%; Minimum Required Grade is ${minRequiredGradePct.toFixed(1)}%); Shortest Route is shown for reference only.`;
}

export function buildComparableHeadline(
  deltas: RouteComparisonDeltas,
  avoidedReasons: RouteComparisonReason[],
): string {
  const distRounded = Math.round(deltas.distanceM);
  const distSign = distRounded > 0 ? "longer" : distRounded < 0 ? "shorter" : "same";
  const timeSign =
    deltas.durationSec < -0.5 ? "faster" : deltas.durationSec > 0.5 ? "slower" : "same";

  const distLabel = formatDistanceDelta(deltas.distanceM);
  const timeLabel = formatDurationDelta(deltas.durationSec);
  const reasonClause = formatReasonClause(avoidedReasons);

  let prefix: string;
  if (distSign === "longer") {
    if (timeSign === "faster") {
      prefix = `Recommended Route is ${distLabel} longer than the Shortest Route, but ${timeLabel} faster`;
    } else if (timeSign === "slower") {
      prefix = `Recommended Route is ${distLabel} longer and ${timeLabel} slower than the Shortest Route`;
    } else {
      prefix = `Recommended Route is ${distLabel} longer than the Shortest Route with about the same travel time`;
    }
  } else if (distSign === "shorter") {
    if (timeSign === "faster") {
      prefix = `Recommended Route is ${distLabel} shorter and ${timeLabel} faster than the Shortest Route`;
    } else if (timeSign === "slower") {
      prefix = `Recommended Route is ${distLabel} shorter than the Shortest Route, though ${timeLabel} slower`;
    } else {
      prefix = `Recommended Route is ${distLabel} shorter than the Shortest Route with about the same travel time`;
    }
  } else {
    if (timeSign === "faster") {
      prefix = `Recommended Route is ${timeLabel} faster than the Shortest Route over the same distance`;
    } else if (timeSign === "slower") {
      prefix = `Recommended Route is ${timeLabel} slower than the Shortest Route over the same distance`;
    } else {
      prefix = `Recommended Route takes the same distance and about the same travel time as the Shortest Route`;
    }
  }

  return `${prefix}${reasonClause}.`;
}

export function formatOverGradeLimitSummary(
  presetConfig: MobilityPresetConfig,
  streetNames: string[],
  maxAbsGradePct: number,
  segmentCount: number,
): string {
  const segLabel = segmentCount === 1 ? "segment" : "segments";
  return `Shortest Route exceeds the ${presetConfig.gradeLimitPct}% ${presetConfig.id} Grade Limit on ${formatStreetNames(streetNames)} (up to ${maxAbsGradePct.toFixed(1)}% Grade across ${segmentCount} ${segLabel}).`;
}

export function formatStairSuspectedSummary(
  count: number,
  streetNames: string[],
  isAdditional: boolean,
): string {
  const segLabel = count === 1 ? "segment" : "segments";
  const qualifier = isAdditional ? "additional " : "";
  return `Shortest Route crosses ${count} ${qualifier}suspected, unverified Stairs ${segLabel} on ${formatStreetNames(streetNames)}.`;
}

export function formatSteepDownhillSummary(
  severity: "critical" | "warn",
  streetNames: string[],
  maxAbsGradePct: number,
  segmentCount: number,
): string {
  const segLabel = segmentCount === 1 ? "segment" : "segments";
  const hazardDesc =
    severity === "critical" ? "a steep downhill braking hazard" : "a downhill braking hazard";
  return `Shortest Route includes ${hazardDesc} on ${formatStreetNames(streetNames)} (down to -${maxAbsGradePct.toFixed(1)}% Grade across ${segmentCount} ${segLabel}).`;
}

export function formatNoSidewalkSummary(
  streetNames: string[],
  affectedDistanceM: number,
  segmentCount: number,
): string {
  const segLabel = segmentCount === 1 ? "segment" : "segments";
  return `Shortest Route lacks a sidewalk along ${formatStreetNames(streetNames)} (${Math.round(affectedDistanceM)} m across ${segmentCount} ${segLabel}).`;
}

export function formatGentlerSlopeSummary(
  streetNames: string[],
  shortComparisonGradePct: number,
  recComparisonGradePct: number,
  climbSavedM: number,
  hasGradeDrop: boolean,
): string {
  const hasClimbSaved = climbSavedM >= 2.0;
  if (hasGradeDrop && hasClimbSaved) {
    return `Recommended Route takes a gentler Grade than ${formatStreetNames(streetNames)} on the Shortest Route (max ${shortComparisonGradePct.toFixed(1)}% vs ${recComparisonGradePct.toFixed(1)}% Grade, saving ${Math.round(climbSavedM)} m of uphill climb).`;
  }
  if (hasGradeDrop) {
    return `Recommended Route avoids a steeper ${shortComparisonGradePct.toFixed(1)}% Grade on ${formatStreetNames(streetNames)} (max ${recComparisonGradePct.toFixed(1)}% Grade on the detour).`;
  }
  return `Recommended Route saves ${Math.round(climbSavedM)} m of uphill climb compared to ${formatStreetNames(streetNames)} on the Shortest Route.`;
}

export function formatUnpavedTrailSummary(
  segmentCount: number,
  streetNames: string[],
  affectedDistanceM: number,
): string {
  const segLabel = segmentCount === 1 ? "segment" : "segments";
  return `Shortest Route uses ${segmentCount} potentially unpaved trail ${segLabel} along ${formatStreetNames(streetNames)} (${Math.round(affectedDistanceM)} m).`;
}

export function formatNonApsCrossingSummary(netCount: number, streetNames: string[]): string {
  const segLabel = netCount === 1 ? "segment" : "segments";
  return `Shortest Route uses ${netCount} additional crosswalk ${segLabel} without an APS Crossing on ${formatStreetNames(streetNames)}.`;
}

export function formatLanewayAvoidedSummary(
  segmentCount: number,
  streetNames: string[],
  affectedDistanceM: number,
): string {
  const segLabel = segmentCount === 1 ? "laneway segment" : "laneway segments";
  return `Recommended Route avoids ${segmentCount} ${segLabel} along ${formatStreetNames(streetNames)} (${Math.round(affectedDistanceM)} m).`;
}

export function formatSmootherRouteSummary(streetNames: string[]): string {
  return `Recommended Route takes a smoother, lower-effort path than ${formatStreetNames(streetNames)} on the Shortest Route.`;
}
