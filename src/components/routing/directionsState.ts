import type { HybridRouteCandidate } from "@/lib/routing";
import type { TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
import type { RouteId } from "./useWalkRoutes";

export interface ActiveHybridStep {
  legIndex: number;
  stepIndex: number;
}

export interface DirectionsState {
  routeId: RouteId;
  walkDetail: boolean;
  hybridDetail: boolean;
  optionsOpen: boolean;
  walkStep: number | null;
  activeHybridTripKey: string | null;
  hybridChoice: "transit" | "walk";
  candidateIndex: number;
  expandedWalkLegs: number[];
  expandedTransitLegs: number[];
  activeHybridStep: ActiveHybridStep | null;
}

export type DirectionsAction =
  | { type: "SELECT_WALK_ROUTE"; routeId: RouteId; tripKey?: string }
  | { type: "OPEN_WALK_DETAIL"; routeId: RouteId; tripKey?: string }
  | { type: "BACK_FROM_WALK" }
  | { type: "SELECT_WALK_STEP"; step: number | null }
  | { type: "TOGGLE_OPTIONS" }
  | { type: "BACK_FROM_HYBRID"; tripKey: string }
  | { type: "OPEN_HYBRID_DETAIL"; tripKey: string; index?: number }
  | { type: "SELECT_CANDIDATE"; tripKey: string; index: number }
  | { type: "TOGGLE_WALK_LEG"; tripKey: string; legIndex: number }
  | { type: "TOGGLE_TRANSIT_STOPS"; tripKey: string; legIndex: number }
  | { type: "SELECT_HYBRID_STEP"; tripKey: string; step: ActiveHybridStep | null }
  | { type: "TRIP_EDITED" };

export type DirectionsView =
  | {
      screen: "choice";
      routeId: RouteId;
      candidateIndex: number;
      hybridChoice?: "transit" | "walk";
      optionsOpen: boolean;
    }
  | {
      screen: "walk_detail";
      routeId: RouteId;
      walkStep: number | null;
    }
  | {
      screen: "hybrid_detail";
      tripKey: string;
      candidateIndex: number;
      candidate: HybridRouteCandidate | undefined;
      expandedWalkLegs: number[];
      expandedTransitLegs: number[];
      activeHybridStep: ActiveHybridStep | null;
    };

export function initialDirectionsState(): DirectionsState {
  return {
    routeId: "recommended",
    walkDetail: false,
    hybridDetail: false,
    optionsOpen: false,
    walkStep: null,
    activeHybridTripKey: null,
    hybridChoice: "transit",
    candidateIndex: 0,
    expandedWalkLegs: [],
    expandedTransitLegs: [],
    activeHybridStep: null,
  };
}

function scopedHybridState(state: DirectionsState, tripKey: string) {
  if (state.activeHybridTripKey === tripKey) {
    return {
      hybridChoice: state.hybridChoice,
      candidateIndex: state.candidateIndex,
      expandedWalkLegs: state.expandedWalkLegs,
      expandedTransitLegs: state.expandedTransitLegs,
      activeHybridStep: state.activeHybridStep,
    };
  }
  return {
    hybridChoice: "transit" as const,
    candidateIndex: 0,
    expandedWalkLegs: [] as number[],
    expandedTransitLegs: [] as number[],
    activeHybridStep: null as ActiveHybridStep | null,
  };
}

function toggleIndex(list: number[], index: number): number[] {
  return list.includes(index) ? list.filter((i) => i !== index) : [...list, index];
}

export function directionsReducer(
  state: DirectionsState,
  action: DirectionsAction,
): DirectionsState {
  switch (action.type) {
    case "SELECT_WALK_ROUTE": {
      if (action.tripKey) {
        const scoped = scopedHybridState(state, action.tripKey);
        return {
          ...state,
          ...scoped,
          activeHybridTripKey: action.tripKey,
          hybridChoice: "walk",
          routeId: action.routeId,
        };
      }
      return { ...state, routeId: action.routeId };
    }
    case "OPEN_WALK_DETAIL": {
      if (action.tripKey) {
        const scoped = scopedHybridState(state, action.tripKey);
        return {
          ...state,
          ...scoped,
          activeHybridTripKey: action.tripKey,
          hybridChoice: "walk",
          routeId: action.routeId,
          walkDetail: true,
          hybridDetail: false,
          walkStep: null,
        };
      }
      return {
        ...state,
        routeId: action.routeId,
        walkDetail: true,
        hybridDetail: false,
        walkStep: null,
      };
    }
    case "BACK_FROM_WALK":
      return { ...state, walkDetail: false, walkStep: null };
    case "SELECT_WALK_STEP":
      return { ...state, walkStep: action.step };
    case "TOGGLE_OPTIONS":
      return { ...state, optionsOpen: !state.optionsOpen };
    case "BACK_FROM_HYBRID":
      return {
        ...state,
        hybridDetail: false,
        activeHybridStep: null,
      };
    case "OPEN_HYBRID_DETAIL": {
      const scoped = scopedHybridState(state, action.tripKey);
      const nextIndex = action.index ?? scoped.candidateIndex;
      const changedCandidate = nextIndex !== scoped.candidateIndex;
      return {
        ...state,
        candidateIndex: nextIndex,
        expandedWalkLegs: changedCandidate ? [] : scoped.expandedWalkLegs,
        expandedTransitLegs: changedCandidate ? [] : scoped.expandedTransitLegs,
        hybridDetail: true,
        walkDetail: false,
        walkStep: null,
        hybridChoice: "transit",
        activeHybridTripKey: action.tripKey,
        activeHybridStep: null,
      };
    }
    case "SELECT_CANDIDATE":
      return {
        ...state,
        activeHybridTripKey: action.tripKey,
        hybridChoice: "transit",
        candidateIndex: action.index,
        expandedWalkLegs: [],
        expandedTransitLegs: [],
        activeHybridStep: null,
      };
    case "TOGGLE_WALK_LEG": {
      const scoped = scopedHybridState(state, action.tripKey);
      const isCollapsing = scoped.expandedWalkLegs.includes(action.legIndex);
      const nextExpanded = toggleIndex(scoped.expandedWalkLegs, action.legIndex);
      const nextStep =
        isCollapsing && scoped.activeHybridStep?.legIndex === action.legIndex
          ? null
          : scoped.activeHybridStep;
      return {
        ...state,
        ...scoped,
        activeHybridTripKey: action.tripKey,
        expandedWalkLegs: nextExpanded,
        activeHybridStep: nextStep,
      };
    }
    case "TOGGLE_TRANSIT_STOPS": {
      const scoped = scopedHybridState(state, action.tripKey);
      return {
        ...state,
        ...scoped,
        activeHybridTripKey: action.tripKey,
        expandedTransitLegs: toggleIndex(scoped.expandedTransitLegs, action.legIndex),
      };
    }
    case "SELECT_HYBRID_STEP": {
      const scoped = scopedHybridState(state, action.tripKey);
      const sameStep =
        scoped.activeHybridStep !== null &&
        action.step !== null &&
        scoped.activeHybridStep.legIndex === action.step.legIndex &&
        scoped.activeHybridStep.stepIndex === action.step.stepIndex;
      return {
        ...state,
        ...scoped,
        activeHybridTripKey: action.tripKey,
        activeHybridStep: action.step === null || sameStep ? null : action.step,
      };
    }
    case "TRIP_EDITED":
      return {
        ...state,
        walkDetail: false,
        hybridDetail: false,
        walkStep: null,
        activeHybridStep: null,
      };
  }
}

export function isWalkPromoted(trip: TripRoutesState): boolean {
  return (
    trip.status === "hybrid" &&
    trip.candidates.length > 0 &&
    trip.candidates.every((c) => c.accessibilityStatus === "blocked") &&
    trip.walkRoute?.status === "OK" &&
    trip.walkRoute.segments.length > 0
  );
}

export function selectDirectionsView(
  state: DirectionsState,
  trip: TripRoutesState,
): DirectionsView {
  if (trip.status === "hybrid") {
    const isSameTrip = state.activeHybridTripKey === trip.tripKey;
    const scoped = scopedHybridState(state, trip.tripKey);
    const candidateIndex =
      scoped.candidateIndex >= 0 && scoped.candidateIndex < trip.candidates.length
        ? scoped.candidateIndex
        : 0;
    const hasPassableWalk = trip.walkRoute?.status === "OK" && trip.walkRoute.segments.length > 0;
    const hybridChoice: "transit" | "walk" = isSameTrip
      ? scoped.hybridChoice === "walk" && hasPassableWalk
        ? "walk"
        : "transit"
      : isWalkPromoted(trip)
        ? "walk"
        : "transit";

    if (state.walkDetail && state.activeHybridTripKey === trip.tripKey && hasPassableWalk) {
      return {
        screen: "walk_detail",
        routeId: "recommended",
        walkStep: state.walkStep,
      };
    }

    if (state.hybridDetail && state.activeHybridTripKey === trip.tripKey) {
      return {
        screen: "hybrid_detail",
        tripKey: trip.tripKey,
        candidateIndex,
        candidate: trip.candidates[candidateIndex],
        expandedWalkLegs: scoped.expandedWalkLegs,
        expandedTransitLegs: scoped.expandedTransitLegs,
        activeHybridStep: scoped.activeHybridStep,
      };
    }

    return {
      screen: "choice",
      routeId: state.routeId,
      candidateIndex,
      hybridChoice,
      optionsOpen: state.optionsOpen,
    };
  }

  if (state.walkDetail && trip.status === "ready") {
    return {
      screen: "walk_detail",
      routeId: state.routeId,
      walkStep: state.walkStep,
    };
  }

  return {
    screen: "choice",
    routeId: state.routeId,
    candidateIndex: 0,
    optionsOpen: state.optionsOpen,
  };
}
