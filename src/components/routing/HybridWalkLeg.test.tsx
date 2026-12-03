import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HybridRouteCandidate, WalkLeg } from "@/lib/routing";
import type { TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
import { testRoute } from "@/lib/routing-client/testRoutes";
import { directionsReducer, initialDirectionsState, selectDirectionsView } from "./directionsState";
import { HybridWalkLeg } from "./HybridWalkLeg";

function leveltoLeg(
  mode: "recommended" | "shortest" = "recommended",
): Extract<WalkLeg, { source: "levelto" }> {
  return {
    type: "walk",
    source: "levelto",
    origin: { lat: 43.6613, lng: -79.3832 },
    destination: { lat: 43.6709, lng: -79.3857 },
    route: testRoute(mode),
  };
}

describe("HybridWalkLeg", () => {
  it("renders levelto walk leg collapsed by default with duration, distance, max grade, and stair warning badge", () => {
    const cleanHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={leveltoLeg("recommended")}
          legIndex={0}
          limitPct={8.33}
          expanded={false}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );

    expect(cleanHtml).toContain('aria-expanded="false"');
    expect(cleanHtml).toContain('aria-controls="hybrid-walk-steps-0"');
    expect(cleanHtml).toContain("Walk 12–18 min (450 m)");
    expect(cleanHtml).toContain("max 6.8%");
    expect(cleanHtml).not.toContain("possible stair");
    expect(cleanHtml).not.toContain("<ol");

    const stairHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={leveltoLeg("shortest")}
          legIndex={2}
          limitPct={8.33}
          expanded={false}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );

    expect(stairHtml).toContain('aria-expanded="false"');
    expect(stairHtml).toContain('aria-controls="hybrid-walk-steps-2"');
    expect(stairHtml).toContain("Walk 10–15 min (400 m)");
    expect(stairHtml).toContain("max 3.4%");
    expect(stairHtml).toContain("1 possible stair");
    expect(stairHtml).toContain("/figma/r-stairs-glyph.svg");
    expect(stairHtml).toContain("#fffaeb");
  });

  it("renders expanded levelto step rows with maneuver icons, APS abbr, directional grade glyph, sidewalk label, and alert notes", () => {
    const base = testRoute("recommended");
    const customRoute = {
      ...base,
      segments: [
        {
          ...base.segments[0]!,
          lengthM: 30,
          gradePct: 1.0,
          sidewalk: "crosswalk" as const,
          flags: { stairsSuspected: false, apsSignal: true, unpavedPossible: false },
        },
        {
          ...base.segments[1]!,
          lengthM: 90,
          gradePct: -6.5,
          sidewalk: "none" as const,
          flags: { stairsSuspected: true, apsSignal: false, unpavedPossible: false },
        },
      ],
      steps: [
        {
          instruction: "Turn left at College crosswalk",
          maneuver: "crosswalk" as const,
          turn: "left" as const,
          distanceM: 30,
          durationSec: 25,
          maxGradePct: 1.0,
          location: { lat: 43.66, lng: -79.39 },
        },
        {
          instruction: "Continue down St George St",
          maneuver: "straight" as const,
          distanceM: 90,
          durationSec: 80,
          maxGradePct: 6.5,
          location: { lat: 43.661, lng: -79.391 },
        },
        {
          instruction: "Arrive at Queen's Park Station",
          maneuver: "arrive" as const,
          distanceM: 0,
          durationSec: 0,
          maxGradePct: 0,
          location: { lat: 43.662, lng: -79.392 },
        },
      ],
      warnings: [
        {
          code: "STAIR_SUSPECTED" as const,
          severity: "warn" as const,
          message: "Possible stair · you chose No stairs",
          location: { lat: 43.661, lng: -79.391 },
        },
      ],
    };

    const html = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={{
            ...leveltoLeg("recommended"),
            route: customRoute,
          }}
          legIndex={0}
          limitPct={8.33}
          expanded={true}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('id="hybrid-walk-steps-0"');
    expect(html).toContain("/figma/r-corner-up-left.svg");
    expect(html).toContain("/figma/r-arrow-up.svg");
    expect(html).toContain("Turn left at College crosswalk");
    expect(html).toContain("30 m");
    expect(html).toContain("Crosswalk");
    expect(html).toContain(
      '<abbr title="Accessible pedestrian signal" aria-label="Accessible pedestrian signal"',
    );
    expect(html).toContain(">APS</abbr>");
    expect(html).toContain("Continue down St George St");
    expect(html).toContain("90 m");
    expect(html).toContain("No sidewalk");
    expect(html).toContain("Downhill 6.5%");
    expect(html).toContain("/figma/r-icon-up.svg");
    expect(html).toContain("-scale-y-100");
    expect(html).toContain("/figma/r-alert-circle.svg");
    expect(html).toContain("Possible stair · you chose No stairs");
    expect(html).toContain("Arrive at Queen&#x27;s Park Station");
  });

  it("highlights active step with #f1f0f9 and #5654c4 bar and clears activeHybridStep on collapse or candidate switch", () => {
    const leg = leveltoLeg("recommended");
    const makeCandidate = (): HybridRouteCandidate => ({
      accessibilityStatus: "accessible",
      legs: [leg],
      summary: {
        totalDistanceM: 450,
        totalDurationSec: 830,
        walkDistanceM: 450,
        walkDurationSec: 830,
        transitDistanceM: 0,
        transitDurationSec: 0,
        waitDurationSec: 0,
        maxAbsGradePct: 6.8,
        totalClimbM: 6,
        totalDescentM: 1,
        stairWarningCount: 0,
        transferCount: 0,
        unverifiedWalkLegCount: 0,
        blockedWalkLegCount: 0,
        notAccessibleTransitLegCount: 0,
        elevatorOutageCount: 0,
      },
    });
    const trip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-walk-step",
      straightDistanceM: 1500,
      candidates: [makeCandidate(), makeCandidate()],
    };

    let state = initialDirectionsState();
    state = directionsReducer(state, {
      type: "OPEN_HYBRID_DETAIL",
      tripKey: trip.tripKey,
    });
    state = directionsReducer(state, {
      type: "TOGGLE_WALK_LEG",
      tripKey: trip.tripKey,
      legIndex: 0,
    });
    state = directionsReducer(state, {
      type: "SELECT_HYBRID_STEP",
      tripKey: trip.tripKey,
      step: { legIndex: 0, stepIndex: 1 },
    });

    const activeView = selectDirectionsView(state, trip);
    expect(activeView.screen).toBe("hybrid_detail");
    if (activeView.screen !== "hybrid_detail") throw new Error("Expected hybrid_detail");

    const activeHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={leg}
          legIndex={0}
          limitPct={8.33}
          expanded={activeView.expandedWalkLegs.includes(0)}
          activeStepIndex={
            activeView.activeHybridStep?.legIndex === 0
              ? activeView.activeHybridStep.stepIndex
              : null
          }
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );

    expect(activeHtml).toContain('aria-pressed="true"');
    expect(activeHtml).toContain("#f1f0f9");
    expect(activeHtml).toContain("#5654c4");

    // Collapsing the owning walk leg clears activeHybridStep
    const collapsedState = directionsReducer(state, {
      type: "TOGGLE_WALK_LEG",
      tripKey: trip.tripKey,
      legIndex: 0,
    });
    const collapsedView = selectDirectionsView(collapsedState, trip);
    if (collapsedView.screen !== "hybrid_detail") throw new Error("Expected hybrid_detail");
    expect(collapsedView.activeHybridStep).toBeNull();

    const collapsedHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={leg}
          legIndex={0}
          limitPct={8.33}
          expanded={collapsedView.expandedWalkLegs.includes(0)}
          activeStepIndex={
            collapsedView.activeHybridStep?.legIndex === 0
              ? collapsedView.activeHybridStep.stepIndex
              : null
          }
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain('aria-pressed="true"');

    // Switching candidate also clears activeHybridStep and expandedWalkLegs
    const switchedState = directionsReducer(state, {
      type: "SELECT_CANDIDATE",
      tripKey: trip.tripKey,
      index: 1,
    });
    const switchedView = selectDirectionsView(switchedState, trip);
    if (switchedView.screen !== "hybrid_detail") throw new Error("Expected hybrid_detail");
    expect(switchedView.candidateIndex).toBe(1);
    expect(switchedView.expandedWalkLegs).toEqual([]);
    expect(switchedView.activeHybridStep).toBeNull();
  });

  it("renders distinct google_fallback cards for INDOOR_TRANSFER vs OUT_OF_COVERAGE/DISCONNECTED and collapsible instructions", () => {
    const makeFallback = (
      reason: Extract<WalkLeg, { source: "google_fallback" }>["reason"],
      distanceM: number,
      instructions: string[] = [],
    ): Extract<WalkLeg, { source: "google_fallback" }> => ({
      type: "walk",
      source: "google_fallback",
      reason,
      origin: { lat: 43.659, lng: -79.389 },
      destination: { lat: 43.66, lng: -79.39 },
      distanceM,
      durationSec: 180,
      points: [
        [43.659, -79.389],
        [43.66, -79.39],
      ],
      instructions,
    });

    const indoorHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={makeFallback("INDOOR_TRANSFER", 65, ["Follow signs to Line 2"])}
          legIndex={1}
          limitPct={8.33}
          expanded={false}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );
    expect(indoorHtml).toContain("Indoor transfer · ~65 m · accessibility not verified");
    expect(indoorHtml).toContain('aria-expanded="false"');
    expect(indoorHtml).toContain('aria-controls="hybrid-walk-instructions-1"');
    expect(indoorHtml).toContain("Show instructions (1)");
    expect(indoorHtml).toContain("min-h-6");
    expect(indoorHtml).toContain("px-1.5");
    expect(indoorHtml).toContain("py-0.5");
    expect(indoorHtml).not.toContain("Show directions");
    expect(indoorHtml).not.toContain("Follow signs to Line 2");
    expect(indoorHtml).not.toContain("#fffaeb");

    const indoorOpenHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={makeFallback("INDOOR_TRANSFER", 65, ["Follow signs to Line 2"])}
          legIndex={1}
          limitPct={8.33}
          expanded={false}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
          defaultInstructionsOpen={true}
        />
      </ul>,
    );
    expect(indoorOpenHtml).toContain('aria-expanded="true"');
    expect(indoorOpenHtml).toContain('id="hybrid-walk-instructions-1"');
    expect(indoorOpenHtml).toContain("Hide instructions");
    expect(indoorOpenHtml).not.toContain("Hide directions");
    expect(indoorOpenHtml).toContain("Follow signs to Line 2");

    const outHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={makeFallback("OUT_OF_COVERAGE", 220, ["Head west on College St"])}
          legIndex={0}
          limitPct={8.33}
          expanded={false}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );
    expect(outHtml).toContain("Unverified walk · 220 m — outside LevelTO slope coverage");
    expect(outHtml).toContain("#fffaeb");
    expect(outHtml).toContain('aria-expanded="false"');
    expect(outHtml).not.toContain("Head west on College St");

    const gapHtml = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={makeFallback("DISCONNECTED", 180, [])}
          legIndex={2}
          limitPct={8.33}
          expanded={false}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );
    expect(gapHtml).toContain("Unverified walk · 180 m — walking network gap");
    expect(gapHtml).toContain("#fffaeb");
    expect(gapHtml).not.toContain("aria-expanded");
  });

  it("renders blocked walk leg diagnostic comparing Minimum Required Grade vs Grade Limit and fallbackPreview", () => {
    const blockedLeg: Extract<WalkLeg, { source: "blocked" }> = {
      type: "walk",
      source: "blocked",
      reason: "SLOPE_LIMIT_EXCEEDED",
      origin: { lat: 43.667, lng: -79.3935 },
      destination: { lat: 43.6677, lng: -79.3948 },
      diagnostic: {
        minRequiredGradePct: 11.2,
        blockingWarnings: ["Slope 11.2% on St George St"],
      },
      fallbackPreview: {
        distanceM: 180,
        durationSec: 150,
        points: [
          [43.667, -79.3935],
          [43.6677, -79.3948],
        ],
      },
    };

    const html = renderToStaticMarkup(
      <ul>
        <HybridWalkLeg
          leg={blockedLeg}
          legIndex={0}
          limitPct={8.33}
          expanded={false}
          activeStepIndex={null}
          onToggleExpand={vi.fn()}
          onSelectStep={vi.fn()}
        />
      </ul>,
    );

    expect(html).toContain("Walk blocked — gentlest slope is 11.2% (exceeds your 8.33% limit)");
    expect(html).toContain("Minimum Required Grade");
    expect(html).toContain("11.2%");
    expect(html).toContain("Grade Limit");
    expect(html).toContain("8.33%");
    expect(html).toContain("180 m");
    expect(html).toContain("~3 min");
    expect(html).toContain("Slope 11.2% on St George St");
    expect(html).toContain("#fef3f2");
  });
});
