import type { SlopeTier, WalkRouteSegment } from "@/lib/routing/types";

export const SLOPE_TIER_ORDER: readonly SlopeTier[] = [
  "flat",
  "gentle",
  "steep",
  "very_steep",
  "inaccessible",
];

export const TRANSIT_COLOR = "#288CA3";
export const TRANSIT_BADGE_FALLBACK_BG = "#1F7488";
export const UNVERIFIED_WALK_COLOR = "#667085";
export const START_RING_COLOR = "#20202b";
export const ACTIVE_STEP_COLOR = "#5654c4";

/**
 * Slope tiers are told apart by line shape first (solid / long dash / short dash), color is secondary.
 * `icons` + `iconRepeat` drive google.maps.Polyline dashes, `svgDash` draws the same pattern in the legend.
 */
export const SLOPE_STYLES: Record<
  SlopeTier,
  {
    label: string;
    range: string;
    description: string;
    color: string;
    weight: number;
    /** Dash length is 2 * scale px; null means a solid line. */
    dash: { scale: number; repeatPx: number } | null;
    svgDash: string | undefined;
  }
> = {
  flat: {
    label: "Flat",
    range: "0–2%",
    description: "0–2% slope",
    color: "#5654C4",
    weight: 5,
    dash: null,
    svgDash: undefined,
  },
  gentle: {
    label: "Gentle",
    range: "2–5%",
    description: "2–5% slope",
    color: "#FFB700",
    weight: 5,
    dash: { scale: 10, repeatPx: 26 },
    svgDash: "20 6",
  },
  steep: {
    label: "Steep",
    range: "5–8%",
    description: "5–8% slope",
    color: "#FF8A2A",
    weight: 5,
    dash: { scale: 6, repeatPx: 18 },
    svgDash: "12 6",
  },
  very_steep: {
    label: "Very steep",
    range: "8–10%",
    description: "8–10% slope, check the % label",
    color: "#DB493B",
    weight: 6,
    dash: { scale: 3, repeatPx: 11 },
    svgDash: "6 5",
  },
  inaccessible: {
    label: "Inaccessible",
    range: "10%+",
    description: "Over slope limit (10%+)",
    color: "#DB493B",
    weight: 6,
    dash: { scale: 1.5, repeatPx: 7 },
    svgDash: "3 4",
  },
};

/** Text for the map label of a segment, or null when it needs none (steep/very steep/inaccessible grade and/or suspected stairs). */
export function segmentLabel(seg: WalkRouteSegment): string | null {
  const parts: string[] = [];
  if (seg.slopeTier === "inaccessible") {
    parts.push(`${Math.round(Math.abs(seg.gradePct))}% Inaccessible`);
  } else if (seg.slopeTier === "steep" || seg.slopeTier === "very_steep") {
    parts.push(`${Math.round(Math.abs(seg.gradePct))}%`);
  }
  if (seg.flags.stairsSuspected) parts.push("Possible stairs");
  return parts.length ? parts.join(" · ") : null;
}

/** Middle vertex of the segment path (average of the two middle ones for an even count). */
export function segmentMidpoint(points: [number, number][]): { lat: number; lng: number } {
  const a = points[Math.floor((points.length - 1) / 2)];
  const b = points[Math.floor(points.length / 2)];
  return { lat: (a[0] + b[0]) / 2, lng: (a[1] + b[1]) / 2 };
}

/** "#rrggbb" mixed with white (share 0 to 1 of the original colour kept). */
export function fadeToWhite(hex: string, keep = 0.35): string {
  const clamped = Math.max(0, Math.min(1, keep));
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${channels
    .map((c) =>
      Math.round(255 - (255 - c) * clamped)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
