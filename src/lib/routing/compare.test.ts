import { describe, expect, it, vi } from "vitest";
import { compareWalkRoutes, routeWalkWithComparison } from "@/lib/routing";
import type { GraphEdge, GraphTile, TileIndex, WalkRouteResult } from "@/lib/routing/types";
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

describe("routeWalkWithComparison", () => {
  it("reuses shared tile fetches once and reports identical routes with zero deltas", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 102 },
      },
      edges: [
        makeEdge({
          id: "e_flat",
          u: "n1",
          v: "n2",
          len: 111,
          name: "Spadina Ave",
          gFwd: 1.8,
          maxG: 2.0,
          climbFwd: 2.0,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source, fetchTile } = createFixtureSource({ r0_c0: tile });

    const result = await routeWalkWithComparison(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });

    expect(fetchTile).toHaveBeenCalledTimes(1);
    expect(result.recommended.status).toBe("OK");
    expect(result.shortest.status).toBe("OK");
    expect(result.comparison).toEqual({
      status: "comparable",
      isSameRoute: true,
      deltas: {
        distanceM: 0,
        durationSec: 0,
        maxAbsGradePct: 0,
        totalClimbM: 0,
        totalDescentM: 0,
      },
      avoidedReasons: [],
      shortestHighlights: [],
      headline: expect.stringMatching(/Shortest Route.*accessible.*manual/i),
    });
  });

  it("returns null comparison for OUT_OF_COVERAGE, DISCONNECTED, and UNROUTABLE_UNDER_PRESET (Ticket 01)", async () => {
    const emptySource = createFixtureSource({}).source;
    const outOfCoverage = await routeWalkWithComparison(emptySource, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });
    expect(outOfCoverage.recommended.status).toBe("OUT_OF_COVERAGE");
    expect(outOfCoverage.shortest.status).toBe("OUT_OF_COVERAGE");
    expect(outOfCoverage.comparison).toBeNull();

    const disconnectedTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 100 },
        a2: { lat: 43.6515, lng: -79.395, z: 100 },
        b1: { lat: 43.653, lng: -79.395, z: 100 },
        b2: { lat: 43.6535, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_a",
          u: "a1",
          v: "a2",
          len: 55,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.395],
          ],
        }),
        makeEdge({
          id: "e_b",
          u: "b1",
          v: "b2",
          len: 55,
          pts: [
            [43.653, -79.395],
            [43.6535, -79.395],
          ],
        }),
      ],
    };
    const disconnected = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: disconnectedTile }).source,
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6535, lng: -79.395 },
        preset: "manual",
      },
    );
    expect(disconnected.recommended.status).toBe("DISCONNECTED");
    expect(disconnected.shortest.status).toBe("DISCONNECTED");
    expect(disconnected.comparison).toBeNull();

    const unroutableTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 112 },
      },
      edges: [
        makeEdge({
          id: "e_only_steep",
          u: "n1",
          v: "n2",
          len: 100,
          gFwd: 12,
          maxG: 12,
          climbFwd: 12,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const unroutable = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: unroutableTile }).source,
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.652, lng: -79.395 },
        preset: "manual",
      },
    );
    expect(unroutable.recommended.status).toBe("UNROUTABLE_UNDER_PRESET");
    expect(unroutable.shortest.status).toBe("OK");
    expect(unroutable.comparison).toBeNull();
  });

  it("handles zero-segment trivial paths as identical routes without errors", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.653, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_same",
          u: "n1",
          v: "n2",
          len: 222,
          pts: [
            [43.651, -79.395],
            [43.653, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalkWithComparison(source, {
      origin: { lat: 43.652, lng: -79.3949 },
      destination: { lat: 43.652, lng: -79.3951 },
      preset: "manual",
    });

    expect(res.recommended.status).toBe("OK");
    expect(res.shortest.status).toBe("OK");
    if (res.recommended.status === "OK") {
      expect(res.recommended.segments).toHaveLength(0);
    }
    expect(res.comparison).toMatchObject({
      status: "comparable",
      isSameRoute: true,
      deltas: {
        distanceM: 0,
        durationSec: 0,
        maxAbsGradePct: 0,
        totalClimbM: 0,
        totalDescentM: 0,
      },
      avoidedReasons: [],
      shortestHighlights: [],
    });
  });

  it("compareWalkRoutes returns null when shortest route is not OK", () => {
    const okStub: WalkRouteResult = {
      status: "OK",
      summary: {
        distanceM: 100,
        durationSec: 100,
        maxAbsGradePct: 0,
        totalClimbM: 0,
        totalDescentM: 0,
        snapOriginM: 0,
        snapDestM: 0,
        apsCrossingCount: 0,
      },
      segments: [],
      elevationProfile: [],
      steps: [],
      warnings: [],
    };
    const disconnected: WalkRouteResult = { status: "DISCONNECTED" };

    expect(compareWalkRoutes(okStub, disconnected, "manual")).toBeNull();
  });

  it("computes accurate metric deltas including negative durationSec when a longer flat detour is faster", async () => {
    // n1 (z=100) -> ridge (z=110) -> n2 (z=105): 200 m shortest, +10% (0.25 m/s => 400s) then -5% (1.05 m/s => 95.238s)
    // Detour n1 -> flat_mid (z=102.5) -> n2: 250 m @ +2% (1.0 m/s => 250s), climb 5m, descent 0m
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        ridge: { lat: 43.6515, lng: -79.395, z: 110 },
        n2: { lat: 43.652, lng: -79.395, z: 105 },
        flat_mid: { lat: 43.6515, lng: -79.3935, z: 102.5 },
      },
      edges: [
        makeEdge({
          id: "e_ridge_up",
          u: "n1",
          v: "ridge",
          len: 100,
          name: "Ridge Rd",
          gFwd: 10,
          maxG: 10,
          climbFwd: 10,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.395],
          ],
        }),
        makeEdge({
          id: "e_ridge_down",
          u: "ridge",
          v: "n2",
          len: 100,
          name: "Ridge Rd",
          gFwd: -5,
          maxG: 5,
          climbFwd: 0,
          climbRev: 5,
          pts: [
            [43.6515, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_flat_1",
          u: "n1",
          v: "flat_mid",
          len: 125,
          name: "Valley Path",
          gFwd: 2,
          maxG: 2,
          climbFwd: 2.5,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_flat_2",
          u: "flat_mid",
          v: "n2",
          len: 125,
          name: "Valley Path",
          gFwd: 2,
          maxG: 2,
          climbFwd: 2.5,
          climbRev: 0,
          pts: [
            [43.6515, -79.3935],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalkWithComparison(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });

    expect(res.comparison).not.toBeNull();
    if (res.comparison) {
      expect(res.comparison.status).toBe("comparable");
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.deltas.distanceM).toBeCloseTo(50, 5);
      expect(res.comparison.deltas.durationSec).toBeCloseTo(250 - (400 + 100 / 1.05), 3);
      expect(res.comparison.deltas.durationSec).toBeLessThan(0);
      expect(res.comparison.deltas.maxAbsGradePct).toBeCloseTo(-8, 5);
      expect(res.comparison.deltas.totalClimbM).toBeCloseTo(-5, 5);
      expect(res.comparison.deltas.totalDescentM).toBeCloseTo(-5, 5);
      expect(res.comparison.headline).toMatch(/faster/i);
    }
  });

  it("reports OVER_GRADE_LIMIT reason and diverged shortestHighlights with steepest location and deduplicated street names", async () => {
    // Shared approach n0 -> n1 (flat, 0%), then Shortest takes n1 -> s1 (9% on "Steep St") -> s2 (11% on "Hill Ave") -> s3 (9.5% on "steep st ") -> n2 (10% unnamed "")
    // Recommended detours n1 -> f1 -> n2 at 2% grade.
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 100 },
        n1: { lat: 43.6505, lng: -79.395, z: 100 },
        s1: { lat: 43.6508, lng: -79.395, z: 104.5 },
        s2: { lat: 43.6512, lng: -79.395, z: 111.1 },
        s3: { lat: 43.6516, lng: -79.395, z: 115.85 },
        n2: { lat: 43.652, lng: -79.395, z: 120.85 },
        f1: { lat: 43.65125, lng: -79.391, z: 110 },
      },
      edges: [
        makeEdge({
          id: "e_shared",
          u: "n0",
          v: "n1",
          len: 55,
          name: "Shared St",
          gFwd: 0,
          pts: [
            [43.65, -79.395],
            [43.6505, -79.395],
          ],
        }),
        makeEdge({
          id: "e_steep_1",
          u: "n1",
          v: "s1",
          len: 50,
          name: " Steep St ",
          gFwd: 9,
          maxG: 9,
          climbFwd: 4.5,
          pts: [
            [43.6505, -79.395],
            [43.6508, -79.395],
          ],
        }),
        makeEdge({
          id: "e_steep_2",
          u: "s1",
          v: "s2",
          len: 60,
          name: "Hill Ave",
          gFwd: 11,
          maxG: 11,
          climbFwd: 6.6,
          pts: [
            [43.6508, -79.395],
            [43.6512, -79.395],
          ],
        }),
        makeEdge({
          id: "e_steep_3",
          u: "s2",
          v: "s3",
          len: 50,
          name: "steep st",
          gFwd: 9.5,
          maxG: 9.5,
          climbFwd: 4.75,
          pts: [
            [43.6512, -79.395],
            [43.6516, -79.395],
          ],
        }),
        makeEdge({
          id: "e_steep_4",
          u: "s3",
          v: "n2",
          len: 50,
          name: "",
          gFwd: 10,
          maxG: 10,
          climbFwd: 5,
          pts: [
            [43.6516, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_flat_a",
          u: "n1",
          v: "f1",
          len: 520,
          name: "Detour Blvd",
          gFwd: 2,
          maxG: 2,
          climbFwd: 10.4,
          pts: [
            [43.6505, -79.395],
            [43.65125, -79.391],
          ],
        }),
        makeEdge({
          id: "e_flat_b",
          u: "f1",
          v: "n2",
          len: 520,
          name: "Detour Blvd",
          gFwd: 2,
          maxG: 2,
          climbFwd: 10.4,
          pts: [
            [43.65125, -79.391],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalkWithComparison(source, {
      origin: { lat: 43.65, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });

    expect(res.comparison).not.toBeNull();
    if (res.comparison) {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.avoidedReasons).toHaveLength(1);
      const reason = res.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        segmentCount: 4,
        peakGradePct: 11,
        affectedDistanceM: 210,
        streetNames: ["Steep St", "Hill Ave"],
      });
      // Midpoint of steepest segment e_steep_2 ([43.6508, -79.395] -> [43.6512, -79.395])
      expect(reason.location.lat).toBeCloseTo(43.651, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/8\.33%|Grade Limit/i);
      expect(reason.summary).toMatch(/11(\.0)?%/);
      expect(reason.summary).toMatch(/Steep St/);
      expect(reason.summary).toMatch(/Hill Ave/);

      // shortestHighlights excludes e_shared and lists diverged violating segments in traversal order
      expect(res.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_steep_1",
        "e_steep_2",
        "e_steep_3",
        "e_steep_4",
      ]);
      expect(res.comparison.shortestHighlights[1]).toMatchObject({
        edgeId: "e_steep_2",
        streetName: "Hill Ave",
        gradePct: 11,
        lengthM: 60,
        issueCodes: ["OVER_GRADE_LIMIT"],
        points: [
          [43.6508, -79.395],
          [43.6512, -79.395],
        ],
      });
      expect(res.comparison.shortestHighlights[1].midpoint.lat).toBeCloseTo(43.651, 5);
      expect(res.comparison.shortestHighlights[1].midpoint.lng).toBeCloseTo(-79.395, 5);
    }
  });

  it("evaluates OVER_GRADE_LIMIT against the active Mobility Preset (power 12.5%, mobility_aid 6.0%) and ignores Peak Grade (ADR-0001)", async () => {
    // Direct path n1 -> n2: 100 m @ 7% uphill, maxG = 15%
    // Detour n1 -> mid -> n2: 300 m @ 2% uphill, maxG = 15%
    // Wait: for power (12.5% limit): 7% direct has cost (100/0.9)*(1 + 1.2*(0.7)^1.4) ≈ 192s < 300m flat cost (300/1.35)*(1+...) ≈ 245s => power takes direct (isSameRoute: true)
    // For manual (8.33% limit): 7% direct has cost (100/0.45)*(1 + 2.2*(0.7)^1.4) ≈ 519s > 300m detour @ 2% cost (300/1.0)*(1 + 2.2*(0.2)^1.4) ≈ 369s!
    //   So under manual, routes DIFFER (detour vs 7% direct), and 7% has maxG=15% > 8.33% while |gradePct|=7 <= 8.33 => MUST NOT emit OVER_GRADE_LIMIT!
    // For mobility_aid (6.0% limit): 7% exceeds 6.0%, so it detours and MUST emit OVER_GRADE_LIMIT with peakGradePct: 7!
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 107 },
        mid: { lat: 43.6515, lng: -79.3935, z: 103.5 },
      },
      edges: [
        makeEdge({
          id: "e_7pct_peak15",
          u: "n1",
          v: "n2",
          len: 100,
          name: "",
          gFwd: 7,
          maxG: 15,
          climbFwd: 7,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_gentle_1",
          u: "n1",
          v: "mid",
          len: 150,
          name: "Gentle Way",
          gFwd: 2,
          maxG: 2,
          climbFwd: 3.5,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_gentle_2",
          u: "mid",
          v: "n2",
          len: 150,
          name: "Gentle Way",
          gFwd: 2,
          maxG: 2,
          climbFwd: 3.5,
          pts: [
            [43.6515, -79.3935],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const origin = { lat: 43.651, lng: -79.395 };
    const destination = { lat: 43.652, lng: -79.395 };

    const powerRes = await routeWalkWithComparison(source, {
      origin,
      destination,
      preset: "power",
    });
    expect(powerRes.comparison).toMatchObject({
      status: "comparable",
      isSameRoute: true,
      avoidedReasons: [],
      shortestHighlights: [],
    });

    const manualRes = await routeWalkWithComparison(source, {
      origin,
      destination,
      preset: "manual",
    });
    expect(manualRes.comparison).not.toBeNull();
    if (manualRes.comparison) {
      expect(manualRes.comparison.isSameRoute).toBe(false);
      // Peak Grade 15% > 8.33% must NOT trigger OVER_GRADE_LIMIT when average Grade is 7% <= 8.33%
      expect(manualRes.comparison.avoidedReasons).toEqual([]);
      expect(manualRes.comparison.shortestHighlights).toEqual([]);
    }

    const mobilityAidRes = await routeWalkWithComparison(source, {
      origin,
      destination,
      preset: "mobility_aid",
    });
    expect(mobilityAidRes.comparison).not.toBeNull();
    if (mobilityAidRes.comparison) {
      expect(mobilityAidRes.comparison.isSameRoute).toBe(false);
      expect(mobilityAidRes.comparison.avoidedReasons).toHaveLength(1);
      expect(mobilityAidRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        segmentCount: 1,
        peakGradePct: 7,
        affectedDistanceM: 100,
        streetNames: ["unnamed segment"],
      });
      expect(mobilityAidRes.comparison.shortestHighlights).toHaveLength(1);
      expect(mobilityAidRes.comparison.shortestHighlights[0]).toMatchObject({
        edgeId: "e_7pct_peak15",
        gradePct: 7,
        issueCodes: ["OVER_GRADE_LIMIT"],
      });
    }

    // Reverse direction (downhill -7% under mobility_aid) preserves signed gradePct on highlight and absolute peakGradePct on reason
    const downhillAidRes = await routeWalkWithComparison(source, {
      origin: destination,
      destination: origin,
      preset: "mobility_aid",
    });
    expect(downhillAidRes.comparison).not.toBeNull();
    if (downhillAidRes.comparison) {
      expect(downhillAidRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        peakGradePct: 7,
      });
      expect(downhillAidRes.comparison.shortestHighlights[0]).toMatchObject({
        edgeId: "e_7pct_peak15",
        gradePct: -7,
        issueCodes: ["OVER_GRADE_LIMIT"],
      });
    }
  });
});
