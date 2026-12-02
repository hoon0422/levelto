import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHttpTransitProvider, planRoute } from "@/lib/routing";
import type { GraphTile } from "@/lib/routing/types";
import { createFixtureSource, makeEdge } from "./hybrid-test-fixtures";

const GOOGLE_ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes";
const TILES_BASE_URL = "https://tiles.example.test";
const GTFS_RT_URL = "https://gtfsrt.ttc.ca/alerts/accessibility?format=binary";

const ORIGIN = { lat: 43.651, lng: -79.395 };
const DESTINATION = { lat: 43.6645, lng: -79.395 };

const textEncoder = new TextEncoder();

function encodeVarint(value: number): number[] {
  let n = value;
  const bytes: number[] = [];
  while (n >= 0x80) {
    bytes.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  bytes.push(n);
  return bytes;
}

function encodeBytesField(fieldNumber: number, payload: number[] | Uint8Array): number[] {
  const arr = Array.isArray(payload) ? payload : Array.from(payload);
  return [...encodeVarint((fieldNumber << 3) | 2), ...encodeVarint(arr.length), ...arr];
}

function encodeStringField(fieldNumber: number, value: string): number[] {
  return encodeBytesField(fieldNumber, textEncoder.encode(value));
}

function encodeVarintField(fieldNumber: number, value: number): number[] {
  return [...encodeVarint((fieldNumber << 3) | 0), ...encodeVarint(value)];
}

function encodeFeedMessage(opts: {
  timestamp: number;
  alerts?: Array<{
    id: string;
    stopId: string;
    headerText: string;
    start?: number;
    end?: number;
  }>;
}): Uint8Array {
  const header = [...encodeStringField(1, "2.0"), ...encodeVarintField(3, opts.timestamp)];
  const out = [...encodeBytesField(1, header)];

  for (const alert of opts.alerts ?? []) {
    const timeRange: number[] = [];
    if (alert.start !== undefined) timeRange.push(...encodeVarintField(1, alert.start));
    if (alert.end !== undefined) timeRange.push(...encodeVarintField(2, alert.end));

    const translation = [...encodeStringField(1, alert.headerText), ...encodeStringField(2, "en")];
    const translatedString = encodeBytesField(1, translation);
    const entitySelector = encodeStringField(5, alert.stopId);

    const alertBytes = [
      ...(timeRange.length > 0 ? encodeBytesField(1, timeRange) : []),
      ...encodeBytesField(5, entitySelector),
      ...encodeVarintField(6, 6),
      ...encodeVarintField(7, 11),
      ...encodeBytesField(10, translatedString),
    ];

    const entityBytes = [...encodeStringField(1, alert.id), ...encodeBytesField(5, alertBytes)];
    out.push(...encodeBytesField(2, entityBytes));
  }

  return new Uint8Array(out);
}

function makeWalkTileSource() {
  const tile: GraphTile = {
    tileId: "r0_c0",
    nodes: {
      o1: { lat: 43.651, lng: -79.395, z: 80 },
      s1: { lat: 43.6525, lng: -79.395, z: 80 },
      s2: { lat: 43.663, lng: -79.395, z: 80 },
      d1: { lat: 43.6645, lng: -79.395, z: 80 },
      m1: { lat: 43.651, lng: -79.392, z: 80 },
    },
    edges: [
      makeEdge({
        id: "e_access_subway",
        u: "o1",
        v: "s1",
        len: 167,
        pts: [
          [43.651, -79.395],
          [43.6525, -79.395],
        ],
      }),
      makeEdge({
        id: "e_egress_subway",
        u: "s2",
        v: "d1",
        len: 167,
        pts: [
          [43.663, -79.395],
          [43.6645, -79.395],
        ],
      }),
      makeEdge({
        id: "e_access_tram",
        u: "o1",
        v: "m1",
        len: 240,
        pts: [
          [43.651, -79.395],
          [43.651, -79.392],
        ],
      }),
    ],
  };

  return createFixtureSource({ r0_c0: tile }).source;
}

function makeStaticStops() {
  return {
    schemaVersion: 1,
    parents: {
      "parent-osgoode": {
        name: "Osgoode Station",
        normalizedName: "osgoode",
        lat: 43.6525,
        lng: -79.395,
        entrances: [
          { name: "Queen & University NW", lat: 43.6524, lng: -79.3951, wheelchairBoarding: 1 },
        ],
      },
      "parent-st-patrick": {
        name: "St Patrick Station",
        normalizedName: "st patrick",
        lat: 43.656,
        lng: -79.395,
        entrances: [],
      },
      "parent-queens-park": {
        name: "Queen's Park Station",
        normalizedName: "queen s park",
        lat: 43.663,
        lng: -79.395,
        entrances: [],
      },
      "parent-museum": {
        name: "Museum Station",
        normalizedName: "museum",
        lat: 43.667,
        lng: -79.395,
        entrances: [],
      },
    },
    stops: {
      "stop-osgoode-nb": {
        name: "Osgoode Station - Northbound Platform",
        normalizedName: "osgoode",
        lat: 43.6525,
        lng: -79.395,
        wheelchairBoarding: 1,
        parentStationId: "parent-osgoode",
      },
      "stop-st-patrick-nb": {
        name: "St Patrick Station - Northbound Platform",
        normalizedName: "st patrick",
        lat: 43.656,
        lng: -79.395,
        wheelchairBoarding: 1,
        parentStationId: "parent-st-patrick",
      },
      "stop-queens-park-nb": {
        name: "Queen's Park Station - Northbound Platform",
        normalizedName: "queen s park",
        lat: 43.663,
        lng: -79.395,
        wheelchairBoarding: 1,
        parentStationId: "parent-queens-park",
      },
      "stop-museum-nb": {
        name: "Museum Station - Northbound Platform",
        normalizedName: "museum",
        lat: 43.667,
        lng: -79.395,
        wheelchairBoarding: 2,
        parentStationId: "parent-museum",
      },
      "stop-spadina-mccaul": {
        name: "Spadina Ave at McCaul St",
        normalizedName: "spadina at mccaul",
        lat: 43.651,
        lng: -79.392,
        wheelchairBoarding: 1,
      },
      "stop-spadina-remote": {
        name: "Spadina Ave at Remote St",
        normalizedName: "spadina at remote",
        lat: 43.67,
        lng: -79.37,
        wheelchairBoarding: 1,
      },
    },
  };
}

function makeStaticPatterns() {
  return {
    schemaVersion: 1,
    routes: {
      "1": {
        routeType: 1,
        routeLongName: "Line 1 Yonge-University",
        patterns: [
          {
            directionId: 0,
            headsigns: ["Vaughan"],
            stopIds: [
              "stop-osgoode-nb",
              "stop-st-patrick-nb",
              "stop-queens-park-nb",
              "stop-museum-nb",
            ],
          },
        ],
      },
      "510": {
        routeType: 0,
        routeLongName: "Spadina",
        patterns: [
          {
            directionId: 0,
            headsigns: ["Spadina Station"],
            stopIds: ["stop-spadina-mccaul", "stop-spadina-remote"],
          },
        ],
      },
    },
  };
}

function makeGoogleRoute(opts: {
  accessEnd: { lat: number; lng: number };
  egressStart: { lat: number; lng: number };
  depStop: { name: string; lat: number; lng: number };
  arrStop: { name: string; lat: number; lng: number };
  lineName: string;
  shortName: string;
  vehicleType: string;
  agencyName: string;
  stopCount: number;
  durationSec: number;
}) {
  return {
    legs: [
      {
        duration: `${opts.durationSec}s`,
        distanceMeters: 1600,
        steps: [
          {
            travelMode: "WALK",
            distanceMeters: 167,
            staticDuration: "120s",
            startLocation: { latLng: { latitude: ORIGIN.lat, longitude: ORIGIN.lng } },
            endLocation: {
              latLng: { latitude: opts.accessEnd.lat, longitude: opts.accessEnd.lng },
            },
            polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
            navigationInstruction: { instructions: "Walk to stop" },
          },
          {
            travelMode: "TRANSIT",
            distanceMeters: 1200,
            staticDuration: `${opts.durationSec - 240}s`,
            polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
            transitDetails: {
              stopDetails: {
                departureStop: {
                  name: opts.depStop.name,
                  location: { latLng: { latitude: opts.depStop.lat, longitude: opts.depStop.lng } },
                },
                arrivalStop: {
                  name: opts.arrStop.name,
                  location: { latLng: { latitude: opts.arrStop.lat, longitude: opts.arrStop.lng } },
                },
                departureTime: "2026-12-01T14:05:00Z",
                arrivalTime: "2026-12-01T14:10:00Z",
              },
              headsign: "Vaughan",
              stopCount: opts.stopCount,
              transitLine: {
                name: opts.lineName,
                nameShort: opts.shortName,
                agencies: [{ name: opts.agencyName }],
                vehicle: { type: opts.vehicleType },
              },
            },
          },
          {
            travelMode: "WALK",
            distanceMeters: 167,
            staticDuration: "120s",
            startLocation: {
              latLng: { latitude: opts.egressStart.lat, longitude: opts.egressStart.lng },
            },
            endLocation: { latLng: { latitude: DESTINATION.lat, longitude: DESTINATION.lng } },
            polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
            navigationInstruction: { instructions: "Walk to destination" },
          },
        ],
      },
    ],
  };
}

async function createRouteBackedProvider() {
  const { POST } = await import("@/app/api/routes/transit/route");
  return createHttpTransitProvider({
    fetchFn: (input, init) => POST(new Request(`http://localhost${String(input)}`, init)),
  });
}

describe("E2E: POST /api/routes/transit -> createHttpTransitProvider -> planRoute", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "test-key");
    vi.stubEnv("NEXT_PUBLIC_TILES_BASE_URL", TILES_BASE_URL);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("classifies accessible TTC route, blocked non-accessible station, and elevator_outage partial candidate ranked after non-outage partial", async () => {
    const stops = makeStaticStops();
    const patterns = makeStaticPatterns();
    const outageFeed = encodeFeedMessage({
      timestamp: 1_760_000_000,
      alerts: [
        {
          id: "alert-osgoode",
          stopId: "parent-osgoode",
          headerText: "Osgoode: Elevator to concourse out of service.",
          start: 1_760_000_000,
          end: 0,
        },
      ],
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url === `${TILES_BASE_URL}/ttc/stops.json`) return Response.json(stops);
        if (url === `${TILES_BASE_URL}/ttc/patterns.json`) return Response.json(patterns);
        if (url === GTFS_RT_URL)
          return new Response(outageFeed.buffer as ArrayBuffer, { status: 200 });
        expect(url).toBe(GOOGLE_ROUTES_URL);

        return Response.json({
          routes: [
            // Candidate 1 (fastest, 360s): Museum Station (wheelchairBoarding=2 -> blocked)
            makeGoogleRoute({
              accessEnd: { lat: 43.6525, lng: -79.395 },
              egressStart: { lat: 43.663, lng: -79.395 },
              depStop: { name: "Osgoode Station", lat: 43.6525, lng: -79.395 },
              arrStop: { name: "Museum Station", lat: 43.667, lng: -79.395 },
              lineName: "Line 1",
              shortName: "1",
              vehicleType: "SUBWAY",
              agencyName: "TTC",
              stopCount: 3,
              durationSec: 360,
            }),
            // Candidate 2 (400s): Osgoode -> Queen's Park (active Osgoode elevator outage -> partial + after non-outage partial)
            makeGoogleRoute({
              accessEnd: { lat: 43.6525, lng: -79.395 },
              egressStart: { lat: 43.663, lng: -79.395 },
              depStop: { name: "Osgoode Station", lat: 43.6525, lng: -79.395 },
              arrStop: { name: "Queen's Park Station", lat: 43.663, lng: -79.395 },
              lineName: "Line 1",
              shortName: "1",
              vehicleType: "SUBWAY",
              agencyName: "TTC",
              stopCount: 2,
              durationSec: 400,
            }),
            // Candidate 3 (600s): 510 Spadina (accessible transit, OUT_OF_COVERAGE egress walk -> partial without outage -> ranks #1)
            makeGoogleRoute({
              accessEnd: { lat: 43.651, lng: -79.392 },
              egressStart: { lat: 43.67, lng: -79.37 },
              depStop: { name: "Spadina Ave at McCaul St", lat: 43.651, lng: -79.392 },
              arrStop: { name: "Spadina Ave at Remote St", lat: 43.67, lng: -79.37 },
              lineName: "510 Spadina",
              shortName: "510",
              vehicleType: "TRAM",
              agencyName: "TTC",
              stopCount: 1,
              durationSec: 600,
            }),
          ],
        });
      }),
    );

    const transitProvider = await createRouteBackedProvider();
    const result = await planRoute(
      { tileSource: makeWalkTileSource(), transitProvider },
      { origin: ORIGIN, destination: DESTINATION, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind !== "hybrid") return;

    expect(result.candidates.map((c) => c.accessibilityStatus)).toEqual([
      "partial",
      "partial",
      "blocked",
    ]);
    // Non-outage partial (510) ranks ahead of elevator-outage partial (1), and Museum (1) is blocked last
    expect(result.candidates[0]!.summary.elevatorOutageCount).toBe(0);
    expect(result.candidates[0]!.summary.unverifiedWalkLegCount).toBe(1);

    expect(result.candidates[1]!.summary.elevatorOutageCount).toBe(1);
    const outageLeg = result.candidates[1]!.legs[1];
    expect(outageLeg?.type).toBe("transit");
    if (outageLeg?.type === "transit") {
      expect(outageLeg.accessibility).toBe("elevator_outage");
      expect(outageLeg.elevatorAlerts).toHaveLength(1);
      expect(outageLeg.intermediateStops).toEqual([
        { name: "St Patrick Station", location: { lat: 43.656, lng: -79.395 } },
      ]);
      expect(outageLeg.departureStop.entrances?.[0]?.name).toBe("Queen & University NW");
    }

    expect(result.candidates[2]!.summary.notAccessibleTransitLegCount).toBe(1);
  });

  it("handles accessible TTC route, GTFS-RT fail-safe unknown, non-TTC GO Transit, and fresh Google calls per Terms 3.2.3", async () => {
    const stops = makeStaticStops();
    const patterns = makeStaticPatterns();
    const emptyFeed = encodeFeedMessage({ timestamp: 1_760_000_000 });
    let phase: "accessible" | "rt_down" | "non_ttc" = "accessible";
    let googleRequests = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url === `${TILES_BASE_URL}/ttc/stops.json`) return Response.json(stops);
        if (url === `${TILES_BASE_URL}/ttc/patterns.json`) return Response.json(patterns);
        if (url === GTFS_RT_URL) {
          if (phase === "rt_down") {
            return new Response("Service Unavailable", { status: 503 });
          }
          return new Response(emptyFeed.buffer as ArrayBuffer, { status: 200 });
        }

        expect(url).toBe(GOOGLE_ROUTES_URL);
        expect(init?.cache).toBe("no-store");
        googleRequests += 1;

        if (phase === "non_ttc") {
          return Response.json({
            routes: [
              makeGoogleRoute({
                accessEnd: { lat: 43.6525, lng: -79.395 },
                egressStart: { lat: 43.663, lng: -79.395 },
                depStop: { name: "Union Station GO", lat: 43.6525, lng: -79.395 },
                arrStop: { name: "Exhibition GO", lat: 43.663, lng: -79.395 },
                lineName: "Lakeshore West",
                shortName: "LW",
                vehicleType: "COMMUTER_TRAIN",
                agencyName: "GO Transit",
                stopCount: 1,
                durationSec: 450,
              }),
            ],
          });
        }

        if (phase === "rt_down") {
          return Response.json({
            routes: [
              makeGoogleRoute({
                accessEnd: { lat: 43.6525, lng: -79.395 },
                egressStart: { lat: 43.663, lng: -79.395 },
                depStop: { name: "Osgoode Station", lat: 43.6525, lng: -79.395 },
                arrStop: { name: "Queen's Park Station", lat: 43.663, lng: -79.395 },
                lineName: "Line 1",
                shortName: "1",
                vehicleType: "SUBWAY",
                agencyName: "TTC",
                stopCount: 2,
                durationSec: 400,
              }),
              makeGoogleRoute({
                accessEnd: { lat: 43.6525, lng: -79.395 },
                egressStart: { lat: 43.663, lng: -79.395 },
                depStop: { name: "Osgoode Station", lat: 43.6525, lng: -79.395 },
                arrStop: { name: "Museum Station", lat: 43.667, lng: -79.395 },
                lineName: "Line 1",
                shortName: "1",
                vehicleType: "SUBWAY",
                agencyName: "TTC",
                stopCount: 3,
                durationSec: 360,
              }),
            ],
          });
        }

        return Response.json({
          routes: [
            makeGoogleRoute({
              accessEnd: { lat: 43.6525, lng: -79.395 },
              egressStart: { lat: 43.663, lng: -79.395 },
              depStop: { name: "Osgoode Station", lat: 43.6525, lng: -79.395 },
              arrStop: { name: "Queen's Park Station", lat: 43.663, lng: -79.395 },
              lineName: "Line 1",
              shortName: "1",
              vehicleType: "SUBWAY",
              agencyName: "TTC",
              stopCount: 2,
              durationSec: 400,
            }),
          ],
        });
      }),
    );

    const tileSource = makeWalkTileSource();
    const transitProvider = await createRouteBackedProvider();

    // 1. Accessible TTC subway route
    const accessibleRes = await planRoute(
      { tileSource, transitProvider },
      { origin: ORIGIN, destination: DESTINATION, preset: "manual" },
    );
    expect(accessibleRes.kind).toBe("hybrid");
    if (accessibleRes.kind === "hybrid") {
      expect(accessibleRes.candidates[0]!.accessibilityStatus).toBe("accessible");
      expect(accessibleRes.candidates[0]!.summary.notAccessibleTransitLegCount).toBe(0);
      expect(accessibleRes.candidates[0]!.summary.elevatorOutageCount).toBe(0);
      const leg = accessibleRes.candidates[0]!.legs[1];
      expect(leg?.type === "transit" ? leg.accessibility : null).toBe("accessible");
    }

    // 2. Fresh module instance with GTFS-RT failing -> parent_station stop fails safe to "unknown" (never 500)
    vi.resetModules();
    vi.stubEnv("GOOGLE_MAPS_SERVER_API_KEY", "test-key");
    vi.stubEnv("NEXT_PUBLIC_TILES_BASE_URL", TILES_BASE_URL);
    phase = "rt_down";
    const rtDownProvider = await createRouteBackedProvider();
    const rtDownRes = await planRoute(
      { tileSource, transitProvider: rtDownProvider },
      { origin: ORIGIN, destination: DESTINATION, preset: "manual" },
    );
    expect(rtDownRes.kind).toBe("hybrid");
    if (rtDownRes.kind === "hybrid") {
      expect(rtDownRes.candidates.map((c) => c.accessibilityStatus)).toEqual([
        "accessible",
        "blocked",
      ]);
      const leg0 = rtDownRes.candidates[0]!.legs[1];
      const leg1 = rtDownRes.candidates[1]!.legs[1];
      expect(leg0?.type === "transit" ? leg0.accessibility : null).toBe("unknown");
      expect(leg1?.type === "transit" ? leg1.accessibility : null).toBe("not_accessible");
    }

    // 3. Non-TTC agency (GO Transit) stays "unknown" without blocking, and Google was re-queried fresh (3 times total)
    phase = "non_ttc";
    const nonTtcRes = await planRoute(
      { tileSource, transitProvider: rtDownProvider },
      { origin: ORIGIN, destination: DESTINATION, preset: "manual" },
    );
    expect(nonTtcRes.kind).toBe("hybrid");
    if (nonTtcRes.kind === "hybrid") {
      expect(nonTtcRes.candidates[0]!.accessibilityStatus).toBe("accessible");
      const leg = nonTtcRes.candidates[0]!.legs[1];
      expect(leg?.type === "transit" ? leg.accessibility : null).toBe("unknown");
      expect(leg?.type === "transit" ? leg.line.agencyName : null).toBe("GO Transit");
    }

    expect(googleRequests).toBe(3);
  });
});
