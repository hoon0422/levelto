import {
  ACTIVE_STEP_COLOR,
  SLOPE_STYLES,
  START_RING_COLOR,
  TRANSIT_COLOR,
  UNVERIFIED_WALK_COLOR,
  fadeToWhite,
  segmentLabel,
  segmentMidpoint,
} from "@/components/routing/slopeStyle";
import { formatDistance } from "@/components/routing/format";
import type { HybridRouteCandidate } from "@/lib/routing";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import {
  classifyVehicleType,
  transitLineColors,
  type TransitVehicleKind,
} from "@/lib/routing-client/hybridTransitView";
import type { LatLng, SlopeTier } from "@/lib/routing/types";

export interface HybridActiveStepInput {
  legIndex: number;
  segmentIds: string[];
  label: string;
}

export interface HybridMapBounds {
  south: number;
  north: number;
  west: number;
  east: number;
}

export interface HybridWalkSegmentOverlay {
  legIndex: number;
  edgeId: string;
  path: LatLng[];
  slopeTier: SlopeTier;
  color: string;
  weight: number;
  casingWeight: number;
  dash: { scale: number; repeatPx: number } | null;
  zIndex: number;
  active: boolean;
  stairsSuspected: boolean;
}

export interface HybridSegmentCallout {
  legIndex: number;
  edgeId: string;
  position: LatLng;
  text: string;
  slopeTier: SlopeTier;
  stairsSuspected: boolean;
}

export interface HybridStairHazard {
  legIndex: number;
  edgeId: string;
  position: LatLng;
}

export interface HybridTransitLegOverlay {
  legIndex: number;
  path: LatLng[];
  color: string;
  weight: number;
  casingWeight: number;
  zIndex: number;
  departurePosition: LatLng | null;
  arrivalPosition: LatLng | null;
  vehicleBoxPosition: LatLng | null;
  vehicleKind: TransitVehicleKind;
  badgeLabel: string;
  lineColor: string;
  lineTextColor: string;
  borderColor: string;
  dimmed: boolean;
}

export interface HybridIntermediateStopMarker {
  legIndex: number;
  name: string;
  position: LatLng;
  color: string;
}

export interface HybridFallbackWalkOverlay {
  legIndex: number;
  path: LatLng[];
  color: string;
  weight: number;
  casingWeight: number;
  dash: { scale: number; repeatPx: number };
  zIndex: number;
  callout: { position: LatLng; text: string } | null;
}

export interface HybridBlockedWalkOverlay {
  legIndex: number;
  path: LatLng[];
  color: string;
  weight: number;
  casingWeight: number;
  dash: { scale: number; repeatPx: number } | null;
  zIndex: number;
  markerPosition: LatLng | null;
  callout: { position: LatLng; text: string } | null;
}

export interface HybridActiveStepCallout {
  position: LatLng;
  label: string;
  backgroundColor: string;
  textColor: string;
}

export interface HybridLegendFlags {
  hasFallbackWalk: boolean;
  hasStairs: boolean;
  hasBlocked: boolean;
}

export interface HybridMapModel {
  fitKey: string | null;
  bounds: HybridMapBounds | null;
  walkSegments: HybridWalkSegmentOverlay[];
  segmentCallouts: HybridSegmentCallout[];
  stairHazards: HybridStairHazard[];
  transitLegs: HybridTransitLegOverlay[];
  intermediateStopMarkers: HybridIntermediateStopMarker[];
  fallbackWalks: HybridFallbackWalkOverlay[];
  blockedWalks: HybridBlockedWalkOverlay[];
  activeStepCallout: HybridActiveStepCallout | null;
  startRingColor: string;
  endpoints: {
    origin: { name: string; location: LatLng };
    destination: { name: string; location: LatLng };
  };
  legendFlags: HybridLegendFlags;
}

/** Derive route-level legend visibility flags from one selected HybridRouteCandidate. */
export function hybridLegendFlags(candidate: HybridRouteCandidate): HybridLegendFlags {
  let hasFallbackWalk = false;
  let hasStairs = false;
  let hasBlocked = false;

  for (const leg of candidate.legs) {
    if (leg.type !== "walk") continue;
    if (leg.source === "google_fallback") {
      hasFallbackWalk = true;
    } else if (leg.source === "blocked") {
      hasBlocked = true;
    } else if (
      leg.route.segments.some((s) => s.flags.stairsSuspected) ||
      leg.route.warnings.some((w) => w.code === "STAIR_SUSPECTED")
    ) {
      hasStairs = true;
    }
  }

  return { hasFallbackWalk, hasStairs, hasBlocked };
}

/** Build a pure, SDK-free map overlay model for a single selected HybridRouteCandidate. */
export function buildHybridMapModel({
  candidate,
  expandedTransitLegs,
  activeStep = null,
  endpoints,
  fitKey = null,
}: {
  candidate: HybridRouteCandidate;
  expandedTransitLegs: number[];
  activeStep: HybridActiveStepInput | null;
  endpoints: Pick<RouteEndpoints, "origin" | "destination">;
  fitKey?: string | null;
}): HybridMapModel {
  const stepMode = Boolean(activeStep);
  const walkSegments: HybridWalkSegmentOverlay[] = [];
  const segmentCallouts: HybridSegmentCallout[] = [];
  const stairHazards: HybridStairHazard[] = [];
  const transitLegs: HybridTransitLegOverlay[] = [];
  const intermediateStopMarkers: HybridIntermediateStopMarker[] = [];
  const fallbackWalks: HybridFallbackWalkOverlay[] = [];
  const blockedWalks: HybridBlockedWalkOverlay[] = [];
  let activeStepCallout: HybridActiveStepCallout | null = null;
  let bounds: HybridMapBounds | null = null;

  const extendBounds = (pts: [number, number][]) => {
    for (const [lat, lng] of pts) {
      if (!bounds) {
        bounds = { south: lat, north: lat, west: lng, east: lng };
      } else {
        if (lat < bounds.south) bounds.south = lat;
        if (lat > bounds.north) bounds.north = lat;
        if (lng < bounds.west) bounds.west = lng;
        if (lng > bounds.east) bounds.east = lng;
      }
    }
  };

  candidate.legs.forEach((leg, legIndex) => {
    if (leg.type === "transit") {
      extendBounds(leg.points);
      const path = leg.points.map(([lat, lng]) => ({ lat, lng }));
      const departurePosition = leg.departureStop.location ?? (path.length > 0 ? path[0]! : null);
      const arrivalPosition =
        leg.arrivalStop.location ?? (path.length > 0 ? path[path.length - 1]! : null);
      const vehicleBoxPosition =
        leg.points.length > 0
          ? segmentMidpoint(leg.points)
          : departurePosition && arrivalPosition
            ? {
                lat: (departurePosition.lat + arrivalPosition.lat) / 2,
                lng: (departurePosition.lng + arrivalPosition.lng) / 2,
              }
            : (departurePosition ?? arrivalPosition);
      const { backgroundColor: lineColor, textColor: lineTextColor } = transitLineColors(leg.line);
      const transitColor = stepMode ? fadeToWhite(TRANSIT_COLOR) : TRANSIT_COLOR;

      transitLegs.push({
        legIndex,
        path,
        color: transitColor,
        weight: 6,
        casingWeight: 10,
        zIndex: 2,
        departurePosition,
        arrivalPosition,
        vehicleBoxPosition,
        vehicleKind: classifyVehicleType(leg.line.vehicleType),
        badgeLabel: leg.line.shortName?.trim() || leg.line.name,
        lineColor: stepMode ? fadeToWhite(lineColor) : lineColor,
        lineTextColor,
        borderColor: stepMode ? fadeToWhite(START_RING_COLOR) : START_RING_COLOR,
        dimmed: stepMode,
      });

      if (expandedTransitLegs.includes(legIndex) && leg.intermediateStops) {
        for (const stop of leg.intermediateStops) {
          intermediateStopMarkers.push({
            legIndex,
            name: stop.name,
            position: stop.location,
            color: transitColor,
          });
        }
      }
      return;
    }

    if (leg.source === "google_fallback") {
      extendBounds(leg.points);
      const path = leg.points.map(([lat, lng]) => ({ lat, lng }));
      const mid =
        leg.points.length > 0
          ? segmentMidpoint(leg.points)
          : {
              lat: (leg.origin.lat + leg.destination.lat) / 2,
              lng: (leg.origin.lng + leg.destination.lng) / 2,
            };
      const dist = formatDistance(leg.distanceM);
      const text =
        leg.reason === "INDOOR_TRANSFER"
          ? `Indoor transfer · ~${dist}`
          : `Unverified walk · ${dist}`;

      fallbackWalks.push({
        legIndex,
        path,
        color: stepMode ? fadeToWhite(UNVERIFIED_WALK_COLOR) : UNVERIFIED_WALK_COLOR,
        weight: 5,
        casingWeight: 9,
        dash: { scale: 3, repeatPx: 12 },
        zIndex: 2,
        callout: stepMode ? null : { position: mid, text },
      });
      return;
    }

    if (leg.source === "blocked") {
      extendBounds(leg.fallbackPreview.points);
      const style = SLOPE_STYLES.inaccessible;
      const path = leg.fallbackPreview.points.map(([lat, lng]) => ({ lat, lng }));
      const mid =
        leg.fallbackPreview.points.length > 0
          ? segmentMidpoint(leg.fallbackPreview.points)
          : {
              lat: (leg.origin.lat + leg.destination.lat) / 2,
              lng: (leg.origin.lng + leg.destination.lng) / 2,
            };
      const pct = Number(leg.diagnostic.minRequiredGradePct.toFixed(1));

      blockedWalks.push({
        legIndex,
        path,
        color: stepMode ? fadeToWhite(style.color) : style.color,
        weight: style.weight,
        casingWeight: style.weight + 4,
        dash: style.dash,
        zIndex: 2,
        markerPosition: stepMode ? null : mid,
        callout: stepMode ? null : { position: mid, text: `Walk blocked · ${pct}%` },
      });
      return;
    }

    for (const seg of leg.route.segments) {
      extendBounds(seg.points);
      const style = SLOPE_STYLES[seg.slopeTier];
      const active =
        !stepMode ||
        (activeStep?.legIndex === legIndex && activeStep.segmentIds.includes(seg.edgeId));
      const path = seg.points.map(([lat, lng]) => ({ lat, lng }));
      walkSegments.push({
        legIndex,
        edgeId: seg.edgeId,
        path,
        slopeTier: seg.slopeTier,
        color: active ? style.color : fadeToWhite(style.color),
        weight: style.weight,
        casingWeight: active && stepMode ? style.weight + 6 : style.weight + 4,
        dash: style.dash,
        zIndex: active && stepMode ? 4 : 2,
        active,
        stairsSuspected: seg.flags.stairsSuspected,
      });

      if (
        stepMode &&
        activeStep &&
        !activeStepCallout &&
        activeStep.legIndex === legIndex &&
        activeStep.segmentIds.includes(seg.edgeId) &&
        seg.points.length > 0
      ) {
        activeStepCallout = {
          position: segmentMidpoint(seg.points),
          label: activeStep.label,
          backgroundColor: ACTIVE_STEP_COLOR,
          textColor: "#ffffff",
        };
      }

      if (!stepMode && seg.points.length > 0) {
        const mid = segmentMidpoint(seg.points);
        const text = segmentLabel(seg);
        if (text) {
          segmentCallouts.push({
            legIndex,
            edgeId: seg.edgeId,
            position: mid,
            text,
            slopeTier: seg.slopeTier,
            stairsSuspected: seg.flags.stairsSuspected,
          });
        }
        if (seg.flags.stairsSuspected) {
          stairHazards.push({
            legIndex,
            edgeId: seg.edgeId,
            position: mid,
          });
        }
      }
    }
  });

  return {
    fitKey,
    bounds,
    walkSegments,
    segmentCallouts,
    stairHazards,
    transitLegs,
    intermediateStopMarkers,
    fallbackWalks,
    blockedWalks,
    activeStepCallout,
    startRingColor: START_RING_COLOR,
    endpoints: {
      origin: { name: endpoints.origin.name, location: endpoints.origin.location },
      destination: { name: endpoints.destination.name, location: endpoints.destination.location },
    },
    legendFlags: hybridLegendFlags(candidate),
  };
}
