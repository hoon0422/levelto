import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import { hybridStatusBannerSummary } from "@/lib/routing-client/hybridTransitView";
import { testRoute } from "@/lib/routing-client/testRoutes";
import { HybridStatusBanner } from "./HybridStatusBanner";

function makeCandidate(overrides: Partial<HybridRouteCandidate> = {}): HybridRouteCandidate {
  const walkRoute = testRoute("recommended");
  return {
    accessibilityStatus: "accessible",
    legs: [
      {
        type: "walk",
        source: "levelto",
        origin: { lat: 43.659, lng: -79.389 },
        destination: { lat: 43.6599, lng: -79.3905 },
        route: walkRoute,
      },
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
          [43.667, -79.3935],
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

describe("HybridStatusBanner", () => {
  it("omits banner for accessible candidates or candidates with zero issue counts", () => {
    const accessible = makeCandidate();
    expect(hybridStatusBannerSummary(accessible)).toBeNull();
    expect(renderToStaticMarkup(<HybridStatusBanner candidate={accessible} />)).toBe("");

    const zeroCountsPartial = makeCandidate({ accessibilityStatus: "partial" });
    expect(hybridStatusBannerSummary(zeroCountsPartial)).toBeNull();
    expect(renderToStaticMarkup(<HybridStatusBanner candidate={zeroCountsPartial} />)).toBe("");
  });

  it("summarizes elevator outages, inaccessible stations, blocked walk legs, and unverified walk legs", () => {
    const partial = makeCandidate({
      accessibilityStatus: "partial",
      summary: {
        ...makeCandidate().summary,
        elevatorOutageCount: 1,
        unverifiedWalkLegCount: 2,
      },
    });
    expect(hybridStatusBannerSummary(partial)).toEqual({
      status: "partial",
      title: "Partial accessibility",
      detail: "1 elevator outage · 2 unverified walk legs",
    });

    const partialHtml = renderToStaticMarkup(<HybridStatusBanner candidate={partial} />);
    expect(partialHtml).toContain('role="status"');
    expect(partialHtml).toContain("Partial accessibility:");
    expect(partialHtml).toContain("1 elevator outage · 2 unverified walk legs");

    const blocked = makeCandidate({
      accessibilityStatus: "blocked",
      summary: {
        ...makeCandidate().summary,
        notAccessibleTransitLegCount: 2,
        blockedWalkLegCount: 1,
      },
    });
    expect(hybridStatusBannerSummary(blocked)).toEqual({
      status: "blocked",
      title: "Route blocked",
      detail: "2 inaccessible stations · 1 blocked walk leg",
    });

    const blockedHtml = renderToStaticMarkup(<HybridStatusBanner candidate={blocked} />);
    expect(blockedHtml).toContain('role="status"');
    expect(blockedHtml).toContain("Route blocked:");
    expect(blockedHtml).toContain("2 inaccessible stations · 1 blocked walk leg");
  });

  it("prefers summary.notAccessibleStationCount over notAccessibleTransitLegCount when present", () => {
    const sharedTransfer = makeCandidate({
      accessibilityStatus: "blocked",
      summary: {
        ...makeCandidate().summary,
        notAccessibleTransitLegCount: 2,
        notAccessibleStationCount: 1,
      },
    });
    expect(hybridStatusBannerSummary(sharedTransfer)).toEqual({
      status: "blocked",
      title: "Route blocked",
      detail: "1 inaccessible station",
    });
    expect(renderToStaticMarkup(<HybridStatusBanner candidate={sharedTransfer} />)).toContain(
      "1 inaccessible station",
    );

    const bothStopsOnOneLeg = makeCandidate({
      accessibilityStatus: "blocked",
      summary: {
        ...makeCandidate().summary,
        notAccessibleTransitLegCount: 1,
        notAccessibleStationCount: 2,
      },
    });
    expect(hybridStatusBannerSummary(bothStopsOnOneLeg)).toEqual({
      status: "blocked",
      title: "Route blocked",
      detail: "2 inaccessible stations",
    });
    expect(renderToStaticMarkup(<HybridStatusBanner candidate={bothStopsOnOneLeg} />)).toContain(
      "2 inaccessible stations",
    );
  });
});
