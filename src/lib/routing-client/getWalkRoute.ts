import { routeWalk } from "@/lib/routing";
import type { WalkRouteRequest, WalkRouteResult } from "@/lib/routing/types";
import { getSharedTileSource } from "./tileSource";

/**
 * The one place the route screens get routes from: the real router over the static pedestrian tiles
 * (NEXT_PUBLIC_TILES_BASE_URL). Rejects when the tiles cannot be loaded; every other outcome, including
 * "outside the pilot area", is a status on the result.
 */
export async function getWalkRoute(req: WalkRouteRequest): Promise<WalkRouteResult> {
  return routeWalk(await getSharedTileSource(), req);
}
