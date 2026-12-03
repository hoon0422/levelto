import { getServerEnv } from "@/lib/env";
import { decodePolyline } from "@/lib/google/polyline";
import { createQuota } from "@/lib/google/quota";
import type {
  RawWalkLeg,
  TransitItinerary,
  TransitItineraryLeg,
  TransitLeg,
  TransitProvider,
  TransitProviderRequest,
  TransitProviderResult,
  TransitStopInfo,
} from "@/lib/routing/hybrid-types";
import type { LatLng } from "@/lib/routing/types";

const COMPUTE_ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";

// Essentials SKU only (10,000 free requests per month).
export const ROUTES_TRANSIT_FIELD_MASK = [
  "routes.legs.duration",
  "routes.legs.distanceMeters",
  "routes.legs.steps.travelMode",
  "routes.legs.steps.distanceMeters",
  "routes.legs.steps.staticDuration",
  "routes.legs.steps.startLocation",
  "routes.legs.steps.endLocation",
  "routes.legs.steps.polyline.encodedPolyline",
  "routes.legs.steps.navigationInstruction",
  "routes.legs.steps.transitDetails",
].join(",");

// 300/day x 31 = 9,300 and 9,000/month, safely below the 10,000 Essentials free tier.
const defaultTakeQuota = createQuota(300, 9000);

interface GoogleLatLng {
  latitude?: number;
  longitude?: number;
}

interface GoogleLocation {
  latLng?: GoogleLatLng;
}

interface GoogleTransitStop {
  name?: string;
  location?: GoogleLocation;
}

interface GoogleTransitDetails {
  stopDetails?: {
    departureStop?: GoogleTransitStop;
    arrivalStop?: GoogleTransitStop;
    departureTime?: string;
    arrivalTime?: string;
  };
  localizedValues?: {
    departureTime?: { time?: { text?: string } };
    arrivalTime?: { time?: { text?: string } };
  };
  headsign?: string;
  stopCount?: number;
  transitLine?: {
    name?: string;
    nameShort?: string;
    color?: string;
    textColor?: string;
    agencies?: { name?: string }[];
    vehicle?: { type?: string };
  };
}

interface GoogleRouteStep {
  travelMode?: string;
  distanceMeters?: number;
  staticDuration?: string;
  startLocation?: GoogleLocation;
  endLocation?: GoogleLocation;
  polyline?: { encodedPolyline?: string };
  navigationInstruction?: { instructions?: string };
  transitDetails?: GoogleTransitDetails;
}

interface GoogleRouteLeg {
  duration?: string;
  distanceMeters?: number;
  steps?: GoogleRouteStep[];
}

interface GoogleRoute {
  legs?: GoogleRouteLeg[];
}

export type GoogleTransitQueryResult =
  | { status: "OK"; itineraries: TransitItinerary[] }
  | {
      status: "UNAVAILABLE";
      httpStatus: 400 | 429 | 502 | 503;
      code:
        | "INVALID_REQUEST"
        | "NOT_CONFIGURED"
        | "DAILY_LIMIT"
        | "UPSTREAM_UNREACHABLE"
        | "UPSTREAM_ERROR";
      message: string;
    };

export interface GoogleTransitOptions {
  fetchFn?: typeof fetch;
  apiKey?: string;
  takeQuota?: () => boolean;
}

function parseGoogleDurationSec(raw?: string): number {
  if (!raw) return 0;
  const parsed = Number.parseFloat(raw.endsWith("s") ? raw.slice(0, -1) : raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed);
}

function toLatLng(loc?: GoogleLocation): LatLng | null {
  const lat = loc?.latLng?.latitude;
  const lng = loc?.latLng?.longitude;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function normalizeStop(
  stop: GoogleTransitStop | undefined,
  timeIso: string | undefined,
  timeText: string | undefined,
): TransitStopInfo {
  const info: TransitStopInfo = {
    name: stop?.name?.trim() || "Unknown stop",
    location: toLatLng(stop?.location),
  };
  if (timeIso) info.timeIso = timeIso;
  if (timeText) info.timeText = timeText;
  return info;
}

function normalizeTransitStep(step: GoogleRouteStep): TransitLeg {
  const details = step.transitDetails;
  const line = details?.transitLine;
  const agencyName = line?.agencies?.[0]?.name;

  return {
    type: "transit",
    departureStop: normalizeStop(
      details?.stopDetails?.departureStop,
      details?.stopDetails?.departureTime,
      details?.localizedValues?.departureTime?.time?.text,
    ),
    arrivalStop: normalizeStop(
      details?.stopDetails?.arrivalStop,
      details?.stopDetails?.arrivalTime,
      details?.localizedValues?.arrivalTime?.time?.text,
    ),
    line: {
      name: line?.name?.trim() || line?.nameShort?.trim() || "Transit",
      ...(line?.nameShort ? { shortName: line.nameShort } : {}),
      ...(line?.color ? { color: line.color } : {}),
      ...(line?.textColor ? { textColor: line.textColor } : {}),
      vehicleType: line?.vehicle?.type || "TRANSIT",
      ...(agencyName ? { agencyName } : {}),
      ...(details?.headsign ? { headsign: details.headsign } : {}),
    },
    stopCount: details?.stopCount ?? 0,
    distanceM: step.distanceMeters ?? 0,
    durationSec: parseGoogleDurationSec(step.staticDuration),
    points: step.polyline?.encodedPolyline ? decodePolyline(step.polyline.encodedPolyline) : [],
    accessibility: "unknown",
  };
}

function mergeWalkSteps(steps: GoogleRouteStep[]): RawWalkLeg {
  let distanceM = 0;
  let durationSec = 0;
  const instructions: string[] = [];
  const points: [number, number][] = [];

  for (const step of steps) {
    distanceM += step.distanceMeters ?? 0;
    durationSec += parseGoogleDurationSec(step.staticDuration);

    const text = step.navigationInstruction?.instructions?.trim();
    if (text) instructions.push(text);

    if (step.polyline?.encodedPolyline) {
      for (const pt of decodePolyline(step.polyline.encodedPolyline)) {
        const prev = points[points.length - 1];
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
          points.push(pt);
        }
      }
    }
  }

  const fallbackStart: LatLng =
    points.length > 0 ? { lat: points[0][0], lng: points[0][1] } : { lat: 0, lng: 0 };
  const startLocation = toLatLng(steps[0]?.startLocation) ?? fallbackStart;
  const fallbackEnd: LatLng =
    points.length > 0
      ? { lat: points[points.length - 1][0], lng: points[points.length - 1][1] }
      : startLocation;
  const endLocation = toLatLng(steps[steps.length - 1]?.endLocation) ?? fallbackEnd;

  return {
    type: "walk",
    startLocation,
    endLocation,
    distanceM,
    durationSec,
    points,
    instructions,
  };
}

function normalizeRoute(route: GoogleRoute): TransitItinerary | null {
  const googleLegs = route.legs ?? [];
  if (googleLegs.length === 0) return null;

  const legs: TransitItineraryLeg[] = [];
  let googleDurationTotalSec = 0;
  let googleDistanceTotalM = 0;
  let stepStaticDurationTotalSec = 0;

  for (const leg of googleLegs) {
    googleDurationTotalSec += parseGoogleDurationSec(leg.duration);
    googleDistanceTotalM += leg.distanceMeters ?? 0;

    let pendingWalkSteps: GoogleRouteStep[] = [];
    const flushWalk = () => {
      if (pendingWalkSteps.length > 0) {
        legs.push(mergeWalkSteps(pendingWalkSteps));
        pendingWalkSteps = [];
      }
    };

    for (const step of leg.steps ?? []) {
      stepStaticDurationTotalSec += parseGoogleDurationSec(step.staticDuration);
      if (step.travelMode === "WALK") {
        pendingWalkSteps.push(step);
      } else {
        flushWalk();
        if (step.travelMode === "TRANSIT") {
          legs.push(normalizeTransitStep(step));
        }
      }
    }
    flushWalk();
  }

  if (!legs.some((leg) => leg.type === "transit")) {
    return null;
  }

  const waitDurationSec = Math.max(0, googleDurationTotalSec - stepStaticDurationTotalSec);
  const legDistanceSum = legs.reduce((sum, leg) => sum + leg.distanceM, 0);
  return {
    legs,
    waitDurationSec,
    totalDistanceM: googleDistanceTotalM || legDistanceSum,
    totalDurationSec: googleDurationTotalSec || stepStaticDurationTotalSec,
  };
}

function buildRequestBody(req: TransitProviderRequest) {
  const transitPreferences: {
    routingPreference: NonNullable<TransitProviderRequest["routingPreference"]>;
    allowedTravelModes?: NonNullable<TransitProviderRequest["allowedTravelModes"]>;
  } = {
    routingPreference: req.routingPreference ?? "LESS_WALKING",
  };

  if (req.allowedTravelModes && req.allowedTravelModes.length > 0) {
    transitPreferences.allowedTravelModes = req.allowedTravelModes;
  }

  return {
    origin: { location: { latLng: { latitude: req.origin.lat, longitude: req.origin.lng } } },
    destination: {
      location: { latLng: { latitude: req.destination.lat, longitude: req.destination.lng } },
    },
    travelMode: "TRANSIT",
    computeAlternativeRoutes: true,
    languageCode: "en",
    units: "METRIC",
    transitPreferences,
    ...(req.departureTime ? { departureTime: req.departureTime } : {}),
    ...(req.arrivalTime ? { arrivalTime: req.arrivalTime } : {}),
  };
}

/**
 * Query Google Routes API v2 (`computeRoutes`, `TRANSIT`), enforcing server API key,
 * daily/monthly quota, Essentials-only field mask, and `cache: "no-store"`.
 */
export async function queryGoogleTransit(
  req: TransitProviderRequest,
  options?: GoogleTransitOptions,
): Promise<GoogleTransitQueryResult> {
  if (req.departureTime !== undefined && req.arrivalTime !== undefined) {
    return {
      status: "UNAVAILABLE",
      httpStatus: 400,
      code: "INVALID_REQUEST",
      message: "Specify either departureTime or arrivalTime, not both.",
    };
  }

  const key = options?.apiKey ?? getServerEnv().GOOGLE_MAPS_SERVER_API_KEY;
  if (!key) {
    return {
      status: "UNAVAILABLE",
      httpStatus: 503,
      code: "NOT_CONFIGURED",
      message: "Transit routing is not configured on this server.",
    };
  }

  const takeQuota = options?.takeQuota ?? defaultTakeQuota;
  if (!takeQuota()) {
    return {
      status: "UNAVAILABLE",
      httpStatus: 429,
      code: "DAILY_LIMIT",
      message: "Transit routing is paused to stay within the free limit.",
    };
  }

  const fetchFn = options?.fetchFn ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(COMPUTE_ROUTES_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": ROUTES_TRANSIT_FIELD_MASK,
      },
      body: JSON.stringify(buildRequestBody(req)),
      cache: "no-store", // Google Maps Platform Terms 3.2.3: never cache or store responses.
    });
  } catch {
    return {
      status: "UNAVAILABLE",
      httpStatus: 502,
      code: "UPSTREAM_UNREACHABLE",
      message: "Could not reach Google Routes.",
    };
  }

  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    console.error("routes:computeRoutes failed", res.status, detail?.error?.message);
    return {
      status: "UNAVAILABLE",
      httpStatus: 502,
      code: "UPSTREAM_ERROR",
      message: `Google Routes returned ${res.status}.`,
    };
  }

  const invalidResponse: GoogleTransitQueryResult = {
    status: "UNAVAILABLE",
    httpStatus: 502,
    code: "UPSTREAM_ERROR",
    message: "Google Routes returned an invalid response.",
  };

  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    return invalidResponse;
  }

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return invalidResponse;
  }

  const data = raw as { routes?: unknown };
  if (data.routes !== undefined && !Array.isArray(data.routes)) {
    return invalidResponse;
  }

  const routes = (data.routes ?? []) as GoogleRoute[];
  const itineraries = routes.flatMap((route) => {
    const normalized = normalizeRoute(route);
    return normalized ? [normalized] : [];
  });

  return { status: "OK", itineraries };
}

/**
 * Create a server-side `TransitProvider` backed by Google Routes API v2 `computeRoutes`.
 */
export function createGoogleTransitProvider(options?: GoogleTransitOptions): TransitProvider {
  return {
    async getTransitItineraries(req: TransitProviderRequest): Promise<TransitProviderResult> {
      const result = await queryGoogleTransit(req, options);
      if (result.status === "OK") {
        return result;
      }
      return {
        status: "UNAVAILABLE",
        code: result.code,
        message: result.message,
      };
    },
  };
}
