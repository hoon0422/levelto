import type {
  ElevationPoint,
  LatLng,
  SlopeTier,
  WalkRouteResult,
  WalkRouteSegment,
  WalkStep,
  WalkWarning,
} from "@/lib/routing/types";

/**
 * DEMO DATA ONLY. Hand-authored College Station to Toronto Reference Library routes that mirror the
 * Figma P5 to P8 frames. Nothing here is routed or measured. Delete this folder, and the one import
 * in ../getWalkRoute.ts, when the real router is wired (see docs/router-integration.md).
 */

type OkResult = Extract<WalkRouteResult, { status: "OK" }>;

export const DEMO_ENDPOINTS = {
  origin: {
    name: "College Station",
    address: "3 Carlton St., Toronto, ON M5B 1L2",
    location: { lat: 43.6613, lng: -79.3832 },
  },
  destination: {
    name: "Toronto Reference Library",
    address: "789 Yonge St., Toronto, ON M4W 2G8",
    location: { lat: 43.6719, lng: -79.386 },
  },
} as const;

// Yonge St runs from College (t = 0) to Bloor (t = 1) and on to the library (t = 1.104).
// Bay St is Yonge shifted about 240 m west, perpendicular to Yonge.
const YONGE_S: LatLng = { lat: 43.6613, lng: -79.3832 };
const YONGE_N: LatLng = { lat: 43.6709, lng: -79.3857 };
const BAY_SHIFT = { lat: -0.00041, lng: -0.00293 };

const yonge = (t: number): [number, number] => [
  YONGE_S.lat + (YONGE_N.lat - YONGE_S.lat) * t,
  YONGE_S.lng + (YONGE_N.lng - YONGE_S.lng) * t,
];
const bay = (t: number): [number, number] => {
  const [lat, lng] = yonge(t);
  return [lat + BAY_SHIFT.lat, lng + BAY_SHIFT.lng];
};

// Fractions along Yonge/Bay (from the Figma frame): Wellesley, Charles, Bloor, library.
const WELLESLEY = 0.473;
const CHARLES = 0.79;
const LIBRARY = 1.104;

const tier = (g: number): SlopeTier =>
  Math.abs(g) < 2 ? "flat" : Math.abs(g) < 5 ? "moderate" : "steep";

function seg(
  edgeId: string,
  streetName: string,
  points: [number, number][],
  lengthM: number,
  gradePct: number,
  flags: Partial<WalkRouteSegment["flags"]> = {},
): WalkRouteSegment {
  return {
    edgeId,
    streetName,
    points,
    lengthM,
    gradePct,
    maxGradePct: Math.abs(gradePct),
    slopeTier: tier(gradePct),
    sidewalk: "both",
    flags: {
      stairsSuspected: false,
      apsSignal: false,
      unpavedPossible: false,
      ...flags,
    },
  };
}

const step = (
  instruction: string,
  maneuver: WalkStep["maneuver"],
  segs: WalkRouteSegment[],
  location: [number, number],
): WalkStep => ({
  instruction,
  maneuver,
  distanceM: segs.reduce((s, x) => s + x.lengthM, 0),
  durationSec: 0,
  maxGradePct: Math.max(0, ...segs.map((x) => Math.abs(x.gradePct))),
  location: { lat: location[0], lng: location[1] },
});

/** Elevation profile and climb/descent totals follow from the segments, so they always agree. */
function build(
  segments: WalkRouteSegment[],
  steps: WalkStep[],
  warnings: WalkWarning[],
  durationSec: number,
): OkResult {
  const profile: ElevationPoint[] = [];
  let dist = 0;
  let elev = 100;
  let climb = 0;
  let descent = 0;
  segments.forEach((s, i) => {
    if (i === 0)
      profile.push({
        distM: 0,
        elevM: elev,
        gradePct: s.gradePct,
        lat: s.points[0][0],
        lng: s.points[0][1],
      });
    const dz = (s.gradePct / 100) * s.lengthM;
    if (dz > 0) climb += dz;
    else descent -= dz;
    dist += s.lengthM;
    elev += dz;
    const end = s.points[s.points.length - 1];
    profile.push({
      distM: dist,
      elevM: elev,
      gradePct: s.gradePct,
      lat: end[0],
      lng: end[1],
    });
  });
  return {
    status: "OK",
    summary: {
      distanceM: dist,
      // shortcut: authored to land on the Figma times (the frames' 450 m / 12 to 17 min do not follow
      // from any real speed), upgrade by deleting this module when the real router answers.
      durationSec,
      maxAbsGradePct: Math.max(...segments.map((s) => Math.abs(s.gradePct))),
      totalClimbM: Math.round(climb * 10) / 10,
      totalDescentM: Math.round(descent * 10) / 10,
      snapOriginM: 0,
      snapDestM: 0,
      apsCrossingCount: 0,
    },
    segments,
    elevationProfile: profile,
    steps,
    warnings,
  };
}

function viaBay(): OkResult {
  const college = seg("demo-bay-1", "College St", [yonge(0), bay(0)], 100, 1.2);
  const bay1 = seg("demo-bay-2", "Bay St", [bay(0), bay(WELLESLEY)], 90, 3.8);
  const bay2 = seg("demo-bay-3", "Bay St", [bay(WELLESLEY), bay(CHARLES)], 84, 6.8);
  const bay3 = seg("demo-bay-4", "Bay St", [bay(CHARLES), bay(1)], 46, 2.2);
  const bloor = seg("demo-bay-5", "Bloor St W", [bay(1), yonge(1)], 100, -0.8);
  const north = seg("demo-bay-6", "Yonge St", [yonge(1), yonge(LIBRARY)], 30, 1.5);
  return build(
    [college, bay1, bay2, bay3, bloor, north],
    [
      step("Head west on College St", "depart", [college], yonge(0)),
      step("Turn right onto Bay St", "right", [bay1, bay2, bay3], bay(0)),
      step("Turn right onto Bloor St W", "right", [bloor], bay(1)),
      step("Turn left onto Yonge St", "left", [north], yonge(1)),
      { ...step("Destination will be on the right", "arrive", [], yonge(LIBRARY)), distanceM: 0 },
    ],
    [
      {
        code: "NO_SIDEWALK",
        severity: "info",
        message: "Road work · sidewalk may be narrower",
        location: { lat: (bay(1)[0] + yonge(1)[0]) / 2, lng: (bay(1)[1] + yonge(1)[1]) / 2 },
      },
    ],
    830,
  );
}

function viaYonge(): OkResult {
  const south = seg("demo-yonge-1", "Yonge St", [yonge(0), yonge(0.527)], 190, 1.8);
  const stairs = seg("demo-yonge-2", "Yonge St", [yonge(0.527), yonge(0.736)], 70, -1.0, {
    stairsSuspected: true,
  });
  const mid = seg("demo-yonge-3", "Yonge St", [yonge(0.736), yonge(1)], 95, 3.4);
  const north = seg("demo-yonge-4", "Yonge St", [yonge(1), yonge(LIBRARY)], 45, 1.5);
  const stairsAt = yonge(0.63);
  return build(
    [south, stairs, mid, north],
    [
      step("Head north on Yonge St", "depart", [south], yonge(0)),
      step("Continue past Wellesley St", "straight", [stairs], yonge(0.527)),
      step("Continue past Charles St", "straight", [mid], yonge(0.736)),
      step("Cross Bloor St", "crosswalk", [north], yonge(1)),
      { ...step("Destination will be on the right", "arrive", [], yonge(LIBRARY)), distanceM: 0 },
    ],
    [
      {
        code: "STAIR_SUSPECTED",
        severity: "warn",
        message: "Possible stair · you chose No stairs",
        location: { lat: stairsAt[0], lng: stairsAt[1] },
      },
    ],
    700,
  );
}

/** "recommended" avoids stairs (via Bay St), "shortest" is the straight line (via Yonge St). */
/** The one demo edge with road work (the real routing spec has no such flag in v1). */
export const DEMO_ROAD_WORK_EDGE_IDS: ReadonlySet<string> = new Set(["demo-bay-5"]);

export function demoWalkRoute(mode: "recommended" | "shortest" | "diagnostic" = "recommended") {
  return mode === "shortest" ? viaYonge() : viaBay();
}
