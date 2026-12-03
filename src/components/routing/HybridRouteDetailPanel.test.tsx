import { buildHybridNav } from "@/lib/routing-client/hybridNav";
import type { Navigation } from "./useNavigation";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import { testRoute } from "@/lib/routing-client/testRoutes";
import { HybridRouteDetailPanel } from "./HybridRouteDetailPanel";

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

function makeCandidate(
  shortName: string,
  overrides: Partial<HybridRouteCandidate> = {},
): HybridRouteCandidate {
  const walkRoute = testRoute("recommended");
  return {
    accessibilityStatus: "accessible",
    legs: [
      {
        type: "walk",
        source: "levelto",
        origin: endpoints.origin.location,
        destination: { lat: 43.6599, lng: -79.3905 },
        route: walkRoute,
      },
      {
        type: "transit",
        departureStop: {
          name: "Queen's Park Station",
          location: { lat: 43.6599, lng: -79.3905 },
          timeText: "7:52 AM",
          entrances: [
            {
              name: "University NW Elevator",
              location: { lat: 43.6599, lng: -79.3905 },
              wheelchairBoarding: "accessible",
            },
          ],
        },
        arrivalStop: {
          name: "Museum Station",
          location: { lat: 43.667, lng: -79.3935 },
          timeText: "8:07 AM",
        },
        line: {
          name: "Line 1 Yonge-University",
          shortName,
          color: "#F0CC49",
          textColor: "#20202b",
          vehicleType: "SUBWAY",
        },
        stopCount: 2,
        distanceM: 1200,
        durationSec: 600,
        points: [
          [43.6599, -79.3905],
          [43.667, -79.3935],
        ],
        accessibility: "accessible",
        intermediateStops: [{ name: "Wellesley Station", location: { lat: 43.663, lng: -79.392 } }],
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

const idle = { status: "idle", error: null, notice: null, progress: null } as Navigation;

describe("HybridRouteDetailPanel", () => {
  it("offers Start navigation when the route can be followed", () => {
    const html = renderToStaticMarkup(
      <HybridRouteDetailPanel
        endpoints={endpoints}
        candidate={makeCandidate("1")}
        limitPct={8.33}
        expandedWalkLegs={[]}
        expandedTransitLegs={[]}
        activeHybridStep={null}
        onBack={vi.fn()}
        onToggleWalkLeg={vi.fn()}
        onToggleTransitStops={vi.fn()}
        onSelectStep={vi.fn()}
        nav={buildHybridNav(makeCandidate("1"), "ROM")}
        navigation={idle}
      />,
    );
    expect(html).toContain("Start navigation");
  });

  it("renders header, walk-only time range, distance subtitle, Steepest part banner, and omits tabs, Start navigation on a blocked route, and ElevationChart", () => {
    const html = renderToStaticMarkup(
      <HybridRouteDetailPanel
        endpoints={endpoints}
        candidate={makeCandidate("1")}
        limitPct={8.33}
        expandedWalkLegs={[]}
        expandedTransitLegs={[]}
        activeHybridStep={null}
        onBack={vi.fn()}
        onToggleWalkLeg={vi.fn()}
        onToggleTransitStops={vi.fn()}
        onSelectStep={vi.fn()}
        nav={null}
        navigation={idle}
      />,
    );

    expect(html).toContain("Subway Line 1 Yonge-University · 7:52–8:07 AM");
    expect(html).toContain("16–19 min");
    expect(html).toContain("Walk 450 m · 1.6 km total");
    expect(html).toContain("Steepest part 6.8% for 84 m · close to your 8.33% limit");
    expect(html).toContain("/figma/arrow-left.svg");
    expect(html).toContain("/figma/wheelchair.png");
    expect(html).toContain("/figma/r-share.svg");
    expect(html).toContain("/figma/r-printer.svg");
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('role="tabpanel"');
    expect(html).not.toContain("aria-labelledby");
    expect(html).not.toContain("Start navigation");
    expect(html).not.toContain("Elevation along the route");
  });

  it("renders partial status banner and expands transit/walk legs for the selected candidate without tabs", () => {
    const c1 = makeCandidate("1", {
      accessibilityStatus: "partial",
      summary: {
        ...makeCandidate("1").summary,
        elevatorOutageCount: 1,
      },
      legs: [
        makeCandidate("1").legs[0]!,
        {
          ...(makeCandidate("1").legs[1]! as Extract<
            HybridRouteCandidate["legs"][number],
            { type: "transit" }
          >),
          accessibility: "elevator_outage",
          elevatorAlerts: [
            { stationName: "Museum Station", headerText: "Elevator out of service at Museum" },
          ],
        },
      ],
    });

    const html = renderToStaticMarkup(
      <HybridRouteDetailPanel
        endpoints={endpoints}
        candidate={c1}
        limitPct={8.33}
        expandedWalkLegs={[0]}
        expandedTransitLegs={[1]}
        activeHybridStep={{ legIndex: 0, stepIndex: 1 }}
        onBack={vi.fn()}
        onToggleWalkLeg={vi.fn()}
        onToggleTransitStops={vi.fn()}
        onSelectStep={vi.fn()}
        nav={null}
        navigation={idle}
      />,
    );

    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('role="tabpanel"');
    expect(html).not.toContain("aria-labelledby");
    expect(html).toContain("Elevator out of service at Museum");
    expect(html).toContain("Wellesley Station");
    expect(html).toContain("Turn right onto Bay St");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("bg-surface-neutral");
  });

  it("renders unverified steepest note, google_fallback, blocked walk leg, and not_accessible transit leg", () => {
    const blockedCandidate = makeCandidate("2", {
      accessibilityStatus: "blocked",
      legs: [
        {
          type: "walk",
          source: "google_fallback",
          reason: "OUT_OF_COVERAGE",
          origin: endpoints.origin.location,
          destination: { lat: 43.66, lng: -79.39 },
          distanceM: 220,
          durationSec: 190,
          points: [
            [43.659, -79.389],
            [43.66, -79.39],
          ],
          instructions: ["Head west on College St"],
        },
        {
          ...(makeCandidate("2").legs[1]! as Extract<
            HybridRouteCandidate["legs"][number],
            { type: "transit" }
          >),
          accessibility: "not_accessible",
          intermediateStops: [],
        },
        {
          type: "walk",
          source: "blocked",
          reason: "SLOPE_LIMIT_EXCEEDED",
          origin: { lat: 43.667, lng: -79.3935 },
          destination: endpoints.destination.location,
          diagnostic: { minRequiredGradePct: 11.2, blockingWarnings: [] },
          fallbackPreview: {
            distanceM: 180,
            durationSec: 150,
            points: [
              [43.667, -79.3935],
              [43.6677, -79.3948],
            ],
          },
        },
      ],
      summary: {
        ...makeCandidate("2").summary,
        unverifiedWalkLegCount: 1,
        blockedWalkLegCount: 1,
        notAccessibleTransitLegCount: 1,
      },
    });

    const html = renderToStaticMarkup(
      <HybridRouteDetailPanel
        endpoints={endpoints}
        candidate={blockedCandidate}
        limitPct={8.33}
        expandedWalkLegs={[]}
        expandedTransitLegs={[]}
        activeHybridStep={null}
        onBack={vi.fn()}
        onToggleWalkLeg={vi.fn()}
        onToggleTransitStops={vi.fn()}
        onSelectStep={vi.fn()}
        nav={null}
        navigation={idle}
      />,
    );

    expect(html).toContain("Walking slope not verified along this route");
    expect(html).toContain("outside RollTO slope coverage");
    expect(html).toContain("Wheelchair inaccessible");
    expect(html).toContain("Walk blocked — gentlest slope is 11.2% (exceeds your 8.33% limit)");
    expect(html).not.toContain("Show stops");
  });

  it("displays distinct inaccessible station count in banner alongside per-stop warnings", () => {
    const base = makeCandidate("1");
    const transitLeg = base.legs[1]! as Extract<
      HybridRouteCandidate["legs"][number],
      { type: "transit" }
    >;
    const candidate = makeCandidate("1", {
      accessibilityStatus: "blocked",
      legs: [
        base.legs[0]!,
        {
          ...transitLeg,
          accessibility: "not_accessible",
          departureStop: {
            ...transitLeg.departureStop,
            name: "College Station",
            accessibility: "not_accessible",
          },
          arrivalStop: {
            ...transitLeg.arrivalStop,
            name: "Museum Station",
            accessibility: "not_accessible",
          },
        },
      ],
      summary: {
        ...base.summary,
        notAccessibleTransitLegCount: 1,
        notAccessibleStationCount: 2,
      },
    });

    const html = renderToStaticMarkup(
      <HybridRouteDetailPanel
        endpoints={endpoints}
        candidate={candidate}
        limitPct={8.33}
        expandedWalkLegs={[]}
        expandedTransitLegs={[1]}
        activeHybridStep={null}
        onBack={vi.fn()}
        onToggleWalkLeg={vi.fn()}
        onToggleTransitStops={vi.fn()}
        onSelectStep={vi.fn()}
        nav={null}
        navigation={idle}
      />,
    );

    expect(html).toContain("Route blocked:");
    expect(html).toContain("2 inaccessible stations");
    expect(html).not.toContain("Accessible entrance: University NW Elevator");
    expect(html.match(/Wheelchair inaccessible — station lacks step-free access/g)).toHaveLength(2);
  });
});
