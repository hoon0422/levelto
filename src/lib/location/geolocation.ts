import { haversineM } from "@/lib/routing/geo";
import type { LatLng } from "@/lib/routing/types";

/** Bloor St & Yonge St: the anchor for the map and Explore nearby while the user's position is unknown. */
export const BLOOR_YONGE: LatLng = { lat: 43.6709, lng: -79.3857 };
export const BLOOR_YONGE_LABEL = "Bloor St & Yonge St";

/** Nearby search and results follow the start once it has moved this far (the nearby API has a daily quota). */
export const REFETCH_DISTANCE_M = 200;

export const MY_LOCATION_LABEL = "Your location";

export function movedBeyond(from: LatLng, to: LatLng, thresholdM = REFETCH_DISTANCE_M): boolean {
  return haversineM(from, to) > thresholdM;
}

export type GeoFailure = "denied" | "unavailable" | "timeout" | "unsupported";
export type GeoState =
  { status: "idle" } | { status: "asking" } | { status: "failed"; reason: GeoFailure };
export type GeoAction =
  { type: "request" } | { type: "success" } | { type: "failure"; reason: GeoFailure };

export function geoReducer(state: GeoState, action: GeoAction): GeoState {
  switch (action.type) {
    case "request":
      return { status: "asking" };
    case "success":
      return { status: "idle" };
    case "failure":
      return { status: "failed", reason: action.reason };
  }
}

/** GeolocationPositionError.code: 1 permission denied, 2 position unavailable, 3 timeout. */
export function failureFromCode(code: number): GeoFailure {
  return code === 1 ? "denied" : code === 3 ? "timeout" : "unavailable";
}

export function failureMessage(reason: GeoFailure): string {
  switch (reason) {
    case "denied":
      return "Location access is blocked. To use your location, allow it for this site in your browser's address bar or site settings, then try again.";
    case "timeout":
      return "Finding your location took too long.";
    case "unsupported":
      return "This browser cannot share your location.";
    case "unavailable":
      return "Your location is not available right now.";
  }
}
