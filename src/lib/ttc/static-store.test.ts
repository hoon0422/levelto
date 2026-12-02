import { describe, expect, it, vi } from "vitest";
import { createTtcStaticStore, getTtcStaticData, resetTtcStaticStoreCache } from "./static-store";
import type { StaticPatternsFile, StaticStopsFile } from "./types";

function makeStopsFixture(): StaticStopsFile {
  return {
    schemaVersion: 1,
    parents: {
      "parent-union": {
        name: "Union Station",
        normalizedName: "union",
        lat: 43.6453,
        lng: -79.3806,
        entrances: [],
      },
    },
    stops: {
      "stop-union-nb": {
        name: "Union Station - Northbound Platform",
        normalizedName: "union",
        lat: 43.6453,
        lng: -79.3806,
        wheelchairBoarding: 1,
        parentStationId: "parent-union",
      },
      "stop-king-eb": {
        name: "King Station - Eastbound Platform",
        normalizedName: "king",
        lat: 43.6491,
        lng: -79.3778,
        wheelchairBoarding: 2,
      },
    },
  };
}

function makePatternsFixture(): StaticPatternsFile {
  return {
    schemaVersion: 1,
    routes: {
      "1": {
        routeType: 1,
        routeLongName: "Line 1 (Yonge-University)",
        patterns: [
          {
            directionId: 0,
            headsigns: ["Finch"],
            stopIds: ["stop-union-nb", "stop-king-eb"],
          },
        ],
      },
    },
  };
}

describe("createTtcStaticStore", () => {
  it("loads remote stops.json and patterns.json in parallel when baseUrl is set and builds routeStopIds", async () => {
    const stops = makeStopsFixture();
    const patterns = makePatternsFixture();
    const requestedUrls: string[] = [];

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith("/ttc/stops.json")) {
        return Response.json(stops);
      }
      if (url.endsWith("/ttc/patterns.json")) {
        return Response.json(patterns);
      }
      return new Response("Not Found", { status: 404 });
    });

    const store = createTtcStaticStore({
      baseUrl: "https://cdn.example.com/pedestrian-tiles/",
      fetchFn,
    });

    const result = await store.getData();

    expect(requestedUrls).toEqual([
      "https://cdn.example.com/pedestrian-tiles/ttc/stops.json",
      "https://cdn.example.com/pedestrian-tiles/ttc/patterns.json",
    ]);
    expect(result.status).toBe("OK");
    if (result.status !== "OK") throw new Error("Expected OK");
    expect(result.data.stops).toEqual(stops);
    expect(result.data.patterns).toEqual(patterns);
    expect(result.data.routeStopIds.get("1")).toEqual(new Set(["stop-union-nb", "stop-king-eb"]));
  });

  it("falls back to local public/data/ttc files when baseUrl is unset without calling fetch", async () => {
    const stops = makeStopsFixture();
    const patterns = makePatternsFixture();
    const fetchFn = vi.fn<typeof fetch>();
    const readFileFn = vi.fn(async (filePath: string) => {
      if (filePath.endsWith("public/data/ttc/stops.json")) {
        return JSON.stringify(stops);
      }
      if (filePath.endsWith("public/data/ttc/patterns.json")) {
        return JSON.stringify(patterns);
      }
      throw new Error(`Unexpected path: ${filePath}`);
    });

    const originalBaseUrl = process.env.NEXT_PUBLIC_TILES_BASE_URL;
    delete process.env.NEXT_PUBLIC_TILES_BASE_URL;
    try {
      const store = createTtcStaticStore({
        fetchFn,
        readFileFn,
      });

      const result = await store.getData();

      expect(fetchFn).not.toHaveBeenCalled();
      expect(readFileFn).toHaveBeenCalledTimes(2);
      expect(result.status).toBe("OK");
      if (result.status !== "OK") throw new Error("Expected OK");
      expect(result.data.stops).toEqual(stops);
      expect(result.data.patterns).toEqual(patterns);
      expect(result.data.routeStopIds.get("1")).toEqual(new Set(["stop-union-nb", "stop-king-eb"]));
    } finally {
      if (originalBaseUrl !== undefined) {
        process.env.NEXT_PUBLIC_TILES_BASE_URL = originalBaseUrl;
      }
    }
  });

  it("caches static data for 1 hour (3,600,000 ms) and coalesces concurrent in-flight loads", async () => {
    const stops1 = makeStopsFixture();
    const patterns1 = makePatternsFixture();
    const stops2 = makeStopsFixture();
    stops2.stops["stop-king-eb"].wheelchairBoarding = 1;
    const patterns2 = makePatternsFixture();

    let currentTime = 10_000;
    let resolveStops!: (res: Response) => void;
    let resolvePatterns!: (res: Response) => void;
    let wave = 0;

    const fetchFn = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.endsWith("/ttc/stops.json")) {
        wave++;
        if (wave === 1) {
          return new Promise<Response>((resolve) => {
            resolveStops = resolve;
          });
        }
        return Promise.resolve(Response.json(stops2));
      }
      if (wave === 1) {
        return new Promise<Response>((resolve) => {
          resolvePatterns = resolve;
        });
      }
      return Promise.resolve(Response.json(patterns2));
    });

    const store = createTtcStaticStore({
      baseUrl: "https://cdn.example.com",
      fetchFn,
      now: () => currentTime,
    });

    // Two concurrent calls share one pair of fetches.
    const p1 = store.getData();
    const p2 = store.getData();
    expect(fetchFn).toHaveBeenCalledTimes(2);

    resolveStops(Response.json(stops1));
    resolvePatterns(Response.json(patterns1));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe("OK");
    expect(r2.status).toBe("OK");
    if (r1.status === "OK" && r2.status === "OK") {
      expect(r1.data).toBe(r2.data);
    }

    // Within 1 hour (3,599,999 ms later) -> served from cache.
    currentTime += 3_599_999;
    const r3 = await store.getData();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(r3.status).toBe("OK");

    // At 3,600,000 ms -> TTL expired, refetches.
    currentTime += 1;
    const r4 = await store.getData();
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(r4.status).toBe("OK");
    if (r4.status === "OK") {
      expect(r4.data.stops.stops["stop-king-eb"].wheelchairBoarding).toBe(1);
    }

    // clearCache forces immediate reload.
    store.clearCache();
    await store.getData();
    expect(fetchFn).toHaveBeenCalledTimes(6);
  });

  it("returns UNAVAILABLE without throwing or caching on HTTP, network, timeout, read, parse, or schema errors", async () => {
    const validStops = makeStopsFixture();
    const validPatterns = makePatternsFixture();

    // 1. HTTP 503 on one of the two parallel files -> UNAVAILABLE, next call recovers
    const httpFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(validStops))
      .mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }))
      .mockResolvedValueOnce(Response.json(validStops))
      .mockResolvedValueOnce(Response.json(validPatterns));

    const httpStore = createTtcStaticStore({
      baseUrl: "https://cdn.example.com",
      fetchFn: httpFetch,
    });
    const rHttpFail = await httpStore.getData();
    expect(rHttpFail.status).toBe("UNAVAILABLE");
    if (rHttpFail.status === "UNAVAILABLE") {
      expect(rHttpFail.reason).toBe("HTTP_ERROR");
    }
    expect((await httpStore.getData()).status).toBe("OK");
    expect(httpFetch).toHaveBeenCalledTimes(4);

    // 2. Network error -> UNAVAILABLE (FETCH_ERROR), not cached
    const netFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(Response.json(validPatterns))
      .mockResolvedValueOnce(Response.json(validStops))
      .mockResolvedValueOnce(Response.json(validPatterns));

    const netStore = createTtcStaticStore({
      baseUrl: "https://cdn.example.com",
      fetchFn: netFetch,
    });
    const rNetFail = await netStore.getData();
    expect(rNetFail.status).toBe("UNAVAILABLE");
    if (rNetFail.status === "UNAVAILABLE") {
      expect(rNetFail.reason).toBe("FETCH_ERROR");
    }
    expect((await netStore.getData()).status).toBe("OK");

    // 3. Timeout -> UNAVAILABLE (TIMEOUT), aborts signal, not cached
    let abortCount = 0;
    let attempt = 0;
    const slowFetch = vi.fn<typeof fetch>((input, init) => {
      const url = String(input);
      if (attempt < 2) {
        attempt++;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            abortCount++;
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return Promise.resolve(
        url.endsWith("/ttc/stops.json") ? Response.json(validStops) : Response.json(validPatterns),
      );
    });

    const timeoutStore = createTtcStaticStore({
      baseUrl: "https://cdn.example.com",
      fetchFn: slowFetch,
      timeoutMs: 15,
    });
    const rTimeout = await timeoutStore.getData();
    expect(abortCount).toBe(2);
    expect(rTimeout.status).toBe("UNAVAILABLE");
    if (rTimeout.status === "UNAVAILABLE") {
      expect(rTimeout.reason).toBe("TIMEOUT");
    }
    expect((await timeoutStore.getData()).status).toBe("OK");

    // 4. Local read error -> UNAVAILABLE (READ_ERROR), not cached
    let readAttempt = 0;
    const readFileFn = vi.fn(async (filePath: string) => {
      readAttempt++;
      if (readAttempt <= 2) {
        throw new Error("ENOENT: no such file");
      }
      return filePath.endsWith("stops.json")
        ? JSON.stringify(validStops)
        : JSON.stringify(validPatterns);
    });
    const localStore = createTtcStaticStore({
      baseUrl: "",
      readFileFn,
    });
    const rReadFail = await localStore.getData();
    expect(rReadFail.status).toBe("UNAVAILABLE");
    if (rReadFail.status === "UNAVAILABLE") {
      expect(rReadFail.reason).toBe("READ_ERROR");
    }
    expect((await localStore.getData()).status).toBe("OK");

    // 5. Invalid JSON -> UNAVAILABLE (PARSE_ERROR)
    const parseStore = createTtcStaticStore({
      baseUrl: "",
      readFileFn: async () => "{not-json",
    });
    const rParseFail = await parseStore.getData();
    expect(rParseFail.status).toBe("UNAVAILABLE");
    if (rParseFail.status === "UNAVAILABLE") {
      expect(rParseFail.reason).toBe("PARSE_ERROR");
    }

    // 6. Invalid schemaVersion -> UNAVAILABLE (INVALID_SCHEMA)
    const badSchemaStore = createTtcStaticStore({
      baseUrl: "https://cdn.example.com",
      fetchFn: async (input) =>
        String(input).endsWith("/ttc/stops.json")
          ? Response.json({ ...validStops, schemaVersion: 2 })
          : Response.json(validPatterns),
    });
    const rSchemaFail = await badSchemaStore.getData();
    expect(rSchemaFail.status).toBe("UNAVAILABLE");
    if (rSchemaFail.status === "UNAVAILABLE") {
      expect(rSchemaFail.reason).toBe("INVALID_SCHEMA");
    }
  });

  it("exposes default singleton helpers getTtcStaticData and resetTtcStaticStoreCache", async () => {
    resetTtcStaticStoreCache();
    const originalBaseUrl = process.env.NEXT_PUBLIC_TILES_BASE_URL;
    process.env.NEXT_PUBLIC_TILES_BASE_URL = "https://cdn.example.test";
    const stops = makeStopsFixture();
    const patterns = makePatternsFixture();
    let failFetch = false;
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (failFetch) {
        return new Response("Unavailable", { status: 503 });
      }
      const url = String(input);
      if (url.endsWith("/ttc/stops.json")) return Response.json(stops);
      if (url.endsWith("/ttc/patterns.json")) return Response.json(patterns);
      return new Response("Not Found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const first = await getTtcStaticData();
      expect(first.status).toBe("OK");
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Cached hit: does not re-fetch
      const second = await getTtcStaticData();
      expect(second.status).toBe("OK");
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Reset clears singleton cache so next call re-fetches and fails safely
      resetTtcStaticStoreCache();
      failFetch = true;
      const third = await getTtcStaticData();
      expect(third.status).toBe("UNAVAILABLE");
    } finally {
      vi.unstubAllGlobals();
      resetTtcStaticStoreCache();
      if (originalBaseUrl === undefined) {
        delete process.env.NEXT_PUBLIC_TILES_BASE_URL;
      } else {
        process.env.NEXT_PUBLIC_TILES_BASE_URL = originalBaseUrl;
      }
    }
  });
});
