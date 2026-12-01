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
  WalkLeg,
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
    return {
      type: "walk",
      source: "google_fallback",
      reason: "INDOOR_TRANSFER",
      origin: anchors.origin,
      destination: anchors.destination,
      distanceM: rawWalk.distanceM,
      durationSec: rawWalk.durationSec,
      points: rawWalk.points,
      instructions: rawWalk.instructions,
    };
  }

  const walkResult = await routeWalk(tileSource, {
    origin: anchors.origin,
    destination: anchors.destination,
    preset: req.preset,
    mode: "recommended",
    gradeLimitPct: req.gradeLimitPct,
    snapRadiusM: req.snapRadiusM,
  });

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
    return {
      type: "walk",
      source: "google_fallback",
      reason: walkResult.status,
      origin: anchors.origin,
      destination: anchors.destination,
      distanceM: rawWalk.distanceM,
      durationSec: rawWalk.durationSec,
      points: rawWalk.points,
      instructions: rawWalk.instructions,
    };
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

function computeAccessibilityStatus(legs: HybridRouteLeg[]): HybridAccessibilityStatus {
  let hasPartialFallback = false;
  for (const leg of legs) {
    if (leg.type !== "walk") continue;
    if (leg.source === "blocked") {
      return "blocked";
    }
    if (leg.source === "google_fallback" && leg.reason !== "INDOOR_TRANSFER") {
      hasPartialFallback = true;
    }
  }
  return hasPartialFallback ? "partial" : "accessible";
}

function summarizeCandidate(legs: HybridRouteLeg[], waitDurationSec: number): HybridRouteSummary {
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

  for (const leg of legs) {
    if (leg.type === "transit") {
      transitLegCount += 1;
      transitDistanceM += leg.distanceM;
      transitDurationSec += leg.durationSec;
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
    } else {
      walkDistanceM += leg.fallbackPreview.distanceM;
      walkDurationSec += leg.fallbackPreview.durationSec;
      blockedWalkLegCount += 1;
    }
  }

  return {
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

  return {
    accessibilityStatus: computeAccessibilityStatus(legs),
    legs,
    summary: summarizeCandidate(legs, itinerary.waitDurationSec),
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
    const walk = await routeWalk(deps.tileSource, {
      origin: req.origin,
      destination: req.destination,
      preset: req.preset,
      mode: "recommended",
      gradeLimitPct: req.gradeLimitPct,
      snapRadiusM: req.snapRadiusM,
    });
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
    throw new Error(`Transit status ${transitResult.status} handling is outside Ticket 01 scope`);
  }

  const validItineraries = transitResult.itineraries.filter(hasTransitLeg);
  if (validItineraries.length === 0) {
    throw new Error("No valid transit itineraries fallback handling is outside Ticket 01 scope");
  }

  const candidates = await Promise.all(
    validItineraries.map((itinerary) => buildHybridCandidate(deps.tileSource, itinerary, req)),
  );

  return {
    kind: "hybrid",
    straightDistanceM,
    candidates,
  };
}
