import { describe, expect, it, vi } from "vitest";
import { routeWalk } from "@/lib/routing";
import { createTileSource } from "@/lib/tiles";
import type { DirectedEdge } from "./graph";
import { PRESETS } from "./presets";
import {
  DEFAULT_ROUTE_OPTIONS,
  optionEdgeCost,
  overallLimitPct,
  summarizeOptions,
  type RouteOptions,
} from "./route-options";
import type { GraphEdge, GraphTile, TileIndex } from "./types";

const preset = PRESETS.manual;
const opts = (o: Partial<RouteOptions> = {}): RouteOptions => ({ ...DEFAULT_ROUTE_OPTIONS, ...o });
const edge = (o: Partial<DirectedEdge> = {}): DirectedEdge => ({
  edgeId: "e",
  from: "a",
  to: "b",
  len: 100,
  name: "",
  sw: "both",
  gradePct: 0,
  maxG: 0,
  climbM: 0,
  descentM: 0,
  stairs: false,
  aps: false,
  trail: false,
  laneway: false,
  points: [],
  ...o,
});

describe("optionEdgeCost", () => {
  it("blocks uphill and downhill separately", () => {
    const o = opts({ maxUpPct: 3, maxDownPct: 8 });
    expect(optionEdgeCost(edge({ gradePct: 4 }), preset, o)).toBeNull();
    expect(optionEdgeCost(edge({ gradePct: -4 }), preset, o)).not.toBeNull();
    expect(optionEdgeCost(edge({ gradePct: -9 }), preset, o)).toBeNull();
  });
  it("forbids stairs only when asked to avoid them", () => {
    const stairs = edge({ stairs: true });
    expect(optionEdgeCost(stairs, preset, opts({ avoidStairs: true }))).toBeNull();
    expect(optionEdgeCost(stairs, preset, opts({ avoidStairs: false }))).not.toBeNull();
  });
  it("prefers: shortest is length, gentle punishes grade, sidewalk punishes missing sidewalks", () => {
    const flat = edge();
    const hill = edge({ gradePct: 4 });
    expect(optionEdgeCost(hill, preset, opts({ prefer: "shortest" }))).toBe(100);
    const gentle = (e: DirectedEdge) => optionEdgeCost(e, preset, opts({ prefer: "gentle" }))!;
    const plain = (e: DirectedEdge) => optionEdgeCost(e, preset, opts({ prefer: "underground" }))!;
    expect(gentle(hill)).toBeGreaterThan(plain(hill));
    expect(gentle(flat)).toBe(plain(flat));
    const none = edge({ sw: "none" });
    expect(optionEdgeCost(none, preset, opts({ prefer: "sidewalk" }))).toBeCloseTo(4 * plain(none));
  });
  it("clamps the overall limit to the 10% safety limit", () => {
    expect(overallLimitPct(opts({ maxUpPct: 30, maxDownPct: 5 }))).toBe(10);
    expect(overallLimitPct(opts({ maxUpPct: 3, maxDownPct: 5 }))).toBe(5);
  });
});

describe("summarizeOptions", () => {
  it("states the chosen limits, preference and avoids", () => {
    expect(summarizeOptions(DEFAULT_ROUTE_OPTIONS)).toEqual({
      slopes: "Up to 10% uphill and 10% downhill",
      chips: ["Sidewalks only", "No stairs"],
    });
    expect(
      summarizeOptions(
        opts({
          maxUpPct: 4.5,
          maxDownPct: 6,
          prefer: "gentle",
          avoidStairs: false,
          avoidRoadWork: true,
          avoidCurbs: true,
        }),
      ),
    ).toEqual({
      slopes: "Up to 4.5% uphill and 6% downhill",
      chips: ["Gentlest slopes", "No road work", "No raised curbs"],
    });
  });
});

// n1 -> n2 directly (100 m, 3% up, optionally stairs), or the long flat way round via n3 (2 x 150 m).
function source(direct: Partial<GraphEdge>) {
  const e = (
    x: Partial<GraphEdge> & Pick<GraphEdge, "id" | "u" | "v" | "len" | "pts">,
  ): GraphEdge => ({
    name: "St",
    sw: "both",
    gFwd: 0,
    maxG: 0,
    climbFwd: 0,
    climbRev: 0,
    stairs: false,
    aps: false,
    trail: false,
    laneway: false,
    ...x,
  });
  const p1: [number, number] = [43.651, -79.395];
  const p2: [number, number] = [43.6519, -79.395];
  const p3: [number, number] = [43.6515, -79.3935];
  const tile: GraphTile = {
    tileId: "r0_c0",
    nodes: {
      n1: { lat: p1[0], lng: p1[1], z: 80 },
      n2: { lat: p2[0], lng: p2[1], z: 83 },
      n3: { lat: p3[0], lng: p3[1], z: 80 },
    },
    edges: [
      e({ id: "direct", u: "n1", v: "n2", len: 100, pts: [p1, p2], ...direct }),
      e({ id: "a", u: "n1", v: "n3", len: 150, pts: [p1, p3] }),
      e({ id: "b", u: "n3", v: "n2", len: 150, pts: [p3, p2] }),
    ],
  };
  const index: TileIndex = {
    version: "t",
    origin: { lat: 43.65, lng: -79.4 },
    tileSizeDeg: { lat: 0.018, lng: 0.025 },
    tiles: { r0_c0: { nodes: 3, edges: 3, bytes: 1 } },
  };
  return createTileSource(
    index,
    vi.fn(async () => tile),
  );
}
const ends = {
  origin: { lat: 43.651, lng: -79.395 },
  destination: { lat: 43.6519, lng: -79.395 },
  preset: "manual" as const,
};
const ids = async (src: ReturnType<typeof source>, o?: RouteOptions) => {
  const r = await routeWalk(src, { ...ends, options: o });
  return r.status === "OK" ? r.segments.map((s) => s.edgeId) : r.status;
};

describe("routeWalk with options", () => {
  it("takes the short hill by default and the flat detour once max uphill drops below it", async () => {
    const src = source({ gFwd: 3 });
    expect(await ids(src, opts({ prefer: "underground" }))).toEqual(["direct"]);
    expect(await ids(src, opts({ prefer: "underground", maxUpPct: 2 }))).toEqual(["a", "b"]);
  });
  it("does not apply the max uphill to the downhill direction", async () => {
    const r = await routeWalk(source({ gFwd: 3 }), {
      origin: ends.destination,
      destination: ends.origin,
      preset: "manual",
      options: opts({ prefer: "underground", maxUpPct: 2 }),
    });
    expect(r.status === "OK" && r.segments.map((s) => s.edgeId)).toEqual(["direct"]);
  });
  it("avoid stairs forbids a stair edge that the default would still cross", async () => {
    const src = source({ stairs: true });
    const flat = opts({ avoidStairs: false, prefer: "shortest" });
    expect(await ids(src, flat)).toEqual(["direct"]);
    expect(await ids(src, opts({ prefer: "shortest" }))).toEqual(["a", "b"]);
  });
  it("shortest preference beats the slope-weighted default on length", async () => {
    const src = source({ gFwd: 3 });
    expect(await ids(src, opts({ prefer: "shortest", maxUpPct: 5 }))).toEqual(["direct"]);
  });
  it("without options the request behaves as before", async () => {
    expect(await ids(source({ gFwd: 3 }))).toEqual(["direct"]);
  });
});

describe("routeWalk avoiding road work", () => {
  // A zone along the direct edge.
  const zone: [number, number][] = [
    [43.651, -79.395],
    [43.6519, -79.395],
  ];
  const run = (workZones?: [number, number][][]) =>
    routeWalk(source({}), {
      ...ends,
      options: opts({ prefer: "shortest", avoidRoadWork: true }),
      workZones,
    });

  it("detours around a reported zone", async () => {
    const r = await run([zone]);
    expect(r.status === "OK" && r.segments.map((s) => s.edgeId)).toEqual(["a", "b"]);
    expect(r.status === "OK" && r.roadWork).toBe("checked");
  });
  it("says so when the data could not be loaded", async () => {
    const r = await run(undefined);
    expect(r.status === "OK" && r.segments.map((s) => s.edgeId)).toEqual(["direct"]);
    expect(r.status === "OK" && r.roadWork).toBe("unavailable");
  });
});
