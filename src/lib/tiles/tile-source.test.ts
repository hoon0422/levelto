import { describe, expect, it, vi } from "vitest";
import type { GraphTile, TileIndex } from "@/lib/routing/types";
import { createTileSource } from "@/lib/tiles";

function makeTileIndex(tileIds: string[]): TileIndex {
  const tiles: TileIndex["tiles"] = {};
  for (const id of tileIds) {
    tiles[id] = { nodes: 2, edges: 1, bytes: 128 };
  }
  return {
    version: "2026-11-27",
    origin: { lat: 43.65, lng: -79.4 },
    tileSizeDeg: { lat: 0.018, lng: 0.025 },
    tiles,
  };
}

describe("createTileSource", () => {
  it("exposes index and returns null without fetching for tile IDs absent from index.tiles", async () => {
    const index = makeTileIndex(["r0_c0"]);
    const fetchTile = vi.fn<(id: string) => Promise<GraphTile>>();
    const source = createTileSource(index, fetchTile);

    expect(source.index).toBe(index);
    expect(await source.getTile("r9_c9")).toBeNull();
    expect(await source.getTile("toString")).toBeNull();
    expect(fetchTile).not.toHaveBeenCalled();
  });

  it("caches a fetched tile so subsequent getTile calls do not call fetchTile again", async () => {
    const sampleTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.399, z: 80 },
      },
      edges: [],
    };
    const index = makeTileIndex(["r0_c0"]);
    const fetchTile = vi.fn<(id: string) => Promise<GraphTile>>().mockResolvedValue(sampleTile);
    const source = createTileSource(index, fetchTile);

    const first = await source.getTile("r0_c0");
    const second = await source.getTile("r0_c0");

    expect(first).toBe(sampleTile);
    expect(second).toBe(sampleTile);
    expect(fetchTile).toHaveBeenCalledTimes(1);
    expect(fetchTile).toHaveBeenCalledWith("r0_c0");
  });

  it("deduplicates concurrent in-flight getTile calls for the same tile ID", async () => {
    const sampleTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {},
      edges: [],
    };
    let resolveFetch!: (tile: GraphTile) => void;
    const fetchTile = vi.fn<(id: string) => Promise<GraphTile>>(
      () =>
        new Promise<GraphTile>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const source = createTileSource(makeTileIndex(["r0_c0"]), fetchTile);

    const p1 = source.getTile("r0_c0");
    const p2 = source.getTile("r0_c0");

    expect(fetchTile).toHaveBeenCalledTimes(1);
    resolveFetch(sampleTile);

    const [t1, t2] = await Promise.all([p1, p2]);
    expect(t1).toBe(sampleTile);
    expect(t2).toBe(sampleTile);
  });

  it("does not cache rejections or synchronous throws so subsequent getTile calls can retry", async () => {
    const sampleTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {},
      edges: [],
    };
    const fetchTile = vi
      .fn<(id: string) => Promise<GraphTile>>()
      .mockRejectedValueOnce(new Error("transient failure"))
      .mockImplementationOnce(() => {
        throw new Error("sync failure");
      })
      .mockResolvedValueOnce(sampleTile);
    const source = createTileSource(makeTileIndex(["r0_c0"]), fetchTile);

    await expect(source.getTile("r0_c0")).rejects.toThrow("transient failure");
    await expect(source.getTile("r0_c0")).rejects.toThrow("sync failure");
    await expect(source.getTile("r0_c0")).resolves.toBe(sampleTile);
    expect(fetchTile).toHaveBeenCalledTimes(3);
  });
});
