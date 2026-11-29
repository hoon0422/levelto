import { bearingDeg, turnDeltaDeg } from "./geo";
import type { DirectedEdge } from "./graph";
import { classifySlopeTier, DEFAULT_GRADE_LIMIT_PCT, getSpeedMs } from "./presets";
import type { LatLng, MobilityPresetId, SlopeTier, WalkStep } from "./types";

const TURN_THRESHOLD_DEG = 30;
const STRAIGHT_SPLIT_M = 300;

interface StepGroup {
  maneuver: WalkStep["maneuver"];
  turn?: "left" | "right";
  streetName: string;
  aps: boolean;
  lenM: number;
  edges: DirectedEdge[];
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
function groupRouteSegments(path: DirectedEdge[]): StepGroup[] {
  const groups: StepGroup[] = [];
  let ref: number | null = null;

  for (const edge of path) {
    const entry = getGroupEntryBearing([edge]);
    const exit = getGroupExitBearing([edge]);
    let turn: "left" | "right" | undefined;
    if (ref !== null && entry !== null) {
      const delta = turnDeltaDeg(ref, entry);
      if (Math.abs(delta) >= TURN_THRESHOLD_DEG) turn = delta > 0 ? "right" : "left";
    }
    const prev = groups[groups.length - 1];
    const base = { streetName: edge.name.trim(), lenM: edge.len, edges: [edge] };

    if (edge.sw === "crosswalk") {
      groups.push({ ...base, maneuver: "crosswalk", turn, aps: edge.aps });
      ref ??= exit;
      continue;
    }

    if (!prev) {
      groups.push({ ...base, maneuver: "depart", aps: false });
    } else if (turn) {
      groups.push({ ...base, maneuver: turn, aps: false });
    } else if (prev.maneuver === "crosswalk" || prev.lenM >= STRAIGHT_SPLIT_M) {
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

function getGroupEntryBearing(edges: DirectedEdge[]): number | null {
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

function getGroupExitBearing(edges: DirectedEdge[]): number | null {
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

/**
 * Generate English turn-by-turn Steps for a Pedestrian Network route.
 */
export function buildRouteSteps(
  path: DirectedEdge[],
  presetId: MobilityPresetId,
  startPoint: LatLng,
  endPoint: LatLng,
  gradeLimitPct: number = DEFAULT_GRADE_LIMIT_PCT,
): WalkStep[] {
  const groups = groupRouteSegments(path);
  const steps: WalkStep[] = [];

  if (groups.length === 0) {
    return [
      createDepartOriginStep(startPoint),
      {
        instruction: "Arrive at destination",
        maneuver: "arrive",
        distanceM: 0,
        durationSec: 0,
        maxGradePct: 0,
        location: endPoint,
      },
    ];
  }

  if (groups[0].maneuver === "crosswalk") {
    steps.push(createDepartOriginStep(startPoint));
  }

  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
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

  steps.push({
    instruction: "Arrive at destination",
    maneuver: "arrive",
    distanceM: 0,
    durationSec: 0,
    maxGradePct: 0,
    location: endPoint,
  });

  return steps;
}
