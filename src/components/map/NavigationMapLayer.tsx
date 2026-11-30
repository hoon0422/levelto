"use client";

import { useEffect, useRef } from "react";
import { AdvancedMarker, AdvancedMarkerAnchorPoint, useMap } from "@vis.gl/react-google-maps";
import type { LatLng } from "@/lib/routing/types";

/** Closest zoom the map moves to when navigation starts (if it is farther out). */
const FOLLOW_ZOOM = 17;

/**
 * The user's position while following a route: a blue dot with a heading arrow when the device gives one.
 * The map follows it until the user drags the map; `onUserPan` then tells the app to show "Recenter".
 */
export function NavigationMapLayer({
  position,
  following,
  onUserPan,
}: {
  position: { location: LatLng; headingDeg: number | null } | null;
  following: boolean;
  onUserPan: () => void;
}) {
  const map = useMap();
  const zoomed = useRef(false);

  useEffect(() => {
    if (!map) return;
    const l = map.addListener("dragstart", onUserPan);
    return () => l.remove();
  }, [map, onUserPan]);

  const lat = position?.location.lat;
  const lng = position?.location.lng;
  useEffect(() => {
    if (!map || !following || lat === undefined || lng === undefined) return;
    map.panTo({ lat, lng });
    if (!zoomed.current) {
      zoomed.current = true;
      if ((map.getZoom() ?? 0) < FOLLOW_ZOOM) map.setZoom(FOLLOW_ZOOM);
    }
  }, [map, following, lat, lng]);

  if (!position) return null;
  const heading = position.headingDeg;
  return (
    <AdvancedMarker
      position={position.location}
      anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
      title="Your position"
      zIndex={8}
    >
      <div className="pointer-events-none relative size-12">
        {heading !== null && (
          <svg
            aria-hidden
            viewBox="0 0 48 48"
            className="absolute inset-0"
            style={{ transform: `rotate(${heading}deg)` }}
          >
            <path d="M24 1 L33 15 L24 11 L15 15 Z" fill="#1a73e8" stroke="#fff" strokeWidth="1.5" />
          </svg>
        )}
        <div className="absolute top-1/2 left-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-[#1a73e8] shadow-[0_1px_4px_rgba(16,24,40,0.5)]" />
      </div>
    </AdvancedMarker>
  );
}
