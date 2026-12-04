import { afterEach, describe, expect, it, vi } from "vitest";
import { createGoogleTransitProvider } from "@/lib/google/routes";
import { createHttpTransitProvider, planRoute, type TransitItinerary } from "@/lib/routing";
import type { GraphTile } from "@/lib/routing/types";
import { createFixtureSource, makeEdge } from "./hybrid-test-fixtures";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createHttpTransitProvider", () => {
  it("posts TransitProviderRequest to default endpoint with no-store cache and returns itineraries on 200 OK", async () => {
    const expectedItinerary: TransitItinerary = {
      legs: [
        {
          type: "transit",
          departureStop: { name: "Queen Station", location: { lat: 43.6524, lng: -79.3792 } },
          arrivalStop: { name: "Bloor-Yonge Station", location: { lat: 43.6709, lng: -79.3857 } },
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY" },
          stopCount: 5,
          distanceM: 1850,
          durationSec: 420,
          points: [
            [43.6524, -79.3792],
            [43.6709, -79.3857],
          ],
          accessibility: "unknown",
        },
      ],
      waitDurationSec: 60,
      totalDistanceM: 1850,
      totalDurationSec: 480,
    };

    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({ itineraries: [expectedItinerary] }),
    );
    const provider = createHttpTransitProvider({ fetchFn });

    const req = {
      origin: { lat: 43.651, lng: -79.383 },
      destination: { lat: 43.671, lng: -79.386 },
      departureTime: "2026-12-01T14:00:00Z",
      routingPreference: "FEWER_TRANSFERS" as const,
      allowedTravelModes: ["SUBWAY" as const, "BUS" as const],
    };

    const result = await provider.getTransitItineraries(req);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("/api/routes/transit");
    expect(init).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
    });
    expect(JSON.parse(init?.body as string)).toEqual(req);
    expect(result).toEqual({
      status: "OK",
      itineraries: [expectedItinerary],
    });
  });

  it("converts network rejection to UNAVAILABLE without throwing and respects custom endpoint", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });
    const provider = createHttpTransitProvider({
      endpoint: "https://example.test/custom-transit",
      fetchFn,
    });

    const result = await provider.getTransitItineraries({
      origin: { lat: 43.651, lng: -79.383 },
      destination: { lat: 43.671, lng: -79.386 },
    });

    expect(fetchFn).toHaveBeenCalledWith(
      "https://example.test/custom-transit",
      expect.objectContaining({ method: "POST", cache: "no-store" }),
    );
    expect(result).toEqual({
      status: "UNAVAILABLE",
      code: "UPSTREAM_UNREACHABLE",
      message: expect.any(String),
    });
    if (result.status === "UNAVAILABLE") {
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("maps 400, 429 DAILY_LIMIT, 502, and 503 responses to UNAVAILABLE preserving structured error fields or fallback details", async () => {
    const req = {
      origin: { lat: 43.651, lng: -79.383 },
      destination: { lat: 43.671, lng: -79.386 },
    };

    const jsonCases = [
      { status: 400, code: "INVALID_REQUEST", message: "Bad request payload" },
      { status: 429, code: "DAILY_LIMIT", message: "Daily transit quota reached" },
      { status: 502, code: "UPSTREAM_ERROR", message: "Google Routes returned 500." },
      { status: 503, code: "NOT_CONFIGURED", message: "Transit routing is not configured." },
    ];

    for (const c of jsonCases) {
      const provider = createHttpTransitProvider({
        fetchFn: async () =>
          Response.json({ error: { code: c.code, message: c.message } }, { status: c.status }),
      });
      expect(await provider.getTransitItineraries(req)).toEqual({
        status: "UNAVAILABLE",
        code: c.code,
        message: c.message,
      });
    }

    // Non-JSON 502/503 proxy response -> clear fallback code and message
    const html503Provider = createHttpTransitProvider({
      fetchFn: async () =>
        new Response("<html>Service Unavailable</html>", {
          status: 503,
          headers: { "Content-Type": "text/html" },
        }),
    });
    const html503 = await html503Provider.getTransitItineraries(req);
    expect(html503).toEqual({
      status: "UNAVAILABLE",
      code: "SERVICE_UNAVAILABLE",
      message: "Transit routing service returned 503.",
    });

    const plain429Provider = createHttpTransitProvider({
      fetchFn: async () => new Response("Too Many Requests", { status: 429 }),
    });
    const plain429 = await plain429Provider.getTransitItineraries(req);
    expect(plain429).toEqual({
      status: "UNAVAILABLE",
      code: "DAILY_LIMIT",
      message: "Transit routing service returned 429.",
    });
  });

  it("converts non-JSON or malformed 2xx payloads into UNAVAILABLE without throwing", async () => {
    const req = {
      origin: { lat: 43.651, lng: -79.383 },
      destination: { lat: 43.671, lng: -79.386 },
    };

    const badPayloads = [
      () => new Response("not-json{{{", { status: 200 }),
      () => Response.json({ unexpected: true }),
      () => Response.json(null),
      () => Response.json({ itineraries: "not-an-array" }),
    ];

    for (const makeRes of badPayloads) {
      const provider = createHttpTransitProvider({ fetchFn: async () => makeRes() });
      expect(await provider.getTransitItineraries(req)).toEqual({
        status: "UNAVAILABLE",
        code: "INVALID_RESPONSE",
        message: "Transit routing service returned an invalid response.",
      });
    }
  });

  it("integrates with planRoute using globalThis.fetch for both 200 OK hybrid routes and 429 DAILY_LIMIT walk_only fallback", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 80 },
        b1: { lat: 43.6605, lng: -79.395, z: 80 },
        b2: { lat: 43.662, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "a1",
          v: "a2",
          len: 167,
          name: "Spadina Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_corridor",
          u: "a2",
          v: "b1",
          len: 890,
          name: "Spadina Ave",
          pts: [
            [43.6525, -79.395],
            [43.6605, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "b1",
          v: "b2",
          len: 167,
          name: "Spadina Ave",
          pts: [
            [43.6605, -79.395],
            [43.662, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.662, lng: -79.395 };

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 170,
          durationSec: 130,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk north"],
        },
        {
          type: "transit",
          departureStop: { name: "King Stop", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "College Stop", location: { lat: 43.6605, lng: -79.395 } },
          line: { name: "Spadina", shortName: "510", vehicleType: "TRAM" },
          stopCount: 4,
          distanceM: 890,
          durationSec: 300,
          points: [
            [43.6525, -79.395],
            [43.6605, -79.395],
          ],
          accessibility: "unknown",
        },
        {
          type: "walk",
          startLocation: { lat: 43.6605, lng: -79.395 },
          endLocation: destination,
          distanceM: 170,
          durationSec: 130,
          points: [
            [43.6605, -79.395],
            [43.662, -79.395],
          ],
          instructions: ["Walk north to destination"],
        },
      ],
      waitDurationSec: 45,
      totalDistanceM: 1230,
      totalDurationSec: 605,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ itineraries: [itinerary] })),
    );

    const provider = createHttpTransitProvider();
    const okPlan = await planRoute(
      { tileSource: source, transitProvider: provider },
      { origin, destination, preset: "manual" },
    );

    expect(okPlan.kind).toBe("hybrid");
    if (okPlan.kind === "hybrid") {
      expect(okPlan.candidates[0]?.accessibilityStatus).toBe("accessible");
      expect(okPlan.candidates[0]?.summary.walkDistanceM).toBe(334);
      expect(okPlan.candidates[0]?.summary.waitDurationSec).toBe(45);
    }

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: { code: "DAILY_LIMIT", message: "Transit routing is paused." } },
          { status: 429 },
        ),
      ),
    );

    const fallbackPlan = await planRoute(
      { tileSource: source, transitProvider: provider },
      { origin, destination, preset: "manual" },
    );

    expect(fallbackPlan.kind).toBe("walk_only");
    if (fallbackPlan.kind === "walk_only") {
      expect(fallbackPlan.reason).toBe("TRANSIT_UNAVAILABLE");
      expect(fallbackPlan.transitError).toEqual({
        code: "DAILY_LIMIT",
        message: "Transit routing is paused.",
      });
      expect(fallbackPlan.walk.status).toBe("OK");
      if (fallbackPlan.walk.status === "OK") {
        expect(fallbackPlan.walk.summary.distanceM).toBe(1224);
      }
    }
  });
});

describe("Seam 3 E2E — createGoogleTransitProvider + real routeWalk + planRoute", () => {
  it("merges multi-step Google WALK legs, decodes TRANSIT polylines, anchors LevelTO Walk Legs, preserves waitDurationSec & unknown accessibility, and aggregates summary", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 83 },
        b1: { lat: 43.6605, lng: -79.395, z: 83 },
        b2: { lat: 43.662, lng: -79.395, z: 81 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "a1",
          v: "a2",
          len: 150,
          name: "Spadina Ave South",
          gFwd: 2,
          maxG: 2,
          climbFwd: 3,
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "b1",
          v: "b2",
          len: 100,
          name: "Spadina Ave North",
          gFwd: -2,
          maxG: 2,
          climbRev: 2,
          pts: [
            [43.6605, -79.395],
            [43.662, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.662, lng: -79.395 };

    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        routes: [
          {
            legs: [
              {
                // Total duration 720 s; step staticDurations sum = 100 + 80 + 360 + 90 = 630 s -> waitDurationSec = 90 s
                duration: "720s",
                distanceMeters: 1350,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 90,
                    staticDuration: "100s",
                    // Offset from user origin to verify anchoring overrides Google's startLocation
                    startLocation: { latLng: { latitude: 43.6511, longitude: -79.3948 } },
                    endLocation: { latLng: { latitude: 43.6518, longitude: -79.395 } },
                    polyline: { encodedPolyline: "wqliGvyqcN_D?" },
                    navigationInstruction: { instructions: "Head north on Spadina Ave" },
                  },
                  {
                    travelMode: "WALK",
                    distanceMeters: 80,
                    staticDuration: "80s",
                    startLocation: { latLng: { latitude: 43.6518, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.6524, longitude: -79.3949 } },
                    polyline: { encodedPolyline: "wvliGvyqcNkC?" },
                    navigationInstruction: { instructions: "Arrive at Queen stop" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 1050,
                    staticDuration: "360s",
                    polyline: { encodedPolyline: "c{liGvyqcN_X?_X?" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Queen & Spadina",
                          location: { latLng: { latitude: 43.6525, longitude: -79.395 } },
                        },
                        arrivalStop: {
                          name: "College & Spadina",
                          location: { latLng: { latitude: 43.6605, longitude: -79.395 } },
                        },
                        departureTime: "2026-12-01T14:05:00Z",
                        arrivalTime: "2026-12-01T14:11:00Z",
                      },
                      localizedValues: {
                        departureTime: { time: { text: "2:05 PM" } },
                        arrivalTime: { time: { text: "2:11 PM" } },
                      },
                      headsign: "Spadina Station",
                      stopCount: 5,
                      transitLine: {
                        name: "510 Spadina",
                        nameShort: "510",
                        color: "#da291c",
                        textColor: "#ffffff",
                        agencies: [{ name: "TTC" }],
                        vehicle: { type: "TRAM" },
                      },
                    },
                  },
                  {
                    travelMode: "WALK",
                    distanceMeters: 130,
                    staticDuration: "90s",
                    startLocation: { latLng: { latitude: 43.6606, longitude: -79.3949 } },
                    // Offset from user destination to verify anchoring overrides Google's endLocation
                    endLocation: { latLng: { latitude: 43.6619, longitude: -79.3949 } },
                    polyline: { encodedPolyline: "cmniGvyqcNkH?" },
                    navigationInstruction: { instructions: "Walk north to destination" },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const transitProvider = createGoogleTransitProvider({
      apiKey: "test-server-key",
      fetchFn,
      takeQuota: () => true,
    });

    const result = await planRoute(
      { tileSource: source, transitProvider },
      { origin, destination, preset: "manual" },
    );

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://routes.googleapis.com/directions/v2:computeRoutes");
    expect(init?.cache).toBe("no-store");
    expect(init?.headers).toMatchObject({
      "X-Goog-Api-Key": "test-server-key",
    });

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(1);
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("accessible");
      expect(candidate.legs).toHaveLength(3);

      // Access Walk Leg anchored to user origin -> transit departureStop
      const accessLeg = candidate.legs[0]!;
      expect(accessLeg.type).toBe("walk");
      if (accessLeg.type === "walk" && accessLeg.source === "levelto") {
        expect(accessLeg.origin).toEqual(origin);
        expect(accessLeg.destination).toEqual({ lat: 43.6525, lng: -79.395 });
        expect(accessLeg.route.segments.map((s) => s.streetName)).toEqual(["Spadina Ave South"]);
        expect(accessLeg.route.summary.distanceM).toBe(150);
      }

      // Transit Leg with decoded [lat, lng][] polyline & accessibility: "unknown"
      const transitLeg = candidate.legs[1]!;
      expect(transitLeg).toMatchObject({
        type: "transit",
        accessibility: "unknown",
        distanceM: 1050,
        durationSec: 360,
        stopCount: 5,
        points: [
          [43.6525, -79.395],
          [43.6565, -79.395],
          [43.6605, -79.395],
        ],
        line: {
          name: "510 Spadina",
          shortName: "510",
          vehicleType: "TRAM",
          agencyName: "TTC",
          headsign: "Spadina Station",
        },
      });

      // Egress Walk Leg anchored to transit arrivalStop -> user destination
      const egressLeg = candidate.legs[2]!;
      expect(egressLeg.type).toBe("walk");
      if (egressLeg.type === "walk" && egressLeg.source === "levelto") {
        expect(egressLeg.origin).toEqual({ lat: 43.6605, lng: -79.395 });
        expect(egressLeg.destination).toEqual(destination);
        expect(egressLeg.route.segments.map((s) => s.streetName)).toEqual(["Spadina Ave North"]);
        expect(egressLeg.route.summary.distanceM).toBe(100);
      }

      // manual at +-2% grade runs at 1.0 m/s -> 150s + 100s = 250s walk
      expect(candidate.summary).toEqual({
        totalDistanceM: 1300,
        totalDurationSec: 700,
        walkDistanceM: 250,
        walkDurationSec: 250,
        transitDistanceM: 1050,
        transitDurationSec: 360,
        waitDurationSec: 90,
        maxAbsGradePct: 2,
        totalClimbM: 3,
        totalDescentM: 2,
        stairWarningCount: 0,
        transferCount: 0,
        unverifiedWalkLegCount: 0,
        blockedWalkLegCount: 0,
        notAccessibleTransitLegCount: 0,
        notAccessibleStationCount: 0,
        elevatorOutageCount: 0,
      });
    }
  });

  it("keeps < 100 m indoor transfers as INDOOR_TRANSFER while keeping the candidate accessible with unverifiedWalkLegCount = 1", async () => {
    // Only access and egress have Pedestrian Network edges; transfer (43.655 -> 43.6555 = ~55.6 m) has NO edges.
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 80 },
        b1: { lat: 43.661, lng: -79.395, z: 80 },
        b2: { lat: 43.662, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "a1",
          v: "a2",
          len: 167,
          name: "Access Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "b1",
          v: "b2",
          len: 111,
          name: "Egress Ln",
          pts: [
            [43.661, -79.395],
            [43.662, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.662, lng: -79.395 };

    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        routes: [
          {
            legs: [
              {
                duration: "650s",
                distanceMeters: 1245,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 167,
                    staticDuration: "130s",
                    startLocation: { latLng: { latitude: 43.651, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.6525, longitude: -79.395 } },
                    polyline: { encodedPolyline: "wqliGvyqcN_D?kC?" },
                    navigationInstruction: { instructions: "Walk to Line 1" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 300,
                    staticDuration: "120s",
                    polyline: { encodedPolyline: "c{liGvyqcNsN?" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Queen Station",
                          location: { latLng: { latitude: 43.6525, longitude: -79.395 } },
                        },
                        arrivalStop: {
                          name: "Bloor-Yonge Northbound",
                          location: { latLng: { latitude: 43.655, longitude: -79.395 } },
                        },
                      },
                      stopCount: 2,
                      transitLine: { name: "Line 1", shortName: "1", vehicle: { type: "SUBWAY" } },
                    },
                  },
                  {
                    travelMode: "WALK",
                    distanceMeters: 60,
                    staticDuration: "50s",
                    startLocation: { latLng: { latitude: 43.655, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.6555, longitude: -79.395 } },
                    polyline: { encodedPolyline: "wjmiGvyqcNcB?" },
                    navigationInstruction: { instructions: "Follow concourse signs to Line 2" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 600,
                    staticDuration: "180s",
                    polyline: { encodedPolyline: "{mmiGvyqcNka@?" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Bloor-Yonge Eastbound",
                          location: { latLng: { latitude: 43.6555, longitude: -79.395 } },
                        },
                        arrivalStop: {
                          name: "Sherbourne Station",
                          location: { latLng: { latitude: 43.661, longitude: -79.395 } },
                        },
                      },
                      stopCount: 2,
                      transitLine: { name: "Line 2", shortName: "2", vehicle: { type: "SUBWAY" } },
                    },
                  },
                  {
                    travelMode: "WALK",
                    distanceMeters: 118,
                    staticDuration: "100s",
                    startLocation: { latLng: { latitude: 43.661, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.662, longitude: -79.395 } },
                    polyline: { encodedPolyline: "cmniGvyqcNkH?" },
                    navigationInstruction: { instructions: "Exit to Egress Ln" },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const transitProvider = createGoogleTransitProvider({
      apiKey: "test-server-key",
      fetchFn,
      takeQuota: () => true,
    });

    const result = await planRoute(
      { tileSource: source, transitProvider },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("accessible");
      expect(candidate.legs).toHaveLength(5);
      expect(candidate.legs[2]).toEqual({
        type: "walk",
        source: "google_fallback",
        reason: "INDOOR_TRANSFER",
        origin: { lat: 43.655, lng: -79.395 },
        destination: { lat: 43.6555, lng: -79.395 },
        distanceM: 60,
        durationSec: 50,
        points: [
          [43.655, -79.395],
          [43.6555, -79.395],
        ],
        instructions: ["Follow concourse signs to Line 2"],
      });
      expect(candidate.summary.unverifiedWalkLegCount).toBe(1);
      expect(candidate.summary.transferCount).toBe(1);
      expect(candidate.summary.waitDurationSec).toBe(70);
    }
  });

  it("falls back to google_fallback (OUT_OF_COVERAGE) and marks candidate partial when a Walk Leg leaves tile coverage", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "a1",
          v: "a2",
          len: 167,
          name: "Spadina Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    // Destination is in unindexed r0_c1 tile area (lng > -79.375)
    const destination = { lat: 43.663, lng: -79.375 };

    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        routes: [
          {
            legs: [
              {
                duration: "600s",
                distanceMeters: 2500,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 167,
                    staticDuration: "150s",
                    startLocation: { latLng: { latitude: 43.651, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.6525, longitude: -79.395 } },
                    polyline: { encodedPolyline: "wqliGvyqcN_D?kC?" },
                    navigationInstruction: { instructions: "Walk to stop" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 1900,
                    staticDuration: "300s",
                    polyline: { encodedPolyline: "c{liGvyqcN_X?_X?" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Stop A",
                          location: { latLng: { latitude: 43.6525, longitude: -79.395 } },
                        },
                        arrivalStop: {
                          name: "Stop Out",
                          location: { latLng: { latitude: 43.661, longitude: -79.395 } },
                        },
                      },
                      stopCount: 6,
                      transitLine: {
                        name: "506 Carlton",
                        nameShort: "506",
                        vehicle: { type: "TRAM" },
                      },
                    },
                  },
                  {
                    travelMode: "WALK",
                    distanceMeters: 433,
                    staticDuration: "150s",
                    startLocation: { latLng: { latitude: 43.661, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.663, longitude: -79.375 } },
                    polyline: { encodedPolyline: "gpniGvyqcNoK_|B" },
                    navigationInstruction: { instructions: "Walk east along Carlton St" },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const transitProvider = createGoogleTransitProvider({
      apiKey: "test-server-key",
      fetchFn,
      takeQuota: () => true,
    });

    const result = await planRoute(
      { tileSource: source, transitProvider },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("partial");
      expect(candidate.legs[0]?.type).toBe("walk");
      expect(candidate.legs[2]).toEqual({
        type: "walk",
        source: "google_fallback",
        reason: "OUT_OF_COVERAGE",
        origin: { lat: 43.661, lng: -79.395 },
        destination,
        distanceM: 433,
        durationSec: 150,
        points: [
          [43.661, -79.395],
          [43.663, -79.375],
        ],
        instructions: ["Walk east along Carlton St"],
      });
      expect(candidate.summary.unverifiedWalkLegCount).toBe(1);
      expect(candidate.summary.blockedWalkLegCount).toBe(0);
    }
  });

  it("marks candidate blocked with diagnostic.minRequiredGradePct and decoded fallbackPreview when Grade Limit is exceeded", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.652, lng: -79.395, z: 88 },
      },
      edges: [
        makeEdge({
          id: "e_steep_hill",
          u: "a1",
          v: "a2",
          len: 100,
          name: "Steep Hill Ave",
          gFwd: 8,
          maxG: 8,
          climbFwd: 8,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.665, lng: -79.395 };

    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        routes: [
          {
            legs: [
              {
                duration: "500s",
                distanceMeters: 1600,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 110,
                    staticDuration: "95s",
                    startLocation: { latLng: { latitude: 43.651, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.652, longitude: -79.395 } },
                    polyline: { encodedPolyline: "wqliGvyqcNgE?" },
                    navigationInstruction: { instructions: "Climb Steep Hill Ave" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 1490,
                    staticDuration: "405s",
                    polyline: { encodedPolyline: "c{liGvyqcN_X?" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Hilltop Stop",
                          location: { latLng: { latitude: 43.652, longitude: -79.395 } },
                        },
                        arrivalStop: {
                          name: "Dest Stop",
                          location: { latLng: { latitude: 43.665, longitude: -79.395 } },
                        },
                      },
                      stopCount: 5,
                      transitLine: {
                        name: "510 Spadina",
                        nameShort: "510",
                        vehicle: { type: "TRAM" },
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const transitProvider = createGoogleTransitProvider({
      apiKey: "test-server-key",
      fetchFn,
      takeQuota: () => true,
    });

    const result = await planRoute(
      { tileSource: source, transitProvider },
      { origin, destination, preset: "manual", gradeLimitPct: 5 },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("blocked");
      expect(candidate.summary.blockedWalkLegCount).toBe(1);
      expect(candidate.summary.maxAbsGradePct).toBeNull();
      expect(candidate.legs[0]).toEqual({
        type: "walk",
        source: "blocked",
        reason: "SLOPE_LIMIT_EXCEEDED",
        origin,
        destination: { lat: 43.652, lng: -79.395 },
        diagnostic: {
          minRequiredGradePct: 8,
          blockingWarnings: expect.any(Array),
        },
        fallbackPreview: {
          distanceM: 110,
          durationSec: 95,
          points: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        },
      });
    }
  });

  it("ranks stair-free Google itineraries ahead of faster STAIR_SUSPECTED itineraries", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s_stairs: { lat: 43.652, lng: -79.395, z: 80 },
        s_ramp: { lat: 43.651, lng: -79.392, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_stairs",
          u: "o",
          v: "s_stairs",
          len: 100,
          name: "Stairs Shortcut",
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_ramp",
          u: "o",
          v: "s_ramp",
          len: 240,
          name: "Accessible Ramp Way",
          stairs: false,
          pts: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.665, lng: -79.395 };

    // Google returns faster stair route first, slower stair-free route second
    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        routes: [
          {
            legs: [
              {
                duration: "320s",
                distanceMeters: 1500,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 100,
                    staticDuration: "90s",
                    startLocation: { latLng: { latitude: 43.651, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.652, longitude: -79.395 } },
                    polyline: { encodedPolyline: "wqliGvyqcNgE?" },
                    navigationInstruction: { instructions: "Walk via Stairs Shortcut" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 1400,
                    staticDuration: "200s",
                    polyline: { encodedPolyline: "c{liGvyqcN_X?" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Stairs Stop",
                          location: { latLng: { latitude: 43.652, longitude: -79.395 } },
                        },
                        arrivalStop: {
                          name: "Dest Stop",
                          location: { latLng: { latitude: 43.665, longitude: -79.395 } },
                        },
                      },
                      stopCount: 3,
                      transitLine: {
                        name: "Fast Stair Bus",
                        nameShort: "S1",
                        vehicle: { type: "BUS" },
                      },
                    },
                  },
                ],
              },
            ],
          },
          {
            legs: [
              {
                duration: "540s",
                distanceMeters: 1640,
                steps: [
                  {
                    travelMode: "WALK",
                    distanceMeters: 240,
                    staticDuration: "210s",
                    startLocation: { latLng: { latitude: 43.651, longitude: -79.395 } },
                    endLocation: { latLng: { latitude: 43.651, longitude: -79.392 } },
                    polyline: { encodedPolyline: "wqliGvyqcN?wQ" },
                    navigationInstruction: { instructions: "Walk via Accessible Ramp Way" },
                  },
                  {
                    travelMode: "TRANSIT",
                    distanceMeters: 1400,
                    staticDuration: "300s",
                    polyline: { encodedPolyline: "c{liGvyqcN_X?" },
                    transitDetails: {
                      stopDetails: {
                        departureStop: {
                          name: "Ramp Stop",
                          location: { latLng: { latitude: 43.651, longitude: -79.392 } },
                        },
                        arrivalStop: {
                          name: "Dest Stop",
                          location: { latLng: { latitude: 43.665, longitude: -79.395 } },
                        },
                      },
                      stopCount: 4,
                      transitLine: {
                        name: "Stair-Free Subway",
                        nameShort: "1",
                        vehicle: { type: "SUBWAY" },
                      },
                    },
                  },
                ],
              },
            ],
          },
        ],
      }),
    );

    const transitProvider = createGoogleTransitProvider({
      apiKey: "test-server-key",
      fetchFn,
      takeQuota: () => true,
    });

    const result = await planRoute(
      { tileSource: source, transitProvider },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(2);
      const firstTransit = result.candidates[0]!.legs[1];
      const secondTransit = result.candidates[1]!.legs[1];
      expect(firstTransit?.type === "transit" ? firstTransit.line.shortName : null).toBe("1");
      expect(secondTransit?.type === "transit" ? secondTransit.line.shortName : null).toBe("S1");
      expect(result.candidates[0]!.summary.stairWarningCount).toBe(0);
      expect(result.candidates[0]!.summary.totalDurationSec).toBe(570);
      expect(result.candidates[1]!.summary.stairWarningCount).toBe(1);
      expect(result.candidates[1]!.summary.totalDurationSec).toBe(330);
    }
  });

  it("falls back to walk_only at any distance (including > 3,000 m) when quota is exhausted or Google returns 502", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 80 },
        n2: { lat: 43.662, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_spadina",
          u: "n1",
          v: "n2",
          len: 1223,
          name: "Spadina Ave",
          pts: [
            [43.651, -79.395],
            [43.662, -79.395],
          ],
        }),
      ],
    };

    const origin = { lat: 43.651, lng: -79.395 };
    const within3km = { lat: 43.662, lng: -79.395 }; // ~1,223 m
    const beyond3km = { lat: 43.679, lng: -79.395 }; // ~3,113 m (> 3,000 m)

    // 1) Quota exhausted -> DAILY_LIMIT without calling fetch
    const quotaFetch = vi.fn<typeof fetch>();
    const quotaProvider = createGoogleTransitProvider({
      apiKey: "test-server-key",
      fetchFn: quotaFetch,
      takeQuota: () => false,
    });

    const under3kmQuota = await planRoute(
      { tileSource: createFixtureSource({ r0_c0: tile }).source, transitProvider: quotaProvider },
      { origin, destination: within3km, preset: "manual" },
    );
    expect(quotaFetch).not.toHaveBeenCalled();
    expect(under3kmQuota.kind).toBe("walk_only");
    if (under3kmQuota.kind === "walk_only") {
      expect(under3kmQuota.reason).toBe("TRANSIT_UNAVAILABLE");
      expect(under3kmQuota.transitError?.code).toBe("DAILY_LIMIT");
      expect(under3kmQuota.walk.status).toBe("OK");
      if (under3kmQuota.walk.status === "OK") {
        expect(under3kmQuota.walk.summary.distanceM).toBe(1223);
      }
    }

    const over3kmTileSource = createFixtureSource({ r0_c0: tile });
    const over3kmQuota = await planRoute(
      { tileSource: over3kmTileSource.source, transitProvider: quotaProvider },
      { origin, destination: beyond3km, preset: "manual" },
    );
    expect(quotaFetch).not.toHaveBeenCalled();
    expect(over3kmTileSource.fetchTile).toHaveBeenCalled();
    expect(over3kmQuota).toEqual({
      kind: "walk_only",
      reason: "TRANSIT_UNAVAILABLE",
      straightDistanceM: expect.any(Number),
      walk: {
        status: "OUT_OF_COVERAGE",
        nearestNodeDistM: expect.any(Number),
      },
      transitError: {
        code: "DAILY_LIMIT",
        message: "Transit routing is paused to stay within the free limit.",
      },
    });
    expect(over3kmQuota.straightDistanceM).toBeGreaterThan(3000);

    // 2) Google upstream 502/500 error -> UPSTREAM_ERROR
    const upstreamErrFetch = vi.fn<typeof fetch>(async () =>
      Response.json({ error: { message: "Backend error" } }, { status: 502 }),
    );
    const upstreamErrProvider = createGoogleTransitProvider({
      apiKey: "test-server-key",
      fetchFn: upstreamErrFetch,
      takeQuota: () => true,
    });

    const under3kmUpstream = await planRoute(
      {
        tileSource: createFixtureSource({ r0_c0: tile }).source,
        transitProvider: upstreamErrProvider,
      },
      { origin, destination: within3km, preset: "manual" },
    );
    expect(under3kmUpstream.kind).toBe("walk_only");
    if (under3kmUpstream.kind === "walk_only") {
      expect(under3kmUpstream.reason).toBe("TRANSIT_UNAVAILABLE");
      expect(under3kmUpstream.transitError).toEqual({
        code: "UPSTREAM_ERROR",
        message: "Google Routes returned 502.",
      });
      expect(under3kmUpstream.walk.status).toBe("OK");
    }

    const over3kmErrTiles = createFixtureSource({ r0_c0: tile });
    const over3kmUpstream = await planRoute(
      { tileSource: over3kmErrTiles.source, transitProvider: upstreamErrProvider },
      { origin, destination: beyond3km, preset: "manual" },
    );
    expect(over3kmErrTiles.fetchTile).toHaveBeenCalled();
    expect(over3kmUpstream).toEqual({
      kind: "walk_only",
      reason: "TRANSIT_UNAVAILABLE",
      straightDistanceM: expect.any(Number),
      walk: {
        status: "OUT_OF_COVERAGE",
        nearestNodeDistM: expect.any(Number),
      },
      transitError: {
        code: "UPSTREAM_ERROR",
        message: "Google Routes returned 502.",
      },
    });
  });

  it("integrates createHttpTransitProvider enriched TTC accessibility payloads with planRoute ranking and summary counts", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s_acc: { lat: 43.6525, lng: -79.395, z: 80 },
        s_ooc: { lat: 43.651, lng: -79.392, z: 80 },
        s_blocked: { lat: 43.651, lng: -79.3975, z: 80 },
        d_stop: { lat: 43.663, lng: -79.395, z: 80 },
        d: { lat: 43.6645, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_acc",
          u: "o",
          v: "s_acc",
          len: 167,
          name: "Queen St W",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_ooc_access",
          u: "o",
          v: "s_ooc",
          len: 200,
          name: "McCaul St",
          pts: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
        }),
        makeEdge({
          id: "e_blocked_access",
          u: "o",
          v: "s_blocked",
          len: 150,
          name: "Beverley St",
          pts: [
            [43.651, -79.395],
            [43.651, -79.3975],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "d_stop",
          v: "d",
          len: 167,
          name: "Bloor St W",
          pts: [
            [43.663, -79.395],
            [43.6645, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.6645, lng: -79.395 };

    // Fastest (250s), but blocked by not_accessible TTC College Station
    const blockedTransitItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.651, lng: -79.3975 },
          distanceM: 150,
          durationSec: 150,
          points: [
            [43.651, -79.395],
            [43.651, -79.3975],
          ],
          instructions: ["Walk to College Station"],
        },
        {
          type: "transit",
          departureStop: { name: "College Station", location: { lat: 43.651, lng: -79.3975 } },
          arrivalStop: { name: "Wellesley Station", location: { lat: 43.663, lng: -79.395 } },
          line: { name: "Line 1", shortName: "1B", vehicleType: "SUBWAY", agencyName: "TTC" },
          stopCount: 1,
          distanceM: 1200,
          durationSec: 100,
          points: [
            [43.651, -79.3975],
            [43.663, -79.395],
          ],
          accessibility: "not_accessible",
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 1350,
      totalDurationSec: 250,
    };

    // Medium speed (400s), partial due to elevator_outage
    const elevatorOutageItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 167,
          durationSec: 167,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to Osgoode Station"],
        },
        {
          type: "transit",
          departureStop: {
            name: "Osgoode Station",
            location: { lat: 43.6525, lng: -79.395 },
            entrances: [
              {
                name: "Queen & University NW Entrance",
                location: { lat: 43.6526, lng: -79.3951 },
                wheelchairBoarding: "accessible",
              },
            ],
          },
          arrivalStop: { name: "St George Station", location: { lat: 43.663, lng: -79.395 } },
          line: { name: "Line 1", shortName: "1E", vehicleType: "SUBWAY", agencyName: "TTC" },
          stopCount: 3,
          distanceM: 1500,
          durationSec: 233,
          points: [
            [43.6525, -79.395],
            [43.663, -79.395],
          ],
          accessibility: "elevator_outage",
          intermediateStops: [
            { name: "St Patrick Station", location: { lat: 43.6548, lng: -79.3883 } },
            { name: "Queen's Park Station", location: { lat: 43.6599, lng: -79.3905 } },
          ],
          elevatorAlerts: [
            {
              stationName: "Osgoode Station",
              headerText: "Osgoode: Elevator to concourse out of service.",
              activePeriodStart: 1796130000,
              activePeriodEnd: 0,
            },
          ],
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 1667,
      totalDurationSec: 400,
    };

    // Slowest (600s), partial due to OUT_OF_COVERAGE egress walk (elevatorOutageCount: 0 -> ranks ahead of elevator_outage!)
    const unverifiedWalkPartialItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.651, lng: -79.392 },
          distanceM: 200,
          durationSec: 200,
          points: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
          instructions: ["Walk to streetcar"],
        },
        {
          type: "transit",
          departureStop: { name: "McCaul St", location: { lat: 43.651, lng: -79.392 } },
          arrivalStop: { name: "Remote Stop", location: { lat: 43.67, lng: -79.37 } },
          line: { name: "510 Spadina", shortName: "510", vehicleType: "TRAM", agencyName: "TTC" },
          stopCount: 5,
          distanceM: 1800,
          durationSec: 300,
          points: [
            [43.651, -79.392],
            [43.67, -79.37],
          ],
          accessibility: "accessible",
        },
        {
          type: "walk",
          startLocation: { lat: 43.67, lng: -79.37 },
          endLocation: destination,
          distanceM: 100,
          durationSec: 100,
          points: [
            [43.67, -79.37],
            [43.6645, -79.395],
          ],
          instructions: ["Walk outside coverage"],
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 2100,
      totalDurationSec: 600,
    };

    const fetchFn = vi.fn<typeof fetch>(async () =>
      Response.json({
        itineraries: [
          blockedTransitItinerary,
          elevatorOutageItinerary,
          unverifiedWalkPartialItinerary,
        ],
      }),
    );

    const transitProvider = createHttpTransitProvider({ fetchFn });
    const result = await planRoute(
      { tileSource: source, transitProvider },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates.map((c) => c.accessibilityStatus)).toEqual([
        "partial",
        "partial",
        "blocked",
      ]);
      expect(
        result.candidates.map((c) => {
          const transit = c.legs.find((l) => l.type === "transit");
          return transit?.type === "transit" ? transit.line.shortName : undefined;
        }),
      ).toEqual(["510", "1E", "1B"]);

      expect(result.candidates[0]!.summary.elevatorOutageCount).toBe(0);
      expect(result.candidates[0]!.summary.unverifiedWalkLegCount).toBe(1);

      expect(result.candidates[1]!.summary.elevatorOutageCount).toBe(1);
      const outageTransit = result.candidates[1]!.legs[1];
      expect(outageTransit?.type).toBe("transit");
      if (outageTransit?.type === "transit") {
        expect(outageTransit.departureStop.entrances).toHaveLength(1);
        expect(outageTransit.intermediateStops).toHaveLength(2);
        expect(outageTransit.elevatorAlerts).toHaveLength(1);
      }

      expect(result.candidates[2]!.summary.notAccessibleTransitLegCount).toBe(1);
      expect(result.candidates[2]!.summary.blockedWalkLegCount).toBe(0);
    }
  });
});
