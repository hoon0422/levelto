import { z } from "zod";
import {
  computePolylineCumulativeLengths,
  haversineM,
  projectPointOntoPolyline,
  slicePolyline,
} from "./geo";

/** A reported work zone as a line of [lat, lng] points. */
export type WorkZone = [number, number][];

/** The tiles' street lines and the City's restriction lines are drawn separately; this is the slack. */
const NEAR_M = 15;
/** A segment counts when this much of it, or this share of it, is near the zone. */
const ALONG_M = 25;
const ALONG_SHARE = 0.6;
const SAMPLE_EVERY_M = 5;

const feedSchema = z.object({
  Closure: z.array(
    z.object({
      description: z.string().nullish(),
      startTime: z.coerce.number().nullish(),
      endTime: z.coerce.number().nullish(),
      expired: z.coerce.number().nullish(),
      geoPolyline: z.string().nullish(),
    }),
  ),
});

/** "[lng,lat],[lng,lat]" as the City writes it; null when it is anything else. */
function parseLine(s: string): WorkZone | null {
  try {
    const pts: unknown = JSON.parse(`[${s}]`);
    const parsed = z.array(z.tuple([z.number(), z.number()])).safeParse(pts);
    if (!parsed.success || parsed.data.length === 0) return null;
    return parsed.data.map(([lng, lat]) => [lat, lng]);
  } catch {
    return null;
  }
}

/**
 * Work zones in the City of Toronto road restrictions feed that are running at `now` and whose
 * description mentions sidewalks. Throws when the feed does not have the expected shape.
 * shortcut: a mention is not proof the sidewalk is closed, and working hours are ignored; use a
 * structured sidewalk field if the City adds one.
 */
export function parseWorkZones(feed: unknown, now: number): WorkZone[] {
  return feedSchema.parse(feed).Closure.flatMap((c) => {
    const running =
      c.expired !== 1 && (c.startTime ?? 0) <= now && now <= (c.endTime || Number.MAX_VALUE);
    if (!running || !/sidewalk/i.test(c.description ?? "")) return [];
    const line = c.geoPolyline ? parseLine(c.geoPolyline) : null;
    return line ? [line] : [];
  });
}

/**
 * Whether a street segment runs along a work zone. Needing a stretch of it near the zone keeps a long
 * cross street that only touches the zone at a corner (about NEAR_M of it) from counting.
 */
export function runsAlongWorkZone(points: [number, number][], zones: WorkZone[]): boolean {
  const length = computePolylineCumulativeLengths(points).at(-1) ?? 0;
  const n = Math.max(3, Math.ceil(length / SAMPLE_EVERY_M));
  const samples = Array.from({ length: n }, (_, i) => {
    const t = (i + 0.5) / n;
    const [lat, lng] = slicePolyline(points, t, t)[0];
    return { lat, lng };
  });
  const mid = samples[Math.floor(n / 2)];
  return zones.some((zone) => {
    // Cheap reject: a zone whose every vertex is over ~2 km away cannot be near this segment.
    if (zone.every(([lat, lng]) => haversineM(mid, { lat, lng }) > 2000)) return false;
    const near = samples.filter(
      (p) => projectPointOntoPolyline(p, zone).distanceM <= NEAR_M,
    ).length;
    return near / n >= ALONG_SHARE || (near / n) * length >= ALONG_M;
  });
}
