import { afterEach, describe, expect, it, vi } from "vitest";
import type { GraphTile, TileIndex } from "@/lib/routing/types";
import {
  createHttpTileFetcher,
  createHttpTileSource,
  loadTileIndex,
  type FetchLike,
} from "@/lib/tiles";

const originalTilesBaseUrl = process.env.NEXT_PUBLIC_TILES_BASE_URL;
const originalGlobalFetch = globalThis.fetch;

afterEach(() => {
  if (originalTilesBaseUrl === undefined) {
    delete process.env.NEXT_PUBLIC_TILES_BASE_URL;
  } else {
    process.env.NEXT_PUBLIC_TILES_BASE_URL = originalTilesBaseUrl;
  }
  globalThis.fetch = originalGlobalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("HTTP tile adapter", () => {
  it("loads TileIndex from {baseUrl}/index.json while normalizing trailing slashes", async () => {
    const sampleIndex: TileIndex = {
      version: "2026-11-27",
      origin: { lat: 43.65, lng: -79.4 },
      tileSizeDeg: { lat: 0.018, lng: 0.025 },
      tiles: { r0_c0: { nodes: 2, edges: 1, bytes: 256 } },
    };
    const stubFetch = vi.fn<FetchLike>().mockResolvedValue(jsonResponse(sampleIndex));

    const loaded = await loadTileIndex({
      baseUrl: "https://tiles.example.com/v1///",
      fetch: stubFetch,
    });

    expect(loaded).toEqual(sampleIndex);
    expect(stubFetch).toHaveBeenCalledTimes(1);
    expect(stubFetch).toHaveBeenCalledWith("https://tiles.example.com/v1/index.json");
  });

  it("fetches individual GraphTile JSON from {baseUrl}/{tileId}.json", async () => {
    const sampleTile: GraphTile = {
      tileId: "r1_c2",
      nodes: {
        n1: { lat: 43.67, lng: -79.35, z: 92.4 },
      },
      edges: [],
    };
    const stubFetch = vi.fn<FetchLike>().mockResolvedValue(jsonResponse(sampleTile));

    const fetchTile = createHttpTileFetcher({
      baseUrl: "https://tiles.example.com/v1/",
      fetch: stubFetch,
    });
    const loaded = await fetchTile("r1_c2");

    expect(loaded).toEqual(sampleTile);
    expect(stubFetch).toHaveBeenCalledTimes(1);
    expect(stubFetch).toHaveBeenCalledWith("https://tiles.example.com/v1/r1_c2.json");
  });

  it("defaults to NEXT_PUBLIC_TILES_BASE_URL and throws clearly when base URL is missing or empty", async () => {
    const sampleIndex: TileIndex = {
      version: "2026-11-27",
      origin: { lat: 43.65, lng: -79.4 },
      tileSizeDeg: { lat: 0.018, lng: 0.025 },
      tiles: {},
    };
    process.env.NEXT_PUBLIC_TILES_BASE_URL = "https://cdn.example.com/pedestrian-tiles/";
    const stubFetch = vi.fn<FetchLike>().mockResolvedValue(jsonResponse(sampleIndex));

    await loadTileIndex({ fetch: stubFetch });
    expect(stubFetch).toHaveBeenCalledWith("https://cdn.example.com/pedestrian-tiles/index.json");

    delete process.env.NEXT_PUBLIC_TILES_BASE_URL;
    await expect(loadTileIndex({ fetch: stubFetch })).rejects.toThrow(
      /base url|NEXT_PUBLIC_TILES_BASE_URL/i,
    );
    expect(() => createHttpTileFetcher({ baseUrl: "   ", fetch: stubFetch })).toThrow(
      /base url|NEXT_PUBLIC_TILES_BASE_URL/i,
    );
  });

  it("throws an error containing status code and resource URL when HTTP response is not OK", async () => {
    const stubFetch = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(new Response("Server error", { status: 503 }))
      .mockResolvedValueOnce(new Response("Not found", { status: 404 }));

    await expect(
      loadTileIndex({ baseUrl: "https://tiles.example.com/v1", fetch: stubFetch }),
    ).rejects.toThrow(/503.*https:\/\/tiles\.example\.com\/v1\/index\.json/);

    const fetchTile = createHttpTileFetcher({
      baseUrl: "https://tiles.example.com/v1",
      fetch: stubFetch,
    });
    await expect(fetchTile("r0_c5")).rejects.toThrow(
      /404.*https:\/\/tiles\.example\.com\/v1\/r0_c5\.json/,
    );
  });

  it("createHttpTileSource loads index.json and returns a caching TileSource", async () => {
    const sampleIndex: TileIndex = {
      version: "2026-11-27",
      origin: { lat: 43.65, lng: -79.4 },
      tileSizeDeg: { lat: 0.018, lng: 0.025 },
      tiles: { r0_c0: { nodes: 2, edges: 1, bytes: 256 } },
    };
    const sampleTile: GraphTile = {
      tileId: "r0_c0",
      nodes: { n1: { lat: 43.655, lng: -79.39, z: 85 } },
      edges: [],
    };
    const stubFetch = vi.fn<FetchLike>(async (url) => {
      if (url === "https://tiles.example.com/v1/index.json") {
        return jsonResponse(sampleIndex);
      }
      if (url === "https://tiles.example.com/v1/r0_c0.json") {
        return jsonResponse(sampleTile);
      }
      return new Response("Not found", { status: 404 });
    });

    const source = await createHttpTileSource({
      baseUrl: "https://tiles.example.com/v1/",
      fetch: stubFetch,
    });

    expect(source.index).toEqual(sampleIndex);
    expect(await source.getTile("r9_c9")).toBeNull();
    expect(await source.getTile("r0_c0")).toEqual(sampleTile);
    expect(await source.getTile("r0_c0")).toEqual(sampleTile);
    expect(stubFetch).toHaveBeenCalledTimes(2);
  });

  it("invokes globalThis.fetch bound to globalThis when options.fetch is omitted", async () => {
    const sampleIndex: TileIndex = {
      version: "2026-11-27",
      origin: { lat: 43.65, lng: -79.4 },
      tileSizeDeg: { lat: 0.018, lng: 0.025 },
      tiles: {},
    };
    const strictFetch = vi.fn(function (this: unknown) {
      if (this !== globalThis) {
        return Promise.reject(new TypeError("Illegal invocation"));
      }
      return Promise.resolve(jsonResponse(sampleIndex));
    });
    globalThis.fetch = strictFetch as unknown as typeof globalThis.fetch;

    const loaded = await loadTileIndex({ baseUrl: "https://tiles.example.com/v1" });
    expect(loaded).toEqual(sampleIndex);
    expect(strictFetch).toHaveBeenCalledTimes(1);
  });
});
