import { bearingDeg, turnDeltaDeg } from "./geo";
import type { DirectedEdge } from "./graph";
import { getSpeedMs } from "./presets";
import type { LatLng, MobilityPresetId, WalkStep } from "./types";

const STRAIGHT_THRESHOLD_DEG = 30;
const SHORT_UNNAMED_ABSORB_M = 20;

interface StepGroup {
  isCrosswalk: boolean;
  streetName: string;
  aps: boolean;
  edges: DirectedEdge[];
}

function isUnnamedStreet(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return normalized === "" || normalized === "path";
}

function groupRouteSegments(path: DirectedEdge[]): StepGroup[] {
  const groups: StepGroup[] = [];

  for (const edge of path) {
    if (edge.sw === "crosswalk") {
      groups.push({
        isCrosswalk: true,
        streetName: edge.name.trim(),
        aps: edge.aps,
        edges: [edge],
      });
      continue;
    }

    const prev = groups[groups.length - 1];
    if (prev && !prev.isCrosswalk) {
      if (isUnnamedStreet(edge.name) && edge.len < SHORT_UNNAMED_ABSORB_M) {
        prev.edges.push(edge);
        continue;
      }
      if (
        !isUnnamedStreet(edge.name) &&
        !isUnnamedStreet(prev.streetName) &&
        edge.name.trim().toLowerCase() === prev.streetName.trim().toLowerCase()
      ) {
        prev.edges.push(edge);
        continue;
      }
    }

    groups.push({
      isCrosswalk: false,
      streetName: edge.name.trim(),
      aps: false,
      edges: [edge],
    });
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

function formatGradeDescriptor(maxAbsGradePct: number): "gentle" | "moderate" | "steep" {
  if (maxAbsGradePct <= 5) return "gentle";
  if (maxAbsGradePct <= 8.33) return "moderate";
  return "steep";
}

function formatInstruction(
  maneuver: WalkStep["maneuver"],
  streetName: string,
  distanceM: number,
  maxGradePct: number,
  aps: boolean,
): string {
  const distRounded = Math.round(distanceM);
  const gradeLabel = `${formatGradeDescriptor(maxGradePct)}, ${maxGradePct.toFixed(1)}%`;
  const street = isUnnamedStreet(streetName) ? "path" : streetName;

  if (maneuver === "crosswalk") {
    const isFallbackCrosswalk = streetName.trim().toLowerCase() === "crosswalk";
    const target = isUnnamedStreet(streetName) || isFallbackCrosswalk ? "" : ` ${streetName}`;
    const apsNote = aps ? " with APS (Accessible Pedestrian Signal)" : "";
    return `Cross${target} via crosswalk for ${distRounded} m${apsNote} (${gradeLabel})`;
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

  if (groups[0].isCrosswalk) {
    steps.push(createDepartOriginStep(startPoint));
  }

  let prevExitBearing: number | null = null;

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

    const entryBearing = getGroupEntryBearing(group.edges);
    const exitBearing = getGroupExitBearing(group.edges);

    let maneuver: WalkStep["maneuver"];
    if (group.isCrosswalk) {
      maneuver = "crosswalk";
    } else if (i === 0) {
      maneuver = "depart";
    } else if (prevExitBearing === null || entryBearing === null) {
      maneuver = "straight";
    } else {
      const delta = turnDeltaDeg(prevExitBearing, entryBearing);
      if (Math.abs(delta) < STRAIGHT_THRESHOLD_DEG) {
        maneuver = "straight";
      } else {
        maneuver = delta > 0 ? "right" : "left";
      }
    }

    steps.push({
      instruction: formatInstruction(maneuver, group.streetName, distanceM, maxGradePct, group.aps),
      maneuver,
      distanceM,
      durationSec,
      maxGradePct,
      location,
    });

    if (exitBearing !== null) {
      prevExitBearing = exitBearing;
    }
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
