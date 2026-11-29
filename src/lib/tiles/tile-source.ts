import type { FetchTileFn, GraphTile, TileIndex, TileSource } from "@/lib/routing/types";

/**
 * Create a TileSource backed by an arbitrary tile fetcher without DOM or transport dependencies.
 */
export function createTileSource(index: TileIndex, fetchTile: FetchTileFn): TileSource {
  const cache = new Map<string, GraphTile>();
  const inFlight = new Map<string, Promise<GraphTile>>();

  return {
    index,
    async getTile(id: string): Promise<GraphTile | null> {
      if (!Object.prototype.hasOwnProperty.call(index.tiles, id)) {
        return null;
      }
      const cached = cache.get(id);
      if (cached) {
        return cached;
      }
      let pending = inFlight.get(id);
      if (!pending) {
        let settledSynchronously = false;
        pending = (async () => {
          try {
            const tile = await fetchTile(id);
            cache.set(id, tile);
            return tile;
          } finally {
            settledSynchronously = true;
            inFlight.delete(id);
          }
        })();
        if (!settledSynchronously) {
          inFlight.set(id, pending);
        }
      }
      return pending;
    },
  };
}
