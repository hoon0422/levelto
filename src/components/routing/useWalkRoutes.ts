"use client";

import { useEffect, useState } from "react";
import { getWalkRoute } from "@/lib/routing-client/getWalkRoute";
import { isOk, type OkRoute } from "@/lib/routing-client/routeView";
import { firstFailedLeg, joinWalkLegs } from "@/lib/routing/multi-stop";
import type { RouteOptions } from "@/lib/routing/route-options";
import type { LatLng, MobilityPresetId, WalkRouteResult } from "@/lib/routing/types";

export type RouteId = "recommended" | "shortest";
export type NotOkResult = Exclude<WalkRouteResult, { status: "OK" }>;
export type WalkRoutesState =
  | { status: "loading" }
  | { status: "no_start" }
  | { status: "no_stop" }
  | { status: "ready"; routes: { id: RouteId; result: OkRoute }[] }
  /** `leg` (1-based) names the failed leg of a trip with stops; it is unset for a single destination. */
  | { status: "blocked"; result: NotOkResult; leg?: number }
  | { status: "same_place" }
  | { status: "error" };

/**
 * Turns the answers for "recommended" and "shortest" into what the screen shows. The recommended route
 * decides: when it is not OK the trip is blocked. The shortest route is dropped when it is not OK or
 * has the same distance. An OK route with no segments means start and destination snap to the same spot.
 */
export function combineRoutes(rec: WalkRouteResult, short: WalkRouteResult): WalkRoutesState {
  if (!isOk(rec)) return { status: "blocked", result: rec };
  if (rec.segments.length === 0) return { status: "same_place" };
  const routes: { id: RouteId; result: OkRoute }[] = [{ id: "recommended", result: rec }];
  if (isOk(short) && short.segments.length > 0 && short.summary.distanceM !== rec.summary.distanceM)
    routes.push({ id: "shortest", result: short });
  return { status: "ready", routes };
}

/**
 * One route for a trip with stops, from the recommended route of each leg (start to stop 1, stop 1 to
 * stop 2, ...). Any leg without a route blocks the trip and is named. No shortest alternative is offered
 * for such a trip: the legs' alternatives would multiply, and the stops fix the order anyway.
 */
export function combineLegs(
  legs: WalkRouteResult[],
  stopNames: string[],
  preset: MobilityPresetId,
): WalkRoutesState {
  const failed = firstFailedLeg(legs);
  if (failed) return { status: "blocked", result: failed.result, leg: failed.leg };
  const joined = joinWalkLegs(legs.filter(isOk), stopNames, preset);
  if (joined.segments.length === 0) return { status: "same_place" };
  return { status: "ready", routes: [{ id: "recommended", result: joined }] };
}

export type TripStop = { name: string; location: LatLng };

/**
 * Alternatives for one trip: "recommended" (avoids stairs, limited by the preset) and "shortest".
 * Both go through getWalkRoute. With more than one stop the trip is routed leg by leg instead (see
 * combineLegs). Nothing runs while `enabled` is false; changing the trip, the preset or the options starts over from
 * "loading". All routing happens in the browser over the static tiles; no server call is made.
 */
export function useWalkRoutes(
  enabled: boolean,
  origin: LatLng,
  stops: TripStop[],
  preset: MobilityPresetId,
  options?: RouteOptions,
): WalkRoutesState {
  // The trip as one string, so the effect depends on what the trip is and not on array identity.
  const key = JSON.stringify([origin, stops.map((s) => [s.name, s.location]), preset, options]);
  const [loaded, setLoaded] = useState<{ key: string; state: WalkRoutesState } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const [from, tripStops, mode, opts]: [
      LatLng,
      [string, LatLng][],
      MobilityPresetId,
      RouteOptions | undefined,
    ] = JSON.parse(key);
    const points = [from, ...tripStops.map(([, location]) => location)];
    const request = (i: number, kind: RouteId) =>
      getWalkRoute({
        origin: points[i],
        destination: points[i + 1],
        preset: mode,
        mode: kind,
        options: opts,
      });
    const answer =
      tripStops.length === 1
        ? Promise.all([request(0, "recommended"), request(0, "shortest")]).then(([rec, short]) =>
            combineRoutes(rec, short),
          )
        : Promise.all(tripStops.map((_, i) => request(i, "recommended"))).then((legs) =>
            combineLegs(
              legs,
              tripStops.slice(0, -1).map(([name]) => name),
              mode,
            ),
          );
    answer
      .then((state) => alive && setLoaded({ key, state }))
      .catch(() => alive && setLoaded({ key, state: { status: "error" } }));
    return () => {
      alive = false;
    };
  }, [enabled, key]);
  return loaded?.key === key ? loaded.state : { status: "loading" };
}
