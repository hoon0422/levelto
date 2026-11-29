import type { LatLng } from "@/lib/routing/types";

export type RouteEndpoint = {
  name: string;
  address: string | null;
  location: LatLng;
};

export type RouteEndpoints = { origin: RouteEndpoint; destination: RouteEndpoint };

/** shortcut: the start is the fixed placeholder origin from AppShell; give it the picked place when the origin picker exists. */
export const ORIGIN_LABEL = "Bloor St & Yonge St";

/** Labels and coordinates the route screens show for one trip. */
export function buildEndpoints(
  origin: LatLng,
  place: { name: string; location: LatLng },
  address: string | null,
): RouteEndpoints {
  return {
    origin: { name: ORIGIN_LABEL, address: null, location: origin },
    destination: { name: place.name, address, location: place.location },
  };
}
