/**
 * GTFS wheelchair_boarding values:
 * - 0: No accessibility information
 * - 1: Accessible
 * - 2: Not accessible
 */
export type WheelchairBoardingCode = 0 | 1 | 2;

export interface StaticStationEntrance {
  name: string;
  lat: number;
  lng: number;
  wheelchairBoarding: WheelchairBoardingCode;
}

export interface StaticParentStation {
  name: string;
  normalizedName: string;
  lat: number;
  lng: number;
  entrances: StaticStationEntrance[];
}

export interface StaticStop {
  name: string;
  normalizedName: string;
  lat: number;
  lng: number;
  wheelchairBoarding: WheelchairBoardingCode;
  parentStationId?: string;
}

export interface StaticStopsFile {
  schemaVersion: 1;
  parents: Record<string, StaticParentStation>;
  stops: Record<string, StaticStop>;
}

export interface StaticRoutePattern {
  directionId: 0 | 1 | null;
  headsigns: string[];
  stopIds: string[];
}

export interface StaticRouteEntry {
  routeType: number;
  routeLongName: string;
  patterns: StaticRoutePattern[];
}

export interface StaticPatternsFile {
  schemaVersion: 1;
  routes: Record<string, StaticRouteEntry>;
}

export interface GtfsRtTimeRange {
  /** Unix epoch seconds; 0 means unbounded start. */
  start: number;
  /** Unix epoch seconds; 0 means unbounded end. */
  end: number;
}

export interface GtfsRtEntitySelector {
  agencyId?: string;
  routeId?: string;
  routeType?: number;
  stopId?: string;
  directionId?: number;
}

export interface GtfsRtTranslation {
  text: string;
  language?: string;
}

export interface GtfsRtAlert {
  id: string;
  activePeriods: GtfsRtTimeRange[];
  informedEntities: GtfsRtEntitySelector[];
  cause?: number;
  effect?: number;
  headerText: string;
  headerTranslations: GtfsRtTranslation[];
}

export interface GtfsRtFeedMessage {
  headerTimestamp: number;
  gtfsRealtimeVersion?: string;
  alerts: GtfsRtAlert[];
}

export interface VerifiedElevatorAlert {
  id: string;
  stationName: string;
  stationPrefix: string;
  headerText: string;
  parentStationIds: string[];
  stopIds: string[];
  activePeriods: GtfsRtTimeRange[];
}

export type GtfsRtUnavailableReason = "FETCH_ERROR" | "HTTP_ERROR" | "TIMEOUT" | "DECODE_ERROR";

export type GtfsRtFeedResult =
  | { status: "OK"; feedTimestamp: number; alerts: GtfsRtAlert[] }
  | { status: "UNAVAILABLE"; reason: GtfsRtUnavailableReason; message: string };

export type LiveElevatorAlertsResult =
  | { status: "OK"; feedTimestamp: number; alerts: VerifiedElevatorAlert[] }
  | { status: "UNAVAILABLE"; reason: GtfsRtUnavailableReason; message: string };
