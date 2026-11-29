import { describe, expect, it } from "vitest";
import type {
  GraphEdge,
  GraphNode,
  TileIndex,
  TileSource,
  WalkRouteRequest,
  WalkRouteResult,
  WalkRouteSegment,
  WalkWarning,
} from "@/lib/routing/types";
import { cn } from "@/lib/utils";

describe("project workspace smoke checks", () => {
  it("merges Tailwind classes cleanly", () => {
    expect(cn("px-2 py-1", "px-4")).toBe("py-1 px-4");
  });

  it("validates routing contract shapes", async () => {
    const index: TileIndex = {
      version: "2026-11-27+2026-11-28",
      origin: { lat: 43.65, lng: -79.47 },
      tileSizeDeg: { lat: 0.018, lng: 0.025 },
      tiles: {
        r0_c0: { nodes: 2, edges: 1, bytes: 256 },
      },
    };

    const node: GraphNode = {
      lat: 43.67,
      lng: -79.38,
      z: 110.3,
      edgeTiles: ["r0_c0", "r0_c1"],
    };

    const edge: GraphEdge = {
      id: "12345:0",
      u: "n1",
      v: "n2",
      len: 120.5,
      name: "Bloor St E",
      sw: "both",
      gFwd: 1.5,
      maxG: 3.2,
      climbFwd: 2.1,
      climbRev: 0.3,
      stairs: false,
      aps: true,
      trail: false,
      laneway: false,
      pts: [
        [43.67, -79.38],
        [43.671, -79.38],
      ],
    };

    const source: TileSource = {
      index,
      getTile: async (id) =>
        id === "r0_c0" ? { tileId: id, nodes: { n1: node }, edges: [edge] } : null,
    };

    const req: WalkRouteRequest = {
      origin: { lat: 43.6532, lng: -79.3832 },
      destination: { lat: 43.6629, lng: -79.3957 },
      preset: "manual",
      mode: "recommended",
    };

    const segment: WalkRouteSegment = {
      edgeId: edge.id,
      streetName: edge.name,
      points: edge.pts,
      lengthM: edge.len,
      gradePct: edge.gFwd,
      maxGradePct: edge.maxG,
      slopeTier: "flat",
      sidewalk: edge.sw,
      flags: {
        stairsSuspected: false,
        apsSignal: true,
        unpavedPossible: false,
      },
    };

    const warnings: WalkWarning[] = [
      {
        code: "PEAK_GRADE",
        severity: "info",
        message: "Short 5m peak slope",
        location: { lat: 43.67, lng: -79.38 },
      },
      {
        code: "OVER_GRADE_LIMIT",
        severity: "critical",
        message: "Exceeds preset limit",
        location: { lat: 43.67, lng: -79.38 },
      },
    ];

    const outOfCoverage: WalkRouteResult = {
      status: "OUT_OF_COVERAGE",
      nearestNodeDistM: null,
    };

    const disconnected: WalkRouteResult = {
      status: "DISCONNECTED",
    };

    const unroutable: WalkRouteResult = {
      status: "UNROUTABLE_UNDER_PRESET",
      reason: "SLOPE_LIMIT_EXCEEDED",
      diagnostic: {
        minRequiredGradePct: 9.2,
        blockingWarnings: ["Hill exceeds 8.33%"],
      },
    };

    expect(req.preset).toBe("manual");
    expect(outOfCoverage.status).toBe("OUT_OF_COVERAGE");
    expect(disconnected.status).toBe("DISCONNECTED");
    expect(unroutable.diagnostic.minRequiredGradePct).toBe(9.2);
    expect(segment.flags.unpavedPossible).toBe(false);
    expect(warnings).toHaveLength(2);
    expect(await source.getTile("r0_c0")).not.toBeNull();
  });
});
