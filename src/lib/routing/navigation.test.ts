import { describe, expect, it } from "vitest";
import { haversineM } from "./geo";
import {
  advanceNavigation,
  buildNavLine,
  MAX_FIX_ACCURACY_M,
  OFF_ROUTE_FIXES,
  REROUTE_COOLDOWN_MS,
  shouldReroute,
  startProgress,
  type NavLine,
  type NavProgress,
  type OkWalkRoute,
  type PositionFix,
} from "./navigation";
import type { LatLng, WalkRouteSegment, WalkStep } from "./types";

const M_PER_DEG_LAT = 111_194.9;
const ORIGIN: LatLng = { lat: 43.67, lng: -79.39 };
/** A point `northM` metres north and `eastM` metres east of ORIGIN. */
const at = (northM: number, eastM = 0): LatLng => ({
  lat: ORIGIN.lat + northM / M_PER_DEG_LAT,
  lng: ORIGIN.lng + eastM / (M_PER_DEG_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180)),
});

const fix = (p: LatLng, accuracyM: number | null = 5): PositionFix => ({ ...p, accuracyM });

/** Segments of `lengths` metres going north from ORIGIN, with one step per entry of `stepEdges`. */
function route(lengths: number[], stepEdges: number[], legEdges: number[] = []): OkWalkRoute {
  let y = 0;
  const segments: WalkRouteSegment[] = lengths.map((len, i) => {
    const a = at(y);
    const b = at((y += len));
    return {
      edgeId: `e${i}`,
      streetName: "Test St",
      points: [
        [a.lat, a.lng],
        [b.lat, b.lng],
      ],
      lengthM: len,
      gradePct: 1,
      maxGradePct: 1,
      slopeTier: "flat",
      sidewalk: "both",
      flags: { stairsSuspected: false, apsSignal: false, unpavedPossible: false },
    };
  });
  const dist = (edges: number) => lengths.slice(0, edges).reduce((m, x) => m + x, 0);
  let from = 0;
  const steps: WalkStep[] = stepEdges.map((n) => {
    const d = dist(from + n) - dist(from);
    from += n;
    return {
      instruction: "Continue",
      maneuver: "straight",
      distanceM: d,
      durationSec: d * 1.2,
      maxGradePct: 1,
      location: at(dist(from)),
    };
  });
  steps.push({
    instruction: "Arrive at destination",
    maneuver: "arrive",
    distanceM: 0,
    durationSec: 0,
    maxGradePct: 0,
    location: at(y),
  });
  let legFrom = 0;
  const legs = legEdges.map((n) => {
    const d = dist(legFrom + n) - dist(legFrom);
    legFrom += n;
    return { distanceM: d, durationSec: d * 1.2 };
  });
  return {
    status: "OK",
    summary: {
      distanceM: y,
      durationSec: y * 1.2,
      maxAbsGradePct: 1,
      totalClimbM: 0,
      totalDescentM: 0,
      snapOriginM: 0,
      snapDestM: 0,
      apsCrossingCount: 0,
    },
    segments,
    elevationProfile: [],
    steps,
    warnings: [],
    ...(legs.length && { legs }),
  };
}

/** Four 100 m edges, three steps (200 m, 100 m, 100 m). */
const simple = () => buildNavLine(route([100, 100, 100, 100], [2, 1, 1]));

function walk(line: NavLine, fixes: PositionFix[]): NavProgress[] {
  const out: NavProgress[] = [];
  let p = startProgress(line);
  for (const f of fixes) out.push((p = advanceNavigation(line, p, f)));
  return out;
}

describe("buildNavLine", () => {
  it("measures the line and the step ends", () => {
    const line = simple();
    expect(line.totalM).toBeGreaterThan(395);
    expect(line.totalM).toBeLessThan(405);
    expect(line.stepEndsM).toHaveLength(3);
    expect(line.stepEndsM[0]).toBeCloseTo(line.totalM / 2, 0);
    expect(line.stepEndsM[2]).toBe(line.totalM);
  });
});

describe("advanceNavigation", () => {
  it("projects onto the route and reports progress, remaining distance and step", () => {
    const line = simple();
    const [p] = walk(line, [fix(at(50, 3))]);
    expect(p.alongM).toBeCloseTo(50, 0);
    expect(p.offRouteM).toBeCloseTo(3, 0);
    expect(p.stepIndex).toBe(0);
    expect(p.stepProgress).toBeCloseTo(0.25, 1);
    expect(p.remainingM).toBeCloseTo(line.totalM - 50, 0);
    expect(p.remainingSec).toBeCloseTo(p.remainingM * 1.2, 0);
    expect(p.offStreak).toBe(0);
  });

  it("moves to the next step when the end of a step is passed", () => {
    const line = simple();
    const ps = walk(line, [fix(at(150)), fix(at(250)), fix(at(350))]);
    expect(ps.map((p) => p.stepIndex)).toEqual([0, 1, 2]);
  });

  it("counts a step as passed a few metres before its end", () => {
    const [p] = walk(simple(), [fix(at(196))]);
    expect(p.stepIndex).toBe(1);
  });

  it("ignores fixes with poor accuracy", () => {
    const line = simple();
    const [a, b] = walk(line, [fix(at(60)), fix(at(300), MAX_FIX_ACCURACY_M + 1)]);
    expect(b.ignored).toBe(true);
    expect(b.alongM).toBe(a.alongM);
    expect(b.stepIndex).toBe(0);
  });

  it("never goes back a step when the position jitters", () => {
    const line = simple();
    const ps = walk(line, [
      fix(at(198)),
      fix(at(190, 8)),
      fix(at(185)),
      fix(at(201, -6)),
      fix(at(192)),
    ]);
    const steps = ps.map((p) => p.stepIndex);
    expect(steps).toEqual([1, 1, 1, 1, 1]);
    expect(ps.map((p) => p.alongM)).toEqual([...ps.map((p) => p.alongM)].sort((x, y) => x - y));
  });

  it("is off the route farther than 30 m, and counts consecutive fixes", () => {
    const line = simple();
    const ps = walk(line, [fix(at(100, 40)), fix(at(110, 45)), fix(at(120, 50)), fix(at(130, 2))]);
    expect(ps.map((p) => p.offStreak)).toEqual([1, 2, 3, 0]);
    expect(ps[0].alongM).toBe(0);
    expect(ps[3].alongM).toBeCloseTo(130, 0);
  });

  it("is not joined while far from the route, and becomes joined once on it", () => {
    const ps = walk(simple(), [
      fix(at(-200, 5)),
      fix(at(-150, 5)),
      fix(at(-120, 5)),
      fix(at(20, 2)),
    ]);
    expect(ps.map((p) => p.joined)).toEqual([false, false, false, true]);
    expect(ps[2].offStreak).toBe(3);
  });

  it("does not call a fix off the route when its own accuracy covers the distance", () => {
    const [p] = walk(simple(), [fix(at(100, 40), 45)]);
    expect(p.offStreak).toBe(0);
  });

  it("arrives within a small radius of the end and then stays arrived", () => {
    const line = simple();
    const [far, near, after] = walk(line, [fix(at(370)), fix(at(390)), fix(at(100))]);
    expect(far.arrived).toBe(false);
    expect(near.arrived).toBe(true);
    expect(near.remainingM).toBe(0);
    expect(after.arrived).toBe(true);
  });

  it("does not arrive at the start of a trip that ends where it began", () => {
    const loop = route([100, 100, 100, 100], [4]);
    // Make the last point return to the first.
    loop.segments[3].points[1] = loop.segments[0].points[0];
    const line = buildNavLine(loop);
    const [p] = walk(line, [fix(at(1))]);
    expect(p.arrived).toBe(false);
  });

  it("keeps to the part of a route that doubles back near where the user is", () => {
    // Out 200 m north, then back down the same road: 400 m, with the turn in the middle.
    const out = route([100, 100], [2]);
    const back = out.segments.map((s, i) => ({
      ...s,
      edgeId: `b${i}`,
      points: [...s.points].reverse() as [number, number][],
    }));
    out.segments.push(...back.reverse());
    const line = buildNavLine(out);
    const ps = walk(line, [fix(at(150)), fix(at(200)), fix(at(150, 2))]);
    expect(ps[0].alongM).toBeCloseTo(150, 0);
    // On the way back, the same spot is 250 m along, not 150 m again.
    expect(ps[2].alongM).toBeGreaterThan(240);
  });
});

describe("multi-stop trips", () => {
  // Two legs of 200 m, a stop between them; each leg is two steps of 100 m.
  const line = () => buildNavLine(route([100, 100, 100, 100], [1, 1, 1, 1], [2, 2]));

  it("knows which leg the user is on and passes the stop's step when it is reached", () => {
    const ps = walk(line(), [fix(at(150)), fix(at(204)), fix(at(250))]);
    expect(ps.map((p) => p.legIndex)).toEqual([0, 1, 1]);
    expect(ps.map((p) => p.stepIndex)).toEqual([1, 2, 2]);
  });

  it("only arrives at the last end, not at a stop", () => {
    const ps = walk(line(), [fix(at(200)), fix(at(399))]);
    expect(ps[0].arrived).toBe(false);
    expect(ps[1].arrived).toBe(true);
  });
});

describe("shouldReroute", () => {
  const off = (offStreak: number, arrived = false): NavProgress => ({
    ...startProgress(simple()),
    offStreak,
    joined: true,
    arrived,
  });

  it("does not reroute a user who has not reached the route yet", () => {
    expect(shouldReroute({ ...off(OFF_ROUTE_FIXES), joined: false }, 0, null)).toBe(false);
  });

  it("waits for several off-route fixes in a row", () => {
    expect(shouldReroute(off(OFF_ROUTE_FIXES - 1), 0, null)).toBe(false);
    expect(shouldReroute(off(OFF_ROUTE_FIXES), 0, null)).toBe(true);
  });

  it("waits out the cooldown after an attempt", () => {
    expect(shouldReroute(off(5), 10_000, 0)).toBe(false);
    expect(shouldReroute(off(5), REROUTE_COOLDOWN_MS, 0)).toBe(true);
  });

  it("never reroutes after arriving", () => {
    expect(shouldReroute(off(5, true), 0, null)).toBe(false);
  });
});

describe("simulated walk", () => {
  it("follows a noisy walk along a route, step by step, to the end", () => {
    const line = simple();
    let seed = 7;
    const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 10; // +-5 m
    const fixes: PositionFix[] = [];
    for (let y = 0; y <= 405; y += 5) fixes.push(fix(at(y + noise(), noise()), 8));
    const ps = walk(line, fixes);
    const steps = ps.map((p) => p.stepIndex);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(new Set(steps)).toEqual(new Set([0, 1, 2]));
    expect(ps.at(-1)?.arrived).toBe(true);
    expect(ps.every((p) => p.offStreak === 0)).toBe(true);
    expect(haversineM(at(405), at(0))).toBeGreaterThan(400);
  });
});
