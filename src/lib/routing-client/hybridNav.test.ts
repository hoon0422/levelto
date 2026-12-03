import { describe, expect, it } from "vitest";
import type { HybridRouteCandidate, HybridRouteLeg } from "@/lib/routing";
import { advanceNavigation, startProgress } from "@/lib/routing/navigation";
import { buildHybridNav } from "./hybridNav";

const walk: HybridRouteLeg = {
  type: "walk",
  source: "google_fallback",
  reason: "OUT_OF_COVERAGE",
  origin: { lat: 43.65, lng: -79.39 },
  destination: { lat: 43.651, lng: -79.39 },
  distanceM: 111,
  durationSec: 100,
  points: [
    [43.65, -79.39],
    [43.651, -79.39],
  ],
  instructions: [],
};
const ride: HybridRouteLeg = {
  type: "transit",
  departureStop: { name: "College", location: null },
  arrivalStop: { name: "Bloor", location: null },
  line: { name: "Yonge", shortName: "97C", vehicleType: "BUS" },
  stopCount: 3,
  distanceM: 1000,
  durationSec: 300,
  points: [
    [43.651, -79.39],
    [43.66, -79.39],
  ],
  accessibility: "accessible",
};
const candidate = (
  legs: HybridRouteLeg[],
  accessibilityStatus: HybridRouteCandidate["accessibilityStatus"] = "partial",
) => ({ legs, accessibilityStatus }) as HybridRouteCandidate;

describe("buildHybridNav", () => {
  it("follows the legs in order and arrives at the end", () => {
    const nav = buildHybridNav(candidate([walk, ride]), "Library")!;
    expect(nav.steps.map((s) => s.instruction)).toEqual([
      "Walk to College (accessibility not verified)",
      "Take Bus 97C Yonge from College to Bloor",
    ]);
    let p = startProgress(nav.line);
    expect(p.stepIndex).toBe(0);
    p = advanceNavigation(nav.line, p, { lat: 43.655, lng: -79.39, accuracyM: 5 });
    expect(p.stepIndex).toBe(1);
    p = advanceNavigation(nav.line, p, { lat: 43.66, lng: -79.39, accuracyM: 5 });
    expect(p.arrived).toBe(true);
  });

  it("refuses a blocked trip", () => {
    expect(buildHybridNav(candidate([walk, ride], "blocked"), "Library")).toBeNull();
  });
});
