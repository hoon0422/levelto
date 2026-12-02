import { formatDistance } from "@/components/routing/format";
import type { HybridRouteCandidate, HybridRouteSummary, TransitLeg } from "@/lib/routing";
import type { WalkRouteSegment } from "@/lib/routing/types";

const WALK_LOW = 0.85;
const WALK_HIGH = 1.3;
const CLOSE_SHARE = 0.8;

/** Apply 0.85x-1.3x wheelchair speed variance ONLY to walkDurationSec; transit + wait stay fixed. */
export function hybridDurationRangeMin(summary: HybridRouteSummary): { lo: number; hi: number } {
  const fixedSec = summary.transitDurationSec + summary.waitDurationSec;
  const lo = Math.max(1, Math.round((summary.walkDurationSec * WALK_LOW + fixedSec) / 60));
  const hi = Math.max(lo, Math.round((summary.walkDurationSec * WALK_HIGH + fixedSec) / 60));
  return { lo, hi };
}

/** "16–19 min" or "10 min" with an en dash. */
export function hybridRangeLabel(summary: HybridRouteSummary): string {
  const { lo, hi } = hybridDurationRangeMin(summary);
  return lo === hi ? `${lo} min` : `${lo}–${hi} min`;
}

/** "Walk 450 m · 1.7 km total". */
export function hybridDistanceSubtitle(summary: HybridRouteSummary): string {
  return `Walk ${formatDistance(summary.walkDistanceM)} · ${formatDistance(summary.totalDistanceM)} total`;
}

export type HybridSteepestNote =
  | {
      verified: false;
      level: null;
      text: string;
    }
  | {
      verified: true;
      maxPct: number;
      lengthM: number;
      level: "within" | "close" | "over";
      text: string;
    };

/** Aggregate steepest slope across all verified `source === "levelto"` Walk Legs in the candidate. */
export function hybridSteepestNote(
  candidate: HybridRouteCandidate,
  limitPct: number,
): HybridSteepestNote {
  const segments: WalkRouteSegment[] = [];
  for (const leg of candidate.legs) {
    if (leg.type === "walk" && leg.source === "levelto") {
      segments.push(...leg.route.segments);
    }
  }

  if (segments.length === 0) {
    return {
      verified: false,
      level: null,
      text: "Walking slope not verified along this route",
    };
  }

  const max = Math.max(...segments.map((s) => Math.abs(s.gradePct)));
  const lengthM = segments
    .filter((s) => Math.abs(s.gradePct) === max)
    .reduce((m, s) => m + s.lengthM, 0);
  const level = max > limitPct ? "over" : max >= limitPct * CLOSE_SHARE ? "close" : "within";
  const verdict = { within: "within", close: "close to", over: "over" }[level];
  const pct = Number(max.toFixed(1));

  return {
    verified: true,
    maxPct: pct,
    lengthM,
    level,
    text: `Steepest part ${pct}% for ${Math.round(lengthM)} m · ${verdict} your ${limitPct}% limit`,
  };
}

function primaryLineLabel(leg: TransitLeg): string {
  const short = leg.line.shortName?.trim();
  const name = leg.line.name.trim();
  if (short && leg.line.vehicleType.toUpperCase() === "SUBWAY" && /^\d+$/.test(short)) {
    return `Line ${short}`;
  }
  if (short && name && !name.includes(short)) {
    return `${short} ${name}`;
  }
  return name || short || "Transit";
}

function formatTimeSpan(dep?: string, arr?: string): string | null {
  const d = dep?.trim();
  const a = arr?.trim();
  if (!d && !a) return null;
  if (d && a) {
    const dSuffix = d.match(/\s+(AM|PM)$/i)?.[1];
    const aSuffix = a.match(/\s+(AM|PM)$/i)?.[1];
    if (dSuffix && aSuffix && dSuffix.toUpperCase() === aSuffix.toUpperCase()) {
      return `${d.slice(0, -dSuffix.length).trim()}–${a}`;
    }
    return `${d}–${a}`;
  }
  return d ?? a ?? null;
}

/** Primary transit line(s) + departure–arrival timeText, e.g. "Line 1 · 7:52–8:07 AM". */
export function hybridHeaderTitle(candidate: HybridRouteCandidate): string {
  const transitLegs = candidate.legs.filter((l): l is TransitLeg => l.type === "transit");
  if (transitLegs.length === 0) return "Transit route";

  const linePart =
    transitLegs.length === 1
      ? primaryLineLabel(transitLegs[0]!)
      : transitLegs.map((l) => l.line.shortName?.trim() || l.line.name.trim()).join(" → ");

  const firstDep = transitLegs[0]!.departureStop.timeText;
  const lastArr = transitLegs[transitLegs.length - 1]!.arrivalStop.timeText;
  const timePart = formatTimeSpan(firstDep, lastArr);

  return timePart ? `${linePart} · ${timePart}` : linePart;
}

export interface HybridReentrySummary {
  lineChain: string;
  timeLabel: string;
  distanceLabel: string;
  accessibilityLabel: string;
  candidateCountLabel: string | null;
}

function candidateAccessibilityLabel(candidate: HybridRouteCandidate): string {
  const s = candidate.summary;
  if (candidate.accessibilityStatus === "accessible") {
    return "Wheelchair accessible";
  }
  if (candidate.accessibilityStatus === "blocked") {
    if (s.blockedWalkLegCount > 0 && s.notAccessibleTransitLegCount > 0) {
      return "Blocked · slope limit and inaccessible station";
    }
    if (s.blockedWalkLegCount > 0) {
      return "Blocked · walking slope exceeds limit";
    }
    return "Blocked · station not wheelchair accessible";
  }
  const issues: string[] = [];
  if (s.elevatorOutageCount > 0) {
    issues.push(`${s.elevatorOutageCount} elevator outage${s.elevatorOutageCount > 1 ? "s" : ""}`);
  }
  if (s.unverifiedWalkLegCount > 0) {
    issues.push("unverified walk");
  }
  return issues.length > 0 ? `Partial · ${issues.join(", ")}` : "Partial accessibility";
}

/** Summary card data shown in RouteChoicePanel when user returns from HybridRouteDetailPanel via ←. */
export function hybridReentrySummary(
  candidate: HybridRouteCandidate,
  candidateCount: number,
): HybridReentrySummary {
  const transitLegs = candidate.legs.filter((l): l is TransitLeg => l.type === "transit");
  const lineChain =
    transitLegs.length > 0
      ? transitLegs.map((l) => l.line.shortName?.trim() || l.line.name.trim()).join(" → ")
      : "Transit route";

  return {
    lineChain,
    timeLabel: hybridRangeLabel(candidate.summary),
    distanceLabel: hybridDistanceSubtitle(candidate.summary),
    accessibilityLabel: candidateAccessibilityLabel(candidate),
    candidateCountLabel: candidateCount > 1 ? `${candidateCount} transit options` : null,
  };
}
