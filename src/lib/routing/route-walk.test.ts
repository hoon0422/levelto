import { describe, expect, it, vi } from "vitest";
import type { GraphEdge, GraphTile, TileIndex, WalkRouteResult } from "@/lib/routing/types";
import { routeNearbyPlaces, routeWalk, toNearbyWalkSummary } from "@/lib/routing";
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

describe("routeWalk — climb and descent", () => {
  it("does not count DEM sample noise on a flat edge as climb or descent", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 80 },
        n2: { lat: 43.6519, lng: -79.395, z: 80 },
      },
      edges: [
        makeEdge({
          id: "flat",
          u: "n1",
          v: "n2",
          len: 100,
          gFwd: 0,
          maxG: 1,
          climbFwd: 6,
          climbRev: 6,
          pts: [
            [43.651, -79.395],
            [43.6519, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6519, lng: -79.395 },
      preset: "manual",
    });
    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.summary.totalClimbM).toBe(0);
      expect(res.summary.totalDescentM).toBe(0);
    }
  });
});

describe("routeWalk — OUT_OF_COVERAGE and core pathfinding", () => {
  it("returns OUT_OF_COVERAGE with null nearestNodeDistM when no indexed tiles cover the area", async () => {
    const { source } = createFixtureSource({});

    const res = await routeWalk(source, {
      origin: { lat: 43.62, lng: -79.35 },
      destination: { lat: 43.625, lng: -79.35 },
      preset: "manual",
    });

    expect(res).toEqual({
      status: "OUT_OF_COVERAGE",
      nearestNodeDistM: null,
    });
  });

  it("returns max(origin, destination) nearestNodeDistM when tiles contain nodes with no edges", async () => {
    const nodeOnlyTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        isolated: { lat: 43.651, lng: -79.395, z: 100 },
      },
      edges: [],
    };
    const { source } = createFixtureSource({ r0_c0: nodeOnlyTile });

    // Origin sits right on the isolated node (0 m), destination is ~111 m north -> max is ~111 m (not 0 m)
    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });

    expect(res.status).toBe("OUT_OF_COVERAGE");
    if (res.status === "OUT_OF_COVERAGE") {
      expect(res.nearestNodeDistM).toBeGreaterThan(100);
    }
  });

  it("returns OUT_OF_COVERAGE with nearest edge distance when origin or destination exceeds snapRadiusM", async () => {
    // Edge runs north-south along lng = -79.39 from lat 43.651 to 43.653 (~222 m)
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.39, z: 80 },
        n2: { lat: 43.653, lng: -79.39, z: 80 },
      },
      edges: [
        makeEdge({
          id: "e1",
          u: "n1",
          v: "n2",
          len: 222.4,
          pts: [
            [43.651, -79.39],
            [43.653, -79.39],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    // Origin is ~161 m east of the edge (+0.002 deg lng at 43.652°N ≈ 160.9 m)
    const defaultRes = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.388 },
      destination: { lat: 43.652, lng: -79.39 },
      preset: "manual",
    });

    expect(defaultRes.status).toBe("OUT_OF_COVERAGE");
    if (defaultRes.status === "OUT_OF_COVERAGE") {
      expect(defaultRes.nearestNodeDistM).toBeGreaterThan(150);
      expect(defaultRes.nearestNodeDistM).toBeLessThan(170);
    }

    // Tighter snapRadiusM (20 m) rejects an origin ~40 m away (+0.0005 deg lng ≈ 40.2 m)
    const strictRes = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.3895 },
      destination: { lat: 43.652, lng: -79.39 },
      preset: "manual",
      snapRadiusM: 20,
    });

    expect(strictRes.status).toBe("OUT_OF_COVERAGE");
    if (strictRes.status === "OUT_OF_COVERAGE") {
      expect(strictRes.nearestNodeDistM).toBeGreaterThan(35);
      expect(strictRes.nearestNodeDistM).toBeLessThan(45);
    }
  });

  it("finds a shortest connected path within a tile in both forward and reverse directions", async () => {
    // 2 edges: n1 -> n2 (100m, gFwd +2%), n3 -> n2 (stored reversed! n2->n3 is 150m, gFwd -3% on u->v so reverse is +3%)
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 80 },
        n2: { lat: 43.6519, lng: -79.395, z: 82 },
        n3: { lat: 43.6519, lng: -79.3931, z: 86.5 },
      },
      edges: [
        makeEdge({
          id: "e1",
          u: "n1",
          v: "n2",
          len: 100,
          name: "Spadina Ave",
          gFwd: 2,
          maxG: 2,
          climbFwd: 2,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.6519, -79.395],
          ],
        }),
        makeEdge({
          id: "e2",
          u: "n3",
          v: "n2",
          len: 150,
          name: "College St",
          gFwd: -3,
          maxG: 3,
          climbFwd: 0,
          climbRev: 4.5,
          pts: [
            [43.6519, -79.3931],
            [43.6519, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const fwd = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6519, lng: -79.3931 },
      preset: "manual",
    });

    expect(fwd.status).toBe("OK");
    if (fwd.status === "OK") {
      expect(fwd.summary.distanceM).toBeCloseTo(250, 5);
      expect(fwd.summary.snapOriginM).toBeCloseTo(0, 5);
      expect(fwd.summary.snapDestM).toBeCloseTo(0, 5);
      expect(fwd.segments).toHaveLength(2);
      expect(fwd.segments[0]).toMatchObject({
        edgeId: "e1",
        streetName: "Spadina Ave",
        lengthM: 100,
        gradePct: 2,
        points: [
          [43.651, -79.395],
          [43.6519, -79.395],
        ],
      });
      // e2 was stored u=n3 -> v=n2 with gFwd=-3; traversing n2 -> n3 must flip points and negate gradePct to +3
      expect(fwd.segments[1]).toMatchObject({
        edgeId: "e2",
        streetName: "College St",
        lengthM: 150,
        gradePct: 3,
        points: [
          [43.6519, -79.395],
          [43.6519, -79.3931],
        ],
      });
    }

    // Reverse trip n3 -> n1 traverses e2 forward (-3%) then e1 backward (-2%)
    const rev = await routeWalk(source, {
      origin: { lat: 43.6519, lng: -79.3931 },
      destination: { lat: 43.651, lng: -79.395 },
      preset: "manual",
    });
    expect(rev.status).toBe("OK");
    if (rev.status === "OK") {
      expect(rev.segments.map((s) => s.edgeId)).toEqual(["e2", "e1"]);
      expect(rev.segments.map((s) => s.gradePct)).toEqual([-3, -2]);
    }
  });

  it("preloads tiles in the origin-destination bbox + 500 m margin, deduplicates edges, and reuses cached tiles across calls", async () => {
    // Tile r0_c0 ends at lat 43.668. Origin and destination are at lat 43.666 (222 m inside boundary),
    // while connecting edges live in r1_c0 (within the 500 m preload pad).
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        s1: { lat: 43.666, lng: -79.39, z: 90 },
        s2: { lat: 43.666, lng: -79.387, z: 90 },
      },
      edges: [
        makeEdge({
          id: "stub_s1",
          u: "s1",
          v: "s1_end",
          len: 10,
          pts: [
            [43.666, -79.39],
            [43.66609, -79.39],
          ],
        }),
      ],
    };
    const r1c0: GraphTile = {
      tileId: "r1_c0",
      nodes: {
        s1: { lat: 43.666, lng: -79.39, z: 90 },
        s1_end: { lat: 43.66609, lng: -79.39, z: 90 },
        n_top_w: { lat: 43.669, lng: -79.39, z: 90 },
        n_top_e: { lat: 43.669, lng: -79.387, z: 90 },
        s2: { lat: 43.666, lng: -79.387, z: 90 },
      },
      edges: [
        // Include stub_s1 again to confirm edge deduplication works cleanly
        makeEdge({
          id: "stub_s1",
          u: "s1",
          v: "s1_end",
          len: 10,
          pts: [
            [43.666, -79.39],
            [43.66609, -79.39],
          ],
        }),
        makeEdge({
          id: "north_w",
          u: "n_top_w",
          v: "s1_end",
          len: 320,
          pts: [
            [43.669, -79.39],
            [43.66609, -79.39],
          ],
        }),
        makeEdge({
          id: "north_bridge",
          u: "n_top_w",
          v: "n_top_e",
          len: 240,
          pts: [
            [43.669, -79.39],
            [43.669, -79.387],
          ],
        }),
        makeEdge({
          id: "north_e",
          u: "n_top_e",
          v: "s2",
          len: 330,
          pts: [
            [43.669, -79.387],
            [43.666, -79.387],
          ],
        }),
      ],
    };

    const { source, fetchTile } = createFixtureSource({
      r0_c0: r0c0,
      r1_c0: r1c0,
    });

    const first = await routeWalk(source, {
      origin: { lat: 43.666, lng: -79.39 },
      destination: { lat: 43.666, lng: -79.387 },
      preset: "manual",
    });

    expect(first.status).toBe("OK");
    if (first.status === "OK") {
      expect(first.summary.distanceM).toBeCloseTo(900, 5);
    }
    expect(fetchTile).toHaveBeenCalledTimes(2);
    expect(fetchTile).toHaveBeenCalledWith("r0_c0");
    expect(fetchTile).toHaveBeenCalledWith("r1_c0");

    // Second call sharing the same TileSource must reuse cache without extra fetches
    const second = await routeWalk(source, {
      origin: { lat: 43.666, lng: -79.387 },
      destination: { lat: 43.666, lng: -79.39 },
      preset: "power",
    });
    expect(second.status).toBe("OK");
    expect(fetchTile).toHaveBeenCalledTimes(2);
  });

  it("snaps mid-edge projections and temporarily splits edges with scaled length, climb, and points", async () => {
    // Long block e_block: n1 (43.651, -79.395, z=100) -> n2 (43.653, -79.395, z=110), len=200m
    // Connected to e_next: n2 -> n3 (43.653, -79.3938, z=110), len=100m
    // Origin sits mid-block slightly east (43.652, -79.3948), projecting to fraction 0.5 at lat 43.652
    // Wait: fraction = 0.5 yields snap->n2 = 100m, climb = 5m, total distance = 200m (vs 300m if unsplit via n1!)
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.653, lng: -79.395, z: 110 },
        n3: { lat: 43.653, lng: -79.3938, z: 110 },
      },
      edges: [
        makeEdge({
          id: "e_block",
          u: "n1",
          v: "n2",
          len: 200,
          name: "King St",
          sw: "both",
          gFwd: 5,
          maxG: 5,
          climbFwd: 10,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.653, -79.395],
          ],
        }),
        makeEdge({
          id: "e_next",
          u: "n2",
          v: "n3",
          len: 100,
          name: "Queen St",
          sw: "both",
          gFwd: 0,
          maxG: 0,
          climbFwd: 0,
          climbRev: 0,
          pts: [
            [43.653, -79.395],
            [43.653, -79.3938],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.3948 },
      destination: { lat: 43.653, lng: -79.3938 },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.summary.distanceM).toBeCloseTo(200, 1);
      expect(res.summary.totalClimbM).toBeCloseTo(5, 2);
      expect(res.summary.snapOriginM).toBeGreaterThan(10);
      expect(res.summary.snapOriginM).toBeLessThan(25);
      expect(res.segments).toHaveLength(2);
      expect(res.segments[0].edgeId).toBe("e_block");
      expect(res.segments[0].lengthM).toBeCloseTo(100, 1);
      expect(res.segments[0].points[0][0]).toBeCloseTo(43.652, 5);
      expect(res.segments[0].points[0][1]).toBeCloseTo(-79.395, 5);
    }
  });

  it("handles same-edge origin and destination snaps in forward, reverse, and zero-distance cases without mutating cached tiles", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.65, lng: -79.395, z: 100 },
        n2: { lat: 43.654, lng: -79.395, z: 108 },
      },
      edges: [
        makeEdge({
          id: "e_single",
          u: "n1",
          v: "n2",
          len: 400,
          name: "Yonge St",
          gFwd: 2,
          maxG: 2,
          climbFwd: 8,
          climbRev: 0,
          pts: [
            [43.65, -79.395],
            [43.654, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    // Forward same-edge snap: t1 = 0.25 (43.651), t2 = 0.75 (43.653) -> 200 m, +2%, +4 m climb
    const fwd = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.3949 },
      destination: { lat: 43.653, lng: -79.3949 },
      preset: "manual",
    });
    expect(fwd.status).toBe("OK");
    if (fwd.status === "OK") {
      expect(fwd.summary.distanceM).toBeCloseTo(200, 1);
      expect(fwd.summary.totalClimbM).toBeCloseTo(4, 2);
      expect(fwd.summary.totalDescentM).toBeCloseTo(0, 2);
      expect(fwd.segments).toHaveLength(1);
      expect(fwd.segments[0].gradePct).toBe(2);
      expect(fwd.segments[0].points).toEqual([
        [43.651, -79.395],
        [43.653, -79.395],
      ]);
    }

    // Reverse same-edge snap: t2 = 0.75 -> t1 = 0.25 -> 200 m, -2%, +4 m descent
    const rev = await routeWalk(source, {
      origin: { lat: 43.653, lng: -79.3949 },
      destination: { lat: 43.651, lng: -79.3949 },
      preset: "manual",
    });
    expect(rev.status).toBe("OK");
    if (rev.status === "OK") {
      expect(rev.summary.distanceM).toBeCloseTo(200, 1);
      expect(rev.summary.totalClimbM).toBeCloseTo(0, 2);
      expect(rev.summary.totalDescentM).toBeCloseTo(4, 2);
      expect(rev.segments).toHaveLength(1);
      expect(rev.segments[0].gradePct).toBe(-2);
      expect(rev.segments[0].points).toEqual([
        [43.653, -79.395],
        [43.651, -79.395],
      ]);
    }

    // Identical projection point -> 0 m distance
    const samePt = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.3949 },
      destination: { lat: 43.652, lng: -79.3951 },
      preset: "manual",
    });
    expect(samePt.status).toBe("OK");
    if (samePt.status === "OK") {
      expect(samePt.summary.distanceM).toBe(0);
      expect(samePt.segments).toHaveLength(0);
    }

    // Cached tile fixture remained completely unmutated
    expect(tile.edges).toHaveLength(1);
    expect(tile.edges[0].len).toBe(400);
    expect(Object.keys(tile.nodes)).toEqual(["n1", "n2"]);
  });
});

describe("routeWalk — Mobility Presets, cost, and durationSec", () => {
  it("enforces unified 10% Grade Limit and user-lowered gradeLimitPct while allowing high Peak Grade (ADR-0001)", async () => {
    // Direct corridor n1->n2 has 7% grade (<= 10% default),
    // n1->p1 has 10% grade (<= 10% default, > 7% lowered),
    // n1->q1 has 11% grade (> 10% default, blocked for all presets and when gradeLimitPct=12 is clamped),
    // detour n1->f1->n2 is flat (1.4%) and 500 m long with Peak Grade maxG=15% (must NOT be cut!).
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n1: { lat: 43.651, lng: -79.395, z: 100 },
        n2: { lat: 43.652, lng: -79.395, z: 107 },
        f1: { lat: 43.6515, lng: -79.3935, z: 103.5 },
        p1: { lat: 43.6513, lng: -79.3955, z: 105 },
        q1: { lat: 43.6516, lng: -79.396, z: 105.5 },
      },
      edges: [
        makeEdge({
          id: "e_7pct",
          u: "n1",
          v: "n2",
          len: 100,
          gFwd: 7.0,
          maxG: 7.0,
          climbFwd: 7,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_10pct_a",
          u: "n1",
          v: "p1",
          len: 50,
          gFwd: 10.0,
          maxG: 10.0,
          climbFwd: 5,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.6513, -79.3955],
          ],
        }),
        makeEdge({
          id: "e_10pct_b",
          u: "p1",
          v: "n2",
          len: 110,
          gFwd: -1.8,
          maxG: 1.8,
          climbFwd: 0,
          climbRev: 2,
          pts: [
            [43.6513, -79.3955],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "e_11pct_a",
          u: "n1",
          v: "q1",
          len: 50,
          gFwd: 11.0,
          maxG: 11.0,
          climbFwd: 5.5,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.6516, -79.396],
          ],
        }),
        makeEdge({
          id: "e_to_q1",
          u: "n2",
          v: "q1",
          len: 90,
          gFwd: -1.5,
          maxG: 1.5,
          climbFwd: 0,
          climbRev: 1.35,
          pts: [
            [43.652, -79.395],
            [43.6516, -79.396],
          ],
        }),
        makeEdge({
          id: "e_flat_a",
          u: "n1",
          v: "f1",
          len: 250,
          gFwd: 1.4,
          maxG: 15.0, // local Peak Grade > 10%, must still remain routable
          climbFwd: 3.5,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "e_flat_b",
          u: "f1",
          v: "n2",
          len: 250,
          gFwd: 1.4,
          maxG: 1.4,
          climbFwd: 3.5,
          climbRev: 0,
          pts: [
            [43.6515, -79.3935],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const origin = { lat: 43.651, lng: -79.395 };
    const dest = { lat: 43.652, lng: -79.395 };

    // Lowered gradeLimitPct=6 blocks e_7pct (+7%) and e_10pct_a (+10%) uphill and downhill, takes gentle peak-grade detour
    const customUp = await routeWalk(source, {
      origin,
      destination: dest,
      preset: "mobility_aid",
      gradeLimitPct: 6,
    });
    expect(customUp.status).toBe("OK");
    if (customUp.status === "OK") {
      expect(customUp.segments.map((s) => s.edgeId)).toEqual(["e_flat_a", "e_flat_b"]);
    }

    const customDown = await routeWalk(source, {
      origin: dest,
      destination: origin,
      preset: "mobility_aid",
      gradeLimitPct: 6,
    });
    expect(customDown.status).toBe("OK");
    if (customDown.status === "OK") {
      expect(customDown.segments.map((s) => s.edgeId)).toEqual(["e_flat_b", "e_flat_a"]);
    }

    // Unified 10% default: all three presets allow 10% directly on n1 -> p1
    for (const preset of ["manual", "power", "mobility_aid"] as const) {
      const direct10 = await routeWalk(source, {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6513, lng: -79.3955 },
        preset,
      });
      expect(direct10.status).toBe("OK");
      if (direct10.status === "OK") {
        expect(direct10.segments.map((s) => s.edgeId)).toEqual(["e_10pct_a"]);
        expect(direct10.segments[0].slopeTier).toBe("very_steep");
      }

      // Unified 10% default blocks 11% on n1 -> q1 for every preset
      const blocked11 = await routeWalk(source, {
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6516, lng: -79.396 },
        preset,
      });
      expect(blocked11.status).toBe("OK");
      if (blocked11.status === "OK") {
        expect(blocked11.segments.map((s) => s.edgeId)).toEqual(["e_7pct", "e_to_q1"]);
      }
    }

    // Lowering gradeLimitPct to 7 allows 7% (e_7pct) but blocks 10% (e_10pct_a) uphill and downhill
    const lowered7 = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6513, lng: -79.3955 },
      preset: "manual",
      gradeLimitPct: 7,
    });
    expect(lowered7.status).toBe("OK");
    if (lowered7.status === "OK") {
      expect(lowered7.segments.map((s) => s.edgeId)).toEqual(["e_7pct", "e_10pct_b"]);
      expect(lowered7.segments[0].slopeTier).toBe("steep");
    }

    const lowered7Down = await routeWalk(source, {
      origin: { lat: 43.6513, lng: -79.3955 },
      destination: { lat: 43.651, lng: -79.395 },
      preset: "manual",
      gradeLimitPct: 7,
    });
    expect(lowered7Down.status).toBe("OK");
    if (lowered7Down.status === "OK") {
      expect(lowered7Down.segments.map((s) => s.edgeId)).toEqual(["e_10pct_b", "e_7pct"]);
    }

    // Requesting gradeLimitPct > 10 clamps to 10%, so 11% remains blocked
    const clamped12 = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6516, lng: -79.396 },
      preset: "power",
      gradeLimitPct: 12,
    });
    expect(clamped12.status).toBe("OK");
    if (clamped12.status === "OK") {
      expect(clamped12.segments.map((s) => s.edgeId)).toEqual(["e_7pct", "e_to_q1"]);
    }
  });

  it("applies directional speeds, downhill manual 1.05 m/s speed, and flatnessWeight route preference", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 104.2 },
        c: { lat: 43.6515, lng: -79.394, z: 100 },
      },
      edges: [
        // Steep-but-legal direct edge: 105 m @ +4% uphill -> manual uphill speed 0.75 (140 s), downhill -4% -> 1.05 (100 s)
        //Wait: also put an alternative 2-edge 0% route a->c->b totaling 180 m? Check uphill +4% cost on manual:
        // (105 / 0.75) * (1 + 2.2 * (0.4)^1.4) = 140 * (1 + 2.2 * 0.2772) = 225.4 s.
        // Put alternative a->c->b with len = 100 + 200 = 300 m @ 8.0% (no, make alternative for flatness test separate from exact duration check)
        makeEdge({
          id: "slope_4pct",
          u: "a",
          v: "b",
          len: 105,
          gFwd: 4,
          maxG: 4,
          climbFwd: 4.2,
          climbRev: 0,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        // Longer flat path: 280 m @ 0% -> 280 s (> 225.4 s for +4% uphill, so a->b uses slope_4pct; let's test flatness against +8% in separate nodes)
        makeEdge({
          id: "detour_1",
          u: "a",
          v: "c",
          len: 140,
          gFwd: 0,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.394],
          ],
        }),
        makeEdge({
          id: "detour_2",
          u: "c",
          v: "b",
          len: 140,
          gFwd: 0,
          pts: [
            [43.6515, -79.394],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const uphill = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });
    expect(uphill.status).toBe("OK");
    if (uphill.status === "OK") {
      expect(uphill.segments.map((s) => s.edgeId)).toEqual(["slope_4pct"]);
      // 105 m / 0.75 m/s = 140 s pure ETA (no flatnessWeight inflation!)
      expect(uphill.summary.durationSec).toBeCloseTo(140, 5);
      expect(uphill.summary.totalClimbM).toBeCloseTo(4.2, 5);
      expect(uphill.summary.totalDescentM).toBeCloseTo(0, 5);
    }

    const downhill = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.395 },
      destination: { lat: 43.651, lng: -79.395 },
      preset: "manual",
    });
    expect(downhill.status).toBe("OK");
    if (downhill.status === "OK") {
      expect(downhill.segments.map((s) => s.edgeId)).toEqual(["slope_4pct"]);
      // 105 m / 1.05 m/s = 100 s downhill speed on manual (-2%..-5%)
      expect(downhill.summary.durationSec).toBeCloseTo(100, 5);
      expect(downhill.summary.totalClimbM).toBeCloseTo(0, 5);
      expect(downhill.summary.totalDescentM).toBeCloseTo(4.2, 5);
    }

    // Separate flat vs 8% hill comparison: 100 m @ 8% (cost 580s) loses to 240 m @ 0% (cost 240s)
    const flatTile: GraphTile = {
      tileId: "r1_c0",
      nodes: {
        x: { lat: 43.67, lng: -79.395, z: 100 },
        y: { lat: 43.671, lng: -79.395, z: 108 },
        z: { lat: 43.6705, lng: -79.394, z: 104 },
      },
      edges: [
        makeEdge({
          id: "steep_8",
          u: "x",
          v: "y",
          len: 100,
          gFwd: 8,
          maxG: 8,
          pts: [
            [43.67, -79.395],
            [43.671, -79.395],
          ],
        }),
        makeEdge({
          id: "flat_1",
          u: "x",
          v: "z",
          len: 120,
          gFwd: 0,
          pts: [
            [43.67, -79.395],
            [43.6705, -79.394],
          ],
        }),
        makeEdge({
          id: "flat_2",
          u: "z",
          v: "y",
          len: 120,
          gFwd: 0,
          pts: [
            [43.6705, -79.394],
            [43.671, -79.395],
          ],
        }),
      ],
    };
    const flatSrc = createFixtureSource({ r1_c0: flatTile }).source;
    const flatChoice = await routeWalk(flatSrc, {
      origin: { lat: 43.67, lng: -79.395 },
      destination: { lat: 43.671, lng: -79.395 },
      preset: "manual",
    });
    expect(flatChoice.status).toBe("OK");
    if (flatChoice.status === "OK") {
      expect(flatChoice.segments.map((s) => s.edgeId)).toEqual(["flat_1", "flat_2"]);
      expect(flatChoice.summary.durationSec).toBeCloseTo(240, 5);
    }
  });

  it("applies laneway (1.2x replacing none 1.5x) and trail (1.1x) multipliers without inflating ETA, and populates slopeTier & flags", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 100 },
        mid_l: { lat: 43.6515, lng: -79.3955, z: 100 },
        mid_t: { lat: 43.6515, lng: -79.3945, z: 100 },
      },
      edges: [
        // Road with sw: "none" (1.5x): 100 m -> cost 150 s
        makeEdge({
          id: "road_none",
          u: "a",
          v: "b",
          len: 100,
          sw: "none",
          gFwd: 6, // moderate slopeTier
          maxG: 9,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        // Laneway (sw: "none" + laneway: true -> 1.2x instead of 1.5x): 105 m -> cost 126 s (< 150 s!)
        makeEdge({
          id: "lane_1",
          u: "a",
          v: "mid_l",
          len: 52.5,
          sw: "none",
          laneway: true,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3955],
          ],
        }),
        makeEdge({
          id: "lane_2",
          u: "mid_l",
          v: "b",
          len: 52.5,
          sw: "none",
          laneway: true,
          pts: [
            [43.6515, -79.3955],
            [43.652, -79.395],
          ],
        }),
        // Trail (1.1x): 116 m -> cost 127.6 s (> 126 s laneway, < 150 s no-sidewalk)
        makeEdge({
          id: "trail_1",
          u: "a",
          v: "mid_t",
          len: 58,
          sw: "both",
          trail: true,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3945],
          ],
        }),
        makeEdge({
          id: "trail_2",
          u: "mid_t",
          v: "b",
          len: 58,
          sw: "both",
          trail: true,
          pts: [
            [43.6515, -79.3945],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const laneRes = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });
    expect(laneRes.status).toBe("OK");
    if (laneRes.status === "OK") {
      expect(laneRes.segments.map((s) => s.edgeId)).toEqual(["lane_1", "lane_2"]);
      // Pure ETA = 105 m / 1.0 m/s = 105 s (excludes 1.2x multiplier!)
      expect(laneRes.summary.durationSec).toBeCloseTo(105, 5);
    }

    // Direct query along trail segment verifies unpavedPossible + slopeTier "flat"
    const trailRes = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6515, lng: -79.3945 },
      preset: "manual",
    });
    expect(trailRes.status).toBe("OK");
    if (trailRes.status === "OK") {
      expect(trailRes.segments[0].flags).toEqual({
        stairsSuspected: false,
        apsSignal: false,
        unpavedPossible: true,
        laneway: false,
      });
      expect(trailRes.segments[0].slopeTier).toBe("flat");
    }

    // Isolated 5-tier slopeTile checks all slopeTier boundaries & custom lowered threshold
    const tierTile: GraphTile = {
      tileId: "r1_c0",
      nodes: {
        t0: { lat: 43.67, lng: -79.395, z: 100 },
        t1: { lat: 43.671, lng: -79.395, z: 102 },
        t2: { lat: 43.672, lng: -79.395, z: 107 },
        t3: { lat: 43.673, lng: -79.395, z: 115 },
        t4: { lat: 43.674, lng: -79.395, z: 125 },
        t5: { lat: 43.675, lng: -79.395, z: 136 },
        t6: { lat: 43.676, lng: -79.395, z: 143 },
        t7: { lat: 43.677, lng: -79.395, z: 150.5 },
      },
      edges: [
        makeEdge({
          id: "flat_e",
          u: "t0",
          v: "t1",
          len: 100,
          gFwd: 2,
          maxG: 2,
          climbFwd: 2,
          pts: [
            [43.67, -79.395],
            [43.671, -79.395],
          ],
        }),
        makeEdge({
          id: "gentle_e",
          u: "t1",
          v: "t2",
          len: 100,
          gFwd: 5,
          maxG: 5,
          climbFwd: 5,
          pts: [
            [43.671, -79.395],
            [43.672, -79.395],
          ],
        }),
        makeEdge({
          id: "steep_e",
          u: "t2",
          v: "t3",
          len: 100,
          gFwd: 8,
          maxG: 8,
          climbFwd: 8,
          pts: [
            [43.672, -79.395],
            [43.673, -79.395],
          ],
        }),
        makeEdge({
          id: "very_steep_e",
          u: "t3",
          v: "t4",
          len: 100,
          gFwd: 10,
          maxG: 10,
          climbFwd: 10,
          pts: [
            [43.673, -79.395],
            [43.674, -79.395],
          ],
        }),
        makeEdge({
          id: "inacc_e",
          u: "t4",
          v: "t5",
          len: 100,
          gFwd: 11,
          maxG: 11,
          climbFwd: 11,
          pts: [
            [43.674, -79.395],
            [43.675, -79.395],
          ],
        }),
        makeEdge({
          id: "edge_7_e",
          u: "t5",
          v: "t6",
          len: 100,
          gFwd: 7,
          maxG: 7,
          climbFwd: 7,
          pts: [
            [43.675, -79.395],
            [43.676, -79.395],
          ],
        }),
        makeEdge({
          id: "edge_7_5_e",
          u: "t6",
          v: "t7",
          len: 100,
          gFwd: 7.5,
          maxG: 7.5,
          climbFwd: 7.5,
          pts: [
            [43.676, -79.395],
            [43.677, -79.395],
          ],
        }),
      ],
    };
    const tierSource = createFixtureSource({ r1_c0: tierTile }).source;
    const tierRes = await routeWalk(tierSource, {
      origin: { lat: 43.67, lng: -79.395 },
      destination: { lat: 43.674, lng: -79.395 },
      preset: "power",
    });
    expect(tierRes.status).toBe("OK");
    if (tierRes.status === "OK") {
      expect(tierRes.segments.map((s) => s.slopeTier)).toEqual([
        "flat",
        "gentle",
        "steep",
        "very_steep",
      ]);
      expect(tierRes.summary.maxAbsGradePct).toBe(10);
    }

    const tierAllShortest = await routeWalk(tierSource, {
      origin: { lat: 43.67, lng: -79.395 },
      destination: { lat: 43.675, lng: -79.395 },
      preset: "manual",
      mode: "shortest",
    });
    expect(tierAllShortest.status).toBe("OK");
    if (tierAllShortest.status === "OK") {
      expect(tierAllShortest.segments.map((s) => s.slopeTier)).toEqual([
        "flat",
        "gentle",
        "steep",
        "very_steep",
        "inaccessible",
      ]);
    }

    const tierCustom7 = await routeWalk(tierSource, {
      origin: { lat: 43.67, lng: -79.395 },
      destination: { lat: 43.677, lng: -79.395 },
      preset: "manual",
      mode: "shortest",
      gradeLimitPct: 7,
    });
    expect(tierCustom7.status).toBe("OK");
    if (tierCustom7.status === "OK") {
      expect(tierCustom7.segments.map((s) => s.slopeTier)).toEqual([
        "flat",
        "gentle",
        "inaccessible",
        "inaccessible",
        "inaccessible",
        "steep",
        "inaccessible",
      ]);
    }
  });

  it("brackets the 1.1x trail multiplier between 105 m and 115 m sidewalks without inflating ETA", async () => {
    const bracketTile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        p0: { lat: 43.654, lng: -79.395, z: 100 },
        p1: { lat: 43.6548, lng: -79.395, z: 100 },
        m1: { lat: 43.6544, lng: -79.3947, z: 100 },
        q0: { lat: 43.658, lng: -79.395, z: 100 },
        q1: { lat: 43.6588, lng: -79.395, z: 100 },
        m2: { lat: 43.6584, lng: -79.3947, z: 100 },
      },
      edges: [
        // Bracket 1: 100 m trail (cost 110 s at 1.1x) loses to 105 m normal sidewalk (cost 105 s)
        makeEdge({
          id: "trail_100",
          u: "p0",
          v: "p1",
          len: 100,
          sw: "both",
          trail: true,
          pts: [
            [43.654, -79.395],
            [43.6548, -79.395],
          ],
        }),
        makeEdge({
          id: "sw_105_a",
          u: "p0",
          v: "m1",
          len: 52.5,
          sw: "both",
          pts: [
            [43.654, -79.395],
            [43.6544, -79.3947],
          ],
        }),
        makeEdge({
          id: "sw_105_b",
          u: "m1",
          v: "p1",
          len: 52.5,
          sw: "both",
          pts: [
            [43.6544, -79.3947],
            [43.6548, -79.395],
          ],
        }),
        // Bracket 2: 100 m trail (cost 110 s at 1.1x) beats 115 m normal sidewalk (cost 115 s)
        makeEdge({
          id: "trail_wins",
          u: "q0",
          v: "q1",
          len: 100,
          sw: "both",
          trail: true,
          pts: [
            [43.658, -79.395],
            [43.6588, -79.395],
          ],
        }),
        makeEdge({
          id: "sw_115_a",
          u: "q0",
          v: "m2",
          len: 57.5,
          sw: "both",
          pts: [
            [43.658, -79.395],
            [43.6584, -79.3947],
          ],
        }),
        makeEdge({
          id: "sw_115_b",
          u: "m2",
          v: "q1",
          len: 57.5,
          sw: "both",
          pts: [
            [43.6584, -79.3947],
            [43.6588, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: bracketTile });

    const loseRes = await routeWalk(source, {
      origin: { lat: 43.654, lng: -79.395 },
      destination: { lat: 43.6548, lng: -79.395 },
      preset: "manual",
    });
    expect(loseRes.status).toBe("OK");
    if (loseRes.status === "OK") {
      expect(loseRes.segments.map((s) => s.edgeId)).toEqual(["sw_105_a", "sw_105_b"]);
    }

    const winRes = await routeWalk(source, {
      origin: { lat: 43.658, lng: -79.395 },
      destination: { lat: 43.6588, lng: -79.395 },
      preset: "manual",
    });
    expect(winRes.status).toBe("OK");
    if (winRes.status === "OK") {
      expect(winRes.segments.map((s) => s.edgeId)).toEqual(["trail_wins"]);
      expect(winRes.summary.durationSec).toBeCloseTo(100, 5);
    }
  });

  it("penalizes Stairs additively by preset and excludes stair penalty from durationSec", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 100 },
        d: { lat: 43.6515, lng: -79.392, z: 100 },
      },
      edges: [
        // 50 m stairs: manual cost = 50 + 600 = 650 s; mobility_aid cost = 50/0.85 + 360 = 418.8 s
        makeEdge({
          id: "stair_edge",
          u: "a",
          v: "b",
          len: 50,
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        // 450 m flat detour: manual cost = 450 s (< 650 s); mobility_aid cost = 450/0.85 = 529.4 s (> 418.8 s)
        makeEdge({
          id: "detour_a",
          u: "a",
          v: "d",
          len: 225,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.392],
          ],
        }),
        makeEdge({
          id: "detour_b",
          u: "d",
          v: "b",
          len: 225,
          pts: [
            [43.6515, -79.392],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });
    const origin = { lat: 43.651, lng: -79.395 };
    const dest = { lat: 43.652, lng: -79.395 };

    const manualRes = await routeWalk(source, { origin, destination: dest, preset: "manual" });
    expect(manualRes.status).toBe("OK");
    if (manualRes.status === "OK") {
      expect(manualRes.segments.map((s) => s.edgeId)).toEqual(["detour_a", "detour_b"]);
    }

    const mobilityRes = await routeWalk(source, {
      origin,
      destination: dest,
      preset: "mobility_aid",
    });
    expect(mobilityRes.status).toBe("OK");
    if (mobilityRes.status === "OK") {
      expect(mobilityRes.segments.map((s) => s.edgeId)).toEqual(["stair_edge"]);
      expect(mobilityRes.segments[0].flags.stairsSuspected).toBe(true);
      // Pure ETA = 50 / 0.85 ≈ 58.8235 s (must NOT add 360 s stair penalty!)
      expect(mobilityRes.summary.durationSec).toBeCloseTo(50 / 0.85, 4);
    }
  });

  it("regression (routing-spec §4): non-APS crosswalk penalty steers mobility_aid choice without inflating durationSec", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.65115, lng: -79.395, z: 100 }, // 16.68 m north of a
        c: { lat: 43.65115, lng: -79.39495, z: 100 }, // 4.02 m east of b
      },
      edges: [
        // Branch 1: slightly shorter non-APS crosswalk (17 m -> 17/0.85 + 20 = 40 s cost)
        makeEdge({
          id: "xwalk_non_aps",
          u: "a",
          v: "b",
          len: 17,
          sw: "crosswalk",
          aps: false,
          pts: [
            [43.651, -79.395],
            [43.65115, -79.395],
          ],
        }),
        // Branch 2: slightly longer APS crosswalk (25.5 m -> 25.5/0.85 = 30 s cost < 40 s)
        makeEdge({
          id: "xwalk_aps",
          u: "a",
          v: "c",
          len: 25.5,
          sw: "crosswalk",
          aps: true,
          pts: [
            [43.651, -79.395],
            [43.65115, -79.39495],
          ],
        }),
        makeEdge({
          id: "join_bc",
          u: "c",
          v: "b",
          len: 4.25, // 4.25 / 0.85 = 5 s -> total APS branch cost 35 s (< 40 s non-APS!)
          pts: [
            [43.65115, -79.39495],
            [43.65115, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    // mobility_aid prefers the APS crossing branch due to the +20 s penalty on non-APS
    const prefersAps = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.65115, lng: -79.395 },
      preset: "mobility_aid",
    });
    expect(prefersAps.status).toBe("OK");
    if (prefersAps.status === "OK") {
      expect(prefersAps.segments.map((s) => s.edgeId)).toEqual(["xwalk_aps", "join_bc"]);
      expect(prefersAps.summary.apsCrossingCount).toBe(1);
      expect(prefersAps.segments[0].flags.apsSignal).toBe(true);
      expect(prefersAps.summary.durationSec).toBeCloseTo(35, 5);
    }

    // Isolated non-APS crosswalk: penalty must NOT appear in durationSec!
    const singleTile: GraphTile = {
      tileId: "r1_c0",
      nodes: {
        s1: { lat: 43.67, lng: -79.395, z: 100 },
        s2: { lat: 43.67015, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "only_non_aps",
          u: "s1",
          v: "s2",
          len: 17,
          sw: "crosswalk",
          aps: false,
          pts: [
            [43.67, -79.395],
            [43.67015, -79.395],
          ],
        }),
      ],
    };
    const etaCheck = await routeWalk(createFixtureSource({ r1_c0: singleTile }).source, {
      origin: { lat: 43.67, lng: -79.395 },
      destination: { lat: 43.67015, lng: -79.395 },
      preset: "mobility_aid",
    });
    expect(etaCheck.status).toBe("OK");
    if (etaCheck.status === "OK") {
      // 17 m / 0.85 m/s = 20 s (NOT 40 s!)
      expect(etaCheck.summary.durationSec).toBeCloseTo(20, 5);
      expect(etaCheck.summary.apsCrossingCount).toBe(0);
    }
  });
});

describe("routeWalk — Lazy tile loading (edgeTiles) and 2000 m ellipse cap (ADR-0002)", () => {
  it("regression (ADR-0002): lazily loads adjacent tiles via node.edgeTiles when only detour lies outside preload bbox", async () => {
    // r0_c0 covers lng [-79.400, -79.375), r0_c1 covers lng [-79.375, -79.350).
    // Origin & dest at lng -79.386 (~886 m west of boundary -> r0_c1 is OUTSIDE +500 m preload bbox).
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        orig_n: { lat: 43.655, lng: -79.386, z: 100 },
        dest_n: { lat: 43.657, lng: -79.386, z: 100 },
        u_e: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        d_e: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
      },
      edges: [
        // Direct link is blocked for manual (15% > 8.33%)
        makeEdge({
          id: "steep_direct",
          u: "orig_n",
          v: "dest_n",
          len: 222.4,
          gFwd: 15,
          maxG: 15,
          pts: [
            [43.655, -79.386],
            [43.657, -79.386],
          ],
        }),
        makeEdge({
          id: "to_east",
          u: "orig_n",
          v: "u_e",
          len: 805,
          pts: [
            [43.655, -79.386],
            [43.655, -79.376],
          ],
        }),
        makeEdge({
          id: "from_east",
          u: "d_e",
          v: "dest_n",
          len: 805,
          pts: [
            [43.657, -79.376],
            [43.657, -79.386],
          ],
        }),
      ],
    };

    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {
        u_e: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        d_e: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        top_c1: { lat: 43.656, lng: -79.374, z: 100 },
      },
      edges: [
        makeEdge({
          id: "bypass_a",
          u: "u_e",
          v: "top_c1",
          len: 200,
          pts: [
            [43.655, -79.376],
            [43.656, -79.374],
          ],
        }),
        makeEdge({
          id: "bypass_b",
          u: "top_c1",
          v: "d_e",
          len: 200,
          pts: [
            [43.656, -79.374],
            [43.657, -79.376],
          ],
        }),
      ],
    };

    const { source, fetchTile } = createFixtureSource({
      r0_c0: r0c0,
      r0_c1: r0c1,
    });

    const res = await routeWalk(source, {
      origin: { lat: 43.655, lng: -79.386 },
      destination: { lat: 43.657, lng: -79.386 },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.segments.map((s) => s.edgeId)).toEqual([
        "to_east",
        "bypass_a",
        "bypass_b",
        "from_east",
      ]);
      expect(res.summary.distanceM).toBeCloseTo(2010, 1);
    }
    expect(fetchTile).toHaveBeenCalledTimes(2);
    expect(fetchTile).toHaveBeenCalledWith("r0_c0");
    expect(fetchTile).toHaveBeenCalledWith("r0_c1");
  });

  it("discovers detour requiring multiple unloaded tiles beyond preload bbox", async () => {
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.655, lng: -79.386, z: 100 },
        b: { lat: 43.657, lng: -79.386, z: 100 },
        hub: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1", "r1_c1"] },
        d_e: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r1_c1"] },
      },
      edges: [
        makeEdge({
          id: "to_hub",
          u: "a",
          v: "hub",
          len: 805,
          pts: [
            [43.655, -79.386],
            [43.655, -79.376],
          ],
        }),
        makeEdge({
          id: "from_de",
          u: "d_e",
          v: "b",
          len: 805,
          pts: [
            [43.657, -79.376],
            [43.657, -79.386],
          ],
        }),
      ],
    };
    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {
        hub: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1", "r1_c1"] },
        dead_c1: { lat: 43.656, lng: -79.374, z: 100 },
      },
      edges: [
        makeEdge({
          id: "dead_branch",
          u: "hub",
          v: "dead_c1",
          len: 196,
          pts: [
            [43.655, -79.376],
            [43.656, -79.374],
          ],
        }),
      ],
    };
    const r1c1: GraphTile = {
      tileId: "r1_c1",
      nodes: {
        hub: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1", "r1_c1"] },
        d_e: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r1_c1"] },
      },
      edges: [
        makeEdge({
          id: "connecting_c11",
          u: "hub",
          v: "d_e",
          len: 223,
          pts: [
            [43.655, -79.376],
            [43.657, -79.376],
          ],
        }),
      ],
    };

    const { source, fetchTile } = createFixtureSource({
      r0_c0: r0c0,
      r0_c1: r0c1,
      r1_c1: r1c1,
    });

    const res = await routeWalk(source, {
      origin: { lat: 43.655, lng: -79.386 },
      destination: { lat: 43.657, lng: -79.386 },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.segments.map((s) => s.edgeId)).toEqual(["to_hub", "connecting_c11", "from_de"]);
    }
    expect(fetchTile).toHaveBeenCalledWith("r0_c1");
    expect(fetchTile).toHaveBeenCalledWith("r1_c1");
  });

  it("regression (routing-spec §4): stops at the 2000 m ellipse cap without fetching out-of-cap tiles and returns DISCONNECTED", async () => {
    // Origin/dest at lng -79.392 (~222.4 m apart, so ellipse cap = 2222.4 m).
    // far_boundary sits at lng -79.376 (~1287 m east -> d(O, n) + d(n, D) ≈ 2593 m > 2222.4 m).
    // Because far_boundary exceeds the 2000 m ellipse cap, r0_c1 MUST NOT be lazily fetched!
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        orig_n: { lat: 43.655, lng: -79.392, z: 100 },
        dest_n: { lat: 43.657, lng: -79.392, z: 100 },
        far_e: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        far_e_ret: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
      },
      edges: [
        makeEdge({
          id: "to_far_east",
          u: "orig_n",
          v: "far_e",
          len: 1290,
          pts: [
            [43.655, -79.392],
            [43.655, -79.376],
          ],
        }),
        makeEdge({
          id: "from_far_east",
          u: "far_e_ret",
          v: "dest_n",
          len: 1290,
          pts: [
            [43.657, -79.376],
            [43.657, -79.392],
          ],
        }),
      ],
    };
    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {
        far_e: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        far_e_ret: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
      },
      edges: [
        makeEdge({
          id: "far_bridge",
          u: "far_e",
          v: "far_e_ret",
          len: 223,
          pts: [
            [43.655, -79.376],
            [43.657, -79.376],
          ],
        }),
      ],
    };

    const { source, fetchTile } = createFixtureSource({
      r0_c0: r0c0,
      r0_c1: r0c1,
    });

    const res = await routeWalk(source, {
      origin: { lat: 43.655, lng: -79.392 },
      destination: { lat: 43.657, lng: -79.392 },
      preset: "manual",
    });

    expect(res).toEqual({ status: "DISCONNECTED" });
    expect(fetchTile).toHaveBeenCalledTimes(1);
    expect(fetchTile).toHaveBeenCalledWith("r0_c0");
    expect(fetchTile).not.toHaveBeenCalledWith("r0_c1");
  });

  it("returns DISCONNECTED when origin and destination belong to disjoint components within preloaded tiles", async () => {
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o1: { lat: 43.655, lng: -79.39, z: 100 },
        o2: { lat: 43.6555, lng: -79.39, z: 100 },
        d1: { lat: 43.6565, lng: -79.39, z: 100 },
        d2: { lat: 43.657, lng: -79.39, z: 100 },
      },
      edges: [
        makeEdge({
          id: "comp_o",
          u: "o1",
          v: "o2",
          len: 56,
          pts: [
            [43.655, -79.39],
            [43.6555, -79.39],
          ],
        }),
        makeEdge({
          id: "comp_d",
          u: "d1",
          v: "d2",
          len: 56,
          pts: [
            [43.6565, -79.39],
            [43.657, -79.39],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: r0c0 });

    const res = await routeWalk(source, {
      origin: { lat: 43.655, lng: -79.39 },
      destination: { lat: 43.657, lng: -79.39 },
      preset: "manual",
    });

    expect(res).toEqual({ status: "DISCONNECTED" });
  });
});

describe("routeWalk — Shortest Route mode and minimax diagnostic", () => {
  it("supports mode: 'shortest' by minimizing raw distance ignoring Grade Limit while computing preset ETA", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 115 },
        m: { lat: 43.6515, lng: -79.3938, z: 107.5 },
      },
      edges: [
        // Direct steep hill: 100 m @ +15% -> blocked in recommended, chosen in shortest (ETA: 100 / 0.25 = 400 s)
        makeEdge({
          id: "steep_short",
          u: "a",
          v: "b",
          len: 100,
          gFwd: 15,
          maxG: 15,
          climbFwd: 15,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        // Longer gentle corridor: 240 m @ +3.125%
        makeEdge({
          id: "gentle_a",
          u: "a",
          v: "m",
          len: 120,
          gFwd: 3.125,
          climbFwd: 7.5,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3938],
          ],
        }),
        makeEdge({
          id: "gentle_b",
          u: "m",
          v: "b",
          len: 120,
          gFwd: 3.125,
          climbFwd: 7.5,
          pts: [
            [43.6515, -79.3938],
            [43.652, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const rec = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
      mode: "recommended",
    });
    expect(rec.status).toBe("OK");
    if (rec.status === "OK") {
      expect(rec.segments.map((s) => s.edgeId)).toEqual(["gentle_a", "gentle_b"]);
    }

    const shortest = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
      mode: "shortest",
    });
    expect(shortest.status).toBe("OK");
    if (shortest.status === "OK") {
      expect(shortest.segments.map((s) => s.edgeId)).toEqual(["steep_short"]);
      expect(shortest.summary.distanceM).toBe(100);
      expect(shortest.summary.durationSec).toBeCloseTo(400, 5);
    }
  });

  it("computes minimax minRequiredGradePct and blockingWarnings on recommended failure (UNROUTABLE_UNDER_PRESET)", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 114 },
        c: { lat: 43.6515, lng: -79.394, z: 109.5 },
        d: { lat: 43.655, lng: -79.395, z: 100 },
        e: { lat: 43.656, lng: -79.395, z: 109 },
        f: { lat: 43.6555, lng: -79.394, z: 105 },
      },
      edges: [
        // Direct corridor has 14% bottleneck grade
        makeEdge({
          id: "steep_14",
          u: "a",
          v: "b",
          len: 100,
          name: "Gerrard St",
          gFwd: 14,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        // Detour has 10.5% first segment and 11.2% second segment -> minimax bottleneck = 11.2% (> 10% unified default)
        makeEdge({
          id: "alt_10_5",
          u: "a",
          v: "c",
          len: 120,
          name: "Carlton St",
          gFwd: 10.5,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.394],
          ],
        }),
        makeEdge({
          id: "alt_11_2",
          u: "c",
          v: "b",
          len: 120,
          name: "Parliament St",
          gFwd: 11.2,
          pts: [
            [43.6515, -79.394],
            [43.652, -79.395],
          ],
        }),
        // Custom lowered threshold test corridor: 12% direct vs 7.5% + 9.0% detour
        makeEdge({
          id: "steep_12",
          u: "d",
          v: "e",
          len: 100,
          name: "Wellesley St",
          gFwd: 12,
          pts: [
            [43.655, -79.395],
            [43.656, -79.395],
          ],
        }),
        makeEdge({
          id: "alt_7_5",
          u: "d",
          v: "f",
          len: 120,
          name: "Church St",
          gFwd: 7.5,
          pts: [
            [43.655, -79.395],
            [43.6555, -79.394],
          ],
        }),
        makeEdge({
          id: "alt_9_0",
          u: "f",
          v: "e",
          len: 120,
          name: "Jarvis St",
          gFwd: 9.0,
          pts: [
            [43.6555, -79.394],
            [43.656, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });

    expect(res.status).toBe("UNROUTABLE_UNDER_PRESET");
    if (res.status === "UNROUTABLE_UNDER_PRESET") {
      expect(res.reason).toBe("SLOPE_LIMIT_EXCEEDED");
      expect(res.diagnostic.minRequiredGradePct).toBeCloseTo(11.2, 5);
      expect(res.diagnostic.blockingWarnings.length).toBeGreaterThanOrEqual(2);
      expect(res.diagnostic.blockingWarnings.join(" ")).toContain("10.5%");
      expect(res.diagnostic.blockingWarnings.join(" ")).toContain("11.2%");
      expect(res.diagnostic.blockingWarnings.join(" ")).toContain("exceeds grade limit (10%)");
    }

    const customRes = await routeWalk(source, {
      origin: { lat: 43.655, lng: -79.395 },
      destination: { lat: 43.656, lng: -79.395 },
      preset: "power",
      gradeLimitPct: 7,
    });

    expect(customRes.status).toBe("UNROUTABLE_UNDER_PRESET");
    if (customRes.status === "UNROUTABLE_UNDER_PRESET") {
      expect(customRes.reason).toBe("SLOPE_LIMIT_EXCEEDED");
      expect(customRes.diagnostic.minRequiredGradePct).toBeCloseTo(9.0, 5);
      expect(customRes.diagnostic.blockingWarnings.join(" ")).toContain("exceeds grade limit (7%)");
    }
  });

  it("finds least-steep corridor outside preload bbox when computing UNROUTABLE_UNDER_PRESET diagnostic", async () => {
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        orig_n: { lat: 43.655, lng: -79.386, z: 100 },
        dest_n: { lat: 43.657, lng: -79.386, z: 100 },
        u_e: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        d_e: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
      },
      edges: [
        makeEdge({
          id: "direct_18",
          u: "orig_n",
          v: "dest_n",
          len: 222.4,
          name: "Direct Hill",
          gFwd: 18,
          pts: [
            [43.655, -79.386],
            [43.657, -79.386],
          ],
        }),
        makeEdge({
          id: "to_east",
          u: "orig_n",
          v: "u_e",
          len: 805,
          gFwd: 2,
          pts: [
            [43.655, -79.386],
            [43.655, -79.376],
          ],
        }),
        makeEdge({
          id: "from_east",
          u: "d_e",
          v: "dest_n",
          len: 805,
          gFwd: 2,
          pts: [
            [43.657, -79.376],
            [43.657, -79.386],
          ],
        }),
      ],
    };
    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {
        u_e: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        d_e: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
      },
      edges: [
        // Detour via r0_c1 has 11.5% bottleneck (> 10% default limit, better than 18%!)
        makeEdge({
          id: "c1_11_5",
          u: "u_e",
          v: "d_e",
          len: 223,
          name: "Valley Ramp",
          gFwd: 11.5,
          pts: [
            [43.655, -79.376],
            [43.657, -79.376],
          ],
        }),
      ],
    };

    const { source, fetchTile } = createFixtureSource({ r0_c0: r0c0, r0_c1: r0c1 });

    const res = await routeWalk(source, {
      origin: { lat: 43.655, lng: -79.386 },
      destination: { lat: 43.657, lng: -79.386 },
      preset: "manual",
    });

    expect(res.status).toBe("UNROUTABLE_UNDER_PRESET");
    if (res.status === "UNROUTABLE_UNDER_PRESET") {
      expect(res.diagnostic.minRequiredGradePct).toBeCloseTo(11.5, 5);
    }
    expect(fetchTile).toHaveBeenCalledWith("r0_c1");
  });

  it("returns DISCONNECTED in mode: 'shortest' when no connection exists within the 2000 m ellipse cap", async () => {
    const r0c0: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        orig_n: { lat: 43.655, lng: -79.392, z: 100 },
        dest_n: { lat: 43.657, lng: -79.392, z: 100 },
        far_e: { lat: 43.655, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
        far_e_ret: { lat: 43.657, lng: -79.376, z: 100, edgeTiles: ["r0_c0", "r0_c1"] },
      },
      edges: [
        makeEdge({
          id: "to_far_east",
          u: "orig_n",
          v: "far_e",
          len: 1290,
          pts: [
            [43.655, -79.392],
            [43.655, -79.376],
          ],
        }),
        makeEdge({
          id: "from_far_east",
          u: "far_e_ret",
          v: "dest_n",
          len: 1290,
          pts: [
            [43.657, -79.376],
            [43.657, -79.392],
          ],
        }),
      ],
    };
    const r0c1: GraphTile = {
      tileId: "r0_c1",
      nodes: {},
      edges: [],
    };

    const { source, fetchTile } = createFixtureSource({ r0_c0: r0c0, r0_c1: r0c1 });
    const res = await routeWalk(source, {
      origin: { lat: 43.655, lng: -79.392 },
      destination: { lat: 43.657, lng: -79.392 },
      preset: "manual",
      mode: "shortest",
    });

    expect(res).toEqual({ status: "DISCONNECTED" });
    expect(fetchTile).not.toHaveBeenCalledWith("r0_c1");
  });
});

describe("routeWalk — 6 safety warnings", () => {
  it("emits STAIR_SUSPECTED (critical) when traversed path includes a Stairs edge", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.6515, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "stair_1",
          u: "a",
          v: "b",
          len: 56,
          name: "Casa Loma Steps",
          stairs: true,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6515, lng: -79.395 },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      const stairWarn = res.warnings.find((w) => w.code === "STAIR_SUSPECTED");
      expect(stairWarn).toBeDefined();
      expect(stairWarn?.severity).toBe("critical");
      expect(stairWarn?.location.lat).toBeCloseTo(43.65125, 5);
      expect(stairWarn?.location.lng).toBeCloseTo(-79.395, 5);
    }
  });

  it("emits STEEP_DOWNHILL only on downhill with critical before warn threshold", async () => {
    // 1) default 10% limit -> downhillCritical = 8.0%: +5.5% emits nothing; -5.5% emits warn; -8.5% emits critical
    // 2) lowered gradeLimitPct=6 -> downhillCritical = 4.8%: -4.9% emits critical even though >= -5%
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a1: { lat: 43.651, lng: -79.395, z: 100 },
        a2: { lat: 43.652, lng: -79.395, z: 105.5 },
        b1: { lat: 43.653, lng: -79.395, z: 100 },
        b2: { lat: 43.654, lng: -79.395, z: 108.5 },
        c1: { lat: 43.655, lng: -79.395, z: 100 },
        c2: { lat: 43.656, lng: -79.395, z: 104.9 },
      },
      edges: [
        makeEdge({
          id: "g_5_5",
          u: "a1",
          v: "a2",
          len: 111,
          gFwd: 5.5,
          climbFwd: 6.1,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "g_8_5",
          u: "b1",
          v: "b2",
          len: 111,
          gFwd: 8.5,
          climbFwd: 9.4,
          pts: [
            [43.653, -79.395],
            [43.654, -79.395],
          ],
        }),
        makeEdge({
          id: "g_4_9",
          u: "c1",
          v: "c2",
          len: 111,
          gFwd: 4.9,
          climbFwd: 5.4,
          pts: [
            [43.655, -79.395],
            [43.656, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const up55 = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });
    expect(up55.status).toBe("OK");
    if (up55.status === "OK") {
      expect(up55.warnings.some((w) => w.code === "STEEP_DOWNHILL")).toBe(false);
    }

    const down55 = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.395 },
      destination: { lat: 43.651, lng: -79.395 },
      preset: "manual",
    });
    expect(down55.status).toBe("OK");
    if (down55.status === "OK") {
      const warn = down55.warnings.find((w) => w.code === "STEEP_DOWNHILL");
      expect(warn?.severity).toBe("warn");
    }

    const down85 = await routeWalk(source, {
      origin: { lat: 43.654, lng: -79.395 },
      destination: { lat: 43.653, lng: -79.395 },
      preset: "manual",
    });
    expect(down85.status).toBe("OK");
    if (down85.status === "OK") {
      const warn = down85.warnings.find((w) => w.code === "STEEP_DOWNHILL");
      expect(warn?.severity).toBe("critical");
    }

    const down49Custom6 = await routeWalk(source, {
      origin: { lat: 43.656, lng: -79.395 },
      destination: { lat: 43.655, lng: -79.395 },
      preset: "mobility_aid",
      gradeLimitPct: 6,
    });
    expect(down49Custom6.status).toBe("OK");
    if (down49Custom6.status === "OK") {
      const warn = down49Custom6.warnings.find((w) => w.code === "STEEP_DOWNHILL");
      expect(warn?.severity).toBe("critical");
    }
  });

  it("emits NO_SIDEWALK (warn) on roads with sw='none' but suppresses it for laneways", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 100 },
        c: { lat: 43.653, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "road_no_sw",
          u: "a",
          v: "b",
          len: 111,
          sw: "none",
          laneway: false,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "alley_no_sw",
          u: "b",
          v: "c",
          len: 111,
          sw: "none",
          laneway: true,
          pts: [
            [43.652, -79.395],
            [43.653, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const roadOnly = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
    });
    expect(roadOnly.status).toBe("OK");
    if (roadOnly.status === "OK") {
      const noSw = roadOnly.warnings.filter((w) => w.code === "NO_SIDEWALK");
      expect(noSw).toHaveLength(1);
      expect(noSw[0].severity).toBe("warn");
    }

    const alleyOnly = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.395 },
      destination: { lat: 43.653, lng: -79.395 },
      preset: "manual",
    });
    expect(alleyOnly.status).toBe("OK");
    if (alleyOnly.status === "OK") {
      expect(alleyOnly.warnings.some((w) => w.code === "NO_SIDEWALK")).toBe(false);
    }
  });

  it("emits SNAP_FAR (info) only when origin or destination snap distance exceeds 30 m", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.653, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "spine",
          u: "a",
          v: "b",
          len: 222,
          pts: [
            [43.651, -79.395],
            [43.653, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    // Origin ~40 m east (+0.0005 lng), Dest ~16 m east (+0.0002 lng)
    const farRes = await routeWalk(source, {
      origin: { lat: 43.6515, lng: -79.3945 },
      destination: { lat: 43.6525, lng: -79.3948 },
      preset: "manual",
    });
    expect(farRes.status).toBe("OK");
    if (farRes.status === "OK") {
      const snapWarns = farRes.warnings.filter((w) => w.code === "SNAP_FAR");
      expect(snapWarns).toHaveLength(1);
      expect(snapWarns[0].severity).toBe("info");
    }

    const nearRes = await routeWalk(source, {
      origin: { lat: 43.6515, lng: -79.3948 },
      destination: { lat: 43.6525, lng: -79.3948 },
      preset: "manual",
    });
    expect(nearRes.status).toBe("OK");
    if (nearRes.status === "OK") {
      expect(nearRes.warnings.some((w) => w.code === "SNAP_FAR")).toBe(false);
    }
  });

  it("emits PEAK_GRADE (info) at geometric polyline midpoint when |g| <= limit but maxG > limit", async () => {
    // L-shaped polyline: 100 m north + 100 m east -> geometric midpoint is exact corner (43.6519, -79.395)
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.6519, lng: -79.393757, z: 104 },
        c: { lat: 43.654, lng: -79.395, z: 100 },
        d: { lat: 43.6549, lng: -79.393757, z: 104 },
      },
      edges: [
        makeEdge({
          id: "peak_l",
          u: "a",
          v: "b",
          len: 200,
          gFwd: 2.0,
          maxG: 11.5,
          climbFwd: 4,
          pts: [
            [43.651, -79.395],
            [43.6519, -79.395],
            [43.6519, -79.393757],
          ],
        }),
        makeEdge({
          id: "peak_custom",
          u: "c",
          v: "d",
          len: 200,
          gFwd: 2.0,
          maxG: 8.5,
          climbFwd: 4,
          pts: [
            [43.654, -79.395],
            [43.6549, -79.395],
            [43.6549, -79.393757],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6519, lng: -79.393757 },
      preset: "manual",
    });
    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      const peak = res.warnings.find((w) => w.code === "PEAK_GRADE");
      expect(peak).toBeDefined();
      expect(peak?.severity).toBe("info");
      expect(peak?.location.lat).toBeCloseTo(43.6519, 4);
      expect(peak?.location.lng).toBeCloseTo(-79.395, 4);
    }

    const resDefaultNoPeak = await routeWalk(source, {
      origin: { lat: 43.654, lng: -79.395 },
      destination: { lat: 43.6549, lng: -79.393757 },
      preset: "manual",
    });
    expect(resDefaultNoPeak.status).toBe("OK");
    if (resDefaultNoPeak.status === "OK") {
      expect(resDefaultNoPeak.warnings.some((w) => w.code === "PEAK_GRADE")).toBe(false);
    }

    const resCustomPeak = await routeWalk(source, {
      origin: { lat: 43.654, lng: -79.395 },
      destination: { lat: 43.6549, lng: -79.393757 },
      preset: "manual",
      gradeLimitPct: 7,
    });
    expect(resCustomPeak.status).toBe("OK");
    if (resCustomPeak.status === "OK") {
      const peak = resCustomPeak.warnings.find((w) => w.code === "PEAK_GRADE");
      expect(peak).toBeDefined();
      expect(peak?.severity).toBe("info");
    }
  });

  it("emits OVER_GRADE_LIMIT (critical) in shortest mode uphill & downhill (plus STEEP_DOWNHILL downhill), never in recommended", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 111 },
        c: { lat: 43.6515, lng: -79.3935, z: 105 },
        d: { lat: 43.654, lng: -79.395, z: 100 },
        e: { lat: 43.655, lng: -79.395, z: 108 },
      },
      edges: [
        makeEdge({
          id: "over_11",
          u: "a",
          v: "b",
          len: 111,
          gFwd: 11,
          maxG: 11,
          climbFwd: 12.2,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "rec_detour_1",
          u: "a",
          v: "c",
          len: 150,
          gFwd: 3.3,
          pts: [
            [43.651, -79.395],
            [43.6515, -79.3935],
          ],
        }),
        makeEdge({
          id: "rec_detour_2",
          u: "c",
          v: "b",
          len: 150,
          gFwd: 3.3,
          pts: [
            [43.6515, -79.3935],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "over_8",
          u: "d",
          v: "e",
          len: 111,
          gFwd: 8,
          maxG: 8,
          climbFwd: 8.9,
          pts: [
            [43.654, -79.395],
            [43.655, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const upShort = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
      mode: "shortest",
    });
    expect(upShort.status).toBe("OK");
    if (upShort.status === "OK") {
      const overWarn = upShort.warnings.filter((w) => w.code === "OVER_GRADE_LIMIT");
      expect(overWarn).toHaveLength(1);
      expect(overWarn[0].severity).toBe("critical");
      expect(overWarn[0].message).toContain("exceeds grade limit (10%)");
      expect(upShort.segments[0].slopeTier).toBe("inaccessible");
      expect(upShort.warnings.some((w) => w.code === "STEEP_DOWNHILL")).toBe(false);
    }

    const downShort = await routeWalk(source, {
      origin: { lat: 43.652, lng: -79.395 },
      destination: { lat: 43.651, lng: -79.395 },
      preset: "manual",
      mode: "shortest",
    });
    expect(downShort.status).toBe("OK");
    if (downShort.status === "OK") {
      expect(downShort.warnings.find((w) => w.code === "OVER_GRADE_LIMIT")?.severity).toBe(
        "critical",
      );
      expect(downShort.warnings.find((w) => w.code === "STEEP_DOWNHILL")?.severity).toBe(
        "critical",
      );
      expect(downShort.segments[0].slopeTier).toBe("inaccessible");
    }

    const recOk = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.652, lng: -79.395 },
      preset: "manual",
      mode: "recommended",
    });
    expect(recOk.status).toBe("OK");
    if (recOk.status === "OK") {
      expect(recOk.warnings.some((w) => w.code === "OVER_GRADE_LIMIT")).toBe(false);
    }

    const custom7Short = await routeWalk(source, {
      origin: { lat: 43.654, lng: -79.395 },
      destination: { lat: 43.655, lng: -79.395 },
      preset: "manual",
      mode: "shortest",
      gradeLimitPct: 7,
    });
    expect(custom7Short.status).toBe("OK");
    if (custom7Short.status === "OK") {
      const overWarn = custom7Short.warnings.filter((w) => w.code === "OVER_GRADE_LIMIT");
      expect(overWarn).toHaveLength(1);
      expect(overWarn[0].message).toContain("exceeds grade limit (7%)");
      expect(custom7Short.segments[0].slopeTier).toBe("inaccessible");
    }
  });
});

describe("routeWalk — Elevation profile and English Steps", () => {
  it("builds elevationProfile per polyline vertex with linear z interpolation and no duplicate boundary vertices", async () => {
    // Seg 1: 3-vertex L-bend a -> mid_vertex -> b (100m + 100m = 200m total, z: 100 -> 110 -> mid_vertex must interpolate to z=105!)
    // Seg 2: 2-vertex b -> c (100m, z: 110 -> 113)
    // Snap origin halfway along a first segment? Also test snapped mid-edge start!
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.6519, lng: -79.393757, z: 110 },
        c: { lat: 43.6528, lng: -79.393757, z: 113 },
      },
      edges: [
        makeEdge({
          id: "seg1",
          u: "a",
          v: "b",
          len: 200,
          gFwd: 5,
          climbFwd: 10,
          pts: [
            [43.651, -79.395],
            [43.6519, -79.395],
            [43.6519, -79.393757],
          ],
        }),
        makeEdge({
          id: "seg2",
          u: "b",
          v: "c",
          len: 100,
          gFwd: 3,
          climbFwd: 3,
          pts: [
            [43.6519, -79.393757],
            [43.6528, -79.393757],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6528, lng: -79.393757 },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      // seg1 has 3 vertices, seg2 shares vertex 'b' so adds 1 unique vertex -> 4 total ElevationPoints!
      expect(res.elevationProfile).toHaveLength(4);
      expect(res.elevationProfile[0]).toMatchObject({ distM: 0, elevM: 100, gradePct: 5 });
      expect(res.elevationProfile[1].distM).toBeCloseTo(100, 0);
      expect(res.elevationProfile[1].elevM).toBeCloseTo(105, 1);
      expect(res.elevationProfile[1].gradePct).toBe(5);
      expect(res.elevationProfile[2]).toMatchObject({ distM: 200, elevM: 110, gradePct: 5 });
      expect(res.elevationProfile[3]).toMatchObject({ distM: 300, elevM: 113, gradePct: 3 });
    }

    // Mid-edge snap halfway along seg1 interpolates z=105 at distM=0 and z=110 at distM=100
    const snapped = await routeWalk(source, {
      origin: { lat: 43.6519, lng: -79.395 },
      destination: { lat: 43.6528, lng: -79.393757 },
      preset: "manual",
    });
    expect(snapped.status).toBe("OK");
    if (snapped.status === "OK") {
      expect(snapped.elevationProfile[0].distM).toBe(0);
      expect(snapped.elevationProfile[0].elevM).toBeCloseTo(105, 1);
      expect(snapped.elevationProfile[snapped.elevationProfile.length - 1].elevM).toBeCloseTo(
        113,
        1,
      );
    }
  });

  it("classifies <30 deg turns as straight and >=30 deg turns as left/right with depart and arrive", async () => {
    // Helper for small offset (meters north, meters east) near (43.651, -79.395)
    const ptAt = (northM: number, eastM: number): [number, number] => [
      43.651 + northM / 111_195,
      -79.395 + eastM / (111_195 * Math.cos((43.651 * Math.PI) / 180)),
    ];
    // n0 -> n1: due North (bearing 0 deg)
    // n1 -> n2: 20 deg clockwise from North (< 30 deg -> "straight")
    // n2 -> n3: +45 deg clockwise from previous (65 deg total -> delta +45 >= 30 -> "right")
    // n3 -> n4: due West (bearing 270 -> from 65 to 270 is +205 == -155 <= -30 -> "left")
    const p0 = ptAt(0, 0);
    const p1 = ptAt(100, 0);
    const p2 = ptAt(
      100 + 100 * Math.cos((20 * Math.PI) / 180),
      100 * Math.sin((20 * Math.PI) / 180),
    );
    const p3 = ptAt(
      p2[0] * 0 + 194 + 100 * Math.cos((65 * Math.PI) / 180),
      34.2 + 100 * Math.sin((65 * Math.PI) / 180),
    );
    const p4 = ptAt(194 + 42.3, 34.2 + 90.6 - 100);

    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: p0[0], lng: p0[1], z: 100 },
        n1: { lat: p1[0], lng: p1[1], z: 100 },
        n2: { lat: p2[0], lng: p2[1], z: 100 },
        n3: { lat: p3[0], lng: p3[1], z: 100 },
        n4: { lat: p4[0], lng: p4[1], z: 100 },
      },
      edges: [
        makeEdge({ id: "s0", u: "n0", v: "n1", len: 100, name: "St A", pts: [p0, p1] }),
        makeEdge({ id: "s1", u: "n1", v: "n2", len: 100, name: "St B", pts: [p1, p2] }),
        makeEdge({ id: "s2", u: "n2", v: "n3", len: 100, name: "St C", pts: [p2, p3] }),
        makeEdge({ id: "s3", u: "n3", v: "n4", len: 100, name: "St D", pts: [p3, p4] }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: p0[0], lng: p0[1] },
      destination: { lat: p4[0], lng: p4[1] },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      expect(res.steps.map((s) => s.maneuver)).toEqual(["depart", "right", "left", "arrive"]);
      // St B bends only 20 deg, so it is merged into the depart step.
      expect(res.steps[0].instruction).toBe("Depart on St A");
      expect(res.steps[1].instruction).toMatch(/^Turn right onto St C$/);
      expect(res.steps[2].instruction).toMatch(/^Turn left onto St D$/);
      expect(res.steps[3].distanceM).toBe(0);
    }
  });

  it("separates crosswalks into standalone Steps with APS phrasing when present and precedes leading crosswalk with depart", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.6512, lng: -79.395, z: 100 },
        c: { lat: 43.652, lng: -79.395, z: 100 },
        d: { lat: 43.6522, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "cw_aps",
          u: "a",
          v: "b",
          len: 22,
          name: "Queen St",
          sw: "crosswalk",
          aps: true,
          pts: [
            [43.651, -79.395],
            [43.6512, -79.395],
          ],
        }),
        makeEdge({
          id: "short_after_cw",
          u: "b",
          v: "c",
          len: 15,
          name: "path",
          sw: "both",
          pts: [
            [43.6512, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "cw_no_aps",
          u: "c",
          v: "d",
          len: 22,
          name: "Spadina Ave",
          sw: "crosswalk",
          aps: false,
          pts: [
            [43.652, -79.395],
            [43.6522, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6522, lng: -79.395 },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      // Leading crosswalk emits 0 m depart, then cw_aps (APS noted), then unnamed <20m does NOT merge into crosswalk, then cw_no_aps (no APS), then arrive
      expect(res.steps.map((s) => s.maneuver)).toEqual([
        "depart",
        "crosswalk",
        "straight",
        "crosswalk",
        "arrive",
      ]);
      expect(res.steps[1].instruction).toBe("Cross Queen St via crosswalk");
      expect(res.segments[0].flags.apsSignal).toBe(true);
    }

    // Fallback pipeline crosswalk name "crosswalk" must not produce redundant "Cross crosswalk via crosswalk"
    const fallbackCwTile: GraphTile = {
      tileId: "r1_c0",
      nodes: {
        x1: { lat: 43.67, lng: -79.395, z: 100 },
        x2: { lat: 43.6702, lng: -79.395, z: 100 },
      },
      edges: [
        makeEdge({
          id: "cw_fallback_name",
          u: "x1",
          v: "x2",
          len: 22,
          name: "crosswalk",
          sw: "crosswalk",
          aps: true,
          pts: [
            [43.67, -79.395],
            [43.6702, -79.395],
          ],
        }),
      ],
    };
    const fallbackRes = await routeWalk(createFixtureSource({ r1_c0: fallbackCwTile }).source, {
      origin: { lat: 43.67, lng: -79.395 },
      destination: { lat: 43.6702, lng: -79.395 },
      preset: "manual",
    });
    expect(fallbackRes.status).toBe("OK");
    if (fallbackRes.status === "OK") {
      expect(fallbackRes.steps[1].instruction).toMatch(/^Cross via crosswalk$/);
    }
  });

  it("merges consecutive same-street segments and absorbs <20 m unnamed segments while keeping >=20 m unnamed separate", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        a: { lat: 43.651, lng: -79.395, z: 100 },
        b: { lat: 43.652, lng: -79.395, z: 102.38 },
        c: { lat: 43.653, lng: -79.395, z: 104.76 },
        d: { lat: 43.65315, lng: -79.395, z: 104.76 },
        e: { lat: 43.6533, lng: -79.395, z: 104.76 },
        f: { lat: 43.6536, lng: -79.395, z: 104.76 },
      },
      edges: [
        makeEdge({
          id: "baldwin_1",
          u: "a",
          v: "b",
          len: 140,
          name: "Baldwin St",
          gFwd: 1.7,
          climbFwd: 2.38,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "baldwin_2",
          u: "b",
          v: "c",
          len: 140,
          name: "Baldwin St",
          gFwd: 1.7,
          climbFwd: 2.38,
          pts: [
            [43.652, -79.395],
            [43.653, -79.395],
          ],
        }),
        makeEdge({
          id: "unnamed_short",
          u: "c",
          v: "d",
          len: 15,
          name: "",
          pts: [
            [43.653, -79.395],
            [43.65315, -79.395],
          ],
        }),
        makeEdge({
          id: "path_short",
          u: "d",
          v: "e",
          len: 15,
          name: "path",
          pts: [
            [43.65315, -79.395],
            [43.6533, -79.395],
          ],
        }),
        makeEdge({
          id: "path_long",
          u: "e",
          v: "f",
          len: 30,
          name: "path",
          pts: [
            [43.6533, -79.395],
            [43.6536, -79.395],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const res = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.6536, lng: -79.395 },
      preset: "manual",
    });

    expect(res.status).toBe("OK");
    if (res.status === "OK") {
      // Baldwin (140+140=280) absorbs "" (15m) and "path" (15m) -> 310 m; "path" (30m) remains separate; then arrive
      expect(res.steps.map((s) => s.maneuver)).toEqual(["depart", "straight", "arrive"]);
      expect(res.steps[0].distanceM).toBeCloseTo(310, 5);
      expect(res.steps[0].instruction).toBe("Depart on Baldwin St");
      expect(res.steps[1].distanceM).toBeCloseTo(30, 5);

      const stepTotalDist = res.steps.reduce((acc, s) => acc + s.distanceM, 0);
      const stepTotalDur = res.steps.reduce((acc, s) => acc + s.durationSec, 0);
      expect(stepTotalDist).toBeCloseTo(res.summary.distanceM, 5);
      expect(stepTotalDur).toBeCloseTo(res.summary.durationSec, 5);
    }
  });

  it("formats all 5 step grade descriptors (flat / gentle / steep / very steep / inaccessible) including lowered gradeLimitPct", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        n0: { lat: 43.651, lng: -79.395, z: 100 },
        n1: { lat: 43.652, lng: -79.395, z: 101.5 },
        n2: { lat: 43.652, lng: -79.394, z: 105 },
        n3: { lat: 43.653, lng: -79.394, z: 111.5 },
        n4: { lat: 43.653, lng: -79.393, z: 121 },
        n5: { lat: 43.654, lng: -79.393, z: 132 },
      },
      edges: [
        makeEdge({
          id: "st_flat",
          u: "n0",
          v: "n1",
          len: 100,
          name: "St One",
          gFwd: 1.5,
          pts: [
            [43.651, -79.395],
            [43.652, -79.395],
          ],
        }),
        makeEdge({
          id: "st_gentle",
          u: "n1",
          v: "n2",
          len: 100,
          name: "St Two",
          gFwd: 3.5,
          pts: [
            [43.652, -79.395],
            [43.652, -79.394],
          ],
        }),
        makeEdge({
          id: "st_steep",
          u: "n2",
          v: "n3",
          len: 100,
          name: "St Three",
          gFwd: 6.5,
          pts: [
            [43.652, -79.394],
            [43.653, -79.394],
          ],
        }),
        makeEdge({
          id: "st_very_steep",
          u: "n3",
          v: "n4",
          len: 100,
          name: "St Four",
          gFwd: 9.5,
          pts: [
            [43.653, -79.394],
            [43.653, -79.393],
          ],
        }),
        makeEdge({
          id: "st_inacc",
          u: "n4",
          v: "n5",
          len: 100,
          name: "St Five",
          gFwd: 11,
          pts: [
            [43.653, -79.393],
            [43.654, -79.393],
          ],
        }),
      ],
    };
    const { source } = createFixtureSource({ r0_c0: tile });

    const defaultRes = await routeWalk(source, {
      origin: { lat: 43.651, lng: -79.395 },
      destination: { lat: 43.654, lng: -79.393 },
      preset: "manual",
      mode: "shortest",
    });
    expect(defaultRes.status).toBe("OK");
    if (defaultRes.status === "OK") {
      // The sentence carries no distance or grade; they stay structured on the step.
      expect(defaultRes.steps.slice(0, 5).map((s) => s.instruction)).toEqual([
        "Depart on St One",
        "Turn right onto St Two",
        "Turn left onto St Three",
        "Turn right onto St Four",
        "Turn left onto St Five",
      ]);
      expect(defaultRes.steps.slice(0, 5).map((s) => s.maxGradePct)).toEqual([
        1.5, 3.5, 6.5, 9.5, 11,
      ]);
      expect(defaultRes.steps[0].distanceM).toBeCloseTo(100, 5);
    }
  });
});

describe("routeNearbyPlaces and toNearbyWalkSummary", () => {
  it("maps OK (counting STAIR_SUSPECTED warnings) and non-OK WalkRouteResult states", () => {
    const okResult: WalkRouteResult = {
      status: "OK",
      summary: {
        distanceM: 250,
        durationSec: 300,
        maxAbsGradePct: 4.2,
        totalClimbM: 3.5,
        totalDescentM: 1.0,
        snapOriginM: 5,
        snapDestM: 8,
        apsCrossingCount: 1,
      },
      segments: [],
      elevationProfile: [],
      steps: [],
      warnings: [
        {
          code: "STAIR_SUSPECTED",
          severity: "critical",
          message: "Stairs ahead",
          location: { lat: 43.65, lng: -79.39 },
        },
        {
          code: "PEAK_GRADE",
          severity: "info",
          message: "Short steep spot",
          location: { lat: 43.65, lng: -79.39 },
        },
        {
          code: "STAIR_SUSPECTED",
          severity: "critical",
          message: "More stairs",
          location: { lat: 43.651, lng: -79.39 },
        },
      ],
    };

    expect(toNearbyWalkSummary(okResult)).toEqual({
      status: "OK",
      distanceM: 250,
      durationSec: 300,
      maxAbsGradePct: 4.2,
      totalClimbM: 3.5,
      stairWarningCount: 2,
    });
    expect(
      toNearbyWalkSummary({
        status: "UNROUTABLE_UNDER_PRESET",
        reason: "SLOPE_LIMIT_EXCEEDED",
        diagnostic: { minRequiredGradePct: 11, blockingWarnings: [] },
      }),
    ).toEqual({ status: "UNROUTABLE_UNDER_PRESET" });
    expect(toNearbyWalkSummary({ status: "OUT_OF_COVERAGE", nearestNodeDistM: 500 })).toEqual({
      status: "OUT_OF_COVERAGE",
    });
    expect(toNearbyWalkSummary({ status: "DISCONNECTED" })).toEqual({ status: "DISCONNECTED" });
  });

  it("routes multiple destinations using cached shared tiles without redundant fetches", async () => {
    const tile: GraphTile = {
      tileId: "r0_c0",
      nodes: {
        o: { lat: 43.652, lng: -79.395, z: 100 },
        stair_dest: { lat: 43.653, lng: -79.395, z: 102 },
        steep_dest: { lat: 43.651, lng: -79.395, z: 112 },
        med_dest: { lat: 43.652, lng: -79.396, z: 107.5 },
      },
      edges: [
        makeEdge({
          id: "ok_stairs",
          u: "o",
          v: "stair_dest",
          len: 120,
          gFwd: 1.67,
          maxG: 2.0,
          climbFwd: 2,
          stairs: true,
          pts: [
            [43.652, -79.395],
            [43.653, -79.395],
          ],
        }),
        makeEdge({
          id: "too_steep",
          u: "o",
          v: "steep_dest",
          len: 115,
          gFwd: 10.4,
          maxG: 10.4,
          climbFwd: 12,
          pts: [
            [43.652, -79.395],
            [43.651, -79.395],
          ],
        }),
        makeEdge({
          id: "med_steep",
          u: "o",
          v: "med_dest",
          len: 100,
          gFwd: 7.5,
          maxG: 7.5,
          climbFwd: 7.5,
          pts: [
            [43.652, -79.395],
            [43.652, -79.396],
          ],
        }),
      ],
    };
    const { source, fetchTile } = createFixtureSource({ r0_c0: tile });

    const summaries = await routeNearbyPlaces(
      source,
      { lat: 43.652, lng: -79.395 },
      [
        { id: "p_stairs", location: { lat: 43.653, lng: -79.395 } },
        { id: "p_steep", location: { lat: 43.651, lng: -79.395 } },
        { id: "p_med", location: { lat: 43.652, lng: -79.396 } },
        { id: "p_far", location: { lat: 43.652, lng: -79.38 } },
      ],
      "manual",
    );

    expect(summaries.p_stairs.status).toBe("OK");
    expect(summaries.p_stairs.distanceM).toBeCloseTo(120, 5);
    expect(summaries.p_stairs.totalClimbM).toBeCloseTo(2, 1);
    expect(summaries.p_stairs.stairWarningCount).toBe(1);
    expect(summaries.p_steep).toEqual({ status: "UNROUTABLE_UNDER_PRESET" });
    expect(summaries.p_med.status).toBe("OK");
    expect(summaries.p_far).toEqual({ status: "OUT_OF_COVERAGE" });
    expect(fetchTile).toHaveBeenCalledTimes(1);

    const loweredSummaries = await routeNearbyPlaces(
      source,
      { lat: 43.652, lng: -79.395 },
      [{ id: "p_med", location: { lat: 43.652, lng: -79.396 } }],
      "manual",
      { gradeLimitPct: 7 },
    );
    expect(loweredSummaries.p_med).toEqual({ status: "UNROUTABLE_UNDER_PRESET" });
  });
});
