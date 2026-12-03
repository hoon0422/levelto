import { describe, expect, it } from "vitest";
import { routeMessage, walkFallbackNotice } from "./messageText";

describe("routeMessage", () => {
  it("explains a slope limit failure with the grade that would be needed", () => {
    const m = routeMessage(
      {
        status: "blocked",
        result: {
          status: "UNROUTABLE_UNDER_PRESET",
          reason: "SLOPE_LIMIT_EXCEEDED",
          diagnostic: {
            minRequiredGradePct: 7.3,
            blockingWarnings: ["Grade 7.3% on Avenue Rd exceeds mobility_aid limit (6%)"],
          },
        },
      },
      6,
    );
    expect(m.title).toBe("No route within your limits.");
    expect(m.detail).toBe(
      "The gentlest way there still has a slope of 7.3%, steeper than your 6% limit.",
    );
    expect(m.detail).not.toContain("mobility_aid");
    expect(m.hint).toBe("Try another mobility preset above.");
  });
  it("treats a trip outside the tiles as a normal answer, not an error", () => {
    const m = routeMessage(
      { status: "blocked", result: { status: "OUT_OF_COVERAGE", nearestNodeDistM: 4200 } },
      8.33,
    );
    expect(m.title).toBe("Walking routes are not available here yet.");
    expect(m.detail).toMatch(/City of Toronto/);
  });
  it("says two places are not connected", () => {
    expect(
      routeMessage({ status: "blocked", result: { status: "DISCONNECTED" } }, 8.33).title,
    ).toBe("We could not connect these two places on the walking network.");
  });
  it("has words for loading, failure and the same place", () => {
    expect(routeMessage({ status: "loading" }, 8.33).title).toBe("Finding routes.");
    expect(routeMessage({ status: "error" }, 8.33).title).toBe("Could not get routes. Try again.");
    expect(routeMessage({ status: "no_start" }, 8.33).title).toBe("Choose a start point.");
    expect(routeMessage({ status: "same_place" }, 8.33).title).toBe(
      "Start and destination are the same place.",
    );
  });
  it("names the failed leg of a trip with stops, using the same wording as a single trip", () => {
    const m = routeMessage(
      {
        status: "blocked",
        leg: 2,
        result: { status: "OUT_OF_COVERAGE", nearestNodeDistM: 4200 },
      },
      8.33,
      ["Home", "Cafe", "Library"],
    );
    expect(m.leg).toBe("Leg 2 of 2: Cafe to Library.");
    expect(m.title).toBe("Walking routes are not available here yet.");
  });
  it("asks for a place in every stop row", () => {
    expect(routeMessage({ status: "no_stop" }, 8.33).title).toBe("Choose a place for every stop.");
  });

  it("explains unavailable transit beyond 3 km for NO_TRANSIT_FOUND and TRANSIT_UNAVAILABLE with formatted distance", () => {
    const noTransit = routeMessage(
      {
        status: "unavailable",
        reason: "NO_TRANSIT_FOUND",
        straightDistanceM: 4200,
      },
      8.33,
    );
    expect(noTransit.title).toBe("No transit route found.");
    expect(noTransit.detail).toContain("4.2 km");

    const unavailable = routeMessage(
      {
        status: "unavailable",
        reason: "TRANSIT_UNAVAILABLE",
        straightDistanceM: 3500,
        transitError: { code: "DAILY_LIMIT", message: "Daily limit reached" },
      },
      8.33,
    );
    expect(unavailable.title).toBe("Transit routing is temporarily unavailable.");
    expect(unavailable.detail).toContain("3.5 km");
  });

  it("returns fallback banner wording for 1-3 km walk fallbacks", () => {
    const noTransit = walkFallbackNotice("NO_TRANSIT_FOUND", 1800);
    expect(noTransit.title).toBe("Showing walking routes instead");
    expect(noTransit.detail).toContain("1.8 km");

    const unavailable = walkFallbackNotice("TRANSIT_UNAVAILABLE");
    expect(unavailable.title).toBe("Showing walking routes instead");
    expect(unavailable.detail).toMatch(/unavailable/i);
  });
});
