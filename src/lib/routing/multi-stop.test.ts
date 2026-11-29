import { describe, expect, it } from "vitest";
import { routeWalk } from "@/lib/routing";
import { createTileSource } from "@/lib/tiles";
import { firstFailedLeg, joinWalkLegs, type OkWalkRoute } from "./multi-stop";
import type { GraphEdge, GraphTile, LatLng, TileIndex } from "./types";

// A St runs north from n0 to n3 (about 111 m per block, rising 1 m per block); B St turns east at n3.
const N = {
  n0: { lat: 43.651, lng: -79.39 },
  n1: { lat: 43.652, lng: -79.39 },
  n2: { lat: 43.653, lng: -79.39 },
  n3: { lat: 43.654, lng: -79.39 },
  n4: { lat: 43.654, lng: -79.388 },
} satisfies Record<string, LatLng>;

const edge = (id: string, name: string, u: keyof typeof N, v: keyof typeof N, len: number) =>
  ({
    id,
    u,
    v,
    len,
    name,
    sw: "both",
    gFwd: 0.9,
    maxG: 0.9,
    climbFwd: 1,
    climbRev: 0,
    stairs: false,
    aps: false,
    trail: false,
    laneway: false,
    pts: [
      [N[u].lat, N[u].lng],
      [N[v].lat, N[v].lng],
    ],
  }) satisfies GraphEdge;

const tile: GraphTile = {
  tileId: "r0_c0",
  nodes: Object.fromEntries(
    Object.entries(N).map(([id, p], i) => [id, { ...p, z: 100 + Math.min(i, 3) }]),
  ),
  edges: [
    edge("a1", "A St", "n0", "n1", 111.2),
    edge("a2", "A St", "n1", "n2", 111.2),
    edge("a3", "A St", "n2", "n3", 111.2),
    edge("b1", "B St", "n3", "n4", 160.9),
  ],
};

const index: TileIndex = {
  version: "test",
  origin: { lat: 43.65, lng: -79.4 },
  tileSizeDeg: { lat: 0.018, lng: 0.025 },
  tiles: { r0_c0: { nodes: 5, edges: 4, bytes: 1 } },
};
const source = createTileSource(index, async () => tile);

async function leg(from: LatLng, to: LatLng): Promise<OkWalkRoute> {
  const r = await routeWalk(source, { origin: from, destination: to, preset: "manual" });
  if (r.status !== "OK") throw new Error(`leg is ${r.status}`);
  return r;
}

const maneuvers = (r: OkWalkRoute) => r.steps.map((s) => s.maneuver);
const instructions = (r: OkWalkRoute) => r.steps.map((s) => s.instruction);

describe("joinWalkLegs", () => {
  it("returns a single leg unchanged", async () => {
    const one = await leg(N.n0, N.n2);
    expect(joinWalkLegs([one], [], "manual")).toBe(one);
  });

  it("joins two legs: segments follow each other and the numbers add up", async () => {
    const a = await leg(N.n0, N.n2);
    const b = await leg(N.n2, N.n4);
    const joined = joinWalkLegs([a, b], ["Stop"], "manual");

    expect(joined.segments).toHaveLength(a.segments.length + b.segments.length);
    expect(joined.segments.map((s) => s.streetName)).toEqual(["A St", "A St", "A St", "B St"]);
    expect(joined.summary.distanceM).toBeCloseTo(a.summary.distanceM + b.summary.distanceM);
    expect(joined.summary.durationSec).toBeCloseTo(a.summary.durationSec + b.summary.durationSec);
    expect(joined.summary.totalClimbM).toBeCloseTo(a.summary.totalClimbM + b.summary.totalClimbM);
    expect(joined.summary.totalDescentM).toBeCloseTo(
      a.summary.totalDescentM + b.summary.totalDescentM,
    );
    expect(joined.summary.maxAbsGradePct).toBe(
      Math.max(a.summary.maxAbsGradePct, b.summary.maxAbsGradePct),
    );
    expect(joined.summary.snapOriginM).toBe(a.summary.snapOriginM);
    expect(joined.summary.snapDestM).toBe(b.summary.snapDestM);
    expect(joined.warnings).toEqual([...a.warnings, ...b.warnings]);
  });

  it("keeps each leg's own distance and time, and leaves single routes without legs", async () => {
    const a = await leg(N.n0, N.n2);
    const b = await leg(N.n2, N.n4);
    const joined = joinWalkLegs([a, b], ["Stop"], "manual");
    expect(joined.legs).toEqual([
      { distanceM: a.summary.distanceM, durationSec: a.summary.durationSec },
      { distanceM: b.summary.distanceM, durationSec: b.summary.durationSec },
    ]);
    expect(a.legs).toBeUndefined();
  });

  it("makes one continuous elevation profile with no repeated point at the stop", async () => {
    const a = await leg(N.n0, N.n2);
    const b = await leg(N.n2, N.n4);
    const { elevationProfile: p, summary } = joinWalkLegs([a, b], ["Stop"], "manual");

    expect(p).toHaveLength(a.elevationProfile.length + b.elevationProfile.length - 1);
    expect(p[0].distM).toBe(0);
    expect(p.at(-1)!.distM).toBeCloseTo(summary.distanceM);
    for (let i = 1; i < p.length; i++) expect(p[i].distM).toBeGreaterThan(p[i - 1].distM);
  });

  it("puts 'Arrive at <stop>' in the steps and turns at a stop on the corner", async () => {
    const a = await leg(N.n0, N.n3);
    const b = await leg(N.n3, N.n4);
    const joined = joinWalkLegs([a, b], ["Corner Cafe"], "manual");

    expect(maneuvers(joined)).toEqual(["depart", "arrive", "right", "arrive"]);
    expect(instructions(joined)[1]).toBe("Arrive at Corner Cafe");
    expect(instructions(joined)[2]).toMatch(/^Turn right onto B St for 161 m/);
    expect(instructions(joined).at(-1)).toBe("Arrive at destination");
    // Distances of the walking steps cover the whole trip.
    const walked = joined.steps.reduce((t, s) => t + s.distanceM, 0);
    expect(walked).toBeCloseTo(joined.summary.distanceM);
  });

  it("does not invent a turn when the walk goes straight on after a stop", async () => {
    const a = await leg(N.n0, N.n1);
    const b = await leg(N.n1, N.n3);
    const joined = joinWalkLegs([a, b], ["Mid Stop"], "manual");

    expect(maneuvers(joined)).toEqual(["depart", "arrive", "straight", "arrive"]);
    expect(instructions(joined)[2]).toMatch(/^Continue on A St for 222 m/);
  });

  it("joins three legs with both stops in order", async () => {
    const a = await leg(N.n0, N.n1);
    const b = await leg(N.n1, N.n3);
    const c = await leg(N.n3, N.n4);
    const joined = joinWalkLegs([a, b, c], ["First", "Second"], "manual");

    expect(instructions(joined).filter((t) => t.startsWith("Arrive"))).toEqual([
      "Arrive at First",
      "Arrive at Second",
      "Arrive at destination",
    ]);
    expect(maneuvers(joined)).toEqual([
      "depart",
      "arrive",
      "straight",
      "arrive",
      "right",
      "arrive",
    ]);
    expect(joined.summary.distanceM).toBeCloseTo(
      a.summary.distanceM + b.summary.distanceM + c.summary.distanceM,
    );
    expect(joined.segments).toHaveLength(a.segments.length + b.segments.length + c.segments.length);
  });

  it("keeps edge ids unique when a trip walks the same edge twice", async () => {
    const out = await leg(N.n0, N.n2);
    const back = await leg(N.n2, N.n0);
    const joined = joinWalkLegs([out, back], ["Turnaround"], "manual");
    const ids = joined.segments.map((s) => s.edgeId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("firstFailedLeg", () => {
  it("is null when every leg has a route", async () => {
    expect(firstFailedLeg([await leg(N.n0, N.n1), await leg(N.n1, N.n2)])).toBeNull();
  });

  it("names the failed middle leg (1-based) with the router's answer", async () => {
    const far = { lat: 43.7, lng: -79.5 };
    const results = await Promise.all(
      [
        [N.n0, N.n1],
        [N.n1, far],
        [far, N.n3],
      ].map(([from, to]) => routeWalk(source, { origin: from, destination: to, preset: "manual" })),
    );
    const failed = firstFailedLeg(results);
    expect(failed?.leg).toBe(2);
    expect(failed?.result.status).toBe("OUT_OF_COVERAGE");
  });
});
