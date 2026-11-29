import type { LatLng } from "@/lib/routing/types";

export type RouteEndpoint = {
  name: string;
  address: string | null;
  location: LatLng;
};

export type RouteEndpoints = { origin: RouteEndpoint; destination: RouteEndpoint };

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
