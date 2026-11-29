import { bearingDeg, turnDeltaDeg } from "./geo";
import type { DirectedEdge } from "./graph";
import { classifySlopeTier, DEFAULT_GRADE_LIMIT_PCT, getSpeedMs } from "./presets";
import type { LatLng, MobilityPresetId, SlopeTier, WalkStep } from "./types";

const TURN_THRESHOLD_DEG = 30;
const STRAIGHT_SPLIT_M = 300;

/** What step generation reads from an edge; a DirectedEdge and a route segment (see multi-stop.ts) both fit. */
export type StepEdge = Pick<DirectedEdge, "name" | "len" | "sw" | "aps" | "gradePct" | "points">;

/** An intermediate stop of a joined trip: the walk arrives here before path[index] starts. */
export interface StepWaypoint {
  index: number;
  name: string;
  location: LatLng;
}

interface StepGroup {
  maneuver: WalkStep["maneuver"];
  turn?: "left" | "right";
  streetName: string;
  aps: boolean;
  lenM: number;
  edges: StepEdge[];
  /** Index in the path of the group's first edge. */
  firstIdx: number;
}

function isUnnamedStreet(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return normalized === "" || normalized === "path";
}

/**
 * Only real turns start a step. Straight continuation joins the previous step, except after a
 * crosswalk and once a straight stretch passes 300 m. The walking direction is the last
 * non-crosswalk exit bearing, so a crosswalk never changes what counts as "straight".
 */
function groupRouteSegments(path: StepEdge[], breaks: Set<number>): StepGroup[] {
  const groups: StepGroup[] = [];
  let ref: number | null = null;

  for (const [idx, edge] of path.entries()) {
    const entry = getGroupEntryBearing([edge]);
    const exit = getGroupExitBearing([edge]);
    let turn: "left" | "right" | undefined;
    if (ref !== null && entry !== null) {
      const delta = turnDeltaDeg(ref, entry);
      if (Math.abs(delta) >= TURN_THRESHOLD_DEG) turn = delta > 0 ? "right" : "left";
    }
    const prev = groups[groups.length - 1];
    const base = { streetName: edge.name.trim(), lenM: edge.len, edges: [edge], firstIdx: idx };

    if (edge.sw === "crosswalk") {
      groups.push({ ...base, maneuver: "crosswalk", turn, aps: edge.aps });
      ref ??= exit;
      continue;
    }

    if (!prev) {
      groups.push({ ...base, maneuver: "depart", aps: false });
    } else if (turn) {
      groups.push({ ...base, maneuver: turn, aps: false });
    } else if (breaks.has(idx) || prev.maneuver === "crosswalk" || prev.lenM >= STRAIGHT_SPLIT_M) {
      groups.push({ ...base, maneuver: "straight", aps: false });
    } else {
      prev.edges.push(edge);
      prev.lenM += edge.len;
    }
    if (exit !== null) ref = exit;
  }

  return groups;
}

function pointsEqual(a: [number, number], b: [number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 1e-10 && Math.abs(a[1] - b[1]) < 1e-10;
}

function getGroupEntryBearing(edges: StepEdge[]): number | null {
  for (const edge of edges) {
    for (let i = 0; i < edge.points.length - 1; i++) {
      if (!pointsEqual(edge.points[i], edge.points[i + 1])) {
        return bearingDeg(
          { lat: edge.points[i][0], lng: edge.points[i][1] },
          { lat: edge.points[i + 1][0], lng: edge.points[i + 1][1] },
        );
      }
    }
  }
  return null;
}

function getGroupExitBearing(edges: StepEdge[]): number | null {
  for (let eIdx = edges.length - 1; eIdx >= 0; eIdx--) {
    const pts = edges[eIdx].points;
    for (let i = pts.length - 2; i >= 0; i--) {
      if (!pointsEqual(pts[i], pts[i + 1])) {
        return bearingDeg(
          { lat: pts[i][0], lng: pts[i][1] },
          { lat: pts[i + 1][0], lng: pts[i + 1][1] },
        );
      }
    }
  }
  return null;
}

const GRADE_DESCRIPTORS: Record<SlopeTier, string> = {
  flat: "flat",
  gentle: "gentle",
  steep: "steep",
  very_steep: "very steep",
  inaccessible: "inaccessible",
};

function formatGradeDescriptor(maxAbsGradePct: number, gradeLimitPct: number): string {
  return GRADE_DESCRIPTORS[classifySlopeTier(maxAbsGradePct, gradeLimitPct)];
}

function formatInstruction(
  maneuver: WalkStep["maneuver"],
  streetName: string,
  distanceM: number,
  maxGradePct: number,
  aps: boolean,
  gradeLimitPct: number,
  turn?: "left" | "right",
): string {
  const distRounded = Math.round(distanceM);
  const gradeLabel = `${formatGradeDescriptor(maxGradePct, gradeLimitPct)}, ${maxGradePct.toFixed(1)}%`;
  const street = isUnnamedStreet(streetName) ? "path" : streetName;

  if (maneuver === "crosswalk") {
    const isFallbackCrosswalk = streetName.trim().toLowerCase() === "crosswalk";
    const target = isUnnamedStreet(streetName) || isFallbackCrosswalk ? "" : ` ${streetName}`;
    const apsNote = aps ? " with APS (Accessible Pedestrian Signal)" : "";
    const verb = turn ? `Turn ${turn} and cross` : "Cross";
    return `${verb}${target} via crosswalk for ${distRounded} m${apsNote} (${gradeLabel})`;
  }
  if (maneuver === "depart") {
    return `Depart on ${street} for ${distRounded} m (${gradeLabel})`;
  }
  if (maneuver === "straight") {
    return `Continue on ${street} for ${distRounded} m (${gradeLabel})`;
  }
  return `Turn ${maneuver} onto ${street} for ${distRounded} m (${gradeLabel})`;
}

function createDepartOriginStep(location: LatLng): WalkStep {
  return {
    instruction: "Depart at origin",
    maneuver: "depart",
    distanceM: 0,
    durationSec: 0,
    maxGradePct: 0,
    location,
  };
}

function createArriveStep(instruction: string, location: LatLng): WalkStep {
  return {
    instruction,
    maneuver: "arrive",
    distanceM: 0,
    durationSec: 0,
    maxGradePct: 0,
    location,
  };
}

/**
 * Generate English turn-by-turn Steps for a Pedestrian Network route. `waypoints` (sorted by index) are
 * intermediate stops of a joined trip: each ends a step group and gets an "Arrive at <name>" step, and
 * the walk after it starts a new step, turning only if the direction really changes.
 */
export function buildRouteSteps(
  path: StepEdge[],
  presetId: MobilityPresetId,
  startPoint: LatLng,
  endPoint: LatLng,
  gradeLimitPct: number = DEFAULT_GRADE_LIMIT_PCT,
  waypoints: StepWaypoint[] = [],
): WalkStep[] {
  const groups = groupRouteSegments(path, new Set(waypoints.map((w) => w.index)));
  const steps: WalkStep[] = [];
  let nextWaypoint = 0;
  const arriveAt = (index: number) => {
    while (nextWaypoint < waypoints.length && waypoints[nextWaypoint].index <= index) {
      const w = waypoints[nextWaypoint++];
      steps.push(createArriveStep(`Arrive at ${w.name}`, w.location));
    }
  };

  if (groups.length === 0) {
    steps.push(createDepartOriginStep(startPoint));
    arriveAt(Infinity);
    steps.push(createArriveStep("Arrive at destination", endPoint));
    return steps;
  }

  // A stop reached at once (zero-length first leg) still needs the walk to start before it.
  if (groups[0].maneuver === "crosswalk" || waypoints[0]?.index === 0) {
    steps.push(createDepartOriginStep(startPoint));
  }

  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    arriveAt(group.firstIdx);
    let distanceM = 0;
    let durationSec = 0;
    let maxGradePct = 0;

    for (const edge of group.edges) {
      distanceM += edge.len;
      durationSec += edge.len / getSpeedMs(presetId, edge.gradePct);
      maxGradePct = Math.max(maxGradePct, Math.abs(edge.gradePct));
    }

    const firstCoord = group.edges[0].points[0];
    const location: LatLng = firstCoord ? { lat: firstCoord[0], lng: firstCoord[1] } : startPoint;

    const { maneuver } = group;

    steps.push({
      instruction: formatInstruction(
        maneuver,
        group.streetName,
        distanceM,
        maxGradePct,
        group.aps,
        gradeLimitPct,
        group.turn,
      ),
      maneuver,
      distanceM,
      durationSec,
      maxGradePct,
      location,
      ...(group.turn && { turn: group.turn }),
    });
  }

  arriveAt(Infinity);
  steps.push(createArriveStep("Arrive at destination", endPoint));

  return steps;
}
