import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import { testRoute } from "@/lib/routing-client/testRoutes";
import {
  candidateTabView,
  hybridStatusBannerSummary,
  nextCandidateTabIndex,
} from "@/lib/routing-client/hybridTransitView";
import { HybridCandidateTabs, HybridStatusBanner } from "./HybridCandidateTabs";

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

describe("HybridCandidateTabs", () => {
  it("omits role=tablist when there are fewer than 2 candidates", () => {
    const emptyHtml = renderToStaticMarkup(
      <HybridCandidateTabs candidates={[]} selectedIndex={0} onSelect={vi.fn()} />,
    );
    expect(emptyHtml).toBe("");

    const singleHtml = renderToStaticMarkup(
      <HybridCandidateTabs candidates={[makeCandidate()]} selectedIndex={0} onSelect={vi.fn()} />,
    );
    expect(singleHtml).toBe("");
    expect(singleHtml).not.toContain('role="tablist"');
  });

  it("renders role=tablist and tab summaries with color fallbacks, duration range, departure fallback, and status icons", () => {
    const c1 = makeCandidate();
    const c2 = makeCandidate({
      accessibilityStatus: "partial",
      legs: [
        {
          type: "transit",
          departureStop: {
            name: "Spadina Station",
            location: { lat: 43.667, lng: -79.403 },
          },
          arrivalStop: {
            name: "King Station",
            location: { lat: 43.649, lng: -79.378 },
          },
          line: {
            name: "Spadina",
            shortName: "510",
            color: "",
            textColor: undefined,
            vehicleType: "STREETCAR",
          },
          stopCount: 6,
          distanceM: 2200,
          durationSec: 840,
          points: [
            [43.667, -79.403],
            [43.649, -79.378],
          ],
          accessibility: "elevator_outage",
        },
        {
          type: "transit",
          departureStop: { name: "King Station", location: null, timeText: "8:15 AM" },
          arrivalStop: { name: "Union Station", location: null, timeText: "8:20 AM" },
          line: {
            name: "Line 1",
            shortName: "1",
            color: "#F0CC49",
            textColor: "#20202b",
            vehicleType: "SUBWAY",
          },
          stopCount: 1,
          distanceM: 600,
          durationSec: 180,
          points: [
            [43.649, -79.378],
            [43.645, -79.38],
          ],
          accessibility: "accessible",
        },
      ],
      summary: {
        ...c1.summary,
        walkDurationSec: 0,
        transitDurationSec: 1020,
        waitDurationSec: 120,
        elevatorOutageCount: 1,
      },
    });
    const c3 = makeCandidate({
      accessibilityStatus: "blocked",
      summary: { ...c1.summary, blockedWalkLegCount: 1 },
    });

    expect(candidateTabView(c2)).toEqual({
      badges: [
        { label: "510", backgroundColor: "#1F7488", textColor: "#ffffff" },
        { label: "1", backgroundColor: "#F0CC49", textColor: "#20202b" },
      ],
      durationLabel: "19 min",
      departureLabel: "From Spadina Station",
      accessibilityStatus: "partial",
    });

    const html = renderToStaticMarkup(
      <HybridCandidateTabs candidates={[c1, c2, c3]} selectedIndex={1} onSelect={vi.fn()} />,
    );

    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)?.length).toBe(3);
    expect(html).toContain('id="hybrid-candidate-tab-0"');
    expect(html).toContain('id="hybrid-candidate-tab-1"');
    expect(html).toContain('id="hybrid-candidate-tab-2"');
    expect(html.match(/aria-controls="hybrid-candidate-panel"/g)?.length).toBe(3);
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain("16–19 min");
    expect(html).toContain("7:52 AM");
    expect(html).toContain("19 min");
    expect(html).toContain("From Spadina Station");
    expect(html).toContain("background-color:#1F7488;color:#ffffff");
    expect(html).toContain('<span class="sr-only">Partial accessibility</span>');
    expect(html).toContain('<span class="sr-only">Blocked route</span>');
    expect(html).not.toContain('aria-label="Partial accessibility"');
    expect(html).not.toContain('aria-label="Blocked route"');
  });

  it("renders accessible candidates without warning or blocked icons", () => {
    const html = renderToStaticMarkup(
      <HybridCandidateTabs
        candidates={[makeCandidate(), makeCandidate()]}
        selectedIndex={0}
        onSelect={vi.fn()}
      />,
    );

    expect(html).not.toContain("Partial accessibility");
    expect(html).not.toContain("Blocked route");
  });

  it("computes next tab index for ArrowRight, ArrowLeft, Home, and End keyboard navigation", () => {
    expect(nextCandidateTabIndex("ArrowRight", 0, 3)).toBe(1);
    expect(nextCandidateTabIndex("ArrowRight", 2, 3)).toBe(0);
    expect(nextCandidateTabIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(nextCandidateTabIndex("ArrowLeft", 1, 3)).toBe(0);
    expect(nextCandidateTabIndex("Home", 2, 3)).toBe(0);
    expect(nextCandidateTabIndex("End", 0, 3)).toBe(2);
    expect(nextCandidateTabIndex("Enter", 0, 3)).toBeNull();
    expect(nextCandidateTabIndex("ArrowRight", 0, 1)).toBeNull();
  });
});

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
});
