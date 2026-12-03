import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import { DEFAULT_ROUTE_OPTIONS } from "@/lib/routing/route-options";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import type { TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
import { testRoute } from "@/lib/routing-client/testRoutes";
import { RouteChoicePanel } from "./RouteChoicePanel";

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

function makeCandidate({
  shortName,
  lineName,
  vehicleType = "SUBWAY",
  accessibilityStatus,
  transitDurationSec,
  stairWarningCount = 0,
  walkDistanceM = 450,
  maxAbsGradePct = 4.2,
}: {
  shortName: string;
  lineName: string;
  vehicleType?: string;
  accessibilityStatus: HybridRouteCandidate["accessibilityStatus"];
  transitDurationSec: number;
  stairWarningCount?: number;
  walkDistanceM?: number;
  maxAbsGradePct?: number | null;
}): HybridRouteCandidate {
  const walkRoute = testRoute("recommended");
  return {
    accessibilityStatus,
    legs: [
      ...(walkDistanceM > 0
        ? [
            {
              type: "walk" as const,
              source: "levelto" as const,
              origin: endpoints.origin.location,
              destination: endpoints.destination.location,
              route: walkRoute,
            },
          ]
        : []),
      {
        type: "transit",
        departureStop: { name: "Queen's Park Station", location: endpoints.origin.location },
        arrivalStop: { name: "Museum Station", location: endpoints.destination.location },
        line: { name: lineName, shortName, vehicleType },
        stopCount: 2,
        distanceM: 1200,
        durationSec: transitDurationSec,
        points: [
          [43.659, -79.389],
          [43.6677, -79.3948],
        ],
        accessibility: accessibilityStatus === "blocked" ? "not_accessible" : "accessible",
      },
    ],
    summary: {
      totalDistanceM: 1200 + walkDistanceM,
      totalDurationSec: transitDurationSec,
      walkDistanceM,
      walkDurationSec: 0,
      transitDistanceM: 1200,
      transitDurationSec,
      waitDurationSec: 0,
      maxAbsGradePct,
      totalClimbM: 0,
      totalDescentM: 0,
      stairWarningCount,
      transferCount: 0,
      unverifiedWalkLegCount: 0,
      blockedWalkLegCount: 0,
      notAccessibleTransitLegCount: accessibilityStatus === "blocked" ? 1 : 0,
      elevatorOutageCount: accessibilityStatus === "partial" ? 1 : 0,
    },
  };
}

describe("RouteChoicePanel", () => {
  it("renders selectable hybrid route cards matching walk cards, descriptive names, status chips, and out-of-bounds fallback", () => {
    const trip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-choice",
      straightDistanceM: 1500,
      candidates: [
        makeCandidate({
          shortName: "1",
          lineName: "Line 1 Yonge-University",
          vehicleType: "SUBWAY",
          accessibilityStatus: "accessible",
          transitDurationSec: 600,
        }),
        makeCandidate({
          shortName: "510",
          lineName: "Spadina",
          vehicleType: "TRAM",
          accessibilityStatus: "partial",
          transitDurationSec: 1200,
          stairWarningCount: 2,
        }),
        makeCandidate({
          shortName: "7",
          lineName: "Bathurst",
          vehicleType: "BUS",
          accessibilityStatus: "blocked",
          transitDurationSec: 900,
          walkDistanceM: 0,
          maxAbsGradePct: null,
        }),
      ],
    };

    const baseProps = {
      endpoints,
      state: trip,
      selectedId: null,
      preset: "manual" as const,
      options: DEFAULT_ROUTE_OPTIONS,
      onOptionsChange: vi.fn(),
      optionsOpen: false,
      onPreview: vi.fn(),
      onDetails: vi.fn(),
      onStart: vi.fn(),
      onPreviewHybrid: vi.fn(),
      onOpenHybridDetail: vi.fn(),
      onToggleOptions: vi.fn(),
      onStartChange: vi.fn(),
      onStopChange: vi.fn(),
      onAddStop: vi.fn(),
      onRemoveStop: vi.fn(),
      onReorderStop: vi.fn(),
      onSwap: vi.fn(),
      onClose: vi.fn(),
    };

    const defaultHtml = renderToStaticMarkup(<RouteChoicePanel {...baseProps} />);
    expect(defaultHtml).toContain('aria-label="Transit routes"');
    expect(defaultHtml).not.toContain('aria-label="Routes"');
    expect(defaultHtml).toContain("Subway Line 1 Yonge-University");
    expect(defaultHtml).toContain("Streetcar 510 Spadina");
    expect(defaultHtml).toContain("Bus 7 Bathurst");
    expect(defaultHtml).toContain(">Line 1<");
    expect(defaultHtml).toContain(">510<");
    expect(defaultHtml).toContain(">7<");
    expect(defaultHtml).toContain("From Queen&#x27;s Park Station · Walk 450 m · Max slope 4.2%");
    expect(defaultHtml).toContain("Wheelchair accessible");
    expect(defaultHtml).toContain("Partial · 1 elevator outage");
    expect(defaultHtml).toContain("2 possible stairs");
    expect(defaultHtml).toContain("Blocked · wheelchair inaccessible station");
    expect(defaultHtml.match(/aria-current="true"/g)).toHaveLength(1);
    // One mode icon per card: subway and streetcar share the train, the bus has its own.
    expect(defaultHtml.match(/src="\/figma\/mode-train\.svg"/g)).toHaveLength(2);
    expect(defaultHtml.match(/src="\/figma\/mode-bus\.svg"/g)).toHaveLength(1);
    expect(defaultHtml).not.toContain("route-radio");
    expect(defaultHtml).not.toContain(">Details</button>");
    expect(defaultHtml).toContain(
      "Open details for Subway Line 1 Yonge-University, about 10 min, 1.6 km",
    );
    expect(defaultHtml).toContain("Open details for Subway Line 1 Yonge-University");

    const selectedSecondHtml = renderToStaticMarkup(
      <RouteChoicePanel {...baseProps} hybridCandidateIndex={1} />,
    );
    expect(selectedSecondHtml.match(/aria-current="true"/g)).toHaveLength(1);
    expect(selectedSecondHtml).not.toContain(">Details</button>");
    expect(selectedSecondHtml).toMatch(
      /aria-current="true" aria-label="Open details for Streetcar 510/,
    );

    const outOfBoundsHtml = renderToStaticMarkup(
      <RouteChoicePanel {...baseProps} hybridCandidateIndex={9} />,
    );
    expect(outOfBoundsHtml).toMatch(
      /aria-current="true" aria-label="Open details for Subway Line 1/,
    );
  });

  it("renders one companion walk card below transit candidates with km distance and Start navigation when selected", () => {
    const baseWalk = testRoute("recommended");
    const longWalk = {
      ...baseWalk,
      summary: {
        ...baseWalk.summary,
        distanceM: 1520,
        durationSec: 1800,
      },
    };
    const trip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-mixed",
      straightDistanceM: 1500,
      candidates: [
        makeCandidate({
          shortName: "1",
          lineName: "Line 1 Yonge-University",
          vehicleType: "SUBWAY",
          accessibilityStatus: "accessible",
          transitDurationSec: 600,
        }),
      ],
      walkRoute: longWalk,
    };

    const baseProps = {
      endpoints,
      state: trip,
      selectedId: null,
      preset: "manual" as const,
      options: DEFAULT_ROUTE_OPTIONS,
      onOptionsChange: vi.fn(),
      optionsOpen: false,
      onPreview: vi.fn(),
      onDetails: vi.fn(),
      onStart: vi.fn(),
      onPreviewHybrid: vi.fn(),
      onOpenHybridDetail: vi.fn(),
      onToggleOptions: vi.fn(),
      onStartChange: vi.fn(),
      onStopChange: vi.fn(),
      onAddStop: vi.fn(),
      onRemoveStop: vi.fn(),
      onReorderStop: vi.fn(),
      onSwap: vi.fn(),
      onClose: vi.fn(),
    };

    const transitSelectedHtml = renderToStaticMarkup(<RouteChoicePanel {...baseProps} />);
    expect(transitSelectedHtml).toContain("via Bay St");
    expect(transitSelectedHtml).toContain("1.5 km");
    expect(transitSelectedHtml).not.toContain("1520 m");
    expect(transitSelectedHtml).not.toContain("via Yonge St");
    expect(transitSelectedHtml).not.toContain("Start navigation");
    expect(transitSelectedHtml.match(/aria-current="true"/g)).toHaveLength(1);
    expect(transitSelectedHtml).toMatch(
      /aria-current="true" aria-label="Open details for Subway Line 1/,
    );
    // Transit list appears before the companion walk card
    expect(transitSelectedHtml.indexOf('aria-label="Transit routes"')).toBeLessThan(
      transitSelectedHtml.indexOf("via Bay St"),
    );

    const walkSelectedHtml = renderToStaticMarkup(
      <RouteChoicePanel {...baseProps} selectedId="recommended" />,
    );
    expect(walkSelectedHtml.match(/aria-current="true"/g)).toHaveLength(1);
    expect(walkSelectedHtml).toMatch(/aria-current="true" aria-label="Open details for via Bay St/);
    expect(walkSelectedHtml).toContain("Start navigation");

    // Walk-only < 1,000 m keeps metres; >= 1,000 m formats in kilometres
    const shortReadyHtml = renderToStaticMarkup(
      <RouteChoicePanel
        {...baseProps}
        state={{ status: "ready", routes: [{ id: "recommended", result: baseWalk }] }}
        selectedId="recommended"
      />,
    );
    expect(shortReadyHtml).toContain("450 m");

    const longReadyHtml = renderToStaticMarkup(
      <RouteChoicePanel
        {...baseProps}
        state={{ status: "ready", routes: [{ id: "recommended", result: longWalk }] }}
        selectedId="recommended"
      />,
    );
    expect(longReadyHtml).toContain("1.5 km");
    expect(longReadyHtml).not.toContain("1520 m");
  });

  it("promotes the passable companion walk card above all-blocked transit candidates, but keeps it below when any candidate is accessible or partial", () => {
    const blockedSubway = makeCandidate({
      shortName: "1",
      lineName: "Line 1 Yonge-University",
      vehicleType: "SUBWAY",
      accessibilityStatus: "blocked",
      transitDurationSec: 600,
    });
    const partialStreetcar = makeCandidate({
      shortName: "510",
      lineName: "Spadina",
      vehicleType: "TRAM",
      accessibilityStatus: "partial",
      transitDurationSec: 900,
    });
    const baseWalk = testRoute("recommended");

    const baseProps = {
      endpoints,
      selectedId: null as "recommended" | "shortest" | null,
      preset: "manual" as const,
      options: DEFAULT_ROUTE_OPTIONS,
      onOptionsChange: vi.fn(),
      optionsOpen: false,
      onPreview: vi.fn(),
      onDetails: vi.fn(),
      onStart: vi.fn(),
      onPreviewHybrid: vi.fn(),
      onOpenHybridDetail: vi.fn(),
      onToggleOptions: vi.fn(),
      onStartChange: vi.fn(),
      onStopChange: vi.fn(),
      onAddStop: vi.fn(),
      onRemoveStop: vi.fn(),
      onReorderStop: vi.fn(),
      onSwap: vi.fn(),
      onClose: vi.fn(),
    };

    const promotedTrip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-promoted",
      straightDistanceM: 1500,
      candidates: [blockedSubway],
      walkRoute: baseWalk,
    };
    const promotedHtml = renderToStaticMarkup(
      <RouteChoicePanel {...baseProps} state={promotedTrip} selectedId="recommended" />,
    );
    expect(promotedHtml.indexOf('aria-label="Walking route"')).toBeLessThan(
      promotedHtml.indexOf('aria-label="Transit routes"'),
    );
    expect(promotedHtml.match(/aria-current="true"/g)).toHaveLength(1);
    expect(promotedHtml).toMatch(/aria-current="true" aria-label="Open details for via Bay St/);
    expect(promotedHtml).toContain("Start navigation");

    const mixedWithPartialTrip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-partial",
      straightDistanceM: 1500,
      candidates: [blockedSubway, partialStreetcar],
      walkRoute: baseWalk,
    };
    const partialHtml = renderToStaticMarkup(
      <RouteChoicePanel {...baseProps} state={mixedWithPartialTrip} />,
    );
    expect(partialHtml.indexOf('aria-label="Transit routes"')).toBeLessThan(
      partialHtml.indexOf('aria-label="Walking route"'),
    );
    expect(partialHtml).toMatch(
      /aria-current="true" aria-label="Open details for Subway Line 1 Yonge-University/,
    );
  });

  it("renders a non-navigable informational card when transit exists and the companion walk fails", () => {
    const blockedSubway = makeCandidate({
      shortName: "1",
      lineName: "Line 1 Yonge-University",
      vehicleType: "SUBWAY",
      accessibilityStatus: "blocked",
      transitDurationSec: 600,
    });
    const baseProps = {
      endpoints,
      selectedId: "recommended" as const,
      preset: "manual" as const,
      options: { ...DEFAULT_ROUTE_OPTIONS, maxUpPct: 6, maxDownPct: 6 },
      onOptionsChange: vi.fn(),
      optionsOpen: false,
      onPreview: vi.fn(),
      onDetails: vi.fn(),
      onStart: vi.fn(),
      onPreviewHybrid: vi.fn(),
      onOpenHybridDetail: vi.fn(),
      onToggleOptions: vi.fn(),
      onStartChange: vi.fn(),
      onStopChange: vi.fn(),
      onAddStop: vi.fn(),
      onRemoveStop: vi.fn(),
      onReorderStop: vi.fn(),
      onSwap: vi.fn(),
      onClose: vi.fn(),
    };

    const unroutableHtml = renderToStaticMarkup(
      <RouteChoicePanel
        {...baseProps}
        state={{
          status: "hybrid",
          tripKey: "trip-unroutable",
          straightDistanceM: 1500,
          candidates: [blockedSubway],
          walkRoute: {
            status: "UNROUTABLE_UNDER_PRESET",
            reason: "SLOPE_LIMIT_EXCEEDED",
            diagnostic: { minRequiredGradePct: 9.4, blockingWarnings: [] },
          },
        }}
      />,
    );
    const walkListMatch = unroutableHtml.match(/<ul aria-label="Walking route">[\s\S]*?<\/ul>/);
    expect(walkListMatch).not.toBeNull();
    const walkListHtml = walkListMatch![0];
    expect(unroutableHtml.indexOf('aria-label="Transit routes"')).toBeLessThan(
      unroutableHtml.indexOf('aria-label="Walking route"'),
    );
    expect(walkListHtml).toContain('src="/figma/mode-wheelchair.png"');
    expect(walkListHtml).toContain("No route within your limits.");
    expect(walkListHtml).toContain(
      "The gentlest way there still has a slope of 9.4%, steeper than your 6% limit.",
    );
    expect(walkListHtml).not.toContain("<button");
    expect(walkListHtml).not.toContain("Start navigation");
    expect(walkListHtml).not.toContain('aria-current="true"');

    const outOfCoverageHtml = renderToStaticMarkup(
      <RouteChoicePanel
        {...baseProps}
        state={{
          status: "hybrid",
          tripKey: "trip-ooc",
          straightDistanceM: 1500,
          candidates: [blockedSubway],
          walkRoute: { status: "OUT_OF_COVERAGE", nearestNodeDistM: 3200 },
        }}
      />,
    );
    const oocWalkList = outOfCoverageHtml.match(
      /<ul aria-label="Walking route">[\s\S]*?<\/ul>/,
    )?.[0];
    expect(oocWalkList).toBeDefined();
    expect(oocWalkList).toContain("Walking routes are not available here yet.");
    expect(oocWalkList).toContain(
      "RollTO covers pedestrian sidewalks and paths across the City of Toronto.",
    );
    expect(oocWalkList).not.toContain("<button");

    const disconnectedHtml = renderToStaticMarkup(
      <RouteChoicePanel
        {...baseProps}
        state={{
          status: "hybrid",
          tripKey: "trip-disc",
          straightDistanceM: 1500,
          candidates: [blockedSubway],
          walkRoute: { status: "DISCONNECTED" },
        }}
      />,
    );
    const discWalkList = disconnectedHtml.match(
      /<ul aria-label="Walking route">[\s\S]*?<\/ul>/,
    )?.[0];
    expect(discWalkList).toBeDefined();
    expect(discWalkList).toContain("We could not connect these two places on the walking network.");
    expect(discWalkList).not.toContain("<button");
  });
});
