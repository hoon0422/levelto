import { TRANSIT_BADGE_FALLBACK_BG } from "@/components/routing/slopeStyle";
import type {
  HybridAccessibilityStatus,
  HybridRouteCandidate,
  TransitLineInfo,
  TransitStationEntrance,
} from "@/lib/routing";

export interface TransitBadgeView {
  label: string;
  backgroundColor: string;
  textColor: string;
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

const DARK_INK_LUMINANCE = relativeLuminance(0x20, 0x20, 0x2b);

/** Pick "#20202b" or "#ffffff" for >= 4.5:1 WCAG contrast on `bgHex` (fallback "#ffffff" on non-hex). */
export function pickAccessibleTextColor(bgHex: string): "#20202b" | "#ffffff" {
  const match = bgHex.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return "#ffffff";
  const raw = match[1]!;
  const hex = raw.length === 3 ? raw.replace(/./g, (ch) => `${ch}${ch}`) : raw;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const bgLum = relativeLuminance(r, g, b);
  const contrastWhite = 1.05 / (bgLum + 0.05);
  const contrastDark =
    (Math.max(bgLum, DARK_INK_LUMINANCE) + 0.05) / (Math.min(bgLum, DARK_INK_LUMINANCE) + 0.05);
  return contrastDark >= contrastWhite ? "#20202b" : "#ffffff";
}

/** Resolve badge background and foreground colors, falling back to TRANSIT_BADGE_FALLBACK_BG and WCAG contrast text. */
export function transitLineColors(line: Pick<TransitLineInfo, "color" | "textColor">): {
  backgroundColor: string;
  textColor: string;
} {
  const backgroundColor = line.color?.trim() || TRANSIT_BADGE_FALLBACK_BG;
  return {
    backgroundColor,
    textColor: line.textColor?.trim() || pickAccessibleTextColor(backgroundColor),
  };
}

const RAPID_LINE_VEHICLE_TYPES = new Set(["SUBWAY", "METRO_RAIL", "LIGHT_RAIL"]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsToken(haystack: string, needle: string): boolean {
  const normalizedNeedle = needle.trim();
  if (!normalizedNeedle) return false;
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(normalizedNeedle)}($|[^a-z0-9])`, "i");
  return pattern.test(haystack);
}

/** Map a Google Routes/GTFS vehicleType to a human-readable transit mode label, or null when generic. */
export function transitVehicleLabel(vehicleType: string): string | null {
  switch (vehicleType.trim().toUpperCase()) {
    case "SUBWAY":
    case "METRO_RAIL":
      return "Subway";
    case "TRAM":
    case "STREETCAR":
      return "Streetcar";
    case "LIGHT_RAIL":
      return "Light rail";
    case "BUS":
    case "INTERCITY_BUS":
    case "TROLLEYBUS":
      return "Bus";
    case "RAIL":
    case "HEAVY_RAIL":
    case "COMMUTER_TRAIN":
    case "HIGH_SPEED_TRAIN":
    case "LONG_DISTANCE_TRAIN":
    case "MONORAIL":
      return "Train";
    case "FERRY":
      return "Ferry";
    default:
      return null;
  }
}

/** Resolve a compact badge label such as "Line 1" for numbered subway/LRT lines, else shortName or name. */
export function transitLineBadgeLabel(
  line: Pick<TransitLineInfo, "name" | "shortName" | "vehicleType">,
): string {
  const short = line.shortName?.trim();
  const vehicle = line.vehicleType.trim().toUpperCase();
  if (short && /^\d+$/.test(short) && RAPID_LINE_VEHICLE_TYPES.has(vehicle)) {
    return `Line ${short}`;
  }
  return short || line.name.trim() || "Transit";
}

/** Format a descriptive transit line name combining vehicle type, line number, and route name without duplication. */
export function formatTransitLineName(
  line: Pick<TransitLineInfo, "name" | "shortName" | "vehicleType">,
): string {
  const short = line.shortName?.trim() ?? "";
  const rawName = line.name.trim();
  const vehicle = line.vehicleType.trim().toUpperCase();
  const isNumericRapidLine =
    short !== "" && /^\d+$/.test(short) && RAPID_LINE_VEHICLE_TYPES.has(vehicle);

  let base: string;
  if (isNumericRapidLine) {
    const lineShortPattern = new RegExp(`\\bline\\s+${escapeRegExp(short)}\\b`, "i");
    if (!rawName || rawName.toLowerCase() === short.toLowerCase()) {
      base = `Line ${short}`;
    } else if (lineShortPattern.test(rawName) || containsToken(rawName, short)) {
      base = rawName;
    } else {
      base = `Line ${short} ${rawName}`;
    }
  } else if (short && rawName) {
    base = containsToken(rawName, short) ? rawName : `${short} ${rawName}`;
  } else {
    base = rawName || short || "Transit";
  }

  const vehicleLabel = transitVehicleLabel(line.vehicleType);
  if (
    vehicleLabel &&
    !containsToken(base, vehicleLabel) &&
    !(vehicleLabel === "Light rail" && containsToken(base, "LRT"))
  ) {
    return `${vehicleLabel} ${base}`;
  }

  return base;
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
    [
      summary.notAccessibleStationCount ?? summary.notAccessibleTransitLegCount,
      "inaccessible station",
    ],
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
