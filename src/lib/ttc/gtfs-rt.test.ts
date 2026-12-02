import { describe, expect, it, vi } from "vitest";
import { createGtfsRtElevatorClient, TTC_GTFS_RT_ACCESSIBILITY_URL } from "./gtfs-rt";
import { decodeGtfsRtFeedMessage, GtfsRtDecodeError } from "./gtfs-rt-decoder";
import type { StaticStopsFile } from "./types";

const textEncoder = new TextEncoder();

function encodeVarint(value: number): number[] {
  let n = value;
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error("Test helper expects non-negative safe integer");
  }
  const bytes: number[] = [];
  while (n >= 0x80) {
    bytes.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  bytes.push(n);
  return bytes;
}

function encodeTag(fieldNumber: number, wireType: number): number[] {
  return encodeVarint((fieldNumber << 3) | wireType);
}

function encodeVarintField(fieldNumber: number, value: number): number[] {
  return [...encodeTag(fieldNumber, 0), ...encodeVarint(value)];
}

function encodeBytesField(fieldNumber: number, payload: number[] | Uint8Array): number[] {
  const arr = Array.isArray(payload) ? payload : Array.from(payload);
  return [...encodeTag(fieldNumber, 2), ...encodeVarint(arr.length), ...arr];
}

function encodeStringField(fieldNumber: number, value: string): number[] {
  return encodeBytesField(fieldNumber, textEncoder.encode(value));
}

function encodeTranslation(text: string, language?: string): number[] {
  const out = [...encodeStringField(1, text)];
  if (language !== undefined) {
    out.push(...encodeStringField(2, language));
  }
  return out;
}

function encodeTranslatedString(
  translations: Array<{ text: string; language?: string }>,
): number[] {
  const out: number[] = [];
  for (const t of translations) {
    out.push(...encodeBytesField(1, encodeTranslation(t.text, t.language)));
  }
  return out;
}

function encodeTimeRange(start?: number, end?: number): number[] {
  const out: number[] = [];
  if (start !== undefined) out.push(...encodeVarintField(1, start));
  if (end !== undefined) out.push(...encodeVarintField(2, end));
  return out;
}

function encodeEntitySelector(opts: {
  agencyId?: string;
  routeId?: string;
  routeType?: number;
  stopId?: string;
  directionId?: number;
}): number[] {
  const out: number[] = [];
  if (opts.agencyId !== undefined) out.push(...encodeStringField(1, opts.agencyId));
  if (opts.routeId !== undefined) out.push(...encodeStringField(2, opts.routeId));
  if (opts.routeType !== undefined) out.push(...encodeVarintField(3, opts.routeType));
  if (opts.stopId !== undefined) out.push(...encodeStringField(5, opts.stopId));
  if (opts.directionId !== undefined) out.push(...encodeVarintField(6, opts.directionId));
  return out;
}

function encodeAlert(opts: {
  activePeriods?: Array<{ start?: number; end?: number }>;
  informedEntities?: Array<{
    agencyId?: string;
    routeId?: string;
    routeType?: number;
    stopId?: string;
    directionId?: number;
  }>;
  cause?: number;
  effect?: number;
  headerTranslations?: Array<{ text: string; language?: string }>;
}): number[] {
  const out: number[] = [];
  for (const period of opts.activePeriods ?? []) {
    out.push(...encodeBytesField(1, encodeTimeRange(period.start, period.end)));
  }
  for (const entity of opts.informedEntities ?? []) {
    out.push(...encodeBytesField(5, encodeEntitySelector(entity)));
  }
  if (opts.cause !== undefined) out.push(...encodeVarintField(6, opts.cause));
  if (opts.effect !== undefined) out.push(...encodeVarintField(7, opts.effect));
  if (opts.headerTranslations) {
    out.push(...encodeBytesField(10, encodeTranslatedString(opts.headerTranslations)));
  }
  return out;
}

function encodeFeedMessage(opts: {
  version?: string;
  timestamp?: number;
  entities?: Array<{
    id: string;
    isDeleted?: boolean;
    alert?: Parameters<typeof encodeAlert>[0];
    tripUpdateBytes?: number[];
  }>;
}): Uint8Array {
  const header: number[] = [];
  if (opts.version !== undefined) header.push(...encodeStringField(1, opts.version));
  if (opts.timestamp !== undefined) header.push(...encodeVarintField(3, opts.timestamp));

  const out: number[] = [...encodeBytesField(1, header)];
  for (const entity of opts.entities ?? []) {
    const entityBytes: number[] = [...encodeStringField(1, entity.id)];
    if (entity.isDeleted !== undefined) {
      entityBytes.push(...encodeVarintField(2, entity.isDeleted ? 1 : 0));
    }
    if (entity.tripUpdateBytes) {
      entityBytes.push(...encodeBytesField(3, entity.tripUpdateBytes));
    }
    if (entity.alert) {
      entityBytes.push(...encodeBytesField(5, encodeAlert(entity.alert)));
    }
    out.push(...encodeBytesField(2, entityBytes));
  }
  return new Uint8Array(out);
}

describe("decodeGtfsRtFeedMessage", () => {
  it("decodes header timestamp and alert fields from GTFS-RT v2 binary wire bytes", () => {
    const payload = encodeFeedMessage({
      version: "2.0",
      timestamp: 1_760_000_123,
      entities: [
        {
          id: "alert-1",
          alert: {
            activePeriods: [{ start: 1_760_000_000, end: 1_760_010_000 }, { start: 1_760_020_000 }],
            informedEntities: [
              { agencyId: "TTC", routeId: "1", routeType: 1, stopId: "14402", directionId: 0 },
              { stopId: "14403" },
            ],
            cause: 6,
            effect: 11,
            headerTranslations: [
              { text: "Finch: Ascenseur hors service", language: "fr" },
              { text: "Finch: Elevator out of service", language: "en" },
            ],
          },
        },
        {
          id: "deleted-alert",
          isDeleted: true,
          alert: {
            headerTranslations: [{ text: "Union: Elevator out of service", language: "en" }],
          },
        },
        {
          id: "trip-update-only",
          tripUpdateBytes: encodeStringField(1, "trip-1"),
        },
      ],
    });

    const decoded = decodeGtfsRtFeedMessage(payload);
    expect(decoded.headerTimestamp).toBe(1_760_000_123);
    expect(decoded.gtfsRealtimeVersion).toBe("2.0");
    expect(decoded.alerts).toHaveLength(1);
    expect(decoded.alerts[0]).toEqual({
      id: "alert-1",
      activePeriods: [
        { start: 1_760_000_000, end: 1_760_010_000 },
        { start: 1_760_020_000, end: 0 },
      ],
      informedEntities: [
        { agencyId: "TTC", routeId: "1", routeType: 1, stopId: "14402", directionId: 0 },
        { stopId: "14403" },
      ],
      cause: 6,
      effect: 11,
      headerText: "Finch: Elevator out of service",
      headerTranslations: [
        { text: "Finch: Ascenseur hors service", language: "fr" },
        { text: "Finch: Elevator out of service", language: "en" },
      ],
    });
  });

  it("skips unknown wire fields (varint, fixed64, length-delimited, group, fixed32) safely", () => {
    const unknownFields = [
      ...encodeVarintField(99, 123456),
      ...encodeTag(98, 1),
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      ...encodeStringField(97, "unknown-extension"),
      ...encodeTag(96, 3),
      ...encodeVarintField(1, 7),
      ...encodeTag(96, 4),
      ...encodeTag(95, 5),
      10,
      20,
      30,
      40,
    ];

    const headerWithUnknown = [
      ...encodeStringField(1, "2.0"),
      ...unknownFields,
      ...encodeVarintField(3, 1_760_000_999),
    ];

    const alertWithUnknown = [
      ...encodeBytesField(1, [...encodeTimeRange(100, 200), ...encodeVarintField(42, 1)]),
      ...encodeBytesField(5, [
        ...encodeEntitySelector({ stopId: "14402" }),
        ...encodeVarintField(42, 9),
      ]),
      ...unknownFields,
      ...encodeBytesField(
        11,
        encodeTranslatedString([{ text: "ignored description", language: "en" }]),
      ),
      ...encodeBytesField(
        10,
        encodeTranslatedString([{ text: "Union: Elevator out", language: "en" }]),
      ),
    ];

    const entityWithUnknown = [
      ...encodeStringField(1, "e-unknown"),
      ...unknownFields,
      ...encodeBytesField(5, alertWithUnknown),
    ];

    const payload = new Uint8Array([
      ...unknownFields,
      ...encodeBytesField(1, headerWithUnknown),
      ...encodeBytesField(2, entityWithUnknown),
    ]);

    const decoded = decodeGtfsRtFeedMessage(payload);
    expect(decoded.headerTimestamp).toBe(1_760_000_999);
    expect(decoded.alerts).toHaveLength(1);
    expect(decoded.alerts[0].id).toBe("e-unknown");
    expect(decoded.alerts[0].headerText).toBe("Union: Elevator out");
    expect(decoded.alerts[0].informedEntities).toEqual([{ stopId: "14402" }]);
  });

  it("throws GtfsRtDecodeError on empty, truncated, missing-header, or invalid-wire-type buffers", () => {
    const valid = encodeFeedMessage({
      version: "2.0",
      timestamp: 1_760_000_000,
      entities: [
        {
          id: "a1",
          alert: {
            headerTranslations: [{ text: "Union: Elevator out", language: "en" }],
          },
        },
      ],
    });

    // Empty payload
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array(0))).toThrow(GtfsRtDecodeError);

    // Truncated buffer (cut mid-message)
    expect(() => decodeGtfsRtFeedMessage(valid.subarray(0, valid.length - 3))).toThrow(
      GtfsRtDecodeError,
    );

    // Truncated varint (MSB set at EOF)
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([0x08, 0x80]))).toThrow(GtfsRtDecodeError);

    // Invalid wire types 6 and 7
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([...encodeTag(1, 6)]))).toThrow(
      GtfsRtDecodeError,
    );
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([...encodeTag(1, 7)]))).toThrow(
      GtfsRtDecodeError,
    );

    // Unexpected end-group wire type 4
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([...encodeTag(1, 4)]))).toThrow(
      GtfsRtDecodeError,
    );

    // Truncated fixed64 / fixed32
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([...encodeTag(99, 1), 1, 2, 3]))).toThrow(
      GtfsRtDecodeError,
    );
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([...encodeTag(99, 5), 1, 2]))).toThrow(
      GtfsRtDecodeError,
    );

    // Missing FeedMessage.header
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([...encodeVarintField(99, 1)]))).toThrow(
      GtfsRtDecodeError,
    );

    // Wrong wire type on known field (FeedMessage.header with varint wire type)
    expect(() => decodeGtfsRtFeedMessage(new Uint8Array([...encodeVarintField(1, 42)]))).toThrow(
      GtfsRtDecodeError,
    );
  });
});

function buildTestStops(): StaticStopsFile {
  return {
    schemaVersion: 1,
    parents: {
      "parent-finch": {
        name: "Finch Station",
        normalizedName: "finch",
        lat: 43.7805,
        lng: -79.4153,
        entrances: [],
      },
      "parent-museum": {
        name: "Museum Station",
        normalizedName: "museum",
        lat: 43.6671,
        lng: -79.3936,
        entrances: [],
      },
      "parent-aga-khan": {
        name: "Aga Khan Park & Museum",
        normalizedName: "aga khan park and museum",
        lat: 43.7255,
        lng: -79.3324,
        entrances: [],
      },
      "parent-tmu": {
        name: "TMU Station",
        normalizedName: "tmu",
        lat: 43.6561,
        lng: -79.3802,
        entrances: [],
      },
      "parent-bloor-yonge": {
        name: "Bloor-Yonge Station",
        normalizedName: "bloor yonge",
        lat: 43.6709,
        lng: -79.3857,
        entrances: [],
      },
      "parent-saint-george": {
        name: "Saint George Station",
        normalizedName: "saint george",
        lat: 43.6682,
        lng: -79.3998,
        entrances: [],
      },
    },
    stops: {
      "stop-finch-nb": {
        name: "Finch Station - Northbound Platform",
        normalizedName: "finch",
        lat: 43.7805,
        lng: -79.4153,
        wheelchairBoarding: 1,
        parentStationId: "parent-finch",
      },
      "stop-jane-and-finch": {
        name: "Jane and Finch",
        normalizedName: "jane and finch",
        lat: 43.7568,
        lng: -79.5162,
        wheelchairBoarding: 1,
      },
      "stop-museum-nb": {
        name: "Museum Station - Northbound Platform",
        normalizedName: "museum",
        lat: 43.6671,
        lng: -79.3936,
        wheelchairBoarding: 2,
        parentStationId: "parent-museum",
      },
      "stop-aga-khan": {
        name: "Aga Khan Park & Museum",
        normalizedName: "aga khan park and museum",
        lat: 43.7255,
        lng: -79.3324,
        wheelchairBoarding: 1,
        parentStationId: "parent-aga-khan",
      },
      "stop-tmu-sb": {
        name: "TMU Station - Southbound Platform",
        normalizedName: "tmu",
        lat: 43.6561,
        lng: -79.3802,
        wheelchairBoarding: 1,
        parentStationId: "parent-tmu",
      },
      "stop-bloor-nb": {
        name: "Bloor Station - Northbound Platform",
        normalizedName: "bloor",
        lat: 43.6709,
        lng: -79.3857,
        wheelchairBoarding: 1,
        parentStationId: "parent-bloor-yonge",
      },
      "stop-saint-george-eb": {
        name: "Saint George Station - Eastbound Platform",
        normalizedName: "saint george",
        lat: 43.6682,
        lng: -79.3998,
        wheelchairBoarding: 1,
        parentStationId: "parent-saint-george",
      },
    },
  };
}

function binaryResponse(bytes: Uint8Array, status = 200): Response {
  const copy = new Uint8Array(bytes);
  return new Response(copy.buffer, {
    status,
    headers: { "Content-Type": "application/x-protobuf" },
  });
}

describe("createGtfsRtElevatorClient", () => {
  it("fetches only the official GTFS-RT URL, filters escalators, and blocks Finch/Museum substring bleed while honoring aliases", async () => {
    const stops = buildTestStops();
    const payload = encodeFeedMessage({
      version: "2.0",
      timestamp: 1_760_000_500,
      entities: [
        {
          id: "escalator-only",
          alert: {
            informedEntities: [{ stopId: "stop-finch-nb" }],
            headerTranslations: [{ text: "Finch: Escalator out of service", language: "en" }],
          },
        },
        {
          id: "finch-elevator",
          alert: {
            activePeriods: [{ start: 1_760_000_000, end: 0 }],
            informedEntities: [{ stopId: "stop-finch-nb" }, { stopId: "stop-jane-and-finch" }],
            headerTranslations: [
              {
                text: "Finch: Elevator between concourse and platform out of service",
                language: "en",
              },
            ],
          },
        },
        {
          id: "museum-false-aga-khan",
          alert: {
            informedEntities: [{ stopId: "stop-aga-khan" }],
            headerTranslations: [{ text: "Museum: Elevator out of service", language: "en" }],
          },
        },
        {
          id: "dundas-tmu-alias",
          alert: {
            informedEntities: [{ stopId: "stop-tmu-sb" }],
            headerTranslations: [{ text: "Dundas: Elevator out of service", language: "en" }],
          },
        },
        {
          id: "bloor-alias",
          alert: {
            informedEntities: [{ stopId: "stop-bloor-nb" }],
            headerTranslations: [{ text: "Bloor: Elevator out of service", language: "en" }],
          },
        },
        {
          id: "st-george-alias",
          alert: {
            informedEntities: [{ stopId: "stop-saint-george-eb" }],
            headerTranslations: [{ text: "St. George: Elevator out of service", language: "en" }],
          },
        },
      ],
    });

    const fetchFn = vi.fn<typeof fetch>(async (input) => {
      expect(String(input)).toBe(TTC_GTFS_RT_ACCESSIBILITY_URL);
      return binaryResponse(payload);
    });

    const client = createGtfsRtElevatorClient({ fetchFn });
    const result = await client.getAlertsForStops(stops);

    expect(result.status).toBe("OK");
    if (result.status !== "OK") throw new Error("Expected OK");
    expect(result.feedTimestamp).toBe(1_760_000_500);
    expect(result.alerts.map((a) => a.id)).toEqual([
      "finch-elevator",
      "dundas-tmu-alias",
      "bloor-alias",
      "st-george-alias",
    ]);

    expect(result.alerts[0]).toEqual({
      id: "finch-elevator",
      stationName: "Finch Station",
      stationPrefix: "Finch",
      headerText: "Finch: Elevator between concourse and platform out of service",
      parentStationIds: ["parent-finch"],
      stopIds: ["stop-finch-nb"],
      activePeriods: [{ start: 1_760_000_000, end: 0 }],
    });
  });

  it("caches responses for 2-minute TTL and coalesces concurrent in-flight requests", async () => {
    const stops = buildTestStops();
    let currentTime = 1_000_000;
    let resolveFetch!: (res: Response) => void;
    let callCount = 0;

    const payload1 = encodeFeedMessage({
      timestamp: 100,
      entities: [
        {
          id: "a1",
          alert: {
            informedEntities: [{ stopId: "parent-finch" }],
            headerTranslations: [{ text: "Finch: Elevator out", language: "en" }],
          },
        },
      ],
    });
    const payload2 = encodeFeedMessage({
      timestamp: 200,
      entities: [
        {
          id: "a2",
          alert: {
            informedEntities: [{ stopId: "parent-tmu" }],
            headerTranslations: [{ text: "TMU: Elevator out", language: "en" }],
          },
        },
      ],
    });

    const fetchFn = vi.fn<typeof fetch>(() => {
      callCount++;
      if (callCount === 1) {
        return new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        });
      }
      return Promise.resolve(binaryResponse(payload2));
    });

    const client = createGtfsRtElevatorClient({
      fetchFn,
      now: () => currentTime,
    });

    // Two concurrent calls coalesce into one fetch.
    const p1 = client.getAlertsForStops(stops);
    const p2 = client.getAlertsForStops(stops);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    resolveFetch(binaryResponse(payload1));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe("OK");
    expect(r2.status).toBe("OK");

    // Within 2 minutes (119,999ms later) -> served from cache.
    currentTime += 119_999;
    const r3 = await client.getAlertsForStops(stops);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(r3.status).toBe("OK");
    if (r3.status === "OK") {
      expect(r3.feedTimestamp).toBe(100);
    }

    // At 120,000ms -> TTL expired, refetches.
    currentTime += 1;
    const r4 = await client.getAlertsForStops(stops);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(r4.status).toBe("OK");
    if (r4.status === "OK") {
      expect(r4.feedTimestamp).toBe(200);
      expect(r4.alerts.map((a) => a.id)).toEqual(["a2"]);
    }
  });

  it("returns UNAVAILABLE without caching empty list on HTTP, network, timeout, or decode failure", async () => {
    const stops = buildTestStops();
    const validPayload = encodeFeedMessage({
      timestamp: 300,
      entities: [
        {
          id: "recovered",
          alert: {
            informedEntities: [{ stopId: "stop-finch-nb" }],
            headerTranslations: [{ text: "Finch: Elevator out", language: "en" }],
          },
        },
      ],
    });

    // 1. HTTP 503 -> UNAVAILABLE, next call still fetches and recovers
    const httpFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }))
      .mockResolvedValueOnce(binaryResponse(validPayload));

    const httpClient = createGtfsRtElevatorClient({ fetchFn: httpFetch });
    const fail1 = await httpClient.getAlertsForStops(stops);
    expect(fail1).toEqual({
      status: "UNAVAILABLE",
      reason: "HTTP_ERROR",
      message: "TTC GTFS-RT returned HTTP 503",
    });
    const ok1 = await httpClient.getAlertsForStops(stops);
    expect(ok1.status).toBe("OK");
    expect(httpFetch).toHaveBeenCalledTimes(2);

    // 2. Network error -> UNAVAILABLE, not cached
    const netFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("ECONNRESET"))
      .mockResolvedValueOnce(binaryResponse(validPayload));

    const netClient = createGtfsRtElevatorClient({ fetchFn: netFetch });
    const fail2 = await netClient.getAlertsForStops(stops);
    expect(fail2).toEqual({
      status: "UNAVAILABLE",
      reason: "FETCH_ERROR",
      message: "ECONNRESET",
    });
    expect((await netClient.getAlertsForStops(stops)).status).toBe("OK");
    expect(netFetch).toHaveBeenCalledTimes(2);

    // 3. Corrupt protobuf -> UNAVAILABLE (DECODE_ERROR), not cached
    const badFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(binaryResponse(new Uint8Array([0x08, 0x80])))
      .mockResolvedValueOnce(binaryResponse(validPayload));

    const badClient = createGtfsRtElevatorClient({ fetchFn: badFetch });
    const fail3 = await badClient.getAlertsForStops(stops);
    expect(fail3.status).toBe("UNAVAILABLE");
    if (fail3.status === "UNAVAILABLE") {
      expect(fail3.reason).toBe("DECODE_ERROR");
    }
    expect((await badClient.getAlertsForStops(stops)).status).toBe("OK");
    expect(badFetch).toHaveBeenCalledTimes(2);

    // 4. Timeout -> UNAVAILABLE (TIMEOUT), aborts signal, not cached
    let observedAborted = false;
    const slowFetch = vi
      .fn<typeof fetch>()
      .mockImplementationOnce((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            observedAborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      })
      .mockResolvedValueOnce(binaryResponse(validPayload));

    const timeoutClient = createGtfsRtElevatorClient({
      fetchFn: slowFetch,
      timeoutMs: 15,
    });
    const fail4 = await timeoutClient.getAlertsForStops(stops);
    expect(observedAborted).toBe(true);
    expect(fail4.status).toBe("UNAVAILABLE");
    if (fail4.status === "UNAVAILABLE") {
      expect(fail4.reason).toBe("TIMEOUT");
    }
    expect((await timeoutClient.getAlertsForStops(stops)).status).toBe("OK");
    expect(slowFetch).toHaveBeenCalledTimes(2);
  });

  it("does not populate cache when a timed-out fetch ignores AbortSignal and resolves late", async () => {
    const stops = buildTestStops();
    const latePayload = encodeFeedMessage({
      timestamp: 111,
      entities: [
        {
          id: "late-alert",
          alert: {
            informedEntities: [{ stopId: "stop-finch-nb" }],
            headerTranslations: [{ text: "Finch: Elevator out (stale late)", language: "en" }],
          },
        },
      ],
    });
    const freshPayload = encodeFeedMessage({
      timestamp: 222,
      entities: [
        {
          id: "fresh-alert",
          alert: {
            informedEntities: [{ stopId: "stop-tmu-sb" }],
            headerTranslations: [{ text: "TMU: Elevator out (fresh)", language: "en" }],
          },
        },
      ],
    });

    let resolveLate!: (res: Response) => void;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            // Intentionally ignore init?.signal to simulate a fetch ignoring AbortSignal.
            resolveLate = resolve;
          }),
      )
      .mockResolvedValueOnce(binaryResponse(freshPayload));

    const client = createGtfsRtElevatorClient({
      fetchFn,
      timeoutMs: 10,
    });

    const timedOutResult = await client.getAlertsForStops(stops);
    expect(timedOutResult.status).toBe("UNAVAILABLE");
    if (timedOutResult.status === "UNAVAILABLE") {
      expect(timedOutResult.reason).toBe("TIMEOUT");
    }

    // Late resolution arrives after timeout has already returned UNAVAILABLE.
    resolveLate(binaryResponse(latePayload));
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Cache must still be empty; next call must refetch and return freshPayload.
    const nextResult = await client.getAlertsForStops(stops);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(nextResult.status).toBe("OK");
    if (nextResult.status === "OK") {
      expect(nextResult.feedTimestamp).toBe(222);
      expect(nextResult.alerts.map((a) => a.id)).toEqual(["fresh-alert"]);
    }
  });

  it("handles missing station prefix, Cedarvale/Sheppard aliases, and parent stopIds", async () => {
    const stops = buildTestStops();
    stops.parents["parent-cedarvale"] = {
      name: "Cedarvale Station",
      normalizedName: "cedarvale",
      lat: 43.6992,
      lng: -79.4358,
      entrances: [],
    };
    stops.parents["parent-sheppard-yonge"] = {
      name: "Sheppard-Yonge Station",
      normalizedName: "sheppard yonge",
      lat: 43.7615,
      lng: -79.4109,
      entrances: [],
    };

    const payload = encodeFeedMessage({
      timestamp: 400,
      entities: [
        {
          id: "no-colon",
          alert: {
            informedEntities: [{ stopId: "parent-finch" }],
            headerTranslations: [{ text: "Elevator out of service at Finch", language: "en" }],
          },
        },
        {
          id: "cedarvale-alias",
          alert: {
            informedEntities: [{ stopId: "parent-cedarvale" }],
            headerTranslations: [
              { text: "Eglinton West: Elevator out of service", language: "en" },
            ],
          },
        },
        {
          id: "sheppard-alias",
          alert: {
            informedEntities: [{ stopId: "parent-sheppard-yonge" }],
            headerTranslations: [{ text: "Sheppard: Elevator out of service", language: "en" }],
          },
        },
      ],
    });

    const client = createGtfsRtElevatorClient({
      fetchFn: async () => binaryResponse(payload),
    });
    const res = await client.getAlertsForStops(stops);
    expect(res.status).toBe("OK");
    if (res.status !== "OK") throw new Error("Expected OK");
    expect(res.alerts.map((a) => a.id)).toEqual(["cedarvale-alias", "sheppard-alias"]);
  });
});
