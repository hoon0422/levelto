import { describe, expect, it, vi } from "vitest";
import {
  HYBRID_THRESHOLD_M,
  INDOOR_TRANSFER_MAX_STRAIGHT_M,
  MAX_HYBRID_CANDIDATES,
  WALK_FALLBACK_MAX_STRAIGHT_M,
  planRoute,
  type TransitItinerary,
  type TransitLeg,
  type TransitProvider,
} from "@/lib/routing";
import type { GraphEdge, GraphTile, TileIndex } from "@/lib/routing/types";
import { createTileSource } from "@/lib/tiles";

const TILE_ORIGIN = { lat: 43.65, lng: -79.4 };
const TILE_SIZE_DEG = { lat: 0.018, lng: 0.025 };

function createFixtureSource(tilesById: Record<string, GraphTile>) {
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

function makeEdge(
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

describe("planRoute — constants & 1,000 m threshold", () => {
  it("exports the canonical hybrid routing constants", () => {
    expect(HYBRID_THRESHOLD_M).toBe(1000);
    expect(WALK_FALLBACK_MAX_STRAIGHT_M).toBe(3000);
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
