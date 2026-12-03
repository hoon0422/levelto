import { describe, expect, it } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import { testRoute } from "@/lib/routing-client/testRoutes";
import { buildHybridMapModel } from "./hybridMapModel";

const endpoints: RouteEndpoints = {
  origin: {
    name: "Origin Place",
    address: "100 College St",
    location: { lat: 43.659, lng: -79.389 },
  },
  via: [],
  destination: {
    name: "ROM",
    address: "100 Queen's Park",
    location: { lat: 43.6677, lng: -79.3948 },
  },
};

function makeFiveTierLeveltoCandidate(): HybridRouteCandidate {
  const base = testRoute("recommended");
  const [s0, s1, s2, s3] = base.segments;
  const flat = { ...s0, edgeId: "h-flat", gradePct: 1.0, slopeTier: "flat" as const };
  const gentle = { ...s1, edgeId: "h-gentle", gradePct: 3.4, slopeTier: "gentle" as const };
  const steep = { ...s2, edgeId: "h-steep", gradePct: 6.2, slopeTier: "steep" as const };
  const verySteep = {
    ...s3,
    edgeId: "h-very-steep",
    gradePct: 9.1,
    slopeTier: "very_steep" as const,
  };
  const inaccessible = {
    ...s3,
    edgeId: "h-inacc",
    gradePct: 11.4,
    slopeTier: "inaccessible" as const,
    flags: { ...s3.flags, stairsSuspected: true },
  };

  return {
    accessibilityStatus: "accessible",
    legs: [
      {
        type: "walk",
        source: "levelto",
        origin: endpoints.origin.location,
        destination: endpoints.destination.location,
        route: {
          ...base,
          segments: [flat, gentle, steep, verySteep, inaccessible],
        },
      },
    ],
    summary: {
      totalDistanceM: 450,
      totalDurationSec: 360,
      walkDistanceM: 450,
      walkDurationSec: 360,
      transitDistanceM: 0,
      transitDurationSec: 0,
      waitDurationSec: 0,
      maxAbsGradePct: 11.4,
      totalClimbM: 3,
      totalDescentM: 1,
      stairWarningCount: 1,
      transferCount: 0,
      unverifiedWalkLegCount: 0,
      blockedWalkLegCount: 0,
      notAccessibleTransitLegCount: 0,
      elevatorOutageCount: 0,
    },
  };
}

describe("buildHybridMapModel", () => {
  it("transforms levelto walk segments with 5-tier SLOPE_STYLES, white casing, callouts, stairs hazards, startRingColor, and legendFlags", () => {
    const candidate = makeFiveTierLeveltoCandidate();
    const model = buildHybridMapModel({
      candidate,
      expandedTransitLegs: [],
      activeStep: null,
      endpoints,
      fitKey: "trip-1:0",
    });

    expect(model.startRingColor).toBe("#20202b");
    expect(model.fitKey).toBe("trip-1:0");
    expect(model.endpoints).toEqual({
      origin: { name: "Origin Place", location: endpoints.origin.location },
      destination: { name: "ROM", location: endpoints.destination.location },
    });
    expect(model.legendFlags).toEqual({
      hasFallbackWalk: false,
      hasStairs: true,
      hasBlocked: false,
    });
    expect(model.walkSegments).toHaveLength(5);
    expect(model.walkSegments[0]).toMatchObject({
      legIndex: 0,
      edgeId: "h-flat",
      slopeTier: "flat",
      color: "#5654C4",
      weight: 5,
      casingWeight: 9,
      dash: null,
      active: true,
    });
    expect(model.walkSegments[1]).toMatchObject({
      edgeId: "h-gentle",
      slopeTier: "gentle",
      color: "#FFB700",
      dash: { scale: 10, repeatPx: 26 },
    });
    expect(model.walkSegments[2]).toMatchObject({
      edgeId: "h-steep",
      slopeTier: "steep",
      color: "#FF8A2A",
      dash: { scale: 6, repeatPx: 18 },
    });
    expect(model.walkSegments[3]).toMatchObject({
      edgeId: "h-very-steep",
      slopeTier: "very_steep",
      color: "#DB493B",
      weight: 6,
      casingWeight: 10,
      dash: { scale: 3, repeatPx: 11 },
    });
    expect(model.walkSegments[4]).toMatchObject({
      edgeId: "h-inacc",
      slopeTier: "inaccessible",
      color: "#DB493B",
      dash: { scale: 1.5, repeatPx: 7 },
    });

    expect(model.segmentCallouts.map((c) => [c.edgeId, c.text])).toEqual([
      ["h-steep", "6%"],
      ["h-very-steep", "9%"],
      ["h-inacc", "11% Inaccessible · Possible stairs"],
    ]);
    expect(model.stairHazards).toHaveLength(1);
    expect(model.stairHazards[0]).toMatchObject({
      legIndex: 0,
      edgeId: "h-inacc",
    });

    const baseWalkLeg = candidate.legs[0];
    if (baseWalkLeg.type !== "walk" || baseWalkLeg.source !== "levelto") {
      throw new Error("Expected levelto walk leg");
    }
    const stairsModel = buildHybridMapModel({
      candidate: {
        ...candidate,
        legs: [
          {
            ...baseWalkLeg,
            route: {
              ...baseWalkLeg.route,
              segments: baseWalkLeg.route.segments.map((s) =>
                s.edgeId === "h-flat" || s.edgeId === "h-very-steep"
                  ? { ...s, flags: { ...s.flags, stairsSuspected: true } }
                  : s,
              ),
            },
          },
        ],
      },
      expandedTransitLegs: [],
      activeStep: null,
      endpoints,
    });
    expect(stairsModel.segmentCallouts.map((c) => [c.edgeId, c.text])).toEqual([
      ["h-flat", "Possible stairs"],
      ["h-steep", "6%"],
      ["h-very-steep", "9% · Possible stairs"],
      ["h-inacc", "11% Inaccessible · Possible stairs"],
    ]);
  });

  it("renders TransitLeg teal polyline, stop dots, vehicle box, and emits intermediateStopMarkers only when legIndex is expanded", () => {
    const candidate: HybridRouteCandidate = {
      accessibilityStatus: "accessible",
      legs: [
        {
          type: "transit",
          departureStop: {
            name: "Queen's Park Station",
            location: { lat: 43.6599, lng: -79.3905 },
            timeText: "7:52 AM",
          },
          arrivalStop: {
            name: "Museum Station",
            location: { lat: 43.667, lng: -79.3935 },
            timeText: "8:07 AM",
          },
          line: {
            name: "Line 1 Yonge-University",
            shortName: "1",
            color: "#F0CC49",
            textColor: "#20202b",
            vehicleType: "SUBWAY",
          },
          stopCount: 2,
          distanceM: 1200,
          durationSec: 600,
          points: [
            [43.6599, -79.3905],
            [43.6635, -79.392],
            [43.667, -79.3935],
          ],
          accessibility: "accessible",
          intermediateStops: [
            { name: "Wellesley Station", location: { lat: 43.6635, lng: -79.392 } },
          ],
        },
        {
          type: "transit",
          departureStop: {
            name: "Museum Stop",
            location: { lat: 43.667, lng: -79.3935 },
          },
          arrivalStop: {
            name: "Spadina Ave",
            location: { lat: 43.6677, lng: -79.403 },
          },
          line: {
            name: "510 Spadina",
            vehicleType: "TRAM",
          },
          stopCount: 1,
          distanceM: 800,
          durationSec: 300,
          points: [
            [43.667, -79.3935],
            [43.6677, -79.403],
          ],
          accessibility: "unknown",
          intermediateStops: [{ name: "St. George", location: { lat: 43.6673, lng: -79.398 } }],
        },
      ],
      summary: {
        totalDistanceM: 2000,
        totalDurationSec: 900,
        walkDistanceM: 0,
        walkDurationSec: 0,
        transitDistanceM: 2000,
        transitDurationSec: 900,
        waitDurationSec: 0,
        maxAbsGradePct: null,
        totalClimbM: 0,
        totalDescentM: 0,
        stairWarningCount: 0,
        transferCount: 1,
        unverifiedWalkLegCount: 0,
        blockedWalkLegCount: 0,
        notAccessibleTransitLegCount: 0,
        elevatorOutageCount: 0,
      },
    };

    const collapsed = buildHybridMapModel({
      candidate,
      expandedTransitLegs: [],
      activeStep: null,
      endpoints,
    });

    expect(collapsed.transitLegs).toHaveLength(2);
    expect(collapsed.transitLegs[0]).toMatchObject({
      legIndex: 0,
      color: "#288CA3",
      vehicleKind: "subway_rail",
      badgeLabel: "1",
      lineColor: "#F0CC49",
      lineTextColor: "#20202b",
      borderColor: "#20202b",
      departurePosition: { lat: 43.6599, lng: -79.3905 },
      arrivalPosition: { lat: 43.667, lng: -79.3935 },
      vehicleBoxPosition: { lat: 43.6635, lng: -79.392 },
      dimmed: false,
    });
    expect(collapsed.transitLegs[1]).toMatchObject({
      legIndex: 1,
      vehicleKind: "tram",
      badgeLabel: "510 Spadina",
      lineColor: "#1F7488",
      lineTextColor: "#ffffff",
    });
    expect(collapsed.intermediateStopMarkers).toEqual([]);

    const expandedFirst = buildHybridMapModel({
      candidate,
      expandedTransitLegs: [0],
      activeStep: null,
      endpoints,
    });
    expect(expandedFirst.intermediateStopMarkers).toEqual([
      {
        legIndex: 0,
        name: "Wellesley Station",
        position: { lat: 43.6635, lng: -79.392 },
        color: "#288CA3",
      },
    ]);
  });

  it("renders google_fallback dashed #667085 polylines with distinct indoor vs outdoor callouts and blocked fallbackPreview in inaccessible red dash", () => {
    const candidate: HybridRouteCandidate = {
      accessibilityStatus: "blocked",
      legs: [
        {
          type: "walk",
          source: "google_fallback",
          reason: "INDOOR_TRANSFER",
          origin: { lat: 43.66, lng: -79.39 },
          destination: { lat: 43.661, lng: -79.39 },
          distanceM: 95,
          durationSec: 80,
          points: [
            [43.66, -79.39],
            [43.661, -79.39],
          ],
          instructions: ["Walk through concourse"],
        },
        {
          type: "walk",
          source: "google_fallback",
          reason: "OUT_OF_COVERAGE",
          origin: { lat: 43.661, lng: -79.39 },
          destination: { lat: 43.663, lng: -79.392 },
          distanceM: 250,
          durationSec: 210,
          points: [
            [43.661, -79.39],
            [43.663, -79.392],
          ],
          instructions: ["Head north"],
        },
        {
          type: "walk",
          source: "blocked",
          reason: "SLOPE_LIMIT_EXCEEDED",
          origin: { lat: 43.663, lng: -79.392 },
          destination: { lat: 43.665, lng: -79.394 },
          diagnostic: { minRequiredGradePct: 11.24, blockingWarnings: ["Too steep"] },
          fallbackPreview: {
            distanceM: 180,
            durationSec: 150,
            points: [
              [43.663, -79.392],
              [43.665, -79.394],
            ],
          },
        },
      ],
      summary: {
        totalDistanceM: 525,
        totalDurationSec: 440,
        walkDistanceM: 525,
        walkDurationSec: 440,
        transitDistanceM: 0,
        transitDurationSec: 0,
        waitDurationSec: 0,
        maxAbsGradePct: null,
        totalClimbM: 0,
        totalDescentM: 0,
        stairWarningCount: 0,
        transferCount: 0,
        unverifiedWalkLegCount: 2,
        blockedWalkLegCount: 1,
        notAccessibleTransitLegCount: 0,
        elevatorOutageCount: 0,
      },
    };

    const model = buildHybridMapModel({
      candidate,
      expandedTransitLegs: [],
      activeStep: null,
      endpoints,
    });

    expect(model.legendFlags).toEqual({
      hasFallbackWalk: true,
      hasStairs: false,
      hasBlocked: true,
    });

    expect(model.fallbackWalks).toHaveLength(2);
    expect(model.fallbackWalks[0]).toMatchObject({
      legIndex: 0,
      color: "#667085",
      dash: { scale: 3, repeatPx: 12 },
      callout: {
        position: { lat: 43.6605, lng: -79.39 },
        text: "Indoor transfer · ~95 m",
      },
    });
    expect(model.fallbackWalks[1]).toMatchObject({
      legIndex: 1,
      color: "#667085",
      dash: { scale: 3, repeatPx: 12 },
      callout: {
        text: "Unverified walk · 250 m",
      },
    });
    expect(model.fallbackWalks[1].callout?.position.lat).toBeCloseTo(43.662, 6);
    expect(model.fallbackWalks[1].callout?.position.lng).toBeCloseTo(-79.391, 6);

    expect(model.blockedWalks).toHaveLength(1);
    expect(model.blockedWalks[0]).toMatchObject({
      legIndex: 2,
      color: "#DB493B",
      weight: 6,
      casingWeight: 10,
      dash: { scale: 1.5, repeatPx: 7 },
      markerPosition: { lat: 43.664, lng: -79.393 },
      callout: {
        position: { lat: 43.664, lng: -79.393 },
        text: "Walk blocked · 11.2%",
      },
    });
  });

  it("dims all non-active segments and legs with fadeToWhite and emits #5654c4 activeStepCallout when activeStep is set", () => {
    const baseWalk = testRoute("recommended");
    const candidate: HybridRouteCandidate = {
      accessibilityStatus: "partial",
      legs: [
        {
          type: "walk",
          source: "levelto",
          origin: endpoints.origin.location,
          destination: { lat: 43.66, lng: -79.39 },
          route: {
            ...baseWalk,
            segments: [
              { ...baseWalk.segments[0], edgeId: "leg0-s0", slopeTier: "flat" },
              {
                ...baseWalk.segments[2],
                edgeId: "leg0-s1",
                slopeTier: "steep",
                points: [
                  [43.666, -79.386],
                  [43.668, -79.384],
                ],
              },
            ],
          },
        },
        {
          type: "transit",
          departureStop: { name: "A", location: { lat: 43.66, lng: -79.39 } },
          arrivalStop: { name: "B", location: { lat: 43.665, lng: -79.39 } },
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY" },
          stopCount: 1,
          distanceM: 500,
          durationSec: 200,
          points: [
            [43.66, -79.39],
            [43.665, -79.39],
          ],
          accessibility: "accessible",
        },
        {
          type: "walk",
          source: "levelto",
          origin: { lat: 43.665, lng: -79.39 },
          destination: endpoints.destination.location,
          route: {
            ...baseWalk,
            segments: [{ ...baseWalk.segments[0], edgeId: "leg2-s0", slopeTier: "flat" }],
          },
        },
        {
          type: "walk",
          source: "google_fallback",
          reason: "OUT_OF_COVERAGE",
          origin: { lat: 43.666, lng: -79.392 },
          destination: endpoints.destination.location,
          distanceM: 120,
          durationSec: 100,
          points: [
            [43.666, -79.392],
            [43.667, -79.394],
          ],
          instructions: [],
        },
      ],
      summary: {
        totalDistanceM: 1000,
        totalDurationSec: 500,
        walkDistanceM: 500,
        walkDurationSec: 300,
        transitDistanceM: 500,
        transitDurationSec: 200,
        waitDurationSec: 0,
        maxAbsGradePct: 6.8,
        totalClimbM: 2,
        totalDescentM: 0,
        stairWarningCount: 0,
        transferCount: 0,
        unverifiedWalkLegCount: 1,
        blockedWalkLegCount: 0,
        notAccessibleTransitLegCount: 0,
        elevatorOutageCount: 0,
      },
    };

    const model = buildHybridMapModel({
      candidate,
      expandedTransitLegs: [],
      activeStep: {
        legIndex: 0,
        segmentIds: ["leg0-s1"],
        label: "Step 2 · 220 m · up to 6.8%",
      },
      endpoints,
    });

    const activeSeg = model.walkSegments.find((s) => s.edgeId === "leg0-s1");
    const sameLegInactive = model.walkSegments.find((s) => s.edgeId === "leg0-s0");
    const otherLegSeg = model.walkSegments.find((s) => s.edgeId === "leg2-s0");

    expect(activeSeg).toMatchObject({
      active: true,
      color: "#FF8A2A",
      casingWeight: 11,
      zIndex: 4,
    });
    expect(sameLegInactive).toMatchObject({
      active: false,
      color: "#c4c3ea",
      zIndex: 2,
    });
    expect(otherLegSeg).toMatchObject({
      active: false,
      color: "#c4c3ea",
      zIndex: 2,
    });
    expect(model.transitLegs[0]).toMatchObject({
      color: "#b4d7df",
      dimmed: true,
    });
    expect(model.fallbackWalks[0]).toMatchObject({
      color: "#c9cdd4",
      callout: null,
    });
    expect(model.segmentCallouts).toEqual([]);
    expect(model.stairHazards).toEqual([]);
    expect(model.activeStepCallout).toMatchObject({
      label: "Step 2 · 220 m · up to 6.8%",
      backgroundColor: "#5654c4",
      textColor: "#ffffff",
    });
    expect(model.activeStepCallout?.position.lat).toBeCloseTo(43.667, 6);
    expect(model.activeStepCallout?.position.lng).toBeCloseTo(-79.385, 6);
  });

  it("computes bounds aggregating coordinates across levelto, transit, google_fallback, and blocked legs, and returns null when empty", () => {
    const baseWalk = testRoute("recommended");
    const candidate: HybridRouteCandidate = {
      accessibilityStatus: "blocked",
      legs: [
        {
          type: "walk",
          source: "levelto",
          origin: { lat: 43.65, lng: -79.4 },
          destination: { lat: 43.652, lng: -79.398 },
          route: {
            ...baseWalk,
            segments: [
              {
                ...baseWalk.segments[0],
                points: [
                  [43.65, -79.4],
                  [43.652, -79.398],
                ],
              },
            ],
          },
        },
        {
          type: "transit",
          departureStop: { name: "A", location: { lat: 43.652, lng: -79.398 } },
          arrivalStop: { name: "B", location: { lat: 43.67, lng: -79.39 } },
          line: { name: "Line 1", shortName: "1", vehicleType: "SUBWAY" },
          stopCount: 3,
          distanceM: 2000,
          durationSec: 400,
          points: [
            [43.652, -79.398],
            [43.67, -79.39],
          ],
          accessibility: "accessible",
        },
        {
          type: "walk",
          source: "google_fallback",
          reason: "DISCONNECTED",
          origin: { lat: 43.67, lng: -79.39 },
          destination: { lat: 43.672, lng: -79.385 },
          distanceM: 100,
          durationSec: 80,
          points: [
            [43.67, -79.39],
            [43.672, -79.385],
          ],
          instructions: [],
        },
        {
          type: "walk",
          source: "blocked",
          reason: "SLOPE_LIMIT_EXCEEDED",
          origin: { lat: 43.672, lng: -79.385 },
          destination: { lat: 43.675, lng: -79.38 },
          diagnostic: { minRequiredGradePct: 12, blockingWarnings: [] },
          fallbackPreview: {
            distanceM: 150,
            durationSec: 120,
            points: [
              [43.672, -79.385],
              [43.675, -79.38],
            ],
          },
        },
      ],
      summary: {
        totalDistanceM: 2500,
        totalDurationSec: 700,
        walkDistanceM: 500,
        walkDurationSec: 300,
        transitDistanceM: 2000,
        transitDurationSec: 400,
        waitDurationSec: 0,
        maxAbsGradePct: 1.0,
        totalClimbM: 0,
        totalDescentM: 0,
        stairWarningCount: 0,
        transferCount: 0,
        unverifiedWalkLegCount: 1,
        blockedWalkLegCount: 1,
        notAccessibleTransitLegCount: 0,
        elevatorOutageCount: 0,
      },
    };

    const withBounds = buildHybridMapModel({
      candidate,
      expandedTransitLegs: [],
      activeStep: null,
      endpoints,
      fitKey: "trip-bounds:1",
    });

    expect(withBounds.fitKey).toBe("trip-bounds:1");
    expect(withBounds.bounds).toEqual({
      south: 43.65,
      north: 43.675,
      west: -79.4,
      east: -79.38,
    });

    const emptyCandidate: HybridRouteCandidate = {
      ...candidate,
      legs: [],
    };
    const withoutBounds = buildHybridMapModel({
      candidate: emptyCandidate,
      expandedTransitLegs: [],
      activeStep: null,
      endpoints,
    });
    expect(withoutBounds.bounds).toBeNull();
  });
});
