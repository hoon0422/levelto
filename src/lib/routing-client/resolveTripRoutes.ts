import {
  combineLegs,
  combineRoutes,
  type NotOkResult,
  type RouteId,
  type TripStop,
} from "@/components/routing/useWalkRoutes";
import {
  HYBRID_THRESHOLD_M,
  planRoute,
  routeWalk,
  type HybridRouteCandidate,
  type TransitProvider,
  type TransitProviderError,
} from "@/lib/routing";
import { haversineM } from "@/lib/routing/geo";
import type { WorkZone } from "@/lib/routing/road-work";
import { overallLimitPct, type RouteOptions } from "@/lib/routing/route-options";
import type { LatLng, MobilityPresetId, TileSource } from "@/lib/routing/types";
import type { OkRoute } from "./routeView";

export type TripFallbackReason = "NO_TRANSIT_FOUND" | "TRANSIT_UNAVAILABLE";

export type TripRoutesState =
  | { status: "loading" }
  | { status: "no_start" }
  | { status: "no_stop" }
  | { status: "same_place" }
  | { status: "error" }
  | {
      status: "blocked";
      result: NotOkResult;
      leg?: number;
      fallbackReason?: TripFallbackReason;
      straightDistanceM?: number;
    }
  | {
      status: "ready";
      routes: { id: RouteId; result: OkRoute }[];
      fallbackReason?: TripFallbackReason;
      straightDistanceM?: number;
    }
  | {
      status: "hybrid";
      candidates: HybridRouteCandidate[];
      straightDistanceM: number;
      tripKey: string;
    }
  | {
      status: "unavailable";
      reason: TripFallbackReason;
      straightDistanceM: number;
      transitError?: TransitProviderError;
    };

export function buildTripKey(
  origin: LatLng,
  stops: TripStop[],
  preset: MobilityPresetId,
  options?: RouteOptions,
): string {
  return JSON.stringify([
    { lat: origin.lat, lng: origin.lng },
    stops.map((s) => [s.name, { lat: s.location.lat, lng: s.location.lng }]),
    preset,
    ...(options ? [options] : []),
  ]);
}

export async function resolveTripRoutes(
  deps: { tileSource: TileSource; transitProvider: TransitProvider },
  input: {
    origin: LatLng;
    stops: TripStop[];
    preset: MobilityPresetId;
    options?: RouteOptions;
    workZones?: WorkZone[];
  },
  tripKey?: string,
): Promise<TripRoutesState> {
  if (input.stops.length === 0) return { status: "no_stop" };

  if (input.stops.length > 1) {
    const points = [input.origin, ...input.stops.map((s) => s.location)];
    const legs = await Promise.all(
      input.stops.map((_, i) =>
        routeWalk(deps.tileSource, {
          origin: points[i]!,
          destination: points[i + 1]!,
          preset: input.preset,
          mode: "recommended",
          options: input.options,
          workZones: input.workZones,
        }),
      ),
    );
    return combineLegs(
      legs,
      input.stops.slice(0, -1).map((s) => s.name),
      input.preset,
    );
  }

  const destination = input.stops[0]!.location;
  const runOptionWalkPair = async () => {
    const [rec, short] = await Promise.all([
      routeWalk(deps.tileSource, {
        origin: input.origin,
        destination,
        preset: input.preset,
        mode: "recommended",
        options: input.options,
        workZones: input.workZones,
      }),
      routeWalk(deps.tileSource, {
        origin: input.origin,
        destination,
        preset: input.preset,
        mode: "shortest",
      }),
    ]);
    return combineRoutes(rec, short);
  };

  if (input.options && haversineM(input.origin, destination) < HYBRID_THRESHOLD_M) {
    return runOptionWalkPair();
  }

  const result = await planRoute(deps, {
    origin: input.origin,
    destination,
    preset: input.preset,
    ...(input.options ? { gradeLimitPct: overallLimitPct(input.options) } : {}),
  });

  if (result.kind === "walk_only") {
    const combined = input.options
      ? await runOptionWalkPair()
      : combineRoutes(
          result.walk,
          result.walk.status === "OK" && result.walk.segments.length > 0
            ? await routeWalk(deps.tileSource, {
                origin: input.origin,
                destination,
                preset: input.preset,
                mode: "shortest",
              })
            : result.walk,
        );
    if (
      result.reason !== "UNDER_THRESHOLD" &&
      (combined.status === "ready" || combined.status === "blocked")
    ) {
      return {
        ...combined,
        fallbackReason: result.reason,
        straightDistanceM: result.straightDistanceM,
      };
    }
    return combined;
  }

  if (result.kind === "hybrid") {
    return {
      status: "hybrid",
      candidates: result.candidates,
      straightDistanceM: result.straightDistanceM,
      tripKey: tripKey ?? buildTripKey(input.origin, input.stops, input.preset, input.options),
    };
  }

  if (result.kind === "unavailable") {
    return {
      status: "unavailable",
      reason: result.reason,
      straightDistanceM: result.straightDistanceM,
      transitError: result.transitError,
    };
  }

  return { status: "error" };
}
