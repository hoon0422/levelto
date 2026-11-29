import type { DirectedEdge } from "./graph";
import type { MobilityPresetId, SlopeTier } from "./types";

export const DEFAULT_GRADE_LIMIT_PCT = 10;

export function resolveGradeLimitPct(gradeLimitPct?: number): number {
  if (gradeLimitPct === undefined || !Number.isFinite(gradeLimitPct)) {
    return DEFAULT_GRADE_LIMIT_PCT;
  }
  return Math.min(Math.max(0, gradeLimitPct), DEFAULT_GRADE_LIMIT_PCT);
}

export function classifySlopeTier(
  gradePct: number,
  gradeLimitPct: number = DEFAULT_GRADE_LIMIT_PCT,
): SlopeTier {
  const effectiveLimit = resolveGradeLimitPct(gradeLimitPct);
  const absGrade = Math.abs(gradePct);
  if (absGrade > effectiveLimit) return "inaccessible";
  if (absGrade <= 2) return "flat";
  if (absGrade <= 5) return "gentle";
  if (absGrade <= 8) return "steep";
  return "very_steep";
}

export interface MobilityPresetConfig {
  id: MobilityPresetId;
  flatnessWeight: number;
  stairPenaltySec: number;
  nonApsCrossingPenaltySec: number;
  /** Maximum speed across all grades (m/s) used for an admissible A* heuristic. */
  vmaxMs: number;
}

export const PRESETS: Record<MobilityPresetId, MobilityPresetConfig> = {
  manual: {
    id: "manual",
    flatnessWeight: 2.2,
    stairPenaltySec: 600,
    nonApsCrossingPenaltySec: 0,
    vmaxMs: 1.05,
  },
  power: {
    id: "power",
    flatnessWeight: 1.2,
    stairPenaltySec: 900,
    nonApsCrossingPenaltySec: 0,
    vmaxMs: 1.35,
  },
  mobility_aid: {
    id: "mobility_aid",
    flatnessWeight: 1.8,
    stairPenaltySec: 360,
    nonApsCrossingPenaltySec: 20,
    vmaxMs: 0.85,
  },
};

/**
 * Directional travel speed (m/s) for a Mobility Preset at signed average Grade (%).
 */
export function getSpeedMs(presetId: MobilityPresetId, gradePct: number): number {
  if (presetId === "manual") {
    if (gradePct >= 0) {
      if (gradePct <= 2) return 1.0;
      if (gradePct <= 5) return 0.75;
      if (gradePct <= 8) return 0.45;
      if (gradePct <= 10) return 0.3;
      return 0.25;
    }
    if (gradePct >= -2) return 1.0;
    if (gradePct >= -5) return 1.05;
    if (gradePct >= -8) return 0.7;
    if (gradePct >= -10) return 0.45;
    return 0.35;
  }

  if (presetId === "power") {
    if (gradePct >= 0) {
      if (gradePct <= 2) return 1.35;
      if (gradePct <= 5) return 1.15;
      if (gradePct <= 8) return 0.9;
      if (gradePct <= 10) return 0.65;
      return 0.4;
    }
    if (gradePct >= -5) return 1.35;
    if (gradePct >= -8) return 1.15;
    if (gradePct >= -10) return 0.9;
    return 0.4;
  }

  // mobility_aid
  if (gradePct >= 0) {
    if (gradePct <= 2) return 0.85;
    if (gradePct <= 5) return 0.65;
    if (gradePct <= 8) return 0.45;
    if (gradePct <= 10) return 0.3;
    return 0.25;
  }
  if (gradePct >= -2) return 0.85;
  if (gradePct >= -5) return 0.75;
  if (gradePct >= -8) return 0.55;
  if (gradePct >= -10) return 0.35;
  return 0.25;
}

/**
 * Compute Recommended Route traversal cost for a directed edge, or null if |Grade| exceeds Grade Limit.
 */
export function computeRecommendedEdgeCost(
  edge: DirectedEdge,
  preset: MobilityPresetConfig,
  gradeLimitPct: number = DEFAULT_GRADE_LIMIT_PCT,
): number | null {
  const effectiveLimit = resolveGradeLimitPct(gradeLimitPct);
  const absGrade = Math.abs(edge.gradePct);
  if (absGrade > effectiveLimit) {
    return null;
  }

  const speed = getSpeedMs(preset.id, edge.gradePct);
  let cost = (edge.len / speed) * (1 + preset.flatnessWeight * Math.pow(absGrade / 10, 1.4));

  if (edge.laneway) {
    cost *= 1.2;
  } else if (edge.sw === "none") {
    cost *= 1.5;
  }

  if (edge.trail) {
    cost *= 1.1;
  }

  if (edge.stairs) {
    cost += preset.stairPenaltySec;
  }

  if (edge.sw === "crosswalk" && !edge.aps) {
    cost += preset.nonApsCrossingPenaltySec;
  }

  return cost;
}
