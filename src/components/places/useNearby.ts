"use client";

import { useEffect, useState } from "react";
import type { PlaceCategory } from "@/app/api/places/nearby/categories";
import type { LatLng, NearbyWalkSummary } from "@/lib/routing/types";
import { estimateWalk, rankPlaces, type Access, type PlaceCandidate } from "@/lib/scoring";

export type ApiPlace = Pick<
  PlaceCandidate,
  "id" | "name" | "location" | "entrance" | "washroom"
> & {
  seating: Access;
  parking: Access;
  address: string;
  typeLabel: string | null;
  openText: string | null;
  rating: number | null;
  ratingCount: number | null;
};

export type Nearby = { origin: LatLng; category: PlaceCategory } & (
  { status: "error"; message: string } | { status: "ready"; places: ApiPlace[] }
);

const RADIUS_M = 1000;

/**
 * One nearby search per category, shared by the search suggestions (P2) and the results list (P3),
 * so the same words always give the same places. Null category = no request.
 */
export function useNearby(origin: LatLng, category: PlaceCategory | null): Nearby | null {
  const [loaded, setLoaded] = useState<Nearby | null>(null);

  useEffect(() => {
    if (!category) return;
    const ctrl = new AbortController();
    fetch("/api/places/nearby", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, origin, radiusM: RADIUS_M }),
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status}).`);
        setLoaded({ origin, category, status: "ready", places: json.places });
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setLoaded({
          origin,
          category,
          status: "error",
          message: e instanceof Error ? e.message : "Could not load nearby places.",
        });
      });
    return () => ctrl.abort();
  }, [origin, category]);

  return category && loaded?.origin === origin && loaded.category === category ? loaded : null;
}

type Rankable = Pick<PlaceCandidate, "id" | "name" | "location" | "entrance" | "washroom">;

/** The one ranking used everywhere: wheelchair travel time, unknown entrance penalised, not accessible last. */
export function rankNearby<T extends Rankable>(
  places: T[],
  origin: LatLng,
  accessibleOnly: boolean,
  walksById?: Record<string, NearbyWalkSummary> | null,
) {
  const byId = new Map(places.map((p) => [p.id, p]));
  const candidates: PlaceCandidate[] = places
    .filter((p) => !accessibleOnly || p.entrance === true)
    .map((p) => {
      const realWalk = walksById?.[p.id];
      return realWalk
        ? { ...p, walk: realWalk, walkIsEstimate: false }
        : { ...p, walk: estimateWalk(origin, p.location), walkIsEstimate: true };
    });
  return rankPlaces(candidates, { needWashroom: false, keepInaccessible: true }).ranked.map(
    (p) => ({
      p,
      place: byId.get(p.id)!,
    }),
  );
}
