import { describe, expect, it, vi } from "vitest";
import type { TransitProvider } from "@/lib/routing";
import { createFixtureSource, makeEdge } from "@/lib/routing/hybrid-test-fixtures";
import { DEFAULT_ROUTE_OPTIONS } from "@/lib/routing/route-options";
import type { GraphTile } from "@/lib/routing/types";
import { buildTripKey, resolveTripRoutes } from "./resolveTripRoutes";

describe("resolveTripRoutes", () => {
  it("runs recommended and shortest walk routes without calling transitProvider when straight distance < 1,000 m", async () => {
    // n1 -> n2 flat (334 m) vs steep (300 m, > 8.33% grade limit so recommended avoids it and shortest picks it)
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 80 },
        n_mid: { lat: 43.6525, lng: -79.394, z: 80 },
        n2: { lat: 43.654, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "flat-1",
          u: "n1",
          v: "n_mid",
          len: 200,
          name: "Spadina Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.394],
          ],
        }),
        makeEdge({
          id: "flat-2",
          u: "n_mid",
          v: "n2",
          len: 200,
          name: "Spadina Ave",
          pts: [
            [43.6525, -79.394],
            [43.654, -79.395],
          ],
        }),
        makeEdge({
          id: "steep-direct",
          u: "n1",
          v: "n2",
          len: 334,
          name: "Steep Shortcut",
          gFwd: 12,
          maxG: 12,
          pts: [
            [43.651, -79.395],
            [43.654, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const transitProvider: TransitProvider = {
      getTransitItineraries: vi.fn(),
    };

    const origin = { lat: 43.651, lng: -79.395 };
    const dest = { lat: 43.654, lng: -79.395 };
    const state = await resolveTripRoutes(
      { tileSource: source, transitProvider },
      {
        origin,
        stops: [{ name: "Dest", location: dest }],
        preset: "manual",
      },
    );

    expect(transitProvider.getTransitItineraries).not.toHaveBeenCalled();
    expect(state.status).toBe("ready");
    if (state.status === "ready") {
      expect(state.routes.map((r) => r.id)).toEqual(["recommended", "shortest"]);
      expect(state.routes[0]?.result.summary.distanceM).toBe(400);
      expect(state.routes[1]?.result.summary.distanceM).toBe(334);
      expect(state.fallbackReason).toBeUndefined();
    }
    expect(buildTripKey(origin, [{ name: "Dest", location: dest }], "manual")).toBeTruthy();
  });

  it("returns hybrid state with PR #26 enriched fields and tripKey when straight distance >= 1,000 m", async () => {
    const origin = { lat: 43.651, lng: -79.395 };
    const boardStop = { lat: 43.6525, lng: -79.395 };
    const alightStop = { lat: 43.6625, lng: -79.395 };
    const dest = { lat: 43.664, lng: -79.395 };

    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { ...origin, z: 80 },
        a2: { ...boardStop, z: 80 },
        b1: { ...alightStop, z: 80 },
        b2: { ...dest, z: 80 },
      },
      edges: [
        makeEdge({
          id: "access",
          u: "a1",
          v: "a2",
          len: 167,
          name: "Spadina Ave",
          pts: [
            [origin.lat, origin.lng],
            [boardStop.lat, boardStop.lng],
          ],
        }),
        makeEdge({
          id: "egress",
          u: "b1",
          v: "b2",
          len: 167,
          name: "Bloor St W",
          pts: [
            [alightStop.lat, alightStop.lng],
            [dest.lat, dest.lng],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const transitProvider: TransitProvider = {
      getTransitItineraries: vi.fn<TransitProvider["getTransitItineraries"]>(async () => ({
        status: "OK",
        itineraries: [
          {
            waitDurationSec: 60,
            totalDistanceM: 1450,
            totalDurationSec: 620,
            legs: [
              {
                type: "walk",
                startLocation: origin,
                endLocation: boardStop,
                distanceM: 167,
                durationSec: 130,
                points: [
                  [origin.lat, origin.lng],
                  [boardStop.lat, boardStop.lng],
                ],
                instructions: ["Walk north on Spadina Ave"],
              },
              {
                type: "transit",
                departureStop: {
                  name: "Queen's Park Station",
                  location: boardStop,
                  timeText: "7:52 AM",
                  entrances: [
                    {
                      name: "University Ave NW Elevator",
                      location: boardStop,
                      wheelchairBoarding: "accessible",
                    },
                  ],
                },
                arrivalStop: {
                  name: "Museum Station",
                  location: alightStop,
                  timeText: "8:00 AM",
                  entrances: [
                    {
                      name: "Queen's Park Entrance",
                      location: alightStop,
                      wheelchairBoarding: "unknown",
                    },
                  ],
                },
                line: {
                  name: "Line 1 Yonge-University",
                  shortName: "1",
                  color: "#F0CC49",
                  textColor: "#20202b",
                  vehicleType: "SUBWAY",
                },
                stopCount: 2,
                distanceM: 1110,
                durationSec: 300,
                points: [
                  [boardStop.lat, boardStop.lng],
                  [alightStop.lat, alightStop.lng],
                ],
                accessibility: "elevator_outage",
                intermediateStops: [
                  { name: "Wellesley Station", location: { lat: 43.6575, lng: -79.395 } },
                ],
                elevatorAlerts: [
                  {
                    stationName: "Queen's Park Station",
                    headerText: "Elevator out of service at Queen's Park",
                  },
                ],
              },
              {
                type: "walk",
                startLocation: alightStop,
                endLocation: dest,
                distanceM: 167,
                durationSec: 130,
                points: [
                  [alightStop.lat, alightStop.lng],
                  [dest.lat, dest.lng],
                ],
                instructions: ["Walk north on Bloor St W"],
              },
            ],
          },
        ],
      })),
    };

    const stops = [{ name: "ROM", location: dest }];
    const key = buildTripKey(origin, stops, "manual");
    const state = await resolveTripRoutes(
      { tileSource: source, transitProvider },
      { origin, stops, preset: "manual" },
      key,
    );

    expect(transitProvider.getTransitItineraries).toHaveBeenCalledTimes(1);
    expect(state.status).toBe("hybrid");
    if (state.status === "hybrid") {
      expect(state.tripKey).toBe(key);
      expect(state.straightDistanceM).toBeGreaterThan(1000);
      expect(state.candidates).toHaveLength(1);
      const transitLeg = state.candidates[0]?.legs[1];
      expect(transitLeg?.type).toBe("transit");
      if (transitLeg?.type === "transit") {
        expect(transitLeg.accessibility).toBe("elevator_outage");
        expect(transitLeg.intermediateStops).toHaveLength(1);
        expect(transitLeg.elevatorAlerts?.[0]?.headerText).toContain("Elevator out of service");
        expect(transitLeg.departureStop.entrances?.[0]?.wheelchairBoarding).toBe("accessible");
      }
    }
  });

  it("attaches fallbackReason and straightDistanceM on 1,000-3,000 m walk fallback (NO_TRANSIT_FOUND and TRANSIT_UNAVAILABLE)", async () => {
    const origin = { lat: 43.651, lng: -79.395 };
    const dest = { lat: 43.664, lng: -79.395 }; // ~1445 m
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { ...origin, z: 80 },
        a2: { ...dest, z: 80 },
      },
      edges: [
        makeEdge({
          id: "corridor",
          u: "a1",
          v: "a2",
          len: 1450,
          name: "Spadina Ave",
          pts: [
            [origin.lat, origin.lng],
            [dest.lat, dest.lng],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const noTransit = await resolveTripRoutes(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: vi.fn<TransitProvider["getTransitItineraries"]>(async () => ({
            status: "OK",
            itineraries: [],
          })),
        },
      },
      { origin, stops: [{ name: "ROM", location: dest }], preset: "manual" },
    );
    expect(noTransit.status).toBe("ready");
    if (noTransit.status === "ready") {
      expect(noTransit.fallbackReason).toBe("NO_TRANSIT_FOUND");
      expect(noTransit.straightDistanceM).toBeGreaterThan(1400);
      expect(noTransit.routes).toHaveLength(1);
    }

    const blockedTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { ...origin, z: 80 },
        a2: { ...dest, z: 80 },
      },
      edges: [
        makeEdge({
          id: "steep-only",
          u: "a1",
          v: "a2",
          len: 1450,
          name: "Spadina Hill",
          gFwd: 12,
          maxG: 12,
          pts: [
            [origin.lat, origin.lng],
            [dest.lat, dest.lng],
          ],
        }),
      ],
    };
    const { source: blockedSource } = createFixtureSource({ r0_c0: blockedTile });
    const transitUnavailable = await resolveTripRoutes(
      {
        tileSource: blockedSource,
        transitProvider: {
          getTransitItineraries: vi.fn<TransitProvider["getTransitItineraries"]>(async () => ({
            status: "UNAVAILABLE",
            code: "DAILY_LIMIT",
            message: "Quota reached",
          })),
        },
      },
      { origin, stops: [{ name: "ROM", location: dest }], preset: "manual" },
    );
    expect(transitUnavailable.status).toBe("blocked");
    if (transitUnavailable.status === "blocked") {
      expect(transitUnavailable.fallbackReason).toBe("TRANSIT_UNAVAILABLE");
      expect(transitUnavailable.straightDistanceM).toBeGreaterThan(1400);
    }
  });

  it("returns unavailable state when straight distance > 3,000 m and transit cannot be used", async () => {
    const origin = { lat: 43.651, lng: -79.395 };
    const dest = { lat: 43.685, lng: -79.395 }; // ~3780 m
    const { source } = createFixtureSource({});

    const noTransit = await resolveTripRoutes(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: vi.fn<TransitProvider["getTransitItineraries"]>(async () => ({
            status: "OK",
            itineraries: [],
          })),
        },
      },
      { origin, stops: [{ name: "Eglinton", location: dest }], preset: "manual" },
    );
    expect(noTransit).toEqual({
      status: "unavailable",
      reason: "NO_TRANSIT_FOUND",
      straightDistanceM: expect.any(Number),
      transitError: undefined,
    });
    if (noTransit.status === "unavailable") {
      expect(noTransit.straightDistanceM).toBeGreaterThan(3000);
    }

    const transitUnavailable = await resolveTripRoutes(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: vi.fn<TransitProvider["getTransitItineraries"]>(async () => ({
            status: "UNAVAILABLE",
            code: "UPSTREAM_ERROR",
            message: "Google Routes returned 500.",
          })),
        },
      },
      { origin, stops: [{ name: "Eglinton", location: dest }], preset: "manual" },
    );
    expect(transitUnavailable).toEqual({
      status: "unavailable",
      reason: "TRANSIT_UNAVAILABLE",
      straightDistanceM: expect.any(Number),
      transitError: { code: "UPSTREAM_ERROR", message: "Google Routes returned 500." },
    });
  });

  it("routes leg-by-leg via combineLegs and never calls transitProvider when stops > 1, even over 1,000 m", async () => {
    const origin = { lat: 43.651, lng: -79.395 };
    const stop1 = { lat: 43.658, lng: -79.395 };
    const stop2 = { lat: 43.665, lng: -79.395 }; // total > 1,500 m
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { ...origin, z: 80 },
        n2: { ...stop1, z: 80 },
        n3: { ...stop2, z: 80 },
      },
      edges: [
        makeEdge({
          id: "leg-1",
          u: "n1",
          v: "n2",
          len: 780,
          name: "Spadina Ave",
          pts: [
            [origin.lat, origin.lng],
            [stop1.lat, stop1.lng],
          ],
        }),
        makeEdge({
          id: "leg-2",
          u: "n2",
          v: "n3",
          len: 780,
          name: "Spadina Ave",
          pts: [
            [stop1.lat, stop1.lng],
            [stop2.lat, stop2.lng],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const transitProvider: TransitProvider = {
      getTransitItineraries: vi.fn(),
    };

    const state = await resolveTripRoutes(
      { tileSource: source, transitProvider },
      {
        origin,
        stops: [
          { name: "Cafe", location: stop1 },
          { name: "Library", location: stop2 },
        ],
        preset: "manual",
      },
    );

    expect(transitProvider.getTransitItineraries).not.toHaveBeenCalled();
    expect(state.status).toBe("ready");
    if (state.status === "ready") {
      expect(state.routes).toHaveLength(1);
      expect(state.routes[0]?.id).toBe("recommended");
      expect(state.routes[0]?.result.legs).toHaveLength(2);
      expect(state.routes[0]?.result.summary.distanceM).toBe(1560);
    }
  });

  it("forwards RouteOptions and workZones for both single-stop walk and multi-stop trips without calling transitProvider", async () => {
    const origin = { lat: 43.651, lng: -79.395 };
    const stop1 = { lat: 43.654, lng: -79.395 };
    const stop2 = { lat: 43.657, lng: -79.395 };
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { ...origin, z: 80 },
        n2: { ...stop1, z: 80 },
        n3: { ...stop2, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e1",
          u: "n1",
          v: "n2",
          len: 334,
          gFwd: 7.5,
          maxG: 7.5,
          name: "College St",
          pts: [
            [origin.lat, origin.lng],
            [stop1.lat, stop1.lng],
          ],
        }),
        makeEdge({
          id: "e2",
          u: "n2",
          v: "n3",
          len: 334,
          name: "College St",
          pts: [
            [stop1.lat, stop1.lng],
            [stop2.lat, stop2.lng],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const transitProvider: TransitProvider = { getTransitItineraries: vi.fn() };
    const strictOptions = { ...DEFAULT_ROUTE_OPTIONS, maxUpPct: 5, avoidRoadWork: true };
    const workZones: [number, number][][] = [
      [
        [origin.lat, origin.lng],
        [stop1.lat, stop1.lng],
      ],
    ];

    const singleBlocked = await resolveTripRoutes(
      { tileSource: source, transitProvider },
      {
        origin,
        stops: [{ name: "Stop 1", location: stop1 }],
        preset: "manual",
        options: strictOptions,
        workZones,
      },
    );
    expect(transitProvider.getTransitItineraries).not.toHaveBeenCalled();
    expect(singleBlocked.status).toBe("blocked");

    const multiReady = await resolveTripRoutes(
      { tileSource: source, transitProvider },
      {
        origin,
        stops: [
          { name: "Stop 1", location: stop1 },
          { name: "Stop 2", location: stop2 },
        ],
        preset: "manual",
        options: { ...DEFAULT_ROUTE_OPTIONS, avoidRoadWork: true },
        workZones,
      },
    );
    expect(multiReady.status).toBe("ready");
    if (multiReady.status === "ready") {
      expect(multiReady.routes[0]?.result.roadWork).toBe("checked");
      expect(multiReady.routes[0]?.result.segments[0]?.flags.roadWork).toBe(true);
    }
    expect(
      buildTripKey(origin, [{ name: "Stop 1", location: stop1 }], "manual", strictOptions),
    ).not.toBe(buildTripKey(origin, [{ name: "Stop 1", location: stop1 }], "manual"));
  });
});
