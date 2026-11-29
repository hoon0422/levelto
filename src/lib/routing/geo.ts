import type { LatLng } from "./types";

export const EARTH_RADIUS_M = 6_371_000;
const RAD_PER_DEG = Math.PI / 180;
const DEG_PER_RAD = 180 / Math.PI;
const M_PER_DEG_LAT = EARTH_RADIUS_M * RAD_PER_DEG;

function mPerDegLngAt(latDeg: number): number {
  const cosLat = Math.max(Math.abs(Math.cos(latDeg * RAD_PER_DEG)), 1e-6);
  return M_PER_DEG_LAT * cosLat;
}

/**
 * Great-circle distance in meters between two WGS84 points.
 */
export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * RAD_PER_DEG;
  const dLng = (b.lng - a.lng) * RAD_PER_DEG;
  const lat1 = a.lat * RAD_PER_DEG;
  const lat2 = b.lat * RAD_PER_DEG;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface PolylineProjection {
  point: LatLng;
  distanceM: number;
  /** Normalized cumulative geometric fraction in [0, 1] along the polyline. */
  fraction: number;
}

/**
 * Project a WGS84 point onto the nearest location along a polyline.
 */
export function projectPointOntoPolyline(
  point: LatLng,
  pts: [number, number][],
): PolylineProjection {
  if (pts.length === 0) {
    throw new Error("Cannot project onto an empty polyline");
  }
  if (pts.length === 1) {
    const only: LatLng = { lat: pts[0][0], lng: pts[0][1] };
    return { point: only, distanceM: haversineM(point, only), fraction: 0 };
  }

  const mPerDegLng = mPerDegLngAt(point.lat);

  const segLens: number[] = [];
  let totalGeomLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = (pts[i + 1][1] - pts[i][1]) * mPerDegLng;
    const dy = (pts[i + 1][0] - pts[i][0]) * M_PER_DEG_LAT;
    const segLen = Math.hypot(dx, dy);
    segLens.push(segLen);
    totalGeomLen += segLen;
  }

  let bestPoint: LatLng = { lat: pts[0][0], lng: pts[0][1] };
  let bestDistM = Infinity;
  let bestFraction = 0;
  let cumLen = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const aLat = pts[i][0];
    const aLng = pts[i][1];
    const bLat = pts[i + 1][0];
    const bLng = pts[i + 1][1];
    const abX = (bLng - aLng) * mPerDegLng;
    const abY = (bLat - aLat) * M_PER_DEG_LAT;
    const abLenSq = abX * abX + abY * abY;

    let t = 0;
    if (abLenSq > 0) {
      const apX = (point.lng - aLng) * mPerDegLng;
      const apY = (point.lat - aLat) * M_PER_DEG_LAT;
      t = Math.max(0, Math.min(1, (apX * abX + apY * abY) / abLenSq));
    }

    const candidate: LatLng = {
      lat: aLat + t * (bLat - aLat),
      lng: aLng + t * (bLng - aLng),
    };
    const distM = haversineM(point, candidate);
    if (distM < bestDistM) {
      bestDistM = distM;
      bestPoint = candidate;
      bestFraction = totalGeomLen > 0 ? (cumLen + t * segLens[i]) / totalGeomLen : 0;
    }
    cumLen += segLens[i];
  }

  return {
    point: bestPoint,
    distanceM: bestDistM,
    fraction: Math.max(0, Math.min(1, bestFraction)),
  };
}

/**
 * Cumulative local equirectangular lengths (meters) for each vertex in a polyline.
 */
export function computePolylineCumulativeLengths(pts: [number, number][]): number[] {
  if (pts.length === 0) return [];
  const mPerDegLng = mPerDegLngAt(pts[0][0]);
  const cum: number[] = [0];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = (pts[i + 1][1] - pts[i][1]) * mPerDegLng;
    const dy = (pts[i + 1][0] - pts[i][0]) * M_PER_DEG_LAT;
    total += Math.hypot(dx, dy);
    cum.push(total);
  }
  return cum;
}

/**
 * Slice a polyline between normalized geometric fractions [tStart, tEnd].
 */
export function slicePolyline(
  pts: [number, number][],
  tStart: number,
  tEnd: number,
): [number, number][] {
  if (pts.length <= 1) {
    return pts.map(([lat, lng]) => [lat, lng]);
  }
  const cum = computePolylineCumulativeLengths(pts);
  const total = cum[cum.length - 1];

  const startDist = Math.max(0, Math.min(1, tStart)) * total;
  const endDist = Math.max(0, Math.min(1, tEnd)) * total;
  if (total === 0) {
    return [
      [pts[0][0], pts[0][1]],
      [pts[pts.length - 1][0], pts[pts.length - 1][1]],
    ];
  }

  const interpolateAt = (targetDist: number): [number, number] => {
    for (let i = 0; i < pts.length - 1; i++) {
      const segStart = cum[i];
      const segEnd = cum[i + 1];
      if (targetDist <= segEnd || i === pts.length - 2) {
        const span = segEnd - segStart;
        const u = span > 0 ? Math.max(0, Math.min(1, (targetDist - segStart) / span)) : 0;
        return [
          pts[i][0] + u * (pts[i + 1][0] - pts[i][0]),
          pts[i][1] + u * (pts[i + 1][1] - pts[i][1]),
        ];
      }
    }
    return [pts[pts.length - 1][0], pts[pts.length - 1][1]];
  };

  const result: [number, number][] = [interpolateAt(startDist)];
  for (let i = 1; i < pts.length - 1; i++) {
    if (cum[i] > startDist + 1e-9 && cum[i] < endDist - 1e-9) {
      result.push([pts[i][0], pts[i][1]]);
    }
  }
  result.push(interpolateAt(endDist));
  return result;
}

/**
 * Geometric midpoint along a polyline by cumulative length.
 */
export function polylineMidpoint(pts: [number, number][]): LatLng {
  if (pts.length === 0) {
    return { lat: 0, lng: 0 };
  }
  const sliced = slicePolyline(pts, 0.5, 0.5);
  return { lat: sliced[0][0], lng: sliced[0][1] };
}

/**
 * Initial compass bearing in degrees [0, 360) from a to b.
 */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const lat1 = a.lat * RAD_PER_DEG;
  const lat2 = b.lat * RAD_PER_DEG;
  const dLng = (b.lng - a.lng) * RAD_PER_DEG;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (Math.atan2(y, x) * DEG_PER_RAD + 360) % 360;
}

/**
 * Signed turn angle in degrees (-180, 180], positive = clockwise (right), negative = left.
 */
export function turnDeltaDeg(fromBearing: number, toBearing: number): number {
  let delta = ((toBearing - fromBearing + 540) % 360) - 180;
  if (delta === -180) {
    delta = 180;
  }
  return delta;
}
