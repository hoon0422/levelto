import {
  combineLegs,
  combineRoutes,
  type NotOkResult,
  type RouteId,
  type TripStop,
} from "@/components/routing/useWalkRoutes";
import {
  planRoute,
  routeWalk,
  type HybridRouteCandidate,
  type TransitProvider,
  type TransitProviderError,
} from "@/lib/routing";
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

export function buildTripKey(origin: LatLng, stops: TripStop[], preset: MobilityPresetId): string {
  return JSON.stringify([
    { lat: origin.lat, lng: origin.lng },
    stops.map((s) => [s.name, { lat: s.location.lat, lng: s.location.lng }]),
    preset,
  ]);
}

export async function resolveTripRoutes(
  deps: { tileSource: TileSource; transitProvider: TransitProvider },
  input: { origin: LatLng; stops: TripStop[]; preset: MobilityPresetId },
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
  const result = await planRoute(deps, {
    origin: input.origin,
    destination,
    preset: input.preset,
  });

  if (result.kind === "walk_only") {
    const shortest =
      result.walk.status === "OK" && result.walk.segments.length > 0
        ? await routeWalk(deps.tileSource, {
            origin: input.origin,
            destination,
            preset: input.preset,
            mode: "shortest",
          })
        : result.walk;
    const combined = combineRoutes(result.walk, shortest);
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
      tripKey: tripKey ?? buildTripKey(input.origin, input.stops, input.preset),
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
