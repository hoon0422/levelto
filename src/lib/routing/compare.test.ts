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

  it("returns null comparison for OUT_OF_COVERAGE, DISCONNECTED, and UNROUTABLE_UNDER_PRESET without OK shortest", async () => {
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

    const unroutableStub: WalkRouteResult = {
      status: "UNROUTABLE_UNDER_PRESET",
      reason: "SLOPE_LIMIT_EXCEEDED",
      diagnostic: {
        minRequiredGradePct: 12,
        blockingWarnings: ["Grade 12.0% on Test St exceeds grade limit (10%)"],
      },
    };
    expect(compareWalkRoutes(unroutableStub, { status: "DISCONNECTED" }, "manual")).toBeNull();
    expect(
      compareWalkRoutes(
        unroutableStub,
        { status: "OUT_OF_COVERAGE", nearestNodeDistM: 250 },
        "manual",
      ),
    ).toBeNull();
  });

  it("returns unroutable_reference comparison when recommended is UNROUTABLE_UNDER_PRESET and shortest is OK", async () => {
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
          name: "Cliff St",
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
    expect(unroutable.comparison).not.toBeNull();
    if (unroutable.comparison && unroutable.comparison.status === "unroutable_reference") {
      expect(unroutable.comparison.presetGradeLimitPct).toBe(10);
      expect(unroutable.comparison.minRequiredGradePct).toBe(12);
      expect(unroutable.comparison.blockingWarnings).toEqual([
        "Grade 12.0% on Cliff St exceeds grade limit (10%)",
      ]);
      expect(unroutable.comparison.headline).toMatch(/No Recommended Route/i);
      expect(unroutable.comparison.headline).toMatch(/10%/);
      expect(unroutable.comparison.headline).toMatch(/12(\.0)?%/);
      expect(unroutable.comparison.headline).toMatch(/reference only/i);
      expect(unroutable.comparison.shortestIssues).toHaveLength(1);
      expect(unroutable.comparison.shortestIssues[0]).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        segmentCount: 1,
        maxAbsGradePct: 12,
        affectedDistanceM: 100,
        streetNames: ["Cliff St"],
      });
      expect(unroutable.comparison.shortestIssues[0].location.lat).toBeCloseTo(43.6515, 5);
      expect(unroutable.comparison.shortestIssues[0].location.lng).toBeCloseTo(-79.395, 5);
      expect(unroutable.comparison.shortestIssues[0].summary).toMatch(/Cliff St/);
      expect(unroutable.comparison.shortestHighlights).toEqual([
        {
          edgeId: "e_only_steep",
          streetName: "Cliff St",
          points: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
          midpoint: { lat: 43.6515, lng: -79.395 },
          gradePct: 12,
          lengthM: 100,
          issueCodes: ["OVER_GRADE_LIMIT"],
        },
      ]);
    } else {
      expect.unreachable("Expected unroutable_reference comparison");
    }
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
    // n1 (z=100) -> ridge (z=110) -> n2 (z=105): 200 m shortest, +10% (0.3 m/s => 333.333s) then -5% (1.05 m/s => 95.238s)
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

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.deltas.distanceM).toBeCloseTo(50, 5);
      expect(res.comparison.deltas.durationSec).toBeCloseTo(250 - (100 / 0.3 + 100 / 1.05), 3);
      expect(res.comparison.deltas.durationSec).toBeLessThan(0);
      expect(res.comparison.deltas.maxAbsGradePct).toBeCloseTo(-8, 5);
      expect(res.comparison.deltas.totalClimbM).toBeCloseTo(-5, 5);
      expect(res.comparison.deltas.totalDescentM).toBeCloseTo(-5, 5);
      expect(res.comparison.headline).toMatch(/faster/i);
    }
  });

  it("reports OVER_GRADE_LIMIT reason and diverged shortestHighlights with steepest location and deduplicated street names", async () => {
    // Shared approach n0 -> n1 (flat, 0%), then Shortest takes n1 -> s1 (11% on "Steep St") -> s2 (13% on "Hill Ave") -> s3 (11.5% on "steep st ") -> n2 (12% unnamed "")
    // Recommended detours n1 -> f1 -> n2 at 2% grade.
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 100 },
        n1: { lat: 43.6505, lng: -79.395, z: 100 },
        s1: { lat: 43.6508, lng: -79.395, z: 105.5 },
        s2: { lat: 43.6512, lng: -79.395, z: 113.3 },
        s3: { lat: 43.6516, lng: -79.395, z: 119.05 },
        n2: { lat: 43.652, lng: -79.395, z: 125.05 },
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
          gFwd: 11,
          maxG: 11,
          climbFwd: 5.5,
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
          gFwd: 13,
          maxG: 13,
          climbFwd: 7.8,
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
          gFwd: 11.5,
          maxG: 11.5,
          climbFwd: 5.75,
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
          gFwd: 12,
          maxG: 12,
          climbFwd: 6,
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

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.avoidedReasons).toHaveLength(1);
      const reason = res.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        segmentCount: 4,
        maxAbsGradePct: 13,
        affectedDistanceM: 210,
        streetNames: ["Steep St", "Hill Ave"],
      });
      // Midpoint of steepest segment e_steep_2 ([43.6508, -79.395] -> [43.6512, -79.395])
      expect(reason.location.lat).toBeCloseTo(43.651, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/10%|Grade Limit/i);
      expect(reason.summary).toMatch(/13(\.0)?%/);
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
        gradePct: 13,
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

  it("evaluates OVER_GRADE_LIMIT against the unified 10% default Grade Limit or lowered gradeLimitPct and ignores Peak Grade (ADR-0001)", async () => {
    // Direct path n1 -> n2: 100 m @ 7% uphill, maxG = 15%
    // Detour n1 -> mid -> n2: 300 m @ 2% uphill, maxG = 15%
    // For power (default 10% limit): 7% direct has cost (100/0.9)*(1 + 1.2*(0.7)^1.4) ≈ 192s < 300m flat cost (300/1.35)*(1+...) ≈ 250s => power takes direct (isSameRoute: true)
    // For manual (default 10% limit): 7% direct has cost (100/0.45)*(1 + 2.2*(0.7)^1.4) ≈ 519s > 300m detour @ 2% cost (300/1.0)*(1 + 2.2*(0.2)^1.4) ≈ 369s!
    //   So under manual, routes DIFFER (detour vs 7% direct), and 7% has maxG=15% > 10% while |gradePct|=7 <= 10% => MUST NOT emit OVER_GRADE_LIMIT!
    // For mobility_aid with lowered gradeLimitPct: 6.0%: 7% exceeds 6.0%, so it detours and MUST emit OVER_GRADE_LIMIT with maxAbsGradePct: 7!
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
    expect(manualRes.comparison?.status).toBe("comparable");
    if (manualRes.comparison?.status === "comparable") {
      expect(manualRes.comparison.isSameRoute).toBe(false);
      // Peak Grade 15% > 10% must NOT trigger OVER_GRADE_LIMIT when average Grade is 7% <= 10%
      expect(manualRes.comparison.avoidedReasons.map((r) => r.code)).toEqual(["GENTLER_SLOPE"]);
      expect(manualRes.comparison.shortestHighlights).toEqual([]);
    }

    const mobilityAidRes = await routeWalkWithComparison(source, {
      origin,
      destination,
      preset: "mobility_aid",
      gradeLimitPct: 6,
    });
    expect(mobilityAidRes.comparison?.status).toBe("comparable");
    if (mobilityAidRes.comparison?.status === "comparable") {
      expect(mobilityAidRes.comparison.isSameRoute).toBe(false);
      expect(mobilityAidRes.comparison.avoidedReasons).toHaveLength(1);
      expect(mobilityAidRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        segmentCount: 1,
        maxAbsGradePct: 7,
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

    // Reverse direction (downhill -7% under lowered 6% grade limit) preserves signed gradePct on highlight and absolute maxAbsGradePct on reason
    const downhillAidRes = await routeWalkWithComparison(source, {
      origin: destination,
      destination: origin,
      preset: "mobility_aid",
      gradeLimitPct: 6,
    });
    expect(downhillAidRes.comparison?.status).toBe("comparable");
    if (downhillAidRes.comparison?.status === "comparable") {
      expect(downhillAidRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        maxAbsGradePct: 7,
      });
      expect(downhillAidRes.comparison.shortestHighlights[0]).toMatchObject({
        edgeId: "e_7pct_peak15",
        gradePct: -7,
        issueCodes: ["OVER_GRADE_LIMIT", "STEEP_DOWNHILL"],
      });
    }
  });

  it("reports STAIR_SUSPECTED with suspected/unverified phrasing and highlights when Recommended avoids suspected Stairs", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        m1: { lat: 43.6514, lng: -79.395, z: 100 },
        n2: { lat: 43.6518, lng: -79.395, z: 100 },
        d1: { lat: 43.6514, lng: -79.3935, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_stairs_1",
          u: "n1",
          v: "m1",
          len: 50,
          name: "King Stairs",
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.6514, -79.395],
          ],
        }),
        makeEdge({
          id: "e_stairs_2",
          u: "m1",
          v: "n2",
          len: 50,
          name: "Queen Steps",
          stairs: true,
          pts: [
            [43.6514, -79.395],
            [43.6518, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour_1",
          u: "n1",
          v: "d1",
          len: 125,
          name: "Accessible Loop",
          pts: [
            [43.651, -79.395],
            [43.6514, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_detour_2",
          u: "d1",
          v: "n2",
          len: 125,
          name: "Accessible Loop",
          pts: [
            [43.6514, -79.3935],
            [43.6518, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalkWithComparison(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6518, lng: -79.395 },
      preset: "manual",
    });

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.avoidedReasons).toHaveLength(1);
      const reason = res.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "STAIR_SUSPECTED",
        severity: "critical",
        segmentCount: 2,
        streetNames: ["King Stairs", "Queen Steps"],
      });
      expect(reason.location.lat).toBeCloseTo(43.6512, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/suspected/i);
      expect(reason.summary).toMatch(/unverified/i);
      expect(reason.summary).toMatch(/Stairs/);
      expect(reason.summary).toMatch(/King Stairs/);
      expect(reason.summary).toMatch(/Queen Steps/);
      expect(res.comparison.headline).toMatch(/suspected Stairs/i);

      expect(res.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_stairs_1",
        "e_stairs_2",
      ]);
      expect(res.comparison.shortestHighlights[0]).toMatchObject({
        edgeId: "e_stairs_1",
        issueCodes: ["STAIR_SUSPECTED"],
      });
      expect(res.comparison.shortestHighlights[0].midpoint.lat).toBeCloseTo(43.6512, 5);
      expect(res.comparison.shortestHighlights[0].midpoint.lng).toBeCloseTo(-79.395, 5);
    }
  });

  it("does NOT attribute STAIR_SUSPECTED when both routes cross the same unavoidable Stairs or equal counts", async () => {
    // Sub-case A: Shared unavoidable stairs n0 -> n1, then Shortest takes 11% hill while Recommended detours
    const sharedTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 100 },
        n1: { lat: 43.6505, lng: -79.395, z: 100 },
        n2: { lat: 43.6512, lng: -79.395, z: 108.8 },
        d1: { lat: 43.65085, lng: -79.3935, z: 104.4 },
      },
      edges: [
        makeEdge({
          id: "e_shared_stairs",
          u: "n0",
          v: "n1",
          len: 55,
          name: "Shared Stairs Ave",
          stairs: true,
          pts: [
            [43.65, -79.395],
            [43.6505, -79.395],
          ],
        }),
        makeEdge({
          id: "e_steep",
          u: "n1",
          v: "n2",
          len: 80,
          name: "Steep Hill St",
          gFwd: 11,
          maxG: 11,
          climbFwd: 8.8,
          pts: [
            [43.6505, -79.395],
            [43.6512, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour_1",
          u: "n1",
          v: "d1",
          len: 200,
          name: "Gentle Way",
          gFwd: 2,
          maxG: 2,
          climbFwd: 4,
          pts: [
            [43.6505, -79.395],
            [43.65085, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_detour_2",
          u: "d1",
          v: "n2",
          len: 200,
          name: "Gentle Way",
          gFwd: 2,
          maxG: 2,
          climbFwd: 4,
          pts: [
            [43.65085, -79.3935],
            [43.6512, -79.395],
          ],
        }),
      ],
    };

    const sharedRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: sharedTile }).source,
      {
        origin: { lat: 43.65, lng: -79.395 },
        destination: { lat: 43.6512, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(sharedRes.comparison?.status).toBe("comparable");
    if (sharedRes.comparison?.status === "comparable") {
      expect(sharedRes.comparison.isSameRoute).toBe(false);
      expect(sharedRes.comparison.avoidedReasons.map((r) => r.code)).toEqual(["OVER_GRADE_LIMIT"]);
      expect(sharedRes.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual(["e_steep"]);
    }

    // Sub-case B: Equal stairs count on diverged routes (both routes cross 1 stairs segment)
    const equalCountTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 111 },
        d1: { lat: 43.6515, lng: -79.3935, z: 105.5 },
      },
      edges: [
        makeEdge({
          id: "e_short_stairs_steep",
          u: "n1",
          v: "n2",
          len: 100,
          name: "Steep Stairs",
          gFwd: 11,
          maxG: 11,
          climbFwd: 11,
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_rec_stairs_flat",
          u: "n1",
          v: "d1",
          len: 125,
          name: "Flat Stairs",
          gFwd: 4,
          maxG: 4,
          climbFwd: 5,
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_rec_ramp",
          u: "d1",
          v: "n2",
          len: 125,
          name: "Flat Ramp",
          gFwd: 4,
          maxG: 4,
          climbFwd: 5,
          pts: [
            [43.6515, -79.3935],
            [43.652, -79.395],
          ],
        }),
      ],
    };

    const equalRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: equalCountTile }).source,
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.652, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(equalRes.comparison?.status).toBe("comparable");
    if (equalRes.comparison?.status === "comparable") {
      expect(equalRes.comparison.isSameRoute).toBe(false);
      expect(equalRes.comparison.avoidedReasons.map((r) => r.code)).toEqual(["OVER_GRADE_LIMIT"]);
      expect(equalRes.comparison.shortestHighlights.map((h) => [h.edgeId, h.issueCodes])).toEqual([
        ["e_short_stairs_steep", ["OVER_GRADE_LIMIT"]],
      ]);
    }
  });

  it("reports STEEP_DOWNHILL at warn and critical severities with sharpest downhill Grade and location", async () => {
    // 1) warn (-6.0% under manual, where -5% is warn and 0.8*8.33=6.664% is critical)
    const warnTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.652, lng: -79.395, z: 106 },
        n2: { lat: 43.651, lng: -79.395, z: 100 },
        d1: { lat: 43.6515, lng: -79.3935, z: 103 },
      },
      edges: [
        makeEdge({
          id: "e_down_warn",
          u: "n1",
          v: "n2",
          len: 100,
          name: "Braking Hill",
          gFwd: -6,
          maxG: 6,
          climbRev: 6,
          pts: [
            [43.652, -79.395],
            [43.651, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour_1",
          u: "n1",
          v: "d1",
          len: 100,
          name: "Switchback Ave",
          gFwd: -3,
          maxG: 3,
          climbRev: 3,
          pts: [
            [43.652, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_detour_2",
          u: "d1",
          v: "n2",
          len: 100,
          name: "Switchback Ave",
          gFwd: -3,
          maxG: 3,
          climbRev: 3,
          pts: [
            [43.6515, -79.3935],
            [43.651, -79.395],
          ],
        }),
      ],
    };

    const warnRes = await routeWalkWithComparison(createFixtureSource({ r0_c0: warnTile }).source, {
      origin: { lat: 43.652, lng: -79.395 },
      destination: { lat: 43.651, lng: -79.395 },
      preset: "manual",
    });

    expect(warnRes.comparison?.status).toBe("comparable");
    if (warnRes.comparison?.status === "comparable") {
      expect(warnRes.comparison.isSameRoute).toBe(false);
      expect(warnRes.comparison.avoidedReasons.map((r) => r.code)).toEqual([
        "STEEP_DOWNHILL",
        "GENTLER_SLOPE",
      ]);
      const reason = warnRes.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "STEEP_DOWNHILL",
        severity: "warn",
        segmentCount: 1,
        maxAbsGradePct: 6,
        streetNames: ["Braking Hill"],
      });
      expect(reason.location.lat).toBeCloseTo(43.6515, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/downhill/i);
      expect(reason.summary).toMatch(/6(\.0)?%/);
      expect(warnRes.comparison.headline).toMatch(/downhill/i);
      expect(warnRes.comparison.shortestHighlights).toHaveLength(1);
      expect(warnRes.comparison.shortestHighlights[0]).toMatchObject({
        edgeId: "e_down_warn",
        gradePct: -6,
        issueCodes: ["STEEP_DOWNHILL"],
      });
    }

    // 2) critical (-8.5% under manual default 10%, > 0.8*10=8.0% while <= 10% Grade Limit)
    const critTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.652, lng: -79.395, z: 108.5 },
        n2: { lat: 43.651, lng: -79.395, z: 100 },
        d1: { lat: 43.6515, lng: -79.3935, z: 104.25 },
      },
      edges: [
        makeEdge({
          id: "e_down_crit",
          u: "n1",
          v: "n2",
          len: 100,
          name: "Plunge Rd",
          gFwd: -8.5,
          maxG: 8.5,
          climbRev: 8.5,
          pts: [
            [43.652, -79.395],
            [43.651, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour_1",
          u: "n1",
          v: "d1",
          len: 125,
          name: "Easy Ramp",
          gFwd: -3,
          maxG: 3,
          climbRev: 3.75,
          pts: [
            [43.652, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_detour_2",
          u: "d1",
          v: "n2",
          len: 125,
          name: "Easy Ramp",
          gFwd: -3,
          maxG: 3,
          climbRev: 3.75,
          pts: [
            [43.6515, -79.3935],
            [43.651, -79.395],
          ],
        }),
      ],
    };

    const critRes = await routeWalkWithComparison(createFixtureSource({ r0_c0: critTile }).source, {
      origin: { lat: 43.652, lng: -79.395 },
      destination: { lat: 43.651, lng: -79.395 },
      preset: "manual",
    });

    expect(critRes.comparison?.status).toBe("comparable");
    if (critRes.comparison?.status === "comparable") {
      expect(critRes.comparison.avoidedReasons.map((r) => r.code)).toEqual([
        "STEEP_DOWNHILL",
        "GENTLER_SLOPE",
      ]);
      expect(critRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "STEEP_DOWNHILL",
        severity: "critical",
        segmentCount: 1,
        maxAbsGradePct: 8.5,
        streetNames: ["Plunge Rd"],
      });
    }

    // 3) lowered 6.0% gradeLimitPct critical threshold is 0.8 * 6.0 = 4.8%, so -4.9% is critical
    const aidCritTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.652, lng: -79.395, z: 105.44 },
        n2: { lat: 43.651, lng: -79.395, z: 100 },
        d1: { lat: 43.6515, lng: -79.3949, z: 102.72 },
      },
      edges: [
        makeEdge({
          id: "e_aid_crit_down",
          u: "n1",
          v: "n2",
          len: 111,
          name: "Aid Drop St",
          gFwd: -4.9,
          maxG: 4.9,
          climbRev: 5.44,
          pts: [
            [43.652, -79.395],
            [43.651, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour_1",
          u: "n1",
          v: "d1",
          len: 60,
          name: "Smooth Ramp",
          gFwd: -2,
          maxG: 2,
          climbRev: 2.72,
          pts: [
            [43.652, -79.395],
            [43.6515, -79.3949],
          ],
        }),
        makeEdge({
          id: "e_detour_2",
          u: "d1",
          v: "n2",
          len: 60,
          name: "Smooth Ramp",
          gFwd: -2,
          maxG: 2,
          climbRev: 2.72,
          pts: [
            [43.6515, -79.3949],
            [43.651, -79.395],
          ],
        }),
      ],
    };

    const aidCritRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: aidCritTile }).source,
      {
        origin: { lat: 43.652, lng: -79.395 },
        destination: { lat: 43.651, lng: -79.395 },
        preset: "mobility_aid",
        gradeLimitPct: 6,
      },
    );

    expect(aidCritRes.comparison?.status).toBe("comparable");
    if (aidCritRes.comparison?.status === "comparable") {
      expect(aidCritRes.comparison.avoidedReasons.map((r) => r.code)).toEqual([
        "STEEP_DOWNHILL",
        "GENTLER_SLOPE",
      ]);
      expect(aidCritRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "STEEP_DOWNHILL",
        severity: "critical",
        segmentCount: 1,
        maxAbsGradePct: 4.9,
        streetNames: ["Aid Drop St"],
      });
    }
  });

  it("excludes critical downhill segments and grades when STEEP_DOWNHILL downgrades to warn due to equal critical exposure", async () => {
    // Shortest: n1 -> s1 (50m @ -8.5% critical) -> n2 (50m @ -6.0% warn) = 100m
    // Recommended: n1 -> d1 (60m @ -8.5% critical) -> n2 (60m @ -2.0%) = 120m
    const downgradeTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.652, lng: -79.395, z: 107.25 },
        s1: { lat: 43.6515, lng: -79.395, z: 103 },
        n2: { lat: 43.651, lng: -79.395, z: 100 },
        d1: { lat: 43.6514, lng: -79.3944, z: 102.15 },
      },
      edges: [
        makeEdge({
          id: "e_short_crit",
          u: "n1",
          v: "s1",
          len: 50,
          name: "Crit Dip Rd",
          gFwd: -8.5,
          maxG: 8.5,
          climbRev: 4.25,
          pts: [
            [43.652, -79.395],
            [43.6515, -79.395],
          ],
        }),
        makeEdge({
          id: "e_short_warn",
          u: "s1",
          v: "n2",
          len: 50,
          name: "Warn Hill Rd",
          gFwd: -6,
          maxG: 6,
          climbRev: 3,
          pts: [
            [43.6515, -79.395],
            [43.651, -79.395],
          ],
        }),
        makeEdge({
          id: "e_rec_crit",
          u: "n1",
          v: "d1",
          len: 60,
          name: "Rec Dip Rd",
          gFwd: -8.5,
          maxG: 8.5,
          climbRev: 5.1,
          pts: [
            [43.652, -79.395],
            [43.6514, -79.3944],
          ],
        }),
        makeEdge({
          id: "e_rec_flat",
          u: "d1",
          v: "n2",
          len: 60,
          name: "Easy Ramp",
          gFwd: -2,
          maxG: 2,
          climbRev: 1.2,
          pts: [
            [43.6514, -79.3944],
            [43.651, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: downgradeTile }).source,
      {
        origin: { lat: 43.652, lng: -79.395 },
        destination: { lat: 43.651, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      const downReason = res.comparison.avoidedReasons.find((r) => r.code === "STEEP_DOWNHILL");
      expect(downReason).toMatchObject({
        code: "STEEP_DOWNHILL",
        severity: "warn",
        segmentCount: 1,
        maxAbsGradePct: 6,
        streetNames: ["Warn Hill Rd"],
      });
      expect(downReason?.location.lat).toBeCloseTo(43.65125, 5);
      expect(res.comparison.shortestHighlights.map((h) => [h.edgeId, h.issueCodes])).toEqual([
        ["e_short_warn", ["STEEP_DOWNHILL"]],
      ]);
    }
  });

  it("reports NO_SIDEWALK with segment count and meters while excluding laneways and exposing flags.laneway", async () => {
    // 1) Non-laneway sidewalk="none" segments avoided by Recommended
    const noSwTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        m1: { lat: 43.6515, lng: -79.395, z: 100 },
        n2: { lat: 43.6524, lng: -79.395, z: 100 },
        d1: { lat: 43.6517, lng: -79.3945, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_nosw_1",
          u: "n1",
          v: "m1",
          len: 60,
          name: "Industrial Rd",
          sw: "none",
          laneway: false,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.395],
          ],
        }),
        makeEdge({
          id: "e_nosw_2",
          u: "m1",
          v: "n2",
          len: 110,
          name: "Factory Way",
          sw: "none",
          laneway: false,
          pts: [
            [43.6515, -79.395],
            [43.6524, -79.395],
          ],
        }),
        makeEdge({
          id: "e_sw_detour_1",
          u: "n1",
          v: "d1",
          len: 100,
          name: "Sidewalk Blvd",
          sw: "both",
          pts: [
            [43.651, -79.395],
            [43.6517, -79.3945],
          ],
        }),
        makeEdge({
          id: "e_sw_detour_2",
          u: "d1",
          v: "n2",
          len: 100,
          name: "Sidewalk Blvd",
          sw: "both",
          pts: [
            [43.6517, -79.3945],
            [43.6524, -79.395],
          ],
        }),
      ],
    };

    const noSwRes = await routeWalkWithComparison(createFixtureSource({ r0_c0: noSwTile }).source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6524, lng: -79.395 },
      preset: "manual",
    });

    expect(noSwRes.shortest.status).toBe("OK");
    if (noSwRes.shortest.status === "OK") {
      expect(noSwRes.shortest.segments[0].flags.laneway).toBe(false);
    }
    expect(noSwRes.comparison?.status).toBe("comparable");
    if (noSwRes.comparison?.status === "comparable") {
      expect(noSwRes.comparison.isSameRoute).toBe(false);
      expect(noSwRes.comparison.avoidedReasons).toHaveLength(1);
      const reason = noSwRes.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "NO_SIDEWALK",
        severity: "warn",
        segmentCount: 2,
        affectedDistanceM: 170,
        streetNames: ["Industrial Rd", "Factory Way"],
      });
      // Longest segment is e_nosw_2 ([43.6515, -79.395] -> [43.6524, -79.395])
      expect(reason.location.lat).toBeCloseTo(43.65195, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/sidewalk/i);
      expect(reason.summary).toMatch(/170\s*m/);
      expect(noSwRes.comparison.headline).toMatch(/sidewalk/i);
      expect(noSwRes.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_nosw_1",
        "e_nosw_2",
      ]);
      expect(noSwRes.comparison.shortestHighlights[1]).toMatchObject({
        edgeId: "e_nosw_2",
        issueCodes: ["NO_SIDEWALK"],
      });
    }

    // 2) Laneway with sidewalk="none" must NOT trigger NO_SIDEWALK
    const lanewayTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 100 },
        d1: { lat: 43.6515, lng: -79.3949, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_laneway",
          u: "n1",
          v: "n2",
          len: 111,
          name: "Service Lane",
          sw: "none",
          laneway: true,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour_1",
          u: "n1",
          v: "d1",
          len: 60,
          name: "Main St",
          sw: "both",
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3949],
          ],
        }),
        makeEdge({
          id: "e_detour_2",
          u: "d1",
          v: "n2",
          len: 60,
          name: "Main St",
          sw: "both",
          pts: [
            [43.6515, -79.3949],
            [43.652, -79.395],
          ],
        }),
      ],
    };

    const lanewayRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: lanewayTile }).source,
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.652, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(lanewayRes.shortest.status).toBe("OK");
    if (lanewayRes.shortest.status === "OK") {
      expect(lanewayRes.shortest.segments[0].flags.laneway).toBe(true);
    }
    expect(lanewayRes.comparison?.status).toBe("comparable");
    if (lanewayRes.comparison?.status === "comparable") {
      expect(lanewayRes.comparison.isSameRoute).toBe(false);
      expect(lanewayRes.comparison.avoidedReasons.some((r) => r.code === "NO_SIDEWALK")).toBe(
        false,
      );
      expect(
        lanewayRes.comparison.shortestHighlights.some((h) => h.issueCodes.includes("NO_SIDEWALK")),
      ).toBe(false);
    }
  });

  it("does NOT attribute NO_SIDEWALK or UNPAVED_TRAIL when Shortest has more split segments but less exposed distance than Recommended", async () => {
    const splitTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        s1: { lat: 43.6512, lng: -79.395, z: 100 },
        n2: { lat: 43.6514, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_short_split_1",
          u: "n1",
          v: "s1",
          len: 20,
          name: "Split Trail",
          sw: "none",
          trail: true,
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.6512, -79.395],
          ],
        }),
        makeEdge({
          id: "e_short_split_2",
          u: "s1",
          v: "n2",
          len: 20,
          name: "Split Trail",
          sw: "none",
          trail: true,
          pts: [
            [43.6512, -79.395],
            [43.6514, -79.395],
          ],
        }),
        makeEdge({
          id: "e_rec_long_exposed",
          u: "n1",
          v: "n2",
          len: 200,
          name: "Long Exposed Path",
          sw: "none",
          trail: true,
          pts: [
            [43.651, -79.395],
            [43.6512, -79.3935],
            [43.6514, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(createFixtureSource({ r0_c0: splitTile }).source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6514, lng: -79.395 },
      preset: "manual",
    });

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.avoidedReasons.map((r) => r.code)).toEqual(["STAIR_SUSPECTED"]);
      expect(res.comparison.shortestHighlights.map((h) => [h.edgeId, h.issueCodes])).toEqual([
        ["e_short_split_1", ["STAIR_SUSPECTED"]],
      ]);
    }
  });

  it("orders multi-hazard avoidedReasons by severity and domain priority and populates multi-issue shortestHighlights", async () => {
    // Shared approach n0 -> n1, then Shortest takes:
    //  - n1 -> m1: -11% downhill, no sidewalk (non-laneway), suspected stairs (carries ALL 4 issues)
    //  - m1 -> n2: flat, no sidewalk (non-laneway) (carries NO_SIDEWALK)
    // Recommended detours n1 -> d1 -> n2 at -2% with sidewalk="both".
    const multiTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.653, lng: -79.395, z: 112.21 },
        n1: { lat: 43.652, lng: -79.395, z: 112.21 },
        m1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.65, lng: -79.395, z: 100 },
        d1: { lat: 43.651, lng: -79.3935, z: 105 },
      },
      edges: [
        makeEdge({
          id: "e_shared_top",
          u: "n0",
          v: "n1",
          len: 111,
          name: "Shared Top St",
          sw: "both",
          pts: [
            [43.653, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_all_hazards",
          u: "n1",
          v: "m1",
          len: 111,
          name: "Hazard Hill",
          gFwd: -11,
          maxG: 11,
          climbRev: 12.21,
          sw: "none",
          laneway: false,
          stairs: true,
          pts: [
            [43.652, -79.395],
            [43.651, -79.395],
          ],
        }),
        makeEdge({
          id: "e_tail_nosw",
          u: "m1",
          v: "n2",
          len: 111,
          name: "Tail Lane",
          gFwd: 0,
          sw: "none",
          laneway: false,
          pts: [
            [43.651, -79.395],
            [43.65, -79.395],
          ],
        }),
        makeEdge({
          id: "e_safe_1",
          u: "n1",
          v: "d1",
          len: 250,
          name: "Safe Bypass",
          gFwd: -2,
          maxG: 2,
          climbRev: 5,
          sw: "both",
          pts: [
            [43.652, -79.395],
            [43.651, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_safe_2",
          u: "d1",
          v: "n2",
          len: 250,
          name: "Safe Bypass",
          gFwd: -2,
          maxG: 2,
          climbRev: 5,
          sw: "both",
          pts: [
            [43.651, -79.3935],
            [43.65, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(createFixtureSource({ r0_c0: multiTile }).source, {
      origin: { lat: 43.653, lng: -79.395 },
      destination: { lat: 43.65, lng: -79.395 },
      preset: "manual",
    });

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.avoidedReasons.map((r) => [r.code, r.severity])).toEqual([
        ["OVER_GRADE_LIMIT", "critical"],
        ["STAIR_SUSPECTED", "critical"],
        ["STEEP_DOWNHILL", "critical"],
        ["NO_SIDEWALK", "warn"],
      ]);
      expect(res.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_all_hazards",
        "e_tail_nosw",
      ]);
      expect(res.comparison.shortestHighlights[0].issueCodes).toEqual([
        "OVER_GRADE_LIMIT",
        "STAIR_SUSPECTED",
        "STEEP_DOWNHILL",
        "NO_SIDEWALK",
      ]);
      expect(res.comparison.shortestHighlights[1].issueCodes).toEqual(["NO_SIDEWALK"]);
    }
  });

  it("compareWalkRoutes treats omitted flags.laneway as false and withholds equal-severity downhill/sidewalk reasons", () => {
    const baseSummary = {
      distanceM: 100,
      durationSec: 100,
      maxAbsGradePct: 6,
      totalClimbM: 0,
      totalDescentM: 6,
      snapOriginM: 0,
      snapDestM: 0,
      apsCrossingCount: 0,
    };
    const rec: WalkRouteResult = {
      status: "OK",
      summary: baseSummary,
      segments: [
        {
          edgeId: "rec_1",
          streetName: "Rec St",
          points: [
            [43.652, -79.395],
            [43.651, -79.395],
          ],
          lengthM: 100,
          gradePct: -6,
          maxGradePct: 6,
          slopeTier: "steep",
          sidewalk: "none",
          flags: {
            stairsSuspected: false,
            apsSignal: false,
            unpavedPossible: false,
          },
        },
      ],
      elevationProfile: [],
      steps: [],
      warnings: [],
    };
    const shortestEqual: WalkRouteResult = {
      status: "OK",
      summary: baseSummary,
      segments: [
        {
          edgeId: "short_1",
          streetName: "Short St",
          points: [
            [43.652, -79.394],
            [43.651, -79.394],
          ],
          lengthM: 100,
          gradePct: -6,
          maxGradePct: 6,
          slopeTier: "steep",
          sidewalk: "none",
          flags: {
            stairsSuspected: false,
            apsSignal: false,
            unpavedPossible: false,
          },
        },
      ],
      elevationProfile: [],
      steps: [],
      warnings: [],
    };

    const equalComp = compareWalkRoutes(rec, shortestEqual, "manual");
    expect(equalComp?.status).toBe("comparable");
    if (equalComp?.status === "comparable") {
      expect(equalComp.isSameRoute).toBe(false);
      // Equal -6% downhill and equal 100m no-sidewalk -> neither STEEP_DOWNHILL nor NO_SIDEWALK attributed;
      // falls back honestly to SMOOTHER_ROUTE so avoidedReasons is never empty when routes differ
      expect(equalComp.avoidedReasons.map((r) => r.code)).toEqual(["SMOOTHER_ROUTE"]);
      expect(equalComp.shortestHighlights).toEqual([]);
    }

    // When rec has sidewalk="both", omitted flags.laneway on shortest still triggers NO_SIDEWALK
    const recWithSidewalk: WalkRouteResult = {
      ...rec,
      segments: [{ ...rec.segments[0], sidewalk: "both" }],
    };
    const swComp = compareWalkRoutes(recWithSidewalk, shortestEqual, "manual");
    expect(swComp?.status).toBe("comparable");
    if (swComp?.status === "comparable") {
      expect(swComp.avoidedReasons.map((r) => r.code)).toEqual(["NO_SIDEWALK"]);
    }
  });

  it("analyzes multi-hazard Shortest Route issues and highlights for UNROUTABLE_UNDER_PRESET across Mobility Presets", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 100 },
        n1: { lat: 43.6508, lng: -79.395, z: 108 },
        n2: { lat: 43.6516, lng: -79.395, z: 99.9 },
        n3: { lat: 43.652, lng: -79.395, z: 99.9 },
        n4: { lat: 43.6526, lng: -79.395, z: 96.05 },
      },
      edges: [
        makeEdge({
          id: "e_hill_up",
          u: "n0",
          v: "n1",
          len: 80,
          name: "Spadina Rise",
          gFwd: 10,
          maxG: 10,
          climbFwd: 8,
          stairs: true,
          sw: "none",
          laneway: false,
          pts: [
            [43.65, -79.395],
            [43.6508, -79.395],
          ],
        }),
        makeEdge({
          id: "e_down_steep",
          u: "n1",
          v: "n2",
          len: 90,
          name: "Bathurst Drop",
          gFwd: -9,
          maxG: 9,
          climbRev: 8.1,
          sw: "both",
          pts: [
            [43.6508, -79.395],
            [43.6516, -79.395],
          ],
        }),
        makeEdge({
          id: "e_lane_nosw",
          u: "n2",
          v: "n3",
          len: 50,
          name: "Service Alley",
          gFwd: 0,
          sw: "none",
          laneway: true,
          pts: [
            [43.6516, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_flat_nosw",
          u: "n3",
          v: "n4",
          len: 70,
          name: "Front Path",
          gFwd: -5.5,
          maxG: 5.5,
          climbRev: 3.85,
          sw: "none",
          laneway: false,
          pts: [
            [43.652, -79.395],
            [43.6526, -79.395],
          ],
        }),
      ],
    };

    const { source } = createFixtureSource({ r0_c0: tile });
    const origin = { lat: 43.65, lng: -79.395 };
    const destination = { lat: 43.6526, lng: -79.395 };

    // Under manual with lowered 8% Grade Limit: unroutable_reference with all 4 blocking issues
    const manualRes = await routeWalkWithComparison(source, {
      origin,
      destination,
      preset: "manual",
      gradeLimitPct: 8,
    });

    expect(manualRes.recommended.status).toBe("UNROUTABLE_UNDER_PRESET");
    expect(manualRes.shortest.status).toBe("OK");
    expect(manualRes.comparison?.status).toBe("unroutable_reference");
    if (manualRes.comparison?.status === "unroutable_reference") {
      expect(manualRes.comparison.presetGradeLimitPct).toBe(8);
      expect(manualRes.comparison.minRequiredGradePct).toBe(10);
      expect(manualRes.comparison.blockingWarnings).toHaveLength(2);
      expect(manualRes.comparison.headline).toMatch(/No Recommended Route/i);
      expect(manualRes.comparison.headline).toMatch(/manual/i);
      expect(manualRes.comparison.headline).toMatch(/8%/);
      expect(manualRes.comparison.headline).toMatch(/10(\.0)?%/);
      expect(manualRes.comparison.headline).toMatch(/reference only/i);

      expect(manualRes.comparison.shortestIssues.map((r) => [r.code, r.severity])).toEqual([
        ["OVER_GRADE_LIMIT", "critical"],
        ["STAIR_SUSPECTED", "critical"],
        ["STEEP_DOWNHILL", "critical"],
        ["NO_SIDEWALK", "warn"],
      ]);

      const [overGrade, stairs, downhill, noSw] = manualRes.comparison.shortestIssues;
      expect(overGrade).toMatchObject({
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        segmentCount: 2,
        maxAbsGradePct: 10,
        affectedDistanceM: 170,
        streetNames: ["Spadina Rise", "Bathurst Drop"],
      });
      expect(overGrade.location.lat).toBeCloseTo(43.6504, 5);

      expect(stairs).toMatchObject({
        code: "STAIR_SUSPECTED",
        severity: "critical",
        segmentCount: 1,
        streetNames: ["Spadina Rise"],
      });
      expect(stairs.summary).toMatch(/suspected/i);
      expect(stairs.summary).toMatch(/unverified/i);
      expect(stairs.summary).not.toMatch(/additional/i);

      expect(downhill).toMatchObject({
        code: "STEEP_DOWNHILL",
        severity: "critical",
        segmentCount: 2,
        maxAbsGradePct: 9,
        streetNames: ["Bathurst Drop", "Front Path"],
      });
      expect(downhill.location.lat).toBeCloseTo(43.6512, 5);

      expect(noSw).toMatchObject({
        code: "NO_SIDEWALK",
        severity: "warn",
        segmentCount: 2,
        affectedDistanceM: 150,
        streetNames: ["Spadina Rise", "Front Path"],
      });
      expect(noSw.location.lat).toBeCloseTo(43.6504, 5);

      expect(manualRes.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_hill_up",
        "e_down_steep",
        "e_flat_nosw",
      ]);
      expect(manualRes.comparison.shortestHighlights[0].issueCodes).toEqual([
        "OVER_GRADE_LIMIT",
        "STAIR_SUSPECTED",
        "NO_SIDEWALK",
      ]);
      expect(manualRes.comparison.shortestHighlights[1].issueCodes).toEqual([
        "OVER_GRADE_LIMIT",
        "STEEP_DOWNHILL",
      ]);
      expect(manualRes.comparison.shortestHighlights[2].issueCodes).toEqual([
        "STEEP_DOWNHILL",
        "NO_SIDEWALK",
      ]);
    }

    // Under power (default 10% Grade Limit): same corridor IS routable -> comparable
    const powerRes = await routeWalkWithComparison(source, {
      origin,
      destination,
      preset: "power",
    });
    expect(powerRes.recommended.status).toBe("OK");
    expect(powerRes.comparison?.status).toBe("comparable");
    if (powerRes.comparison?.status === "comparable") {
      expect(powerRes.comparison.isSameRoute).toBe(true);
    }
  });

  it("reports warn-level STEEP_DOWNHILL and unnamed segment handling in unroutable_reference under power preset", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 100 },
        n1: { lat: 43.6509, lng: -79.395, z: 114 },
        n2: { lat: 43.6518, lng: -79.395, z: 107 },
      },
      edges: [
        makeEdge({
          id: "e_up_14",
          u: "n0",
          v: "n1",
          len: 100,
          name: "",
          gFwd: 14,
          maxG: 14,
          climbFwd: 14,
          pts: [
            [43.65, -79.395],
            [43.6509, -79.395],
          ],
        }),
        makeEdge({
          id: "e_down_7",
          u: "n1",
          v: "n2",
          len: 100,
          name: "Valley Dip",
          gFwd: -7,
          maxG: 7,
          climbRev: 7,
          pts: [
            [43.6509, -79.395],
            [43.6518, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(createFixtureSource({ r0_c0: tile }).source, {
      origin: { lat: 43.65, lng: -79.395 },
      destination: { lat: 43.6518, lng: -79.395 },
      preset: "power",
    });

    expect(res.recommended.status).toBe("UNROUTABLE_UNDER_PRESET");
    expect(res.shortest.status).toBe("OK");
    expect(res.comparison?.status).toBe("unroutable_reference");
    if (res.comparison?.status === "unroutable_reference") {
      expect(res.comparison.presetGradeLimitPct).toBe(10);
      expect(res.comparison.minRequiredGradePct).toBe(14);
      expect(res.comparison.shortestIssues.map((i) => [i.code, i.severity])).toEqual([
        ["OVER_GRADE_LIMIT", "critical"],
        ["STEEP_DOWNHILL", "warn"],
      ]);
      expect(res.comparison.shortestIssues[0].streetNames).toEqual(["unnamed segment"]);
      expect(res.comparison.shortestIssues[1]).toMatchObject({
        code: "STEEP_DOWNHILL",
        severity: "warn",
        maxAbsGradePct: 7,
        streetNames: ["Valley Dip"],
      });
      expect(res.comparison.headline).toMatch(/No Recommended Route/i);
      expect(res.comparison.headline).toMatch(/reference only/i);
    }
  });

  it("reports GENTLER_SLOPE when Recommended detours for a lower Grade or saved uphill climb without a Grade Limit violation", async () => {
    // Case A: 7.5% uphill within 10% Grade Limit vs 1.5% detour saving 3m climb
    const slopeTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 107.5 },
        d1: { lat: 43.6515, lng: -79.3935, z: 102.25 },
      },
      edges: [
        makeEdge({
          id: "e_hill_75",
          u: "n1",
          v: "n2",
          len: 100,
          name: "Hillcrest Ave",
          gFwd: 7.5,
          maxG: 7.5,
          climbFwd: 7.5,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_valley_1",
          u: "n1",
          v: "d1",
          len: 150,
          name: "Valley Rd",
          gFwd: 1.5,
          maxG: 1.5,
          climbFwd: 2.25,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_valley_2",
          u: "d1",
          v: "n2",
          len: 150,
          name: "Valley Rd",
          gFwd: 1.5,
          maxG: 1.5,
          climbFwd: 2.25,
          pts: [
            [43.6515, -79.3935],
            [43.652, -79.395],
          ],
        }),
      ],
    };

    const slopeRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: slopeTile }).source,
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.652, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(slopeRes.comparison?.status).toBe("comparable");
    if (slopeRes.comparison?.status === "comparable") {
      expect(slopeRes.comparison.isSameRoute).toBe(false);
      expect(slopeRes.comparison.avoidedReasons).toHaveLength(1);
      const reason = slopeRes.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "GENTLER_SLOPE",
        severity: "info",
        segmentCount: 1,
        maxAbsGradePct: 7.5,
        climbSavedM: 3,
        streetNames: ["Hillcrest Ave"],
      });
      expect(reason.location.lat).toBeCloseTo(43.6515, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/7\.5%/);
      expect(reason.summary).toMatch(/1\.5%/);
      expect(reason.summary).toMatch(/3\s*m/);
      expect(slopeRes.comparison.shortestHighlights).toEqual([]);
    }

    // Case B: Shared 4% approach makes maxAbsGradePct equal (4% vs 4%), but Recommended avoids +4%/-4% ridge saving 4m climb
    const climbOnlyTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 98 },
        n1: { lat: 43.6505, lng: -79.395, z: 100 },
        ridge: { lat: 43.6512, lng: -79.395, z: 104 },
        n2: { lat: 43.652, lng: -79.395, z: 100 },
        flat: { lat: 43.6512, lng: -79.3935, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_shared_4",
          u: "n0",
          v: "n1",
          len: 50,
          name: "Approach St",
          gFwd: 4,
          maxG: 4,
          climbFwd: 2,
          pts: [
            [43.65, -79.395],
            [43.6505, -79.395],
          ],
        }),
        makeEdge({
          id: "e_ridge_up4",
          u: "n1",
          v: "ridge",
          len: 100,
          name: "Bump Rd",
          gFwd: 4,
          maxG: 4,
          climbFwd: 4,
          pts: [
            [43.6505, -79.395],
            [43.6512, -79.395],
          ],
        }),
        makeEdge({
          id: "e_ridge_down4",
          u: "ridge",
          v: "n2",
          len: 100,
          name: "Bump Rd",
          gFwd: -4,
          maxG: 4,
          climbRev: 4,
          pts: [
            [43.6512, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_flat_1",
          u: "n1",
          v: "flat",
          len: 120,
          name: "Level Ave",
          gFwd: 0,
          pts: [
            [43.6505, -79.395],
            [43.6512, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_flat_2",
          u: "flat",
          v: "n2",
          len: 120,
          name: "Level Ave",
          gFwd: 0,
          pts: [
            [43.6512, -79.3935],
            [43.652, -79.395],
          ],
        }),
      ],
    };

    const climbRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: climbOnlyTile }).source,
      {
        origin: { lat: 43.65, lng: -79.395 },
        destination: { lat: 43.652, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(climbRes.comparison?.status).toBe("comparable");
    if (climbRes.comparison?.status === "comparable") {
      expect(climbRes.comparison.isSameRoute).toBe(false);
      expect(climbRes.comparison.deltas.maxAbsGradePct).toBeCloseTo(0, 5);
      expect(climbRes.comparison.deltas.totalClimbM).toBeCloseTo(-4, 5);
      expect(climbRes.comparison.avoidedReasons).toHaveLength(1);
      expect(climbRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "GENTLER_SLOPE",
        severity: "info",
        climbSavedM: 4,
        streetNames: ["Bump Rd"],
      });
      expect(climbRes.comparison.avoidedReasons[0].summary).toMatch(/4\s*m/);
    }
  });

  it("reports GENTLER_SLOPE over diverged segments even when a shared steeper segment masks whole-route maxAbsGradePct", async () => {
    // Diverged branch: Shortest 30 m @ 5.5% (1.65 m climb) vs Recommended 40 m @ 2.0% (0.8 m climb; < 2 m diff)
    // Shared tail: 100 m @ 7.5% on Shared Hill St -> whole-route maxAbsGradePct is 7.5% for both!
    const maskedTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.6513, lng: -79.395, z: 101.65 },
        d1: { lat: 43.65115, lng: -79.39485, z: 100.8 },
        n3: { lat: 43.6522, lng: -79.395, z: 109.15 },
      },
      edges: [
        makeEdge({
          id: "e_branch_55",
          u: "n1",
          v: "n2",
          len: 30,
          name: "Midhill Ave",
          gFwd: 5.5,
          maxG: 5.5,
          climbFwd: 1.65,
          pts: [
            [43.651, -79.395],
            [43.6513, -79.395],
          ],
        }),
        makeEdge({
          id: "e_detour_1",
          u: "n1",
          v: "d1",
          len: 20,
          name: "Flat Loop",
          gFwd: 2,
          maxG: 2,
          climbFwd: 0.4,
          pts: [
            [43.651, -79.395],
            [43.65115, -79.39485],
          ],
        }),
        makeEdge({
          id: "e_detour_2",
          u: "d1",
          v: "n2",
          len: 20,
          name: "Flat Loop",
          gFwd: 2,
          maxG: 2,
          climbFwd: 0.4,
          pts: [
            [43.65115, -79.39485],
            [43.6513, -79.395],
          ],
        }),
        makeEdge({
          id: "e_shared_tail_75",
          u: "n2",
          v: "n3",
          len: 100,
          name: "Shared Hill St",
          gFwd: 7.5,
          maxG: 7.5,
          climbFwd: 7.5,
          pts: [
            [43.6513, -79.395],
            [43.6522, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(createFixtureSource({ r0_c0: maskedTile }).source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6522, lng: -79.395 },
      preset: "manual",
    });

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.deltas.maxAbsGradePct).toBeCloseTo(0, 5);
      expect(res.comparison.avoidedReasons).toHaveLength(1);
      expect(res.comparison.avoidedReasons[0]).toMatchObject({
        code: "GENTLER_SLOPE",
        severity: "info",
        segmentCount: 1,
        maxAbsGradePct: 5.5,
        streetNames: ["Midhill Ave"],
      });
      expect(res.comparison.avoidedReasons[0].summary).toMatch(/5\.5%/);
      expect(res.comparison.avoidedReasons[0].summary).toMatch(/2\.0%/);
      expect(res.comparison.avoidedReasons[0].summary).not.toMatch(/7\.5%/);
    }
  });

  it("reports UNPAVED_TRAIL with distance, street names, and shortestHighlights while honoring net attribution", async () => {
    const trailTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 100 },
        n1: { lat: 43.6505, lng: -79.395, z: 100 },
        m1: { lat: 43.6511, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 100 },
        d1: { lat: 43.65125, lng: -79.3946, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_shared_trail",
          u: "n0",
          v: "n1",
          len: 50,
          name: "Shared Park Path",
          trail: true,
          pts: [
            [43.65, -79.395],
            [43.6505, -79.395],
          ],
        }),
        makeEdge({
          id: "e_trail_1",
          u: "n1",
          v: "m1",
          len: 60,
          name: "Don Valley Trail",
          trail: true,
          pts: [
            [43.6505, -79.395],
            [43.6511, -79.395],
          ],
        }),
        makeEdge({
          id: "e_trail_2",
          u: "m1",
          v: "n2",
          len: 100,
          name: "Muddy Ravine Path",
          trail: true,
          pts: [
            [43.6511, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_paved_1",
          u: "n1",
          v: "d1",
          len: 84,
          name: "Paved Promenade",
          trail: false,
          pts: [
            [43.6505, -79.395],
            [43.65125, -79.3946],
          ],
        }),
        makeEdge({
          id: "e_paved_2",
          u: "d1",
          v: "n2",
          len: 84,
          name: "Paved Promenade",
          trail: false,
          pts: [
            [43.65125, -79.3946],
            [43.652, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(createFixtureSource({ r0_c0: trailTile }).source, {
      origin: { lat: 43.65, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.avoidedReasons).toHaveLength(1);
      const reason = res.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "UNPAVED_TRAIL",
        severity: "info",
        segmentCount: 2,
        affectedDistanceM: 160,
        streetNames: ["Don Valley Trail", "Muddy Ravine Path"],
      });
      // Longest diverged trail segment is e_trail_2 ([43.6511, -79.395] -> [43.652, -79.395])
      expect(reason.location.lat).toBeCloseTo(43.65155, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/unpaved|trail/i);
      expect(reason.summary).toMatch(/160\s*m/);

      expect(res.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_trail_1",
        "e_trail_2",
      ]);
      expect(res.comparison.shortestHighlights[1]).toMatchObject({
        edgeId: "e_trail_2",
        issueCodes: ["UNPAVED_TRAIL"],
      });
      expect(res.comparison.shortestHighlights[1].midpoint.lat).toBeCloseTo(43.65155, 5);
    }

    // Net attribution: when both routes have equal trail count & distance, UNPAVED_TRAIL must NOT be emitted
    if (res.shortest.status === "OK") {
      const equalTrailsRec: WalkRouteResult = {
        ...res.shortest,
        segments: res.shortest.segments.map((s) => ({ ...s, edgeId: `${s.edgeId}_alt` })),
      };
      const netComp = compareWalkRoutes(equalTrailsRec, res.shortest, "manual");
      expect(netComp?.status).toBe("comparable");
      if (netComp?.status === "comparable") {
        expect(netComp.avoidedReasons.some((r) => r.code === "UNPAVED_TRAIL")).toBe(false);
        expect(netComp.shortestHighlights.some((h) => h.issueCodes.includes("UNPAVED_TRAIL"))).toBe(
          false,
        );
      }
    }
  });

  it("reports NON_APS_CROSSING under mobility_aid with APS Crossing terminology and shortestHighlights", async () => {
    const crossingTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.65, lng: -79.395, z: 100 },
        n1: { lat: 43.65045, lng: -79.395, z: 100 },
        c1: { lat: 43.65065, lng: -79.395, z: 100 },
        n2: { lat: 43.65085, lng: -79.395, z: 100 },
        d1: { lat: 43.65065, lng: -79.3946, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_shared_nonaps",
          u: "n0",
          v: "n1",
          len: 50,
          name: "Shared Crosswalk",
          sw: "crosswalk",
          aps: false,
          pts: [
            [43.65, -79.395],
            [43.65045, -79.395],
          ],
        }),
        makeEdge({
          id: "e_nonaps_1",
          u: "n1",
          v: "c1",
          len: 20,
          name: "Bloor St Crossing",
          sw: "crosswalk",
          aps: false,
          pts: [
            [43.65045, -79.395],
            [43.65065, -79.395],
          ],
        }),
        makeEdge({
          id: "e_nonaps_2",
          u: "c1",
          v: "n2",
          len: 20,
          name: "Yonge St Crossing",
          sw: "crosswalk",
          aps: false,
          pts: [
            [43.65065, -79.395],
            [43.65085, -79.395],
          ],
        }),
        makeEdge({
          id: "e_aps_1",
          u: "n1",
          v: "d1",
          len: 30,
          name: "APS Signal Way",
          sw: "crosswalk",
          aps: true,
          pts: [
            [43.65045, -79.395],
            [43.65065, -79.3946],
          ],
        }),
        makeEdge({
          id: "e_aps_2",
          u: "d1",
          v: "n2",
          len: 30,
          name: "APS Signal Way",
          sw: "both",
          pts: [
            [43.65065, -79.3946],
            [43.65085, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(createFixtureSource({ r0_c0: crossingTile }).source, {
      origin: { lat: 43.65, lng: -79.395 },
      destination: { lat: 43.65085, lng: -79.395 },
      preset: "mobility_aid",
    });

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.isSameRoute).toBe(false);
      expect(res.comparison.avoidedReasons).toHaveLength(1);
      const reason = res.comparison.avoidedReasons[0];
      expect(reason).toMatchObject({
        code: "NON_APS_CROSSING",
        severity: "info",
        segmentCount: 2,
        streetNames: ["Bloor St Crossing", "Yonge St Crossing"],
      });
      expect(reason.location.lat).toBeCloseTo(43.65055, 5);
      expect(reason.location.lng).toBeCloseTo(-79.395, 5);
      expect(reason.summary).toMatch(/APS Crossing/);
      expect(res.comparison.headline).toMatch(/APS Crossing/);

      // Shared e_shared_nonaps is excluded; diverged non-APS crosswalks are tagged
      expect(res.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_nonaps_1",
        "e_nonaps_2",
      ]);
      expect(res.comparison.shortestHighlights[0]).toMatchObject({
        edgeId: "e_nonaps_1",
        issueCodes: ["NON_APS_CROSSING"],
      });
    }

    // Net attribution: equal non-APS crosswalk counts must NOT emit NON_APS_CROSSING
    if (res.shortest.status === "OK") {
      const equalApsRec: WalkRouteResult = {
        ...res.shortest,
        segments: res.shortest.segments.map((s) => ({ ...s, edgeId: `${s.edgeId}_alt` })),
      };
      const netComp = compareWalkRoutes(equalApsRec, res.shortest, "mobility_aid");
      expect(netComp?.status).toBe("comparable");
      if (netComp?.status === "comparable") {
        expect(netComp.avoidedReasons.some((r) => r.code === "NON_APS_CROSSING")).toBe(false);
        expect(
          netComp.shortestHighlights.some((h) => h.issueCodes.includes("NON_APS_CROSSING")),
        ).toBe(false);
      }
    }
  });

  it("emits LANEWAY_AVOIDED or SMOOTHER_ROUTE fallback so avoidedReasons is never empty when routes differ", async () => {
    // 1) Pure laneway detour: Shortest uses flat laneway ("Service Alley", 111m) vs 120m Main St
    const lanewayTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 100 },
        d1: { lat: 43.6515, lng: -79.3949, z: 100 },
      },
      edges: [
        makeEdge({
          id: "e_laneway_only",
          u: "n1",
          v: "n2",
          len: 111,
          name: "Service Alley",
          sw: "none",
          laneway: true,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_main_1",
          u: "n1",
          v: "d1",
          len: 60,
          name: "Main St",
          sw: "both",
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3949],
          ],
        }),
        makeEdge({
          id: "e_main_2",
          u: "d1",
          v: "n2",
          len: 60,
          name: "Main St",
          sw: "both",
          pts: [
            [43.6515, -79.3949],
            [43.652, -79.395],
          ],
        }),
      ],
    };

    const lanewayRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: lanewayTile }).source,
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.652, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(lanewayRes.comparison?.status).toBe("comparable");
    if (lanewayRes.comparison?.status === "comparable") {
      expect(lanewayRes.comparison.isSameRoute).toBe(false);
      expect(lanewayRes.comparison.avoidedReasons).toHaveLength(1);
      expect(lanewayRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "LANEWAY_AVOIDED",
        severity: "info",
        segmentCount: 1,
        affectedDistanceM: 111,
        streetNames: ["Service Alley"],
      });
      expect(lanewayRes.comparison.avoidedReasons[0].location.lat).toBeCloseTo(43.6515, 5);
      expect(lanewayRes.comparison.avoidedReasons[0].summary).toMatch(/laneway/i);
      expect(lanewayRes.comparison.shortestHighlights).toHaveLength(1);
      expect(lanewayRes.comparison.shortestHighlights[0]).toMatchObject({
        edgeId: "e_laneway_only",
        issueCodes: ["LANEWAY_AVOIDED"],
      });
      expect(lanewayRes.comparison.shortestHighlights[0].midpoint.lat).toBeCloseTo(43.6515, 5);
    }

    // 2) Subtle cumulative flatness detour (2.5% vs 1.8%: <1% grade drop, <2m climb saved) -> SMOOTHER_ROUTE
    const subtleTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.6519, lng: -79.395, z: 102.5 },
        d1: { lat: 43.65145, lng: -79.3948, z: 101 },
      },
      edges: [
        makeEdge({
          id: "e_subtle_direct",
          u: "n1",
          v: "n2",
          len: 100,
          name: "Slight Rise Rd",
          gFwd: 2.5,
          maxG: 2.5,
          climbFwd: 2.5,
          pts: [
            [43.651, -79.395],
            [43.6519, -79.395],
          ],
        }),
        makeEdge({
          id: "e_subtle_detour_1",
          u: "n1",
          v: "d1",
          len: 55,
          name: "Smooth Cres",
          gFwd: 1.8,
          maxG: 1.8,
          climbFwd: 0.99,
          pts: [
            [43.651, -79.395],
            [43.65145, -79.3948],
          ],
        }),
        makeEdge({
          id: "e_subtle_detour_2",
          u: "d1",
          v: "n2",
          len: 55,
          name: "Smooth Cres",
          gFwd: 1.8,
          maxG: 1.8,
          climbFwd: 0.99,
          pts: [
            [43.65145, -79.3948],
            [43.6519, -79.395],
          ],
        }),
      ],
    };

    const subtleRes = await routeWalkWithComparison(
      createFixtureSource({ r0_c0: subtleTile }).source,
      {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6519, lng: -79.395 },
        preset: "manual",
      },
    );

    expect(subtleRes.comparison?.status).toBe("comparable");
    if (subtleRes.comparison?.status === "comparable") {
      expect(subtleRes.comparison.isSameRoute).toBe(false);
      expect(subtleRes.comparison.avoidedReasons).toHaveLength(1);
      expect(subtleRes.comparison.avoidedReasons[0]).toMatchObject({
        code: "SMOOTHER_ROUTE",
        severity: "info",
        segmentCount: 1,
        streetNames: ["Slight Rise Rd"],
      });
      expect(subtleRes.comparison.avoidedReasons[0].summary).toMatch(/smoother|lower-effort/i);
      expect(subtleRes.comparison.shortestHighlights).toEqual([]);
    }
  });

  it("enforces full 8-category priority order and synthesizes multi-reason headlines with distance/time trade-offs", async () => {
    // Under mobility_aid with lowered 6.0% grade limit (0.8 * 6.0 = 4.8% critical downhill):
    // Shortest: n1 -> m1 (100m @ -5.5%, stairs, trail, no sidewalk) -> n2 (20m crosswalk, no APS)
    // Detour:   n1 -> d1 -> n2 (174.5m @ -2%, paved, sidewalk=both) -> longer distance with ~same travel time!
    const multiAllTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.652, lng: -79.395, z: 105.5 },
        m1: { lat: 43.6511, lng: -79.395, z: 100 },
        n2: { lat: 43.6509, lng: -79.395, z: 100 },
        d1: { lat: 43.65145, lng: -79.3944, z: 102 },
      },
      edges: [
        makeEdge({
          id: "e_multi_trail_stairs",
          u: "n1",
          v: "m1",
          len: 100,
          name: "Ravine Steps",
          gFwd: -5.5,
          maxG: 5.5,
          climbRev: 5.5,
          sw: "none",
          stairs: true,
          trail: true,
          pts: [
            [43.652, -79.395],
            [43.6511, -79.395],
          ],
        }),
        makeEdge({
          id: "e_multi_nonaps",
          u: "m1",
          v: "n2",
          len: 20,
          name: "Midblock Crossing",
          gFwd: 0,
          sw: "crosswalk",
          aps: false,
          pts: [
            [43.6511, -79.395],
            [43.6509, -79.395],
          ],
        }),
        makeEdge({
          id: "e_safe_detour_1",
          u: "n1",
          v: "d1",
          len: 87.25,
          name: "Safe Bypass",
          gFwd: -2,
          maxG: 2,
          climbRev: 1.75,
          sw: "both",
          pts: [
            [43.652, -79.395],
            [43.65145, -79.3944],
          ],
        }),
        makeEdge({
          id: "e_safe_detour_2",
          u: "d1",
          v: "n2",
          len: 87.25,
          name: "Safe Bypass",
          gFwd: -2,
          maxG: 2,
          climbRev: 1.75,
          sw: "both",
          pts: [
            [43.65145, -79.3944],
            [43.6509, -79.395],
          ],
        }),
      ],
    };

    const res = await routeWalkWithComparison(createFixtureSource({ r0_c0: multiAllTile }).source, {
      origin: { lat: 43.652, lng: -79.395 },
      destination: { lat: 43.6509, lng: -79.395 },
      preset: "mobility_aid",
      gradeLimitPct: 6,
    });

    expect(res.comparison?.status).toBe("comparable");
    if (res.comparison?.status === "comparable") {
      expect(res.comparison.avoidedReasons.map((r) => [r.code, r.severity])).toEqual([
        ["STAIR_SUSPECTED", "critical"],
        ["STEEP_DOWNHILL", "critical"],
        ["NO_SIDEWALK", "warn"],
        ["GENTLER_SLOPE", "info"],
        ["UNPAVED_TRAIL", "info"],
        ["NON_APS_CROSSING", "info"],
      ]);
      expect(res.comparison.shortestHighlights.map((h) => h.edgeId)).toEqual([
        "e_multi_trail_stairs",
        "e_multi_nonaps",
      ]);
      expect(res.comparison.shortestHighlights[0].issueCodes).toEqual([
        "STAIR_SUSPECTED",
        "STEEP_DOWNHILL",
        "NO_SIDEWALK",
        "UNPAVED_TRAIL",
      ]);
      expect(res.comparison.shortestHighlights[1].issueCodes).toEqual(["NON_APS_CROSSING"]);

      // Headline covers longer distance + equal travel time AND top avoided reasons
      expect(res.comparison.headline).toMatch(
        /^Recommended Route is 55 m longer than the Shortest Route with about the same travel time to /,
      );
      expect(res.comparison.headline).toMatch(/suspected Stairs/i);
      expect(res.comparison.headline).toMatch(/steep downhill/i);
    }
  });

  it("formats grammatical comparable headlines for all distance and travel-time trade-off combinations", () => {
    const makeStubRoute = (
      edgeId: string,
      distanceM: number,
      durationSec: number,
      stairs: boolean,
    ): WalkRouteResult => ({
      status: "OK",
      summary: {
        distanceM,
        durationSec,
        maxAbsGradePct: 0,
        totalClimbM: 0,
        totalDescentM: 0,
        snapOriginM: 0,
        snapDestM: 0,
        apsCrossingCount: 0,
      },
      segments: [
        {
          edgeId,
          streetName: "King St",
          points: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
          lengthM: distanceM,
          gradePct: 0,
          maxGradePct: 0,
          slopeTier: "flat",
          sidewalk: "both",
          flags: {
            stairsSuspected: stairs,
            apsSignal: false,
            unpavedPossible: false,
          },
        },
      ],
      elevationProfile: [],
      steps: [],
      warnings: [],
    });

    const cases: Array<{
      recDist: number;
      recSec: number;
      shortDist: number;
      shortSec: number;
      expected: string;
    }> = [
      {
        recDist: 150,
        recSec: 90,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 50 m longer than the Shortest Route, but 30 s faster to avoid suspected Stairs.",
      },
      {
        recDist: 150,
        recSec: 180,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 50 m longer and 1 min slower than the Shortest Route to avoid suspected Stairs.",
      },
      {
        recDist: 150,
        recSec: 120,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 50 m longer than the Shortest Route with about the same travel time to avoid suspected Stairs.",
      },
      {
        recDist: 80,
        recSec: 90,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 20 m shorter and 30 s faster than the Shortest Route to avoid suspected Stairs.",
      },
      {
        recDist: 80,
        recSec: 150,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 20 m shorter than the Shortest Route, though 30 s slower to avoid suspected Stairs.",
      },
      {
        recDist: 80,
        recSec: 120,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 20 m shorter than the Shortest Route with about the same travel time to avoid suspected Stairs.",
      },
      {
        recDist: 100,
        recSec: 100,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 20 s faster than the Shortest Route over the same distance to avoid suspected Stairs.",
      },
      {
        recDist: 100,
        recSec: 140,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route is 20 s slower than the Shortest Route over the same distance to avoid suspected Stairs.",
      },
      {
        recDist: 100,
        recSec: 120,
        shortDist: 100,
        shortSec: 120,
        expected:
          "Recommended Route takes the same distance and about the same travel time as the Shortest Route to avoid suspected Stairs.",
      },
    ];

    for (const c of cases) {
      const comp = compareWalkRoutes(
        makeStubRoute("e_rec", c.recDist, c.recSec, false),
        makeStubRoute("e_short", c.shortDist, c.shortSec, true),
        "manual",
      );
      expect(comp?.status).toBe("comparable");
      if (comp?.status === "comparable") {
        expect(comp.headline).toBe(c.expected);
      }
    }
  });

  it("clamps gradeLimitPct in compareWalkRoutes and evaluates optional 4th gradeLimitPct argument", () => {
    const makeSegmentRoute = (edgeId: string, gradePct: number): WalkRouteResult => ({
      status: "OK",
      summary: {
        distanceM: 100,
        durationSec: 100,
        maxAbsGradePct: Math.abs(gradePct),
        totalClimbM: gradePct > 0 ? gradePct : 0,
        totalDescentM: gradePct < 0 ? Math.abs(gradePct) : 0,
        snapOriginM: 0,
        snapDestM: 0,
        apsCrossingCount: 0,
      },
      segments: [
        {
          edgeId,
          streetName: "King St",
          points: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
          lengthM: 100,
          gradePct,
          maxGradePct: Math.abs(gradePct),
          slopeTier: "steep",
          sidewalk: "both",
          flags: {
            stairsSuspected: false,
            apsSignal: false,
            unpavedPossible: false,
          },
        },
      ],
      elevationProfile: [],
      steps: [],
      warnings: [],
    });

    const unroutableStub: WalkRouteResult = {
      status: "UNROUTABLE_UNDER_PRESET",
      reason: "SLOPE_LIMIT_EXCEEDED",
      diagnostic: {
        minRequiredGradePct: 12,
        blockingWarnings: ["Grade 12.0% on King St exceeds grade limit (10%)"],
      },
    };

    const clampedHigh = compareWalkRoutes(
      unroutableStub,
      makeSegmentRoute("e_12", 12),
      "manual",
      15,
    );
    expect(clampedHigh).toMatchObject({
      status: "unroutable_reference",
      presetGradeLimitPct: 10,
    });

    const clampedLow = compareWalkRoutes(unroutableStub, makeSegmentRoute("e_12", 1), "manual", -3);
    expect(clampedLow).toMatchObject({
      status: "unroutable_reference",
      presetGradeLimitPct: 0,
    });

    const rec7 = makeSegmentRoute("e_rec_2", 2);
    const short7 = makeSegmentRoute("e_short_7", 7);

    const underDefault10 = compareWalkRoutes(rec7, short7, "manual");
    expect(underDefault10?.status).toBe("comparable");
    if (underDefault10?.status === "comparable") {
      expect(underDefault10.avoidedReasons.map((r) => r.code)).toEqual(["GENTLER_SLOPE"]);
    }

    const underLowered6 = compareWalkRoutes(rec7, short7, "manual", 6);
    expect(underLowered6?.status).toBe("comparable");
    if (underLowered6?.status === "comparable") {
      expect(underLowered6.avoidedReasons.map((r) => r.code)).toEqual(["OVER_GRADE_LIMIT"]);
      expect(underLowered6.avoidedReasons[0].summary).toMatch(/6%/);
    }
  });
});
