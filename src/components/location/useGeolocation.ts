"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { failureFromCode, geoReducer, type GeoState } from "@/lib/location/geolocation";
import type { LatLng } from "@/lib/routing/types";

/**
 * The browser position on request. It is held in memory only: `onFix` receives it, nothing is stored or sent.
 * The first request happens on mount, so the browser shows its permission prompt on page load.
 */
export function useGeolocation(onFix: (p: LatLng) => void): {
  state: GeoState;
  request: () => void;
} {
  const [state, dispatch] = useReducer(geoReducer, { status: "asking" } as GeoState);
  const fix = useRef(onFix);
  useEffect(() => {
    fix.current = onFix;
  });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const request = useCallback(() => {
    if (!("geolocation" in navigator)) {
      dispatch({ type: "failure", reason: "unsupported" });
      return;
    }
    dispatch({ type: "request" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!alive.current) return;
        dispatch({ type: "success" });
        fix.current({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => alive.current && dispatch({ type: "failure", reason: failureFromCode(err.code) }),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 30_000 },
    );
  }, []);

  useEffect(() => {
    request();
  }, [request]);

  return { state, request };
}
