"use client";

import { useEffect, useState } from "react";
import { getWalkRoute } from "@/lib/routing-client/getWalkRoute";
import { isOk, type OkRoute } from "@/lib/routing-client/routeView";
import type { LatLng, WalkRouteResult } from "@/lib/routing/types";

export type RouteId = "recommended" | "shortest";
export type WalkRoutesState =
  | { status: "loading" }
  | { status: "ready"; routes: { id: RouteId; result: OkRoute }[] }
  | { status: "blocked"; result: WalkRouteResult }
  | { status: "error" };

/**
 * Alternatives for one trip: "recommended" (no stairs) and "shortest". Both go through getWalkRoute.
 * The shortest result is dropped when it is not routable or equals the recommended route.
 * Skipped while `enabled` is false.
 */
export function useWalkRoutes(
  enabled: boolean,
  origin: LatLng,
  destination: LatLng,
): WalkRoutesState {
  const [state, setState] = useState<WalkRoutesState>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const base = { origin, destination, preset: "manual" as const };
    Promise.all([
      getWalkRoute({ ...base, mode: "recommended" }),
      getWalkRoute({ ...base, mode: "shortest" }),
    ])
      .then(([rec, short]) => {
        if (!alive) return;
        if (!isOk(rec)) return setState({ status: "blocked", result: rec });
        const routes: { id: RouteId; result: OkRoute }[] = [{ id: "recommended", result: rec }];
        if (isOk(short) && short.summary.distanceM !== rec.summary.distanceM)
          routes.push({ id: "shortest", result: short });
        setState({ status: "ready", routes });
      })
      .catch(() => alive && setState({ status: "error" }));
    return () => {
      alive = false;
    };
  }, [enabled, origin, destination]);
  return state;
}
