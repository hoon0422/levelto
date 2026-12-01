import { vi } from "vitest";
import type { GraphEdge, GraphTile, TileIndex } from "@/lib/routing/types";
import { createTileSource } from "@/lib/tiles";

export const TILE_ORIGIN = { lat: 43.65, lng: -79.4 };
export const TILE_SIZE_DEG = { lat: 0.018, lng: 0.025 };

/**
 * Create an in-memory `TileSource` backed by synthetic `GraphTile` fixtures for hybrid routing tests.
 */
export function createFixtureSource(tilesById: Record<string, GraphTile>) {
  const index: TileIndex = {
    version: "2026-11-27",
    origin: TILE_ORIGIN,
    tileSizeDeg: TILE_SIZE_DEG,
    tiles: Object.fromEntries(
      Object.entries(tilesById).map(([id, tile]) => [
        id,
        {
          nodes: Object.keys(tile.nodes).length,
          edges: tile.edges.length,
          bytes: 512,
        },
      ]),
    ),
  };

  const fetchTile = vi.fn(async (id: string): Promise<GraphTile> => {
    const tile = tilesById[id];
    if (!tile) {
      throw new Error(`Unexpected tile request: ${id}`);
    }
    return tile;
  });

  return {
    source: createTileSource(index, fetchTile),
    fetchTile,
  };
}

/**
 * Build a `GraphEdge` test fixture with flat, stair-free defaults.
 */
export function makeEdge(
  overrides: Partial<GraphEdge> & Pick<GraphEdge, "id" | "u" | "v" | "pts" | "len">,
): GraphEdge {
  return {
    name: "Test St",
    sw: "both",
    gFwd: 0,
    maxG: 0,
    climbFwd: 0,
    climbRev: 0,
    stairs: false,
    aps: false,
    trail: false,
    laneway: false,
    ...overrides,
  };
}
