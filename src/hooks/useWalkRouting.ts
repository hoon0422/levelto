"use client";

import { useEffect, useState } from "react";
import { routeNearbyPlaces, routeWalk } from "@/lib/routing";
import type {
  LatLng,
  MobilityPresetId,
  NearbyWalkSummary,
  TileSource,
  WalkRouteResult,
} from "@/lib/routing/types";
import { createHttpTileSource } from "@/lib/tiles";

export type WalkRouteState =
  { status: "ready"; result: WalkRouteResult } | { status: "error"; message: string };

let sharedSourcePromise: Promise<TileSource> | null = null;

function getSharedTileSource(): Promise<TileSource> {
  if (!sharedSourcePromise) {
    sharedSourcePromise = createHttpTileSource({
      baseUrl: process.env.NEXT_PUBLIC_TILES_BASE_URL,
    }).catch((err: unknown) => {
      sharedSourcePromise = null;
      throw err;
    });
  }
  return sharedSourcePromise;
}

/**
 * Compute an accessible walking route between origin and destination using cached static Tiles.
 * Returns null while computing or when no destination is active.
 */
export function useWalkRoute(
  origin: LatLng,
  destination: LatLng | null,
  preset: MobilityPresetId,
): WalkRouteState | null {
  const [loaded, setLoaded] = useState<{ key: string; state: WalkRouteState } | null>(null);
  const oLat = origin.lat;
  const oLng = origin.lng;
  const dLat = destination?.lat ?? null;
  const dLng = destination?.lng ?? null;
  const targetKey =
    dLat !== null && dLng !== null ? `${oLat},${oLng}->${dLat},${dLng}@${preset}` : null;

  useEffect(() => {
    if (!targetKey || dLat === null || dLng === null) return;
    let cancelled = false;
    getSharedTileSource()
      .then((source) =>
        routeWalk(source, {
          origin: { lat: oLat, lng: oLng },
          destination: { lat: dLat, lng: dLng },
          preset,
        }),
      )
      .then((result) => {
        if (cancelled) return;
        setLoaded({ key: targetKey, state: { status: "ready", result } });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoaded({
          key: targetKey,
          state: {
            status: "error",
            message: err instanceof Error ? err.message : "Could not calculate route.",
          },
        });
      });
    return () => {
      cancelled = true;
    };
  }, [targetKey, oLat, oLng, dLat, dLng, preset]);

  return targetKey && loaded?.key === targetKey ? loaded.state : null;
}

/**
 * Compute real NearbyWalkSummary values for candidate destinations using the shared cached TileSource.
 * Returns null while loading or on fetch failure so UI can fall back to distance estimates.
 */
export function useNearbyWalks(
  origin: LatLng,
  places: ReadonlyArray<{ id: string; location: LatLng }> | null,
  preset: MobilityPresetId,
): Record<string, NearbyWalkSummary> | null {
  const [loaded, setLoaded] = useState<{
    key: string;
    walks: Record<string, NearbyWalkSummary>;
  } | null>(null);
  const oLat = origin.lat;
  const oLng = origin.lng;
  const placesKey = places
    ? `${oLat},${oLng}@${preset}:${places.map((p) => `${p.id}@${p.location.lat},${p.location.lng}`).join("|")}`
    : null;

  useEffect(() => {
    if (!placesKey || !places || places.length === 0) return;
    let cancelled = false;
    getSharedTileSource()
      .then((source) => routeNearbyPlaces(source, { lat: oLat, lng: oLng }, places, preset))
      .then((walks) => {
        if (cancelled) return;
        setLoaded({ key: placesKey, walks });
      })
      .catch(() => {
        // Fall back to distance estimates in callers when tiles cannot load.
      });
    return () => {
      cancelled = true;
    };
  }, [placesKey, oLat, oLng, preset, places]);

  return placesKey && loaded?.key === placesKey ? loaded.walks : null;
}
