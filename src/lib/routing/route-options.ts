import type { DirectedEdge } from "./graph";
import {
  computeRecommendedEdgeCost,
  resolveGradeLimitPct,
  type MobilityPresetConfig,
} from "./presets";

export type RoutePreference = "shortest" | "gentle" | "sidewalk" | "underground";

/** The "Route options" choices. The router applies what the pedestrian tiles have data for. */
export interface RouteOptions {
  avoidStairs: boolean;
  /** shortcut: the tiles carry no road work zones yet, so this is stored and shown but changes nothing. */
  avoidRoadWork: boolean;
  /** shortcut: the tiles carry no curb data yet, so this is stored and shown but changes nothing. */
  avoidCurbs: boolean;
  /** shortcut: "underground" has no tile data yet and routes like the default. */
  prefer: RoutePreference;
  /** Steepest accepted uphill / downhill grade in percent (clamped to the 10% safety limit). */
  maxUpPct: number;
  maxDownPct: number;
}

export const DEFAULT_ROUTE_OPTIONS: RouteOptions = {
  avoidStairs: true,
  avoidRoadWork: false,
  avoidCurbs: false,
  prefer: "sidewalk",
  maxUpPct: 10,
  maxDownPct: 10,
};

/** The one grade limit the shared slope tiers and warnings use: the looser of the two directions. */
export const overallLimitPct = (o: Pick<RouteOptions, "maxUpPct" | "maxDownPct">): number =>
  resolveGradeLimitPct(Math.max(o.maxUpPct, o.maxDownPct));

/** Edge cost under the options, or null when the edge is not allowed. */
export function optionEdgeCost(
  edge: DirectedEdge,
  preset: MobilityPresetConfig,
  o: RouteOptions,
): number | null {
  if (o.avoidStairs && edge.stairs) return null;
  if (edge.gradePct > resolveGradeLimitPct(o.maxUpPct)) return null;
  if (-edge.gradePct > resolveGradeLimitPct(o.maxDownPct)) return null;
  const base = computeRecommendedEdgeCost(edge, preset, overallLimitPct(o));
  if (base === null) return null;
  if (o.prefer === "shortest") return edge.len; // admissible with a 1 m/s heuristic
  if (o.prefer === "gentle") return base * (1 + Math.abs(edge.gradePct) / 5);
  if (o.prefer === "sidewalk" && edge.sw === "none") return base * 4;
  return base;
}

const PREFER_SUMMARY: Record<RoutePreference, string> = {
  shortest: "Shortest route",
  gentle: "Gentlest slopes",
  sidewalk: "Sidewalks only",
  underground: "Underground",
};

/** Closed-state lines of the options panel. */
export function summarizeOptions(o: RouteOptions): { slopes: string; chips: string[] } {
  const pct = (n: number) => Number(n.toFixed(2));
  const chips = [PREFER_SUMMARY[o.prefer]];
  if (o.avoidStairs) chips.push("No stairs");
  if (o.avoidRoadWork) chips.push("No road work");
  if (o.avoidCurbs) chips.push("No raised curbs");
  return { slopes: `Up to ${pct(o.maxUpPct)}% uphill and ${pct(o.maxDownPct)}% downhill`, chips };
}
