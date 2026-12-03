import { describe, expect, it } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import {
  formatTransitLineName,
  transitLineBadgeLabel,
  transitVehicleLabel,
} from "./hybridTransitView";
import { testRoute } from "./testRoutes";
import {
  hybridChoiceCardView,
  hybridDistanceSubtitle,
  hybridDurationRangeMin,
  hybridHeaderTitle,
  hybridRangeLabel,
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

  it("formats descriptive transit line names, badge labels, and vehicle labels without substring collisions", () => {
    expect(transitVehicleLabel("SUBWAY")).toBe("Subway");
    expect(transitVehicleLabel("METRO_RAIL")).toBe("Subway");
    expect(transitVehicleLabel("TRAM")).toBe("Streetcar");
    expect(transitVehicleLabel("STREETCAR")).toBe("Streetcar");
    expect(transitVehicleLabel("LIGHT_RAIL")).toBe("Light rail");
    expect(transitVehicleLabel("BUS")).toBe("Bus");
    expect(transitVehicleLabel("COMMUTER_TRAIN")).toBe("Train");
    expect(transitVehicleLabel("FERRY")).toBe("Ferry");
    expect(transitVehicleLabel("TRANSIT")).toBeNull();

    expect(
      transitLineBadgeLabel({
        name: "Line 1 Yonge-University",
        shortName: "1",
        vehicleType: "SUBWAY",
      }),
    ).toBe("Line 1");
    expect(transitLineBadgeLabel({ name: "Spadina", shortName: "510", vehicleType: "TRAM" })).toBe(
      "510",
    );
    expect(transitLineBadgeLabel({ name: "Bathurst", shortName: "7", vehicleType: "BUS" })).toBe(
      "7",
    );
    expect(
      transitLineBadgeLabel({
        name: "Lakeshore West",
        shortName: "LW",
        vehicleType: "COMMUTER_TRAIN",
      }),
    ).toBe("LW");

    expect(
      formatTransitLineName({
        name: "Line 1 Yonge-University",
        shortName: "1",
        vehicleType: "SUBWAY",
      }),
    ).toBe("Subway Line 1 Yonge-University");
    expect(formatTransitLineName({ name: "Line 1", shortName: "1", vehicleType: "SUBWAY" })).toBe(
      "Subway Line 1",
    );
    expect(formatTransitLineName({ name: "1", shortName: "1", vehicleType: "SUBWAY" })).toBe(
      "Subway Line 1",
    );
    expect(
      formatTransitLineName({ name: "Yonge-University", shortName: "1", vehicleType: "SUBWAY" }),
    ).toBe("Subway Line 1 Yonge-University");
    expect(formatTransitLineName({ name: "Line 10", shortName: "1", vehicleType: "SUBWAY" })).toBe(
      "Subway Line 1 Line 10",
    );
    expect(formatTransitLineName({ name: "Spadina", shortName: "510", vehicleType: "TRAM" })).toBe(
      "Streetcar 510 Spadina",
    );
    expect(
      formatTransitLineName({ name: "Spadina Streetcar", shortName: "510", vehicleType: "TRAM" }),
    ).toBe("510 Spadina Streetcar");
    expect(formatTransitLineName({ name: "Bathurst", shortName: "7", vehicleType: "BUS" })).toBe(
      "Bus 7 Bathurst",
    );
    expect(
      formatTransitLineName({
        name: "Lakeshore West",
        shortName: "LW",
        vehicleType: "COMMUTER_TRAIN",
      }),
    ).toBe("Train LW Lakeshore West");
    expect(
      formatTransitLineName({ name: "Eglinton LRT", shortName: "5", vehicleType: "LIGHT_RAIL" }),
    ).toBe("Line 5 Eglinton LRT");
  });

  it("formats header title and choice card view for single, multi-leg, and edge accessibility states", () => {
    const single = makeCandidate();
    expect(hybridHeaderTitle(single)).toBe("Subway Line 1 Yonge-University · 7:52–8:07 AM");

    const minimalSubway = makeCandidate({
      legs: [
        single.legs[0]!,
        {
          ...(single.legs[1]! as Extract<
            HybridRouteCandidate["legs"][number],
            { type: "transit" }
          >),
          line: { name: "1", shortName: "1", vehicleType: "SUBWAY" },
        },
      ],
    });
    expect(hybridHeaderTitle(minimalSubway)).toBe("Subway Line 1 · 7:52–8:07 AM");

    const singleCard = hybridChoiceCardView(single);
    expect(singleCard).toEqual({
      title: "Subway Line 1 Yonge-University",
      badges: [
        {
          label: "Line 1",
          vehicleKind: "subway_rail",
          backgroundColor: "#1F7488",
          textColor: "#ffffff",
        },
      ],
      metaLine: "From Queen's Park Station · Walk 450 m · Max slope 6.8%",
      timeLabel: "16–19 min",
      totalDistanceLabel: "1.6 km",
      accessibilityStatus: "accessible",
      accessibilityLabel: "Wheelchair accessible",
      stairCount: 0,
    });

    const multi = makeCandidate({
      accessibilityStatus: "partial",
      legs: [
        single.legs[1]!,
        {
          ...(single.legs[1]! as Extract<
            HybridRouteCandidate["legs"][number],
            { type: "transit" }
          >),
          line: { name: "King", shortName: "504", vehicleType: "TRAM", color: "#DB493B" },
          departureStop: { name: "King Station", location: null, timeText: "8:10 AM" },
          arrivalStop: { name: "Spadina Ave", location: null, timeText: "8:22 AM" },
        },
      ],
      summary: {
        ...single.summary,
        transferCount: 1,
        stairWarningCount: 2,
        elevatorOutageCount: 1,
      },
    });
    expect(hybridHeaderTitle(multi)).toBe(
      "Subway Line 1 Yonge-University → Streetcar 504 King · 7:52–8:22 AM",
    );

    const multiCard = hybridChoiceCardView(multi);
    expect(multiCard).toEqual({
      title: "Subway Line 1 Yonge-University → Streetcar 504 King",
      badges: [
        {
          label: "Line 1",
          vehicleKind: "subway_rail",
          backgroundColor: "#1F7488",
          textColor: "#ffffff",
        },
        {
          label: "504",
          vehicleKind: "tram",
          backgroundColor: "#DB493B",
          textColor: "#ffffff",
        },
      ],
      metaLine: "From Queen's Park Station · 1 transfer · Walk 450 m · Max slope 6.8%",
      timeLabel: "16–19 min",
      totalDistanceLabel: "1.6 km",
      accessibilityStatus: "partial",
      accessibilityLabel: "Partial · 1 elevator outage",
      stairCount: 2,
    });

    const blockedCard = hybridChoiceCardView(
      makeCandidate({
        accessibilityStatus: "blocked",
        legs: [
          {
            type: "transit",
            departureStop: { name: "Stop A", location: null },
            arrivalStop: { name: "Stop B", location: null },
            line: { name: "Bathurst", shortName: "7", vehicleType: "BUS" },
            stopCount: 3,
            distanceM: 900,
            durationSec: 360,
            points: [],
            accessibility: "not_accessible",
          },
        ],
        summary: {
          ...single.summary,
          walkDistanceM: 0,
          walkDurationSec: 0,
          maxAbsGradePct: null,
          blockedWalkLegCount: 1,
          notAccessibleTransitLegCount: 1,
        },
      }),
    );
    expect(blockedCard).toEqual({
      title: "Bus 7 Bathurst",
      badges: [
        {
          label: "7",
          vehicleKind: "bus",
          backgroundColor: "#1F7488",
          textColor: "#ffffff",
        },
      ],
      metaLine: "From Stop A · Walk blocked",
      timeLabel: "12 min",
      totalDistanceLabel: "1.6 km",
      accessibilityStatus: "blocked",
      accessibilityLabel: "Blocked · slope limit and inaccessible station",
      stairCount: 0,
    });

    const transitBlockedCard = hybridChoiceCardView(
      makeCandidate({
        accessibilityStatus: "blocked",
        summary: {
          ...single.summary,
          blockedWalkLegCount: 0,
          notAccessibleTransitLegCount: 0,
          notAccessibleStationCount: 2,
        },
      }),
    );
    expect(transitBlockedCard.accessibilityLabel).toBe("Blocked · wheelchair inaccessible station");

    const bothBlockedViaStationCount = hybridChoiceCardView(
      makeCandidate({
        accessibilityStatus: "blocked",
        summary: {
          ...single.summary,
          blockedWalkLegCount: 1,
          notAccessibleTransitLegCount: 0,
          notAccessibleStationCount: 1,
        },
      }),
    );
    expect(bothBlockedViaStationCount.accessibilityLabel).toBe(
      "Blocked · slope limit and inaccessible station",
    );
  });
});
