import { describe, expect, it, vi } from "vitest";
import {
  HYBRID_THRESHOLD_M,
  INDOOR_TRANSFER_MAX_STRAIGHT_M,
  MAX_HYBRID_CANDIDATES,
  planRoute,
  type TransitElevatorAlert,
  type TransitIntermediateStop,
  type TransitItinerary,
  type TransitLeg,
  type TransitLegAccessibility,
  type TransitProvider,
  type TransitStationEntrance,
} from "@/lib/routing";
import type { GraphTile } from "@/lib/routing/types";
import { createFixtureSource, makeEdge } from "./hybrid-test-fixtures";

describe("planRoute — constants & 1,000 m threshold", () => {
  it("exports the canonical hybrid routing constants", () => {
    expect(HYBRID_THRESHOLD_M).toBe(1000);
    expect(INDOOR_TRANSFER_MAX_STRAIGHT_M).toBe(100);
    expect(MAX_HYBRID_CANDIDATES).toBe(3);
  });

  it("returns walk_only with reason UNDER_THRESHOLD and skips transitProvider when straight distance < 1,000 m", async () => {
    // n1 -> n2 along lng -79.395 from lat 43.651 to 43.654 (~333.6 m, well below 1000 m)
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 80 },
        n2: { lat: 43.654, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e1",
          u: "n1",
          v: "n2",
          len: 334,
          name: "Spadina Ave",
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

    const result = await planRoute(
      { tileSource: source, transitProvider },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.654, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(transitProvider.getTransitItineraries).not.toHaveBeenCalled();
    expect(result.kind).toBe("walk_only");
    if (result.kind === "walk_only") {
      expect(result.reason).toBe("UNDER_THRESHOLD");
      expect(result.straightDistanceM).toBeGreaterThan(330);
      expect(result.straightDistanceM).toBeLessThan(340);
      expect(result.walk.status).toBe("OK");
      if (result.walk.status === "OK") {
        expect(result.walk.summary.distanceM).toBe(334);
        expect(result.walk.segments).toHaveLength(1);
        expect(result.walk.segments[0]?.streetName).toBe("Spadina Ave");
      }
    }
  });
});

function makeTransitLeg(overrides: Partial<TransitLeg> = {}): TransitLeg {
  return {
    type: "transit",
    departureStop: {
      name: "Stop A",
      location: { lat: 43.6525, lng: -79.395 },
      timeIso: "2026-12-01T14:05:00Z",
    },
    arrivalStop: {
      name: "Stop B",
      location: { lat: 43.6605, lng: -79.395 },
      timeIso: "2026-12-01T14:12:00Z",
    },
    line: {
      name: "Spadina Streetcar",
      shortName: "510",
      vehicleType: "TRAM",
    },
    stopCount: 4,
    distanceM: 900,
    durationSec: 420,
    points: [
      [43.6525, -79.395],
      [43.6605, -79.395],
    ],
    accessibility: "unknown",
    ...overrides,
  };
}

describe("planRoute — >= 1,000 m Hybrid Route anchoring and option forwarding", () => {
  it("calls transitProvider with forwarded options and replaces access/egress RawWalkLegs anchored to user origin/destination and stop locations", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 80 },
        b1: { lat: 43.6605, lng: -79.395, z: 82 },
        b2: { lat: 43.662, lng: -79.395, z: 82 },
      },
      edges: [
        makeEdge({
          id: "access_edge",
          u: "a1",
          v: "a2",
          len: 167,
          name: "Queen St W",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "egress_edge",
          u: "b1",
          v: "b2",
          len: 167,
          name: "College St",
          pts: [
            [43.6605, -79.395],
            [43.662, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          // Slightly offset from user origin and stop location to verify anchoring overrides Google's snap
          startLocation: { lat: 43.6511, lng: -79.3948 },
          endLocation: { lat: 43.6524, lng: -79.3948 },
          distanceM: 180,
          durationSec: 150,
          points: [
            [43.6511, -79.3948],
            [43.6524, -79.3948],
          ],
          instructions: ["Walk north"],
        },
        makeTransitLeg(),
        {
          type: "walk",
          startLocation: { lat: 43.6606, lng: -79.3948 },
          endLocation: { lat: 43.6619, lng: -79.3948 },
          distanceM: 190,
          durationSec: 160,
          points: [
            [43.6606, -79.3948],
            [43.6619, -79.3948],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 90,
      totalDistanceM: 1270,
      totalDurationSec: 820,
    };

    const getTransitItineraries = vi.fn(async () => ({
      status: "OK" as const,
      itineraries: [itinerary],
    }));

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.662, lng: -79.395 };

    const result = await planRoute(
      { tileSource: source, transitProvider: { getTransitItineraries } },
      {
        origin,
        destination,
        preset: "manual",
        departureTime: "2026-12-01T14:00:00Z",
        routingPreference: "FEWER_TRANSFERS",
        allowedTravelModes: ["BUS", "SUBWAY"],
      },
    );

    expect(getTransitItineraries).toHaveBeenCalledWith({
      origin,
      destination,
      departureTime: "2026-12-01T14:00:00Z",
      arrivalTime: undefined,
      routingPreference: "FEWER_TRANSFERS",
      allowedTravelModes: ["BUS", "SUBWAY"],
    });

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.straightDistanceM).toBeGreaterThan(1200);
      expect(result.candidates).toHaveLength(1);
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("accessible");
      expect(candidate.legs).toHaveLength(3);

      const firstWalk = candidate.legs[0]!;
      expect(firstWalk.type).toBe("walk");
      if (firstWalk.type === "walk" && firstWalk.source === "levelto") {
        expect(firstWalk.origin).toEqual(origin);
        expect(firstWalk.destination).toEqual({ lat: 43.6525, lng: -79.395 });
        expect(firstWalk.route.segments[0]?.streetName).toBe("Queen St W");
      }

      expect(candidate.legs[1]).toEqual(itinerary.legs[1]);

      const lastWalk = candidate.legs[2]!;
      expect(lastWalk.type).toBe("walk");
      if (lastWalk.type === "walk" && lastWalk.source === "levelto") {
        expect(lastWalk.origin).toEqual({ lat: 43.6605, lng: -79.395 });
        expect(lastWalk.destination).toEqual(destination);
        expect(lastWalk.route.segments[0]?.streetName).toBe("College St");
      }
    }
  });

  it("falls back to RawWalkLeg start/endLocation when transit stop location is null, and never invents 0m Walk Legs when none existed", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "access_edge",
          u: "a1",
          v: "a2",
          len: 167,
          name: "King St W",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 167,
          durationSec: 130,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to stop"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop A", location: null },
          arrivalStop: { name: "Stop B", location: { lat: 43.662, lng: -79.395 } },
        }),
        // No trailing RawWalkLeg (destination is right at Stop B)
      ],
      waitDurationSec: 0,
      totalDistanceM: 1067,
      totalDurationSec: 550,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.legs).toHaveLength(2);
      expect(candidate.legs[0]?.type).toBe("walk");
      expect(candidate.legs[1]?.type).toBe("transit");
      if (candidate.legs[0]?.type === "walk" && candidate.legs[0].source === "levelto") {
        expect(candidate.legs[0].destination).toEqual({ lat: 43.6525, lng: -79.395 });
        expect(candidate.legs[0].route.segments[0]?.streetName).toBe("King St W");
      }
    }
  });
});

describe("planRoute — multi-leg transfers, summary aggregation, and walk options", () => {
  it("replaces outdoor transfer Walk Legs and aggregates all HybridRouteSummary fields accurately", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 82 },
        t1: { lat: 43.655, lng: -79.395, z: 82 },
        t2: { lat: 43.6565, lng: -79.395, z: 77.5 },
        b1: { lat: 43.661, lng: -79.395, z: 77.5 },
        b2: { lat: 43.662, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "a1",
          v: "a2",
          len: 100,
          name: "Access Ave",
          gFwd: 2,
          maxG: 2,
          climbFwd: 2,
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_transfer",
          u: "t1",
          v: "t2",
          len: 150,
          name: "Transfer St",
          gFwd: -3,
          maxG: 3,
          climbRev: 4.5,
          stairs: true,
          pts: [
            [43.655, -79.395],
            [43.6565, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "b1",
          v: "b2",
          len: 50,
          name: "Egress Ln",
          gFwd: 5,
          maxG: 5,
          climbFwd: 2.5,
          stairs: true,
          pts: [
            [43.661, -79.395],
            [43.662, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 120,
          durationSec: 100,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to Stop 1"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 1", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Stop 2", location: { lat: 43.655, lng: -79.395 } },
          distanceM: 400,
          durationSec: 120,
        }),
        {
          type: "walk",
          // Offset Google snap to prove transfer anchors to Stop 2 arrival -> Stop 3 departure
          startLocation: { lat: 43.6551, lng: -79.3949 },
          endLocation: { lat: 43.6564, lng: -79.3949 },
          distanceM: 180,
          durationSec: 140,
          points: [
            [43.6551, -79.3949],
            [43.6564, -79.3949],
          ],
          instructions: ["Walk to Stop 3"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 3", location: { lat: 43.6565, lng: -79.395 } },
          arrivalStop: { name: "Stop 4", location: { lat: 43.661, lng: -79.395 } },
          line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY" },
          distanceM: 600,
          durationSec: 180,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.661, lng: -79.395 },
          endLocation: { lat: 43.662, lng: -79.395 },
          distanceM: 70,
          durationSec: 60,
          points: [
            [43.661, -79.395],
            [43.662, -79.395],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 75,
      totalDistanceM: 1370,
      totalDurationSec: 675,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.legs).toHaveLength(5);
      const transferWalk = candidate.legs[2]!;
      expect(transferWalk.type).toBe("walk");
      if (transferWalk.type === "walk" && transferWalk.source === "levelto") {
        expect(transferWalk.origin).toEqual({ lat: 43.655, lng: -79.395 });
        expect(transferWalk.destination).toEqual({ lat: 43.6565, lng: -79.395 });
        expect(transferWalk.route.segments[0]?.streetName).toBe("Transfer St");
      }

      expect(candidate.summary.walkDistanceM).toBeCloseTo(300, 5);
      expect(candidate.summary.walkDurationSec).toBeCloseTo(309.5238095, 4);
      expect(candidate.summary.transitDistanceM).toBe(1000);
      expect(candidate.summary.transitDurationSec).toBe(300);
      expect(candidate.summary.waitDurationSec).toBe(75);
      expect(candidate.summary.totalDistanceM).toBeCloseTo(1300, 5);
      expect(candidate.summary.totalDurationSec).toBeCloseTo(684.5238095, 4);
      expect(candidate.summary.maxAbsGradePct).toBe(5);
      expect(candidate.summary.totalClimbM).toBeCloseTo(4.5, 5);
      expect(candidate.summary.totalDescentM).toBeCloseTo(4.5, 5);
      expect(candidate.summary.stairWarningCount).toBe(2);
      expect(candidate.summary.transferCount).toBe(1);
      expect(candidate.summary.unverifiedWalkLegCount).toBe(0);
      expect(candidate.summary.blockedWalkLegCount).toBe(0);
    }
  });

  it("sets summary.maxAbsGradePct to null when a LevelTO Walk Leg resolves with zero segments", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.652, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "a1",
          v: "a2",
          len: 111,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    // User origin and Stop A share the exact same coordinate -> routeWalk returns OK with segments: []
    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.651, lng: -79.395 },
          distanceM: 0,
          durationSec: 0,
          points: [[43.651, -79.395]],
          instructions: [],
        },
        makeTransitLeg({
          departureStop: { name: "Stop A", location: { lat: 43.651, lng: -79.395 } },
          arrivalStop: { name: "Stop B", location: { lat: 43.662, lng: -79.395 } },
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 900,
      totalDurationSec: 420,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const walkLeg = result.candidates[0]!.legs[0]!;
      expect(walkLeg.type).toBe("walk");
      if (walkLeg.type === "walk" && walkLeg.source === "levelto") {
        expect(walkLeg.route.segments).toHaveLength(0);
      }
      expect(result.candidates[0]!.summary.maxAbsGradePct).toBeNull();
    }
  });

  it("sets summary.maxAbsGradePct to null when no LevelTO Walk Leg has segments", async () => {
    const { source } = createFixtureSource({});
    const itinerary: TransitItinerary = {
      legs: [
        makeTransitLeg({
          departureStop: { name: "Stop A", location: { lat: 43.651, lng: -79.395 } },
          arrivalStop: { name: "Stop B", location: { lat: 43.662, lng: -79.395 } },
          distanceM: 1200,
          durationSec: 300,
        }),
      ],
      waitDurationSec: 45,
      totalDistanceM: 1200,
      totalDurationSec: 345,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates[0]?.summary).toEqual({
        totalDistanceM: 1200,
        totalDurationSec: 345,
        walkDistanceM: 0,
        walkDurationSec: 0,
        transitDistanceM: 1200,
        transitDurationSec: 300,
        waitDurationSec: 45,
        maxAbsGradePct: null,
        totalClimbM: 0,
        totalDescentM: 0,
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

  it("applies preset, gradeLimitPct, and snapRadiusM to Walk Legs routed via routeWalk", async () => {
    // Two paths from a1 (43.651, -79.395) to a2 (43.6525, -79.395):
    // - Direct Steep St: 100m, grade 6%
    // - Detour Gentle St via mid: 200m total, grade 2%
    // Also a1 is ~120 m east of user origin (-79.3965 -> -79.395 is ~120.7 m) so snapRadiusM: 150 is required.
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        mid: { lat: 43.65175, lng: -79.394, z: 82 },
        a2: { lat: 43.6525, lng: -79.395, z: 84 },
      },
      edges: [
        makeEdge({
          id: "steep_direct",
          u: "a1",
          v: "a2",
          len: 100,
          name: "Steep St",
          gFwd: 6,
          maxG: 6,
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "gentle_1",
          u: "a1",
          v: "mid",
          len: 100,
          name: "Gentle Ave",
          gFwd: 2,
          maxG: 2,
          pts: [
            [43.651, -79.395],
            [43.65175, -79.394],
          ],
        }),
        makeEdge({
          id: "gentle_2",
          u: "mid",
          v: "a2",
          len: 100,
          name: "Gentle Ave",
          gFwd: 2,
          maxG: 2,
          pts: [
            [43.65175, -79.394],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.3965 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 220,
          durationSec: 180,
          points: [
            [43.651, -79.3965],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to stop"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop A", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Stop B", location: { lat: 43.662, lng: -79.395 } },
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1120,
      totalDurationSec: 600,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.3965 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "power",
        gradeLimitPct: 4,
        snapRadiusM: 150,
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const walkLeg = result.candidates[0]!.legs[0]!;
      expect(walkLeg.type).toBe("walk");
      if (walkLeg.type === "walk" && walkLeg.source === "levelto") {
        // Steep St (6%) is blocked by gradeLimitPct: 4, so Gentle Ave (200 m) is chosen,
        // and power preset speed at 2% (1.35 m/s) yields ~148.15 s
        expect(walkLeg.route.segments.every((s) => s.streetName === "Gentle Ave")).toBe(true);
        expect(walkLeg.route.summary.distanceM).toBe(200);
        expect(walkLeg.route.summary.durationSec).toBeCloseTo(200 / 1.35, 4);
      }
    }
  });
});

describe("planRoute — Ticket 03 Walk Leg edge policies", () => {
  it("keeps indoor transfers (< 100 m between two TransitLegs) as google_fallback INDOOR_TRANSFER without calling routeWalk and preserves accessible status", async () => {
    // Access edge at Stop 1, Egress edge at Stop 4.
    // Transfer between Stop 2 (43.655, -79.395) and Stop 3 (43.6555, -79.395) is ~55.6 m (< 100 m)
    // and intentionally has NO Pedestrian Network edges within 100 m snap radius (would be OUT_OF_COVERAGE if routeWalk ran).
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

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 170,
          durationSec: 130,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to Stop 1"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 1", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Stop 2", location: { lat: 43.655, lng: -79.395 } },
          distanceM: 400,
          durationSec: 120,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.65502, lng: -79.39498 },
          endLocation: { lat: 43.65548, lng: -79.39498 },
          distanceM: 60,
          durationSec: 50,
          points: [
            [43.65502, -79.39498],
            [43.65548, -79.39498],
          ],
          instructions: ["Walk through concourse to Platform 2"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 3", location: { lat: 43.6555, lng: -79.395 } },
          arrivalStop: { name: "Stop 4", location: { lat: 43.661, lng: -79.395 } },
          line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY" },
          distanceM: 600,
          durationSec: 180,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.661, lng: -79.395 },
          endLocation: { lat: 43.662, lng: -79.395 },
          distanceM: 115,
          durationSec: 95,
          points: [
            [43.661, -79.395],
            [43.662, -79.395],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 40,
      totalDistanceM: 1345,
      totalDurationSec: 575,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("accessible");
      expect(candidate.summary.unverifiedWalkLegCount).toBe(1);
      expect(candidate.summary.blockedWalkLegCount).toBe(0);

      const transferLeg = candidate.legs[2]!;
      expect(transferLeg).toEqual({
        type: "walk",
        source: "google_fallback",
        reason: "INDOOR_TRANSFER",
        origin: { lat: 43.655, lng: -79.395 },
        destination: { lat: 43.6555, lng: -79.395 },
        distanceM: 60,
        durationSec: 50,
        points: [
          [43.65502, -79.39498],
          [43.65548, -79.39498],
        ],
        instructions: ["Walk through concourse to Platform 2"],
      });
      // Access (167 m @ 1.0 m/s = 167 s) + Indoor transfer (60 m, 50 s) + Egress (111 m @ 1.0 m/s = 111 s)
      expect(candidate.summary.walkDistanceM).toBeCloseTo(338, 5);
      expect(candidate.summary.walkDurationSec).toBeCloseTo(328, 4);
    }
  });

  it("routes transfers >= 100 m and access legs < 100 m via routeWalk", async () => {
    // Access leg: 43.651 -> 43.6515 (~55.6 m < 100 m, NOT between two TransitLegs -> routed via routeWalk)
    // Transfer leg: 43.655 -> 43.656 (~111.2 m >= 100 m between two TransitLegs -> routed via routeWalk)
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6515, lng: -79.395, z: 80 },
        t1: { lat: 43.655, lng: -79.395, z: 80 },
        t2: { lat: 43.656, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_short_access",
          u: "a1",
          v: "a2",
          len: 56,
          name: "Short Access St",
          pts: [
            [43.651, -79.395],
            [43.6515, -79.395],
          ],
        }),
        makeEdge({
          id: "e_outdoor_transfer",
          u: "t1",
          v: "t2",
          len: 111,
          name: "Outdoor Transfer Ave",
          pts: [
            [43.655, -79.395],
            [43.656, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6515, lng: -79.395 },
          distanceM: 56,
          durationSec: 45,
          points: [
            [43.651, -79.395],
            [43.6515, -79.395],
          ],
          instructions: ["Walk to Stop 1"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 1", location: { lat: 43.6515, lng: -79.395 } },
          arrivalStop: { name: "Stop 2", location: { lat: 43.655, lng: -79.395 } },
        }),
        {
          type: "walk",
          startLocation: { lat: 43.655, lng: -79.395 },
          endLocation: { lat: 43.656, lng: -79.395 },
          distanceM: 120,
          durationSec: 100,
          points: [
            [43.655, -79.395],
            [43.656, -79.395],
          ],
          instructions: ["Transfer outdoors to Stop 3"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 3", location: { lat: 43.656, lng: -79.395 } },
          arrivalStop: { name: "Stop 4", location: { lat: 43.662, lng: -79.395 } },
          line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY" },
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1976,
      totalDurationSec: 985,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("accessible");
      expect(candidate.summary.unverifiedWalkLegCount).toBe(0);
      expect(candidate.legs[0]?.type === "walk" && candidate.legs[0].source).toBe("levelto");
      expect(candidate.legs[2]?.type === "walk" && candidate.legs[2].source).toBe("levelto");
    }
  });

  it("falls back to google_fallback with reason OUT_OF_COVERAGE and marks candidate partial without discarding it", async () => {
    // Access leg is inside r0_c0, egress leg is outside tile coverage (at lat 43.675, missing tile r1_c0)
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
          name: "Access Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 170,
          durationSec: 130,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to Stop 1"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 1", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Stop 2", location: { lat: 43.674, lng: -79.395 } },
          distanceM: 2400,
          durationSec: 400,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.6741, lng: -79.395 },
          endLocation: { lat: 43.6754, lng: -79.395 },
          distanceM: 160,
          durationSec: 135,
          points: [
            [43.6741, -79.395],
            [43.6754, -79.395],
          ],
          instructions: ["Head north on Yonge St", "Arrive at destination"],
        },
      ],
      waitDurationSec: 60,
      totalDistanceM: 2730,
      totalDurationSec: 725,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6755, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(1);
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("partial");
      expect(candidate.summary.unverifiedWalkLegCount).toBe(1);
      expect(candidate.summary.blockedWalkLegCount).toBe(0);
      expect(candidate.summary.walkDistanceM).toBeCloseTo(167 + 160, 5);
      expect(candidate.summary.walkDurationSec).toBeCloseTo(167 + 135, 4);
      expect(candidate.summary.totalDistanceM).toBeCloseTo(167 + 160 + 2400, 5);
      expect(candidate.summary.totalDurationSec).toBeCloseTo(167 + 135 + 400 + 60, 4);

      expect(candidate.legs[2]).toEqual({
        type: "walk",
        source: "google_fallback",
        reason: "OUT_OF_COVERAGE",
        origin: { lat: 43.674, lng: -79.395 },
        destination: { lat: 43.6755, lng: -79.395 },
        distanceM: 160,
        durationSec: 135,
        points: [
          [43.6741, -79.395],
          [43.6754, -79.395],
        ],
        instructions: ["Head north on Yonge St", "Arrive at destination"],
      });
    }
  });

  it("falls back to google_fallback with reason DISCONNECTED and counts both DISCONNECTED and INDOOR_TRANSFER in unverifiedWalkLegCount", async () => {
    // Two disconnected street stubs near origin and Stop 1: both endpoints snap cleanly,
    // so routeWalk returns DISCONNECTED rather than OUT_OF_COVERAGE.
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6515, lng: -79.395, z: 80 },
        s1: { lat: 43.6525, lng: -79.395, z: 80 },
        s2: { lat: 43.653, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_island_1",
          u: "a1",
          v: "a2",
          len: 55,
          name: "Island A St",
          pts: [
            [43.651, -79.395],
            [43.6515, -79.395],
          ],
        }),
        makeEdge({
          id: "e_island_2",
          u: "s1",
          v: "s2",
          len: 55,
          name: "Island B St",
          pts: [
            [43.6525, -79.395],
            [43.653, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 185,
          durationSec: 150,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to Stop 1"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 1", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Stop 2", location: { lat: 43.656, lng: -79.395 } },
          distanceM: 400,
          durationSec: 120,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.656, lng: -79.395 },
          endLocation: { lat: 43.6564, lng: -79.395 },
          distanceM: 45,
          durationSec: 40,
          points: [
            [43.656, -79.395],
            [43.6564, -79.395],
          ],
          instructions: ["Transfer inside station"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 3", location: { lat: 43.6564, lng: -79.395 } },
          arrivalStop: { name: "Stop 4", location: { lat: 43.662, lng: -79.395 } },
          line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY" },
          distanceM: 650,
          durationSec: 190,
        }),
      ],
      waitDurationSec: 30,
      totalDistanceM: 1280,
      totalDurationSec: 530,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("partial");
      expect(candidate.summary.unverifiedWalkLegCount).toBe(2);
      expect(candidate.summary.blockedWalkLegCount).toBe(0);
      expect(candidate.summary.maxAbsGradePct).toBeNull();
      expect(candidate.legs[0]).toEqual({
        type: "walk",
        source: "google_fallback",
        reason: "DISCONNECTED",
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6525, lng: -79.395 },
        distanceM: 185,
        durationSec: 150,
        points: [
          [43.651, -79.395],
          [43.6525, -79.395],
        ],
        instructions: ["Walk to Stop 1"],
      });
    }
  });

  it("records blocked Walk Leg with diagnostic and fallbackPreview on UNROUTABLE_UNDER_PRESET, classifies candidate as blocked even alongside google_fallback, and adds fallbackPreview to summary totals", async () => {
    // Access leg only has a 12% grade edge (> default 10% limit); egress leg is out of coverage.
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.6525, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_steep_hill",
          u: "a1",
          v: "a2",
          len: 167,
          name: "Steep Hill Rd",
          gFwd: 12,
          maxG: 12,
          climbFwd: 20,
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 175,
          durationSec: 140,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Climb Steep Hill Rd"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 1", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Stop 2", location: { lat: 43.674, lng: -79.395 } },
          distanceM: 2400,
          durationSec: 400,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.674, lng: -79.395 },
          endLocation: { lat: 43.6755, lng: -79.395 },
          distanceM: 160,
          durationSec: 125,
          points: [
            [43.674, -79.395],
            [43.6755, -79.395],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 50,
      totalDistanceM: 2735,
      totalDurationSec: 715,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6755, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("blocked");
      expect(candidate.summary).toEqual({
        totalDistanceM: 175 + 160 + 2400,
        totalDurationSec: 140 + 125 + 400 + 50,
        walkDistanceM: 175 + 160,
        walkDurationSec: 140 + 125,
        transitDistanceM: 2400,
        transitDurationSec: 400,
        waitDurationSec: 50,
        maxAbsGradePct: null,
        totalClimbM: 0,
        totalDescentM: 0,
        stairWarningCount: 0,
        transferCount: 0,
        unverifiedWalkLegCount: 1,
        blockedWalkLegCount: 1,
        notAccessibleTransitLegCount: 0,
        notAccessibleStationCount: 0,
        elevatorOutageCount: 0,
      });

      expect(candidate.legs[0]).toEqual({
        type: "walk",
        source: "blocked",
        reason: "SLOPE_LIMIT_EXCEEDED",
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6525, lng: -79.395 },
        diagnostic: {
          minRequiredGradePct: 12,
          blockingWarnings: ["Grade 12.0% on Steep Hill Rd exceeds grade limit (10%)"],
        },
        fallbackPreview: {
          distanceM: 175,
          durationSec: 140,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        },
      });
    }
  });

  it("forwards preset, gradeLimitPct, and snapRadiusM to every Walk Leg so lowering gradeLimitPct flips accessible legs to blocked", async () => {
    // Access edge: 4% grade (100 m), Egress edge: 6% grade (100 m) with destination 120 m west of b2
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 80 },
        a2: { lat: 43.652, lng: -79.395, z: 84 },
        b1: { lat: 43.661, lng: -79.395, z: 84 },
        b2: { lat: 43.662, lng: -79.395, z: 90 },
      },
      edges: [
        makeEdge({
          id: "e_access_4pct",
          u: "a1",
          v: "a2",
          len: 100,
          name: "Gentle Access St",
          gFwd: 4,
          maxG: 4,
          climbFwd: 4,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress_6pct",
          u: "b1",
          v: "b2",
          len: 100,
          name: "Moderate Egress St",
          gFwd: 6,
          maxG: 6,
          climbFwd: 6,
          pts: [
            [43.661, -79.395],
            [43.662, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    // ~120.7 m west of b2 (43.662, -79.395) -> requires snapRadiusM >= 121 to snap
    const destination = { lat: 43.662, lng: -79.3965 };

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.652, lng: -79.395 },
          distanceM: 110,
          durationSec: 90,
          points: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
          instructions: ["Walk to Stop 1"],
        },
        makeTransitLeg({
          departureStop: { name: "Stop 1", location: { lat: 43.652, lng: -79.395 } },
          arrivalStop: { name: "Stop 2", location: { lat: 43.661, lng: -79.395 } },
          distanceM: 1000,
          durationSec: 240,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.661, lng: -79.395 },
          endLocation: destination,
          distanceM: 160,
          durationSec: 130,
          points: [
            [43.661, -79.395],
            [43.662, -79.3965],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 30,
      totalDistanceM: 1270,
      totalDurationSec: 490,
    };

    const deps = {
      tileSource: source,
      transitProvider: {
        getTransitItineraries: async () => ({ status: "OK" as const, itineraries: [itinerary] }),
      },
    };

    // 1) Default grade limit (10%) + snapRadiusM 150 + mobility_aid: both legs are accessible
    const accessibleResult = await planRoute(deps, {
      origin,
      destination,
      preset: "mobility_aid",
      snapRadiusM: 150,
    });
    expect(accessibleResult.kind).toBe("hybrid");
    if (accessibleResult.kind === "hybrid") {
      const cand = accessibleResult.candidates[0]!;
      expect(cand.accessibilityStatus).toBe("accessible");
      expect(cand.summary.maxAbsGradePct).toBe(6);
      // mobility_aid speed: 4% = 0.65 m/s, 6% = 0.45 m/s
      expect(cand.summary.walkDurationSec).toBeCloseTo(100 / 0.65 + 100 / 0.45, 4);
    }

    // 2) Lowering gradeLimitPct to 5 blocks the 6% egress leg while access (4%) stays levelto
    const loweredGradeResult = await planRoute(deps, {
      origin,
      destination,
      preset: "mobility_aid",
      gradeLimitPct: 5,
      snapRadiusM: 150,
    });
    expect(loweredGradeResult.kind).toBe("hybrid");
    if (loweredGradeResult.kind === "hybrid") {
      const cand = loweredGradeResult.candidates[0]!;
      expect(cand.accessibilityStatus).toBe("blocked");
      expect(cand.summary.blockedWalkLegCount).toBe(1);
      expect(cand.summary.maxAbsGradePct).toBe(4);
      expect(cand.legs[0]?.type === "walk" && cand.legs[0].source).toBe("levelto");
      const egressLeg = cand.legs[2]!;
      expect(egressLeg.type).toBe("walk");
      if (egressLeg.type === "walk" && egressLeg.source === "blocked") {
        expect(egressLeg.diagnostic.minRequiredGradePct).toBe(6);
        expect(egressLeg.diagnostic.blockingWarnings).toEqual([
          "Grade 6.0% on Moderate Egress St exceeds grade limit (5%)",
        ]);
      }
    }

    // 3) Lowering gradeLimitPct to 3 and snapRadiusM to 80 leaves zero levelto legs -> maxAbsGradePct is null
    const noLeveltoResult = await planRoute(deps, {
      origin,
      destination,
      preset: "power",
      gradeLimitPct: 3,
      snapRadiusM: 80,
    });
    expect(noLeveltoResult.kind).toBe("hybrid");
    if (noLeveltoResult.kind === "hybrid") {
      const cand = noLeveltoResult.candidates[0]!;
      expect(cand.accessibilityStatus).toBe("blocked");
      expect(cand.summary.blockedWalkLegCount).toBe(1);
      expect(cand.summary.unverifiedWalkLegCount).toBe(1);
      expect(cand.summary.maxAbsGradePct).toBeNull();
      expect(cand.legs[0]?.type === "walk" && cand.legs[0].source).toBe("blocked");
      expect(
        cand.legs[2]?.type === "walk" &&
          cand.legs[2].source === "google_fallback" &&
          cand.legs[2].reason,
      ).toBe("OUT_OF_COVERAGE");
    }
  });
});

describe("planRoute — Ticket 04 deduplication, candidate cap, ranking, and 3 km fallback", () => {
  it("deduplicates itineraries with identical TransitLeg tuples before calling routeWalk while distinguishing delimiter collisions", async () => {
    const r0c0: GraphTile = {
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
          name: "Access Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {
        d1: { lat: 43.6525, lng: -79.37, z: 80 },
        d2: { lat: 43.662, lng: -79.37, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_dup_only",
          u: "d1",
          v: "d2",
          len: 100,
          name: "Dup Only St",
          pts: [
            [43.6525, -79.37],
            [43.662, -79.37],
          ],
        }),
      ],
    };
    const { source, fetchTile } = createFixtureSource({ r0_c0: r0c0, r0_c1: r0c1 });

    const firstItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 167,
          durationSec: 130,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to Stop|A"],
        },
        makeTransitLeg({
          line: { name: "Spadina Streetcar", shortName: "510", vehicleType: "TRAM" },
          departureStop: {
            name: "Stop|A",
            location: { lat: 43.6525, lng: -79.395 },
            timeIso: "2026-12-01T14:05:00Z",
          },
          arrivalStop: {
            name: "Stop B",
            location: { lat: 43.662, lng: -79.395 },
          },
          durationSec: 400,
        }),
      ],
      waitDurationSec: 30,
      totalDistanceM: 1067,
      totalDurationSec: 560,
    };

    // Identical TransitLeg tuple via shortName || name fallback (shortName omitted, name: "510").
    // Has a RawWalkLeg ending in r0_c1 so we can prove routeWalk was never invoked for this duplicate.
    const duplicateItinerary: TransitItinerary = {
      legs: [
        makeTransitLeg({
          line: { name: "510", vehicleType: "TRAM" },
          departureStop: {
            name: "Stop|A",
            location: { lat: 43.6525, lng: -79.37 },
            timeIso: "2026-12-01T14:05:00Z",
          },
          arrivalStop: {
            name: "Stop B",
            location: { lat: 43.662, lng: -79.37 },
          },
          durationSec: 400,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.662, lng: -79.37 },
          endLocation: { lat: 43.662, lng: -79.395 },
          distanceM: 200,
          durationSec: 180,
          points: [
            [43.662, -79.37],
            [43.662, -79.395],
          ],
          instructions: ["Walk from duplicate stop"],
        },
      ],
      waitDurationSec: 99,
      totalDistanceM: 1100,
      totalDurationSec: 679,
    };

    // Different tuple boundary ("Stop" + "A|Stop B" vs "Stop|A" + "Stop B") that naive "|" join would collide.
    const distinctCollisionCheckItinerary: TransitItinerary = {
      legs: [
        makeTransitLeg({
          line: { name: "510", shortName: "", vehicleType: "TRAM" },
          departureStop: {
            name: "Stop",
            location: { lat: 43.651, lng: -79.395 },
            timeIso: "2026-12-01T14:05:00Z",
          },
          arrivalStop: {
            name: "A|Stop B",
            location: { lat: 43.662, lng: -79.395 },
          },
          durationSec: 450,
        }),
      ],
      waitDurationSec: 45,
      totalDistanceM: 900,
      totalDurationSec: 495,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [firstItinerary, duplicateItinerary, distinctCollisionCheckItinerary],
          }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(fetchTile).not.toHaveBeenCalledWith("r0_c1");
    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(2);
      const waitDurations = result.candidates.map((c) => c.summary.waitDurationSec);
      expect(waitDurations).toContain(30);
      expect(waitDurations).toContain(45);
      expect(waitDurations).not.toContain(99);
    }
  });

  it("filters walk-only itineraries and caps unique candidates at MAX_HYBRID_CANDIDATES (3) before calling routeWalk", async () => {
    const r0c0: GraphTile = {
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
          name: "Access Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {
        d1: { lat: 43.6525, lng: -79.37, z: 80 },
        d2: { lat: 43.662, lng: -79.37, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_fourth_only",
          u: "d1",
          v: "d2",
          len: 100,
          name: "Fourth Candidate St",
          pts: [
            [43.6525, -79.37],
            [43.662, -79.37],
          ],
        }),
      ],
    };
    const { source, fetchTile } = createFixtureSource({ r0_c0: r0c0, r0_c1: r0c1 });

    const walkOnlyItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.662, lng: -79.395 },
          distanceM: 1220,
          durationSec: 900,
          points: [
            [43.651, -79.395],
            [43.662, -79.395],
          ],
          instructions: ["Walk all the way"],
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 1220,
      totalDurationSec: 900,
    };

    const makeUniqueItinerary = (
      shortName: string,
      waitDurationSec: number,
      lng = -79.395,
    ): TransitItinerary => ({
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng },
          distanceM: 167,
          durationSec: 130,
          points: [
            [43.651, -79.395],
            [43.6525, lng],
          ],
          instructions: [`Walk to ${shortName}`],
        },
        makeTransitLeg({
          line: { name: `Route ${shortName}`, shortName, vehicleType: "BUS" },
          departureStop: { name: `Stop ${shortName}`, location: { lat: 43.6525, lng } },
          arrivalStop: { name: "Stop Dest", location: { lat: 43.662, lng: -79.395 } },
          durationSec: 300,
        }),
      ],
      waitDurationSec,
      totalDistanceM: 1067,
      totalDurationSec: 430 + waitDurationSec,
    });

    const cand1 = makeUniqueItinerary("510", 10);
    const cand1Dup = makeUniqueItinerary("510", 99, -79.37);
    const cand2 = makeUniqueItinerary("504", 20);
    const cand3 = makeUniqueItinerary("501", 30);
    const cand4 = makeUniqueItinerary("505", 40, -79.37);

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [walkOnlyItinerary, cand1, cand1Dup, cand2, cand3, cand4],
          }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(fetchTile).not.toHaveBeenCalledWith("r0_c1");
    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(3);
      const lineNames = result.candidates.map((c) => {
        const transit = c.legs.find((l) => l.type === "transit");
        return transit?.type === "transit" ? transit.line.shortName : undefined;
      });
      expect(lineNames).toEqual(["510", "504", "501"]);
    }
  });

  it("collapses multiple departure times of the same transit route into the earliest departure so distinct routes fill MAX_HYBRID_CANDIDATES", async () => {
    const r0c0: GraphTile = {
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
          name: "Access Ave",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
      ],
    };
    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {
        d1: { lat: 43.6525, lng: -79.37, z: 80 },
        d2: { lat: 43.662, lng: -79.37, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_skipped_departure",
          u: "d1",
          v: "d2",
          len: 100,
          name: "Skipped Departure St",
          pts: [
            [43.6525, -79.37],
            [43.662, -79.37],
          ],
        }),
      ],
    };
    const { source, fetchTile } = createFixtureSource({ r0_c0: r0c0, r0_c1: r0c1 });

    const makeTimeSlot = (
      shortName: string,
      depName: string,
      arrName: string,
      timeIso: string,
      waitDurationSec: number,
      lng = -79.395,
    ): TransitItinerary => ({
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng },
          distanceM: 167,
          durationSec: 130,
          points: [
            [43.651, -79.395],
            [43.6525, lng],
          ],
          instructions: [`Walk to ${depName}`],
        },
        makeTransitLeg({
          line: { name: `Route ${shortName}`, shortName, vehicleType: "SUBWAY" },
          departureStop: { name: depName, location: { lat: 43.6525, lng }, timeIso },
          arrivalStop: { name: arrName, location: { lat: 43.662, lng: -79.395 } },
          durationSec: 300,
        }),
      ],
      waitDurationSec,
      totalDistanceM: 1067,
      totalDurationSec: 430 + waitDurationSec,
    });

    const earliestSameRoute = makeTimeSlot(
      "1",
      "Queen's Park",
      "Museum",
      "2026-12-01T14:05:00Z",
      60,
    );
    const laterSameRoute1 = makeTimeSlot(
      "1",
      "Queen's Park",
      "Museum",
      "2026-12-01T14:10:00Z",
      360,
      -79.37,
    );
    const laterSameRoute2 = makeTimeSlot(
      "1",
      "Queen's Park",
      "Museum",
      "2026-12-01T14:15:00Z",
      660,
      -79.37,
    );
    const altDifferentLine = makeTimeSlot(
      "510",
      "Spadina Ave",
      "College St",
      "2026-12-01T14:08:00Z",
      120,
    );
    const altDifferentStops = makeTimeSlot(
      "1",
      "St Patrick",
      "St George",
      "2026-12-01T14:09:00Z",
      150,
    );

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [
              earliestSameRoute,
              laterSameRoute1,
              laterSameRoute2,
              altDifferentLine,
              altDifferentStops,
            ],
          }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(fetchTile).not.toHaveBeenCalledWith("r0_c1");
    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(3);
      const summaries = result.candidates.map((c) => {
        const transit = c.legs.find((l) => l.type === "transit");
        return transit?.type === "transit"
          ? [transit.line.shortName, transit.departureStop.name, transit.departureStop.timeIso]
          : null;
      });
      expect(summaries).toEqual([
        ["1", "Queen's Park", "2026-12-01T14:05:00Z"],
        ["510", "Spadina Ave", "2026-12-01T14:08:00Z"],
        ["1", "St Patrick", "2026-12-01T14:09:00Z"],
      ]);
    }
  });

  it("ranks candidates by accessibilityStatus (accessible -> partial -> blocked) even when blocked/partial candidates are faster", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s_blocked: { lat: 43.652, lng: -79.395, z: 95 },
        s_acc: { lat: 43.651, lng: -79.393, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_steep",
          u: "o",
          v: "s_blocked",
          len: 100,
          name: "Steep Stop St",
          gFwd: 15,
          maxG: 15,
          climbFwd: 15,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_flat",
          u: "o",
          v: "s_acc",
          len: 160,
          name: "Flat Stop St",
          pts: [
            [43.651, -79.395],
            [43.651, -79.393],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.665, lng: -79.395 };

    // 1) Blocked candidate: fastest totalDurationSec (80 + 200 = 280 s)
    const blockedItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.652, lng: -79.395 },
          distanceM: 100,
          durationSec: 80,
          points: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
          instructions: ["Walk steep"],
        },
        makeTransitLeg({
          line: { name: "Blocked Line", shortName: "B1", vehicleType: "BUS" },
          departureStop: { name: "Steep Stop", location: { lat: 43.652, lng: -79.395 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 200,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1000,
      totalDurationSec: 280,
    };

    // 2) Partial candidate (stop outside coverage): middle totalDurationSec (90 + 250 = 340 s)
    const partialItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.655, lng: -79.38 },
          distanceM: 120,
          durationSec: 90,
          points: [
            [43.651, -79.395],
            [43.655, -79.38],
          ],
          instructions: ["Walk out of coverage"],
        },
        makeTransitLeg({
          line: { name: "Partial Line", shortName: "P1", vehicleType: "BUS" },
          departureStop: { name: "Remote Stop", location: { lat: 43.655, lng: -79.38 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 250,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1020,
      totalDurationSec: 340,
    };

    // 3) Accessible candidate: slowest totalDurationSec (160 + 400 = 560 s)
    const accessibleItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.651, lng: -79.393 },
          distanceM: 160,
          durationSec: 160,
          points: [
            [43.651, -79.395],
            [43.651, -79.393],
          ],
          instructions: ["Walk flat"],
        },
        makeTransitLeg({
          line: { name: "Accessible Line", shortName: "A1", vehicleType: "SUBWAY" },
          departureStop: { name: "Flat Stop", location: { lat: 43.651, lng: -79.393 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 400,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1060,
      totalDurationSec: 560,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [blockedItinerary, partialItinerary, accessibleItinerary],
          }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates.map((c) => c.accessibilityStatus)).toEqual([
        "accessible",
        "partial",
        "blocked",
      ]);
      expect(result.candidates.map((c) => c.summary.totalDurationSec)).toEqual([560, 340, 280]);
    }
  });

  it("ranks a stair-free detour with longer totalDurationSec ahead of a faster candidate carrying STAIR_SUSPECTED within the same tier", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s_stairs: { lat: 43.6525, lng: -79.395, z: 80 },
        s_detour: { lat: 43.651, lng: -79.392, z: 80 },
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
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour",
          u: "o",
          v: "s_detour",
          len: 250,
          name: "Accessible Ramp Detour",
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

    // Faster overall (100 s walk + 200 s transit = 300 s), but carries STAIR_SUSPECTED
    const fasterWithStairs: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 100,
          durationSec: 100,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Take Stairs Shortcut"],
        },
        makeTransitLeg({
          line: { name: "Fast Stair Line", shortName: "S1", vehicleType: "BUS" },
          departureStop: { name: "Stairs Stop", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 200,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1000,
      totalDurationSec: 300,
    };

    // Slower overall (250 s walk + 250 s transit = 500 s), but stair-free
    const slowerStairFree: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.651, lng: -79.392 },
          distanceM: 250,
          durationSec: 250,
          points: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
          instructions: ["Take Accessible Ramp Detour"],
        },
        makeTransitLeg({
          line: { name: "Detour Safe Line", shortName: "D1", vehicleType: "SUBWAY" },
          departureStop: { name: "Detour Stop", location: { lat: 43.651, lng: -79.392 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 250,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1150,
      totalDurationSec: 500,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [fasterWithStairs, slowerStairFree],
          }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(2);
      expect(result.candidates[0]!.accessibilityStatus).toBe("accessible");
      expect(result.candidates[1]!.accessibilityStatus).toBe("accessible");
      expect(result.candidates[0]!.summary.stairWarningCount).toBe(0);
      expect(result.candidates[0]!.summary.totalDurationSec).toBe(500);
      expect(result.candidates[1]!.summary.stairWarningCount).toBe(1);
      expect(result.candidates[1]!.summary.totalDurationSec).toBe(300);
    }
  });

  it("ranks candidates within the same tier and stair-safety bucket by totalDurationSec ascending, then walkDistanceM ascending", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s_long: { lat: 43.6525, lng: -79.395, z: 80 },
        s_short: { lat: 43.651, lng: -79.392, z: 80 },
        s_fast: { lat: 43.651, lng: -79.3975, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_long",
          u: "o",
          v: "s_long",
          len: 200,
          name: "Long Walk St",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_short",
          u: "o",
          v: "s_short",
          len: 100,
          name: "Short Walk St",
          pts: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
        }),
        makeEdge({
          id: "e_fast",
          u: "o",
          v: "s_fast",
          len: 150,
          name: "Fast Total St",
          pts: [
            [43.651, -79.395],
            [43.651, -79.3975],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.665, lng: -79.395 };

    // 200 s walk + 300 s transit = 500 s total, 200 m walk
    const tiedLongWalk: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 200,
          durationSec: 200,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk long"],
        },
        makeTransitLeg({
          line: { name: "Line Long Walk", shortName: "L1", vehicleType: "BUS" },
          departureStop: { name: "Long Stop", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 300,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1100,
      totalDurationSec: 500,
    };

    // 100 s walk + 400 s transit = 500 s total, 100 m walk (ties duration, wins on walkDistanceM)
    const tiedShortWalk: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.651, lng: -79.392 },
          distanceM: 100,
          durationSec: 100,
          points: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
          instructions: ["Walk short"],
        },
        makeTransitLeg({
          line: { name: "Line Short Walk", shortName: "S1", vehicleType: "BUS" },
          departureStop: { name: "Short Stop", location: { lat: 43.651, lng: -79.392 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 400,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1000,
      totalDurationSec: 500,
    };

    // 150 s walk + 250 s transit = 400 s total, 150 m walk (wins on totalDurationSec)
    const fastestTotal: TransitItinerary = {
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
          instructions: ["Walk medium"],
        },
        makeTransitLeg({
          line: { name: "Line Fastest", shortName: "F1", vehicleType: "SUBWAY" },
          departureStop: { name: "Fast Stop", location: { lat: 43.651, lng: -79.3975 } },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: 250,
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1050,
      totalDurationSec: 400,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [tiedLongWalk, tiedShortWalk, fastestTotal],
          }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(
        result.candidates.map((c) => ({
          totalDurationSec: c.summary.totalDurationSec,
          walkDistanceM: c.summary.walkDistanceM,
        })),
      ).toEqual([
        { totalDurationSec: 400, walkDistanceM: 150 },
        { totalDurationSec: 500, walkDistanceM: 100 },
        { totalDurationSec: 500, walkDistanceM: 200 },
      ]);
    }
  });

  it("falls back to recommended routeWalk with preset/gradeLimitPct/snapRadiusM on NO_TRANSIT_FOUND when straight distance <= 3,000 m", async () => {
    // origin (43.651, -79.3964) -> destination (43.67795, -79.395) is ~2,998.8 m (<= 3,000 m)
    // Spans r0_c0 (43.65..43.668) and r1_c0 (43.668..43.686).
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 80 },
        n_mid: { lat: 43.665, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_south",
          u: "n1",
          v: "n_mid",
          len: 1557,
          name: "Spadina South",
          pts: [
            [43.651, -79.395],
            [43.665, -79.395],
          ],
        }),
      ],
    };
    const r1c0: GraphTile = {
      tileId: "r1_c0",
      nodes: {
        n_mid: { lat: 43.665, lng: -79.395, z: 80 },
        n2: { lat: 43.67795, lng: -79.395, z: 145 },
      },
      edges: [
        makeEdge({
          id: "e_north_steep",
          u: "n_mid",
          v: "n2",
          len: 1443,
          name: "Spadina North",
          gFwd: 4.5,
          maxG: 4.5,
          climbFwd: 65,
          pts: [
            [43.665, -79.395],
            [43.67795, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: r0c0, r1_c0: r1c0 });

    const origin = { lat: 43.651, lng: -79.3964 }; // ~112.6 m west of n1 -> requires snapRadiusM: 150
    const destination = { lat: 43.67795, lng: -79.395 };

    // Provider returns only a walk-only itinerary (0 TransitLegs), which filters down to 0 valid itineraries
    const walkOnlyGoogleResponse: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: destination,
          distanceM: 3000,
          durationSec: 2200,
          points: [
            [origin.lat, origin.lng],
            [destination.lat, destination.lng],
          ],
          instructions: ["Walk straight north"],
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 3000,
      totalDurationSec: 2200,
    };

    const okFallback = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [walkOnlyGoogleResponse],
          }),
        },
      },
      {
        origin,
        destination,
        preset: "power",
        gradeLimitPct: 5,
        snapRadiusM: 150,
      },
    );

    expect(okFallback.kind).toBe("walk_only");
    if (okFallback.kind === "walk_only") {
      expect(okFallback.reason).toBe("NO_TRANSIT_FOUND");
      expect("transitError" in okFallback).toBe(false);
      expect(okFallback.straightDistanceM).toBeGreaterThan(2990);
      expect(okFallback.walk.status).toBe("OK");
      if (okFallback.walk.status === "OK") {
        expect(okFallback.walk.summary.distanceM).toBe(3000);
        // power preset: 0% = 1.35 m/s, 4.5% = 1.15 m/s
        expect(okFallback.walk.summary.durationSec).toBeCloseTo(1557 / 1.35 + 1443 / 1.15, 4);
      }
    }

    // Lowering gradeLimitPct below 4.5% propagates to the fallback routeWalk as well
    const blockedFallback = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [] }),
        },
      },
      {
        origin,
        destination,
        preset: "power",
        gradeLimitPct: 4,
        snapRadiusM: 150,
      },
    );

    expect(blockedFallback.kind).toBe("walk_only");
    if (blockedFallback.kind === "walk_only") {
      expect(blockedFallback.reason).toBe("NO_TRANSIT_FOUND");
      expect("transitError" in blockedFallback).toBe(false);
      expect(blockedFallback.walk.status).toBe("UNROUTABLE_UNDER_PRESET");
    }
  });

  it("falls back to recommended routeWalk with transitError on TRANSIT_UNAVAILABLE when straight distance <= 3,000 m", async () => {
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
    const { source } = createFixtureSource({ r0_c0: tile });

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "UNAVAILABLE",
            code: "DAILY_LIMIT",
            message: "Transit quota exceeded",
          }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.662, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("walk_only");
    if (result.kind === "walk_only") {
      expect(result.reason).toBe("TRANSIT_UNAVAILABLE");
      expect(result.transitError).toEqual({
        code: "DAILY_LIMIT",
        message: "Transit quota exceeded",
      });
      expect(result.straightDistanceM).toBeGreaterThan(1000);
      expect(result.walk.status).toBe("OK");
      if (result.walk.status === "OK") {
        expect(result.walk.summary.distanceM).toBe(1223);
      }
    }
  });

  it("falls back to recommended routeWalk on NO_TRANSIT_FOUND and TRANSIT_UNAVAILABLE even when straight distance > 3,000 m", async () => {
    // ~3,225 m straight line (> 3,000 m), connected on the Pedestrian Network
    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.68, lng: -79.395 };
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { ...origin, z: 80 },
        n2: { ...destination, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_long",
          u: "n1",
          v: "n2",
          len: 3250,
          name: "Spadina Ave",
          pts: [
            [origin.lat, origin.lng],
            [destination.lat, destination.lng],
          ],
        }),
      ],
    };
    const { source, fetchTile } = createFixtureSource({ r0_c0: tile });

    const noTransitResult = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [] }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(fetchTile).toHaveBeenCalled();
    expect(noTransitResult.kind).toBe("walk_only");
    if (noTransitResult.kind === "walk_only") {
      expect(noTransitResult.reason).toBe("NO_TRANSIT_FOUND");
      expect(noTransitResult.straightDistanceM).toBeGreaterThan(3000);
      expect("transitError" in noTransitResult).toBe(false);
      expect(noTransitResult.walk.status).toBe("OK");
      if (noTransitResult.walk.status === "OK") {
        expect(noTransitResult.walk.summary.distanceM).toBe(3250);
      }
    }

    const unavailableResult = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "UNAVAILABLE",
            code: "UPSTREAM_UNREACHABLE",
            message: "Routes API network error",
          }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(unavailableResult.kind).toBe("walk_only");
    if (unavailableResult.kind === "walk_only") {
      expect(unavailableResult.reason).toBe("TRANSIT_UNAVAILABLE");
      expect(unavailableResult.straightDistanceM).toBeGreaterThan(3000);
      expect(unavailableResult.transitError).toEqual({
        code: "UPSTREAM_UNREACHABLE",
        message: "Routes API network error",
      });
      expect(unavailableResult.walk.status).toBe("OK");
    }
  });
});

describe("planRoute — TTC transit accessibility contract, status classification, and elevator outage ranking", () => {
  it("preserves extended TransitLeg/TransitStopInfo fields and keeps accessible and unknown legs in accessible status with zero outage/blocked counts", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s1: { lat: 43.6525, lng: -79.395, z: 80 },
        s3: { lat: 43.6615, lng: -79.395, z: 80 },
        d: { lat: 43.663, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "o",
          v: "s1",
          len: 167,
          name: "Queen St W",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "s3",
          v: "d",
          len: 167,
          name: "Bloor St W",
          pts: [
            [43.6615, -79.395],
            [43.663, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const depEntrance: TransitStationEntrance = {
      name: "Queen & Spadina Entrance",
      location: { lat: 43.6526, lng: -79.3951 },
      wheelchairBoarding: "accessible",
    };
    const arrEntrance: TransitStationEntrance = {
      name: "Bloor North Entrance",
      location: { lat: 43.6606, lng: -79.3951 },
      wheelchairBoarding: "unknown",
    };
    const intermediateStops: TransitIntermediateStop[] = [
      { name: "Dundas Station", location: { lat: 43.6561, lng: -79.3802 } },
    ];
    const alerts: TransitElevatorAlert[] = [];
    const accessibleState: TransitLegAccessibility = "accessible";
    const unknownState: TransitLegAccessibility = "unknown";

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 167,
          durationSec: 140,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to station"],
        },
        makeTransitLeg({
          departureStop: {
            name: "Queen Station",
            location: { lat: 43.6525, lng: -79.395 },
            entrances: [depEntrance],
          },
          arrivalStop: {
            name: "Bloor-Yonge Station",
            location: { lat: 43.6605, lng: -79.395 },
            entrances: [arrEntrance],
          },
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
          accessibility: accessibleState,
          intermediateStops,
          elevatorAlerts: alerts,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.6605, lng: -79.395 },
          endLocation: { lat: 43.6615, lng: -79.395 },
          distanceM: 60,
          durationSec: 50,
          points: [
            [43.6605, -79.395],
            [43.6615, -79.395],
          ],
          instructions: ["Transfer indoors"],
        },
        makeTransitLeg({
          departureStop: { name: "Regional Bus Terminal", location: { lat: 43.661, lng: -79.395 } },
          arrivalStop: { name: "Stop C", location: { lat: 43.6615, lng: -79.395 } },
          line: {
            name: "GO Bus 21",
            shortName: "21",
            vehicleType: "BUS",
            agencyName: "GO Transit",
          },
          accessibility: unknownState,
        }),
        {
          type: "walk",
          startLocation: { lat: 43.6615, lng: -79.395 },
          endLocation: { lat: 43.663, lng: -79.395 },
          distanceM: 167,
          durationSec: 140,
          points: [
            [43.6615, -79.395],
            [43.663, -79.395],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 60,
      totalDistanceM: 2200,
      totalDurationSec: 1100,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.663, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("accessible");
      expect(candidate.summary.notAccessibleTransitLegCount).toBe(0);
      expect(candidate.summary.elevatorOutageCount).toBe(0);

      const subwayLeg = candidate.legs[1];
      expect(subwayLeg?.type).toBe("transit");
      if (subwayLeg?.type === "transit") {
        expect(subwayLeg.accessibility).toBe("accessible");
        expect(subwayLeg.departureStop.entrances).toEqual([depEntrance]);
        expect(subwayLeg.arrivalStop.entrances).toEqual([arrEntrance]);
        expect(subwayLeg.intermediateStops).toEqual(intermediateStops);
        expect(subwayLeg.elevatorAlerts).toEqual([]);
      }
    }
  });

  it("marks candidate as blocked and counts notAccessibleTransitLegCount when any TransitLeg is not_accessible even if all WalkLegs pass", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s1: { lat: 43.6525, lng: -79.395, z: 80 },
        s2: { lat: 43.6615, lng: -79.395, z: 80 },
        d: { lat: 43.663, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "o",
          v: "s1",
          len: 167,
          name: "College St",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "s2",
          v: "d",
          len: 167,
          name: "King St",
          pts: [
            [43.6615, -79.395],
            [43.663, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const itinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 167,
          durationSec: 140,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to College Station"],
        },
        makeTransitLeg({
          departureStop: { name: "College Station", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "King Station", location: { lat: 43.6615, lng: -79.395 } },
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
          accessibility: "not_accessible",
        }),
        {
          type: "walk",
          startLocation: { lat: 43.6615, lng: -79.395 },
          endLocation: { lat: 43.663, lng: -79.395 },
          distanceM: 167,
          durationSec: 140,
          points: [
            [43.6615, -79.395],
            [43.663, -79.395],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 60,
      totalDistanceM: 1234,
      totalDurationSec: 760,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({ status: "OK", itineraries: [itinerary] }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.663, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      const candidate = result.candidates[0]!;
      expect(candidate.accessibilityStatus).toBe("blocked");
      expect(candidate.summary.blockedWalkLegCount).toBe(0);
      expect(candidate.summary.notAccessibleTransitLegCount).toBe(1);
      expect(candidate.summary.elevatorOutageCount).toBe(0);
    }
  });

  it("marks candidate as partial and counts elevatorOutageCount when a TransitLeg has elevator_outage without blocking legs, while keeping blocked precedence", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s1: { lat: 43.6525, lng: -79.395, z: 80 },
        s2: { lat: 43.6615, lng: -79.395, z: 80 },
        d: { lat: 43.663, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_access",
          u: "o",
          v: "s1",
          len: 167,
          name: "Queen St W",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_egress",
          u: "s2",
          v: "d",
          len: 167,
          name: "Bloor St W",
          pts: [
            [43.6615, -79.395],
            [43.663, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const outageAlert: TransitElevatorAlert = {
      stationName: "Bloor-Yonge Station",
      headerText: "Bloor-Yonge: Elevator out of service between Line 1 and Line 2.",
      activePeriodStart: 1796130000,
      activePeriodEnd: 0,
    };

    const outageOnlyItinerary: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: { lat: 43.651, lng: -79.395 },
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 167,
          durationSec: 140,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk to Queen Station"],
        },
        makeTransitLeg({
          departureStop: { name: "Queen Station", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Bloor-Yonge Station", location: { lat: 43.6605, lng: -79.395 } },
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY", agencyName: "TTC" },
          accessibility: "elevator_outage",
          elevatorAlerts: [outageAlert],
        }),
        {
          type: "walk",
          startLocation: { lat: 43.6605, lng: -79.395 },
          endLocation: { lat: 43.6615, lng: -79.395 },
          distanceM: 60,
          durationSec: 50,
          points: [
            [43.6605, -79.395],
            [43.6615, -79.395],
          ],
          instructions: ["Transfer indoors"],
        },
        makeTransitLeg({
          departureStop: { name: "Bloor-Yonge Station", location: { lat: 43.6605, lng: -79.395 } },
          arrivalStop: { name: "Bay Station", location: { lat: 43.6615, lng: -79.395 } },
          line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY", agencyName: "TTC" },
          accessibility: "elevator_outage",
          elevatorAlerts: [outageAlert],
        }),
        {
          type: "walk",
          startLocation: { lat: 43.6615, lng: -79.395 },
          endLocation: { lat: 43.663, lng: -79.395 },
          distanceM: 167,
          durationSec: 140,
          points: [
            [43.6615, -79.395],
            [43.663, -79.395],
          ],
          instructions: ["Walk to destination"],
        },
      ],
      waitDurationSec: 60,
      totalDistanceM: 2000,
      totalDurationSec: 900,
    };

    const outageAndBlockedItinerary: TransitItinerary = {
      ...outageOnlyItinerary,
      legs: [
        outageOnlyItinerary.legs[0]!,
        makeTransitLeg({
          departureStop: { name: "Queen Station", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "College Station", location: { lat: 43.658, lng: -79.395 } },
          line: {
            name: "Line 1 Southbound",
            shortName: "1",
            vehicleType: "SUBWAY",
            agencyName: "TTC",
          },
          accessibility: "not_accessible",
        }),
        outageOnlyItinerary.legs[2]!,
        outageOnlyItinerary.legs[3]!,
        outageOnlyItinerary.legs[4]!,
      ],
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [outageAndBlockedItinerary, outageOnlyItinerary],
          }),
        },
      },
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.663, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(2);
      const partialCand = result.candidates[0]!;
      const blockedCand = result.candidates[1]!;

      expect(partialCand.accessibilityStatus).toBe("partial");
      expect(partialCand.summary.elevatorOutageCount).toBe(2);
      expect(partialCand.summary.notAccessibleTransitLegCount).toBe(0);

      expect(blockedCand.accessibilityStatus).toBe("blocked");
      expect(blockedCand.summary.notAccessibleTransitLegCount).toBe(1);
      expect(blockedCand.summary.elevatorOutageCount).toBe(1);
    }
  });

  it("ranks partial candidates with elevatorOutageCount === 0 ahead of elevatorOutageCount > 0, then stair-free, duration, and walk distance", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s_stairs_outage: { lat: 43.6525, lng: -79.395, z: 80 },
        s_flat_outage: { lat: 43.651, lng: -79.392, z: 80 },
        s_ooc_mid: { lat: 43.651, lng: -79.3975, z: 80 },
        s_ooc_dest: { lat: 43.665, lng: -79.395, z: 80 },
        d: { lat: 43.6665, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_stairs_outage",
          u: "o",
          v: "s_stairs_outage",
          len: 100,
          name: "Stairs Shortcut",
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_flat_outage",
          u: "o",
          v: "s_flat_outage",
          len: 200,
          name: "Flat Ramp Ave",
          stairs: false,
          pts: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
        }),
        makeEdge({
          id: "e_ooc_access_stairs",
          u: "o",
          v: "s_ooc_mid",
          len: 150,
          name: "OOC Access Stairs",
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.651, -79.3975],
          ],
        }),
        makeEdge({
          id: "e_egress_ok",
          u: "s_ooc_dest",
          v: "d",
          len: 100,
          name: "Dest St",
          pts: [
            [43.665, -79.395],
            [43.6665, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.6665, lng: -79.395 };

    // 1) Partial via OUT_OF_COVERAGE egress (elevatorOutageCount: 0, stairWarningCount: 1, slowest 700s) -> should rank #1
    const partialFallbackWithStairs: TransitItinerary = {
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
          instructions: ["Walk OOC access"],
        },
        makeTransitLeg({
          line: { name: "OOC Fallback Line", shortName: "O1", vehicleType: "BUS" },
          departureStop: { name: "Stop OOC", location: { lat: 43.651, lng: -79.3975 } },
          arrivalStop: { name: "Remote Stop", location: { lat: 43.67, lng: -79.37 } },
          durationSec: 450,
          accessibility: "accessible",
        }),
        {
          type: "walk",
          startLocation: { lat: 43.67, lng: -79.37 },
          endLocation: destination,
          distanceM: 120,
          durationSec: 100,
          points: [
            [43.67, -79.37],
            [43.6665, -79.395],
          ],
          instructions: ["Walk outside tile coverage"],
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 1170,
      totalDurationSec: 700,
    };

    // 2) Partial via elevator_outage, stair-free (elevatorOutageCount: 1, stairWarningCount: 0, 500s) -> should rank #2
    const partialOutageStairFree: TransitItinerary = {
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
          instructions: ["Walk flat"],
        },
        makeTransitLeg({
          line: { name: "Outage Flat Line", shortName: "E1", vehicleType: "SUBWAY" },
          departureStop: { name: "Flat Outage Stop", location: { lat: 43.651, lng: -79.392 } },
          arrivalStop: { name: "Dest Stop", location: { lat: 43.665, lng: -79.395 } },
          durationSec: 200,
          accessibility: "elevator_outage",
        }),
        {
          type: "walk",
          startLocation: { lat: 43.665, lng: -79.395 },
          endLocation: destination,
          distanceM: 100,
          durationSec: 100,
          points: [
            [43.665, -79.395],
            [43.6665, -79.395],
          ],
          instructions: ["Walk to dest"],
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 1200,
      totalDurationSec: 500,
    };

    // 3) Partial via elevator_outage with stairs (elevatorOutageCount: 1, stairWarningCount: 1, fastest 300s) -> should rank #3
    const partialOutageWithStairs: TransitItinerary = {
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: { lat: 43.6525, lng: -79.395 },
          distanceM: 100,
          durationSec: 100,
          points: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
          instructions: ["Walk stairs"],
        },
        makeTransitLeg({
          line: { name: "Outage Stairs Line", shortName: "E2", vehicleType: "SUBWAY" },
          departureStop: { name: "Stairs Outage Stop", location: { lat: 43.6525, lng: -79.395 } },
          arrivalStop: { name: "Dest Stop", location: { lat: 43.665, lng: -79.395 } },
          durationSec: 100,
          accessibility: "elevator_outage",
        }),
        {
          type: "walk",
          startLocation: { lat: 43.665, lng: -79.395 },
          endLocation: destination,
          distanceM: 100,
          durationSec: 100,
          points: [
            [43.665, -79.395],
            [43.6665, -79.395],
          ],
          instructions: ["Walk to dest"],
        },
      ],
      waitDurationSec: 0,
      totalDistanceM: 1100,
      totalDurationSec: 300,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [
              partialOutageWithStairs,
              partialOutageStairFree,
              partialFallbackWithStairs,
            ],
          }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates.map((c) => c.accessibilityStatus)).toEqual([
        "partial",
        "partial",
        "partial",
      ]);
      expect(
        result.candidates.map((c) => {
          const transit = c.legs.find((l) => l.type === "transit");
          return transit?.type === "transit" ? transit.line.shortName : undefined;
        }),
      ).toEqual(["O1", "E1", "E2"]);
    }
  });

  it("tie-breaks partial candidates with elevatorOutageCount > 0 by totalDurationSec ascending then walkDistanceM ascending", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        s_long: { lat: 43.6525, lng: -79.395, z: 80 },
        s_short: { lat: 43.651, lng: -79.392, z: 80 },
        s_fast: { lat: 43.651, lng: -79.3975, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e_long",
          u: "o",
          v: "s_long",
          len: 200,
          name: "Long Walk St",
          pts: [
            [43.651, -79.395],
            [43.6525, -79.395],
          ],
        }),
        makeEdge({
          id: "e_short",
          u: "o",
          v: "s_short",
          len: 100,
          name: "Short Walk St",
          pts: [
            [43.651, -79.395],
            [43.651, -79.392],
          ],
        }),
        makeEdge({
          id: "e_fast",
          u: "o",
          v: "s_fast",
          len: 150,
          name: "Fast Walk St",
          pts: [
            [43.651, -79.395],
            [43.651, -79.3975],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.665, lng: -79.395 };

    const makeOutageCandidate = (
      shortName: string,
      stop: { lat: number; lng: number },
      walkM: number,
      transitSec: number,
    ): TransitItinerary => ({
      legs: [
        {
          type: "walk",
          startLocation: origin,
          endLocation: stop,
          distanceM: walkM,
          durationSec: walkM,
          points: [
            [origin.lat, origin.lng],
            [stop.lat, stop.lng],
          ],
          instructions: [`Walk ${shortName}`],
        },
        makeTransitLeg({
          line: { name: `Line ${shortName}`, shortName, vehicleType: "SUBWAY" },
          departureStop: { name: `Stop ${shortName}`, location: stop },
          arrivalStop: { name: "Dest Stop", location: destination },
          durationSec: transitSec,
          accessibility: "elevator_outage",
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: walkM + 900,
      totalDurationSec: walkM + transitSec,
    });

    const tiedLongWalk = makeOutageCandidate("L1", { lat: 43.6525, lng: -79.395 }, 200, 300); // 500s, 200m
    const tiedShortWalk = makeOutageCandidate("S1", { lat: 43.651, lng: -79.392 }, 100, 400); // 500s, 100m
    const fastestTotal = makeOutageCandidate("F1", { lat: 43.651, lng: -79.3975 }, 150, 250); // 400s, 150m

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [tiedLongWalk, tiedShortWalk, fastestTotal],
          }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(
        result.candidates.map((c) => ({
          totalDurationSec: c.summary.totalDurationSec,
          walkDistanceM: c.summary.walkDistanceM,
          elevatorOutageCount: c.summary.elevatorOutageCount,
        })),
      ).toEqual([
        { totalDurationSec: 400, walkDistanceM: 150, elevatorOutageCount: 1 },
        { totalDurationSec: 500, walkDistanceM: 100, elevatorOutageCount: 1 },
        { totalDurationSec: 500, walkDistanceM: 200, elevatorOutageCount: 1 },
      ]);
    }
  });

  it("counts distinct inaccessible stations in summary.notAccessibleStationCount across stops and shared transfer legs while preserving legacy leg fallback", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.651, lng: -79.395, z: 80 },
        d: { lat: 43.665, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e1",
          u: "o",
          v: "d",
          len: 1550,
          name: "Yonge St",
          pts: [
            [43.651, -79.395],
            [43.665, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.665, lng: -79.395 };

    // Candidate A: single leg with BOTH departure and arrival stops not_accessible -> 2 stations
    const bothStopsInaccessible: TransitItinerary = {
      legs: [
        makeTransitLeg({
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY" },
          departureStop: {
            name: "College Station",
            location: origin,
            accessibility: "not_accessible",
          },
          arrivalStop: {
            name: "Museum Station",
            location: destination,
            accessibility: "not_accessible",
          },
          durationSec: 300,
          accessibility: "not_accessible",
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1500,
      totalDurationSec: 300,
    };

    // Candidate B: two legs sharing the same inaccessible transfer station -> 1 distinct station
    const sharedTransferInaccessible: TransitItinerary = {
      legs: [
        makeTransitLeg({
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY" },
          departureStop: {
            name: "Queen Station",
            location: origin,
            accessibility: "accessible",
          },
          arrivalStop: {
            name: "College Station",
            location: { lat: 43.658, lng: -79.395 },
            accessibility: "not_accessible",
          },
          durationSec: 200,
          accessibility: "not_accessible",
        }),
        makeTransitLeg({
          line: { name: "506 Carlton", shortName: "506", vehicleType: "TRAM" },
          departureStop: {
            name: "  college station ",
            location: { lat: 43.658, lng: -79.395 },
            accessibility: "not_accessible",
          },
          arrivalStop: {
            name: "Bay St",
            location: destination,
            accessibility: "accessible",
          },
          durationSec: 200,
          accessibility: "not_accessible",
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1500,
      totalDurationSec: 400,
    };

    // Candidate C: legacy fixture without per-stop accessibility -> falls back to 1 per inaccessible leg
    const legacyInaccessible: TransitItinerary = {
      legs: [
        makeTransitLeg({
          line: { name: "Line 2", shortName: "2", vehicleType: "SUBWAY" },
          departureStop: { name: "Legacy Stop A", location: origin },
          arrivalStop: { name: "Legacy Stop B", location: destination },
          durationSec: 500,
          accessibility: "not_accessible",
        }),
      ],
      waitDurationSec: 0,
      totalDistanceM: 1500,
      totalDurationSec: 500,
    };

    const result = await planRoute(
      {
        tileSource: source,
        transitProvider: {
          getTransitItineraries: async () => ({
            status: "OK",
            itineraries: [bothStopsInaccessible, sharedTransferInaccessible, legacyInaccessible],
          }),
        },
      },
      { origin, destination, preset: "manual" },
    );

    expect(result.kind).toBe("hybrid");
    if (result.kind === "hybrid") {
      expect(result.candidates).toHaveLength(3);
      expect(result.candidates[0]!.summary.notAccessibleStationCount).toBe(2);
      expect(result.candidates[0]!.summary.notAccessibleTransitLegCount).toBe(1);
      expect(result.candidates[1]!.summary.notAccessibleStationCount).toBe(1);
      expect(result.candidates[1]!.summary.notAccessibleTransitLegCount).toBe(2);
      expect(result.candidates[2]!.summary.notAccessibleStationCount).toBe(1);
      expect(result.candidates[2]!.summary.notAccessibleTransitLegCount).toBe(1);
    }
  });
});
