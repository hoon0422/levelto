"use client";

import type { ReactNode } from "react";
import { AdvancedMarker, AdvancedMarkerAnchorPoint, Polyline } from "@vis.gl/react-google-maps";

const box = "border-[1.5px] border-[#101828] bg-white px-2.5 py-1.5 rounded-lg shadow-none";
const text = "text-[13px] leading-[18px] font-semibold whitespace-nowrap text-[#101828]";

/** Text bubble next to a line (Figma Map/Callout). `onClick` makes it a button. */
export function Callout({
  position,
  place,
  children,
  onClick,
  title,
  backgroundColor,
  textColor,
}: {
  position: google.maps.LatLngLiteral;
  place: "right" | "above";
  children: ReactNode;
  onClick?: () => void;
  title?: string;
  backgroundColor?: string;
  textColor?: string;
}) {
  return (
    <AdvancedMarker
      position={position}
      anchorPoint={
        place === "right" ? AdvancedMarkerAnchorPoint.LEFT : AdvancedMarkerAnchorPoint.BOTTOM
      }
      zIndex={backgroundColor ? 6 : 5}
      clickable={Boolean(onClick)}
      onClick={onClick}
      title={title}
    >
      <div
        style={
          backgroundColor
            ? { backgroundColor, borderColor: backgroundColor, color: textColor ?? "#ffffff" }
            : undefined
        }
        className={`${box} ${text} ${place === "right" ? "ml-[18px]" : "mb-[18px]"} ${onClick ? "cursor-pointer" : "pointer-events-none"}`}
      >
        {children}
      </div>
    </AdvancedMarker>
  );
}

const hazardBox =
  "flex size-[30px] items-center justify-center rounded-lg border-2 border-[#20202b] bg-white";

export function Hazard({ position }: { position: google.maps.LatLngLiteral }) {
  return (
    <AdvancedMarker position={position} anchorPoint={AdvancedMarkerAnchorPoint.CENTER} zIndex={4}>
      <div className={`${hazardBox} pointer-events-none`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/figma/r-stairs-glyph.svg" alt="" width={15.15} height={12.9} />
      </div>
    </AdvancedMarker>
  );
}

export function SlopeSegmentPolyline({
  segmentPath,
  color,
  weight,
  dash,
  zIndex,
}: {
  segmentPath: google.maps.LatLngLiteral[];
  color: string;
  weight: number;
  dash: { scale: number; repeatPx: number } | null;
  zIndex: number;
}) {
  if (dash === null) {
    return (
      <Polyline path={segmentPath} strokeColor={color} strokeWeight={weight} zIndex={zIndex} />
    );
  }
  return (
    <Polyline
      path={segmentPath}
      strokeOpacity={0}
      zIndex={zIndex}
      icons={[
        {
          icon: {
            path: "M 0,-1 0,1",
            strokeOpacity: 1,
            strokeColor: color,
            strokeWeight: weight,
            scale: dash.scale,
          },
          offset: "0",
          repeat: `${dash.repeatPx}px`,
        },
      ]}
    />
  );
}

/** White-cased segment polyline (solid or dashed) used across hybrid route layers. */
export function CasedSegmentPolyline({
  segmentPath,
  color,
  weight,
  casingWeight,
  dash,
  zIndex,
}: {
  segmentPath: google.maps.LatLngLiteral[];
  color: string;
  weight: number;
  casingWeight: number;
  dash: { scale: number; repeatPx: number } | null;
  zIndex: number;
}) {
  return (
    <>
      <Polyline path={segmentPath} strokeColor="#ffffff" strokeWeight={casingWeight} zIndex={1} />
      <SlopeSegmentPolyline
        segmentPath={segmentPath}
        color={color}
        weight={weight}
        dash={dash}
        zIndex={zIndex}
      />
    </>
  );
}

/** Circular transit stop marker (boarding/alighting endpoints or expanded intermediate stops). */
export function TransitStopDot({
  position,
  color,
  size = "endpoint",
  title,
}: {
  position: google.maps.LatLngLiteral;
  color: string;
  size?: "endpoint" | "intermediate";
  title?: string;
}) {
  const sizeClass =
    size === "intermediate"
      ? "size-2.5 shadow-[0_1px_2px_rgba(16,24,40,0.25)]"
      : "size-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.3)]";
  return (
    <AdvancedMarker
      position={position}
      anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
      title={title}
      zIndex={4}
    >
      <div
        className={`pointer-events-none rounded-full border-2 border-white ${sizeClass}`}
        style={{ backgroundColor: color }}
      />
    </AdvancedMarker>
  );
}

export function StartMarker({
  position,
  name,
  ringColor,
}: {
  position: google.maps.LatLngLiteral;
  name: string;
  ringColor: string;
}) {
  return (
    <AdvancedMarker
      position={position}
      anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
      title={`Start: ${name}`}
      zIndex={6}
    >
      <div
        className="pointer-events-none size-[22px] rounded-full border-[6px] bg-white"
        style={{ borderColor: ringColor }}
      />
    </AdvancedMarker>
  );
}

export function DestinationMarker({
  position,
  name,
}: {
  position: google.maps.LatLngLiteral;
  name: string;
}) {
  return (
    <AdvancedMarker
      position={position}
      anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM}
      title={`Destination: ${name}`}
      zIndex={6}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/figma/r-dest.svg" alt="" width={32} height={40} className="pointer-events-none" />
    </AdvancedMarker>
  );
}
