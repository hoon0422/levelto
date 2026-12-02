import type { WorkZone } from "./road-work";
import type { RouteOptions } from "./route-options";

export type MobilityPresetId = "manual" | "power" | "mobility_aid";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface TileIndexEntry {
  nodes: number;
  edges: number;
  bytes: number;
}

export interface TileIndex {
  version: string;
  origin: LatLng;
  tileSizeDeg: {
    lat: number;
    lng: number;
  };
  tiles: Record<string, TileIndexEntry>;
}

export interface GraphNode {
  lat: number;
  lng: number;
  /** Bare-earth elevation in meters (NRCan HRDEM 1m DTM), with bridge interpolation. */
  z: number;
  /** Public street bench nearby (reserved; unpopulated in v1). */
  bench?: boolean;
  /** Sorted tile IDs holding incident edges when this boundary node spans >= 2 tiles. */
  edgeTiles?: string[];
}

export type SidewalkType = "both" | "one" | "none" | "crosswalk";

export interface GraphEdge {
  /** Open Toronto OBJECTID, or "{OBJECTID}:{n}" when T-split (u -> v). Never persist in DB. */
  id: string;
  u: string;
  v: string;
  /** Segment length in meters (MTM Zone 10, EPSG:2952). */
  len: number;
  name: string;
  sw: SidewalkType;
  /** Average signed Grade u -> v (%). Reverse v -> u is -gFwd. */
  gFwd: number;
  /** Peak Grade (%) across 5m sub-intervals (display/warning only; never hard-cut). */
  maxG: number;
  climbFwd: number;
  climbRev: number;
  /** Filtered outdoor OSM highway=steps proximity flag. */
  stairs: boolean;
  /** Accessible Pedestrian Signal crossing flag (PX integer join, crosswalks only). */
  aps: boolean;
  /** True when Open Toronto ROAD_TYPE is Trail. */
  trail: boolean;
  /** True when Open Toronto ROAD_TYPE is Laneway. */
  laneway: boolean;
  /** Polyline coordinates [lat, lng][]. */
  pts: [number, number][];
}

export interface GraphTile {
  tileId: string;
  nodes: Record<string, GraphNode>;
  edges: GraphEdge[];
}

export type FetchTileFn = (id: string) => Promise<GraphTile>;

export interface TileSource {
  index: TileIndex;
  getTile(id: string): Promise<GraphTile | null>;
}

export interface WalkRouteRequest {
  origin: LatLng;
  destination: LatLng;
  preset: MobilityPresetId;
  mode?: "recommended" | "shortest";
  snapRadiusM?: number;
  /**
   * Optional user-lowered inaccessible slope threshold (%). Defaults to 10%.
   * Values above 10% are clamped to 10%; negative values are clamped to 0%.
   */
  gradeLimitPct?: number;
  /** Route options from the panel; the cost choices apply to the recommended mode only. */
  options?: RouteOptions;
  /** Reported work zones for `options.avoidRoadWork`; absent when they could not be loaded. */
  workZones?: WorkZone[];
}

export type SlopeTier = "flat" | "gentle" | "steep" | "very_steep" | "inaccessible";

export interface WalkRouteSegment {
  edgeId: string;
  streetName: string;
  points: [number, number][];
  lengthM: number;
  gradePct: number;
  maxGradePct: number;
  slopeTier: SlopeTier;
  sidewalk: SidewalkType;
  flags: {
    /** Runs along a reported work zone; set only while road work is being avoided. */
    roadWork?: boolean;
    stairsSuspected: boolean;
    apsSignal: boolean;
    unpavedPossible: boolean;
    laneway?: boolean;
  };
}

export interface ElevationPoint {
  distM: number;
  elevM: number;
  gradePct: number;
  lat: number;
  lng: number;
}

export interface WalkStep {
  instruction: string;
  maneuver: "depart" | "straight" | "left" | "right" | "crosswalk" | "arrive";
  distanceM: number;
  durationSec: number;
  maxGradePct: number;
  location: LatLng;
  /** Which way to turn to enter a crosswalk step; unset when it continues straight. */
  turn?: "left" | "right";
}

export type WalkWarningCode =
  | "STAIR_SUSPECTED"
  | "STEEP_DOWNHILL"
  | "NO_SIDEWALK"
  | "SNAP_FAR"
  | "PEAK_GRADE"
  | "OVER_GRADE_LIMIT";

export interface WalkWarning {
  code: WalkWarningCode;
  severity: "info" | "warn" | "critical";
  message: string;
  location: LatLng;
}

/** One leg (start to stop, stop to stop) of a joined multi-stop route. */
export interface WalkRouteLeg {
  distanceM: number;
  durationSec: number;
}

export type WalkRouteResult =
  | {
      status: "OK";
      /** Set only while road work is being avoided: whether the City data could be checked. */
      roadWork?: "checked" | "unavailable";
      summary: {
        distanceM: number;
        durationSec: number;
        maxAbsGradePct: number;
        totalClimbM: number;
        totalDescentM: number;
        snapOriginM: number;
        snapDestM: number;
        apsCrossingCount: number;
      };
      segments: WalkRouteSegment[];
      elevationProfile: ElevationPoint[];
      steps: WalkStep[];
      warnings: WalkWarning[];
      /** Only on a route joined from several legs (see joinWalkLegs); single-destination routes have none. */
      legs?: WalkRouteLeg[];
    }
  | {
      status: "UNROUTABLE_UNDER_PRESET";
      reason: "SLOPE_LIMIT_EXCEEDED";
      diagnostic: {
        minRequiredGradePct: number;
        blockingWarnings: string[];
      };
    }
  | {
      status: "OUT_OF_COVERAGE";
      nearestNodeDistM: number | null;
    }
  | {
      status: "DISCONNECTED";
    };

export interface NearbyWalkSummary {
  status: "OK" | "UNROUTABLE_UNDER_PRESET" | "OUT_OF_COVERAGE" | "DISCONNECTED";
  distanceM?: number;
  durationSec?: number;
  maxAbsGradePct?: number;
  totalClimbM?: number;
  stairWarningCount?: number;
}

export interface TtcStopRecord {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** GTFS wheelchair_boarding: 1 accessible, 2 inaccessible, 0 unknown. */
  wb: 0 | 1 | 2;
}

export interface WashroomRecord {
  id: string;
  source: "park" | "crem";
  name: string;
  lat: number;
  lng: number;
  accessible: boolean;
  features: string[];
  status: string;
  hours?: string;
}

export type WalkRouteComparisonRequest = Omit<WalkRouteRequest, "mode">;

export type RouteComparisonReasonSeverity = "critical" | "warn" | "info";

export type RouteComparisonReasonCode =
  | "OVER_GRADE_LIMIT"
  | "STAIR_SUSPECTED"
  | "STEEP_DOWNHILL"
  | "NO_SIDEWALK"
  | "GENTLER_SLOPE"
  | "UNPAVED_TRAIL"
  | "NON_APS_CROSSING"
  | "LANEWAY_AVOIDED"
  | "SMOOTHER_ROUTE";

export interface RouteComparisonReason {
  code: RouteComparisonReasonCode;
  severity: RouteComparisonReasonSeverity;
  segmentCount: number;
  maxAbsGradePct?: number;
  affectedDistanceM?: number;
  climbSavedM?: number;
  streetNames: string[];
  location: LatLng;
  summary: string;
}

export interface ShortestSegmentHighlight {
  edgeId: string;
  streetName: string;
  points: [number, number][];
  midpoint: LatLng;
  gradePct: number;
  lengthM: number;
  issueCodes: RouteComparisonReasonCode[];
}

export interface RouteComparisonDeltas {
  distanceM: number;
  durationSec: number;
  maxAbsGradePct: number;
  totalClimbM: number;
  totalDescentM: number;
}

export interface ComparableRouteComparison {
  status: "comparable";
  isSameRoute: boolean;
  deltas: RouteComparisonDeltas;
  headline: string;
  avoidedReasons: RouteComparisonReason[];
  shortestHighlights: ShortestSegmentHighlight[];
}

export interface UnroutableReferenceComparison {
  status: "unroutable_reference";
  presetGradeLimitPct: number;
  minRequiredGradePct: number;
  blockingWarnings: string[];
  headline: string;
  shortestIssues: RouteComparisonReason[];
  shortestHighlights: ShortestSegmentHighlight[];
}

export type RouteComparison = ComparableRouteComparison | UnroutableReferenceComparison;

export interface WalkRouteWithComparisonResult {
  recommended: WalkRouteResult;
  shortest: WalkRouteResult;
  comparison: RouteComparison | null;
}
