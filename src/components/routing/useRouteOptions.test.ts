import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTE_OPTIONS } from "@/lib/routing/route-options";
import { parseRouteOptions } from "./useRouteOptions";

describe("parseRouteOptions", () => {
  it("round-trips saved options", () => {
    const o = {
      ...DEFAULT_ROUTE_OPTIONS,
      prefer: "gentle" as const,
      avoidRoadWork: true,
      maxUpPct: 6,
    };
    expect(parseRouteOptions(JSON.stringify(o))).toEqual(o);
  });
  it("drops stored choices that are greyed out now", () => {
    expect(parseRouteOptions('{"avoidCurbs":true,"prefer":"underground"}')).toEqual(
      DEFAULT_ROUTE_OPTIONS,
    );
  });
  it("brings a stored steepness above the limit back to it", () => {
    const o = parseRouteOptions('{"maxUpPct":25,"maxDownPct":18}');
    expect([o.maxUpPct, o.maxDownPct]).toEqual([10, 10]);
  });
  it("falls back to the defaults for junk", () => {
    expect(parseRouteOptions("nope")).toEqual(DEFAULT_ROUTE_OPTIONS);
    expect(parseRouteOptions('{"prefer":"x","maxUpPct":-3,"avoidStairs":1}')).toEqual(
      DEFAULT_ROUTE_OPTIONS,
    );
  });
});
