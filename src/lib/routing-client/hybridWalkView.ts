import { formatDistance } from "@/components/routing/format";
import type { OkWalkRoute, WalkLeg, WalkLegFallbackReason } from "@/lib/routing";
import type { WalkStep } from "@/lib/routing/types";
import { rangeLabel, stairCount as routeStairCount } from "./routeView";

export interface LeveltoWalkLegSummary {
  timeRange: string;
  distanceLabel: string;
  maxPct: number;
  maxGradeLabel: string;
  stairCount: number;
  stairBadgeLabel: string | null;
}

/** Summary metadata for a verified LevelTO Walk Leg accordion header. */
export function leveltoWalkLegSummary(route: OkWalkRoute): LeveltoWalkLegSummary {
  const { summary, warnings } = route;
  const maxPct = Number(summary.maxAbsGradePct.toFixed(1));
  const warningStairs = warnings.filter((w) => w.code === "STAIR_SUSPECTED").length;
  const stairs = Math.max(warningStairs, routeStairCount(route));

  return {
    timeRange: rangeLabel(summary.durationSec),
    distanceLabel: formatDistance(summary.distanceM),
    maxPct,
    maxGradeLabel: `max ${maxPct}%`,
    stairCount: stairs,
    stairBadgeLabel: stairs > 0 ? `${stairs} possible stair${stairs > 1 ? "s" : ""}` : null,
  };
}

const MANEUVER_ICON: Record<WalkStep["maneuver"], string> = {
  depart: "/figma/r-arrow-up.svg",
  straight: "/figma/r-arrow-up.svg",
  crosswalk: "/figma/r-arrow-up.svg",
  right: "/figma/r-corner-up-right.svg",
  left: "/figma/r-corner-up-left.svg",
  arrive: "/figma/r-arrow-up.svg",
};

/** Maneuver icon path matching RouteStepsPanel, including crosswalk turn arrows. */
export function stepManeuverIcon(step: WalkStep): string {
  return MANEUVER_ICON[step.maneuver === "crosswalk" && step.turn ? step.turn : step.maneuver];
}

export interface GoogleFallbackSummary {
  reason: WalkLegFallbackReason;
  isIndoorTransfer: boolean;
  distanceLabel: string;
  headline: string;
  detail: string;
}

const FALLBACK_COPY: Record<
  WalkLegFallbackReason,
  { headline: (dist: string) => string; detail: string }
> = {
  INDOOR_TRANSFER: {
    headline: (dist) => `Indoor transfer · ~${dist} · accessibility not verified`,
    detail: "Station concourse or transfer path; indoor step-free access is not verified.",
  },
  OUT_OF_COVERAGE: {
    headline: (dist) => `Unverified walk · ${dist} — outside LevelTO slope coverage`,
    detail: "Pedestrian slope and curb-cut coverage are unavailable in this area.",
  },
  DISCONNECTED: {
    headline: (dist) => `Unverified walk · ${dist} — walking network gap`,
    detail: "Local pedestrian segments could not be connected; showing unverified fallback path.",
  },
};

/** View summary for a Google fallback Walk Leg, distinguishing indoor transfer vs unverified outdoor walk. */
export function googleFallbackSummary(
  leg: Extract<WalkLeg, { source: "google_fallback" }>,
): GoogleFallbackSummary {
  const distanceLabel = formatDistance(leg.distanceM);
  const copy = FALLBACK_COPY[leg.reason];
  return {
    reason: leg.reason,
    isIndoorTransfer: leg.reason === "INDOOR_TRANSFER",
    distanceLabel,
    headline: copy.headline(distanceLabel),
    detail: copy.detail,
  };
}

export interface BlockedWalkSummary {
  minRequiredGradePct: number;
  limitPct: number;
  headline: string;
  fallbackDistanceLabel: string;
  fallbackMinutes: number;
  fallbackPreviewLabel: string;
  blockingWarnings: string[];
}

/** View summary for a slope-blocked Walk Leg comparing minimum required grade against user limit. */
export function blockedWalkSummary(
  leg: Extract<WalkLeg, { source: "blocked" }>,
  limitPct: number,
): BlockedWalkSummary {
  const minRequiredGradePct = Number(leg.diagnostic.minRequiredGradePct.toFixed(1));
  const fallbackDistanceLabel = formatDistance(leg.fallbackPreview.distanceM);
  const fallbackMinutes = Math.max(1, Math.round(leg.fallbackPreview.durationSec / 60));

  return {
    minRequiredGradePct,
    limitPct,
    headline: `Walk blocked — gentlest slope is ${minRequiredGradePct}% (exceeds your ${limitPct}% limit)`,
    fallbackDistanceLabel,
    fallbackMinutes,
    fallbackPreviewLabel: `Approximate distance: ${fallbackDistanceLabel} (~${fallbackMinutes} min unverified preview)`,
    blockingWarnings: leg.diagnostic.blockingWarnings,
  };
}
