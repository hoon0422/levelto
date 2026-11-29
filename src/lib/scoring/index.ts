import type { LatLng, NearbyWalkSummary } from "@/lib/routing/types";

/** Ranking penalty for places whose accessibility is unknown (assumed value, shown in the UI). */
export const NOT_VERIFIED_PENALTY_MIN = 5;
/** Displayed time range is the computed time times these factors (ADR 0001). */
export const TIME_RANGE_LOW = 0.85;
export const TIME_RANGE_HIGH = 1.3;

/** Sorts entrance=false places after every other place when they are kept. */
const INACCESSIBLE_PENALTY_MIN = 10_000;

/** true = accessible, false = not accessible, null = no info. */
export type Access = boolean | null;

export type PlaceCandidate = {
  id: string;
  name: string;
  location: LatLng;
  entrance: Access;
  washroom: Access;
  walk: NearbyWalkSummary;
  /** True when `walk` comes from the temporary estimate, not the routing engine. */
  walkIsEstimate: boolean;
};

export type RankedPlace = PlaceCandidate & {
  /** Walk time in minutes, unadjusted. */
  walkMin: number;
  /** Time used for ordering: walkMin plus penalties. */
  rankMin: number;
  rangeMin: [number, number];
  notVerified: boolean;
};

export type RankResult = {
  ranked: RankedPlace[];
  excludedEntrance: number;
  excludedWashroom: number;
  /** No walkable result (unroutable or out of coverage), so it cannot be ranked by time. */
  unreachable: number;
};

export function rankPlaces(
  candidates: PlaceCandidate[],
  opts: {
    needWashroom: boolean;
    /** Keep entrance=false places, ranked last. */ keepInaccessible?: boolean;
  },
): RankResult {
  const ranked: RankedPlace[] = [];
  let excludedEntrance = 0;
  let excludedWashroom = 0;
  let unreachable = 0;

  for (const c of candidates) {
    if (c.entrance === false && !opts.keepInaccessible) {
      excludedEntrance++;
      continue;
    }
    if (opts.needWashroom && c.washroom === false) {
      excludedWashroom++;
      continue;
    }
    if (c.walk.status !== "OK" || c.walk.durationSec === undefined) {
      unreachable++;
      continue;
    }
    const walkMin = c.walk.durationSec / 60;
    const notVerified = c.entrance === null || (opts.needWashroom && c.washroom === null);
    const penalty =
      (c.entrance === false ? INACCESSIBLE_PENALTY_MIN : 0) +
      (c.entrance === null ? NOT_VERIFIED_PENALTY_MIN : 0) +
      (opts.needWashroom && c.washroom === null ? NOT_VERIFIED_PENALTY_MIN : 0);
    ranked.push({
      ...c,
      walkMin,
      rankMin: walkMin + penalty,
      rangeMin: [walkMin * TIME_RANGE_LOW, walkMin * TIME_RANGE_HIGH],
      notVerified,
    });
  }

  ranked.sort((a, b) => a.rankMin - b.rankMin);
  return { ranked, excludedEntrance, excludedWashroom, unreachable };
}

const DETOUR_FACTOR = 1.3;
/**
 * Wheelchair speed = typical walking speed x ratio. Sources, to be credited on the sources page:
 * - 1.04 m/s: self-selected level speed of 170 experienced manual wheelchair users
 *   (https://pmc.ncbi.nlm.nih.gov/articles/PMC4631660).
 * - 1.23 to 1.48 m/s (midpoint 1.36): walking speed of adults without mobility impairments
 *   (https://pmc.ncbi.nlm.nih.gov/articles/PMC12685214).
 * Ratio 1.04 / 1.36 = 0.76, so a wheelchair trip takes about 1.3x as long as walking.
 * The wheelchair figure has a large spread (SD 0.30 m/s); the displayed range covers it (ADR 0001).
 */
export const WALKING_SPEED_MPS = 1.36;
export const WHEELCHAIR_SPEED_RATIO = 0.76;
const WALK_SPEED_MPS = WALKING_SPEED_MPS * WHEELCHAIR_SPEED_RATIO;

function haversineM(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * shortcut: straight-line distance x 1.3 at wheelchair speed, ignores slope, stairs and barriers.
 * Replace with Young's one-to-many routing function once src/lib/routing/ has it.
 */
export function estimateWalk(origin: LatLng, dest: LatLng): NearbyWalkSummary {
  const distanceM = haversineM(origin, dest) * DETOUR_FACTOR;
  return { status: "OK", distanceM, durationSec: distanceM / WALK_SPEED_MPS };
}
