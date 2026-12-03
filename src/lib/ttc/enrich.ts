import { haversineM, projectPointOntoPolyline } from "@/lib/routing/geo";
import type {
  RawWalkLeg,
  TransitElevatorAlert,
  TransitIntermediateStop,
  TransitItinerary,
  TransitItineraryLeg,
  TransitLeg,
  TransitLegAccessibility,
  TransitStationEntrance,
  TransitStopInfo,
} from "@/lib/routing/hybrid-types";
import { getLiveElevatorAlerts, type GtfsRtElevatorClient } from "./gtfs-rt";
import {
  extractRouteShortNameCandidates,
  getStationNameAliases,
  normalizeStopName,
  tokenizeStopName,
} from "./normalize";
import {
  getTtcStaticData,
  type TtcStaticData,
  type TtcStaticStore,
  type TtcStaticStoreResult,
} from "./static-store";
import type {
  GtfsRtTimeRange,
  LiveElevatorAlertsResult,
  StaticRouteEntry,
  StaticStop,
  StaticStopsFile,
  VerifiedElevatorAlert,
  WheelchairBoardingCode,
} from "./types";

const TTC_AGENCY_RE = /\b(?:ttc|toronto\s+transit\s+commission)\b/i;
const TTC_LRT_ROUTE_KEYS = new Set(["5", "6"]);
const TTC_LRT_NAME_RE = /\b(?:line\s+[56]|lrt)\b/i;
const GTFS_ROUTE_TYPE_SUBWAY = 1;
const GTFS_ROUTE_TYPE_BUS = 3;
const WHEELCHAIR_BOARDING = {
  UNKNOWN: 0,
  ACCESSIBLE: 1,
  NOT_ACCESSIBLE: 2,
} as const satisfies Record<string, WheelchairBoardingCode>;
const SUBWAY_LRT_VEHICLE_TYPES = new Set([
  "SUBWAY",
  "LIGHT_RAIL",
  "HEAVY_RAIL",
  "METRO_RAIL",
  "MONORAIL",
  "RAIL",
]);

const SUBWAY_RADIUS_M = 300;
const SURFACE_RADIUS_M = 150;
const SUBWAY_TOKEN_CONTAIN_RADIUS_M = 200;
const SURFACE_TOKEN_CONTAIN_RADIUS_M = 80;
const SURFACE_PROXIMITY_RADIUS_M = 60;
const POLYLINE_MAX_MEAN_DIST_M = 120;
const POLYLINE_MIN_MARGIN_M = 30;

export interface EnrichTransitItinerariesDeps {
  staticStore?: Pick<TtcStaticStore, "getData"> | (() => Promise<TtcStaticStoreResult>);
  liveAlertsClient?:
    | Pick<GtfsRtElevatorClient, "getAlertsForStops">
    | ((stops: StaticStopsFile) => Promise<LiveElevatorAlertsResult>);
  now?: () => number;
}

interface MatchedStop {
  stopId: string;
  stop: StaticStop;
  distM: number;
}

function isTtcAgency(agencyName?: string): boolean {
  return Boolean(agencyName && TTC_AGENCY_RE.test(agencyName));
}

function cloneWalkLeg(leg: RawWalkLeg): RawWalkLeg {
  return {
    ...leg,
    startLocation: { ...leg.startLocation },
    endLocation: { ...leg.endLocation },
    points: leg.points.map(([lat, lng]) => [lat, lng]),
    instructions: [...leg.instructions],
  };
}

function cloneStopInfo(stop: TransitStopInfo): TransitStopInfo {
  return {
    ...stop,
    location: stop.location ? { ...stop.location } : null,
    ...(stop.entrances
      ? {
          entrances: stop.entrances.map((entrance) => ({
            ...entrance,
            location: { ...entrance.location },
          })),
        }
      : {}),
    ...(stop.elevatorAlerts
      ? {
          elevatorAlerts: stop.elevatorAlerts.map((a) => ({ ...a })),
        }
      : {}),
  };
}

function cloneTransitLeg(leg: TransitLeg): TransitLeg {
  return {
    ...leg,
    departureStop: cloneStopInfo(leg.departureStop),
    arrivalStop: cloneStopInfo(leg.arrivalStop),
    line: { ...leg.line },
    points: leg.points.map(([lat, lng]) => [lat, lng]),
    ...(leg.intermediateStops
      ? {
          intermediateStops: leg.intermediateStops.map((s) => ({
            ...s,
            location: { ...s.location },
          })),
        }
      : {}),
    ...(leg.elevatorAlerts
      ? {
          elevatorAlerts: leg.elevatorAlerts.map((a) => ({ ...a })),
        }
      : {}),
  };
}

function cloneItinerary(itinerary: TransitItinerary): TransitItinerary {
  return {
    ...itinerary,
    legs: itinerary.legs.map((leg): TransitItineraryLeg =>
      leg.type === "walk" ? cloneWalkLeg(leg) : cloneTransitLeg(leg),
    ),
  };
}

async function resolveStaticData(
  dep?: EnrichTransitItinerariesDeps["staticStore"],
): Promise<TtcStaticData | null> {
  try {
    const result =
      typeof dep === "function"
        ? await dep()
        : dep
          ? await dep.getData()
          : await getTtcStaticData();
    return result.status === "OK" ? result.data : null;
  } catch {
    return null;
  }
}

async function resolveLiveAlerts(
  dep: EnrichTransitItinerariesDeps["liveAlertsClient"],
  stops: StaticStopsFile,
): Promise<LiveElevatorAlertsResult> {
  try {
    return typeof dep === "function"
      ? await dep(stops)
      : dep
        ? await dep.getAlertsForStops(stops)
        : await getLiveElevatorAlerts(stops);
  } catch (err) {
    return {
      status: "UNAVAILABLE",
      reason: "FETCH_ERROR",
      message: err instanceof Error ? err.message : "Failed to load live elevator alerts",
    };
  }
}

function matchRoute(
  leg: TransitLeg,
  data: TtcStaticData,
): { routeKey: string; entry?: StaticRouteEntry } | null {
  const candidates = extractRouteShortNameCandidates(leg.line);
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(data.patterns.routes, candidate)) {
      return { routeKey: candidate, entry: data.patterns.routes[candidate] };
    }
    if (data.routeStopIds.has(candidate)) {
      return { routeKey: candidate };
    }
  }
  return null;
}

function isSubwayOrLrtLeg(
  leg: TransitLeg,
  routeKey: string | null,
  routeEntry?: StaticRouteEntry,
): boolean {
  const vehicleType = leg.line.vehicleType.trim().toUpperCase();
  if (SUBWAY_LRT_VEHICLE_TYPES.has(vehicleType)) {
    return true;
  }
  if (routeEntry?.routeType === GTFS_ROUTE_TYPE_SUBWAY) {
    return true;
  }
  if (
    routeKey &&
    TTC_LRT_ROUTE_KEYS.has(routeKey.trim().toUpperCase()) &&
    routeEntry?.routeType !== GTFS_ROUTE_TYPE_BUS &&
    vehicleType !== "BUS"
  ) {
    return true;
  }
  if (routeEntry?.routeLongName && TTC_LRT_NAME_RE.test(routeEntry.routeLongName)) {
    return true;
  }
  if (leg.line.name && TTC_LRT_NAME_RE.test(leg.line.name)) {
    return true;
  }
  return false;
}

function isTokenSubset(smaller: Set<string>, larger: Set<string>): boolean {
  if (smaller.size === 0 || larger.size === 0) return false;
  for (const token of smaller) {
    if (!larger.has(token)) return false;
  }
  return true;
}

function countTokenOverlap(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const token of a) {
    if (b.has(token)) count++;
  }
  return count;
}

interface CandidateStopInfo {
  stopId: string;
  stop: StaticStop;
  distM: number;
  aliases: string[];
  stopTokens: Set<string>;
  parentTokens: Set<string>;
}

function buildCandidatesInRadius(
  location: { lat: number; lng: number },
  stopIds: Iterable<string>,
  stopsFile: StaticStopsFile,
  maxRadiusM: number,
): CandidateStopInfo[] {
  const candidates: CandidateStopInfo[] = [];
  for (const stopId of stopIds) {
    const stop = stopsFile.stops[stopId];
    if (!stop) continue;
    const distM = haversineM(location, { lat: stop.lat, lng: stop.lng });
    if (distM > maxRadiusM) continue;

    const parent = stop.parentStationId ? stopsFile.parents[stop.parentStationId] : undefined;
    const aliases = [...getStationNameAliases(stop.normalizedName || stop.name)];
    if (parent) {
      aliases.push(...getStationNameAliases(parent.normalizedName || parent.name));
    }

    candidates.push({
      stopId,
      stop,
      distM,
      aliases,
      stopTokens: new Set(tokenizeStopName(stop.normalizedName || stop.name)),
      parentTokens: parent
        ? new Set(tokenizeStopName(parent.normalizedName || parent.name))
        : new Set(),
    });
  }
  return candidates;
}

function pickBestCandidate(
  candidates: CandidateStopInfo[],
  googleVariants: Set<string>,
  googleTokens: Set<string>,
  isSubwayOrLrt: boolean,
  allowHeuristicTiers: boolean,
): MatchedStop | null {
  if (candidates.length === 0) return null;

  // Tier 1: Exact normalized name / parent station name / official alias + shortest distance
  let tier1Best: CandidateStopInfo | null = null;
  for (const c of candidates) {
    if (c.aliases.some((alias) => googleVariants.has(alias))) {
      if (
        !tier1Best ||
        c.distM < tier1Best.distM ||
        (c.distM === tier1Best.distM && c.stopId < tier1Best.stopId)
      ) {
        tier1Best = c;
      }
    }
  }
  if (tier1Best) {
    return { stopId: tier1Best.stopId, stop: tier1Best.stop, distM: tier1Best.distM };
  }

  if (!allowHeuristicTiers) {
    return null;
  }

  // Tier 2: Token containment (<= 200m subway/LRT, <= 80m surface) + shortest distance
  const containRadiusM = isSubwayOrLrt
    ? SUBWAY_TOKEN_CONTAIN_RADIUS_M
    : SURFACE_TOKEN_CONTAIN_RADIUS_M;
  let tier2Best: CandidateStopInfo | null = null;
  let tier2Overlap = -1;
  for (const c of candidates) {
    if (c.distM > containRadiusM) continue;
    const matchesStop =
      isTokenSubset(googleTokens, c.stopTokens) || isTokenSubset(c.stopTokens, googleTokens);
    const matchesParent =
      isTokenSubset(googleTokens, c.parentTokens) || isTokenSubset(c.parentTokens, googleTokens);
    if (!matchesStop && !matchesParent) continue;

    const overlap = Math.max(
      countTokenOverlap(googleTokens, c.stopTokens),
      countTokenOverlap(googleTokens, c.parentTokens),
    );
    if (
      !tier2Best ||
      c.distM < tier2Best.distM ||
      (c.distM === tier2Best.distM && overlap > tier2Overlap) ||
      (c.distM === tier2Best.distM && overlap === tier2Overlap && c.stopId < tier2Best.stopId)
    ) {
      tier2Best = c;
      tier2Overlap = overlap;
    }
  }
  if (tier2Best) {
    return { stopId: tier2Best.stopId, stop: tier2Best.stop, distM: tier2Best.distM };
  }

  // Tier 3: Surface only within 60m — unique route stop OR max token overlap + nearest
  if (!isSubwayOrLrt) {
    const within60 = candidates.filter((c) => c.distM <= SURFACE_PROXIMITY_RADIUS_M);
    if (within60.length === 1) {
      const only = within60[0];
      return { stopId: only.stopId, stop: only.stop, distM: only.distM };
    }
    if (within60.length > 1) {
      let tier3Best: CandidateStopInfo | null = null;
      let tier3Overlap = -1;
      for (const c of within60) {
        const overlap = Math.max(
          countTokenOverlap(googleTokens, c.stopTokens),
          countTokenOverlap(googleTokens, c.parentTokens),
        );
        if (
          !tier3Best ||
          overlap > tier3Overlap ||
          (overlap === tier3Overlap && c.distM < tier3Best.distM) ||
          (overlap === tier3Overlap && c.distM === tier3Best.distM && c.stopId < tier3Best.stopId)
        ) {
          tier3Best = c;
          tier3Overlap = overlap;
        }
      }
      if (tier3Best) {
        return { stopId: tier3Best.stopId, stop: tier3Best.stop, distM: tier3Best.distM };
      }
    }
  }

  return null;
}

function matchStop(
  stop: TransitStopInfo,
  routeKey: string | null,
  isSubwayOrLrt: boolean,
  data: TtcStaticData,
): MatchedStop | null {
  if (!stop.location) return null;
  const googleNorm = normalizeStopName(stop.name);
  const googleVariants = new Set(getStationNameAliases(googleNorm));
  const googleTokens = new Set(tokenizeStopName(stop.name));
  const maxRadiusM = isSubwayOrLrt ? SUBWAY_RADIUS_M : SURFACE_RADIUS_M;

  // Primary: routeStopIds pool with all 3 tiers
  const poolIds = routeKey ? data.routeStopIds.get(routeKey.toUpperCase()) : undefined;
  if (poolIds && poolIds.size > 0) {
    const routeCandidates = buildCandidatesInRadius(stop.location, poolIds, data.stops, maxRadiusM);
    const routeMatch = pickBestCandidate(
      routeCandidates,
      googleVariants,
      googleTokens,
      isSubwayOrLrt,
      true,
    );
    if (routeMatch) return routeMatch;
  }

  // Limited global fallback: exact normalized name / parent name / alias only
  if (googleVariants.size === 0) return null;
  const globalCandidates = buildCandidatesInRadius(
    stop.location,
    Object.keys(data.stops.stops),
    data.stops,
    maxRadiusM,
  );
  return pickBestCandidate(globalCandidates, googleVariants, googleTokens, isSubwayOrLrt, false);
}

function parseIsoEpoch(timeIso?: string): number | null {
  if (!timeIso) return null;
  const ms = Date.parse(timeIso);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}

type ActivePeriodMatch = { matched: true; period?: GtfsRtTimeRange } | { matched: false };

function findMatchingActivePeriod(
  periods: readonly GtfsRtTimeRange[],
  legEpoch: number,
): ActivePeriodMatch {
  if (periods.length === 0) return { matched: true };
  for (const period of periods) {
    const startOk = period.start === 0 || period.start <= legEpoch;
    const endOk = period.end === 0 || legEpoch <= period.end;
    if (startOk && endOk) {
      return { matched: true, period };
    }
  }
  return { matched: false };
}

function buildAlertsByParent(
  alerts: readonly VerifiedElevatorAlert[],
): Map<string, VerifiedElevatorAlert[]> {
  const byParent = new Map<string, VerifiedElevatorAlert[]>();
  for (const alert of alerts) {
    for (const parentId of alert.parentStationIds) {
      let list = byParent.get(parentId);
      if (!list) {
        list = [];
        byParent.set(parentId, list);
      }
      list.push(alert);
    }
  }
  return byParent;
}

function collectStopElevatorAlerts(
  stop: StaticStop | null,
  info: TransitStopInfo,
  nowEpoch: number,
  alertsByParent: Map<string, VerifiedElevatorAlert[]>,
): TransitElevatorAlert[] {
  const parentId = stop?.parentStationId;
  if (!parentId) return [];
  const candidates = alertsByParent.get(parentId);
  if (!candidates || candidates.length === 0) return [];

  const out: TransitElevatorAlert[] = [];
  const seen = new Set<string>();
  const legEpoch = parseIsoEpoch(info.timeIso) ?? nowEpoch;
  for (const alert of candidates) {
    const match = findMatchingActivePeriod(alert.activePeriods, legEpoch);
    if (!match.matched) continue;

    const dedupKey = `${alert.stationName}\0${alert.headerText}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    out.push({
      stationName: alert.stationName,
      headerText: alert.headerText,
      ...(match.period
        ? {
            activePeriodStart: match.period.start,
            activePeriodEnd: match.period.end,
          }
        : {}),
    });
  }

  return out;
}

function mergeUniqueAlerts(
  ...groups: ReadonlyArray<readonly TransitElevatorAlert[]>
): TransitElevatorAlert[] {
  const out: TransitElevatorAlert[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const alert of group) {
      const dedupKey = `${alert.stationName}\0${alert.headerText}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      out.push(alert);
    }
  }
  return out;
}

function matchesStopOrParent(
  patternStopId: string,
  target: MatchedStop,
  stops: Record<string, StaticStop>,
): boolean {
  if (patternStopId === target.stopId) return true;
  const targetParentId = target.stop.parentStationId;
  if (!targetParentId) return false;
  return stops[patternStopId]?.parentStationId === targetParentId;
}

function toIntermediateStop(
  stopId: string,
  stopsFile: StaticStopsFile,
): TransitIntermediateStop | null {
  const stop = stopsFile.stops[stopId];
  if (!stop) return null;
  const parent = stop.parentStationId ? stopsFile.parents[stop.parentStationId] : undefined;
  return {
    name: parent ? parent.name : stop.name,
    location: { lat: stop.lat, lng: stop.lng },
  };
}

interface IntermediateSequenceCandidate {
  stops: TransitIntermediateStop[];
  headsigns: Set<string>;
}

function tokenizeHeadsign(raw: string): Set<string> {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return new Set(cleaned ? cleaned.split(/\s+/) : []);
}

function narrowByHeadsign(
  candidates: IntermediateSequenceCandidate[],
  legHeadsign: string | undefined,
): IntermediateSequenceCandidate[] {
  if (!legHeadsign?.trim()) return candidates;
  const legTokens = tokenizeHeadsign(legHeadsign);
  if (legTokens.size === 0) return candidates;

  let maxOverlap = 0;
  const scored = candidates.map((candidate) => {
    let best = 0;
    for (const h of candidate.headsigns) {
      const overlap = countTokenOverlap(legTokens, tokenizeHeadsign(h));
      if (overlap > best) best = overlap;
    }
    if (best > maxOverlap) maxOverlap = best;
    return { candidate, overlap: best };
  });

  if (maxOverlap === 0) return candidates;
  return scored.filter((item) => item.overlap === maxOverlap).map((item) => item.candidate);
}

function pickByPolylineProximity(
  candidates: IntermediateSequenceCandidate[],
  points: [number, number][],
): TransitIntermediateStop[] | undefined {
  if (points.length === 0) return undefined;

  const scored = candidates
    .map((candidate) => {
      if (candidate.stops.length === 0) {
        return { stops: candidate.stops, meanDistM: Infinity };
      }
      const totalDistM = candidate.stops.reduce(
        (sum, st) => sum + projectPointOntoPolyline(st.location, points).distanceM,
        0,
      );
      return {
        stops: candidate.stops,
        meanDistM: totalDistM / candidate.stops.length,
      };
    })
    .sort((a, b) => a.meanDistM - b.meanDistM);

  const best = scored[0];
  const second = scored[1];
  if (!best || !second) return undefined;
  if (
    best.meanDistM <= POLYLINE_MAX_MEAN_DIST_M &&
    second.meanDistM - best.meanDistM >= POLYLINE_MIN_MARGIN_M
  ) {
    return best.stops;
  }
  return undefined;
}

function restoreIntermediateStops(
  leg: TransitLeg,
  routeEntry: StaticRouteEntry | undefined,
  depMatch: MatchedStop | null,
  arrMatch: MatchedStop | null,
  stopsFile: StaticStopsFile,
): TransitIntermediateStop[] | undefined {
  if (!routeEntry || !depMatch || !arrMatch || leg.stopCount <= 0) {
    return undefined;
  }

  const sequences = new Map<string, IntermediateSequenceCandidate>();
  for (const pattern of routeEntry.patterns) {
    const ids = pattern.stopIds;
    for (let depIdx = 0; depIdx + leg.stopCount < ids.length; depIdx++) {
      if (!matchesStopOrParent(ids[depIdx], depMatch, stopsFile.stops)) continue;
      const arrIdx = depIdx + leg.stopCount;
      if (!matchesStopOrParent(ids[arrIdx], arrMatch, stopsFile.stops)) continue;

      const intermediate: TransitIntermediateStop[] = [];
      let valid = true;
      for (let k = depIdx + 1; k < arrIdx; k++) {
        const mapped = toIntermediateStop(ids[k], stopsFile);
        if (!mapped) {
          valid = false;
          break;
        }
        intermediate.push(mapped);
      }
      if (!valid) continue;

      const key = intermediate.map((s) => s.name).join("\0");
      let entry = sequences.get(key);
      if (!entry) {
        entry = { stops: intermediate, headsigns: new Set<string>() };
        sequences.set(key, entry);
      }
      for (const h of pattern.headsigns) {
        if (h.trim()) entry.headsigns.add(h);
      }
    }
  }

  const unique = Array.from(sequences.values());
  if (unique.length === 0) return undefined;
  if (unique.length === 1) return unique[0].stops;

  const afterHeadsign = narrowByHeadsign(unique, leg.line.headsign);
  if (afterHeadsign.length === 1) {
    return afterHeadsign[0].stops;
  }

  return pickByPolylineProximity(afterHeadsign, leg.points);
}

function resolveStopAccessibility(
  stop: StaticStop | null,
  stopAlerts: readonly TransitElevatorAlert[],
  rtOk: boolean,
): TransitLegAccessibility {
  if (stop?.wheelchairBoarding === WHEELCHAIR_BOARDING.NOT_ACCESSIBLE) {
    return "not_accessible";
  }
  if (stopAlerts.length > 0) {
    return "elevator_outage";
  }
  if (!stop || stop.wheelchairBoarding === WHEELCHAIR_BOARDING.UNKNOWN) {
    return "unknown";
  }
  if (stop.parentStationId && !rtOk) {
    return "unknown";
  }
  return "accessible";
}

function resolveAccessibility(
  depStop: StaticStop | null,
  arrStop: StaticStop | null,
  elevatorAlerts: readonly TransitElevatorAlert[],
  rtOk: boolean,
): TransitLegAccessibility {
  if (
    depStop?.wheelchairBoarding === WHEELCHAIR_BOARDING.NOT_ACCESSIBLE ||
    arrStop?.wheelchairBoarding === WHEELCHAIR_BOARDING.NOT_ACCESSIBLE
  ) {
    return "not_accessible";
  }
  if (elevatorAlerts.length > 0) {
    return "elevator_outage";
  }
  if (
    !depStop ||
    !arrStop ||
    depStop.wheelchairBoarding === WHEELCHAIR_BOARDING.UNKNOWN ||
    arrStop.wheelchairBoarding === WHEELCHAIR_BOARDING.UNKNOWN
  ) {
    return "unknown";
  }
  const hasParent = Boolean(depStop.parentStationId || arrStop.parentStationId);
  if (hasParent && !rtOk) {
    return "unknown";
  }
  return "accessible";
}

function mapEntranceWheelchair(
  code: WheelchairBoardingCode,
): TransitStationEntrance["wheelchairBoarding"] {
  if (code === WHEELCHAIR_BOARDING.ACCESSIBLE) return "accessible";
  if (code === WHEELCHAIR_BOARDING.NOT_ACCESSIBLE) return "not_accessible";
  return "unknown";
}

function resolveEntrancesForStop(
  matched: MatchedStop | null,
  referencePoint: { lat: number; lng: number } | null,
  stopsFile: StaticStopsFile,
): TransitStationEntrance[] | undefined {
  const parentId = matched?.stop.parentStationId;
  if (!parentId) return undefined;
  const parent = stopsFile.parents[parentId];
  if (!parent || parent.entrances.length === 0) return undefined;

  const ref = referencePoint ?? { lat: matched.stop.lat, lng: matched.stop.lng };
  return parent.entrances
    .map((entrance) => {
      const location = { lat: entrance.lat, lng: entrance.lng };
      return {
        entrance: {
          name: entrance.name,
          location,
          wheelchairBoarding: mapEntranceWheelchair(entrance.wheelchairBoarding),
        } satisfies TransitStationEntrance,
        distM: haversineM(ref, location),
      };
    })
    .sort((a, b) => a.distM - b.distM || a.entrance.name.localeCompare(b.entrance.name))
    .map((item) => item.entrance);
}

/**
 * Enrich fresh Google Transit itineraries with TTC static GTFS accessibility, intermediate stops,
 * station entrances, and live GTFS-RT elevator outage alerts without mutating inputs or WalkLegs.
 */
export async function enrichTransitItineraries(
  itineraries: readonly TransitItinerary[],
  deps: EnrichTransitItinerariesDeps = {},
): Promise<TransitItinerary[]> {
  const cloned = itineraries.map(cloneItinerary);
  const hasTtcLeg = cloned.some((it) =>
    it.legs.some((leg) => leg.type === "transit" && isTtcAgency(leg.line.agencyName)),
  );
  if (!hasTtcLeg) {
    return cloned;
  }

  const staticData = await resolveStaticData(deps.staticStore);
  if (!staticData) {
    return cloned;
  }

  interface MatchedLegContext {
    leg: TransitLeg;
    legIndex: number;
    legs: TransitItineraryLeg[];
    routeEntry?: StaticRouteEntry;
    depMatch: MatchedStop | null;
    arrMatch: MatchedStop | null;
  }

  const matchedLegs: MatchedLegContext[] = [];
  let anyParentStationMatched = false;

  for (const itinerary of cloned) {
    for (let i = 0; i < itinerary.legs.length; i++) {
      const leg = itinerary.legs[i];
      if (leg.type !== "transit" || !isTtcAgency(leg.line.agencyName)) {
        continue;
      }
      const route = matchRoute(leg, staticData);
      const isSubwayOrLrt = isSubwayOrLrtLeg(leg, route?.routeKey ?? null, route?.entry);
      const depMatch = matchStop(
        leg.departureStop,
        route?.routeKey ?? null,
        isSubwayOrLrt,
        staticData,
      );
      const arrMatch = matchStop(
        leg.arrivalStop,
        route?.routeKey ?? null,
        isSubwayOrLrt,
        staticData,
      );

      if (depMatch?.stop.parentStationId || arrMatch?.stop.parentStationId) {
        anyParentStationMatched = true;
      }

      matchedLegs.push({
        leg,
        legIndex: i,
        legs: itinerary.legs,
        routeEntry: route?.entry,
        depMatch,
        arrMatch,
      });
    }
  }

  let rtOk = true;
  let alertsByParent = new Map<string, VerifiedElevatorAlert[]>();
  if (anyParentStationMatched) {
    const alertsResult = await resolveLiveAlerts(deps.liveAlertsClient, staticData.stops);
    rtOk = alertsResult.status === "OK";
    if (alertsResult.status === "OK") {
      alertsByParent = buildAlertsByParent(alertsResult.alerts);
    }
  }

  const nowFn = deps.now ?? (() => Date.now());
  const nowEpoch = Math.floor(nowFn() / 1000);

  for (const ctx of matchedLegs) {
    const { leg, legIndex, legs, routeEntry, depMatch, arrMatch } = ctx;
    const depStop = depMatch?.stop ?? null;
    const arrStop = arrMatch?.stop ?? null;

    const depAlerts = rtOk
      ? collectStopElevatorAlerts(depStop, leg.departureStop, nowEpoch, alertsByParent)
      : [];
    const arrAlerts = rtOk
      ? collectStopElevatorAlerts(arrStop, leg.arrivalStop, nowEpoch, alertsByParent)
      : [];
    if (depAlerts.length > 0) {
      leg.departureStop.elevatorAlerts = depAlerts;
    }
    if (arrAlerts.length > 0) {
      leg.arrivalStop.elevatorAlerts = arrAlerts;
    }

    const elevatorAlerts = mergeUniqueAlerts(depAlerts, arrAlerts);
    if (elevatorAlerts.length > 0) {
      leg.elevatorAlerts = elevatorAlerts;
    }

    const intermediateStops = restoreIntermediateStops(
      leg,
      routeEntry,
      depMatch,
      arrMatch,
      staticData.stops,
    );
    if (intermediateStops !== undefined) {
      leg.intermediateStops = intermediateStops;
    }

    const prevLeg = legIndex > 0 ? legs[legIndex - 1] : undefined;
    const nextLeg = legIndex < legs.length - 1 ? legs[legIndex + 1] : undefined;
    const depRef = prevLeg?.type === "walk" ? prevLeg.endLocation : leg.departureStop.location;
    const arrRef = nextLeg?.type === "walk" ? nextLeg.startLocation : leg.arrivalStop.location;

    const depEntrances = resolveEntrancesForStop(depMatch, depRef, staticData.stops);
    if (depEntrances) {
      leg.departureStop.entrances = depEntrances;
    }
    const arrEntrances = resolveEntrancesForStop(arrMatch, arrRef, staticData.stops);
    if (arrEntrances) {
      leg.arrivalStop.entrances = arrEntrances;
    }

    leg.departureStop.accessibility = resolveStopAccessibility(depStop, depAlerts, rtOk);
    leg.arrivalStop.accessibility = resolveStopAccessibility(arrStop, arrAlerts, rtOk);
    leg.accessibility = resolveAccessibility(depStop, arrStop, elevatorAlerts, rtOk);
  }

  return cloned;
}
