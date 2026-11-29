"use client";

import { useEffect, useState } from "react";
import { routeNearbyPlaces } from "@/lib/routing";
import type { LatLng, MobilityPresetId, NearbyWalkSummary } from "@/lib/routing/types";
import { getSharedTileSource } from "@/lib/routing-client/tileSource";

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
