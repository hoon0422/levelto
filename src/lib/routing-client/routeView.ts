import { isRoadWork } from "./getWalkRoute";
import { durationRangeMin } from "@/components/routing/format";
import type { WalkRouteResult, WalkRouteSegment, WalkStep } from "@/lib/routing/types";

export type OkRoute = Extract<WalkRouteResult, { status: "OK" }>;

/** shortcut: fixed Wheelchair preset limits from the frames; read them from the preset when it has them. */
export const WHEELCHAIR_LIMITS = { uphillPct: 8.33, downhillPct: 10 } as const;
/** A grade at or above this share of the uphill limit is called "close to your limit". */
const CLOSE_SHARE = 0.8;

export const isOk = (r: WalkRouteResult): r is OkRoute => r.status === "OK";

/** "12–17 min", the ADR range (0.85x to 1.3x) with an en dash like the Figma frames. */
export function rangeLabel(durationSec: number): string {
  const { lo, hi } = durationRangeMin(durationSec);
  return lo === hi ? `${lo} min` : `${lo}–${hi} min`;
}

/** Street with the most metres on the route, as "via Bay St". */
export function viaName(r: OkRoute): string {
  const byStreet = new Map<string, number>();
  for (const s of r.segments)
    byStreet.set(s.streetName, (byStreet.get(s.streetName) ?? 0) + s.lengthM);
  let best = "";
  let max = -1;
  for (const [name, m] of byStreet) if (m > max) [best, max] = [name, m];
  return `via ${best}`;
}

/** Length-weighted mean of |grade|, in percent. */
export function averageSteepnessPct(r: OkRoute): number {
  const total = r.segments.reduce((s, x) => s + x.lengthM, 0);
  if (!total) return 0;
  return r.segments.reduce((s, x) => s + Math.abs(x.gradePct) * x.lengthM, 0) / total;
}

export const stairCount = (r: OkRoute) => r.segments.filter((s) => s.flags.stairsSuspected).length;

/** shortcut: the route types carry no surface, so every segment reads "Concrete"; show the real value once the pipeline emits it. */
export const surfaceLabel = () => "Concrete";

export type StepRow = {
  step: WalkStep;
  /** Signed grade of the steepest segment in the step; null when the step covers no segment. */
  gradePct: number | null;
  segments: WalkRouteSegment[];
  /** Lines under the step: road work, possible stairs, and what an "arrive" step says. */
  notes: string[];
};

/**
 * One row per turn. Segments are handed to steps in order by distance; an "arrive" step (no
 * distance) becomes a note on the step before it.
 */
export function stepRows(r: OkRoute): StepRow[] {
  const rows: StepRow[] = [];
  let i = 0;
  let covered = 0;
  let stepEnd = 0;
  for (const step of r.steps) {
    if (step.maneuver === "arrive") {
      rows.at(-1)?.notes.push(step.instruction);
      continue;
    }
    stepEnd += step.distanceM;
    const segments: WalkRouteSegment[] = [];
    while (i < r.segments.length && covered + r.segments[i].lengthM <= stepEnd + 0.5) {
      covered += r.segments[i].lengthM;
      segments.push(r.segments[i++]);
    }
    const steepest = segments.reduce<WalkRouteSegment | null>(
      (m, s) => (!m || Math.abs(s.gradePct) > Math.abs(m.gradePct) ? s : m),
      null,
    );
    const notes: string[] = [];
    if (segments.some((s) => isRoadWork(s))) notes.push("Road work · sidewalk may be narrower");
    if (segments.some((s) => s.flags.stairsSuspected))
      notes.push("Possible stair · you chose No stairs");
    rows.push({ step, gradePct: steepest?.gradePct ?? null, segments, notes });
  }
  return rows;
}

export type SteepestNote = {
  maxPct: number;
  lengthM: number;
  level: "within" | "close" | "over";
  text: string;
};

/** "Steepest part 6.8% for 84 m · close to your 8.33% limit". */
export function steepestNote(
  r: OkRoute,
  limitPct: number = WHEELCHAIR_LIMITS.uphillPct,
): SteepestNote {
  const max = Math.max(...r.segments.map((s) => Math.abs(s.gradePct)));
  const lengthM = r.segments
    .filter((s) => Math.abs(s.gradePct) === max)
    .reduce((m, s) => m + s.lengthM, 0);
  const level = max > limitPct ? "over" : max >= limitPct * CLOSE_SHARE ? "close" : "within";
  const verdict = { within: "within", close: "close to", over: "over" }[level];
  const pct = Number(max.toFixed(1));
  return {
    maxPct: pct,
    lengthM,
    level,
    text: `Steepest part ${pct}% for ${Math.round(lengthM)} m · ${verdict} your ${limitPct}% limit`,
  };
}

/** Colour for a grade, from the Figma slope scale (flat to the steepest). */
export function slopeColor(gradePct: number): string {
  const g = Math.abs(gradePct);
  return g < 2 ? "#fbd78b" : g < 5 ? "#f59e42" : "#7a1f5c";
}

export const SLOPE_SCALE_GRADIENT =
  "linear-gradient(90deg, rgb(251, 215, 139) 0%, rgb(245, 158, 66) 33%, rgb(217, 72, 59) 66%, rgb(122, 31, 92) 100%)";

export function gradeText(g: number): string {
  return `${g >= 0 ? "Uphill" : "Downhill"} ${Number(Math.abs(g).toFixed(1))}%`;
}
