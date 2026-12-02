import { buildRouteSteps, type StepWaypoint } from "./steps";
import type { MobilityPresetId, WalkRouteResult } from "./types";

export type OkWalkRoute = Extract<WalkRouteResult, { status: "OK" }>;

/** The first leg (1-based) that has no route, with the router's answer for it; null when every leg is OK. */
export function firstFailedLeg(
  results: WalkRouteResult[],
): { leg: number; result: Exclude<WalkRouteResult, { status: "OK" }> } | null {
  for (const [i, result] of results.entries()) {
    if (result.status !== "OK") return { leg: i + 1, result };
  }
  return null;
}

/**
 * Joins the routes of consecutive legs (start to stop 1, stop 1 to stop 2, ...) into one route of the
 * same shape. `stopNames[i]` is the stop between leg i and leg i + 1. Distance, time, climb and descent
 * add up, the elevation profile continues along the whole trip, and the steps are made again over the
 * joined path so turns and 300 m checkpoints follow the same rules as on a single route; each stop
 * adds an "Arrive at <name>" step and the walk after it starts a new step. `legs` keeps each leg's own
 * distance and time.
 */
export function joinWalkLegs(
  legs: OkWalkRoute[],
  stopNames: string[],
  preset: MobilityPresetId,
): OkWalkRoute {
  if (legs.length === 1) return legs[0];
  const first = legs[0];
  const last = legs[legs.length - 1];

  const segments: OkWalkRoute["segments"] = [];
  const profile: OkWalkRoute["elevationProfile"] = [];
  const warnings: OkWalkRoute["warnings"] = [];
  const waypoints: StepWaypoint[] = [];
  const seenEdgeIds = new Set<string>();
  let distanceM = 0;

  for (const [i, leg] of legs.entries()) {
    if (i > 0) {
      const arrival = legs[i - 1].steps.at(-1)!.location;
      waypoints.push({ index: segments.length, name: stopNames[i - 1], location: arrival });
    }
    for (const s of leg.segments) {
      // A trip may walk the same edge twice (out and back); ids stay unique so the map can tell them apart.
      const edgeId = seenEdgeIds.has(s.edgeId) ? `${s.edgeId}#leg${i + 1}` : s.edgeId;
      seenEdgeIds.add(s.edgeId);
      segments.push({ ...s, edgeId });
    }
    // Each leg's profile starts at its own 0 m, on the point where the previous leg ended.
    for (const p of i === 0 ? leg.elevationProfile : leg.elevationProfile.slice(1)) {
      profile.push({ ...p, distM: p.distM + distanceM });
    }
    warnings.push(...leg.warnings);
    distanceM += leg.summary.distanceM;
  }

  const stepEdges = segments.map((s) => ({
    name: s.streetName,
    len: s.lengthM,
    sw: s.sidewalk,
    aps: s.flags.apsSignal,
    gradePct: s.gradePct,
    points: s.points,
  }));
  const sum = (pick: (l: OkWalkRoute) => number) => legs.reduce((t, l) => t + pick(l), 0);

  return {
    status: "OK",
    ...(first.roadWork && {
      roadWork: legs.some((l) => l.roadWork === "unavailable") ? "unavailable" : "checked",
    }),
    summary: {
      distanceM,
      durationSec: sum((l) => l.summary.durationSec),
      maxAbsGradePct: Math.max(...legs.map((l) => l.summary.maxAbsGradePct)),
      totalClimbM: sum((l) => l.summary.totalClimbM),
      totalDescentM: sum((l) => l.summary.totalDescentM),
      snapOriginM: first.summary.snapOriginM,
      snapDestM: last.summary.snapDestM,
      apsCrossingCount: sum((l) => l.summary.apsCrossingCount),
    },
    segments,
    elevationProfile: profile,
    steps: buildRouteSteps(
      stepEdges,
      preset,
      first.steps[0].location,
      last.steps.at(-1)!.location,
      waypoints,
    ),
    warnings,
    legs: legs.map((l) => ({ distanceM: l.summary.distanceM, durationSec: l.summary.durationSec })),
  };
}
