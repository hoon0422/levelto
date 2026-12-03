import type { HybridRouteCandidate } from "@/lib/routing";
import { haversineM } from "@/lib/routing/geo";
import { buildNavLine, type NavLine } from "@/lib/routing/navigation";
import type { LatLng } from "@/lib/routing/types";
import { formatTransitLineName } from "./hybridTransitView";

export type HybridNav = {
  line: NavLine;
  /** One per entry of `line.stepEndsM`. */
  steps: { legIndex: number; instruction: string }[];
};

type Part = { points: LatLng[]; steps: { instruction: string; endM: number; sec: number }[] };

const length = (pts: LatLng[]) =>
  pts.reduce((m, p, i) => (i ? m + haversineM(pts[i - 1], p) : 0), 0);

/**
 * A transit trip made ready for following: all legs on one line, a verified walk leg step by step, any
 * other leg as a single step. Null when part of the trip is blocked: nobody should be guided into it.
 */
export function buildHybridNav(
  candidate: HybridRouteCandidate,
  destinationName: string,
): HybridNav | null {
  if (candidate.accessibilityStatus === "blocked") return null;
  const parts: Part[] = [];
  for (const [i, leg] of candidate.legs.entries()) {
    if (leg.type === "walk" && leg.source === "blocked") return null;
    if (leg.type === "walk" && leg.source === "levelto") {
      const walk = buildNavLine(leg.route);
      const rows = leg.route.steps.filter((s) => s.maneuver !== "arrive");
      parts.push({
        points: walk.points,
        steps: rows.map((s, j) => ({
          instruction: s.instruction,
          endM: walk.stepEndsM[j],
          sec: walk.stepSec[j],
        })),
      });
      continue;
    }
    const points = leg.points.map(([lat, lng]) => ({ lat, lng }));
    const next = candidate.legs[i + 1];
    const instruction =
      leg.type === "transit"
        ? `Take ${formatTransitLineName(leg.line)} from ${leg.departureStop.name} to ${leg.arrivalStop.name}`
        : `Walk to ${next?.type === "transit" ? next.departureStop.name : destinationName} (accessibility not verified)`;
    parts.push({ points, steps: [{ instruction, endM: length(points), sec: leg.durationSec }] });
  }

  const points = parts.flatMap((p) => p.points);
  if (points.length < 2) return null;
  const cumM = [0];
  for (let i = 1; i < points.length; i++)
    cumM.push(cumM[i - 1] + haversineM(points[i - 1], points[i]));
  const totalM = cumM[cumM.length - 1];

  const steps: HybridNav["steps"] = [];
  const stepEndsM: number[] = [];
  const stepSec: number[] = [];
  let first = 0;
  parts.forEach((part, legIndex) => {
    const offset = cumM[first] ?? totalM;
    for (const s of part.steps) {
      steps.push({ legIndex, instruction: s.instruction });
      stepEndsM.push(Math.min(totalM, offset + s.endM));
      stepSec.push(s.sec);
    }
    first += part.points.length;
  });
  if (stepEndsM.length) stepEndsM[stepEndsM.length - 1] = totalM;

  return {
    steps,
    line: {
      points,
      cumM,
      totalM,
      segmentEndsM: [],
      stepEndsM,
      stepSec,
      legEndsM: [],
      durationSec: stepSec.reduce((m, x) => m + x, 0),
    },
  };
}
