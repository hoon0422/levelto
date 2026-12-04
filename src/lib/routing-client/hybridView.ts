import { formatDistance } from "@/components/routing/format";
import type {
  HybridAccessibilityStatus,
  HybridRouteCandidate,
  HybridRouteSummary,
  TransitLeg,
} from "@/lib/routing";
import type { WalkRouteSegment } from "@/lib/routing/types";
import {
  classifyVehicleType,
  formatTransitLineName,
  transitLineBadgeLabel,
  transitLineColors,
  type TransitBadgeView,
  type TransitVehicleKind,
} from "./hybridTransitView";
import { steepestNoteFromSegments } from "./routeView";

const WALK_LOW = 0.85;
const WALK_HIGH = 1.3;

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

  const note = steepestNoteFromSegments(segments, limitPct);
  if (!note) {
    return {
      verified: false,
      level: null,
      text: "Walking slope not verified along this route",
    };
  }

  return {
    verified: true,
    ...note,
  };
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

/** Descriptive transit line(s) + departure–arrival timeText, e.g. "Subway Line 1 Yonge-University · 7:52–8:07 AM". */
export function hybridHeaderTitle(candidate: HybridRouteCandidate): string {
  const transitLegs = candidate.legs.filter((l): l is TransitLeg => l.type === "transit");
  if (transitLegs.length === 0) return "Transit route";

  const linePart = transitLegs.map((l) => formatTransitLineName(l.line)).join(" → ");

  const firstDep = transitLegs[0]!.departureStop.timeText;
  const lastArr = transitLegs[transitLegs.length - 1]!.arrivalStop.timeText;
  const timePart = formatTimeSpan(firstDep, lastArr);

  return timePart ? `${linePart} · ${timePart}` : linePart;
}

export interface HybridChoiceBadge extends TransitBadgeView {
  vehicleKind: TransitVehicleKind;
}

export interface HybridChoiceCardView {
  title: string;
  badges: HybridChoiceBadge[];
  metaLine: string;
  timeLabel: string;
  totalDistanceLabel: string;
  accessibilityStatus: HybridAccessibilityStatus;
  accessibilityLabel: string;
  stairCount: number;
}

function candidateAccessibilityLabel(candidate: HybridRouteCandidate): string {
  const s = candidate.summary;
  if (candidate.accessibilityStatus === "accessible") {
    return "Wheelchair accessible";
  }
  if (candidate.accessibilityStatus === "blocked") {
    const notAccessibleCount = s.notAccessibleStationCount ?? s.notAccessibleTransitLegCount;
    if (s.blockedWalkLegCount > 0 && notAccessibleCount > 0) {
      return "Blocked · slope limit and inaccessible station";
    }
    if (s.blockedWalkLegCount > 0) {
      return "Blocked · walking slope exceeds limit";
    }
    return "Blocked · wheelchair inaccessible station";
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

/** Route card view model for selectable hybrid candidates in RouteChoicePanel. */
export function hybridChoiceCardView(candidate: HybridRouteCandidate): HybridChoiceCardView {
  const transitLegs = candidate.legs.filter((l): l is TransitLeg => l.type === "transit");
  const title =
    transitLegs.length > 0
      ? transitLegs.map((l) => formatTransitLineName(l.line)).join(" → ")
      : "Transit route";

  const badges: HybridChoiceBadge[] = transitLegs.map((leg) => ({
    label: transitLineBadgeLabel(leg.line),
    vehicleKind: classifyVehicleType(leg.line.vehicleType),
    ...transitLineColors(leg.line),
  }));

  const { summary } = candidate;
  const firstStopName = transitLegs[0]?.departureStop.name.trim();
  const slopePart =
    summary.maxAbsGradePct !== null
      ? `Max slope ${summary.maxAbsGradePct.toFixed(1)}%`
      : summary.blockedWalkLegCount > 0
        ? "Walk blocked"
        : summary.unverifiedWalkLegCount > 0
          ? "Slope unverified"
          : null;

  const metaParts = [
    firstStopName ? `From ${firstStopName}` : null,
    summary.transferCount > 0
      ? `${summary.transferCount} transfer${summary.transferCount > 1 ? "s" : ""}`
      : null,
    summary.walkDistanceM > 0 ? `Walk ${formatDistance(summary.walkDistanceM)}` : null,
    slopePart,
  ].filter((part): part is string => Boolean(part));

  return {
    title,
    badges,
    metaLine: metaParts.join(" · "),
    timeLabel: hybridRangeLabel(summary),
    totalDistanceLabel: formatDistance(summary.totalDistanceM),
    accessibilityStatus: candidate.accessibilityStatus,
    accessibilityLabel: candidateAccessibilityLabel(candidate),
    stairCount: summary.stairWarningCount,
  };
}
