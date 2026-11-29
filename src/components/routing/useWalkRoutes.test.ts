import { describe, expect, it } from "vitest";
import { testRoute } from "@/lib/routing-client/testRoutes";
import type { WalkRouteResult } from "@/lib/routing/types";
import { combineLegs, combineRoutes } from "./useWalkRoutes";

const bay = testRoute("recommended");
const yonge = testRoute("shortest");

describe("combineRoutes", () => {
  it("offers both routes when they differ", () => {
    const s = combineRoutes(bay, yonge);
    expect(s).toEqual({
      status: "ready",
      routes: [
        { id: "recommended", result: bay },
        { id: "shortest", result: yonge },
      ],
    });
  });
  it("offers one route when the shortest has the same distance", () => {
    const s = combineRoutes(bay, { ...bay });
    expect(s.status === "ready" && s.routes.map((r) => r.id)).toEqual(["recommended"]);
  });
  it("drops a shortest route that is not OK", () => {
    const s = combineRoutes(bay, { status: "DISCONNECTED" });
    expect(s.status === "ready" && s.routes).toHaveLength(1);
  });
  it("is blocked when the recommended route is not OK, even if the shortest is", () => {
    const unroutable: WalkRouteResult = {
      status: "UNROUTABLE_UNDER_PRESET",
      reason: "SLOPE_LIMIT_EXCEEDED",
      diagnostic: { minRequiredGradePct: 9, blockingWarnings: [] },
    };
    expect(combineRoutes(unroutable, yonge)).toEqual({ status: "blocked", result: unroutable });
    expect(combineRoutes({ status: "OUT_OF_COVERAGE", nearestNodeDistM: null }, yonge).status).toBe(
      "blocked",
    );
  });
  it("reports the same place when the route has no segments", () => {
    const none = { ...bay, segments: [], steps: [] };
    expect(combineRoutes(none, none)).toEqual({ status: "same_place" });
  });
});

describe("combineLegs", () => {
  it("offers one combined route for a trip with stops", () => {
    const s = combineLegs([bay, yonge], ["Stop"], "manual");
    expect(s.status).toBe("ready");
    if (s.status !== "ready") return;
    expect(s.routes.map((r) => r.id)).toEqual(["recommended"]);
    expect(s.routes[0].result.summary.distanceM).toBeCloseTo(
      bay.summary.distanceM + yonge.summary.distanceM,
    );
    expect(s.routes[0].result.steps.some((x) => x.instruction === "Arrive at Stop")).toBe(true);
  });
  it("blocks the trip and names the first leg that has no route", () => {
    const out: WalkRouteResult = { status: "OUT_OF_COVERAGE", nearestNodeDistM: null };
    expect(combineLegs([bay, out, { status: "DISCONNECTED" }], ["A", "B"], "manual")).toEqual({
      status: "blocked",
      result: out,
      leg: 2,
    });
  });
  it("reports the same place when no leg moves", () => {
    const none = { ...bay, segments: [], steps: [bay.steps[0], bay.steps[1]] };
    expect(combineLegs([none, none], ["A"], "manual")).toEqual({ status: "same_place" });
  });
});
