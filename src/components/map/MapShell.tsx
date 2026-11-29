"use client";

import { useEffect, type ReactNode } from "react";
import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  APIProvider,
  Map,
  useMap,
} from "@vis.gl/react-google-maps";
import { LocateButton } from "./LocateButton";
import { ZoomControls } from "./ZoomControls";
import type { LatLng } from "@/lib/routing/types";

// Figma P1 shows the current location at (640, 503) of the 1040x760 map, not at its center.
// shortcut: fixed offset in degrees at zoom 15 for that viewport, other sizes drift a little.
const VIEW_OFFSET = { lat: 0.0038, lng: -0.00515 };

/** Pans and zooms to a new target; each request is a new object so the same place can be asked twice. */
export type MapFocus = { location: LatLng };

function FocusOn({ focus }: { focus: MapFocus | null }) {
  const map = useMap();
  useEffect(() => {
    if (!map || !focus) return;
    map.panTo(focus.location);
    map.setZoom(16);
  }, [map, focus]);
  return null;
}

/** Full-screen Google basemap, mounted once at the top level (Maps Platform Terms 3.2.3). */
export function MapShell({
  center,
  children,
  showCurrentLocation = true,
  focus = null,
  onLocate,
  locating = false,
}: {
  center: LatLng;
  children?: ReactNode;
  /** The route screens draw their own start marker instead. */
  showCurrentLocation?: boolean;
  focus?: MapFocus | null;
  onLocate: () => void;
  locating?: boolean;
}) {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const mapId = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";

  if (!apiKey) {
    return (
      <p role="alert" className="p-6 text-base">
        Map unavailable: NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is not set.
      </p>
    );
  }

  return (
    <APIProvider apiKey={apiKey}>
      <Map
        mapId={mapId}
        disableDefaultUI
        defaultCenter={{ lat: center.lat + VIEW_OFFSET.lat, lng: center.lng + VIEW_OFFSET.lng }}
        defaultZoom={15}
        gestureHandling="greedy"
        style={{ width: "100%", height: "100%" }}
      >
        {showCurrentLocation && (
          <AdvancedMarker
            position={center}
            title="Your location"
            anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/figma/marker-current-location.svg" alt="" width={44} height={44} />
          </AdvancedMarker>
        )}
        <FocusOn focus={focus} />
        {children}
      </Map>
      <LocateButton onLocate={onLocate} busy={locating} />
      <ZoomControls />
    </APIProvider>
  );
}
