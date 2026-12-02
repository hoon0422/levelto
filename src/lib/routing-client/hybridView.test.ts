import { describe, expect, it } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import { testRoute } from "./testRoutes";
import {
  hybridDistanceSubtitle,
  hybridDurationRangeMin,
  hybridHeaderTitle,
  hybridRangeLabel,
  hybridReentrySummary,
  hybridSteepestNote,
} from "./hybridView";

function makeCandidate(overrides: Partial<HybridRouteCandidate> = {}): HybridRouteCandidate {
  const rec = testRoute("recommended");
  return {
    accessibilityStatus: "accessible",
    legs: [
      {
        type: "walk",
        source: "levelto",
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6525, lng: -79.395 },
        route: rec,
      },
      {
        type: "transit",
        departureStop: {
          name: "Queen's Park Station",
          location: { lat: 43.6525, lng: -79.395 },
          timeText: "7:52 AM",
        },
        arrivalStop: {
          name: "Museum Station",
          location: { lat: 43.6625, lng: -79.395 },
          timeText: "8:07 AM",
        },
        line: {
          name: "Line 1 Yonge-University",
          shortName: "1",
          vehicleType: "SUBWAY",
        },
        stopCount: 3,
        distanceM: 1200,
        durationSec: 600,
        points: [
          [43.6525, -79.395],
          [43.6625, -79.395],
        ],
        accessibility: "accessible",
      },
    ],
    summary: {
      totalDistanceM: 1650,
      totalDurationSec: 1020,
      walkDistanceM: 450,
      walkDurationSec: 300,
      transitDistanceM: 1200,
      transitDurationSec: 600,
      waitDurationSec: 120,
      maxAbsGradePct: 6.8,
      totalClimbM: 3,
      totalDescentM: 1,
      stairWarningCount: 0,
      transferCount: 0,
      unverifiedWalkLegCount: 0,
      blockedWalkLegCount: 0,
      notAccessibleTransitLegCount: 0,
      elevatorOutageCount: 0,
    },
    ...overrides,
  };
}

describe("hybridView", () => {
  it("applies 0.85x-1.3x only to walkDurationSec and keeps transit + wait fixed", () => {
    const base = makeCandidate().summary;
    // walk=300s (0.85->255s, 1.3->390s) + transit=600s + wait=120s => 975s (16m) to 1110s (19m)
    expect(hybridDurationRangeMin(base)).toEqual({ lo: 16, hi: 19 });
    expect(hybridRangeLabel(base)).toBe("16–19 min");

    // 0 walk duration -> single number
    expect(
      hybridRangeLabel({
        ...base,
        walkDurationSec: 0,
        transitDurationSec: 600,
        waitDurationSec: 0,
      }),
    ).toBe("10 min");

    // Minimum 1 min floor
    expect(
      hybridRangeLabel({
        ...base,
        walkDurationSec: 10,
        transitDurationSec: 10,
        waitDurationSec: 0,
      }),
    ).toBe("1 min");
  });

  it("formats hybrid distance subtitle with walk and total distance", () => {
    const base = makeCandidate().summary;
    expect(hybridDistanceSubtitle(base)).toBe("Walk 450 m · 1.6 km total");
  });

  it("aggregates steepest part across all verified levelto walk legs or reports unverified", () => {
    const rec = testRoute("recommended"); // max 6.8% for 84m
    const secondWalk = {
      ...rec,
      segments: [
        { ...rec.segments[0]!, edgeId: "w2-a", gradePct: -6.8, lengthM: 16 },
        { ...rec.segments[1]!, edgeId: "w2-b", gradePct: 2.0, lengthM: 50 },
      ],
    };
    const c = makeCandidate({
      legs: [
        {
          type: "walk",
          source: "levelto",
          origin: { lat: 43.65, lng: -79.39 },
          destination: { lat: 43.652, lng: -79.39 },
          route: rec,
        },
        {
          type: "walk",
          source: "levelto",
          origin: { lat: 43.66, lng: -79.39 },
          destination: { lat: 43.662, lng: -79.39 },
          route: secondWalk,
        },
      ],
    });
    expect(hybridSteepestNote(c, 8.33)).toEqual({
      verified: true,
      maxPct: 6.8,
      lengthM: 100,
      level: "close",
      text: "Steepest part 6.8% for 100 m · close to your 8.33% limit",
    });

    const unverifiedOnly = makeCandidate({
      legs: [
        {
          type: "walk",
          source: "google_fallback",
          reason: "OUT_OF_COVERAGE",
          origin: { lat: 43.65, lng: -79.39 },
          destination: { lat: 43.652, lng: -79.39 },
          distanceM: 200,
          durationSec: 180,
          points: [
            [43.65, -79.39],
            [43.652, -79.39],
          ],
          instructions: ["Walk north"],
        },
      ],
    });
    expect(hybridSteepestNote(unverifiedOnly, 8.33)).toEqual({
      verified: false,
      level: null,
      text: "Walking slope not verified along this route",
    });
  });

  it("formats header title and reentry summary", () => {
    const single = makeCandidate();
    expect(hybridHeaderTitle(single)).toBe("Line 1 · 7:52–8:07 AM");

    const multi = makeCandidate({
      legs: [
        single.legs[1]!,
        {
          ...(single.legs[1]! as Extract<
            HybridRouteCandidate["legs"][number],
            { type: "transit" }
          >),
          line: { name: "King", shortName: "504", vehicleType: "TRAM" },
          departureStop: { name: "King", location: null, timeText: "8:10 AM" },
          arrivalStop: { name: "Spadina", location: null, timeText: "8:22 AM" },
        },
      ],
    });
    expect(hybridHeaderTitle(multi)).toBe("1 → 504 · 7:52–8:22 AM");

    const summary = hybridReentrySummary(multi, 3);
    expect(summary.lineChain).toBe("1 → 504");
    expect(summary.timeLabel).toBe("16–19 min");
    expect(summary.accessibilityLabel).toBe("Wheelchair accessible");
    expect(summary.candidateCountLabel).toBe("3 transit options");
  });
});
