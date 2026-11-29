import type { LatLng } from "@/lib/routing/types";

type Stop = { name: string; typeLabel: string | null; location: LatLng };

// Google lists one station twice ("Bloor–Yonge Station" and "Bloor-Yonge"); same name this close is one place.
const SAME_STOP_M = 200;

const key = (name: string) =>
  name
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/\bsubway\b|\bstation\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function meters(a: LatLng, b: LatLng): number {
  const dLat = (a.lat - b.lat) * 111_320;
  const dLng = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

/** Drops repeated entries of the same stop, keeping the "Subway Station" one when there is a choice. Order is kept. */
export function dedupeStops<T extends Stop>(stops: T[]): T[] {
  const kept: T[] = [];
  for (const s of stops) {
    const i = kept.findIndex(
      (k) => key(k.name) === key(s.name) && meters(k.location, s.location) < SAME_STOP_M,
    );
    if (i === -1) kept.push(s);
    else if (!/subway/i.test(kept[i].typeLabel ?? "") && /subway/i.test(s.typeLabel ?? ""))
      kept[i] = s;
  }
  return kept;
}
