import type { LatLng, MobilityPresetId, TileSource, WalkRouteResult } from "./types";

export type OkWalkRoute = Extract<WalkRouteResult, { status: "OK" }>;

export const TRANSIT_ROUTING_PREFERENCES = ["LESS_WALKING", "FEWER_TRANSFERS"] as const;
export type TransitRoutingPreference = (typeof TRANSIT_ROUTING_PREFERENCES)[number];

export const TRANSIT_TRAVEL_MODES = ["BUS", "SUBWAY", "TRAIN", "LIGHT_RAIL", "RAIL"] as const;
export type TransitTravelMode = (typeof TRANSIT_TRAVEL_MODES)[number];

export type TransitLegAccessibility =
  "accessible" | "not_accessible" | "elevator_outage" | "unknown";

export interface TransitStationEntrance {
  name: string;
  location: LatLng;
  wheelchairBoarding?: "accessible" | "not_accessible" | "unknown";
}

export interface TransitIntermediateStop {
  name: string;
  location: LatLng;
}

export interface TransitElevatorAlert {
  stationName: string;
  headerText: string;
  activePeriodStart?: number;
  activePeriodEnd?: number;
}

export interface TransitStopInfo {
  name: string;
  location: LatLng | null;
  timeIso?: string;
  timeText?: string;
  entrances?: TransitStationEntrance[];
  accessibility?: TransitLegAccessibility;
  elevatorAlerts?: TransitElevatorAlert[];
}

export interface TransitLineInfo {
  name: string;
  shortName?: string;
  color?: string;
  textColor?: string;
  vehicleType: string;
  agencyName?: string;
  headsign?: string;
}

export interface TransitLeg {
  type: "transit";
  departureStop: TransitStopInfo;
  arrivalStop: TransitStopInfo;
  line: TransitLineInfo;
  stopCount: number;
  distanceM: number;
  durationSec: number;
  /** Decoded path coordinates [lat, lng][], matching WalkRouteSegment.points. */
  points: [number, number][];
  /** Wheelchair accessibility status of this Transit Leg (boarding, alighting, and live elevator status). */
  accessibility: TransitLegAccessibility;
  intermediateStops?: TransitIntermediateStop[];
  elevatorAlerts?: TransitElevatorAlert[];
}

export interface RawWalkLeg {
  type: "walk";
  startLocation: LatLng;
  endLocation: LatLng;
  distanceM: number;
  durationSec: number;
  points: [number, number][];
  instructions: string[];
}

export type TransitItineraryLeg = RawWalkLeg | TransitLeg;

export interface TransitItinerary {
  legs: TransitItineraryLeg[];
  waitDurationSec: number;
  totalDistanceM: number;
  totalDurationSec: number;
}

export interface TransitProviderRequest {
  origin: LatLng;
  destination: LatLng;
  departureTime?: string;
  arrivalTime?: string;
  routingPreference?: TransitRoutingPreference;
  allowedTravelModes?: TransitTravelMode[];
}

export interface TransitProviderError {
  code: string;
  message: string;
}

export type TransitProviderResult =
  | { status: "OK"; itineraries: TransitItinerary[] }
  | { status: "UNAVAILABLE"; code: string; message: string };

export interface TransitProvider {
  getTransitItineraries(req: TransitProviderRequest): Promise<TransitProviderResult>;
}

export type WalkLegFallbackReason = "OUT_OF_COVERAGE" | "DISCONNECTED" | "INDOOR_TRANSFER";

export type WalkLeg =
  | {
      type: "walk";
      source: "levelto";
      origin: LatLng;
      destination: LatLng;
      route: OkWalkRoute;
    }
  | {
      type: "walk";
      source: "google_fallback";
      reason: WalkLegFallbackReason;
      origin: LatLng;
      destination: LatLng;
      distanceM: number;
      durationSec: number;
      points: [number, number][];
      instructions: string[];
    }
  | {
      type: "walk";
      source: "blocked";
      reason: "SLOPE_LIMIT_EXCEEDED";
      origin: LatLng;
      destination: LatLng;
      diagnostic: {
        minRequiredGradePct: number;
        blockingWarnings: string[];
      };
      fallbackPreview: {
        distanceM: number;
        durationSec: number;
        points: [number, number][];
      };
    };

export type HybridRouteLeg = WalkLeg | TransitLeg;

export type HybridAccessibilityStatus = "accessible" | "partial" | "blocked";

export interface HybridRouteSummary {
  totalDistanceM: number;
  totalDurationSec: number;
  walkDistanceM: number;
  walkDurationSec: number;
  transitDistanceM: number;
  transitDurationSec: number;
  waitDurationSec: number;
  maxAbsGradePct: number | null;
  totalClimbM: number;
  totalDescentM: number;
  stairWarningCount: number;
  transferCount: number;
  unverifiedWalkLegCount: number;
  blockedWalkLegCount: number;
  notAccessibleTransitLegCount: number;
  notAccessibleStationCount?: number;
  elevatorOutageCount: number;
}

export interface HybridRouteCandidate {
  accessibilityStatus: HybridAccessibilityStatus;
  legs: HybridRouteLeg[];
  summary: HybridRouteSummary;
}

export interface PlanRouteDeps {
  tileSource: TileSource;
  transitProvider: TransitProvider;
}

export interface PlanRouteRequest {
  origin: LatLng;
  destination: LatLng;
  preset: MobilityPresetId;
  gradeLimitPct?: number;
  snapRadiusM?: number;
  departureTime?: string;
  arrivalTime?: string;
  routingPreference?: TransitRoutingPreference;
  allowedTravelModes?: TransitTravelMode[];
}

export type PlanRouteResult =
  | {
      kind: "walk_only";
      reason: "UNDER_THRESHOLD" | "NO_TRANSIT_FOUND" | "TRANSIT_UNAVAILABLE";
      straightDistanceM: number;
      walk: WalkRouteResult;
      transitError?: TransitProviderError;
    }
  | {
      kind: "hybrid";
      straightDistanceM: number;
      candidates: HybridRouteCandidate[];
    }
  | {
      kind: "unavailable";
      reason: "NO_TRANSIT_FOUND" | "TRANSIT_UNAVAILABLE";
      straightDistanceM: number;
      transitError?: TransitProviderError;
    };
