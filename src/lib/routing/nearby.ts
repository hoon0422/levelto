import { routeWalk } from "./route-walk";
import type {
  LatLng,
  MobilityPresetId,
  NearbyWalkSummary,
  TileSource,
  WalkRouteResult,
} from "./types";

/**
 * Convert a full WalkRouteResult into a compact NearbyWalkSummary for ranking cards.
 */
export function toNearbyWalkSummary(result: WalkRouteResult): NearbyWalkSummary {
  if (result.status !== "OK") {
    return { status: result.status };
  }
  let stairWarningCount = 0;
  for (const w of result.warnings) {
    if (w.code === "STAIR_SUSPECTED") {
      stairWarningCount += 1;
    }
  }
  return {
    status: "OK",
    distanceM: result.summary.distanceM,
    durationSec: result.summary.durationSec,
    maxAbsGradePct: result.summary.maxAbsGradePct,
    totalClimbM: result.summary.totalClimbM,
    stairWarningCount,
  };
}

/**
 * Route an origin to each destination using a shared TileSource and summarize outcomes by ID.
 */
export async function routeNearbyPlaces(
  source: TileSource,
  origin: LatLng,
  destinations: ReadonlyArray<{ id: string; location: LatLng }>,
  preset: MobilityPresetId,
  options?: { gradeLimitPct?: number },
): Promise<Record<string, NearbyWalkSummary>> {
  const entries = await Promise.all(
    destinations.map(async (d) => {
      const result = await routeWalk(source, {
        origin,
        destination: d.location,
        preset,
        gradeLimitPct: options?.gradeLimitPct,
      });
      return [d.id, toNearbyWalkSummary(result)] as const;
    }),
  );
  return Object.fromEntries(entries);
}
