"use client";

import type { RouteOptions } from "@/lib/routing/route-options";
import { useCallback, useEffect, useRef, useState } from "react";
import { failureFromCode, failureMessage, MY_LOCATION_LABEL } from "@/lib/location/geolocation";
import { getWalkRoute } from "@/lib/routing-client/getWalkRoute";
import { stopRows, type RouteEndpoints } from "@/lib/routing-client/endpoints";
import type { OkRoute } from "@/lib/routing-client/routeView";
import {
  advanceNavigation,
  buildNavLine,
  shouldReroute,
  startProgress,
  type NavLine,
  type NavProgress,
} from "@/lib/routing/navigation";
import type { LatLng, MobilityPresetId } from "@/lib/routing/types";
import { combineLegs } from "./useWalkRoutes";

export type NavigationStatus = "idle" | "locating" | "active" | "arrived";
export type NavigationNotice = "rerouting" | "reroute_failed" | "reroute_no_coverage" | null;

/** The route being followed. After a reroute it starts at the user's position and has only the stops still ahead. */
export type NavigationTrip = { route: OkRoute; endpoints: RouteEndpoints };

export type Navigation = {
  status: NavigationStatus;
  /** Why the position is not coming in (blocked, unavailable, ...). Null when it is fine. */
  error: string | null;
  trip: NavigationTrip | null;
  /** The trip's route measured for following (same route as `trip`). */
  line: NavLine | null;
  progress: NavProgress | null;
  /** The last accepted fix, as the device reported it. */
  position: { location: LatLng; headingDeg: number | null } | null;
  notice: NavigationNotice;
  /** The map keeps the user in view; false once they pan away. */
  following: boolean;
  start: () => void;
  stop: () => void;
  recenter: () => void;
  userPanned: () => void;
};

const IDLE = {
  status: "idle" as NavigationStatus,
  error: null as string | null,
  trip: null as NavigationTrip | null,
  line: null as NavLine | null,
  progress: null as NavProgress | null,
  position: null as Navigation["position"],
  notice: null as NavigationNotice,
  following: true,
};

/** A device heading is only meaningful while moving. */
const headingOf = (c: GeolocationCoordinates): number | null =>
  c.heading !== null && Number.isFinite(c.heading) && (c.speed ?? 0) > 0.3 ? c.heading : null;

/**
 * Follows the user along `route` while navigation is on. Position is watched only between `start` and
 * `stop`, arrival or unmount, and is held in memory only. When the user stays off the route for a few
 * fixes, a new route is computed in the browser from their position to the stops still ahead.
 */
export function useNavigation(
  route: OkRoute | null,
  endpoints: RouteEndpoints,
  preset: MobilityPresetId,
  enabled: boolean,
  options?: RouteOptions,
  /** A line to follow instead of `route` (a transit trip). It has no trip and is never rerouted. */
  fixedLine?: NavLine | null,
): Navigation {
  const [state, setState] = useState(IDLE);
  const latest = useRef({ route, endpoints, preset, options, fixedLine });
  useEffect(() => {
    latest.current = { route, endpoints, preset, options, fixedLine };
  });
  const watch = useRef<number | null>(null);
  // Bumped on every start and stop, so answers that arrive late (a reroute) can tell they are stale.
  const run = useRef(0);
  const core = useRef<{
    line: NavLine;
    progress: NavProgress;
    trip: NavigationTrip | null;
    lastAttempt: number | null;
    rerouting: boolean;
  } | null>(null);

  const clearWatch = useCallback(() => {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
  }, []);

  const stop = useCallback(() => {
    run.current++;
    clearWatch();
    core.current = null;
    setState(IDLE);
  }, [clearWatch]);

  useEffect(() => clearWatch, [clearWatch]);
  // Leaving the Details screen ends navigation: the state resets while rendering, the watch is cleared after.
  if (!enabled && state.status !== "idle") setState(IDLE);
  useEffect(() => {
    if (enabled) return;
    run.current++;
    clearWatch();
    core.current = null;
  }, [enabled, clearWatch]);

  const reroute = useCallback(async (from: LatLng, id: number) => {
    const c = core.current;
    if (!c?.trip) return;
    c.rerouting = true;
    c.lastAttempt = Date.now();
    setState((s) => ({ ...s, notice: "rerouting" }));
    // Stops already reached are behind; the trip goes on to the ones ahead.
    const ahead = stopRows(c.trip.endpoints).slice(c.progress.legIndex);
    const points = [from, ...ahead.map((e) => e.location)];
    let failure: NavigationNotice = "reroute_failed";
    try {
      const legs = await Promise.all(
        ahead.map((_, i) =>
          getWalkRoute({
            origin: points[i],
            destination: points[i + 1],
            preset: latest.current.preset,
            mode: "recommended",
            options: latest.current.options,
          }),
        ),
      );
      if (run.current !== id) return;
      const answer = combineLegs(
        legs,
        ahead.slice(0, -1).map((e) => e.name),
        latest.current.preset,
      );
      if (answer.status === "ready") {
        const next: NavigationTrip = {
          route: answer.routes[0].result,
          endpoints: {
            origin: { name: MY_LOCATION_LABEL, address: null, location: from },
            via: ahead.slice(0, -1),
            destination: ahead[ahead.length - 1],
          },
        };
        const line = buildNavLine(next.route);
        core.current = { ...c, line, trip: next, progress: startProgress(line), rerouting: false };
        setState((s) => ({
          ...s,
          trip: next,
          line,
          progress: core.current!.progress,
          notice: null,
        }));
        return;
      }
      if (answer.status === "blocked" && answer.result.status === "OUT_OF_COVERAGE")
        failure = "reroute_no_coverage";
    } catch {
      // Tiles could not be loaded: keep the old route.
    }
    if (run.current !== id) return;
    c.rerouting = false;
    setState((s) => ({ ...s, notice: failure }));
  }, []);

  const start = useCallback(() => {
    const { route: r, endpoints: e, fixedLine: fixed } = latest.current;
    if (!r && !fixed) return;
    if (!("geolocation" in navigator)) {
      setState({ ...IDLE, error: failureMessage("unsupported") });
      return;
    }
    clearWatch();
    const id = ++run.current;
    const trip = fixed || !r ? null : { route: r, endpoints: e };
    const line = fixed ?? buildNavLine(r!);
    core.current = {
      line,
      trip,
      progress: startProgress(line),
      lastAttempt: null,
      rerouting: false,
    };
    setState({ ...IDLE, status: "locating", trip, line, progress: core.current.progress });

    watch.current = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const c = core.current;
        if (run.current !== id || !c) return;
        const location = { lat: coords.latitude, lng: coords.longitude };
        const next = advanceNavigation(c.line, c.progress, {
          ...location,
          accuracyM: coords.accuracy,
        });
        c.progress = next;
        if (next.arrived) {
          clearWatch();
          setState((s) => ({
            ...s,
            status: "arrived",
            error: null,
            notice: null,
            progress: next,
            position: { location, headingDeg: headingOf(coords) },
          }));
          return;
        }
        setState((s) => ({
          ...s,
          status: next.ignored ? s.status : "active",
          error: null,
          progress: next,
          position: next.ignored ? s.position : { location, headingDeg: headingOf(coords) },
          notice: next.offStreak === 0 && s.notice !== "rerouting" ? null : s.notice,
        }));
        if (c.trip && !c.rerouting && shouldReroute(next, Date.now(), c.lastAttempt))
          void reroute(location, id);
      },
      (err) => {
        if (run.current !== id) return;
        const reason = failureFromCode(err.code);
        // Blocked is final. A timeout or a lost signal may pass, so the watch goes on.
        if (reason === "denied") {
          clearWatch();
          core.current = null;
          setState({ ...IDLE, error: failureMessage(reason) });
        } else setState((s) => ({ ...s, error: failureMessage(reason) }));
      },
      { enableHighAccuracy: true, maximumAge: 2_000, timeout: 20_000 },
    );
  }, [clearWatch, reroute]);

  const recenter = useCallback(() => setState((s) => ({ ...s, following: true })), []);
  const userPanned = useCallback(
    () => setState((s) => (s.following ? { ...s, following: false } : s)),
    [],
  );
  return { ...state, start, stop, recenter, userPanned };
}
