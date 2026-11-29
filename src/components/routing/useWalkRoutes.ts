"use client";

import { useEffect, useState } from "react";
import { getWalkRoute } from "@/lib/routing-client/getWalkRoute";
import { isOk, type OkRoute } from "@/lib/routing-client/routeView";
import type { LatLng, MobilityPresetId, WalkRouteResult } from "@/lib/routing/types";

export type RouteId = "recommended" | "shortest";
export type NotOkResult = Exclude<WalkRouteResult, { status: "OK" }>;
export type WalkRoutesState =
  | { status: "loading" }
  | { status: "no_start" }
  | { status: "ready"; routes: { id: RouteId; result: OkRoute }[] }
  | { status: "blocked"; result: NotOkResult }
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
 * Alternatives for one trip: "recommended" (avoids stairs, limited by the preset) and "shortest".
 * Both go through getWalkRoute. Nothing runs while `enabled` is false; changing the trip or the
 * preset starts over from "loading".
 */
export function useWalkRoutes(
  enabled: boolean,
  origin: LatLng,
  destination: LatLng,
  preset: MobilityPresetId,
): WalkRoutesState {
  const { lat: oLat, lng: oLng } = origin;
  const { lat: dLat, lng: dLng } = destination;
  const key = `${oLat},${oLng}>${dLat},${dLng}@${preset}`;
  const [loaded, setLoaded] = useState<{ key: string; state: WalkRoutesState } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const base = {
      origin: { lat: oLat, lng: oLng },
      destination: { lat: dLat, lng: dLng },
      preset,
    };
    Promise.all([
      getWalkRoute({ ...base, mode: "recommended" }),
      getWalkRoute({ ...base, mode: "shortest" }),
    ])
      .then(([rec, short]) => alive && setLoaded({ key, state: combineRoutes(rec, short) }))
      .catch(() => alive && setLoaded({ key, state: { status: "error" } }));
    return () => {
      alive = false;
    };
  }, [enabled, key, oLat, oLng, dLat, dLng, preset]);
  return loaded?.key === key ? loaded.state : { status: "loading" };
}
