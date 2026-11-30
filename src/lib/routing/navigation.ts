import { haversineM } from "./geo";
import type { LatLng, WalkRouteResult } from "./types";

/**
 * Following a route: where the user is on it, which step they are in, how far is left. Pure logic, no
 * DOM or timers, so it runs in the browser and in unit tests. Distances are metres along the drawn
 * line; the router's lengths are scaled to it (they differ by a percent or so).
 */

/** Fixes less exact than this (95% radius, m) are ignored. */
export const MAX_FIX_ACCURACY_M = 50;
/** Farther than this from the route (or the fix's own accuracy, if worse) counts as off the route. */
export const OFF_ROUTE_M = 30;
/** This many off-route fixes in a row ask for a new route. */
export const OFF_ROUTE_FIXES = 3;
/** Within this many metres of the end of the route, the trip is over. */
export const ARRIVE_RADIUS_M = 20;
/** A step counts as passed this many metres before its end, so cutting a corner still moves on. */
export const STEP_PASS_MARGIN_M = 5;
/** After a reroute attempt, wait this long before the next. */
export const REROUTE_COOLDOWN_MS = 30_000;
/** Where the user is expected to be, relative to the last progress, so a route that doubles back is not mixed up. */
const SEARCH_BACK_M = 30;
const SEARCH_FORWARD_M = 150;
/** The end of the route is only "reached" when progress is also this close to the end of the line. */
const ARRIVE_ALONG_M = 60;

export type OkWalkRoute = Extract<WalkRouteResult, { status: "OK" }>;

export interface PositionFix extends LatLng {
  /** Radius in metres that holds the true position 95% of the time; null when the device does not say. */
  accuracyM: number | null;
}

/** A route made ready for following. Build it once per route with `buildNavLine`. */
export interface NavLine {
  points: LatLng[];
  /** Metres from the start to each point. */
  cumM: number[];
  totalM: number;
  /** Metres at the end of each segment (same order as route.segments). */
  segmentEndsM: number[];
  /** Metres at the end of each step row (one per step that is not an "arrive" step). */
  stepEndsM: number[];
  /** Seconds the router gives each of those steps. */
  stepSec: number[];
  /** Metres at the end of each leg of a trip with stops; empty for a single trip. */
  legEndsM: number[];
  durationSec: number;
}

export function buildNavLine(route: OkWalkRoute): NavLine {
  const points: LatLng[] = [];
  const segmentEndIdx: number[] = [];
  for (const s of route.segments) {
    for (const [lat, lng] of s.points) points.push({ lat, lng });
    segmentEndIdx.push(points.length - 1);
  }
  const cumM = [0];
  for (let i = 1; i < points.length; i++)
    cumM.push(cumM[i - 1] + haversineM(points[i - 1], points[i]));
  const totalM = cumM.at(-1) ?? 0;
  const routeLenM = route.segments.reduce((m, s) => m + s.lengthM, 0);
  const k = routeLenM > 0 ? totalM / routeLenM : 1;

  const steps = route.steps.filter((s) => s.maneuver !== "arrive");
  let acc = 0;
  const stepEndsM = steps.map((s) => Math.min(totalM, (acc += s.distanceM * k)));
  // The last step runs to the end of the line, whatever rounding left over.
  if (stepEndsM.length) stepEndsM[stepEndsM.length - 1] = totalM;

  let legAcc = 0;
  const legEndsM = (route.legs ?? []).map((l) => Math.min(totalM, (legAcc += l.distanceM * k)));

  return {
    points,
    cumM,
    totalM,
    segmentEndsM: segmentEndIdx.map((i) => cumM[i]),
    stepEndsM,
    stepSec: steps.map((s) => s.durationSec),
    legEndsM,
    durationSec: route.summary.durationSec,
  };
}

export interface NavProgress {
  /** Metres walked along the route. Never goes back. */
  alongM: number;
  /** Metres from the route to the last accepted fix. */
  offRouteM: number;
  /** Off-route fixes in a row. */
  offStreak: number;
  /** The user has been on the route at least once. Until then they are walking to its start, not off it. */
  joined: boolean;
  stepIndex: number;
  /** Share (0 to 1) of the current step walked. */
  stepProgress: number;
  /** Index of the leg being walked (always 0 for a single trip). */
  legIndex: number;
  remainingM: number;
  remainingSec: number;
  arrived: boolean;
  /** The last fix was not used (accuracy). */
  ignored: boolean;
}

export function startProgress(line: NavLine): NavProgress {
  return summarize(line, {
    alongM: 0,
    offRouteM: 0,
    offStreak: 0,
    joined: false,
    arrived: false,
    ignored: false,
  });
}

/** Nearest point on the route, searched near `hintM` first. */
function project(
  line: NavLine,
  p: LatLng,
  hintM: number,
  limitM: number,
): { alongM: number; distM: number } {
  const pts = line.points;
  if (pts.length === 0) return { alongM: 0, distM: Infinity };
  if (pts.length === 1) return { alongM: 0, distM: haversineM(p, pts[0]) };
  const mLat = (Math.PI / 180) * 6_371_000;
  const mLng = mLat * Math.cos((p.lat * Math.PI) / 180);

  const search = (lo: number, hi: number) => {
    let best = { alongM: 0, distM: Infinity };
    for (let i = 0; i < pts.length - 1; i++) {
      if (line.cumM[i + 1] < lo || line.cumM[i] > hi) continue;
      const ax = (pts[i].lng - p.lng) * mLng;
      const ay = (pts[i].lat - p.lat) * mLat;
      const dx = (pts[i + 1].lng - pts[i].lng) * mLng;
      const dy = (pts[i + 1].lat - pts[i].lat) * mLat;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const distM = Math.hypot(ax + t * dx, ay + t * dy);
      const alongM = line.cumM[i] + t * (line.cumM[i + 1] - line.cumM[i]);
      if (distM < best.distM && alongM >= lo && alongM <= hi) best = { alongM, distM };
    }
    return best;
  };

  const near = search(hintM - SEARCH_BACK_M, hintM + SEARCH_FORWARD_M);
  return near.distM <= limitM ? near : search(0, Infinity);
}

function summarize(
  line: NavLine,
  s: Pick<NavProgress, "alongM" | "offRouteM" | "offStreak" | "joined" | "arrived" | "ignored">,
): NavProgress {
  const alongM = s.arrived ? line.totalM : s.alongM;
  const last = line.stepEndsM.length - 1;
  let stepIndex = 0;
  while (stepIndex < last && line.stepEndsM[stepIndex] - STEP_PASS_MARGIN_M <= alongM) stepIndex++;
  const start = stepIndex === 0 ? 0 : line.stepEndsM[stepIndex - 1];
  const span = (line.stepEndsM[stepIndex] ?? line.totalM) - start;
  const stepProgress = s.arrived
    ? 1
    : span > 0
      ? Math.max(0, Math.min(1, (alongM - start) / span))
      : 1;

  const remainingM = Math.max(0, line.totalM - alongM);
  const stepSecTotal = line.stepSec.reduce((m, x) => m + x, 0);
  let remainingSec: number;
  if (stepSecTotal > 0) {
    remainingSec = 0;
    line.stepEndsM.forEach((end, i) => {
      const from = i === 0 ? 0 : line.stepEndsM[i - 1];
      const left = end - Math.max(from, alongM);
      if (left > 0 && end > from) remainingSec += line.stepSec[i] * (left / (end - from));
    });
  } else {
    remainingSec = line.totalM > 0 ? line.durationSec * (remainingM / line.totalM) : 0;
  }

  const legIndex = line.legEndsM.filter(
    (e, i) => i < line.legEndsM.length - 1 && e - STEP_PASS_MARGIN_M <= alongM,
  ).length;
  return {
    ...s,
    alongM,
    stepIndex,
    stepProgress,
    legIndex,
    remainingM,
    remainingSec,
    arrived: s.arrived,
  };
}

/**
 * Takes one position fix. A fix with poor accuracy changes nothing. Progress only moves forward, so a
 * jumpy position cannot send the user back to an earlier step. Farther than 30 m (or the fix's own
 * accuracy) from the route counts as off it: progress stays and `offStreak` grows.
 */
export function advanceNavigation(line: NavLine, prev: NavProgress, fix: PositionFix): NavProgress {
  if (prev.arrived) return prev;
  if (fix.accuracyM !== null && fix.accuracyM > MAX_FIX_ACCURACY_M)
    return { ...prev, ignored: true };

  const limitM = Math.max(OFF_ROUTE_M, fix.accuracyM ?? 0);
  const hit = project(line, fix, prev.alongM, limitM);
  const off = hit.distM > limitM;
  const alongM = off ? prev.alongM : Math.max(prev.alongM, hit.alongM);
  const end = line.points.at(-1);
  const arrived =
    !off &&
    end !== undefined &&
    haversineM(fix, end) <= ARRIVE_RADIUS_M &&
    alongM >= line.totalM - ARRIVE_ALONG_M;

  return summarize(line, {
    alongM,
    offRouteM: hit.distM,
    offStreak: off ? prev.offStreak + 1 : 0,
    joined: prev.joined || !off,
    arrived,
    ignored: false,
  });
}

/**
 * Several off-route fixes in a row, after the user had joined the route, and the cooldown since the last
 * attempt is over. A user still on the way to the start of the route they chose is not rerouted.
 */
export function shouldReroute(
  p: NavProgress,
  nowMs: number,
  lastAttemptMs: number | null,
): boolean {
  return (
    !p.arrived &&
    p.joined &&
    p.offStreak >= OFF_ROUTE_FIXES &&
    (lastAttemptMs === null || nowMs - lastAttemptMs >= REROUTE_COOLDOWN_MS)
  );
}
