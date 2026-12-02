import { formatDistance } from "@/components/routing/format";
import { TRANSIT_COLOR } from "@/components/routing/slopeStyle";
import type {
  HybridAccessibilityStatus,
  HybridRouteCandidate,
  TransitLeg,
  TransitLineInfo,
  TransitStationEntrance,
} from "@/lib/routing";
import { hybridRangeLabel } from "./hybridView";

export interface TransitBadgeView {
  label: string;
  backgroundColor: string;
  textColor: string;
}

export interface CandidateTabView {
  badges: TransitBadgeView[];
  durationLabel: string;
  departureLabel: string;
  accessibilityStatus: HybridAccessibilityStatus;
}

/** Resolve badge background and foreground colors, falling back to TRANSIT_COLOR and white. */
export function transitLineColors(line: Pick<TransitLineInfo, "color" | "textColor">): {
  backgroundColor: string;
  textColor: string;
} {
  return {
    backgroundColor: line.color?.trim() || TRANSIT_COLOR,
    textColor: line.textColor?.trim() || "#ffffff",
  };
}

/** Pure summary view model for a candidate tab button. */
export function candidateTabView(candidate: HybridRouteCandidate): CandidateTabView {
  const transitLegs = candidate.legs.filter((leg): leg is TransitLeg => leg.type === "transit");
  const badges: TransitBadgeView[] = transitLegs.map((leg) => ({
    label: leg.line.shortName?.trim() || leg.line.name,
    ...transitLineColors(leg.line),
  }));

  const firstTransit = transitLegs[0];
  const timeText = firstTransit?.departureStop.timeText?.trim();
  const stopName = firstTransit?.departureStop.name.trim();
  const departureLabel = timeText
    ? timeText
    : stopName
      ? `From ${stopName}`
      : `Walk ${formatDistance(candidate.summary.walkDistanceM)}`;

  return {
    badges,
    durationLabel: hybridRangeLabel(candidate.summary),
    departureLabel,
    accessibilityStatus: candidate.accessibilityStatus,
  };
}

/** Resolve the next tab index for ARIA tablist keyboard navigation, or null if unhandled. */
export function nextCandidateTabIndex(
  key: string,
  currentIndex: number,
  count: number,
): number | null {
  if (count < 2) return null;
  if (key === "ArrowRight") return (currentIndex + 1) % count;
  if (key === "ArrowLeft") return (currentIndex - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export interface HybridStatusBannerSummary {
  status: Exclude<HybridAccessibilityStatus, "accessible">;
  title: string;
  detail: string;
}

/** Build the cause-count summary banner for partial or blocked candidates with non-zero issue counts. */
export function hybridStatusBannerSummary(
  candidate: HybridRouteCandidate,
): HybridStatusBannerSummary | null {
  if (candidate.accessibilityStatus === "accessible") return null;

  const { summary } = candidate;
  const counts: Array<[number, string]> = [
    [summary.elevatorOutageCount, "elevator outage"],
    [summary.notAccessibleTransitLegCount, "inaccessible station"],
    [summary.blockedWalkLegCount, "blocked walk leg"],
    [summary.unverifiedWalkLegCount, "unverified walk leg"],
  ];

  const parts = counts
    .filter(([count]) => count > 0)
    .map(([count, label]) => `${count} ${label}${count > 1 ? "s" : ""}`);

  if (parts.length === 0) return null;

  const status = candidate.accessibilityStatus;
  return {
    status,
    title: status === "blocked" ? "Route blocked" : "Partial accessibility",
    detail: parts.join(" · "),
  };
}

export type TransitVehicleKind = "bus" | "tram" | "subway_rail";

/** Map Google/GTFS vehicleType strings to bus, tram (streetcar/light rail), or subway/rail. */
export function classifyVehicleType(vehicleType: string): TransitVehicleKind {
  const kind = vehicleType.trim().toUpperCase();
  if (kind === "BUS") return "bus";
  if (kind === "TRAM" || kind === "LIGHT_RAIL" || kind === "STREETCAR") return "tram";
  return "subway_rail";
}

/**
 * ADR-0004: Surface up to 2 accessible entrances if verified; otherwise list up to 2 nearest
 * entrances explicitly marked as unverified (never claim elevator access for unverified entrances).
 */
export function selectEntranceHint(entrances?: TransitStationEntrance[]): string | null {
  if (!entrances || entrances.length === 0) return null;
  const accessible = entrances.filter((e) => e.wheelchairBoarding === "accessible");
  if (accessible.length > 0) {
    return `Accessible entrance: ${accessible
      .slice(0, 2)
      .map((e) => e.name)
      .join(", ")}`;
  }
  return `Nearest entrance: ${entrances
    .slice(0, 2)
    .map((e) => e.name)
    .join(", ")} (accessibility unverified)`;
}
