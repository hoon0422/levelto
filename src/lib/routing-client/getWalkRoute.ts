import type { WalkRouteRequest, WalkRouteResult } from "@/lib/routing/types";
import { DEMO_ENDPOINTS, demoWalkRoute } from "./demo/demoRoutes";

/**
 * The one place the route screens get routes from. Every screen calls only this, so wiring the real
 * router is a change in this file (see docs/router-integration.md).
 *
 * shortcut: returns hand-authored demo routes and ignores the request coordinates, so every trip
 * shows College Station to Toronto Reference Library; swap for Young's router when src/lib/routing
 * can answer a WalkRouteRequest.
 */
export async function getWalkRoute(req: WalkRouteRequest): Promise<WalkRouteResult> {
  return demoWalkRoute(req.mode);
}

/** True while routes are demo data; the screens show a "Demo route" badge for as long as this is true. */
export const ROUTES_ARE_DEMO = true;

export type RouteEndpoint = {
  name: string;
  address: string | null;
  location: WalkRouteRequest["origin"];
};

/**
 * Labels and coordinates the route screens show for the trip.
 * shortcut: the demo trip is fixed; the real version returns the chosen origin and the selected place.
 */
export function routeEndpoints(): { origin: RouteEndpoint; destination: RouteEndpoint } {
  return DEMO_ENDPOINTS;
}
