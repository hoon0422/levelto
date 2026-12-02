import { describe, expect, it } from "vitest";
import type { HybridRouteCandidate } from "@/lib/routing";
import type { TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
import { testRoute } from "@/lib/routing-client/testRoutes";
import { directionsReducer, initialDirectionsState, selectDirectionsView } from "./directionsState";

function makeCandidate(shortName = "1"): HybridRouteCandidate {
  return {
    accessibilityStatus: "accessible",
    legs: [
      {
        type: "walk",
        source: "levelto",
        origin: { lat: 43.651, lng: -79.395 },
        destination: { lat: 43.6525, lng: -79.395 },
        route: testRoute("recommended"),
      },
      {
        type: "transit",
        departureStop: {
          name: "Queen's Park",
          location: { lat: 43.6525, lng: -79.395 },
          timeText: "7:52 AM",
        },
        arrivalStop: {
          name: "Museum",
          location: { lat: 43.6625, lng: -79.395 },
          timeText: "8:00 AM",
        },
        line: { name: "Line 1", shortName, vehicleType: "SUBWAY" },
        stopCount: 2,
        distanceM: 1100,
        durationSec: 480,
        points: [
          [43.6525, -79.395],
          [43.6625, -79.395],
        ],
        accessibility: "accessible",
      },
    ],
    summary: {
      totalDistanceM: 1550,
      totalDurationSec: 1310,
      walkDistanceM: 450,
      walkDurationSec: 830,
      transitDistanceM: 1100,
      transitDurationSec: 480,
      waitDurationSec: 0,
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
  };
}

describe("directionsState", () => {
  it("auto-enters hybrid_detail for a new hybrid tripKey, returns to choice on BACK_FROM_HYBRID, re-enters on OPEN_HYBRID_DETAIL or new tripKey", () => {
    const tripA: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-A",
      straightDistanceM: 1500,
      candidates: [makeCandidate("1"), makeCandidate("510")],
    };
    const tripB: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-B",
      straightDistanceM: 2100,
      candidates: [makeCandidate("2")],
    };

    let state = initialDirectionsState();
    expect(selectDirectionsView(state, { status: "no_start" }).screen).toBe("choice");
    expect(selectDirectionsView(state, { status: "loading" }).screen).toBe("choice");
    expect(
      selectDirectionsView(state, {
        status: "unavailable",
        reason: "NO_TRANSIT_FOUND",
        straightDistanceM: 3500,
      }).screen,
    ).toBe("choice");

    // Auto-detail for trip-A
    const viewA1 = selectDirectionsView(state, tripA);
    expect(viewA1.screen).toBe("hybrid_detail");
    if (viewA1.screen === "hybrid_detail") {
      expect(viewA1.candidateIndex).toBe(0);
      expect(viewA1.expandedWalkLegs).toEqual([]);
      expect(viewA1.expandedTransitLegs).toEqual([]);
      expect(viewA1.activeHybridStep).toBeNull();
    }

    // Back from hybrid stays in choice for same tripKey
    state = directionsReducer(state, { type: "BACK_FROM_HYBRID", tripKey: "trip-A" });
    expect(selectDirectionsView(state, tripA).screen).toBe("choice");

    // Clicking Details re-opens hybrid_detail
    state = directionsReducer(state, { type: "OPEN_HYBRID_DETAIL", tripKey: "trip-A" });
    expect(selectDirectionsView(state, tripA).screen).toBe("hybrid_detail");

    // Back again, then changing tripKey to trip-B auto-enters hybrid_detail again
    state = directionsReducer(state, { type: "BACK_FROM_HYBRID", tripKey: "trip-A" });
    expect(selectDirectionsView(state, tripA).screen).toBe("choice");
    expect(selectDirectionsView(state, tripB).screen).toBe("hybrid_detail");
  });

  it("resets dismissedAutoDetailTripKey and active step selections on TRIP_EDITED so returning to Hybrid A auto-enters hybrid_detail", () => {
    const tripA: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-A",
      straightDistanceM: 1500,
      candidates: [makeCandidate("1"), makeCandidate("510")],
    };
    const walkB: TripRoutesState = {
      status: "ready",
      routes: [{ id: "recommended", result: testRoute("recommended") }],
    };

    let state = initialDirectionsState();
    state = directionsReducer(state, { type: "SELECT_WALK_STEP", step: 1 });
    state = directionsReducer(state, {
      type: "SELECT_HYBRID_STEP",
      tripKey: "trip-A",
      step: { legIndex: 0, stepIndex: 1 },
    });
    state = directionsReducer(state, { type: "BACK_FROM_HYBRID", tripKey: "trip-A" });
    expect(selectDirectionsView(state, tripA).screen).toBe("choice");

    // Editing the trip clears dismissedAutoDetailTripKey and step selections
    state = directionsReducer(state, { type: "TRIP_EDITED" });
    expect(state.dismissedAutoDetailTripKey).toBeNull();
    expect(state.walkStep).toBeNull();
    expect(state.activeHybridStep).toBeNull();

    // User visits Walk B, then returns to Hybrid A -> auto-enters hybrid_detail again
    expect(selectDirectionsView(state, walkB).screen).toBe("choice");
    expect(selectDirectionsView(state, tripA).screen).toBe("hybrid_detail");
  });

  it("resets expanded legs and activeHybridStep when switching candidate or collapsing the owning walk leg", () => {
    const tripA: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-A",
      straightDistanceM: 1500,
      candidates: [makeCandidate("1"), makeCandidate("510")],
    };
    const tripB: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-B",
      straightDistanceM: 2100,
      candidates: [makeCandidate("2")],
    };

    let state = initialDirectionsState();
    state = directionsReducer(state, { type: "TOGGLE_WALK_LEG", tripKey: "trip-A", legIndex: 0 });
    state = directionsReducer(state, {
      type: "TOGGLE_TRANSIT_STOPS",
      tripKey: "trip-A",
      legIndex: 1,
    });
    state = directionsReducer(state, {
      type: "SELECT_HYBRID_STEP",
      tripKey: "trip-A",
      step: { legIndex: 0, stepIndex: 1 },
    });

    let view = selectDirectionsView(state, tripA);
    expect(view.screen).toBe("hybrid_detail");
    if (view.screen === "hybrid_detail") {
      expect(view.expandedWalkLegs).toEqual([0]);
      expect(view.expandedTransitLegs).toEqual([1]);
      expect(view.activeHybridStep).toEqual({ legIndex: 0, stepIndex: 1 });
    }

    // Collapsing a different walk leg (leg 2) does NOT clear leg 0's active step
    state = directionsReducer(state, { type: "TOGGLE_WALK_LEG", tripKey: "trip-A", legIndex: 2 });
    view = selectDirectionsView(state, tripA);
    if (view.screen === "hybrid_detail") {
      expect(view.expandedWalkLegs).toEqual([0, 2]);
      expect(view.activeHybridStep).toEqual({ legIndex: 0, stepIndex: 1 });
    }

    // Collapsing leg 0 clears activeHybridStep
    state = directionsReducer(state, { type: "TOGGLE_WALK_LEG", tripKey: "trip-A", legIndex: 0 });
    view = selectDirectionsView(state, tripA);
    if (view.screen === "hybrid_detail") {
      expect(view.expandedWalkLegs).toEqual([2]);
      expect(view.activeHybridStep).toBeNull();
    }

    // Selecting a step and toggling it off
    state = directionsReducer(state, { type: "TOGGLE_WALK_LEG", tripKey: "trip-A", legIndex: 0 });
    state = directionsReducer(state, {
      type: "SELECT_HYBRID_STEP",
      tripKey: "trip-A",
      step: { legIndex: 0, stepIndex: 0 },
    });
    state = directionsReducer(state, {
      type: "SELECT_HYBRID_STEP",
      tripKey: "trip-A",
      step: { legIndex: 0, stepIndex: 0 },
    });
    view = selectDirectionsView(state, tripA);
    if (view.screen === "hybrid_detail") {
      expect(view.activeHybridStep).toBeNull();
    }

    // Switching candidate resets expanded legs & active step
    state = directionsReducer(state, {
      type: "SELECT_HYBRID_STEP",
      tripKey: "trip-A",
      step: { legIndex: 0, stepIndex: 1 },
    });
    state = directionsReducer(state, { type: "SELECT_CANDIDATE", tripKey: "trip-A", index: 1 });
    view = selectDirectionsView(state, tripA);
    if (view.screen === "hybrid_detail") {
      expect(view.candidateIndex).toBe(1);
      expect(view.expandedWalkLegs).toEqual([]);
      expect(view.expandedTransitLegs).toEqual([]);
      expect(view.activeHybridStep).toBeNull();
    }

    // New tripKey B scopes out trip-A's candidateIndex & expansions
    const viewB = selectDirectionsView(state, tripB);
    if (viewB.screen === "hybrid_detail") {
      expect(viewB.candidateIndex).toBe(0);
      expect(viewB.expandedWalkLegs).toEqual([]);
      expect(viewB.expandedTransitLegs).toEqual([]);
      expect(viewB.activeHybridStep).toBeNull();
    }
  });

  it("handles walk_detail and choice transitions when trip is ready or not ready", () => {
    const walkReady: TripRoutesState = {
      status: "ready",
      routes: [{ id: "recommended", result: testRoute("recommended") }],
    };

    let state = initialDirectionsState();
    expect(selectDirectionsView(state, walkReady)).toEqual({
      screen: "choice",
      routeId: "recommended",
      optionsOpen: false,
    });

    state = directionsReducer(state, { type: "TOGGLE_OPTIONS" });
    state = directionsReducer(state, { type: "OPEN_WALK_DETAIL", routeId: "shortest" });
    expect(selectDirectionsView(state, walkReady)).toEqual({
      screen: "walk_detail",
      routeId: "shortest",
      walkStep: null,
    });

    // If trip becomes loading, walk_detail is not shown
    expect(selectDirectionsView(state, { status: "loading" }).screen).toBe("choice");

    state = directionsReducer(state, { type: "SELECT_WALK_STEP", step: 2 });
    expect(selectDirectionsView(state, walkReady)).toEqual({
      screen: "walk_detail",
      routeId: "shortest",
      walkStep: 2,
    });

    state = directionsReducer(state, { type: "BACK_FROM_WALK" });
    expect(selectDirectionsView(state, walkReady)).toEqual({
      screen: "choice",
      routeId: "shortest",
      optionsOpen: true,
    });
  });
});
