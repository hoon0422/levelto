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
  it("lands on choice for a new hybrid trip, updates selection on SELECT_CANDIDATE, and enters hybrid_detail only via OPEN_HYBRID_DETAIL", () => {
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
        status: "blocked",
        result: { status: "DISCONNECTED" },
      }).screen,
    ).toBe("choice");

    // New hybrid trip stays on choice (no auto-detail) with candidateIndex 0
    const initialChoice = selectDirectionsView(state, tripA);
    expect(initialChoice).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });

    // SELECT_CANDIDATE updates candidateIndex while remaining on choice
    state = directionsReducer(state, { type: "SELECT_CANDIDATE", tripKey: "trip-A", index: 1 });
    const afterSelectChoice = selectDirectionsView(state, tripA);
    expect(afterSelectChoice).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 1,
      hybridChoice: "transit",
      optionsOpen: false,
    });

    // OPEN_HYBRID_DETAIL enters hybrid_detail for the selected candidate
    state = directionsReducer(state, { type: "OPEN_HYBRID_DETAIL", tripKey: "trip-A" });
    const detailSelected = selectDirectionsView(state, tripA);
    expect(detailSelected.screen).toBe("hybrid_detail");
    if (detailSelected.screen === "hybrid_detail") {
      expect(detailSelected.candidateIndex).toBe(1);
      expect(detailSelected.expandedWalkLegs).toEqual([]);
      expect(detailSelected.expandedTransitLegs).toEqual([]);
      expect(detailSelected.activeHybridStep).toBeNull();
    }

    // BACK_FROM_HYBRID returns to choice preserving candidateIndex
    state = directionsReducer(state, { type: "BACK_FROM_HYBRID", tripKey: "trip-A" });
    expect(selectDirectionsView(state, tripA)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 1,
      hybridChoice: "transit",
      optionsOpen: false,
    });

    // OPEN_HYBRID_DETAIL can jump to an explicit candidate index
    state = directionsReducer(state, { type: "OPEN_HYBRID_DETAIL", tripKey: "trip-A", index: 0 });
    const detailExplicit = selectDirectionsView(state, tripA);
    expect(detailExplicit.screen).toBe("hybrid_detail");
    if (detailExplicit.screen === "hybrid_detail") {
      expect(detailExplicit.candidateIndex).toBe(0);
    }

    // Changing tripKey returns to choice with candidateIndex reset to 0 for the new tripKey
    expect(selectDirectionsView(state, tripB)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });
  });

  it("resets hybridDetail, walkDetail, and active step selections on TRIP_EDITED", () => {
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
    state = directionsReducer(state, { type: "OPEN_HYBRID_DETAIL", tripKey: "trip-A" });
    state = directionsReducer(state, { type: "SELECT_WALK_STEP", step: 1 });
    state = directionsReducer(state, {
      type: "SELECT_HYBRID_STEP",
      tripKey: "trip-A",
      step: { legIndex: 0, stepIndex: 1 },
    });
    expect(selectDirectionsView(state, tripA).screen).toBe("hybrid_detail");

    // Editing the trip exits detail and clears active step selections
    state = directionsReducer(state, { type: "TRIP_EDITED" });
    expect(state.hybridDetail).toBe(false);
    expect(state.walkDetail).toBe(false);
    expect(state.walkStep).toBeNull();
    expect(state.activeHybridStep).toBeNull();

    // Returning to Hybrid A lands on choice instead of auto-entering hybrid_detail
    expect(selectDirectionsView(state, walkB).screen).toBe("choice");
    expect(selectDirectionsView(state, tripA).screen).toBe("choice");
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
    state = directionsReducer(state, { type: "OPEN_HYBRID_DETAIL", tripKey: "trip-A" });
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

    // Opening a new tripKey B lands on choice with candidateIndex 0, and OPEN_HYBRID_DETAIL scopes out trip-A
    expect(selectDirectionsView(state, tripB).screen).toBe("choice");
    state = directionsReducer(state, { type: "OPEN_HYBRID_DETAIL", tripKey: "trip-B" });
    const viewB = selectDirectionsView(state, tripB);
    expect(viewB.screen).toBe("hybrid_detail");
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
      candidateIndex: 0,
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
      candidateIndex: 0,
      optionsOpen: true,
    });
  });

  it("opens walk_detail for a passable companion walk on a hybrid trip, preserves walk selection on Back, and resets across tripKey", () => {
    const hybridWithWalk: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-walk-1",
      straightDistanceM: 1500,
      candidates: [makeCandidate("1")],
      walkRoute: testRoute("recommended"),
    };
    const otherHybrid: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-walk-2",
      straightDistanceM: 1800,
      candidates: [makeCandidate("2")],
      walkRoute: testRoute("recommended"),
    };

    let state = initialDirectionsState();
    expect(selectDirectionsView(state, hybridWithWalk)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });

    // Opening the companion walk card enters walk_detail for "recommended"
    state = directionsReducer(state, {
      type: "OPEN_WALK_DETAIL",
      routeId: "recommended",
      tripKey: "trip-walk-1",
    });
    expect(selectDirectionsView(state, hybridWithWalk)).toEqual({
      screen: "walk_detail",
      routeId: "recommended",
      walkStep: null,
    });

    // Step selection works inside hybrid companion walk_detail
    state = directionsReducer(state, { type: "SELECT_WALK_STEP", step: 1 });
    expect(selectDirectionsView(state, hybridWithWalk)).toEqual({
      screen: "walk_detail",
      routeId: "recommended",
      walkStep: 1,
    });

    // Returning from walk detail preserves hybridChoice: "walk" on choice
    state = directionsReducer(state, { type: "BACK_FROM_WALK" });
    expect(selectDirectionsView(state, hybridWithWalk)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "walk",
      optionsOpen: false,
    });

    // Switching back to a transit candidate resets hybridChoice to "transit"
    state = directionsReducer(state, {
      type: "SELECT_CANDIDATE",
      tripKey: "trip-walk-1",
      index: 0,
    });
    expect(selectDirectionsView(state, hybridWithWalk)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });

    // SELECT_WALK_ROUTE with tripKey highlights walk on choice without entering detail
    state = directionsReducer(state, {
      type: "SELECT_WALK_ROUTE",
      routeId: "recommended",
      tripKey: "trip-walk-1",
    });
    expect(selectDirectionsView(state, hybridWithWalk)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "walk",
      optionsOpen: false,
    });

    // Selecting walk again then switching tripKey resets to choice + transit for the new tripKey
    state = directionsReducer(state, {
      type: "OPEN_WALK_DETAIL",
      routeId: "recommended",
      tripKey: "trip-walk-1",
    });
    expect(selectDirectionsView(state, otherHybrid)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });
  });

  it("auto-promotes passable companion walk as default choice only when all hybrid candidates are blocked", () => {
    const blockedCandidate = {
      ...makeCandidate("1"),
      accessibilityStatus: "blocked" as const,
    };
    const partialCandidate = {
      ...makeCandidate("510"),
      accessibilityStatus: "partial" as const,
    };
    const allBlockedWithWalk: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-all-blocked",
      straightDistanceM: 1500,
      candidates: [blockedCandidate, blockedCandidate],
      walkRoute: testRoute("recommended"),
    };
    const partialWithWalk: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-partial",
      straightDistanceM: 1500,
      candidates: [blockedCandidate, partialCandidate],
      walkRoute: testRoute("recommended"),
    };
    const allBlockedWithBlockedWalk: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-both-blocked",
      straightDistanceM: 1500,
      candidates: [blockedCandidate],
      walkRoute: {
        status: "UNROUTABLE_UNDER_PRESET",
        reason: "SLOPE_LIMIT_EXCEEDED",
        diagnostic: { minRequiredGradePct: 12.1, blockingWarnings: [] },
      },
    };

    const state = initialDirectionsState();
    expect(selectDirectionsView(state, allBlockedWithWalk)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "walk",
      optionsOpen: false,
    });
    expect(selectDirectionsView(state, partialWithWalk)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });
    expect(selectDirectionsView(state, allBlockedWithBlockedWalk)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });
  });

  it("preserves explicit transit choice on a promoted trip until a new tripKey recalculates promotion", () => {
    const blocked1 = { ...makeCandidate("1"), accessibilityStatus: "blocked" as const };
    const blocked2 = { ...makeCandidate("510"), accessibilityStatus: "blocked" as const };
    const accessible1 = { ...makeCandidate("1"), accessibilityStatus: "accessible" as const };

    const promotedTrip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-opt-1",
      straightDistanceM: 1500,
      candidates: [blocked1, blocked2],
      walkRoute: testRoute("recommended"),
    };
    const tightenedWalkTrip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-opt-2",
      straightDistanceM: 1500,
      candidates: [blocked1, blocked2],
      walkRoute: { status: "DISCONNECTED" },
    };
    const relaxedPromotedTrip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-opt-3",
      straightDistanceM: 1500,
      candidates: [blocked1, blocked2],
      walkRoute: testRoute("recommended"),
    };
    const unblockedTransitTrip: TripRoutesState = {
      status: "hybrid",
      tripKey: "trip-opt-4",
      straightDistanceM: 1500,
      candidates: [accessible1, blocked2],
      walkRoute: testRoute("recommended"),
    };

    let state = initialDirectionsState();
    expect(selectDirectionsView(state, promotedTrip).screen).toBe("choice");

    // User opens a blocked transit card, then returns: stays on that transit card for trip-opt-1
    state = directionsReducer(state, {
      type: "OPEN_HYBRID_DETAIL",
      tripKey: "trip-opt-1",
      index: 1,
    });
    expect(selectDirectionsView(state, promotedTrip).screen).toBe("hybrid_detail");
    state = directionsReducer(state, { type: "BACK_FROM_HYBRID", tripKey: "trip-opt-1" });
    expect(selectDirectionsView(state, promotedTrip)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 1,
      hybridChoice: "transit",
      optionsOpen: false,
    });

    // Changing RouteOptions yields a new tripKey with blocked walk -> falls back to transit 0
    expect(selectDirectionsView(state, tightenedWalkTrip)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });

    // Relaxing RouteOptions again yields a new tripKey with passable walk -> re-promotes walk
    expect(selectDirectionsView(state, relaxedPromotedTrip)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "walk",
      optionsOpen: false,
    });

    // If transit unblocks on a new tripKey, transit 0 becomes default again
    expect(selectDirectionsView(state, unblockedTransitTrip)).toEqual({
      screen: "choice",
      routeId: "recommended",
      candidateIndex: 0,
      hybridChoice: "transit",
      optionsOpen: false,
    });
  });
});
