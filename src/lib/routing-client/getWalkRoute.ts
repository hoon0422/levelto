import { routeWalk } from "@/lib/routing";
import type { WorkZone } from "@/lib/routing/road-work";
import type { WalkRouteRequest, WalkRouteResult } from "@/lib/routing/types";
import { getSharedTileSource } from "./tileSource";

const ZONES_TTL_MS = 10 * 60 * 1000;
let zones: { at: number; load: Promise<WorkZone[] | undefined> } | null = null;

/** Reported work zones from our API, shared by the requests of one trip; undefined when unavailable. */
export function getWorkZones(): Promise<WorkZone[] | undefined> {
  if (zones && Date.now() - zones.at < ZONES_TTL_MS) return zones.load;
  const load = fetch("/api/road-work")
    .then(async (res) => {
      if (!res.ok) throw new Error(`road work ${res.status}`);
      return ((await res.json()) as { zones: WorkZone[] }).zones;
    })
    .catch(() => {
      zones = null; // try again on the next request
      return undefined;
    });
  zones = { at: Date.now(), load };
  return load;
}

/**
 * The one place the route screens get routes from: the real router over the static pedestrian tiles
 * (NEXT_PUBLIC_TILES_BASE_URL). Rejects when the tiles cannot be loaded; every other outcome, including
 * "outside the pilot area", is a status on the result.
 */
export async function getWalkRoute(req: WalkRouteRequest): Promise<WalkRouteResult> {
  const [source, workZones] = await Promise.all([
    getSharedTileSource(),
    req.options?.avoidRoadWork ? getWorkZones() : undefined,
  ]);
  return routeWalk(source, { ...req, workZones });
}
