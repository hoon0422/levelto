import { haversineM } from "./geo";
import type {
  HybridAccessibilityStatus,
  HybridRouteCandidate,
  HybridRouteLeg,
  HybridRouteSummary,
  PlanRouteDeps,
  PlanRouteRequest,
  PlanRouteResult,
  RawWalkLeg,
  TransitItinerary,
  TransitItineraryLeg,
  TransitLeg,
  TransitProviderError,
  WalkLeg,
  WalkLegFallbackReason,
} from "./hybrid-types";
import { routeWalk } from "./route-walk";
import type { LatLng, TileSource } from "./types";

export const HYBRID_THRESHOLD_M = 1000;
export const WALK_FALLBACK_MAX_STRAIGHT_M = 3000;
export const INDOOR_TRANSFER_MAX_STRAIGHT_M = 100;
export const MAX_HYBRID_CANDIDATES = 3;

interface WalkLegAnchors {
  origin: LatLng;
  destination: LatLng;
}

function hasTransitLeg(itinerary: TransitItinerary): boolean {
  return itinerary.legs.some((leg) => leg.type === "transit");
}

function buildItineraryDedupKey(itinerary: TransitItinerary): string {
  const transitTuples = itinerary.legs
    .filter((leg): leg is TransitLeg => leg.type === "transit")
    .map((leg) => [
      leg.line.shortName?.trim() || leg.line.name.trim(),
      leg.departureStop.name.trim(),
      leg.arrivalStop.name.trim(),
    ]);
  return JSON.stringify(transitTuples);
}

function deduplicateItineraries(itineraries: TransitItinerary[]): TransitItinerary[] {
  const seen = new Set<string>();
  const unique: TransitItinerary[] = [];
  for (const itinerary of itineraries) {
    const key = buildItineraryDedupKey(itinerary);
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(itinerary);
    }
  }
  return unique;
}

function resolveWalkLegAnchors(
  legs: TransitItineraryLeg[],
  index: number,
  rawWalk: RawWalkLeg,
  reqOrigin: LatLng,
  reqDestination: LatLng,
): WalkLegAnchors {
  const prevLeg = index > 0 ? legs[index - 1] : undefined;
  const nextLeg = index < legs.length - 1 ? legs[index + 1] : undefined;

  const origin =
    index === 0
      ? reqOrigin
      : prevLeg?.type === "transit"
        ? (prevLeg.arrivalStop.location ?? rawWalk.startLocation)
        : rawWalk.startLocation;

  const destination =
    index === legs.length - 1
      ? reqDestination
      : nextLeg?.type === "transit"
        ? (nextLeg.departureStop.location ?? rawWalk.endLocation)
        : rawWalk.endLocation;

  return { origin, destination };
}

function runRecommendedWalk(
  tileSource: TileSource,
  origin: LatLng,
  destination: LatLng,
  req: PlanRouteRequest,
) {
  return routeWalk(tileSource, {
    origin,
    destination,
    preset: req.preset,
    mode: "recommended",
    gradeLimitPct: req.gradeLimitPct,
    snapRadiusM: req.snapRadiusM,
  });
}

function toGoogleFallbackWalkLeg(
  rawWalk: RawWalkLeg,
  anchors: WalkLegAnchors,
  reason: WalkLegFallbackReason,
): Extract<WalkLeg, { source: "google_fallback" }> {
  return {
    type: "walk",
    source: "google_fallback",
    reason,
    origin: anchors.origin,
    destination: anchors.destination,
    distanceM: rawWalk.distanceM,
    durationSec: rawWalk.durationSec,
    points: rawWalk.points,
    instructions: rawWalk.instructions,
  };
}

async function resolveWalkLeg(
  tileSource: TileSource,
  rawWalk: RawWalkLeg,
  anchors: WalkLegAnchors,
  isTransferBetweenTransit: boolean,
  req: PlanRouteRequest,
): Promise<WalkLeg> {
  if (
    isTransferBetweenTransit &&
    haversineM(anchors.origin, anchors.destination) < INDOOR_TRANSFER_MAX_STRAIGHT_M
  ) {
    return toGoogleFallbackWalkLeg(rawWalk, anchors, "INDOOR_TRANSFER");
  }

  const walkResult = await runRecommendedWalk(tileSource, anchors.origin, anchors.destination, req);

  if (walkResult.status === "OK") {
    return {
      type: "walk",
      source: "levelto",
      origin: anchors.origin,
      destination: anchors.destination,
      route: walkResult,
    };
  }

  if (walkResult.status === "OUT_OF_COVERAGE" || walkResult.status === "DISCONNECTED") {
    return toGoogleFallbackWalkLeg(rawWalk, anchors, walkResult.status);
  }

  return {
    type: "walk",
    source: "blocked",
    reason: walkResult.reason,
    origin: anchors.origin,
    destination: anchors.destination,
    diagnostic: walkResult.diagnostic,
    fallbackPreview: {
      distanceM: rawWalk.distanceM,
      durationSec: rawWalk.durationSec,
      points: rawWalk.points,
    },
  };
}

const ACCESSIBILITY_RANK: Record<HybridAccessibilityStatus, number> = {
  accessible: 0,
  partial: 1,
  blocked: 2,
};

function compareHybridCandidates(a: HybridRouteCandidate, b: HybridRouteCandidate): number {
  const tierDiff =
    ACCESSIBILITY_RANK[a.accessibilityStatus] - ACCESSIBILITY_RANK[b.accessibilityStatus];
  if (tierDiff !== 0) return tierDiff;

  const aHasElevatorOutage = a.summary.elevatorOutageCount > 0 ? 1 : 0;
  const bHasElevatorOutage = b.summary.elevatorOutageCount > 0 ? 1 : 0;
  if (aHasElevatorOutage !== bHasElevatorOutage) return aHasElevatorOutage - bHasElevatorOutage;

  const aHasStairs = a.summary.stairWarningCount > 0 ? 1 : 0;
  const bHasStairs = b.summary.stairWarningCount > 0 ? 1 : 0;
  if (aHasStairs !== bHasStairs) return aHasStairs - bHasStairs;

  const durationDiff = a.summary.totalDurationSec - b.summary.totalDurationSec;
  if (durationDiff !== 0) return durationDiff;

  return a.summary.walkDistanceM - b.summary.walkDistanceM;
}

function analyzeCandidateLegs(
  legs: HybridRouteLeg[],
  waitDurationSec: number,
): { accessibilityStatus: HybridAccessibilityStatus; summary: HybridRouteSummary } {
  let walkDistanceM = 0;
  let walkDurationSec = 0;
  let transitDistanceM = 0;
  let transitDurationSec = 0;
  let transitLegCount = 0;
  let maxAbsGradePct: number | null = null;
  let totalClimbM = 0;
  let totalDescentM = 0;
  let stairWarningCount = 0;
  let unverifiedWalkLegCount = 0;
  let blockedWalkLegCount = 0;
  let notAccessibleTransitLegCount = 0;
  const inaccessibleStationKeys = new Set<string>();
  let elevatorOutageCount = 0;
  let hasPartialFallback = false;

  for (let legIndex = 0; legIndex < legs.length; legIndex++) {
    const leg = legs[legIndex]!;
    if (leg.type === "transit") {
      transitLegCount += 1;
      transitDistanceM += leg.distanceM;
      transitDurationSec += leg.durationSec;
      let hasPerStopNotAccessible = false;
      if (leg.departureStop.accessibility === "not_accessible") {
        const key = leg.departureStop.name.trim().toLowerCase() || `leg:${legIndex}:dep`;
        inaccessibleStationKeys.add(key);
        hasPerStopNotAccessible = true;
      }
      if (leg.arrivalStop.accessibility === "not_accessible") {
        const key = leg.arrivalStop.name.trim().toLowerCase() || `leg:${legIndex}:arr`;
        inaccessibleStationKeys.add(key);
        hasPerStopNotAccessible = true;
      }
      if (leg.accessibility === "not_accessible") {
        notAccessibleTransitLegCount += 1;
        if (!hasPerStopNotAccessible) {
          inaccessibleStationKeys.add(`leg:${legIndex}`);
        }
      } else if (leg.accessibility === "elevator_outage") {
        elevatorOutageCount += 1;
      }
      continue;
    }

    if (leg.source === "levelto") {
      const { summary, segments, warnings } = leg.route;
      walkDistanceM += summary.distanceM;
      walkDurationSec += summary.durationSec;
      totalClimbM += summary.totalClimbM;
      totalDescentM += summary.totalDescentM;
      if (segments.length > 0) {
        maxAbsGradePct =
          maxAbsGradePct === null
            ? summary.maxAbsGradePct
            : Math.max(maxAbsGradePct, summary.maxAbsGradePct);
      }
      for (const warning of warnings) {
        if (warning.code === "STAIR_SUSPECTED") {
          stairWarningCount += 1;
        }
      }
    } else if (leg.source === "google_fallback") {
      walkDistanceM += leg.distanceM;
      walkDurationSec += leg.durationSec;
      unverifiedWalkLegCount += 1;
      if (leg.reason !== "INDOOR_TRANSFER") {
        hasPartialFallback = true;
      }
    } else {
      walkDistanceM += leg.fallbackPreview.distanceM;
      walkDurationSec += leg.fallbackPreview.durationSec;
      blockedWalkLegCount += 1;
    }
  }

  const accessibilityStatus: HybridAccessibilityStatus =
    blockedWalkLegCount > 0 || notAccessibleTransitLegCount > 0
      ? "blocked"
      : hasPartialFallback || elevatorOutageCount > 0
        ? "partial"
        : "accessible";

  return {
    accessibilityStatus,
    summary: {
      totalDistanceM: walkDistanceM + transitDistanceM,
      totalDurationSec: walkDurationSec + transitDurationSec + waitDurationSec,
      walkDistanceM,
      walkDurationSec,
      transitDistanceM,
      transitDurationSec,
      waitDurationSec,
      maxAbsGradePct,
      totalClimbM,
      totalDescentM,
      stairWarningCount,
      transferCount: Math.max(0, transitLegCount - 1),
      unverifiedWalkLegCount,
      blockedWalkLegCount,
      notAccessibleTransitLegCount,
      notAccessibleStationCount: inaccessibleStationKeys.size,
      elevatorOutageCount,
    },
  };
}

async function buildHybridCandidate(
  tileSource: TileSource,
  itinerary: TransitItinerary,
  req: PlanRouteRequest,
): Promise<HybridRouteCandidate> {
  const legs: HybridRouteLeg[] = [];
  for (let i = 0; i < itinerary.legs.length; i++) {
    const leg = itinerary.legs[i]!;
    if (leg.type === "transit") {
      legs.push(leg);
      continue;
    }
    const anchors = resolveWalkLegAnchors(itinerary.legs, i, leg, req.origin, req.destination);
    const isTransferBetweenTransit =
      i > 0 &&
      i < itinerary.legs.length - 1 &&
      itinerary.legs[i - 1]?.type === "transit" &&
      itinerary.legs[i + 1]?.type === "transit";
    legs.push(await resolveWalkLeg(tileSource, leg, anchors, isTransferBetweenTransit, req));
  }

  const { accessibilityStatus, summary } = analyzeCandidateLegs(legs, itinerary.waitDurationSec);
  return {
    accessibilityStatus,
    legs,
    summary,
  };
}

async function resolveTransitFallback(
  tileSource: TileSource,
  req: PlanRouteRequest,
  straightDistanceM: number,
  reason: "NO_TRANSIT_FOUND" | "TRANSIT_UNAVAILABLE",
  transitError?: TransitProviderError,
): Promise<PlanRouteResult> {
  if (straightDistanceM <= WALK_FALLBACK_MAX_STRAIGHT_M) {
    const walk = await runRecommendedWalk(tileSource, req.origin, req.destination, req);
    return {
      kind: "walk_only",
      reason,
      straightDistanceM,
      walk,
      ...(transitError ? { transitError } : {}),
    };
  }

  return {
    kind: "unavailable",
    reason,
    straightDistanceM,
    ...(transitError ? { transitError } : {}),
  };
}

/**
 * Plan an accessible route combining Pedestrian Network walking routes and public transit.
 */
export async function planRoute(
  deps: PlanRouteDeps,
  req: PlanRouteRequest,
): Promise<PlanRouteResult> {
  const straightDistanceM = haversineM(req.origin, req.destination);

  if (straightDistanceM < HYBRID_THRESHOLD_M) {
    const walk = await runRecommendedWalk(deps.tileSource, req.origin, req.destination, req);
    return {
      kind: "walk_only",
      reason: "UNDER_THRESHOLD",
      straightDistanceM,
      walk,
    };
  }

  const transitResult = await deps.transitProvider.getTransitItineraries({
    origin: req.origin,
    destination: req.destination,
    departureTime: req.departureTime,
    arrivalTime: req.arrivalTime,
    routingPreference: req.routingPreference,
    allowedTravelModes: req.allowedTravelModes,
  });

  if (transitResult.status !== "OK") {
    return resolveTransitFallback(deps.tileSource, req, straightDistanceM, "TRANSIT_UNAVAILABLE", {
      code: transitResult.code,
      message: transitResult.message,
    });
  }

  const validItineraries = transitResult.itineraries.filter(hasTransitLeg);
  if (validItineraries.length === 0) {
    return resolveTransitFallback(deps.tileSource, req, straightDistanceM, "NO_TRANSIT_FOUND");
  }

  const deduplicatedItineraries = deduplicateItineraries(validItineraries).slice(
    0,
    MAX_HYBRID_CANDIDATES,
  );
  const candidates = await Promise.all(
    deduplicatedItineraries.map((itinerary) =>
      buildHybridCandidate(deps.tileSource, itinerary, req),
    ),
  );
  candidates.sort(compareHybridCandidates);

  return {
    kind: "hybrid",
    straightDistanceM,
    candidates,
  };
}
