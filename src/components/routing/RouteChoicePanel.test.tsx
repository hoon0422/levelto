import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import { DEFAULT_ROUTE_OPTIONS } from "@/lib/routing/route-options";
import type { RouteEndpoints } from "@/lib/routing-client/endpoints";
import type { TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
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

function makeCandidate(
  shortName: string,
  accessibilityStatus: HybridRouteCandidate["accessibilityStatus"],
  transitDurationSec: number,
): HybridRouteCandidate {
  return {
    accessibilityStatus,
    legs: [
      {
        type: "transit",
        departureStop: { name: "Stop A", location: endpoints.origin.location },
        arrivalStop: { name: "Stop B", location: endpoints.destination.location },
        line: { name: `Line ${shortName}`, shortName, vehicleType: "SUBWAY" },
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
      totalDistanceM: 1200,
      totalDurationSec: transitDurationSec,
      walkDistanceM: 0,
      walkDurationSec: 0,
      transitDistanceM: 1200,
      transitDurationSec,
      waitDurationSec: 0,
      maxAbsGradePct: null,
      totalClimbM: 0,
      totalDescentM: 0,
      stairWarningCount: 0,
      transferCount: 0,
      unverifiedWalkLegCount: 0,
      blockedWalkLegCount: 0,
      notAccessibleTransitLegCount: accessibilityStatus === "blocked" ? 1 : 0,
      elevatorOutageCount: accessibilityStatus === "partial" ? 1 : 0,
    },
  };
}

describe("RouteChoicePanel", () => {
  it("summarizes the selected hybrid candidate on the re-entry card and defaults to candidate 0", () => {
    const trip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-reentry",
      straightDistanceM: 1500,
      candidates: [makeCandidate("1", "accessible", 600), makeCandidate("510", "partial", 1200)],
    };

    const baseProps = {
      endpoints,
      state: trip,
      selectedId: null,
      preset: "manual" as const,
      options: DEFAULT_ROUTE_OPTIONS,
      onOptionsChange: vi.fn(),
      optionsOpen: false,
      onSelect: vi.fn(),
      onPreview: vi.fn(),
      onDetails: vi.fn(),
      onStart: vi.fn(),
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
    expect(defaultHtml).toContain("Open details for 1, about 10 min");
    expect(defaultHtml).toContain("Wheelchair accessible");
    expect(defaultHtml).toContain("2 transit options");

    const selectedSecondHtml = renderToStaticMarkup(
      <RouteChoicePanel {...baseProps} hybridCandidateIndex={1} />,
    );
    expect(selectedSecondHtml).toContain("Open details for 510, about 20 min");
    expect(selectedSecondHtml).toContain("Partial · 1 elevator outage");
    expect(selectedSecondHtml).toContain("2 transit options");

    const outOfBoundsHtml = renderToStaticMarkup(
      <RouteChoicePanel {...baseProps} hybridCandidateIndex={9} />,
    );
    expect(outOfBoundsHtml).toContain("Open details for 1, about 10 min");
  });
});
