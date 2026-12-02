import { durationRangeMin } from "@/components/routing/format";
import { DOWNHILL_WARN_THRESHOLD_PCT } from "@/lib/routing/hazards";
import type { WalkRouteResult, WalkRouteSegment, WalkStep } from "@/lib/routing/types";

export type OkRoute = Extract<WalkRouteResult, { status: "OK" }>;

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
  for (const s of r.segments) {
    const name = s.streetName.trim();
    // Unnamed edges and plain paths do not make a useful title.
    if (!name || name.toLowerCase() === "path") continue;
    byStreet.set(name, (byStreet.get(name) ?? 0) + s.lengthM);
  }
  let best = "";
  let max = -1;
  for (const [name, m] of byStreet) if (m > max) [best, max] = [name, m];
  return `via ${best || "local paths"}`;
}

/** Length-weighted mean of |grade|, in percent. */
export function averageSteepnessPct(r: OkRoute): number {
  const total = r.segments.reduce((s, x) => s + x.lengthM, 0);
  if (!total) return 0;
  return r.segments.reduce((s, x) => s + Math.abs(x.gradePct) * x.lengthM, 0) / total;
}

export const stairCount = (r: OkRoute) => r.segments.filter((s) => s.flags.stairsSuspected).length;

const sumLength = (segs: WalkRouteSegment[]) => segs.reduce((m, s) => m + s.lengthM, 0);

/**
 * What the route says about the way underfoot. shortcut: the tiles carry no surface type (only the
 * sidewalk kind and a "may be unpaved" flag), so this reports sidewalks, not "Concrete"; show the
 * real surface when the pipeline emits it.
 */
export function sidewalkLabel(r: OkRoute): string {
  const none = sumLength(r.segments.filter((s) => s.sidewalk === "none"));
  if (none > 0) return `No sidewalk for ${Math.round(none)} m`;
  if (r.segments.some((s) => s.flags.unpavedPossible)) return "Possibly unpaved in parts";
  return "Sidewalk the whole way";
}

/** Same idea for one step; null for a normal sidewalk, which is not worth a tag. */
export function stepSidewalkLabel(segs: WalkRouteSegment[]): string | null {
  if (segs.some((s) => s.sidewalk === "none")) return "No sidewalk";
  if (segs.some((s) => s.flags.unpavedPossible)) return "Possibly unpaved";
  if (segs.length > 0 && segs.every((s) => s.sidewalk === "crosswalk")) return "Crosswalk";
  return null;
}

/** An accessible pedestrian signal at a crosswalk in the step. */
export const stepHasAps = (segs: WalkRouteSegment[]) =>
  segs.some((s) => s.sidewalk === "crosswalk" && s.flags.apsSignal);

export type LegSummary = {
  from: string;
  to: string;
  distanceM: number;
  durationSec: number;
  /** "8–12 min", from this leg's own seconds. */
  time: string;
  /** "Bay to Balzac's, 8–12 min, 420 m" */
  text: string;
};

/**
 * One summary per leg of a multi-stop route, named after the places (start, stops, destination, in
 * order). Empty for a route without legs. Each time is a range of its own leg's seconds, so the legs'
 * ranges need not add up to the total's range.
 */
export function legSummaries(r: OkRoute, placeNames: string[]): LegSummary[] {
  return (r.legs ?? []).map((leg, i) => {
    const from = placeNames[i] ?? "";
    const to = placeNames[i + 1] ?? "";
    const time = rangeLabel(leg.durationSec);
    const text = `${from} to ${to}, ${time}, ${Math.round(leg.distanceM)} m`;
    return { from, to, distanceM: leg.distanceM, durationSec: leg.durationSec, time, text };
  });
}

export type StepRow = {
  step: WalkStep;
  /** Which leg the step belongs to (0 for a route without legs). */
  leg: number;
  /** Signed grade of the steepest segment in the step; null when the step covers no segment. */
  gradePct: number | null;
  segments: WalkRouteSegment[];
  /** Lines under the step: possible stairs, and what an "arrive" step says. */
  notes: string[];
};

/**
 * One row per turn. Segments are handed to steps in order by distance; an "arrive" step (no
 * distance) becomes a note on the step before it.
 */
export function stepRows(r: OkRoute): StepRow[] {
  const rows: StepRow[] = [];
  let leg = 0;
  let i = 0;
  let covered = 0;
  let stepEnd = 0;
  for (const step of r.steps) {
    if (step.maneuver === "arrive") {
      rows.at(-1)?.notes.push(step.instruction);
      // An arrive step before the last one closes a leg at a stop.
      if (step !== r.steps.at(-1)) leg++;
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
    if (segments.some((s) => s.flags.stairsSuspected))
      notes.push("Possible stair · you chose No stairs");
    rows.push({ step, leg, gradePct: steepest?.gradePct ?? null, segments, notes });
  }
  return rows;
}

export type SteepestNote = {
  maxPct: number;
  lengthM: number;
  level: "within" | "close" | "over";
  text: string;
};

/** Compute steepest-segment summary and limit verdict across a list of segments, or null if empty. */
export function steepestNoteFromSegments(
  segments: WalkRouteSegment[],
  limitPct: number,
): SteepestNote | null {
  if (segments.length === 0) return null;
  const max = Math.max(...segments.map((s) => Math.abs(s.gradePct)));
  const lengthM = segments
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

/** "Steepest part 6.8% for 84 m · close to your 8.33% limit". */
export function steepestNote(r: OkRoute, limitPct: number): SteepestNote {
  return (
    steepestNoteFromSegments(r.segments, limitPct) ?? {
      maxPct: 0,
      lengthM: 0,
      level: "within",
      text: `Steepest part 0% for 0 m · within your ${limitPct}% limit`,
    }
  );
}

/** Format active-step callout text shown on the map for both walk and hybrid routes. */
export function formatStepMapLabel(
  stepIndex: number,
  step: Pick<WalkStep, "distanceM" | "maxGradePct">,
): string {
  const grade = step.maxGradePct ? ` · up to ${Number(step.maxGradePct.toFixed(1))}%` : "";
  return `Step ${stepIndex + 1} · ${Math.round(step.distanceM)} m${grade}`;
}

export function gradeText(g: number): string {
  return `${g >= 0 ? "Uphill" : "Downhill"} ${Number(Math.abs(g).toFixed(1))}%`;
}

/**
 * The grade of a step, only when it matters: an uphill of at least half the user's limit, or a
 * downhill steeper than the downhill warning. Null otherwise.
 */
export function stepGradeText(g: number | null, limitPct: number): string | null {
  if (g === null) return null;
  const matters = g >= 0 ? g >= limitPct / 2 : g < DOWNHILL_WARN_THRESHOLD_PCT;
  return matters ? gradeText(g) : null;
}
