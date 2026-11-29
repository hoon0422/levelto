"use client";

import type { ReactNode } from "react";
import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  APIProvider,
  Map,
} from "@vis.gl/react-google-maps";
import { ZoomControls } from "./ZoomControls";
import type { LatLng } from "@/lib/routing/types";

// Figma P1 shows the current location at (640, 503) of the 1040x760 map, not at its center.
// shortcut: fixed offset in degrees at zoom 15 for that viewport, other sizes drift a little.
const VIEW_OFFSET = { lat: 0.0038, lng: -0.00515 };

/** Full-screen Google basemap, mounted once at the top level (Maps Platform Terms 3.2.3). */
export function MapShell({
  center,
  children,
  showCurrentLocation = true,
}: {
  center: LatLng;
  children?: ReactNode;
  /** The route screens draw their own start marker instead. */
  showCurrentLocation?: boolean;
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
        {children}
      </Map>
      <ZoomControls />
    </APIProvider>
  );
}
