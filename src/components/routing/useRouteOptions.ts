"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  DEFAULT_ROUTE_OPTIONS,
  type RouteOptions,
  type RoutePreference,
} from "@/lib/routing/route-options";
import { DEFAULT_GRADE_LIMIT_PCT } from "@/lib/routing/presets";

const KEY = "levelto:route-options";
// "underground" and raised curbs are greyed out in the panel, so a stored choice of them is dropped.
const PREFERENCES: RoutePreference[] = ["shortest", "gentle", "sidewalk"];
const listeners = new Set<() => void>();

// shortcut: kept on this device only, no account; upgrade when sign-in exists.
const snapshot = () => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};

/** Reads stored options, falling back to the default for anything missing or malformed. */
export function parseRouteOptions(raw: string): RouteOptions {
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof RouteOptions, unknown>>;
    const d = DEFAULT_ROUTE_OPTIONS;
    const bool = (x: unknown, fallback: boolean) => (typeof x === "boolean" ? x : fallback);
    const pct = (x: unknown, fallback: number) =>
      typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 100
        ? Math.min(x, DEFAULT_GRADE_LIMIT_PCT) // the sliders end there
        : fallback;
    return {
      avoidStairs: bool(v.avoidStairs, d.avoidStairs),
      avoidRoadWork: bool(v.avoidRoadWork, d.avoidRoadWork),
      avoidCurbs: false,
      prefer: PREFERENCES.includes(v.prefer as RoutePreference)
        ? (v.prefer as RoutePreference)
        : d.prefer,
      maxUpPct: pct(v.maxUpPct, d.maxUpPct),
      maxDownPct: pct(v.maxDownPct, d.maxDownPct),
    };
  } catch {
    return DEFAULT_ROUTE_OPTIONS;
  }
}

/** The route options, saved on this device as soon as they change. */
export function useRouteOptions(): [RouteOptions, (o: RouteOptions) => void] {
  const raw = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      window.addEventListener("storage", cb);
      return () => {
        listeners.delete(cb);
        window.removeEventListener("storage", cb);
      };
    },
    snapshot,
    () => "",
  );
  const options = useMemo(() => (raw ? parseRouteOptions(raw) : DEFAULT_ROUTE_OPTIONS), [raw]);
  const set = useCallback((o: RouteOptions) => {
    try {
      localStorage.setItem(KEY, JSON.stringify(o));
    } catch {
      return; // storage full or blocked: keep what was there
    }
    listeners.forEach((l) => l());
  }, []);
  return [options, set];
}
