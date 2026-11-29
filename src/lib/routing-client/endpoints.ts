import type { LatLng } from "@/lib/routing/types";

export type RouteEndpoint = {
  name: string;
  address: string | null;
  location: LatLng;
};

export type RouteEndpoints = { origin: RouteEndpoint; destination: RouteEndpoint };

export const ORIGIN_LABEL = "Bloor St & Yonge St";

/** Where the start begins until the user picks another one (a "use my location" start can replace it later). */
export const DEFAULT_ORIGIN: RouteEndpoint = {
  name: ORIGIN_LABEL,
  address: null,
  location: { lat: 43.6709, lng: -79.3857 },
};

/** Labels and coordinates the route screens show for one trip. A picked destination wins over the selected place. */
export function buildEndpoints(
  origin: RouteEndpoint,
  picked: RouteEndpoint | null,
  place: { name: string; location: LatLng },
  address: string | null,
): RouteEndpoints {
  return {
    origin,
    destination: picked ?? { name: place.name, address, location: place.location },
  };
}

export function swapEndpoints({ origin, destination }: RouteEndpoints): RouteEndpoints {
  return { origin: destination, destination: origin };
}
