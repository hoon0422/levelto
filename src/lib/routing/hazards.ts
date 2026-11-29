import type { SidewalkType } from "./types";

export const DOWNHILL_WARN_THRESHOLD_PCT = -5;
export const DOWNHILL_CRITICAL_LIMIT_RATIO = 0.8;

/**
 * Classify downhill braking hazard severity for a signed segment Grade (%) against a Mobility Preset Grade Limit (%).
 */
export function classifyDownhillSeverity(
  gradePct: number,
  gradeLimitPct: number,
): "critical" | "warn" | null {
  if (gradePct >= 0) return null;
  if (Math.abs(gradePct) > DOWNHILL_CRITICAL_LIMIT_RATIO * gradeLimitPct) {
    return "critical";
  }
  if (gradePct < DOWNHILL_WARN_THRESHOLD_PCT) {
    return "warn";
  }
  return null;
}

/**
 * Return true when a segment lacks a sidewalk and is not a laneway.
 */
export function isNoSidewalkHazard(sidewalk: SidewalkType, laneway?: boolean): boolean {
  return sidewalk === "none" && !laneway;
}

/**
 * Return true when a segment is a crosswalk without an Accessible Pedestrian Signal.
 */
export function isNonApsCrosswalk(sidewalk: SidewalkType, apsSignal: boolean): boolean {
  return sidewalk === "crosswalk" && !apsSignal;
}
