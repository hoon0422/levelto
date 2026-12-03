import type { TripFallbackReason, TripRoutesState } from "@/lib/routing-client/resolveTripRoutes";
import { formatDistance } from "./format";

export type RouteMessageText = { title: string; leg?: string; detail?: string; hint?: string };

export type RouteMessageState = Exclude<
  TripRoutesState,
  { status: "ready" } | { status: "hybrid" }
>;

export function walkFallbackNotice(
  reason: TripFallbackReason,
  straightDistanceM?: number,
): { title: string; detail: string } {
  const distText =
    straightDistanceM !== undefined ? ` for this ${formatDistance(straightDistanceM)} trip` : "";
  if (reason === "NO_TRANSIT_FOUND") {
    return {
      title: "Showing walking routes instead",
      detail: `No transit route was found${distText}.`,
    };
  }
  return {
    title: "Showing walking routes instead",
    detail: `Transit routing is unavailable right now${distText}.`,
  };
}

/**
 * Words for every state of the directions panel that is not a route. Plain sentences, no codes.
 * `placeNames` are the start and the stops in order; they name the failed leg of a trip with stops.
 */
export function routeMessage(
  state: RouteMessageState,
  limitPct: number,
  placeNames: string[] = [],
): RouteMessageText {
  switch (state.status) {
    case "loading":
      return { title: "Finding routes." };
    case "no_start":
      return {
        title: "Choose a start point.",
        hint: "Search for a place or address in the Start field above.",
      };
    case "no_stop":
      return {
        title: "Choose a place for every stop.",
        hint: "Search for a place or address in the empty field above, or remove it.",
      };
    case "error":
      return { title: "Could not get routes. Try again." };
    case "same_place":
      return { title: "Start and destination are the same place." };
    case "unavailable": {
      const dist = formatDistance(state.straightDistanceM);
      if (state.reason === "NO_TRANSIT_FOUND") {
        return {
          title: "No transit route found.",
          detail: `No public transit itinerary was found for this ${dist} trip, which is too far for walk-only routing.`,
          hint: "Try adjusting your start or destination.",
        };
      }
      return {
        title: "Transit routing is temporarily unavailable.",
        detail: `Could not check transit options for this ${dist} trip, which is beyond the 3.0 km walk fallback limit.`,
        hint: "Try again shortly.",
      };
    }
    case "blocked": {
      const r = state.result;
      const { leg } = state;
      const where =
        leg !== undefined && placeNames.length > leg
          ? {
              leg: `Leg ${leg} of ${placeNames.length - 1}: ${placeNames[leg - 1]} to ${placeNames[leg]}.`,
            }
          : {};
      if (r.status === "UNROUTABLE_UNDER_PRESET")
        return {
          ...where,
          title: "No route within your limits.",
          // The router's own warning text names its internal preset ids, so it is not shown.
          detail: `The gentlest way there still has a slope of ${Number(r.diagnostic.minRequiredGradePct.toFixed(1))}%, steeper than your ${limitPct}% limit.`,
          hint: "Try another mobility preset above.",
        };
      if (r.status === "OUT_OF_COVERAGE")
        return {
          ...where,
          title: "Walking routes are not available here yet.",
          detail: "LevelTO covers pedestrian sidewalks and paths across the City of Toronto.",
        };
      return {
        ...where,
        title: "We could not connect these two places on the walking network.",
      };
    }
  }
}
