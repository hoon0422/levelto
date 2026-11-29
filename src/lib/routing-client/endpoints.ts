import type { LatLng } from "@/lib/routing/types";

export type RouteEndpoint = {
  name: string;
  address: string | null;
  location: LatLng;
};

/** Most stops a trip may have, the destination included. */
export const MAX_STOPS = 4;

/** A trip: the start, the stops in order (`via`), and the last stop, the destination. */
export type RouteEndpoints = {
  origin: RouteEndpoint;
  via: RouteEndpoint[];
  destination: RouteEndpoint;
};

/** An empty row waiting for a place; it has no name. `near` only gives it a position. */
export const blankEndpoint = (near: LatLng): RouteEndpoint => ({
  name: "",
  address: null,
  location: near,
});

export const isBlank = (e: RouteEndpoint) => e.name.trim() === "";

/** All stop rows in order, ending with the destination. */
export const stopRows = ({ via, destination }: RouteEndpoints): RouteEndpoint[] => [
  ...via,
  destination,
];

/** A trip from the start and its stop rows; the last row is the destination. Needs at least one row. */
export function withStops(origin: RouteEndpoint, rows: RouteEndpoint[]): RouteEndpoints {
  return { origin, via: rows.slice(0, -1), destination: rows[rows.length - 1] };
}

/** Labels and coordinates the route screens show for one trip. A picked destination wins over the selected place. */
export function buildEndpoints(
  origin: RouteEndpoint,
  picked: RouteEndpoint | null,
  place: { name: string; location: LatLng },
  address: string | null,
): RouteEndpoints {
  return {
    origin,
    via: [],
    destination: picked ?? { name: place.name, address, location: place.location },
  };
}

/** Reverses the whole trip: the last stop becomes the start and the stops run the other way. */
export function swapEndpoints({ origin, via, destination }: RouteEndpoints): RouteEndpoints {
  return { origin: destination, via: [...via].reverse(), destination: origin };
}

/** The rows with the one at `from` moved to position `to`; out-of-range positions leave the order as it is. */
export function moveStop<T>(rows: T[], from: number, to: number): T[] {
  const ok = (i: number) => Number.isInteger(i) && i >= 0 && i < rows.length;
  if (!ok(from) || !ok(to) || from === to) return rows;
  const next = [...rows];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Index of the row whose vertical centre is nearest to `y` (while dragging a row over the others). */
export function nearestRow(centers: number[], y: number): number {
  let best = 0;
  for (const [i, c] of centers.entries()) {
    if (Math.abs(c - y) < Math.abs(centers[best] - y)) best = i;
  }
  return best;
}
