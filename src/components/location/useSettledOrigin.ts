"use client";

import { useEffect, useState } from "react";
import { movedBeyond } from "@/lib/location/geolocation";
import type { LatLng } from "@/lib/routing/types";

/** The first origin at once, then a new one only after it stays more than ~200 m away for `delayMs`. */
export function useSettledOrigin(origin: LatLng | null, delayMs = 600): LatLng | null {
  const [settled, setSettled] = useState<LatLng | null>(null);
  useEffect(() => {
    if (!origin || !settled || !movedBeyond(settled, origin)) return;
    const t = setTimeout(() => setSettled(origin), delayMs);
    return () => clearTimeout(t);
  }, [origin, settled, delayMs]);
  // First origin: adopt it during render so there is no frame without one.
  if (origin && !settled) setSettled(origin);
  return settled ?? origin;
}
