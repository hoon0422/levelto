import { describe, expect, it } from "vitest";
import { buildRouteSteps } from "./steps";
import type { DirectedEdge } from "./graph";

const M_LAT = 1 / 111_320;
const M_LNG = 1 / (111_320 * Math.cos((43.65 * Math.PI) / 180));
type Dir = "N" | "E" | "S" | "W";
const D: Record<Dir, [number, number]> = { N: [1, 0], S: [-1, 0], E: [0, 1], W: [0, -1] };

/** Builds a chain of edges; each leg is [name, direction, meters, optional sw]. */
function chain(legs: [string, Dir, number, ("crosswalk" | "both")?][]): DirectedEdge[] {
  let lat = 43.65;
  let lng = -79.4;
  return legs.map(([name, dir, len, sw], i) => {
    const from: [number, number] = [lat, lng];
    lat += D[dir][0] * len * M_LAT;
    lng += D[dir][1] * len * M_LNG;
    return {
      edgeId: `e${i}`,
      from: `n${i}`,
      to: `n${i + 1}`,
      len,
      name,
      sw: sw ?? "both",
      gradePct: 0,
      maxG: 0,
      climbM: 0,
      descentM: 0,
      stairs: false,
      aps: false,
      trail: false,
      laneway: false,
      points: [from, [lat, lng]],
    } as DirectedEdge;
  });
}

const P = { lat: 43.65, lng: -79.4 };
const maneuvers = (path: DirectedEdge[]) =>
  buildRouteSteps(path, "manual", P, P).map((s) => s.maneuver);

describe("buildRouteSteps", () => {
  it("L-shaped route: depart, one right turn, arrive", () => {
    expect(
      maneuvers(
        chain([
          ["A St", "N", 100],
          ["B St", "E", 100],
        ]),
      ),
    ).toEqual(["depart", "right", "arrive"]);
  });

  it("merges a straight continuation with a new street name", () => {
    expect(
      maneuvers(
        chain([
          ["A St", "N", 100],
          ["B St", "N", 100],
        ]),
      ),
    ).toEqual(["depart", "arrive"]);
  });

  it("announces a turn onto a street with the same name", () => {
    expect(
      maneuvers(
        chain([
          ["A St", "N", 100],
          ["A St", "W", 100],
        ]),
      ),
    ).toEqual(["depart", "left", "arrive"]);
  });

  it("keeps the turn when the turning edge is short and unnamed", () => {
    expect(
      maneuvers(
        chain([
          ["A St", "N", 100],
          ["", "E", 10],
          ["A St", "E", 100],
        ]),
      ),
    ).toEqual(["depart", "right", "arrive"]);
  });

  it("crosswalk says which way to turn, and the next step is relative to the pre-crosswalk direction", () => {
    const steps = buildRouteSteps(
      chain([
        ["A St", "N", 100],
        ["Queen St", "E", 20, "crosswalk"],
        ["A St", "N", 100],
      ]),
      "manual",
      P,
      P,
    );
    expect(steps.map((s) => s.maneuver)).toEqual(["depart", "crosswalk", "straight", "arrive"]);
    expect(steps[1].instruction).toMatch(/^Turn right and cross Queen St/);
    expect(steps[1].turn).toBe("right");
  });

  it("splits a 700 m straight stretch about every 300 m", () => {
    const path = chain(
      Array.from({ length: 7 }, () => ["A St", "N", 100] as [string, Dir, number]),
    );
    const steps = buildRouteSteps(path, "manual", P, P);
    expect(steps.map((s) => s.maneuver)).toEqual(["depart", "straight", "straight", "arrive"]);
    expect(steps.map((s) => Math.round(s.distanceM))).toEqual([300, 300, 100, 0]);
  });
});
