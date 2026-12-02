import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTE_OPTIONS } from "@/lib/routing/route-options";
import { parseRouteOptions } from "./useRouteOptions";

describe("parseRouteOptions", () => {
  it("round-trips saved options", () => {
    const o = {
      ...DEFAULT_ROUTE_OPTIONS,
      prefer: "gentle" as const,
      avoidCurbs: true,
      maxUpPct: 6,
    };
    expect(parseRouteOptions(JSON.stringify(o))).toEqual(o);
  });
  it("falls back to the defaults for junk", () => {
    expect(parseRouteOptions("nope")).toEqual(DEFAULT_ROUTE_OPTIONS);
    expect(parseRouteOptions('{"prefer":"x","maxUpPct":-3,"avoidStairs":1}')).toEqual(
      DEFAULT_ROUTE_OPTIONS,
    );
  });
});
