"use client";

import { useEffect, useState } from "react";
import { createHttpTransitProvider, type TransitProvider } from "@/lib/routing";
import type { RouteOptions } from "@/lib/routing/route-options";
import { getWorkZones } from "@/lib/routing-client/getWalkRoute";
import {
  buildTripKey,
  resolveTripRoutes,
  type TripRoutesState,
} from "@/lib/routing-client/resolveTripRoutes";
import { getSharedTileSource } from "@/lib/routing-client/tileSource";
import type { LatLng, MobilityPresetId } from "@/lib/routing/types";
import type { TripStop } from "./useWalkRoutes";

let sharedTransitProvider: TransitProvider | null = null;

function getSharedTransitProvider(): TransitProvider {
  if (!sharedTransitProvider) {
    sharedTransitProvider = createHttpTransitProvider();
  }
  return sharedTransitProvider;
}

/**
 * Unified trip router for directions: < 1,000 m and multi-stop run Pedestrian Network walk routing,
 * while >= 1,000 m single O->D runs hybrid transit routing and a companion Recommended Route walk in
 * parallel (falling back to walk at any distance when transit is unavailable or empty).
 */
export function useTripRoutes(
  enabled: boolean,
  origin: LatLng,
  stops: TripStop[],
  preset: MobilityPresetId,
  options?: RouteOptions,
): TripRoutesState {
  const tripKey = buildTripKey(origin, stops, preset, options);
  const [loaded, setLoaded] = useState<{ key: string; state: TripRoutesState } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const [from, tripStops, tripPreset, opts] = JSON.parse(tripKey) as [
      LatLng,
      [string, LatLng][],
      MobilityPresetId,
      RouteOptions | undefined,
    ];
    const parsedStops: TripStop[] = tripStops.map(([name, location]) => ({ name, location }));

    Promise.all([getSharedTileSource(), opts?.avoidRoadWork ? getWorkZones() : undefined])
      .then(([tileSource, workZones]) =>
        resolveTripRoutes(
          { tileSource, transitProvider: getSharedTransitProvider() },
          { origin: from, stops: parsedStops, preset: tripPreset, options: opts, workZones },
          tripKey,
        ),
      )
      .then((state) => {
        if (alive) setLoaded({ key: tripKey, state });
      })
      .catch(() => {
        if (alive) setLoaded({ key: tripKey, state: { status: "error" } });
      });

    return () => {
      alive = false;
    };
  }, [enabled, tripKey]);

  return loaded?.key === tripKey ? loaded.state : { status: "loading" };
}
