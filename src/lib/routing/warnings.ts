import { polylineMidpoint } from "./geo";
import type { DirectedEdge, SnapCandidate } from "./graph";
import type { MobilityPresetConfig } from "./presets";
import type { WalkWarning } from "./types";

const SNAP_FAR_THRESHOLD_M = 30;
const DOWNHILL_WARN_THRESHOLD_PCT = -5;
const DOWNHILL_CRITICAL_LIMIT_RATIO = 0.8;

export interface BuildWarningsInput {
  path: DirectedEdge[];
  mode: "recommended" | "shortest";
  preset: MobilityPresetConfig;
  originSnap: SnapCandidate;
  destSnap: SnapCandidate;
}

/**
 * Collect the 6 safety warnings for a computed walking route.
 */
export function buildRouteWarnings({
  path,
  mode,
  preset,
  originSnap,
  destSnap,
}: BuildWarningsInput): WalkWarning[] {
  const warnings: WalkWarning[] = [];

  if (originSnap.distanceM > SNAP_FAR_THRESHOLD_M) {
    warnings.push({
      code: "SNAP_FAR",
      severity: "info",
      message: `Start snapped ${Math.round(originSnap.distanceM)} m from requested origin`,
      location: originSnap.point,
    });
  }

  if (destSnap.distanceM > SNAP_FAR_THRESHOLD_M) {
    warnings.push({
      code: "SNAP_FAR",
      severity: "info",
      message: `Destination snapped ${Math.round(destSnap.distanceM)} m from requested destination`,
      location: destSnap.point,
    });
  }

  const downhillCriticalPct = DOWNHILL_CRITICAL_LIMIT_RATIO * preset.gradeLimitPct;

  for (const edge of path) {
    const location = polylineMidpoint(edge.points);
    const street = edge.name || "path";
    const absGrade = Math.abs(edge.gradePct);

    if (edge.stairs) {
      warnings.push({
        code: "STAIR_SUSPECTED",
        severity: "critical",
        message: `Possible stairs along ${street}`,
        location,
      });
    }

    if (edge.gradePct < 0) {
      if (absGrade > downhillCriticalPct) {
        warnings.push({
          code: "STEEP_DOWNHILL",
          severity: "critical",
          message: `Steep downhill (${edge.gradePct.toFixed(1)}%) along ${street}`,
          location,
        });
      } else if (edge.gradePct < DOWNHILL_WARN_THRESHOLD_PCT) {
        warnings.push({
          code: "STEEP_DOWNHILL",
          severity: "warn",
          message: `Downhill Grade (${edge.gradePct.toFixed(1)}%) along ${street}`,
          location,
        });
      }
    }

    if (edge.sw === "none" && !edge.laneway) {
      warnings.push({
        code: "NO_SIDEWALK",
        severity: "warn",
        message: `No sidewalk along ${street}`,
        location,
      });
    }

    if (absGrade <= preset.gradeLimitPct && edge.maxG > preset.gradeLimitPct) {
      warnings.push({
        code: "PEAK_GRADE",
        severity: "info",
        message: `Short steep section (peak ${edge.maxG.toFixed(1)}%) on ${street}`,
        location,
      });
    }

    if (mode === "shortest" && absGrade > preset.gradeLimitPct) {
      warnings.push({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        message: `Grade (${absGrade.toFixed(1)}%) exceeds ${preset.id} limit (${preset.gradeLimitPct}%) on ${street}`,
        location,
      });
    }
  }

  return warnings;
}
