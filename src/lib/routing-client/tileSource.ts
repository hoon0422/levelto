import type { TileSource } from "@/lib/routing/types";
import { createHttpTileSource } from "@/lib/tiles";

let shared: Promise<TileSource> | null = null;

/**
 * One tile source for the whole page: the index is fetched once and tiles stay cached, so routes and
 * nearby walking times load each tile a single time. A failed load is not kept, so the next call retries.
 */
export function getSharedTileSource(
  load: () => Promise<TileSource> = () =>
    createHttpTileSource({ baseUrl: process.env.NEXT_PUBLIC_TILES_BASE_URL }),
): Promise<TileSource> {
  if (!shared) {
    shared = load().catch((err: unknown) => {
      shared = null;
      throw err;
    });
  }
  return shared;
}

/** Test helper: forget the cached source. */
export function resetSharedTileSource() {
  shared = null;
}
